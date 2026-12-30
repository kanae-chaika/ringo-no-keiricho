// 勘定科目の一覧の並び順の決まり（勘定科目の初期データ.md 7章）。
import { CATEGORIES } from '../model'
import type { Account, CategoryKey } from '../model'

const CATEGORY_ORDER = new Map<CategoryKey, number>(CATEGORIES.map((category, index) => [category.key, index]))

function categoryOrder(category: CategoryKey): number {
  const order = CATEGORY_ORDER.get(category)
  if (order === undefined) throw new Error(`区分 ${category} が CATEGORIES にない`)
  return order
}

// 足した勘定科目は、区分の最後に入る（7章）。その区分の勘定科目が1つも無ければ、前の区分の最後の次に入れる。
export function insertIntoCategory<T extends Pick<Account, 'category'>>(accounts: readonly T[], added: T): T[] {
  const lastIndexOf = (matches: (account: T) => boolean): number => accounts.reduce((last, account, index) => (matches(account) ? index : last), -1)
  const inCategory = lastIndexOf((account) => account.category === added.category)
  const order = categoryOrder(added.category)
  const position = (inCategory >= 0 ? inCategory : lastIndexOf((account) => categoryOrder(account.category) < order)) + 1
  return [...accounts.slice(0, position), added, ...accounts.slice(position)]
}
