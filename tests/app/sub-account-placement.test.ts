// @vitest-environment happy-dom
import { DOMWrapper, enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { commitYearChange, emptyCardRowInput } from '@core/ledger'
import type { CardRowInput } from '@core/ledger'
import type { BookCard, Voucher, VoucherEntry, YearFile } from '@core/model'
import { asClosedYear } from '../fixtures/closedYear'
import { cardFieldIn, cardRowByText, editingCardRow, leaveCardTable } from './cardPage'
import type { LedgerStorage } from '../../src/storage/types'
import { formatDateTime } from '../../src/stores/dateTime'
import type { LedgerStore } from '../../src/stores/ledger'
import {
  activeFieldName,
  clickRow,
  fieldIn,
  focusField,
  focusNewRow,
  isDraftRow,
  leaveTable,
  newRow,
  press,
  readSavedYear,
  rowContaining,
  rowText,
  settle,
  tableRows,
  typeAndTab,
  typeText,
} from './cashbookInput'
import { dialogButtonNames, dialogTitle } from './deleteConfirm'
import { click, clickableByName, compact, editYearFile, firstMissingInOrder, mountApp, selectedTabName, storageWithLedgers, tabs, textOf } from './mountApp'
import { clickInDialog, openNoticeDialog } from './procedures'
import { ACCOUNT, TEST_YEAR, cashIncomeVoucher, yearFolderOf } from './support'
import { enterLine, filledLines, leaveSlip, openPage, openSlip, pageButton, slipLines, typeLine } from './transferPage'

enableAutoUnmount(afterEach)

// Issue 旧#89。出納帳の「（補助科目なし）」のタブをやめ、前からある行（補助科目の無い行）と残りの開始残高を、補助科目に入れる。
// - 補助科目の無い勘定科目に1つ目の補助科目を足すときは、窓で入れ先を聞く（勘定科目・補助科目の画面、出納帳・振替伝票の補助科目の欄）
// - 補助科目の無い行がすでにある帳簿では、出納帳の上の赤い知らせから補助科目に入れる
// 帳簿は架空のもの（2026年。今日は 2026-05-20）。
const NOW = () => new Date('2026-05-20T09:30:00+09:00')
const OFFICE = '架空の事業所'
const FOLDER = yearFolderOf(OFFICE, TEST_YEAR)

const DEPOSIT_ID = 'k_004' // 普通預金
const BANK_A_ID = 's_aaaaaaaaaaa1'
const BANK_B_ID = 's_aaaaaaaaaaa2'
const NO_SUB_ACCOUNT = '（補助科目なし）'

const deposit = (amount: number): VoucherEntry => ({ accountId: DEPOSIT_ID, accountName: '普通預金', subAccountId: null, subAccountName: null, amount })
const sales = (amount: number): VoucherEntry => ({ accountId: ACCOUNT.sales, accountName: '売上高', subAccountId: null, subAccountName: null, amount })
const supplies = (amount: number): VoucherEntry => ({ accountId: ACCOUNT.supplies, accountName: '消耗品費', subAccountId: null, subAccountName: null, amount })
const cash = (amount: number): VoucherEntry => ({ accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount })

// 前からある行の摘要（日付の順）
const ROW_TEXTS = ['架空の入金1', '架空の入金2', '架空の入金3']

// 帳簿に入った、出納帳か振替伝票の伝票（no は 2 から。1 は support の現金の売上）
type BookLine = { debit: VoucherEntry; credit: VoucherEntry; text: string }
function bookVoucher(id: string, no: number, date: string, lines: BookLine[], kind: 'cashbook' | 'transfer' = 'cashbook'): Voucher {
  const at = `${date}T10:00:00+09:00`
  return { id, no, date, closing: false, kind, draft: false, origin: null, lines, createdAt: at, enteredAt: at, businessPercent: null, updatedAt: at }
}

// 普通預金（補助科目なし）に、補助科目を付けていない行を3つ入れる（Issue の「確認方法」の用意）。現金の売上（no1）もそのまま残す
function withRowsWithoutSubAccount(year: YearFile): YearFile {
  const rows = ROW_TEXTS.map((text, index) =>
    bookVoucher(`v_aaaaaaaaaab${index + 1}`, index + 2, `2026-04-0${index + 2}`, [{ debit: deposit(1000 * (index + 1)), credit: sales(1000 * (index + 1)), text }]),
  )
  return { ...year, lastVoucherNo: 4, vouchers: [cashIncomeVoucher('v_aaaaaaaaaaa1', 1), ...rows] }
}

// 勘定科目の開始残高を変える（補助科目は変えない）
function withOpening(accountId: string, opening: number): (year: YearFile) => YearFile {
  return (year) => ({ ...year, accounts: year.accounts.map((account) => (account.id === accountId ? { ...account, opening } : account)) })
}

// 普通預金に補助科目（A銀行・B銀行）を付ける。開始残高は A銀行 800,000、B銀行 0。表示は isVisible
function withBanks(isVisible = true): (year: YearFile) => YearFile {
  return (year) => ({
    ...year,
    accounts: year.accounts.map((account) =>
      account.id !== DEPOSIT_ID
        ? account
        : {
            ...account,
            subAccounts: [
              { id: BANK_A_ID, name: 'A銀行', kana: 'AGINKOU', visible: isVisible, opening: 800000 },
              { id: BANK_B_ID, name: 'B銀行', kana: 'BGINKOU', visible: isVisible, opening: 0 },
            ],
          },
    ),
  })
}

async function mountBook(...edits: ((year: YearFile) => YearFile)[]) {
  const storage = await storageWithLedgers([{ name: OFFICE, filing: 'blue', year: TEST_YEAR }])
  await editYearFile(storage, FOLDER, TEST_YEAR, (year) => edits.reduce((current, edit) => edit(current), year))
  const mounted = await mountApp(storage, NOW)
  await mounted.session.openBook(FOLDER)
  await flushPromises()
  return { ...mounted, storage }
}

function yearOf(store: LedgerStore): YearFile {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
}

function depositOf(store: LedgerStore) {
  const found = yearOf(store).accounts.find((account) => account.id === DEPOSIT_ID)
  if (found === undefined) throw new Error('普通預金が無い')
  return found
}

function subAccountNamed(store: LedgerStore, accountId: string, name: string) {
  const found = yearOf(store)
    .accounts.find((account) => account.id === accountId)
    ?.subAccounts.filter((sub) => sub.name === name)
  if (found?.length !== 1) throw new Error(`補助科目「${name}」が${found?.length ?? 0}個ある（1個のはず）`)
  return found[0]
}

// 伝票の、その勘定科目の記入（借方・貸方の両方。空の記入は除く）
function entriesOf(year: YearFile, accountId: string): { voucherId: string; subAccountId: string | null; subAccountName: string | null }[] {
  return year.vouchers.flatMap((voucher) =>
    voucher.lines.flatMap((line) =>
      [line.debit, line.credit]
        .filter((entry) => entry !== null && entry.accountId === accountId)
        .map((entry) => ({ voucherId: voucher.id, subAccountId: entry?.subAccountId ?? null, subAccountName: entry?.subAccountName ?? null })),
    ),
  )
}

// 前からある行（ROW_TEXTS の伝票）の、普通預金の記入の補助科目の ID
function placedSubAccountIds(year: YearFile): (string | null)[] {
  const ids = new Set(['v_aaaaaaaaaab1', 'v_aaaaaaaaaab2', 'v_aaaaaaaaaab3'])
  return entriesOf(year, DEPOSIT_ID)
    .filter((entry) => ids.has(entry.voucherId))
    .map((entry) => entry.subAccountId)
}

// 開いている、入れ先を聞く窓。開いていなければ失敗させる
function requirePlacementDialog(): HTMLElement {
  const dialog = openNoticeDialog()
  if (dialog === null) throw new Error('入れ先を聞く窓が出ていない')
  return dialog
}

// 窓の見出し・説明・ボタン
function dialogForm(dialog: HTMLElement): { title: string; text: string; buttons: string[] } {
  return { title: dialogTitle(dialog), text: compact(dialog.textContent ?? ''), buttons: dialogButtonNames(dialog) }
}

function focusedDialogButton(): string {
  const focused = document.activeElement
  if (!(focused instanceof HTMLButtonElement) || !requirePlacementDialog().contains(focused)) throw new Error('窓のボタンにフォーカスが無い')
  return compact(focused.textContent ?? '')
}

async function chooseInDialog(name: string): Promise<void> {
  await clickInDialog(requirePlacementDialog(), name)
}

function tabNames(wrapper: VueWrapper): string[] {
  return tabs(wrapper).map(textOf)
}

async function openTab(wrapper: VueWrapper, name: string): Promise<void> {
  const found = tabs(wrapper).filter((tab) => textOf(tab).endsWith(compact(name)))
  if (found.length !== 1) throw new Error(`「${name}」のタブが${found.length}個ある（1個のはず）`)
  await click(found[0])
}

function tableText(wrapper: VueWrapper): string {
  return tableRows(wrapper).map(rowText).join('')
}

async function pressUndo(): Promise<void> {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true }))
  await flushPromises()
}

// ---- 勘定科目・補助科目の画面 ----

function main(wrapper: VueWrapper) {
  return wrapper.get('main')
}

function byLabel(wrapper: VueWrapper, label: string): DOMWrapper<HTMLInputElement> {
  const found = main(wrapper).findAll<HTMLInputElement>(`[aria-label="${label}"]`)
  if (found.length !== 1) throw new Error(`読み上げ名「${label}」の要素が${found.length}個ある（1個のはず）`)
  return found[0]
}

// 勘定科目・補助科目の画面を出し、区分を選んで、勘定科目の行を選ぶ（補助科目の追加の行が出る）
async function openAccountRow(wrapper: VueWrapper, category: string, accountName: string): Promise<void> {
  await click(clickableByName(wrapper.get('nav'), '勘定科目・補助科目'))
  const categories = main(wrapper)
    .get('[role="list"][aria-label="勘定科目の区分"]')
    .findAll('[role="button"]')
    .filter((item) => textOf(item) === compact(category))
  if (categories.length !== 1) throw new Error(`区分「${category}」のボタンが${categories.length}個ある（1個のはず）`)
  await click(categories[0])
  // 行の欄（左から 0: 表示、1: 貸借、2: 名前）。貸借の欄を押すと行を選ぶ
  const rows = main(wrapper)
    .findAll('.r')
    .filter((row) => compact(row.element.children[2]?.textContent ?? '') === compact(accountName))
  if (rows.length !== 1) throw new Error(`「${accountName}」の行が${rows.length}個ある（1個のはず）`)
  await click(new DOMWrapper(rows[0].element.children[1]))
}

// 補助科目の追加の行に入れ、名前の欄の return で足す
async function addSubAccountOnAccountsPage(wrapper: VueWrapper, accountName: string, values: { name: string; kana?: string; opening?: string }): Promise<void> {
  const nameInput = byLabel(wrapper, `${accountName}の新しい補助科目の名前`)
  await nameInput.setValue(values.name)
  if (values.kana !== undefined) await byLabel(wrapper, `${accountName}の新しい補助科目のKANA`).setValue(values.kana)
  if (values.opening !== undefined) await byLabel(wrapper, `${accountName}の新しい補助科目の開始残高`).setValue(values.opening)
  await nameInput.trigger('keydown', { key: 'Enter' })
  await flushPromises()
}

async function addBankA(wrapper: VueWrapper, values: { opening?: string } = {}): Promise<void> {
  await openAccountRow(wrapper, '現預金', '普通預金')
  await addSubAccountOnAccountsPage(wrapper, '普通預金', { name: 'A銀行', kana: 'AGINKOU', ...values })
}

describe('勘定科目・補助科目の画面で、補助科目の無い行がある勘定科目に、1つ目の補助科目を足すとき', () => {
  it('窓が出て、見出し・行の件数・ボタンが Issue のとおり。初めのフォーカスは「やめる」。まだ足さない', async () => {
    const { wrapper, store } = await mountBook(withRowsWithoutSubAccount)

    await addBankA(wrapper)

    expect(dialogForm(requirePlacementDialog())).toEqual({
      title: '普通預金の、前からある行をどこに入れますか？',
      text: expect.stringContaining('補助科目の無い行が3件あります。'),
      buttons: ['やめる', 'その他に入れる', 'A銀行に入れる'],
    })
    expect(focusedDialogButton()).toBe('やめる')
    expect(depositOf(store).subAccounts).toEqual([])
  })

  it.each<[string, () => Promise<unknown>]>([
    ['「やめる」', () => chooseInDialog('やめる')],
    ['esc', () => press('Escape')],
  ])('%sでは、補助科目を足さず、打った名前は欄に残る。帳簿も取り消しも変わらず、タブと行は前のまま', async (_name, cancel) => {
    const { wrapper, store } = await mountBook(withRowsWithoutSubAccount)
    const year = store.year.value
    const office = store.office.value
    const canUndo = store.canUndo.value
    await addBankA(wrapper)
    requirePlacementDialog()

    await cancel()

    expect(openNoticeDialog()).toBeNull()
    expect(store.year.value).toBe(year)
    expect(store.office.value).toBe(office)
    expect(store.canUndo.value).toBe(canUndo)
    expect(byLabel(wrapper, '普通預金の新しい補助科目の名前').element.value).toBe('A銀行')
    await click(clickableByName(wrapper.get('nav'), '出納帳'))
    expect(tabNames(wrapper)).toEqual(['⌘1現金', '⌘2普通預金'])
    await openTab(wrapper, '普通預金')
    for (const text of ROW_TEXTS) expect(tableText(wrapper)).toContain(text)
  })

  it('「A銀行に入れる」では、A銀行だけを足し、3つの行が A銀行に入る。出納帳のタブは「普通預金 / A銀行」だけで、「（補助科目なし）」のタブは無い', async () => {
    const { wrapper, store, storage } = await mountBook(withRowsWithoutSubAccount)
    await addBankA(wrapper)

    await chooseInDialog('A銀行に入れる')
    await settle(store)

    expect(openNoticeDialog()).toBeNull()
    expect(depositOf(store).subAccounts).toMatchObject([{ name: 'A銀行', kana: 'AGINKOU', opening: 0 }])
    const bankA = subAccountNamed(store, DEPOSIT_ID, 'A銀行')
    const saved = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(placedSubAccountIds(saved)).toEqual([bankA.id, bankA.id, bankA.id])
    expect(entriesOf(saved, DEPOSIT_ID).every((entry) => entry.subAccountName === 'A銀行')).toBe(true)
    // ほかの勘定科目の、補助科目の無い記入（現金・売上高）には触らない
    expect(entriesOf(saved, ACCOUNT.cash)).toEqual([{ voucherId: 'v_aaaaaaaaaaa1', subAccountId: null, subAccountName: null }])
    expect(entriesOf(saved, ACCOUNT.sales).every((entry) => entry.subAccountId === null)).toBe(true)

    await click(clickableByName(wrapper.get('nav'), '出納帳'))
    expect(tabNames(wrapper)).toEqual(['⌘1現金', '⌘2普通預金/A銀行'])
    expect(tabNames(wrapper).some((name) => name.includes(NO_SUB_ACCOUNT))).toBe(false)
    await openTab(wrapper, '普通預金/A銀行')
    for (const text of ROW_TEXTS) expect(tableText(wrapper)).toContain(text)
  })

  it('「A銀行に入れる」のあと、いちばん下の行の最後の欄で tab を押すと、新しい行の日付へ進む', async () => {
    const { wrapper } = await mountBook(withRowsWithoutSubAccount)
    await addBankA(wrapper)
    await chooseInDialog('A銀行に入れる')
    await click(clickableByName(wrapper.get('nav'), '出納帳'))
    await openTab(wrapper, '普通預金/A銀行')
    const last = ROW_TEXTS[ROW_TEXTS.length - 1]

    await clickRow(rowContaining(wrapper, last))
    // 入金の行なので、最後の欄は収入（支出の欄は出ない）
    await focusField(fieldIn(rowContaining(wrapper, last), '収入'))
    await press('Tab')

    expect(activeFieldName()).toBe('日付')
    expect(newRow(wrapper).contains(document.activeElement)).toBe(true)
    expect(rowText(newRow(wrapper))).not.toContain(last)
  })

  it('帳簿に入っている3つの行は、補助科目の変更が1件ずつ、同じ操作の印（batch）で「訂正・削除の履歴」に残る', async () => {
    const { wrapper, store, storage } = await mountBook(withRowsWithoutSubAccount)
    await addBankA(wrapper)

    await chooseInDialog('A銀行に入れる')
    await settle(store)

    const bankA = subAccountNamed(store, DEPOSIT_ID, 'A銀行')
    const saved = await readSavedYear(storage, FOLDER, TEST_YEAR)
    const edits = saved.history.filter((entry) => entry.target === 'voucher')
    expect(edits.map((entry) => [entry.action, entry.cause, entry.id])).toEqual([
      ['edit', 'input', 'v_aaaaaaaaaab1'],
      ['edit', 'input', 'v_aaaaaaaaaab2'],
      ['edit', 'input', 'v_aaaaaaaaaab3'],
    ])
    expect(new Set(edits.map((entry) => entry.batch)).size).toBe(1)
    expect(edits[0].batch).not.toBeNull()
    for (const entry of edits) {
      if (entry.action !== 'edit') throw new Error('edit のはず')
      expect(entry.before.lines[0].debit).toMatchObject({ accountId: DEPOSIT_ID, subAccountId: null })
      expect(entry.after.lines[0].debit).toMatchObject({ accountId: DEPOSIT_ID, subAccountId: bankA.id, subAccountName: 'A銀行' })
    }
  })

  it('同じ伝票の2行を入れると、「訂正・削除の履歴」に、その伝票の訂正が行ごとに2件出る（太字は各1行）。保存したファイルは検査に通り、command + Z の1回で2行とも戻る', async () => {
    const twoLines = bookVoucher('v_aaaaaaaaaac2', 5, '2026-04-10', [
      { debit: deposit(300), credit: sales(300), text: '架空の300円' },
      { debit: deposit(200), credit: sales(200), text: '架空の200円' },
    ], 'transfer')
    const { wrapper, store, storage } = await mountBook((year) => ({ ...year, lastVoucherNo: 5, vouchers: [...year.vouchers, twoLines] }))
    const before = store.year.value
    await addBankA(wrapper)
    await chooseInDialog('A銀行に入れる')
    await settle(store)

    const saved = await readSavedYear(storage, FOLDER, TEST_YEAR)
    const edits = saved.history.filter((entry) => entry.target === 'voucher' && entry.id === 'v_aaaaaaaaaac2')
    expect(edits.map((entry) => [entry.action, entry.no])).toEqual([
      ['edit', 5],
      ['edit', 5],
    ])
    expect(edits[1].seq).toBe(edits[0].seq + 1)
    expect(edits[1].batch).toBe(edits[0].batch)

    await click(clickableByName(wrapper.get('nav'), '訂正・削除の履歴'))
    const rows = main(wrapper)
      .findAll('.history .r.c:not(.h)')
      .filter((row) => compact(row.get('.n').text()) === '5')
    expect(rows).toHaveLength(2)
    // 変更後の欄で、太字（変わった所）がある行の摘要。新しい操作が上なので、200円の行が先
    const changedTexts = rows.map((row) => {
      const after = row.get('.ba').element.children[1]
      return Array.from(after.querySelectorAll('.v'))
        .filter((line) => line.querySelector('b') !== null)
        .map((line) => compact(line.textContent ?? ''))
    })
    expect(changedTexts).toEqual([[expect.stringContaining('200')], [expect.stringContaining('300')]])

    // 取り消しは、勘定科目・補助科目の画面で押す（訂正・削除の履歴の画面には、取り消しが無い）
    await click(clickableByName(wrapper.get('nav'), '勘定科目・補助科目'))
    await pressUndo()
    await settle(store)
    expect(yearOf(store).vouchers).toEqual(before?.vouchers)
    expect(depositOf(store).subAccounts).toEqual([])
  })

  it('「その他に入れる」では、A銀行と「その他」（KANA は SONOTA）を足し、3つの行と残りの開始残高は「その他」に入る。勘定科目の開始残高は変わらない', async () => {
    const { wrapper, store, storage } = await mountBook(withRowsWithoutSubAccount, withOpening(DEPOSIT_ID, 100000))
    await addBankA(wrapper)

    await chooseInDialog('その他に入れる')
    await settle(store)

    expect(depositOf(store)).toMatchObject({
      opening: 100000,
      subAccounts: [
        { name: 'A銀行', kana: 'AGINKOU', opening: 0 },
        { name: 'その他', kana: 'SONOTA', opening: 100000 },
      ],
    })
    const other = subAccountNamed(store, DEPOSIT_ID, 'その他')
    expect(placedSubAccountIds(await readSavedYear(storage, FOLDER, TEST_YEAR))).toEqual([other.id, other.id, other.id])

    await click(clickableByName(wrapper.get('nav'), '出納帳'))
    expect(tabNames(wrapper)).toEqual(['⌘1現金', '⌘2普通預金/A銀行', '⌘3普通預金/その他'])
    await openTab(wrapper, '普通預金/その他')
    for (const text of ROW_TEXTS) expect(tableText(wrapper)).toContain(text)
  })

  it('「その他に入れる」のあと command + Z を1回押すと、補助科目が2つとも消え（両方のファイルで）、3つの行と開始残高が普通預金に戻る', async () => {
    const { wrapper, store } = await mountBook(withRowsWithoutSubAccount, withOpening(DEPOSIT_ID, 100000))
    const before = store.year.value
    await addBankA(wrapper)
    await chooseInDialog('その他に入れる')
    expect(depositOf(store).subAccounts).toHaveLength(2)

    await pressUndo()
    await settle(store)

    expect(depositOf(store)).toMatchObject({ opening: 100000, subAccounts: [] })
    expect(store.office.value?.accounts.find((account) => account.id === DEPOSIT_ID)?.subAccounts).toEqual([])
    expect(placedSubAccountIds(yearOf(store))).toEqual([null, null, null])
    expect(yearOf(store).vouchers).toEqual(before?.vouchers)
    await click(clickableByName(wrapper.get('nav'), '出納帳'))
    expect(tabNames(wrapper)).toEqual(['⌘1現金', '⌘2普通預金'])
  })

  it('足す名前が「その他」のときは、「その他に入れる」を1つだけ出し、「その他」を1つだけ足して行を入れる', async () => {
    const { wrapper, store } = await mountBook(withRowsWithoutSubAccount)
    await openAccountRow(wrapper, '現預金', '普通預金')
    await addSubAccountOnAccountsPage(wrapper, '普通預金', { name: 'その他', kana: 'SONOTA' })

    expect(dialogButtonNames(requirePlacementDialog())).toEqual(['やめる', 'その他に入れる'])
    await chooseInDialog('その他に入れる')

    expect(depositOf(store).subAccounts).toMatchObject([{ name: 'その他', kana: 'SONOTA', opening: 0 }])
    const other = subAccountNamed(store, DEPOSIT_ID, 'その他')
    expect(placedSubAccountIds(yearOf(store))).toEqual([other.id, other.id, other.id])
  })

  it('行の件数には、入力途中の行も入れる。入れると、入力途中の行の記入も補助科目に入る', async () => {
    const draft: Voucher = {
      id: 'v_aaaaaaaaaac1',
      no: null,
      date: '2026-04-20',
      closing: false,
      kind: 'cashbook',
      draft: true,
      origin: null,
      lines: [{ debit: deposit(700), credit: { accountId: null, accountName: null, subAccountId: null, subAccountName: null, amount: null }, text: '架空の入力途中' }],
      createdAt: '2026-04-20T10:00:00+09:00',
      enteredAt: null,
      businessPercent: null,
      updatedAt: '2026-04-20T10:00:00+09:00',
    }
    const { wrapper, store } = await mountBook(withRowsWithoutSubAccount, (year) => ({ ...year, vouchers: [...year.vouchers, draft] }))
    await addBankA(wrapper)

    expect(dialogForm(requirePlacementDialog()).text).toContain('補助科目の無い行が4件あります。')
    await chooseInDialog('A銀行に入れる')

    const bankA = subAccountNamed(store, DEPOSIT_ID, 'A銀行')
    expect(entriesOf(yearOf(store), DEPOSIT_ID).find((entry) => entry.voucherId === 'v_aaaaaaaaaac1')).toMatchObject({ subAccountId: bankA.id })
  })

  it('名前を打ったまま矢印で勘定科目を閉じようとすると、窓が出て、「やめる」のあとも開いたままで、打った名前が残る', async () => {
    const { wrapper } = await mountBook(withRowsWithoutSubAccount)
    await openAccountRow(wrapper, '現預金', '普通預金')
    await byLabel(wrapper, '普通預金の新しい補助科目の名前').setValue('A銀行')
    const arrow = main(wrapper).findAll('button[aria-expanded="true"]').filter((button) => (button.attributes('aria-label') ?? '').includes('普通預金'))
    expect(arrow).toHaveLength(1)
    await click(arrow[0])
    await chooseInDialog('やめる')

    expect(byLabel(wrapper, '普通預金の新しい補助科目の名前').element.value).toBe('A銀行')
  })

  it('行が無く開始残高だけのときは、説明を「開始残高が100,000円あります。」にする。「A銀行に入れる」で、開始残高が A銀行に入り、勘定科目の開始残高は変わらない', async () => {
    const { wrapper, store } = await mountBook(withOpening(DEPOSIT_ID, 100000))
    await addBankA(wrapper)

    const form = dialogForm(requirePlacementDialog())
    expect(form.title).toBe('普通預金の、前からある行をどこに入れますか？')
    expect(form.text).toContain('開始残高が100,000円あります。')
    expect(form.text).not.toContain('補助科目の無い行が')
    await chooseInDialog('A銀行に入れる')

    expect(depositOf(store)).toMatchObject({ opening: 100000, subAccounts: [{ name: 'A銀行', opening: 100000 }] })
  })

  it('A銀行に開始残高を打って足し、「その他に入れる」を押すと、窓の説明は足す前の開始残高のまま。A銀行は打った額、「その他」は残りの開始残高になる', async () => {
    const { wrapper, store } = await mountBook(withOpening(DEPOSIT_ID, 100000))
    await addBankA(wrapper, { opening: '30000' })

    expect(dialogForm(requirePlacementDialog()).text).toContain('開始残高が100,000円あります。')
    await chooseInDialog('その他に入れる')

    expect(depositOf(store)).toMatchObject({
      opening: 100000,
      subAccounts: [
        { name: 'A銀行', opening: 30000 },
        { name: 'その他', kana: 'SONOTA', opening: 70000 },
      ],
    })
  })

  it('行が無く、A銀行に勘定科目の開始残高を全部打って足しても、窓が出て「開始残高が100,000円あります。」と出る。「その他に入れる」で、A銀行は100,000円、「その他」は0円', async () => {
    const { wrapper, store } = await mountBook(withOpening(DEPOSIT_ID, 100000))
    await addBankA(wrapper, { opening: '100000' })

    expect(dialogForm(requirePlacementDialog()).text).toContain('開始残高が100,000円あります。')
    await chooseInDialog('その他に入れる')

    expect(depositOf(store)).toMatchObject({
      opening: 100000,
      subAccounts: [
        { name: 'A銀行', opening: 100000 },
        { name: 'その他', opening: 0 },
      ],
    })
  })

  it.each<[string, () => Promise<unknown>]>([
    ['「やめる」', () => chooseInDialog('やめる')],
    ['esc', () => press('Escape')],
  ])('開始残高を全部打って足し、窓を%sで閉じると、足さず、打った名前は欄に残る。勘定科目の開始残高は変わらない', async (_name, cancel) => {
    const { wrapper, store } = await mountBook(withOpening(DEPOSIT_ID, 100000))
    const year = store.year.value
    await addBankA(wrapper, { opening: '100000' })
    requirePlacementDialog()

    await cancel()

    expect(openNoticeDialog()).toBeNull()
    expect(store.year.value).toBe(year)
    expect(depositOf(store)).toMatchObject({ opening: 100000, subAccounts: [] })
    expect(byLabel(wrapper, '普通預金の新しい補助科目の名前').element.value).toBe('A銀行')
  })

  it('行も開始残高も無いときは、開始残高を打って足しても、窓を出さずに足す', async () => {
    const { wrapper, store } = await mountBook()

    await addBankA(wrapper, { opening: '12000' })

    expect(openNoticeDialog()).toBeNull()
    expect(depositOf(store).subAccounts).toMatchObject([{ name: 'A銀行', opening: 12000 }])
  })

  it('補助科目がすでにある勘定科目に足すときは、窓を出さずに足す', async () => {
    const { wrapper, store } = await mountBook(withRowsWithoutSubAccount, withBanks())

    await openAccountRow(wrapper, '現預金', '普通預金')
    await addSubAccountOnAccountsPage(wrapper, '普通預金', { name: 'C銀行' })

    expect(openNoticeDialog()).toBeNull()
    expect(depositOf(store).subAccounts.map((sub) => sub.name)).toEqual(['A銀行', 'B銀行', 'C銀行'])
    expect(placedSubAccountIds(yearOf(store))).toEqual([null, null, null])
  })
})

// カードの伝票は、カードの利用と設定から作り直される（core/ledger/cardVouchers.ts）。済んだ引き落としは、作り直しても口座を前のまま残す。
// 入れたあとに作り直しても、入れた補助科目のままであること。
describe('カードの伝票の、補助科目の無い記入', () => {
  function cardValues() {
    return { name: '架空のカード', payFrom: { type: 'book' as const, accountId: DEPOSIT_ID, subAccountId: null }, closingDay: 31, payMonthOffset: 1 as const, payDay: 27, holidayRule: 'next' as const }
  }

  function addCard(store: LedgerStore): string {
    const result = store.changeCards({ type: 'add', values: cardValues() })
    if (!result.ok || result.addedCardId === null) throw new Error(`カードを足せなかった: ${JSON.stringify(result)}`)
    return result.addedCardId
  }

  function saveUse(store: LedgerStore, cardId: string, dateInput: string, text: string): void {
    const input: CardRowInput = { ...emptyCardRowInput(), dateInput, accountId: ACCOUNT.supplies, text, amountInput: '1100' }
    const result = store.saveCardUse({ cardUseId: null, cardId, input })
    if (!result.ok || result.cardUse === null) throw new Error(`利用を保存できなかった: ${JSON.stringify(result)}`)
  }

  function cardOf(store: LedgerStore, cardId: string): BookCard {
    const card = store.office.value?.cards.find((item) => item.id === cardId)
    if (card === undefined || card.payFrom.type !== 'book') throw new Error('帳簿にある口座のカードが無い')
    return card as BookCard
  }

  // 3/10 の利用は 4/27 に引き落とし済み（今日は 5/20）。5/10 の利用は 6/29 に引き落とす
  async function mountWithCard() {
    const mounted = await mountBook()
    const cardId = addCard(mounted.store)
    saveUse(mounted.store, cardId, '3/10', '架空の済んだ利用')
    saveUse(mounted.store, cardId, '5/10', '架空のこれからの利用')
    await settle(mounted.store)
    return { ...mounted, cardId }
  }

  it('引き落とし口座に1つ目の補助科目を足して入れると、済んだ引き落とし・これからの引き落とし・カードの設定の口座が、その補助科目になる。作り直しても戻らない', async () => {
    const { wrapper, store, cardId } = await mountWithCard()
    expect(entriesOf(yearOf(store), DEPOSIT_ID)).toHaveLength(2)
    await addBankA(wrapper)

    expect(dialogForm(requirePlacementDialog()).text).toContain('補助科目の無い行が2件あります。')
    await chooseInDialog('A銀行に入れる')

    const bankA = subAccountNamed(store, DEPOSIT_ID, 'A銀行')
    expect(cardOf(store, cardId).payFrom).toEqual({ type: 'book', accountId: DEPOSIT_ID, subAccountId: bankA.id })
    expect(entriesOf(yearOf(store), DEPOSIT_ID).map((entry) => entry.subAccountId)).toEqual([bankA.id, bankA.id])

    // 利用を足すと、カードの伝票が作り直される
    saveUse(store, cardId, '5/12', '架空の次の利用')
    expect(entriesOf(yearOf(store), DEPOSIT_ID).map((entry) => entry.subAccountId)).toEqual([bankA.id, bankA.id])
  })

  it('行も開始残高も無い引き落とし口座に補助科目を足すと、窓は出ず、カードの引き落とし口座がその補助科目になる。command + Z の1回で両方戻る', async () => {
    const { wrapper, store } = await mountBook()
    const cardId = addCard(store)
    await addBankA(wrapper)

    expect(openNoticeDialog()).toBeNull()
    const bankA = subAccountNamed(store, DEPOSIT_ID, 'A銀行')
    expect(cardOf(store, cardId).payFrom.subAccountId).toBe(bankA.id)
    saveUse(store, cardId, '3/10', '架空の利用')
    expect(entriesOf(yearOf(store), DEPOSIT_ID).map((entry) => entry.subAccountId)).toEqual([bankA.id])

    store.undo()
    store.undo()
    expect(depositOf(store).subAccounts).toEqual([])
    expect(cardOf(store, cardId).payFrom.subAccountId).toBeNull()
  })

  it('利用の勘定科目に1つ目の補助科目を足して入れると、カードの利用と、その伝票の記入が、その補助科目になる。作り直しても戻らない', async () => {
    const { wrapper, store, cardId } = await mountWithCard()
    await openAccountRow(wrapper, '販売費及び一般管理費', '消耗品費')
    await addSubAccountOnAccountsPage(wrapper, '消耗品費', { name: '架空の事務用品' })

    expect(dialogForm(requirePlacementDialog()).text).toContain('補助科目の無い行が2件あります。')
    await chooseInDialog('架空の事務用品に入れる')

    const sub = subAccountNamed(store, ACCOUNT.supplies, '架空の事務用品')
    expect(yearOf(store).cardUses.map((use) => use.subAccountId)).toEqual([sub.id, sub.id])
    expect(entriesOf(yearOf(store), ACCOUNT.supplies).map((entry) => entry.subAccountId)).toEqual([sub.id, sub.id])

    saveUse(store, cardId, '5/12', '架空の次の利用')
    expect(yearOf(store).cardUses.filter((use) => use.text !== '架空の次の利用').map((use) => use.subAccountId)).toEqual([sub.id, sub.id])
    expect(
      yearOf(store)
        .vouchers.filter((voucher) => voucher.lines.some((line) => line.text !== '架空の次の利用'))
        .flatMap((voucher) => entriesOf({ ...yearOf(store), vouchers: [voucher] }, ACCOUNT.supplies))
        .filter((entry) => entry.subAccountId === null),
    ).toEqual([])
  })

  it('カードの画面の帳簿にある利用から足して「その他に入れる」を選ぶと、欄は「その他」になり、摘要を変えて行を離れても、利用と伝票は「その他」のまま', async () => {
    const { wrapper, store, storage } = await mountWithCard()
    await openPage(wrapper, 'カード')
    await clickRow(cardRowByText(wrapper, '架空のこれからの利用'))
    await focusField(cardFieldIn(editingCardRow(wrapper), '補助科目'))
    await typeText('架空の事務用品')
    await press('Enter')
    await press('Enter')

    await chooseInDialog('その他に入れる')

    expect(cardFieldIn(editingCardRow(wrapper), '補助科目').value).toBe('その他')
    await focusField(cardFieldIn(editingCardRow(wrapper), '摘要'))
    await typeText('架空のこれからの利用の修正')
    await leaveCardTable(wrapper)
    await settle(store)
    const other = subAccountNamed(store, ACCOUNT.supplies, 'その他')
    subAccountNamed(store, ACCOUNT.supplies, '架空の事務用品')
    const saved = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(saved.cardUses.map((use) => [use.text, use.subAccountId, use.amount])).toEqual([
      ['架空の済んだ利用', other.id, 1100],
      ['架空のこれからの利用の修正', other.id, 1100],
    ])
    expect(entriesOf(saved, ACCOUNT.supplies).map((entry) => entry.subAccountId)).toEqual([other.id, other.id])
  })

  it('カードの画面の帳簿にある利用から足して「その他に入れる」を選び、行を離れる前に command + Z を1回押すと、補助科目が2つとも消え、利用と伝票が前に戻る', async () => {
    const { wrapper, store } = await mountWithCard()
    const before = store.year.value
    await openPage(wrapper, 'カード')
    await clickRow(cardRowByText(wrapper, '架空のこれからの利用'))
    await focusField(cardFieldIn(editingCardRow(wrapper), '補助科目'))
    await typeText('架空の事務用品')
    await press('Enter')
    await press('Enter')
    await chooseInDialog('その他に入れる')

    await press('z', { metaKey: true })
    await settle(store)

    expect(yearOf(store).accounts.find((account) => account.id === ACCOUNT.supplies)?.subAccounts).toEqual([])
    expect(yearOf(store).cardUses).toEqual(before?.cardUses)
    expect(yearOf(store).vouchers).toEqual(before?.vouchers)
  })
})

// ---- 出納帳・振替伝票の補助科目の欄から足すとき ----

describe('出納帳・振替伝票の補助科目の欄から、補助科目の無い行がある勘定科目に、1つ目の補助科目を足すとき', () => {
  const NAME = '追加する補助科目の名前'
  const formField = (): HTMLInputElement | null => document.querySelector<HTMLInputElement>(`[aria-label="${NAME}"]`)
  const editing = (wrapper: VueWrapper): Element => tableRows(wrapper).at(-1) as Element

  // 消耗品費（補助科目なし）に、補助科目を付けていない行を3つ入れる
  function withSuppliesRows(year: YearFile): YearFile {
    const rows = ROW_TEXTS.map((text, index) =>
      bookVoucher(`v_aaaaaaaaaad${index + 1}`, index + 2, `2026-04-0${index + 2}`, [{ debit: supplies(100), credit: cash(100), text }]),
    )
    return { ...year, lastVoucherNo: 4, vouchers: [cashIncomeVoucher('v_aaaaaaaaaaa1', 1), ...rows] }
  }

  // 出納帳の現金のタブの新しい行で、相手科目に消耗品費を選び、補助科目の欄に名前を打って、名前と KANA の欄で return を2回押す
  async function addFromCashbook(wrapper: VueWrapper): Promise<void> {
    await openTab(wrapper, '現金')
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('消耗')
    // 補助科目の無い勘定科目では、tab は補助科目の欄を飛ばすので、欄を押して入る
    await focusField(fieldIn(editing(wrapper), '補助科目'))
    await typeText('架空の事務用品')
    await press('Enter')
    await press('Enter')
  }

  it('出納帳の新しい行から足すと、同じ窓が出る。入れると、行が補助科目に入り、入力している行は離れず、足した補助科目が欄に入る', async () => {
    const { wrapper, store } = await mountBook(withSuppliesRows)
    await addFromCashbook(wrapper)

    expect(dialogForm(requirePlacementDialog())).toEqual({
      title: '消耗品費の、前からある行をどこに入れますか？',
      text: expect.stringContaining('補助科目の無い行が3件あります。'),
      buttons: ['やめる', 'その他に入れる', '架空の事務用品に入れる'],
    })
    await chooseInDialog('架空の事務用品に入れる')

    const sub = subAccountNamed(store, ACCOUNT.supplies, '架空の事務用品')
    expect(entriesOf(yearOf(store), ACCOUNT.supplies).map((entry) => entry.subAccountId)).toEqual([sub.id, sub.id, sub.id])
    // 入力している行は、帳簿に入れていない（離れていない）
    expect(yearOf(store).vouchers).toHaveLength(4)
    expect(activeFieldName()).toBe('補助科目')
    expect(fieldIn(editing(wrapper), '補助科目').value).toBe('架空の事務用品')
    expect(isDraftRow(editing(wrapper))).toBe(false)
  })

  it('「やめる」では足さず、打った名前が残る。入力している行は離れない', async () => {
    const { wrapper, store } = await mountBook(withSuppliesRows)
    const year = store.year.value
    await addFromCashbook(wrapper)

    await chooseInDialog('やめる')

    expect(openNoticeDialog()).toBeNull()
    expect(store.year.value).toBe(year)
    expect([formField()?.value, fieldIn(editing(wrapper), '補助科目').value]).toContain('架空の事務用品')
    expect(isDraftRow(editing(wrapper))).toBe(false)
  })

  it('振替伝票の画面から足しても、同じ窓が出る。入れると行が補助科目に入り、伝票は離れたことにならない', async () => {
    const { wrapper, store } = await mountBook(withRowsWithoutSubAccount)
    await openPage(wrapper, '振替伝票')
    await enterLine(wrapper, 0, '借方科目')
    await typeAndTab('普通')
    // 補助科目の無い勘定科目では、tab は補助科目の欄を飛ばすので、欄を押して入る
    await enterLine(wrapper, 0, '借方の補助科目')
    await typeText('A銀行')
    await press('Enter')
    await press('Enter')

    expect(dialogForm(requirePlacementDialog()).title).toBe('普通預金の、前からある行をどこに入れますか？')
    await chooseInDialog('A銀行に入れる')

    const bankA = subAccountNamed(store, DEPOSIT_ID, 'A銀行')
    expect(placedSubAccountIds(yearOf(store))).toEqual([bankA.id, bankA.id, bankA.id])
    expect(activeFieldName()).toBe('借方の補助科目')
    expect(slipLines(wrapper)[0].querySelectorAll('input')[1].value).toBe('A銀行')
    expect(isDraftRow(slipLines(wrapper)[0])).toBe(false)
    expect(yearOf(store).vouchers).toHaveLength(4)
  })

  it('出納帳の中で開いた振替伝票から足すと、移った先の補助科目のタブで伝票が開いたまま。伝票のまだ保存していない同じ勘定科目の記入も、入れた補助科目になる', async () => {
    const twoLines = bookVoucher(
      'v_aaaaaaaaaae1',
      2,
      '2026-04-10',
      [
        { debit: supplies(300), credit: deposit(300), text: '架空の振替の1行目' },
        { debit: supplies(200), credit: deposit(200), text: '架空の振替の2行目' },
      ],
      'transfer',
    )
    const { wrapper, store, storage } = await mountBook((year) => ({ ...year, lastVoucherNo: 2, vouchers: [cashIncomeVoucher('v_aaaaaaaaaaa1', 1), twoLines] }))
    await openTab(wrapper, '普通預金')
    await openSlip(wrapper, '架空の振替の1行目')
    await enterLine(wrapper, 0, '貸方の補助科目')
    await typeText('A銀行')
    await press('Enter')
    await press('Enter')

    await chooseInDialog('A銀行に入れる')

    expect(selectedTabName(wrapper)).toBe('⌘2普通預金/A銀行')
    expect(slipLines(wrapper).length).toBeGreaterThan(0)
    expect(slipLines(wrapper)[0].querySelectorAll('input')[4].value).toBe('A銀行')

    await leaveSlip(wrapper)
    await settle(store)
    const bankA = subAccountNamed(store, DEPOSIT_ID, 'A銀行')
    const saved = (await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers.find((voucher) => voucher.id === 'v_aaaaaaaaaae1')
    expect(saved?.lines.map((line) => line.credit?.subAccountId)).toEqual([bankA.id, bankA.id])
  })

  it('出納帳で開いた振替伝票の新しい行から足すと、足した欄だけがA銀行になり、反対側とほかの行は「その他」に入る', async () => {
    const voucher = bookVoucher('v_aaaaaaaaaae4', 2, '2026-04-10', [{ debit: supplies(300), credit: deposit(300), text: '架空の振替' }], 'transfer')
    const { wrapper, store, storage } = await mountBook((year) => ({ ...year, lastVoucherNo: 2, vouchers: [cashIncomeVoucher('v_aaaaaaaaaaa1', 1), voucher] }))
    await openTab(wrapper, '普通預金')
    await openSlip(wrapper, '架空の振替')
    await enterLine(wrapper, 1, '借方科目')
    await typeLine({ account: '普通預金', amount: '500' }, { account: '普通預金', amount: '500' }, '架空の両側')
    await enterLine(wrapper, 2, '借方科目')
    await typeLine({ account: '消耗品費', amount: '200' }, { account: '普通預金', amount: '200' }, '架空の別行')
    await enterLine(wrapper, 1, '借方の補助科目')
    await typeText('A銀行')
    await press('Enter')
    await press('Enter')
    await chooseInDialog('その他に入れる')

    expect(filledLines(wrapper)).toEqual([
      ['消耗品費', '', '300', '普通預金', 'その他', '300', '架空の振替'],
      ['普通預金', 'A銀行', '500', '普通預金', 'その他', '500', '架空の両側'],
      ['消耗品費', '', '200', '普通預金', 'その他', '200', '架空の別行'],
    ])
    await leaveSlip(wrapper)
    await settle(store)
    const bank = subAccountNamed(store, DEPOSIT_ID, 'A銀行')
    const other = subAccountNamed(store, DEPOSIT_ID, 'その他')
    const saved = (await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers.find((item) => item.id === voucher.id)
    expect(saved).toMatchObject({
      draft: false,
      lines: [
        { debit: supplies(300), credit: { subAccountId: other.id, amount: 300 } },
        { debit: { subAccountId: bank.id, amount: 500 }, credit: { subAccountId: other.id, amount: 500 } },
        { debit: supplies(200), credit: { subAccountId: other.id, amount: 200 } },
      ],
    })
  })

  // 足す補助科目（架空の事務用品・A銀行）と、前からある行を入れる先（その他）が違うとき。
  // 帳簿にある記入から足したなら、その記入も前からある行なので「その他」に残る。新しく入力している記入には、足した補助科目が入る
  describe('「その他に入れる」を選んだとき、帳簿にある記入は「その他」のまま保存される', () => {
    it('出納帳の帳簿にある行から足すと、欄は「その他」になり、摘要を変えて行を離れても、その行は「その他」のまま。足した補助科目もある', async () => {
      const { wrapper, store, storage } = await mountBook(withSuppliesRows)
      await openTab(wrapper, '現金')
      await clickRow(rowContaining(wrapper, '架空の入金1'))
      await focusField(fieldIn(rowContaining(wrapper, '架空の入金1'), '補助科目'))
      await typeText('架空の事務用品')
      await press('Enter')
      await press('Enter')

      await chooseInDialog('その他に入れる')

      // 入力している行（フォーカスのある行）
      const focusedRow = (): Element => {
        const found = tableRows(wrapper).find((row) => row.contains(document.activeElement))
        if (found === undefined) throw new Error('フォーカスのある行が無い')
        return found
      }
      expect(fieldIn(focusedRow(), '補助科目').value).toBe('その他')
      await focusField(fieldIn(focusedRow(), '摘要'))
      await typeText('架空の入金1の修正')
      await leaveTable(wrapper)
      await settle(store)

      const other = subAccountNamed(store, ACCOUNT.supplies, 'その他')
      subAccountNamed(store, ACCOUNT.supplies, '架空の事務用品')
      const saved = (await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers.find((voucher) => voucher.id === 'v_aaaaaaaaaad1')
      expect(saved?.lines.map((line) => [line.debit?.subAccountId, line.debit?.amount, line.text])).toEqual([[other.id, 100, '架空の入金1の修正']])
    })

    it('出納帳の新しい行から足すと、前からある行は「その他」に入り、新しい行の欄には足した補助科目が入る', async () => {
      const { wrapper, store } = await mountBook(withSuppliesRows)
      await addFromCashbook(wrapper)

      await chooseInDialog('その他に入れる')

      const other = subAccountNamed(store, ACCOUNT.supplies, 'その他')
      expect(entriesOf(yearOf(store), ACCOUNT.supplies).map((entry) => entry.subAccountId)).toEqual([other.id, other.id, other.id])
      expect(fieldIn(editing(wrapper), '補助科目').value).toBe('架空の事務用品')
    })

    it('出納帳の中で開いた振替伝票（帳簿にある伝票）から足すと、欄は「その他」になり、伝票を離れても2行とも「その他」のまま', async () => {
      const twoLines = bookVoucher('v_aaaaaaaaaae1', 2, '2026-04-10', [
        { debit: supplies(300), credit: deposit(300), text: '架空の振替の1行目' },
        { debit: supplies(200), credit: deposit(200), text: '架空の振替の2行目' },
      ], 'transfer')
      const { wrapper, store, storage } = await mountBook((year) => ({ ...year, lastVoucherNo: 2, vouchers: [cashIncomeVoucher('v_aaaaaaaaaaa1', 1), twoLines] }))
      await openTab(wrapper, '普通預金')
      await openSlip(wrapper, '架空の振替の1行目')
      await enterLine(wrapper, 0, '貸方の補助科目')
      await typeText('A銀行')
      await press('Enter')
      await press('Enter')

      await chooseInDialog('その他に入れる')

      expect(slipLines(wrapper)[0].querySelectorAll('input')[4].value).toBe('その他')
      await enterLine(wrapper, 0, '摘要')
      await typeText('架空の振替の1行目の修正')
      await leaveSlip(wrapper)
      await settle(store)
      const other = subAccountNamed(store, DEPOSIT_ID, 'その他')
      const saved = (await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers.find((voucher) => voucher.id === 'v_aaaaaaaaaae1')
      expect(saved?.lines.map((line) => [line.credit?.subAccountId, line.credit?.amount])).toEqual([
        [other.id, 300],
        [other.id, 200],
      ])
      expect(saved?.lines[0].text).toBe('架空の振替の1行目の修正')
    })

    it('振替伝票の画面の帳簿にある伝票から足しても、伝票を保存し直したあとも「その他」のまま', async () => {
      const slipVoucher = bookVoucher('v_aaaaaaaaaae2', 2, '2026-05-10', [{ debit: supplies(500), credit: deposit(500), text: '架空の振替' }], 'transfer')
      const { wrapper, store, storage } = await mountBook((year) => ({ ...year, lastVoucherNo: 2, vouchers: [cashIncomeVoucher('v_aaaaaaaaaaa1', 1), slipVoucher] }))
      await openPage(wrapper, '振替伝票')
      await click(pageButton(wrapper, '前の伝票'))
      expect(filledLines(wrapper)[0]).toEqual(['消耗品費', '', '500', '普通預金', '', '500', '架空の振替'])
      await enterLine(wrapper, 0, '貸方の補助科目')
      await typeText('A銀行')
      await press('Enter')
      await press('Enter')

      await chooseInDialog('その他に入れる')

      expect(filledLines(wrapper)[0]).toEqual(['消耗品費', '', '500', '普通預金', 'その他', '500', '架空の振替'])
      await enterLine(wrapper, 0, '摘要')
      await typeText('架空の振替の修正')
      await leaveSlip(wrapper)
      await settle(store)
      const other = subAccountNamed(store, DEPOSIT_ID, 'その他')
      const saved = (await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers.find((voucher) => voucher.id === 'v_aaaaaaaaaae2')
      expect(saved?.lines.map((line) => [line.credit?.subAccountId, line.credit?.amount, line.text])).toEqual([[other.id, 500, '架空の振替の修正']])
    })

    it('貸方から足しても、借方と別の行と、足す前に入力した摘要が保存後まで残る', async () => {
      const voucher = bookVoucher('v_aaaaaaaaaae5', 2, '2026-05-10', [
        { debit: supplies(300), credit: deposit(300), text: '架空の購入' },
        { debit: deposit(200), credit: supplies(200), text: '架空の返品' },
      ], 'transfer')
      const { wrapper, store, storage } = await mountBook((year) => ({ ...year, lastVoucherNo: 2, vouchers: [cashIncomeVoucher('v_aaaaaaaaaaa1', 1), voucher] }))
      await openPage(wrapper, '振替伝票')
      await click(pageButton(wrapper, '前の伝票'))
      await enterLine(wrapper, 0, '摘要')
      await typeText('架空の文具購入')
      await enterLine(wrapper, 0, '貸方の補助科目')
      await typeText('A銀行')
      await press('Enter')
      await press('Enter')
      await chooseInDialog('その他に入れる')

      expect(filledLines(wrapper)).toEqual([
        ['消耗品費', '', '300', '普通預金', 'その他', '300', '架空の文具購入'],
        ['普通預金', 'その他', '200', '消耗品費', '', '200', '架空の返品'],
      ])
      await leaveSlip(wrapper)
      await settle(store)
      const other = subAccountNamed(store, DEPOSIT_ID, 'その他')
      const saved = (await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers.find((item) => item.id === voucher.id)
      expect(saved).toMatchObject({
        draft: false,
        lines: [
          { debit: supplies(300), credit: { subAccountId: other.id, amount: 300 }, text: '架空の文具購入' },
          { debit: { subAccountId: other.id, amount: 200 }, credit: supplies(200), text: '架空の返品' },
        ],
      })
    })

    it('帳簿にある伝票でも、勘定科目を変えてまだ保存していない側から足すと、その側には足した補助科目が入る', async () => {
      const voucher = bookVoucher('v_aaaaaaaaaae6', 5, '2026-05-10', [{ debit: cash(700), credit: sales(700), text: '架空の入金' }], 'transfer')
      const { wrapper } = await mountBook(withRowsWithoutSubAccount, (year) => ({ ...year, lastVoucherNo: 5, vouchers: [...year.vouchers, voucher] }))
      await openPage(wrapper, '振替伝票')
      await click(pageButton(wrapper, '前の伝票'))
      await enterLine(wrapper, 0, '借方科目')
      await typeText('普通預金')
      await press('Enter')
      await enterLine(wrapper, 0, '借方の補助科目')
      await typeText('A銀行')
      await press('Enter')
      await press('Enter')
      await chooseInDialog('その他に入れる')

      expect(filledLines(wrapper)[0].slice(0, 3)).toEqual(['普通預金', 'A銀行', '700'])
    })

    // 同じ行の借方と貸方（SCN-P5）。足した側のほかに、同じ行のもう片側も同じ勘定科目なら、入れた補助科目のまま残る
    it.each<[string, VoucherEntry, string]>([
      ['貸方も普通預金なら、借方から足しても、直後と保存したあとの両側が「その他」で、金額は500円のまま', deposit(500), 'その他'],
      ['貸方が現金なら、借方から足しても、貸方の現金には補助科目が付かない', cash(500), ''],
    ])('振替伝票の同じ行で、%s', async (_name, credit, creditSubText) => {
      const slipVoucher = bookVoucher('v_aaaaaaaaaae3', 2, '2026-05-10', [{ debit: deposit(500), credit, text: '架空の両側' }], 'transfer')
      const { wrapper, store, storage } = await mountBook((year) => ({ ...year, lastVoucherNo: 2, vouchers: [cashIncomeVoucher('v_aaaaaaaaaaa1', 1), slipVoucher] }))
      await openPage(wrapper, '振替伝票')
      await click(pageButton(wrapper, '前の伝票'))
      await enterLine(wrapper, 0, '借方の補助科目')
      await typeText('A銀行')
      await press('Enter')
      await press('Enter')

      await chooseInDialog('その他に入れる')

      const creditAccount = credit.accountId === DEPOSIT_ID ? '普通預金' : '現金'
      expect(filledLines(wrapper)[0]).toEqual(['普通預金', 'その他', '500', creditAccount, creditSubText, '500', '架空の両側'])
      expect(isDraftRow(slipLines(wrapper)[0])).toBe(false)
      await enterLine(wrapper, 0, '摘要')
      await typeText('架空の両側の修正')
      await leaveSlip(wrapper)
      await settle(store)
      const other = subAccountNamed(store, DEPOSIT_ID, 'その他')
      const saved = (await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers.find((voucher) => voucher.id === 'v_aaaaaaaaaae3')
      expect(saved).toMatchObject({ draft: false })
      expect(saved?.lines.map((line) => [line.debit?.subAccountId, line.debit?.amount, line.credit?.subAccountId, line.credit?.amount])).toEqual([
        [other.id, 500, credit.accountId === DEPOSIT_ID ? other.id : null, 500],
      ])
    })
  })

  // 入れた分は帳簿に入っているので、行・伝票を離れる前の command + Z の1回目で、帳簿の取り消しになる（まだ保存していない変更として捨てない）
  describe('「その他に入れる」のすぐあと、行・伝票を離れる前に command + Z を押すとき', () => {
    const undoKey = () => press('z', { metaKey: true })
    const focusedRow = (wrapper: VueWrapper): Element => {
      const found = tableRows(wrapper).find((row) => row.contains(document.activeElement))
      if (found === undefined) throw new Error('フォーカスのある行が無い')
      return found
    }

    // 出納帳の現金のタブの、帳簿にある行（架空の入金1。消耗品費100円）から足して「その他に入れる」を選ぶ
    async function placeFromCashbookRow() {
      const mounted = await mountBook(withSuppliesRows)
      const before = mounted.store.year.value
      await openTab(mounted.wrapper, '現金')
      await clickRow(rowContaining(mounted.wrapper, '架空の入金1'))
      await focusField(fieldIn(rowContaining(mounted.wrapper, '架空の入金1'), '補助科目'))
      await typeText('架空の事務用品')
      await press('Enter')
      await press('Enter')
      await chooseInDialog('その他に入れる')
      return { ...mounted, before }
    }

    it('出納帳の帳簿にある行では、1回で、足した補助科目が2つとも消え、行が消耗品費に戻る', async () => {
      const { wrapper, store, before } = await placeFromCashbookRow()
      expect(fieldIn(focusedRow(wrapper), '補助科目').value).toBe('その他')

      await undoKey()
      await settle(store)

      expect(yearOf(store).accounts.find((account) => account.id === ACCOUNT.supplies)?.subAccounts).toEqual([])
      expect(yearOf(store).vouchers).toEqual(before?.vouchers)
    })

    it('出納帳の帳簿にある行で、摘要も変えていたら、1回目は摘要の変更だけを捨て、補助科目は残る。2回目で補助科目が消える', async () => {
      const { wrapper, store, before } = await placeFromCashbookRow()
      await focusField(fieldIn(focusedRow(wrapper), '摘要'))
      await typeText('架空の入金1の修正')

      await undoKey()
      await settle(store)

      expect(yearOf(store).accounts.find((account) => account.id === ACCOUNT.supplies)?.subAccounts.map((sub) => sub.name)).toEqual(['架空の事務用品', 'その他'])
      expect(fieldIn(rowContaining(wrapper, '架空の入金1'), '摘要').value).toBe('架空の入金1')
      expect(fieldIn(rowContaining(wrapper, '架空の入金1'), '補助科目').value).toBe('その他')

      await undoKey()
      await settle(store)
      expect(yearOf(store).vouchers).toEqual(before?.vouchers)
    })

    it('出納帳の中で開いた振替伝票では、1回で、補助科目が2つとも消え、2行が普通預金に戻る', async () => {
      const twoLines = bookVoucher('v_aaaaaaaaaae1', 2, '2026-04-10', [
        { debit: supplies(300), credit: deposit(300), text: '架空の振替の1行目' },
        { debit: supplies(200), credit: deposit(200), text: '架空の振替の2行目' },
      ], 'transfer')
      const { wrapper, store } = await mountBook((year) => ({ ...year, lastVoucherNo: 2, vouchers: [cashIncomeVoucher('v_aaaaaaaaaaa1', 1), twoLines] }))
      const before = store.year.value
      await openTab(wrapper, '普通預金')
      await openSlip(wrapper, '架空の振替の1行目')
      await enterLine(wrapper, 0, '貸方の補助科目')
      await typeText('A銀行')
      await press('Enter')
      await press('Enter')
      await chooseInDialog('その他に入れる')

      await undoKey()
      await settle(store)

      expect(depositOf(store).subAccounts).toEqual([])
      expect(yearOf(store).vouchers).toEqual(before?.vouchers)
    })

    it('振替伝票の画面の帳簿にある伝票では、1回で、補助科目が2つとも消え、伝票が前の値で出る', async () => {
      const slipVoucher = bookVoucher('v_aaaaaaaaaae2', 2, '2026-05-10', [{ debit: supplies(500), credit: deposit(500), text: '架空の振替' }], 'transfer')
      const { wrapper, store } = await mountBook((year) => ({ ...year, lastVoucherNo: 2, vouchers: [cashIncomeVoucher('v_aaaaaaaaaaa1', 1), slipVoucher] }))
      const before = store.year.value
      await openPage(wrapper, '振替伝票')
      await click(pageButton(wrapper, '前の伝票'))
      await enterLine(wrapper, 0, '貸方の補助科目')
      await typeText('A銀行')
      await press('Enter')
      await press('Enter')
      await chooseInDialog('その他に入れる')

      await undoKey()
      await settle(store)

      expect(depositOf(store).subAccounts).toEqual([])
      expect(yearOf(store).vouchers).toEqual(before?.vouchers)
      expect(filledLines(wrapper)[0]).toEqual(['消耗品費', '', '500', '普通預金', '', '500', '架空の振替'])
    })
  })
})

// ---- 補助科目の無い行が、すでにある帳簿 ----

describe('補助科目の無い行が、すでにある帳簿（「（補助科目なし）」のタブがあった帳簿）', () => {
  const MESSAGE = '普通預金に、補助科目の無い行が3件あります'

  // 画面の上の知らせ（role="status"）の文字
  function noticeTexts(wrapper: VueWrapper): string[] {
    return main(wrapper)
      .findAll('[role="status"]')
      .map(textOf)
      .filter((text) => text !== '')
  }

  function hasRowsNotice(wrapper: VueWrapper): boolean {
    return noticeTexts(wrapper).some((text) => text.includes(compact('補助科目の無い行が')))
  }

  function noticeButton(wrapper: VueWrapper) {
    const notice = main(wrapper)
      .findAll('[role="status"]')
      .find((item) => textOf(item).includes(compact(MESSAGE)))
    if (notice === undefined) throw new Error('補助科目の無い行の知らせが無い')
    return clickableByName(notice, '補助科目に入れる')
  }

  const OLD_BOOK = [withRowsWithoutSubAccount, withBanks(), withOpening(DEPOSIT_ID, 1000000)]

  // ---- 伝票を指定して出納帳を開いたとき（総勘定元帳・仕訳日記帳・仕訳の検索・訂正・削除の履歴の番号、帳票の「行を見る」「次へ」。どれも session の showVoucher・reviewDraft を通る） ----

  const CHECKING_ID = 'k_003' // 当座預金
  const BANK_C_ID = 's_aaaaaaaaaac3'
  const REQUESTED_ID = 'v_aaaaaaaaaab2' // 普通預金の「架空の入金2」

  // 当座預金にも補助科目（C銀行）と、補助科目の無い行を1つ入れる（知らせが2つ出る）
  function withChecking(year: YearFile): YearFile {
    const checkingRow = bookVoucher('v_aaaaaaaaaaf1', 5, '2026-04-15', [{ debit: { ...deposit(500), accountId: CHECKING_ID, accountName: '当座預金' }, credit: sales(500), text: '架空の当座の入金' }])
    return {
      ...year,
      lastVoucherNo: 5,
      vouchers: [...year.vouchers, checkingRow],
      accounts: year.accounts.map((account) =>
        account.id === CHECKING_ID ? { ...account, visible: true, subAccounts: [{ id: BANK_C_ID, name: 'C銀行', kana: 'CGINKOU', visible: true, opening: 0 }] } : account,
      ),
    }
  }

  function rowsNoticeButton(wrapper: VueWrapper, accountName: string) {
    const notice = main(wrapper)
      .findAll('[role="status"]')
      .find((item) => textOf(item).startsWith(compact(`${accountName}に、補助科目の無い行が`)))
    if (notice === undefined) throw new Error(`${accountName}の知らせが無い`)
    return clickableByName(notice, '補助科目に入れる')
  }

  // 入力している行（フォーカスのある行）の伝票の ID。無ければ null
  function focusedVoucherId(): string | null {
    return document.activeElement?.closest('[data-voucher-id]')?.getAttribute('data-voucher-id') ?? null
  }

  function requestedNotices(wrapper: VueWrapper): string[] {
    return noticeTexts(wrapper).filter((text) => text.includes('開いた伝票'))
  }

  it('補助科目に入っていない伝票を指定して開くと、どのタブにも出ず、行は開かない。その伝票の知らせ（普通預金）から入れると、入れたタブで、指定した伝票の行が開く', async () => {
    const { wrapper, store, session } = await mountBook(...OLD_BOOK, withChecking)
    session.showVoucher({ voucherId: REQUESTED_ID, kind: 'cashbook' })
    await flushPromises()
    expect(focusedVoucherId()).toBeNull()

    await click(rowsNoticeButton(wrapper, '普通預金'))
    await chooseInDialog('A銀行に入れる')
    await settle(store)

    expect(selectedTabName(wrapper)).toBe('⌘2普通預金/A銀行')
    expect(focusedVoucherId()).toBe(REQUESTED_ID)
  })

  it('別の勘定科目（当座預金）の知らせから入れても、指定した伝票は変わらず、行は開かない。指定は残り、そのあと普通預金の知らせから入れると開く', async () => {
    const { wrapper, store, session } = await mountBook(...OLD_BOOK, withChecking)
    session.showVoucher({ voucherId: REQUESTED_ID, kind: 'cashbook' })
    await flushPromises()
    expect(requestedNotices(wrapper)).toEqual([expect.stringContaining(MESSAGE)])

    await click(rowsNoticeButton(wrapper, '当座預金'))
    await chooseInDialog('C銀行に入れる')
    await settle(store)

    expect(requestedNotices(wrapper)).toEqual([expect.stringContaining(MESSAGE)])
    expect(focusedVoucherId()).toBeNull()
    expect(entriesOf(yearOf(store), DEPOSIT_ID).find((entry) => entry.voucherId === REQUESTED_ID)?.subAccountId).toBeNull()

    await click(rowsNoticeButton(wrapper, '普通預金'))
    await chooseInDialog('B銀行に入れる')
    await settle(store)
    expect(selectedTabName(wrapper)).toMatch(/普通預金\/B銀行$/)
    expect(focusedVoucherId()).toBe(REQUESTED_ID)
    expect(requestedNotices(wrapper)).toEqual([])
  })

  it('「やめる」では、何も変えず、行も開かない。指定は残り、そのあと入れると開く', async () => {
    const { wrapper, store, session } = await mountBook(...OLD_BOOK)
    session.showVoucher({ voucherId: REQUESTED_ID, kind: 'cashbook' })
    await flushPromises()
    const year = store.year.value

    await click(rowsNoticeButton(wrapper, '普通預金'))
    await chooseInDialog('やめる')

    expect(store.year.value).toBe(year)
    expect(focusedVoucherId()).toBeNull()
    await click(rowsNoticeButton(wrapper, '普通預金'))
    await chooseInDialog('A銀行に入れる')
    await settle(store)
    expect(focusedVoucherId()).toBe(REQUESTED_ID)
  })

  it('帳簿を開き直したら、前の指定は使わない。入れても行は開かない', async () => {
    const { wrapper, store, session } = await mountBook(...OLD_BOOK)
    session.showVoucher({ voucherId: REQUESTED_ID, kind: 'cashbook' })
    await flushPromises()
    expect(requestedNotices(wrapper)).toEqual([expect.stringContaining(MESSAGE)])

    await session.openBook(FOLDER)
    await flushPromises()
    expect(requestedNotices(wrapper)).toEqual([])
    await click(rowsNoticeButton(wrapper, '普通預金'))
    await chooseInDialog('A銀行に入れる')
    await settle(store)

    expect(placedSubAccountIds(yearOf(store))).toEqual([BANK_A_ID, BANK_A_ID, BANK_A_ID])
    expect(focusedVoucherId()).toBeNull()
  })

  function withRequestedEdit(year: YearFile): YearFile {
    const vouchers = year.vouchers.map((voucher) => voucher.id === REQUESTED_ID ? { ...voucher, date: '2026-04-08' } : voucher)
    return commitYearChange(year, { ...year, vouchers }, {
      at: '2026-04-16T10:00:00+09:00', by: 'd_4h8s2k9w1m3p', cause: 'input', voucherEditUnit: 'voucher', newBatchId: () => 'h_7f3k9q2m1x8c',
    })
  }

  it.each(['総勘定元帳・補助元帳', '仕訳日記帳', '仕訳を検索', '訂正・削除の履歴'])('%sで選んだ3番の伝票が、知らせから入れたあとに開く', async (page) => {
    const { wrapper, store } = await mountBook(...OLD_BOOK, withChecking, withRequestedEdit)
    if (page === '仕訳を検索') {
      await press('f', { metaKey: true })
      await typeText('架空の入金2')
      await press('Enter')
    } else {
      await openPage(wrapper, page)
      if (page === '訂正・削除の履歴') {
        await click(clickableByName(main(wrapper), '3'))
      } else {
        if (page === '総勘定元帳・補助元帳') await click(clickableByName(main(wrapper).get('aside[aria-label="勘定科目"]'), '普通預金3'))
        await main(wrapper).get('[role="button"][aria-label="3番の伝票を開く"]').trigger('click', { detail: 1 })
        await flushPromises()
      }
    }

    expect(requestedNotices(wrapper)).toEqual([expect.stringContaining(MESSAGE)])
    await click(rowsNoticeButton(wrapper, '普通預金'))
    await chooseInDialog('A銀行に入れる')
    await settle(store)
    expect(selectedTabName(wrapper)).toMatch(/普通預金\/A銀行$/)
    expect(focusedVoucherId()).toBe(REQUESTED_ID)
  })

  function depositDraft(): Voucher {
    return {
      id: 'v_aaaaaaaaaag1',
      no: null,
      date: null,
      closing: false,
      kind: 'cashbook',
      draft: true,
      origin: null,
      lines: [{ debit: deposit(700), credit: sales(700), text: '架空の入力途中の入金' }],
      createdAt: '2026-04-20T10:00:00+09:00',
      enteredAt: null,
      businessPercent: null,
      updatedAt: '2026-04-20T10:00:00+09:00',
    }
  }

  it.each(['行を見る', '次へ'])('帳票から「%s」で指定した入力途中の行を入れると、日付欄にカーソルがあり、理由が出る', async (action) => {
    const draft = depositDraft()
    const first: Voucher = {
      ...draft, id: 'v_aaaaaaaaaag2', draft: true, date: '2026-04-01',
      lines: [{ debit: cash(100), credit: { ...sales(100), accountId: null, accountName: null }, text: '架空の現金の入金' }],
    }
    const drafts = action === '次へ' ? [first, draft] : [draft]
    const { wrapper, store } = await mountBook(...OLD_BOOK, withChecking, (year) => ({ ...year, vouchers: [...year.vouchers, ...drafts] }))
    await openPage(wrapper, '仕訳日記帳')
    await click(clickableByName(main(wrapper), '行を見る'))
    if (action === '次へ') {
      expect(focusedVoucherId()).toBe(first.id)
      await click(clickableByName(main(wrapper), '次へ'))
    }
    expect(requestedNotices(wrapper)).toEqual([expect.stringContaining('普通預金')])
    await click(rowsNoticeButton(wrapper, '普通預金'))
    await chooseInDialog('A銀行に入れる')
    await settle(store)
    expect(focusedVoucherId()).toBe(draft.id)
    expect(activeFieldName()).toBe('日付')
    const row = rowContaining(wrapper, '架空の入力途中の入金')
    expect(isDraftRow(row)).toBe(true)
    expect(compact(row.parentElement?.textContent ?? '')).toContain('日付を入れてください')
  })

  it('帳票の「行を見る」で入力途中の行（日付が無い）を開くと、入れたあと、赤い行のまま日付の欄から入力が始まり、理由が出る', async () => {
    const draft = depositDraft()
    const { wrapper, store, session } = await mountBook(...OLD_BOOK, (year) => ({ ...year, vouchers: [...year.vouchers, draft] }))
    session.reviewDraft({ type: 'voucher', voucher: draft })
    await flushPromises()
    expect(focusedVoucherId()).toBeNull()

    await click(rowsNoticeButton(wrapper, '普通預金'))
    await chooseInDialog('A銀行に入れる')
    await settle(store)

    expect(focusedVoucherId()).toBe('v_aaaaaaaaaag1')
    expect(activeFieldName()).toBe('日付')
    const row = rowContaining(wrapper, '架空の入力途中の入金')
    expect(isDraftRow(row)).toBe(true)
    expect(compact(row.parentElement?.textContent ?? '')).toContain(compact('日付を入れてください'))
  })

  it('開くと、「（補助科目なし）」のタブは無く、出納帳の上に赤い知らせと「補助科目に入れる」が出る', async () => {
    const { wrapper } = await mountBook(...OLD_BOOK)

    expect(tabNames(wrapper)).toEqual(['⌘1現金', '⌘2普通預金/A銀行'])
    expect(noticeTexts(wrapper)).toContainEqual(compact(`${MESSAGE}補助科目に入れる`))
    expect(noticeButton(wrapper).exists()).toBe(true)
  })

  it('「補助科目に入れる」を押すと、今ある補助科目と「その他」から選ぶ窓が出る。A銀行を選ぶと、行が A銀行のタブに出て、知らせが消える', async () => {
    const { wrapper, store } = await mountBook(...OLD_BOOK)

    await click(noticeButton(wrapper))
    const buttons = dialogButtonNames(requirePlacementDialog())
    expect(buttons).toEqual(expect.arrayContaining(['やめる', 'A銀行に入れる', 'B銀行に入れる', 'その他に入れる']))
    await chooseInDialog('A銀行に入れる')
    await settle(store)

    expect(placedSubAccountIds(yearOf(store))).toEqual([BANK_A_ID, BANK_A_ID, BANK_A_ID])
    // 開始残高は動かさない
    expect(depositOf(store)).toMatchObject({ opening: 1000000, subAccounts: [{ name: 'A銀行', opening: 800000 }, { name: 'B銀行', opening: 0 }] })
    expect(hasRowsNotice(wrapper)).toBe(false)
    await openTab(wrapper, '普通預金/A銀行')
    for (const text of ROW_TEXTS) expect(tableText(wrapper)).toContain(text)
  })

  it('「その他」を選ぶと、「その他」（KANA は SONOTA）を足して、全部の行を入れる。command + Z を1回押すと、知らせが戻る', async () => {
    const { wrapper, store } = await mountBook(...OLD_BOOK)

    await click(noticeButton(wrapper))
    await chooseInDialog('その他に入れる')
    await settle(store)

    expect(depositOf(store).subAccounts.map((sub) => [sub.name, sub.kana])).toEqual([
      ['A銀行', 'AGINKOU'],
      ['B銀行', 'BGINKOU'],
      ['その他', 'SONOTA'],
    ])
    const other = subAccountNamed(store, DEPOSIT_ID, 'その他')
    expect(placedSubAccountIds(yearOf(store))).toEqual([other.id, other.id, other.id])
    expect(hasRowsNotice(wrapper)).toBe(false)

    await pressUndo()
    await settle(store)

    expect(depositOf(store).subAccounts.map((sub) => sub.name)).toEqual(['A銀行', 'B銀行'])
    expect(placedSubAccountIds(yearOf(store))).toEqual([null, null, null])
    expect(noticeTexts(wrapper)).toContainEqual(compact(`${MESSAGE}補助科目に入れる`))
  })

  it('窓を出したまま帳簿を開き直すと、窓は消える（前の帳簿の答えを、開いた帳簿に入れない）', async () => {
    const { wrapper, session } = await mountBook(...OLD_BOOK)
    await click(noticeButton(wrapper))
    requirePlacementDialog()

    await session.openBook(FOLDER)
    await flushPromises()

    expect(openNoticeDialog()).toBeNull()
  })

  it('補助科目だけが足りなかった入力途中の行は、入れると番号が付いて確定し、赤くなくなる', async () => {
    const { wrapper, store } = await mountBook(...OLD_BOOK, (year) => ({
      ...year,
      vouchers: year.vouchers.map((voucher) => (voucher.id === REQUESTED_ID ? ({ ...voucher, draft: true, no: null, enteredAt: null } as Voucher) : voucher)),
    }))

    await click(noticeButton(wrapper))
    await chooseInDialog('A銀行に入れる')
    await settle(store)

    expect(yearOf(store).vouchers.find((voucher) => voucher.id === REQUESTED_ID)).toMatchObject({ draft: false, no: 5 })
    await openTab(wrapper, '普通預金/A銀行')
    expect(isDraftRow(rowContaining(wrapper, '架空の入金2'))).toBe(false)
  })

  it('「やめる」では、何も変えず、知らせも残る', async () => {
    const { wrapper, store } = await mountBook(...OLD_BOOK)
    const year = store.year.value

    await click(noticeButton(wrapper))
    await chooseInDialog('やめる')

    expect(openNoticeDialog()).toBeNull()
    expect(store.year.value).toBe(year)
    expect(hasRowsNotice(wrapper)).toBe(true)
  })

  it('補助科目の「表示」を全部外して行を入れたあとで、同じ出納帳の画面のまま表示に戻すと、そのときに知らせが出る', async () => {
    const { wrapper, store } = await mountBook(withRowsWithoutSubAccount, withBanks(false))
    // 表示中の補助科目が無い間は、勘定科目のタブに行が出て、知らせは出ない
    expect(tabNames(wrapper)).toEqual(['⌘1現金', '⌘2普通預金'])
    expect(hasRowsNotice(wrapper)).toBe(false)

    expect(store.changeAccounts({ type: 'setVisible', id: BANK_A_ID, isVisible: true })).toEqual({ ok: true })
    await flushPromises()

    expect(noticeTexts(wrapper)).toContainEqual(compact(`${MESSAGE}補助科目に入れる`))
    expect(tabNames(wrapper).some((name) => name.includes(NO_SUB_ACCOUNT))).toBe(false)
  })

  it('確定済みの年度では、知らせの文だけを出し、「補助科目に入れる」は出さない', async () => {
    const { wrapper } = await mountBook(...OLD_BOOK, (year) => asClosedYear(year, '2027-03-01T10:00:00+09:00'))

    expect(noticeTexts(wrapper)).toContainEqual(compact(MESSAGE))
    expect(noticeTexts(wrapper).some((text) => text.includes('補助科目に入れる'))).toBe(false)
  })

  it('閲覧のみで開いた帳簿では、知らせの文だけを出し、「補助科目に入れる」は出さない', async () => {
    const { wrapper, store, session, storage } = await mountBook(...OLD_BOOK)
    // いったんはじめの画面に戻り（自分の印を消す）、ほかの端末の新しい印を置いてから、閲覧のみで開き直す
    session.showStart()
    await settle(store)
    const now = formatDateTime(NOW())
    const otherLock = { deviceId: 'd_bbbbbbbbbbbb', deviceName: null, openedAt: now, heartbeatAt: now }
    await storage.saveText(FOLDER, 'locks/d_bbbbbbbbbbbb.json', `${JSON.stringify(otherLock)}\n`, 'd_bbbbbbbbbbbb')
    const opening = session.openBook(FOLDER)
    await flushPromises()
    const lockDialog = openNoticeDialog()
    if (lockDialog === null) throw new Error('ほかのパソコンで開いているときの窓が出ていない')
    await clickInDialog(lockDialog, '閲覧のみで開く')
    await opening
    await flushPromises()

    expect(store.isReadOnly.value).toBe(true)
    expect(noticeTexts(wrapper)).toContainEqual(compact(MESSAGE))
    expect(noticeTexts(wrapper).some((text) => text.includes('補助科目に入れる'))).toBe(false)
  })

  it('開いても帳簿のデータは変わらず、補助残高一覧表の「（補助科目なし）」の行の金額も前と同じ', async () => {
    const storage: LedgerStorage = await storageWithLedgers([{ name: OFFICE, filing: 'blue', year: TEST_YEAR }])
    await editYearFile(storage, FOLDER, TEST_YEAR, (year) => OLD_BOOK.reduce((current, edit) => edit(current), year))
    const before = await readSavedYear(storage, FOLDER, TEST_YEAR)
    const mounted = await mountApp(storage, NOW)
    await mounted.session.openBook(FOLDER)
    await settle(mounted.store)

    const after = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect({ accounts: after.accounts, vouchers: after.vouchers, history: after.history }).toEqual({ accounts: before.accounts, vouchers: before.vouchers, history: before.history })

    await click(clickableByName(mounted.wrapper.get('nav'), '補助残高一覧表'))
    // 開始残高 1,000,000 のうち A銀行 800,000・B銀行 0 で、分けていない 200,000。補助科目の無い行の借方が 1,000 + 2,000 + 3,000
    expect(firstMissingInOrder(textOf(main(mounted.wrapper)), ['普通預金', 'A銀行', '800,000', 'B銀行', NO_SUB_ACCOUNT, '200,000', '6,000', '206,000'])).toBeNull()
  })
})
