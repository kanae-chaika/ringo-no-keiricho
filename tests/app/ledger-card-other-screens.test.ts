import { describe, expect, it, vi } from 'vitest'
import type { CashbookRowInput, CashbookTab } from '@core/ledger'
import type { Voucher, VoucherKind, YearFile } from '@core/model'
import type { LedgerStore } from '../../src/stores/ledger'
import { ACCOUNT, SUB_ACCOUNT } from '../fixtures/sampleBook'
import { setupSampleLedger } from './transferLedger'

// 自動で作ったカードの仕訳は、出納帳から変えられず消せない（order AC9）。
// 振替伝票の画面からの訂正・削除は tests/app/ledger-transfer.test.ts で確かめている。
// 見本の帳簿には、カードの利用の伝票と引き落としの伝票がある。

const BANK_A_TAB: CashbookTab = { accountId: ACCOUNT.ordinaryDeposit, subAccountId: SUB_ACCOUNT.bankA, accountName: '普通預金', subAccountName: 'A銀行' }

// そろった出納帳の行（支出 2,000 円の消耗品費）
const ROW_INPUT: CashbookRowInput = {
  dateInput: '7/31',
  counterpartAccountId: ACCOUNT.supplies,
  subAccountId: null,
  text: '架空の書き換え',
  incomeInput: '',
  expenseInput: '2000',
  businessPercentInput: null,
}

function openYear(store: LedgerStore): YearFile {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
}

function voucherOfKind(store: LedgerStore, kind: VoucherKind): Voucher {
  const found = openYear(store).vouchers.find((voucher) => voucher.kind === kind)
  if (found === undefined) throw new Error(`kind が ${kind} の伝票がない`)
  return found
}

describe('出納帳からカードの伝票を変える', () => {
  it.each<VoucherKind>(['cardUse', 'cardPayment'])('%s の伝票は、出納帳の行として保存しても、削除しても変わらない', async (kind) => {
    const { storage, store } = await setupSampleLedger()
    const saveText = vi.spyOn(storage, 'saveText')
    const before = openYear(store)
    const { id } = voucherOfKind(store, kind)

    expect(store.saveCashbookRow({ voucherId: id, tab: BANK_A_TAB, input: ROW_INPUT })).toBeNull()
    store.deleteVoucher(id)
    await store.flushSaves()

    expect(openYear(store)).toEqual(before)
    expect(saveText).not.toHaveBeenCalled()
    expect(store.canUndo.value).toBe(false)
  })
})
