import { describe, expect, it } from 'vitest'
import {
  WITHOUT_SUB_ACCOUNT,
  buildGeneralLedger,
  buildGeneralLedgerCsvRows,
  buildSubAccountBalances,
  buildSubsidiaryLedger,
  buildSubsidiaryLedgerCsvRows,
  listSubAccountBalanceAccounts,
  listSubAccountChoices,
  listSubsidiaryLedgerAccounts,
} from '@core/ledger'
import type { Balance, Period, SubAccountBalanceRow } from '@core/ledger'
import type { YearFile } from '@core/model'
import { createDraftVoucher, createLedgerYear } from './fixtures/ledgerBook'
import { ACCOUNT, SUB_ACCOUNT, createSampleYear } from './fixtures/sampleBook'

// 補助残高一覧表と補助元帳の計算（Issue 旧#51、order「人が決めたこと」1・2・9、「担当する受け入れ条件」AC4・AC6、要件定義.md 5.6）。
// 期待値は tests/fixtures/ledgerBook.ts の伝票から手で計算したもの。
//   普通預金（開始残高 1,300,000 = A銀行 800,000 + B銀行 450,000 + 付けていない分 50,000）
//     A銀行: 貸方 5,500（1/20）・70,000（2/29）・1,320（4/30） / B銀行: 借方 110,000（5/10）・20,000（12/31）
//     付けていない分: 借方 33,000（1/25）
//   未払金（貸方の勘定科目。開始残高 30,000 = Aカード 10,000 + 付けていない分 20,000）
//     Aカード: 貸方 1,320（3/5）・借方 1,320（4/30） / 付けていない分: 貸方 800（2/10）
//   通信費 / 電話: 借方 5,500（1/20）・1,320（3/5）。付けていない分は無い

const ALL: Period = { type: 'all' }
const month = (value: number): Period => ({ type: 'month', month: value })
const CLOSING: Period = { type: 'closing' }

// 行を、名前と4つの金額（開始残高・借方・貸方・残高）にする
const cellsOf = (row: SubAccountBalanceRow): [string, number, number, number, number] => [
  row.name,
  row.balance.opening,
  row.balance.debitTotal,
  row.balance.creditTotal,
  row.balance.ending,
]

const rowsOf = (year: YearFile, period: Period, accountId: string | null = null) => buildSubAccountBalances(year, { period, accountId }).map(cellsOf)

// 勘定科目の行ごとに、すぐ下の補助科目の行をまとめる
function groupsOf(rows: readonly SubAccountBalanceRow[]): { account: SubAccountBalanceRow; subs: SubAccountBalanceRow[] }[] {
  const groups: { account: SubAccountBalanceRow; subs: SubAccountBalanceRow[] }[] = []
  for (const row of rows) {
    if (row.type === 'account') groups.push({ account: row, subs: [] })
    else groups[groups.length - 1].subs.push(row)
  }
  return groups
}

const sumOf = (balances: readonly Balance[]): Balance =>
  balances.reduce<Balance>(
    (total, item) => ({
      opening: total.opening + item.opening,
      debitTotal: total.debitTotal + item.debitTotal,
      creditTotal: total.creditTotal + item.creditTotal,
      ending: total.ending + item.ending,
    }),
    { opening: 0, debitTotal: 0, creditTotal: 0, ending: 0 },
  )

// 水道光熱費（仕訳も開始残高も無い）に、補助科目を1つ足す
function withUnusedSubAccount(year: YearFile): YearFile {
  return {
    ...year,
    accounts: year.accounts.map((account) =>
      account.id === ACCOUNT.utilities ? { ...account, subAccounts: [{ id: 's_1e2l3e4c5t6r', name: '電気', kana: 'DENKI', visible: true, opening: 0 }] } : account,
    ),
  }
}

describe('補助残高一覧表の行', () => {
  it('補助科目のある勘定科目だけを、勘定科目の行・補助科目の行・金額のある「（補助科目なし）」の行の順に返す', () => {
    expect(rowsOf(createLedgerYear(), ALL)).toEqual([
      ['普通預金', 1300000, 163000, 76820, 1386180],
      ['A銀行', 800000, 0, 76820, 723180],
      ['B銀行', 450000, 130000, 0, 580000],
      ['（補助科目なし）', 50000, 33000, 0, 83000],
      ['未払金', 30000, 1320, 2120, 30800],
      ['Aカード', 10000, 1320, 1320, 10000],
      ['（補助科目なし）', 20000, 0, 800, 20800],
      ['通信費', 0, 6820, 0, 6820],
      ['電話', 0, 6820, 0, 6820],
    ])
  })

  it('補助科目を付けていない分の行は、ID の代わりに WITHOUT_SUB_ACCOUNT を持つ', () => {
    const rows = buildSubAccountBalances(createLedgerYear(), { period: ALL, accountId: ACCOUNT.ordinaryDeposit })

    expect(rows.map((row) => (row.type === 'account' ? row.accountId : row.subAccountId))).toEqual([
      ACCOUNT.ordinaryDeposit,
      SUB_ACCOUNT.bankA,
      SUB_ACCOUNT.bankB,
      WITHOUT_SUB_ACCOUNT,
    ])
  })

  it('月で絞ると、開始残高はその月より前の増減を入れたものになり、取引の無い補助科目も出す', () => {
    expect(rowsOf(createLedgerYear(), month(2), ACCOUNT.ordinaryDeposit)).toEqual([
      ['普通預金', 1327500, 0, 70000, 1257500],
      ['A銀行', 794500, 0, 70000, 724500],
      ['B銀行', 450000, 0, 0, 450000],
      ['（補助科目なし）', 83000, 0, 0, 83000],
    ])
  })

  it('決算整理で絞ると、通常の取引の全部が開始残高に入る', () => {
    expect(rowsOf(createLedgerYear(), CLOSING, ACCOUNT.unpaid)).toEqual([
      ['未払金', 30800, 0, 0, 30800],
      ['Aカード', 10000, 0, 0, 10000],
      ['（補助科目なし）', 20800, 0, 0, 20800],
    ])
  })

  it('仕訳も開始残高も無い勘定科目も、補助科目があれば0で出す', () => {
    expect(rowsOf(withUnusedSubAccount(createLedgerYear()), ALL, ACCOUNT.utilities)).toEqual([
      ['水道光熱費', 0, 0, 0, 0],
      ['電気', 0, 0, 0, 0],
    ])
  })

  it('「表示」を切った補助科目も出す', () => {
    const year = createLedgerYear()
    const hidden: YearFile = {
      ...year,
      accounts: year.accounts.map((account) => ({
        ...account,
        subAccounts: account.subAccounts.map((sub) => (sub.id === SUB_ACCOUNT.bankB ? { ...sub, visible: false } : sub)),
      })),
    }

    expect(rowsOf(hidden, ALL, ACCOUNT.ordinaryDeposit).map((cells) => cells[0])).toEqual(['普通預金', 'A銀行', 'B銀行', '（補助科目なし）'])
  })

  it('補助科目を付けていない分の行は、開始残高と残高が0でも、借方・貸方が0でなければ出す', () => {
    const year = createLedgerYear()
    const unassigned = (id: string, no: number, isDebit: boolean) => {
      const voucher = createDraftVoucher(id, no, '2024-03-01', false)
      const communication = { accountId: ACCOUNT.communication, accountName: '通信費', subAccountId: null, subAccountName: null, amount: 1000 }
      const cash = { accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount: 1000 }
      return { ...voucher, draft: false, lines: [{ debit: isDebit ? communication : cash, credit: isDebit ? cash : communication, text: '架空の通信費' }] } as YearFile['vouchers'][number]
    }
    year.vouchers.push(unassigned('v_u1a2b3c4d5e6', 20, true), unassigned('v_u2a2b3c4d5e6', 21, false))

    expect(rowsOf(year, ALL, ACCOUNT.communication)).toEqual([
      ['通信費', 0, 7820, 1000, 6820],
      ['電話', 0, 6820, 0, 6820],
      ['（補助科目なし）', 0, 1000, 1000, 0],
    ])
  })

  it.each([ALL, month(1), month(2), month(5), CLOSING])('補助科目の行と「（補助科目なし）」の行の合計が、勘定科目の行と一致する: %o', (period) => {
    const groups = groupsOf(buildSubAccountBalances(createLedgerYear(), { period, accountId: null }))

    expect(groups).toHaveLength(3)
    for (const group of groups) {
      expect(sumOf(group.subs.map((row) => row.balance))).toEqual(group.account.balance)
    }
  })

  it('勘定科目の行の残高は、総勘定元帳の期末残高と一致する', () => {
    const year = createLedgerYear()
    for (const period of [ALL, month(2), CLOSING]) {
      for (const { account } of groupsOf(buildSubAccountBalances(year, { period, accountId: null }))) {
        expect(buildGeneralLedger(year, period, account.accountId).ending).toBe(account.balance.ending)
      }
    }
  })

  it('入力途中の伝票は、金額に入らない', () => {
    const year = createLedgerYear()
    const before = rowsOf(year, ALL)
    // 普通預金/A銀行の借方 7,000 と、補助科目を付けていない未払金の借方 900 の、入力途中の伝票
    year.vouchers.push(createDraftVoucher('v_pdraftaaaaaa', 99, '2024-03-10', false))

    expect(rowsOf(year, ALL)).toEqual(before)
  })

  it('補助科目のある勘定科目が無ければ、空', () => {
    const year = createSampleYear()
    const withoutSubAccounts: YearFile = { ...year, accounts: year.accounts.map((account) => ({ ...account, subAccounts: [] })), vouchers: [] }

    expect(buildSubAccountBalances(withoutSubAccounts, { period: ALL, accountId: null })).toEqual([])
    expect(listSubAccountBalanceAccounts(withoutSubAccounts)).toEqual([])
  })
})

describe('補助科目のある勘定科目', () => {
  it('補助科目が1つでもある勘定科目を、取引の有無にかかわらず、勘定科目の一覧の順に返す', () => {
    expect(listSubAccountBalanceAccounts(withUnusedSubAccount(createLedgerYear()))).toEqual([
      { accountId: ACCOUNT.ordinaryDeposit, accountName: '普通預金' },
      { accountId: ACCOUNT.unpaid, accountName: '未払金' },
      { accountId: ACCOUNT.communication, accountName: '通信費' },
      { accountId: ACCOUNT.utilities, accountName: '水道光熱費' },
    ])
  })
})

describe('補助元帳で選べる補助科目', () => {
  it('その勘定科目の補助科目を一覧の順に返し、付けていない分の金額があれば、最後に「（補助科目なし）」を入れる', () => {
    expect(listSubAccountChoices(createLedgerYear(), ALL, ACCOUNT.ordinaryDeposit)).toEqual([
      { subAccountId: SUB_ACCOUNT.bankA, name: 'A銀行' },
      { subAccountId: SUB_ACCOUNT.bankB, name: 'B銀行' },
      { subAccountId: WITHOUT_SUB_ACCOUNT, name: '（補助科目なし）' },
    ])
  })

  it('付けていない分の金額が無ければ、「（補助科目なし）」を入れない', () => {
    expect(listSubAccountChoices(createLedgerYear(), ALL, ACCOUNT.communication)).toEqual([{ subAccountId: SUB_ACCOUNT.phone, name: '電話' }])
    expect(listSubAccountChoices(createSampleYear(), ALL, ACCOUNT.ordinaryDeposit).map((choice) => choice.name)).toEqual(['A銀行', 'B銀行'])
  })
})

describe('補助元帳の左の一覧の勘定科目', () => {
  it('補助科目のある勘定科目だけを、総勘定元帳と同じ件数で返す。取引の無い勘定科目も件数0で入れる', () => {
    expect(listSubsidiaryLedgerAccounts(withUnusedSubAccount(createLedgerYear()), ALL, '')).toEqual([
      { accountId: ACCOUNT.ordinaryDeposit, accountName: '普通預金', count: 6 },
      { accountId: ACCOUNT.unpaid, accountName: '未払金', count: 3 },
      { accountId: ACCOUNT.communication, accountName: '通信費', count: 2 },
      { accountId: ACCOUNT.utilities, accountName: '水道光熱費', count: 0 },
    ])
  })

  it('件数は、選んだ期間の確定した伝票の数', () => {
    expect(listSubsidiaryLedgerAccounts(createLedgerYear(), month(1), '').map((item) => [item.accountName, item.count])).toEqual([
      ['普通預金', 2],
      ['未払金', 0],
      ['通信費', 1],
    ])
  })

  it('探す言葉があれば、補助科目のある勘定科目の中から、KANA か名前で探す', () => {
    const year = createLedgerYear()

    expect(listSubsidiaryLedgerAccounts(year, ALL, 'futsuu').map((item) => item.accountName)).toEqual(['普通預金'])
    expect(listSubsidiaryLedgerAccounts(year, ALL, '未払').map((item) => item.accountName)).toEqual(['未払金'])
    // 現金には補助科目が無い
    expect(listSubsidiaryLedgerAccounts(year, ALL, 'genkin')).toEqual([])
  })
})

describe('補助元帳', () => {
  it('選んだ補助科目の記入だけを出し、期首・合計・期末残高も、その補助科目の分だけ', () => {
    const ledger = buildSubsidiaryLedger(createLedgerYear(), ALL, ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.bankA)

    expect(ledger.accountName).toBe('普通預金')
    expect(ledger.ending).toBe(723180)
    expect(ledger.rows.map((row) => (row.type === 'entry' ? [row.no, row.subAccountName, row.debit, row.credit, row.balance] : row))).toEqual([
      { type: 'opening', text: '前期繰越', balance: 800000 },
      [1, 'A銀行', null, 5500, 794500],
      { type: 'summary', text: '1月合計', debitTotal: 0, creditTotal: 5500 },
      [2, 'A銀行', null, 70000, 724500],
      { type: 'summary', text: '2月合計', debitTotal: 0, creditTotal: 70000 },
      [5, 'A銀行', null, 1320, 723180],
      { type: 'summary', text: '4月合計', debitTotal: 0, creditTotal: 1320 },
      { type: 'summary', text: '合計', debitTotal: 0, creditTotal: 76820 },
    ])
  })

  it('WITHOUT_SUB_ACCOUNT を渡すと、補助科目を付けていない記入だけを出す', () => {
    const ledger = buildSubsidiaryLedger(createLedgerYear(), ALL, ACCOUNT.unpaid, WITHOUT_SUB_ACCOUNT)

    expect(ledger.ending).toBe(20800)
    expect(ledger.rows.flatMap((row) => (row.type === 'entry' ? [[row.no, row.subAccountName, row.credit, row.balance]] : []))).toEqual([[10, null, 800, 20800]])
  })

  it.each([ALL, month(1), month(2), month(5), CLOSING])('期末残高は、補助残高一覧表のその補助科目の行の残高と一致する: %o', (period) => {
    const year = createLedgerYear()
    const subRows = buildSubAccountBalances(year, { period, accountId: null }).flatMap((row) => (row.type === 'subAccount' ? [row] : []))

    expect(subRows.length).toBeGreaterThanOrEqual(6)
    for (const row of subRows) {
      expect([row.name, buildSubsidiaryLedger(year, period, row.accountId, row.subAccountId).ending]).toEqual([row.name, row.balance.ending])
    }
  })

  it('入力途中の伝票は、行にも期末残高にも入らない', () => {
    const year = createLedgerYear()
    const before = buildSubsidiaryLedger(year, ALL, ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.bankA)
    year.vouchers.push(createDraftVoucher('v_pdraftaaaaaa', 99, '2024-03-10', false))

    expect(buildSubsidiaryLedger(year, ALL, ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.bankA)).toEqual(before)
  })

  it('その勘定科目に無い補助科目を渡すと、失敗する', () => {
    expect(() => buildSubsidiaryLedger(createLedgerYear(), ALL, ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.phone)).toThrow()
  })
})

describe('補助元帳の CSV の行', () => {
  it('列は総勘定元帳と同じで、1列目は勘定科目の名前。選んだ補助科目の行だけを、画面と同じ並びで出す', () => {
    const year = createLedgerYear()
    const rows = buildSubsidiaryLedgerCsvRows(year, month(5), ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.bankB)

    expect(rows[0]).toEqual(buildGeneralLedgerCsvRows(year, month(5), [])[0])
    expect(rows.slice(1)).toEqual([
      ['普通預金', '', '', '', '', '', '前期繰越', '', '', '450000'],
      ['普通預金', '6', '2024/05/10', '', '売上高', 'B銀行', '見本商店', '110000', '', '560000'],
      ['普通預金', '', '', '', '', '', '5月合計', '110000', '0', ''],
      ['普通預金', '', '', '', '', '', '合計', '110000', '0', ''],
    ])
  })

  it('記入の無い期間は、期首と合計の行だけ', () => {
    expect(buildSubsidiaryLedgerCsvRows(createLedgerYear(), month(5), ACCOUNT.ordinaryDeposit, WITHOUT_SUB_ACCOUNT).slice(1)).toEqual([
      ['普通預金', '', '', '', '', '', '前期繰越', '', '', '83000'],
      ['普通預金', '', '', '', '', '', '合計', '0', '0', ''],
    ])
  })
})
