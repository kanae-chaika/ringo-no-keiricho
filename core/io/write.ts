// 書き出し（order「1. 書き出し」、保存形式.md 2章・4.3）。
// revision・savedAt・savedBy は渡された値のまま書く（進めるのは実際に保存する側）。
// 渡された値は書き換えず、新しい値を作って文字列にする。
import type { DraftVoucherEntry, OfficeFile, Voucher, VoucherEntry, VoucherLine, YearFile } from '../model'
import { compareVouchersByNo } from '../ledger/period'
import { createAccountIndex, resolveReference, resolveSubAccountName } from './accountIndex'
import type { AccountIndex } from './accountIndex'
import { childPath, itemPath } from './checks'
import type { FileIssue, IoResult } from './issue'

// 字下げは半角スペース2つ、行末は LF、最後に改行を1つ、BOM なし（2章）。
export function toJsonText(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`
}

type Entry = VoucherEntry | DraftVoucherEntry

// 行の名前を、同じファイルの科目の一覧（4.2）から書き直す（4.3）。
// 科目の ID が null の欄（入力途中の伝票）は、名前を書く科目が無いので accountName を null にする。
// 補助科目も同じで、subAccountId が null なら subAccountName も null。
// 科目が null で補助科目だけ入っている欄は、ファイル全体の補助科目から名前を探して書き直す。
function renameEntry<E extends Entry>(issues: FileIssue[], index: AccountIndex, entry: E | null, path: string): E | null {
  if (entry === null) return entry
  if (entry.accountId === null) {
    if (entry.subAccountId === null) return { ...entry, accountName: null, subAccountName: null }
    const subAccountName = resolveSubAccountName(issues, index, entry.subAccountId, childPath(path, 'subAccountId'))
    if (subAccountName === undefined) return entry
    return { ...entry, accountName: null, subAccountName }
  }
  const names = resolveReference(issues, index, entry.accountId, entry.subAccountId, {
    accountId: childPath(path, 'accountId'),
    subAccountId: childPath(path, 'subAccountId'),
  })
  if (names === undefined) return entry
  return { ...entry, accountName: names.accountName, subAccountName: names.subAccountName }
}

function renameVoucher(issues: FileIssue[], index: AccountIndex, voucher: Voucher, path: string): Voucher {
  const linesPath = childPath(path, 'lines')
  const lines = (voucher.lines as VoucherLine<Entry>[]).map((line, lineIndex) => {
    const linePath = itemPath(linesPath, lineIndex)
    return {
      ...line,
      debit: renameEntry(issues, index, line.debit, childPath(linePath, 'debit')),
      credit: renameEntry(issues, index, line.credit, childPath(linePath, 'credit')),
    }
  })
  // 名前だけを変え、ID と金額（draft で null を許すかを決める欄）は元のままなので、元の伝票の型に収まる。
  return { ...voucher, lines } as Voucher
}

export function serializeOfficeFile(file: OfficeFile): string {
  return toJsonText(file)
}

// ID に当たる科目・補助科目が無いときは、勝手な名前を入れずに失敗を返す。
// 履歴（4.7）の lines の名前は、その時点のまま残すので書き直さない。
export function serializeYearFile(file: YearFile): IoResult<string> {
  const index = createAccountIndex(file.accounts)
  const issues: FileIssue[] = []
  const vouchers = file.vouchers.map((voucher, voucherIndex) =>
    renameVoucher(issues, index, voucher, itemPath('vouchers', voucherIndex)),
  )
  if (issues.length > 0) return { ok: false, issues }
  // ファイルの中は no の順。no が null の伝票は、そのあとに createdAt の順（4.3）
  const sorted = [...vouchers].sort(compareVouchersByNo)
  return { ok: true, value: toJsonText({ ...file, vouchers: sorted }) }
}
