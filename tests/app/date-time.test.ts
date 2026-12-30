import { describe, expect, it } from 'vitest'
import { formatDateTime } from '../../src/stores/dateTime'

describe('formatDateTime', () => {
  it.each([
    ['年の初め', new Date(2026, 0, 1, 0, 0, 0)],
    ['年の終わり', new Date(2026, 11, 31, 23, 59, 59)],
    ['1桁の月日と時刻', new Date(2026, 3, 5, 7, 8, 9)],
  ])('%s: 時差付きの形で、同じ時刻を表す', (_label, date) => {
    const text = formatDateTime(date)

    expect(text).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/)
    expect(Date.parse(text)).toBe(date.getTime())
    // 日付と時刻は、この端末の現地の値
    expect(text.slice(0, 19)).toBe(
      `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}T` +
        `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')}`,
    )
  })
})
