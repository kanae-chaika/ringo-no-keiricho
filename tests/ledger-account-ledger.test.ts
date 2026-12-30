import { describe, expect, it } from 'vitest'
import { buildAccountLedger, calculateBalances, countVouchersByAccount } from '@core/ledger'
import type { AccountLedgerRow, Period, VoucherPeriod } from '@core/ledger'
import type { Voucher, VoucherLine, VoucherEntry, YearFile } from '@core/model'
import { ACCOUNT, SUB_ACCOUNT } from './fixtures/sampleBook'
import { createDraftVoucher, createLedgerYear } from './fixtures/ledgerBook'

// order「4. 元帳の行」、要件定義.md 5.6（元帳）、保存形式.md 4.3（諸口、決算整理は12月と分けて集計）。
// 期待値は tests/fixtures/ledgerBook.ts の伝票から手で計算したもの。
// 「相手」は、同じ伝票の中で、絞った科目の記入と反対の側にある記入の科目（計画の確認事項1の暫定の決め方）。

const ALL: Period = { type: 'all' }
// 合計の行の区分にも使うので、全期間を含まない VoucherPeriod にする。
const CLOSING: VoucherPeriod = { type: 'closing' }
const month = (value: number): VoucherPeriod => ({ type: 'month', month: value })

const VOUCHER_ID = {
  no1: 'v_4k8m2x6c1v9n',
  no2: 'v_7m3x9c2v5n1k',
  no5: 'v_5x1c9v3n7m2k',
  no6: 'v_1k6m3x8c4v2n',
  no7: 'v_6v2n8m4x1c7k',
  no9: 'v_8c2v6n1m4x9k',
  no12: 'v_6m1x4c8v2n5k',
} as const

function ledgerOf(year: YearFile, period: Period, accountId: string, subAccountId: string | null): AccountLedgerRow[] {
  return buildAccountLedger(year, { period, accountId, subAccountId })
}

function entriesOf(rows: AccountLedgerRow[]): Extract<AccountLedgerRow, { type: 'entry' }>[] {
  return rows.flatMap((row) => (row.type === 'entry' ? [row] : []))
}

function counterpart(accountId: string | null, accountName: string, subAccountId: string | null, subAccountName: string | null) {
  return { accountId, accountName, subAccountId, subAccountName }
}

const MULTIPLE = counterpart(null, '諸口', null, null)

// base の subAccountName は、絞った科目の側の記入の補助科目の名前（相手の補助科目ではない）。isClosing は伝票が決算整理か。
function entry(
  base: { voucherId: string; kind: Voucher['kind']; no: number; date: string; isClosing: boolean; subAccountName: string | null; text: string },
  cp: ReturnType<typeof counterpart>,
  debit: number | null,
  credit: number | null,
  balance: number,
): AccountLedgerRow {
  return { type: 'entry', ...base, counterpart: cp, debit, credit, balance }
}

function deposit(subAccountId: string, subAccountName: string, amount: number): VoucherEntry {
  return { accountId: ACCOUNT.ordinaryDeposit, accountName: '普通預金', subAccountId, subAccountName, amount }
}

// テストの中だけで足す、確定した振替伝票（決算整理ではない）。
function createTransferVoucher(id: string, no: number, date: string, lines: VoucherLine<VoucherEntry>[]): Voucher {
  return {
    id,
    no,
    date,
    closing: false,
    kind: 'transfer',
    draft: false,
    origin: null,
    lines,
    createdAt: '2024-12-01T10:00:00+09:00',
    enteredAt: '2024-12-01T10:00:00+09:00',
    businessPercent: null,
    updatedAt: '2024-12-01T10:00:00+09:00',
  }
}

// 普通預金の全期間の元帳（手で計算したもの）。
// 年度の開始残高 1,300,000。普通預金は借方の科目なので、借方で増え、貸方で減る。
const ORDINARY_DEPOSIT_ALL: AccountLedgerRow[] = [
  { type: 'opening', balance: 1300000 },
  entry(
    { voucherId: VOUCHER_ID.no1, kind: 'cashbook', no: 1, date: '2024-01-20', isClosing: false, subAccountName: 'A銀行', text: '1月分' },
    counterpart(ACCOUNT.communication, '通信費', SUB_ACCOUNT.phone, '電話'),
    null,
    5500,
    1294500,
  ),
  entry(
    { voucherId: VOUCHER_ID.no9, kind: 'cashbook', no: 9, date: '2024-01-25', isClosing: false, subAccountName: null, text: '見本の入金' },
    counterpart(ACCOUNT.sales, '売上高', null, null),
    33000,
    null,
    1327500,
  ),
  { type: 'subtotal', period: month(1), debitTotal: 33000, creditTotal: 5500, balance: 1327500 },
  entry(
    { voucherId: VOUCHER_ID.no2, kind: 'transfer', no: 2, date: '2024-02-29', isClosing: false, subAccountName: 'A銀行', text: '家賃' },
    MULTIPLE,
    null,
    70000,
    1257500,
  ),
  { type: 'subtotal', period: month(2), debitTotal: 0, creditTotal: 70000, balance: 1257500 },
  entry(
    { voucherId: VOUCHER_ID.no5, kind: 'cardPayment', no: 5, date: '2024-04-30', isClosing: false, subAccountName: 'A銀行', text: 'Aカード' },
    counterpart(ACCOUNT.unpaid, '未払金', SUB_ACCOUNT.cardA, 'Aカード'),
    null,
    1320,
    1256180,
  ),
  { type: 'subtotal', period: month(4), debitTotal: 0, creditTotal: 1320, balance: 1256180 },
  entry(
    { voucherId: VOUCHER_ID.no6, kind: 'import', no: 6, date: '2024-05-10', isClosing: false, subAccountName: 'B銀行', text: '見本商店' },
    counterpart(ACCOUNT.sales, '売上高', null, null),
    110000,
    null,
    1366180,
  ),
  { type: 'subtotal', period: month(5), debitTotal: 110000, creditTotal: 0, balance: 1366180 },
  entry(
    { voucherId: VOUCHER_ID.no12, kind: 'cashbook', no: 12, date: '2024-12-31', isClosing: false, subAccountName: 'B銀行', text: '見本の年末の売上' },
    counterpart(ACCOUNT.sales, '売上高', null, null),
    20000,
    null,
    1386180,
  ),
  { type: 'subtotal', period: month(12), debitTotal: 20000, creditTotal: 0, balance: 1386180 },
  { type: 'total', debitTotal: 163000, creditTotal: 76820, balance: 1386180 },
]

describe('総勘定元帳の行', () => {
  it('期首の行・記入の行・月ごとの合計の行・全体の合計の行を、日付順に出す', () => {
    const year = createLedgerYear()
    expect(ledgerOf(year, ALL, ACCOUNT.ordinaryDeposit, null)).toEqual(ORDINARY_DEPOSIT_ALL)
  })

  it('記入の行は日付順（同じ日付は no の順）で、決算整理は最後', () => {
    const year = createLedgerYear()
    const entries = entriesOf(ledgerOf(year, ALL, ACCOUNT.sales, null))
    // 売上高: no9（1/25）、no11（2/10）、no6（5/10）、no12（12/31）
    expect(entries.map((row) => row.no)).toEqual([9, 11, 6, 12])
    const rentEntries = entriesOf(ledgerOf(year, ALL, ACCOUNT.rent, null))
    expect(rentEntries.map((row) => row.no)).toEqual([2, 7])
  })

  it('記入の行は、伝票の id と kind を持つ', () => {
    const year = createLedgerYear()
    const entries = entriesOf(ledgerOf(year, ALL, ACCOUNT.rent, null))
    expect(entries.map((row) => ({ voucherId: row.voucherId, kind: row.kind }))).toEqual([
      { voucherId: VOUCHER_ID.no2, kind: 'transfer' },
      { voucherId: VOUCHER_ID.no7, kind: 'allocation' },
    ])
  })
})

describe('期首の行', () => {
  it('いちばん上の行は期首の行で、値は calculateBalances の開始残高', () => {
    const year = createLedgerYear()
    for (const period of [ALL, CLOSING, month(1), month(2), month(12)]) {
      const rows = ledgerOf(year, period, ACCOUNT.ordinaryDeposit, null)
      const expected = calculateBalances(year, period).find((result) => result.accountId === ACCOUNT.ordinaryDeposit)
      expect(rows[0]).toEqual({ type: 'opening', balance: expected?.balance.opening })
    }
  })

  it('2月の期首は、年度の開始残高 + 1月の増減', () => {
    const year = createLedgerYear()
    expect(ledgerOf(year, month(2), ACCOUNT.ordinaryDeposit, null)[0]).toEqual({ type: 'opening', balance: 1327500 })
  })
})

describe('行ごとの残高', () => {
  it('貸方の科目（売上高）は、貸方で増え、借方で減る', () => {
    const year = createLedgerYear()
    const entries = entriesOf(ledgerOf(year, ALL, ACCOUNT.sales, null))
    expect(entries.map((row) => ({ debit: row.debit, credit: row.credit, balance: row.balance }))).toEqual([
      { debit: null, credit: 33000, balance: 33000 },
      { debit: 1000, credit: null, balance: 32000 },
      { debit: null, credit: 110000, balance: 142000 },
      { debit: null, credit: 20000, balance: 162000 },
    ])
  })

  it('月の元帳では、期首の残高から積み上げる', () => {
    const year = createLedgerYear()
    const entries = entriesOf(ledgerOf(year, month(2), ACCOUNT.sales, null))
    expect(entries.map((row) => row.balance)).toEqual([32000])
  })

  it('科目の貸借は、その年の帳簿のファイルの科目の side を使う', () => {
    const year = createLedgerYear()
    year.accounts = year.accounts.map((account) => (account.id === ACCOUNT.sales ? { ...account, side: 'debit' } : account))
    const entries = entriesOf(ledgerOf(year, ALL, ACCOUNT.sales, null))
    expect(entries.map((row) => row.balance)).toEqual([-33000, -32000, -142000, -162000])
  })

  it('最後の記入の行の残高は、calculateBalances の終了残高と等しい', () => {
    const year = createLedgerYear()
    for (const accountId of [ACCOUNT.ordinaryDeposit, ACCOUNT.sales, ACCOUNT.rent, ACCOUNT.unpaid, ACCOUNT.cash]) {
      for (const period of [ALL, CLOSING, month(2), month(5)]) {
        const entries = entriesOf(ledgerOf(year, period, accountId, null))
        if (entries.length === 0) continue
        const expected = calculateBalances(year, period).find((result) => result.accountId === accountId)
        expect(entries[entries.length - 1].balance).toBe(expected?.balance.ending)
      }
    }
  })
})

describe('月ごとの合計の行', () => {
  it('決算整理の伝票は12月とは分けて、決算整理の合計の行にまとめる', () => {
    const year = createLedgerYear()
    const subtotals = ledgerOf(year, ALL, ACCOUNT.rent, null).filter((row) => row.type === 'subtotal')
    // 地代家賃: 2月に借方 70,000、決算整理で貸方 49,000
    expect(subtotals).toEqual([
      { type: 'subtotal', period: month(2), debitTotal: 70000, creditTotal: 0, balance: 70000 },
      { type: 'subtotal', period: CLOSING, debitTotal: 0, creditTotal: 49000, balance: 21000 },
    ])
  })

  it('12月の記入と決算整理の記入がある科目では、12月の合計の行の後に決算整理の合計の行が来る', () => {
    const year = createLedgerYear()
    // 12月31日（決算整理ではない）に、地代家賃の記入を足す
    year.vouchers.push(
      createTransferVoucher('v_5n2m8x1c6v3k', 13, '2024-12-31', [
        {
          debit: { accountId: ACCOUNT.rent, accountName: '地代家賃', subAccountId: null, subAccountName: null, amount: 7000 },
          credit: { accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount: 7000 },
          text: '見本の12月の家賃',
        },
      ]),
    )
    const rows = ledgerOf(year, ALL, ACCOUNT.rent, null)
    const outline = rows.map((row) => {
      if (row.type === 'entry') return { type: row.type, no: row.no }
      if (row.type === 'subtotal') return { type: row.type, period: row.period }
      return { type: row.type }
    })
    expect(outline).toEqual([
      { type: 'opening' },
      { type: 'entry', no: 2 },
      { type: 'subtotal', period: month(2) },
      { type: 'entry', no: 13 },
      { type: 'subtotal', period: month(12) },
      { type: 'entry', no: 7 },
      { type: 'subtotal', period: CLOSING },
      { type: 'total' },
    ])
  })

  it('決算整理の期間では、決算整理の合計の行を1つ出す', () => {
    const year = createLedgerYear()
    expect(ledgerOf(year, CLOSING, ACCOUNT.rent, null)).toEqual([
      { type: 'opening', balance: 70000 },
      entry(
        { voucherId: VOUCHER_ID.no7, kind: 'allocation', no: 7, date: '2024-12-31', isClosing: true, subAccountName: null, text: '家賃の家事分' },
        counterpart(ACCOUNT.ownerDraw, '事業主貸', null, null),
        null,
        49000,
        21000,
      ),
      { type: 'subtotal', period: CLOSING, debitTotal: 0, creditTotal: 49000, balance: 21000 },
      { type: 'total', debitTotal: 0, creditTotal: 49000, balance: 21000 },
    ])
  })

  it('12月の期間には、決算整理の記入も決算整理の合計の行も入らない', () => {
    const year = createLedgerYear()
    expect(ledgerOf(year, month(12), ACCOUNT.rent, null)).toEqual([
      { type: 'opening', balance: 70000 },
      { type: 'total', debitTotal: 0, creditTotal: 0, balance: 70000 },
    ])
  })

  it('月の期間では、その月の合計の行を1つ出す', () => {
    const year = createLedgerYear()
    const rows = ledgerOf(year, month(2), ACCOUNT.sales, null)
    expect(rows.filter((row) => row.type === 'subtotal')).toEqual([
      { type: 'subtotal', period: month(2), debitTotal: 1000, creditTotal: 0, balance: 32000 },
    ])
  })
})

describe('全体の合計の行', () => {
  it('最後の行は全体の合計の行で、値は calculateBalances の借方合計・貸方合計・終了残高', () => {
    const year = createLedgerYear()
    for (const accountId of [ACCOUNT.ordinaryDeposit, ACCOUNT.sales, ACCOUNT.rent, ACCOUNT.cash]) {
      for (const period of [ALL, CLOSING, month(2), month(12)]) {
        const rows = ledgerOf(year, period, accountId, null)
        const expected = calculateBalances(year, period).find((result) => result.accountId === accountId)
        expect(rows[rows.length - 1]).toEqual({
          type: 'total',
          debitTotal: expected?.balance.debitTotal,
          creditTotal: expected?.balance.creditTotal,
          balance: expected?.balance.ending,
        })
      }
    }
  })

  it('全期間の合計の行は、最後の月の合計ではなく、全部の月の合計', () => {
    const year = createLedgerYear()
    const rows = ledgerOf(year, ALL, ACCOUNT.sales, null)
    expect(rows[rows.length - 1]).toEqual({ type: 'total', debitTotal: 1000, creditTotal: 163000, balance: 162000 })
  })
})

describe('相手科目', () => {
  it('相手の科目が2つ以上ある伝票は、相手科目を「諸口」と出す', () => {
    const year = createLedgerYear()
    // no2 の借方は地代家賃と消耗品費、貸方は普通預金と現金
    const depositRow = entriesOf(ledgerOf(year, ALL, ACCOUNT.ordinaryDeposit, null)).find((row) => row.no === 2)
    expect(depositRow?.counterpart).toEqual(MULTIPLE)
    const rentRow = entriesOf(ledgerOf(year, ALL, ACCOUNT.rent, null)).find((row) => row.no === 2)
    expect(rentRow?.counterpart).toEqual(MULTIPLE)
  })

  it('相手が1つのときは、その科目の名前と補助科目の名前を出す', () => {
    const year = createLedgerYear()
    const salesEntries = entriesOf(ledgerOf(year, ALL, ACCOUNT.sales, null))
    expect(salesEntries.map((row) => row.counterpart)).toEqual([
      counterpart(ACCOUNT.ordinaryDeposit, '普通預金', null, null),
      counterpart(ACCOUNT.cash, '現金', null, null),
      counterpart(ACCOUNT.ordinaryDeposit, '普通預金', SUB_ACCOUNT.bankB, 'B銀行'),
      counterpart(ACCOUNT.ordinaryDeposit, '普通預金', SUB_ACCOUNT.bankB, 'B銀行'),
    ])
  })

  it('相手の科目が1つで、補助科目が記入ごとに違うときは、科目の名前を出し、補助科目は出さない', () => {
    const year = createLedgerYear()
    year.vouchers.push(
      createTransferVoucher('v_7c4v1n8m3x6k', 13, '2024-06-15', [
        {
          debit: deposit(SUB_ACCOUNT.bankA, 'A銀行', 1000),
          credit: { accountId: ACCOUNT.sales, accountName: '売上高', subAccountId: null, subAccountName: null, amount: 1500 },
          text: '見本の売上',
        },
        { debit: deposit(SUB_ACCOUNT.bankB, 'B銀行', 500), credit: null, text: '' },
      ]),
    )
    const row = entriesOf(ledgerOf(year, month(6), ACCOUNT.sales, null)).find((candidate) => candidate.no === 13)
    expect(row?.counterpart).toEqual(counterpart(ACCOUNT.ordinaryDeposit, '普通預金', null, null))
  })

  it('名前はその年の帳簿のファイルの科目の一覧から ID で引き、伝票の名前は使わない', () => {
    const year = createLedgerYear()
    year.accounts = year.accounts.map((account) =>
      account.id === ACCOUNT.communication
        ? {
            ...account,
            name: '通信費（一覧）',
            subAccounts: account.subAccounts.map((sub) => (sub.id === SUB_ACCOUNT.phone ? { ...sub, name: '電話（一覧）' } : sub)),
          }
        : account,
    )
    for (const voucher of year.vouchers) {
      for (const line of voucher.lines) {
        for (const item of [line.debit, line.credit]) {
          if (item === null || item.accountId === null) continue
          item.accountName = '伝票の名前'
          if (item.subAccountId !== null) item.subAccountName = '伝票の補助科目'
        }
      }
    }
    const row = entriesOf(ledgerOf(year, ALL, ACCOUNT.ordinaryDeposit, null)).find((candidate) => candidate.no === 1)
    expect(row?.counterpart).toEqual(counterpart(ACCOUNT.communication, '通信費（一覧）', SUB_ACCOUNT.phone, '電話（一覧）'))
  })

  it('1つの伝票で絞った科目の記入が2つあれば記入ごとに行を作り、相手の科目が2つ以上なら、どちらの行も「諸口」', () => {
    const year = createLedgerYear()
    year.vouchers.push(
      createTransferVoucher('v_3x8c1v6n9m4k', 13, '2024-06-15', [
        {
          debit: { accountId: ACCOUNT.communication, accountName: '通信費', subAccountId: null, subAccountName: null, amount: 1000 },
          credit: deposit(SUB_ACCOUNT.bankA, 'A銀行', 1000),
          text: '見本の通信費',
        },
        {
          debit: { accountId: ACCOUNT.supplies, accountName: '消耗品費', subAccountId: null, subAccountName: null, amount: 500 },
          credit: deposit(SUB_ACCOUNT.bankB, 'B銀行', 500),
          text: '見本の消耗品',
        },
      ]),
    )
    const entries = entriesOf(ledgerOf(year, month(6), ACCOUNT.ordinaryDeposit, null))
    expect(entries.map((row) => ({ text: row.text, counterpart: row.counterpart, credit: row.credit, balance: row.balance }))).toEqual([
      { text: '見本の通信費', counterpart: MULTIPLE, credit: 1000, balance: 1365180 },
      { text: '見本の消耗品', counterpart: MULTIPLE, credit: 500, balance: 1364680 },
    ])
  })

  it('同じ行の借方と貸方が絞った科目（口座の間の振替）のときは、借方と貸方で2行にする', () => {
    const year = createLedgerYear()
    year.vouchers.push(
      createTransferVoucher('v_8v3n6m1x4c9k', 13, '2024-06-15', [
        {
          debit: deposit(SUB_ACCOUNT.bankB, 'B銀行', 3000),
          credit: deposit(SUB_ACCOUNT.bankA, 'A銀行', 3000),
          text: '見本の振替',
        },
      ]),
    )
    const entries = entriesOf(ledgerOf(year, month(6), ACCOUNT.ordinaryDeposit, null))
    expect(entries.map((row) => ({ debit: row.debit, credit: row.credit, counterpart: row.counterpart }))).toEqual([
      { debit: 3000, credit: null, counterpart: counterpart(ACCOUNT.ordinaryDeposit, '普通預金', SUB_ACCOUNT.bankA, 'A銀行') },
      { debit: null, credit: 3000, counterpart: counterpart(ACCOUNT.ordinaryDeposit, '普通預金', SUB_ACCOUNT.bankB, 'B銀行') },
    ])
  })
})

// 総勘定元帳の「補助科目」の列と「決算整理」の印（Issue 旧#12、見本 Motocho.dc.html の普通預金の行の A銀行・B銀行、要件定義.md 5.6）。
describe('記入の行の補助科目と決算整理', () => {
  it('補助科目は、絞った科目の側の記入の補助科目で、相手の補助科目ではない。付けていない記入は null', () => {
    const year = createLedgerYear()
    const entries = entriesOf(ledgerOf(year, ALL, ACCOUNT.ordinaryDeposit, null))
    // no1 は 普通預金/A銀行 と 通信費/電話。相手の補助科目（電話）を出さない
    expect(entries.map((row) => [row.no, row.subAccountName, row.counterpart.subAccountName])).toEqual([
      [1, 'A銀行', '電話'],
      [9, null, null],
      [2, 'A銀行', null],
      [5, 'A銀行', 'Aカード'],
      [6, 'B銀行', null],
      [12, 'B銀行', null],
    ])
  })

  it('同じ行の借方と貸方が絞った科目（口座の間の振替）のときは、それぞれの行に、その側の補助科目を出す', () => {
    const year = createLedgerYear()
    year.vouchers.push(
      createTransferVoucher('v_8v3n6m1x4c9k', 13, '2024-06-15', [
        {
          debit: deposit(SUB_ACCOUNT.bankB, 'B銀行', 3000),
          credit: deposit(SUB_ACCOUNT.bankA, 'A銀行', 3000),
          text: '見本の振替',
        },
      ]),
    )
    const entries = entriesOf(ledgerOf(year, month(6), ACCOUNT.ordinaryDeposit, null))
    expect(entries.map((row) => ({ debit: row.debit, credit: row.credit, subAccountName: row.subAccountName }))).toEqual([
      { debit: 3000, credit: null, subAccountName: 'B銀行' },
      { debit: null, credit: 3000, subAccountName: 'A銀行' },
    ])
  })

  it('補助科目の名前はその年の帳簿のファイルの補助科目の一覧から ID で引き、伝票の名前は使わない', () => {
    const year = createLedgerYear()
    year.accounts = year.accounts.map((account) =>
      account.id === ACCOUNT.ordinaryDeposit
        ? { ...account, subAccounts: account.subAccounts.map((sub) => (sub.id === SUB_ACCOUNT.bankA ? { ...sub, name: 'A銀行（一覧）' } : sub)) }
        : account,
    )
    for (const voucher of year.vouchers) {
      for (const line of voucher.lines) {
        for (const item of [line.debit, line.credit]) {
          if (item !== null && item.subAccountId !== null) item.subAccountName = '伝票の補助科目'
        }
      }
    }
    const row = entriesOf(ledgerOf(year, ALL, ACCOUNT.ordinaryDeposit, null)).find((candidate) => candidate.no === 1)
    expect(row?.subAccountName).toBe('A銀行（一覧）')
  })

  it('決算整理かは伝票の決算整理で決まり、決算整理でない12月31日の伝票は決算整理にならない', () => {
    const year = createLedgerYear()
    year.vouchers.push(
      createTransferVoucher('v_5n2m8x1c6v3k', 13, '2024-12-31', [
        {
          debit: { accountId: ACCOUNT.rent, accountName: '地代家賃', subAccountId: null, subAccountName: null, amount: 7000 },
          credit: { accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount: 7000 },
          text: '見本の12月の家賃',
        },
      ]),
    )
    const entries = entriesOf(ledgerOf(year, ALL, ACCOUNT.rent, null))
    // no13 は決算整理でない12月31日、no7 は決算整理（按分）
    expect(entries.map((row) => [row.no, row.date, row.isClosing])).toEqual([
      [2, '2024-02-29', false],
      [13, '2024-12-31', false],
      [7, '2024-12-31', true],
    ])
  })
})

describe('補助元帳', () => {
  it('補助科目1つに絞り、期首と残高は補助科目の値になる', () => {
    const year = createLedgerYear()
    // A銀行: 年度の開始残高 800,000。補助科目を付けていない no9、B銀行の no6・no12 は入らない。
    expect(ledgerOf(year, ALL, ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.bankA)).toEqual([
      { type: 'opening', balance: 800000 },
      entry(
        { voucherId: VOUCHER_ID.no1, kind: 'cashbook', no: 1, date: '2024-01-20', isClosing: false, subAccountName: 'A銀行', text: '1月分' },
        counterpart(ACCOUNT.communication, '通信費', SUB_ACCOUNT.phone, '電話'),
        null,
        5500,
        794500,
      ),
      { type: 'subtotal', period: month(1), debitTotal: 0, creditTotal: 5500, balance: 794500 },
      entry(
        { voucherId: VOUCHER_ID.no2, kind: 'transfer', no: 2, date: '2024-02-29', isClosing: false, subAccountName: 'A銀行', text: '家賃' },
        MULTIPLE,
        null,
        70000,
        724500,
      ),
      { type: 'subtotal', period: month(2), debitTotal: 0, creditTotal: 70000, balance: 724500 },
      entry(
        { voucherId: VOUCHER_ID.no5, kind: 'cardPayment', no: 5, date: '2024-04-30', isClosing: false, subAccountName: 'A銀行', text: 'Aカード' },
        counterpart(ACCOUNT.unpaid, '未払金', SUB_ACCOUNT.cardA, 'Aカード'),
        null,
        1320,
        723180,
      ),
      { type: 'subtotal', period: month(4), debitTotal: 0, creditTotal: 1320, balance: 723180 },
      { type: 'total', debitTotal: 0, creditTotal: 76820, balance: 723180 },
    ])
  })

  it('期首と全体の合計の行は、calculateBalances の補助科目の値', () => {
    const year = createLedgerYear()
    for (const period of [ALL, month(2), month(5), CLOSING]) {
      const rows = ledgerOf(year, period, ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.bankB)
      const sub = calculateBalances(year, period)
        .find((result) => result.accountId === ACCOUNT.ordinaryDeposit)
        ?.subAccounts.find((candidate) => candidate.subAccountId === SUB_ACCOUNT.bankB)
      expect(rows[0]).toEqual({ type: 'opening', balance: sub?.balance.opening })
      expect(rows[rows.length - 1]).toEqual({
        type: 'total',
        debitTotal: sub?.balance.debitTotal,
        creditTotal: sub?.balance.creditTotal,
        balance: sub?.balance.ending,
      })
    }
  })

  it('口座の間の振替は、補助元帳ではその補助科目の側の記入だけを出す', () => {
    const year = createLedgerYear()
    year.vouchers.push(
      createTransferVoucher('v_8v3n6m1x4c9k', 13, '2024-06-15', [
        {
          debit: deposit(SUB_ACCOUNT.bankB, 'B銀行', 3000),
          credit: deposit(SUB_ACCOUNT.bankA, 'A銀行', 3000),
          text: '見本の振替',
        },
      ]),
    )
    const entries = entriesOf(ledgerOf(year, month(6), ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.bankA))
    expect(entries.map((row) => ({ debit: row.debit, credit: row.credit, balance: row.balance }))).toEqual([
      { debit: null, credit: 3000, balance: 720180 },
    ])
  })
})

describe('一覧に無い ID', () => {
  it('一覧に無い科目の ID を指定すると、エラーを投げる', () => {
    const year = createLedgerYear()
    expect(() => ledgerOf(year, ALL, 'k_999', null)).toThrow()
  })

  it('科目の補助科目の一覧に無い補助科目の ID を指定すると、エラーを投げる', () => {
    const year = createLedgerYear()
    // Aカードは未払金の補助科目で、普通預金の補助科目ではない
    expect(() => ledgerOf(year, ALL, ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.cardA)).toThrow()
  })
})

describe('科目ごとの件数', () => {
  it('年度の科目の一覧の順で、動きの無い科目も含めて全科目を返す', () => {
    const year = createLedgerYear()
    const counts = countVouchersByAccount(year, ALL)
    expect(counts.map((item) => item.accountId)).toEqual(year.accounts.map((account) => account.id))
    expect(counts.find((item) => item.accountId === ACCOUNT.capital)?.count).toBe(0)
  })

  it('件数は、その科目を借方か貸方に持つ確定した伝票の数', () => {
    const year = createLedgerYear()
    const counts = countVouchersByAccount(year, ALL)
    const countOf = (accountId: string) => counts.find((item) => item.accountId === accountId)?.count
    // 普通預金: no1, 2, 5, 6, 9, 12
    expect(countOf(ACCOUNT.ordinaryDeposit)).toBe(6)
    // 売上高: no6, 9, 11, 12
    expect(countOf(ACCOUNT.sales)).toBe(4)
    // 地代家賃: no2, 7（決算整理）
    expect(countOf(ACCOUNT.rent)).toBe(2)
  })

  it('期間で絞る。決算整理の伝票は12月に数えず、決算整理の期間に数える', () => {
    const year = createLedgerYear()
    const countOf = (period: Period, accountId: string) =>
      countVouchersByAccount(year, period).find((item) => item.accountId === accountId)?.count
    expect(countOf(month(2), ACCOUNT.ordinaryDeposit)).toBe(1)
    expect(countOf(month(2), ACCOUNT.sales)).toBe(1)
    expect(countOf(month(12), ACCOUNT.rent)).toBe(0)
    expect(countOf(CLOSING, ACCOUNT.rent)).toBe(1)
  })

  it('1つの伝票でその科目の記入が2つあっても、1件と数える', () => {
    const year = createLedgerYear()
    year.vouchers.push(
      createTransferVoucher('v_8v3n6m1x4c9k', 13, '2024-06-15', [
        {
          debit: deposit(SUB_ACCOUNT.bankB, 'B銀行', 3000),
          credit: deposit(SUB_ACCOUNT.bankA, 'A銀行', 3000),
          text: '見本の振替',
        },
      ]),
    )
    const count = countVouchersByAccount(year, month(6)).find((item) => item.accountId === ACCOUNT.ordinaryDeposit)?.count
    expect(count).toBe(1)
  })
})

describe('入力途中の伝票', () => {
  it('入力途中の伝票は、科目と金額がすべて入っていても、元帳の行と件数に入らない', () => {
    const base = createLedgerYear()
    const withDrafts = createLedgerYear()
    withDrafts.vouchers.push(createDraftVoucher('v_9k3m7x1c5v2n', 13, '2024-01-15', false))
    withDrafts.vouchers.push(createDraftVoucher('v_2n6m9x4c8v1k', 14, '2024-12-31', true))
    withDrafts.vouchers.push(createDraftVoucher('v_7d3x5c9v1n2k', 15, null, false))
    for (const period of [ALL, CLOSING, month(1), month(12)]) {
      expect(countVouchersByAccount(withDrafts, period)).toEqual(countVouchersByAccount(base, period))
      for (const [accountId, subAccountId] of [
        [ACCOUNT.ordinaryDeposit, null],
        [ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.bankA],
        [ACCOUNT.sales, null],
        [ACCOUNT.unpaid, null],
        [ACCOUNT.cash, null],
      ] as const) {
        expect(ledgerOf(withDrafts, period, accountId, subAccountId)).toEqual(ledgerOf(base, period, accountId, subAccountId))
      }
    }
  })
})

describe('整数と引数', () => {
  it('金額と残高はすべて整数', () => {
    const year = createLedgerYear()
    for (const period of [ALL, CLOSING, month(2)]) {
      for (const row of ledgerOf(year, period, ACCOUNT.ordinaryDeposit, null)) {
        const values =
          row.type === 'opening'
            ? [row.balance]
            : row.type === 'entry'
              ? [row.debit, row.credit, row.balance].filter((value) => value !== null)
              : [row.debitTotal, row.creditTotal, row.balance]
        for (const value of values) expect(Number.isInteger(value)).toBe(true)
      }
      for (const item of countVouchersByAccount(year, period)) expect(Number.isInteger(item.count)).toBe(true)
    }
  })

  it('引数のその年の帳簿のファイルを書き換えない', () => {
    const year = createLedgerYear()
    ledgerOf(year, ALL, ACCOUNT.ordinaryDeposit, null)
    ledgerOf(year, CLOSING, ACCOUNT.rent, null)
    ledgerOf(year, ALL, ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.bankA)
    countVouchersByAccount(year, ALL)
    expect(year).toEqual(createLedgerYear())
  })
})
