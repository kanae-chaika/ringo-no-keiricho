// 出納帳（要件定義.md 5.1）のタブ・行・見出しの数値。
// 行と残高は元帳（buildAccountLedger）、見出しの数値は元帳と同じ targetBalance の結果から作る（残高の計算を二重に書かない）。
import type { VoucherKind, YearFile } from '../model'
import { buildAccountLedger, targetBalance } from './accountLedger'
import type { AccountLedgerOptions, LedgerTarget } from './accountLedger'
import { indexAccounts } from './names'
import type { Period } from './period'

// 出納帳のタブ。subAccountId の意味は LedgerTarget と同じ（null は勘定科目の全部）。
// subAccountName は、勘定科目の全部のタブなら null、補助科目を付けていない分のタブなら NO_SUB_ACCOUNT_NAME。
export type CashbookTab = LedgerTarget & {
  accountName: string
  subAccountName: string | null
}

export type CashbookOptions = AccountLedgerOptions

// 出納帳の行。収入・支出は、無い側が null。
export type CashbookRow = {
  voucherId: string
  no: number
  date: string
  kind: VoucherKind
  // 相手科目の ID。「諸口」のときは null
  counterpartAccountId: string | null
  counterpartName: string
  // 相手の補助科目の ID と名前
  subAccountId: string | null
  subAccountName: string | null
  text: string
  income: number | null
  expense: number | null
  balance: number
}

export type Cashbook = {
  // 期間の開始残高
  opening: number
  rows: CashbookRow[]
}

// 見出しの数値。month は収入・支出を数えた月。
export type CashbookSummary = {
  balance: number
  month: number
  income: number
  expense: number
}

// 出納帳の行。元帳の記入の行を、日付順のまま収入・支出の形にする。確定した伝票だけを使う。
// 収入は科目の残高を増やす側（借方の科目なら借方）、支出は減らす側。
export function buildCashbook(year: YearFile, options: CashbookOptions): Cashbook {
  const isDebitAccount = indexAccounts(year).account(options.accountId).side === 'debit'
  let opening = 0
  const rows: CashbookRow[] = []
  for (const row of buildAccountLedger(year, options)) {
    if (row.type === 'opening') opening = row.balance
    if (row.type !== 'entry') continue
    rows.push({
      voucherId: row.voucherId,
      no: row.no,
      date: row.date,
      kind: row.kind,
      counterpartAccountId: row.counterpart.accountId,
      counterpartName: row.counterpart.accountName,
      subAccountId: row.counterpart.subAccountId,
      subAccountName: row.counterpart.subAccountName,
      text: row.text,
      income: isDebitAccount ? row.debit : row.credit,
      expense: isDebitAccount ? row.credit : row.debit,
      balance: row.balance,
    })
  }
  return { opening, rows }
}

// 収入・支出を数える月。期間が月ならその月。全期間なら今日の月（今日が年度より後なら12月、前なら1月）。
// 出納帳の期間は全期間と月だけ（要件定義.md 4章「期間」）。決算整理の期間は受け取らない。
function summaryMonth(year: YearFile, period: Period, today: string): number {
  if (period.type === 'closing') throw new Error('出納帳の期間に決算整理は選べません')
  if (period.type === 'month') return period.month
  const todayYear = Number(today.slice(0, 4))
  if (todayYear > year.year) return 12
  if (todayYear < year.year) return 1
  return Number(today.slice(5, 7))
}

// 見出しの「現在の残高」と「その月の収入・支出」。today は保存形式の日付（YYYY-MM-DD）。
export function summarizeCashbook(year: YearFile, tab: CashbookTab, period: Period, today: string): CashbookSummary {
  const isDebitAccount = indexAccounts(year).account(tab.accountId).side === 'debit'
  const month = summaryMonth(year, period, today)
  const target: LedgerTarget = { accountId: tab.accountId, subAccountId: tab.subAccountId }
  const monthBalance = targetBalance(year, { ...target, period: { type: 'month', month } })
  return {
    balance: targetBalance(year, { ...target, period }).ending,
    month,
    income: isDebitAccount ? monthBalance.debitTotal : monthBalance.creditTotal,
    expense: isDebitAccount ? monthBalance.creditTotal : monthBalance.debitTotal,
  }
}
