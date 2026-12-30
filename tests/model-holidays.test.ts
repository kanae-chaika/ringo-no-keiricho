import { describe, expect, it } from 'vitest'
import { hasHolidayList, isHoliday } from '@core/model'

// アプリに同梱する祝日の一覧（要件定義.md 5.3、保存形式.md 3.4・4.4）。
// 一覧の元: 内閣府「国民の祝日について」 https://www8.cao.go.jp/chosei/shukujitsu/gaiyou.html
// CSV: https://www8.cao.go.jp/chosei/shukujitsu/syukujitsu.csv （1955〜2027年を収める）

describe('isHoliday（祝日の一覧にある日か）', () => {
  it.each([
    // 2026年9月は、敬老の日・国民の休日・秋分の日が続く
    ['2026-09-21'],
    ['2026-09-22'],
    ['2026-09-23'],
    ['2026-01-01'],
    // 昭和の日
    ['2024-04-29'],
  ])('%s は祝日', (date) => {
    expect(isHoliday(date)).toBe(true)
  })

  it.each([
    ['2026-09-24'],
    ['2026-01-02'],
    // 土日は、祝日の一覧には入らない（土日かどうかは引き落とし日の計算が見る）
    ['2026-06-27'],
    ['2026-09-20'],
  ])('%s は祝日ではない', (date) => {
    expect(isHoliday(date)).toBe(false)
  })
})

describe('hasHolidayList（その年の祝日が一覧にあるか）', () => {
  it.each([1955, 2024, 2026, 2027])('%s年は一覧にある', (year) => {
    expect(hasHolidayList(year)).toBe(true)
  })

  it.each([1954, 2028])('%s年は一覧に無い（土日だけで計算する）', (year) => {
    expect(hasHolidayList(year)).toBe(false)
  })
})
