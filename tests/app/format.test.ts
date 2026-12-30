import { describe, expect, it } from 'vitest'
import { formatDateInYear, formatYearSlashMonthDay } from '../../src/components/format'

// 仕訳日記帳の記帳日（要件定義.md 5.6）。年度と同じ年は M/D、違う年は年付き。
describe('formatDateInYear', () => {
  it('年度と同じ年なら、年を付けず、月と日の頭の0を付けない', () => {
    expect(formatDateInYear('2024-01-05', 2024)).toBe('1/5')
    expect(formatDateInYear('2024-12-31', 2024)).toBe('12/31')
  })

  it('年度と違う年なら、年を付ける', () => {
    expect(formatDateInYear('2025-01-12', 2024)).toBe('2025/1/12')
    expect(formatDateInYear('2023-12-01', 2024)).toBe('2023/12/1')
  })
})

// 資産管理台帳の取得日（要件定義.md 5.7）。年度より前の日付もあるので、いつも年を付ける。
describe('formatYearSlashMonthDay', () => {
  it('年度と同じ年でも年を付け、月と日の頭の0を付けない', () => {
    expect(formatYearSlashMonthDay('2026-05-20')).toBe('2026/5/20')
    expect(formatYearSlashMonthDay('2007-04-01')).toBe('2007/4/1')
  })
})
