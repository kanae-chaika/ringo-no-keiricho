import { describe, expect, it } from 'vitest'
import { filterDescriptionRows, listDescriptionAccountChoices, listDescriptionRows } from '@core/ledger'
import type { DescriptionRow } from '@core/ledger'
import type { Description, YearFile } from '@core/model'
import { EMPTY_ENTRY, accountByName, confirmedVoucher, createInputYear, draftVoucher, entry } from './fixtures/inputBook'

// 摘要の画面の一覧の行（要件定義.md 5.8「摘要の画面の動き」、order の人の回答1〜5）。
// 使った回数は、その帳簿の確定した伝票の行の数。よく使う勘定科目は相手科目を数え、多い順に2つまで。
// 出納帳の伝票では現預金でない側を数え（両側が現預金なら両側）、出納帳以外の伝票では借方と貸方の両方を数える。

const DESCRIPTIONS: Description[] = [
  { id: 't_aaaaaaaaaaa1', text: '架空の定期便', kana: 'TEIKIBIN' },
  { id: 't_aaaaaaaaaaa2', text: '1月分', kana: '1GATSU' },
  { id: 't_aaaaaaaaaaa3', text: '架空の会費', kana: 'KAIHI' },
  { id: 't_aaaaaaaaaaa4', text: '架空の振込料', kana: 'FURIKOMI' },
]

// 確定した伝票の行（摘要 / 伝票の種類 / 借方 / 貸方）
//   架空の定期便（登録）: 出納帳 通信費/現金 1、地代家賃/現金 2、消耗品費/現金 1 → 4回。相手は 地代家賃2・通信費1・消耗品費1
//   1月分（登録）: 使っていない → 0回
//   架空の会費（登録）: 振替 通信費/未払金 1 → 1回。相手は 未払金・通信費
//   架空の振込料（登録）: 振替 支払手数料/普通預金 1 → 1回。相手は 普通預金・支払手数料
//   架空の切手（登録に無い）: 出納帳 通信費/現金 3 → 3回
//   架空の回線（登録に無い）: 出納帳 通信費/現金 1 → 1回
//   架空の引き出し（登録に無い）: 出納帳 普通預金/現金 1 → 1回。両側が現預金なので、相手は 現金・普通預金
// 入力途中の伝票（数えない）: 架空の回線 2、入力途中の摘要 1。摘要が空の行は行にしない。
function createDescriptionYear(): YearFile {
  const year = createInputYear()
  let no = 0
  const next = (kind: 'cashbook' | 'transfer') => {
    no += 1
    return { id: `v_${String(no).padStart(12, 'a')}`, no, date: '2026-02-01', kind }
  }
  const cashbook = (debitName: string, creditName: string, text: string) => confirmedVoucher(next('cashbook'), entry(year, debitName, 1000), entry(year, creditName, 1000), text)
  const transfer = (debitName: string, creditName: string, text: string) => confirmedVoucher(next('transfer'), entry(year, debitName, 1000), entry(year, creditName, 1000), text)
  const draft = (text: string) => {
    const account = accountByName(year, '消耗品費')
    return draftVoucher({ ...next('cashbook'), date: null }, { ...EMPTY_ENTRY, accountId: account.id, accountName: account.name }, EMPTY_ENTRY, text)
  }
  return {
    ...year,
    vouchers: [
      cashbook('通信費', '現金', '架空の切手'),
      cashbook('通信費', '現金', '架空の定期便'),
      cashbook('通信費', '現金', '架空の回線'),
      cashbook('地代家賃', '現金', '架空の定期便'),
      cashbook('通信費', '現金', '架空の切手'),
      cashbook('地代家賃', '現金', '架空の定期便'),
      cashbook('消耗品費', '現金', '架空の定期便'),
      cashbook('通信費', '現金', '架空の切手'),
      transfer('通信費', '未払金', '架空の会費'),
      transfer('支払手数料', '普通預金', '架空の振込料'),
      cashbook('普通預金', '現金', '架空の引き出し'),
      cashbook('消耗品費', '現金', ''),
      draft('架空の回線'),
      draft('架空の回線'),
      draft('入力途中の摘要'),
    ],
  }
}

function summary(rows: readonly DescriptionRow[]) {
  return rows.map((row) => ({ text: row.text, isRegistered: row.isRegistered, count: row.count, counterpartNames: row.counterpartNames }))
}

function rowOf(rows: readonly DescriptionRow[], text: string): DescriptionRow {
  const found = rows.filter((row) => row.text === text)
  if (found.length !== 1) throw new Error(`「${text}」の行が${found.length}個ある（1個のはず）`)
  return found[0]
}

describe('摘要の画面の一覧の行', () => {
  it('登録の行を回数の多い順（同じ回数なら登録の順）に並べ、そのあとに「履歴から」の行を回数の多い順に並べる', () => {
    const rows = listDescriptionRows(DESCRIPTIONS, createDescriptionYear())

    expect(rows.map((row) => row.text)).toEqual(['架空の定期便', '架空の会費', '架空の振込料', '1月分', '架空の切手', '架空の回線', '架空の引き出し'])
  })

  it('登録の行は ID と KANA を持ち、「履歴から」の行は ID を持たない', () => {
    const rows = listDescriptionRows(DESCRIPTIONS, createDescriptionYear())

    expect(rowOf(rows, '架空の定期便')).toMatchObject({ id: 't_aaaaaaaaaaa1', kana: 'TEIKIBIN', isRegistered: true })
    expect(rowOf(rows, '架空の切手')).toMatchObject({ id: null, kana: '', isRegistered: false })
  })

  it('使った回数は確定した伝票の行の数で、入力途中の伝票は数えない。使っていなければ0', () => {
    const rows = listDescriptionRows(DESCRIPTIONS, createDescriptionYear())

    expect(rowOf(rows, '架空の定期便').count).toBe(4)
    expect(rowOf(rows, '架空の回線').count).toBe(1)
    expect(rowOf(rows, '1月分').count).toBe(0)
  })

  it('入力途中の伝票にだけある摘要と、空の摘要は、行にしない', () => {
    const texts = listDescriptionRows(DESCRIPTIONS, createDescriptionYear()).map((row) => row.text)

    expect(texts).not.toContain('入力途中の摘要')
    expect(texts).not.toContain('')
  })

  it('よく使う勘定科目は、相手科目の多い順に2つまで。同じ回数なら勘定科目の一覧の順', () => {
    const rows = listDescriptionRows(DESCRIPTIONS, createDescriptionYear())

    expect(rowOf(rows, '架空の定期便').counterpartNames).toEqual(['地代家賃', '通信費'])
  })

  it('出納帳の伝票では、現預金の側（タブの側）を数えない', () => {
    const rows = listDescriptionRows(DESCRIPTIONS, createDescriptionYear())

    expect(rowOf(rows, '架空の切手').counterpartNames).toEqual(['通信費'])
  })

  it('出納帳の伝票で両側が現預金なら、両側を数える', () => {
    const rows = listDescriptionRows(DESCRIPTIONS, createDescriptionYear())

    expect(rowOf(rows, '架空の引き出し').counterpartNames).toEqual(['現金', '普通預金'])
  })

  it('振替伝票では、現預金の側も含めて借方と貸方の両方を数える', () => {
    const rows = listDescriptionRows(DESCRIPTIONS, createDescriptionYear())

    expect(rowOf(rows, '架空の会費').counterpartNames).toEqual(['未払金', '通信費'])
    expect(rowOf(rows, '架空の振込料').counterpartNames).toEqual(['普通預金', '支払手数料'])
  })

  it('使っていない登録の、よく使う勘定科目は空', () => {
    expect(rowOf(listDescriptionRows(DESCRIPTIONS, createDescriptionYear()), '1月分').counterpartNames).toEqual([])
  })

  it('登録にある文字は「履歴から」の行にせず、行は1つだけ', () => {
    const year = createDescriptionYear()
    const withKitte: Description[] = [...DESCRIPTIONS, { id: 't_aaaaaaaaaaa5', text: '架空の切手', kana: 'KITTE' }]

    const rows = listDescriptionRows(withKitte, year)

    expect(summary(rows.filter((row) => row.text === '架空の切手'))).toEqual([{ text: '架空の切手', isRegistered: true, count: 3, counterpartNames: ['通信費'] }])
  })

  it('登録も伝票も無ければ、行は無い', () => {
    expect(listDescriptionRows([], createInputYear())).toEqual([])
  })
})

describe('摘要の画面の勘定科目の絞り込み', () => {
  it('選べるのは、どれかの摘要で相手科目として使った勘定科目で、勘定科目の一覧の順に並ぶ', () => {
    const year = createDescriptionYear()
    const rows = listDescriptionRows(DESCRIPTIONS, year)

    expect(listDescriptionAccountChoices(rows, year).map((choice) => choice.accountName)).toEqual(['現金', '普通預金', '未払金', '通信費', '消耗品費', '支払手数料', '地代家賃'])
  })

  it('勘定科目を選ぶと、その勘定科目を相手科目として使った行だけが出て、使っていない登録は出ない', () => {
    const year = createDescriptionYear()
    const rows = listDescriptionRows(DESCRIPTIONS, year)

    const filtered = filterDescriptionRows(rows, accountByName(year, '通信費').id)

    expect(filtered.map((row) => row.text)).toEqual(['架空の定期便', '架空の会費', '架空の切手', '架空の回線'])
  })

  it('よく使う勘定科目の2つに入らない相手科目でも、その勘定科目で使った行は出る', () => {
    const year = createDescriptionYear()
    const rows = listDescriptionRows(DESCRIPTIONS, year)

    expect(filterDescriptionRows(rows, accountByName(year, '消耗品費').id).map((row) => row.text)).toEqual(['架空の定期便'])
  })

  it('出納帳の伝票の現預金の側は、絞り込みでも数えない', () => {
    const year = createDescriptionYear()
    const rows = listDescriptionRows(DESCRIPTIONS, year)

    expect(filterDescriptionRows(rows, accountByName(year, '現金').id).map((row) => row.text)).toEqual(['架空の引き出し'])
  })

  it('「すべて」（null）なら、すべての行が出る', () => {
    const rows = listDescriptionRows(DESCRIPTIONS, createDescriptionYear())

    expect(filterDescriptionRows(rows, null)).toEqual(rows)
  })
})
