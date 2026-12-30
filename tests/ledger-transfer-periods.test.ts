import { describe, expect, it } from 'vitest'
import {
  buildAccountLedger,
  buildCashbook,
  buildCashbookInputRows,
  buildJournal,
  buildTransferVoucher,
  buildTrialBalance,
  calculateBalances,
  commitYearChange,
} from '@core/ledger'
import type { Period, TransferVoucherInput } from '@core/ledger'
import type { YearFile } from '@core/model'
import { accountByName, createInputYear, editAccount, shownTabOf, subAccount, tabOf } from './fixtures/inputBook'
import { blankSide, closingInput, line, side, voucherInput } from './fixtures/transferInput'

// 振替伝票が、期間ごとの5つの計算（残高・元帳・試算表・仕訳日記帳・出納帳）と、口座のタブの出納帳にどう出るか
// （保存形式.md 4.3「12月の取引とは分けて集計する」、要件定義.md 4章「期間」・5.1）。

const TIME = '2026-12-31T10:00:00+09:00'

// 入力から作った振替伝票を、番号と記帳日を付けて年度に入れる
function enterVouchers(year: YearFile, inputs: TransferVoucherInput[]): YearFile {
  const vouchers = inputs.map((input, index) =>
    buildTransferVoucher(year, input, {
      id: `v_aaaaaaaaaaa${index + 1}`,
      no: null,
      enteredAt: null,
      createdAt: TIME,
      updatedAt: TIME,
      kind: 'transfer',
      origin: null,
    }),
  )
  return commitYearChange(year, { ...year, vouchers }, { at: TIME, by: 'd_aaaaaaaaaaaa', cause: 'input', voucherEditUnit: 'voucher', newBatchId: () => 'h_aaaaaaaaaaaa' })
}

describe('12月の取引と決算整理', () => {
  // 現金の開始残高 10,000。消耗品費 / 現金 を、11月に 1,000、12月31日に 2,000、決算整理で 300（日付の欄は 5/3 のまま）
  function createYear(): YearFile {
    const year = editAccount(createInputYear(), '現金', (account) => ({ ...account, opening: 10000 }))
    const supplies = accountByName(year, '消耗品費').id
    const cash = accountByName(year, '現金').id
    const linesOf = (amount: string, text: string) => [line(side(supplies, amount), side(cash, amount), text)]
    return enterVouchers(year, [
      voucherInput('11/30', linesOf('1000', '11月')),
      voucherInput('12/31', linesOf('2000', '12月')),
      closingInput('5/3', linesOf('300', '決算整理')),
    ])
  }

  const year = createYear()
  const supplies = accountByName(year, '消耗品費').id
  const cash = accountByName(year, '現金').id

  // supplies は消耗品費、cash は現金の、期間の開始残高・合計（消耗品費は借方、現金は貸方）・終了残高
  type Expected = { texts: string[]; amounts: number[]; supplies: [number, number, number]; cash: [number, number, number] }

  describe.each<[string, Period, Expected]>([
    ['5月', { type: 'month', month: 5 }, { texts: [], amounts: [], supplies: [0, 0, 0], cash: [10000, 0, 10000] }],
    ['12月', { type: 'month', month: 12 }, { texts: ['12月'], amounts: [2000], supplies: [1000, 2000, 3000], cash: [9000, 2000, 7000] }],
    ['決算整理', { type: 'closing' }, { texts: ['決算整理'], amounts: [300], supplies: [3000, 300, 3300], cash: [7000, 300, 6700] }],
    [
      '全期間',
      { type: 'all' },
      { texts: ['11月', '12月', '決算整理'], amounts: [1000, 2000, 300], supplies: [0, 3300, 3300], cash: [10000, 3300, 6700] },
    ],
  ])('%s', (_label, period, expected) => {
    const suppliesBalance = { opening: expected.supplies[0], debitTotal: expected.supplies[1], creditTotal: 0, ending: expected.supplies[2] }
    const cashBalance = { opening: expected.cash[0], debitTotal: 0, creditTotal: expected.cash[1], ending: expected.cash[2] }

    it('残高', () => {
      const balances = calculateBalances(year, period)

      expect(balances.find((item) => item.accountId === supplies)?.balance).toEqual(suppliesBalance)
      expect(balances.find((item) => item.accountId === cash)?.balance).toEqual(cashBalance)
    })

    it('元帳', () => {
      const rows = buildAccountLedger(year, { accountId: supplies, subAccountId: null, period })

      expect(rows[0]).toEqual({ type: 'opening', balance: expected.supplies[0] })
      expect(rows.flatMap((row) => (row.type === 'entry' ? [row.debit] : []))).toEqual(expected.amounts)
      expect(rows.at(-1)).toEqual({ type: 'total', debitTotal: expected.supplies[1], creditTotal: 0, balance: expected.supplies[2] })
    })

    it('試算表', () => {
      const { balanceSheet, incomeStatement } = buildTrialBalance(year, { period, isInactiveHidden: false })
      const amountsOf = (rows: typeof balanceSheet, accountId: string) =>
        rows.flatMap((row) => (row.type === 'account' && row.accountId === accountId ? [row.amounts] : []))

      expect(amountsOf(incomeStatement, supplies)).toEqual([expect.objectContaining(suppliesBalance)])
      expect(amountsOf(balanceSheet, cash)).toEqual([expect.objectContaining(cashBalance)])
    })

    it('仕訳日記帳', () => {
      const journal = buildJournal(year, { period, accountId: null, order: 'date' })

      expect(journal.rows.map((row) => row.text)).toEqual(expected.texts)
      expect(journal.debitTotal).toBe(expected.supplies[1])
    })

    it('出納帳', () => {
      const { accountId, subAccountId } = tabOf(year, '現金')
      const book = buildCashbook(year, { accountId, subAccountId, period })

      expect(book.opening).toBe(expected.cash[0])
      expect(book.rows.map((row) => row.expense)).toEqual(expected.amounts)
      expect(book.rows.at(-1)?.balance ?? book.opening).toBe(expected.cash[2])
    })
  })
})

describe('口座の科目を使った振替伝票', () => {
  // 普通預金の開始残高 100,000（A銀行 70,000・B銀行 0・補助科目なし 30,000）
  function createYear(): YearFile {
    const year = editAccount(createInputYear(), '普通預金', (account) => ({
      ...account,
      opening: 100000,
      subAccounts: [{ ...subAccount('s_aaaaaaaaaaa1', 'A銀行', 'AGINKOU'), opening: 70000 }, subAccount('s_aaaaaaaaaaa2', 'B銀行', 'BGINKOU')].map((sub) => ({ ...sub, visible: false })),
    }))
    const idOf = (name: string) => accountByName(year, name).id
    // 補助科目なしの行は、補助科目を表示していない間だけ入れられる。入れたあとで表示する
    const entered = enterVouchers(year, [
      voucherInput('1/31', [
        line(side(idOf('通信費'), '8000'), side(idOf('普通預金'), '20000', 's_aaaaaaaaaaa1'), 'A銀行の分'),
        line(side(idOf('水道光熱費'), '12000'), blankSide(), '電気'),
        line(side(idOf('消耗品費'), '500'), side(idOf('普通預金'), '500'), '補助科目なしの分'),
      ]),
    ])
    return editAccount(entered, '普通預金', (account) => ({ ...account, subAccounts: account.subAccounts.map((sub) => ({ ...sub, visible: true })) }))
  }

  // 「（補助科目なし）」のタブは出さない（Issue 旧#89）。補助科目なしの行は、A銀行のタブに出ない
  it.each([['A銀行', 70000, { text: 'A銀行の分', expense: 20000, balance: 50000 }]])('「%s」のタブに、そのタブの行だけが残高とともに出る', (tabName, opening, row) => {
    const year = createYear()

    const book = buildCashbookInputRows(year, shownTabOf(year, '普通預金', tabName), { type: 'month', month: 1 })

    expect(book.opening).toBe(opening)
    expect(book.rows).toEqual([expect.objectContaining({ kind: 'transfer', isDraft: false, no: 1, income: null, ...row })])
  })

  it('使っていない補助科目の出納帳には出ない', () => {
    const year = createYear()

    const book = buildCashbook(year, { accountId: accountByName(year, '普通預金').id, subAccountId: 's_aaaaaaaaaaa2', period: { type: 'all' } })

    expect(book).toEqual({ opening: 0, rows: [] })
  })
})
