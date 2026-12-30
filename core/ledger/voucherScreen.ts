// 伝票を入力した画面と、出納帳でその伝票の行が出るタブの判定。帳票・履歴・検索の行から、伝票を入力した画面へ移るのに使う。
import type { VoucherKind, YearFile } from '../model'
import { hasLedgerTargetEntry } from './accountLedger'
import type { CashbookTab } from './cashbook'
import { cashbookRowInputFromVoucher } from './cashbookInput'
import { listCashbookTabs } from './cashbookTabs'
import { isTransferScreenVoucher } from './transferVouchers'

export type VoucherScreen = 'cashbook' | 'transfer' | 'card'

// 伝票を入力した画面。カードの利用と引き落としの伝票は、カードの画面（要件定義.md 5.9）。
export function voucherScreenOf(kind: VoucherKind): VoucherScreen {
  if (kind === 'cashbook') return 'cashbook'
  return isTransferScreenVoucher({ kind }) ? 'transfer' : 'card'
}

// 出納帳で、伝票の行が出るタブ。伝票の口座のタブは、伝票があるだけで「使っている」ので、足したタブが無くても出ている。
// 口座の間の振替のように2つ以上のタブに出る伝票は、並び順で最初の、行を入力できるタブにする。
// 入力できる行に戻せない確定した伝票は、行の見えるタブにする。帳簿に無い伝票と、どのタブにも行が出ない伝票は null。
export function findCashbookTabOfVoucher(year: YearFile, voucherId: string): CashbookTab | null {
  const voucher = year.vouchers.find((item) => item.id === voucherId)
  if (voucher === undefined) return null
  const tabs = listCashbookTabs(year, [])
  const editableTab = tabs.find((tab) => cashbookRowInputFromVoucher(voucher, tab, year) !== null)
  if (editableTab !== undefined) return editableTab
  // 入力途中の伝票は、入力できる行に戻せないタブには出ない
  if (voucher.draft) return null
  return tabs.find((tab) => hasLedgerTargetEntry(voucher, tab)) ?? null
}
