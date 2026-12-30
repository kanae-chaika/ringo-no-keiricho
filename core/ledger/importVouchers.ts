// 取り込んだ仕訳から、帳簿の形の伝票を作る（保存形式.md 4.3、Issue 旧#59 の Q9・Q10）。帳簿には入れない。渡された値は書き換えない。
//   kind は import、origin は importOrigin（取り込み元は context の source）。元の伝票番号は使わない（番号と記帳日は、開いている帳簿を置き換える所が入れる）
//   決算整理の伝票は、年度の12月31日の決算整理にする（CSV の決算整理の伝票が持つ日付は、年度の外かを確かめるのにだけ使う）。伝票は日付の順に並べ、決算整理を最後にする
//   事業部と税区分は使わない（事業部をまとめた金額で入れる）
//   年度の外の日付と、当て先の決まっていない名前があれば、伝票を1件も作らず、全部を理由として返す
import type { ImportSource, ImportedEntry, ImportedJournal, ImportedVoucher, PendingVoucher, VoucherEntry, VoucherLine, YearFile } from '../model'
import { isOutsideYear } from './importGuard'
import type { UnresolvedImportName } from './importGuard'
import type { ImportResolution } from './importNames'
import { importOrigin } from './importOrigin'
import { indexAccounts } from './names'

export type ImportVoucherRejection = { kind: 'dateOutsideYear'; line: number } | UnresolvedImportName

export type ImportVoucherContext = {
  // 作る伝票の日時
  at: string
  // 新しい伝票の ID（既にある伝票・履歴に残る伝票と重ならないもの）を作る
  newVoucherId: () => string
  // 取り込み元（origin.source に入れる値）
  source: ImportSource
}

export type ImportVouchersResult = { ok: true; vouchers: PendingVoucher[] } | { ok: false; rejections: ImportVoucherRejection[] }

type Resolved = { accountId: string; subAccountId: string | null }

// 取り込む名前の当て先。決まっていなければ、理由を足して null を返す（同じ名前の理由は1つだけ）
function resolveEntry(entry: ImportedEntry, resolution: ImportResolution, rejections: ImportVoucherRejection[]): Resolved | null {
  const add = (rejection: UnresolvedImportName): null => {
    if (!rejections.some((item) => JSON.stringify(item) === JSON.stringify(rejection))) rejections.push(rejection)
    return null
  }
  const target = resolution.accounts.get(entry.accountName)
  if (target === undefined) return add({ kind: 'unresolvedAccount', name: entry.accountName })
  if (entry.subAccountName === null) return { accountId: target.accountId, subAccountId: null }
  const subAccountId = target.subAccounts.get(entry.subAccountName)
  if (subAccountId === undefined) return add({ kind: 'unresolvedSubAccount', accountName: entry.accountName, name: entry.subAccountName })
  return { accountId: target.accountId, subAccountId }
}

// 日付の順（決算整理は最後）。同じ日付は、取り込み元の順のまま
function sortVouchers(vouchers: readonly ImportedVoucher[]): ImportedVoucher[] {
  const rank = (voucher: ImportedVoucher): string => (voucher.closing ? '\uffff' : (voucher.date ?? ''))
  return [...vouchers].sort((a, b) => (rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : 0))
}

export function buildImportVouchers(journal: ImportedJournal, year: YearFile, resolution: ImportResolution, context: ImportVoucherContext): ImportVouchersResult {
  const rejections: ImportVoucherRejection[] = []
  const index = indexAccounts(year)
  const toEntry = (entry: ImportedEntry | null): VoucherEntry | null => {
    if (entry === null) return null
    const resolved = resolveEntry(entry, resolution, rejections)
    if (resolved === null) return null
    const account = index.account(resolved.accountId)
    const subAccountName = resolved.subAccountId === null ? null : index.subAccount(resolved.accountId, resolved.subAccountId).name
    return { accountId: resolved.accountId, accountName: account.name, subAccountId: resolved.subAccountId, subAccountName, amount: entry.amount }
  }
  const built = sortVouchers(journal.vouchers).map((voucher) => {
    if (isOutsideYear(voucher.date, year.year)) rejections.push({ kind: 'dateOutsideYear', line: voucher.sourceLine })
    const lines: VoucherLine<VoucherEntry>[] = voucher.lines.map((line) => ({ debit: toEntry(line.debit), credit: toEntry(line.credit), text: line.text }))
    return { voucher, lines }
  })
  if (rejections.length > 0) return { ok: false, rejections }
  const vouchers = built.map(({ voucher, lines }): PendingVoucher => {
    const date = voucher.closing ? `${year.year}-12-31` : voucher.date
    if (date === null) throw new Error(`取り込み元の ${voucher.sourceLine}行目から始まる伝票が、決算整理でないのに日付を持たない`)
    return {
      id: context.newVoucherId(),
      kind: 'import',
      origin: importOrigin(context.source, voucher),
      draft: false,
      closing: voucher.closing,
      date,
      no: null,
      enteredAt: null,
      businessPercent: null,
      createdAt: context.at,
      updatedAt: context.at,
      lines,
    }
  })
  return { ok: true, vouchers }
}
