// 日付の解釈（要件定義.md 4章「キーの動き」「確定と間違い」）。
// 日付は 1/1 か 101 の形で入れる。存在しない日付（2/30 など）はエラーにする。
// 年は入力に含まれないので、呼び出し側が年（年度。1月1日〜12月31日）を渡す。
// 結果は保存形式の日付（保存形式.md の "2026-01-20" の形）か、エラーの種類。画面が欄の下に理由を出すため、例外は投げない。

import { daysInMonth } from '../model'
import { toHalfWidth } from './width'

export type DateInputError = 'empty' | 'invalidFormat' | 'invalidMonth' | 'invalidDay'

export type DateInputResult = { isValid: true; date: string } | { isValid: false; error: DateInputError }

const SLASH_PATTERN = /^(\d{1,2})\/(\d{1,2})$/
// 区切りのない形は3桁か4桁。末尾2桁が日、その前が月と読む（101 → 1/01、120 → 1/20、1231 → 12/31）。
// この読み方は、文書の例（1/1 と 101）から読み取った解釈。
const DIGITS_PATTERN = /^(\d{1,2})(\d{2})$/
// 区切りのない2桁は、月も日も1桁と読む（36 → 3/6）
const TWO_DIGITS_PATTERN = /^(\d)(\d)$/
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

// 直すのは全角の数字と「／」だけ（全角の英字や「－」は変えない）。
const FULL_WIDTH_PATTERN = /[０-９／]/g

type DateParts = { year: number; month: number; day: number }

// trim() は全角の空白（U+3000）も取り除く。中にある空白は残し、形のエラーにする。
function normalizeDateInput(input: string): string {
  return toHalfWidth(input, FULL_WIDTH_PATTERN).trim()
}

function formatDate({ year, month, day }: DateParts): string {
  const yyyy = String(year).padStart(4, '0')
  const mm = String(month).padStart(2, '0')
  const dd = String(day).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

// 保存形式の日付を年・月・日に分ける。形が違うか、実在しない日付なら null。
function parseIsoDate(text: string): DateParts | null {
  const match = ISO_DATE_PATTERN.exec(text)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null
  return { year, month, day }
}

// 入力の月と日。形（1/1 か 101）だけを読み、その月・日があるかは調べない。形が違えば null。
// 存在しない日付の理由（「2月30日はありません」）に、入れた月と日を出すために使う。
export function readMonthDay(input: string): { month: number; day: number } | null {
  const normalized = normalizeDateInput(input)
  const match = SLASH_PATTERN.exec(normalized) ?? DIGITS_PATTERN.exec(normalized) ?? TWO_DIGITS_PATTERN.exec(normalized)
  if (!match) return null
  return { month: Number(match[1]), day: Number(match[2]) }
}

// その月・日が無いときの理由。あれば null。うるう年かは、渡した年で決める。
function missingDateError({ year, month, day }: DateParts): 'invalidMonth' | 'invalidDay' | null {
  if (month < 1 || month > 12) return 'invalidMonth'
  if (day < 1 || day > daysInMonth(year, month)) return 'invalidDay'
  return null
}

function readDateInput(input: string, year: number): DateParts | DateInputError {
  if (normalizeDateInput(input) === '') return 'empty'

  const monthDay = readMonthDay(input)
  if (monthDay === null) return 'invalidFormat'

  const parts = { year, ...monthDay }
  return missingDateError(parts) ?? parts
}

export function parseDateInput(input: string, year: number): DateInputResult {
  const parts = readDateInput(input, year)
  if (typeof parts === 'string') return { isValid: false, error: parts }
  return { isValid: true, date: formatDate(parts) }
}

// 年付きの形（2027/1/5）。年は4桁。訂正・削除の履歴の期間の欄だけが使う（操作した日は年度の翌年にもなるため）。
const YEAR_SLASH_PATTERN = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/

// 入力の年・月・日。年付きの形なら入れた年、年の無い形（1/1 か 101）なら渡した年度にする。
// 形だけを読み、その月・日があるかは調べない。形が違えば null。存在しない日付の理由に、入れた月と日を出すために使う。
export function readYearMonthDay(input: string, year: number): { year: number; month: number; day: number } | null {
  const match = YEAR_SLASH_PATTERN.exec(normalizeDateInput(input))
  if (match) return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) }
  const monthDay = readMonthDay(input)
  return monthDay === null ? null : { year, ...monthDay }
}

// 年付きの形も読む日付の解釈。年の無い形は parseDateInput と同じに読む。
// 出納帳・振替伝票の欄は parseDateInput を使い、年付きの形を読まないままにする。
export function parseDateInputWithYear(input: string, year: number): DateInputResult {
  if (normalizeDateInput(input) === '') return { isValid: false, error: 'empty' }
  const parts = readYearMonthDay(input, year)
  if (parts === null) return { isValid: false, error: 'invalidFormat' }
  const error = missingDateError(parts)
  if (error !== null) return { isValid: false, error }
  return { isValid: true, date: formatDate(parts) }
}

// 保存形式の日付を、欄に入れる形（1/20）にする。parseDateInput で読み戻せる形。
export function toDateInput(date: string): string {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`
}

// 日付のキー（要件定義.md 4章「キーの動き」）。T で今日の日付、+ で1日後、- で1日前。
// 今日は引数で受け取り、ここでは時計を読まない。今日をどの場所の暦で決めるかは呼び出し側が持つため。
// Date を使わず年・月・日の数で計算するのは、ローカル時刻と UTC の差で日がずれないようにするため。

export type DateKey = 'T' | '+' | '-'

export type DateKeyContext = {
  // 年度（その年の1月1日〜12月31日）
  year: number
  // 保存形式の日付
  today: string
  // 欄に入っている、まだ解釈していない入力
  fieldInput: string
  // 前の行の日付（保存形式）。前の行が無ければ null
  previousRowDate: string | null
}

// 入れる日付が無いのはエラーではない（年度の外の今日など、キーを押しても何も入れないだけ）。
export type DateKeyResult = { hasDate: true; date: string } | { hasDate: false }

export function applyDateKey(key: DateKey, context: DateKeyContext): DateKeyResult {
  const base = key === 'T' ? datePartsInYear(context.today, context.year) : baseDateParts(context)
  if (base === null) return { hasDate: false }
  if (key === 'T') return { hasDate: true, date: formatDate(base) }
  return { hasDate: true, date: formatDate(key === '+' ? nextDay(base) : previousDay(base)) }
}

// ±1日の基準は、欄の日付 → 前の行の日付 → 今日の順に選ぶ。
// 欄に解釈できない値があるときは、前の行へ進まず何も入れない（欄の値を黙って捨てないため）。
function baseDateParts(context: DateKeyContext): DateParts | null {
  const field = readDateInput(context.fieldInput, context.year)
  if (typeof field !== 'string') return field
  if (field !== 'empty') return null
  if (context.previousRowDate !== null) return datePartsInYear(context.previousRowDate, context.year)
  return datePartsInYear(context.today, context.year)
}

// 年度の外の日付や壊れた形の日付は、基準にしない。
function datePartsInYear(date: string, year: number): DateParts | null {
  const parts = parseIsoDate(date)
  if (parts === null || parts.year !== year) return null
  return parts
}

// 12月31日と1月1日では止めるので、年の繰り上がりと繰り下がりは起きない。
function nextDay({ year, month, day }: DateParts): DateParts {
  if (month === 12 && day === 31) return { year, month, day }
  if (day < daysInMonth(year, month)) return { year, month, day: day + 1 }
  return { year, month: month + 1, day: 1 }
}

function previousDay({ year, month, day }: DateParts): DateParts {
  if (month === 1 && day === 1) return { year, month, day }
  if (day > 1) return { year, month, day: day - 1 }
  return { year, month: month - 1, day: daysInMonth(year, month - 1) }
}
