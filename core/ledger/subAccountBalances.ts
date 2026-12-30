// 補助残高一覧表（要件定義.md 5.6）。補助科目のある勘定科目の、勘定科目の行と補助科目ごとの行。画面と紙は、この行から作る。
// 金額は calculateBalances の結果をそのまま使う（補助科目の行と「（補助科目なし）」の行の合計が、勘定科目の行と合う）。
// 補助元帳で選べる補助科目も、同じ行から作る（「（補助科目なし）」を出す条件を1か所にする）。
import type { YearFile } from '../model'
import { WITHOUT_SUB_ACCOUNT } from './accountLedger'
import { calculateBalances, isInactiveBalance } from './balance'
import type { Balance } from './balance'
import type { JournalAccountChoice } from './journal'
import { NO_SUB_ACCOUNT_NAME, indexAccounts } from './names'
import type { Period } from './period'

// 勘定科目で絞らないときの、選択の名前（見本の「勘定科目：補助科目があるものすべて」）
export const ALL_SUB_ACCOUNT_ACCOUNTS_NAME = '補助科目があるものすべて'

// 補助科目か、補助科目を付けていない分
export type SubAccountTarget = string | typeof WITHOUT_SUB_ACCOUNT

// 補助元帳で選ぶ補助科目。補助科目を付けていない分の名前は「（補助科目なし）」
export type SubAccountChoice = {
  subAccountId: SubAccountTarget
  name: string
}

export type SubAccountBalanceRow =
  // 勘定科目の行（補助科目の分を含む、勘定科目の全部）
  | { type: 'account'; accountId: string; name: string; balance: Balance }
  // 補助科目の行と、補助科目を付けていない分の行
  | { type: 'subAccount'; accountId: string; subAccountId: SubAccountTarget; name: string; balance: Balance }

// 補助科目が1つでもある勘定科目（年度の勘定科目の一覧の順）。「表示」を切った補助科目だけの勘定科目も入る
export function listSubAccountBalanceAccounts(year: YearFile): JournalAccountChoice[] {
  return year.accounts.filter((account) => account.subAccounts.length > 0).map((account) => ({ accountId: account.id, accountName: account.name }))
}

// 一覧表の行。補助科目のある勘定科目ごとに、勘定科目の行、補助科目の行（勘定科目の補助科目の一覧の順）、補助科目を付けていない分の行の順に並べる。
// 取引の無い補助科目と「表示」を切った補助科目も出す。補助科目を付けていない分の行は、4つの金額のどれかが0でないときだけ出す。
// accountId を渡すと、その勘定科目だけにする（null なら、補助科目のある勘定科目の全部）
export function buildSubAccountBalances(year: YearFile, options: { period: Period; accountId: string | null }): SubAccountBalanceRow[] {
  const index = indexAccounts(year)
  return calculateBalances(year, options.period)
    .filter((item) => item.subAccounts.length > 0 && (options.accountId === null || item.accountId === options.accountId))
    .flatMap((item): SubAccountBalanceRow[] => {
      const { accountId } = item
      const subRows = item.subAccounts.map(
        (sub): SubAccountBalanceRow => ({
          type: 'subAccount',
          accountId,
          subAccountId: sub.subAccountId,
          name: index.subAccount(accountId, sub.subAccountId).name,
          balance: sub.balance,
        }),
      )
      const unassignedRows: SubAccountBalanceRow[] = isInactiveBalance(item.unassigned)
        ? []
        : [{ type: 'subAccount', accountId, subAccountId: WITHOUT_SUB_ACCOUNT, name: NO_SUB_ACCOUNT_NAME, balance: item.unassigned }]
      return [{ type: 'account', accountId, name: index.account(accountId).name, balance: item.balance }, ...subRows, ...unassignedRows]
    })
}

// 補助元帳で選べる補助科目。一覧表のその勘定科目の、補助科目の行と同じ並び（「（補助科目なし）」は、金額があるときだけ最後）
export function listSubAccountChoices(year: YearFile, period: Period, accountId: string): SubAccountChoice[] {
  return buildSubAccountBalances(year, { period, accountId }).flatMap((row) => (row.type === 'subAccount' ? [{ subAccountId: row.subAccountId, name: row.name }] : []))
}
