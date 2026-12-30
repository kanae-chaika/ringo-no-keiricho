import { describe, expect, it } from 'vitest'
import { csvTableOf, MAX_TEXT_LINES, readJournalCsv } from '@core/io'
import type { CsvRecord, CsvTable } from '@core/io'
import { utf8Bytes } from './fixtures/journalCsv'

// 仕訳の CSV を、行と欄に分ける（旧#60、保存形式.md 4.3 の origin.line）。
// 形の分からない CSV（列を選んで読むもの）は、分けた行をそのまま返す。行番号は、ファイルを開いたときの行（見出しの行を含めて1から）。
//   引用符で囲んだ欄の中のカンマ・改行は、欄の中身。中の「""」は「"」1つ
//   行の終わりは CRLF・LF・CR のどれでもよい（CRLF は1つの終わり）。最後の行の終わりは、あってもなくても同じ
//   引用符が閉じない・閉じたあとに文字が続く・引用符で囲まない欄の途中に「"」がある・途中に空の行がある CSV は、読めた所までを返さずに、行番号を付けて断る

// 形の分からない CSV の、分けた行と、見出しの行があるかの初めの値
function csvOf(text: string): { records: CsvRecord[]; hasHeader: boolean } {
  const result = readJournalCsv(utf8Bytes(text))
  if (!result.ok) throw new Error(`断られた: ${result.rejection.message}`)
  if (result.value.format !== 'csv') throw new Error(`列を選んで読む CSV と見分けなかった: ${result.value.format}`)
  return { records: result.value.records, hasHeader: result.value.hasHeader }
}

// 見出しの行があるかを、初めの値のままにしたときの表
function tableOf(text: string): CsvTable {
  const { records, hasHeader } = csvOf(text)
  return csvTableOf(records, hasHeader)
}

function rejectedLine(text: string): number | null {
  const result = readJournalCsv(utf8Bytes(text))
  if (result.ok) throw new Error('断るはずの CSV を読んだ')
  expect(result).not.toHaveProperty('value')
  return result.rejection.line
}

describe('引用符の中のカンマと改行', () => {
  it('引用符の中のカンマと改行は欄の中身になり、行番号はファイルの行で数える', () => {
    const table = tableOf('取引日,摘要\n2025/01/08,"文房具,ペン\nノート"\n2025/01/09,"彼は ""はい"" と言った"\n')

    expect(table.columnNames).toEqual(['取引日', '摘要'])
    expect(table.rows).toEqual([
      { line: 2, fields: ['2025/01/08', '文房具,ペン\nノート'] },
      { line: 4, fields: ['2025/01/09', '彼は "はい" と言った'] },
    ])
  })

  it('引用符の中の CRLF も、行の終わり1つとして数える', () => {
    const table = tableOf('取引日,摘要\r\n2025/01/08,"1行目\r\n2行目\r\n3行目"\r\n2025/01/09,次\r\n')

    expect(table.rows.map((row) => row.line)).toEqual([2, 5])
    expect(table.rows[0].fields[1]).toBe('1行目\r\n2行目\r\n3行目')
  })
})

describe('行の終わり', () => {
  it.each([
    ['CRLF', '\r\n'],
    ['LF', '\n'],
    ['CR', '\r'],
  ])('%s で区切った CSV は、同じ行と行番号になる', (_, lineEnd) => {
    const table = tableOf(['取引日,摘要', '2025/01/08,文房具', '2025/01/09,電話'].join(lineEnd) + lineEnd)

    expect(table.rows).toEqual([
      { line: 2, fields: ['2025/01/08', '文房具'] },
      { line: 3, fields: ['2025/01/09', '電話'] },
    ])
  })

  it('最後の行の終わりが無くても、ある場合と同じになる', () => {
    expect(tableOf('取引日,摘要\r\n2025/01/08,文房具')).toEqual(tableOf('取引日,摘要\r\n2025/01/08,文房具\r\n'))
  })

  it('欄の前後の空白は除かず、先頭の式の記号もそのまま残す', () => {
    const table = tableOf('取引日,摘要\r\n2025/01/08, 文房具 \r\n2025/01/09,=SUM(A1)\r\n')

    expect(table.rows.map((row) => row.fields[1])).toEqual([' 文房具 ', '=SUM(A1)'])
  })
})

describe('見出しの行', () => {
  it('1行目に日付として読める欄があれば見出しの行は無いものとし、列の名前は「1列目」「2列目」…、データは1行目から', () => {
    const table = tableOf('2025/01/08,消耗品費,1280\r\n2025/01/09,通信費,8000\r\n')

    expect(table.columnNames).toEqual(['1列目', '2列目', '3列目'])
    expect(table.rows.map((row) => row.line)).toEqual([1, 2])
  })

  it('1行目の日付が実際に無い日付で、金額がカンマ付きでも、見出しの行として外さない', () => {
    const table = tableOf('2025/02/30,消耗品費,"1,280",現金,"1,280",文房具\r\n2025/01/09,通信費,8000,現金,8000,電話\r\n')

    expect(table.columnNames).toEqual(['1列目', '2列目', '3列目', '4列目', '5列目', '6列目'])
    expect(table.rows.map((row) => row.line)).toEqual([1, 2])
  })

  it('1行目に日付の形の欄も金額の形の欄も無ければ見出しの行とし、列の名前は1行目の名前、データは2行目から', () => {
    const table = tableOf('日,借,借の額,貸,貸の額,摘要\r\n2025/01/09,通信費,8000,現金,8000,電話\r\n')

    expect(table.columnNames).toEqual(['日', '借', '借の額', '貸', '貸の額', '摘要'])
    expect(table.rows.map((row) => row.line)).toEqual([2])
  })

  it('初めの値が「見出しの行がある」でも、分けた行には1行目が残り、「ない」にすると1行目から読む行になる', () => {
    const { records, hasHeader } = csvOf(',消耗品費,-100,現金,-100,文房具\r\n2025/01/09,通信費,8000,現金,8000,電話\r\n')
    expect(hasHeader).toBe(true)

    const table = csvTableOf(records, false)

    expect(table.columnNames).toEqual(['1列目', '2列目', '3列目', '4列目', '5列目', '6列目'])
    expect(table.rows).toEqual([
      { line: 1, fields: ['', '消耗品費', '-100', '現金', '-100', '文房具'] },
      { line: 2, fields: ['2025/01/09', '通信費', '8000', '現金', '8000', '電話'] },
    ])
  })
})

describe('行の数の上限', () => {
  // 1行目の引用符の中に改行を並べる。次の行が無いので、行の数は引用符の中だけで増える
  const quotedLines = (lineCount: number) => readJournalCsv(utf8Bytes(`a,"${'\n'.repeat(lineCount - 1)}"`))

  it('最後の行の引用符の中で、行の数が上限ちょうどになる CSV は読める', () => {
    expect(quotedLines(MAX_TEXT_LINES).ok).toBe(true)
  })

  it('最後の行の引用符の中で、行の数が上限を超える CSV は断る', () => {
    const result = quotedLines(MAX_TEXT_LINES + 1)

    if (result.ok) throw new Error('断るはずの CSV を読んだ')
    expect(result.rejection.kind).toBe('tooLarge')
  })
})

describe('分けられない CSV を断る', () => {
  it('引用符が閉じないまま終わる CSV は、引用符の始まる行の番号を付けて断る', () => {
    expect(rejectedLine('取引日,摘要\r\n2025/01/08,"文房具\r\n')).toBe(2)
  })

  it('閉じた引用符のあとに文字が続く CSV は、その行の番号を付けて断る', () => {
    expect(rejectedLine('取引日,摘要\r\n2025/01/08,"文房具"ペン\r\n')).toBe(2)
  })

  it('引用符で囲まない欄の途中に「"」がある CSV は、その行の番号を付けて断る', () => {
    expect(rejectedLine('取引日,摘要\r\n2025/01/08,文房"具\r\n')).toBe(2)
  })

  it('途中に空の行がある CSV は、その行の番号を付けて断る', () => {
    expect(rejectedLine('取引日,摘要\r\n2025/01/08,文房具\r\n\r\n2025/01/09,電話\r\n')).toBe(3)
  })
})
