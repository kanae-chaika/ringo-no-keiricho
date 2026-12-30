import { describe, expect, it } from 'vitest'
import type { YearFile } from '@core/model'
import { journalPaper, ledgerPaper } from '../../src/components/printPaper'
import type { Paper } from '../../src/components/printPaper'
import { ACCOUNT, createSampleYear } from '../fixtures/sampleBook'

// 紙の金額の列の幅（要件定義.md 5.9「印刷・PDF」）。金額は折り返さず省略もしないので、長い金額が入る幅に広げる。
const widthOf = (paper: Paper, label: string): number => {
  const column = paper.columns?.find((item) => item.label === label)
  if (column === undefined) throw new Error(`「${label}」の列が無い`)
  return Number.parseFloat(column.width)
}

// 帳簿に入った伝票の金額を、全部 amount にした年度
function yearWithAmount(amount: number): YearFile {
  const year = createSampleYear()
  for (const voucher of year.vouchers) {
    for (const line of voucher.lines) {
      if (line.debit !== null) line.debit.amount = amount
      if (line.credit !== null) line.credit.amount = amount
    }
  }
  return year
}

const journalOf = (year: YearFile): Paper => journalPaper(year, { period: { type: 'all' }, accountId: null, order: 'date' })
const ledgerOf = (year: YearFile): Paper => ledgerPaper(year, { period: { type: 'all' }, accountId: ACCOUNT.cash })

describe('紙の金額の列の幅', () => {
  it('ふつうの金額では、見本の幅（借方・貸方は20mm、残高は22mm）のまま', () => {
    expect(widthOf(journalOf(yearWithAmount(1000)), '借方金額')).toBe(20)
    expect(widthOf(journalOf(yearWithAmount(1000)), '貸方金額')).toBe(20)
    expect(widthOf(ledgerOf(yearWithAmount(1000)), '借方')).toBe(20)
    expect(widthOf(ledgerOf(yearWithAmount(1000)), '残高')).toBe(22)
  })

  // 太字の「1,234,567,890」は約21.8mm（WebKit で測った幅）。左右の余白2mm を足した幅が要る
  it('10桁の金額があれば、文字と左右の余白が入る幅に広げる', () => {
    const year = yearWithAmount(1_234_567_890)

    expect(widthOf(journalOf(year), '借方金額')).toBeGreaterThanOrEqual(23.8)
    expect(widthOf(journalOf(year), '貸方金額')).toBeGreaterThanOrEqual(23.8)
    expect(widthOf(ledgerOf(year), '借方')).toBeGreaterThanOrEqual(23.8)
    expect(widthOf(ledgerOf(year), '残高')).toBeGreaterThanOrEqual(23.8)
  })
})
