import { describe, expect, it } from 'vitest'
import { withBom } from '@core/io'

// CSV の先頭の BOM（U+FEFF）。Excel で文字化けしないように、書き出す中身の先頭に1つだけ付ける。
const BOM = '\uFEFF'

describe('withBom', () => {
  it('先頭に BOM を1つ付け、残りは変えない', () => {
    expect(withBom('番号,日付\r\n1,2027/01/20\r\n')).toBe(`${BOM}番号,日付\r\n1,2027/01/20\r\n`)
  })

  it('既に BOM があれば、増やさない', () => {
    expect(withBom(`${BOM}番号,日付\r\n`)).toBe(`${BOM}番号,日付\r\n`)
  })
})
