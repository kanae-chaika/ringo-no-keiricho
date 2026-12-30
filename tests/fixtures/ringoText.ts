// 架空の書き出しテキスト（RingoKeiriTien の仕訳日記帳の書き出し）を、テストの中で組み立てる。
// 1行は24項目。文字コードは Shift_JIS、行の終わりは CR。
import { encodeShiftJis } from './shiftJis'

export type TextSeparator = ',' | '\t'

// 片側。無い側は null（名前は ""、金額は空で書く）
export type TextSide = { account: string; amount: number | string; sub?: string; division?: string }

export type TextLine = {
  // 1000 は出納帳、1111 は行が1つの振替伝票、1110・1100・1101 は行が2つ以上の振替伝票の最初・途中・最後
  flag: '1000' | '1111' | '1110' | '1100' | '1101'
  // YYYYMMDD。決算整理は 00000000
  date: string
  debit: TextSide | null
  credit: TextSide | null
  text: string
}

const EMPTY_NAME = '""'

// 取引タイプより後ろの、空の項目の数
const TRAILING_FIELDS = 9

function sideFields(side: TextSide | null): string[] {
  if (side === null) return [EMPTY_NAME, EMPTY_NAME, EMPTY_NAME, EMPTY_NAME, '']
  return [side.account, side.sub ?? EMPTY_NAME, side.division ?? EMPTY_NAME, 'unknown', String(side.amount)]
}

export function textLine(line: TextLine, separator: TextSeparator = ','): string {
  const type = line.flag === '1000' ? '0' : '3'
  const fields = [line.flag, '', line.date, ...sideFields(line.debit), ...sideFields(line.credit), `"${line.text}"`, type, ...Array.from({ length: TRAILING_FIELDS }, () => '')]
  return fields.join(separator)
}

// 行をつないで、Shift_JIS のバイト列にする
export function ringoTextBytes(lines: readonly string[]): Uint8Array {
  return encodeShiftJis(lines.map((line) => `${line}\r`).join(''))
}
