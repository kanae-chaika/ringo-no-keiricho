// 伝票を足した見本の年度に、lastVoucherNo（今まで使った最大の伝票番号。保存形式.md 4.1）を合わせる。
import type { YearFile } from '@core/model'

export function withLastVoucherNo(year: YearFile): YearFile {
  const nos = year.vouchers.flatMap((voucher) => (voucher.no === null ? [] : [voucher.no]))
  return { ...year, lastVoucherNo: Math.max(year.lastVoucherNo, ...nos) }
}
