// ほかの会計ソフトの仕訳の CSV を読む（要件定義.md 7章、Issue 旧#60）。帳簿には入れない。
// 文字コードは UTF-8（先頭の BOM は外す）と Shift_JIS。UTF-8 として読めなければ Shift_JIS として読み、どちらでも読めなければ断る。
// 形は中身で見分ける（拡張子は見ない）。
//   弥生会計の形（yayoi）: 1行目が25項目で、1項目目が識別フラグの値。見出しの行は無いものとする（推定）。
//     https://support.yayoi-kk.co.jp/subcontents.html?page_id=18545
//     freee から弥生会計の形で書き出したものも、この形として読む（freee の説明のページは確かめられていない。推定）。
//   マネーフォワードの形（moneyforward）: 1行目が、決まった27列の見出し。
//     https://biz.moneyforward.com/support/tax-return/guide/import-books/ib01.html
//   どちらでもないもの（csv）: 行と欄に分けたものを返す。帳簿の項目ごとに使う列を、使う人が選んでから読む（readCsvColumns）。
// 説明のページに無い所（見出しの行の有無・文字コード・引用符・金額の書き方）は推定。合わない CSV は、読めた所までを返さずに、行番号を付けて断る。
// 税区分・部門・取引先は読まない。開始残高は入っていない。文字は文字としてだけ扱う（前後の空白を除かず、先頭の記号でも止めない）。
import { isValidDate } from './checks'
import { splitCsvSteps } from './csvRead'
import type { CsvRecord } from './csvRead'
import { MAX_IMPORT_BYTES, MAX_IMPORT_VOUCHERS, rejectImport, runToEnd } from './importResult'
import type { ImportReadResult, ImportRejectionKind, ImportSteps } from './importResult'
import { MAX_AMOUNT } from './ranges'
import type { ImportSource, ImportedEntry, ImportedJournal, ImportedLine, ImportedVoucher, SkippedSource } from '../model'

// 読んだ CSV の形。伝票の origin.source に、そのまま入る
export type JournalCsvFormat = Exclude<ImportSource, 'ringo'>

// 形の分からない CSV を、列の名前と、読む行に分けたもの（csvTableOf）。
// columnNames は、見出しの行の列の名前。見出しの行が無い CSV・名前が空の列は「1列目」「2列目」…。rows は、見出しの行を除いた行
export type CsvTable = { columnNames: string[]; rows: CsvRecord[] }

// 形の分からない CSV（csv）は、分けた行を全部返す。1行目が見出しの行かは、使う人が決める。
// hasHeader は、その初めの値（1行目の欄の形からの推定。isHeaderless）。アプリが決めて1行目を外すと、その行を確かめずに残りだけを読んでしまう
export type JournalCsvFile = { format: 'yayoi' | 'moneyforward'; journal: ImportedJournal } | { format: 'csv'; records: CsvRecord[]; hasHeader: boolean }

// 帳簿の項目（docs/design/Import.dc.html の「列を選ぶ」の表の順）
export const CSV_COLUMN_KEYS = ['voucherNo', 'date', 'debitAccount', 'debitSubAccount', 'debitAmount', 'creditAccount', 'creditSubAccount', 'creditAmount', 'text', 'closing'] as const

export type CsvColumnKey = (typeof CSV_COLUMN_KEYS)[number]

// 帳簿の項目ごとの、使う列（columnNames の何番目か。0から）。選んでいなければ null
export type CsvColumns = Record<CsvColumnKey, number | null>

// 決まっていないと読めない項目（日付と、借方・貸方の勘定科目と金額）
const REQUIRED_COLUMN_KEYS: ReadonlySet<CsvColumnKey> = new Set(['date', 'debitAccount', 'debitAmount', 'creditAccount', 'creditAmount'])

export function isRequiredCsvColumn(key: CsvColumnKey): boolean {
  return REQUIRED_COLUMN_KEYS.has(key)
}

// 進み具合を返す間隔（行の数）
const PROGRESS_INTERVAL = 1000

class CsvFailure {
  constructor(
    readonly kind: ImportRejectionKind,
    readonly line: number,
    readonly message: string,
  ) {}
}

function fail(kind: ImportRejectionKind, line: number, message: string): never {
  throw new CsvFailure(kind, line, message)
}

// ---- 文字コード ----

function decode(bytes: Uint8Array): string | null {
  for (const encoding of ['utf-8', 'shift_jis']) {
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(bytes)
    } catch {
      // 次の文字コードで読む
    }
  }
  return null
}

// ---- 金額・片側・伝票（3つの形で同じ） ----

// 半角の数字だけの金額
const DIGITS_ONLY = /^\d+$/

function amountOf(field: string, line: number, label: string): number {
  if (/^\d+\.\d+$/.test(field)) fail('decimalAmounts', line, `${line}行目の${label}が小数`)
  if (!DIGITS_ONLY.test(field)) fail('invalidLine', line, `${line}行目の${label}が、整数の形でない`)
  const amount = Number(field)
  if (amount > MAX_AMOUNT) fail('outOfRange', line, `${line}行目の${label} ${field} が、入力できる上限（${MAX_AMOUNT}）を超える`)
  return amount
}

// 片側。勘定科目が空で金額が空か0なら、その側は無い（null）。金額が0円の側も、ここでは通す（伝票にまとめる所で確かめる）
function sideOf(accountName: string, subAccountName: string, amountField: string, line: number, label: string, toAmount: typeof amountOf): ImportedEntry | null {
  if (accountName === '') {
    if (subAccountName !== '' || (amountField !== '' && amountField !== '0')) fail('invalidLine', line, `${line}行目の${label}: 勘定科目が無いのに、補助科目か金額がある`)
    return null
  }
  return { accountName, subAccountName: subAccountName === '' ? null : subAccountName, division: null, amount: toAmount(amountField, line, `${label}の金額`) }
}

type Collected = { vouchers: ImportedVoucher[]; skipped: SkippedSource[] }

// 伝票の行をまとめて、伝票にする。借方も貸方も0円の行は、飛ばした仕訳に入れる
function addVoucher(collected: Collected, sourceLines: ImportedLine[], date: string, isClosing: boolean): void {
  const firstLine = sourceLines[0].sourceLine
  const lines = sourceLines.filter((line) => {
    if (line.debit === null && line.credit === null) fail('invalidLine', line.sourceLine, `${line.sourceLine}行目: 借方も貸方も無い`)
    if (line.debit?.amount !== 0 || line.credit?.amount !== 0) return true
    collected.skipped.push({ sourceLine: line.sourceLine, reason: 'zeroAmounts' })
    return false
  })
  if (lines.length === 0) return
  let debitTotal = 0
  let creditTotal = 0
  for (const line of lines) {
    if (line.debit?.amount === 0 || line.credit?.amount === 0) fail('invalidLine', line.sourceLine, `${line.sourceLine}行目: 勘定科目のある側の金額が0円`)
    debitTotal += line.debit?.amount ?? 0
    creditTotal += line.credit?.amount ?? 0
    if (!Number.isSafeInteger(debitTotal) || !Number.isSafeInteger(creditTotal)) fail('outOfRange', line.sourceLine, `${line.sourceLine}行目までの伝票の金額の合計が、計算できる範囲を超える`)
  }
  if (debitTotal !== creditTotal) fail('unbalanced', firstLine, `${firstLine}行目から始まる伝票の、借方の合計 ${debitTotal} と貸方の合計 ${creditTotal} が違う`)
  if (collected.vouchers.length >= MAX_IMPORT_VOUCHERS) fail('tooLarge', firstLine, `伝票の数が上限（${MAX_IMPORT_VOUCHERS}件）を超える`)
  collected.vouchers.push({ sourceLine: firstLine, closing: isClosing, date, lines })
}

function requireFieldCount(record: CsvRecord, count: number): void {
  if (record.fields.length !== count) fail('invalidLine', record.line, `${record.line}行目の項目の数が${record.fields.length}個（${count}個のはず）`)
}

// 伝票番号と日付が同じ行を、初めて出た順に1つの伝票にまとめる入れ物。決算整理の印は、伝票の中でそろっていなければ断る
type VoucherGroup = { date: string; isClosing: boolean; lines: ImportedLine[] }

function addToGroup(groups: Map<string, VoucherGroup>, key: string, date: string, isClosing: boolean, line: ImportedLine): void {
  const group = groups.get(key)
  if (group === undefined) {
    groups.set(key, { date, isClosing, lines: [line] })
    return
  }
  if (group.isClosing !== isClosing) fail('invalidLine', line.sourceLine, `${line.sourceLine}行目: 同じ伝票の行の決算整理の印が、${group.lines[0].sourceLine}行目と違う`)
  group.lines.push(line)
}

function journalOfGroups(groups: ReadonlyMap<string, VoucherGroup>): ImportedJournal {
  const collected: Collected = { vouchers: [], skipped: [] }
  for (const group of groups.values()) addVoucher(collected, group.lines, group.date, group.isClosing)
  return { ...collected, openings: null }
}

// ---- 弥生会計の形 ----

const YAYOI_FIELD_COUNT = 25

// 識別フラグ
const YAYOI_FLAG = {
  // 伝票以外の仕訳
  plain: '2000',
  // 行が1つの伝票
  single: '2111',
  // 行が2つ以上の伝票の、1行目・間の行・最後の行
  first: '2110',
  middle: '2100',
  last: '2101',
} as const

const YAYOI_FLAGS: ReadonlySet<string> = new Set(Object.values(YAYOI_FLAG))

// 「決算」の項目。空白は通常の仕訳、本決は本決算の仕訳。中決（中間決算）は、アプリに中間決算が無いので断る
const YAYOI_CLOSING = '本決'

// 令和の元年の前の年
const REIWA_BASE_YEAR = 2018

// 取引日付。説明のページにある書き方（20190701・2019/07/01・2019/7/1・R01/07/01・R01/7/1）だけを読む。R は令和
function yayoiDate(field: string, line: number): string {
  const pad = (text: string): string => text.padStart(2, '0')
  let date = ''
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(field)
  const western = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(field)
  const reiwa = /^R(\d{2})\/(\d{1,2})\/(\d{1,2})$/.exec(field)
  if (compact !== null) date = `${compact[1]}-${compact[2]}-${compact[3]}`
  else if (western !== null) date = `${western[1]}-${pad(western[2])}-${pad(western[3])}`
  else if (reiwa !== null && Number(reiwa[1]) >= 1) date = `${REIWA_BASE_YEAR + Number(reiwa[1])}-${pad(reiwa[2])}-${pad(reiwa[3])}`
  if (!isValidDate(date)) fail('invalidLine', line, `${line}行目の取引日付「${field}」が、読める書き方の、実際にある日付でない`)
  return date
}

function yayoiLine(record: CsvRecord): ImportedLine {
  const { fields, line } = record
  // 5〜10項目目が借方、11〜16項目目が貸方（勘定科目・補助科目・部門・税区分・金額・税金額）。17項目目が摘要
  return {
    sourceLine: line,
    debit: sideOf(fields[4], fields[5], fields[8], line, '借方', amountOf),
    credit: sideOf(fields[10], fields[11], fields[14], line, '貸方', amountOf),
    text: fields[16],
  }
}

function* readYayoiSteps(records: readonly CsvRecord[]): ImportSteps<ImportedJournal> {
  const collected: Collected = { vouchers: [], skipped: [] }
  // 開いている（最後の行がまだ無い）伝票。日付と決算は、1行目のものを使う（説明のページの「1行目を反映」）
  let open: { date: string; isClosing: boolean; lines: ImportedLine[] } | null = null
  for (let index = 0; index < records.length; index++) {
    if (index % PROGRESS_INTERVAL === 0) yield { done: index, total: records.length }
    const record = records[index]
    const { line } = record
    requireFieldCount(record, YAYOI_FIELD_COUNT)
    const flag = record.fields[0]
    if (!YAYOI_FLAGS.has(flag)) fail('invalidLine', line, `${line}行目の識別フラグ「${flag}」が、決まった値でない`)
    const closingField = record.fields[2]
    if (closingField !== '' && closingField !== YAYOI_CLOSING) fail('unsupportedClosing', line, `${line}行目の決算「${closingField}」は、取り込めない（空白か本決だけを読む）`)
    const isOneLine = flag === YAYOI_FLAG.plain || flag === YAYOI_FLAG.single
    if (isOneLine || flag === YAYOI_FLAG.first) {
      if (open !== null) fail('invalidLine', line, `${line}行目: ${open.lines[0].sourceLine}行目から始まる伝票が、閉じないまま次の伝票が始まる`)
      const started = { date: yayoiDate(record.fields[3], line), isClosing: closingField === YAYOI_CLOSING, lines: [yayoiLine(record)] }
      if (isOneLine) addVoucher(collected, started.lines, started.date, started.isClosing)
      else open = started
      continue
    }
    if (open === null) fail('invalidLine', line, `${line}行目: 伝票が始まっていないのに、途中か最後の行がある`)
    open.lines.push(yayoiLine(record))
    if (flag === YAYOI_FLAG.last) {
      addVoucher(collected, open.lines, open.date, open.isClosing)
      open = null
    }
  }
  if (open !== null) fail('invalidLine', open.lines[0].sourceLine, `${open.lines[0].sourceLine}行目から始まる伝票が、閉じないまま CSV が終わる`)
  return { ok: true, value: { ...collected, openings: null } }
}

// ---- マネーフォワードの形 ----

const MF_SIDE_COLUMNS = ['勘定科目', '補助科目', '部門', '取引先', '税区分', 'インボイス', '金額(円)', '税額'] as const

// 見出しの行（説明のページの項目の表のとおり。27列）
const MF_HEADER: readonly string[] = [
  '取引No',
  '取引日',
  ...MF_SIDE_COLUMNS.map((name) => `借方${name}`),
  ...MF_SIDE_COLUMNS.map((name) => `貸方${name}`),
  '摘要',
  '仕訳メモ',
  'タグ',
  'MF仕訳タイプ',
  '決算整理仕訳',
  '作成日時',
  '作成者',
  '最終更新日時',
  '最終更新者',
]

const MF_COLUMN = {
  no: MF_HEADER.indexOf('取引No'),
  date: MF_HEADER.indexOf('取引日'),
  debit: MF_HEADER.indexOf('借方勘定科目'),
  credit: MF_HEADER.indexOf('貸方勘定科目'),
  text: MF_HEADER.indexOf('摘要'),
  closing: MF_HEADER.indexOf('決算整理仕訳'),
} as const

// 片側の中での位置（勘定科目から数える）
const MF_SIDE_OFFSET = { subAccount: MF_SIDE_COLUMNS.indexOf('補助科目'), amount: MF_SIDE_COLUMNS.indexOf('金額(円)'), tax: MF_SIDE_COLUMNS.indexOf('税額') } as const

function mfSide(fields: readonly string[], offset: number, line: number, label: string): ImportedEntry | null {
  // 税額が0でも空欄でもない行は、説明のページの形に合わない（金額が税込か決められない）
  const tax = fields[offset + MF_SIDE_OFFSET.tax]
  if (tax !== '' && tax !== '0') fail('taxAmount', line, `${line}行目の${label}の税額「${tax}」が、0でも空欄でもない`)
  return sideOf(fields[offset], fields[offset + MF_SIDE_OFFSET.subAccount], fields[offset + MF_SIDE_OFFSET.amount], line, label, amountOf)
}

function* readMoneyForwardSteps(records: readonly CsvRecord[]): ImportSteps<ImportedJournal> {
  const groups = new Map<string, VoucherGroup>()
  // 1行目は見出し
  for (let index = 1; index < records.length; index++) {
    if (index % PROGRESS_INTERVAL === 0) yield { done: index, total: records.length }
    const record = records[index]
    const { fields, line } = record
    requireFieldCount(record, MF_HEADER.length)
    const no = fields[MF_COLUMN.no]
    if (!/^\d{1,9}$/.test(no)) fail('invalidLine', line, `${line}行目の取引No「${no}」が、9桁以内の数字でない`)
    const dateField = fields[MF_COLUMN.date]
    const date = /^\d{4}\/\d{2}\/\d{2}$/.test(dateField) ? dateField.replaceAll('/', '-') : ''
    if (!isValidDate(date)) fail('invalidLine', line, `${line}行目の取引日「${dateField}」が、yyyy/MM/dd の形の、実際にある日付でない`)
    const imported: ImportedLine = { sourceLine: line, debit: mfSide(fields, MF_COLUMN.debit, line, '借方'), credit: mfSide(fields, MF_COLUMN.credit, line, '貸方'), text: fields[MF_COLUMN.text] }
    addToGroup(groups, `${no}\u0000${date}`, date, fields[MF_COLUMN.closing] !== '', imported)
  }
  return { ok: true, value: journalOfGroups(groups) }
}

// ---- 列を選んで読む CSV ----

// 日付の形（yyyy/MM/dd・yyyy-MM-dd（月と日は1桁でもよい）・yyyyMMdd）の欄を、yyyy-MM-dd に直す。実際にある日付かは見ない。形が違えば null
function dateShapeOf(field: string): string | null {
  const separated = /^(\d{4})([/-])(\d{1,2})\2(\d{1,2})$/.exec(field)
  if (separated !== null) return `${separated[1]}-${separated[3].padStart(2, '0')}-${separated[4].padStart(2, '0')}`
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(field)
  return compact === null ? null : `${compact[1]}-${compact[2]}-${compact[3]}`
}

// 日付。日付の形で、実際にある日付だけを読む。読めなければ null
function genericDate(field: string): string | null {
  const date = dateShapeOf(field)
  return date !== null && isValidDate(date) ? date : null
}

const COMMA_AMOUNT = /^\d{1,3}(,\d{3})+$/

// 金額。半角の数字と、3桁ごとのカンマだけを読む
function genericAmount(field: string, line: number, label: string): number {
  return amountOf(COMMA_AMOUNT.test(field) ? field.replaceAll(',', '') : field, line, label)
}

// 見出しの行が無い CSV か（使う人が選ぶ前の、初めの値）。1行目に、日付の形の欄か、金額の形（数字だけ・3桁ごとのカンマ）の欄があれば、見出しの行は無いものとする
function isHeaderless(first: CsvRecord): boolean {
  return first.fields.some((field) => dateShapeOf(field) !== null || DIGITS_ONLY.test(field) || COMMA_AMOUNT.test(field))
}

// 分けた行（1行以上）を、列の名前と、読む行に分ける。hasHeader は、1行目が見出しの行か
export function csvTableOf(records: readonly CsvRecord[], hasHeader: boolean): CsvTable {
  const [first] = records
  return {
    columnNames: first.fields.map((name, index) => (hasHeader && name !== '' ? name : `${index + 1}列目`)),
    rows: hasHeader ? records.slice(1) : [...records],
  }
}

// 決算整理の印の列で、印が無いことを表す値（小文字にして比べる）
const NO_CLOSING_MARKS: ReadonlySet<string> = new Set(['', '0', 'false', 'no', 'いいえ'])

// 列の名前から分かる項目（見本の列の名前と、弥生会計・マネーフォワードの見出しにある名前と、このアプリの仕訳日記帳の CSV の見出し）
const COLUMN_NAMES: Readonly<Record<CsvColumnKey, readonly string[]>> = {
  voucherNo: ['伝票No.', '伝票No', '伝票番号', '取引No', '番号'],
  date: ['取引日', '取引日付', '日付'],
  debitAccount: ['借方勘定科目', '借方科目'],
  debitSubAccount: ['借方補助科目'],
  debitAmount: ['借方金額', '借方金額(円)'],
  creditAccount: ['貸方勘定科目', '貸方科目'],
  creditSubAccount: ['貸方補助科目'],
  creditAmount: ['貸方金額', '貸方金額(円)'],
  text: ['摘要'],
  closing: ['決算整理仕訳', '決算整理'],
}

// 列の名前から分かる項目を、初めから選んでおく。分からない項目は、選ばない（null）
export function initialCsvColumns(table: CsvTable): CsvColumns {
  const columnOf = (key: CsvColumnKey): number | null => {
    const index = table.columnNames.findIndex((name) => COLUMN_NAMES[key].includes(name))
    return index < 0 ? null : index
  }
  return Object.fromEntries(CSV_COLUMN_KEYS.map((key) => [key, columnOf(key)])) as CsvColumns
}

// 読める所まで列が決まっているか
export function hasRequiredCsvColumns(columns: CsvColumns): boolean {
  return CSV_COLUMN_KEYS.every((key) => !isRequiredCsvColumn(key) || columns[key] !== null)
}

// 区切りごとに進み具合を返しながら、選んだ列で仕訳を読む。
// 伝票番号の列を選んでいれば、伝票番号と日付が同じ行を1つの伝票にまとめる。選んでいない・伝票番号が空の行は、1行を1つの伝票にする。
// 決算整理の印の列に、印（0・FALSE など、印が無いことを表す値のほかの文字）のある行は、決算整理の伝票にする。
// 印は、伝票の1行目だけにあってもよい（このアプリの仕訳日記帳の CSV の形）
export function* readCsvColumnsSteps(table: CsvTable, columns: CsvColumns): ImportSteps<ImportedJournal> {
  if (!hasRequiredCsvColumns(columns)) return rejectImport('unknownFormat', '日付・勘定科目・金額の列が、決まっていない')
  for (const key of CSV_COLUMN_KEYS) {
    const index = columns[key]
    if (index !== null && (!Number.isInteger(index) || index < 0 || index >= table.columnNames.length)) return rejectImport('unknownFormat', `選んだ列（${index}）が、CSV の列に無い`)
  }
  const valueOf = (record: CsvRecord, key: CsvColumnKey): string => {
    const index = columns[key]
    return index === null ? '' : record.fields[index]
  }
  const groups = new Map<string, VoucherGroup>()
  try {
    for (let index = 0; index < table.rows.length; index++) {
      if (index % PROGRESS_INTERVAL === 0) yield { done: index, total: table.rows.length }
      const record = table.rows[index]
      const { line } = record
      requireFieldCount(record, table.columnNames.length)
      const dateField = valueOf(record, 'date')
      const date = genericDate(dateField)
      if (date === null) fail('invalidLine', line, `${line}行目の日付「${dateField}」が、読める書き方の、実際にある日付でない`)
      const imported: ImportedLine = {
        sourceLine: line,
        debit: sideOf(valueOf(record, 'debitAccount'), valueOf(record, 'debitSubAccount'), valueOf(record, 'debitAmount'), line, '借方', genericAmount),
        credit: sideOf(valueOf(record, 'creditAccount'), valueOf(record, 'creditSubAccount'), valueOf(record, 'creditAmount'), line, '貸方', genericAmount),
        text: valueOf(record, 'text'),
      }
      const no = valueOf(record, 'voucherNo')
      // 伝票番号の無い行は、ほかの行とまとめない（行番号は、行ごとに違う）
      const key = no === '' ? `\u0000${line}` : `${no}\u0000${date}`
      const mark = valueOf(record, 'closing')
      const isClosing = mark === '' ? (groups.get(key)?.isClosing ?? false) : !NO_CLOSING_MARKS.has(mark.toLowerCase())
      addToGroup(groups, key, date, isClosing, imported)
    }
    return { ok: true, value: journalOfGroups(groups) }
  } catch (error) {
    if (error instanceof CsvFailure) return rejectImport(error.kind, error.message, error.line)
    throw error
  }
}

export function readCsvColumns(table: CsvTable, columns: CsvColumns): ImportReadResult<ImportedJournal> {
  return runToEnd(readCsvColumnsSteps(table, columns))
}

// ---- 入口 ----

// 区切りごとに進み具合を返しながら、仕訳の CSV を読む。弥生会計・マネーフォワードの形は仕訳まで読み、どちらでもなければ、行と欄に分けた行を全部返す
export function* readJournalCsvSteps(bytes: Uint8Array): ImportSteps<JournalCsvFile> {
  if (bytes.length > MAX_IMPORT_BYTES) return rejectImport('tooLarge', `ファイルの大きさが、上限（${MAX_IMPORT_BYTES}バイト）を超える`)
  const text = decode(bytes)
  if (text === null) return rejectImport('invalidEncoding', 'UTF-8 としても Shift_JIS としても読めないバイト列がある')
  const split = yield* splitCsvSteps(text)
  if (!split.ok) return split
  const records = split.value
  if (records.length === 0) return rejectImport('unknownFormat', 'CSV に行が無い')
  const [first] = records
  try {
    if (first.fields.length === YAYOI_FIELD_COUNT && YAYOI_FLAGS.has(first.fields[0])) {
      const read = yield* readYayoiSteps(records)
      return read.ok ? { ok: true, value: { format: 'yayoi', journal: read.value } } : read
    }
    if (first.fields.length === MF_HEADER.length && first.fields.every((name, index) => name === MF_HEADER[index])) {
      const read = yield* readMoneyForwardSteps(records)
      return read.ok ? { ok: true, value: { format: 'moneyforward', journal: read.value } } : read
    }
    for (const record of records) requireFieldCount(record, first.fields.length)
    return { ok: true, value: { format: 'csv', records, hasHeader: !isHeaderless(first) } }
  } catch (error) {
    if (error instanceof CsvFailure) return rejectImport(error.kind, error.message, error.line)
    throw error
  }
}

export function readJournalCsv(bytes: Uint8Array): ImportReadResult<JournalCsvFile> {
  return runToEnd(readJournalCsvSteps(bytes))
}
