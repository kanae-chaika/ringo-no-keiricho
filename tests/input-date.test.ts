import { describe, expect, it } from 'vitest'
import { parseDateInput, parseDateInputWithYear } from '@core/input'

// 要件定義.md 4章「キーの動き」「確定と間違い」。日付は 1/1 か 101 の形で入れる。存在しない日付はエラーにする。
// 101 の形は「末尾2桁が日、その前が月」と読む（文書の例から読み取った解釈）。
// 年は入力に含まれないので、呼び出し側が渡す。

describe('parseDateInput', () => {
  describe('M/D の形', () => {
    it('1/20 は 2026-01-20 になる', () => {
      expect(parseDateInput('1/20', 2026)).toEqual({ isValid: true, date: '2026-01-20' })
    })

    it('1/1 は月と日を2桁にそろえて 2026-01-01 になる', () => {
      expect(parseDateInput('1/1', 2026)).toEqual({ isValid: true, date: '2026-01-01' })
    })

    it('12/31 は 2026-12-31 になる', () => {
      expect(parseDateInput('12/31', 2026)).toEqual({ isValid: true, date: '2026-12-31' })
    })
  })

  describe('区切りのない数字の形（末尾2桁が日、その前が月）', () => {
    it.each([
      ['101', '2026-01-01'],
      ['120', '2026-01-20'],
      ['1231', '2026-12-31'],
      ['1001', '2026-10-01'],
      ['112', '2026-01-12'],
      ['36', '2026-03-06'],
      ['12', '2026-01-02'],
      ['３６', '2026-03-06'],
    ])('%s は %s になる', (input, expected) => {
      expect(parseDateInput(input, 2026)).toEqual({ isValid: true, date: expected })
    })

    it('1/20 と 120 は同じ日になる', () => {
      const withSlash = parseDateInput('1/20', 2026)
      const digitsOnly = parseDateInput('120', 2026)
      expect(withSlash).toEqual({ isValid: true, date: '2026-01-20' })
      expect(digitsOnly).toEqual(withSlash)
    })
  })

  describe('年は呼び出し側が渡す', () => {
    it('同じ入力でも、渡した年が結果に入る', () => {
      expect(parseDateInput('120', 2027)).toEqual({ isValid: true, date: '2027-01-20' })
    })
  })

  describe('存在しない日付はエラーになる', () => {
    it('2/30 はエラーになる', () => {
      expect(parseDateInput('2/30', 2026)).toEqual({ isValid: false, error: 'invalidDay' })
    })

    it('230 もエラーになる', () => {
      expect(parseDateInput('230', 2026)).toEqual({ isValid: false, error: 'invalidDay' })
    })

    it('うるう年の 2/29 は成功する', () => {
      expect(parseDateInput('2/29', 2028)).toEqual({ isValid: true, date: '2028-02-29' })
    })

    it('平年の 2/29 はエラーになる', () => {
      expect(parseDateInput('2/29', 2026)).toEqual({ isValid: false, error: 'invalidDay' })
    })

    it('100で割り切れて400で割り切れない年（2100）の 2/29 はエラーになる', () => {
      expect(parseDateInput('2/29', 2100)).toEqual({ isValid: false, error: 'invalidDay' })
    })

    it('400で割り切れる年（2000）の 2/29 は成功する', () => {
      expect(parseDateInput('2/29', 2000)).toEqual({ isValid: true, date: '2000-02-29' })
    })

    it.each(['13/1', '1301', '0/5', '005'])('%s は月が1〜12の外なのでエラーになる', (input) => {
      expect(parseDateInput(input, 2026)).toEqual({ isValid: false, error: 'invalidMonth' })
    })

    it.each(['1/0', '10', '100', '1/32', '132', '4/31', '431'])('%s は日がその月にないのでエラーになる', (input) => {
      expect(parseDateInput(input, 2026)).toEqual({ isValid: false, error: 'invalidDay' })
    })
  })

  describe('全角の数字・全角の「／」と前後の空白', () => {
    it.each([
      ['全角の「１／２０」', '１／２０'],
      ['全角の「１２０」', '１２０'],
      ['前後に半角の空白がある「 120 」', ' 120 '],
      ['前後に全角の空白（U+3000）がある「　１２０　」', '　１２０　'],
      ['全角の数字と半角の「/」が混ざった「１/２０」', '１/２０'],
      ['半角の数字と全角の「／」が混ざった「1／20」', '1／20'],
    ])('%s は半角の 1/20 と同じ日になる', (_label, input) => {
      expect(parseDateInput(input, 2026)).toEqual(parseDateInput('1/20', 2026))
      expect(parseDateInput(input, 2026)).toEqual({ isValid: true, date: '2026-01-20' })
    })

    it('全角の「１２／３１」は 2026-12-31 になる', () => {
      expect(parseDateInput('１２／３１', 2026)).toEqual({ isValid: true, date: '2026-12-31' })
    })

    it('全角の「２／３０」は存在しない日付なので invalidDay になる', () => {
      expect(parseDateInput('２／３０', 2026)).toEqual({ isValid: false, error: 'invalidDay' })
    })

    it('全角の「１３／１」は月が1〜12の外なので invalidMonth になる', () => {
      expect(parseDateInput('１３／１', 2026)).toEqual({ isValid: false, error: 'invalidMonth' })
    })

    it.each([
      ['半角の空白だけ', '   '],
      ['全角の空白だけ', '　　'],
      ['半角と全角の空白が混ざったもの', ' 　 '],
    ])('%s の入力は空と同じ empty になる', (_label, input) => {
      expect(parseDateInput(input, 2026)).toEqual({ isValid: false, error: 'empty' })
    })

    it.each([
      ['数字の間の空白', '1 20'],
      ['「/」の前後の空白', '1 / 20'],
      ['数字の間の全角の空白', '１　２０'],
    ])('%s は前後ではないので無視せず invalidFormat になる', (_label, input) => {
      expect(parseDateInput(input, 2026)).toEqual({ isValid: false, error: 'invalidFormat' })
    })
  })

  describe('形に合わない入力はエラーになり、例外を投げない', () => {
    it('空の入力は empty になる', () => {
      expect(parseDateInput('', 2026)).toEqual({ isValid: false, error: 'empty' })
    })

    it.each(['abc', '1/a', 'a/1', '1-20', '1/', '/20', '1', '12345', '1/2/3'])(
      '%s は invalidFormat になる',
      (input) => {
        expect(() => parseDateInput(input, 2026)).not.toThrow()
        expect(parseDateInput(input, 2026)).toEqual({ isValid: false, error: 'invalidFormat' })
      },
    )
  })
})

// 訂正・削除の履歴の、期間の日付の欄（order「人が決めたこと」1）。操作した日は年度の翌年にもなるので、年付きの形（2027/1/5）も読む。
// 年の無い形は、parseDateInput と同じに読む。今ある parseDateInput の読み方は変えない。
describe('parseDateInputWithYear', () => {
  describe('年付きの形（YYYY/M/D）', () => {
    it.each([
      ['2027/1/5', '2027-01-05'],
      ['2026/12/31', '2026-12-31'],
      ['2025/01/09', '2025-01-09'],
    ])('%s は、渡した年度ではなく、入れた年の %s になる', (input, expected) => {
      expect(parseDateInputWithYear(input, 2026)).toEqual({ isValid: true, date: expected })
    })

    it('全角の「２０２７／１／５」も、半角と同じ日になる', () => {
      expect(parseDateInputWithYear('２０２７／１／５', 2026)).toEqual({ isValid: true, date: '2027-01-05' })
    })

    it('うるう年かは、入れた年で決める（2028/2/29 は成功し、年度が2028年でも 2027/2/29 はエラー）', () => {
      expect(parseDateInputWithYear('2028/2/29', 2027)).toEqual({ isValid: true, date: '2028-02-29' })
      expect(parseDateInputWithYear('2027/2/29', 2028)).toEqual({ isValid: false, error: 'invalidDay' })
    })

    it.each([
      ['2027/2/30', 'invalidDay'],
      ['2027/13/1', 'invalidMonth'],
    ])('存在しない日付 %s は %s になる', (input, error) => {
      expect(parseDateInputWithYear(input, 2026)).toEqual({ isValid: false, error })
    })
  })

  describe('年の無い形は、parseDateInput と同じに読む', () => {
    it.each(['1/20', '120', '１２／３１', '2/30', '13/1', '', '　', 'abc'])('%s', (input) => {
      expect(parseDateInputWithYear(input, 2026)).toEqual(parseDateInput(input, 2026))
    })
  })

  it.each(['27/1/5', '2027/1', '2027-01-05', '2027/1/5/1'])('形の違う %s は invalidFormat になる', (input) => {
    expect(parseDateInputWithYear(input, 2026)).toEqual({ isValid: false, error: 'invalidFormat' })
  })
})

// 出納帳・振替伝票の日付の欄の読み方は、年付きの形を読まないまま（order「人が決めたこと」1「今ある読み方は変えない」）。
describe('parseDateInput は年付きの形を読まない', () => {
  it('2027/1/5 は invalidFormat で、105 は渡した年度の日付になる', () => {
    expect(parseDateInput('2027/1/5', 2026)).toEqual({ isValid: false, error: 'invalidFormat' })
    expect(parseDateInput('105', 2026)).toEqual({ isValid: true, date: '2026-01-05' })
  })
})
