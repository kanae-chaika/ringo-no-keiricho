import { describe, expect, it } from 'vitest'
import { csvFileName, pdfFileName } from '@core/io'

// 補助元帳の CSV・PDF と、補助残高一覧表の PDF の名前の初めの値（Issue 旧#51、order「人が決めたこと」5・6）。
// 名前の作り方（年と期間・事業所の名前・使えない文字の置き換え）は、ほかの帳票と同じ関数を使う。
const BOOK = { officeName: 'サンプル事業所', year: 2027 } as const
const NO_SUB_ACCOUNT = '（補助科目なし）'

describe('補助元帳の CSV の名前', () => {
  it('「補助元帳」のあとに、勘定科目と補助科目の名前を続ける', () => {
    expect(csvFileName({ ...BOOK, type: 'subsidiaryLedger', period: { type: 'all' }, accountName: '普通預金', subAccountName: 'A銀行' })).toBe(
      '2027年_サンプル事業所_補助元帳_普通預金_A銀行.csv',
    )
  })

  it('補助科目を付けていない分は、画面と同じ「（補助科目なし）」を入れる', () => {
    expect(csvFileName({ ...BOOK, type: 'subsidiaryLedger', period: { type: 'all' }, accountName: '普通預金', subAccountName: NO_SUB_ACCOUNT })).toBe(
      '2027年_サンプル事業所_補助元帳_普通預金_（補助科目なし）.csv',
    )
  })

  it.each([
    [{ type: 'month', month: 3 }, '2027年3月_サンプル事業所_補助元帳_普通預金_A銀行.csv'],
    [{ type: 'closing' }, '2027年決算整理_サンプル事業所_補助元帳_普通預金_A銀行.csv'],
  ] as const)('期間を絞っていれば、年の後ろに期間を付ける: %o', (period, expected) => {
    expect(csvFileName({ ...BOOK, type: 'subsidiaryLedger', period, accountName: '普通預金', subAccountName: 'A銀行' })).toBe(expected)
  })

  it('補助科目の名前の、ファイル名に使えない文字は「_」に置き換える', () => {
    expect(csvFileName({ ...BOOK, type: 'subsidiaryLedger', period: { type: 'all' }, accountName: '普通預金', subAccountName: 'A/B銀行' })).toBe(
      '2027年_サンプル事業所_補助元帳_普通預金_A_B銀行.csv',
    )
  })

  it('事業所の名前が空なら、その部分を入れない', () => {
    expect(csvFileName({ officeName: '', year: 2027, type: 'subsidiaryLedger', period: { type: 'all' }, accountName: '普通預金', subAccountName: 'A銀行' })).toBe(
      '2027年_補助元帳_普通預金_A銀行.csv',
    )
  })
})

describe('補助元帳の PDF の名前', () => {
  it('CSV の名前の拡張子を .pdf にしたもの', () => {
    expect(pdfFileName({ ...BOOK, type: 'subsidiaryLedger', period: { type: 'all' }, accountName: '普通預金', subAccountName: 'A銀行' })).toBe(
      '2027年_サンプル事業所_補助元帳_普通預金_A銀行.pdf',
    )
  })

  it('補助科目を付けていない分は「（補助科目なし）」を入れる', () => {
    expect(pdfFileName({ ...BOOK, type: 'subsidiaryLedger', period: { type: 'month', month: 3 }, accountName: '未払金', subAccountName: NO_SUB_ACCOUNT })).toBe(
      '2027年3月_サンプル事業所_補助元帳_未払金_（補助科目なし）.pdf',
    )
  })
})

describe('補助残高一覧表の PDF の名前', () => {
  it('「補助残高一覧表」だけを続ける', () => {
    expect(pdfFileName({ ...BOOK, type: 'subAccountBalances', period: { type: 'all' } })).toBe('2027年_サンプル事業所_補助残高一覧表.pdf')
  })

  it.each([
    [{ type: 'month', month: 12 }, '2027年12月_サンプル事業所_補助残高一覧表.pdf'],
    [{ type: 'closing' }, '2027年決算整理_サンプル事業所_補助残高一覧表.pdf'],
  ] as const)('期間を絞っていれば、年の後ろに期間を付ける: %o', (period, expected) => {
    expect(pdfFileName({ ...BOOK, type: 'subAccountBalances', period })).toBe(expected)
  })
})
