// 帳票の計算の対象・期間・並び順。仕訳日記帳・元帳・試算表・繰越は、ここを使う。
import type { CardUse, Voucher } from '../model'

// 期間。全期間・月（1〜12月）・月の範囲・決算整理。
export type Period = { type: 'all' } | { type: 'month'; month: number } | { type: 'closing' } | { type: 'range'; from: number; to: number }

// 確定した伝票。帳票の計算に入れるのは、これだけ。
export type ConfirmedVoucher = Extract<Voucher, { draft: false }>

function isConfirmed(voucher: Voucher): voucher is ConfirmedVoucher {
  return !voucher.draft
}

// 確定した伝票だけを、元の順のまま返す。入力途中の伝票は、どの計算にも入れない。
export function confirmedVouchers(vouchers: readonly Voucher[]): ConfirmedVoucher[] {
  return vouchers.filter(isConfirmed)
}

// 入力途中の伝票の id の一覧（元の順）。
export function draftVoucherIds(vouchers: readonly Voucher[]): string[] {
  return vouchers.filter((voucher) => voucher.draft).map((voucher) => voucher.id)
}

// 入力途中の伝票の件数（要件定義.md 5.6 の「入力途中の行がN件あります」）。
export function countDraftVouchers(vouchers: readonly Voucher[]): number {
  return draftVoucherIds(vouchers).length
}

// 入力途中の行（要件定義.md 4章）。入力途中の伝票（出納帳・振替伝票）か、入力途中のカードの利用（カードの画面の行。伝票はまだ無い）
export type DraftRow = { type: 'voucher'; voucher: Voucher } | { type: 'cardUse'; cardUse: CardUse }

// 入力途中の行を持つもの（年度のファイル）
type DraftSource = { vouchers: readonly Voucher[]; cardUses: readonly CardUse[] }

function draftRowId(row: DraftRow): string {
  return row.type === 'voucher' ? row.voucher.id : row.cardUse.id
}

// 入力途中のカードの利用の並び順: 日付順（日付が null の行は最後）、同じ日付は ID の順
function compareDraftCardUses(a: CardUse, b: CardUse): number {
  if (a.date !== b.date) {
    if (a.date === null || b.date === null) return a.date === null ? 1 : -1
    return a.date < b.date ? -1 : 1
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

// 入力途中の行の並び順: 伝票（compareVouchers の順）のあとに、カードの利用
function compareDraftRows(a: DraftRow, b: DraftRow): number {
  if (a.type === 'voucher' && b.type === 'voucher') return compareVouchers(a.voucher, b.voucher)
  if (a.type === 'cardUse' && b.type === 'cardUse') return compareDraftCardUses(a.cardUse, b.cardUse)
  return a.type === 'voucher' ? -1 : 1
}

// 年度の入力途中の行の全部（並び順）。帳票の「入力途中の行がN件あります」と「行を見る」「次へ」、年度の確定が、ここを使う
export function listDraftRows(year: DraftSource): DraftRow[] {
  const rows: DraftRow[] = [
    ...year.vouchers.filter((voucher) => voucher.draft).map((voucher): DraftRow => ({ type: 'voucher', voucher })),
    ...year.cardUses.filter((cardUse) => cardUse.draft).map((cardUse): DraftRow => ({ type: 'cardUse', cardUse })),
  ]
  return rows.sort(compareDraftRows)
}

// 入力途中の行の件数（伝票と、カードの利用）
export function countDraftRows(year: DraftSource): number {
  return listDraftRows(year).length
}

// 並び順で最初の入力途中の行。帳票の「入力途中の行」の知らせの「行を見る」で開く。無ければ null。
export function firstDraftRow(year: DraftSource): DraftRow | null {
  return listDraftRows(year)[0] ?? null
}

// from を開いたあとに開く、次の入力途中の行。並び順で from より後の最初の行で、無ければ、残っている最初の行に回る。from のほかに無ければ null。
// from は、開いたときの中身のまま渡す（直して日付が変わった・消したあとも、開いたときの場所から数えるため）
export function nextDraftRow(year: DraftSource, from: DraftRow): DraftRow | null {
  const others = listDraftRows(year).filter((row) => draftRowId(row) !== draftRowId(from))
  return others.find((row) => compareDraftRows(row, from) > 0) ?? others[0] ?? null
}

// 日付のある伝票。確定した伝票は、いつも日付がある（日付が null になりうるのは入力途中の伝票だけ）。
export type DatedVoucher = Voucher & { date: string }

export function hasVoucherDate(voucher: Voucher): voucher is DatedVoucher {
  return voucher.date !== null
}

// 日付（YYYY-MM-DD）の月。
function monthOf(voucher: DatedVoucher): number {
  return Number(voucher.date.slice(5, 7))
}

// 伝票が期間に入るか。決算整理の伝票は、日付が12月31日でも12月には入れず、決算整理の期間に入れる。
// 日付が null の入力途中の伝票は、どの月に絞っても出す（保存形式.md 4.3）。
export function isInPeriod(voucher: Voucher, period: Period): boolean {
  switch (period.type) {
    case 'all':
      return true
    case 'closing':
      return voucher.closing
    case 'range':
      return !voucher.closing && (!hasVoucherDate(voucher) || (period.from <= monthOf(voucher) && monthOf(voucher) <= period.to))
    case 'month':
      return !voucher.closing && (!hasVoucherDate(voucher) || monthOf(voucher) === period.month)
  }
}

// 伝票が期間より前にあるか。期間の開始残高に入れる伝票を決める。
// 決算整理の期間より前は、決算整理ではない伝票すべて。全期間より前の伝票は無い。
export function isBeforePeriod(voucher: DatedVoucher, period: Period): boolean {
  switch (period.type) {
    case 'all':
      return false
    case 'closing':
      return !voucher.closing
    case 'range':
    case 'month':
      return !voucher.closing && monthOf(voucher) < (period.type === 'range' ? period.from : period.month)
  }
}

// no の順（保存形式.md 4.3）。no が null の伝票（帳簿にまだ入っていない伝票）は、番号のある伝票のあとに createdAt の順。
// ファイルの中の並び（core/io の書き出し）と、同じ日付の中の並びの両方に使う。
export function compareVouchersByNo(a: Voucher, b: Voucher): number {
  if (a.no !== null && b.no !== null) return a.no - b.no
  if (a.no !== null || b.no !== null) return a.no === null ? 1 : -1
  return Date.parse(a.createdAt) - Date.parse(b.createdAt)
}

// 並び順（保存形式.md 4.3）: 日付順（決算整理は最後）、同じ日付は no の順。
// 日付が null の入力途中の伝票は、決算整理よりも後の最後に、no の順で並べる。
export function compareVouchers(a: Voucher, b: Voucher): number {
  if (a.date === null || b.date === null) {
    if (a.date !== b.date) return a.date === null ? 1 : -1
    return compareVouchersByNo(a, b)
  }
  if (a.closing !== b.closing) return a.closing ? 1 : -1
  if (a.date !== b.date) return a.date < b.date ? -1 : 1
  return compareVouchersByNo(a, b)
}

// 並び順に並べた写しを返す。元の配列は変えない。
export function sortVouchers<V extends Voucher>(vouchers: readonly V[]): V[] {
  return [...vouchers].sort(compareVouchers)
}

// no の順（仕訳日記帳の入力順）に並べた写しを返す。元の配列は変えない。
// 配列の順は no の順とは限らないので、並べ直す。
export function sortVouchersByNo<V extends Voucher>(vouchers: readonly V[]): V[] {
  return [...vouchers].sort(compareVouchersByNo)
}

// 伝票が属する区分。元帳の月ごとの合計の行の単位で、isInPeriod の月・決算整理と同じ区分にする。
export type VoucherPeriod = Extract<Period, { type: 'month' | 'closing' }>

export function periodOfVoucher(voucher: DatedVoucher): VoucherPeriod {
  return voucher.closing ? { type: 'closing' } : { type: 'month', month: monthOf(voucher) }
}

// 期間内の確定した伝票を、並び順で返す。
export function vouchersInPeriod(vouchers: readonly Voucher[], period: Period): ConfirmedVoucher[] {
  return sortVouchers(confirmedVouchers(vouchers).filter((voucher) => isInPeriod(voucher, period)))
}
