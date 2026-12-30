import { describe, expect, it } from 'vitest'
import { csvFileName, pdfFileName } from '@core/io'

// 合計残高試算表の CSV と PDF の名前の初めの値（Issue 旧#50、order「人が決めたこと」Q6・Q7）。
// report は、画面で見ている表（損益計算書は並べ方も）。PDF の「両方」は、印刷の「出すもの」で両方を選んだとき。
const BOOK = { officeName: 'サンプル事業所', year: 2027 } as const

describe('合計残高試算表の CSV の名前', () => {
  it.each([
    ['balanceSheet', '2027年_サンプル事業所_合計残高試算表_貸借対照表.csv'],
    ['incomeStatement', '2027年_サンプル事業所_合計残高試算表_損益計算書.csv'],
    ['incomeStatementByFormLine', '2027年_サンプル事業所_合計残高試算表_損益計算書_確定申告の欄ごと.csv'],
  ] as const)('%s: %s', (report, expected) => {
    expect(csvFileName({ ...BOOK, type: 'trialBalance', period: { type: 'all' }, report })).toBe(expected)
  })

  it.each([
    [{ type: 'month', month: 3 }, '2027年3月_サンプル事業所_合計残高試算表_貸借対照表.csv'],
    [{ type: 'closing' }, '2027年決算整理_サンプル事業所_合計残高試算表_貸借対照表.csv'],
  ] as const)('期間を絞っていれば、年の後ろに期間を付ける: %o', (period, expected) => {
    expect(csvFileName({ ...BOOK, type: 'trialBalance', period, report: 'balanceSheet' })).toBe(expected)
  })

  it('事業所の名前が空なら、その部分を入れない', () => {
    expect(csvFileName({ officeName: '', year: 2027, type: 'trialBalance', period: { type: 'all' }, report: 'incomeStatement' })).toBe(
      '2027年_合計残高試算表_損益計算書.csv',
    )
  })
})

describe('合計残高試算表の PDF の名前', () => {
  it.each([
    ['balanceSheet', '2027年_サンプル事業所_合計残高試算表_貸借対照表.pdf'],
    ['incomeStatement', '2027年_サンプル事業所_合計残高試算表_損益計算書.pdf'],
    ['incomeStatementByFormLine', '2027年_サンプル事業所_合計残高試算表_損益計算書_確定申告の欄ごと.pdf'],
    ['both', '2027年_サンプル事業所_合計残高試算表.pdf'],
  ] as const)('%s: %s', (report, expected) => {
    expect(pdfFileName({ ...BOOK, type: 'trialBalance', period: { type: 'all' }, report })).toBe(expected)
  })

  it('期間を絞っていれば、「両方」も年の後ろに期間を付ける', () => {
    expect(pdfFileName({ ...BOOK, type: 'trialBalance', period: { type: 'month', month: 12 }, report: 'both' })).toBe('2027年12月_サンプル事業所_合計残高試算表.pdf')
  })
})
