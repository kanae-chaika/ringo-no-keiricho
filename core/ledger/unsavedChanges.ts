// 最後に保存した帳簿と、開いている帳簿の違い（Issue 旧#41）。保存せずに閉じるかを確かめる窓で、消える変更の中身を見せるために使う。
// 1つの伝票・勘定科目・補助科目・ブックマーク・摘要につき1件にまとめ、修正は変えたあとの内容を出す。
import type { OfficeFile, Voucher, YearFile } from '../model'
import { isSameVoucherContent } from './voucherContent'

export type LedgerFiles = { office: OfficeFile; year: YearFile }

export type UnsavedChange = {
  action: 'add' | 'edit' | 'delete'
  // 何の変更か（「伝票 5」「勘定科目」など）
  target: string
  // 伝票の日付。伝票でないもの・日付の無い伝票は null
  date: string | null
  // 伝票の勘定科目（「消耗品費 / 現金」）、勘定科目の名前など。無ければ空文字
  title: string
  // 伝票の摘要、「開始残高」など。無ければ空文字
  detail: string
  amount: number | null
}

type Item = { id: string }
type Difference<T> = { action: UnsavedChange['action']; before: T | null; item: T }

// 中身が同じか。どちらも保存形式の値（JSON にできる値）なので、文字にして比べる
function isSame(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

// ID で突き合わせた違い。今の並びの順に、最後に消したものを並べる
function differencesOf<T extends Item>(before: readonly T[], after: readonly T[], isSameItem: (a: T, b: T) => boolean): Difference<T>[] {
  const beforeById = new Map(before.map((item) => [item.id, item]))
  const afterIds = new Set(after.map((item) => item.id))
  const kept = after.flatMap((item): Difference<T>[] => {
    const old = beforeById.get(item.id)
    if (old === undefined) return [{ action: 'add', before: null, item }]
    return isSameItem(old, item) ? [] : [{ action: 'edit', before: old, item }]
  })
  const deleted = before.filter((item) => !afterIds.has(item.id)).map((item): Difference<T> => ({ action: 'delete', before: item, item }))
  return [...kept, ...deleted]
}

// 両方にあるものの並びが変わったか（足した・消しただけでは変わらない）
function isReordered(before: readonly Item[], after: readonly Item[]): boolean {
  const beforeIds = new Set(before.map((item) => item.id))
  const afterIds = new Set(after.map((item) => item.id))
  return !isSame(
    before.filter((item) => afterIds.has(item.id)).map((item) => item.id),
    after.filter((item) => beforeIds.has(item.id)).map((item) => item.id),
  )
}

function changeOf(action: UnsavedChange['action'], target: string, title = '', detail = ''): UnsavedChange {
  return { action, target, date: null, title, detail, amount: null }
}

// 名前を変えたときは、前の名前も出す（どれの名前を変えたかが分かるように）
function renamedTitle(before: string | undefined, after: string): string {
  return before === undefined || before === after ? after : `${before} → ${after}`
}

type Entry = Voucher['lines'][number]['debit']

function sumOf(entries: readonly Entry[]): number | null {
  const amounts = entries.flatMap((entry) => (entry === null || entry.amount === null ? [] : [entry.amount]))
  return amounts.length === 0 ? null : amounts.reduce((total, amount) => total + amount, 0)
}

function voucherChange({ action, item }: Difference<Voucher>, accountNames: ReadonlyMap<string, string>): UnsavedChange {
  const lines: { debit: Entry; credit: Entry; text: string }[] = item.lines
  // 行が持つ名前は保存のときに書き直すので、いまの一覧の名前を先に見る
  const nameOf = (entry: Entry): string | null => (entry === null || entry.accountId === null ? null : (accountNames.get(entry.accountId) ?? entry.accountName))
  const names = (side: 'debit' | 'credit'): string[] => [...new Set(lines.flatMap((line) => nameOf(line[side]) ?? []))]
  const sideText = (found: string[]): string => (found.length <= 1 ? (found[0] ?? '') : `${found[0]} ほか`)
  return {
    action,
    target: item.no === null ? '伝票' : `伝票 ${item.no}`,
    date: item.date,
    title: [sideText(names('debit')), sideText(names('credit'))].filter((name) => name !== '').join(' / '),
    detail: lines.find((line) => line.text !== '')?.text ?? '',
    amount: sumOf(lines.map((line) => line.debit)) ?? sumOf(lines.map((line) => line.credit)),
  }
}

// 勘定科目か補助科目。office.json のものは開始残高を持たない
type AnyAccount = { id: string; name: string; opening?: number; subAccounts?: AnyAccount[] }

// 補助科目の違いは、補助科目の件として別に出す
function isSameAccount(a: AnyAccount, b: AnyAccount): boolean {
  return isSame({ ...a, subAccounts: null }, { ...b, subAccounts: null })
}

function flattenAccounts(accounts: readonly AnyAccount[]): AnyAccount[] {
  return accounts.flatMap((account) => [account, ...(account.subAccounts ?? [])])
}

function accountChange({ action, before, item }: Difference<AnyAccount>): UnsavedChange {
  const opening = item.opening ?? 0
  const isOpeningChanged = opening !== (action === 'edit' ? (before?.opening ?? 0) : 0)
  return {
    ...changeOf(action, item.subAccounts === undefined ? '補助科目' : '勘定科目', renamedTitle(before?.name, item.name), isOpeningChanged ? '開始残高' : ''),
    amount: isOpeningChanged ? opening : null,
  }
}

// 勘定科目は office.json と年度のファイルの両方にある。片方だけ保存できたときも漏らさないよう両方を比べ、同じ ID は1件にまとめる
function accountChanges(saved: LedgerFiles, current: LedgerFiles): UnsavedChange[] {
  const pairs = [
    { before: flattenAccounts(saved.year.accounts), after: flattenAccounts(current.year.accounts) },
    { before: flattenAccounts(saved.office.accounts), after: flattenAccounts(current.office.accounts) },
  ]
  const [inYear, inOffice] = pairs.map(({ before, after }) => differencesOf(before, after, isSameAccount))
  const yearIds = new Set(inYear.map((found) => found.item.id))
  const officeBefore = new Map(inOffice.map((found) => [found.item.id, found.before]))
  // 名前の変更が年度のファイルにだけ保存できているときは、前の名前を office.json から取る
  const merged = inYear.map((found) => {
    const name = officeBefore.get(found.item.id)?.name
    return found.before === null || found.before.name !== found.item.name || name === undefined ? found : { ...found, before: { ...found.before, name } }
  })
  const changes = [...merged, ...inOffice.filter((found) => !yearIds.has(found.item.id))].map(accountChange)
  return pairs.some(({ before, after }) => isReordered(before, after)) ? [...changes, changeOf('edit', '勘定科目の並び順')] : changes
}

function bookmarkChanges(before: OfficeFile, after: OfficeFile): UnsavedChange[] {
  const changes = differencesOf(before.bookmarks, after.bookmarks, isSame).map((found) =>
    changeOf(found.action, 'ブックマーク', renamedTitle(found.before?.name, found.item.name)),
  )
  return isReordered(before.bookmarks, after.bookmarks) ? [...changes, changeOf('edit', 'ブックマークの並び順')] : changes
}

// 個別に出すもの・保存のたびに変わるもの・訂正と削除の履歴（最後に別に見る）を除いた残り。
// 年度の一覧（years）も除く。開いたときに補った分は、保存しなくても次に開くときにまた補えるため
function restOf({ office, year }: LedgerFiles): unknown {
  const { revision: _r1, savedAt: _s1, savedBy: _b1, accounts: _a1, bookmarks: _bm, descriptions: _d, procedures: _p, years: _y, ...officeRest } = office
  const { revision: _r2, savedAt: _s2, savedBy: _b2, accounts: _a2, vouchers: _v, lastVoucherNo: _l, history: _h, ...yearRest } = year
  return { officeRest, yearRest }
}

// 保存していない変更の一覧。空なら、保存せずに閉じても消える変更は無い。
export function listUnsavedChanges(saved: LedgerFiles, current: LedgerFiles): UnsavedChange[] {
  const accountNames = new Map([...saved.year.accounts, ...current.year.accounts].map((account) => [account.id, account.name]))
  const changes = [
    ...differencesOf(saved.year.vouchers, current.year.vouchers, isSameVoucherContent).map((found) => voucherChange(found, accountNames)),
    ...accountChanges(saved, current),
    ...bookmarkChanges(saved.office, current.office),
    ...differencesOf(saved.office.descriptions, current.office.descriptions, isSame).map((found) => changeOf(found.action, '摘要', found.item.text)),
    ...(isSame(saved.office.procedures, current.office.procedures) ? [] : [changeOf('edit', '事務手続の書類')]),
    ...(isSame(restOf(saved), restOf(current)) ? [] : [changeOf('edit', 'そのほかの設定')]),
  ]
  // 直してから取り消したときなど、帳簿の中身は同じで、履歴だけが増えている
  if (changes.length === 0 && saved.year.history.length !== current.year.history.length) return [changeOf('edit', '訂正・削除の履歴')]
  return changes
}
