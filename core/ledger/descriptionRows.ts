// 摘要の画面の一覧の行と、勘定科目での絞り込み（要件定義.md 5.8「摘要の画面の動き」）。
// 行は、登録した摘要と、登録していないが確定した伝票の行で使った摘要（「履歴から」）。
// 使った回数は、候補の並びと同じ数え方（countUsage）。よく使う勘定科目は、その摘要を入れた行の相手科目を数える。
import type { Description, VoucherEntry, YearFile } from '../model'
import type { JournalAccountChoice } from './journal'
import { indexAccounts } from './names'
import type { AccountIndex } from './names'
import { confirmedVouchers } from './period'
import { countUsage } from './usage'

export type DescriptionRow = {
  // 画面の行の key。登録した摘要は ID、「履歴から」は `h:` + 摘要
  key: string
  // 登録した摘要の ID。「履歴から」は null
  id: string | null
  text: string
  // 「履歴から」は空文字
  kana: string
  // 相手科目として使った勘定科目の ID（多い順。同じ回数なら勘定科目の一覧の順）。絞り込みはこの全部で見る
  counterpartAccountIds: string[]
  // 画面の「よく使う勘定科目」に出す名前（多い順に2つまで）
  counterpartNames: string[]
  count: number
  isRegistered: boolean
}

const SHOWN_COUNTERPART_COUNT = 2

// 相手科目として数える側。出納帳の伝票はタブ（現預金の勘定科目）でない側（両側が現預金なら、どちらのタブでも反対の側が相手になるので両側）。
// 出納帳でない伝票（振替伝票など）は、借方と貸方の両方。
function counterpartEntries(kind: string, entries: readonly VoucherEntry[], index: AccountIndex): VoucherEntry[] {
  if (kind !== 'cashbook') return [...entries]
  const nonCash = entries.filter((entry) => index.account(entry.accountId).category !== 'cash')
  return nonCash.length > 0 ? nonCash : [...entries]
}

// 摘要ごとの、相手科目の ID ごとの回数
function countCounterparts(year: YearFile, index: AccountIndex): Map<string, Map<string, number>> {
  const counts = new Map<string, Map<string, number>>()
  for (const voucher of confirmedVouchers(year.vouchers)) {
    for (const line of voucher.lines) {
      if (line.text === '') continue
      const entries = [line.debit, line.credit].filter((entry): entry is VoucherEntry => entry !== null)
      const byAccount = counts.get(line.text) ?? new Map<string, number>()
      for (const entry of counterpartEntries(voucher.kind, entries, index)) byAccount.set(entry.accountId, (byAccount.get(entry.accountId) ?? 0) + 1)
      counts.set(line.text, byAccount)
    }
  }
  return counts
}

export function listDescriptionRows(descriptions: readonly Description[], year: YearFile): DescriptionRow[] {
  const textCounts = countUsage(year).texts
  const index = indexAccounts(year)
  const counterparts = countCounterparts(year, index)
  const orderOf = (accountId: string): number => year.accounts.indexOf(index.account(accountId))
  // 使っていない摘要（登録だけ）は、相手科目が無い
  const counterpartIdsOf = (text: string): string[] =>
    [...(counterparts.get(text) ?? new Map<string, number>()).entries()]
      .sort(([idA, countA], [idB, countB]) => countB - countA || orderOf(idA) - orderOf(idB))
      .map(([accountId]) => accountId)
  const rowOf = (text: string, description: Description | null): DescriptionRow => {
    const counterpartAccountIds = counterpartIdsOf(text)
    return {
      key: description === null ? `h:${text}` : description.id,
      id: description?.id ?? null,
      text,
      kana: description?.kana ?? '',
      counterpartAccountIds,
      counterpartNames: counterpartAccountIds.slice(0, SHOWN_COUNTERPART_COUNT).map((accountId) => index.account(accountId).name),
      count: textCounts.get(text) ?? 0,
      isRegistered: description !== null,
    }
  }
  const byCount = (a: DescriptionRow, b: DescriptionRow) => b.count - a.count
  // 同じ回数なら、登録は登録の順、「履歴から」は伝票で先に出た順（Array.prototype.sort は安定）
  const registered = descriptions.map((description) => rowOf(description.text, description)).sort(byCount)
  const registeredTexts = new Set(descriptions.map((description) => description.text))
  const history = [...textCounts.keys()].filter((text) => !registeredTexts.has(text)).map((text) => rowOf(text, null)).sort(byCount)
  return [...registered, ...history]
}

// 絞り込みで選べる勘定科目。どれかの行で相手科目として使った勘定科目を、年度の勘定科目の一覧の順で返す
export function listDescriptionAccountChoices(rows: readonly DescriptionRow[], year: YearFile): JournalAccountChoice[] {
  const used = new Set(rows.flatMap((row) => row.counterpartAccountIds))
  return year.accounts.filter((account) => used.has(account.id)).map((account) => ({ accountId: account.id, accountName: account.name }))
}

// その勘定科目を相手科目として使った行だけにする。null は「すべて」
export function filterDescriptionRows(rows: readonly DescriptionRow[], accountId: string | null): DescriptionRow[] {
  if (accountId === null) return [...rows]
  return rows.filter((row) => row.counterpartAccountIds.includes(accountId))
}
