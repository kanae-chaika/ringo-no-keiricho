// 出納帳と振替伝票の入力で共通に使う、日付と摘要の間違いの理由と、伝票の行に書く科目の名前。
import { leadingFormulaSymbol, readMonthDay } from '../input'
import type { DateInputResult } from '../input'
import type { AccountIndex } from './names'

// 日付の間違い。理由に出す月と日を持つ。
export type DateFieldError =
  | { field: 'date'; error: 'invalidFormat' }
  | { field: 'date'; error: 'invalidMonth'; month: number }
  | { field: 'date'; error: 'invalidDay'; month: number; day: number }

export function dateErrors(input: string, date: DateInputResult): DateFieldError[] {
  if (date.isValid || date.error === 'empty') return []
  if (date.error === 'invalidFormat') return [{ field: 'date', error: 'invalidFormat' }]
  // invalidMonth・invalidDay は、形が読めた入力にだけ出る
  const monthDay = readMonthDay(input)
  if (monthDay === null) throw new Error(`月と日を読めない日付の入力に ${date.error} が出た: ${input}`)
  if (date.error === 'invalidMonth') return [{ field: 'date', error: 'invalidMonth', month: monthDay.month }]
  return [{ field: 'date', error: 'invalidDay', month: monthDay.month, day: monthDay.day }]
}

// 摘要の間違い。先頭が式の記号の摘要は、理由に出す記号を持つ（要件定義.md 4章「確定と間違い」）。
export type TextFieldError = { field: 'text'; error: 'leadingFormulaSymbol'; symbol: string }

export function textErrors(text: string): TextFieldError[] {
  const symbol = leadingFormulaSymbol(text)
  return symbol === null ? [] : [{ field: 'text', error: 'leadingFormulaSymbol', symbol }]
}

type EntryName = { accountId: string; accountName: string; subAccountId: string | null; subAccountName: string | null }

export function entryName(index: AccountIndex, accountId: string, subAccountId: string | null): EntryName {
  return {
    accountId,
    accountName: index.account(accountId).name,
    subAccountId,
    subAccountName: subAccountId === null ? null : index.subAccount(accountId, subAccountId).name,
  }
}
