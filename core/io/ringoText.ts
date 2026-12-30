// RingoKeiriTien の書き出しテキスト（仕訳日記帳の書き出し）を読む（要件定義.md 7章、Issue 旧#59）。
// 文字コードは Shift_JIS、行の終わりは CR、区切りはタブかカンマ（1行目の識別フラグの直後の文字で決まる）。1行は24項目。
//   識別フラグ、伝票番号（使わない）、日付、借方（科目・補助科目・事業部・税区分・金額）、貸方（同じ）、摘要、取引タイプ、空の項目9つ
// 摘要は「"」で囲み、中の「"」はエスケープしない。行の終わりから「" 区切り 取引タイプ 区切り9つ」の並びを探して、摘要の終わりを決める。
// 税区分は読み飛ばす。事業部は名前を残すだけ（帳簿には入れない）。開始残高は入っていない。
// 文字は文字としてだけ扱う（前後の空白を除かず、先頭の記号でも止めない）。読めないテキストは、行番号を付けて断る。
import { isValidDate } from './checks'
import { MAX_AMOUNT } from './ranges'
import { MAX_IMPORT_BYTES, MAX_IMPORT_VOUCHERS, MAX_TEXT_LINES, rejectImport, runToEnd } from './importResult'
import type { ImportReadResult, ImportSteps } from './importResult'
import type { ImportedEntry, ImportedJournal, ImportedVoucher, SkippedSource } from '../model'

const CR = 0x0d
const LINE_END = '\r'

// 識別フラグ
const FLAG = {
  cashbook: '1000',
  single: '1111',
  first: '1110',
  middle: '1100',
  last: '1101',
} as const

const FLAGS: ReadonlySet<string> = new Set(Object.values(FLAG))

// 取引タイプ（出納帳は0、振替伝票は3）
const CASHBOOK_TYPE = '0'
const TRANSFER_TYPE = '3'

const SEPARATORS: ReadonlySet<string> = new Set([',', '\t'])

// 摘要より前の項目の数
const LEADING_FIELD_COUNT = 13

// 取引タイプより後ろの、空の項目の数
const TRAILING_FIELD_COUNT = 9

// 名前が無いことを表す項目
const EMPTY_NAME = '""'

// 決算整理の日付
const CLOSING_DATE = '00000000'

// 進み具合を返す間隔（行の数）
const PROGRESS_INTERVAL = 1000

class TextLineFailure {
  constructor(
    readonly kind: 'invalidLine' | 'decimalAmounts' | 'outOfRange' | 'unbalanced' | 'tooLarge',
    readonly line: number,
    readonly message: string,
  ) {}
}

function fail(kind: TextLineFailure['kind'], line: number, message: string): never {
  throw new TextLineFailure(kind, line, message)
}

function countLines(bytes: Uint8Array): number {
  let count = 0
  for (const byte of bytes) {
    if (byte === CR) count += 1
  }
  return bytes.length > 0 && bytes[bytes.length - 1] !== CR ? count + 1 : count
}

function escapeForPattern(separator: string): string {
  return separator === '\t' ? '\\t' : separator
}

type ParsedLine = {
  flag: string
  date: string
  debit: ImportedEntry | null
  credit: ImportedEntry | null
  text: string
}

// 名前の項目（科目・補助科目・事業部）。名前が無ければ null
function nameOf(field: string, line: number, label: string): string | null {
  if (field === EMPTY_NAME) return null
  if (field === '' || field.includes('"')) fail('invalidLine', line, `${line}行目の${label}が、名前の形でない`)
  return field
}

function amountOf(field: string, line: number, label: string): number {
  if (/^\d+\.\d+$/.test(field)) fail('decimalAmounts', line, `${line}行目の${label}が小数`)
  if (!/^\d+$/.test(field)) fail('invalidLine', line, `${line}行目の${label}が、整数の形でない`)
  const amount = Number(field)
  if (amount > MAX_AMOUNT) fail('outOfRange', line, `${line}行目の${label} ${field} が、入力できる上限（${MAX_AMOUNT}）を超える`)
  return amount
}

// 片側（科目・補助科目・事業部・税区分・金額）。科目が無い側は null（ほかの項目も空でなければ断る）
function sideOf(fields: readonly string[], offset: number, line: number, label: string): ImportedEntry | null {
  const [accountField, subField, divisionField, , amountField] = fields.slice(offset, offset + 5)
  const accountName = nameOf(accountField, line, `${label}科目`)
  if (accountName === null) {
    if (subField !== EMPTY_NAME || divisionField !== EMPTY_NAME || (amountField !== '' && amountField !== '0')) fail('invalidLine', line, `${line}行目の${label}: 科目が無いのに、補助科目・事業部・金額がある`)
    return null
  }
  return { accountName, subAccountName: nameOf(subField, line, `${label}の補助科目`), division: nameOf(divisionField, line, `${label}の事業部`), amount: amountOf(amountField, line, `${label}金額`) }
}

function parseLine(text: string, line: number, separator: string): ParsedLine {
  const flag = text.slice(0, 4)
  if (!FLAGS.has(flag)) fail('invalidLine', line, `${line}行目の識別フラグ「${flag}」が、決まった値でない`)
  if (text[4] !== separator) fail('invalidLine', line, `${line}行目の区切りが、1行目と違う`)
  const sep = escapeForPattern(separator)
  const tail = new RegExp(`"${sep}([03])${sep}{${TRAILING_FIELD_COUNT}}$`).exec(text)
  if (tail === null) fail('invalidLine', line, `${line}行目の、摘要の終わりから行の終わりまでが、決まった形でない`)
  const fields: string[] = []
  let position = 0
  for (let count = 0; count < LEADING_FIELD_COUNT; count++) {
    const next = text.indexOf(separator, position)
    if (next < 0 || next >= tail.index) fail('invalidLine', line, `${line}行目の項目の数が足りない`)
    fields.push(text.slice(position, next))
    position = next + 1
  }
  if (position >= tail.index || text[position] !== '"') fail('invalidLine', line, `${line}行目の摘要が「"」で始まらない`)
  const type = tail[1]
  if ((flag === FLAG.cashbook ? CASHBOOK_TYPE : TRANSFER_TYPE) !== type) fail('invalidLine', line, `${line}行目の取引タイプ「${type}」が、識別フラグと合わない`)
  if (!/^\d*$/.test(fields[1])) fail('invalidLine', line, `${line}行目の伝票番号が、数字でない`)
  const dateField = fields[2]
  let date = CLOSING_DATE
  if (dateField !== CLOSING_DATE) {
    date = /^\d{8}$/.test(dateField) ? `${dateField.slice(0, 4)}-${dateField.slice(4, 6)}-${dateField.slice(6, 8)}` : ''
    if (!isValidDate(date)) fail('invalidLine', line, `${line}行目の日付「${dateField}」が、実際にある西暦8桁の日付でない`)
  }
  return { flag, date, debit: sideOf(fields, 3, line, '借方'), credit: sideOf(fields, 8, line, '貸方'), text: text.slice(position + 1, tail.index) }
}

// 開いている（最後の行がまだ無い）伝票
type OpenVoucher = { voucher: ImportedVoucher; date: string }

function sumOf(amounts: readonly number[], line: number): number {
  let total = 0
  for (const amount of amounts) {
    total += amount
    if (!Number.isSafeInteger(total)) fail('outOfRange', line, `${line}行目までの伝票の金額の合計が、計算できる範囲を超える`)
  }
  return total
}

function closeVoucher(vouchers: ImportedVoucher[], voucher: ImportedVoucher, line: number): void {
  const debitTotal = sumOf(voucher.lines.map((item) => item.debit?.amount ?? 0), line)
  const creditTotal = sumOf(voucher.lines.map((item) => item.credit?.amount ?? 0), line)
  if (debitTotal !== creditTotal) fail('unbalanced', line, `${line}行目で終わる伝票の、借方の合計 ${debitTotal} と貸方の合計 ${creditTotal} が違う`)
  if (vouchers.length >= MAX_IMPORT_VOUCHERS) fail('tooLarge', line, `伝票の数が上限（${MAX_IMPORT_VOUCHERS}件）を超える`)
  vouchers.push(voucher)
}

function newVoucher(parsed: ParsedLine, line: number): ImportedVoucher {
  const isClosing = parsed.date === CLOSING_DATE
  return { sourceLine: line, closing: isClosing, date: isClosing ? null : parsed.date, lines: [] }
}

// 区切りごとに進み具合を返しながら、書き出しテキストを読む
export function* readRingoTextSteps(bytes: Uint8Array): ImportSteps<ImportedJournal> {
  if (bytes.length > MAX_IMPORT_BYTES) return rejectImport('tooLarge', `ファイルの大きさが、上限（${MAX_IMPORT_BYTES}バイト）を超える`)
  const lineCount = countLines(bytes)
  if (lineCount > MAX_TEXT_LINES) return rejectImport('tooLarge', `行の数が、上限（${MAX_TEXT_LINES}行）を超える`)
  let decoded: string
  try {
    decoded = new TextDecoder('shift_jis', { fatal: true }).decode(bytes)
  } catch {
    return rejectImport('invalidEncoding', 'Shift_JIS として読めないバイト列がある')
  }
  const lines = decoded.split(LINE_END)
  if (lines[lines.length - 1] === '') lines.pop()
  if (lines.length === 0) return rejectImport('unknownFormat', 'ファイルが空')
  const vouchers: ImportedVoucher[] = []
  const skipped: SkippedSource[] = []
  try {
    const firstSeparator = lines[0][4] ?? ''
    if (!SEPARATORS.has(firstSeparator)) return rejectImport('invalidLine', '1行目の識別フラグの直後が、タブでもカンマでもない', 1)
    let open: OpenVoucher | null = null
    for (let index = 0; index < lines.length; index++) {
      const line = index + 1
      if (index % PROGRESS_INTERVAL === 0) yield { done: index, total: lines.length }
      const parsed = parseLine(lines[index], line, firstSeparator)
      const sides = [parsed.debit, parsed.credit].filter((side): side is ImportedEntry => side !== null)
      const isOneLine = parsed.flag === FLAG.cashbook || parsed.flag === FLAG.single
      if (isOneLine || parsed.flag === FLAG.first) {
        if (open !== null) fail('invalidLine', line, `${line}行目: ${open.voucher.sourceLine}行目から始まる伝票が、閉じないまま次の伝票が始まる`)
        open = { voucher: newVoucher(parsed, line), date: parsed.date }
      }
      if (open === null) {
        fail('invalidLine', line, `${line}行目: 伝票が始まっていないのに、途中か最後の行がある`)
      } else if (open.date !== parsed.date) {
        fail('invalidLine', line, `${line}行目: 同じ伝票の行の日付が、1行目と違う`)
      }
      if (isOneLine && sides.length !== 2) fail('invalidLine', line, `${line}行目: 行が1つの伝票に、借方か貸方が無い`)
      if (sides.length === 0) fail('invalidLine', line, `${line}行目: 借方も貸方も無い`)
      if (sides.length === 2 && sides.every((side) => side.amount === 0)) {
        skipped.push({ sourceLine: line, reason: 'zeroAmounts' })
      } else {
        if (sides.some((side) => side.amount === 0)) fail('invalidLine', line, `${line}行目: 科目のある側の金額が0円`)
        open.voucher.lines.push({ sourceLine: line, debit: parsed.debit, credit: parsed.credit, text: parsed.text })
      }
      if (isOneLine || parsed.flag === FLAG.last) {
        if (open.voucher.lines.length > 0) closeVoucher(vouchers, open.voucher, line)
        open = null
      }
    }
    if (open !== null) fail('invalidLine', open.voucher.sourceLine, `${open.voucher.sourceLine}行目から始まる伝票が、閉じないままテキストが終わる`)
  } catch (error) {
    if (error instanceof TextLineFailure) return rejectImport(error.kind, error.message, error.line)
    throw error
  }
  yield { done: lines.length, total: lines.length }
  return { ok: true, value: { vouchers, openings: null, skipped } }
}

export function readRingoText(bytes: Uint8Array): ImportReadResult<ImportedJournal> {
  return runToEnd(readRingoTextSteps(bytes))
}
