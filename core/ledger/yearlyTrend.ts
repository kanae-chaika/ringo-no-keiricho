// 年間推移試算表（要件定義.md 5.6、docs/design/SuiiBS.dc.html・Suii.dc.html、Issue 旧#52）。
// 貸借対照表と損益計算書の月ごとの金額を、1年分並べる。金額は buildTrialBalance を月・決算整理・全期間で呼んだ結果から作り、同じ集計を別に書かない。
// 行の並び・合計・計算の行・白色申告の名前は、合計残高試算表（全期間・取引のない勘定科目を隠す）と同じ。
import type { Statement, StatementFormulaKey, TotalKey, YearFile } from '../model'
import { isInactiveBalance } from './balance'
import { confirmedVouchers } from './period'
import type { Period } from './period'
import { buildTrialBalance } from './trialBalance'
import type { TrialBalance, TrialBalanceRow } from './trialBalance'

const MONTH_NUMBERS = Array.from({ length: 12 }, (_, index) => index + 1)
const MONTH_LABELS = MONTH_NUMBERS.map((month) => `${month}月`)

// 列の見出し（画面と CSV で同じものを使う）。貸借対照表は開始残高・各月・決算整理、損益計算書は各月・決算整理・合計
export const YEARLY_TREND_COLUMN_LABELS: Readonly<Record<Statement, readonly string[]>> = {
  balanceSheet: ['勘定科目', '開始残高', ...MONTH_LABELS, '決算整理'],
  incomeStatement: ['勘定科目', ...MONTH_LABELS, '決算整理', '合計'],
}

// 貸借対照表の行の金額。opening は年度の開始残高、months は各月の終わりの残高、closing は決算整理後の残高。
// months の値が null の月は、まだ入力のない月（画面では空欄）
export type YearlyTrendBalanceAmounts = { opening: number; months: (number | null)[]; closing: number }

// 損益計算書の行の金額。months は各月の増減（年度の開始からの累計ではない）、closing は決算整理の増減、total は1年の合計
export type YearlyTrendIncomeAmounts = { months: (number | null)[]; closing: number; total: number }

// 行。種類と accountId・key・name は合計残高試算表の行と同じ。勘定科目の行は accountId で元帳へたどる
export type YearlyTrendRow<Amounts> =
  | { type: 'heading'; name: string }
  | { type: 'account'; accountId: string; name: string; amounts: Amounts }
  | { type: 'total'; key: TotalKey; name: string; amounts: Amounts }
  | { type: 'formula'; key: StatementFormulaKey; name: string; amounts: Amounts }

export type YearlyTrend = {
  balanceSheet: YearlyTrendRow<YearlyTrendBalanceAmounts>[]
  incomeStatement: YearlyTrendRow<YearlyTrendIncomeAmounts>[]
}

// 金額の欄の値（列の順）。貸借対照表は開始残高・各月・決算整理、損益計算書は各月・決算整理・合計
export function yearlyTrendAmounts(row: YearlyTrendRow<YearlyTrendBalanceAmounts | YearlyTrendIncomeAmounts>): (number | null)[] | null {
  if (row.type === 'heading') return null
  const amounts = row.amounts
  if ('opening' in amounts) return [amounts.opening, ...amounts.months, amounts.closing]
  return [...amounts.months, amounts.closing, amounts.total]
}

type AmountRow = Exclude<TrialBalanceRow, { type: 'heading' }>

// 行を見分ける値。勘定科目は id、合計の行と計算の行は key（同じ key の計算の行が2つあるので、位置と組で比べる）
function rowLabel(row: AmountRow): string {
  switch (row.type) {
    case 'account':
      return `account:${row.accountId}`
    case 'total':
      return `total:${row.key}`
    case 'formula':
      return `formula:${row.key}`
  }
}

// 期間ごとの結果の、同じ位置の行。隠す科目を出す設定で作るので、どの期間でも行の並びは同じになる
function sameRow(rows: readonly TrialBalanceRow[], index: number, expected: AmountRow): AmountRow {
  const row = rows[index]
  if (row === undefined || row.type === 'heading' || rowLabel(row) !== rowLabel(expected)) {
    throw new Error(`期間ごとの合計残高試算表で、${index}行目（${expected.name}）の並びが違います`)
  }
  return row
}

// 確定した、決算整理でない伝票がある最後の月。そうした伝票が無ければ 0（全部の月が、まだ入力のない月）。
// 決算整理の伝票は、日付が12月31日でも月に数えない。入力途中の伝票は数えない
function lastEnteredMonth(year: YearFile): number {
  return confirmedVouchers(year.vouchers).reduce((last, voucher) => (voucher.closing ? last : Math.max(last, Number(voucher.date.slice(5, 7)))), 0)
}

// 全期間の行の並び（取引のない勘定科目を除く）に、月・決算整理の金額を合わせて行を作る
function buildRows<Amounts>(
  all: readonly TrialBalanceRow[],
  pick: (statement: TrialBalance) => readonly TrialBalanceRow[],
  months: readonly TrialBalance[],
  closing: TrialBalance,
  toAmounts: (all: AmountRow, months: readonly (AmountRow | null)[], closing: AmountRow) => Amounts,
  lastMonth: number,
): YearlyTrendRow<Amounts>[] {
  const rows: YearlyTrendRow<Amounts>[] = []
  all.forEach((row, index) => {
    if (row.type === 'heading') {
      rows.push(row)
      return
    }
    if (row.type === 'account' && isInactiveBalance(row.amounts)) return
    const monthRows = months.map((month, monthIndex) => (monthIndex < lastMonth ? sameRow(pick(month), index, row) : null))
    rows.push(withAmounts(row, toAmounts(row, monthRows, sameRow(pick(closing), index, row))))
  })
  return rows
}

// 合計残高試算表の行の種類・accountId・key・name を引き継ぎ、金額だけを入れ替える
function withAmounts<Amounts>(row: AmountRow, amounts: Amounts): YearlyTrendRow<Amounts> {
  switch (row.type) {
    case 'account':
      return { type: 'account', accountId: row.accountId, name: row.name, amounts }
    case 'total':
      return { type: 'total', key: row.key, name: row.name, amounts }
    case 'formula':
      return { type: 'formula', key: row.key, name: row.name, amounts }
  }
}

// 年間推移試算表を作る。確定した伝票だけを使う（buildTrialBalance と同じ）
export function buildYearlyTrend(year: YearFile): YearlyTrend {
  // 隠す科目も出して作り、どの期間でも行の並びをそろえる（取引のない勘定科目は、全期間の金額で除く）
  const trialBalanceOf = (period: Period): TrialBalance => buildTrialBalance(year, { period, isInactiveHidden: false })
  const all = trialBalanceOf({ type: 'all' })
  const months = MONTH_NUMBERS.map((month) => trialBalanceOf({ type: 'month', month }))
  const closing = trialBalanceOf({ type: 'closing' })
  const lastMonth = lastEnteredMonth(year)

  return {
    balanceSheet: buildRows(
      all.balanceSheet,
      (statement) => statement.balanceSheet,
      months,
      closing,
      (whole, monthRows): YearlyTrendBalanceAmounts => ({
        opening: whole.amounts.opening,
        months: monthRows.map((row) => (row === null ? null : row.amounts.ending)),
        closing: whole.amounts.ending,
      }),
      lastMonth,
    ),
    incomeStatement: buildRows(
      all.incomeStatement,
      (statement) => statement.incomeStatement,
      months,
      closing,
      (whole, monthRows, closingRow): YearlyTrendIncomeAmounts => ({
        months: monthRows.map((row) => (row === null ? null : row.amounts.ending - row.amounts.opening)),
        closing: closingRow.amounts.ending - closingRow.amounts.opening,
        total: whole.amounts.ending,
      }),
      lastMonth,
    ),
  }
}
