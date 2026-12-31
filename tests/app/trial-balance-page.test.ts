// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import type { OfficeFile, Voucher, YearFile } from '@core/model'
import type { LedgerStorage } from '../../src/storage/types'
import { withLastVoucherNo } from '../fixtures/lastVoucherNo'
import { createDraftVoucher } from '../fixtures/ledgerBook'
import { ACCOUNT, SAMPLE_OFFICE_NAME, SAMPLE_YEAR } from '../fixtures/sampleBook'
import { CLOSED_AT, asClosedYear } from '../fixtures/closedYear'
import { TRIAL_ACCOUNT, createTrialBalanceYear } from '../fixtures/trialBalanceBook'
import { click, clickableByName, compact, hasClickable, mountApp, textOf, tableBodyOfHeading } from './mountApp'
import { checkboxStates, chooseOption, optionTexts, paperText, printHeader, printHeading, printReceiver, savePdf, selectByLabel, selectNames, selectedText, toggleCheckbox, withPrintReceiver } from './printPage'
import { setupSampleLedger } from './transferLedger'
import { chooseMonth, choosePeriod, openPage, periodText } from './transferPage'

enableAutoUnmount(afterEach)

// 合計残高試算表の画面（Issue 旧#50、order「人が決めたこと」Q1〜Q8・「担当する受け入れ条件」AC2・AC3・AC6、要件定義.md 5.6・5.9、
// docs/design/Shisan.dc.html・ShisanPL.dc.html・Print.dc.html）。
// 本物の store と画面で、試算表の見本の帳簿（tests/fixtures/trialBalanceBook.ts。2024年。今日は 2024-12-12）を開く。
// 金額の計算と、確定申告の欄ごとの行の出し方は core（tests/ledger-trial-balance.test.ts・ledger-form-line-statement.test.ts）で確かめ、
// ここでは画面に出ること・切り替え・元帳への移動・CSV と印刷の値が画面と同じことを確かめる。
//
// 試算表の見本の帳簿の伝票（どれも確定）:
//   1月: 売上高 500,000、売上値引 20,000、雑収入 10,000、商品仕入高 200,000
//   2月: 地代家賃 60,000（普通預金から）、消耗品費 5,000、仮払金の出し入れ 8,000
//   決算整理: 期首商品棚卸高 30,000、期末商品棚卸高 40,000、貸倒引当金繰入 9,000、貸倒引当金戻入 3,000
// 全期間の青色申告控除前所得は 229,000。

const NOW = (): Date => new Date('2024-12-12T09:30:00+09:00')
const PAGE_NAME = '合計残高試算表'
const LEDGER_PAGE_NAME = '総勘定元帳・補助元帳'
const BALANCE_SHEET = '貸借対照表'
const INCOME_STATEMENT = '損益計算書'
const BY_ACCOUNT = '勘定科目ごと'
const BY_FORM_LINE = '確定申告の欄ごと'
const HIDE_INACTIVE = '取引のない勘定科目を隠す'
const EXPORT = '書き出し（CSV）'
const PRINT = '印刷・PDF'
const ACCOUNT_HEADINGS = ['勘定科目', '開始残高', '借方合計', '貸方合計', '終了残高', '比率（%）']
const FORM_LINE_HEADINGS = ['番号', '確定申告の欄', '金額', '中の勘定科目']
const FORM_LINE_NOTE = '番号は、青色申告決算書（一般用）の損益計算書の番号です。この金額を、決算書にそのまま書き写せます。'
const BLANK_OVERFLOW_NOTICE = '決算書の空いている欄は6つですが、7つの勘定科目があります。勘定科目の設定で、確定申告の欄を「雑費」などに変えてください。'
const UNLISTED_NOTICE = '固定資産売却益、固定資産売却損は、決算書に書かない勘定科目です。決算書の所得金額は、この帳簿の損益計算書と違います。'
// 白色申告の年度の欄ごとの表（Issue 旧#64）。⑳・㉑ の案内と専従者給与の知らせは Issue の案の文。説明と、空いている欄・決算書に書かない勘定科目の知らせは、青色申告の文にそろえる
const WHITE_FORM_LINE_NOTE = '番号は、収支内訳書（一般用）の番号です。この金額を、収支内訳書にそのまま書き写せます。'
const WHITE_DEDUCTION_GUIDE = '専従者がいないときは、㉑ に ⑲ と同じ金額を書いてください。専従者がいるときは、⑳ 専従者控除を計算して書き、⑲ から引いた金額を ㉑ に書いてください。'
const FAMILY_WAGES_NOTICE = '白色申告では、専従者に払った給与は経費になりません。'
const WHITE_BLANK_OVERFLOW_NOTICE = '収支内訳書の空いている欄は5つですが、6つの勘定科目があります。勘定科目の設定で、確定申告の欄を「雑費」などに変えてください。'
const WHITE_UNLISTED_NOTICE = '固定資産売却益、固定資産売却損は、決算書に書かない勘定科目です。収支内訳書の所得金額は、この帳簿の損益計算書と違います。'
const GUIDE_CLICK = 'クリック・return 総勘定元帳へ'
const GUIDE_MONTHLY = '月ごとは年間推移試算表'
const GUIDE_RATIO_PL = '比率は、収入金額合計を100とした割合です。'
const DRAFT_NOTICE = '入力途中の行が1件あります（帳票に入っていません）'

type MountOptions = {
  editYear?: (year: YearFile) => YearFile
  editOffice?: (office: OfficeFile) => OfficeFile
  saveCsv?: LedgerStorage['saveCsv']
  receiver?: ReturnType<typeof printReceiver>
}

// 試算表の見本の帳簿を開き、メニューからこの画面を出す
async function mountTrialBalance(options: MountOptions = {}) {
  const { storage: inner, folder, store: setup } = await setupSampleLedger({
    editYear: () => asClosedYear((options.editYear ?? ((year) => year))(createTrialBalanceYear()), CLOSED_AT),
    editOffice: options.editOffice,
  })
  const receiver = options.receiver ?? printReceiver()
  const printable = withPrintReceiver(inner, receiver)
  const storage: LedgerStorage = options.saveCsv === undefined ? printable : { ...printable, saveCsv: options.saveCsv }
  const mounted = await mountApp(storage, NOW)
  await mounted.session.openBook(folder)
  await flushPromises()
  await openPage(mounted.wrapper, PAGE_NAME)
  return { ...mounted, storage, folder, setup, receiver }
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
// main の中で、いま出ている知らせ（role="status"）の文。知らせの外枠は出ていないときも置かれるので、文のあるものだけを返す
const shownNotices = (wrapper: VueWrapper): string[] =>
  wrapper
    .get('main')
    .findAll('[role="status"]')
    .map(textOf)
    .filter((text) => text !== '')

// ---- 切り替え ----

function switchGroup(wrapper: VueWrapper, label: '表示する帳票' | '並べ方'): DOMWrapper<Element> | null {
  const found = wrapper.get('main').findAll(`[role="group"][aria-label="${label}"]`)
  if (found.length > 1) throw new Error(`「${label}」の切り替えが${found.length}個ある（1個のはず）`)
  return found[0] ?? null
}

function requiredGroup(wrapper: VueWrapper, label: '表示する帳票' | '並べ方'): DOMWrapper<Element> {
  const group = switchGroup(wrapper, label)
  if (group === null) throw new Error(`「${label}」の切り替えが無い`)
  return group
}

// 選んでいる項目か。ボタンは aria-pressed、リンクは aria-current（見本は表示する帳票をリンクで描いている）
const isPressed = (item: DOMWrapper<Element>): boolean => item.attributes('aria-pressed') === 'true' || ['page', 'true'].includes(item.attributes('aria-current') ?? '')

function pressedIn(wrapper: VueWrapper, label: '表示する帳票' | '並べ方'): string[] {
  return requiredGroup(wrapper, label)
    .findAll('button, a')
    .filter(isPressed)
    .map(textOf)
}

async function showStatement(wrapper: VueWrapper, name: typeof BALANCE_SHEET | typeof INCOME_STATEMENT): Promise<void> {
  await click(clickableByName(requiredGroup(wrapper, '表示する帳票'), name))
}

async function chooseLayout(wrapper: VueWrapper, name: typeof BY_ACCOUNT | typeof BY_FORM_LINE): Promise<void> {
  await click(clickableByName(requiredGroup(wrapper, '並べ方'), name))
}

function hideCheckbox(wrapper: VueWrapper): DOMWrapper<HTMLInputElement> {
  const found = wrapper
    .get('main')
    .findAll<HTMLInputElement>('input[type="checkbox"]')
    .filter((input) => compact(input.element.closest('label')?.textContent ?? document.querySelector(`label[for="${input.element.id}"]`)?.textContent ?? '') === HIDE_INACTIVE)
  if (found.length !== 1) throw new Error(`「${HIDE_INACTIVE}」の checkbox が${found.length}個ある（1個のはず）`)
  return found[0]
}

async function toggleHide(wrapper: VueWrapper): Promise<void> {
  const checkbox = hideCheckbox(wrapper)
  await checkbox.setValue(!checkbox.element.checked)
  await flushPromises()
}

// ---- 表 ----

const cellTexts = (row: Element): string[] => Array.from(row.children, (cell) => compact(cell.textContent ?? ''))

// 見出しの名前と並びどおりの子を持つ、表の見出しの行。無ければ null
function headerRowOf(wrapper: VueWrapper, headings: readonly string[]): Element | null {
  const found = wrapper
    .get('main')
    .findAll('*')
    .map((item) => item.element)
    .filter((element) => element.children.length === headings.length && cellTexts(element).join('|') === headings.join('|'))
  if (found.length > 1) throw new Error(`表の見出しの行が${found.length}個ある（1個のはず）`)
  return found[0] ?? null
}

// 見出しの行のあとに並ぶ、表の行（上から順）
function tableRows(wrapper: VueWrapper, headings: readonly string[]): Element[] {
  const header = headerRowOf(wrapper, headings)
  if (header === null) throw new Error(`見出しが「${headings.join('・')}」の表が無い`)
  const rows: Element[] = []
  for (let row = tableBodyOfHeading(header).firstElementChild; row !== null; row = row.nextElementSibling) rows.push(row)
  return rows
}

const accountTable = (wrapper: VueWrapper): string[][] => tableRows(wrapper, ACCOUNT_HEADINGS).map(cellTexts)
const formLineTable = (wrapper: VueWrapper): string[][] => tableRows(wrapper, FORM_LINE_HEADINGS).map(cellTexts)

// 1列目がその名前の行。1つでなければ失敗させる
function rowNamed(wrapper: VueWrapper, name: string): Element {
  const found = tableRows(wrapper, ACCOUNT_HEADINGS).filter((row) => cellTexts(row)[0] === compact(name))
  if (found.length !== 1) throw new Error(`「${name}」の行が${found.length}個ある（1個のはず）`)
  return found[0]
}

const rowCells = (wrapper: VueWrapper, name: string): string[] => cellTexts(rowNamed(wrapper, name))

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

// フォーカスのある行（行そのものか、行を包む要素にフォーカスがある）の1列目の文字
function focusedRowName(wrapper: VueWrapper): string {
  const active = document.activeElement
  if (active === null) throw new Error('フォーカスのある要素が無い')
  const found = tableRows(wrapper, ACCOUNT_HEADINGS).filter((row) => row === active || row.contains(active) || active.contains(row))
  if (found.length !== 1) throw new Error(`フォーカスのある行が${found.length}個ある（1個のはず）`)
  return cellTexts(found[0])[0]
}

// ---- 元帳 ----

// 元帳の上の、勘定科目の名前と期末残高（総勘定元帳の画面の「普通預金 補助科目：すべて 期末残高 1,514,000」）
function shownLedger(wrapper: VueWrapper): { accountName: string; ending: string } {
  const pattern = /^(.+)補助科目：すべて期末残高(-?[\d,]+)$/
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
  return { accountName: matched[1], ending: matched[2] }
}

async function goBack(wrapper: VueWrapper): Promise<void> {
  await click(clickableByName(wrapper.get('header'), '戻る'))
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

// CRLF で区切った CSV を、値の2次元に戻す。" で囲んだ値の中のカンマと改行は、値の一部として読む
function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let isQuoted = false
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (isQuoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"'
        index += 1
      } else if (char === '"') {
        isQuoted = false
      } else {
        cell += char
      }
    } else if (char === '"') {
      isQuoted = true
    } else if (char === ',') {
      row.push(cell)
      cell = ''
    } else if (char === '\r' && text[index + 1] === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
      index += 1
    } else {
      cell += char
    }
  }
  if (cell !== '' || row.length > 0) throw new Error('最後の行が CRLF で終わっていない')
  return rows
}

// 画面の値を、CSV の値の形にそろえる（金額のカンマを除く。空白は比べない）
const withoutCommas = (cells: readonly string[]): string[] => cells.map((cell) => cell.replaceAll(',', ''))
const compactCells = (cells: readonly string[]): string[] => cells.map(compact)

async function exportCsv(wrapper: VueWrapper): Promise<void> {
  await click(clickableByName(wrapper.get('main'), EXPORT))
}

// ---- 印刷 ----

async function openPrint(wrapper: VueWrapper): Promise<void> {
  await click(clickableByName(wrapper.get('main'), PRINT))
  await flushPromises()
}

// 印刷・PDF に出すページ（data-print-pages の中の紙）
const printedSheets = (wrapper: VueWrapper): Element[] => Array.from(wrapper.get('[data-print-pages]').element.children)

// 紙の行（data-print-row）の欄の文字を「|」でつなぐ。末尾の空の欄は除く（見出しの行を1つの欄で描いても、空の欄を並べても同じ文字にする）
function sheetRows(sheet: Element): string[] {
  return Array.from(sheet.querySelectorAll('[data-print-row]'), (row) =>
    (row.children.length === 0 ? [compact(row.textContent ?? '')] : Array.from(row.children, (cell) => compact(cell.textContent ?? ''))).join('|').replace(/\|+$/, ''),
  )
}

const joinedWithoutTrailing = (cells: readonly string[]): string => cells.join('|').replace(/\|+$/, '')

// ---- 帳簿の用意 ----

function addVouchers(year: YearFile, entries: [debitId: string, creditId: string, amount: number][]): YearFile {
  const start = Math.max(...year.vouchers.map((voucher) => voucher.no ?? 0)) + 1
  const added = entries.map(
    ([debitId, creditId, amount], index): Voucher =>
      ({
        ...structuredClone(year.vouchers[0]),
        id: `v_p${String(index).padStart(3, '0')}b3c4d5e6`,
        no: start + index,
        date: '2024-03-01',
        closing: false,
        lines: [
          {
            debit: { accountId: debitId, accountName: debitId, subAccountId: null, subAccountName: null, amount },
            credit: { accountId: creditId, accountName: creditId, subAccountId: null, subAccountName: null, amount },
            text: '試算表の画面の見本',
          },
        ],
      }) as Voucher,
  )
  return withLastVoucherNo({ ...year, vouchers: [...year.vouchers, ...added] })
}

const idByName = (accounts: readonly { id: string; name: string }[], name: string): string => {
  const found = accounts.find((account) => account.name === name)
  if (found === undefined) throw new Error(`勘定科目「${name}」が無い`)
  return found.id
}

const BLANK_NAMES = ['賃借料', '支払手数料', '会議費', '新聞図書費', '雑損失', '固定資産除却損']

// 6つの「空いている欄に書く」の勘定科目と、確定申告の欄を「空いている欄に書く」に変えた雑費に、1,000円ずつ記入する（7つ）。
// 開くときに office.json に合わせて勘定科目が変わらないよう、office.json の雑費も同じに変える。
const MISC_NAME = '雑費'
const withMiscAsBlank = <T extends { accounts: { name: string; formLine?: unknown }[] }>(file: T): T =>
  ({ ...file, accounts: file.accounts.map((account) => (account.name === MISC_NAME ? { ...account, formLine: 'blank' } : account)) }) as T
const withSevenBlanks = (year: YearFile): YearFile =>
  addVouchers(
    withMiscAsBlank(year),
    [...BLANK_NAMES, MISC_NAME].map((name) => [idByName(year.accounts, name), ACCOUNT.cash, 1000]),
  )
const withUnlistedAmounts = (year: YearFile): YearFile =>
  addVouchers(year, [
    [ACCOUNT.cash, idByName(year.accounts, '固定資産売却益'), 50000],
    [idByName(year.accounts, '固定資産売却損'), ACCOUNT.cash, 8000],
  ])

// ---- テスト ----

describe('メニューから開く', () => {
  it('帳票の「合計残高試算表」を押すと、この画面が出て、初めは貸借対照表・全期間・取引のない勘定科目を隠す', async () => {
    const { wrapper } = await mountTrialBalance()

    expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    expect(mainText(wrapper)).not.toContain('この画面はまだありません')
    expect(pressedIn(wrapper, '表示する帳票')).toEqual([BALANCE_SHEET])
    expect(periodText(wrapper)).toBe('期間：全期間')
    expect(hideCheckbox(wrapper).element.checked).toBe(true)
    expect(headerRowOf(wrapper, ACCOUNT_HEADINGS)).not.toBeNull()
  })
})

describe('表と並べ方の切り替え', () => {
  it('貸借対照表には並べ方の切り替えが無く、損益計算書にすると出る。初めは「勘定科目ごと」', async () => {
    const { wrapper } = await mountTrialBalance()
    expect(switchGroup(wrapper, '並べ方')).toBeNull()
    expect(accountTable(wrapper).map((cells) => cells[0])).toContain('資産の部合計')

    await showStatement(wrapper, INCOME_STATEMENT)

    expect(pressedIn(wrapper, '表示する帳票')).toEqual([INCOME_STATEMENT])
    expect(pressedIn(wrapper, '並べ方')).toEqual([BY_ACCOUNT])
    const names = accountTable(wrapper).map((cells) => cells[0])
    expect(names).toContain('売上高')
    expect(names).not.toContain('資産の部合計')
    expect(rowCells(wrapper, '売上高')).toEqual(['売上高', '0', '0', '500,000', '500,000', '102.04'])
  })

  it('「確定申告の欄ごと」にすると、欄ごとの表とその上の説明を出し、勘定科目ごとの表は出さない。戻すと勘定科目ごとの表に戻る', async () => {
    const { wrapper } = await mountTrialBalance()
    await showStatement(wrapper, INCOME_STATEMENT)

    await chooseLayout(wrapper, BY_FORM_LINE)

    expect(pressedIn(wrapper, '並べ方')).toEqual([BY_FORM_LINE])
    expect(headerRowOf(wrapper, ACCOUNT_HEADINGS)).toBeNull()
    expect(mainText(wrapper)).toContain(compact(FORM_LINE_NOTE))
    const table = formLineTable(wrapper)
    expect(table[0]).toEqual(['①', '売上（収入）金額', '490,000', compact('売上高 500,000、売上値引 -20,000、雑収入 10,000')])
    expect(table).toContainEqual(['経費', '', ''])
    expect(table.at(-1)).toEqual(['㊸', '青色申告特別控除前の所得金額', '229,000', ''])

    await chooseLayout(wrapper, BY_ACCOUNT)

    expect(headerRowOf(wrapper, FORM_LINE_HEADINGS)).toBeNull()
    expect(headerRowOf(wrapper, ACCOUNT_HEADINGS)).not.toBeNull()
  })

  it('申告の見出しは先頭2列を使い、計算結果とは別の見た目で出す', async () => {
    const { wrapper } = await mountTrialBalance()
    await showStatement(wrapper, INCOME_STATEMENT)
    expect(rowNamed(wrapper, '経費').classList.contains('report-heading')).toBe(true)
    expect(rowNamed(wrapper, '売上総損益').classList.contains('report-highlight')).toBe(true)

    await chooseLayout(wrapper, BY_FORM_LINE)
    const rows = tableRows(wrapper, FORM_LINE_HEADINGS)
    expect(rows.filter((row) => row.classList.contains('report-heading')).map(cellTexts)).toEqual([
      ['経費', '', ''],
      ['繰戻額等', '', ''],
      ['繰入額等', '', ''],
    ])
    for (const row of rows.filter((row) => row.classList.contains('report-heading'))) {
      expect(row.firstElementChild?.classList.contains('form-line-heading')).toBe(true)
      expect(row.classList.contains('report-highlight')).toBe(false)
    }
    const results = rows.filter((row) => row.classList.contains('report-highlight'))
    expect(results.map((row) => cellTexts(row)[0])).toEqual(['⑦', '㉝', '㊸'])
    expect(results[0].nextElementSibling?.textContent).toBe('経費')
    expect(results[2]).toBe(rows.at(-1))
  })

  it('繰戻額等・繰入額等がないときも、表の最後の㉝・㊸を強調する', async () => {
    const { wrapper } = await mountTrialBalance({ editYear: (year) => ({ ...year, vouchers: year.vouchers.filter((voucher) => !voucher.closing) }) })
    await showStatement(wrapper, INCOME_STATEMENT)
    await chooseLayout(wrapper, BY_FORM_LINE)
    const lastRows = tableRows(wrapper, FORM_LINE_HEADINGS).slice(-2)
    expect(lastRows.map((row) => cellTexts(row)[0])).toEqual(['㉝', '㊸'])
    expect(lastRows.every((row) => row.classList.contains('report-highlight'))).toBe(true)

    await showStatement(wrapper, BALANCE_SHEET)
    expect(rowNamed(wrapper, '資産の部合計').classList.contains('report-highlight')).toBe(true)
    expect(rowNamed(wrapper, 'その他の流動資産合計').classList.contains('report-highlight')).toBe(true)
  })

  it.each(['3月', '12月', '決算整理'])('期間が%sでも、確定申告の欄ごとは決算整理を含む全期間を出し、切り替えて戻すと期間とチェックが残る', async (period) => {
    const { wrapper } = await mountTrialBalance()
    await showStatement(wrapper, INCOME_STATEMENT)
    await choosePeriod(wrapper, period)
    await toggleHide(wrapper)
    await chooseLayout(wrapper, BY_FORM_LINE)

    expect(mainText(wrapper)).not.toContain('期間：')
    expect(mainText(wrapper)).not.toContain(HIDE_INACTIVE)
    expect(mainText(wrapper)).not.toContain('金額は、年度の初めから')
    expect(mainText(wrapper)).toContain(compact(FORM_LINE_NOTE))
    const rows = formLineTable(wrapper)
    expect(rows).toContainEqual(['㉝', '差引金額', '235,000', ''])
    expect(rows).toContainEqual(['㊸', '青色申告特別控除前の所得金額', '229,000', ''])
    expect(rows.map((cells) => cells[0])).not.toContain('⑨')

    await chooseLayout(wrapper, BY_ACCOUNT)
    expect(periodText(wrapper)).toBe(`期間：${period}`)
    expect(hideCheckbox(wrapper).element.checked).toBe(false)
    await choosePeriod(wrapper, '全期間')
    expect(rowCells(wrapper, '差引金額')[4]).toBe(rows.find((cells) => cells[0] === '㉝')?.[2])
  })

  it('取引のない帳簿でも、確定申告の欄ごとに経費の見出しと0円の計算行を出す', async () => {
    const { wrapper } = await mountTrialBalance({ editYear: (year) => ({ ...year, vouchers: [] }) })
    await showStatement(wrapper, INCOME_STATEMENT)
    await toggleHide(wrapper)
    await chooseLayout(wrapper, BY_FORM_LINE)

    expect(formLineTable(wrapper)).toEqual([
      ['⑦', '差引金額', '0', ''],
      ['経費', '', ''],
      ['㉜', '計', '0', ''],
      ['㉝', '差引金額', '0', ''],
      ['㊸', '青色申告特別控除前の所得金額', '0', ''],
    ])
  })

  it('「確定申告の欄ごと」のまま貸借対照表にすると、勘定科目ごとの貸借対照表を出し、損益計算書に戻すと欄ごとの表のまま', async () => {
    const { wrapper } = await mountTrialBalance()
    await showStatement(wrapper, INCOME_STATEMENT)
    await choosePeriod(wrapper, '3月')
    await toggleHide(wrapper)
    await chooseLayout(wrapper, BY_FORM_LINE)

    await showStatement(wrapper, BALANCE_SHEET)
    expect(headerRowOf(wrapper, FORM_LINE_HEADINGS)).toBeNull()
    expect(accountTable(wrapper).map((cells) => cells[0])).toContain('資産の部合計')
    expect(periodText(wrapper)).toBe('期間：3月')
    expect(hideCheckbox(wrapper).element.checked).toBe(false)

    await showStatement(wrapper, INCOME_STATEMENT)
    expect(pressedIn(wrapper, '並べ方')).toEqual([BY_FORM_LINE])
    expect(headerRowOf(wrapper, FORM_LINE_HEADINGS)).not.toBeNull()
  })

  it('取引のない勘定科目を隠すを外すと、取引の無い勘定科目の行も出る', async () => {
    const { wrapper } = await mountTrialBalance()
    expect(accountTable(wrapper).map((cells) => cells[0])).not.toContain('小口現金')

    await toggleHide(wrapper)

    expect(rowCells(wrapper, '小口現金')).toEqual(['小口現金', '0', '0', '0', '0', '0.00'])
  })
})

describe('期間での絞り込み', () => {
  it('期間を選ぶと、勘定科目の行の4列がその期間の分になる（損益計算書は年度の開始からの累計）', async () => {
    const { wrapper } = await mountTrialBalance()
    await showStatement(wrapper, INCOME_STATEMENT)

    await choosePeriod(wrapper, '2月')

    expect(periodText(wrapper)).toBe('期間：2月')
    expect(rowCells(wrapper, '売上高').slice(0, 5)).toEqual(['売上高', '500,000', '0', '0', '500,000'])
    expect(rowCells(wrapper, '地代家賃').slice(0, 5)).toEqual(['地代家賃', '0', '60,000', '0', '60,000'])

    await choosePeriod(wrapper, '決算整理')

    // 勘定科目の「期首商品棚卸高」は合計の行と同じ名前なので、名前の違う貸倒引当金繰入で確かめる
    expect(rowCells(wrapper, '貸倒引当金繰入').slice(0, 5)).toEqual(['貸倒引当金繰入', '0', '9,000', '0', '9,000'])
  })

  it('開始と終了の月を選ぶと試算表とCSVを同じ範囲で集計し、元帳と印刷へ期間を引き継ぐ', async () => {
    const csv = csvReceiver()
    const { wrapper, receiver } = await mountTrialBalance({
      saveCsv: csv.saveCsv,
      editYear: (year) => {
        const edited = addVouchers(year, [
          [ACCOUNT.supplies, ACCOUNT.cash, 1700],
          [ACCOUNT.supplies, ACCOUNT.cash, 2500],
          [ACCOUNT.supplies, ACCOUNT.cash, 4000],
        ])
        const april = edited.vouchers[edited.vouchers.length - 2]
        const closing = edited.vouchers[edited.vouchers.length - 1]
        april.date = '2024-04-01'
        closing.date = '2024-12-31'
        closing.closing = true
        return edited
      },
    })

    const monthly: number[][] = []
    for (const month of ['1月', '2月', '3月']) {
      await choosePeriod(wrapper, month)
      monthly.push(withoutCommas(rowCells(wrapper, '現金').slice(1, 5)).map(Number))
    }
    const monthlyTotals = [1, 2].map((column) => monthly.reduce((total, row) => total + row[column], 0))

    await choosePeriod(wrapper, '期間を指定')
    await chooseMonth(wrapper.get('main'), '開始の月', '1月')
    await chooseMonth(wrapper.get('main'), '終了の月', '3月')
    expect(withoutCommas(rowCells(wrapper, '現金').slice(2, 4)).map(Number)).toEqual(monthlyTotals)

    await chooseMonth(wrapper.get('main'), '開始の月', '2月')
    const rangeRow = ['現金', '290,000', '8,000', '14,700', '283,300']
    expect(monthly[0][3]).toBe(290_000)
    expect(rowCells(wrapper, '現金').slice(0, 5)).toEqual(rangeRow)

    await exportCsv(wrapper)
    expect(csv.calls.map((call) => call.name)).toEqual([`${SAMPLE_YEAR}年2月〜3月_${SAMPLE_OFFICE_NAME}_合計残高試算表_貸借対照表.csv`])
    expect(parseCsv(csv.calls[0].text).find(([name]) => name === '現金')?.slice(0, 5)).toEqual(withoutCommas(rangeRow))

    await clickRow(rowNamed(wrapper, '現金'))
    expect(shownLedger(wrapper)).toEqual({ accountName: '現金', ending: '283,300' })
    const ledgerRows = wrapper.get('[role="table"][aria-label="現金の元帳"]').findAll('[role="row"]')
    const opening = ledgerRows.map((row) => row.findAll('[role="cell"]').map(textOf)).find((cells) => cells[4] === '前期繰越')
    expect(opening?.at(-1)).toBe('290,000')
    await goBack(wrapper)
    expect(rowCells(wrapper, '現金').slice(0, 5)).toEqual(rangeRow)

    await openPrint(wrapper)
    expect(paperText(wrapper)).toContain(compact(`${SAMPLE_YEAR}年2月1日 〜 ${SAMPLE_YEAR}年3月31日`))
    expect(sheetRows(printedSheets(wrapper)[0])).toContain(rangeRow.join('|'))

    await chooseMonth(wrapper.get('form[aria-label="印刷の設定"]'), '終了の月', '4月')
    const updatedRow = ['現金', '290,000', '8,000', '17,200', '280,800']
    expect(paperText(wrapper)).toContain(compact(`${SAMPLE_YEAR}年2月1日 〜 ${SAMPLE_YEAR}年4月30日`))
    expect(paperText(wrapper)).toContain(updatedRow.join(''))
    expect(sheetRows(printedSheets(wrapper)[0])).toContain(updatedRow.join('|'))
    await savePdf(wrapper)
    expect(receiver.pdfCalls.map((call) => call.name)).toEqual([`${SAMPLE_YEAR}年2月〜4月_${SAMPLE_OFFICE_NAME}_合計残高試算表_貸借対照表.pdf`])

    await click(clickableByName(printHeader(wrapper), `${PAGE_NAME}へ戻る`))
    expect(rowCells(wrapper, '現金').slice(0, 5)).toEqual(rangeRow)
    await chooseMonth(wrapper.get('main'), '終了の月', '12月')
    expect(rowCells(wrapper, '現金').slice(0, 5)).toEqual(updatedRow)
    await choosePeriod(wrapper, '決算整理')
    expect(rowCells(wrapper, '現金').slice(0, 5)).toEqual(['現金', '280,800', '0', '4,000', '276,800'])
    await choosePeriod(wrapper, '全期間')
    expect(rowCells(wrapper, '現金').slice(0, 5)).toEqual(['現金', '0', '518,000', '241,200', '276,800'])
  })
})

describe('白色申告の年度', () => {
  const white = (year: YearFile): YearFile => ({ ...year, filing: 'white' })

  it('損益計算書に並べ方の切り替えを出し、初めは「勘定科目ごと」。勘定科目ごとの表の最後の行は「所得金額」', async () => {
    const { wrapper } = await mountTrialBalance({ editYear: white })

    await showStatement(wrapper, INCOME_STATEMENT)

    expect(pressedIn(wrapper, '並べ方')).toEqual([BY_ACCOUNT])
    expect(headerRowOf(wrapper, FORM_LINE_HEADINGS)).toBeNull()
    const rows = accountTable(wrapper)
    expect(rows.at(-1)?.slice(0, 5)).toEqual(['所得金額', '0', '324,000', '553,000', '229,000'])
    expect(rows.map((cells) => cells[0])).not.toContain('青色申告控除前所得')
  })

  it('貸借対照表の行も「所得金額」', async () => {
    const { wrapper } = await mountTrialBalance({ editYear: white })

    const names = accountTable(wrapper).map((cells) => cells[0])
    expect(names).toContain('所得金額')
    expect(names).not.toContain('青色申告控除前所得')
  })

  it('「確定申告の欄ごと」にすると、収支内訳書の番号と名前で ⑲ までの金額を出し、⑳・㉑ は金額を空にする', async () => {
    const { wrapper } = await mountTrialBalance({ editYear: white })
    await showStatement(wrapper, INCOME_STATEMENT)

    await chooseLayout(wrapper, BY_FORM_LINE)

    expect(pressedIn(wrapper, '並べ方')).toEqual([BY_FORM_LINE])
    expect(headerRowOf(wrapper, ACCOUNT_HEADINGS)).toBeNull()
    const table = formLineTable(wrapper)
    // 新しく作る帳簿の雑収入は「その他の収入」なので、③ に入る
    expect(table[0]).toEqual(['①', '売上（収入）金額', '480,000', compact('売上高 500,000、売上値引 -20,000')])
    expect(table).toContainEqual(['③', 'その他の収入', '13,000', compact('雑収入 10,000、貸倒引当金戻入 3,000')])
    expect(table).toContainEqual(['④', '計', '493,000', ''])
    expect(table).toContainEqual(['㋾', '貸倒引当金繰入', '9,000', compact('貸倒引当金繰入 9,000')])
    expect(table.slice(-3)).toEqual([
      ['⑲', '専従者控除前の所得金額', '229,000', ''],
      ['⑳', '専従者控除', '', ''],
      ['㉑', '所得金額', '', ''],
    ])
    expect(table.map((cells) => cells[0])).not.toContain('㊸')
  })

  it('欄ごとの表の上に、収支内訳書の説明と、⑳・㉑ の書き方の案内を出す。青色申告決算書の説明は出さない', async () => {
    const { wrapper } = await mountTrialBalance({ editYear: white })
    await showStatement(wrapper, INCOME_STATEMENT)
    expect(mainText(wrapper)).not.toContain(compact(WHITE_DEDUCTION_GUIDE))

    await chooseLayout(wrapper, BY_FORM_LINE)

    const text = mainText(wrapper)
    expect(text).toContain(compact(WHITE_FORM_LINE_NOTE))
    expect(text).toContain(compact(WHITE_DEDUCTION_GUIDE))
    expect(text).not.toContain(compact(FORM_LINE_NOTE))
    expect(text.indexOf(compact(WHITE_DEDUCTION_GUIDE))).toBeLessThan(text.indexOf(compact(FORM_LINE_HEADINGS.join(''))))
  })

  it('期間が3月でも、欄ごとの表は全期間の金額で、「収支内訳書にそのまま書き写せます」と出す', async () => {
    const { wrapper } = await mountTrialBalance({ editYear: white })
    await showStatement(wrapper, INCOME_STATEMENT)
    await chooseLayout(wrapper, BY_FORM_LINE)
    const allPeriodText = mainText(wrapper)
    await chooseLayout(wrapper, BY_ACCOUNT)
    await choosePeriod(wrapper, '3月')

    await chooseLayout(wrapper, BY_FORM_LINE)

    expect(mainText(wrapper)).toBe(allPeriodText)
    expect(mainText(wrapper)).toContain(compact('番号は、収支内訳書（一般用）の番号です。この金額を、収支内訳書にそのまま書き写せます。'))
  })

  it('専従者給与に金額があれば、どの欄にも入れず、知らせを出す', async () => {
    const withFamilyWages = (year: YearFile): YearFile => addVouchers(white(year), [[TRIAL_ACCOUNT.familyWages, ACCOUNT.cash, 7000]])
    const { wrapper } = await mountTrialBalance({ editYear: withFamilyWages })
    await showStatement(wrapper, INCOME_STATEMENT)
    expect(mainText(wrapper)).not.toContain(compact(FAMILY_WAGES_NOTICE))

    await chooseLayout(wrapper, BY_FORM_LINE)

    const text = mainText(wrapper)
    expect(text).toContain(compact(FAMILY_WAGES_NOTICE))
    expect(text.indexOf(compact(FAMILY_WAGES_NOTICE))).toBeLessThan(text.indexOf(compact(FORM_LINE_HEADINGS.join(''))))
    const table = formLineTable(wrapper)
    expect(table.some((cells) => cells.join('|').includes('専従者給与'))).toBe(false)
    // ⑲ は、損益計算書の所得金額（222,000）に専従者給与を足した額
    expect(table).toContainEqual(['⑲', '専従者控除前の所得金額', '229,000', ''])
  })

  it('専従者給与に金額が無ければ、専従者給与の知らせは出さない', async () => {
    const { wrapper } = await mountTrialBalance({ editYear: white })
    await showStatement(wrapper, INCOME_STATEMENT)
    await chooseLayout(wrapper, BY_FORM_LINE)

    expect(mainText(wrapper)).not.toContain(compact(FAMILY_WAGES_NOTICE))
  })

  it('金額のある空いている欄の勘定科目が6つなら、空いている欄は5つだと知らせ、6つ目は番号の欄を空にする', async () => {
    // 5つの「空いている欄に書く」の勘定科目と、空いている欄に出す貸倒引当金繰入（見本の帳簿に 9,000）で6つ
    const withSixBlanks = (year: YearFile): YearFile =>
      addVouchers(
        white(year),
        BLANK_NAMES.slice(0, 5).map((name) => [idByName(year.accounts, name), ACCOUNT.cash, 1000]),
      )
    const { wrapper } = await mountTrialBalance({ editYear: withSixBlanks })
    await showStatement(wrapper, INCOME_STATEMENT)
    await chooseLayout(wrapper, BY_FORM_LINE)

    const text = mainText(wrapper)
    expect(text).toContain(compact(WHITE_BLANK_OVERFLOW_NOTICE))
    expect(text).not.toContain(compact(BLANK_OVERFLOW_NOTICE))
    expect(shownNotices(wrapper)).toEqual([compact(WHITE_BLANK_OVERFLOW_NOTICE)])
    const table = formLineTable(wrapper)
    expect(table.filter((cells) => ['㋾', '㋻', '㋕', '㋵', '㋟'].includes(cells[0])).map((cells) => cells[1])).toEqual(['賃借料', '支払手数料', '会議費', '新聞図書費', '雑損失'])
    expect(table.find((cells) => cells[1] === '貸倒引当金繰入')?.[0]).toBe('')
  })

  it('金額のある空いている欄の勘定科目がちょうど5つなら、5つすべてに番号を付け、空いている欄の知らせは出さない', async () => {
    // 4つの「空いている欄に書く」の勘定科目と、空いている欄に出す貸倒引当金繰入（見本の帳簿に 9,000）で5つ
    const withFiveBlanks = (year: YearFile): YearFile =>
      addVouchers(
        white(year),
        BLANK_NAMES.slice(0, 4).map((name) => [idByName(year.accounts, name), ACCOUNT.cash, 1000]),
      )
    const { wrapper } = await mountTrialBalance({ editYear: withFiveBlanks })
    await showStatement(wrapper, INCOME_STATEMENT)
    await chooseLayout(wrapper, BY_FORM_LINE)

    // 番号と勘定科目の組を、表の順に確かめる（番号の重なり・入れ替わり・番号なしを見逃さない）
    const blankNames = [...BLANK_NAMES.slice(0, 4), '貸倒引当金繰入']
    const numbered = formLineTable(wrapper)
      .filter((cells) => blankNames.includes(cells[1]))
      .map((cells) => [cells[0], cells[1]])
    expect(numbered).toEqual([
      ['㋾', '賃借料'],
      ['㋻', '支払手数料'],
      ['㋕', '会議費'],
      ['㋵', '新聞図書費'],
      ['㋟', '貸倒引当金繰入'],
    ])
    expect(shownNotices(wrapper)).toEqual([])
  })

  it('金額のある「決算書に書かない」勘定科目があれば、収支内訳書の所得金額と違うと知らせる', async () => {
    const { wrapper } = await mountTrialBalance({ editYear: (year) => withUnlistedAmounts(white(year)) })
    await showStatement(wrapper, INCOME_STATEMENT)
    await chooseLayout(wrapper, BY_FORM_LINE)

    expect(mainText(wrapper)).toContain(compact(WHITE_UNLISTED_NOTICE))
    expect(formLineTable(wrapper)).toContainEqual(['⑲', '専従者控除前の所得金額', '229,000', ''])
  })

  it('書き出し（CSV）は、画面と同じ行で、⑳・㉑ の金額を空にする', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountTrialBalance({ editYear: white, saveCsv: receiver.saveCsv })
    await showStatement(wrapper, INCOME_STATEMENT)
    await chooseLayout(wrapper, BY_FORM_LINE)

    await exportCsv(wrapper)

    expect(receiver.calls.map((call) => call.name)).toEqual([`${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_合計残高試算表_損益計算書_確定申告の欄ごと.csv`])
    const [header, ...rows] = parseCsv(receiver.calls[0].text)
    expect(header).toEqual(FORM_LINE_HEADINGS)
    // 画面では見出しが先頭2列をまたぐ。CSV では番号を空欄にして、4列のまま書く。
    expect(rows.map(compactCells)).toEqual(formLineTable(wrapper).map((cells) => cells.length === 3 ? ['', ...withoutCommas(cells)] : withoutCommas(cells)))
    expect(rows.slice(-2)).toEqual([
      ['⑳', '専従者控除', '', ''],
      ['㉑', '所得金額', '', ''],
    ])
  })

  it('印刷・PDF は、帳票の名前「合計残高試算表（損益計算書・確定申告の欄ごと）」で、画面と同じ行を出す', async () => {
    const { wrapper } = await mountTrialBalance({ editYear: white })
    await showStatement(wrapper, INCOME_STATEMENT)
    await chooseLayout(wrapper, BY_FORM_LINE)
    const screen = formLineTable(wrapper)

    await openPrint(wrapper)

    const sheets = printedSheets(wrapper)
    expect(compact(sheets[0].textContent ?? '')).toContain(compact('合計残高試算表（損益計算書・確定申告の欄ごと）'))
    const rows = sheets.flatMap(sheetRows).filter((row) => row !== joinedWithoutTrailing(FORM_LINE_HEADINGS))
    expect(rows).toEqual(screen.map(joinedWithoutTrailing))
    expect(rows.slice(-2)).toEqual(['⑳|専従者控除', '㉑|所得金額'])
  })
})

describe('青色申告の年度の欄ごとの表に、白色申告だけの案内・知らせを出さない', () => {
  it('⑳・㉑ の書き方の案内と、専従者給与の知らせを出さない。専従者給与は ㊳ に入る', async () => {
    const { wrapper } = await mountTrialBalance({ editYear: (year) => addVouchers(year, [[TRIAL_ACCOUNT.familyWages, ACCOUNT.cash, 7000]]) })
    await showStatement(wrapper, INCOME_STATEMENT)
    await chooseLayout(wrapper, BY_FORM_LINE)

    const text = mainText(wrapper)
    expect(text).not.toContain(compact(WHITE_DEDUCTION_GUIDE))
    expect(text).not.toContain(compact(FAMILY_WAGES_NOTICE))
    expect(text).not.toContain('収支内訳書')
    expect(formLineTable(wrapper)).toContainEqual(['㊳', '専従者給与', '7,000', compact('専従者給与 7,000')])
  })
})

describe('総勘定元帳へ移る', () => {
  it('勘定科目の行をクリックすると、その勘定科目の総勘定元帳を、選んでいた期間のまま開く', async () => {
    const { wrapper } = await mountTrialBalance()
    await showStatement(wrapper, INCOME_STATEMENT)
    await choosePeriod(wrapper, '2月')

    await clickRow(rowNamed(wrapper, '地代家賃'))

    expect(pageTitle(wrapper)).toBe(LEDGER_PAGE_NAME)
    expect(shownLedger(wrapper)).toEqual({ accountName: '地代家賃', ending: '60,000' })
    expect(periodText(wrapper)).toBe('期間：2月')
  })

  it('↓ ↑ で行を選び、return を押すと、選んだ勘定科目の総勘定元帳を、選んでいた期間のまま開く', async () => {
    const { wrapper } = await mountTrialBalance()
    await showStatement(wrapper, INCOME_STATEMENT)
    await choosePeriod(wrapper, '1月')
    focusTargetOf(rowNamed(wrapper, '売上高')).focus()

    await pressKey('ArrowDown')
    expect(focusedRowName(wrapper)).toBe('売上値引')
    await pressKey('ArrowDown')
    expect(focusedRowName(wrapper)).toBe('雑収入')
    await pressKey('ArrowDown')
    expect(focusedRowName(wrapper)).toBe('商品仕入高')
    await pressKey('ArrowUp')
    expect(focusedRowName(wrapper)).toBe('雑収入')
    await pressKey('ArrowUp')
    expect(focusedRowName(wrapper)).toBe('売上値引')
    // 移るのは return を押したときだけ
    expect(pageTitle(wrapper)).toBe(PAGE_NAME)

    await pressKey('Enter')

    expect(pageTitle(wrapper)).toBe(LEDGER_PAGE_NAME)
    expect(shownLedger(wrapper)).toEqual({ accountName: '売上値引', ending: '20,000' })
    expect(periodText(wrapper)).toBe('期間：1月')
  })

  it('期間を選んだ直後（フォーカスは期間のボタン）から、↓ で先頭の行を選び、return で選んでいた期間のまま元帳を開く', async () => {
    const { wrapper } = await mountTrialBalance()
    await showStatement(wrapper, INCOME_STATEMENT)
    await choosePeriod(wrapper, '1月')
    expect(document.activeElement?.closest('.book-row')).toBeNull()

    await pressKey('ArrowDown')
    expect(focusedRowName(wrapper)).toBe('売上高')
    await pressKey('ArrowDown')
    await pressKey('ArrowDown')
    await pressKey('ArrowUp')
    expect(focusedRowName(wrapper)).toBe('売上値引')

    await pressKey('Enter')

    expect(pageTitle(wrapper)).toBe(LEDGER_PAGE_NAME)
    expect(shownLedger(wrapper)).toEqual({ accountName: '売上値引', ending: '20,000' })
    expect(periodText(wrapper)).toBe('期間：1月')
  })

  it('左のメニューのボタンで開いた直後（フォーカスはメニューのボタン）から、↓ で先頭の行を選び、return で全期間のまま元帳を開く', async () => {
    const { wrapper } = await mountTrialBalance()
    await openPage(wrapper, LEDGER_PAGE_NAME)
    const menuButton = clickableByName(wrapper.get('nav'), PAGE_NAME)
    ;(menuButton.element as HTMLElement).focus()
    await click(menuButton)
    expect(pageTitle(wrapper)).toBe(PAGE_NAME)

    await pressKey('ArrowDown')
    expect(focusedRowName(wrapper)).toBe('現金')

    await pressKey('Enter')

    expect(pageTitle(wrapper)).toBe(LEDGER_PAGE_NAME)
    expect(shownLedger(wrapper)).toEqual({ accountName: '現金', ending: '285,000' })
    expect(periodText(wrapper)).toBe('期間：全期間')
  })

  it('期間の一覧を開いているときの ↓ は一覧の中を移り、表の行へは移らない', async () => {
    const { wrapper } = await mountTrialBalance()
    await showStatement(wrapper, INCOME_STATEMENT)
    await click(clickableByName(wrapper.get('main'), periodText(wrapper)))

    await pressKey('ArrowDown')

    const menu = wrapper.get('main').get('[role="menu"]')
    expect(menu.element.contains(document.activeElement)).toBe(true)
  })

  it('総勘定元帳の探す欄に言葉が残っていても、押した勘定科目の元帳を開く', async () => {
    const { wrapper } = await mountTrialBalance()
    await openPage(wrapper, LEDGER_PAGE_NAME)
    const search = wrapper.get('main').get<HTMLInputElement>('#general-ledger-account-query')
    await search.setValue('genkin')
    await flushPromises()
    await openPage(wrapper, PAGE_NAME)
    await showStatement(wrapper, INCOME_STATEMENT)

    await clickRow(rowNamed(wrapper, '地代家賃'))

    expect(shownLedger(wrapper).accountName).toBe('地代家賃')
  })

  it('取引も開始残高も無い勘定科目の行からも、その勘定科目の元帳を開く', async () => {
    const { wrapper } = await mountTrialBalance()
    await showStatement(wrapper, INCOME_STATEMENT)
    await toggleHide(wrapper)

    await clickRow(rowNamed(wrapper, '水道光熱費'))

    expect(pageTitle(wrapper)).toBe(LEDGER_PAGE_NAME)
    expect(shownLedger(wrapper)).toEqual({ accountName: '水道光熱費', ending: '0' })
  })

  it('ヘッダーの「戻る」で戻ると、表・期間・隠す設定・並べ方は移る前のまま', async () => {
    const { wrapper } = await mountTrialBalance()
    await showStatement(wrapper, INCOME_STATEMENT)
    await choosePeriod(wrapper, '2月')
    await toggleHide(wrapper)
    await clickRow(rowNamed(wrapper, '地代家賃'))
    expect(pageTitle(wrapper)).toBe(LEDGER_PAGE_NAME)

    await goBack(wrapper)

    expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    expect(pressedIn(wrapper, '表示する帳票')).toEqual([INCOME_STATEMENT])
    expect(pressedIn(wrapper, '並べ方')).toEqual([BY_ACCOUNT])
    expect(periodText(wrapper)).toBe('期間：2月')
    expect(hideCheckbox(wrapper).element.checked).toBe(false)
  })

  it('「確定申告の欄ごと」も、ほかの画面から戻ったときに残る', async () => {
    const { wrapper } = await mountTrialBalance()
    await showStatement(wrapper, INCOME_STATEMENT)
    await chooseLayout(wrapper, BY_FORM_LINE)
    await openPage(wrapper, LEDGER_PAGE_NAME)

    await goBack(wrapper)

    expect(pressedIn(wrapper, '並べ方')).toEqual([BY_FORM_LINE])
    expect(headerRowOf(wrapper, FORM_LINE_HEADINGS)).not.toBeNull()
  })
})

describe('見出し・合計・計算の行では何もしない', () => {
  it.each([
    [INCOME_STATEMENT, '収入金額'],
    [INCOME_STATEMENT, '収入金額合計'],
    [INCOME_STATEMENT, '売上総損益'],
    [INCOME_STATEMENT, '青色申告控除前所得'],
    [BALANCE_SHEET, '現預金合計'],
    [BALANCE_SHEET, '資産の部合計'],
    [BALANCE_SHEET, '青色申告控除前所得'],
  ] as const)('%s の「%s」の行は、クリックしても画面が変わらず、キー選択の対象にもならない', async (statement, name) => {
    const { wrapper, session } = await mountTrialBalance()
    await showStatement(wrapper, statement)
    const pageBefore = session.history.current.value

    const row = rowNamed(wrapper, name)
    await clickRow(row)
    expect(row.closest('[tabindex]')).toBeNull()
    row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await flushPromises()
    expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    expect(session.history.current.value).toEqual(pageBefore)
  })

  it('確定申告の欄ごとの表の行は、クリックしても元帳へ移らない', async () => {
    const { wrapper } = await mountTrialBalance()
    await showStatement(wrapper, INCOME_STATEMENT)
    await chooseLayout(wrapper, BY_FORM_LINE)

    for (const row of tableRows(wrapper, FORM_LINE_HEADINGS)) {
      await clickRow(row)
      expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    }
  })
})

describe('表の下の案内', () => {
  it('勘定科目ごとの損益計算書では、元帳へ移る操作・年間推移試算表・比率の案内を出す', async () => {
    const { wrapper } = await mountTrialBalance()
    await showStatement(wrapper, INCOME_STATEMENT)

    const text = mainText(wrapper)
    expect(text).toContain(compact(GUIDE_CLICK))
    expect(text).toContain(compact(GUIDE_MONTHLY))
    expect(text).toContain(compact(GUIDE_RATIO_PL))
  })

  it('確定申告の欄ごとの表では、「月ごとは年間推移試算表」だけを出す', async () => {
    const { wrapper } = await mountTrialBalance()
    await showStatement(wrapper, INCOME_STATEMENT)
    await chooseLayout(wrapper, BY_FORM_LINE)

    const text = mainText(wrapper)
    expect(text).toContain(compact(GUIDE_MONTHLY))
    expect(text).not.toContain(compact(GUIDE_CLICK))
    expect(text).not.toContain('比率は')
  })
})

describe('確定申告の欄ごとの表の知らせ', () => {
  it('金額のある「空いている欄に書く」の勘定科目が7つなら、表の上に知らせを出し、7つ目は番号の欄を空にする', async () => {
    const { wrapper } = await mountTrialBalance({ editYear: withSevenBlanks, editOffice: withMiscAsBlank })
    await showStatement(wrapper, INCOME_STATEMENT)
    expect(mainText(wrapper)).not.toContain(compact(BLANK_OVERFLOW_NOTICE))

    await chooseLayout(wrapper, BY_FORM_LINE)

    const text = mainText(wrapper)
    expect(text).toContain(compact(BLANK_OVERFLOW_NOTICE))
    // 知らせは表より上
    expect(text.indexOf(compact(BLANK_OVERFLOW_NOTICE))).toBeLessThan(text.indexOf(compact(FORM_LINE_HEADINGS.join(''))))
    const table = formLineTable(wrapper)
    // 勘定科目の一覧の順は 賃借料・支払手数料・会議費・新聞図書費・雑費・雑損失・固定資産除却損 なので、7つ目は固定資産除却損
    expect(table.filter((cells) => cells[0] === '㉚').map((cells) => cells[1])).toEqual(['雑損失'])
    expect(table.find((cells) => cells[1] === '固定資産除却損')?.[0]).toBe('')
  })

  it('金額のある「決算書に書かない」勘定科目があれば、名前を並べた知らせを出す', async () => {
    const { wrapper } = await mountTrialBalance({ editYear: withUnlistedAmounts })
    await showStatement(wrapper, INCOME_STATEMENT)
    expect(mainText(wrapper)).not.toContain(compact(UNLISTED_NOTICE))

    await chooseLayout(wrapper, BY_FORM_LINE)

    expect(mainText(wrapper)).toContain(compact(UNLISTED_NOTICE))
    expect(formLineTable(wrapper).at(-1)).toEqual(['㊸', '青色申告特別控除前の所得金額', '229,000', ''])
  })

  it('どちらにも当たらなければ、知らせを出さない', async () => {
    const { wrapper } = await mountTrialBalance()
    await showStatement(wrapper, INCOME_STATEMENT)
    await chooseLayout(wrapper, BY_FORM_LINE)

    const text = mainText(wrapper)
    expect(text).not.toContain('決算書の空いている欄は')
    expect(text).not.toContain('決算書に書かない勘定科目です')
  })
})

describe('入力途中の伝票', () => {
  const withDraft = (year: YearFile): YearFile => withLastVoucherNo({ ...year, vouchers: [...year.vouchers, createDraftVoucher('v_pdraftaaaaaa', 99, '2024-03-10', false)] })

  it('金額に入れず、ほかの帳票と同じ知らせを出す', async () => {
    const { wrapper } = await mountTrialBalance({ editYear: withDraft })
    await showStatement(wrapper, INCOME_STATEMENT)

    expect(mainText(wrapper)).toContain(compact(DRAFT_NOTICE))
    // 入力途中の伝票の売上高 7,000 は入らない
    expect(rowCells(wrapper, '売上高').slice(0, 5)).toEqual(['売上高', '0', '0', '500,000', '500,000'])
    expect(hasClickable(wrapper.get('main'), '行を見る')).toBe(true)
  })

  it('入力途中の伝票が無ければ、知らせを出さない', async () => {
    const { wrapper } = await mountTrialBalance()

    expect(mainText(wrapper)).not.toContain('入力途中の行が')
  })
})

describe('書き出し（CSV）', () => {
  it('ボタンを押すと、見ている貸借対照表を、画面と同じ行・値で、決めた名前と列で書き出す', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountTrialBalance({ saveCsv: receiver.saveCsv })

    await exportCsv(wrapper)

    expect(receiver.calls.map((call) => call.name)).toEqual([`${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_合計残高試算表_貸借対照表.csv`])
    const [header, ...rows] = parseCsv(receiver.calls[0].text)
    expect(header).toEqual(ACCOUNT_HEADINGS)
    expect(rows.map(compactCells)).toEqual(accountTable(wrapper).map(withoutCommas))
  })

  it('損益計算書と、確定申告の欄ごとの表も、画面で見ている表だけを書き出す', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountTrialBalance({ saveCsv: receiver.saveCsv })
    await showStatement(wrapper, INCOME_STATEMENT)
    await choosePeriod(wrapper, '2月')
    await toggleHide(wrapper)

    await exportCsv(wrapper)
    await chooseLayout(wrapper, BY_FORM_LINE)
    await exportCsv(wrapper)

    expect(receiver.calls.map((call) => call.name)).toEqual([
      `${SAMPLE_YEAR}年2月_${SAMPLE_OFFICE_NAME}_合計残高試算表_損益計算書.csv`,
      `${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_合計残高試算表_損益計算書_確定申告の欄ごと.csv`,
    ])
    const [formHeader, ...formRows] = parseCsv(receiver.calls[1].text)
    expect(formHeader).toEqual(FORM_LINE_HEADINGS)
    const screenInCsvOrder = formLineTable(wrapper).map((cells) => (cells.length === 3 ? ['', ...cells] : cells))
    expect(formRows.map(compactCells)).toEqual(screenInCsvOrder.map(withoutCommas))
    // 見出しの行も入れ、金額の欄は空
    expect(formRows.map(compactCells)).toContainEqual(['', '経費', '', ''])
    expect(formRows.map(compactCells)).toContainEqual(['㊸', '青色申告特別控除前の所得金額', '229000', ''])
    expect(formRows.map((cells) => cells[0])).not.toContain('⑨')

    await chooseLayout(wrapper, BY_ACCOUNT)
    const [, ...accountRows] = parseCsv(receiver.calls[0].text)
    expect(accountRows.map(compactCells)).toEqual(accountTable(wrapper).map(withoutCommas))
    expect(accountRows.map((cells) => cells[0])).toContain('収入金額')
  })

  it('一覧を出さず、押すたびに1回書き出す', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountTrialBalance({ saveCsv: receiver.saveCsv })

    await exportCsv(wrapper)
    await exportCsv(wrapper)

    expect(receiver.calls).toHaveLength(2)
    expect(wrapper.get('main').findAll('[role="menu"]')).toHaveLength(0)
  })
})

describe('印刷・PDF', () => {
  it('押すと印刷の画面が開き、「出すもの」は 貸借対照表・損益計算書・両方 で、初めの値は画面で見ている表。期間も画面のまま', async () => {
    const { wrapper } = await mountTrialBalance()
    await showStatement(wrapper, INCOME_STATEMENT)
    await choosePeriod(wrapper, '1月')

    await openPrint(wrapper)

    expect(printHeading(wrapper)).toBe(compact('印刷・PDF　合計残高試算表'))
    const report = selectByLabel(wrapper, '出すもの')
    expect(optionTexts(report)).toEqual([BALANCE_SHEET, INCOME_STATEMENT, '両方'])
    expect(selectedText(report)).toBe(INCOME_STATEMENT)
    expect(selectedText(selectByLabel(wrapper, '期間'))).toBe('1月')
  })

  it('印刷の並べ方を変えると見本・紙・PDFの名前に反映し、元の画面の並べ方は保つ', async () => {
    const { wrapper, receiver } = await mountTrialBalance()
    await showStatement(wrapper, INCOME_STATEMENT)
    await openPrint(wrapper)

    expect(selectNames(wrapper)).toEqual(['出すもの', '並べ方', '期間', '用紙'])
    const layout = selectByLabel(wrapper, '並べ方')
    expect(optionTexts(layout)).toEqual([BY_ACCOUNT, BY_FORM_LINE])
    expect(selectedText(layout)).toBe(BY_ACCOUNT)
    expect(paperText(wrapper)).toContain('合計残高試算表（損益計算書）')

    await chooseOption(wrapper, '並べ方', BY_FORM_LINE)

    const formLineTitle = '合計残高試算表（損益計算書・確定申告の欄ごと）'
    const formLineTotal = '㊸|青色申告特別控除前の所得金額|229,000'
    expect(paperText(wrapper)).toContain(formLineTitle)
    expect(paperText(wrapper)).toContain(FORM_LINE_HEADINGS.join(''))
    expect(sheetRows(printedSheets(wrapper)[0])).toContain(formLineTotal)
    await savePdf(wrapper)

    await chooseOption(wrapper, '出すもの', '両方')

    expect(selectedText(selectByLabel(wrapper, '並べ方'))).toBe(BY_FORM_LINE)
    const sheets = printedSheets(wrapper)
    expect(sheets).toHaveLength(2)
    expect(sheets[1].textContent).toContain(formLineTitle)
    expect(sheetRows(sheets[1])).toContain(formLineTotal)
    await savePdf(wrapper)
    expect(receiver.pdfCalls.map((call) => call.name)).toEqual([
      `${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_合計残高試算表_損益計算書_確定申告の欄ごと.pdf`,
      `${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_合計残高試算表.pdf`,
    ])

    await chooseOption(wrapper, '出すもの', BALANCE_SHEET)
    expect(selectNames(wrapper)).toEqual(['出すもの', '期間', '用紙'])

    await click(clickableByName(printHeader(wrapper), `${PAGE_NAME}へ戻る`))
    expect(pressedIn(wrapper, '並べ方')).toEqual([BY_ACCOUNT])
  })

  it('白色申告の年度の損益計算書も、並べ方を選べて、初めは勘定科目ごとの紙を出す', async () => {
    const { wrapper } = await mountTrialBalance({ editYear: (year) => ({ ...year, filing: 'white' }) })
    await openPrint(wrapper)
    await chooseOption(wrapper, '出すもの', INCOME_STATEMENT)

    expect(selectNames(wrapper)).toEqual(['出すもの', '並べ方', '期間', '用紙'])
    expect(paperText(wrapper)).toContain('合計残高試算表（損益計算書）')
    expect(sheetRows(printedSheets(wrapper)[0])).toContain('所得金額|0|324,000|553,000|229,000')
  })

  it('貸借対照表の紙は、帳票の名前「合計残高試算表（貸借対照表）」で、画面と同じ行の勘定科目と4つの金額を出す（比率は出さない）', async () => {
    const { wrapper } = await mountTrialBalance()
    const screen = accountTable(wrapper)

    await openPrint(wrapper)

    const sheets = printedSheets(wrapper)
    expect(compact(sheets[0].textContent ?? '')).toContain(compact('合計残高試算表（貸借対照表）'))
    const rows = sheets.flatMap(sheetRows).filter((row) => row !== joinedWithoutTrailing(ACCOUNT_HEADINGS.slice(0, 5)))
    expect(rows).toEqual(screen.map((cells) => joinedWithoutTrailing(cells.slice(0, 5))))
  })

  it('画面で「取引のない勘定科目を隠す」を外して開くと、印刷の画面でも外れていて、紙に取引のない勘定科目の行も出す。印刷の画面で入れると、その行は紙から消え、画面で隠したときと同じ行になる', async () => {
    const { wrapper } = await mountTrialBalance()
    const hiddenScreen = accountTable(wrapper)
    await toggleHide(wrapper)
    const screen = accountTable(wrapper)
    const toPaperRow = (cells: readonly string[]): string => joinedWithoutTrailing(cells.slice(0, 5))
    const paperRows = (): string[] => printedSheets(wrapper).flatMap(sheetRows).filter((row) => row !== joinedWithoutTrailing(ACCOUNT_HEADINGS.slice(0, 5)))

    await openPrint(wrapper)

    expect(checkboxStates(wrapper)).toContainEqual(['取引のない勘定科目を隠す', false])
    const shown = paperRows()
    expect(shown).toEqual(screen.map(toPaperRow))
    expect(shown).toContain('小口現金|0|0|0|0')

    await toggleCheckbox(wrapper, '取引のない勘定科目を隠す')

    const hidden = paperRows()
    expect(hidden.map((row) => row.split('|')[0])).not.toContain('小口現金')
    expect(hidden).toEqual(hiddenScreen.map(toPaperRow))
  })

  it('画面で選んだ「確定申告の欄ごと」を初めの値にし、帳票の名前「合計残高試算表（損益計算書・確定申告の欄ごと）」で、画面と同じ行を出す', async () => {
    const { wrapper, receiver } = await mountTrialBalance()
    await showStatement(wrapper, INCOME_STATEMENT)
    await chooseLayout(wrapper, BY_FORM_LINE)
    const screen = formLineTable(wrapper)

    await openPrint(wrapper)

    expect(selectedText(selectByLabel(wrapper, '並べ方'))).toBe(BY_FORM_LINE)
    const sheets = printedSheets(wrapper)
    expect(compact(sheets[0].textContent ?? '')).toContain(compact('合計残高試算表（損益計算書・確定申告の欄ごと）'))
    const rows = sheets.flatMap(sheetRows).filter((row) => row !== joinedWithoutTrailing(FORM_LINE_HEADINGS))
    expect(rows).toEqual(screen.map(joinedWithoutTrailing))
    const headings = sheets.flatMap((sheet) => Array.from(sheet.querySelectorAll<HTMLElement>('[data-print-row] > div:first-child[style]')))
    expect(headings.filter((cell) => cell.style.gridColumn === 'span 2').map((cell) => cell.textContent)).toEqual(['経費', '繰戻額等', '繰入額等'])

    await savePdf(wrapper)
    expect(receiver.pdfCalls.map((call) => call.name)).toEqual([`${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_合計残高試算表_損益計算書_確定申告の欄ごと.pdf`])
  })

  it('確定申告の欄ごとの印刷は期間とチェックを隠し、「両方」とPDFも全期間にする。勘定科目ごとに戻すと元の選択を出す', async () => {
    const { wrapper, receiver } = await mountTrialBalance()
    await showStatement(wrapper, INCOME_STATEMENT)
    await choosePeriod(wrapper, '2月')
    await toggleHide(wrapper)
    await chooseLayout(wrapper, BY_FORM_LINE)

    await openPrint(wrapper)
    const fullYear = compact(`${SAMPLE_YEAR}年1月1日 〜 ${SAMPLE_YEAR}年12月31日`)
    expect(selectNames(wrapper)).toEqual(['出すもの', '並べ方', '用紙'])
    expect(checkboxStates(wrapper).map(([name]) => name)).not.toContain(HIDE_INACTIVE)
    expect(paperText(wrapper)).toContain(fullYear)
    await savePdf(wrapper)

    await chooseOption(wrapper, '出すもの', '両方')

    expect(selectNames(wrapper)).toEqual(['出すもの', '並べ方', '用紙'])
    expect(checkboxStates(wrapper).map(([name]) => name)).not.toContain(HIDE_INACTIVE)
    const sheets = printedSheets(wrapper)
    expect(sheets).toHaveLength(2)
    for (const sheet of sheets) expect(compact(sheet.textContent ?? '')).toContain(fullYear)
    expect(sheetRows(sheets[0])).toContain('商品|30,000|40,000|30,000|40,000')
    expect(sheetRows(sheets[0]).some((row) => row.startsWith('小口現金|'))).toBe(false)
    expect(sheetRows(sheets[1])).toContain('㊸|青色申告特別控除前の所得金額|229,000')
    await savePdf(wrapper)
    expect(receiver.pdfCalls.map((call) => call.name)).toEqual([
      `${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_合計残高試算表_損益計算書_確定申告の欄ごと.pdf`,
      `${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_合計残高試算表.pdf`,
    ])

    await chooseOption(wrapper, '出すもの', BALANCE_SHEET)
    expect(selectedText(selectByLabel(wrapper, '期間'))).toBe('2月')
    expect(checkboxStates(wrapper)).toContainEqual([HIDE_INACTIVE, false])
    expect(paperText(wrapper)).toContain(compact(`${SAMPLE_YEAR}年2月1日 〜 ${SAMPLE_YEAR}年2月29日`))

    await chooseOption(wrapper, '出すもの', INCOME_STATEMENT)
    await chooseOption(wrapper, '並べ方', BY_ACCOUNT)
    expect(selectedText(selectByLabel(wrapper, '期間'))).toBe('2月')
    expect(checkboxStates(wrapper)).toContainEqual([HIDE_INACTIVE, false])
  })

  it('「両方」は、貸借対照表のページの後ろに損益計算書のページを続け、帳票の名前はページごと。ページ番号は通し。PDF の名前は「合計残高試算表」', async () => {
    const { wrapper, receiver } = await mountTrialBalance()
    await openPrint(wrapper)

    await chooseOption(wrapper, '出すもの', '両方')

    const sheets = printedSheets(wrapper).map((sheet) => compact(sheet.textContent ?? ''))
    expect(sheets).toHaveLength(2)
    expect(sheets[0]).toContain(compact('合計残高試算表（貸借対照表）'))
    expect(sheets[0]).not.toContain(compact('合計残高試算表（損益計算書）'))
    expect(sheets[1]).toContain(compact('合計残高試算表（損益計算書）'))
    expect(sheets[1]).not.toContain(compact('合計残高試算表（貸借対照表）'))
    expect(sheets[0]).toContain('1/2')
    expect(sheets[1]).toContain('2/2')

    await savePdf(wrapper)
    expect(receiver.pdfCalls.map((call) => call.name)).toEqual([`${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_合計残高試算表.pdf`])
  })

  it.each([
    [BALANCE_SHEET, `${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_合計残高試算表_貸借対照表.pdf`],
    [INCOME_STATEMENT, `${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_合計残高試算表_損益計算書.pdf`],
  ] as const)('%s の PDF の名前の初めの値は %s', async (statement, name) => {
    const { wrapper, receiver } = await mountTrialBalance()
    await showStatement(wrapper, statement)
    await openPrint(wrapper)

    await savePdf(wrapper)

    expect(receiver.pdfCalls.map((call) => call.name)).toEqual([name])
  })

  it('損益計算書の紙の金額は、画面と同じ', async () => {
    const { wrapper } = await mountTrialBalance()
    await showStatement(wrapper, INCOME_STATEMENT)
    await choosePeriod(wrapper, '2月')
    const screen = accountTable(wrapper)

    await openPrint(wrapper)

    const rows = printedSheets(wrapper).flatMap(sheetRows).filter((row) => row !== joinedWithoutTrailing(ACCOUNT_HEADINGS.slice(0, 5)))
    expect(rows).toEqual(screen.map((cells) => joinedWithoutTrailing(cells.slice(0, 5))))
  })
})

describe('帳簿の開き直し', () => {
  it('同じ帳簿を開き直すと、表・期間・隠す設定・並べ方を初めの値に戻す', async () => {
    const { wrapper, session, folder } = await mountTrialBalance()
    await showStatement(wrapper, INCOME_STATEMENT)
    await choosePeriod(wrapper, '2月')
    await toggleHide(wrapper)
    await chooseLayout(wrapper, BY_FORM_LINE)

    await session.openBook(folder)
    await flushPromises()
    await openPage(wrapper, PAGE_NAME)

    expect(pressedIn(wrapper, '表示する帳票')).toEqual([BALANCE_SHEET])
    expect(periodText(wrapper)).toBe('期間：全期間')
    expect(hideCheckbox(wrapper).element.checked).toBe(true)
    await showStatement(wrapper, INCOME_STATEMENT)
    expect(pressedIn(wrapper, '並べ方')).toEqual([BY_ACCOUNT])
  })
})

describe('帳簿を変えない', () => {
  it('表・並べ方・期間・隠す設定を変え、書き出し、行を選んでも、帳簿のファイルと伝票と履歴は変わらない', async () => {
    const receiver = csvReceiver()
    const { wrapper, store, storage, folder } = await mountTrialBalance({ saveCsv: receiver.saveCsv })
    if (store.year.value === null) throw new Error('帳簿を開いていない')
    const before = JSON.parse(JSON.stringify({ vouchers: store.year.value.vouchers, history: store.year.value.history })) as Pick<YearFile, 'vouchers' | 'history'>
    const fileBefore = await storage.readText(folder, `${SAMPLE_YEAR}.json`)

    await showStatement(wrapper, INCOME_STATEMENT)
    await choosePeriod(wrapper, '2月')
    await toggleHide(wrapper)
    await exportCsv(wrapper)
    await chooseLayout(wrapper, BY_FORM_LINE)
    await exportCsv(wrapper)
    await chooseLayout(wrapper, BY_ACCOUNT)
    focusTargetOf(rowNamed(wrapper, '売上高')).focus()
    await pressKey('ArrowDown')

    expect(store.year.value?.vouchers).toEqual(before.vouchers)
    expect(store.year.value?.history).toEqual(before.history)
    expect(await storage.readText(folder, `${SAMPLE_YEAR}.json`)).toBe(fileBefore)
  })
})

// 帳簿の科目の ID が、テストの想定どおりか（fixture の取り違えを先に見つける）
describe('架空の帳簿', () => {
  it('使う勘定科目がある', () => {
    const year = createTrialBalanceYear()
    expect(year.accounts.find((account) => account.id === TRIAL_ACCOUNT.salesDiscount)?.name).toBe('売上値引')
    expect(BLANK_NAMES.every((name) => year.accounts.some((account) => account.name === name && account.formLine === 'blank'))).toBe(true)
  })
})
