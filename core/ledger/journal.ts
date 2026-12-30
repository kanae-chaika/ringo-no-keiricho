// 仕訳日記帳の行・合計・件数（要件定義.md 5.6）。
import { formatCsvDate } from '../io/csv'
import type { HistoryEntry, VoucherEntry, VoucherKind, VoucherLine, VoucherSnapshot, YearFile } from '../model'
import { countVouchersByAccount } from './accountLedger'
import { indexAccounts } from './names'
import type { AccountIndex } from './names'
import { sortVouchersByNo, vouchersInPeriod } from './period'
import type { ConfirmedVoucher, Period } from './period'
import { isSameSnapshotContent } from './voucherContent'

// 並び。date は日付順（同じ日付は no の順、決算整理は最後）、no は入力順（no の順）。
export type JournalOrder = 'date' | 'no'

export type JournalOptions = {
  period: Period
  // null なら、すべての科目
  accountId: string | null
  order: JournalOrder
}

export type JournalEntry = {
  accountId: string
  accountName: string
  subAccountId: string | null
  subAccountName: string | null
  amount: number
}

// 伝票の行1つ。id と kind は、行から入力した画面へ移るために持つ。
export type JournalRow = {
  voucherId: string
  kind: VoucherKind
  no: number
  date: string
  isClosing: boolean
  // 記帳日（YYYY-MM-DD）。帳簿に初めて入った日
  enteredDate: string
  // 帳簿に入ったあとに、内容が変わったことのある伝票か
  isCorrected: boolean
  // 伝票の中で何行目か（1から）。勘定科目で絞っても振り直さない
  lineNo: number
  debit: JournalEntry | null
  credit: JournalEntry | null
  text: string
}

export type Journal = {
  rows: JournalRow[]
  // 出した行の金額の合計
  debitTotal: number
  creditTotal: number
  // 出した行を持つ伝票の数。仕訳は伝票の単位で持つ（保存形式.md 4.3）ので、行の数ではなく伝票の数で数える。
  voucherCount: number
}

function toJournalEntry(entry: VoucherEntry | null, index: AccountIndex): JournalEntry | null {
  if (entry === null) return null
  return {
    accountId: entry.accountId,
    accountName: index.account(entry.accountId).name,
    subAccountId: entry.subAccountId,
    subAccountName: entry.subAccountId === null ? null : index.subAccount(entry.accountId, entry.subAccountId).name,
    amount: entry.amount,
  }
}

// 科目で絞るときは、行の単位で判定する。同じ伝票でも、その科目を持たない行は出さない。
function hasAccount(line: VoucherLine<VoucherEntry>, accountId: string | null): boolean {
  if (accountId === null) return true
  return line.debit?.accountId === accountId || line.credit?.accountId === accountId
}

function sumAmounts(entries: (JournalEntry | null)[]): number {
  return entries.reduce((total, entry) => total + (entry === null ? 0 : entry.amount), 0)
}

// 帳簿に入ったあとに内容が変わったことのある伝票の ID。訂正を取り消して元の内容に戻った伝票も含む。
// 消して同じ内容で戻しただけの伝票は、内容が変わっていないので含まない。
function correctedVoucherIds(history: readonly HistoryEntry[]): Set<string> {
  const corrected = new Set<string>()
  const lastDeleted = new Map<string, VoucherSnapshot>()
  for (const entry of history) {
    if (entry.target !== 'voucher') continue
    if (entry.action === 'edit') corrected.add(entry.id)
    else if (entry.action === 'delete') lastDeleted.set(entry.id, entry.before)
    else {
      const deleted = lastDeleted.get(entry.id)
      if (deleted !== undefined && !isSameSnapshotContent(deleted, entry.after)) corrected.add(entry.id)
    }
  }
  return corrected
}

// 確定した伝票だけを使う。
export function buildJournal(year: YearFile, options: JournalOptions): Journal {
  const index = indexAccounts(year)
  const correctedIds = correctedVoucherIds(year.history)
  const byDate = vouchersInPeriod(year.vouchers, options.period)
  const vouchers: ConfirmedVoucher[] = options.order === 'date' ? byDate : sortVouchersByNo(byDate)
  const rows = vouchers.flatMap((voucher) =>
    voucher.lines
      .map((line, lineIndex) => ({ line, lineNo: lineIndex + 1 }))
      .filter(({ line }) => hasAccount(line, options.accountId))
      .map(({ line, lineNo }) => ({
        voucherId: voucher.id,
        kind: voucher.kind,
        no: voucher.no,
        date: voucher.date,
        isClosing: voucher.closing,
        enteredDate: voucher.enteredAt.slice(0, 10),
        isCorrected: correctedIds.has(voucher.id),
        lineNo,
        debit: toJournalEntry(line.debit, index),
        credit: toJournalEntry(line.credit, index),
        text: line.text,
      })),
  )
  return {
    rows,
    debitTotal: sumAmounts(rows.map((row) => row.debit)),
    creditTotal: sumAmounts(rows.map((row) => row.credit)),
    voucherCount: new Set(rows.map((row) => row.voucherId)).size,
  }
}

// 表の伝票のまとまり（続けて並ぶ、同じ伝票の行）。番号・日付・印・記帳日は、まとまりの最初の行にだけ出す。
// 勘定科目で絞ると伝票の1行目が出ないことがあるので、伝票の1行目ではなく、出した中で最初の行に出す（「訂正済」から履歴へ移れるように）。
export type JournalVoucherGroup = {
  voucherId: string
  kind: VoucherKind
  no: number
  date: string
  isClosing: boolean
  enteredDate: string
  isCorrected: boolean
  rows: JournalRow[]
}

// 行を伝票のまとまりにする。buildJournal は伝票の行を続けて並べるので、続けて並ぶ同じ伝票の行を1つにまとめる。
export function groupJournalRows(rows: readonly JournalRow[]): JournalVoucherGroup[] {
  const groups: JournalVoucherGroup[] = []
  for (const row of rows) {
    const last = groups.at(-1)
    if (last !== undefined && last.voucherId === row.voucherId) {
      last.rows.push(row)
    } else {
      const { voucherId, kind, no, date, isClosing, enteredDate, isCorrected } = row
      groups.push({ voucherId, kind, no, date, isClosing, enteredDate, isCorrected, rows: [row] })
    }
  }
  return groups
}

export type JournalAccountChoice = {
  accountId: string
  accountName: string
}

// 勘定科目で絞るときに選べる勘定科目（order「人が決めたこと」）。期間に確定した仕訳のある勘定科目を、年度の勘定科目の一覧の順で返す。
export function listJournalAccountChoices(year: YearFile, period: Period): JournalAccountChoice[] {
  const index = indexAccounts(year)
  return countVouchersByAccount(year, period)
    .filter((item) => item.count > 0)
    .map((item) => ({ accountId: item.accountId, accountName: index.account(item.accountId).name }))
}

// ---- CSV（要件定義.md 5.6「CSV の書き出し」） ----

const CSV_HEADER = ['番号', '日付', '決算整理', '訂正済', '借方科目', '借方補助科目', '借方金額', '貸方科目', '貸方補助科目', '貸方金額', '摘要', '記帳日']

function csvSide(entry: JournalEntry | null): string[] {
  if (entry === null) return ['', '', '']
  return [entry.accountName, entry.subAccountName ?? '', String(entry.amount)]
}

// 画面に出す行と同じ行を、同じ並びで、行ごとに1行にする。合計の行は入れない。
// 番号・日付・記帳日はどの行にも入れ、「決算整理」「訂正済」は画面の印と同じく、伝票のまとまりの最初の行にだけ入れる。
export function buildJournalCsvRows(journal: Journal): string[][] {
  return [
    CSV_HEADER,
    ...groupJournalRows(journal.rows).flatMap((group) =>
      group.rows.map((row, index) => [
        String(group.no),
        formatCsvDate(group.date),
        index === 0 && group.isClosing ? '決算整理' : '',
        index === 0 && group.isCorrected ? '訂正済' : '',
        ...csvSide(row.debit),
        ...csvSide(row.credit),
        row.text,
        formatCsvDate(group.enteredDate),
      ]),
    ),
  ]
}
