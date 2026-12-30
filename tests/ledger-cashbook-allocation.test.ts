import { describe, expect, it } from 'vitest'
import { calculateAllocations } from '@core/closing'
import { parseYearFile, serializeYearFile } from '@core/io'
import { buildCashbookInputRows, buildCashbookVoucher, buildTrialBalance, calculateBalances, canAllocateCashbookRow, cashbookRowInputFromVoucher, emptyCashbookRowInput, evaluateCashbookRow, keptAllocationOf } from '@core/ledger'
import type { CashbookRowInput } from '@core/ledger'
import type { PendingVoucher, Voucher, YearFile } from '@core/model'
import { accountByName, confirmedVoucher, createInputYear, editAccount, entry, subAccount, subAccountByName, tabOf } from './fixtures/inputBook'
import { at, expectIssues, expectOk, kindsAndPaths } from './fixtures/issues'

// Issue 旧#56 出納帳の個別の按分（要件定義.md 5.1「個別の按分」、保存形式.md 4.3「個別の按分をした出納帳の伝票」、order の「人の回答」12・13）。
// 行の状態、保存した伝票と入力の行の行き来、出納帳の行、読み込みの検査。伝票を作る所は store の入口（tests/app/ledger-allocation-individual.test.ts）で確かめる。
// 帳簿は架空のもの。

const VOUCHER_TIME = '2026-01-06T10:00:00+09:00'

// 通信費に補助科目「電話」がある年度
function createYear(): YearFile {
  return editAccount(createInputYear(), '通信費', (account) => ({ ...account, subAccounts: [subAccount('s_aaaaaaaaaad1', '電話', 'DENWA')] }))
}

// 現金で払った通信費（電話）の支出。割合の欄は閉じている
function phoneExpense(year: YearFile, overrides: Partial<CashbookRowInput> = {}): CashbookRowInput {
  return {
    ...emptyCashbookRowInput(),
    dateInput: '1/20',
    counterpartAccountId: accountByName(year, '通信費').id,
    subAccountId: subAccountByName(year, '通信費', '電話').id,
    text: '1月分',
    expenseInput: '10000',
    ...overrides,
  }
}

// 現金で払った通信費（電話）10,000円を、事業用 85%で按分した伝票（保存形式.md 4.3 の例と同じ形）
function allocatedVoucher(year: YearFile): Voucher {
  return {
    id: 'v_aaaaaaaaaaa1',
    no: 1,
    date: '2026-01-20',
    closing: false,
    kind: 'cashbook',
    draft: false,
    origin: null,
    lines: [
      { debit: entry(year, '通信費', 8500, '電話'), credit: entry(year, '現金', 10000), text: '1月分' },
      { debit: entry(year, '事業主貸', 1500), credit: null, text: '1月分' },
    ],
    createdAt: VOUCHER_TIME,
    enteredAt: VOUCHER_TIME,
    businessPercent: 85,
    updatedAt: VOUCHER_TIME,
  }
}

// 10円を事業用 99%で按分した伝票。私用が0円なので、行は1つで、割合だけが残る
function allocatedWithoutPrivate(year: YearFile): Voucher {
  return { ...confirmedVoucher({ id: 'v_aaaaaaaaaaa2', no: 2, date: '2026-01-21' }, entry(year, '通信費', 10, '電話'), entry(year, '現金', 10), '切手'), businessPercent: 99 }
}

// 入力途中の伝票は、番号が null のまま帳簿に入れて確かめる（読み込みの検査は、番号の無い入力途中の伝票も通す）
function withVouchers(year: YearFile, vouchers: (Voucher | PendingVoucher)[]): YearFile {
  return { ...year, vouchers: vouchers as Voucher[], lastVoucherNo: Math.max(0, ...vouchers.map((voucher) => voucher.no ?? 0)) }
}

describe('割合の欄がある行の状態', () => {
  it('割合の欄を開いていない行と、1から99の割合を入れた行は、確定できる', () => {
    const year = createYear()

    expect(evaluateCashbookRow(phoneExpense(year), year).canConfirm).toBe(true)
    expect(evaluateCashbookRow(phoneExpense(year, { businessPercentInput: '85' }), year).canConfirm).toBe(true)
    expect(evaluateCashbookRow(phoneExpense(year, { businessPercentInput: '1' }), year).canConfirm).toBe(true)
    expect(evaluateCashbookRow(phoneExpense(year, { businessPercentInput: '99' }), year).canConfirm).toBe(true)
  })

  it('割合を空のまま離れた行は、按分しない行として確定できる', () => {
    const year = createYear()

    const state = evaluateCashbookRow(phoneExpense(year, { businessPercentInput: '' }), year)

    expect(state.canConfirm).toBe(true)
    expect(state.errors).toEqual([])
  })

  it.each(['0', '100', '-5', '8.5', 'abc'])('1から99の整数でない割合「%s」を入れた行は、確定できない', (businessPercentInput) => {
    const year = createYear()

    const state = evaluateCashbookRow(phoneExpense(year, { businessPercentInput }), year)

    expect(state.canConfirm).toBe(false)
    expect(state.errors).toHaveLength(1)
  })

  it.each([
    // 1 × 30% = 0.3 → 0
    ['1', '30'],
    // 49 × 1% = 0.49 → 0
    ['49', '1'],
  ])('事業用が0円になる行（%s円を事業用 %s%）は、確定できない', (expenseInput, businessPercentInput) => {
    const year = createYear()

    const state = evaluateCashbookRow(phoneExpense(year, { expenseInput, businessPercentInput }), year)

    expect(state.canConfirm).toBe(false)
    expect(state.errors).toHaveLength(1)
  })

  it.each([
    // 10 × 99% = 9.9 → 10。私用は0円
    ['10', '99'],
    // 50 × 1% = 0.5 → 1。事業用は1円
    ['50', '1'],
  ])('私用が0円になるだけの行と、事業用が1円になる行（%s円を事業用 %s%）は、確定できる', (expenseInput, businessPercentInput) => {
    const year = createYear()

    expect(evaluateCashbookRow(phoneExpense(year, { expenseInput, businessPercentInput }), year).canConfirm).toBe(true)
  })
})

describe('按分できない行（要件定義.md 5.1「按分できるのは、相手科目が経費の支出の行」）', () => {
  const META = { id: 'v_aaaaaaaaaaa9', no: null, enteredAt: null, createdAt: VOUCHER_TIME, updatedAt: VOUCHER_TIME }

  it.each([
    ['相手科目が経費でない支出の行（事業主貸）', (year: YearFile) => phoneExpense(year, { counterpartAccountId: accountByName(year, '事業主貸').id, subAccountId: null, businessPercentInput: '85' })],
    ['収入の行（売上高）', (year: YearFile) => phoneExpense(year, { counterpartAccountId: accountByName(year, '売上高').id, subAccountId: null, expenseInput: '', incomeInput: '10000', businessPercentInput: '85' })],
  ])('%sは、割合を入れても按分せず、伝票は1行で割合を持たない', (_label, inputOf) => {
    const year = createYear()
    const input = inputOf(year)

    const state = evaluateCashbookRow(input, year)
    const voucher = buildCashbookVoucher(year, tabOf(year, '現金'), input, META)

    expect(state.allocation).toBeNull()
    expect(state.canConfirm).toBe(true)
    expect(voucher).toMatchObject({ draft: false, businessPercent: null })
    expect(voucher.lines).toHaveLength(1)
    expect(voucher.lines[0].debit?.amount).toBe(10000)
  })
})

describe('一括に登録した経費と、元の伝票が個別に按分していた経費（order の回答14）', () => {
  // 通信費（電話）を勘定科目でまとめて一括に登録し、個別に按分した伝票（10,000円・85%）も残っている年度
  function overlappedYear(): YearFile {
    const year = createYear()
    const allocations = [{ id: 'p_aaaaaaaaaaa1', accountId: accountByName(year, '通信費').id, subAccountId: null, businessPercent: 50 }]
    return { ...withVouchers(year, [allocatedVoucher(year)]), allocations }
  }

  it('元の伝票が同じ経費を個別に按分していれば、按分を続ける', () => {
    const year = overlappedYear()
    const kept = keptAllocationOf(year, 'v_aaaaaaaaaaa1')
    const input = phoneExpense(year, { text: '1月分（修正）', businessPercentInput: '85' })

    expect(kept).toEqual({ accountId: accountByName(year, '通信費').id, subAccountId: subAccountByName(year, '通信費', '電話').id })
    expect(canAllocateCashbookRow(input, year, kept)).toBe(true)
    expect(evaluateCashbookRow(input, year, kept).allocation).toEqual({ businessPercent: 85, amounts: { business: 8500, private: 1500 } })
  })

  it('新しい行（元の伝票が無い）と、元の伝票が按分していなかった行は、一括に登録した経費を按分しない', () => {
    const year = overlappedYear()
    const input = phoneExpense(year, { businessPercentInput: '85' })

    expect(keptAllocationOf(year, null)).toBeNull()
    expect(canAllocateCashbookRow(input, year, null)).toBe(false)
    expect(evaluateCashbookRow(input, year, null).allocation).toBeNull()
  })

  it('経費を、一括に登録した別の補助科目に変えたときは、按分を続けない', () => {
    const base = editAccount(overlappedYear(), '通信費', (account) => ({ ...account, subAccounts: [...account.subAccounts, subAccount('s_aaaaaaaaaad2', 'WEB', 'WEB')] }))
    const kept = keptAllocationOf(base, 'v_aaaaaaaaaaa1')
    const input = phoneExpense(base, { subAccountId: 's_aaaaaaaaaad2', businessPercentInput: '85' })

    expect(canAllocateCashbookRow(input, base, kept)).toBe(false)
    expect(evaluateCashbookRow(input, base, kept).allocation).toBeNull()
  })
})

describe('事業用が0円になるので断った行（order の回答13）', () => {
  const META = { id: 'v_aaaaaaaaaaa9', no: null, enteredAt: null, createdAt: VOUCHER_TIME, updatedAt: VOUCHER_TIME }

  it('支出1円・割合30%の行は、入力途中の伝票に割合が残り、開き直した行でも割合の欄と同じ理由が戻る', () => {
    const year = createYear()
    const input = phoneExpense(year, { expenseInput: '1', businessPercentInput: '30' })

    const state = evaluateCashbookRow(input, year)
    const voucher = buildCashbookVoucher(year, tabOf(year, '現金'), input, META)
    const reopened = cashbookRowInputFromVoucher(voucher, tabOf(year, '現金'), year)

    expect(state.allocation).toEqual({ businessPercent: 30, amounts: null })
    expect(state.errors).toEqual([{ field: 'businessPercent', error: 'noBusinessAmount' }])
    expect(voucher).toMatchObject({ draft: true, businessPercent: 30 })
    expect(voucher.lines).toHaveLength(1)
    expect(reopened?.businessPercentInput).toBe('30')
    // 摘要だけを修正しても、同じ理由で断ったまま（按分なしの確定した伝票にならない）
    expect(evaluateCashbookRow({ ...(reopened as CashbookRowInput), text: '1月分（修正）' }, year).errors).toEqual([{ field: 'businessPercent', error: 'noBusinessAmount' }])
  })

  it('支出を10円にすると、事業用 3円・私用 7円で按分した確定の伝票になる', () => {
    const year = createYear()
    const input = phoneExpense(year, { expenseInput: '10', businessPercentInput: '30' })

    const voucher = buildCashbookVoucher(year, tabOf(year, '現金'), input, META)

    expect(voucher).toMatchObject({ draft: false, businessPercent: 30 })
    expect(voucher.lines.map((line) => line.debit?.amount)).toEqual([3, 7])
  })
})

describe('按分した伝票を、入力の行の形に戻す', () => {
  it('2行の伝票は、相手科目が経費、支出が払った全額、割合が入った行に戻る', () => {
    const year = createYear()

    expect(cashbookRowInputFromVoucher(allocatedVoucher(year), tabOf(year, '現金'), year)).toEqual(phoneExpense(year, { businessPercentInput: '85' }))
  })

  it('私用が0円で行が1つの伝票も、割合が入った行に戻る', () => {
    const year = createYear()

    expect(cashbookRowInputFromVoucher(allocatedWithoutPrivate(year), tabOf(year, '現金'), year)).toEqual(
      phoneExpense(year, { dateInput: '1/21', text: '切手', expenseInput: '10', businessPercentInput: '99' }),
    )
  })

  it('按分していない伝票は、割合の欄が閉じた行に戻る', () => {
    const year = createYear()
    const voucher = confirmedVoucher({ id: 'v_aaaaaaaaaaa3', no: 3, date: '2026-01-20' }, entry(year, '通信費', 10000, '電話'), entry(year, '現金', 10000), '1月分')

    expect(cashbookRowInputFromVoucher(voucher, tabOf(year, '現金'), year)).toEqual(phoneExpense(year))
  })
})

describe('出納帳の行', () => {
  it('按分した伝票は1行にまとまり、相手科目に経費、支出に払った全額、事業用の割合が出る', () => {
    const base = createYear()
    const year = withVouchers(base, [allocatedVoucher(base)])

    const book = buildCashbookInputRows(year, tabOf(year, '現金'), { type: 'all' })

    expect(book.rows).toHaveLength(1)
    expect(book.rows[0]).toMatchObject({
      voucherId: 'v_aaaaaaaaaaa1',
      isDraft: false,
      counterpartAccountId: accountByName(year, '通信費').id,
      counterpartName: '通信費',
      subAccountName: '電話',
      income: null,
      expense: 10000,
      balance: book.opening - 10000,
      businessPercent: 85,
      input: phoneExpense(year, { businessPercentInput: '85' }),
    })
  })

  it('按分していない行の事業用の割合は null', () => {
    const base = createYear()
    const plain = confirmedVoucher({ id: 'v_aaaaaaaaaaa3', no: 1, date: '2026-01-20' }, entry(base, '通信費', 10000, '電話'), entry(base, '現金', 10000), '1月分')
    const year = withVouchers(base, [plain])

    expect(buildCashbookInputRows(year, tabOf(year, '現金'), { type: 'all' }).rows.map((row) => row.businessPercent)).toEqual([null])
  })
})

describe('読み込みの検査', () => {
  function reread(year: YearFile) {
    return parseYearFile(expectOk(serializeYearFile(year)))
  }

  it('個別の按分をした2行の出納帳の伝票（1行目は借方と貸方、2行目は借方だけ）がある帳簿は、書き出して読み直せる', () => {
    const base = createYear()
    const year = withVouchers(base, [allocatedVoucher(base), allocatedWithoutPrivate(base)])

    expect(expectOk(reread(year)).vouchers).toEqual(year.vouchers)
  })

  it('按分していない（businessPercent が null の）出納帳の伝票は、今までどおり2行にできない', () => {
    const base = createYear()
    const year = withVouchers(base, [{ ...allocatedVoucher(base), businessPercent: null }])

    expect(expectIssues(parseYearFile(JSON.stringify(year))).map((issue) => issue.kind)).toContain('cashbookShape')
  })

  it('按分した出納帳の伝票でも、行が3つあるものは通さない', () => {
    const base = createYear()
    const voucher = allocatedVoucher(base)
    const year = withVouchers(base, [
      {
        ...voucher,
        lines: [
          { debit: entry(base, '通信費', 8500, '電話'), credit: entry(base, '現金', 10000), text: '1月分' },
          { debit: entry(base, '事業主貸', 1000), credit: null, text: '1月分' },
          { debit: entry(base, '事業主貸', 500), credit: null, text: '1月分' },
        ],
      } as Voucher,
    ])

    expect(expectIssues(parseYearFile(JSON.stringify(year))).map((issue) => issue.kind)).toContain('cashbookShape')
  })
})

describe('入力途中の伝票が持つ範囲外の割合（0・100。保存形式.md 4.3、追加指示1）', () => {
  const META = { id: 'v_aaaaaaaaaaa8', no: null, enteredAt: null, createdAt: VOUCHER_TIME, updatedAt: VOUCHER_TIME }

  it.each(['0', '100'])('支出10,000円・割合%sで行を離れると、金額と割合が入力途中の伝票に残り、開き直すと割合と理由が戻る', (businessPercentInput) => {
    const year = createYear()
    const input = phoneExpense(year, { businessPercentInput })

    const voucher = buildCashbookVoucher(year, tabOf(year, '現金'), input, META)
    const reopened = cashbookRowInputFromVoucher(voucher, tabOf(year, '現金'), year) as CashbookRowInput

    expect(voucher).toMatchObject({ draft: true, businessPercent: Number(businessPercentInput) })
    expect(voucher.lines).toHaveLength(1)
    expect(voucher.lines[0].credit?.amount).toBe(10000)
    expect(reopened.businessPercentInput).toBe(businessPercentInput)
    expect(reopened.expenseInput).toBe('10000')
    // 摘要だけを直しても、確定した伝票にならず、同じ理由が出る
    const state = evaluateCashbookRow({ ...reopened, text: '直した' }, year)
    expect(state.canConfirm).toBe(false)
    expect(state.errors).toEqual([{ field: 'businessPercent', error: 'invalid' }])
    expect(buildCashbookVoucher(year, tabOf(year, '現金'), { ...reopened, text: '直した' }, META)).toMatchObject({ draft: true, businessPercent: Number(businessPercentInput) })
  })

  it('入力途中の伝票は、0・100 の割合を持ったまま保存して読み直せる。確定した伝票の 0・100 と、入力途中の伝票の 101 は通さない', () => {
    const base = createYear()
    const draft0 = buildCashbookVoucher(base, tabOf(base, '現金'), phoneExpense(base, { businessPercentInput: '0' }), META)
    const draft100: PendingVoucher = { ...buildCashbookVoucher(base, tabOf(base, '現金'), phoneExpense(base, { businessPercentInput: '100' }), META), id: 'v_aaaaaaaaaaa7' }
    const year = withVouchers(base, [draft0, draft100])

    expect(expectOk(parseYearFile(expectOk(serializeYearFile(year)))).vouchers).toEqual(year.vouchers)

    for (const businessPercent of [0, 100]) {
      const confirmed = { ...allocatedVoucher(base), businessPercent }
      expect(kindsAndPaths(expectIssues(parseYearFile(JSON.stringify(withVouchers(base, [confirmed])))))).toEqual([at('outOfRange', 'vouchers[0].businessPercent')])
    }
    const over: PendingVoucher = { ...draft0, businessPercent: 101 }
    expect(kindsAndPaths(expectIssues(parseYearFile(JSON.stringify(withVouchers(base, [over])))))).toEqual([at('outOfRange', 'vouchers[0].businessPercent')])
  })

  it('割合の入った入力途中の伝票は、残高・試算表・按分一括の計算に入らない（確定すると入る）', () => {
    const base = createYear()
    const draft = buildCashbookVoucher(base, tabOf(base, '現金'), phoneExpense(base, { businessPercentInput: '100' }), META)
    const withDraft = withVouchers(base, [draft])
    const communication = accountByName(base, '通信費').id
    const allocation = { id: 'p_aaaaaaaaaaa1', accountId: communication, subAccountId: null, businessPercent: 50 }

    expect(calculateBalances(withDraft, { type: 'all' })).toEqual(calculateBalances(base, { type: 'all' }))
    expect(buildTrialBalance(withDraft, { period: { type: 'all' }, isInactiveHidden: false })).toEqual(buildTrialBalance(base, { period: { type: 'all' }, isInactiveHidden: false }))
    expect(calculateAllocations({ ...withDraft, allocations: [allocation] })).toEqual(calculateAllocations({ ...base, allocations: [allocation] }))

    const confirmed = buildCashbookVoucher(base, tabOf(base, '現金'), phoneExpense(base), { ...META, no: 1, enteredAt: VOUCHER_TIME })
    expect(calculateBalances(withVouchers(base, [confirmed]), { type: 'all' })).not.toEqual(calculateBalances(base, { type: 'all' }))
  })

  it('今の形の帳簿（入力途中の割合が null か 1〜99）は、そのまま読める', () => {
    const base = createYear()
    const draft = buildCashbookVoucher(base, tabOf(base, '現金'), phoneExpense(base, { expenseInput: '1', businessPercentInput: '30' }), META)

    expect(expectOk(parseYearFile(expectOk(serializeYearFile(withVouchers(base, [draft])))))).toMatchObject({ vouchers: [{ draft: true, businessPercent: 30 }] })
  })
})
