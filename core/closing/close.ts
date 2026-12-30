// 年度の確定と確定の解除（要件定義.md 6章、保存形式.md 4.1）。
// revision・savedAt は変えない（進めるのは保存する側）。
import type { OfficeFile, PendingVoucher, PendingYearFile, YearAccount, YearFile } from '../model'
import { draftVoucherIds } from '../ledger'
import type { LedgerFiles } from '../ledger'
import { applyAllocationsOnClose } from './allocation'
import { matchOpeningToPrevious } from './carryover'
import type { CardCarry, OpeningConflict } from './carryover'

// 確定した年度。新しく入る按分の伝票は、番号と記帳日をまだ持たない（開いている帳簿を置き換える所が入れる）
export type CloseYearResult =
  | { ok: true; year: PendingYearFile }
  // 入力途中の行（伝票か、カードの利用）が残っているので確定できない。件数と ID は、そのうちの伝票のもの
  | { ok: false; reason: 'drafts'; draftVoucherCount: number; draftVoucherIds: string[] }
  // 按分の伝票の金額が、伝票の行の金額の上限（保存形式.md 2章）を超えるので確定できない
  | { ok: false; reason: 'allocationOverLimit' }

export type CloseYearInput = {
  // 確定した日時（"2026-12-10T09:30:00+09:00" の形）
  closedAt: string
  // 新しい按分の伝票の ID（既にある伝票・履歴に残る伝票と重ならないもの）を作る
  newVoucherId: () => string
}

// 年度を確定する。按分一括の仕訳を、年度の割合（year.allocations）1行につき1つの伝票として帳簿に入れる（要件定義.md 5.5）。
export function closeYear(year: YearFile, input: CloseYearInput): CloseYearResult {
  const draftIds = draftVoucherIds(year.vouchers)
  if (draftIds.length > 0 || year.cardUses.some((cardUse) => cardUse.draft)) return { ok: false, reason: 'drafts', draftVoucherCount: draftIds.length, draftVoucherIds: draftIds }
  const allocated = applyAllocationsOnClose(year, { at: input.closedAt, newVoucherId: input.newVoucherId })
  if (!allocated.ok) return { ok: false, reason: 'allocationOverLimit' }
  return { ok: true, year: { ...allocated.year, status: 'closed', closedAt: input.closedAt } }
}

// 確定を解除する。
export function reopenYear(year: YearFile): YearFile {
  return { ...year, status: 'open', closedAt: null }
}

// 前の年を確定したときに、翌年の開始残高を固める（opening.mode を fixed にする）。
export function fixOpening(next: YearFile): YearFile {
  return { ...next, opening: { ...next.opening, mode: 'fixed' } }
}

// 前の年を確定し直したときに「開始残高を作り直すか」を確認するか。
// 開始残高の元にした revision と、前の年の今の revision が違えば確認する。
export function isOpeningRebuildConfirmationNeeded(next: YearFile, previous: YearFile): boolean {
  return next.opening.fromRevision !== previous.revision
}

// 翌年の帳簿を開いたときに、開始残高について行うこと（要件定義.md 6章、保存形式.md 4.1）。
//   none: 何もしない
//   apply: この2つのファイルの内容にする（前の年に合わせる・合わせてから fixed にする・fromRevision だけを新しくする）
//   ask: 開始残高を作り直すかを、利用者に聞く
//   conflict: 前の年に合わせられないので、1つも合わせない（conflict は、その原因）
// 年をまたぐカードの引き落としの伝票も、開始残高と同じときに合わせる（両方合わせるか、両方そのままにする。order の回答4）。
// apply の年度のファイルの新しい伝票は、番号と記帳日をまだ持たない（開いている帳簿を置き換える所が入れる）
export type OpeningFollow =
  | { type: 'none' }
  | { type: 'apply'; office: OfficeFile; year: PendingYearFile }
  | { type: 'ask' }
  | { type: 'conflict'; conflict: OpeningConflict }

function hasSameOpenings(a: readonly YearAccount[], b: readonly YearAccount[]): boolean {
  const flatten = (accounts: readonly YearAccount[]): string[] => accounts.flatMap((account) => [account, ...account.subAccounts]).map((item) => `${item.id}:${item.opening}`)
  const left = flatten(a)
  const right = flatten(b)
  return left.length === right.length && left.every((item, index) => item === right[index])
}

// 伝票が、1つも変わっていないか（作り直しは、中身が同じ伝票をそのまま返す）
function hasSameVouchers(a: readonly PendingVoucher[], b: readonly PendingVoucher[]): boolean {
  return a.length === b.length && a.every((voucher, index) => voucher === b[index])
}

// next は開いた翌年の2つのファイル、previous は opening.from が指す前の年の今の内容。carry は、年をまたぐ引き落としを作るのに使うもの。
export function decideOpeningFollow(next: LedgerFiles, previous: YearFile, carry: CardCarry): OpeningFollow {
  const { year } = next
  // 確定済みの年度は変えない。手で入れた開始残高（manual）は、前の年に合わせない
  if (year.status === 'closed' || year.opening.mode === 'manual') return { type: 'none' }
  const isFixed = year.opening.mode === 'fixed'
  // 固めたあとは、前の年が確定し直されるまで何もしない（確定を解除している間は、まだ変わりうる）
  if (isFixed && (previous.status === 'open' || !isOpeningRebuildConfirmationNeeded(year, previous))) return { type: 'none' }

  const matched = matchOpeningToPrevious(next, previous, carry)
  if (!matched.ok) return { type: 'conflict', conflict: matched.conflict }
  // 開始残高も、年をまたぐ引き落とし（伝票と、足すカード）も同じか
  const hasSameBalances = hasSameOpenings(year.accounts, matched.year.accounts) && hasSameVouchers(year.vouchers, matched.year.vouchers) && matched.office.cards === next.office.cards
  if (isFixed) {
    // 確定し直しても開始残高と引き落としが同じなら、聞かずに、元にした revision だけを新しくする
    return hasSameBalances ? { type: 'apply', office: next.office, year: { ...year, opening: matched.year.opening } } : { type: 'ask' }
  }
  const followed: PendingYearFile = previous.status === 'closed' ? { ...matched.year, opening: { ...matched.year.opening, mode: 'fixed' } } : matched.year
  const isUnchanged = hasSameBalances && followed.opening.mode === year.opening.mode && followed.opening.fromRevision === year.opening.fromRevision
  return isUnchanged ? { type: 'none' } : { type: 'apply', office: matched.office, year: followed }
}

// 「開始残高を作り直しますか？」の答えで置き換える内容。rebuild は前の年に合わせ、keep は開始残高を変えずに、元にした revision だけを今の版にする。
export function answerOpeningRebuild(next: LedgerFiles, previous: YearFile, answer: 'rebuild' | 'keep', carry: CardCarry): OpeningFollow {
  if (answer === 'keep') return { type: 'apply', office: next.office, year: { ...next.year, opening: { ...next.year.opening, fromRevision: previous.revision } } }
  const matched = matchOpeningToPrevious(next, previous, carry)
  return matched.ok ? { type: 'apply', office: matched.office, year: matched.year } : { type: 'conflict', conflict: matched.conflict }
}
