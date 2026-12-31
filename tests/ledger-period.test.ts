import { describe, expect, it } from 'vitest'
import {
  confirmedVouchers,
  countDraftVouchers,
  draftVoucherIds,
  countDraftRows,
  firstDraftRow,
  listDraftRows,
  nextDraftRow,
  isInPeriod,
  sortVouchers,
  vouchersInPeriod,
} from '@core/ledger'
import type { DraftRow, Period } from '@core/ledger'
import type { CardUse, Voucher } from '@core/model'
import { createSampleYear } from './fixtures/sampleBook'
import { createDraftVoucher, createLedgerYear } from './fixtures/ledgerBook'

// order「1. 計算の対象と期間」、保存形式.md 4.3 の並び順、要件定義.md 5.6。

const ALL: Period = { type: 'all' }
const CLOSING: Period = { type: 'closing' }
const month = (value: number): Period => ({ type: 'month', month: value })

const SAMPLE_DRAFT_ID = 'v_2c8v4n6m1x3k'

// 伝票だけの年度（カードの利用は無い）で、入力途中の行の伝票の ID を見る
const firstDraftId = (vouchers: Voucher[]) => rowId(firstDraftRow({ vouchers, cardUses: [] }))
const nextDraftId = (vouchers: Voucher[], from: Voucher) => rowId(nextDraftRow({ vouchers, cardUses: [] }, { type: 'voucher', voucher: from }))
function rowId(row: DraftRow | null): string | null {
  if (row === null) return null
  return row.type === 'voucher' ? row.voucher.id : row.cardUse.id
}

function nos(vouchers: { no: number | null }[]): (number | null)[] {
  return vouchers.map((voucher) => voucher.no)
}

describe('入力途中の伝票', () => {
  it('見本の帳簿では、件数が1件で、id の一覧が入力途中の伝票の id だけになる', () => {
    const year = createSampleYear()
    expect(countDraftVouchers(year.vouchers)).toBe(1)
    expect(draftVoucherIds(year.vouchers)).toEqual([SAMPLE_DRAFT_ID])
  })

  it('入力途中の伝票が複数あると、件数と id の一覧がすべてを数える', () => {
    const year = createLedgerYear()
    year.vouchers.push(createDraftVoucher('v_9k3m7x1c5v2n', 13, '2024-02-15', false))
    year.vouchers.push(createDraftVoucher('v_2n6m9x4c8v1k', 14, '2024-12-31', true))
    expect(countDraftVouchers(year.vouchers)).toBe(3)
    expect(draftVoucherIds(year.vouchers)).toEqual([SAMPLE_DRAFT_ID, 'v_9k3m7x1c5v2n', 'v_2n6m9x4c8v1k'])
  })

  it('入力途中の伝票が無いと、件数は0で、id の一覧は空', () => {
    const year = createSampleYear()
    const vouchers = year.vouchers.filter((voucher) => !voucher.draft)
    expect(countDraftVouchers(vouchers)).toBe(0)
    expect(draftVoucherIds(vouchers)).toEqual([])
  })

  // 帳票の画面の「行を見る」で開く伝票（order「人が決めたこと」: 日付順で最初の1件）。
  it('最初の入力途中の伝票は、配列の順や no の順ではなく、日付順で最初のもの', () => {
    const year = createSampleYear()
    // 見本の入力途中の伝票（no3、6/1）より no が大きく、配列でも後ろにあるが、日付は早い
    year.vouchers.push(createDraftVoucher('v_9k3m7x1c5v2n', 9, '2024-02-15', false))
    year.vouchers.push(createDraftVoucher('v_2n6m9x4c8v1k', 10, '2024-12-31', true))
    expect(firstDraftId(year.vouchers)).toBe('v_9k3m7x1c5v2n')
  })

  it('最初の入力途中の伝票は、決算整理より前の日付の伝票、日付が null の伝票は最後', () => {
    const year = createSampleYear()
    const vouchers = [
      ...year.vouchers.filter((voucher) => !voucher.draft),
      createDraftVoucher('v_7d3x5c9v1n2k', 9, null, false),
      createDraftVoucher('v_2n6m9x4c8v1k', 10, '2024-12-31', true),
    ]
    expect(firstDraftId(vouchers)).toBe('v_2n6m9x4c8v1k')
  })

  it('次の入力途中の伝票は、日付順で次のもの。最後の次は最初に回り、ほかに無ければ null', () => {
    const early = createDraftVoucher('v_9k3m7x1c5v2n', 9, '2024-02-15', false)
    const middle = createDraftVoucher('v_7d3x5c9v1n2k', 10, '2024-05-01', false)
    const late = createDraftVoucher('v_2n6m9x4c8v1k', 11, null, false)
    const vouchers = [late, middle, early]
    expect(nextDraftId(vouchers, early)).toBe(middle.id)
    expect(nextDraftId(vouchers, middle)).toBe(late.id)
    expect(nextDraftId(vouchers, late)).toBe(early.id)
    expect(nextDraftId([early], early)).toBeNull()
    // 消したあと・日付を変えたあとも、開いたときの場所から数える
    expect(nextDraftId([late, early], middle)).toBe(late.id)
    expect(nextDraftId([late, early, { ...middle, date: '2024-01-01' }], middle)).toBe(late.id)
  })

  // 入力途中のカードの行も、入力途中の行に数える（要件定義.md 4章・6章）。伝票のあとに、日付順で並ぶ
  it('入力途中のカードの行は、件数に入り、伝票のあとに日付順で並ぶ', () => {
    const draftUse = (id: string, date: string | null): CardUse => ({
      id,
      cardId: 'c_aaaaaaaaaaa1',
      subAccountId: null,
      text: '',
      payDate: null,
      payDateEdited: false,
      businessPercent: null,
      draft: true,
      date,
      accountId: null,
      amount: null,
    })
    const voucher = createDraftVoucher('v_9k3m7x1c5v2n', 9, '2024-12-01', false)
    const noDate = draftUse('u_aaaaaaaaaaa1', null)
    const march = draftUse('u_aaaaaaaaaaa2', '2024-03-01')
    const confirmed: CardUse = { ...draftUse('u_aaaaaaaaaaa3', '2024-01-01'), draft: false, date: '2024-01-01', accountId: 'k_001', amount: 100 }
    const year = { vouchers: [voucher], cardUses: [noDate, confirmed, march] }

    expect(countDraftRows(year)).toBe(3)
    expect(listDraftRows(year).map(rowId)).toEqual([voucher.id, march.id, noDate.id])
    expect(rowId(nextDraftRow(year, { type: 'voucher', voucher }))).toBe(march.id)
    expect(rowId(nextDraftRow(year, { type: 'cardUse', cardUse: noDate }))).toBe(voucher.id)
  })

  it('入力途中の伝票が無いと、最初の入力途中の伝票は null', () => {
    const year = createSampleYear()
    expect(firstDraftId(year.vouchers.filter((voucher) => !voucher.draft))).toBeNull()
  })

  it('確定した伝票の一覧に、入力途中の伝票が入らない', () => {
    const year = createLedgerYear()
    const confirmed = confirmedVouchers(year.vouchers)
    expect(confirmed.every((voucher) => voucher.draft === false)).toBe(true)
    expect(confirmed.map((voucher) => voucher.id)).not.toContain(SAMPLE_DRAFT_ID)
    expect(confirmed).toHaveLength(year.vouchers.length - 1)
  })

  it('どの期間の一覧にも、入力途中の伝票が入らない（科目と金額がすべて入っていても）', () => {
    const year = createLedgerYear()
    year.vouchers.push(createDraftVoucher('v_9k3m7x1c5v2n', 13, '2024-02-15', false))
    year.vouchers.push(createDraftVoucher('v_2n6m9x4c8v1k', 14, '2024-12-31', true))
    for (const period of [ALL, CLOSING, month(2), month(6), month(12)]) {
      expect(vouchersInPeriod(year.vouchers, period).every((voucher) => voucher.draft === false)).toBe(true)
    }
    expect(nos(vouchersInPeriod(year.vouchers, month(6)))).toEqual([])
  })
})

describe('期間', () => {
  it('月の範囲は両端を含み、同じ月を選べる。12月末の決算整理は除く', () => {
    const { vouchers } = createLedgerYear()
    expect(nos(vouchersInPeriod(vouchers, { type: 'range', from: 2, to: 3 }))).toEqual([10, 11, 2, 4])
    expect(nos(vouchersInPeriod(vouchers, { type: 'range', from: 12, to: 12 }))).toEqual([12])
  })

  it('決算整理の伝票（12月31日）は12月に入らず、決算整理ではない12月31日の伝票は12月に入る', () => {
    const year = createLedgerYear()
    expect(nos(vouchersInPeriod(year.vouchers, month(12)))).toEqual([12])
  })

  it('決算整理の期間には、決算整理の伝票だけが入る', () => {
    const year = createLedgerYear()
    expect(nos(vouchersInPeriod(year.vouchers, CLOSING))).toEqual([7, 8])
  })

  it('全期間には、決算整理の伝票とそれ以外の確定した伝票の両方が入る', () => {
    const year = createLedgerYear()
    expect(nos(vouchersInPeriod(year.vouchers, ALL))).toEqual([1, 9, 10, 11, 2, 4, 5, 6, 12, 7, 8])
  })

  it('月の期間には、その月の日付の伝票だけが入る', () => {
    const year = createLedgerYear()
    expect(nos(vouchersInPeriod(year.vouchers, month(1)))).toEqual([1, 9])
    expect(nos(vouchersInPeriod(year.vouchers, month(2)))).toEqual([10, 11, 2])
    expect(nos(vouchersInPeriod(year.vouchers, month(3)))).toEqual([4])
    expect(nos(vouchersInPeriod(year.vouchers, month(11)))).toEqual([])
  })

  // 保存形式.md 4.3: 日付が null の入力途中の伝票は、期間を月に絞っていても出す。
  it('日付が null の入力途中の伝票は、全期間とどの月にも入る', () => {
    const voucher = createDraftVoucher('v_9k3m7x1c5v2n', 13, null, false)
    expect(isInPeriod(voucher, ALL)).toBe(true)
    for (let value = 1; value <= 12; value++) expect(isInPeriod(voucher, month(value))).toBe(true)
  })

  it('日付のある入力途中の伝票は、今までどおり日付の月にだけ入る', () => {
    const voucher = createDraftVoucher('v_9k3m7x1c5v2n', 13, '2024-02-15', false)
    expect(isInPeriod(voucher, month(2))).toBe(true)
    expect(isInPeriod(voucher, month(3))).toBe(false)
  })
})

describe('並び順', () => {
  it('日付順に並び、同じ日付は no の順、決算整理は最後になる', () => {
    const year = createLedgerYear()
    // 配列の並びは no の 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 10, 12
    expect(nos(sortVouchers(year.vouchers))).toEqual([1, 9, 10, 11, 2, 4, 5, 6, 3, 12, 7, 8])
  })

  it('決算整理の伝票は、no が小さくても、同じ12月31日の決算整理ではない伝票より後になる', () => {
    const year = createLedgerYear()
    const sorted = nos(sortVouchers(year.vouchers))
    expect(sorted.indexOf(12)).toBeLessThan(sorted.indexOf(7))
  })

  // 保存形式.md 4.3: 日付が null の入力途中の伝票は、最後に no の順で並べる。
  it('日付が null の入力途中の伝票は、決算整理の伝票よりも後に、no の順で並ぶ', () => {
    const year = createLedgerYear()
    year.vouchers.push(createDraftVoucher('v_9k3m7x1c5v2n', 14, null, false))
    year.vouchers.push(createDraftVoucher('v_2n6m9x4c8v1k', 13, null, false))
    expect(nos(sortVouchers(year.vouchers))).toEqual([1, 9, 10, 11, 2, 4, 5, 6, 3, 12, 7, 8, 13, 14])
  })

  it('並べ替えは、元の配列の順を変えない', () => {
    const year = createLedgerYear()
    const before = nos(year.vouchers)
    sortVouchers(year.vouchers)
    vouchersInPeriod(year.vouchers, ALL)
    expect(nos(year.vouchers)).toEqual(before)
  })
})
