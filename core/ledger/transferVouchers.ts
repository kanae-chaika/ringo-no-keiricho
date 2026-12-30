// 振替伝票の画面に出す伝票の一覧と、その画面で直せる伝票かの判定。
import type { Voucher, YearFile } from '../model'
import { hasLedgerTargetEntry } from './accountLedger'
import type { LedgerTarget } from './accountLedger'
import { isSameVoucherContent } from './voucherContent'
import { isInPeriod, sortVouchers } from './period'
import type { Period } from './period'

export type EditableTransferVoucher = Extract<Voucher, { kind: 'transfer' | 'import' }>

// 振替伝票の画面に出す伝票か。按分と減価償却の伝票は、見るのと複製だけができる。
export function isTransferScreenVoucher(voucher: Pick<Voucher, 'kind'>): boolean {
  return isEditableKind(voucher) || voucher.kind === 'allocation' || voucher.kind === 'depreciation'
}

function isEditableKind(voucher: Pick<Voucher, 'kind'>): voucher is EditableTransferVoucher {
  return voucher.kind === 'transfer' || voucher.kind === 'import'
}

// 期間に入る伝票を、入力途中も含めて並び順で返す。「3 / 5」と前後の伝票は、この一覧の中の位置と件数から出す。
export function listTransferVouchers(year: YearFile, period: Period): Voucher[] {
  return sortVouchers(year.vouchers.filter((voucher) => isTransferScreenVoucher(voucher) && isInPeriod(voucher, period)))
}

// 対象の口座を借方か貸方で使っている、入力途中の振替伝票（取り込んだ伝票を含む）。年度の全部から、振替伝票の画面の全期間と同じ並び順で返す。
export function listDraftTransferVouchers(year: YearFile, target: LedgerTarget): Voucher[] {
  return listTransferVouchers(year, { type: 'all' }).filter(
    (voucher) => voucher.draft && isEditableKind(voucher) && hasLedgerTargetEntry(voucher, target),
  )
}

// 振替伝票の画面で訂正・削除できる伝票か。
export function canEditTransferVoucher(year: YearFile, voucher: Voucher): voucher is EditableTransferVoucher {
  return year.status !== 'closed' && isEditableKind(voucher)
}

// 日付が空のまま tab を押したときに入る、前の伝票の日付。画面に出している一覧（listTransferVouchers）から、
// 入力している伝票を除いた最後の伝票の日付。伝票が無いか、その伝票に日付が無ければ null。
export function previousTransferVoucherDate(vouchers: readonly Voucher[], currentVoucherId: string | null): string | null {
  return vouchers.filter((voucher) => voucher.id !== currentVoucherId).at(-1)?.date ?? null
}

// 帳簿の変更（取り消し・やり直し）で、足されたか中身が変わった、振替伝票の画面に出す伝票。無ければ null（消えただけのときも null）。
export function findChangedTransferVoucher(before: YearFile, after: YearFile): Voucher | null {
  const beforeById = new Map(before.vouchers.map((voucher) => [voucher.id, voucher]))
  const changed = after.vouchers.find((voucher) => {
    if (!isTransferScreenVoucher(voucher)) return false
    const previous = beforeById.get(voucher.id)
    return previous === undefined || !isSameVoucherContent(previous, voucher)
  })
  return changed ?? null
}
