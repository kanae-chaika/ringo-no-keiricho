// カードの画面の入力の行（要件定義.md 4章「確定と間違い」・5.2、保存形式.md 4.4）。
// 行の状態（確定できるか・足りない欄・間違い）と、行とカードの利用（CardUse）の行き来。
// 日付・金額・摘要・按分の割合の決まりは、出納帳の行と同じ関数を使う。
import { parseAmountInput, parseDateInput, toDateInput } from '../input'
import type { DateInputResult } from '../input'
import type { Card, CardUse, YearFile } from '../model'
import { canAllocateIndividually, isExpenseAccount } from './allocationTargets'
import type { AllocationTarget } from './allocationTargets'
import { payDateOf, readPayDateInput } from './cardPayDate'
import { isBookCard } from './cardVouchers'
import { dateErrors, textErrors } from './entryInput'
import type { DateFieldError, TextFieldError } from './entryInput'
import { indexAccounts, isSubAccountMissing } from './names'
import { evaluateRowAllocation } from './rowAllocation'
import type { RowAllocation, RowAllocationError } from './rowAllocation'

// 入力の行に入っている値。日付と金額は、まだ解釈していない入力のまま持つ。
export type CardRowInput = {
  dateInput: string
  accountId: string | null
  subAccountId: string | null
  text: string
  amountInput: string
  // 引き落とし日の欄に、手で入れた月日。手で入れていなければ null（カードの設定から自動で出す）
  payDateInput: string | null
  // 個別の按分の、事業用の割合の欄に入れた文字。欄を開いていなければ null
  businessPercentInput: string | null
}

// 確定に要る欄のうち、入っていない欄。
export type CardMissingField = 'date' | 'account' | 'subAccount' | 'amount'

// 引き落とし日の間違い。読めない日付・無い日付は、出納帳の日付と同じ理由。outOfRange は、利用日より前か、利用日から6か月を超える日
export type PayDateFieldError =
  | { field: 'payDate'; error: 'invalidFormat' }
  | { field: 'payDate'; error: 'invalidMonth'; month: number }
  | { field: 'payDate'; error: 'invalidDay'; month: number; day: number }
  | { field: 'payDate'; error: 'outOfRange' }

export type CardRowError = DateFieldError | TextFieldError | { field: 'amount'; error: 'invalidFormat' | 'outOfRange' } | PayDateFieldError | RowAllocationError

export type CardRowState = {
  date: DateInputResult
  // 読めた金額。読めなければ null
  amount: number | null
  // 引き落とし日（YYYY-MM-DD）。帳簿にない口座のカード、利用日が無い行、読めない引き落とし日の行は null
  payDate: string | null
  // 個別に按分する行の、割合と内訳（出納帳の行と同じ）
  allocation: RowAllocation | null
  missing: CardMissingField[]
  errors: CardRowError[]
  canConfirm: boolean
  // 何も入っていない行（新しい行で何も入れずに離れたときは保存しない）
  isEmpty: boolean
}

export function emptyCardRowInput(): CardRowInput {
  return { dateInput: '', accountId: null, subAccountId: null, text: '', amountInput: '', payDateInput: null, businessPercentInput: null }
}

// 勘定科目が経費の行か（「按分」ボタンを出す行。要件定義.md 5.2）
export function isExpenseCardRow(input: CardRowInput, year: YearFile): boolean {
  return input.accountId !== null && isExpenseAccount(indexAccounts(year).account(input.accountId))
}

// その行を、個別に按分できるか（一括と個別は片方だけ。要件定義.md 5.5）。kept は、行の元の利用が個別に按分していた経費（keptCardAllocationOf）
export function canAllocateCardRow(input: CardRowInput, year: YearFile, kept: AllocationTarget | null): boolean {
  if (input.accountId === null || !isExpenseCardRow(input, year)) return false
  return canAllocateIndividually(year.allocations, { accountId: input.accountId, subAccountId: input.subAccountId }, kept)
}

// 行の元の利用が個別に按分していた経費。新しい行（null）と、按分していなかった利用は null
export function keptCardAllocationOf(use: CardUse | null): AllocationTarget | null {
  if (use === null || use.businessPercent === null || use.accountId === null) return null
  return { accountId: use.accountId, subAccountId: use.subAccountId }
}

type PayDateResult = { payDate: string | null; errors: PayDateFieldError[] }

const PAY_DATE_OUT_OF_RANGE: PayDateFieldError = { field: 'payDate', error: 'outOfRange' }

// 引き落とし日。帳簿にない口座のカードは持たない。手で入れた月日は、利用日以後で最初に来る日として読む。
// 手で入れていない行は、行の元の利用（original）の引き落とし日を、利用日が同じなら引き継ぐ（入力したときの締め日・支払日で計算して保存した日。
// 締め日・支払日を変えたあとに摘要や金額だけを直しても、済んだ引き落としを変えない。保存形式.md 4.4）。
// 利用日を変えた行と、手で修正した日を空にした行は、今の設定で計算し直す。
// 自動で出した日が年度より前になるとき（当月払いで前の平日へずれて、前の年になる）は、その年の帳簿に引き落としの仕訳を作れないので断る
function evaluatePayDate(input: CardRowInput, year: YearFile, card: Card, date: DateInputResult, original: CardUse | null): PayDateResult {
  if (!isBookCard(card)) return { payDate: null, errors: [] }
  if (input.payDateInput === null) {
    if (!date.isValid) return { payDate: null, errors: [] }
    if (original !== null && !original.payDateEdited && original.payDate !== null && original.date === date.date) return { payDate: original.payDate, errors: [] }
    const payDate = payDateOf(card, date.date)
    return payDate < `${year.year}-01-01` ? { payDate: null, errors: [PAY_DATE_OUT_OF_RANGE] } : { payDate, errors: [] }
  }
  // 利用日が無いと、手で入れた月日の年を決められない。利用日を入れたあとに読む
  if (!date.isValid) return { payDate: null, errors: input.payDateInput.trim() === '' ? [PAY_DATE_OUT_OF_RANGE] : [] }
  const parsed = readPayDateInput(input.payDateInput, date.date)
  if (parsed.isValid) return { payDate: parsed.date, errors: [] }
  // 空の欄は、画面が「自動で計算した日に戻す」にする。入力途中の行に残った、読めなかった引き落とし日は、入れ直してもらう
  if (parsed.error === 'outOfRange' || parsed.error === 'empty') return { payDate: null, errors: [PAY_DATE_OUT_OF_RANGE] }
  const errors = dateErrors(input.payDateInput, { isValid: false, error: parsed.error }).map((error): PayDateFieldError => ({ ...error, field: 'payDate' }))
  return { payDate: null, errors }
}

// card は、行のカード。original は、行の元の利用（新しい行は null）。引き落とし日の引き継ぎと、按分を続けられるか（keptCardAllocationOf）に使う
export function evaluateCardRow(input: CardRowInput, year: YearFile, card: Card, original: CardUse | null): CardRowState {
  const date = parseDateInput(input.dateInput, year.year)
  const amount = parseAmountInput(input.amountInput)
  const payDate = evaluatePayDate(input, year, card, date, original)
  const rowAllocation = evaluateRowAllocation(input.businessPercentInput, canAllocateCardRow(input, year, keptCardAllocationOf(original)), amount)
  const errors: CardRowError[] = [
    ...dateErrors(input.dateInput, date),
    ...textErrors(input.text),
    ...(amount.isValid || amount.error === 'empty' ? [] : [{ field: 'amount' as const, error: amount.error }]),
    ...payDate.errors,
    ...rowAllocation.errors,
  ]

  const missing: CardMissingField[] = []
  if (!date.isValid && date.error === 'empty') missing.push('date')
  if (input.accountId === null) missing.push('account')
  if (isSubAccountMissing(year, input.accountId, input.subAccountId)) missing.push('subAccount')
  if (!amount.isValid && amount.error === 'empty') missing.push('amount')

  const isEmpty = input.dateInput.trim() === '' && input.accountId === null && input.subAccountId === null && input.text.trim() === '' && input.amountInput.trim() === ''

  return {
    date,
    amount: amount.isValid ? amount.amount : null,
    payDate: payDate.payDate,
    allocation: rowAllocation.allocation,
    missing,
    errors,
    canConfirm: missing.length === 0 && errors.length === 0,
    isEmpty,
  }
}

// 行の入力から、カードの利用を作る。そろった行は確定した利用（仕訳を作る）、そろわない行は入力途中の利用（仕訳を作らない）にする。
// 手で入れた引き落とし日が読めなかった行は、payDateEdited を真、payDate を null にして残す（入れ直すまで、入力途中のまま）
// original は evaluateCardRow と同じ
export function buildCardUse(input: CardRowInput, year: YearFile, card: Card, id: string, original: CardUse | null): CardUse {
  const state = evaluateCardRow(input, year, card, original)
  const base = {
    id,
    cardId: card.id,
    subAccountId: input.accountId === null ? null : input.subAccountId,
    text: input.text,
    payDate: state.payDate,
    payDateEdited: isBookCard(card) && input.payDateInput !== null,
    businessPercent: state.allocation === null ? null : state.allocation.businessPercent,
  }
  if (state.canConfirm && state.date.isValid && state.amount !== null && input.accountId !== null) {
    return { ...base, draft: false, date: state.date.date, accountId: input.accountId, amount: state.amount }
  }
  return { ...base, draft: true, date: state.date.isValid ? state.date.date : null, accountId: input.accountId, amount: state.amount }
}

// カードの利用を、入力の行に戻す
export function cardRowInputFromUse(use: CardUse): CardRowInput {
  return {
    dateInput: use.date === null ? '' : toDateInput(use.date),
    accountId: use.accountId,
    subAccountId: use.subAccountId,
    text: use.text,
    amountInput: use.amount === null ? '' : String(use.amount),
    payDateInput: !use.payDateEdited ? null : use.payDate === null ? '' : toDateInput(use.payDate),
    businessPercentInput: use.businessPercent === null ? null : String(use.businessPercent),
  }
}

// 日付のほかの欄に、何も入れていないか（出納帳の hasOnlyCashbookDate と同じ決まり）
export function hasOnlyCardDate(input: CardRowInput): boolean {
  return input.accountId === null && [input.text, input.amountInput].every((text) => text.trim() === '')
}

function hasSameContent(a: CardUse, b: CardUse): boolean {
  return (
    a.cardId === b.cardId &&
    a.date === b.date &&
    a.accountId === b.accountId &&
    a.subAccountId === b.subAccountId &&
    a.text === b.text &&
    a.amount === b.amount &&
    a.payDate === b.payDate &&
    a.payDateEdited === b.payDateEdited &&
    a.businessPercent === b.businessPercent
  )
}

// 入力から作り直した利用（rebuilt）が、保存してある利用（saved）のままか。そのままなら、保存しない。
// 帳簿に入った利用は、中身が同じなら、作り直すと入力途中になるときも、そのままとみなす
// （帳簿にある摘要の先頭が式の記号のとき、行を開いて離れただけで、入力途中に戻さないため。出納帳の isUnchangedVoucher と同じ決まり）
export function isUnchangedCardUse(rebuilt: CardUse, saved: CardUse): boolean {
  return hasSameContent(rebuilt, saved) && (rebuilt.draft === saved.draft || !saved.draft)
}
