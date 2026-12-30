import { describe, expect, it } from 'vitest'
import { buildAccountLedger, buildCashbook, calculateBalances, listCashbookTabCandidates, listCashbookTabs, summarizeCashbook } from '@core/ledger'
import type { AccountLedgerRow, CashbookTab, Period } from '@core/ledger'
import type { Voucher, YearFile } from '@core/model'
import { ACCOUNT, SUB_ACCOUNT } from './fixtures/sampleBook'
import { createDraftVoucher, createLedgerYear } from './fixtures/ledgerBook'

// order「4. 出納帳の表示」、要件定義.md 5.1。
// 期待値は tests/fixtures/ledgerBook.ts の伝票から手で計算したもの（年度は2024年）。
// 現金: 開始残高 50,000。2/10 no11 支出 1,000、2/29 no2 支出 3,300（配列では no2 が先）。
// 普通預金 / A銀行: 開始残高 800,000。1/20 no1 支出 5,500、2/29 no2 支出 70,000、4/30 no5 支出 1,320。
// 普通預金 / B銀行: 開始残高 450,000。5/10 no6 収入 110,000、12/31 no12 収入 20,000。

const ALL: Period = { type: 'all' }
const month = (value: number): Period => ({ type: 'month', month: value })

const CASH = { accountId: ACCOUNT.cash, subAccountId: null }
const BANK_A = { accountId: ACCOUNT.ordinaryDeposit, subAccountId: SUB_ACCOUNT.bankA }
const BANK_B = { accountId: ACCOUNT.ordinaryDeposit, subAccountId: SUB_ACCOUNT.bankB }

// 小口現金（初めの科目の2番目。区分は cash）
const PETTY_CASH_ID = 'k_002'

function editAccount(year: YearFile, accountId: string, edit: (account: YearFile['accounts'][number]) => YearFile['accounts'][number]): YearFile {
  return { ...year, accounts: year.accounts.map((account) => (account.id === accountId ? edit(account) : account)) }
}

function tabNames(year: YearFile): string[] {
  return listCashbookTabCandidates(year).map((tab) => (tab.subAccountName === null ? tab.accountName : `${tab.accountName} / ${tab.subAccountName}`))
}

function entriesOf(rows: AccountLedgerRow[]): Extract<AccountLedgerRow, { type: 'entry' }>[] {
  return rows.flatMap((row) => (row.type === 'entry' ? [row] : []))
}

// 現金の確定した出納帳の伝票（支出）
function cashExpenseVoucher(id: string, no: number, date: string, amount: number): Voucher {
  return {
    id,
    no,
    date,
    closing: false,
    kind: 'cashbook',
    draft: false,
    origin: null,
    lines: [
      {
        debit: { accountId: ACCOUNT.supplies, accountName: '消耗品費', subAccountId: null, subAccountName: null, amount },
        credit: { accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount },
        text: '見本の封筒',
      },
    ],
    createdAt: '2024-12-01T10:00:00+09:00',
    enteredAt: '2024-12-01T10:00:00+09:00',
    businessPercent: null,
    updatedAt: '2024-12-01T10:00:00+09:00',
  }
}

describe('出納帳のタブの候補', () => {
  it('区分が cash の科目だけを年度の科目の順に出し、表示が真の補助科目がある科目は補助科目ごとに1つにする', () => {
    const year = createLedgerYear()

    expect(tabNames(year)).toEqual(['現金', '小口現金', '当座預金', '普通預金 / A銀行', '普通預金 / B銀行', '定期積立', '定期預金', 'その他の預金'])
  })

  it('タブは、科目と補助科目の ID と名前を持つ（補助科目のないタブは null）', () => {
    const tabs = listCashbookTabCandidates(createLedgerYear())

    expect(tabs[0]).toEqual({ accountId: ACCOUNT.cash, subAccountId: null, accountName: '現金', subAccountName: null })
    expect(tabs[3]).toEqual({ accountId: ACCOUNT.ordinaryDeposit, subAccountId: SUB_ACCOUNT.bankA, accountName: '普通預金', subAccountName: 'A銀行' })
  })

  it('表示が偽の科目は出さない', () => {
    const year = editAccount(createLedgerYear(), PETTY_CASH_ID,(account) => ({ ...account, visible: false }))

    const names = tabNames(year)

    expect(names).not.toContain('小口現金')
    expect(names).toHaveLength(7)
  })

  it('表示が偽の科目は、表示が真の補助科目があっても出さない', () => {
    const year = editAccount(createLedgerYear(), ACCOUNT.ordinaryDeposit, (account) => ({ ...account, visible: false }))

    expect(listCashbookTabCandidates(year).filter((tab) => tab.accountId === ACCOUNT.ordinaryDeposit)).toEqual([])
  })

  it('表示が偽の補助科目は出さず、残りの補助科目のタブだけにする', () => {
    const year = editAccount(createLedgerYear(), ACCOUNT.ordinaryDeposit, (account) => ({
      ...account,
      subAccounts: account.subAccounts.map((sub) => (sub.id === SUB_ACCOUNT.bankA ? { ...sub, visible: false } : sub)),
    }))

    expect(listCashbookTabCandidates(year).filter((tab) => tab.accountId === ACCOUNT.ordinaryDeposit)).toEqual([
      { accountId: ACCOUNT.ordinaryDeposit, subAccountId: SUB_ACCOUNT.bankB, accountName: '普通預金', subAccountName: 'B銀行' },
    ])
  })

  it('補助科目がすべて表示が偽の科目は、科目で1つのタブにする', () => {
    const year = editAccount(createLedgerYear(), ACCOUNT.ordinaryDeposit, (account) => ({
      ...account,
      subAccounts: account.subAccounts.map((sub) => ({ ...sub, visible: false })),
    }))

    expect(listCashbookTabCandidates(year).filter((tab) => tab.accountId === ACCOUNT.ordinaryDeposit)).toEqual([
      { accountId: ACCOUNT.ordinaryDeposit, subAccountId: null, accountName: '普通預金', subAccountName: null },
    ])
  })

  it('区分が cash ではない科目は、表示が真で補助科目があっても出さない', () => {
    const tabs = listCashbookTabCandidates(createLedgerYear())

    // 未払金（Aカード）・通信費（電話）は補助科目を持つが、区分が cash ではない
    expect(tabs.map((tab) => tab.accountId)).not.toContain(ACCOUNT.unpaid)
    expect(tabs.map((tab) => tab.accountId)).not.toContain(ACCOUNT.communication)
  })

  it('並びは年度の科目の順で、その中は補助科目の順', () => {
    const base = createLedgerYear()
    const deposit = base.accounts.find((account) => account.id === ACCOUNT.ordinaryDeposit)!
    const reordered: YearFile = {
      ...base,
      accounts: [
        { ...deposit, subAccounts: [...deposit.subAccounts].reverse() },
        ...base.accounts.filter((account) => account.id !== ACCOUNT.ordinaryDeposit),
      ],
    }

    expect(tabNames(reordered).slice(0, 4)).toEqual(['普通預金 / B銀行', '普通預金 / A銀行', '現金', '小口現金'])
  })
})

describe('出納帳の行と残高', () => {
  it('現金の行を日付順に出し、残高は開始残高から足し引きしたものになる（配列の順ではない）', () => {
    const book = buildCashbook(createLedgerYear(), { period: ALL, ...CASH })

    expect(book.opening).toBe(50000)
    expect(book.rows.map((row) => ({ no: row.no, date: row.date, income: row.income, expense: row.expense, balance: row.balance }))).toEqual([
      { no: 11, date: '2024-02-10', income: null, expense: 1000, balance: 49000 },
      { no: 2, date: '2024-02-29', income: null, expense: 3300, balance: 45700 },
    ])
  })

  it('同じ日付の行は no の順に並ぶ', () => {
    const base = createLedgerYear()
    const year: YearFile = { ...base, vouchers: [cashExpenseVoucher('v_aaaaaaaaaaa1', 13, '2024-02-10', 500), ...base.vouchers] }

    const book = buildCashbook(year, { period: ALL, ...CASH })

    expect(book.rows.map((row) => [row.no, row.balance])).toEqual([
      [11, 49000],
      [13, 48500],
      [2, 45200],
    ])
  })

  it('借方の記入は収入、貸方の記入は支出になる（補助科目のタブ）', () => {
    const income = buildCashbook(createLedgerYear(), { period: ALL, ...BANK_B })
    const expense = buildCashbook(createLedgerYear(), { period: ALL, ...BANK_A })

    expect(income.opening).toBe(450000)
    expect(income.rows.map((row) => [row.no, row.income, row.expense, row.balance])).toEqual([
      [6, 110000, null, 560000],
      [12, 20000, null, 580000],
    ])
    expect(expense.opening).toBe(800000)
    expect(expense.rows.map((row) => [row.no, row.income, row.expense, row.balance])).toEqual([
      [1, null, 5500, 794500],
      [2, null, 70000, 724500],
      [5, null, 1320, 723180],
    ])
  })

  it('行は、伝票の ID・相手科目の名前・補助科目の名前・摘要を持つ。相手の科目が2つ以上ある伝票は「諸口」', () => {
    const rows = buildCashbook(createLedgerYear(), { period: ALL, ...BANK_A }).rows

    expect(rows[0]).toMatchObject({ voucherId: 'v_4k8m2x6c1v9n', counterpartName: '通信費', subAccountName: '電話', text: '1月分' })
    expect(rows[1]).toMatchObject({ voucherId: 'v_7m3x9c2v5n1k', counterpartName: '諸口', subAccountName: null, text: '家賃' })
    expect(rows[2]).toMatchObject({ voucherId: 'v_5x1c9v3n7m2k', counterpartName: '未払金', subAccountName: 'Aカード', text: 'Aカード' })
  })

  it('ほかの kind の伝票で入った行も出し、行は伝票の kind を持つ', () => {
    const cash = buildCashbook(createLedgerYear(), { period: ALL, ...CASH }).rows
    const bankB = buildCashbook(createLedgerYear(), { period: ALL, ...BANK_B }).rows

    expect(cash.map((row) => [row.no, row.kind])).toEqual([
      [11, 'cashbook'],
      [2, 'transfer'],
    ])
    expect(bankB.map((row) => [row.no, row.kind])).toEqual([
      [6, 'import'],
      [12, 'cashbook'],
    ])
  })

  it('月の期間では、その月の行だけを出し、開始残高は前の月までの残高になる', () => {
    const book = buildCashbook(createLedgerYear(), { period: month(2), ...BANK_A })

    expect(book.opening).toBe(794500)
    expect(book.rows.map((row) => [row.no, row.balance])).toEqual([[2, 724500]])
  })

  it('行のない月は、開始残高だけになる', () => {
    const book = buildCashbook(createLedgerYear(), { period: month(3), ...CASH })

    expect(book).toEqual({ opening: 45700, rows: [] })
  })

  it.each([
    ['現金・全期間', CASH, ALL],
    ['A銀行・全期間', BANK_A, ALL],
    ['B銀行・全期間', BANK_B, ALL],
    ['A銀行・2月', BANK_A, month(2)],
    ['B銀行・12月', BANK_B, month(12)],
  ])('%s: 各行の残高は開始残高からの足し引きで、core/ledger の残高・元帳と一致する', (_label, target, period) => {
    const year = createLedgerYear()

    const book = buildCashbook(year, { period, ...target })

    let running = book.opening
    const expectedBalances = book.rows.map((row) => {
      running += (row.income ?? 0) - (row.expense ?? 0)
      return running
    })
    expect(book.rows.map((row) => row.balance)).toEqual(expectedBalances)

    const account = calculateBalances(year, period).find((item) => item.accountId === target.accountId)!
    const balance = target.subAccountId === null ? account.balance : account.subAccounts.find((sub) => sub.subAccountId === target.subAccountId)!.balance
    expect(book.opening).toBe(balance.opening)
    expect(running).toBe(balance.ending)

    // 出納帳の科目は借方の科目なので、元帳の借方が収入、貸方が支出
    const ledger = entriesOf(buildAccountLedger(year, { period, ...target }))
    expect(book.rows.map((row) => [row.voucherId, row.income, row.expense, row.balance])).toEqual(
      ledger.map((row) => [row.voucherId, row.debit, row.credit, row.balance]),
    )
  })

  it('入力途中の伝票は、行にも残高にも入らない', () => {
    const base = createLedgerYear()
    // 現金の貸方 900、A銀行の借方 7,000 を持つ入力途中の伝票
    const withDraft: YearFile = { ...base, vouchers: [...base.vouchers, createDraftVoucher('v_aaaaaaaaaaa2', 14, '2024-02-20', false), createDraftVoucher('v_aaaaaaaaaaa3', 15, null, false)] }

    expect(buildCashbook(withDraft, { period: ALL, ...CASH })).toEqual(buildCashbook(base, { period: ALL, ...CASH }))
    expect(buildCashbook(withDraft, { period: ALL, ...BANK_A })).toEqual(buildCashbook(base, { period: ALL, ...BANK_A }))
    expect(buildCashbook(withDraft, { period: ALL, ...CASH }).rows.map((row) => row.no)).toEqual([11, 2])
  })
})

describe('出納帳の見出しの数値', () => {
  const tabOf = (year: YearFile, target: { accountId: string; subAccountId: string | null }) =>
    listCashbookTabCandidates(year).find((tab) => tab.accountId === target.accountId && tab.subAccountId === target.subAccountId)!

  it('月の期間では、残高はその月の終わりの残高、収入と支出はその月の合計', () => {
    const year = createLedgerYear()

    expect(summarizeCashbook(year, tabOf(year, BANK_B), month(5), '2024-08-01')).toEqual({ balance: 560000, month: 5, income: 110000, expense: 0 })
    expect(summarizeCashbook(year, tabOf(year, CASH), month(2), '2024-08-01')).toEqual({ balance: 45700, month: 2, income: 0, expense: 4300 })
  })

  it('全期間で今日が年度の中なら、残高は全期間の残高、収入と支出は今日の月の合計', () => {
    const year = createLedgerYear()

    expect(summarizeCashbook(year, tabOf(year, BANK_A), ALL, '2024-02-15')).toEqual({ balance: 723180, month: 2, income: 0, expense: 70000 })
  })

  it('全期間で今日が年度より後なら12月、前なら1月の合計', () => {
    const year = createLedgerYear()

    expect(summarizeCashbook(year, tabOf(year, BANK_B), ALL, '2025-03-01')).toEqual({ balance: 580000, month: 12, income: 20000, expense: 0 })
    expect(summarizeCashbook(year, tabOf(year, BANK_A), ALL, '2023-06-01')).toEqual({ balance: 723180, month: 1, income: 0, expense: 5500 })
  })

  it('残高と月の合計は、core/ledger の残高の計算と一致する', () => {
    const year = createLedgerYear()
    const deposit = (period: Period) =>
      calculateBalances(year, period)
        .find((item) => item.accountId === ACCOUNT.ordinaryDeposit)!
        .subAccounts.find((sub) => sub.subAccountId === SUB_ACCOUNT.bankA)!.balance

    const summary = summarizeCashbook(year, tabOf(year, BANK_A), ALL, '2024-04-10')

    expect(summary).toEqual({ balance: deposit(ALL).ending, month: 4, income: deposit(month(4)).debitTotal, expense: deposit(month(4)).creditTotal })
  })

  it('入力途中の伝票は、見出しの数値に入らない', () => {
    const base = createLedgerYear()
    const withDraft: YearFile = { ...base, vouchers: [...base.vouchers, createDraftVoucher('v_aaaaaaaaaaa2', 14, '2024-02-20', false), createDraftVoucher('v_aaaaaaaaaaa3', 15, null, false)] }

    expect(summarizeCashbook(withDraft, tabOf(withDraft, BANK_A), ALL, '2024-02-15')).toEqual(
      summarizeCashbook(base, tabOf(base, BANK_A), ALL, '2024-02-15'),
    )
    expect(summarizeCashbook(withDraft, tabOf(withDraft, CASH), month(2), '2024-02-15')).toEqual({ balance: 45700, month: 2, income: 0, expense: 4300 })
  })
})

// 普通預金の開始残高 1,000,000 のうち A銀行が 800,000 で、残りの 200,000 は補助科目に分けていない。
// createLedgerYear の伝票（no9 は補助科目なしの収入 33,000）に、補助科目なしから A銀行への振替（no13）を足す。
// 補助科目を付けていない分のタブは出さない（Issue 旧#89）。補助科目のタブは、その補助科目の分だけで計算する。
describe('補助科目に分けていない分がある口座の、補助科目のタブの行と残高', () => {
  function createSplitYear(depositOpening: number): YearFile {
    const base = editAccount(createLedgerYear(), ACCOUNT.ordinaryDeposit, (account) => ({
      ...account,
      opening: depositOpening,
      subAccounts: account.subAccounts.map((sub) => ({ ...sub, opening: sub.id === SUB_ACCOUNT.bankA ? 800000 : 0 })),
    }))
    const transfer: Voucher = {
      ...cashExpenseVoucher('v_aaaaaaaaaab1', 13, '2024-03-05', 10000),
      lines: [
        {
          debit: { accountId: ACCOUNT.ordinaryDeposit, accountName: '普通預金', subAccountId: SUB_ACCOUNT.bankA, subAccountName: 'A銀行', amount: 10000 },
          credit: { accountId: ACCOUNT.ordinaryDeposit, accountName: '普通預金', subAccountId: null, subAccountName: null, amount: 10000 },
          text: '見本の振替',
        },
      ],
    }
    return { ...base, vouchers: [...base.vouchers, transfer] }
  }

  function tabByName(year: YearFile, subAccountName: string): CashbookTab {
    const tab = listCashbookTabs(year, []).find((item) => item.accountName === '普通預金' && item.subAccountName === subAccountName)
    if (tab === undefined) throw new Error(`普通預金 / ${subAccountName} のタブがない`)
    return tab
  }

  function bookOf(year: YearFile, tab: CashbookTab, period: Period) {
    return buildCashbook(year, { period, accountId: tab.accountId, subAccountId: tab.subAccountId })
  }

  it('A銀行のタブは A銀行の開始残高 800,000 から始まり、A銀行の行だけで残高を計算する', () => {
    const year = createSplitYear(1000000)

    const bankA = bookOf(year, tabByName(year, 'A銀行'), ALL)

    expect(bankA.opening).toBe(800000)
    expect(bankA.rows.map((row) => [row.no, row.income, row.expense, row.balance])).toEqual([
      [1, null, 5500, 794500],
      [2, null, 70000, 724500],
      [13, 10000, null, 734500],
      [5, null, 1320, 733180],
    ])
  })

  it('補助科目を付けていない分との振替は、A銀行のタブでは、相手が補助科目なしの普通預金になる', () => {
    const year = createSplitYear(1000000)

    expect(bookOf(year, tabByName(year, 'A銀行'), ALL).rows.find((row) => row.no === 13)).toMatchObject({ counterpartName: '普通預金', subAccountName: null })
  })
})
