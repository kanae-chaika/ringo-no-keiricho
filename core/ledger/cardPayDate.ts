// カードの引き落とし日（保存形式.md 3.4・4.4、要件定義.md 5.2・5.3）。
// 自動で出す日（payDateOf）と、手で入れた月日の読み方（readPayDateInput）。カードの画面・カードの設定・年度の繰越が、ここを使う。
// 祝日は、アプリの中に持つ内閣府の一覧（core/model/holidays.ts）で見る。一覧に無い年は、土日だけで見る。
import { parseDateInput, readMonthDay } from '../input'
import type { DateInputError } from '../input'
import { daysInMonth, isHoliday } from '../model'
import type { BookCard, HolidayRule } from '../model'

type DateParts = { year: number; month: number; day: number }

function partsOf(date: string): DateParts {
  return { year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)), day: Number(date.slice(8, 10)) }
}

function formatDate({ year, month, day }: DateParts): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

// 月を足す（年の繰り上がりを含む）。日は見ない
function addMonths(year: number, month: number, count: number): { year: number; month: number } {
  const index = year * 12 + (month - 1) + count
  return { year: Math.floor(index / 12), month: (index % 12) + 1 }
}

// 締め日・支払日の「31」と、その月に無い日は、月末にする（保存形式.md 3.4）
function dayInMonth(year: number, month: number, day: number): number {
  return Math.min(day, daysInMonth(year, month))
}

// 曜日（0が日曜、6が土曜）。場所の時刻でずれないよう、UTC で数える
function weekdayOf({ year, month, day }: DateParts): number {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay()
}

// 曜日（0が日曜、6が土曜）。date は YYYY-MM-DD。
export function weekdayOfDate(date: string): number {
  return weekdayOf(partsOf(date))
}

function shiftDay(parts: DateParts, days: 1 | -1): DateParts {
  const shifted = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days))
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() }
}

// 銀行の年末年始の休み（12月31日〜1月3日。銀行法施行令 第5条）か
function isYearEndHoliday({ month, day }: DateParts): boolean {
  return (month === 12 && day === 31) || (month === 1 && day <= 3)
}

// 引き落としのない日（土日、祝日の一覧にある日、銀行の年末年始の休み）か
function isNonBusinessDay(parts: DateParts): boolean {
  const weekday = weekdayOf(parts)
  return weekday === 0 || weekday === 6 || isHoliday(formatDate(parts)) || isYearEndHoliday(parts)
}

// 休みに当たる日を、次の平日か前の平日にずらす。休みが続くときは、全部を越える
function toBusinessDay(parts: DateParts, rule: HolidayRule): DateParts {
  let current = parts
  while (isNonBusinessDay(current)) current = shiftDay(current, rule === 'next' ? 1 : -1)
  return current
}

// 利用が入る締めの月。締め日（31は月末）までの利用はその月、過ぎた利用は翌月の締めに入る
export function closingMonthOf(card: Pick<BookCard, 'closingDay'>, useDate: string): { year: number; month: number } {
  const use = partsOf(useDate)
  const isAfterClosing = use.day > dayInMonth(use.year, use.month, card.closingDay)
  return addMonths(use.year, use.month, isAfterClosing ? 1 : 0)
}

// 利用日（YYYY-MM-DD）から、カードの設定で自動で出す引き落とし日。
// 締めの月に支払日の月（当月0・翌月1・翌々月2）を足した月の支払日。土日祝と年末年始の休みに当たれば、設定のとおりにずらす。
// 前の平日にずらすと利用日より前になるとき（当月払いで、支払日が締め日のすぐ後）は、次の平日にする。
export function payDateOf(card: Pick<BookCard, 'closingDay' | 'payMonthOffset' | 'payDay' | 'holidayRule'>, useDate: string): string {
  const closing = closingMonthOf(card, useDate)
  const pay = addMonths(closing.year, closing.month, card.payMonthOffset)
  const day = dayInMonth(pay.year, pay.month, card.payDay)
  const payDate = formatDate(toBusinessDay({ ...pay, day }, card.holidayRule))
  return payDate < useDate ? formatDate(toBusinessDay({ ...pay, day }, 'next')) : payDate
}

// 手で入れる引き落とし日は、利用日から、この月数の後の同じ日までにする（order の回答8）
const MAX_PAY_MONTHS = 6

// outOfRange は、利用日から6か月を超える日（利用日より前の月日は、翌年のその日として読むので、ここに入る）
export type PayDateInputError = DateInputError | 'outOfRange'

export type PayDateInputResult = { isValid: true; date: string } | { isValid: false; error: PayDateInputError }

// 手で入れた引き落とし日の月日（出納帳の日付と同じ形: 1/27 か 127）を、利用日以後で最初に来る日として読む。
// 12/20 の利用に 1/27 と入れたら、翌年の 1/27。その月・日があるか（2/29 など）は、読んだ年で決める。
export function readPayDateInput(input: string, useDate: string): PayDateInputResult {
  const use = partsOf(useDate)
  const monthDay = readMonthDay(input)
  const isBeforeUse = monthDay !== null && (monthDay.month < use.month || (monthDay.month === use.month && monthDay.day < use.day))
  const parsed = parseDateInput(input, isBeforeUse ? use.year + 1 : use.year)
  if (!parsed.isValid) return parsed
  const limitMonth = addMonths(use.year, use.month, MAX_PAY_MONTHS)
  const limit = formatDate({ ...limitMonth, day: dayInMonth(limitMonth.year, limitMonth.month, use.day) })
  return parsed.date > limit ? { isValid: false, error: 'outOfRange' } : parsed
}
