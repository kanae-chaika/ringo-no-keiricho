import { describe, expect, it } from 'vitest'
import { buildGeneralLedger, buildTrialBalance } from '@core/ledger'
import type { Period, TrialBalanceRow } from '@core/ledger'
import type { YearFile } from '@core/model'
import { createSampleYear } from './fixtures/sampleBook'
import { createTrialBalanceYear } from './fixtures/trialBalanceBook'

// 合計残高試算表の勘定科目の行の4列が、同じ期間の総勘定元帳と一致すること（Issue 旧#50 の AC2、order「確認」）。
// 元帳の前期繰越の行の残高 = 開始残高、「合計」の行 = 借方合計・貸方合計、期間の終わりの残高 = 終了残高。
// 損益計算書の勘定科目も、年度の開始からの累計で比べる（試算表と元帳は、どちらも calculateBalances の値）。

type AccountRow = Extract<TrialBalanceRow, { type: 'account' }>

const PERIODS: Period[] = [
  { type: 'all' },
  { type: 'month', month: 1 },
  { type: 'month', month: 2 },
  { type: 'month', month: 12 },
  { type: 'closing' },
]

const BOOKS: [string, () => YearFile][] = [
  ['試算表の見本の帳簿', createTrialBalanceYear],
  ['見本の帳簿', createSampleYear],
]

function accountRows(year: YearFile, period: Period): AccountRow[] {
  // 隠さないので、全部の勘定科目（表示を外したものを除く）の行が出る
  const trialBalance = buildTrialBalance(year, { period, isInactiveHidden: false })
  return [...trialBalance.balanceSheet, ...trialBalance.incomeStatement].filter((row): row is AccountRow => row.type === 'account')
}

function ledgerColumns(year: YearFile, period: Period, accountId: string) {
  const ledger = buildGeneralLedger(year, period, accountId)
  const opening = ledger.rows.filter((row) => row.type === 'opening')
  const total = ledger.rows.filter((row) => row.type === 'summary' && row.text === '合計')
  if (opening.length !== 1) throw new Error(`${accountId} の元帳の前期繰越の行が${opening.length}個ある（1個のはず）`)
  if (total.length !== 1) throw new Error(`${accountId} の元帳の「合計」の行が${total.length}個ある（1個のはず）`)
  const [openingRow] = opening as Extract<(typeof ledger.rows)[number], { type: 'opening' }>[]
  const [totalRow] = total as Extract<(typeof ledger.rows)[number], { type: 'summary' }>[]
  return { opening: openingRow.balance, debitTotal: totalRow.debitTotal, creditTotal: totalRow.creditTotal, ending: ledger.ending }
}

describe('勘定科目の行と総勘定元帳の一致', () => {
  for (const [bookName, createYear] of BOOKS) {
    for (const period of PERIODS) {
      it(`${bookName}・${JSON.stringify(period)}: 全部の勘定科目の行で、開始残高・借方合計・貸方合計・終了残高が元帳と同じ`, () => {
        const year = createYear()
        const rows = accountRows(year, period)
        expect(rows.length).toBe(year.accounts.filter((account) => account.visible).length)
        for (const row of rows) {
          const { opening, debitTotal, creditTotal, ending } = row.amounts
          expect({ accountId: row.accountId, opening, debitTotal, creditTotal, ending }).toEqual({
            accountId: row.accountId,
            ...ledgerColumns(year, period, row.accountId),
          })
        }
      })
    }
  }

  it('見本の帳簿で、期間によって値の変わる勘定科目がある（比べた値が、どの期間でも同じ0だけではない）', () => {
    const year = createTrialBalanceYear()
    const endings = PERIODS.map((period) => accountRows(year, period).map((row) => row.amounts.debitTotal + row.amounts.creditTotal))
    expect(new Set(endings.map((values) => values.join(','))).size).toBe(PERIODS.length)
  })
})
