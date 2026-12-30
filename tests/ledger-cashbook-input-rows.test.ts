import { describe, expect, it } from 'vitest'
import { isAmountStop, readMonthDay, toDateInput } from '@core/input'
import {
  buildCashbook,
  buildCashbookInputRows,
  buildCashbookVoucher,
  cashbookRowInputFromVoucher,
  cashbookRowPosition,
  counterpartForTab,
  emptyCashbookRowInput,
  isSameVoucherContent,
} from '@core/ledger'
import type { CashbookRowInput, Period } from '@core/ledger'
import type { DraftVoucherEntry, Voucher, YearFile } from '@core/model'
import { EMPTY_ENTRY, accountByName, confirmedVoucher, createInputYear, draftVoucher, editAccount, entry, shownTabOf, subAccount, subAccountByName, tabOf } from './fixtures/inputBook'

// 出納帳の入力の画面が使う、行と伝票の行き来・行の並び（core/ledger/cashbookInput.ts）と、日付・金額の欄の補助（core/input）。

function createYear(): YearFile {
  let year = createInputYear()
  year = editAccount(year, '売上高', (account) => ({
    ...account,
    subAccounts: [subAccount('s_aaaaaaaaaac1', 'C社', 'CSHA'), subAccount('s_aaaaaaaaaae1', '架空の旧取引先', 'KYUU', false)],
  }))
  return year
}

function rowInput(overrides: Partial<CashbookRowInput> = {}): CashbookRowInput {
  return { ...emptyCashbookRowInput(), ...overrides }
}

const META = {
  id: 'v_aaaaaaaaaaa1',
  no: 1,
  enteredAt: '2026-05-20T09:30:00+09:00',
  createdAt: '2026-05-20T09:30:00+09:00',
  updatedAt: '2026-05-20T09:30:00+09:00',
}

describe('日付の欄の補助', () => {
  it('readMonthDay は、形だけを読み、存在しない月・日でも月と日を返す', () => {
    expect(readMonthDay('2/30')).toEqual({ month: 2, day: 30 })
    expect(readMonthDay('1305')).toEqual({ month: 13, day: 5 })
    expect(readMonthDay('２／３')).toEqual({ month: 2, day: 3 })
    expect(readMonthDay('abc')).toBeNull()
    expect(readMonthDay('')).toBeNull()
  })

  it('toDateInput は、保存形式の日付を 1/20 の形にする', () => {
    expect(toDateInput('2026-01-20')).toBe('1/20')
    expect(toDateInput('2026-12-05')).toBe('12/5')
  })
})

describe('金額の欄が止まる側', () => {
  it('借方の科目は支出、貸方の科目は収入、相手科目が無ければ両方', () => {
    expect([isAmountStop('income', { side: 'debit', hasSubAccounts: false }), isAmountStop('expense', { side: 'debit', hasSubAccounts: false })]).toEqual([false, true])
    expect([isAmountStop('income', { side: 'credit', hasSubAccounts: false }), isAmountStop('expense', { side: 'credit', hasSubAccounts: false })]).toEqual([true, false])
    expect([isAmountStop('income', null), isAmountStop('expense', null)]).toEqual([true, true])
  })
})

describe('tab に渡す相手科目', () => {
  it('貸借と、表示する補助科目があるかを返す。相手科目が無ければ null', () => {
    const year = createYear()

    expect(counterpartForTab(year, accountByName(year, '売上高').id)).toEqual({ side: 'credit', hasSubAccounts: true })
    expect(counterpartForTab(year, accountByName(year, '消耗品費').id)).toEqual({ side: 'debit', hasSubAccounts: false })
    expect(counterpartForTab(year, null)).toBeNull()
  })

  it('表示が偽の補助科目しかない科目は、補助科目に止まらない', () => {
    const year = editAccount(createYear(), '通信費', (account) => ({ ...account, subAccounts: [subAccount('s_aaaaaaaaaaf1', '架空の回線', 'KAISEN', false)] }))

    expect(counterpartForTab(year, accountByName(year, '通信費').id)).toEqual({ side: 'debit', hasSubAccounts: false })
  })
})

describe('伝票から入力の行に戻す', () => {
  it('確定した支出・収入の伝票は、作ったときの入力に戻る', () => {
    const year = createYear()
    const expense = rowInput({ dateInput: '5/3', counterpartAccountId: accountByName(year, '消耗品費').id, text: '架空の封筒', expenseInput: '1280' })
    const income = rowInput({
      dateInput: '1/20',
      counterpartAccountId: accountByName(year, '売上高').id,
      subAccountId: subAccountByName(year, '売上高', 'C社').id,
      text: '架空の売上',
      incomeInput: '5500',
    })

    for (const input of [expense, income]) {
      const voucher = buildCashbookVoucher(year, tabOf(year, '現金'), input, META)
      expect(voucher.draft).toBe(false)
      expect(cashbookRowInputFromVoucher(voucher, tabOf(year, '現金'), year)).toEqual(input)
    }
  })

  // 保存形式.md 4.3: 入れていない欄に、代わりの値を入れて保存しない。
  // 相手科目と金額がそろっている行は ledger-cashbook-input.test.ts の「行から作る伝票」で確かめる。
  it.each<[string, (year: YearFile) => CashbookRowInput]>([
    ['日付が空で、相手科目だけある', (year) => rowInput({ counterpartAccountId: accountByName(year, '消耗品費').id })],
    ['日付が空で、摘要だけある', () => rowInput({ text: '架空の途中' })],
    ['日付が読めない（2/30）で、相手科目だけある', (year) => rowInput({ dateInput: '2/30', counterpartAccountId: accountByName(year, '消耗品費').id })],
  ])('%s行は、日付を null にした入力途中の伝票になる', (_label, makeInput) => {
    const year = createYear()

    const voucher = buildCashbookVoucher(year, tabOf(year, '現金'), makeInput(year), META)

    expect(voucher.draft).toBe(true)
    expect(voucher.date).toBeNull()
  })

  it('日付が null の入力途中の伝票は、日付の欄を空にして戻す（ほかの欄は保存した値）', () => {
    const year = createYear()
    const counterpartOnly = rowInput({ counterpartAccountId: accountByName(year, '消耗品費').id })
    const textOnly = rowInput({ text: '架空の途中' })
    const counterpartAndAmount = rowInput({ counterpartAccountId: accountByName(year, '消耗品費').id, expenseInput: '1280' })

    for (const input of [counterpartOnly, textOnly, counterpartAndAmount]) {
      const voucher = buildCashbookVoucher(year, tabOf(year, '現金'), input, META)
      expect(cashbookRowInputFromVoucher(voucher, tabOf(year, '現金'), year)).toEqual({ ...input, dateInput: '' })
    }
  })

  it('相手科目の無い入力途中の伝票は、日付をそのまま戻す', () => {
    const year = createYear()
    const input = rowInput({ dateInput: '4/18', expenseInput: '1280', text: '架空の途中' })

    const voucher = buildCashbookVoucher(year, tabOf(year, '現金'), input, META)

    expect(voucher.date).toBe('2026-04-18')
    expect(cashbookRowInputFromVoucher(voucher, tabOf(year, '現金'), year)).toEqual(input)
  })

  it('日付がある入力途中の伝票は、相手科目と金額がそろっていても、保存した日付を戻す', () => {
    const year = createYear()
    const cash = accountByName(year, '現金')
    const supplies = accountByName(year, '消耗品費')
    const voucher = draftVoucher(
      { id: 'v_aaaaaaaaaaa1', no: 1, date: '2026-04-18' },
      { ...EMPTY_ENTRY, accountId: supplies.id, accountName: supplies.name, amount: 1280 },
      { ...EMPTY_ENTRY, accountId: cash.id, accountName: cash.name, amount: 1280 },
      '架空の途中',
    )

    expect(cashbookRowInputFromVoucher(voucher, tabOf(year, '現金'), year)).toEqual(
      rowInput({ dateInput: '4/18', counterpartAccountId: supplies.id, text: '架空の途中', expenseInput: '1280' }),
    )
  })

  it('日付が null の行に日付を入れて、相手科目と金額がそろうと、確定した伝票になり日付が入る', () => {
    const year = createYear()
    const input = rowInput({ counterpartAccountId: accountByName(year, '消耗品費').id, expenseInput: '1280' })
    const draft = buildCashbookVoucher(year, tabOf(year, '現金'), input, META)
    expect(draft.date).toBeNull()

    const confirmed = buildCashbookVoucher(year, tabOf(year, '現金'), { ...input, dateInput: '5/3' }, META)

    expect(confirmed.draft).toBe(false)
    expect(confirmed.date).toBe('2026-05-03')
  })

  it('ほかの kind の伝票と、タブの科目が無い伝票は、出納帳の行として戻さない', () => {
    const year = createYear()
    const transfer = confirmedVoucher({ id: 'v_aaaaaaaaaaa2', no: 2, date: '2026-04-01', kind: 'transfer' }, entry(year, '現金', 100), entry(year, '売上高', 100), '')
    const otherAccount = confirmedVoucher({ id: 'v_aaaaaaaaaaa3', no: 3, date: '2026-04-01' }, entry(year, '普通預金', 100), entry(year, '売上高', 100), '')

    expect(cashbookRowInputFromVoucher(transfer, tabOf(year, '現金'), year)).toBeNull()
    expect(cashbookRowInputFromVoucher(otherAccount, tabOf(year, '現金'), year)).toBeNull()
  })
})

describe('伝票の中身が同じか', () => {
  it('ID・番号・日時・記帳日・科目の名前が違っても、中身が同じなら同じ', () => {
    const year = createYear()
    const input = rowInput({ dateInput: '5/3', counterpartAccountId: accountByName(year, '消耗品費').id, expenseInput: '1280' })
    const a = buildCashbookVoucher(year, tabOf(year, '現金'), input, META)
    const renamed = editAccount(year, '消耗品費', (account) => ({ ...account, name: '架空の名前' }))
    const b = buildCashbookVoucher(renamed, tabOf(renamed, '現金'), input, {
      ...META,
      id: 'v_bbbbbbbbbbb1',
      no: 9,
      enteredAt: '2026-06-01T09:30:00+09:00',
      updatedAt: '2026-06-01T09:30:00+09:00',
    })

    expect(isSameVoucherContent(a, b)).toBe(true)
  })

  // 保存形式.md 4.7: 個別の按分の割合（businessPercent）も、履歴の before・after に入る中身
  it('個別の按分の割合が違えば違う', () => {
    const year = createYear()
    const input = rowInput({ dateInput: '5/3', counterpartAccountId: accountByName(year, '消耗品費').id, expenseInput: '1280' })

    const base = buildCashbookVoucher(year, tabOf(year, '現金'), input, META)
    const changed = buildCashbookVoucher(year, tabOf(year, '現金'), { ...input, businessPercentInput: '60' }, META)

    expect(isSameVoucherContent(base, changed)).toBe(false)
  })

  it.each<[string, Partial<CashbookRowInput>]>([
    ['日付', { dateInput: '5/4' }],
    ['金額', { expenseInput: '1281' }],
    ['摘要', { text: '架空の別の摘要' }],
    ['確定か入力途中か', { counterpartAccountId: null }],
  ])('%sが違えば違う', (_label, overrides) => {
    const year = createYear()
    const input = rowInput({ dateInput: '5/3', counterpartAccountId: accountByName(year, '消耗品費').id, expenseInput: '1280' })

    const base = buildCashbookVoucher(year, tabOf(year, '現金'), input, META)
    const changed = buildCashbookVoucher(year, tabOf(year, '現金'), { ...input, ...overrides }, META)

    expect(isSameVoucherContent(base, changed)).toBe(false)
  })
})

describe('出納帳の入力の画面の行', () => {
  // 現金: 4/1 収入 5,000（売上高 C社）、4/10 振替伝票 支出 700、4/18 入力途中（相手科目なし）、4/20 支出 800、5/2 入力途中（他の科目の出納帳）
  function createRowsYear(): YearFile {
    const year = createYear()
    const cash = accountByName(year, '現金')
    const deposit = accountByName(year, '普通預金')
    const vouchers: Voucher[] = [
      confirmedVoucher({ id: 'v_aaaaaaaaaaa1', no: 1, date: '2026-04-01' }, entry(year, '現金', 5000), entry(year, '売上高', 5000, 'C社'), '架空の売上'),
      confirmedVoucher({ id: 'v_aaaaaaaaaaa2', no: 2, date: '2026-04-10', kind: 'transfer' }, entry(year, '消耗品費', 700), entry(year, '現金', 700), '振替の封筒'),
      draftVoucher(
        { id: 'v_aaaaaaaaaaa3', no: 3, date: '2026-04-18' },
        { ...EMPTY_ENTRY, amount: 1280 },
        { ...EMPTY_ENTRY, accountId: cash.id, accountName: cash.name, amount: 1280 },
        '架空の途中',
      ),
      confirmedVoucher({ id: 'v_aaaaaaaaaaa4', no: 4, date: '2026-04-20' }, entry(year, '消耗品費', 800), entry(year, '現金', 800), '架空の封筒'),
      draftVoucher(
        { id: 'v_aaaaaaaaaaa5', no: 5, date: '2026-05-02' },
        { ...EMPTY_ENTRY, accountId: deposit.id, accountName: deposit.name },
        EMPTY_ENTRY,
        '架空の預金の途中',
      ),
    ]
    return { ...year, vouchers }
  }

  it('確定した行と入力途中の行を日付順に並べ、入力途中の行は残高を持たない', () => {
    const year = createRowsYear()

    const { opening, rows } = buildCashbookInputRows(year, tabOf(year, '現金'), { type: 'all' })

    expect(opening).toBe(0)
    expect(rows.map((row) => [row.no, row.isDraft, row.income, row.expense, row.balance])).toEqual([
      [1, false, 5000, null, 5000],
      [2, false, null, 700, 4300],
      [3, true, null, 1280, null],
      [4, false, null, 800, 3500],
    ])
  })

  it('番号の無い入力途中の行は、日付にかかわらず、いちばん下に入れた順で並べる', () => {
    const year = createRowsYear()
    const cash = accountByName(year, '現金')
    const unnumbered = (id: string, date: string | null, createdAt: string): Voucher =>
      ({ ...draftVoucher({ id, no: 6, date }, EMPTY_ENTRY, { ...EMPTY_ENTRY, accountId: cash.id, accountName: cash.name }, id), no: null, enteredAt: null, createdAt }) as Voucher
    const later = unnumbered('v_aaaaaaaaaaa7', '2026-01-05', '2026-06-02T10:00:00+09:00')
    const earlier = unnumbered('v_aaaaaaaaaaa6', null, '2026-06-01T10:00:00+09:00')

    const { rows } = buildCashbookInputRows({ ...year, vouchers: [later, earlier, ...year.vouchers] }, tabOf(year, '現金'), { type: 'all' })

    expect(rows.map((row) => row.no ?? row.voucherId)).toEqual([1, 2, 3, 4, earlier.id, later.id])
  })

  it('確定した行の残高は buildCashbook と同じ', () => {
    const year = createRowsYear()

    const rows = buildCashbookInputRows(year, tabOf(year, '現金'), { type: 'all' }).rows.filter((row) => !row.isDraft)

    expect(rows.map((row) => [row.voucherId, row.balance])).toEqual(
      buildCashbook(year, { period: { type: 'all' }, accountId: accountByName(year, '現金').id, subAccountId: null }).rows.map((row) => [row.voucherId, row.balance]),
    )
  })

  it('出納帳の伝票は入力の形を持ち、ほかの kind の伝票は持たない（直せない）。相手科目の ID も持つ', () => {
    const year = createRowsYear()

    const rows = buildCashbookInputRows(year, tabOf(year, '現金'), { type: 'all' }).rows

    expect(rows.map((row) => row.input !== null)).toEqual([true, false, true, true])
    expect(rows[0]).toMatchObject({
      counterpartAccountId: accountByName(year, '売上高').id,
      counterpartName: '売上高',
      subAccountId: subAccountByName(year, '売上高', 'C社').id,
      subAccountName: 'C社',
    })
    expect(rows[2]).toMatchObject({ counterpartAccountId: null, counterpartName: '', text: '架空の途中' })
  })

  it('入力途中の行も、期間の外なら出さない', () => {
    const year = createRowsYear()

    const rows = buildCashbookInputRows(year, tabOf(year, '現金'), { type: 'month', month: 5 }).rows

    expect(rows).toEqual([])
  })

  // 保存形式.md 4.3: 日付が null の入力途中の伝票は、最後に no の順で並べる。期間を月に絞っていても出す。
  describe('日付が null の入力途中の行', () => {
    // createRowsYear に、現金の日付が null の入力途中の伝票を no 7 → no 6 の配列の順で足す
    function createNullDateYear(): YearFile {
      const year = createRowsYear()
      const cash = accountByName(year, '現金')
      const nullDateDraft = (id: string, no: number, text: string): Voucher =>
        draftVoucher({ id, no, date: null }, EMPTY_ENTRY, { ...EMPTY_ENTRY, accountId: cash.id, accountName: cash.name }, text)
      return { ...year, vouchers: [...year.vouchers, nullDateDraft('v_aaaaaaaaaaa7', 7, '架空の日付なし7'), nullDateDraft('v_aaaaaaaaaaa6', 6, '架空の日付なし6')] }
    }

    it('日付のある行のあとに、no の順で並ぶ', () => {
      const year = createNullDateYear()

      const rows = buildCashbookInputRows(year, tabOf(year, '現金'), { type: 'all' }).rows

      expect(rows.map((row) => [row.no, row.isDraft, row.date])).toEqual([
        [1, false, '2026-04-01'],
        [2, false, '2026-04-10'],
        [3, true, '2026-04-18'],
        [4, false, '2026-04-20'],
        [6, true, null],
        [7, true, null],
      ])
    })

    it('日付の欄は空で、ほかの欄は保存した値', () => {
      const year = createNullDateYear()

      const rows = buildCashbookInputRows(year, tabOf(year, '現金'), { type: 'all' }).rows

      expect(rows.filter((row) => row.date === null).map((row) => row.input)).toEqual([
        rowInput({ text: '架空の日付なし6' }),
        rowInput({ text: '架空の日付なし7' }),
      ])
    })

    it('月に絞っても出る（日付のある入力途中の行は、今までどおり期間の外なら出ない）', () => {
      const year = createNullDateYear()

      const may = buildCashbookInputRows(year, tabOf(year, '現金'), { type: 'month', month: 5 }).rows
      const april = buildCashbookInputRows(year, tabOf(year, '現金'), { type: 'month', month: 4 }).rows

      expect(may.map((row) => row.no)).toEqual([6, 7])
      expect(april.map((row) => row.no)).toEqual([1, 2, 3, 4, 6, 7])
    })

    it('確定した行の残高は、日付が null の行を足しても変わらない', () => {
      const year = createNullDateYear()
      const before = createRowsYear()

      const balances = (target: YearFile) =>
        buildCashbookInputRows(target, tabOf(target, '現金'), { type: 'all' }).rows.filter((row) => !row.isDraft).map((row) => [row.no, row.balance])

      expect(balances(year)).toEqual(balances(before))
    })
  })

  describe('行の位置', () => {
    // createRowsYear に、中身が同じで番号の無い入力途中の伝票（現金・日付なし）を2つ足す
    function createSameDraftsYear(): YearFile {
      const year = createRowsYear()
      const cash = accountByName(year, '現金')
      // 帳簿に入る前の入力途中の伝票なので、番号も記帳日も持たない（保存形式.md 4.3）
      const sameDraft = (id: string): Voucher => {
        const draft = draftVoucher({ id, no: 0, date: null }, EMPTY_ENTRY, { ...EMPTY_ENTRY, accountId: cash.id, accountName: cash.name }, '架空の同じ途中')
        if (!draft.draft) throw new Error('入力途中の伝票ではない')
        return { ...draft, no: null, enteredAt: null }
      }
      return { ...year, vouchers: [...year.vouchers, sameDraft('v_aaaaaaaaaab1'), sameDraft('v_aaaaaaaaaab2')] }
    }

    it('上から1、2、…と数える（開始残高は数えない）。中身が同じ行も別の位置になる', () => {
      const year = createSameDraftsYear()
      const { rows } = buildCashbookInputRows(year, tabOf(year, '現金'), { type: 'all' })

      expect(rows.map((row) => cashbookRowPosition(rows, row))).toEqual([1, 2, 3, 4, 5, 6])
      expect(rows[4].input).toEqual(rows[5].input)
    })
  })
})

// Issue 旧#28: 入力途中の振替伝票（取り込んだ伝票を含む）も、出納帳の表の中に入力途中の行として出す。残高には入らない。
// どの伝票がタブの口座を使うかは listDraftTransferVouchers（ledger-transfer-vouchers.test.ts）で確かめ、ここでは行の形を確かめる。
describe('入力途中の振替伝票の行', () => {
  type DraftLine = { debit: DraftVoucherEntry | null; credit: DraftVoucherEntry | null; text: string }

  function draftOfKind(kind: 'transfer' | 'import', base: { id: string; no: number; date: string | null }, lines: DraftLine[]): Voucher {
    const draft = draftVoucher(base, EMPTY_ENTRY, EMPTY_ENTRY, '')
    if (!draft.draft) throw new Error('入力途中の伝票ではない')
    const origin = kind === 'import' ? { source: 'ringo' as const, line: 1 } : null
    return { ...draft, kind, origin, lines } as Voucher
  }

  const draftTransfer = (base: { id: string; no: number; date: string | null }, lines: DraftLine[]): Voucher => draftOfKind('transfer', base, lines)

  // 現金: 4/1 収入 5,000（売上高 C社）、4/20 支出 800
  function createConfirmedYear(): YearFile {
    const year = createYear()
    const vouchers: Voucher[] = [
      confirmedVoucher({ id: 'v_aaaaaaaaaaa1', no: 1, date: '2026-04-01' }, entry(year, '現金', 5000), entry(year, '売上高', 5000, 'C社'), '架空の売上'),
      confirmedVoucher({ id: 'v_aaaaaaaaaaa4', no: 4, date: '2026-04-20' }, entry(year, '消耗品費', 800), entry(year, '現金', 800), '架空の封筒'),
    ]
    return { ...year, vouchers }
  }

  const withVouchers = (year: YearFile, ...added: Voucher[]): YearFile => ({ ...year, vouchers: [...year.vouchers, ...added] })

  const cashRows = (year: YearFile, period: Period = { type: 'all' }) => buildCashbookInputRows(year, tabOf(year, '現金'), period)

  it('貸借の合わない振替伝票は、日付の順の位置に、入力の形を持たない入力途中の行として出る。残高は持たない', () => {
    const base = createConfirmedYear()
    const year = withVouchers(
      base,
      draftTransfer({ id: 'v_aaaaaaaaaaa5', no: 5, date: '2026-04-10' }, [{ debit: entry(base, '消耗品費', 1000), credit: entry(base, '現金', 900), text: '架空の振替の途中' }]),
    )

    const { rows } = cashRows(year)

    expect(rows.map((row) => [row.no, row.isDraft, row.balance])).toEqual([
      [1, false, 5000],
      [5, true, null],
      [4, false, 4200],
    ])
    expect(rows[1]).toMatchObject({
      voucherId: 'v_aaaaaaaaaaa5',
      kind: 'transfer',
      date: '2026-04-10',
      input: null,
      counterpartAccountId: accountByName(year, '消耗品費').id,
      counterpartName: '消耗品費',
      subAccountId: null,
      subAccountName: null,
      text: '架空の振替の途中',
      income: null,
      expense: 900,
      balance: null,
    })
  })

  it('確定した行の残高と開始残高は、入力途中の振替伝票が無いときと同じ', () => {
    const base = createConfirmedYear()
    const year = withVouchers(
      base,
      draftTransfer({ id: 'v_aaaaaaaaaaa5', no: 5, date: '2026-04-10' }, [{ debit: entry(base, '消耗品費', 1000), credit: entry(base, '現金', 900), text: '架空の振替の途中' }]),
    )
    const confirmedOf = (target: YearFile) => {
      const result = cashRows(target)
      return { opening: result.opening, rows: result.rows.filter((row) => !row.isDraft).map((row) => [row.voucherId, row.balance]) }
    }

    expect(confirmedOf(year)).toEqual(confirmedOf(base))
  })

  it('取り込んだ伝票も出る。口座が借方なら収入（buildCashbook と同じ向き）。相手は補助科目まで出す', () => {
    const base = createConfirmedYear()
    const year = withVouchers(
      base,
      draftOfKind('import', { id: 'v_aaaaaaaaaaa6', no: 6, date: '2026-04-05' }, [
        { debit: entry(base, '現金', 3000), credit: { ...entry(base, '売上高', 0, 'C社'), amount: null }, text: '架空の取り込みの途中' },
      ]),
    )

    const draft = cashRows(year).rows.find((row) => row.voucherId === 'v_aaaaaaaaaaa6')

    expect(draft).toMatchObject({
      isDraft: true,
      kind: 'import',
      no: 6,
      input: null,
      counterpartName: '売上高',
      subAccountId: subAccountByName(year, '売上高', 'C社').id,
      subAccountName: 'C社',
      income: 3000,
      expense: null,
      balance: null,
    })
  })

  it('反対の側の相手科目が2つ以上なら「諸口」、科目の無い欄は数えない、科目が1つも無ければ相手は空', () => {
    const base = createConfirmedYear()
    const cashLine = (text: string): DraftLine => ({ debit: null, credit: entry(base, '現金', 900), text })
    const year = withVouchers(
      base,
      draftTransfer({ id: 'v_aaaaaaaaaab1', no: 11, date: '2026-04-11' }, [
        cashLine('架空の諸口'),
        { debit: entry(base, '消耗品費', 500), credit: null, text: '' },
        { debit: entry(base, '通信費', 500), credit: null, text: '' },
      ]),
      draftTransfer({ id: 'v_aaaaaaaaaab2', no: 12, date: '2026-04-12' }, [
        cashLine('架空の科目の無い欄あり'),
        { debit: entry(base, '消耗品費', 500), credit: null, text: '' },
        { debit: { ...EMPTY_ENTRY, amount: 400 }, credit: null, text: '' },
      ]),
      draftTransfer({ id: 'v_aaaaaaaaaab3', no: 13, date: '2026-04-13' }, [cashLine('架空の相手なし'), { debit: { ...EMPTY_ENTRY, amount: 900 }, credit: null, text: '' }]),
    )

    const drafts = cashRows(year).rows.filter((row) => row.isDraft)

    expect(drafts.map((row) => [row.text, row.counterpartAccountId, row.counterpartName])).toEqual([
      ['架空の諸口', null, '諸口'],
      ['架空の科目の無い欄あり', accountByName(year, '消耗品費').id, '消耗品費'],
      ['架空の相手なし', null, ''],
    ])
  })

  it('1枚の中で口座を2回使うと、記入ごとに2行出る。摘要は、その記入がある行の摘要', () => {
    const base = createConfirmedYear()
    const year = withVouchers(
      base,
      draftTransfer({ id: 'v_aaaaaaaaaab4', no: 14, date: '2026-04-15' }, [
        { debit: entry(base, '現金', 500), credit: entry(base, '売上高', 500), text: '架空の入金' },
        { debit: entry(base, '消耗品費', 300), credit: entry(base, '現金', 200), text: '架空の出金' },
      ]),
    )

    const drafts = cashRows(year).rows.filter((row) => row.voucherId === 'v_aaaaaaaaaab4')

    expect(drafts.map((row) => [row.isDraft, row.text, row.income, row.expense, row.balance])).toEqual([
      [true, '架空の入金', 500, null, null],
      [true, '架空の出金', null, 200, null],
    ])
  })

  it('タブの口座を使っていない振替伝票は出ない（口座の欄を空にした伝票を含む）', () => {
    const base = createConfirmedYear()
    const year = withVouchers(
      base,
      draftTransfer({ id: 'v_aaaaaaaaaab5', no: 15, date: '2026-04-16' }, [{ debit: entry(base, '消耗品費', 900), credit: entry(base, '普通預金', 800), text: '架空の預金' }]),
      draftTransfer({ id: 'v_aaaaaaaaaab6', no: 16, date: '2026-04-17' }, [{ debit: entry(base, '消耗品費', 900), credit: { ...EMPTY_ENTRY, amount: 900 }, text: '架空の空にした口座' }]),
    )

    expect(cashRows(year).rows.filter((row) => row.isDraft)).toEqual([])
  })

  it('期間の外の伝票は出さず、日付の無い伝票は、どの月でも最後に出る', () => {
    const base = createConfirmedYear()
    const cashLine: DraftLine[] = [{ debit: entry(base, '消耗品費', 1000), credit: entry(base, '現金', 900), text: '' }]
    const withText = (text: string): DraftLine[] => cashLine.map((line) => ({ ...line, text }))
    const year = withVouchers(
      base,
      draftTransfer({ id: 'v_aaaaaaaaaab7', no: 17, date: null }, withText('架空の日付なし')),
      draftTransfer({ id: 'v_aaaaaaaaaab8', no: 18, date: '2026-05-02' }, withText('架空の5月')),
    )

    const april = cashRows(year, { type: 'month', month: 4 }).rows
    const may = cashRows(year, { type: 'month', month: 5 }).rows

    expect(april.map((row) => [row.no, row.date])).toEqual([
      [1, '2026-04-01'],
      [4, '2026-04-20'],
      [17, null],
    ])
    expect(may.map((row) => [row.no, row.date])).toEqual([
      [18, '2026-05-02'],
      [17, null],
    ])
  })
})

// 補助科目を付けていない分のタブは出さない（Issue 旧#89）。同じ口座の補助科目なしとの振替は、補助科目のタブにだけ行が出る。
describe('同じ口座の、補助科目なしとの振替の、補助科目のタブの行', () => {
  const ALL: Period = { type: 'all' }

  // 普通預金の開始残高 1,000,000 のうち、A銀行が 800,000
  function createSplitYear(): YearFile {
    return editAccount(createInputYear(), '普通預金', (account) => ({
      ...account,
      opening: 1000000,
      subAccounts: [{ ...subAccount('s_aaaaaaaaaaa1', 'A銀行', 'AGINKOU'), opening: 800000 }],
    }))
  }

  function rowsOf(year: YearFile, subAccountName: string) {
    return buildCashbookInputRows(year, shownTabOf(year, '普通預金', subAccountName), ALL).rows
  }

  it('確定した振替は、A銀行のタブにその側の行として出る。その入力の形からは、相手が補助科目なしになるので入力途中になる', () => {
    const base = createSplitYear()
    const deposit = accountByName(base, '普通預金')
    const transfer = confirmedVoucher({ id: META.id, no: 1, date: '2026-04-10' }, entry(base, '普通預金', 3000, 'A銀行'), entry(base, '普通預金', 3000), '架空の預け替え')
    const year: YearFile = { ...base, vouchers: [transfer] }

    const fromBankA = rowsOf(year, 'A銀行')

    expect(fromBankA.map((row) => [row.income, row.expense, row.balance])).toEqual([[3000, null, 803000]])
    expect(fromBankA[0].input).toEqual(rowInput({ dateInput: '4/10', counterpartAccountId: deposit.id, text: '架空の預け替え', subAccountId: null, incomeInput: '3000' }))
    if (fromBankA[0].input === null) throw new Error('直せる行ではない')
    expect(buildCashbookVoucher(year, shownTabOf(year, '普通預金', 'A銀行'), fromBankA[0].input, META).draft).toBe(true)
  })

  it('入力途中の振替も、A銀行のタブに直せる行として出る', () => {
    const base = createSplitYear()
    const draft = draftVoucher({ id: META.id, no: 1, date: null }, entry(base, '普通預金', 3000, 'A銀行'), entry(base, '普通預金', 3000), '架空の途中の預け替え')
    const year: YearFile = { ...base, vouchers: [draft] }

    expect(rowsOf(year, 'A銀行').map((row) => [row.isDraft, row.input !== null, row.subAccountName, row.income, row.expense, row.balance])).toEqual([
      [true, true, null, 3000, null, null],
    ])
  })

  it('両側が補助科目なしの確定した伝票は、A銀行のタブには出ない', () => {
    const base = createSplitYear()
    const both = confirmedVoucher({ id: META.id, no: 1, date: '2026-04-10' }, entry(base, '普通預金', 100), entry(base, '普通預金', 100), '架空の両側')
    const year: YearFile = { ...base, vouchers: [both] }

    expect(rowsOf(year, 'A銀行')).toEqual([])
  })
})
