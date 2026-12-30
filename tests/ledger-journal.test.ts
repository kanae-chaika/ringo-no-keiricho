import { describe, expect, it } from 'vitest'
import { buildJournal, buildJournalCsvRows, groupJournalRows, listJournalAccountChoices } from '@core/ledger'
import type { Journal, JournalOrder, Period } from '@core/ledger'
import type { HistoryEntry, Voucher, VoucherSnapshot, YearFile } from '@core/model'
import { ACCOUNT, SUB_ACCOUNT } from './fixtures/sampleBook'
import { createDraftVoucher, createLedgerYear } from './fixtures/ledgerBook'

// order「3. 仕訳日記帳の行」、保存形式.md 4.3（仕訳は伝票の単位、並び順）、要件定義.md 5.6。
// 期待値は tests/fixtures/ledgerBook.ts の伝票から手で計算したもの。
// 件数は伝票の数（保存形式.md 4.3「仕訳は、伝票の単位で持つ」）。

const ALL: Period = { type: 'all' }
const CLOSING: Period = { type: 'closing' }
const month = (value: number): Period => ({ type: 'month', month: value })

function journalOf(year: YearFile, period: Period, accountId: string | null, order: JournalOrder): Journal {
  return buildJournal(year, { period, accountId, order })
}

function rowNos(journal: Journal): number[] {
  return journal.rows.map((row) => row.no)
}

// 1つの伝票に、普通預金を貸方に持つ行が2つある伝票（テストの中だけで足す架空の伝票）。
function createTwoLineDepositVoucher(): Voucher {
  return {
    id: 'v_3x8c1v6n9m4k',
    no: 13,
    date: '2024-06-15',
    closing: false,
    kind: 'transfer',
    draft: false,
    origin: null,
    lines: [
      {
        debit: { accountId: ACCOUNT.communication, accountName: '通信費', subAccountId: null, subAccountName: null, amount: 1000 },
        credit: { accountId: ACCOUNT.ordinaryDeposit, accountName: '普通預金', subAccountId: SUB_ACCOUNT.bankA, subAccountName: 'A銀行', amount: 1000 },
        text: '見本の通信費',
      },
      {
        debit: { accountId: ACCOUNT.supplies, accountName: '消耗品費', subAccountId: null, subAccountName: null, amount: 500 },
        credit: { accountId: ACCOUNT.ordinaryDeposit, accountName: '普通預金', subAccountId: SUB_ACCOUNT.bankB, subAccountName: 'B銀行', amount: 500 },
        text: '見本の消耗品',
      },
    ],
    createdAt: '2024-12-01T10:00:00+09:00',
    enteredAt: '2024-12-01T10:00:00+09:00',
    businessPercent: null,
    updatedAt: '2024-12-01T10:00:00+09:00',
  }
}

describe('行の形', () => {
  it('伝票の行ごとに1行を作り、片側だけの行は、その側を null にする', () => {
    const year = createLedgerYear()
    const rows = journalOf(year, month(2), null, 'date').rows.filter((row) => row.no === 2)
    expect(rows).toEqual([
      {
        voucherId: 'v_7m3x9c2v5n1k',
        kind: 'transfer',
        no: 2,
        date: '2024-02-29',
        isClosing: false,
        enteredDate: '2024-01-21',
        isCorrected: false,
        lineNo: 1,
        debit: { accountId: ACCOUNT.rent, accountName: '地代家賃', subAccountId: null, subAccountName: null, amount: 70000 },
        credit: { accountId: ACCOUNT.ordinaryDeposit, accountName: '普通預金', subAccountId: SUB_ACCOUNT.bankA, subAccountName: 'A銀行', amount: 70000 },
        text: '家賃',
      },
      {
        voucherId: 'v_7m3x9c2v5n1k',
        kind: 'transfer',
        no: 2,
        date: '2024-02-29',
        isClosing: false,
        enteredDate: '2024-01-21',
        isCorrected: false,
        lineNo: 2,
        debit: { accountId: ACCOUNT.supplies, accountName: '消耗品費', subAccountId: null, subAccountName: null, amount: 3300 },
        credit: null,
        text: '文房具',
      },
      {
        voucherId: 'v_7m3x9c2v5n1k',
        kind: 'transfer',
        no: 2,
        date: '2024-02-29',
        isClosing: false,
        enteredDate: '2024-01-21',
        isCorrected: false,
        lineNo: 3,
        debit: null,
        credit: { accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount: 3300 },
        text: '',
      },
    ])
  })

  it('行は伝票の id と kind を持つ', () => {
    const year = createLedgerYear()
    const rows = journalOf(year, ALL, null, 'no').rows
    const expected = year.vouchers
      .filter((voucher) => !voucher.draft)
      .flatMap((voucher) => voucher.lines.map(() => ({ no: voucher.no, voucherId: voucher.id, kind: voucher.kind })))
      .sort((a, b) => a.no - b.no)
    expect(rows.map((row) => ({ no: row.no, voucherId: row.voucherId, kind: row.kind }))).toEqual(expected)
  })

  it('科目・補助科目の名前は、その年の帳簿のファイルの科目の一覧から ID で引き、伝票の名前は使わない', () => {
    const year = createLedgerYear()
    year.accounts = year.accounts.map((account) =>
      account.id === ACCOUNT.ordinaryDeposit
        ? {
            ...account,
            name: '普通預金（一覧）',
            subAccounts: account.subAccounts.map((sub) => (sub.id === SUB_ACCOUNT.bankA ? { ...sub, name: 'A銀行（一覧）' } : sub)),
          }
        : account,
    )
    for (const voucher of year.vouchers) {
      for (const line of voucher.lines) {
        for (const entry of [line.debit, line.credit]) {
          if (entry === null || entry.accountId === null) continue
          entry.accountName = '伝票の名前'
          if (entry.subAccountId !== null) entry.subAccountName = '伝票の補助科目'
        }
      }
    }
    const row = journalOf(year, month(1), null, 'date').rows.find((candidate) => candidate.no === 1)
    expect(row?.debit).toEqual({ accountId: ACCOUNT.communication, accountName: '通信費', subAccountId: SUB_ACCOUNT.phone, subAccountName: '電話', amount: 5500 })
    expect(row?.credit).toEqual({ accountId: ACCOUNT.ordinaryDeposit, accountName: '普通預金（一覧）', subAccountId: SUB_ACCOUNT.bankA, subAccountName: 'A銀行（一覧）', amount: 5500 })
  })
})

// 要件定義.md 5.6。「決算整理」の印、記帳日、1行目にだけ出す「訂正済」の印に使う。
describe('決算整理・記帳日・何行目か', () => {
  it('決算整理の伝票の行だけが、決算整理になる（同じ12月31日でも、決算整理でない伝票はならない）', () => {
    const rows = journalOf(createLedgerYear(), ALL, null, 'no').rows
    expect(rows.filter((row) => row.isClosing).map((row) => row.no)).toEqual([7, 8])
  })

  it('記帳日は、記帳した日時に書いてある日付のままで、取引の日付や更新した日時にはならない', () => {
    const year = createLedgerYear()
    // UTC に直すと前の日になる時刻
    year.vouchers = year.vouchers.map((voucher) => (voucher.no === 1 ? { ...voucher, enteredAt: '2025-01-12T00:30:00+09:00' } : voucher))
    expect(journalOf(year, month(1), null, 'no').rows.find((row) => row.no === 1)).toMatchObject({ date: '2024-01-20', enteredDate: '2025-01-12' })
  })

  it('何行目かは伝票の中の番号で、勘定科目で絞っても振り直さない', () => {
    const year = createLedgerYear()
    const lineNos = (accountId: string | null) => journalOf(year, month(2), accountId, 'no').rows.map((row) => [row.no, row.lineNo])
    expect(lineNos(null)).toEqual([[2, 1], [2, 2], [2, 3], [10, 1], [11, 1]])
    expect(lineNos(ACCOUNT.supplies)).toEqual([[2, 2], [10, 1]])
    expect(lineNos(ACCOUNT.cash)).toEqual([[2, 3], [11, 1]])
  })
})

// 要件定義.md 5.6「帳簿に入ったあとに内容が変わった伝票」。
describe('訂正済', () => {
  // 家賃の伝票（no2、3行）
  function rentOf(year: YearFile): Voucher {
    const found = year.vouchers.find((voucher) => voucher.no === 2)
    if (found === undefined) throw new Error('no2 の伝票がない')
    return found
  }

  function snapshotOf(voucher: Voucher): VoucherSnapshot {
    const { date, closing, draft, enteredAt, businessPercent, lines } = structuredClone(voucher)
    return { date, closing, draft, enteredAt, businessPercent, lines }
  }

  type Change =
    | { action: 'edit'; before: VoucherSnapshot; after: VoucherSnapshot }
    | { action: 'delete'; before: VoucherSnapshot; after: null }
    | { action: 'restore'; before: null; after: VoucherSnapshot }

  function withRentHistory(changes: (current: VoucherSnapshot) => Change[]): YearFile {
    const year = createLedgerYear()
    const rent = rentOf(year)
    const history = changes(snapshotOf(rent)).map((change, index) => ({
      seq: index + 1,
      at: '2024-12-05T10:00:00+09:00',
      by: 'd_4h8s2k9w1m3p',
      target: 'voucher',
      cause: 'input',
      batch: null,
      id: rent.id,
      no: 2,
      ...change,
    })) as HistoryEntry[]
    return { ...year, history }
  }

  const correctedNos = (year: YearFile): number[] => [...new Set(journalOf(year, ALL, null, 'no').rows.filter((row) => row.isCorrected).map((row) => row.no))]

  const other = (current: VoucherSnapshot): VoucherSnapshot => ({ ...current, date: '2024-02-28' })

  it.each<[string, (current: VoucherSnapshot) => Change[], boolean]>([
    ['履歴が無い', () => [], false],
    ['訂正した', (current) => [{ action: 'edit', before: other(current), after: current }], true],
    [
      '訂正を取り消して、元の内容に戻った',
      (current) => [
        { action: 'edit', before: current, after: other(current) },
        { action: 'edit', before: other(current), after: current },
      ],
      true,
    ],
    [
      '消して、同じ内容で戻した',
      (current) => [
        { action: 'delete', before: current, after: null },
        { action: 'restore', before: null, after: current },
      ],
      false,
    ],
    [
      '消して、違う内容で戻った',
      (current) => [
        { action: 'delete', before: other(current), after: null },
        { action: 'restore', before: null, after: current },
      ],
      true,
    ],
    [
      '消したあとに名前の変わった勘定科目で戻した',
      (current) => [
        { action: 'delete', before: renamed(current), after: null },
        { action: 'restore', before: null, after: current },
      ],
      false,
    ],
    [
      '訂正したあとに、消して戻した',
      (current) => [
        { action: 'edit', before: other(current), after: current },
        { action: 'delete', before: current, after: null },
        { action: 'restore', before: null, after: current },
      ],
      true,
    ],
  ])('%s伝票', (_label, changes, isCorrected) => {
    expect(correctedNos(withRentHistory(changes))).toEqual(isCorrected ? [2] : [])
  })

  function renamed(current: VoucherSnapshot): VoucherSnapshot {
    const copy = structuredClone(current)
    const debit = copy.lines[0].debit
    if (debit === null || debit.accountId === null) throw new Error('1行目の借方がない')
    debit.accountName = '架空の前の名前'
    return copy
  }

  it('訂正した伝票の、すべての行が訂正済になり、合計と件数は変わらない', () => {
    const corrected = journalOf(withRentHistory((current) => [{ action: 'edit', before: other(current), after: current }]), month(2), null, 'no')
    const plain = journalOf(createLedgerYear(), month(2), null, 'no')

    expect(corrected.rows.filter((row) => row.no === 2).map((row) => row.isCorrected)).toEqual([true, true, true])
    expect([corrected.debitTotal, corrected.creditTotal, corrected.voucherCount]).toEqual([plain.debitTotal, plain.creditTotal, plain.voucherCount])
  })
})

describe('並び', () => {
  it('日付順では、同じ日付は no の順、決算整理は最後に並ぶ', () => {
    const year = createLedgerYear()
    expect(rowNos(journalOf(year, ALL, null, 'date'))).toEqual([1, 9, 10, 11, 2, 2, 2, 4, 5, 6, 12, 7, 8])
  })

  it('入力順では、配列の順ではなく no の順に並ぶ', () => {
    const year = createLedgerYear()
    // 配列では no11 が no10 より先にある
    expect(rowNos(journalOf(year, ALL, null, 'no'))).toEqual([1, 2, 2, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12])
  })

  it('伝票の中の行は、伝票の行の順のまま並ぶ', () => {
    const year = createLedgerYear()
    for (const order of ['date', 'no'] as const) {
      const texts = journalOf(year, month(2), null, order)
        .rows.filter((row) => row.no === 2)
        .map((row) => row.text)
      expect(texts).toEqual(['家賃', '文房具', ''])
    }
  })
})

describe('期間での絞り込み', () => {
  it('月で絞ると、その月の伝票の行だけになる', () => {
    const year = createLedgerYear()
    expect(rowNos(journalOf(year, month(2), null, 'date'))).toEqual([10, 11, 2, 2, 2])
  })

  it('決算整理の期間には決算整理の伝票だけが入り、12月には決算整理の伝票が入らない', () => {
    const year = createLedgerYear()
    expect(rowNos(journalOf(year, CLOSING, null, 'date'))).toEqual([7, 8])
    expect(rowNos(journalOf(year, month(12), null, 'date'))).toEqual([12])
  })

  it('入力順でも、期間で絞る', () => {
    const year = createLedgerYear()
    expect(rowNos(journalOf(year, month(2), null, 'no'))).toEqual([2, 2, 2, 10, 11])
  })
})

describe('科目での絞り込み', () => {
  it('1つの科目で絞ると、その科目を借方か貸方に持つ行だけになる', () => {
    const year = createLedgerYear()
    const rows = journalOf(year, ALL, ACCOUNT.ordinaryDeposit, 'date').rows
    expect(rows.map((row) => row.no)).toEqual([1, 9, 2, 5, 6, 12])
    for (const row of rows) {
      expect([row.debit?.accountId, row.credit?.accountId]).toContain(ACCOUNT.ordinaryDeposit)
    }
  })

  it('行の単位で絞り、同じ伝票の、その科目を持たない行は出さない', () => {
    const year = createLedgerYear()
    // no2 の3行のうち、消耗品費を持つのは2行目だけ
    const rows = journalOf(year, month(2), ACCOUNT.supplies, 'date').rows
    expect(rows.map((row) => ({ no: row.no, text: row.text }))).toEqual([
      { no: 10, text: '見本の文房具' },
      { no: 2, text: '文房具' },
    ])
  })

  it('科目を指定しないと、すべての行を出す', () => {
    const year = createLedgerYear()
    expect(journalOf(year, ALL, null, 'date').rows).toHaveLength(13)
  })
})

describe('合計と件数', () => {
  it('全期間では、借方金額の合計と貸方金額の合計が等しく、件数は伝票の数', () => {
    const year = createLedgerYear()
    const journal = journalOf(year, ALL, null, 'date')
    expect(journal.debitTotal).toBe(355240)
    expect(journal.creditTotal).toBe(355240)
    // 行は13行、伝票は11件
    expect(journal.voucherCount).toBe(11)
  })

  it('月で絞ると、合計と件数はその月の分になる', () => {
    const year = createLedgerYear()
    const journal = journalOf(year, month(2), null, 'date')
    expect(journal.debitTotal).toBe(75100)
    expect(journal.creditTotal).toBe(75100)
    // 行は5行、伝票は3件
    expect(journal.voucherCount).toBe(3)
  })

  it('科目で絞ると、合計は出した行の金額を足したもので、件数は出した行を持つ伝票の数', () => {
    const year = createLedgerYear()
    const journal = journalOf(year, month(2), ACCOUNT.supplies, 'date')
    // no10: 借方 800・貸方 800、no2 の2行目: 借方 3,300・貸方なし
    expect(journal.debitTotal).toBe(4100)
    expect(journal.creditTotal).toBe(800)
    expect(journal.voucherCount).toBe(2)
  })

  it('1つの伝票で絞った科目を持つ行が2つあっても、件数は1件と数える', () => {
    const year = createLedgerYear()
    year.vouchers.push(createTwoLineDepositVoucher())
    const journal = journalOf(year, month(6), ACCOUNT.ordinaryDeposit, 'date')
    expect(journal.rows).toHaveLength(2)
    expect(journal.voucherCount).toBe(1)
    expect(journal.debitTotal).toBe(1500)
    expect(journal.creditTotal).toBe(1500)
  })

  it('並びを変えても、合計と件数は変わらない', () => {
    const year = createLedgerYear()
    const byDate = journalOf(year, ALL, ACCOUNT.ordinaryDeposit, 'date')
    const byNo = journalOf(year, ALL, ACCOUNT.ordinaryDeposit, 'no')
    expect({ debitTotal: byNo.debitTotal, creditTotal: byNo.creditTotal, voucherCount: byNo.voucherCount }).toEqual({
      debitTotal: byDate.debitTotal,
      creditTotal: byDate.creditTotal,
      voucherCount: byDate.voucherCount,
    })
  })
})

describe('入力途中の伝票', () => {
  it('入力途中の伝票は、科目と金額がすべて入っていても、行・合計・件数に入らない', () => {
    const base = createLedgerYear()
    const withDrafts = createLedgerYear()
    withDrafts.vouchers.push(createDraftVoucher('v_9k3m7x1c5v2n', 13, '2024-01-15', false))
    withDrafts.vouchers.push(createDraftVoucher('v_2n6m9x4c8v1k', 14, '2024-12-31', true))
    withDrafts.vouchers.push(createDraftVoucher('v_7d3x5c9v1n2k', 15, null, false))
    for (const period of [ALL, CLOSING, month(1), month(12)]) {
      for (const accountId of [null, ACCOUNT.ordinaryDeposit]) {
        for (const order of ['date', 'no'] as const) {
          expect(journalOf(withDrafts, period, accountId, order)).toEqual(journalOf(base, period, accountId, order))
        }
      }
    }
  })

  it('見本の帳簿の入力途中の伝票（no3）は、行に出ない', () => {
    const year = createLedgerYear()
    expect(rowNos(journalOf(year, ALL, null, 'no'))).not.toContain(3)
  })
})

describe('整数と引数', () => {
  it('金額・合計・件数はすべて整数', () => {
    const year = createLedgerYear()
    for (const period of [ALL, CLOSING, month(2)]) {
      const journal = journalOf(year, period, null, 'date')
      const amounts = journal.rows.flatMap((row) => [row.debit?.amount, row.credit?.amount]).filter((value) => value !== undefined)
      for (const value of [...amounts, journal.debitTotal, journal.creditTotal, journal.voucherCount]) {
        expect(Number.isInteger(value)).toBe(true)
      }
    }
  })

  it('引数のその年の帳簿のファイルを書き換えない', () => {
    const year = createLedgerYear()
    journalOf(year, ALL, null, 'date')
    journalOf(year, ALL, null, 'no')
    journalOf(year, CLOSING, ACCOUNT.ordinaryDeposit, 'no')
    expect(year).toEqual(createLedgerYear())
  })
})

// 表の伝票のまとまり（番号・日付・印・記帳日を、まとまりの最初の行にだけ出すため）。
describe('伝票のまとまり', () => {
  it('続けて並ぶ同じ伝票の行を1つにまとめ、行の並びは変えない', () => {
    const journal = journalOf(createLedgerYear(), month(2), null, 'date')
    const groups = groupJournalRows(journal.rows)
    expect(groups.map((group) => [group.no, group.rows.map((row) => row.lineNo)])).toEqual([
      [10, [1]],
      [11, [1]],
      [2, [1, 2, 3]],
    ])
    expect(groups.flatMap((group) => group.rows)).toEqual(journal.rows)
  })

  it('まとまりは、伝票の id・種類・番号・日付・印・記帳日を持つ', () => {
    const [group] = groupJournalRows(journalOf(createLedgerYear(), CLOSING, null, 'no').rows)
    expect(group).toMatchObject({ kind: expect.any(String), no: 7, date: '2024-12-31', isClosing: true, isCorrected: false })
    expect(group?.voucherId).toBe(group?.rows[0]?.voucherId)
    expect(group?.enteredDate).toBe(group?.rows[0]?.enteredDate)
  })

  it('勘定科目で絞って伝票の1行目が出ないときは、出した中で最初の行からまとまりを作る', () => {
    const groups = groupJournalRows(journalOf(createLedgerYear(), month(2), ACCOUNT.cash, 'no').rows)
    expect(groups.map((group) => [group.no, group.rows.map((row) => row.lineNo)])).toEqual([
      [2, [3]],
      [11, [1]],
    ])
  })

  it('行が無ければ、まとまりも無い', () => {
    expect(groupJournalRows([])).toEqual([])
  })
})

// order「人が決めたこと」。勘定科目で絞るときに選べる勘定科目。
describe('選べる勘定科目', () => {
  it('期間に確定した仕訳のある勘定科目を、年度の勘定科目の一覧の順で、一覧の名前で返す', () => {
    const year = createLedgerYear()
    year.accounts = year.accounts.map((account) => (account.id === ACCOUNT.rent ? { ...account, name: '地代家賃（一覧）' } : account))
    expect(listJournalAccountChoices(year, month(2))).toEqual([
      { accountId: ACCOUNT.cash, accountName: '現金' },
      { accountId: ACCOUNT.ordinaryDeposit, accountName: '普通預金' },
      { accountId: ACCOUNT.unpaid, accountName: '未払金' },
      { accountId: ACCOUNT.sales, accountName: '売上高' },
      { accountId: ACCOUNT.supplies, accountName: '消耗品費' },
      { accountId: ACCOUNT.rent, accountName: '地代家賃（一覧）' },
    ])
  })

  it('入力途中の伝票の勘定科目は入れない', () => {
    const year = createLedgerYear()
    year.vouchers.push(createDraftVoucher('v_9k3m7x1c5v2n', 13, '2024-11-15', false))
    expect(listJournalAccountChoices(year, month(11))).toEqual([])
  })

  it('選べる勘定科目は、画面の行に出る勘定科目と同じ', () => {
    const year = createLedgerYear()
    for (const period of [ALL, CLOSING, month(1), month(2), month(12)]) {
      const rows = journalOf(year, period, null, 'no').rows
      const used = new Set(rows.flatMap((row) => [row.debit?.accountId, row.credit?.accountId]))
      const choices = listJournalAccountChoices(year, period).map((choice) => choice.accountId)
      expect(new Set(choices)).toEqual(new Set([...used].filter((id) => id !== undefined)))
    }
  })
})

// 要件定義.md 5.6「CSV の書き出し」の仕訳日記帳の列と値。囲みと行の区切りは buildCsv（tests/io-csv.test.ts）で確かめる。
describe('CSV の行', () => {
  const HEADER = ['番号', '日付', '決算整理', '訂正済', '借方科目', '借方補助科目', '借方金額', '貸方科目', '貸方補助科目', '貸方金額', '摘要', '記帳日']

  // 値は文字にそろえて比べる（金額を数で持つか文字で持つかは決めない）
  const csvOf = (journal: Journal): string[][] => buildJournalCsvRows(journal).map((row) => row.map(String))

  // 伝票を訂正したことにする（見本の no2・no8 の訂正の履歴を足す）
  function withCorrected(year: YearFile, nos: number[]): YearFile {
    const history = nos.map((no, index) => {
      const voucher = year.vouchers.find((item) => item.no === no)
      if (voucher === undefined) throw new Error(`no${no} の伝票がない`)
      const { date, closing, draft, enteredAt, businessPercent, lines } = structuredClone(voucher)
      const after: VoucherSnapshot = { date, closing, draft, enteredAt, businessPercent, lines }
      return {
        seq: index + 1,
        at: '2024-12-05T10:00:00+09:00',
        by: 'd_4h8s2k9w1m3p',
        target: 'voucher',
        cause: 'input',
        batch: null,
        id: voucher.id,
        no,
        action: 'edit',
        before: { ...after, date: '2024-01-02' },
        after,
      }
    }) as HistoryEntry[]
    return { ...year, history }
  }

  it('1行目は列の名前で、そのあとに出した行ごとに1行。番号・日付・記帳日はどの行にも入れ、日付は年付き、金額はカンマ無し', () => {
    const journal = journalOf(createLedgerYear(), month(2), null, 'date')
    expect(csvOf(journal)).toEqual([
      HEADER,
      ['10', '2024/02/10', '', '', '消耗品費', '', '800', '未払金', '', '800', '見本の文房具', '2024/12/01'],
      ['11', '2024/02/10', '', '', '売上高', '', '1000', '現金', '', '1000', '見本の返金', '2024/12/01'],
      ['2', '2024/02/29', '', '', '地代家賃', '', '70000', '普通預金', 'A銀行', '70000', '家賃', '2024/01/21'],
      ['2', '2024/02/29', '', '', '消耗品費', '', '3300', '', '', '', '文房具', '2024/01/21'],
      ['2', '2024/02/29', '', '', '', '', '', '現金', '', '3300', '', '2024/01/21'],
    ])
  })

  it('合計の行は入れず、行の数と並びは画面に出す行（Journal の rows）と同じ', () => {
    for (const order of ['date', 'no'] as const) {
      const journal = journalOf(createLedgerYear(), ALL, ACCOUNT.ordinaryDeposit, order)
      const [, ...rows] = csvOf(journal)
      expect(rows.map((row) => Number(row[0]))).toEqual(journal.rows.map((row) => row.no))
    }
  })

  it('記帳日は、年度と同じ年でも違う年でも、年付きの形', () => {
    const year = createLedgerYear()
    year.vouchers = year.vouchers.map((voucher) => (voucher.no === 1 ? { ...voucher, enteredAt: '2025-01-12T10:00:00+09:00' } : voucher))
    const [, ...rows] = csvOf(journalOf(year, month(1), null, 'no'))
    expect(rows.map((row) => [row[0], row[11]])).toEqual([
      ['1', '2025/01/12'],
      ['9', '2024/12/01'],
    ])
  })

  it('「決算整理」「訂正済」の列は、その文字か空で、伝票の最初の行にだけ入れる', () => {
    const year = withCorrected(createLedgerYear(), [2, 8])
    const marks = (period: Period) =>
      csvOf(journalOf(year, period, null, 'no'))
        .slice(1)
        .map((row) => [row[0], row[2], row[3]])
    expect(marks(month(2))).toEqual([
      ['2', '', '訂正済'],
      ['2', '', ''],
      ['2', '', ''],
      ['10', '', ''],
      ['11', '', ''],
    ])
    expect(marks(CLOSING)).toEqual([
      ['7', '決算整理', ''],
      ['8', '決算整理', '訂正済'],
    ])
  })

  it('勘定科目で絞って伝票の1行目が出ないときは、出した中で最初の行に印を入れる', () => {
    const year = withCorrected(createLedgerYear(), [2])
    // no2 の3行のうち、消耗品費を持つのは2行目だけ
    const [, ...rows] = csvOf(journalOf(year, month(2), ACCOUNT.supplies, 'no'))
    expect(rows.map((row) => [row[0], row[3], row[10]])).toEqual([
      ['2', '訂正済', '文房具'],
      ['10', '', '見本の文房具'],
    ])
  })

  it('出す行が無ければ、列の名前の行だけ', () => {
    expect(csvOf(journalOf(createLedgerYear(), month(11), null, 'date'))).toEqual([HEADER])
  })
})
