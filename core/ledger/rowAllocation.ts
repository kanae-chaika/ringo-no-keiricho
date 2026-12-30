// 入力の行の、個別の按分の割合の読み取り（要件定義.md 5.1「個別の按分」・5.2）。出納帳の行とカードの行が、同じ決まりで使う。
import { parseBusinessPercentInput } from '../input'
import type { AmountInputResult } from '../input'
import { BUSINESS_PERCENT, isInRange } from '../io/ranges'
import { businessAmountOf } from './allocationTargets'

// 個別の按分の内訳。business + private = 払った全額。私用が0円のときは、私用の側を仕訳に入れない（保存形式.md 4.3）
export type RowAllocation = {
  businessPercent: number
  // 払った全額が読めて、按分が成り立つ（事業用が1円以上になる）ときだけ持つ
  amounts: { business: number; private: number } | null
}

// 割合が1〜99の数字でない（invalid）。按分すると事業用が0円になる（noBusinessAmount）
export type RowAllocationError = { field: 'businessPercent'; error: 'invalid' | 'noBusinessAmount' }

export type RowAllocationResult = { allocation: RowAllocation | null; errors: RowAllocationError[] }

// 割合の欄の読み取り。percentInput は割合の欄に入れた文字（欄を開いていなければ null）、canAllocate は個別に按分できる行か、expense は払った全額。
// 空のまま離れた欄は、按分しない（要件定義.md 5.1）
export function evaluateRowAllocation(percentInput: string | null, canAllocate: boolean, expense: AmountInputResult): RowAllocationResult {
  if (percentInput === null || !canAllocate) return { allocation: null, errors: [] }
  const parsed = parseBusinessPercentInput(percentInput)
  if (!parsed.isValid) return { allocation: null, errors: parsed.error === 'empty' ? [] : [{ field: 'businessPercent', error: 'invalid' }] }
  // 0・100 は確定できない割合（帳簿に入るのは 1〜99）。入力途中の行に残し、理由を出す
  if (!isInRange(parsed.percent, BUSINESS_PERCENT)) return { allocation: { businessPercent: parsed.percent, amounts: null }, errors: [{ field: 'businessPercent', error: 'invalid' }] }
  if (!expense.isValid) return { allocation: { businessPercent: parsed.percent, amounts: null }, errors: [] }
  const business = businessAmountOf(expense.amount, parsed.percent)
  // 事業用が0円になる按分は断る（事業主貸だけの仕訳を帳簿に入れない）。割合は残し、入力途中の行に入れる
  // （行を離れたあとも、開き直したときも、割合の欄と断った理由を出し続けるため。order の回答13）
  if (business === 0) return { allocation: { businessPercent: parsed.percent, amounts: null }, errors: [{ field: 'businessPercent', error: 'noBusinessAmount' }] }
  return { allocation: { businessPercent: parsed.percent, amounts: { business, private: expense.amount - business } }, errors: [] }
}
