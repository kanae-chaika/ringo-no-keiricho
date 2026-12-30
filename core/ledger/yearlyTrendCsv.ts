// 年間推移試算表の CSV の行（要件定義.md 5.6「CSV の書き出し」）。
// 画面で見ている表だけを、画面と同じ列・行の並びで書き出す。見出しの行も入れ、金額の欄は空にする。
// まだ入力のない月の欄は空。金額はカンマ無しの数字。
import type { Statement } from '../model'
import { YEARLY_TREND_COLUMN_LABELS } from './yearlyTrend'
import type { YearlyTrend } from './yearlyTrend'

// 金額の欄の文字。null（まだ入力のない月）は空
const amountText = (amount: number | null): string => (amount === null ? '' : String(amount))

export function buildYearlyTrendCsvRows(trend: YearlyTrend, statement: Statement): string[][] {
  const header = [...YEARLY_TREND_COLUMN_LABELS[statement]]
  const blankAmounts = header.slice(1).map(() => '')
  if (statement === 'balanceSheet') {
    return [
      header,
      ...trend.balanceSheet.map((row) => {
        if (row.type === 'heading') return [row.name, ...blankAmounts]
        const { opening, months, closing } = row.amounts
        return [row.name, amountText(opening), ...months.map(amountText), amountText(closing)]
      }),
    ]
  }
  return [
    header,
    ...trend.incomeStatement.map((row) => {
      if (row.type === 'heading') return [row.name, ...blankAmounts]
      const { months, closing, total } = row.amounts
      return [row.name, ...months.map(amountText), amountText(closing), amountText(total)]
    }),
  ]
}
