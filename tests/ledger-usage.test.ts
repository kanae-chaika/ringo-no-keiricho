import { describe, expect, it } from 'vitest'
import { searchByKanaOrName } from '@core/input'
import { countUsage, isVisibleEntry, listDescriptionCandidates, sortAccountsByUsage, sortSubAccountsByUsage } from '@core/ledger'
import type { Description, YearFile } from '@core/model'
import { EMPTY_ENTRY, accountByName, confirmedVoucher, createInputYear, draftVoucher, editAccount, entry, subAccount, subAccountByName } from './fixtures/inputBook'

// 候補の並び（要件定義.md 4章「よく使うものを上に出す」、order「候補の並び」）と、摘要の候補（保存形式.md 3.2）。
// 回数は、その年度の確定した伝票の行で数える。

const DESCRIPTIONS: Description[] = [
  { id: 't_aaaaaaaaaaa1', text: '1月分', kana: '1GATSU' },
  { id: 't_aaaaaaaaaaa2', text: '架空の定期便', kana: 'TEIKIBIN' },
]

// 使われた回数（確定した伝票の行）
//   現金 11 / 水道光熱費 4（表示が偽）/ 売上高 3（D社 2・C社 1）/ 通信費 3 / 普通預金 1 / 接待交際費 1 / 消耗品費 1
// 消耗品費は、ほかに入力途中の伝票が5つある（数えない）。
function createUsageYear(): YearFile {
  let year = createInputYear()
  year = editAccount(year, '売上高', (account) => ({
    ...account,
    subAccounts: [
      subAccount('s_aaaaaaaaaac1', 'C社', 'CSHA'),
      subAccount('s_aaaaaaaaaad1', 'D社', 'DSHA'),
      subAccount('s_aaaaaaaaaae1', '架空の旧取引先', 'KYUU', false),
    ],
  }))
  year = editAccount(year, '普通預金', (account) => ({
    ...account,
    subAccounts: [subAccount('s_aaaaaaaaaaa1', 'A銀行', 'AGINKOU'), subAccount('s_aaaaaaaaaab1', 'B銀行', 'BGINKOU')],
  }))
  year = editAccount(year, '水道光熱費', (account) => ({ ...account, visible: false }))
  // 配列のいちばん後ろに足した、現預金の科目（区分の順では、ほかの現預金の科目のあとに来る）
  year = {
    ...year,
    accounts: [...year.accounts, { ...accountByName(year, 'その他の預金'), id: 'a_aaaaaaaaaaa1', name: '架空の預金', kana: 'KAKUUNOYOKIN' }],
  }

  let no = 0
  const next = (date: string) => {
    no += 1
    return { id: `v_${String(no).padStart(12, 'a')}`, no, date }
  }
  const expense = (date: string, accountName: string, text: string) =>
    confirmedVoucher(next(date), entry(year, accountName, 1000), entry(year, '現金', 1000), text)
  const income = (date: string, subName: string) =>
    confirmedVoucher(next(date), entry(year, '現金', 2000), entry(year, '売上高', 2000, subName), '架空の売上')
  const supplies = accountByName(year, '消耗品費')
  const cash = accountByName(year, '現金')
  const draft = (date: string) =>
    draftVoucher(
      next(date),
      { accountId: supplies.id, accountName: supplies.name, subAccountId: null, subAccountName: null, amount: null },
      { ...EMPTY_ENTRY, accountId: cash.id, accountName: cash.name },
      '入力途中の摘要',
    )

  return {
    ...year,
    vouchers: [
      expense('2026-01-10', '通信費', '1月分'),
      expense('2026-02-10', '通信費', '1月分'),
      expense('2026-03-10', '通信費', '架空の回線'),
      expense('2026-01-15', '消耗品費', '架空の封筒'),
      income('2026-01-20', 'D社'),
      income('2026-01-21', 'D社'),
      income('2026-01-22', 'C社'),
      ...['2026-02-01', '2026-02-02', '2026-02-03', '2026-02-04'].map((date) => expense(date, '水道光熱費', '架空の水道代')),
      ...['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05'].map(draft),
      confirmedVoucher({ ...next('2026-03-20'), kind: 'transfer' }, entry(year, '接待交際費', 3000), entry(year, '普通預金', 3000, 'A銀行'), ''),
    ],
  }
}

describe('科目の候補の並び', () => {
  it('使われた回数の多い順に並び、同じ回数なら区分の順（売上関係は販売費及び一般管理費より前）', () => {
    const year = createUsageYear()

    const names = sortAccountsByUsage(year.accounts, countUsage(year)).map((account) => account.name)

    expect(names.slice(0, 6)).toEqual(['現金', '売上高', '通信費', '普通預金', '接待交際費', '消耗品費'])
  })

  it('入力途中の伝票は数えない（消耗品費は、確定した1回だけ）', () => {
    const year = createUsageYear()

    const names = sortAccountsByUsage(year.accounts, countUsage(year)).map((account) => account.name)

    expect(names.indexOf('消耗品費')).toBeGreaterThan(names.indexOf('通信費'))
    expect(names.indexOf('消耗品費')).toBeGreaterThan(names.indexOf('接待交際費'))
  })

  it('表示が偽の科目は、使われていても出さない', () => {
    const year = createUsageYear()

    const names = sortAccountsByUsage(year.accounts, countUsage(year)).map((account) => account.name)

    expect(names).not.toContain('水道光熱費')
    expect(names).toHaveLength(year.accounts.length - 1)
  })

  it('使われていない科目どうしは、区分の順、区分の中は配列の順（あとから足した現預金の科目は、現預金の最後）', () => {
    const year = createUsageYear()

    const names = sortAccountsByUsage(year.accounts, countUsage(year)).map((account) => account.name)

    const unused = names.slice(6)
    expect(unused.slice(0, 7)).toEqual(['小口現金', '当座預金', '定期積立', '定期預金', 'その他の預金', '架空の預金', '受取手形'])
  })

  it('伝票がなければ、区分の順、区分の中は配列の順', () => {
    const year = createInputYear()

    const names = sortAccountsByUsage(year.accounts, countUsage(year)).map((account) => account.name)

    expect(names).toEqual(year.accounts.map((account) => account.name))
  })
})

describe('補助科目の候補の並び', () => {
  it('使われた回数の多い順に並び、表示が偽の補助科目は出さない', () => {
    const year = createUsageYear()

    const names = sortSubAccountsByUsage(accountByName(year, '売上高'), countUsage(year)).map((sub) => sub.name)

    expect(names).toEqual(['D社', 'C社'])
  })

  it('同じ回数なら配列の順', () => {
    const year = createUsageYear()
    // A銀行は1回使われている。B銀行を先に置き、B銀行も1回使う。
    const swapped = editAccount(year, '普通預金', (account) => ({ ...account, subAccounts: [...account.subAccounts].reverse() }))
    const withB: YearFile = {
      ...swapped,
      vouchers: [
        ...swapped.vouchers,
        confirmedVoucher({ id: 'v_bbbbbbbbbbb1', no: 99, date: '2026-04-01', kind: 'transfer' }, entry(swapped, '現金', 500), entry(swapped, '普通預金', 500, 'B銀行'), ''),
      ],
    }

    const names = sortSubAccountsByUsage(accountByName(withB, '普通預金'), countUsage(withB)).map((sub) => sub.name)

    expect(names).toEqual(['B銀行', 'A銀行'])
  })
})

// 入る予定の値（前の行の科目・補助科目）にしてよいか。要件定義.md「「表示」を外した科目は候補と帳票に出ない」。
// 科目の表示が真で、補助科目がないか補助科目の表示も真のときだけ、候補に出る組として扱う。
describe('候補に出る科目と補助科目の組', () => {
  it('表示が真の科目は、補助科目なしでも、表示が真の補助科目とでも、候補に出る', () => {
    const year = createUsageYear()
    const sales = accountByName(year, '売上高')

    expect(isVisibleEntry(year, sales.id, null)).toBe(true)
    expect(isVisibleEntry(year, sales.id, subAccountByName(year, '売上高', 'C社').id)).toBe(true)
  })

  it('表示が偽の補助科目は、科目の表示が真でも候補に出ない', () => {
    const year = createUsageYear()

    expect(isVisibleEntry(year, accountByName(year, '売上高').id, subAccountByName(year, '売上高', '架空の旧取引先').id)).toBe(false)
  })

  it('表示が偽の科目は、補助科目なしでも、表示が真の補助科目とでも、候補に出ない', () => {
    const year = editAccount(createUsageYear(), '水道光熱費', (account) => ({ ...account, subAccounts: [subAccount('s_aaaaaaaaaaf1', '架空の電力会社', 'DENRYOKU')] }))
    const utilities = accountByName(year, '水道光熱費')

    expect(utilities.visible).toBe(false)
    expect(isVisibleEntry(year, utilities.id, null)).toBe(false)
    expect(isVisibleEntry(year, utilities.id, subAccountByName(year, '水道光熱費', '架空の電力会社').id)).toBe(false)
  })
})

describe('摘要の候補', () => {
  const textsFor = (year: YearFile, accountName: string) =>
    listDescriptionCandidates(DESCRIPTIONS, year, accountByName(year, accountName).id, countUsage(year)).map((item) => item.text)

  it('登録した摘要と、その相手科目で過去に入れた摘要が出る（同じ文字は1つ）', () => {
    const year = createUsageYear()

    expect([...textsFor(year, '通信費')].sort()).toEqual(['1月分', '架空の回線', '架空の定期便'].sort())
  })

  it('ほかの科目で入れた摘要は出ない。登録した摘要は、どの科目でも出る', () => {
    const year = createUsageYear()

    expect([...textsFor(year, '消耗品費')].sort()).toEqual(['1月分', '架空の定期便', '架空の封筒'].sort())
    expect([...textsFor(year, '地代家賃')].sort()).toEqual(['1月分', '架空の定期便'].sort())
  })

  it('空の摘要は候補にしない', () => {
    const year = createUsageYear()

    expect(textsFor(year, '接待交際費')).not.toContain('')
  })

  it('よく使う摘要が上に来る', () => {
    const year = createUsageYear()

    expect(textsFor(year, '通信費')[0]).toBe('1月分')
  })

  // order の人の回答13: 選んだ相手科目と一緒に使った回数の多い順。同じなら年度全体の回数の多い順、それも同じなら今の順。
  // 「1月分」は通信費と2回。「架空の定期便」は地代家賃と4回、通信費と1回（年度全体では「架空の定期便」が多い）。
  function withRentAndCommunication(): YearFile {
    const year = createUsageYear()
    const extra = (no: number, accountName: string, text: string) =>
      confirmedVoucher({ id: `v_cccccccccc${String(no).padStart(2, '0')}`, no: 100 + no, date: '2026-04-01' }, entry(year, accountName, 1000), entry(year, '現金', 1000), text)
    return {
      ...year,
      vouchers: [
        ...year.vouchers,
        extra(1, '地代家賃', '架空の定期便'),
        extra(2, '地代家賃', '架空の定期便'),
        extra(3, '地代家賃', '架空の定期便'),
        extra(4, '地代家賃', '架空の定期便'),
        extra(5, '通信費', '架空の定期便'),
      ],
    }
  }

  it('相手科目を選んでいるときは、その相手科目と一緒に使った回数の多い順に並ぶ', () => {
    const year = withRentAndCommunication()

    const texts = textsFor(year, '通信費')

    expect(texts.indexOf('1月分')).toBeLessThan(texts.indexOf('架空の定期便'))
  })

  it('相手科目と一緒に使った回数が同じなら、年度全体の回数の多い順に並ぶ', () => {
    let year = createInputYear()
    const voucher = (no: number, accountName: string, text: string) =>
      confirmedVoucher({ id: `v_dddddddddd${String(no).padStart(2, '0')}`, no, date: '2026-05-01' }, entry(year, accountName, 1000), entry(year, '現金', 1000), text)
    year = {
      ...year,
      vouchers: [voucher(1, '通信費', '架空のA'), voucher(2, '通信費', '架空のB'), voucher(3, '地代家賃', '架空のB'), voucher(4, '地代家賃', '架空のB')],
    }
    const descriptions: Description[] = [
      { id: 't_aaaaaaaaaab1', text: '架空のA', kana: 'A' },
      { id: 't_aaaaaaaaaab2', text: '架空のB', kana: 'B' },
    ]

    const texts = listDescriptionCandidates(descriptions, year, accountByName(year, '通信費').id, countUsage(year)).map((item) => item.text)

    expect(texts).toEqual(['架空のB', '架空のA'])
  })

  it('相手科目を選んでいないときは、年度全体の回数の多い順のまま', () => {
    const year = withRentAndCommunication()

    const texts = listDescriptionCandidates(DESCRIPTIONS, year, null, countUsage(year)).map((item) => item.text)

    expect(texts).toEqual(['架空の定期便', '1月分'])
  })

  it('KANA でも名前の一部でも探せる（登録した摘要は KANA で、過去に入れた摘要は名前の一部で）', () => {
    const year = createUsageYear()
    const candidates = listDescriptionCandidates(DESCRIPTIONS, year, accountByName(year, '通信費').id, countUsage(year))

    expect(searchByKanaOrName(candidates, 'text', 'teiki').map((item) => item.text)).toEqual(['架空の定期便'])
    expect(searchByKanaOrName(candidates, 'text', '回線').map((item) => item.text)).toEqual(['架空の回線'])
  })
})
