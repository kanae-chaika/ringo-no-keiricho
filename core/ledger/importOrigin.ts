// 取り込んだ伝票の origin（保存形式.md 4.3、Issue 旧#59 の Q9、Issue 旧#60）。
// source は取り込み元。line は、書き出しテキストと CSV ではファイルの行番号、.tien では仕訳の配列の何番目か（どれも伝票の1行目。1から）
import type { ImportSource, ImportedVoucher, VoucherOrigins } from '../model'

export function importOrigin(source: ImportSource, voucher: Pick<ImportedVoucher, 'sourceLine'>): VoucherOrigins['import'] {
  return { source, line: voucher.sourceLine }
}
