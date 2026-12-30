// 架空の仕訳の CSV（ほかの会計ソフトの形、旧#60）を、テストの中で組み立てる。実際に書き出した CSV は使わない。
// 形は、各ソフトの取り込みの説明のページで確かめたもの（URL は各テストのコメント）。ページに無い所（見出しの行の有無・文字コード・引用符）は推定。
import { encodeShiftJis } from './shiftJis'

// 欄を CSV の1行にする。カンマ・引用符・改行を含む欄だけ引用符で囲み、中の引用符は2つ重ねる
export function csvLine(fields: readonly string[]): string {
  return fields.map((field) => (/[",\r\n]/.test(field) ? `"${field.replaceAll('"', '""')}"` : field)).join(',')
}

// 行をつなぐ。最後の行のあとにも区切りを付ける
export function csvText(rows: readonly (readonly string[])[], lineEnd = '\r\n'): string {
  return rows.map((row) => `${csvLine(row)}${lineEnd}`).join('')
}

const BOM = [0xef, 0xbb, 0xbf]

export function utf8Bytes(text: string, hasBom = false): Uint8Array {
  const body = new TextEncoder().encode(text)
  return hasBom ? Uint8Array.from([...BOM, ...body]) : body
}

export function shiftJisBytes(text: string): Uint8Array {
  return encodeShiftJis(text)
}

// ---- 弥生会計の形（25項目。https://support.yayoi-kk.co.jp/subcontents.html?page_id=18545 ）----
// 1: 識別フラグ、2: 伝票No.、3: 決算、4: 取引日付、5〜10: 借方（勘定科目・補助科目・部門・税区分・金額・税金額）、
// 11〜16: 貸方（同じ並び）、17: 摘要、18: 番号、19: 期日、20: タイプ、21: 生成元、22: 仕訳メモ、23: 付箋1、24: 付箋2、25: 調整。
// 見出しの行は無いものとする（推定。ページに記載が無い）

export type YayoiSide = { account: string; amount: string; sub?: string; division?: string; tax?: string }

export type YayoiRow = {
  // 2000（伝票以外の仕訳）、2111（1行の伝票）、2110（複数行の1行目）、2100（間の行）、2101（最終行）
  flag: string
  date: string
  debit: YayoiSide | null
  credit: YayoiSide | null
  text?: string
  no?: string
  // 空白（通常）、中決（中間決算）、本決（本決算）
  closing?: string
}

// 片側が無い行は、勘定科目が空白、金額が 0（ページの「勘定科目を空白、金額を0」）
function yayoiSide(side: YayoiSide | null): string[] {
  if (side === null) return ['', '', '', '', '0', '0']
  return [side.account, side.sub ?? '', side.division ?? '', side.tax ?? '対象外', side.amount, '0']
}

export function yayoiFields(row: YayoiRow): string[] {
  return [row.flag, row.no ?? '', row.closing ?? '', row.date, ...yayoiSide(row.debit), ...yayoiSide(row.credit), row.text ?? '', '', '', '0', '', '', '0', '0', 'no']
}

// 行が1つの伝票
export function yayoiSingle(date: string, debit: string, credit: string, amount: number, text = ''): YayoiRow {
  return { flag: '2111', date, debit: { account: debit, amount: String(amount) }, credit: { account: credit, amount: String(amount) }, text }
}

export function yayoiCsv(rows: readonly YayoiRow[], lineEnd = '\r\n'): string {
  return csvText(rows.map(yayoiFields), lineEnd)
}

// ---- マネーフォワードの形（27列。https://biz.moneyforward.com/support/tax-return/guide/import-books/ib01.html ）----
// 1行目は見出し。取引日は yyyy/MM/dd。取引No と取引日が同じ行が1つの伝票（複合仕訳）。決算整理仕訳は、文字があれば決算整理。
// 見出しの字面は、ページの項目の表（A列〜AA列）のとおり（取引No に「.」は無く、金額(円) のかっこは半角）。文字コード・引用符はページに記載が無い（推定）。
const MF_SIDE_COLUMNS = ['勘定科目', '補助科目', '部門', '取引先', '税区分', 'インボイス', '金額(円)', '税額'] as const

export const MF_HEADER: readonly string[] = [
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

export type MfSide = { account: string; amount: string; sub?: string; division?: string; partner?: string; tax?: string; taxAmount?: string }

export type MfRow = {
  no: string
  date: string
  debit: MfSide | null
  credit: MfSide | null
  text?: string
  // 決算整理仕訳の列。空なら決算整理でない
  closing?: string
}

// 片側が無い行は、勘定科目・金額が空欄
function mfSide(side: MfSide | null): string[] {
  if (side === null) return ['', '', '', '', '', '', '', '']
  return [side.account, side.sub ?? '', side.division ?? '', side.partner ?? '', side.tax ?? '対象外', '', side.amount, side.taxAmount ?? '0']
}

export function mfFields(row: MfRow): string[] {
  return [row.no, row.date, ...mfSide(row.debit), ...mfSide(row.credit), row.text ?? '', '', '', '', row.closing ?? '', '2026/01/05 10:00', '架空 太郎', '2026/01/05 10:00', '架空 太郎']
}

export function mfSingle(no: string, date: string, debit: string, credit: string, amount: number, text = ''): MfRow {
  return { no, date, debit: { account: debit, amount: String(amount) }, credit: { account: credit, amount: String(amount) }, text }
}

export function mfCsv(rows: readonly MfRow[], lineEnd = '\r\n'): string {
  return csvText([MF_HEADER, ...rows.map(mfFields)], lineEnd)
}
