import { describe, expect, it } from 'vitest'
import { buildYearlyTrend, buildYearlyTrendCsvRows } from '@core/ledger'
import { createTrialBalanceYear } from './fixtures/trialBalanceBook'

// 年間推移試算表の CSV の行（Issue 旧#52、要件定義.md 5.6「CSV の書き出し」）。列・見出しの行・空欄・金額の形を確かめる。
// 画面と同じ行になることは、画面のテスト（tests/app/yearly-trend-page.test.ts）で確かめる。
const MONTHS = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']
const blanks = (count: number): string[] => Array<string>(count).fill('')

describe('buildYearlyTrendCsvRows', () => {
  it('貸借対照表の列は 勘定科目・開始残高・1月〜12月・決算整理。金額はカンマ無しで、まだ入力のない月は空', () => {
    const rows = buildYearlyTrendCsvRows(buildYearlyTrend(createTrialBalanceYear()), 'balanceSheet')

    expect(rows[0]).toEqual(['勘定科目', '開始残高', ...MONTHS, '決算整理'])
    expect(rows[1]).toEqual(['現金', '0', '290000', '285000', ...blanks(10), '285000'])
    expect(rows).toContainEqual(['資産の部合計', '1472000', '1762000', '1697000', ...blanks(10), '1701000'])
  })

  it('損益計算書の列は 勘定科目・1月〜12月・決算整理・合計。見出しの行は金額の欄を空にする', () => {
    const rows = buildYearlyTrendCsvRows(buildYearlyTrend(createTrialBalanceYear()), 'incomeStatement')

    expect(rows[0]).toEqual(['勘定科目', ...MONTHS, '決算整理', '合計'])
    expect(rows[1]).toEqual(['収入金額', ...blanks(14)])
    expect(rows[2]).toEqual(['売上高', '500000', '0', ...blanks(10), '0', '500000'])
    expect(rows.at(-1)).toEqual(['青色申告控除前所得', '290000', '-65000', ...blanks(10), '4000', '229000'])
  })

  it.each(['balanceSheet', 'incomeStatement'] as const)('%s は、どの行も列の数が見出しの行と同じ', (statement) => {
    const rows = buildYearlyTrendCsvRows(buildYearlyTrend(createTrialBalanceYear()), statement)

    expect(rows.map((row) => row.length)).toEqual(rows.map(() => 15))
  })
})
