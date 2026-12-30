// 候補の並び（要件定義.md 4章「よく使うものを上に出す」）と、摘要の候補（要件定義.md 4章、保存形式.md 3.2）。摘要の候補は、選んだ相手科目と一緒に使った回数を先に見る。
// 回数は、その年度の確定した伝票の行の借方・貸方で数える。入力途中の伝票は数えない。
import { CATEGORIES } from '../model'
import type { Account, CategoryKey, Description, YearFile } from '../model'
import { indexAccounts } from './names'
import { confirmedVouchers } from './period'

export type UsageCounts = {
  // 科目の ID ごとの回数
  accounts: ReadonlyMap<string, number>
  // 科目と補助科目の組（subAccountKey）ごとの回数
  subAccounts: ReadonlyMap<string, number>
  // 摘要の文字ごとの回数
  texts: ReadonlyMap<string, number>
}

// 摘要の候補。登録した摘要は KANA を持つ。過去に入れた摘要は、KANA が空文字。
export type DescriptionCandidate = { text: string; kana: string }

function subAccountKey(accountId: string, subAccountId: string): string {
  return `${accountId}/${subAccountId}`
}

function increment(counts: Map<string, number>, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1)
}

export function countUsage(year: YearFile): UsageCounts {
  const accounts = new Map<string, number>()
  const subAccounts = new Map<string, number>()
  const texts = new Map<string, number>()
  for (const voucher of confirmedVouchers(year.vouchers)) {
    for (const line of voucher.lines) {
      if (line.text !== '') increment(texts, line.text)
      for (const entry of [line.debit, line.credit]) {
        if (entry === null) continue
        increment(accounts, entry.accountId)
        if (entry.subAccountId !== null) increment(subAccounts, subAccountKey(entry.accountId, entry.subAccountId))
      }
    }
  }
  return { accounts, subAccounts, texts }
}

// 回数の多い順に並べる。同じ回数なら、渡した順を保つ（Array.prototype.sort は安定）。
function sortByCount<T>(items: readonly T[], countOf: (item: T) => number): T[] {
  return [...items].sort((a, b) => countOf(b) - countOf(a))
}

const CATEGORY_ORDER = Object.fromEntries(CATEGORIES.map((category, index) => [category.key, index])) as Record<CategoryKey, number>

// 表示が真の科目を、回数の多い順に並べる。同じ回数なら科目の並び順（区分の順、区分の中は配列の順。保存形式.md 3.1）。
// 科目は、年度か事業所のファイルの科目（ブックマークの中身を変える画面）を渡す。
export function sortAccountsByUsage<A extends Account>(accounts: readonly A[], counts: UsageCounts): A[] {
  const inChartOrder = accounts
    .map((account, index) => ({ account, index }))
    .filter(({ account }) => account.visible)
    .sort((a, b) => CATEGORY_ORDER[a.account.category] - CATEGORY_ORDER[b.account.category] || a.index - b.index)
    .map(({ account }) => account)
  return sortByCount(inChartOrder, (account) => counts.accounts.get(account.id) ?? 0)
}

// 表示が真の補助科目を、回数の多い順に並べる。同じ回数なら配列の順。
export function sortSubAccountsByUsage<A extends Account>(account: A, counts: UsageCounts): A['subAccounts'][number][] {
  const visible = account.subAccounts.filter((sub) => sub.visible)
  return sortByCount(visible, (sub) => counts.subAccounts.get(subAccountKey(account.id, sub.id)) ?? 0)
}

// 科目と補助科目の組が、候補に出るか（要件定義.md「「表示」を外した科目は候補と帳票に出ない」）。
// 科目の表示が偽なら、その補助科目も候補に出ない（科目を選べないので、補助科目だけを入れることはできない）。
export function isVisibleEntry(year: YearFile, accountId: string, subAccountId: string | null): boolean {
  const index = indexAccounts(year)
  if (!index.account(accountId).visible) return false
  return subAccountId === null || index.subAccount(accountId, subAccountId).visible
}

// 摘要の候補: 登録した摘要と、その相手科目がある確定した伝票の行で入れた摘要（空を除く）。
// 同じ文字は1つにまとめ、登録した摘要（KANA を持つ）を残す。
// 相手科目を選んでいるときは、その相手科目と一緒に使った回数の多い順。同じなら年度全体の回数の多い順、それも同じなら登録・伝票の順（要件定義.md 4章）。
// 相手科目を選んでいないときは、登録した摘要だけを、年度全体の回数の多い順に並べる。
export function listDescriptionCandidates(
  descriptions: readonly Description[],
  year: YearFile,
  counterpartAccountId: string | null,
  counts: UsageCounts,
): DescriptionCandidate[] {
  const candidates = new Map<string, DescriptionCandidate>()
  for (const description of descriptions) {
    if (!candidates.has(description.text)) candidates.set(description.text, { text: description.text, kana: description.kana })
  }
  if (counterpartAccountId === null) return sortByCount([...candidates.values()], (candidate) => counts.texts.get(candidate.text) ?? 0)
  const withCounterpart = new Map<string, number>()
  for (const voucher of confirmedVouchers(year.vouchers)) {
    for (const line of voucher.lines) {
      if (line.text === '') continue
      const hasCounterpart = [line.debit, line.credit].some((entry) => entry?.accountId === counterpartAccountId)
      if (!hasCounterpart) continue
      increment(withCounterpart, line.text)
      if (!candidates.has(line.text)) candidates.set(line.text, { text: line.text, kana: '' })
    }
  }
  const byTotal = sortByCount([...candidates.values()], (candidate) => counts.texts.get(candidate.text) ?? 0)
  return sortByCount(byTotal, (candidate) => withCounterpart.get(candidate.text) ?? 0)
}
