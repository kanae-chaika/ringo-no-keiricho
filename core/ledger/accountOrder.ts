// 勘定科目の一覧の並び順の決まり（勘定科目の初期データ.md 7章）。
import { CATEGORIES } from '../model'
import type { Account, CategoryKey, SubAccount } from '../model'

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

export type AccountMove = {
  id: string
  targetId: string
  position: 'before' | 'after'
  // 補助科目を移すときは親の ID、勘定科目を移すときは null
  accountId: string | null
}

// 保存するファイルごとに ID で位置を引き直す。移動元か移動先が一覧に無ければ null。
function moveWithin<T extends Pick<SubAccount, 'id'>>(items: readonly T[], { id, targetId, position }: AccountMove): readonly T[] | null {
  const from = items.findIndex((item) => item.id === id)
  const target = items.findIndex((item) => item.id === targetId)
  if (from === -1 || target === -1) return null
  if (from === target) return items
  const to = target + (position === 'after' ? 1 : 0) - (from < target ? 1 : 0)
  if (from === to) return items
  const reordered = [...items]
  reordered.splice(from, 1)
  reordered.splice(to, 0, items[from])
  return reordered
}

export function moveAccount<T extends Account>(accounts: readonly T[], move: AccountMove): readonly T[] | null {
  const account = accounts.find((item) => item.id === (move.accountId ?? move.id))
  if (account === undefined) return null
  if (move.accountId !== null) {
    const subAccounts = moveWithin(account.subAccounts, move)
    if (subAccounts === null) return null
    if (subAccounts === account.subAccounts) return accounts
    return accounts.map((item) => item.id === account.id ? { ...item, subAccounts: [...subAccounts] } : item)
  }
  const group = accounts.filter((item) => item.category === account.category)
  const reordered = moveWithin(group, move)
  if (reordered === null) return null
  if (reordered === group) return accounts
  let index = 0
  return accounts.map((item) => item.category === account.category ? reordered[index++] : item)
}
