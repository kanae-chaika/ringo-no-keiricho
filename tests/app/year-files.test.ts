import { describe, expect, it } from 'vitest'
import { compareYearRows, revisionMark, summarizeYear } from '../../src/stores/yearFiles'
import { createClosingYear } from '../fixtures/closingBook'
import { createDraftVoucher } from '../fixtures/ledgerBook'

// 年度の表に出す値（要件定義.md 6章）。ファイルの読み取りは、画面のテスト（years-page・years-revision・years-follow-previous）で確かめる。

describe('修正版の印', () => {
  it('元のその年の帳簿のファイルには、印が無い', () => {
    expect(revisionMark(null)).toBeNull()
  })

  it('1つめは「修正版」、2つめからは番号を付ける', () => {
    expect(revisionMark(1n)).toBe('修正版')
    expect(revisionMark(2n)).toBe('修正版2')
    expect(revisionMark(12n)).toBe('修正版12')
  })
})

describe('年度の表の並び', () => {
  it('年の新しい順。同じ年では、修正版の番号の大きい順で、元のその年の帳簿のファイルを最後にする', () => {
    const rows = [
      { year: 2024, revisionNo: null },
      { year: 2025, revisionNo: null },
      { year: 2025, revisionNo: 1n },
      { year: 2026, revisionNo: null },
      { year: 2025, revisionNo: 10n },
      { year: 2025, revisionNo: 2n },
    ]
    expect([...rows].sort(compareYearRows)).toEqual([
      { year: 2026, revisionNo: null },
      { year: 2025, revisionNo: 10n },
      { year: 2025, revisionNo: 2n },
      { year: 2025, revisionNo: 1n },
      { year: 2025, revisionNo: null },
      { year: 2024, revisionNo: null },
    ])
  })

  it('同じ年・同じ番号は、順を変えない', () => {
    expect(compareYearRows({ year: 2025, revisionNo: 3n }, { year: 2025, revisionNo: 3n })).toBe(0)
    expect(compareYearRows({ year: 2025, revisionNo: null }, { year: 2025, revisionNo: null })).toBe(0)
  })
})

describe('年度の表の1行に出す中身', () => {
  it('状態と、確定した伝票の件数を出す（入力途中の伝票は数えない）', () => {
    const year = createClosingYear()
    const withDraft = { ...year, vouchers: [...year.vouchers, createDraftVoucher('v_d1a2b3c4d5e6', 90, '2024-07-01', false)] }
    const confirmed = year.vouchers.filter((voucher) => !voucher.draft).length

    expect(summarizeYear(year)).toMatchObject({ status: 'open', voucherCount: confirmed })
    expect(summarizeYear(withDraft).voucherCount).toBe(confirmed)
    expect(summarizeYear({ ...year, status: 'closed', closedAt: '2025-03-10T15:00:00+09:00' }).status).toBe('closed')
  })

  it('所得金額は、入力途中の伝票を足しても変わらない', () => {
    const year = createClosingYear()
    const withDraft = { ...year, vouchers: [...year.vouchers, createDraftVoucher('v_d1a2b3c4d5e6', 90, '2024-07-01', false)] }
    expect(summarizeYear(withDraft).income).toBe(summarizeYear(year).income)
  })
})
