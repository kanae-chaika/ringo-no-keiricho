// 事業用の割合の入力の解釈（要件定義.md 5.1「個別の按分」・5.5）。割合は整数（%）。
// 画面が欄の下に理由を出すため、例外は投げない。
import { DRAFT_BUSINESS_PERCENT, PERCENT, isInRange } from '../io/ranges'
import type { Range } from '../io/ranges'
import { toHalfWidth } from './width'

// invalid は、数字でないか、範囲の外（画面は、どちらも同じ文で知らせる）
export type PercentInputResult = { isValid: true; percent: number } | { isValid: false; error: 'empty' | 'invalid' }

const FULL_WIDTH_PATTERN = /[０-９]/g
const PERCENT_PATTERN = /^\d+$/

function parsePercentInRange(input: string, range: Range): PercentInputResult {
  const normalized = toHalfWidth(input, FULL_WIDTH_PATTERN).trim()
  if (normalized === '') return { isValid: false, error: 'empty' }
  if (!PERCENT_PATTERN.test(normalized)) return { isValid: false, error: 'invalid' }
  const percent = Number(normalized)
  return isInRange(percent, range) ? { isValid: true, percent } : { isValid: false, error: 'invalid' }
}

// 按分一括の割合（0〜100）
export function parseAllocationPercentInput(input: string): PercentInputResult {
  return parsePercentInRange(input, PERCENT)
}

// 出納帳の行の個別の按分の割合。入力途中の伝票が持てる 0〜100 まで読む（確定できるのは 1〜99。cashbookInput.ts が分ける）
export function parseBusinessPercentInput(input: string): PercentInputResult {
  return parsePercentInRange(input, DRAFT_BUSINESS_PERCENT)
}

// 出納帳の割合の欄に入れてよい文字列か。空欄と、0〜100 の整数だけ（全角の数字は半角と同じ扱い）。
// 画面は、入れてよくない文字列を欄に残さない（割合として保存できない値を作らないため）
export function isBusinessPercentInputAllowed(input: string): boolean {
  const normalized = toHalfWidth(input, FULL_WIDTH_PATTERN)
  return normalized === '' || (normalized === normalized.trim() && parsePercentInRange(normalized, DRAFT_BUSINESS_PERCENT).isValid)
}
