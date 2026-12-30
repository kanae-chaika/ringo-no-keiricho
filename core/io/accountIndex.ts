// 科目の一覧から作る ID の索引。検査（ID が一覧にあるか）と書き出し（名前の書き直し）の両方が使う。
import { addIssue } from './issue'
import type { FileIssue } from './issue'
import type { RoleKey } from '../model'

type NamedSubAccount = { id: string; name: string }
// role は役割（勘定科目の初期データ.md 5章）。未払金の科目（unpaid）を探すのに使う。
type NamedAccount = { id: string; name: string; role?: string | null; subAccounts: readonly NamedSubAccount[] }

type IndexedAccount = { name: string; subAccountNames: ReadonlyMap<string, string> }

export type AccountIndex = {
  accounts: ReadonlyMap<string, IndexedAccount>
  // どの科目のものかを問わない補助科目の名前（補助科目の ID はファイル全体で重ならない）。
  // カードの未払金の補助科目と、科目が決まっていない欄の補助科目を探すのに使う。
  subAccountNames: ReadonlyMap<string, string>
  // 役割が未払金（unpaid）の科目の補助科目の ID（3.4 のカードの unpaidSubAccountId が指せるもの）
  unpaidSubAccountIds: ReadonlySet<string>
}

const UNPAID_ROLE = 'unpaid' satisfies RoleKey

// ID が重なっているときは、先に出た方を使う（重なりは検査が duplicateId として返す）。
export function createAccountIndex(accounts: readonly NamedAccount[]): AccountIndex {
  const indexed = new Map<string, IndexedAccount>()
  const allSubAccountNames = new Map<string, string>()
  const unpaidSubAccountIds = new Set<string>()
  for (const account of accounts) {
    const subAccountNames = new Map<string, string>()
    for (const sub of account.subAccounts) {
      if (!subAccountNames.has(sub.id)) subAccountNames.set(sub.id, sub.name)
      if (!allSubAccountNames.has(sub.id)) allSubAccountNames.set(sub.id, sub.name)
      if (account.role === UNPAID_ROLE) unpaidSubAccountIds.add(sub.id)
    }
    if (!indexed.has(account.id)) indexed.set(account.id, { name: account.name, subAccountNames })
  }
  return { accounts: indexed, subAccountNames: allSubAccountNames, unpaidSubAccountIds }
}

type ReferencePaths = { accountId: string; subAccountId: string }

type ReferencedNames = { accountName: string; subAccountName: string | null }

// 科目と補助科目の ID が一覧にあるかを調べ、あれば名前を返す。
// 補助科目は、その科目の補助科目でなければならない。
export function resolveReference(
  issues: FileIssue[],
  index: AccountIndex,
  accountId: string,
  subAccountId: string | null,
  paths: ReferencePaths,
): ReferencedNames | undefined {
  const account = index.accounts.get(accountId)
  if (account === undefined) {
    addIssue(issues, 'unknownAccount', paths.accountId, `科目の一覧に無い科目の ID です（${accountId}）`)
    return undefined
  }
  if (subAccountId === null) return { accountName: account.name, subAccountName: null }
  const subAccountName = account.subAccountNames.get(subAccountId)
  if (subAccountName === undefined) {
    addIssue(issues, 'unknownSubAccount', paths.subAccountId, `科目「${account.name}」の補助科目に無い補助科目の ID です（${subAccountId}）`)
    return undefined
  }
  return { accountName: account.name, subAccountName }
}

// 科目が決まっていない欄（入力途中の伝票）の補助科目を、ファイル全体の補助科目から探す。
// 一覧に無ければ失敗を足して undefined を返す。
export function resolveSubAccountName(issues: FileIssue[], index: AccountIndex, subAccountId: string, path: string): string | undefined {
  const name = index.subAccountNames.get(subAccountId)
  if (name === undefined) addIssue(issues, 'unknownSubAccount', path, `科目の一覧に無い補助科目の ID です（${subAccountId}）`)
  return name
}
