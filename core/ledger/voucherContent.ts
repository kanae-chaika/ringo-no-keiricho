// 伝票の中身が同じかの比べ方（保存形式.md 4.7）。出納帳・振替伝票・履歴・仕訳日記帳が使う。
import type { DraftVoucherEntry, PendingVoucher, VoucherEntry, VoucherSnapshot } from '../model'

type AnyEntry = VoucherEntry | DraftVoucherEntry | null

function isSameEntry(a: AnyEntry, b: AnyEntry): boolean {
  if (a === null || b === null) return a === b
  return a.accountId === b.accountId && a.subAccountId === b.subAccountId && a.amount === b.amount
}

// 伝票の中身が同じか。ID・番号・日時と、科目の名前（保存のたびに科目の一覧から書き直す）は比べない。
// 出納帳の行を保存するかと、訂正の履歴を書くか（保存形式.md 4.7「内容が変わっていなければ書かない」）の両方に使う。
export function isSameVoucherContent(a: PendingVoucher, b: PendingVoucher): boolean {
  return a.kind === b.kind && isSameSnapshotContent(a, b)
}

// 入力から作り直した伝票（rebuilt）が、保存してある伝票（saved）のままか。そのままなら、保存も履歴もしない（保存形式.md 4.7）。
// 帳簿に入った伝票は、日付・行・金額・摘要が同じなら、作り直すと入力途中になるときも、そのままとみなす。
// 帳簿にある摘要の先頭が式の記号のとき、金額を「1280」から「1,280」に打ち直しただけで、入力途中に戻さないため（要件定義.md 4章「確定と間違い」）
export function isUnchangedVoucher(rebuilt: PendingVoucher, saved: PendingVoucher): boolean {
  return rebuilt.kind === saved.kind && isSameSnapshotContent(saved.draft ? rebuilt : { ...rebuilt, draft: false }, saved)
}

// 伝票の1行の中身が同じか。科目の名前は比べない。
export function isSameLineContent(a: VoucherSnapshot['lines'][number], b: VoucherSnapshot['lines'][number]): boolean {
  return a.text === b.text && isSameEntry(a.debit, b.debit) && isSameEntry(a.credit, b.credit)
}

// 履歴に残す中身（保存形式.md 4.7）が同じか。履歴の before・after どうしも比べられる。記帳日と、科目の名前は比べない。
export function isSameSnapshotContent(a: Omit<VoucherSnapshot, 'enteredAt'>, b: Omit<VoucherSnapshot, 'enteredAt'>): boolean {
  if (a.date !== b.date || a.closing !== b.closing || a.draft !== b.draft || a.businessPercent !== b.businessPercent) return false
  if (a.lines.length !== b.lines.length) return false
  return a.lines.every((line, index) => isSameLineContent(line, b.lines[index]))
}
