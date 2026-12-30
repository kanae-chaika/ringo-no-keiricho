// 金額の入力の解釈。金額は整数（円）で、伝票の行の金額は1以上、上限は MAX_AMOUNT（保存形式.md 2章・4.3）。
// 開始残高は、0とマイナスも受け付ける（保存形式.md 4.2）。
// 仕訳の検索で打つ金額は、0も受け付ける（要件定義.md 5.9「打った言葉の読み取り」）。
// 画面が欄の下に理由を出すため、例外は投げない。
import { AMOUNT_UP_TO_MAX, LINE_AMOUNT, OPENING_AMOUNT, isInRange } from '../io/ranges'
import type { Range } from '../io/ranges'
import { toHalfWidth } from './width'

export type AmountInputError = 'empty' | 'invalidFormat' | 'outOfRange'

export type AmountInputResult = { isValid: true; amount: number } | { isValid: false; error: AmountInputError }

// 全角の数字とカンマを半角に直す。
const FULL_WIDTH_PATTERN = /[０-９，]/g
// カンマは3桁ごとの区切りだけを受け付ける（1,280）。区切りのない数字の並びも受け付ける。
const AMOUNT_PATTERN = /^(?:\d{1,3}(?:,\d{3})+|\d+)$/

function parseAmountInRange(input: string, range: Range): AmountInputResult {
  const normalized = toHalfWidth(input, FULL_WIDTH_PATTERN).trim()
  if (normalized === '') return { isValid: false, error: 'empty' }
  if (!AMOUNT_PATTERN.test(normalized)) return { isValid: false, error: 'invalidFormat' }
  const amount = Number(normalized.replace(/,/g, ''))
  if (!isInRange(amount, range)) return { isValid: false, error: 'outOfRange' }
  return { isValid: true, amount }
}

// 伝票の行の金額の入力。
export function parseAmountInput(input: string): AmountInputResult {
  return parseAmountInRange(input, LINE_AMOUNT)
}

// 仕訳の検索で打つ金額。書き方は伝票の行と同じで、0も受け付ける。
export function parseSearchAmountInput(input: string): AmountInputResult {
  return parseAmountInRange(input, AMOUNT_UP_TO_MAX)
}

export type OpeningInputResult = { isValid: true; amount: number } | { isValid: false; error: Exclude<AmountInputError, 'empty'> }

// 開始残高は、頭に「-」を付けられる。日本語入力で入る「－」「ー」「−」（U+2212）も、頭にあれば「-」に直す。
const MINUS_PATTERN = /^\s*[－ー−]/
const OPENING_PATTERN = /^-?(?:\d{1,3}(?:,\d{3})+|\d+)$/

// 開始残高の入力。空（空白だけを含む）は0円。
export function parseOpeningInput(input: string): OpeningInputResult {
  const normalized = toHalfWidth(input, FULL_WIDTH_PATTERN).replace(MINUS_PATTERN, '-').trim()
  if (normalized === '') return { isValid: true, amount: 0 }
  if (!OPENING_PATTERN.test(normalized)) return { isValid: false, error: 'invalidFormat' }
  // 「-0」を 0 にする（-0 のまま保存しない）
  const amount = Number(normalized.replace(/,/g, '')) || 0
  if (!isInRange(amount, OPENING_AMOUNT)) return { isValid: false, error: 'outOfRange' }
  return { isValid: true, amount }
}
