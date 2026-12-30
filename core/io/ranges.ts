// 数の範囲の決まり（保存形式.md 2章〜4章）。

// 金額の入力できる上限（2章）。
export const MAX_AMOUNT = 99_999_999_999

export type Range = { min?: number; max?: number }

// 伝票の行の金額は1以上（4.3）。
export const LINE_AMOUNT: Range = { min: 1, max: MAX_AMOUNT }

// 開始残高（4.2）。元入金などはマイナスになりうるので、入力できる上限（2章）を、プラスとマイナスの両方の側に当てる。
export const OPENING_AMOUNT: Range = { min: -MAX_AMOUNT, max: MAX_AMOUNT }

// 下限の決まりが文書に無い金額（ブックマーク、カードの利用、資産の取得価額）。
export const AMOUNT_UP_TO_MAX: Range = { max: MAX_AMOUNT }

// 按分の割合・資産の事業割合（3.5、4.6）。
export const PERCENT: Range = { min: 0, max: 100 }

// 資産の耐用年数（4.6）。定額法の償却率の表（国税庁）にある年数。
export const USEFUL_LIFE: Range = { min: 2, max: 50 }

// 個別の按分の事業用の割合（4.3、4.4）。
export const BUSINESS_PERCENT: Range = { min: 1, max: 99 }

// 入力途中の伝票が持てる事業用の割合（4.3）。画面で入れた割合を、確定できない値（0・100）のままでも残すため、按分一括と同じ範囲にする。
export const DRAFT_BUSINESS_PERCENT: Range = { min: 0, max: 100 }

// カードの締め日・支払日（3.4）。31は月末。
export const DAY_OF_MONTH: Range = { min: 1, max: 31 }

// 伝票番号は1から（4.3）。
export const VOUCHER_NO: Range = { min: 1 }

// 最後に使った伝票番号（4.1）。伝票がまだ無ければ0。
export const LAST_VOUCHER_NO: Range = { min: 0 }

// 履歴の連番は1から（4.7）。
export const HISTORY_SEQ: Range = { min: 1 }

export function isInRange(value: number, range: Range): boolean {
  return (range.min === undefined || value >= range.min) && (range.max === undefined || value <= range.max)
}

export function describeRange(range: Range): string {
  if (range.min !== undefined && range.max !== undefined) return `${range.min}〜${range.max}の範囲の外です`
  if (range.min !== undefined) return `${range.min}より小さいです`
  if (range.max !== undefined) return `${range.max}より大きいです`
  throw new Error('範囲の上限も下限も無い')
}
