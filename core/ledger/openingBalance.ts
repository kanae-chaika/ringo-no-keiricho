// 開始残高の合計と、貸借が合っているか（要件定義.md 6章、保存形式.md 4.2）。
import type { YearAccount } from '../model'

export type OpeningBalanceSummary = {
  // 貸借が借方の勘定科目の開始残高の合計
  debit: number
  // 貸借が貸方の勘定科目の開始残高の合計
  credit: number
  // 借方の合計と貸方の合計の差（絶対値。どちらが多くても0以上）
  difference: number
  isBalanced: boolean
}

// 区分の貸借ではなく、勘定科目の貸借で分ける（貸倒引当金は資産の区分にあるが貸方）。
// 勘定科目の開始残高は補助科目の分を含むので、補助科目の開始残高は足さない。
export function summarizeOpeningBalance(accounts: readonly YearAccount[]): OpeningBalanceSummary {
  const sumOf = (side: YearAccount['side']): number =>
    accounts.filter((account) => account.side === side).reduce((sum, account) => sum + account.opening, 0)
  const debit = sumOf('debit')
  const credit = sumOf('credit')
  return { debit, credit, difference: Math.abs(debit - credit), isBalanced: debit === credit }
}

// 勘定科目の開始残高のうち、補助科目に分けていない額（勘定科目の開始残高 − 補助科目の開始残高の合計）。
// 補助科目のない勘定科目では0。画面の「（補助科目なし）」の行に出す。
export function openingWithoutSubAccount(account: YearAccount): number {
  if (account.subAccounts.length === 0) return 0
  return account.opening - account.subAccounts.reduce((sum, sub) => sum + sub.opening, 0)
}

// 補助科目の開始残高の合計が、勘定科目の開始残高を超えた額。超えていなければ0（Issue 旧#27）。
// 画面では、超えている間、勘定科目の行のすぐ下に差額として出す。
export function subAccountOpeningExcess(account: YearAccount): number {
  return Math.max(0, -openingWithoutSubAccount(account))
}
