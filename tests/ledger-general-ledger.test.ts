import { describe, expect, it } from 'vitest'
import { buildGeneralLedgerCsvRows, groupGeneralLedgerRows, listGeneralLedgerAccounts, searchGeneralLedgerAccounts } from '@core/ledger'
import type { GeneralLedgerRow, Period } from '@core/ledger'
import type { Voucher, VoucherEntry, YearFile } from '@core/model'
import { ACCOUNT } from './fixtures/sampleBook'
import { createLedgerYear } from './fixtures/ledgerBook'

// 総勘定元帳（Issue 旧#12、order「作るもの」「人が決めたこと」、要件定義.md 5.6「CSV の書き出し」）。
// 左の一覧に出す勘定科目、探す欄で出す勘定科目、CSV の行を確かめる。
// 「すべての勘定科目」の CSV に入れる勘定科目は、左の一覧の初めの状態と同じ（人が決めたこと。質問 5f564fc5 の回答2）。
// 決算整理の合計の行の文言は「決算整理合計」（同じ回答の4）。
// 期待値は tests/fixtures/ledgerBook.ts の伝票から手で計算したもの。

const ALL: Period = { type: 'all' }
const month = (value: number): Period => ({ type: 'month', month: value })

// 水道光熱費は、見本の帳簿の伝票に無く、開始残高も無い
const UTILITIES = ACCOUNT.utilities

function plainEntry(accountId: string, accountName: string, amount: number): VoucherEntry {
  return { accountId, accountName, subAccountId: null, subAccountName: null, amount }
}

function voucherOf(id: string, no: number, date: string, options: { isDraft: boolean; isClosing: boolean }, lines: Voucher['lines']): Voucher {
  return {
    id,
    no,
    date,
    closing: options.isClosing,
    kind: 'transfer',
    draft: options.isDraft,
    origin: null,
    lines,
    createdAt: '2024-12-01T10:00:00+09:00',
    enteredAt: '2024-12-01T10:00:00+09:00',
    businessPercent: null,
    updatedAt: '2024-12-01T10:00:00+09:00',
  } as Voucher
}

// 水道光熱費だけを使う、入力途中の伝票（科目と金額はすべて入っている）
function withDraftUtilities(year: YearFile): YearFile {
  year.vouchers.push(
    voucherOf('v_9k3m7x1c5v2n', 13, '2024-03-15', { isDraft: true, isClosing: false }, [
      { debit: plainEntry(UTILITIES, '水道光熱費', 4000), credit: plainEntry(ACCOUNT.cash, '現金', 4000), text: '架空の電気代' },
    ]),
  )
  return year
}

// 決算整理でない12月31日に、地代家賃の記入を足す（12月の合計と決算整理の合計が両方出る）
function withDecemberRent(year: YearFile): YearFile {
  year.vouchers.push(
    voucherOf('v_5n2m8x1c6v3k', 13, '2024-12-31', { isDraft: false, isClosing: false }, [
      { debit: plainEntry(ACCOUNT.rent, '地代家賃', 7000), credit: plainEntry(ACCOUNT.cash, '現金', 7000), text: '見本の12月の家賃' },
    ]),
  )
  return year
}

describe('左の一覧の勘定科目', () => {
  it('確定した仕訳か開始残高のある勘定科目だけを、勘定科目の一覧の順に、仕訳の件数と一覧の名前で返す', () => {
    const year = createLedgerYear()
    year.accounts = year.accounts.map((account) => (account.id === ACCOUNT.rent ? { ...account, name: '地代家賃（一覧）' } : account))

    // 元入金は仕訳が無く、開始残高だけがある。水道光熱費などの、仕訳も開始残高も無い勘定科目は出ない
    expect(listGeneralLedgerAccounts(year, ALL)).toEqual([
      { accountId: ACCOUNT.cash, accountName: '現金', count: 2 },
      { accountId: ACCOUNT.ordinaryDeposit, accountName: '普通預金', count: 6 },
      { accountId: ACCOUNT.ownerDraw, accountName: '事業主貸', count: 1 },
      { accountId: ACCOUNT.equipment, accountName: '工具器具備品', count: 1 },
      { accountId: ACCOUNT.unpaid, accountName: '未払金', count: 3 },
      { accountId: ACCOUNT.capital, accountName: '元入金', count: 0 },
      { accountId: ACCOUNT.sales, accountName: '売上高', count: 4 },
      { accountId: ACCOUNT.communication, accountName: '通信費', count: 2 },
      { accountId: ACCOUNT.supplies, accountName: '消耗品費', count: 2 },
      { accountId: ACCOUNT.depreciation, accountName: '減価償却費', count: 1 },
      { accountId: ACCOUNT.rent, accountName: '地代家賃（一覧）', count: 2 },
    ])
  })

  it('入力途中の伝票にだけある勘定科目は出さず、件数にも入力途中の伝票を数えない', () => {
    const base = createLedgerYear()
    const withDraft = withDraftUtilities(createLedgerYear())

    expect(listGeneralLedgerAccounts(withDraft, ALL)).toEqual(listGeneralLedgerAccounts(base, ALL))
    expect(listGeneralLedgerAccounts(withDraft, ALL).map((item) => item.accountId)).not.toContain(UTILITIES)
  })

  it('件数は、選んだ期間の確定した伝票の数', () => {
    const year = createLedgerYear()
    const countOf = (period: Period, accountId: string) => listGeneralLedgerAccounts(year, period).find((item) => item.accountId === accountId)?.count

    // 2月: 現金は no2・no11、普通預金は no2、売上高は no11
    expect([countOf(month(2), ACCOUNT.cash), countOf(month(2), ACCOUNT.ordinaryDeposit), countOf(month(2), ACCOUNT.sales)]).toEqual([2, 1, 1])
  })
})

// 選んだ期間の開始残高（年度の開始残高 + 期間より前の確定した伝票の増減）のある勘定科目も、左の一覧に入れる（元帳の前期繰越と同じ計算）。
// 通信費は、年度の開始残高が0で、no1（1/20、5,500）と no4（3/5、カードの利用 1,320）だけがある
describe('期間の開始残高のある勘定科目', () => {
  const communicationOf = (year: YearFile, period: Period) => listGeneralLedgerAccounts(year, period).find((item) => item.accountId === ACCOUNT.communication)
  // 通信費の CSV の、期首（前期繰越）の行の残高
  const openingOf = (year: YearFile, period: Period) => buildGeneralLedgerCsvRows(year, period, [ACCOUNT.communication])[1][9]

  it('2月: 1月の仕訳だけがある通信費は、件数0で、勘定科目の一覧の順の位置に入り、前期繰越は 5,500', () => {
    const year = createLedgerYear()
    const ids = listGeneralLedgerAccounts(year, month(2)).map((item) => item.accountId)

    expect(communicationOf(year, month(2))).toEqual({ accountId: ACCOUNT.communication, accountName: '通信費', count: 0 })
    expect(ids).toEqual(year.accounts.map((account) => account.id).filter((id) => ids.includes(id)))
    expect(openingOf(year, month(2))).toBe('5500')
  })

  it('決算整理: 通常の取引の 5,500 と 1,320 が前期繰越になり、件数0で入る。全期間は件数2', () => {
    const year = createLedgerYear()

    expect(communicationOf(year, { type: 'closing' })?.count).toBe(0)
    expect(openingOf(year, { type: 'closing' })).toBe('6820')
    expect(communicationOf(year, ALL)?.count).toBe(2)
    expect(openingOf(year, ALL)).toBe('0')
  })

  it('2月: 通信費の仕訳が3月より後だけなら入れない（前期繰越は0）', () => {
    const year = createLedgerYear()
    year.vouchers = year.vouchers.map((voucher) => (voucher.no === 1 ? { ...voucher, date: '2024-03-20' } : voucher))

    expect(communicationOf(year, month(2))).toBeUndefined()
    expect(openingOf(year, month(2))).toBe('0')
  })

  it('期間より前の伝票が入力途中なら、開始残高に入れず、一覧にも入れない', () => {
    const year = createLedgerYear()
    year.vouchers = year.vouchers.map((voucher) => (voucher.no === 1 ? ({ ...voucher, draft: true } as Voucher) : voucher))

    expect(communicationOf(year, month(2))).toBeUndefined()
  })
})

describe('探す欄で出す勘定科目', () => {
  it('KANA（英字）で探すと、仕訳も開始残高も無い勘定科目も出し、件数は0', () => {
    const year = createLedgerYear()

    expect(searchGeneralLedgerAccounts(year, ALL, 'suidou')).toEqual([{ accountId: UTILITIES, accountName: '水道光熱費', count: 0 }])
  })

  it('名前で探せ、仕訳のある勘定科目はその件数で出す', () => {
    const year = createLedgerYear()

    expect(searchGeneralLedgerAccounts(year, ALL, '地代')).toEqual([{ accountId: ACCOUNT.rent, accountName: '地代家賃', count: 2 }])
  })

  it('入力途中の伝票にだけある勘定科目も、探せば件数0で出す', () => {
    const year = withDraftUtilities(createLedgerYear())

    expect(searchGeneralLedgerAccounts(year, ALL, 'suidou')).toEqual([{ accountId: UTILITIES, accountName: '水道光熱費', count: 0 }])
  })

  it('当たる勘定科目が無ければ、空', () => {
    expect(searchGeneralLedgerAccounts(createLedgerYear(), ALL, '架空の勘定科目')).toEqual([])
  })
})

describe('行のまとまり', () => {
  const entry = (voucherId: string, no: number, isClosing: boolean, text: string): GeneralLedgerRow => ({
    type: 'entry',
    voucherId,
    kind: 'transfer',
    no,
    date: '2024-12-31',
    isClosing,
    counterpartName: '売上高',
    subAccountName: null,
    text,
    debit: 1000,
    credit: null,
    balance: 1000,
  })

  it('続けて並ぶ同じ伝票の記入を1つのまとまりにし、期首・合計の行は1行で1つにする', () => {
    const rows: GeneralLedgerRow[] = [
      { type: 'opening', text: '前期繰越', balance: 0 },
      entry('v_a', 9, true, '1行目'),
      entry('v_a', 9, true, '2行目'),
      entry('v_b', 10, false, '別の伝票'),
      { type: 'summary', text: '決算整理合計', debitTotal: 3000, creditTotal: 0 },
    ]

    expect(groupGeneralLedgerRows(rows)).toEqual([
      rows[0],
      { type: 'voucher', voucherId: 'v_a', kind: 'transfer', no: 9, date: '2024-12-31', isClosing: true, rows: [rows[1], rows[2]] },
      { type: 'voucher', voucherId: 'v_b', kind: 'transfer', no: 10, date: '2024-12-31', isClosing: false, rows: [rows[3]] },
      rows[4],
    ])
  })
})

// 要件定義.md 5.6「CSV の書き出し」の総勘定元帳の列。囲みと行の区切りは buildCsv（tests/io-csv.test.ts）と画面のテストで確かめる。
describe('CSV の行', () => {
  const HEADER = ['勘定科目', '番号', '日付', '決算整理', '相手科目', '補助科目', '摘要', '借方', '貸方', '残高']

  // 値は文字にそろえて比べる（金額を数で持つか文字で持つかは決めない）
  const csvOf = (year: YearFile, period: Period, accountIds: string[]): string[][] =>
    buildGeneralLedgerCsvRows(year, period, accountIds).map((row) => row.map(String))

  // 期首・合計の行のうち、決めてある列だけを取り出す。
  // 期首の行の日付の列と、合計の行の「決算整理」の列は、要件定義.md・見本・人の決めたことのどれにも無いので比べない。
  // 合計の行の借方・貸方は、0 を「0」と書くか空にするかを決めていないので、数にして比べる。
  function summaryOf(row: string[]) {
    return {
      account: row[0],
      no: row[1],
      counterpart: row[4],
      subAccount: row[5],
      text: row[6],
      debit: Number(row[7]),
      credit: Number(row[8]),
      balance: row[9],
    }
  }

  it('1行目は列の名前。期首（前期繰越）・日付順の記入・月の合計・決算整理合計・全体の合計の行を、画面と同じ並びで出す', () => {
    const year = withDecemberRent(createLedgerYear())
    const [header, opening, no2, february, no13, december, no7, closing, total, ...rest] = csvOf(year, ALL, [ACCOUNT.rent])

    expect(header).toEqual(HEADER)
    expect(rest).toEqual([])
    // 地代家賃の開始残高は0
    expect(summaryOf(opening)).toEqual({ account: '地代家賃', no: '', counterpart: '', subAccount: '', text: '前期繰越', debit: 0, credit: 0, balance: '0' })
    expect([opening[7], opening[8]]).toEqual(['', ''])
    // no2 の貸方は普通預金と現金なので「諸口」
    expect(no2).toEqual(['地代家賃', '2', '2024/02/29', '', '諸口', '', '家賃', '70000', '', '70000'])
    expect(summaryOf(february)).toEqual({ account: '地代家賃', no: '', counterpart: '', subAccount: '', text: '2月合計', debit: 70000, credit: 0, balance: '' })
    expect(no13).toEqual(['地代家賃', '13', '2024/12/31', '', '現金', '', '見本の12月の家賃', '7000', '', '77000'])
    expect(summaryOf(december)).toEqual({ account: '地代家賃', no: '', counterpart: '', subAccount: '', text: '12月合計', debit: 7000, credit: 0, balance: '' })
    // 決算整理の伝票は、同じ12月31日でも「決算整理」の列に入れ、12月とは別の「決算整理合計」にまとめる
    expect(no7).toEqual(['地代家賃', '7', '2024/12/31', '決算整理', '事業主貸', '', '家賃の家事分', '', '49000', '28000'])
    expect(summaryOf(closing)).toEqual({ account: '地代家賃', no: '', counterpart: '', subAccount: '', text: '決算整理合計', debit: 0, credit: 49000, balance: '' })
    expect(summaryOf(total)).toEqual({ account: '地代家賃', no: '', counterpart: '', subAccount: '', text: '合計', debit: 77000, credit: 49000, balance: '' })
  })

  it('記入の行の補助科目は、その勘定科目の側の補助科目で、付けていない記入は空', () => {
    const year = createLedgerYear()
    const entries = csvOf(year, ALL, [ACCOUNT.ordinaryDeposit]).filter((row) => row[1] !== '' && row[1] !== '番号')

    expect(entries.map((row) => [row[1], row[4], row[5], row[7], row[8], row[9]])).toEqual([
      ['1', '通信費', 'A銀行', '', '5500', '1294500'],
      ['9', '売上高', '', '33000', '', '1327500'],
      ['2', '諸口', 'A銀行', '', '70000', '1257500'],
      ['5', '未払金', 'A銀行', '', '1320', '1256180'],
      ['6', '売上高', 'B銀行', '110000', '', '1366180'],
      ['12', '売上高', 'B銀行', '20000', '', '1386180'],
    ])
  })

  it('期間で絞ると、期首はその期間の開始残高になり、その期間の記入と合計だけを出す', () => {
    const year = createLedgerYear()
    const [, opening, ...rows] = csvOf(year, month(2), [ACCOUNT.ordinaryDeposit])

    // 2月の期首 = 1,300,000 − 5,500 + 33,000
    expect(summaryOf(opening).balance).toBe('1327500')
    expect(rows.map((row) => [row[1], row[6]])).toEqual([
      ['2', '家賃'],
      ['', '2月合計'],
      ['', '合計'],
    ])
  })

  it('勘定科目を2つ以上渡すと、列の名前の行は1つだけで、渡した順に勘定科目ごとの行を続ける', () => {
    const year = createLedgerYear()
    const rows = csvOf(year, month(2), [ACCOUNT.cash, ACCOUNT.capital])

    expect(rows.filter((row) => row[0] === '勘定科目')).toEqual([HEADER])
    // 現金: 期首・no11（2/10）・no2（2/29）・2月合計・合計。元入金: 仕訳が無いので期首と合計だけ
    expect(rows.slice(1).map((row) => [row[0], row[1], row[6]])).toEqual([
      ['現金', '', '前期繰越'],
      ['現金', '11', '見本の返金'],
      ['現金', '2', ''],
      ['現金', '', '2月合計'],
      ['現金', '', '合計'],
      ['元入金', '', '前期繰越'],
      ['元入金', '', '合計'],
    ])
  })

  it('勘定科目の名前はその年の帳簿のファイルの一覧の名前', () => {
    const year = createLedgerYear()
    year.accounts = year.accounts.map((account) => (account.id === ACCOUNT.capital ? { ...account, name: '元入金（一覧）' } : account))

    expect(csvOf(year, ALL, [ACCOUNT.capital]).slice(1).map((row) => row[0])).toEqual(['元入金（一覧）', '元入金（一覧）'])
  })

  it('入力途中の伝票は、行にも合計にも入らない', () => {
    const base = createLedgerYear()
    const withDraft = withDraftUtilities(createLedgerYear())

    expect(csvOf(withDraft, ALL, [ACCOUNT.cash])).toEqual(csvOf(base, ALL, [ACCOUNT.cash]))
  })

  it('引数のその年の帳簿のファイルを書き換えない', () => {
    const year = createLedgerYear()
    csvOf(year, ALL, [ACCOUNT.rent, ACCOUNT.ordinaryDeposit])
    listGeneralLedgerAccounts(year, ALL)
    searchGeneralLedgerAccounts(year, ALL, 'suidou')

    expect(year).toEqual(createLedgerYear())
  })
})
