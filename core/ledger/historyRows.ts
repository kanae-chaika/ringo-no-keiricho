// 訂正・削除の履歴の一覧の行と、絞り込み（要件定義.md 5.10、保存形式.md 4.7）。
// 日時・日付・方法の見せ方は決めず、値のまま返す。
import type {
  AccountNameSnapshot,
  DraftVoucherEntry,
  HistoryCause,
  HistoryEntry,
  OpeningSnapshot,
  VoucherEntry,
  VoucherKind,
  VoucherSnapshot,
  YearFile,
} from '../model'

// 日付の条件。期間は、始めの日と終わりの日（YYYY-MM-DD）を含む。
// 操作した日は年度の翌年にもなるので、月は年と組で持つ。
export type HistoryDateFilter = { type: 'all' } | { type: 'month'; year: number; month: number } | { type: 'range'; from: string; to: string }

// 絞り込み。3つの条件のすべてに合う履歴だけを出す。
export type HistoryFilter = {
  operatedDate: HistoryDateFilter
  // 変更前か変更後の、どちらかの日付が合えばよい。日付の無い履歴（開始残高・名前・年度など）は、all のときだけ出す
  voucherDate: HistoryDateFilter
  // 伝票番号。null なら絞らない
  no: number | null
}

// 伝票の行の借方・貸方。名前は、履歴に残した時点のもの。
export type HistoryVoucherEntry = {
  accountName: string | null
  subAccountName: string | null
  amount: number | null
  isAccountChanged: boolean
  isSubAccountChanged: boolean
  isAmountChanged: boolean
}

export type HistoryVoucherLine = {
  debit: HistoryVoucherEntry | null
  credit: HistoryVoucherEntry | null
  text: string
  isTextChanged: boolean
}

export type HistoryVoucherContent = {
  date: string | null
  isDateChanged: boolean
  isClosing: boolean
  isDraft: boolean
  lines: HistoryVoucherLine[]
}

type HistoryRowCommon = {
  seq: number
  // 操作した日時
  at: string
  cause: HistoryCause
}

type VoucherHistoryRow = HistoryRowCommon & {
  no: number
  // 番号から開ける伝票。今の帳簿に無い伝票と、入力した画面の無い伝票は null
  openTarget: { voucherId: string; kind: VoucherKind } | null
}

type AccountHistoryRow = HistoryRowCommon & {
  no: null
  // 補助科目の履歴なら、親の勘定科目の今の名前。勘定科目の履歴と、今は一覧に無い補助科目の履歴は null
  parentName: string | null
}

export type HistoryRow =
  | (VoucherHistoryRow & { type: 'correction'; before: HistoryVoucherContent; after: HistoryVoucherContent })
  | (VoucherHistoryRow & { type: 'deletion'; before: HistoryVoucherContent; after: null })
  | (VoucherHistoryRow & { type: 'restoration'; before: null; after: HistoryVoucherContent })
  | (AccountHistoryRow & { type: 'opening'; before: OpeningSnapshot; after: OpeningSnapshot })
  | (AccountHistoryRow & { type: 'accountName'; before: AccountNameSnapshot; after: AccountNameSnapshot })
  | (HistoryRowCommon & { type: 'yearClose' | 'yearReopen'; no: null; before: null; after: null })

type SnapshotLine = VoucherSnapshot['lines'][number]
type SnapshotEntry = VoucherEntry | DraftVoucherEntry

// 足した行・消した行と比べる、何も入っていない行
const BLANK_LINE: SnapshotLine = { debit: null, credit: null, text: '' }

function isInDateFilter(date: string, filter: HistoryDateFilter): boolean {
  switch (filter.type) {
    case 'all':
      return true
    case 'month':
      return date.slice(0, 7) === `${filter.year}-${String(filter.month).padStart(2, '0')}`
    case 'range':
      return filter.from <= date && date <= filter.to
  }
}

function hasVoucherDateIn(entry: HistoryEntry, filter: HistoryDateFilter): boolean {
  if (filter.type === 'all') return true
  if (entry.target !== 'voucher') return false
  return [entry.before, entry.after].some((snapshot) => snapshot !== null && snapshot.date !== null && isInDateFilter(snapshot.date, filter))
}

function isInFilter(entry: HistoryEntry, filter: HistoryFilter): boolean {
  return (
    isInDateFilter(entry.at.slice(0, 10), filter.operatedDate) &&
    hasVoucherDateIn(entry, filter.voucherDate) &&
    (filter.no === null || entry.no === filter.no)
  )
}

function countSameValues(a: readonly unknown[], b: readonly unknown[]): number {
  return a.filter((value, index) => value !== null && value !== '' && value === b[index]).length
}

function lineValues(line: SnapshotLine): (string | number | null)[] {
  const entryValues = (entry: SnapshotEntry | null) => (entry === null ? [null, null, null] : [entry.accountId, entry.subAccountId, entry.amount])
  return [line.text, ...entryValues(line.debit), ...entryValues(line.credit)]
}

// 行の組み合わせの良さ。完全に同じ行の組の数を先に比べ、同じなら、同じ値の数の合計を比べる。
// 値の数の合計だけで比べると、似た行どうしの組がいくつかできるほうが選ばれて、変えていない行が別の行と組になることがあるため。
type MatchScore = { identicalLineCount: number; sameValueCount: number }

function compareScores(a: MatchScore, b: MatchScore): number {
  return a.identicalLineCount - b.identicalLineCount || a.sameValueCount - b.sameValueCount
}

// 訂正の前と後の行を、順番を保ったまま、いちばん良い組にして、それぞれの行の相手を返す。
// 何行目かだけで比べると、途中の行を足した・消したときに、後ろの行がすべて変わったことになるため。相手の無い行は、空の行を相手にする。
function matchLines(before: readonly SnapshotLine[], after: readonly SnapshotLine[]): { beforePartners: SnapshotLine[]; afterPartners: SnapshotLine[] } {
  const beforeValues = before.map(lineValues)
  const afterValues = after.map(lineValues)
  // best[i][j] は、前の i 行目から後ろと、後の j 行目から後ろだけで組を作ったときの、いちばん良い組み合わせの良さ
  const best = Array.from({ length: before.length + 1 }, () => new Array<MatchScore>(after.length + 1).fill({ identicalLineCount: 0, sameValueCount: 0 }))
  const pairedScore = (i: number, j: number): MatchScore => {
    const rest = best[i + 1][j + 1]
    const isIdentical = beforeValues[i].every((value, index) => value === afterValues[j][index])
    return {
      identicalLineCount: rest.identicalLineCount + (isIdentical ? 1 : 0),
      sameValueCount: rest.sameValueCount + countSameValues(beforeValues[i], afterValues[j]),
    }
  }
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      best[i][j] = [best[i + 1][j], best[i][j + 1]].reduce((a, b) => (compareScores(b, a) > 0 ? b : a), pairedScore(i, j))
    }
  }

  const beforePartners = before.map(() => BLANK_LINE)
  const afterPartners = after.map(() => BLANK_LINE)
  let i = 0
  let j = 0
  while (i < before.length && j < after.length) {
    // 良さが同じなら、組にするほうを選ぶ
    if (compareScores(pairedScore(i, j), best[i][j]) === 0) {
      beforePartners[i] = after[j]
      afterPartners[j] = before[i]
      i += 1
      j += 1
    } else if (compareScores(best[i + 1][j], best[i][j]) === 0) {
      i += 1
    } else {
      j += 1
    }
  }
  return { beforePartners, afterPartners }
}

// 科目は ID で比べる（名前だけが変わったものは、伝票の訂正ではないため）。
function toVoucherEntry(entry: SnapshotEntry | null, partner: SnapshotEntry | null): HistoryVoucherEntry | null {
  if (entry === null) return null
  const { accountId, subAccountId, amount } = partner ?? { accountId: null, subAccountId: null, amount: null }
  return {
    accountName: entry.accountName,
    subAccountName: entry.subAccountName,
    amount: entry.amount,
    isAccountChanged: entry.accountId !== accountId,
    isSubAccountChanged: entry.subAccountId !== subAccountId,
    isAmountChanged: entry.amount !== amount,
  }
}

function toContent(snapshot: VoucherSnapshot, partnerDate: string | null, partnerLines: readonly SnapshotLine[]): HistoryVoucherContent {
  return {
    date: snapshot.date,
    isDateChanged: snapshot.date !== partnerDate,
    isClosing: snapshot.closing,
    isDraft: snapshot.draft,
    lines: snapshot.lines.map((line, index) => {
      const partner = partnerLines[index]
      return {
        debit: toVoucherEntry(line.debit, partner.debit),
        credit: toVoucherEntry(line.credit, partner.credit),
        text: line.text,
        isTextChanged: line.text !== partner.text,
      }
    }),
  }
}

// 削除と復元の伝票の中身。比べる相手が無いので、自分自身と比べて、変わった所の無い形にする。
function toUnchangedContent(snapshot: VoucherSnapshot): HistoryVoucherContent {
  return toContent(snapshot, snapshot.date, snapshot.lines)
}

function toRow(entry: HistoryEntry, voucherKinds: ReadonlyMap<string, VoucherKind>, parentNames: ReadonlyMap<string, string>): HistoryRow {
  const common = { seq: entry.seq, at: entry.at, cause: entry.cause }
  switch (entry.target) {
    case 'voucher': {
      const kind = voucherKinds.get(entry.id)
      const openTarget = kind === undefined ? null : { voucherId: entry.id, kind }
      const voucherCommon = { ...common, no: entry.no, openTarget }
      switch (entry.action) {
        case 'edit': {
          const { before, after } = entry
          const { beforePartners, afterPartners } = matchLines(before.lines, after.lines)
          return {
            ...voucherCommon,
            type: 'correction',
            before: toContent(before, after.date, beforePartners),
            after: toContent(after, before.date, afterPartners),
          }
        }
        case 'delete':
          return { ...voucherCommon, type: 'deletion', before: toUnchangedContent(entry.before), after: null }
        case 'restore':
          return { ...voucherCommon, type: 'restoration', before: null, after: toUnchangedContent(entry.after) }
        default:
          return entry satisfies never
      }
    }
    case 'opening':
      return { ...common, type: 'opening', no: null, parentName: parentNames.get(entry.id) ?? null, before: entry.before, after: entry.after }
    case 'account':
      return { ...common, type: 'accountName', no: null, parentName: parentNames.get(entry.id) ?? null, before: entry.before, after: entry.after }
    case 'year':
      switch (entry.action) {
        case 'close':
          return { ...common, type: 'yearClose', no: null, before: null, after: null }
        case 'reopen':
          return { ...common, type: 'yearReopen', no: null, before: null, after: null }
        default:
          return entry satisfies never
      }
    default:
      return entry satisfies never
  }
}

// 絞り込みに合う履歴の行を、新しい操作を上にして返す。元の配列は変えない。
export function buildHistoryRows(year: YearFile, filter: HistoryFilter): HistoryRow[] {
  const voucherKinds = new Map(year.vouchers.map((voucher) => [voucher.id, voucher.kind]))
  // 補助科目の ID から、親の勘定科目の名前を引く表
  const parentNames = new Map(year.accounts.flatMap((account) => account.subAccounts.map((sub) => [sub.id, account.name] as const)))
  return year.history
    .filter((entry) => isInFilter(entry, filter))
    .sort((a, b) => b.seq - a.seq)
    .map((entry) => toRow(entry, voucherKinds, parentNames))
}
