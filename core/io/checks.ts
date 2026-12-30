// 項目を調べる小さな関数（order「3. 検査」: 同じ調べ方は項目ごとに書き写さない）。
// 外から来た値は型を仮定せずに調べ、満たさない点を issues に足す。例外は投げない。
import { daysInMonth } from '../model'
import { addIssue } from './issue'
import type { FileIssue, FileIssueKind } from './issue'
import { describeRange, isInRange } from './ranges'
import type { Range } from './ranges'

export type JsonObject = Record<string, unknown>

export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function childPath(parent: string, key: string): string {
  return parent === '' ? key : `${parent}.${key}`
}

export function itemPath(parent: string, index: number): string {
  return `${parent}[${index}]`
}

// ---- 日付・日時（保存形式.md 2章） ----

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const DATE_TIME_PATTERN = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})[+-](\d{2}):(\d{2})$/

// "2026-01-20" の形で、実際にある日付か（2月30日は不可）。
export function isValidDate(text: string): boolean {
  const match = DATE_PATTERN.exec(text)
  if (match === null) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)
}

// "2026-12-10T09:30:00+09:00" の形か。
function isValidDateTime(text: string): boolean {
  const match = DATE_TIME_PATTERN.exec(text)
  if (match === null) return false
  const [, date, hour, minute, second, offsetHour, offsetMinute] = match
  return (
    isValidDate(date) &&
    Number(hour) <= 23 &&
    Number(minute) <= 59 &&
    Number(second) <= 59 &&
    Number(offsetHour) <= 23 &&
    Number(offsetMinute) <= 59
  )
}

// ---- 値ひとつを調べる関数。合わなければ失敗を足して undefined を返す ----

type ValueCheck<T> = (issues: FileIssue[], value: unknown, path: string) => T | undefined

const checkString: ValueCheck<string> = (issues, value, path) => {
  if (typeof value === 'string') return value
  addIssue(issues, 'wrongType', path, '文字列ではありません')
  return undefined
}

const checkBoolean: ValueCheck<boolean> = (issues, value, path) => {
  if (typeof value === 'boolean') return value
  addIssue(issues, 'wrongType', path, '真偽ではありません')
  return undefined
}

const checkFiniteNumber: ValueCheck<number> = (issues, value, path) => {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  addIssue(issues, 'wrongType', path, '数ではありません')
  return undefined
}

function integerCheck(range: Range | undefined): ValueCheck<number> {
  return (issues, value, path) => {
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      addIssue(issues, 'wrongType', path, '整数ではありません')
      return undefined
    }
    if (range !== undefined && !isInRange(value, range)) {
      addIssue(issues, 'outOfRange', path, describeRange(range))
      return undefined
    }
    return value
  }
}

function oneOfCheck<T extends string | number>(values: readonly T[]): ValueCheck<T> {
  return (issues, value, path) => {
    const found = values.find((candidate) => candidate === value)
    if (found !== undefined) return found
    addIssue(issues, 'invalidValue', path, `決まった値（${values.join('、')}）のどれでもありません`)
    return undefined
  }
}

const checkDate: ValueCheck<string> = (issues, value, path) => {
  const text = checkString(issues, value, path)
  if (text === undefined) return undefined
  if (isValidDate(text)) return text
  addIssue(issues, 'invalidDate', path, '実際にある日付の "2026-01-20" の形ではありません')
  return undefined
}

const checkDateTime: ValueCheck<string> = (issues, value, path) => {
  const text = checkString(issues, value, path)
  if (text === undefined) return undefined
  if (isValidDateTime(text)) return text
  addIssue(issues, 'invalidDateTime', path, '"2026-12-10T09:30:00+09:00" の形の日時ではありません')
  return undefined
}

const checkArray: ValueCheck<unknown[]> = (issues, value, path) => {
  if (Array.isArray(value)) return value
  addIssue(issues, 'wrongType', path, '配列ではありません')
  return undefined
}

function nullable<T>(check: ValueCheck<T>): ValueCheck<T | null> {
  return (issues, value, path) => (value === null ? null : check(issues, value, path))
}

// 確定した伝票の、null を許さない欄。null のときは型の誤りではなく「値が足りない」とする。
function filled<T>(check: ValueCheck<T>): ValueCheck<T> {
  return (issues, value, path) => {
    if (value !== null) return check(issues, value, path)
    addIssue(issues, 'missingValue', path, '確定した伝票では空にできません')
    return undefined
  }
}

// ---- オブジェクトの項目を読む入れ物 ----

// 1つのオブジェクトと、その場所を持つ。各メソッドはキーの有無と型を調べ、
// 合わなければ失敗を足して undefined を返す（null を許す項目は null も返す）。
export class FieldReader {
  constructor(
    readonly issues: FileIssue[],
    readonly value: JsonObject,
    readonly path: string,
  ) {}

  pathOf(key: string): string {
    return childPath(this.path, key)
  }

  addIssue(kind: FileIssueKind, key: string, message: string): void {
    addIssue(this.issues, kind, this.pathOf(key), message)
  }

  // キーがあればその値を返す。無ければ missingKey を足す。
  raw(key: string): { value: unknown } | undefined {
    if (Object.hasOwn(this.value, key)) return { value: this.value[key] }
    this.addIssue('missingKey', key, '必要な項目がありません')
    return undefined
  }

  private read<T>(key: string, check: ValueCheck<T>): T | undefined {
    const field = this.raw(key)
    if (field === undefined) return undefined
    return check(this.issues, field.value, this.pathOf(key))
  }

  string(key: string): string | undefined {
    return this.read(key, checkString)
  }

  stringOrNull(key: string): string | null | undefined {
    return this.read(key, nullable(checkString))
  }

  filledString(key: string): string | undefined {
    return this.read(key, filled(checkString))
  }

  boolean(key: string): boolean | undefined {
    return this.read(key, checkBoolean)
  }

  finiteNumber(key: string): number | undefined {
    return this.read(key, checkFiniteNumber)
  }

  integer(key: string, range?: Range): number | undefined {
    return this.read(key, integerCheck(range))
  }

  integerOrNull(key: string, range?: Range): number | null | undefined {
    return this.read(key, nullable(integerCheck(range)))
  }

  filledInteger(key: string, range?: Range): number | undefined {
    return this.read(key, filled(integerCheck(range)))
  }

  oneOf<T extends string | number>(key: string, values: readonly T[]): T | undefined {
    return this.read(key, oneOfCheck(values))
  }

  oneOfOrNull<T extends string | number>(key: string, values: readonly T[]): T | null | undefined {
    return this.read(key, nullable(oneOfCheck(values)))
  }

  date(key: string): string | undefined {
    return this.read(key, checkDate)
  }

  dateOrNull(key: string): string | null | undefined {
    return this.read(key, nullable(checkDate))
  }

  filledDate(key: string): string | undefined {
    return this.read(key, filled(checkDate))
  }

  dateTime(key: string): string | undefined {
    return this.read(key, checkDateTime)
  }

  dateTimeOrNull(key: string): string | null | undefined {
    return this.read(key, nullable(checkDateTime))
  }

  filledDateTime(key: string): string | undefined {
    return this.read(key, filled(checkDateTime))
  }

  // 値が null でなければ mustBeNull を足す。
  nullValue(key: string, message: string): void {
    const field = this.raw(key)
    if (field !== undefined && field.value !== null) this.addIssue('mustBeNull', key, message)
  }

  object(key: string): FieldReader | undefined {
    return this.read(key, (issues, value, path) => toReader(issues, value, path))
  }

  objectOrNull(key: string): FieldReader | null | undefined {
    return this.read(key, nullable((issues, value, path) => toReader(issues, value, path)))
  }

  // 配列の要素ごとに読む入れ物を返す。オブジェクトでない要素は wrongType を足して undefined にする。
  objectArray(key: string): (FieldReader | undefined)[] | undefined {
    const items = this.read(key, checkArray)
    if (items === undefined) return undefined
    const path = this.pathOf(key)
    return items.map((item, index) => toReader(this.issues, item, itemPath(path, index)))
  }
}

export function toReader(issues: FileIssue[], value: unknown, path: string): FieldReader | undefined {
  if (isJsonObject(value)) return new FieldReader(issues, value, path)
  addIssue(issues, 'wrongType', path, 'オブジェクトではありません')
  return undefined
}
