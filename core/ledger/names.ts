// 科目・補助科目を ID で引く。仕訳日記帳と元帳は、名前をここから取る。
// 伝票に入っている名前（accountName など）は人がファイルを読むためのもので、表示の名前には使わない（保存形式.md 4.3）。
// 年度のファイルの科目（開始残高を持つ）と、事業所のファイルの科目（ブックマークの中身を変える画面で使う）のどちらでも引ける。
import type { Account, BookCard, RoleKey, YearAccount } from '../model'

// 「補助科目を付けていない」ことの名前。出納帳のタブと、開始残高の行で同じ言葉を使う。
export const NO_SUB_ACCOUNT_NAME = '（補助科目なし）'

// 補助科目を選ばないといけないのに、選んでいないか。表示する補助科目がある勘定科目では、必ず選ぶ（要件定義.md 4章）
export function isSubAccountMissing(ledger: { accounts: readonly Account[] }, accountId: string | null, subAccountId: string | null): boolean {
  if (accountId === null || subAccountId !== null) return false
  return ledger.accounts.some((account) => account.id === accountId && account.subAccounts.some((sub) => sub.visible))
}

export type AccountIndex<A extends Account = YearAccount> = {
  account(accountId: string): A
  subAccount(accountId: string, subAccountId: string): A['subAccounts'][number]
}

export function indexAccounts<A extends Account>(ledger: { accounts: readonly A[] }): AccountIndex<A> {
  const byId = new Map(ledger.accounts.map((account) => [account.id, account]))
  const account = (accountId: string): A => {
    const found = byId.get(accountId)
    if (found === undefined) throw new Error(`科目 ${accountId} が、科目の一覧にありません`)
    return found
  }
  const subAccount = (accountId: string, subAccountId: string): A['subAccounts'][number] => {
    const found = account(accountId).subAccounts.find((sub) => sub.id === subAccountId)
    if (found === undefined) {
      throw new Error(`補助科目 ${subAccountId} が、科目 ${accountId} の補助科目の一覧にありません`)
    }
    return found
  }
  return { account, subAccount }
}

// カードの引き落とし口座の名前。カードの設定は同じ年度のほかのファイルと共通なので、確定済みの年度には無い科目を指すことがある。
// 年度の名前を優先し、年度に無い勘定科目・補助科目だけ、事業所のファイルの名前にする
export function payFromAccountNames(year: { accounts: readonly Account[] }, office: { accounts: readonly Account[] }, payFrom: BookCard['payFrom']): { accountName: string; subAccountName: string | null } {
  const { accountId, subAccountId } = payFrom
  const inYear = year.accounts.find((account) => account.id === accountId)
  const inOffice = indexAccounts(office)
  return {
    accountName: (inYear ?? inOffice.account(accountId)).name,
    subAccountName: subAccountId === null ? null : (inYear?.subAccounts.find((sub) => sub.id === subAccountId) ?? inOffice.subAccount(accountId, subAccountId)).name,
  }
}

// 役割の科目を1つだけ探す。名前では探さない（名前と ID は、帳簿ごとに変えられるため）。
export function findRoleAccount<A extends Account>(ledger: { accounts: readonly A[] }, role: RoleKey): A {
  const found = ledger.accounts.filter((account) => account.role === role)
  if (found.length !== 1) throw new Error(`役割 ${role} の科目が ${found.length}個あります（1個のはず）`)
  return found[0]
}
