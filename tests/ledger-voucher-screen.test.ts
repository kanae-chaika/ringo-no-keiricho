import { describe, expect, it } from 'vitest'
import { buildCashbookInputRows, findCashbookTabOfVoucher, listCashbookTabs, voucherScreenOf } from '@core/ledger'
import type { CashbookTab, VoucherScreen } from '@core/ledger'
import type { DraftVoucherEntry, Voucher, VoucherEntry, VoucherKind, YearFile } from '@core/model'
import { withLastVoucherNo } from './fixtures/lastVoucherNo'
import { EMPTY_ENTRY, confirmedVoucher, createInputYear, draftVoucher, editAccount, entry, subAccount } from './fixtures/inputBook'

// 伝票を入力した画面と、出納帳でその伝票の行が出るタブの判定。

describe('伝票を入力した画面', () => {
  const SCREENS = {
    cashbook: 'cashbook',
    transfer: 'transfer',
    import: 'transfer',
    allocation: 'transfer',
    depreciation: 'transfer',
    // カードの利用と引き落としは、カードの画面（order の回答22）
    cardUse: 'card',
    cardPayment: 'card',
  } satisfies Record<VoucherKind, VoucherScreen>

  it.each(Object.entries(SCREENS) as [VoucherKind, VoucherScreen][])('kind が %s なら %s', (kind, screen) => {
    expect(voucherScreenOf(kind)).toBe(screen)
  })
})

describe('出納帳の伝票が出るタブ', () => {
  const ID = 'v_aaaaaaaaaaa1'

  // 普通預金に A銀行・B銀行がある帳簿。ほかの口座にも行がある（先頭のタブは現金）
  function createYear(): YearFile {
    const year = editAccount(createInputYear(), '普通預金', (account) => ({
      ...account,
      subAccounts: [subAccount('s_aaaaaaaaaaa1', 'A銀行', 'AGINKOU'), subAccount('s_aaaaaaaaaaa2', 'B銀行', 'BGINKOU')],
    }))
    const other = confirmedVoucher({ id: 'v_aaaaaaaaaaa9', no: 9, date: '2026-01-05' }, entry(year, '消耗品費', 100), entry(year, '現金', 100), '架空のほかの行')
    return withVoucher(year, other)
  }

  function withVoucher(year: YearFile, voucher: Voucher): YearFile {
    return withLastVoucherNo({ ...year, vouchers: [...year.vouchers, voucher] })
  }

  const nameOf = (tab: CashbookTab | null): string | null =>
    tab === null ? null : [tab.accountName, tab.subAccountName].filter((name) => name !== null).join(' / ')

  // 見つけたタブで、伝票の行を出す
  function rowsInFoundTab(year: YearFile) {
    const tab = findCashbookTabOfVoucher(year, ID)
    if (tab === null) throw new Error('タブが見つからない')
    expect(listCashbookTabs(year, [])).toContainEqual(tab)
    return buildCashbookInputRows(year, tab, { type: 'all' }).rows.filter((row) => row.voucherId === ID)
  }

  type Entries = (year: YearFile) => [VoucherEntry, VoucherEntry]

  it.each<[string, Entries, string[]]>([
    ['片側だけが口座の', (year) => [entry(year, '消耗品費', 500), entry(year, '普通預金', 500, 'B銀行')], ['普通預金 / B銀行']],
    ['補助科目の無い、ほかに使っていない口座の', (year) => [entry(year, '消耗品費', 500), entry(year, '当座預金', 500)], ['当座預金']],
    ['口座の間の振替の', (year) => [entry(year, '普通預金', 500, 'A銀行'), entry(year, '現金', 500)], ['現金', '普通預金 / A銀行']],
    ['同じ口座の補助科目の間の振替の', (year) => [entry(year, '普通預金', 500, 'B銀行'), entry(year, '普通預金', 500, 'A銀行')], ['普通預金 / A銀行', '普通預金 / B銀行']],
  ])('%s伝票は、その口座のタブに、入力できる行として出る', (_label, entriesOf, tabNames) => {
    const base = createYear()
    const [debit, credit] = entriesOf(base)
    const year = withVoucher(base, confirmedVoucher({ id: ID, no: 10, date: '2026-02-01' }, debit, credit, '架空の伝票'))

    expect(tabNames).toContain(nameOf(findCashbookTabOfVoucher(year, ID)))
    const rows = rowsInFoundTab(year)
    expect(rows).toHaveLength(1)
    expect(rows[0].input).not.toBeNull()
  })

  // Issue 旧#89。「（補助科目なし）」のタブを出さないので、補助科目のある口座に補助科目を付けていない伝票は、どのタブにも出ない
  it('補助科目のある口座に、補助科目を付けていない伝票は、タブが見つからない', () => {
    const base = createYear()
    const year = withVoucher(base, confirmedVoucher({ id: ID, no: 10, date: '2026-02-01' }, entry(base, '消耗品費', 500), entry(base, '普通預金', 500), '架空の伝票'))

    expect(findCashbookTabOfVoucher(year, ID)).toBeNull()
  })

  it.each<[string, (year: YearFile) => [DraftVoucherEntry, DraftVoucherEntry]]>([
    ['相手科目も金額も無い', (year) => [EMPTY_ENTRY, { ...entry(year, '当座預金', 1), amount: null }]],
    ['相手科目だけが無い', (year) => [{ ...EMPTY_ENTRY, amount: 500 }, entry(year, '当座預金', 500)]],
  ])('%s入力途中の伝票（日付も無い）も、その口座のタブに、入力できる行として出る', (_label, entriesOf) => {
    const base = createYear()
    const [debit, credit] = entriesOf(base)
    const year = withVoucher(base, draftVoucher({ id: ID, no: 10, date: null }, debit, credit, '架空の途中'))

    expect(nameOf(findCashbookTabOfVoucher(year, ID))).toBe('当座預金')
    expect(rowsInFoundTab(year)).toMatchObject([{ isDraft: true, input: { counterpartAccountId: null } }])
  })

  it('両側が同じ口座の伝票は、入力できる行には戻せないが、行の見えるタブが決まる', () => {
    const base = createYear()
    const year = withVoucher(base, confirmedVoucher({ id: ID, no: 10, date: '2026-02-01' }, entry(base, '当座預金', 500), entry(base, '当座預金', 500), '架空の伝票'))

    expect(nameOf(findCashbookTabOfVoucher(year, ID))).toBe('当座預金')
    expect(rowsInFoundTab(year).map((row) => row.input)).toEqual([null, null])
  })

  it('帳簿に無い伝票には、タブが無い', () => {
    expect(findCashbookTabOfVoucher(createYear(), 'v_zzzzzzzzzzzz')).toBeNull()
  })

  it.each<[string, (year: YearFile) => Voucher]>([
    ['確定した', (year) => confirmedVoucher({ id: ID, no: 10, date: '2026-02-01' }, entry(year, '消耗品費', 500), entry(year, '当座預金', 500), '架空の伝票')],
    ['口座の欄も空の入力途中の', () => draftVoucher({ id: ID, no: 10, date: null }, EMPTY_ENTRY, EMPTY_ENTRY, '架空の途中')],
  ])('出せるタブの無い%s伝票は、エラーにせず、タブが無いことを返す', (_label, voucherOf) => {
    const base = createYear()
    const hidden = editAccount(base, '当座預金', (account) => ({ ...account, visible: false }))
    const year = withVoucher(hidden, voucherOf(base))

    expect(findCashbookTabOfVoucher(year, ID)).toBeNull()
  })
})
