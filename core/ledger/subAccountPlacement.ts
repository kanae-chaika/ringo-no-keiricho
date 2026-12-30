// 補助科目の無い行（と、補助科目に分けていない開始残高）を、補助科目に入れる（要件定義.md 5.1「補助科目の無い行」）。
// 勘定科目に初めて補助科目を足すときと、補助科目のある勘定科目に補助科目の無い行が残っているとき（出納帳の知らせ）に使う。
// 渡された値は書き換えない。
import type { BookCard, Card, CardUse, OfficeFile, PendingVoucher, PendingYearFile, Side, Voucher, YearAccount, YearFile } from '../model'
import { editAccounts } from './accountEdit'
import type { AccountEditContext, AccountEditRejection, AccountLists } from './accountEdit'
import type { LedgerFiles } from './unsavedChanges'
import type { CardRowInput } from './cardInput'
import { buildCashbookVoucher, cashbookRowInputFromVoucher, keptAllocationOf } from './cashbookInput'
import type { CashbookRowInput } from './cashbookInput'
import { isSubAccountMissing } from './names'
import { buildTransferVoucher, transferInputFromVoucher } from './transferInput'
import type { TransferEntryInput, TransferVoucherInput } from './transferInput'

// 補助科目の無い行を入れる「その他」の補助科目
export const OTHER_SUB_ACCOUNT_NAME = 'その他'
export const OTHER_SUB_ACCOUNT_KANA = 'SONOTA'

// 補助科目を足すときに、窓で聞くこと。rowCount は補助科目の無い行の数、opening は勘定科目の開始残高（補助科目を足す前）
export type SubAccountPlacementQuestion = { rowCount: number; opening: number }

// 前からある行を入れる先。added は足す補助科目、other は「その他」
export type SubAccountPlacementTarget = 'added' | 'other'

export type SubAccountPlacementInput = { accountId: string; name: string; kana: string; opening: number; target: SubAccountPlacementTarget }

export type SubAccountPlacementResult =
  // subAccountId は、足した補助科目（知らせから入れたときは、入れた補助科目）
  | { ok: true; office: OfficeFile; year: PendingYearFile; subAccountId: string }
  | { ok: false; reason: AccountEditRejection }

// 補助科目の無い行の知らせ（出納帳の画面）
export type SubAccountRowNotice = { accountId: string; accountName: string; rowCount: number }

// 知らせから行を入れる先の選択肢。subAccountId が null なら、まだ無い「その他」（入れるときに足す）
export type SubAccountRowChoice = { subAccountId: string | null; name: string }

// 行の数に入れない伝票。按分・減価償却の伝票は、元の伝票や設定から作るので、行として数えず、書き換えもしない
function isPlacedVoucher(voucher: Voucher | PendingVoucher): boolean {
  return voucher.kind !== 'allocation' && voucher.kind !== 'depreciation'
}

type EntryTarget = { accountId: string | null; subAccountId: string | null }
type LineTarget = { debit: EntryTarget | null; credit: EntryTarget | null }

// 補助科目に入れる側の記入か。アプリが作り直すたびに補助科目なしに戻る記入は、入れてもあとで外れるので、行として数えず、書き換えもしない。
// 個別の按分の私用分（2行目の事業主貸）と、帳簿にない口座のカードの利用の事業主借（貸方）がこれに当たる
function isPlacedEntry(voucher: Voucher | PendingVoucher, lineIndex: number, side: Side): boolean {
  if (!isPlacedVoucher(voucher)) return false
  if (voucher.kind === 'cardUse') return lineIndex === 0 && side === 'debit'
  return lineIndex === 0 || voucher.kind !== 'cashbook' || voucher.businessPercent === null
}

// 伝票の行を、補助科目に入れる側だけにしたもの（入れない側は null）
function placedLinesOf(voucher: Voucher | PendingVoucher): LineTarget[] {
  return voucher.lines.map((line, lineIndex) => ({
    debit: isPlacedEntry(voucher, lineIndex, 'debit') ? line.debit : null,
    credit: isPlacedEntry(voucher, lineIndex, 'credit') ? line.credit : null,
  }))
}

function isWithoutSubAccount(entry: EntryTarget | null, accountId: string): boolean {
  return entry !== null && entry.accountId === accountId && entry.subAccountId === null
}

function isLineWithoutSubAccount(line: LineTarget, accountId: string): boolean {
  return isWithoutSubAccount(line.debit, accountId) || isWithoutSubAccount(line.credit, accountId)
}

// 伝票が無い、入力途中のカードの利用（カードの画面の行）
function isDraftCardUseWithoutSubAccount(use: CardUse, accountId: string): boolean {
  return use.draft && use.accountId === accountId && use.subAccountId === null
}

// 補助科目の無い行の数。入力途中の伝票の行と、入力途中のカードの利用も数える
export function countRowsWithoutSubAccount(year: YearFile, accountId: string): number {
  return year.vouchers.flatMap(placedLinesOf).filter((line) => isLineWithoutSubAccount(line, accountId)).length + year.cardUses.filter((use) => isDraftCardUseWithoutSubAccount(use, accountId)).length
}

function findYearAccount(year: YearFile, accountId: string): YearAccount {
  const found = year.accounts.find((account) => account.id === accountId)
  if (found === undefined) throw new Error(`勘定科目 ${accountId} が、年度の勘定科目の一覧にない`)
  return found
}

// 足す補助科目に入れた開始残高の残り（補助科目に分けていない開始残高）。
// 勘定科目に開始残高が無いか、打った額が勘定科目の開始残高を超えていれば0（打った額は変えない。超えた分は、勘定科目・補助科目の画面が差額として赤く出す）
function remainingOpeningOf(account: YearAccount, typedOpening: number): number {
  const remaining = account.opening - typedOpening
  return Math.sign(remaining) === Math.sign(account.opening) ? remaining : 0
}

// 初めての補助科目を足すときに、窓で聞くことがあるか。聞くかは、足す前の勘定科目の開始残高で決める
// （足す補助科目に開始残高を全部打っても聞く。入れる先で、残りの開始残高の入れ先が変わるため）。
// 補助科目が既にある・補助科目の無い行も勘定科目の開始残高も無いときは、聞かずに足すので null
export function subAccountPlacementQuestion(year: YearFile, accountId: string): SubAccountPlacementQuestion | null {
  const account = findYearAccount(year, accountId)
  if (account.subAccounts.length > 0) return null
  const rowCount = countRowsWithoutSubAccount(year, accountId)
  if (rowCount === 0 && account.opening === 0) return null
  return { rowCount, opening: account.opening }
}

// 反対側がもう入れる先の補助科目になっている行か。入れると両側が同じ補助科目になり、出納帳の行として直せなくなるので、入れずに残す
function isOppositeOfSub(line: LineTarget, accountId: string, subAccountId: string): boolean {
  return [line.debit, line.credit].some((entry) => entry !== null && entry.accountId === accountId && entry.subAccountId === subAccountId)
}

// 補助科目だけが足りなかった入力途中の伝票を、確定した伝票にする（行を離れたときと同じ決まりで調べる）。まだ足りない欄があれば、入力途中のまま
function confirmIfComplete(year: YearFile, voucher: PendingVoucher): PendingVoucher {
  if (!voucher.draft) return voucher
  if (voucher.kind === 'transfer' || voucher.kind === 'import') {
    const rebuilt = buildTransferVoucher(year, transferInputFromVoucher(voucher), voucher)
    return rebuilt.draft ? voucher : rebuilt
  }
  if (voucher.kind !== 'cashbook' || voucher.lines.length !== 1) return voucher
  const { debit, credit } = voucher.lines[0]
  if (debit === null || credit === null || [debit, credit].some((entry) => isSubAccountMissing(year, entry.accountId, entry.subAccountId))) return voucher
  const tabEntry = [debit, credit].find((entry) => year.accounts.some((account) => account.id === entry.accountId && account.category === 'cash'))
  if (tabEntry === undefined || tabEntry.accountId === null) return voucher
  const tab = { accountId: tabEntry.accountId, subAccountId: tabEntry.subAccountId, accountName: tabEntry.accountName, subAccountName: tabEntry.subAccountName }
  const input = cashbookRowInputFromVoucher(voucher, tab, year)
  if (input === null) return voucher
  const rebuilt = buildCashbookVoucher(year, tab, input, voucher, keptAllocationOf(year, voucher.id))
  return rebuilt.draft ? voucher : rebuilt
}

// 補助科目の無い行・カードの利用・カードの引き落とし口座を、入れる先の補助科目に書き換える
function placeRows(files: LedgerFiles, accountId: string, sub: { id: string; name: string }): { office: OfficeFile; year: PendingYearFile } {
  const vouchers = files.year.vouchers.map((voucher): PendingVoucher => {
    const placedLines = placedLinesOf(voucher)
    if (!placedLines.some((line, lineIndex) => isLineWithoutSubAccount(line, accountId) && !isOppositeOfSub(voucher.lines[lineIndex], accountId, sub.id))) return voucher
    const placeEntry = <E extends EntryTarget & { subAccountName: string | null }>(entry: E | null, lineIndex: number, side: Side): E | null =>
      entry !== null && isWithoutSubAccount(placedLines[lineIndex][side], accountId) && !isOppositeOfSub(voucher.lines[lineIndex], accountId, sub.id)
        ? { ...entry, subAccountId: sub.id, subAccountName: sub.name }
        : entry
    const placed = {
      ...voucher,
      lines: voucher.lines.map((line, lineIndex) => ({ ...line, debit: placeEntry(line.debit, lineIndex, 'debit'), credit: placeEntry(line.credit, lineIndex, 'credit') })),
    } as PendingVoucher
    return confirmIfComplete(files.year, placed)
  })
  const cardUses = files.year.cardUses.map((use) => (use.accountId === accountId && use.subAccountId === null ? { ...use, subAccountId: sub.id } : use))
  const isPayFromWithoutSubAccount = (card: Card): card is BookCard => card.payFrom.type === 'book' && card.payFrom.accountId === accountId && card.payFrom.subAccountId === null
  const hasCardChange = files.office.cards.some(isPayFromWithoutSubAccount)
  const cards = hasCardChange
    ? files.office.cards.map((card): Card => (isPayFromWithoutSubAccount(card) ? { ...card, payFrom: { ...card.payFrom, subAccountId: sub.id } } : card))
    : files.office.cards
  return {
    office: hasCardChange ? { ...files.office, cards } : files.office,
    year: { ...files.year, vouchers, cardUses },
  }
}

function withAccounts(files: LedgerFiles, lists: AccountLists): LedgerFiles {
  return {
    office: lists.office === files.office.accounts ? files.office : { ...files.office, accounts: [...lists.office] },
    year: lists.year === files.year.accounts ? files.year : { ...files.year, accounts: [...lists.year] },
  }
}

function addedSubId(before: AccountLists, after: AccountLists, accountId: string, name: string): string {
  const account = after.year.find((item) => item.id === accountId)
  const beforeIds = before.year.find((item) => item.id === accountId)?.subAccounts.map((sub) => sub.id) ?? []
  const added = account?.subAccounts.find((sub) => sub.name === name && !beforeIds.includes(sub.id))
  if (added === undefined) throw new Error(`足した補助科目 ${name} が、勘定科目 ${accountId} にない`)
  return added.id
}

// 聞くことが無くても、カードの引き落とし口座が、補助科目を足す勘定科目を補助科目なしで指しているか。
// そのまま足すと、これから作る引き落としの行が補助科目なしになるので、足す補助科目に合わせる
export function isPayFromPlacementNeeded(office: OfficeFile, year: YearFile, accountId: string): boolean {
  return (
    findYearAccount(year, accountId).subAccounts.length === 0 &&
    subAccountPlacementQuestion(year, accountId) === null &&
    office.cards.some((card) => card.payFrom.type === 'book' && card.payFrom.accountId === accountId && card.payFrom.subAccountId === null)
  )
}

// 初めての補助科目を足し、前からある行と、分けていない開始残高を、選んだ補助科目に入れる。勘定科目の開始残高は変えない。
// added なら足す補助科目に入れる。other なら「その他」の補助科目も足して、そこへ入れる（足す補助科目の名前が「その他」なら、その補助科目に入れる）。
export function buildSubAccountPlacement(files: LedgerFiles, input: SubAccountPlacementInput, context: AccountEditContext): SubAccountPlacementResult {
  const account = findYearAccount(files.year, input.accountId)
  const remainingOpening = remainingOpeningOf(account, input.opening)
  const isIntoAdded = input.target === 'added' || input.name === OTHER_SUB_ACCOUNT_NAME
  const before: AccountLists = { office: files.office.accounts, year: files.year.accounts }
  const added = editAccounts(
    before,
    { type: 'addSubAccount', accountId: input.accountId, name: input.name, kana: input.kana, opening: isIntoAdded ? input.opening + remainingOpening : input.opening },
    context,
  )
  if (!added.ok) return added
  const subAccountId = addedSubId(before, added, input.accountId, input.name)
  let lists: AccountLists = added
  let placedSub = { id: subAccountId, name: input.name }
  if (!isIntoAdded) {
    const other = editAccounts(lists, { type: 'addSubAccount', accountId: input.accountId, name: OTHER_SUB_ACCOUNT_NAME, kana: OTHER_SUB_ACCOUNT_KANA, opening: remainingOpening }, context)
    if (!other.ok) return other
    placedSub = { id: addedSubId(lists, other, input.accountId, OTHER_SUB_ACCOUNT_NAME), name: OTHER_SUB_ACCOUNT_NAME }
    lists = other
  }
  const placed = placeRows(withAccounts(files, lists), input.accountId, placedSub)
  return { ok: true, ...placed, subAccountId }
}

// 前からある行を入れた補助科目
export type PlacedRows = { accountId: string; subAccountId: string }

// 画面が持つ入力（出納帳の行・カードの利用・振替伝票）に、前からある行を入れた補助科目を当てる。入れた勘定科目の、補助科目の無い記入だけを変える。
// 画面が、入力を比べる元（開いたときの入力）を、帳簿と同じにするのと、開いている振替伝票のまだ保存していない記入を、帳簿の行と同じ補助科目にするのに使う
export function placeCashbookRowInput(input: CashbookRowInput, placed: PlacedRows): CashbookRowInput {
  return input.counterpartAccountId === placed.accountId && input.subAccountId === null ? { ...input, subAccountId: placed.subAccountId } : input
}

export function placeCardRowInput(input: CardRowInput, placed: PlacedRows): CardRowInput {
  return input.accountId === placed.accountId && input.subAccountId === null ? { ...input, subAccountId: placed.subAccountId } : input
}

export function placeTransferInput(input: TransferVoucherInput, placed: PlacedRows): TransferVoucherInput {
  const placeEntry = (entry: TransferEntryInput): TransferEntryInput =>
    entry.accountId === placed.accountId && entry.subAccountId === null ? { ...entry, subAccountId: placed.subAccountId } : entry
  return { ...input, lines: input.lines.map((line) => ({ ...line, debit: placeEntry(line.debit), credit: placeEntry(line.credit) })) }
}

// 表示が真の補助科目がある勘定科目か（出納帳のタブが補助科目ごとに出る勘定科目）
function hasVisibleSubAccounts(account: YearAccount): boolean {
  return account.subAccounts.some((sub) => sub.visible)
}

// 出納帳の画面に出す、補助科目の無い行の知らせ。出納帳のタブが補助科目ごとに出る勘定科目のうち、補助科目の無い行があるもの
export function listSubAccountRowNotices(year: YearFile): SubAccountRowNotice[] {
  return year.accounts
    .filter((account) => account.category === 'cash' && account.visible && hasVisibleSubAccounts(account))
    .map((account) => ({ accountId: account.id, accountName: account.name, rowCount: countRowsWithoutSubAccount(year, account.id) }))
    .filter((notice) => notice.rowCount > 0)
}

// 伝票の補助科目の無い行が出ている知らせの、勘定科目の ID（知らせの順）。
// 伝票を指定して出納帳を開いたときに、伝票の行が補助科目に入るまでタブに出ないので、どの知らせから入れたら伝票の行を出せるかを決めるのに使う
export function subAccountRowNoticeAccountIdsOf(year: YearFile, voucherId: string): string[] {
  const voucher = year.vouchers.find((item) => item.id === voucherId)
  if (voucher === undefined) return []
  const lines = placedLinesOf(voucher)
  return listSubAccountRowNotices(year)
    .map((notice) => notice.accountId)
    .filter((accountId) => lines.some((line) => isLineWithoutSubAccount(line, accountId)))
}

// 補助科目の無い行のうち、その補助科目に入れられるものがあるか
function hasRowsToPlace(year: YearFile, accountId: string, subAccountId: string): boolean {
  return (
    year.cardUses.some((use) => isDraftCardUseWithoutSubAccount(use, accountId)) ||
    year.vouchers.some((voucher) =>
      placedLinesOf(voucher).some((line, lineIndex) => isLineWithoutSubAccount(line, accountId) && !isOppositeOfSub(voucher.lines[lineIndex], accountId, subAccountId)),
    )
  )
}

// 知らせから行を入れる先の選択肢。表示が真の補助科目と「その他」。表示が真の「その他」があれば、それを「その他」として使う。
// 残っている行が、どれも反対側がその補助科目で入れられないときは、その補助科目を出さない
export function listSubAccountRowChoices(year: YearFile, accountId: string): SubAccountRowChoice[] {
  const visibleSubs = findYearAccount(year, accountId).subAccounts.filter((sub) => sub.visible)
  const choices = visibleSubs.filter((sub) => hasRowsToPlace(year, accountId, sub.id)).map((sub) => ({ subAccountId: sub.id, name: sub.name }))
  return visibleSubs.some((sub) => sub.name === OTHER_SUB_ACCOUNT_NAME) ? choices : [...choices, { subAccountId: null, name: OTHER_SUB_ACCOUNT_NAME }]
}

// 補助科目の無い行を、選んだ補助科目に入れる。subAccountId が null なら「その他」に入れる
// （「その他」の補助科目が無ければ開始残高0で足し、表示が外れていれば表示を付ける）。開始残高は動かさない
export function buildRowsPlacement(files: LedgerFiles, accountId: string, subAccountId: string | null, context: AccountEditContext): SubAccountPlacementResult {
  const before: AccountLists = { office: files.office.accounts, year: files.year.accounts }
  let lists: AccountLists = before
  let target = subAccountId === null ? undefined : findYearAccount(files.year, accountId).subAccounts.find((sub) => sub.id === subAccountId)
  if (subAccountId === null) {
    target = findYearAccount(files.year, accountId).subAccounts.find((sub) => sub.name === OTHER_SUB_ACCOUNT_NAME)
    if (target === undefined) {
      const other = editAccounts(before, { type: 'addSubAccount', accountId, name: OTHER_SUB_ACCOUNT_NAME, kana: OTHER_SUB_ACCOUNT_KANA, opening: 0 }, context)
      if (!other.ok) return other
      lists = other
      target = findYearAccount({ ...files.year, accounts: [...other.year] }, accountId).subAccounts.find((sub) => sub.id === addedSubId(before, other, accountId, OTHER_SUB_ACCOUNT_NAME))
    } else if (!target.visible) {
      const shown = editAccounts(before, { type: 'setVisible', id: target.id, isVisible: true }, context)
      if (!shown.ok) return shown
      lists = shown
    }
  }
  if (target === undefined) throw new Error(`補助科目 ${String(subAccountId)} が、勘定科目 ${accountId} にない`)
  const placed = placeRows(withAccounts(files, lists), accountId, { id: target.id, name: target.name })
  return { ok: true, ...placed, subAccountId: target.id }
}
