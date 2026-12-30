import { describe, expect, it } from 'vitest'
import { csvFileName } from '@core/io'

// 年間推移試算表の CSV の名前の初めの値（Issue 旧#52、order「CSV・PDF のファイル名は core/io/exportFileName.ts の関数で作る」）。
// 期間はいつも1年分なので、年だけを付ける。最後の部分は、画面で見ている表。
const BOOK = { officeName: 'サンプル事業所', year: 2027 } as const

describe('年間推移試算表の CSV の名前', () => {
  it.each([
    ['balanceSheet', '2027年_サンプル事業所_年間推移試算表_貸借対照表.csv'],
    ['incomeStatement', '2027年_サンプル事業所_年間推移試算表_損益計算書.csv'],
  ] as const)('%s: %s', (statement, expected) => {
    expect(csvFileName({ ...BOOK, type: 'yearlyTrend', statement })).toBe(expected)
  })

  it('事業所の名前が空なら、その部分を入れない', () => {
    expect(csvFileName({ officeName: '', year: 2027, type: 'yearlyTrend', statement: 'incomeStatement' })).toBe('2027年_年間推移試算表_損益計算書.csv')
  })
})
