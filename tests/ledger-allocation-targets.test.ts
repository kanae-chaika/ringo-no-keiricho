import { describe, expect, it } from 'vitest'
import { previousBusinessPercent } from '@core/ledger'
import type { Voucher, YearFile } from '@core/model'
import { accountByName, confirmedVoucher, createInputYear, editAccount, entry, subAccount, subAccountByName } from './fixtures/inputBook'

// Issue 旧#56 前回の割合（要件定義.md 5.1「前回の割合」、order の「人の回答」12）。
// 同じ勘定科目・補助科目で前に個別に按分した伝票のうち、最後に変えた伝票（updatedAt がいちばん新しいもの）の割合を出す。
// 帳簿は架空のもの。

// 通信費に補助科目「電話」「ネット」がある年度
function createYear(): YearFile {
  return editAccount(createInputYear(), '通信費', (account) => ({
    ...account,
    subAccounts: [subAccount('s_aaaaaaaaaad1', '電話', 'DENWA'), subAccount('s_aaaaaaaaaad2', 'ネット', 'NETTO')],
  }))
}

// 現金で払った通信費の伝票。businessPercent が null なら、按分していない伝票
function phoneVoucher(year: YearFile, id: string, no: number, businessPercent: number | null, updatedAt: string, subAccountName = '電話'): Voucher {
  const voucher = confirmedVoucher({ id, no, date: '2026-01-20' }, entry(year, '通信費', 1000, subAccountName), entry(year, '現金', 1000), '通信')
  return { ...voucher, businessPercent, updatedAt }
}

describe('previousBusinessPercent（前回の割合）', () => {
  const year = createYear()
  const phone = { accountId: accountByName(year, '通信費').id, subAccountId: subAccountByName(year, '通信費', '電話').id }
  const older = phoneVoucher(year, 'v_aaaaaaaaaab1', 1, 30, '2026-01-06T10:00:00+09:00')
  const newer = phoneVoucher(year, 'v_aaaaaaaaaab2', 2, 60, '2026-01-07T10:00:00+09:00')

  it('いちばん新しく変えた伝票の割合を出す', () => {
    expect(previousBusinessPercent([older, newer], phone, null)).toBe(60)
  })

  it('伝票の並びが逆でも、updatedAt で選ぶ', () => {
    expect(previousBusinessPercent([newer, older], phone, null)).toBe(60)
  })

  it('按分していない伝票は、新しくても数えない', () => {
    const notAllocated = phoneVoucher(year, 'v_aaaaaaaaaab3', 3, null, '2026-01-08T10:00:00+09:00')
    expect(previousBusinessPercent([older, notAllocated], phone, null)).toBe(30)
  })

  it('入力途中の伝票は、より新しくても数えない（確定した按分の割合を出す）', () => {
    const draft = { ...phoneVoucher(year, 'v_aaaaaaaaaab5', 5, 30, '2026-01-10T10:00:00+09:00'), draft: true } as Voucher
    expect(previousBusinessPercent([newer, draft], phone, null)).toBe(60)
    expect(previousBusinessPercent([draft], phone, null)).toBeNull()
  })

  it('いま入力している行の伝票は、前回に数えない', () => {
    expect(previousBusinessPercent([older, newer], phone, newer.id)).toBe(30)
  })

  it('補助科目が違う伝票は数えない', () => {
    const internet = phoneVoucher(year, 'v_aaaaaaaaaab4', 4, 90, '2026-01-09T10:00:00+09:00', 'ネット')
    expect(previousBusinessPercent([older, internet], phone, null)).toBe(30)
  })

  it('前に按分した伝票がなければ null', () => {
    const internet = phoneVoucher(year, 'v_aaaaaaaaaab4', 4, 90, '2026-01-09T10:00:00+09:00', 'ネット')
    expect(previousBusinessPercent([internet], phone, null)).toBeNull()
    expect(previousBusinessPercent([older], phone, older.id)).toBeNull()
  })
})
