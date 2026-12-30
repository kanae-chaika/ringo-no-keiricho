// 取り込む CSV の文字を、行と欄に分ける（Issue 旧#60、保存形式.md 4.3 の origin.line）。書き出しの CSV（csv.ts）とは別の向き。
// 区切りはカンマ。行の終わりは CRLF・LF・CR のどれでもよい（CRLF は1つの終わり）。最後の行の終わりは、あってもなくても同じ。
// 「"」で囲んだ欄の中のカンマ・改行は、欄の中身。中の「""」は「"」1つ。欄の前後の空白は除かない。
// 行番号は、ファイルを開いたときの行（1から）。欄の中の改行も1行と数えるので、次の行の番号がファイルの行と合う。
// 分けられない CSV（引用符が閉じない・閉じた引用符のあとに文字が続く・囲まない欄の途中に「"」がある・途中に空の行がある）は、
// 読めた所までを返さずに、行番号を付けて断る。
import { MAX_TEXT_LINES, rejectImport } from './importResult'
import type { ImportSteps } from './importResult'

// CSV の1行（欄の中の改行で、ファイルでは2行以上にまたがることがある）。line は、始まりの行番号
export type CsvRecord = { line: number; fields: string[] }

const COMMA = 0x2c
const QUOTE = 0x22
const CR = 0x0d
const LF = 0x0a

// 進み具合を返す間隔（行の数）
const PROGRESS_INTERVAL = 1000

// 文字の中の、行の終わりの数（CRLF は1つ）
function countLineEnds(text: string): number {
  let count = 0
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    if (code === LF) count += 1
    else if (code === CR) {
      count += 1
      if (text.charCodeAt(index + 1) === LF) index += 1
    }
  }
  return count
}

function rejectTooManyLines() {
  return rejectImport('tooLarge', `行の数が、上限（${MAX_TEXT_LINES}行）を超える`)
}

// 区切りごとに進み具合を返しながら、行と欄に分ける
export function* splitCsvSteps(text: string): ImportSteps<CsvRecord[]> {
  const records: CsvRecord[] = []
  const length = text.length
  let position = 0
  let line = 1
  while (position < length) {
    const recordLine = line
    const first = text.charCodeAt(position)
    if (first === CR || first === LF) return rejectImport('invalidLine', `${recordLine}行目が空`, recordLine)
    if (recordLine > MAX_TEXT_LINES) return rejectTooManyLines()
    const fields: string[] = []
    for (;;) {
      if (text.charCodeAt(position) === QUOTE) {
        const quoteLine = line
        let value = ''
        let cursor = position + 1
        for (;;) {
          const close = text.indexOf('"', cursor)
          if (close < 0) return rejectImport('invalidLine', `${quoteLine}行目で始まる引用符が、閉じないまま終わる`, quoteLine)
          const chunk = text.slice(cursor, close)
          line += countLineEnds(chunk)
          // 最後の行は、次の行の始まりが無い。引用符の中で増えた分は、ここで見る
          if (line > MAX_TEXT_LINES) return rejectTooManyLines()
          value += chunk
          if (text.charCodeAt(close + 1) !== QUOTE) {
            position = close + 1
            break
          }
          value += '"'
          cursor = close + 2
        }
        if (position < length) {
          const next = text.charCodeAt(position)
          if (next !== COMMA && next !== CR && next !== LF) return rejectImport('invalidLine', `${line}行目の、閉じた引用符のあとに文字が続く`, line)
        }
        fields.push(value)
      } else {
        let end = position
        for (; end < length; end++) {
          const code = text.charCodeAt(end)
          if (code === COMMA || code === CR || code === LF) break
          if (code === QUOTE) return rejectImport('invalidLine', `${line}行目の、引用符で囲まない欄の途中に「"」がある`, line)
        }
        fields.push(text.slice(position, end))
        position = end
      }
      if (position >= length) break
      if (text.charCodeAt(position) === COMMA) {
        position += 1
        continue
      }
      position += text.charCodeAt(position) === CR && text.charCodeAt(position + 1) === LF ? 2 : 1
      line += 1
      break
    }
    records.push({ line: recordLine, fields })
    if (records.length % PROGRESS_INTERVAL === 0) yield { done: position, total: length }
  }
  return { ok: true, value: records }
}
