import { describe, expect, it } from 'vitest'
import { csvFileName } from '@core/io'

// CSV のファイル名の初めの値（要件定義.md 5.6・5.10）。
describe('csvFileName', () => {
  it.each([
    [{ type: 'all' }, '2027年_架空の事業所_仕訳日記帳.csv'],
    [{ type: 'month', month: 1 }, '2027年1月_架空の事業所_仕訳日記帳.csv'],
    [{ type: 'month', month: 12 }, '2027年12月_架空の事業所_仕訳日記帳.csv'],
    [{ type: 'closing' }, '2027年決算整理_架空の事業所_仕訳日記帳.csv'],
  ] as const)('仕訳日記帳: 期間 %o', (period, expected) => {
    expect(csvFileName({ type: 'journal', officeName: '架空の事業所', year: 2027, period })).toBe(expected)
  })

  it.each([
    [{ type: 'all' }, null, '2027年_架空の事業所_総勘定元帳.csv'],
    [{ type: 'month', month: 1 }, null, '2027年1月_架空の事業所_総勘定元帳.csv'],
    [{ type: 'closing' }, null, '2027年決算整理_架空の事業所_総勘定元帳.csv'],
    [{ type: 'all' }, '普通預金', '2027年_架空の事業所_総勘定元帳_普通預金.csv'],
    [{ type: 'month', month: 1 }, '普通預金', '2027年1月_架空の事業所_総勘定元帳_普通預金.csv'],
    [{ type: 'closing' }, '普通預金', '2027年決算整理_架空の事業所_総勘定元帳_普通預金.csv'],
  ] as const)('総勘定元帳: 期間 %o、勘定科目 %s', (period, accountName, expected) => {
    expect(csvFileName({ type: 'ledger', officeName: '架空の事業所', year: 2027, period, accountName })).toBe(expected)
  })

  it('訂正・削除の履歴', () => {
    expect(csvFileName({ type: 'history', officeName: '架空の事業所', year: 2027 })).toBe('2027年_架空の事業所_訂正・削除の履歴.csv')
  })
})

describe('csvFileName の、勘定科目の名前に入っている使えない文字', () => {
  function nameOf(accountName: string): string {
    return csvFileName({ type: 'ledger', officeName: '架空の事業所', year: 2027, period: { type: 'all' }, accountName })
  }

  // macOS で使えない「/」「:」と、Windows で使えない文字（制御文字を含む）
  it.each(['/', ':', '\\', '<', '>', '"', '|', '?', '*', '\u0000', '\t', '\n', '\u001F'])('%j を _ に置き換える', (character) => {
    expect(nameOf(`普通${character}預金`)).toBe('2027年_架空の事業所_総勘定元帳_普通_預金.csv')
  })

  it('いくつあっても、1文字ずつ全部置き換える', () => {
    expect(nameOf('/売掛金//A:B/')).toBe('2027年_架空の事業所_総勘定元帳__売掛金__A_B_.csv')
  })

  it('使える文字は変えない', () => {
    expect(nameOf('A.B銀行 (本店)／普通：1・2')).toBe('2027年_架空の事業所_総勘定元帳_A.B銀行 (本店)／普通：1・2.csv')
  })
})

describe('csvFileName の事業所の名前', () => {
  function nameOf(officeName: string): string {
    return csvFileName({ type: 'journal', officeName, year: 2027, period: { type: 'all' } })
  }

  it('使えない文字は _ に置き換える', () => {
    expect(nameOf('架空/事業所:A')).toBe('2027年_架空_事業所_A_仕訳日記帳.csv')
  })

  it.each(['', ' ', '　'])('%j なら、事業所の名前の部分を入れない', (officeName) => {
    expect(nameOf(officeName)).toBe('2027年_仕訳日記帳.csv')
  })
})
