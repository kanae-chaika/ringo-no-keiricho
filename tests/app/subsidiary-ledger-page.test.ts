// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import type { OfficeFile, Voucher, YearFile } from '@core/model'
import type { LedgerStorage } from '../../src/storage/types'
import { withLastVoucherNo } from '../fixtures/lastVoucherNo'
import { createDraftVoucher, createLedgerYear } from '../fixtures/ledgerBook'
import { ACCOUNT, SAMPLE_OFFICE_NAME, SAMPLE_YEAR, SUB_ACCOUNT, createSampleYear } from '../fixtures/sampleBook'
import { CLOSED_AT, asClosedYear, closedUnlessEditable } from '../fixtures/closedYear'
import { confirmDelete } from './deleteConfirm'
import { click, clickableByName, compact, editYearFile, mountApp, textOf, tableBodyOfHeading } from './mountApp'
import { printHeading, printReceiver, printedPageRows, savePdf, selectByLabel, selectedText, withPrintReceiver } from './printPage'
import { cashIncomeVoucher } from './support'
import { setupSampleLedger } from './transferLedger'
import { chooseMonthRange, choosePeriod, filledLines, openPage, periodText } from './transferPage'

enableAutoUnmount(afterEach)

// 補助元帳（Issue 旧#51、order「人が決めたこと」1〜3・5・8、「担当する受け入れ条件」AC4・AC6、要件定義.md 5.6・5.9、docs/design/Motocho.dc.html）。
// 「総勘定元帳・補助元帳」の画面で「補助元帳」を押したときの、左の一覧・補助科目の選択・元帳の行・CSV・印刷を確かめる。
// 総勘定元帳の動きは tests/app/general-ledger-page.test.ts、補助残高一覧表の行から移る動きは tests/app/sub-account-balances-page.test.ts で確かめる。
// 本物の store と画面で、帳票の計算の見本の帳簿（tests/fixtures/ledgerBook.ts。2024年。今日は 2024-12-12）を開く。
//
// 補助科目のある勘定科目と、その確定した伝票（全期間）:
//   普通預金（開始残高 1,300,000 = A銀行 800,000 + B銀行 450,000 + 付けていない分 50,000）
//     A銀行: no1 1/20 貸方 5,500、no2 2/29 貸方 70,000、no5 4/30 貸方 1,320 → 723,180
//     B銀行: no6 5/10 借方 110,000、no12 12/31 借方 20,000 → 580,000
//     付けていない分: no9 1/25 借方 33,000 → 83,000
//   未払金（開始残高 30,000 = Aカード 10,000 + 付けていない分 20,000）
//     Aカード: no4 3/5 貸方 1,320、no5 4/30 借方 1,320 / 付けていない分: no10 2/10 貸方 800
//   通信費 / 電話: no1 1/20 借方 5,500、no4 3/5 借方 1,320（付けていない分は無い）
// 入力途中の伝票: no3（現金だけ）

const NOW = (): Date => new Date('2024-12-12T09:30:00+09:00')
const PAGE_NAME = '総勘定元帳・補助元帳'
const TRIAL_BALANCE_PAGE_NAME = '合計残高試算表'
const GENERAL = '総勘定元帳'
const SUBSIDIARY = '補助元帳'
const NO_SUB_ACCOUNT = '（補助科目なし）'
const EXPORT = '書き出し（CSV）'
const PRINT = '印刷・PDF'
const NO_ACCOUNTS = '補助科目のある勘定科目はありません'
const HEADINGS = ['番号', '日付', '相手科目', '補助科目', '摘要', '借方', '貸方', '残高']
const CSV_HEADER = ['勘定科目', '番号', '日付', '決算整理', '相手科目', '補助科目', '摘要', '借方', '貸方', '残高']

// 補助元帳の左の一覧（補助科目のある勘定科目だけ。右は、総勘定元帳と同じ仕訳の件数）
const SUBSIDIARY_LIST = ['普通預金6', '未払金3', '通信費2']

const BANK_A_ROWS = [
  ['', '期首', '', '', '前期繰越', '', '', '800,000'],
  ['1', '1/20', '通信費', 'A銀行', '1月分', '', '5,500', '794,500'],
  ['', '', '', '', '1月合計', '0', '5,500', ''],
  ['2', '2/29', '諸口', 'A銀行', '家賃', '', '70,000', '724,500'],
  ['', '', '', '', '2月合計', '0', '70,000', ''],
  ['5', '4/30', '未払金', 'A銀行', 'Aカード', '', '1,320', '723,180'],
  ['', '', '', '', '4月合計', '0', '1,320', ''],
  ['', '', '', '', '合計', '0', '76,820', ''],
]
const BANK_B_ROWS = [
  ['', '期首', '', '', '前期繰越', '', '', '450,000'],
  ['6', '5/10', '売上高', 'B銀行', '見本商店', '110,000', '', '560,000'],
  ['', '', '', '', '5月合計', '110,000', '0', ''],
  ['12', '12/31', '売上高', 'B銀行', '見本の年末の売上', '20,000', '', '580,000'],
  ['', '', '', '', '12月合計', '20,000', '0', ''],
  ['', '', '', '', '合計', '130,000', '0', ''],
]
const DEPOSIT_UNASSIGNED_ROWS = [
  ['', '期首', '', '', '前期繰越', '', '', '50,000'],
  ['9', '1/25', '売上高', '', '見本の入金', '33,000', '', '83,000'],
  ['', '', '', '', '1月合計', '33,000', '0', ''],
  ['', '', '', '', '合計', '33,000', '0', ''],
]
const BANK_A_CSV = [
  ['普通預金', '', '', '', '', '', '前期繰越', '', '', '800000'],
  ['普通預金', '1', '2024/01/20', '', '通信費', 'A銀行', '1月分', '', '5500', '794500'],
  ['普通預金', '', '', '', '', '', '1月合計', '0', '5500', ''],
  ['普通預金', '2', '2024/02/29', '', '諸口', 'A銀行', '家賃', '', '70000', '724500'],
  ['普通預金', '', '', '', '', '', '2月合計', '0', '70000', ''],
  ['普通預金', '5', '2024/04/30', '', '未払金', 'A銀行', 'Aカード', '', '1320', '723180'],
  ['普通預金', '', '', '', '', '', '4月合計', '0', '1320', ''],
  ['普通預金', '', '', '', '', '', '合計', '0', '76820', ''],
]

type MountOptions = {
  // 見本の帳簿を、未確定のまま開くか（勘定科目の画面で補助科目を消すテスト用）。渡さなければ、確定済みの年度として開く
  isEditable?: boolean
  // 開く帳簿（年度のファイル）。渡さなければ、帳票の計算の見本の帳簿
  year?: () => YearFile
  editOffice?: (office: OfficeFile) => OfficeFile
  saveCsv?: LedgerStorage['saveCsv']
}

// 帳簿を開き、メニューから「総勘定元帳・補助元帳」の画面を出す（初めは総勘定元帳）
async function mountLedger(options: MountOptions = {}) {
  const { storage: inner, folder, store: setup } = await setupSampleLedger({ editYear: () => closedUnlessEditable((options.year ?? createLedgerYear)(), options.isEditable), editOffice: options.editOffice })
  const receiver = printReceiver()
  const printable = withPrintReceiver(inner, receiver)
  const storage: LedgerStorage = options.saveCsv === undefined ? printable : { ...printable, saveCsv: options.saveCsv }
  const mounted = await mountApp(storage, NOW)
  await mounted.session.openBook(folder)
  await flushPromises()
  await openPage(mounted.wrapper, PAGE_NAME)
  return { ...mounted, storage, folder, setup, receiver }
}

// 補助科目のある勘定科目が1つも無い帳簿（作ったばかりの帳簿に、現金の売上を1件だけ入れたもの）を開く
async function mountBookWithoutSubAccounts() {
  const { storage: inner, store: setup } = await setupSampleLedger({ editYear: (year) => asClosedYear(year, CLOSED_AT) })
  const created = await setup.createLedger({ name: '架空の第二事業所', filing: 'blue', year: SAMPLE_YEAR })
  if (!created.ok) throw new Error('帳簿を作れなかった')
  await editYearFile(inner, created.folder, SAMPLE_YEAR, (year) =>
    withLastVoucherNo({ ...year, vouchers: [{ ...cashIncomeVoucher('v_emptybook001', 1), date: `${SAMPLE_YEAR}-04-01` }] }),
  )
  const mounted = await mountApp(withPrintReceiver(inner, printReceiver()), NOW)
  await mounted.session.openBook(created.folder)
  await flushPromises()
  await openPage(mounted.wrapper, PAGE_NAME)
  return mounted
}

let scrollIntoView: MockInstance<Element['scrollIntoView']>

beforeEach(() => {
  scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
})
afterEach(() => {
  scrollIntoView.mockRestore()
})

const pageTitle = (wrapper: VueWrapper): string => textOf(wrapper.get('main').get('h1'))
const mainText = (wrapper: VueWrapper): string => textOf(wrapper.get('main'))

// ---- 元帳の種類 ----

function kindGroup(wrapper: VueWrapper) {
  return wrapper.get('main').get('[role="group"][aria-label="元帳の種類"]')
}

function pressedKinds(wrapper: VueWrapper): string[] {
  return kindGroup(wrapper)
    .findAll('button')
    .filter((item) => item.attributes('aria-pressed') === 'true')
    .map(textOf)
}

async function showKind(wrapper: VueWrapper, name: typeof GENERAL | typeof SUBSIDIARY): Promise<void> {
  await click(clickableByName(kindGroup(wrapper), name))
}

// ---- 左の勘定科目の一覧 ----

function accountPanel(wrapper: VueWrapper) {
  return wrapper.get('main').get('[aria-label="勘定科目"]')
}

const accountItems = (wrapper: VueWrapper): DOMWrapper<Element>[] => accountPanel(wrapper).findAll('button')
const accountList = (wrapper: VueWrapper): string[] => accountItems(wrapper).map(textOf)

async function chooseAccount(wrapper: VueWrapper, name: string): Promise<void> {
  const pattern = new RegExp(`^${name}\\d+$`)
  const found = accountItems(wrapper).filter((item) => pattern.test(textOf(item)))
  if (found.length !== 1) throw new Error(`「${name}」の勘定科目のボタンが${found.length}個ある（1個のはず）`)
  await click(found[0])
}

async function search(wrapper: VueWrapper, text: string): Promise<void> {
  await accountPanel(wrapper).get('input').setValue(text)
  await flushPromises()
}

// 選んでいる勘定科目のボタンで、↑ か ↓ を押す
async function pressArrow(wrapper: VueWrapper, key: 'ArrowUp' | 'ArrowDown'): Promise<void> {
  const selected = accountItems(wrapper).filter((item) => item.attributes('aria-current') === 'true')
  if (selected.length !== 1) throw new Error(`選んでいる勘定科目が${selected.length}個ある（1個のはず）`)
  const element = selected[0].element as HTMLElement
  element.focus()
  element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  await flushPromises()
}

// ---- 右の元帳 ----

// 元帳の上の、勘定科目の名前・「補助科目：」の後ろ・期末残高（「普通預金 補助科目：A銀行 期末残高 723,180」）。元帳が出ていなければ null
function ledgerHeading(wrapper: VueWrapper): { accountName: string; subAccount: string; ending: string } | null {
  const pattern = /^(.+)補助科目：(.+)期末残高(-?[\d,]+)$/
  const found = new Set(
    wrapper
      .get('main')
      .findAll('*')
      .map(textOf)
      .filter((text) => pattern.test(text)),
  )
  if (found.size === 0) return null
  if (found.size !== 1) throw new Error(`元帳の見出しが${found.size}種類ある（1種類のはず）: ${[...found].join(' | ')}`)
  const matched = pattern.exec([...found][0])
  if (matched === null) throw new Error('元帳の見出しを読めない')
  return { accountName: matched[1], subAccount: matched[2], ending: matched[3] }
}

// 「補助科目：A銀行 ▾」のボタン。総勘定元帳のときは無い（文字だけ）
function subAccountToggles(wrapper: VueWrapper): DOMWrapper<Element>[] {
  return wrapper
    .get('main')
    .findAll('button')
    .filter((item) => textOf(item).startsWith('補助科目：'))
}

function subAccountToggle(wrapper: VueWrapper): DOMWrapper<Element> {
  const found = subAccountToggles(wrapper)
  if (found.length !== 1) throw new Error(`「補助科目：」のボタンが${found.length}個ある（1個のはず）`)
  return found[0]
}

// 「補助科目：」のボタンを押して開く一覧の項目（上から順）。読んだら閉じる
async function subAccountChoices(wrapper: VueWrapper): Promise<string[]> {
  await click(subAccountToggle(wrapper))
  const names = wrapper.get('main').get('[role="menu"]').findAll('button').map(textOf)
  await click(subAccountToggle(wrapper))
  return names
}

async function chooseSubAccount(wrapper: VueWrapper, name: string): Promise<void> {
  await click(subAccountToggle(wrapper))
  await click(clickableByName(wrapper.get('main').get('[role="menu"]'), name))
}

const cellTexts = (row: Element): string[] => Array.from(row.children, (cell) => compact(cell.textContent ?? ''))

function headerRow(wrapper: VueWrapper): Element {
  const found = wrapper
    .get('main')
    .findAll('*')
    .map((item) => item.element)
    .filter((element) => element.children.length === HEADINGS.length && cellTexts(element).join('|') === HEADINGS.join('|'))
  if (found.length !== 1) throw new Error(`表の見出しの行が${found.length}個ある（1個のはず）`)
  return found[0]
}

// 表の行（上から順。期首・合計の行も含む）。見出しの行と同じ要素・同じ数の子を持ち、ほかの行を中に持たないもの
function rowElements(wrapper: VueWrapper): Element[] {
  const header = headerRow(wrapper)
  const table = tableBodyOfHeading(header)
  const candidates = Array.from(table.querySelectorAll(header.tagName)).filter((element) => element !== header && element.children.length === header.children.length)
  return candidates.filter((element) => !candidates.some((other) => other !== element && element.contains(other)))
}

const isSummaryRow = (cells: readonly string[]): boolean => cells[0] === '' && cells[1] === '' && cells[4].endsWith('合計')

// 合計の行の、空の借方・貸方は「0」にそろえる（0 を「0」と出すか空にするかは決めない）
const withSummaryZeros = (cells: string[]): string[] => (isSummaryRow(cells) ? cells.map((cell, index) => ((index === 5 || index === 6) && cell === '' ? '0' : cell)) : cells)

function shownRows(wrapper: VueWrapper): string[][] {
  return rowElements(wrapper).map(cellTexts).map(withSummaryZeros)
}

// ---- CSV ----

function csvReceiver() {
  const calls: { name: string; text: string }[] = []
  const saveCsv: LedgerStorage['saveCsv'] = async (name, text) => {
    calls.push({ name, text })
    return 'saved'
  }
  return { calls, saveCsv }
}

// 摘要にカンマ・改行の無い帳簿だけで使う
function parseSimpleCsv(text: string): string[][] {
  if (!text.endsWith('\r\n')) throw new Error('最後の行が CRLF で終わっていない')
  return text
    .slice(0, -2)
    .split('\r\n')
    .map((line) => line.split(','))
}

const isUnavailable = (item: DOMWrapper<Element>): boolean => item.attributes('disabled') !== undefined || item.attributes('aria-disabled') === 'true'

// 「書き出し（CSV）」を押して開く一覧の項目（上から順）。開いたままにする
async function openExportList(wrapper: VueWrapper): Promise<string[]> {
  await click(clickableByName(wrapper.get('main'), EXPORT))
  return wrapper.get('main').get('[role="menu"]').findAll('button').map(textOf)
}

async function exportShownSubAccount(wrapper: VueWrapper): Promise<void> {
  await click(clickableByName(wrapper.get('main'), EXPORT))
}

// ---- 印刷 ----

async function openPrint(wrapper: VueWrapper): Promise<void> {
  await click(clickableByName(wrapper.get('main'), PRINT))
  await flushPromises()
}

// 紙の本文の行（見出しの行を除く）。欄を「|」でつなぐ
function paperRows(wrapper: VueWrapper): string[] {
  return printedPageRows(wrapper)
    .flat()
    .filter((row) => row !== HEADINGS.join('|'))
}

const paperTitles = (wrapper: VueWrapper): string => compact(wrapper.get('[data-print-pages]').element.textContent ?? '')

// ---- 帳簿の用意 ----

const UTILITIES_SUB_ACCOUNT = { id: 's_1e2l3e4c5t6r', name: '電気', kana: 'DENKI', visible: true }

// 仕訳も開始残高も無い水道光熱費に、補助科目を1つ足す
const yearWithUnusedSubAccount = (): YearFile => {
  const year = createLedgerYear()
  return {
    ...year,
    accounts: year.accounts.map((account) => (account.id === ACCOUNT.utilities ? { ...account, subAccounts: [{ ...UTILITIES_SUB_ACCOUNT, opening: 0 }] } : account)),
  }
}
const officeWithUnusedSubAccount = (office: OfficeFile): OfficeFile => ({
  ...office,
  accounts: office.accounts.map((account) => (account.id === ACCOUNT.utilities ? { ...account, subAccounts: [{ ...UTILITIES_SUB_ACCOUNT }] } : account)),
})

// 現金（総勘定元帳の初めの一覧の先頭）にも、補助科目を1つ足す。金額は全部、補助科目を付けていない分のまま
const CASH_SUB_ACCOUNT = { id: 's_1c2a3s4h5b6x', name: '手元', kana: 'TEMOTO', visible: true }
const yearWithCashSubAccount = (): YearFile => {
  const year = yearWithUnusedSubAccount()
  return {
    ...year,
    accounts: year.accounts.map((account) => (account.id === ACCOUNT.cash ? { ...account, subAccounts: [{ ...CASH_SUB_ACCOUNT, opening: 0 }] } : account)),
  }
}
const officeWithCashSubAccount = (office: OfficeFile): OfficeFile => {
  const withUnused = officeWithUnusedSubAccount(office)
  return {
    ...withUnused,
    accounts: withUnused.accounts.map((account) => (account.id === ACCOUNT.cash ? { ...account, subAccounts: [{ ...CASH_SUB_ACCOUNT }] } : account)),
  }
}

// B銀行の「表示」を切る。開くときに office.json に合わせて変わらないよう、両方のファイルで切る
const withHiddenBankB = <T extends { accounts: { subAccounts: { id: string; visible: boolean }[] }[] }>(file: T): T =>
  ({
    ...file,
    accounts: file.accounts.map((account) => ({
      ...account,
      subAccounts: account.subAccounts.map((sub) => (sub.id === SUB_ACCOUNT.bankB ? { ...sub, visible: false } : sub)),
    })),
  }) as T

const withVoucher = (year: YearFile, voucher: Voucher): YearFile => withLastVoucherNo({ ...year, vouchers: [...year.vouchers, voucher] })

// ---- テスト ----

describe('「補助元帳」に切り替える', () => {
  it('「補助元帳」を押すと、選んだ形になり、その勘定科目の1つ目の補助科目の記入だけの元帳を出す', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    expect(pressedKinds(wrapper)).toEqual([GENERAL])

    await showKind(wrapper, SUBSIDIARY)

    expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    expect(pressedKinds(wrapper)).toEqual([SUBSIDIARY])
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '普通預金', subAccount: 'A銀行', ending: '723,180' })
    expect(shownRows(wrapper)).toEqual(BANK_A_ROWS)
    const table = wrapper.get('.ledger-table.report-table')
    const totals = table.findAll('.totals.report-highlight')
    expect(totals.map((row) => row.get('.summary-text').text())).toEqual(['1月合計', '2月合計', '4月合計', '合計'])
    expect(totals.at(-1)?.element).toBe(table.get('.sticky-table-body').element.lastElementChild)
    expect(subAccountToggle(wrapper).element.closest('.ledger-table')).toBeNull()
  })

  it('補助元帳の仕訳の行を1回クリックすると、その伝票を入力した画面へ移る', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    await showKind(wrapper, SUBSIDIARY)

    const description = rowElements(wrapper).find((row) => cellTexts(row)[4] === '家賃')!.children[4]
    description.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    await flushPromises()

    expect(pageTitle(wrapper)).toBe('振替伝票')
    expect(filledLines(wrapper)[0]).toEqual(['地代家賃', '', '70000', '普通預金', 'A銀行', '70000', '家賃'])
  })

  it('総勘定元帳では「補助科目：すべて」は文字のままで、補助元帳のときだけ「補助科目：A銀行」のボタンにする', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    expect(subAccountToggles(wrapper)).toHaveLength(0)

    await showKind(wrapper, SUBSIDIARY)
    expect(textOf(subAccountToggle(wrapper))).toBe('補助科目：A銀行')

    await showKind(wrapper, GENERAL)
    expect(subAccountToggles(wrapper)).toHaveLength(0)
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '普通預金', subAccount: 'すべて', ending: '1,386,180' })
  })

  it('補助科目を替えると、その補助科目の記入だけの行・合計・期末残高になる', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    await showKind(wrapper, SUBSIDIARY)

    await chooseSubAccount(wrapper, 'B銀行')

    expect(ledgerHeading(wrapper)).toEqual({ accountName: '普通預金', subAccount: 'B銀行', ending: '580,000' })
    expect(shownRows(wrapper)).toEqual(BANK_B_ROWS)
  })

  it('「（補助科目なし）」を選ぶと、補助科目を付けていない分だけの元帳を出す', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    await showKind(wrapper, SUBSIDIARY)

    await chooseSubAccount(wrapper, NO_SUB_ACCOUNT)

    expect(ledgerHeading(wrapper)).toEqual({ accountName: '普通預金', subAccount: NO_SUB_ACCOUNT, ending: '83,000' })
    expect(shownRows(wrapper)).toEqual(DEPOSIT_UNASSIGNED_ROWS)
  })

  it('期間を選ぶと、補助科目の期首と行もその期間の分になる', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    await showKind(wrapper, SUBSIDIARY)

    await choosePeriod(wrapper, '2月')

    expect(ledgerHeading(wrapper)).toEqual({ accountName: '普通預金', subAccount: 'A銀行', ending: '724,500' })
    expect(shownRows(wrapper)).toEqual([
      ['', '期首', '', '', '前期繰越', '', '', '794,500'],
      ['2', '2/29', '諸口', 'A銀行', '家賃', '', '70,000', '724,500'],
      ['', '', '', '', '2月合計', '0', '70,000', ''],
      ['', '', '', '', '合計', '0', '70,000', ''],
    ])
  })
})

describe('補助科目のボタンの一覧', () => {
  it('その勘定科目の補助科目だけを並べ、「すべて」は入れない。付けていない分の金額があれば、最後に「（補助科目なし）」を入れる', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    await showKind(wrapper, SUBSIDIARY)

    expect(await subAccountChoices(wrapper)).toEqual(['A銀行', 'B銀行', NO_SUB_ACCOUNT])
  })

  it('補助科目を付けていない分の金額が無い勘定科目では、「（補助科目なし）」を入れない', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '通信費')
    await showKind(wrapper, SUBSIDIARY)

    expect(await subAccountChoices(wrapper)).toEqual(['電話'])
  })

  it('見本の帳簿（付けていない分が無い）の普通預金は、A銀行とB銀行だけ', async () => {
    const { wrapper } = await mountLedger({ year: createSampleYear })
    await chooseAccount(wrapper, '普通預金')
    await showKind(wrapper, SUBSIDIARY)

    expect(await subAccountChoices(wrapper)).toEqual(['A銀行', 'B銀行'])
  })

  it('「表示」を切った補助科目も一覧に入れ、選ぶとその元帳を出す', async () => {
    const { wrapper } = await mountLedger({ year: () => withHiddenBankB(createLedgerYear()), editOffice: withHiddenBankB })
    await chooseAccount(wrapper, '普通預金')
    await showKind(wrapper, SUBSIDIARY)
    expect(await subAccountChoices(wrapper)).toEqual(['A銀行', 'B銀行', NO_SUB_ACCOUNT])

    await chooseSubAccount(wrapper, 'B銀行')

    expect(ledgerHeading(wrapper)).toEqual({ accountName: '普通預金', subAccount: 'B銀行', ending: '580,000' })
  })
})

describe('補助元帳の左の勘定科目の一覧', () => {
  it('補助科目のある勘定科目だけを、総勘定元帳と同じ件数で出す。総勘定元帳に戻すと、初めの一覧に戻る', async () => {
    const { wrapper } = await mountLedger()
    const generalList = accountList(wrapper)
    expect(generalList).toContain('現金2')

    await showKind(wrapper, SUBSIDIARY)

    expect(accountList(wrapper)).toEqual(SUBSIDIARY_LIST)
    // 件数は、総勘定元帳の一覧の同じ勘定科目の件数と同じ
    for (const item of SUBSIDIARY_LIST) expect(generalList).toContain(item)

    await showKind(wrapper, GENERAL)
    expect(accountList(wrapper)).toEqual(generalList)
  })

  it('探す欄で探したときも、補助科目のある勘定科目だけを出す', async () => {
    const { wrapper } = await mountLedger()
    await showKind(wrapper, SUBSIDIARY)

    await search(wrapper, 'genkin')
    expect(accountList(wrapper)).toEqual([])

    await search(wrapper, 'futsuu')
    expect(accountList(wrapper)).toEqual(['普通預金6'])
  })

  it('仕訳も開始残高も無い勘定科目も、補助科目があれば一覧に出す', async () => {
    const { wrapper } = await mountLedger({ year: yearWithUnusedSubAccount, editOffice: officeWithUnusedSubAccount })

    await showKind(wrapper, SUBSIDIARY)

    expect(accountList(wrapper)).toEqual(['普通預金6', '未払金3', '通信費2', '水道光熱費0'])
  })

  it('補助科目の無い勘定科目を見ているときに「補助元帳」を押すと、一覧の1つ目の勘定科目に移る。「総勘定元帳」に戻すと、補助元帳で見ていた勘定科目のまま', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '現金')
    expect(ledgerHeading(wrapper)?.accountName).toBe('現金')

    await showKind(wrapper, SUBSIDIARY)
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '普通預金', subAccount: 'A銀行', ending: '723,180' })

    await showKind(wrapper, GENERAL)
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '普通預金', subAccount: 'すべて', ending: '1,386,180' })
  })

  it('探す欄に言葉を入れて補助科目の無い勘定科目を見ているときに「補助元帳」を押しても、一覧の1つ目の勘定科目と、その1つ目の補助科目を出す', async () => {
    const { wrapper } = await mountLedger()
    await search(wrapper, 'genkin')
    expect(ledgerHeading(wrapper)?.accountName).toBe('現金')

    await showKind(wrapper, SUBSIDIARY)

    expect(ledgerHeading(wrapper)).toEqual({ accountName: '普通預金', subAccount: 'A銀行', ending: '723,180' })
    expect(accountList(wrapper)).toEqual(SUBSIDIARY_LIST)
  })

  it('前に押して選んだ勘定科目が、見ている勘定科目と違っていても、見ている勘定科目に補助科目が無ければ、一覧の1つ目の勘定科目に移る', async () => {
    const { wrapper } = await mountLedger({ year: yearWithUnusedSubAccount, editOffice: officeWithUnusedSubAccount })
    // 水道光熱費（補助科目だけある）を探して選び、探す欄を空にすると、初めの一覧に無いので、先頭の現金が出る
    await search(wrapper, '水道光熱費')
    await chooseAccount(wrapper, '水道光熱費')
    await search(wrapper, '')
    expect(ledgerHeading(wrapper)?.accountName).toBe('現金')

    await showKind(wrapper, SUBSIDIARY)

    expect(ledgerHeading(wrapper)).toEqual({ accountName: '普通預金', subAccount: 'A銀行', ending: '723,180' })
  })

  it('前に押して選んだ勘定科目が、見ている勘定科目と違っていても、見ている勘定科目に補助科目があれば、その勘定科目のまま', async () => {
    const { wrapper } = await mountLedger({ year: yearWithCashSubAccount, editOffice: officeWithCashSubAccount, isEditable: true })
    await search(wrapper, '水道光熱費')
    await chooseAccount(wrapper, '水道光熱費')
    await search(wrapper, '')
    expect(ledgerHeading(wrapper)?.accountName).toBe('現金')

    await showKind(wrapper, SUBSIDIARY)

    // 現金の伝票は、どれも補助科目を付けていないので、足した補助科目の残高は0
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '現金', subAccount: '手元', ending: '0' })
  })

  it('補助科目のある勘定科目を見ているときに「補助元帳」を押すと、その勘定科目のまま', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '未払金')

    await showKind(wrapper, SUBSIDIARY)

    expect(ledgerHeading(wrapper)).toEqual({ accountName: '未払金', subAccount: 'Aカード', ending: '10,000' })
  })

  it('補助元帳で勘定科目を替えてから「総勘定元帳」に戻すと、替えたあとの勘定科目の総勘定元帳を出す', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    await showKind(wrapper, SUBSIDIARY)
    await chooseAccount(wrapper, '通信費')

    await showKind(wrapper, GENERAL)

    expect(pressedKinds(wrapper)).toEqual([GENERAL])
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '通信費', subAccount: 'すべて', ending: '6,820' })
  })

  it('補助元帳で、仕訳も開始残高も無い勘定科目を見ていて「総勘定元帳」に戻しても、その勘定科目のまま', async () => {
    const { wrapper } = await mountLedger({ year: yearWithUnusedSubAccount, editOffice: officeWithUnusedSubAccount })
    await showKind(wrapper, SUBSIDIARY)
    await chooseAccount(wrapper, '水道光熱費')
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '水道光熱費', subAccount: '電気', ending: '0' })

    await showKind(wrapper, GENERAL)

    expect(ledgerHeading(wrapper)).toEqual({ accountName: '水道光熱費', subAccount: 'すべて', ending: '0' })
  })
})

describe('初めに出す補助科目と期間', () => {
  it('勘定科目を押して替えると、前に選んでいた補助科目に関係なく、1つ目の補助科目を出す。期間はそのまま', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    await choosePeriod(wrapper, '2月')
    await showKind(wrapper, SUBSIDIARY)
    expect(periodText(wrapper)).toBe('期間：2月')

    await chooseSubAccount(wrapper, 'B銀行')
    expect(ledgerHeading(wrapper)?.subAccount).toBe('B銀行')
    expect(periodText(wrapper)).toBe('期間：2月')

    await chooseAccount(wrapper, '未払金')
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '未払金', subAccount: 'Aカード', ending: '10,000' })
    expect(periodText(wrapper)).toBe('期間：2月')

    await chooseAccount(wrapper, '普通預金')
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '普通預金', subAccount: 'A銀行', ending: '724,500' })
    expect(periodText(wrapper)).toBe('期間：2月')
  })

  it('探す欄の入力で、出ている勘定科目が替わったときも、「（補助科目なし）」を持ち越さず、1つ目の補助科目を出す。期間はそのまま', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    await showKind(wrapper, SUBSIDIARY)
    await choosePeriod(wrapper, '2月')
    await chooseSubAccount(wrapper, NO_SUB_ACCOUNT)
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '普通預金', subAccount: NO_SUB_ACCOUNT, ending: '83,000' })

    // 未払金にも、補助科目を付けていない分の金額がある
    await search(wrapper, '未払金')

    expect(ledgerHeading(wrapper)).toEqual({ accountName: '未払金', subAccount: 'Aカード', ending: '10,000' })
    expect(periodText(wrapper)).toBe('期間：2月')
  })

  it('探す欄の入力で別の勘定科目に替わったあと、言葉を消して元の勘定科目に戻っても、前に選んだ補助科目を戻さず、1つ目の補助科目を出す', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    await showKind(wrapper, SUBSIDIARY)
    await choosePeriod(wrapper, '2月')
    await chooseSubAccount(wrapper, NO_SUB_ACCOUNT)
    await search(wrapper, '未払金')
    expect(ledgerHeading(wrapper)?.accountName).toBe('未払金')

    await search(wrapper, '')

    expect(ledgerHeading(wrapper)).toEqual({ accountName: '普通預金', subAccount: 'A銀行', ending: '724,500' })
    expect(periodText(wrapper)).toBe('期間：2月')
  })

  it('探す欄に入力しても、出ている勘定科目が替わらなければ、選んだ補助科目のまま', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    await showKind(wrapper, SUBSIDIARY)
    await choosePeriod(wrapper, '2月')
    await chooseSubAccount(wrapper, NO_SUB_ACCOUNT)

    // 「普通」に当たるのは、補助元帳の一覧では普通預金だけ
    await search(wrapper, '普通')

    expect(accountList(wrapper)).toEqual(['普通預金1'])
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '普通預金', subAccount: NO_SUB_ACCOUNT, ending: '83,000' })
  })

  it('勘定科目・補助科目の画面で補助科目を消して別の勘定科目が出たあと、取り消して元の勘定科目に戻っても、前に選んだ補助科目を戻さず、1つ目の補助科目を出す', async () => {
    const ACCOUNTS_PAGE_NAME = '勘定科目・補助科目'
    const { wrapper } = await mountLedger({ year: yearWithCashSubAccount, editOffice: officeWithCashSubAccount, isEditable: true })
    await showKind(wrapper, SUBSIDIARY)
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '現金', subAccount: '手元', ending: '0' })
    await chooseSubAccount(wrapper, NO_SUB_ACCOUNT)
    expect(ledgerHeading(wrapper)).toMatchObject({ accountName: '現金', subAccount: NO_SUB_ACCOUNT })

    // 現金の、ただ1つの補助科目を消す。現金は補助元帳の一覧から外れ、先頭の普通預金が出る
    await openPage(wrapper, ACCOUNTS_PAGE_NAME)
    const cashRows = wrapper
      .get('main')
      .findAll('.r')
      .filter((row) => compact(row.element.children[2]?.textContent ?? '') === '現金')
    expect(cashRows).toHaveLength(1)
    await click(cashRows[0].findAll('div')[1])
    const deleteButtons = wrapper
      .get('main')
      .findAll('button')
      .filter((button) => button.attributes('aria-label') === '現金の補助科目手元を削除')
    expect(deleteButtons).toHaveLength(1)
    await click(deleteButtons[0])
    // 開始残高が0円でも、確認の窓の「削除」で消える（Issue 旧#72 の15）
    await confirmDelete()
    await openPage(wrapper, PAGE_NAME)
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '普通預金', subAccount: 'A銀行', ending: '723,180' })

    // 削除を取り消す（command + Z は、勘定科目・補助科目の画面が受ける）
    await openPage(wrapper, ACCOUNTS_PAGE_NAME)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true }))
    await flushPromises()
    await openPage(wrapper, PAGE_NAME)

    expect(pressedKinds(wrapper)).toEqual([SUBSIDIARY])
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '現金', subAccount: '手元', ending: '0' })
  })

  it('期間を替えて、選んだ「（補助科目なし）」が選択肢から無くなったら、1つ目の補助科目を出す', async () => {
    // 通信費に、補助科目を付けない3月の仕訳を1件足す（開始残高は0なので、1月には付けていない分の金額が無い）
    const plain = (accountId: string, accountName: string) => ({ accountId, accountName, subAccountId: null, subAccountName: null, amount: 1000 })
    const voucher = {
      ...createDraftVoucher('v_u1a2b3c4d5e6', 20, '2024-03-01', false),
      draft: false,
      lines: [{ debit: plain(ACCOUNT.communication, '通信費'), credit: plain(ACCOUNT.cash, '現金'), text: '架空の通信費' }],
    } as Voucher
    const { wrapper } = await mountLedger({ year: () => withVoucher(createLedgerYear(), voucher) })
    await chooseAccount(wrapper, '通信費')
    await showKind(wrapper, SUBSIDIARY)
    await chooseSubAccount(wrapper, NO_SUB_ACCOUNT)
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '通信費', subAccount: NO_SUB_ACCOUNT, ending: '1,000' })

    await choosePeriod(wrapper, '1月')

    expect(await subAccountChoices(wrapper)).toEqual(['電話'])
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '通信費', subAccount: '電話', ending: '5,500' })
    expect(periodText(wrapper)).toBe('期間：1月')
  })

  it('↓ ↑ で勘定科目を替えたときも、1つ目の補助科目を出す', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    await showKind(wrapper, SUBSIDIARY)
    await chooseSubAccount(wrapper, 'B銀行')

    await pressArrow(wrapper, 'ArrowDown')
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '未払金', subAccount: 'Aカード', ending: '10,000' })

    await pressArrow(wrapper, 'ArrowUp')
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '普通預金', subAccount: 'A銀行', ending: '723,180' })
  })

  it('総勘定元帳に戻してからもう一度「補助元帳」を押すと、1つ目の補助科目を出す', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    await showKind(wrapper, SUBSIDIARY)
    await chooseSubAccount(wrapper, 'B銀行')
    await showKind(wrapper, GENERAL)

    await showKind(wrapper, SUBSIDIARY)

    expect(ledgerHeading(wrapper)).toEqual({ accountName: '普通預金', subAccount: 'A銀行', ending: '723,180' })
  })
})

describe('補助元帳の書き出し（CSV）', () => {
  it('2月〜4月の補助元帳の開始残高と期間内の増減をCSVと紙にも出す', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountLedger({ saveCsv: receiver.saveCsv })
    await chooseAccount(wrapper, '普通預金')
    await showKind(wrapper, SUBSIDIARY)
    await chooseMonthRange(wrapper, '2月', '4月')
    const screen = shownRows(wrapper)
    expect(screen.map((cells) => cells[7])).toEqual(['794,500', '724,500', '', '723,180', '', ''])
    await click(clickableByName(wrapper.get('main'), EXPORT))
    expect(receiver.calls[0].name).toBe(`${SAMPLE_YEAR}年2月〜4月_${SAMPLE_OFFICE_NAME}_補助元帳_普通預金_A銀行.csv`)
    expect(parseSimpleCsv(receiver.calls[0].text).slice(1).map((row) => row[9])).toEqual(['794500', '724500', '', '723180', '', ''])
    await openPrint(wrapper)
    expect(paperRows(wrapper)).toEqual(screen.map((cells) => cells.join('|')))
  })

  it('下向きの印の無いボタンを1回押すと、一覧を出さず、画面と同じ行を決めた名前で書き出す', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountLedger({ saveCsv: receiver.saveCsv })
    await chooseAccount(wrapper, '普通預金')
    await showKind(wrapper, SUBSIDIARY)

    const button = clickableByName(wrapper.get('main'), EXPORT)
    expect(button.classes()).toEqual(['b'])
    expect(button.find('svg').exists()).toBe(false)
    expect(button.attributes('aria-haspopup')).toBeUndefined()
    await click(button)

    expect(wrapper.get('main').find('[role="menu"]').exists()).toBe(false)
    expect(receiver.calls.map((call) => call.name)).toEqual([`${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_補助元帳_普通預金_A銀行.csv`])
    const [header, ...rows] = parseSimpleCsv(receiver.calls[0].text)
    expect(header).toEqual(CSV_HEADER)
    expect(rows).toEqual(BANK_A_CSV)
    // 借方・貸方・残高は、画面の行と同じ
    expect(rows.map((row) => row.slice(7))).toEqual(shownRows(wrapper).map((cells) => cells.slice(5).map((cell) => cell.replaceAll(',', ''))))
  })

  it('総勘定元帳に戻すと、一覧は「表示中の勘定科目」「すべての勘定科目」に戻る', async () => {
    const { wrapper } = await mountLedger()
    await openExportList(wrapper)
    await showKind(wrapper, SUBSIDIARY)
    expect(wrapper.get('main').find('[role="menu"]').exists()).toBe(false)
    await showKind(wrapper, GENERAL)

    expect(wrapper.get('main').find('[role="menu"]').exists()).toBe(false)
    expect(await openExportList(wrapper)).toEqual(['表示中の勘定科目', 'すべての勘定科目'])
  })

  it('探した結果が空で表示中の補助科目が無いときは、ボタンを押せない', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountLedger({ saveCsv: receiver.saveCsv })
    await showKind(wrapper, SUBSIDIARY)
    await search(wrapper, '一致しない勘定科目')

    const button = clickableByName(wrapper.get('main'), EXPORT)
    expect(button.attributes('disabled')).toBeDefined()
    await click(button)
    expect(receiver.calls).toHaveLength(0)
  })

  it('替えた補助科目と期間で書き出し、名前にも入れる。「（補助科目なし）」の名前も、画面と同じ言葉', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountLedger({ saveCsv: receiver.saveCsv })
    await chooseAccount(wrapper, '普通預金')
    await showKind(wrapper, SUBSIDIARY)
    await choosePeriod(wrapper, '5月')
    await chooseSubAccount(wrapper, 'B銀行')
    await exportShownSubAccount(wrapper)
    await chooseSubAccount(wrapper, NO_SUB_ACCOUNT)
    await exportShownSubAccount(wrapper)

    expect(receiver.calls.map((call) => call.name)).toEqual([
      `${SAMPLE_YEAR}年5月_${SAMPLE_OFFICE_NAME}_補助元帳_普通預金_B銀行.csv`,
      `${SAMPLE_YEAR}年5月_${SAMPLE_OFFICE_NAME}_補助元帳_普通預金_（補助科目なし）.csv`,
    ])
    expect(parseSimpleCsv(receiver.calls[0].text).slice(1)).toEqual([
      ['普通預金', '', '', '', '', '', '前期繰越', '', '', '450000'],
      ['普通預金', '6', '2024/05/10', '', '売上高', 'B銀行', '見本商店', '110000', '', '560000'],
      ['普通預金', '', '', '', '', '', '5月合計', '110000', '0', ''],
      ['普通預金', '', '', '', '', '', '合計', '110000', '0', ''],
    ])
    // 5月は、付けていない分の記入が無い（1月の 33,000 は期首に入る）
    expect(parseSimpleCsv(receiver.calls[1].text).slice(1)).toEqual([
      ['普通預金', '', '', '', '', '', '前期繰越', '', '', '83000'],
      ['普通預金', '', '', '', '', '', '合計', '0', '0', ''],
    ])
  })
})

describe('補助元帳の印刷・PDF', () => {
  it('押すと、見出し「印刷・PDF　補助元帳」の印刷の画面が開き、紙の名前は「補助元帳（普通預金 / A銀行）」。期間と行は画面のまま', async () => {
    const { wrapper, receiver } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    await showKind(wrapper, SUBSIDIARY)
    await choosePeriod(wrapper, '2月')
    const screen = shownRows(wrapper)

    await openPrint(wrapper)

    expect(printHeading(wrapper)).toBe(compact('印刷・PDF　補助元帳'))
    expect(selectedText(selectByLabel(wrapper, '期間'))).toBe('2月')
    expect(paperTitles(wrapper)).toContain(compact('補助元帳（普通預金 / A銀行）'))
    expect(paperTitles(wrapper)).not.toContain('総勘定元帳（')
    expect(paperRows(wrapper)).toEqual(screen.map((cells) => cells.join('|')))

    await savePdf(wrapper)
    expect(receiver.pdfCalls.map((call) => call.name)).toEqual([`${SAMPLE_YEAR}年2月_${SAMPLE_OFFICE_NAME}_補助元帳_普通預金_A銀行.pdf`])
  })

  it('「（補助科目なし）」の紙の名前と PDF の名前も、画面と同じ言葉。印刷の画面から戻ると、補助元帳と選んでいた補助科目のまま', async () => {
    const { wrapper, receiver } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    await showKind(wrapper, SUBSIDIARY)
    await chooseSubAccount(wrapper, NO_SUB_ACCOUNT)
    const screen = shownRows(wrapper)

    await openPrint(wrapper)

    expect(paperTitles(wrapper)).toContain(compact('補助元帳（普通預金 / （補助科目なし））'))
    expect(paperRows(wrapper)).toEqual(screen.map((cells) => cells.join('|')))
    await savePdf(wrapper)
    expect(receiver.pdfCalls.map((call) => call.name)).toEqual([`${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_補助元帳_普通預金_（補助科目なし）.pdf`])

    await click(clickableByName(wrapper, `${PAGE_NAME}へ戻る`))

    expect(pressedKinds(wrapper)).toEqual([SUBSIDIARY])
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '普通預金', subAccount: NO_SUB_ACCOUNT, ending: '83,000' })
  })

  it('総勘定元帳に戻してから押すと、今までどおり「印刷・PDF　総勘定元帳」を開く', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    await showKind(wrapper, SUBSIDIARY)
    await showKind(wrapper, GENERAL)

    await openPrint(wrapper)

    expect(printHeading(wrapper)).toBe(compact('印刷・PDF　総勘定元帳'))
    expect(paperTitles(wrapper)).toContain('総勘定元帳（普通預金）')
  })
})

describe('補助科目のある勘定科目が無い帳簿', () => {
  it('補助元帳では「補助科目のある勘定科目はありません」を出し、「印刷・PDF」「書き出し（CSV）」は押せない。総勘定元帳に戻すと、文は消えて押せる', async () => {
    const { wrapper } = await mountBookWithoutSubAccounts()
    expect(mainText(wrapper)).not.toContain(NO_ACCOUNTS)
    expect(isUnavailable(clickableByName(wrapper.get('main'), PRINT))).toBe(false)
    expect(isUnavailable(clickableByName(wrapper.get('main'), EXPORT))).toBe(false)

    await showKind(wrapper, SUBSIDIARY)

    expect(pressedKinds(wrapper)).toEqual([SUBSIDIARY])
    expect(mainText(wrapper)).toContain(NO_ACCOUNTS)
    expect(mainText(wrapper)).not.toContain(`${NO_ACCOUNTS}。`)
    expect(accountList(wrapper)).toEqual([])
    expect(ledgerHeading(wrapper)).toBeNull()
    expect(isUnavailable(clickableByName(wrapper.get('main'), PRINT))).toBe(true)
    expect(isUnavailable(clickableByName(wrapper.get('main'), EXPORT))).toBe(true)

    await showKind(wrapper, GENERAL)

    expect(mainText(wrapper)).not.toContain(NO_ACCOUNTS)
    expect(ledgerHeading(wrapper)?.accountName).toBe('現金')
    expect(isUnavailable(clickableByName(wrapper.get('main'), PRINT))).toBe(false)
    expect(isUnavailable(clickableByName(wrapper.get('main'), EXPORT))).toBe(false)
  })

  it('押して選んだ勘定科目は、補助元帳に切り替えて総勘定元帳に戻しても、そのまま', async () => {
    const { wrapper } = await mountBookWithoutSubAccounts()
    await chooseAccount(wrapper, '売上高')
    expect(ledgerHeading(wrapper)?.accountName).toBe('売上高')

    await showKind(wrapper, SUBSIDIARY)
    expect(mainText(wrapper)).toContain(NO_ACCOUNTS)
    await showKind(wrapper, GENERAL)

    expect(ledgerHeading(wrapper)?.accountName).toBe('売上高')
  })

  it('探す欄の言葉も、補助元帳に切り替えて総勘定元帳に戻しても、そのまま', async () => {
    const { wrapper } = await mountBookWithoutSubAccounts()
    await search(wrapper, '売上')
    expect(ledgerHeading(wrapper)?.accountName).toBe('売上高')

    await showKind(wrapper, SUBSIDIARY)
    expect(mainText(wrapper)).toContain(NO_ACCOUNTS)
    await showKind(wrapper, GENERAL)

    expect(accountPanel(wrapper).get('input').element.value).toBe('売上')
    expect(ledgerHeading(wrapper)?.accountName).toBe('売上高')
  })

  it('補助科目のある勘定科目がある帳簿では、補助元帳でもこの文を出さず、どちらも押せる', async () => {
    const { wrapper } = await mountLedger()

    await showKind(wrapper, SUBSIDIARY)

    expect(mainText(wrapper)).not.toContain(NO_ACCOUNTS)
    expect(isUnavailable(clickableByName(wrapper.get('main'), PRINT))).toBe(false)
    expect(isUnavailable(clickableByName(wrapper.get('main'), EXPORT))).toBe(false)
  })
})

describe('入力途中の伝票', () => {
  it('補助元帳の行と期末残高に入れず、ほかの帳票と同じ知らせを出す', async () => {
    // 入力途中の伝票（no3 と、足した A銀行 7,000 の伝票）で2件
    const { wrapper } = await mountLedger({ year: () => withVoucher(createLedgerYear(), createDraftVoucher('v_pdraftaaaaaa', 99, '2024-03-10', false)) })
    await chooseAccount(wrapper, '普通預金')

    await showKind(wrapper, SUBSIDIARY)

    expect(mainText(wrapper)).toContain(compact('入力途中の行が2件あります（帳票に入っていません）'))
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '普通預金', subAccount: 'A銀行', ending: '723,180' })
    expect(shownRows(wrapper)).toEqual(BANK_A_ROWS)
  })
})

describe('合計残高試算表から開く総勘定元帳', () => {
  it('補助元帳を見たあとでも、合計残高試算表の勘定科目の行からは、総勘定元帳を開く', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    await showKind(wrapper, SUBSIDIARY)
    await chooseSubAccount(wrapper, 'B銀行')
    await openPage(wrapper, TRIAL_BALANCE_PAGE_NAME)
    const row = wrapper
      .get('main')
      .findAll('.book-row[tabindex="-1"]')
      .filter((item) => cellTexts(item.element)[0] === '未払金')
    expect(row).toHaveLength(1)

    row[0].element.children[0].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
    await flushPromises()

    expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    expect(pressedKinds(wrapper)).toEqual([GENERAL])
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '未払金', subAccount: 'すべて', ending: '30,800' })
    expect(subAccountToggles(wrapper)).toHaveLength(0)
  })
})

describe('帳簿の開き直し', () => {
  it('同じ帳簿を開き直すと、元帳の種類は総勘定元帳に戻る', async () => {
    const { wrapper, session, folder } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    await showKind(wrapper, SUBSIDIARY)
    await chooseSubAccount(wrapper, 'B銀行')

    await session.openBook(folder)
    await flushPromises()
    await openPage(wrapper, PAGE_NAME)

    expect(pressedKinds(wrapper)).toEqual([GENERAL])
    expect(subAccountToggles(wrapper)).toHaveLength(0)
    expect(await openExportList(wrapper)).toEqual(['表示中の勘定科目', 'すべての勘定科目'])
  })
})

describe('帳簿を変えない', () => {
  it('補助元帳に切り替え、補助科目・勘定科目・期間を替え、書き出しても、帳簿のファイルと伝票と履歴は変わらない', async () => {
    const receiver = csvReceiver()
    const { wrapper, store, storage, folder } = await mountLedger({ saveCsv: receiver.saveCsv })
    if (store.year.value === null) throw new Error('帳簿を開いていない')
    const before = JSON.parse(JSON.stringify({ vouchers: store.year.value.vouchers, history: store.year.value.history })) as Pick<YearFile, 'vouchers' | 'history'>
    const fileBefore = await storage.readText(folder, `${SAMPLE_YEAR}.json`)
    const officeBefore = await storage.readText(folder, 'office.json')

    await chooseAccount(wrapper, '普通預金')
    await showKind(wrapper, SUBSIDIARY)
    await chooseSubAccount(wrapper, NO_SUB_ACCOUNT)
    await choosePeriod(wrapper, '2月')
    await exportShownSubAccount(wrapper)
    await chooseAccount(wrapper, '未払金')
    await showKind(wrapper, GENERAL)

    expect(receiver.calls).toHaveLength(1)
    expect(store.year.value?.vouchers).toEqual(before.vouchers)
    expect(store.year.value?.history).toEqual(before.history)
    expect(await storage.readText(folder, `${SAMPLE_YEAR}.json`)).toBe(fileBefore)
    expect(await storage.readText(folder, 'office.json')).toBe(officeBefore)
  })
})
