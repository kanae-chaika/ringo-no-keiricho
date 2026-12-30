import { describe, expect, it } from 'vitest'
import { nextCashbookField } from '@core/input'
import type { CashbookField, CounterpartForTab } from '@core/input'

// 出納帳の入力の行で、tab・shift + tab がどの欄へ進むか（要件定義.md 4章「科目・補助科目・摘要の選び方」「キーの動き」）。
// 行の外へ出るときは null。

const EXPENSE_WITH_SUB: CounterpartForTab = { side: 'debit', hasSubAccounts: true }
const EXPENSE_WITHOUT_SUB: CounterpartForTab = { side: 'debit', hasSubAccounts: false }
const SALES_WITH_SUB: CounterpartForTab = { side: 'credit', hasSubAccounts: true }
const SALES_WITHOUT_SUB: CounterpartForTab = { side: 'credit', hasSubAccounts: false }

// 日付から tab を押し続けて、行の外へ出るまでに止まる欄
function forwardStops(counterpart: CounterpartForTab): CashbookField[] {
  const stops: CashbookField[] = ['date']
  for (let next = nextCashbookField('date', 'forward', counterpart, false); next !== null; next = nextCashbookField(next, 'forward', counterpart, false)) {
    stops.push(next)
    if (stops.length > 10) throw new Error(`行の外へ出ない: ${stops.join(' → ')}`)
  }
  return stops
}

describe('tab で進む', () => {
  it('日付の次は相手科目', () => {
    expect(nextCashbookField('date', 'forward', null, false)).toBe('counterpart')
  })

  it('補助科目のある科目では、相手科目の次に補助科目に止まる', () => {
    expect(nextCashbookField('counterpart', 'forward', EXPENSE_WITH_SUB, false)).toBe('subAccount')
    expect(nextCashbookField('subAccount', 'forward', EXPENSE_WITH_SUB, false)).toBe('text')
  })

  it('補助科目のない科目では、補助科目を通りすぎて摘要に止まる', () => {
    expect(nextCashbookField('counterpart', 'forward', EXPENSE_WITHOUT_SUB, false)).toBe('text')
  })

  it('相手科目が借方の科目（経費など）なら、摘要の次は支出で、支出の次は行の外', () => {
    expect(nextCashbookField('text', 'forward', EXPENSE_WITHOUT_SUB, false)).toBe('expense')
    expect(nextCashbookField('expense', 'forward', EXPENSE_WITHOUT_SUB, false)).toBeNull()
  })

  it('相手科目が貸方の科目（売上など）なら、摘要の次は収入で、収入の次は行の外', () => {
    expect(nextCashbookField('text', 'forward', SALES_WITHOUT_SUB, false)).toBe('income')
    expect(nextCashbookField('income', 'forward', SALES_WITHOUT_SUB, false)).toBeNull()
  })

  it('金額は片方にだけ止まる（借方の科目では収入に、貸方の科目では支出に止まらない）', () => {
    expect(forwardStops(EXPENSE_WITH_SUB)).toEqual(['date', 'counterpart', 'subAccount', 'text', 'expense'])
    expect(forwardStops(EXPENSE_WITHOUT_SUB)).toEqual(['date', 'counterpart', 'text', 'expense'])
    expect(forwardStops(SALES_WITH_SUB)).toEqual(['date', 'counterpart', 'subAccount', 'text', 'income'])
    expect(forwardStops(SALES_WITHOUT_SUB)).toEqual(['date', 'counterpart', 'text', 'income'])
  })
})

describe('shift + tab で戻る', () => {
  it('補助科目のない科目でも、摘要から戻るときは補助科目を通る', () => {
    expect(nextCashbookField('text', 'backward', EXPENSE_WITHOUT_SUB, false)).toBe('subAccount')
    expect(nextCashbookField('subAccount', 'backward', EXPENSE_WITHOUT_SUB, false)).toBe('counterpart')
  })

  it('補助科目のある科目でも、補助科目を通る', () => {
    expect(nextCashbookField('text', 'backward', SALES_WITH_SUB, false)).toBe('subAccount')
  })

  it('金額から摘要へ、相手科目から日付へ戻り、日付の前は行の外', () => {
    expect(nextCashbookField('expense', 'backward', EXPENSE_WITHOUT_SUB, false)).toBe('text')
    expect(nextCashbookField('income', 'backward', SALES_WITHOUT_SUB, false)).toBe('text')
    expect(nextCashbookField('counterpart', 'backward', EXPENSE_WITHOUT_SUB, false)).toBe('date')
    expect(nextCashbookField('date', 'backward', EXPENSE_WITHOUT_SUB, false)).toBeNull()
  })
})
