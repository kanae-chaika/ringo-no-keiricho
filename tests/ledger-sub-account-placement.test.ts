import { describe, expect, it } from 'vitest'
import { createOfficeFile, createYearFile } from '@core/io'
import {
  buildRowsPlacement,
  buildSubAccountPlacement,
  collectAccountUsage,
  commitYearChange,
  countRowsWithoutSubAccount,
  listSubAccountRowChoices,
  listSubAccountRowNotices,
  subAccountPlacementQuestion,
  subAccountRowNoticeAccountIdsOf,
} from '@core/ledger'
import type { AccountEditContext } from '@core/ledger'
import type { CardUse, OfficeFile, PendingVoucher, Voucher, VoucherEntry, VoucherKind, VoucherOrigins, YearFile } from '@core/model'

// 補助科目の無い行を、補助科目に入れる（Issue 旧#89、要件定義.md 5.1「補助科目の無い行」）。
// 画面と store を通した結果（窓・履歴・取り消し・保存）は tests/app/sub-account-placement.test.ts で確かめ、ここでは数え方と、書き換えたあとのファイルを確かめる。

const NOW = '2026-01-05T10:00:00+09:00'
const DEVICE_ID = 'd_aaaaaaaaaaaa'
const DEPOSIT_ID = 'k_004' // 普通預金
const SALES_ID = 'k_062' // 売上高
const BANK_A_ID = 's_aaaaaaaaaaa1'
const BANK_B_ID = 's_aaaaaaaaaaa2'

function createBooks(edit: (year: YearFile) => YearFile = (year) => year): { office: OfficeFile; year: YearFile } {
  const office = createOfficeFile({ year: 2026, name: '架空の事業所', deviceId: DEVICE_ID, now: NOW, random: () => 0.5 })
  return { office, year: edit(createYearFile({ office, year: 2026, filing: 'blue', deviceId: DEVICE_ID, now: NOW })) }
}

function contextOf(books: { office: OfficeFile; year: YearFile }): AccountEditContext {
  const ids = ['s_aaaaaaaaaab1', 's_aaaaaaaaaab2']
  return { usage: collectAccountUsage(books.office, books.year), newId: () => ids.shift() ?? 's_aaaaaaaaaab9' }
}

const entry = (accountId: string, accountName: string, amount: number, subAccountId: string | null = null, subAccountName: string | null = null): VoucherEntry => ({
  accountId,
  accountName,
  subAccountId,
  subAccountName,
  amount,
})

function voucherOf<K extends VoucherKind>(id: string, no: number, kind: K, origin: VoucherOrigins[K], debit: VoucherEntry, credit: VoucherEntry): Voucher {
  const at = '2026-04-02T10:00:00+09:00'
  return { id, no, date: '2026-04-02', closing: false, kind, draft: false, origin, lines: [{ debit, credit, text: '架空の行' }], createdAt: at, enteredAt: at, businessPercent: null, updatedAt: at } as Voucher
}

const depositRow = (id: string, no: number, subAccountId: string | null = null): Voucher =>
  voucherOf(id, no, 'cashbook', null, entry(DEPOSIT_ID, '普通預金', 1000, subAccountId, subAccountId === null ? null : 'A銀行'), entry(SALES_ID, '売上高', 1000))

function withVouchers(...vouchers: Voucher[]): (year: YearFile) => YearFile {
  return (year) => ({ ...year, vouchers, lastVoucherNo: vouchers.length })
}

function withBanks(isVisible = true): (year: YearFile) => YearFile {
  return (year) => ({
    ...year,
    accounts: year.accounts.map((account) =>
      account.id !== DEPOSIT_ID
        ? account
        : {
            ...account,
            subAccounts: [
              { id: BANK_A_ID, name: 'A銀行', kana: 'AGINKOU', visible: isVisible, opening: 0 },
              { id: BANK_B_ID, name: 'B銀行', kana: 'BGINKOU', visible: isVisible, opening: 0 },
            ],
          },
    ),
  })
}

const both = (...edits: ((year: YearFile) => YearFile)[]) => (year: YearFile) => edits.reduce((current, edit) => edit(current), year)

describe('補助科目の無い行の数', () => {
  it('按分・減価償却の伝票は数えない。入力途中のカードの利用は数える', () => {
    const allocation = voucherOf('v_aaaaaaaaaaa3', 3, 'allocation', { allocationId: 'l_aaaaaaaaaaa1' }, entry(DEPOSIT_ID, '普通預金', 100), entry(SALES_ID, '売上高', 100))
    const depreciation = voucherOf('v_aaaaaaaaaaa4', 4, 'depreciation', { assetId: 'f_aaaaaaaaaaa1' }, entry(DEPOSIT_ID, '普通預金', 100), entry(SALES_ID, '売上高', 100))
    const draftUse: CardUse = { id: 'u_aaaaaaaaaaa1', cardId: 'c_aaaaaaaaaaa1', subAccountId: null, text: '', payDate: null, payDateEdited: false, businessPercent: null, draft: true, date: null, accountId: DEPOSIT_ID, amount: null }
    const { year } = createBooks(both(withVouchers(depositRow('v_aaaaaaaaaaa1', 1), depositRow('v_aaaaaaaaaaa2', 2, BANK_A_ID), allocation, depreciation), (file) => ({ ...file, cardUses: [draftUse] })))

    expect(countRowsWithoutSubAccount(year, DEPOSIT_ID)).toBe(2)
  })
})

describe('初めての補助科目を足すときに聞くこと', () => {
  it('補助科目がすでにある勘定科目と、行も開始残高も無い勘定科目では聞かない', () => {
    expect(subAccountPlacementQuestion(createBooks(both(withVouchers(depositRow('v_aaaaaaaaaaa1', 1)), withBanks())).year, DEPOSIT_ID)).toBeNull()
    expect(subAccountPlacementQuestion(createBooks().year, DEPOSIT_ID)).toBeNull()
  })

  it('行が無くても、勘定科目に開始残高があれば、足す前の開始残高で聞く', () => {
    const withOpening = (year: YearFile): YearFile => ({ ...year, accounts: year.accounts.map((account) => (account.id === DEPOSIT_ID ? { ...account, opening: 100000 } : account)) })

    expect(subAccountPlacementQuestion(createBooks(withOpening).year, DEPOSIT_ID)).toEqual({ rowCount: 0, opening: 100000 })
  })

  it('勘定科目に開始残高が無ければ、足す補助科目に開始残高を打って足しても、二重に入れない（打った額だけが入る）', () => {
    const books = createBooks()

    const result = buildSubAccountPlacement(books, { accountId: DEPOSIT_ID, name: 'A銀行', kana: 'AGINKOU', opening: 12000, target: 'other' }, contextOf(books))

    if (!result.ok) throw new Error(result.reason)
    expect(result.year.accounts.find((account) => account.id === DEPOSIT_ID)?.subAccounts.map((sub) => [sub.name, sub.opening])).toEqual([
      ['A銀行', 12000],
      ['その他', 0],
    ])
  })
})

describe('初めての補助科目を足して、前からある行を入れる', () => {
  it('入れた行と、カードの利用・引き落とし口座だけを書き換え、按分の伝票・ほかの勘定科目の記入・渡したファイルは変えない', () => {
    const allocation = voucherOf('v_aaaaaaaaaaa3', 3, 'allocation', { allocationId: 'l_aaaaaaaaaaa1' }, entry(DEPOSIT_ID, '普通預金', 100), entry(SALES_ID, '売上高', 100))
    const books = createBooks(withVouchers(depositRow('v_aaaaaaaaaaa1', 1), allocation))
    const before = structuredClone(books)

    const result = buildSubAccountPlacement(books, { accountId: DEPOSIT_ID, name: 'A銀行', kana: 'AGINKOU', opening: 0, target: 'added' }, contextOf(books))

    if (!result.ok) throw new Error(result.reason)
    expect(books).toEqual(before)
    const [placed, untouched] = result.year.vouchers
    expect(placed.lines[0].debit).toMatchObject({ accountId: DEPOSIT_ID, subAccountId: 's_aaaaaaaaaab1', subAccountName: 'A銀行' })
    expect(placed.lines[0].credit).toEqual(books.year.vouchers[0].lines[0].credit)
    expect(untouched).toBe(allocation)
  })

  it('断られる名前では、何も作らずに理由を返す', () => {
    const books = createBooks(withVouchers(depositRow('v_aaaaaaaaaaa1', 1)))

    expect(buildSubAccountPlacement(books, { accountId: DEPOSIT_ID, name: '', kana: '', opening: 0, target: 'other' }, contextOf(books))).toEqual({ ok: false, reason: 'emptyName' })
  })
})

// 行を入れた変更は、訂正・削除の履歴に、変わった行ごとに1件ずつ残る（要件定義.md 5.1、保存形式.md 4.7）
describe('行を入れたときの、訂正・削除の履歴', () => {
  const twoLineVoucher = (second: VoucherEntry, numbering: { no: number | null; enteredAt: string | null } = { no: 1, enteredAt: '2026-04-02T10:00:00+09:00' }): Voucher =>
    ({
      ...voucherOf('v_aaaaaaaaaaa1', 1, 'transfer', null, entry(DEPOSIT_ID, '普通預金', 300), entry(SALES_ID, '売上高', 300)),
      ...numbering,
      draft: numbering.no === null,
      lines: [
        { debit: entry(DEPOSIT_ID, '普通預金', 300), credit: entry(SALES_ID, '売上高', 300), text: '架空の1行目' },
        { debit: second, credit: entry(SALES_ID, '売上高', 200), text: '架空の2行目' },
      ],
    }) as Voucher

  function commitPlacement(books: { office: OfficeFile; year: YearFile }, result: ReturnType<typeof buildSubAccountPlacement>): YearFile {
    if (!result.ok) throw new Error(result.reason)
    const batches = ['h_aaaaaaaaaaa1', 'h_aaaaaaaaaaa2']
    return commitYearChange(books.year, result.year, { at: NOW, by: DEVICE_ID, cause: 'input', voucherEditUnit: 'line', newBatchId: () => batches.shift() ?? 'h_aaaaaaaaaaa9' })
  }

  const placeIntoBankA = (books: { office: OfficeFile; year: YearFile }) =>
    commitPlacement(books, buildSubAccountPlacement(books, { accountId: DEPOSIT_ID, name: 'A銀行', kana: 'AGINKOU', opening: 0, target: 'added' }, contextOf(books)))

  const subOf = (line: { debit: { subAccountId: string | null } | null; credit: { subAccountId: string | null } | null }) => [line.debit?.subAccountId ?? null, line.credit?.subAccountId ?? null]

  it('帳簿に入った伝票の2行を入れると、訂正が2件になる。1件目は1行目だけ、2件目は2行目だけが変わり、1件目の変更後が2件目の変更前になる。2件は同じ操作の印で、番号は続く', () => {
    const books = createBooks(withVouchers(twoLineVoucher(entry(DEPOSIT_ID, '普通預金', 200))))

    const history = placeIntoBankA(books).history

    expect(history.map((item) => [item.seq, item.target, item.action, item.batch, item.id, item.no])).toEqual([
      [1, 'voucher', 'edit', 'h_aaaaaaaaaaa1', 'v_aaaaaaaaaaa1', 1],
      [2, 'voucher', 'edit', 'h_aaaaaaaaaaa1', 'v_aaaaaaaaaaa1', 1],
    ])
    const [first, second] = history
    if (first.target !== 'voucher' || first.action !== 'edit' || second.target !== 'voucher' || second.action !== 'edit') throw new Error('伝票の訂正のはず')
    const A = 's_aaaaaaaaaab1'
    expect(first.before.lines.map(subOf)).toEqual([
      [null, null],
      [null, null],
    ])
    expect(first.after.lines.map(subOf)).toEqual([
      [A, null],
      [null, null],
    ])
    expect(second.before).toEqual(first.after)
    expect(second.after.lines.map(subOf)).toEqual([
      [A, null],
      [A, null],
    ])
    expect(second.after.lines.map((line) => [line.debit?.amount, line.text])).toEqual([
      [300, '架空の1行目'],
      [200, '架空の2行目'],
    ])
  })

  it('2行目の記入が別の勘定科目（現金）なら、訂正は1件', () => {
    const books = createBooks(withVouchers(twoLineVoucher(entry('k_001', '現金', 200))))

    expect(placeIntoBankA(books).history).toHaveLength(1)
  })

  it('一度も帳簿に入っていない伝票は、行を入れても訂正を書かない', () => {
    const books = createBooks((year) => ({ ...year, vouchers: [twoLineVoucher(entry(DEPOSIT_ID, '普通預金', 200), { no: null, enteredAt: null })], lastVoucherNo: 0 }))

    const committed = placeIntoBankA(books)

    expect(committed.history).toEqual([])
    expect(committed.vouchers[0].lines.map(subOf)).toEqual([
      ['s_aaaaaaaaaab1', null],
      ['s_aaaaaaaaaab1', null],
    ])
  })

  it('1行の借方と貸方の両方を入れても、その行の訂正は1件', () => {
    const books = createBooks(withVouchers(voucherOf('v_aaaaaaaaaaa1', 1, 'transfer', null, entry(DEPOSIT_ID, '普通預金', 500), entry(DEPOSIT_ID, '普通預金', 500))))

    const history = placeIntoBankA(books).history

    expect(history).toHaveLength(1)
    if (history[0].target !== 'voucher' || history[0].action !== 'edit') throw new Error('伝票の訂正のはず')
    expect(history[0].after.lines.map(subOf)).toEqual([['s_aaaaaaaaaab1', 's_aaaaaaaaaab1']])
  })

  it('知らせから入れても、変わった行ごとに1件。開始残高は変わらないので、開始残高の履歴は書かない', () => {
    const books = createBooks(both(withVouchers(twoLineVoucher(entry(DEPOSIT_ID, '普通預金', 200))), withBanks()))

    const history = commitPlacement(books, buildRowsPlacement(books, DEPOSIT_ID, BANK_A_ID, contextOf(books))).history

    expect(history.map((item) => [item.target, item.action])).toEqual([
      ['voucher', 'edit'],
      ['voucher', 'edit'],
    ])
  })

  it('伝票ごとに書くとき（ふつうの訂正）は、同じ変更でも伝票ごとに1件', () => {
    const books = createBooks(withVouchers(twoLineVoucher(entry(DEPOSIT_ID, '普通預金', 200))))
    const result = buildSubAccountPlacement(books, { accountId: DEPOSIT_ID, name: 'A銀行', kana: 'AGINKOU', opening: 0, target: 'added' }, contextOf(books))
    if (!result.ok) throw new Error(result.reason)

    const committed = commitYearChange(books.year, result.year, { at: NOW, by: DEVICE_ID, cause: 'input', voucherEditUnit: 'voucher', newBatchId: () => 'h_aaaaaaaaaaa1' })

    expect(committed.history).toHaveLength(1)
  })
})

describe('補助科目のある勘定科目の、補助科目の無い行', () => {
  it('知らせは、表示が真の補助科目がある出納帳の口座のうち、補助科目の無い行があるものだけ', () => {
    expect(listSubAccountRowNotices(createBooks(both(withVouchers(depositRow('v_aaaaaaaaaaa1', 1)), withBanks())).year)).toEqual([
      { accountId: DEPOSIT_ID, accountName: '普通預金', rowCount: 1 },
    ])
    expect(listSubAccountRowNotices(createBooks(both(withVouchers(depositRow('v_aaaaaaaaaaa1', 1)), withBanks(false))).year)).toEqual([])
    expect(listSubAccountRowNotices(createBooks(both(withVouchers(depositRow('v_aaaaaaaaaaa1', 1, BANK_A_ID)), withBanks())).year)).toEqual([])
  })

  it('伝票の補助科目の無い行が出ている知らせの勘定科目。補助科目に入った伝票・按分の伝票・無い伝票では空', () => {
    const allocation = voucherOf('v_aaaaaaaaaa13', 3, 'allocation', { allocationId: 'l_aaaaaaaaaaa1' }, entry(DEPOSIT_ID, '普通預金', 100), entry(SALES_ID, '売上高', 100))
    const { year } = createBooks(both(withVouchers(depositRow('v_aaaaaaaaaa11', 1), depositRow('v_aaaaaaaaaa12', 2, BANK_A_ID), allocation), withBanks()))

    expect(subAccountRowNoticeAccountIdsOf(year, 'v_aaaaaaaaaa11')).toEqual([DEPOSIT_ID])
    expect(subAccountRowNoticeAccountIdsOf(year, 'v_aaaaaaaaaa12')).toEqual([])
    expect(subAccountRowNoticeAccountIdsOf(year, 'v_aaaaaaaaaa13')).toEqual([])
    expect(subAccountRowNoticeAccountIdsOf(year, 'v_aaaaaaaaaa99')).toEqual([])
  })

  it('選択肢は表示が真の補助科目と「その他」。表示が外れた「その他」に入れると、表示を付けて使い、新しく足さない', () => {
    const hiddenOther = (year: YearFile): YearFile => ({
      ...year,
      accounts: year.accounts.map((account) =>
        account.id === DEPOSIT_ID ? { ...account, subAccounts: [...account.subAccounts, { id: 's_aaaaaaaaaaa3', name: 'その他', kana: 'SONOTA', visible: false, opening: 0 }] } : account,
      ),
    })
    const books = createBooks(both(withVouchers(depositRow('v_aaaaaaaaaaa1', 1)), withBanks(), hiddenOther))
    books.office = { ...books.office, accounts: books.office.accounts.map((account) => ({ ...account, subAccounts: books.year.accounts.find((item) => item.id === account.id)?.subAccounts.map(({ opening: _, ...sub }) => sub) ?? [] })) }

    expect(listSubAccountRowChoices(books.year, DEPOSIT_ID)).toEqual([
      { subAccountId: BANK_A_ID, name: 'A銀行' },
      { subAccountId: BANK_B_ID, name: 'B銀行' },
      { subAccountId: null, name: 'その他' },
    ])
    const result = buildRowsPlacement(books, DEPOSIT_ID, null, contextOf(books))

    if (!result.ok) throw new Error(result.reason)
    const subs = result.year.accounts.find((account) => account.id === DEPOSIT_ID)?.subAccounts
    expect(subs?.map((sub) => [sub.id, sub.visible])).toEqual([
      [BANK_A_ID, true],
      [BANK_B_ID, true],
      ['s_aaaaaaaaaaa3', true],
    ])
    expect(result.year.vouchers[0].lines[0].debit).toMatchObject({ subAccountId: 's_aaaaaaaaaaa3', subAccountName: 'その他' })
  })
})

describe('入れると壊れる行・あとで外れる記入', () => {
  const bankA = (amount: number): VoucherEntry => entry(DEPOSIT_ID, '普通預金', amount, BANK_A_ID, 'A銀行')
  const deposit = (amount: number): VoucherEntry => entry(DEPOSIT_ID, '普通預金', amount)

  it('反対側がもうA銀行の行は、A銀行には入れずに残し、窓にもA銀行を出さない。B銀行には入る', () => {
    const books = createBooks(both(withBanks(), withVouchers(voucherOf('v_aaaaaaaaaaa1', 1, 'cashbook', null, bankA(3000), deposit(3000)))))

    expect(listSubAccountRowChoices(books.year, DEPOSIT_ID).map((choice) => choice.name)).toEqual(['B銀行', 'その他'])
    const intoA = buildRowsPlacement(books, DEPOSIT_ID, BANK_A_ID, contextOf(books))
    const intoB = buildRowsPlacement(books, DEPOSIT_ID, BANK_B_ID, contextOf(books))

    if (!intoA.ok || !intoB.ok) throw new Error('断られた')
    expect(intoA.year.vouchers[0]).toBe(books.year.vouchers[0])
    expect(intoB.year.vouchers[0].lines[0].credit).toMatchObject({ subAccountId: BANK_B_ID, subAccountName: 'B銀行' })
  })

  it('個別の按分の私用分（事業主貸）と、帳簿にない口座のカードの事業主借は、数えず、入れない', () => {
    const { year } = createBooks()
    const ownerDraw = year.accounts.find((account) => account.role === 'ownerDraw')
    const ownerLoan = year.accounts.find((account) => account.role === 'ownerLoan')
    if (ownerDraw === undefined || ownerLoan === undefined) throw new Error('事業主貸か事業主借が無い')
    const draw = entry(ownerDraw.id, ownerDraw.name, 200)
    const split: Voucher = { ...depositRow('v_aaaaaaaaaaa1', 1), businessPercent: 80, lines: [{ debit: entry('k_037', '消耗品費', 800), credit: deposit(1000), text: '' }, { debit: draw, credit: null, text: '' }] } as Voucher
    const use = voucherOf('v_aaaaaaaaaaa2', 2, 'cardUse', { cardUseId: 'u_aaaaaaaaaaa1' }, entry('k_037', '消耗品費', 500), entry(ownerLoan.id, ownerLoan.name, 500))
    const transfer = voucherOf('v_aaaaaaaaaaa3', 3, 'transfer', null, draw, entry(ownerLoan.id, ownerLoan.name, 200))
    const books = createBooks(withVouchers(split, use, transfer))

    // 人が振替伝票に入れた事業主貸・事業主借だけを数える
    expect(countRowsWithoutSubAccount(books.year, ownerDraw.id)).toBe(1)
    expect(countRowsWithoutSubAccount(books.year, ownerLoan.id)).toBe(1)
    const placed = buildSubAccountPlacement(books, { accountId: ownerDraw.id, name: '国民年金', kana: '', opening: 0, target: 'added' }, contextOf(books))
    if (!placed.ok) throw new Error(placed.reason)
    expect(placed.year.vouchers[0]).toBe(books.year.vouchers[0])
    expect(placed.year.vouchers[2].lines[0].debit).toMatchObject({ subAccountName: '国民年金' })
  })

  it.each([
    ['A銀行に入れる', 'added' as const, [['A銀行', 150000]]],
    ['その他に入れる', 'other' as const, [['A銀行', 150000], ['その他', 0]]],
  ])('打った開始残高が勘定科目の開始残高を超えていれば、「%s」でも打った額のまま', (_name, target, expected) => {
    const books = createBooks((year) => ({ ...year, accounts: year.accounts.map((account) => (account.id === DEPOSIT_ID ? { ...account, opening: 100000 } : account)) }))

    const result = buildSubAccountPlacement(books, { accountId: DEPOSIT_ID, name: 'A銀行', kana: '', opening: 150000, target }, contextOf(books))

    if (!result.ok) throw new Error(result.reason)
    expect(result.year.accounts.find((account) => account.id === DEPOSIT_ID)?.subAccounts.map((sub) => [sub.name, sub.opening])).toEqual(expected)
  })

  it.each<[string, VoucherKind]>([
    ['出納帳の行', 'cashbook'],
    ['振替伝票', 'transfer'],
  ])('補助科目だけが足りなかった入力途中の%sは、入れると確定する。金額の足りない行は、入力途中のまま', (_name, kind) => {
    const complete: Voucher = { ...voucherOf('v_aaaaaaaaaaa1', 1, kind, null, deposit(1000), entry(SALES_ID, '売上高', 1000)), draft: true, no: null, enteredAt: null } as Voucher
    const lacking: Voucher = { ...complete, id: 'v_aaaaaaaaaaa2', lines: [{ debit: { ...deposit(1000), amount: null }, credit: { ...entry(SALES_ID, '売上高', 1000), amount: null }, text: '' }] } as Voucher
    const books = createBooks(both(withBanks(), withVouchers(complete, lacking)))

    const result = buildRowsPlacement(books, DEPOSIT_ID, BANK_A_ID, contextOf(books))

    if (!result.ok) throw new Error(result.reason)
    expect(result.year.vouchers.map((voucher: PendingVoucher) => [voucher.draft, voucher.lines[0].debit?.subAccountId])).toEqual([
      [false, BANK_A_ID],
      [true, BANK_A_ID],
    ])
  })
})
