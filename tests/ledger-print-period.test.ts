import { describe, expect, it } from 'vitest'
import { historyPrintPeriodLine, printPeriodLine } from '@core/ledger'

// 印刷・PDF の紙の、期間の行（order 2回目4・5）。

describe('printPeriodLine（仕訳日記帳・総勘定元帳）', () => {
  it('全期間は、年度の1月1日から12月31日まで', () => {
    expect(printPeriodLine(2026, { type: 'all' }, null)).toBe('2026年1月1日 〜 2026年12月31日')
  })

  it.each([
    [2026, 1, '2026年1月1日 〜 2026年1月31日'],
    [2026, 2, '2026年2月1日 〜 2026年2月28日'],
    [2028, 2, '2028年2月1日 〜 2028年2月29日'],
    [2026, 4, '2026年4月1日 〜 2026年4月30日'],
    [2026, 12, '2026年12月1日 〜 2026年12月31日'],
  ])('%i年%i月は、その月の1日から月末まで', (year, month, expected) => {
    expect(printPeriodLine(year, { type: 'month', month }, null)).toBe(expected)
  })

  it('月の範囲の終わりは終了の月の末日', () => {
    expect(printPeriodLine(2028, { type: 'range', from: 1, to: 2 }, null)).toBe('2028年1月1日 〜 2028年2月29日')
  })

  it('決算整理は「2026年 決算整理」', () => {
    expect(printPeriodLine(2026, { type: 'closing' }, null)).toBe('2026年 決算整理')
  })

  it('勘定科目で絞ったときは、期間の後ろに勘定科目を出す', () => {
    expect(printPeriodLine(2026, { type: 'all' }, '現金')).toBe('2026年1月1日 〜 2026年12月31日　勘定科目：現金')
    expect(printPeriodLine(2026, { type: 'month', month: 1 }, '現金')).toBe('2026年1月1日 〜 2026年1月31日　勘定科目：現金')
    expect(printPeriodLine(2026, { type: 'closing' }, '現金')).toBe('2026年 決算整理　勘定科目：現金')
  })
})

describe('historyPrintPeriodLine（訂正・削除の履歴）', () => {
  const ALL = { type: 'all' } as const

  it('絞り込みが無ければ、年度だけ', () => {
    expect(historyPrintPeriodLine({ year: 2026, operatedDate: ALL, voucherDate: ALL, noText: '' })).toBe('2026年')
    expect(historyPrintPeriodLine({ year: 2026, operatedDate: ALL, voucherDate: ALL, noText: '　 ' })).toBe('2026年')
  })

  it('絞り込みがあれば、画面の条件を全角の空白で区切って並べる。絞っていない日付は「すべて」', () => {
    expect(
      historyPrintPeriodLine({ year: 2026, operatedDate: { type: 'month', year: 2026, month: 1 }, voucherDate: ALL, noText: '15' }),
    ).toBe('操作した日：2026年1月　取引の日付：すべて　番号：15')
  })

  it('番号は、入れているときだけ出す', () => {
    expect(historyPrintPeriodLine({ year: 2026, operatedDate: ALL, voucherDate: { type: 'month', year: 2026, month: 3 }, noText: '' })).toBe(
      '操作した日：すべて　取引の日付：2026年3月',
    )
    expect(historyPrintPeriodLine({ year: 2026, operatedDate: ALL, voucherDate: ALL, noText: '15' })).toBe('操作した日：すべて　取引の日付：すべて　番号：15')
  })

  it('番号は、画面の絞り込みと同じく全角数字と前後の空白を読み、数字として読めないときは入れた文字を出す', () => {
    expect(historyPrintPeriodLine({ year: 2026, operatedDate: ALL, voucherDate: ALL, noText: ' １５ ' })).toBe('操作した日：すべて　取引の日付：すべて　番号：15')
    expect(historyPrintPeriodLine({ year: 2026, operatedDate: ALL, voucherDate: ALL, noText: 'abc' })).toBe('操作した日：すべて　取引の日付：すべて　番号：abc')
  })

  it('期間の指定は、始めの日から終わりの日まで', () => {
    expect(
      historyPrintPeriodLine({ year: 2026, operatedDate: { type: 'range', from: '2026-01-01', to: '2026-01-15' }, voucherDate: ALL, noText: '' }),
    ).toBe('操作した日：2026年1月1日 〜 2026年1月15日　取引の日付：すべて')
  })

  it('年度の翌年の月は、その年で出す', () => {
    expect(historyPrintPeriodLine({ year: 2026, operatedDate: { type: 'month', year: 2027, month: 1 }, voucherDate: ALL, noText: '' })).toBe(
      '操作した日：2027年1月　取引の日付：すべて',
    )
  })
})

describe('printPeriodLine（合計残高試算表の「確定申告の欄ごと」）', () => {
  it.each([2024, 2026])('%i年の全期間は、1月1日から12月31日まで', (year) => {
    expect(printPeriodLine(year, { type: 'all' }, null)).toBe(`${year}年1月1日 〜 ${year}年12月31日`)
  })
})
