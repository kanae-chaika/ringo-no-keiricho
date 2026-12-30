import { describe, expect, it } from 'vitest'
import { csvFileName, pdfFileName } from '@core/io'

// PDF の保存の窓に出す名前の初めの値（order 2回目1）。CSV の名前（要件定義.md 5.6）の拡張子を .pdf にしたもの。
describe('pdfFileName', () => {
  it.each([
    [{ type: 'all' }, '2026年_架空の事業所_仕訳日記帳.pdf'],
    [{ type: 'month', month: 1 }, '2026年1月_架空の事業所_仕訳日記帳.pdf'],
    [{ type: 'closing' }, '2026年決算整理_架空の事業所_仕訳日記帳.pdf'],
  ] as const)('仕訳日記帳: 期間 %o', (period, expected) => {
    expect(pdfFileName({ type: 'journal', officeName: '架空の事業所', year: 2026, period })).toBe(expected)
  })

  it.each([
    [{ type: 'all' }, '2026年_架空の事業所_総勘定元帳_普通預金.pdf'],
    [{ type: 'month', month: 12 }, '2026年12月_架空の事業所_総勘定元帳_普通預金.pdf'],
    [{ type: 'closing' }, '2026年決算整理_架空の事業所_総勘定元帳_普通預金.pdf'],
  ] as const)('総勘定元帳: 期間 %o', (period, expected) => {
    expect(pdfFileName({ type: 'ledger', officeName: '架空の事業所', year: 2026, period, accountName: '普通預金' })).toBe(expected)
  })

  it('訂正・削除の履歴', () => {
    expect(pdfFileName({ type: 'history', officeName: '架空の事業所', year: 2026 })).toBe('2026年_架空の事業所_訂正・削除の履歴.pdf')
  })

  it('事務手続の書類', () => {
    expect(pdfFileName({ type: 'procedures', officeName: '架空の事業所', year: 2026 })).toBe('2026年_架空の事業所_事務手続の書類.pdf')
  })

  it('使い方', () => {
    expect(pdfFileName({ type: 'usage' })).toBe('林檎の経理帳_使い方.pdf')
  })

  it('勘定科目の名前の、ファイル名に使えない文字は「_」に置き換える', () => {
    expect(pdfFileName({ type: 'ledger', officeName: '架空の事業所', year: 2026, period: { type: 'all' }, accountName: '普通/預金:A' })).toBe('2026年_架空の事業所_総勘定元帳_普通_預金_A.pdf')
  })

  it('CSV と同じ対象なら、拡張子のほかは CSV の名前と同じ', () => {
    for (const period of [{ type: 'all' }, { type: 'month', month: 7 }, { type: 'closing' }] as const) {
      expect(pdfFileName({ type: 'journal', officeName: '架空の事業所', year: 2026, period })).toBe(csvFileName({ type: 'journal', officeName: '架空の事業所', year: 2026, period }).replace(/\.csv$/, '.pdf'))
      expect(pdfFileName({ type: 'ledger', officeName: '架空の事業所', year: 2026, period, accountName: '売掛金<A>' })).toBe(
        csvFileName({ type: 'ledger', officeName: '架空の事業所', year: 2026, period, accountName: '売掛金<A>' }).replace(/\.csv$/, '.pdf'),
      )
    }
  })
})
