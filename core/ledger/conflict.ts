// ほかのパソコンと食い違ったときに、自分の内容で上書きする年度のファイル（保存形式.md 7章）。
// 履歴はディスクのファイルの続きに足し、上書きで変わった分も、方法を「食い違い」（conflict）として書く（4.7）。
// 両方の端末で同じ番号を付けていた伝票は、自分の側に新しい番号を付ける。ファイルには触らない。
import type { PendingVoucher, YearFile } from '../model'
import { commitYearChange } from './history'
import type { CommitContext } from './history'

// ディスクにある内容（disk）を、自分の内容（own）で上書きした年度のファイル。context の cause は conflict にする。
// revision・savedAt・savedBy はディスクの値にする（保存するときに revision を1増やす）。
// 最後に保存したあとで自分の端末に積んだ履歴は持ち込まず、ディスクの内容から自分の内容への差分として書く。
// 自分の側にだけある伝票は、新しく足した伝票なので履歴に書かない（4.7「新しい伝票は書かない」）
export function overwriteYearOnConflict(disk: YearFile, own: YearFile, context: CommitContext): YearFile {
  const diskIds = new Set(disk.vouchers.map((voucher) => voucher.id))
  const diskHistoryIds = new Set(disk.history.flatMap((entry) => (entry.target === 'voucher' ? [entry.id] : [])))
  // ディスクで使っている番号と、その伝票の ID（履歴にだけある、消した伝票の番号も入れる）
  const diskNos = new Map<number, Set<string>>()
  const useNo = (no: number | null, id: string): void => {
    if (no === null) return
    const ids = diskNos.get(no) ?? new Set<string>()
    ids.add(id)
    diskNos.set(no, ids)
  }
  for (const voucher of disk.vouchers) useNo(voucher.no, voucher.id)
  for (const entry of disk.history) if (entry.target === 'voucher') useNo(entry.no, entry.id)

  // 番号を残すのは、ディスクでその番号を使う伝票が無いか、この伝票の ID だけのとき。
  // ディスクに同じ ID がある伝票（開いたとき入力途中だった伝票など）でも、番号がほかの伝票と重なれば付け直す
  let last = Math.max(disk.lastVoucherNo, own.lastVoucherNo)
  const renumbered = own.vouchers.map((voucher) => {
    if (voucher.no === null) return voucher
    const users = diskNos.get(voucher.no)
    if (users === undefined || (users.size === 1 && users.has(voucher.id))) return voucher
    last += 1
    return { ...voucher, no: last }
  })
  const base: YearFile = { ...disk, lastVoucherNo: last }
  // 履歴は、ディスクにもある伝票と、ディスクの履歴にある伝票の分だけを比べる（自分の側で新しく足した伝票は書かない）
  const known = renumbered.filter((voucher) => diskIds.has(voucher.id) || diskHistoryIds.has(voucher.id))
  const proposed = { ...own, vouchers: known as PendingVoucher[], revision: disk.revision, savedAt: disk.savedAt, savedBy: disk.savedBy }
  const committed = commitYearChange(base, proposed, context)
  // 比べた伝票は、ディスクから引き継いだ番号と記帳日の入った値（commit の結果）にする。並びは自分の側のまま
  const committedById = new Map(committed.vouchers.map((voucher) => [voucher.id, voucher]))
  const vouchers = renumbered.map((voucher) => committedById.get(voucher.id) ?? voucher)
  return { ...committed, vouchers }
}
