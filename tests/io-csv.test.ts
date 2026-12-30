import { describe, expect, it } from 'vitest'
import { buildCsv } from '@core/io'

// 2次元の値から CSV の文字列を作る。行の区切りと BOM の有無は、呼び出し側が決める。
const LF = { lineBreak: '\n', hasBom: false } as const
const CRLF = { lineBreak: '\r\n', hasBom: false } as const

describe('値の囲み', () => {
  it('カンマ・二重引用符・改行を含む値を二重引用符で囲み、中の二重引用符は2つ重ねる', () => {
    expect(buildCsv([['架空,"商店"', '1行目\r\n2行目']], LF)).toBe('"架空,""商店""","1行目\r\n2行目"\n')
  })

  it.each([
    ['カンマ', 'あ,い', '"あ,い"'],
    ['二重引用符', 'あ"い', '"あ""い"'],
    ['CR', 'あ\rい', '"あ\rい"'],
    ['LF', 'あ\nい', '"あ\nい"'],
    ['CRLF', 'あ\r\nい', '"あ\r\nい"'],
  ])('%sだけを含む値も囲み、値の中の改行は行の区切りに合わせて変えない', (_label, value, expected) => {
    expect(buildCsv([[value]], LF)).toBe(`${expected}\n`)
    expect(buildCsv([[value]], CRLF)).toBe(`${expected}\r\n`)
  })

  it('区切りを含まない文字と数は囲まず、数にカンマを入れない', () => {
    expect(buildCsv([['架空の商店', 1234567]], LF)).toBe('架空の商店,1234567\n')
  })

  it('空の文字は空の欄に、0と負の数はそのままの数字にする', () => {
    expect(buildCsv([['', 0, -1280, '']], LF)).toBe(',0,-1280,\n')
  })
})

describe('行の区切りと BOM', () => {
  const ROWS = [
    ['日付', '金額'],
    ['2026-01-20', 5500],
  ]

  it.each([
    ['LF、BOM なし', { lineBreak: '\n', hasBom: false }, '日付,金額\n2026-01-20,5500\n'],
    ['CRLF、BOM なし', { lineBreak: '\r\n', hasBom: false }, '日付,金額\r\n2026-01-20,5500\r\n'],
    ['LF、BOM あり', { lineBreak: '\n', hasBom: true }, '\uFEFF日付,金額\n2026-01-20,5500\n'],
    ['CRLF、BOM あり', { lineBreak: '\r\n', hasBom: true }, '\uFEFF日付,金額\r\n2026-01-20,5500\r\n'],
  ] as const)('%sを、指定のとおりに出す', (_label, format, expected) => {
    expect(buildCsv(ROWS, format)).toBe(expected)
  })
})
