import { describe, expect, it } from 'vitest'
import { parseYearFile, serializeYearFile } from '@core/io'
import { buildCashbookVoucher, canBeCounterpartAccount, evaluateCashbookRow, isTabAccount, withoutTabCounterpart } from '@core/ledger'
import type { CashbookRowInput } from '@core/ledger'
import type { PendingVoucher, Voucher, YearFile } from '@core/model'
import { accountByName, createInputYear, editAccount, entry, shownTabOf, subAccount, subAccountByName, tabOf } from './fixtures/inputBook'

// 出納帳の入力の行（要件定義.md 4章「確定と間違い」、保存形式.md 4.3）。
// 行の状態（確定できるか・足りない欄・エラー）と、行から作る伝票。

function createYear(): YearFile {
  let year = createInputYear()
  year = editAccount(year, '売上高', (account) => ({ ...account, subAccounts: [subAccount('s_aaaaaaaaaac1', 'C社', 'CSHA')] }))
  year = editAccount(year, '普通預金', (account) => ({ ...account, subAccounts: [subAccount('s_aaaaaaaaaaa1', 'A銀行', 'AGINKOU')] }))
  return year
}

// 何も入っていない行。テストに関係する欄だけ上書きする。
function rowInput(overrides: Partial<CashbookRowInput> = {}): CashbookRowInput {
  return { dateInput: '', counterpartAccountId: null, subAccountId: null, text: '', incomeInput: '', expenseInput: '', businessPercentInput: null, ...overrides }
}

// 消耗品費の支出 1,280（5月3日）
function expenseInput(year: YearFile, overrides: Partial<CashbookRowInput> = {}): CashbookRowInput {
  return rowInput({ dateInput: '5/3', counterpartAccountId: accountByName(year, '消耗品費').id, text: '架空の封筒', expenseInput: '1280', ...overrides })
}

describe('行の状態', () => {
  it('日付・相手科目・金額がそろえば確定でき、足りない欄もエラーもない', () => {
    const year = createYear()

    const state = evaluateCashbookRow(expenseInput(year), year)

    expect(state.canConfirm).toBe(true)
    expect(state.missing).toEqual([])
    expect(state.errors).toEqual([])
    expect(state.isEmpty).toBe(false)
  })

  it('摘要が空でも確定できる', () => {
    const year = createYear()

    expect(evaluateCashbookRow(expenseInput(year, { text: '' }), year).canConfirm).toBe(true)
  })

  it('相手科目がなければ確定できず、足りない欄は相手科目', () => {
    const year = createYear()

    const state = evaluateCashbookRow(expenseInput(year, { counterpartAccountId: null }), year)

    expect(state.canConfirm).toBe(false)
    expect(state.missing).toEqual(['counterpart'])
  })

  it('日付がなければ確定できず、足りない欄は日付', () => {
    const year = createYear()

    const state = evaluateCashbookRow(expenseInput(year, { dateInput: '' }), year)

    expect(state.canConfirm).toBe(false)
    expect(state.missing).toEqual(['date'])
  })

  it('金額がなければ確定できず、足りない欄は金額', () => {
    const year = createYear()

    const state = evaluateCashbookRow(expenseInput(year, { expenseInput: '' }), year)

    expect(state.canConfirm).toBe(false)
    expect(state.missing).toEqual(['amount'])
  })

  it('表示する補助科目がある相手科目で、補助科目を選んでいなければ確定できず、足りない欄は補助科目', () => {
    const year = createYear()
    const sales = accountByName(year, '売上高').id
    const input = rowInput({ dateInput: '5/3', counterpartAccountId: sales, incomeInput: '1000' })

    expect(evaluateCashbookRow(input, year)).toMatchObject({ canConfirm: false, missing: ['subAccount'] })
    expect(evaluateCashbookRow({ ...input, subAccountId: 's_aaaaaaaaaac1' }, year).canConfirm).toBe(true)
  })

  it('補助科目が全部非表示なら、補助科目を選ばなくても確定できる', () => {
    const year = editAccount(createYear(), '売上高', (account) => ({ ...account, subAccounts: account.subAccounts.map((sub) => ({ ...sub, visible: false })) }))
    const input = rowInput({ dateInput: '5/3', counterpartAccountId: accountByName(year, '売上高').id, incomeInput: '1000' })

    expect(evaluateCashbookRow(input, year)).toMatchObject({ canConfirm: true, missing: [] })
  })

  it('摘要だけの行は、日付・相手科目・金額の3つが足りない（空の行ではない）', () => {
    const year = createYear()

    const state = evaluateCashbookRow(rowInput({ text: '架空の封筒' }), year)

    expect(state.canConfirm).toBe(false)
    expect([...state.missing].sort()).toEqual(['amount', 'counterpart', 'date'])
    expect(state.isEmpty).toBe(false)
  })

  it('何も入っていない行は、空の行', () => {
    const year = createYear()

    const state = evaluateCashbookRow(rowInput(), year)

    expect(state.isEmpty).toBe(true)
    expect(state.canConfirm).toBe(false)
  })

  it('存在しない日付（2/30）は確定できず、月と日を持つエラーになる', () => {
    const year = createYear()

    const state = evaluateCashbookRow(expenseInput(year, { dateInput: '2/30' }), year)

    expect(state.canConfirm).toBe(false)
    expect(state.date).toEqual({ isValid: false, error: 'invalidDay' })
    expect(state.errors).toContainEqual(expect.objectContaining({ month: 2, day: 30 }))
  })

  it('その年に無い2月29日は確定できず、あるうるう年では確定できる', () => {
    const year = createYear()
    const leapYear: YearFile = { ...year, year: 2028 }

    expect(evaluateCashbookRow(expenseInput(year, { dateInput: '2/29' }), year).canConfirm).toBe(false)
    expect(evaluateCashbookRow(expenseInput(leapYear, { dateInput: '2/29' }), leapYear).canConfirm).toBe(true)
  })

  it('日付は 101 の形でも読める', () => {
    const year = createYear()

    const state = evaluateCashbookRow(expenseInput(year, { dateInput: '503' }), year)

    expect(state.canConfirm).toBe(true)
    expect(state.date).toEqual({ isValid: true, date: '2026-05-03' })
  })

  it('金額が数字でなければ確定できず、エラーがある', () => {
    const year = createYear()

    const state = evaluateCashbookRow(expenseInput(year, { expenseInput: 'abc' }), year)

    expect(state.canConfirm).toBe(false)
    expect(state.errors).not.toEqual([])
  })

  it('収入と支出の両方に金額があれば確定できない', () => {
    const year = createYear()

    const state = evaluateCashbookRow(expenseInput(year, { incomeInput: '500' }), year)

    expect(state.canConfirm).toBe(false)
  })
})

// 先頭が式の記号の摘要は、必要な欄が空のときと同じく入力途中になる（要件定義.md 4章「確定と間違い」）。
// 理由は摘要の欄の間違いとして、入れた記号を持つ。
describe('先頭が式の記号の摘要', () => {
  it.each([
    ['=', '=架空の売上分'],
    ['+', '+架空の追加分'],
    ['-', '-振込手数料'],
    ['＝', '＝架空の摘要'],
    ['＋', '＋架空の摘要'],
    ['－', '－振込手数料'],
    ['−', '−架空の摘要'],
  ])('先頭が「%s」の摘要は確定できず、足りない欄は無く、摘要の欄の間違いが記号を持つ', (symbol, text) => {
    const year = createYear()

    const state = evaluateCashbookRow(expenseInput(year, { text }), year)

    expect(state.canConfirm).toBe(false)
    expect(state.missing).toEqual([])
    expect(state.errors).toEqual([{ field: 'text', error: 'leadingFormulaSymbol', symbol }])
  })

  it.each([
    ['先頭の @', '@架空の店名'],
    ['2文字目の -', '振-込手数料'],
    ['2文字目より後の ＝', '架空＝摘要'],
    ['2文字目より後の −', 'a−b'],
    ['先頭が空白', ' -振込'],
  ])('%sの摘要は止めず、確定できる', (_label, text) => {
    const year = createYear()

    const state = evaluateCashbookRow(expenseInput(year, { text }), year)

    expect(state.canConfirm).toBe(true)
    expect(state.errors).toEqual([])
  })

  it('ほかの欄が足りない行でも、摘要の記号は間違いとして一緒に挙がる', () => {
    const year = createYear()

    const state = evaluateCashbookRow(expenseInput(year, { counterpartAccountId: null, text: '-振込手数料' }), year)

    expect(state.missing).toEqual(['counterpart'])
    expect(state.errors).toEqual([{ field: 'text', error: 'leadingFormulaSymbol', symbol: '-' }])
  })

  it('ほかの欄がそろった先頭が記号の摘要の行から作る伝票は、摘要をそのまま持つ入力途中の伝票になり、保存形式の検査に通る', () => {
    const year = createYear()

    const voucher = buildCashbookVoucher(year, tabOf(year, '現金'), expenseInput(year, { text: '－振込手数料' }), META)

    expect(voucher).toMatchObject({ kind: 'cashbook', draft: true, date: '2026-05-03' })
    expect(voucher.lines[0].text).toBe('－振込手数料')
    expect(isSavable(year, voucher)).toBe(true)
  })
})

// 番号と記帳日は、帳簿に入った伝票の値（帳簿に初めて入るときの採番は ledger-history.test.ts で確かめる）
const META = {
  id: 'v_aaaaaaaaaaa1',
  no: 7,
  enteredAt: '2026-05-20T09:30:00+09:00',
  createdAt: '2026-05-20T09:30:00+09:00',
  updatedAt: '2026-05-20T09:31:00+09:00',
}

// その年の帳簿のファイルに入れて書き出し、読み直したときに保存形式の検査（core/io）に通るか。
// 番号と記帳日がそろっているかも検査で調べるので、型は帳簿に入った伝票として渡す。
function isSavable(year: YearFile, voucher: PendingVoucher): boolean {
  const serialized = serializeYearFile({ ...year, lastVoucherNo: META.no, vouchers: [voucher as Voucher] })
  return serialized.ok && parseYearFile(serialized.value).ok
}

describe('行から作る伝票', () => {
  it('そろった支出の行は、draft が偽・kind が cashbook・行が1つで、借方が相手科目、貸方が出納帳の科目', () => {
    const year = createYear()

    const voucher = buildCashbookVoucher(year, tabOf(year, '現金'), expenseInput(year), META)

    expect(voucher).toEqual({
      id: META.id,
      no: META.no,
      date: '2026-05-03',
      closing: false,
      kind: 'cashbook',
      draft: false,
      origin: null,
      lines: [{ debit: entry(year, '消耗品費', 1280), credit: entry(year, '現金', 1280), text: '架空の封筒' }],
      createdAt: META.createdAt,
      enteredAt: META.enteredAt,
      businessPercent: null,
      updatedAt: META.updatedAt,
    })
    expect(isSavable(year, voucher)).toBe(true)
  })

  it('そろった収入の行は、借方が出納帳の科目、貸方が相手科目（補助科目の名前も入る）', () => {
    const year = createYear()
    const input = rowInput({
      dateInput: '1/20',
      counterpartAccountId: accountByName(year, '売上高').id,
      subAccountId: subAccountByName(year, '売上高', 'C社').id,
      text: '架空の売上',
      incomeInput: '5500',
    })

    const voucher = buildCashbookVoucher(year, tabOf(year, '現金'), input, META)

    expect(voucher.draft).toBe(false)
    expect(voucher.date).toBe('2026-01-20')
    expect(voucher.lines).toEqual([{ debit: entry(year, '現金', 5500), credit: entry(year, '売上高', 5500, 'C社'), text: '架空の売上' }])
    expect(isSavable(year, voucher)).toBe(true)
  })

  it('補助科目ごとのタブでは、出納帳の科目の側に、タブの補助科目が入る', () => {
    const year = createYear()
    const deposit = accountByName(year, '普通預金')
    const bank = subAccountByName(year, '普通預金', 'A銀行')
    const tab = { accountId: deposit.id, subAccountId: bank.id, accountName: deposit.name, subAccountName: bank.name }

    const voucher = buildCashbookVoucher(year, tab, expenseInput(year), META)

    expect(voucher.lines).toEqual([{ debit: entry(year, '消耗品費', 1280), credit: entry(year, '普通預金', 1280, 'A銀行'), text: '架空の封筒' }])
  })

  it('相手科目のない支出の行は、draft が真の出納帳の伝票（行が1つ、借方と貸方の両方がある）で、保存形式の検査に通る', () => {
    const year = createYear()

    const voucher = buildCashbookVoucher(year, tabOf(year, '現金'), expenseInput(year, { counterpartAccountId: null }), META)

    expect(voucher).toMatchObject({ id: META.id, no: META.no, kind: 'cashbook', draft: true, origin: null, date: '2026-05-03' })
    expect(voucher.lines).toHaveLength(1)
    expect(voucher.lines[0]).toMatchObject({
      debit: { accountId: null, accountName: null },
      credit: { accountId: accountByName(year, '現金').id, amount: 1280 },
      text: '架空の封筒',
    })
    expect(isSavable(year, voucher)).toBe(true)
  })

  it('金額のない行は、draft が真で、相手科目と出納帳の科目を持ち、保存形式の検査に通る', () => {
    const year = createYear()

    const voucher = buildCashbookVoucher(year, tabOf(year, '現金'), expenseInput(year, { expenseInput: '' }), META)

    expect(voucher.draft).toBe(true)
    expect(voucher.lines).toHaveLength(1)
    const { debit, credit } = voucher.lines[0]
    expect([debit?.accountId, credit?.accountId].sort()).toEqual([accountByName(year, '現金').id, accountByName(year, '消耗品費').id].sort())
    expect(isSavable(year, voucher)).toBe(true)
  })

  it.each([
    ['空', ''],
    ['存在しない日付', '2/30'],
  ])('日付が%sの行は、draft が真・日付が null で、保存形式の検査に通る', (_label, dateInput) => {
    const year = createYear()

    const voucher = buildCashbookVoucher(year, tabOf(year, '現金'), expenseInput(year, { dateInput }), META)

    expect(voucher.draft).toBe(true)
    expect(voucher.date).toBeNull()
    expect(voucher.kind).toBe('cashbook')
    expect(voucher.lines).toHaveLength(1)
    expect(isSavable(year, voucher)).toBe(true)
  })
})

describe('タブ自身に当たる科目', () => {
  it('科目のタブでは、その科目なら補助科目によらず当たる。ほかの科目は当たらない', () => {
    const year = createYear()
    const tab = tabOf(year, '普通預金')
    const bank = accountByName(year, '普通預金').id

    expect(isTabAccount(tab, bank, null)).toBe(true)
    expect(isTabAccount(tab, bank, subAccountByName(year, '普通預金', 'A銀行').id)).toBe(true)
    expect(isTabAccount(tab, accountByName(year, '現金').id, null)).toBe(false)
    expect(isTabAccount(tab, null, null)).toBe(false)
  })

  it('補助科目ごとのタブでは、同じ科目で同じ補助科目のときだけ当たる（別の補助科目・補助科目なしは当たらない）', () => {
    const year = editAccount(createYear(), '普通預金', (account) => ({
      ...account,
      subAccounts: [subAccount('s_aaaaaaaaaaa1', 'A銀行', 'AGINKOU'), subAccount('s_aaaaaaaaaab1', 'B銀行', 'BGINKOU')],
    }))
    const bank = accountByName(year, '普通預金')
    const tab = { accountId: bank.id, subAccountId: 's_aaaaaaaaaaa1', accountName: bank.name, subAccountName: 'A銀行' }

    expect(isTabAccount(tab, bank.id, 's_aaaaaaaaaaa1')).toBe(true)
    expect(isTabAccount(tab, bank.id, 's_aaaaaaaaaab1')).toBe(false)
    expect(isTabAccount(tab, bank.id, null)).toBe(false)
  })
})

// 補助科目を付けていない分のタブは出さない（Issue 旧#89）。補助科目のタブから見た、同じ口座の補助科目なしの記入。
describe('補助科目に分けていない分がある口座の、補助科目のタブ', () => {
  // 普通預金の開始残高 1,000,000 のうち、A銀行が 800,000
  function createSplitYear(): YearFile {
    return editAccount(createYear(), '普通預金', (account) => ({
      ...account,
      opening: 1000000,
      subAccounts: account.subAccounts.map((sub) => ({ ...sub, opening: 800000 })),
    }))
  }

  it('相手科目に同じ科目を選べないのは、勘定科目の全部のタブだけ', () => {
    const year = createSplitYear()
    const depositId = accountByName(year, '普通預金').id
    const cashId = accountByName(year, '現金').id

    expect(canBeCounterpartAccount(tabOf(year, '現金'), cashId)).toBe(false)
    expect(canBeCounterpartAccount(tabOf(year, '現金'), depositId)).toBe(true)
    expect(canBeCounterpartAccount(shownTabOf(year, '普通預金', 'A銀行'), depositId)).toBe(true)
  })

  it('相手がタブ自身の入力からだけ、相手科目と補助科目を除き、ほかの欄は残す', () => {
    const year = createSplitYear()
    const deposit = accountByName(year, '普通預金')
    const bankA = deposit.subAccounts[0]
    const toNoSub = expenseInput(year, { counterpartAccountId: deposit.id })
    const toBankA = expenseInput(year, { counterpartAccountId: deposit.id, subAccountId: bankA.id })

    expect(withoutTabCounterpart(shownTabOf(year, '普通預金', 'A銀行'), toBankA)).toEqual(expenseInput(year, { counterpartAccountId: null }))
    expect(withoutTabCounterpart(shownTabOf(year, '普通預金', 'A銀行'), toNoSub)).toEqual(toNoSub)
  })
})
