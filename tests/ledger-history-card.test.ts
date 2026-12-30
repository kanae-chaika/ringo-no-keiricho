import { describe, expect, it } from 'vitest'
import { commitYearChange } from '@core/ledger'
import type { HistoryCause, Voucher, YearFile } from '@core/model'
import { createSampleYear } from './fixtures/sampleBook'

// カードの画面の操作でアプリが訂正・削除したカードの伝票（kind が cardUse・cardPayment）の履歴の方法（要件定義.md 5.10、保存形式.md 4.7 の cause の表）。
// 画面の操作（cause が input）で変わった分は「自動」。取り消し・やり直し・バックアップに戻すなどは、その操作の方法のまま残す。
// 見本の帳簿には、カードの利用の伝票（no 4）と引き落としの伝票（no 5）と、出納帳の伝票がある。

const AT = '2024-12-12T09:30:00+09:00'
const DEVICE_ID = 'd_4h8s2k9w1m3p'
const CARD_USE_ID = 'v_9n5m1x7c3v8k'
const CARD_PAYMENT_ID = 'v_5x1c9v3n7m2k'

function commit(before: YearFile, proposed: YearFile, cause: HistoryCause) {
  return commitYearChange(before, proposed, { at: AT, by: DEVICE_ID, cause, voucherEditUnit: 'voucher', newBatchId: () => 'h_aaaaaaaaaaa1' })
}

// 利用と引き落としの金額を 1,320 円から 1,500 円にした年度
function withCardAmount(year: YearFile, amount: number): YearFile {
  const edit = (voucher: Voucher): Voucher => {
    if (voucher.id !== CARD_USE_ID && voucher.id !== CARD_PAYMENT_ID) return voucher
    if (voucher.draft) throw new Error('カードの伝票は入力途中にならない')
    const [line] = voucher.lines
    const debit = line.debit === null ? null : { ...line.debit, amount }
    const credit = line.credit === null ? null : { ...line.credit, amount }
    return { ...voucher, lines: [{ ...line, debit, credit }], updatedAt: AT }
  }
  return { ...year, vouchers: year.vouchers.map(edit) }
}

function writtenOf(before: YearFile, after: YearFile) {
  return after.history.slice(before.history.length).map((entry) => [entry.target, entry.action, entry.cause, entry.id])
}

describe('カードの伝票の履歴の方法', () => {
  it('画面の操作で訂正した利用と引き落としの伝票は、方法が「自動」になる', () => {
    const before = createSampleYear()

    const after = commit(before, withCardAmount(before, 1500), 'input')

    expect(writtenOf(before, after)).toEqual([
      ['voucher', 'edit', 'auto', CARD_USE_ID],
      ['voucher', 'edit', 'auto', CARD_PAYMENT_ID],
    ])
  })

  it('画面の操作で消した引き落としの伝票は、「削除・自動」で残る', () => {
    const before = createSampleYear()
    const proposed = { ...before, vouchers: before.vouchers.filter((voucher) => voucher.id !== CARD_PAYMENT_ID) }

    const after = commit(before, proposed, 'input')

    expect(writtenOf(before, after)).toEqual([['voucher', 'delete', 'auto', CARD_PAYMENT_ID]])
  })

  it.each<HistoryCause>(['undo', 'redo', 'restoreBackup'])('%s で変わったカードの伝票は、その方法のまま残す', (cause) => {
    const before = createSampleYear()

    const after = commit(before, withCardAmount(before, 1500), cause)

    expect(writtenOf(before, after).map(([, , written]) => written)).toEqual([cause, cause])
  })

  it('同じ操作で変わった出納帳の伝票は、「入力」のまま', () => {
    const before = createSampleYear()
    const cashbook = before.vouchers.find((voucher) => voucher.kind === 'cashbook' && !voucher.draft)
    if (cashbook === undefined || cashbook.draft) throw new Error('見本に確定した出納帳の伝票がない')
    const edited = withCardAmount(before, 1500)
    const proposed: YearFile = {
      ...edited,
      vouchers: edited.vouchers.map((voucher) => (voucher.id === cashbook.id ? { ...cashbook, lines: cashbook.lines.map((line, index) => (index === 0 ? { ...line, text: '直した摘要' } : line)) } : voucher)),
    }

    const after = commit(before, proposed, 'input')

    const causeById = new Map(after.history.slice(before.history.length).map((entry) => [entry.id, entry.cause]))
    expect(causeById.get(cashbook.id)).toBe('input')
    expect(causeById.get(CARD_USE_ID)).toBe('auto')
  })
})
