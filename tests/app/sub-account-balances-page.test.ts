// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { readJournalCsv } from '@core/io'
import type { OfficeFile, Voucher, YearFile } from '@core/model'
import type { LedgerStorage } from '../../src/storage/types'
import { utf8Bytes } from '../fixtures/journalCsv'
import { withLastVoucherNo } from '../fixtures/lastVoucherNo'
import { createDraftVoucher, createLedgerYear } from '../fixtures/ledgerBook'
import { ACCOUNT, SAMPLE_OFFICE_NAME, SAMPLE_YEAR, SUB_ACCOUNT } from '../fixtures/sampleBook'
import { CLOSED_AT, asClosedYear } from '../fixtures/closedYear'
import { click, clickableByName, compact, editYearFile, hasClickable, mountApp, textOf, tableBodyOfHeading, tableOfHeading } from './mountApp'
import { chooseOption, optionTexts, printHeading, printReceiver, printedPageRows, savePdf, selectByLabel, selectNames, selectedText, withPrintReceiver } from './printPage'
import { cashIncomeVoucher } from './support'
import { setupSampleLedger } from './transferLedger'
import { chooseMonthRange, choosePeriod, openPage, periodText } from './transferPage'

enableAutoUnmount(afterEach)

// 補助残高一覧表の画面（Issue 旧#51、order「人が決めたこと」4・6〜9、「担当する受け入れ条件」AC4・AC6、要件定義.md 5.6・5.9、
// docs/design/HojoZandaka.dc.html・Print.dc.html）。
// 本物の store と画面で、帳票の計算の見本の帳簿（tests/fixtures/ledgerBook.ts。2024年。今日は 2024-12-12）を開く。
//
// 補助科目のある勘定科目と、その確定した伝票（全期間）:
//   普通預金（開始残高 1,300,000 = A銀行 800,000 + B銀行 450,000 + 付けていない分 50,000）
//     A銀行: no1 1/20 貸方 5,500、no2 2/29 貸方 70,000、no5 4/30 貸方 1,320
//     B銀行: no6 5/10 借方 110,000、no12 12/31 借方 20,000 / 付けていない分: no9 1/25 借方 33,000
//   未払金（貸方の勘定科目。開始残高 30,000 = Aカード 10,000 + 付けていない分 20,000）
//     Aカード: no4 3/5 貸方 1,320、no5 4/30 借方 1,320 / 付けていない分: no10 2/10 貸方 800
//   通信費 / 電話: no1 1/20 借方 5,500、no4 3/5 借方 1,320（付けていない分は無い）
// 決算整理の伝票（no7・no8）は、どの勘定科目にも当たらない。入力途中の伝票: no3（現金だけ）

const NOW = (): Date => new Date('2024-12-12T09:30:00+09:00')
const PAGE_NAME = '補助残高一覧表'
const LEDGER_PAGE_NAME = '総勘定元帳・補助元帳'
const NO_SUB_ACCOUNT = '（補助科目なし）'
const ALL_ACCOUNTS_LABEL = '勘定科目：補助科目があるものすべて'
const PRINT = '印刷・PDF'
const CSV = '書き出し（CSV）'
const NO_ACCOUNTS = '補助科目のある勘定科目はありません'
const HEADINGS = ['勘定科目/補助科目', '開始残高', '借方', '貸方', '残高']
const ACCOUNT_NAMES = ['普通預金', '未払金', '通信費', '水道光熱費']

const DEPOSIT_ROWS = [
  ['普通預金', '1,300,000', '163,000', '76,820', '1,386,180'],
  ['A銀行', '800,000', '0', '76,820', '723,180'],
  ['B銀行', '450,000', '130,000', '0', '580,000'],
  [NO_SUB_ACCOUNT, '50,000', '33,000', '0', '83,000'],
]
const UNPAID_ROWS = [
  ['未払金', '30,000', '1,320', '2,120', '30,800'],
  ['Aカード', '10,000', '1,320', '1,320', '10,000'],
  [NO_SUB_ACCOUNT, '20,000', '0', '800', '20,800'],
]
// 通信費には、補助科目を付けていない分の金額が無いので、「（補助科目なし）」の行は出ない
const COMMUNICATION_ROWS = [
  ['通信費', '0', '6,820', '0', '6,820'],
  ['電話', '0', '6,820', '0', '6,820'],
]
const ALL_ROWS = [...DEPOSIT_ROWS, ...UNPAID_ROWS, ...COMMUNICATION_ROWS]

const JANUARY_ROWS = [
  ['普通預金', '1,300,000', '33,000', '5,500', '1,327,500'],
  ['A銀行', '800,000', '0', '5,500', '794,500'],
  ['B銀行', '450,000', '0', '0', '450,000'],
  [NO_SUB_ACCOUNT, '50,000', '33,000', '0', '83,000'],
  ['未払金', '30,000', '0', '0', '30,000'],
  ['Aカード', '10,000', '0', '0', '10,000'],
  [NO_SUB_ACCOUNT, '20,000', '0', '0', '20,000'],
  ['通信費', '0', '5,500', '0', '5,500'],
  ['電話', '0', '5,500', '0', '5,500'],
]
const CLOSING_ROWS = [
  ['普通預金', '1,386,180', '0', '0', '1,386,180'],
  ['A銀行', '723,180', '0', '0', '723,180'],
  ['B銀行', '580,000', '0', '0', '580,000'],
  [NO_SUB_ACCOUNT, '83,000', '0', '0', '83,000'],
  ['未払金', '30,800', '0', '0', '30,800'],
  ['Aカード', '10,000', '0', '0', '10,000'],
  [NO_SUB_ACCOUNT, '20,800', '0', '0', '20,800'],
  ['通信費', '6,820', '0', '0', '6,820'],
  ['電話', '6,820', '0', '0', '6,820'],
]

type MountOptions = {
  // 開く帳簿（年度のファイル）。渡さなければ、帳票の計算の見本の帳簿
  year?: () => YearFile
  editOffice?: (office: OfficeFile) => OfficeFile
}

// 帳簿を開き、メニューからこの画面を出す
async function mountBalances(options: MountOptions = {}) {
  const { storage: inner, folder, store: setup } = await setupSampleLedger({ editYear: () => asClosedYear((options.year ?? createLedgerYear)(), CLOSED_AT), editOffice: options.editOffice })
  const receiver = printReceiver()
  const saveCsv = vi.fn<LedgerStorage['saveCsv']>().mockResolvedValue('saved')
  const storage: LedgerStorage = {
    ...withPrintReceiver(inner, receiver),
    saveCsv,
  }
  const mounted = await mountApp(storage, NOW)
  await mounted.session.openBook(folder)
  await flushPromises()
  await openPage(mounted.wrapper, PAGE_NAME)
  return { ...mounted, storage, folder, setup, receiver, saveCsv }
}

// 補助科目のある勘定科目が1つも無い帳簿（作ったばかりの帳簿に、現金の売上を1件だけ入れたもの）を開き、この画面を出す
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

// ---- 表 ----

const cellTexts = (row: Element): string[] => Array.from(row.children, (cell) => compact(cell.textContent ?? ''))

// 見出しの名前と並びどおりの子を持つ、表の見出しの行。無ければ null
function headerRow(wrapper: VueWrapper): Element | null {
  const found = wrapper
    .get('main')
    .findAll('*')
    .map((item) => item.element)
    .filter((element) => element.children.length === HEADINGS.length && cellTexts(element).join('|') === HEADINGS.join('|'))
  if (found.length > 1) throw new Error(`表の見出しの行が${found.length}個ある（1個のはず）`)
  return found[0] ?? null
}

// 見出しの行のあとに並ぶ、表の行（上から順）
function tableRows(wrapper: VueWrapper): Element[] {
  const header = headerRow(wrapper)
  if (header === null) throw new Error('補助残高一覧表の表が無い')
  const rows: Element[] = []
  for (let row = tableBodyOfHeading(header).firstElementChild; row !== null; row = row.nextElementSibling) rows.push(row)
  return rows
}

const table = (wrapper: VueWrapper): string[][] => tableRows(wrapper).map(cellTexts)

// 勘定科目の行と、その下の補助科目の行（「（補助科目なし）」を含む）の組。勘定科目の行は、1列目が勘定科目の名前の行
function groupsOf<T>(rows: readonly T[], nameOf: (row: T) => string): { account: T; subs: T[] }[] {
  const groups: { account: T; subs: T[] }[] = []
  for (const row of rows) {
    if (ACCOUNT_NAMES.includes(nameOf(row))) groups.push({ account: row, subs: [] })
    else {
      const last = groups.at(-1)
      if (last === undefined) throw new Error('勘定科目の行より前に、補助科目の行がある')
      last.subs.push(row)
    }
  }
  return groups
}

function accountRow(wrapper: VueWrapper, accountName: string): Element {
  const found = groupsOf(tableRows(wrapper), (row) => cellTexts(row)[0]).filter((group) => cellTexts(group.account)[0] === accountName)
  if (found.length !== 1) throw new Error(`「${accountName}」の勘定科目の行が${found.length}個ある（1個のはず）`)
  return found[0].account
}

// 勘定科目の下の、補助科目の行（「（補助科目なし）」は勘定科目ごとにあるので、勘定科目の名前も渡す）
function subRow(wrapper: VueWrapper, accountName: string, subAccountName: string): Element {
  const group = groupsOf(tableRows(wrapper), (row) => cellTexts(row)[0]).find((item) => cellTexts(item.account)[0] === accountName)
  if (group === undefined) throw new Error(`「${accountName}」の勘定科目の行が無い`)
  const found = group.subs.filter((row) => cellTexts(row)[0] === subAccountName)
  if (found.length !== 1) throw new Error(`「${accountName}」の「${subAccountName}」の行が${found.length}個ある（1個のはず）`)
  return found[0]
}

const amountOf = (cell: string): number => Number(cell.replaceAll(',', ''))

// 行で、フォーカスが移る要素（行そのものか、行を包む tabindex="-1" の要素）
function focusTargetOf(row: Element): HTMLElement {
  const target = row.matches('[tabindex]') ? row : row.closest('[tabindex="-1"]')
  if (!(target instanceof HTMLElement)) throw new Error(`「${cellTexts(row)[0]}」の行は、フォーカスできる要素ではない`)
  return target
}

async function clickRow(row: Element): Promise<void> {
  row.children[0].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
  await flushPromises()
}

async function pressKey(key: string): Promise<void> {
  const target = document.activeElement
  if (target === null) throw new Error('フォーカスのある要素が無い')
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  await flushPromises()
}

// フォーカスのある行の1列目の文字。行にフォーカスが無ければ null
function focusedRowName(wrapper: VueWrapper): string | null {
  const active = document.activeElement
  if (active === null || active === document.body) return null
  const found = tableRows(wrapper).filter((row) => row === active || row.contains(active) || active.contains(row))
  if (found.length > 1) throw new Error(`フォーカスのある行が${found.length}個ある（1個のはず）`)
  return found.length === 0 ? null : cellTexts(found[0])[0]
}

// ---- 勘定科目の絞り込み ----

function accountToggle(wrapper: VueWrapper): DOMWrapper<Element> {
  const found = wrapper
    .get('main')
    .findAll('button')
    .filter((item) => textOf(item).startsWith('勘定科目：'))
  if (found.length !== 1) throw new Error(`勘定科目のボタンが${found.length}個ある（1個のはず）`)
  return found[0]
}

const accountFilterText = (wrapper: VueWrapper): string => textOf(accountToggle(wrapper))

// 勘定科目のボタンを押して開く一覧の項目（上から順）。読んだら閉じる
async function accountChoices(wrapper: VueWrapper): Promise<string[]> {
  await click(accountToggle(wrapper))
  const names = wrapper.get('main').get('[role="menu"]').findAll('button').map(textOf)
  await click(accountToggle(wrapper))
  return names
}

async function chooseAccountFilter(wrapper: VueWrapper, name: string): Promise<void> {
  await click(accountToggle(wrapper))
  await click(clickableByName(wrapper.get('main').get('[role="menu"]'), name))
}

// ---- 移った先の元帳 ----

function pressedLedgerKinds(wrapper: VueWrapper): string[] {
  return wrapper
    .get('main')
    .get('[role="group"][aria-label="元帳の種類"]')
    .findAll('button')
    .filter((item) => item.attributes('aria-pressed') === 'true')
    .map(textOf)
}

// 元帳の上の、勘定科目の名前・「補助科目：」の後ろ・期末残高（「普通預金 補助科目：A銀行 期末残高 723,180」）
function ledgerHeading(wrapper: VueWrapper): { accountName: string; subAccount: string; ending: string } {
  const pattern = /^(.+)補助科目：(.+)期末残高(-?[\d,]+)$/
  const found = new Set(
    wrapper
      .get('main')
      .findAll('*')
      .map(textOf)
      .filter((text) => pattern.test(text)),
  )
  if (found.size !== 1) throw new Error(`元帳の見出しが${found.size}種類ある（1種類のはず）: ${[...found].join(' | ')}`)
  const matched = pattern.exec([...found][0])
  if (matched === null) throw new Error('元帳の見出しを読めない')
  return { accountName: matched[1], subAccount: matched[2], ending: matched[3] }
}

async function goBack(wrapper: VueWrapper): Promise<void> {
  await click(clickableByName(wrapper.get('header'), '戻る'))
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

const paperText = (wrapper: VueWrapper): string => compact(wrapper.get('[data-print-pages]').element.textContent ?? '')

const isUnavailable = (item: DOMWrapper<Element>): boolean => item.attributes('disabled') !== undefined || item.attributes('aria-disabled') === 'true'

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

// B銀行の「表示」を切る。開くときに office.json に合わせて変わらないよう、両方のファイルで切る
const withHiddenBankB = <T extends { accounts: { subAccounts: { id: string; visible: boolean }[] }[] }>(file: T): T =>
  ({
    ...file,
    accounts: file.accounts.map((account) => ({
      ...account,
      subAccounts: account.subAccounts.map((sub) => (sub.id === SUB_ACCOUNT.bankB ? { ...sub, visible: false } : sub)),
    })),
  }) as T

// 補助科目を付けない、確定した伝票（3月1日）を足す
function withPlainVouchers(year: YearFile, entries: [debitId: string, creditId: string, amount: number][]): YearFile {
  const start = Math.max(...year.vouchers.map((voucher) => voucher.no ?? 0)) + 1
  const added = entries.map(
    ([debitId, creditId, amount], index): Voucher =>
      ({
        ...structuredClone(year.vouchers[0]),
        id: `v_s${String(index).padStart(3, '0')}b3c4d5e6`,
        no: start + index,
        date: '2024-03-01',
        closing: false,
        kind: 'transfer',
        origin: null,
        lines: [
          {
            debit: { accountId: debitId, accountName: debitId, subAccountId: null, subAccountName: null, amount },
            credit: { accountId: creditId, accountName: creditId, subAccountId: null, subAccountName: null, amount },
            text: '補助残高一覧表の見本',
          },
        ],
      }) as Voucher,
  )
  return withLastVoucherNo({ ...year, vouchers: [...year.vouchers, ...added] })
}

// ---- テスト ----

describe('メニューから開く', () => {
  it('帳票の「補助残高一覧表」を押すと、この画面が出て、初めは全期間・補助科目があるものすべて', async () => {
    const { wrapper } = await mountBalances()

    expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    expect(mainText(wrapper)).not.toContain('この画面はまだありません')
    expect(periodText(wrapper)).toBe('期間：全期間')
    expect(accountFilterText(wrapper)).toBe(compact(ALL_ACCOUNTS_LABEL))
    expect(headerRow(wrapper)).not.toBeNull()
    expect(hasClickable(wrapper.get('main'), PRINT)).toBe(true)
  })
})

describe('表に出す行', () => {
  it('補助科目のある勘定科目を、勘定科目の行・補助科目の行・金額のある「（補助科目なし）」の行の順に出す。補助科目の無い勘定科目は出さない', async () => {
    const { wrapper } = await mountBalances()

    expect(table(wrapper)).toEqual(ALL_ROWS)
    expect(table(wrapper).map((cells) => cells[0])).not.toContain('現金')
  })

  it('取引の無い補助科目も0で出し、仕訳も開始残高も無い勘定科目も、補助科目があれば出す', async () => {
    const { wrapper } = await mountBalances({ year: yearWithUnusedSubAccount, editOffice: officeWithUnusedSubAccount })

    expect(table(wrapper)).toEqual([...ALL_ROWS, ['水道光熱費', '0', '0', '0', '0'], ['電気', '0', '0', '0', '0']])
  })

  it('「表示」を切った補助科目も出す', async () => {
    const { wrapper } = await mountBalances({ year: () => withHiddenBankB(createLedgerYear()), editOffice: withHiddenBankB })

    expect(table(wrapper)).toEqual(ALL_ROWS)
  })

  it('「（補助科目なし）」の行は、開始残高と残高が0でも、借方・貸方が0でなければ出す', async () => {
    const { wrapper } = await mountBalances({
      year: () =>
        withPlainVouchers(createLedgerYear(), [
          [ACCOUNT.communication, ACCOUNT.cash, 1000],
          [ACCOUNT.cash, ACCOUNT.communication, 1000],
        ]),
    })

    expect(table(wrapper).slice(DEPOSIT_ROWS.length + UNPAID_ROWS.length)).toEqual([
      ['通信費', '0', '7,820', '1,000', '6,820'],
      ['電話', '0', '6,820', '0', '6,820'],
      [NO_SUB_ACCOUNT, '0', '1,000', '1,000', '0'],
    ])
  })

  it('補助科目の行はフォーカスできるが、tab では止まらない（tabindex="-1"）', async () => {
    const { wrapper } = await mountBalances()

    for (const [accountName, subAccountName] of [
      ['普通預金', 'A銀行'],
      ['普通預金', NO_SUB_ACCOUNT],
      ['通信費', '電話'],
    ]) {
      expect(focusTargetOf(subRow(wrapper, accountName, subAccountName)).getAttribute('tabindex')).toBe('-1')
    }
    const header = headerRow(wrapper)
    if (header === null) throw new Error('補助残高一覧表の表が無い')
    expect(tableOfHeading(header).querySelectorAll('[tabindex="0"]')).toHaveLength(0)
  })
})

describe('期間と勘定科目での絞り込み', () => {
  it('2月〜3月の残高を補助元帳と印刷に引き継ぐ', async () => {
    const { wrapper } = await mountBalances()
    await chooseMonthRange(wrapper, '2月', '3月')
    const screen = table(wrapper)
    expect(screen).toContainEqual(['A銀行', '794,500', '0', '70,000', '724,500'])
    await clickRow(subRow(wrapper, '普通預金', 'A銀行'))
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '普通預金', subAccount: 'A銀行', ending: '724,500' })
    await goBack(wrapper)
    await openPrint(wrapper)
    expect(paperRows(wrapper)).toEqual(screen.map((cells) => cells.join('|')))
    expect(paperText(wrapper)).toContain(compact('2024年2月1日 〜 2024年3月31日'))
  })

  it('月を選ぶと、4つの金額がその月の分になる（開始残高は、その月より前の増減を入れたもの）', async () => {
    const { wrapper } = await mountBalances()

    await choosePeriod(wrapper, '1月')

    expect(periodText(wrapper)).toBe('期間：1月')
    expect(table(wrapper)).toEqual(JANUARY_ROWS)
  })

  it('期間に「決算整理」があり、選ぶと決算整理の分になる', async () => {
    const { wrapper } = await mountBalances()

    await choosePeriod(wrapper, '決算整理')

    expect(periodText(wrapper)).toBe('期間：決算整理')
    expect(table(wrapper)).toEqual(CLOSING_ROWS)
  })

  it('勘定科目の一覧には、補助科目のある勘定科目だけが並び、選ぶとその勘定科目の行だけを出す', async () => {
    const { wrapper } = await mountBalances()
    // 1つ目は、絞り込まない項目
    expect((await accountChoices(wrapper)).slice(1)).toEqual(['普通預金', '未払金', '通信費'])

    await chooseAccountFilter(wrapper, '未払金')

    expect(accountFilterText(wrapper)).toBe('勘定科目：未払金')
    expect(table(wrapper)).toEqual(UNPAID_ROWS)
  })
})

describe('金額の一致', () => {
  it.each(['全期間', '1月', '2月', '決算整理'])('%s: 補助科目の行と「（補助科目なし）」の行の合計が、勘定科目の行の4つの金額と一致する', async (period) => {
    const { wrapper } = await mountBalances()
    if (period !== '全期間') await choosePeriod(wrapper, period)

    const groups = groupsOf(table(wrapper), (cells) => cells[0])
    expect(groups.map((group) => group.account[0])).toEqual(['普通預金', '未払金', '通信費'])
    for (const group of groups) {
      const sums = [1, 2, 3, 4].map((column) => group.subs.reduce((total, cells) => total + amountOf(cells[column]), 0))
      expect([group.account[0], ...sums]).toEqual([group.account[0], ...group.account.slice(1).map(amountOf)])
    }
  })

  it('勘定科目の行の残高は、総勘定元帳の期末残高と一致する', async () => {
    const { wrapper } = await mountBalances()
    const endings = groupsOf(table(wrapper), (cells) => cells[0]).map((group) => [group.account[0], group.account[4]])
    await openPage(wrapper, LEDGER_PAGE_NAME)

    for (const [accountName, ending] of endings) {
      const button = wrapper
        .get('main')
        .get('[aria-label="勘定科目"]')
        .findAll('button')
        .filter((item) => new RegExp(`^${accountName}\\d+$`).test(textOf(item)))
      expect(button).toHaveLength(1)
      await click(button[0])
      expect(ledgerHeading(wrapper)).toEqual({ accountName, subAccount: 'すべて', ending })
    }
  })

  it.each(['全期間', '2月', '決算整理'])('%s: どの補助科目の行（「（補助科目なし）」を含む）から移っても、補助元帳の期末残高が、その行の残高と一致する', async (period) => {
    const { wrapper } = await mountBalances()
    if (period !== '全期間') await choosePeriod(wrapper, period)
    const groups = groupsOf(table(wrapper), (cells) => cells[0])
    const targets = groups.flatMap((group) => group.subs.map((cells) => ({ accountName: group.account[0], subAccount: cells[0], ending: cells[4] })))
    expect(targets).toHaveLength(6)

    for (const target of targets) {
      await clickRow(subRow(wrapper, target.accountName, target.subAccount))

      expect(pageTitle(wrapper)).toBe(LEDGER_PAGE_NAME)
      expect(ledgerHeading(wrapper)).toEqual(target)
      expect(periodText(wrapper)).toBe(`期間：${period}`)

      await goBack(wrapper)
      expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    }
  })
})

describe('補助元帳へ移る', () => {
  it('補助科目の行をクリックすると、その補助科目の補助元帳を、選んでいた期間のまま開く', async () => {
    const { wrapper } = await mountBalances()
    await choosePeriod(wrapper, '5月')

    await clickRow(subRow(wrapper, '普通預金', 'B銀行'))

    expect(pageTitle(wrapper)).toBe(LEDGER_PAGE_NAME)
    expect(pressedLedgerKinds(wrapper)).toEqual(['補助元帳'])
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '普通預金', subAccount: 'B銀行', ending: '560,000' })
    expect(periodText(wrapper)).toBe('期間：5月')
  })

  it('「（補助科目なし）」の行からは、その勘定科目の、補助科目を付けていない分の元帳を開く', async () => {
    const { wrapper } = await mountBalances()

    await clickRow(subRow(wrapper, '未払金', NO_SUB_ACCOUNT))

    expect(pageTitle(wrapper)).toBe(LEDGER_PAGE_NAME)
    expect(pressedLedgerKinds(wrapper)).toEqual(['補助元帳'])
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '未払金', subAccount: NO_SUB_ACCOUNT, ending: '20,800' })
  })

  it('↓ ↑ で行を選び、return を押すと、選んだ補助科目の補助元帳を、選んでいた期間のまま開く', async () => {
    const { wrapper } = await mountBalances()
    await choosePeriod(wrapper, '1月')
    focusTargetOf(subRow(wrapper, '普通預金', 'A銀行')).focus()

    await pressKey('ArrowDown')
    expect(focusedRowName(wrapper)).toBe('B銀行')
    await pressKey('ArrowDown')
    expect(focusedRowName(wrapper)).toBe(NO_SUB_ACCOUNT)
    await pressKey('ArrowDown')
    expect(focusedRowName(wrapper)).toBe('Aカード')
    await pressKey('ArrowUp')
    expect(focusedRowName(wrapper)).toBe(NO_SUB_ACCOUNT)
    await pressKey('ArrowUp')
    expect(focusedRowName(wrapper)).toBe('B銀行')
    // 移るのは return を押したときだけ
    expect(pageTitle(wrapper)).toBe(PAGE_NAME)

    await pressKey('Enter')

    expect(pageTitle(wrapper)).toBe(LEDGER_PAGE_NAME)
    expect(pressedLedgerKinds(wrapper)).toEqual(['補助元帳'])
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '普通預金', subAccount: 'B銀行', ending: '450,000' })
    expect(periodText(wrapper)).toBe('期間：1月')
  })

  it('期間を選んだ直後（フォーカスは期間のボタン）から、↓ で表の行を選べる', async () => {
    const { wrapper } = await mountBalances()
    await choosePeriod(wrapper, '1月')
    expect(focusedRowName(wrapper)).toBeNull()

    await pressKey('ArrowDown')
    expect(focusedRowName(wrapper)).toBe('A銀行')

    await pressKey('Enter')

    expect(ledgerHeading(wrapper)).toEqual({ accountName: '普通預金', subAccount: 'A銀行', ending: '794,500' })
  })

  it('期間の一覧を開いているときの ↓ は一覧の中を移り、表の行へは移らない', async () => {
    const { wrapper } = await mountBalances()
    await click(clickableByName(wrapper.get('main'), periodText(wrapper)))

    await pressKey('ArrowDown')

    expect(wrapper.get('main').get('[role="menu"]').element.contains(document.activeElement)).toBe(true)
    expect(focusedRowName(wrapper)).toBeNull()
  })

  it('総勘定元帳の探す欄に言葉が残っていて、別の補助科目を見ていても、押した行の補助元帳を開く', async () => {
    const { wrapper } = await mountBalances()
    await clickRow(subRow(wrapper, '普通預金', 'B銀行'))
    await wrapper.get('main').get<HTMLInputElement>('#general-ledger-account-query').setValue('genkin')
    await flushPromises()
    await openPage(wrapper, PAGE_NAME)

    await clickRow(subRow(wrapper, '通信費', '電話'))

    expect(pressedLedgerKinds(wrapper)).toEqual(['補助元帳'])
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '通信費', subAccount: '電話', ending: '6,820' })
  })

  it('仕訳も開始残高も無い補助科目の行からも、その補助元帳を開く', async () => {
    const { wrapper } = await mountBalances({ year: yearWithUnusedSubAccount, editOffice: officeWithUnusedSubAccount })

    await clickRow(subRow(wrapper, '水道光熱費', '電気'))

    expect(pageTitle(wrapper)).toBe(LEDGER_PAGE_NAME)
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '水道光熱費', subAccount: '電気', ending: '0' })
  })

  it('ヘッダーの「戻る」で戻ると、一覧表の期間と勘定科目の選択は移る前のまま', async () => {
    const { wrapper } = await mountBalances()
    await choosePeriod(wrapper, '2月')
    await chooseAccountFilter(wrapper, '未払金')
    const before = table(wrapper)
    await clickRow(subRow(wrapper, '未払金', 'Aカード'))
    expect(pageTitle(wrapper)).toBe(LEDGER_PAGE_NAME)

    await goBack(wrapper)

    expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    expect(periodText(wrapper)).toBe('期間：2月')
    expect(accountFilterText(wrapper)).toBe('勘定科目：未払金')
    expect(table(wrapper)).toEqual(before)
    expect(before.map((cells) => cells[0])).toEqual(['未払金', 'Aカード', NO_SUB_ACCOUNT])
  })
})

describe('勘定科目の行では何もしない', () => {
  it.each(['普通預金', '未払金', '通信費'])('「%s」の行は、クリックしても画面が変わらず、キー選択の対象にもならない', async (name) => {
    const { wrapper, session } = await mountBalances()
    const pageBefore = session.history.current.value

    const row = accountRow(wrapper, name)
    await clickRow(row)
    expect(row.closest('[tabindex]')).toBeNull()
    row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await flushPromises()
    expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    expect(session.history.current.value).toEqual(pageBefore)
  })
})

describe('入力途中の伝票', () => {
  // 入力途中の伝票（普通預金/A銀行の借方 7,000 と、補助科目を付けていない未払金の借方 900）を足す。見本の no3 と合わせて2件
  const withDraft = (): YearFile => {
    const year = createLedgerYear()
    return withLastVoucherNo({ ...year, vouchers: [...year.vouchers, createDraftVoucher('v_pdraftaaaaaa', 99, '2024-03-10', false)] })
  }
  const withoutDrafts = (): YearFile => {
    const year = createLedgerYear()
    return { ...year, vouchers: year.vouchers.filter((voucher) => !voucher.draft) }
  }

  it('金額に入れず、ほかの帳票と同じ知らせを出す。移った先の補助元帳の期末残高にも入らない', async () => {
    const { wrapper } = await mountBalances({ year: withDraft })

    expect(mainText(wrapper)).toContain(compact('入力途中の行が2件あります（帳票に入っていません）'))
    expect(hasClickable(wrapper.get('main'), '行を見る')).toBe(true)
    expect(table(wrapper)).toEqual(ALL_ROWS)

    await clickRow(subRow(wrapper, '普通預金', 'A銀行'))
    expect(ledgerHeading(wrapper)).toEqual({ accountName: '普通預金', subAccount: 'A銀行', ending: '723,180' })
  })

  it('入力途中の伝票が無ければ、知らせを出さない', async () => {
    const { wrapper } = await mountBalances({ year: withoutDrafts })

    expect(mainText(wrapper)).not.toContain('入力途中の行が')
    expect(table(wrapper)).toEqual(ALL_ROWS)
  })
})

describe('補助科目のある勘定科目が無い帳簿', () => {
  it('表の代わりに「補助科目のある勘定科目はありません」を出し、印刷と CSV のボタンは押せない', async () => {
    const { wrapper } = await mountBookWithoutSubAccounts()

    expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    expect(mainText(wrapper)).toContain(NO_ACCOUNTS)
    expect(mainText(wrapper)).not.toContain(`${NO_ACCOUNTS}。`)
    expect(headerRow(wrapper)).toBeNull()
    expect(isUnavailable(clickableByName(wrapper.get('main'), PRINT))).toBe(true)
    expect(isUnavailable(clickableByName(wrapper.get('main'), CSV))).toBe(true)
  })

  it('補助科目のある勘定科目がある帳簿では、この文を出さず、「印刷・PDF」を押せる', async () => {
    const { wrapper } = await mountBalances()

    expect(mainText(wrapper)).not.toContain(NO_ACCOUNTS)
    expect(isUnavailable(clickableByName(wrapper.get('main'), PRINT))).toBe(false)
  })
})

function readCsvRows(text: string): string[][] {
  const result = readJournalCsv(utf8Bytes(text))
  if (!result.ok) throw new Error(result.rejection.message)
  if (result.value.format !== 'csv') throw new Error('CSV の行と欄を読めなかった')
  return result.value.records.map(({ fields }) => fields)
}

function screenCsvRows(wrapper: VueWrapper): string[][] {
  const heading = headerRow(wrapper)
  if (heading === null) throw new Error('補助残高一覧表の表が無い')
  const headings = Array.from(heading.children, (cell) => (cell.textContent ?? '').trim())
  const rows = table(wrapper).map(([name, ...amounts]) => [name, ...amounts.map((amount) => amount.replaceAll(',', ''))])
  return [headings, ...rows]
}

describe('書き出し（CSV）', () => {
  it('同じ画面で期間と勘定科目を替えると、CSV の行・金額と既定の名前が選択に合う', async () => {
    const { wrapper, saveCsv, storage, folder, store } = await mountBalances()
    const yearBefore = await storage.readText(folder, `${SAMPLE_YEAR}.json`)
    const officeBefore = await storage.readText(folder, 'office.json')
    const all = screenCsvRows(wrapper)
    expect(table(wrapper)).toEqual(ALL_ROWS)

    await click(clickableByName(wrapper.get('main'), CSV))
    await choosePeriod(wrapper, '1月')
    await chooseAccountFilter(wrapper, '普通預金')
    expect(table(wrapper)).toEqual(JANUARY_ROWS.slice(0, DEPOSIT_ROWS.length))
    const january = screenCsvRows(wrapper)
    await click(clickableByName(wrapper.get('main'), CSV))

    await chooseMonthRange(wrapper, '2月', '3月')
    const range = screenCsvRows(wrapper)
    expect(range.slice(1).map(([name]) => name)).toEqual(DEPOSIT_ROWS.map(([name]) => name))
    expect(range).toContainEqual(['A銀行', '794500', '0', '70000', '724500'])
    await click(clickableByName(wrapper.get('main'), CSV))

    expect(saveCsv.mock.calls.map(([name]) => name)).toEqual([
      `${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_${PAGE_NAME}.csv`,
      `${SAMPLE_YEAR}年1月_${SAMPLE_OFFICE_NAME}_${PAGE_NAME}.csv`,
      `${SAMPLE_YEAR}年2月〜3月_${SAMPLE_OFFICE_NAME}_${PAGE_NAME}.csv`,
    ])
    expect(saveCsv.mock.calls.map(([, text]) => readCsvRows(text))).toEqual([all, january, range])
    await store.flushSaves()
    expect(await storage.readText(folder, `${SAMPLE_YEAR}.json`)).toBe(yearBefore)
    expect(await storage.readText(folder, 'office.json')).toBe(officeBefore)
  })

  it('補助科目名のカンマと引用符は1欄に収め、金額の桁区切りは入れない', async () => {
    const name = '架空,"商店"'
    const { wrapper, saveCsv } = await mountBalances({
      year: () => {
        const year = createLedgerYear()
        return {
          ...year,
          vouchers: [],
          cardUses: [],
          accounts: year.accounts.map((account) => {
            if (account.id === ACCOUNT.capital) return { ...account, opening: 216200 }
            if (account.id !== ACCOUNT.ordinaryDeposit) return account
            return {
              ...account,
              opening: 1200,
              subAccounts: account.subAccounts.map((sub) => sub.id === SUB_ACCOUNT.bankA
                ? { ...sub, name, opening: 1200 }
                : { ...sub, opening: 0 }),
            }
          }),
        }
      },
    })
    expect(cellTexts(accountRow(wrapper, '普通預金'))).toEqual(['普通預金', '1,200', '0', '0', '1,200'])
    expect(cellTexts(subRow(wrapper, '普通預金', name))).toEqual([name, '1,200', '0', '0', '1,200'])

    await click(clickableByName(wrapper.get('main'), CSV))

    expect(saveCsv).toHaveBeenCalledTimes(1)
    const [, text] = saveCsv.mock.calls[0]
    expect(text.startsWith('\uFEFF')).toBe(false)
    expect(text).toMatch(/^(?:[^\r\n]+\r\n)+$/)
    const rows = readCsvRows(text)
    expect(rows.find(([label]) => label === '普通預金')).toEqual(['普通預金', '1200', '0', '0', '1200'])
    expect(rows.find(([label]) => label === name)).toEqual([name, '1200', '0', '0', '1200'])
  })

  it('同じ名前のファイルがあり保存を断られると、書き出し失敗の札に理由が出る', async () => {
    const { wrapper, saveCsv } = await mountBalances()
    const reason = '同じ名前のファイルが既にあるので、書き出しませんでした: /架空/1月の補助残高.csv'
    saveCsv.mockRejectedValueOnce(reason)

    await choosePeriod(wrapper, '1月')
    await click(clickableByName(wrapper.get('main'), CSV))

    expect(saveCsv).toHaveBeenCalledTimes(1)
    const failure = wrapper.get('main').get('.export-failed')
    expect(failure.text()).toBe('書き出せませんでした')
    expect(failure.attributes('title')).toBe(reason)
  })
})

describe('印刷・PDF', () => {
  it('押すと印刷の画面が開き、設定は「期間」「勘定科目」「用紙」で、初めの値は画面で選んでいる値。用紙は A4 縦・横', async () => {
    const { wrapper } = await mountBalances()
    await choosePeriod(wrapper, '2月')
    await chooseAccountFilter(wrapper, '未払金')

    await openPrint(wrapper)

    expect(printHeading(wrapper)).toBe(compact('印刷・PDF　補助残高一覧表'))
    expect(selectNames(wrapper)).toEqual(['期間', '勘定科目', '用紙'])
    expect(selectedText(selectByLabel(wrapper, '期間'))).toBe('2月')
    expect(selectedText(selectByLabel(wrapper, '勘定科目'))).toBe('未払金')
    expect(optionTexts(selectByLabel(wrapper, '用紙'))).toEqual(['A4縦', 'A4横'])
    expect(selectedText(selectByLabel(wrapper, '用紙'))).toBe('A4縦')
  })

  it('紙の名前は「補助残高一覧表」で、画面と同じ列・同じ行・同じ金額を出す。PDF の名前は決めたとおり', async () => {
    const { wrapper, receiver } = await mountBalances()
    const screen = table(wrapper)

    await openPrint(wrapper)

    expect(paperText(wrapper)).toContain(PAGE_NAME)
    // 紙の表の見出しの行は、本文の行（data-print-row）ではないので、紙の文字で確かめる
    expect(paperText(wrapper)).toContain(HEADINGS.join(''))
    expect(paperRows(wrapper)).toEqual(screen.map((cells) => cells.join('|')))
    expect(paperRows(wrapper)).toEqual(ALL_ROWS.map((cells) => cells.join('|')))

    await savePdf(wrapper)
    expect(receiver.pdfCalls.map((call) => call.name)).toEqual([`${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_補助残高一覧表.pdf`])
  })

  it('画面で絞り込んだ期間と勘定科目の行だけを紙に出し、印刷の画面で勘定科目と期間を替えると、紙の行も替わる', async () => {
    const { wrapper, receiver } = await mountBalances()
    await choosePeriod(wrapper, '1月')
    await chooseAccountFilter(wrapper, '未払金')
    const screen = table(wrapper)

    await openPrint(wrapper)
    expect(paperRows(wrapper)).toEqual(screen.map((cells) => cells.join('|')))

    await chooseOption(wrapper, '勘定科目', '普通預金')
    expect(paperRows(wrapper)).toEqual(JANUARY_ROWS.slice(0, 4).map((cells) => cells.join('|')))

    await chooseOption(wrapper, '期間', '全期間')
    expect(paperRows(wrapper)).toEqual(DEPOSIT_ROWS.map((cells) => cells.join('|')))

    // 名前に勘定科目は入れない（全期間）
    await savePdf(wrapper)
    expect(receiver.pdfCalls.map((call) => call.name)).toEqual([`${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_補助残高一覧表.pdf`])
  })

  it('印刷の画面から戻ると、この画面の期間と勘定科目の選択は開く前のまま', async () => {
    const { wrapper } = await mountBalances()
    await choosePeriod(wrapper, '2月')
    await chooseAccountFilter(wrapper, '未払金')
    await openPrint(wrapper)
    await chooseOption(wrapper, '期間', '全期間')

    await click(clickableByName(wrapper, `${PAGE_NAME}へ戻る`))

    expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    expect(periodText(wrapper)).toBe('期間：2月')
    expect(accountFilterText(wrapper)).toBe('勘定科目：未払金')
  })
})

describe('帳簿の開き直し', () => {
  it('同じ帳簿を開き直すと、期間と勘定科目の選択を初めの値に戻す', async () => {
    const { wrapper, session, folder } = await mountBalances()
    await choosePeriod(wrapper, '2月')
    await chooseAccountFilter(wrapper, '未払金')

    await session.openBook(folder)
    await flushPromises()
    await openPage(wrapper, PAGE_NAME)

    expect(periodText(wrapper)).toBe('期間：全期間')
    expect(accountFilterText(wrapper)).toBe(compact(ALL_ACCOUNTS_LABEL))
    expect(table(wrapper)).toEqual(ALL_ROWS)
  })
})

describe('帳簿を変えない', () => {
  it('期間と勘定科目を替え、行を選び、補助元帳へ移って戻り、印刷の画面を開いても、帳簿のファイルと伝票と履歴は変わらず、CSV も書き出さない', async () => {
    const { wrapper, store, storage, folder, saveCsv } = await mountBalances()
    if (store.year.value === null) throw new Error('帳簿を開いていない')
    const before = JSON.parse(JSON.stringify({ vouchers: store.year.value.vouchers, history: store.year.value.history })) as Pick<YearFile, 'vouchers' | 'history'>
    const fileBefore = await storage.readText(folder, `${SAMPLE_YEAR}.json`)
    const officeBefore = await storage.readText(folder, 'office.json')

    await choosePeriod(wrapper, '2月')
    await chooseAccountFilter(wrapper, '普通預金')
    focusTargetOf(subRow(wrapper, '普通預金', 'A銀行')).focus()
    await pressKey('ArrowDown')
    await pressKey('Enter')
    expect(pageTitle(wrapper)).toBe(LEDGER_PAGE_NAME)
    await goBack(wrapper)
    await openPrint(wrapper)
    await savePdf(wrapper)

    expect(saveCsv).not.toHaveBeenCalled()
    expect(store.year.value?.vouchers).toEqual(before.vouchers)
    expect(store.year.value?.history).toEqual(before.history)
    expect(await storage.readText(folder, `${SAMPLE_YEAR}.json`)).toBe(fileBefore)
    expect(await storage.readText(folder, 'office.json')).toBe(officeBefore)
  })
})
