import { describe, expect, it } from 'vitest'
import { payDateOf, readPayDateInput } from '@core/ledger'
import type { BookCard } from '@core/model'

// カードの引き落とし日（保存形式.md 3.4・4.4、要件定義.md 5.2・5.3、order の回答8）。
// 締め日（31は月末）までの利用はその月の締めに入り、締めの月に支払日の月を足した月の支払日に落ちる。
// 支払日の31と、その月に無い日は月末。土日祝に当たれば、次の平日か前の平日にずらす。祝日の一覧に無い年は、土日だけで見る。
// 祝日は内閣府の一覧による: https://www8.cao.go.jp/chosei/shukujitsu/gaiyou.html （CSV: https://www8.cao.go.jp/chosei/shukujitsu/syukujitsu.csv）
// 曜日は、テストに書いた日付の暦で確かめたもの。

function card(settings: Partial<Pick<BookCard, 'closingDay' | 'payMonthOffset' | 'payDay' | 'holidayRule'>> = {}): BookCard {
  return {
    id: 'c_aaaaaaaaaaa1',
    name: 'Aカード',
    unpaidSubAccountId: 's_aaaaaaaaaaa1',
    payFrom: { type: 'book', accountId: 'k_004', subAccountId: null },
    closingDay: 31,
    payMonthOffset: 1,
    payDay: 27,
    holidayRule: 'next',
    ...settings,
  }
}

describe('payDateOf（自動で出す引き落とし日）', () => {
  it.each<[string, Parameters<typeof card>[0], string, string]>([
    ['月末締め・翌月27日', {}, '2026-01-06', '2026-02-27'],
    ['月末締め・翌月27日（月の最後の日の利用）', {}, '2026-01-31', '2026-02-27'],
    ['月末締め・翌月27日（2月の最後の日の利用）', {}, '2026-02-28', '2026-03-27'],
    ['15日締め（締め日の利用は、その月の締め）', { closingDay: 15 }, '2026-01-15', '2026-02-27'],
    ['15日締め（締め日の次の日の利用は、翌月の締め）', { closingDay: 15 }, '2026-01-16', '2026-03-27'],
    ['当月払い', { closingDay: 15, payMonthOffset: 0 }, '2026-07-10', '2026-07-27'],
    ['翌々月払い', { payMonthOffset: 2 }, '2026-06-10', '2026-08-27'],
    ['年をまたぐ', {}, '2026-12-20', '2027-01-27'],
    // 2027-01-15 の締めで 2/27 払い。2/27 は土曜なので、次の平日の 3/1（月）
    ['15日締めで、12月の締め日を過ぎた利用は翌年の1月の締め', { closingDay: 15 }, '2026-12-20', '2027-03-01'],
  ])('%s: %o の %s の利用は %s', (_label, settings, useDate, payDate) => {
    expect(payDateOf(card(settings), useDate)).toBe(payDate)
  })

  it('支払日の31は月末（2月は、うるう年なら29日）', () => {
    // 2028-02-29 は火曜。2028年は祝日の一覧に無い
    expect(payDateOf(card({ payDay: 31 }), '2028-01-10')).toBe('2028-02-29')
    // 2026-04-30 は木曜
    expect(payDateOf(card({ payDay: 31 }), '2026-03-10')).toBe('2026-04-30')
  })

  it('その月に無い支払日（30日の2月）は月末', () => {
    // 2027-02-28 は日曜なので、前の平日の 2/26（金）
    expect(payDateOf(card({ payDay: 30, holidayRule: 'prev' }), '2027-01-10')).toBe('2027-02-26')
  })

  it('支払日が土曜なら、次の平日（月曜）か前の平日（金曜）にずらす', () => {
    // 2026-06-27 は土曜
    expect(payDateOf(card({ holidayRule: 'next' }), '2026-05-20')).toBe('2026-06-29')
    expect(payDateOf(card({ holidayRule: 'prev' }), '2026-05-20')).toBe('2026-06-26')
  })

  it('祝日と土日が続くときは、全部を越える', () => {
    // 2026-09-21（月）〜23（水）は祝日。次の平日は 9/24（木）、前の平日は 9/19・20 の土日を越えて 9/18（金）
    expect(payDateOf(card({ payDay: 21, holidayRule: 'next' }), '2026-08-20')).toBe('2026-09-24')
    expect(payDateOf(card({ payDay: 21, holidayRule: 'prev' }), '2026-08-20')).toBe('2026-09-18')
  })

  it('土日と祝日をまたいでずらす（2024-04-27 土、28 日、29 昭和の日）', () => {
    expect(payDateOf(card(), '2024-03-05')).toBe('2024-04-30')
  })

  it('銀行の年末年始の休み（12月31日〜1月3日）も越える（銀行法施行令 第5条）', () => {
    // 2026-12-31 は木曜。1/1 は祝日、1/2・1/3 は土日なので、次の平日は 1/4（月）、前の平日は 12/30（水）
    expect(payDateOf(card({ payDay: 31, holidayRule: 'next' }), '2026-11-10')).toBe('2027-01-04')
    expect(payDateOf(card({ payDay: 31, holidayRule: 'prev' }), '2026-11-10')).toBe('2026-12-30')
    // 祝日の一覧に無い年でも見る。2029-01-02 は火曜、1/3 は水曜、1/4 は木曜
    expect(payDateOf(card({ payDay: 2 }), '2028-12-10')).toBe('2029-01-04')
  })

  it('前の平日にずらすと利用日より前になるときは、次の平日にする', () => {
    // 2026-07-25 は土曜、26 は日曜。前の平日の 7/24 は、7/25 の利用より前
    const settings = { closingDay: 25, payMonthOffset: 0 as const, payDay: 26, holidayRule: 'prev' as const }
    expect(payDateOf(card(settings), '2026-07-25')).toBe('2026-07-27')
    expect(payDateOf(card(settings), '2026-07-24')).toBe('2026-07-24')
  })

  it('祝日の一覧に無い年は、土日だけで見る（2028-05-03 は水曜で、法律の上では憲法記念日）', () => {
    expect(payDateOf(card({ payDay: 3 }), '2028-04-10')).toBe('2028-05-03')
  })
})

describe('readPayDateInput（手で入れた引き落とし日）', () => {
  it('入れた月日は、利用日以後で最初に来る日として読む', () => {
    expect(readPayDateInput('1/27', '2026-12-20')).toEqual({ isValid: true, date: '2027-01-27' })
    expect(readPayDateInput('2/27', '2026-01-20')).toEqual({ isValid: true, date: '2026-02-27' })
  })

  it('利用日と同じ日はよい', () => {
    expect(readPayDateInput('12/20', '2026-12-20')).toEqual({ isValid: true, date: '2026-12-20' })
  })

  it('出納帳の日付と同じ形で読む（全角・区切りなし）', () => {
    expect(readPayDateInput('１／２７', '2026-12-20')).toEqual({ isValid: true, date: '2027-01-27' })
    expect(readPayDateInput('127', '2026-12-20')).toEqual({ isValid: true, date: '2027-01-27' })
  })

  it('利用日から6か月まではよく、6か月を超えると outOfRange', () => {
    expect(readPayDateInput('7/20', '2026-01-20')).toEqual({ isValid: true, date: '2026-07-20' })
    expect(readPayDateInput('7/21', '2026-01-20')).toEqual({ isValid: false, error: 'outOfRange' })
  })

  it('利用日の前の日を入れると、翌年のその日になり6か月を超えるので outOfRange', () => {
    expect(readPayDateInput('12/19', '2026-12-20')).toEqual({ isValid: false, error: 'outOfRange' })
  })

  it('2/29 は、読んだ年がうるう年かで決まる', () => {
    expect(readPayDateInput('2/29', '2027-12-20')).toEqual({ isValid: true, date: '2028-02-29' })
    expect(readPayDateInput('2/29', '2026-12-20')).toEqual({ isValid: false, error: 'invalidDay' })
  })

  it.each([
    ['', 'empty'],
    ['abc', 'invalidFormat'],
    ['13/1', 'invalidMonth'],
    ['4/31', 'invalidDay'],
  ])('%j は %s（出納帳の日付と同じ理由）', (input, error) => {
    expect(readPayDateInput(input, '2026-01-20')).toEqual({ isValid: false, error })
  })
})
