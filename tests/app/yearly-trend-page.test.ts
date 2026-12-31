// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { compileStyle, parse } from 'vue/compiler-sfc'
import type { YearFile } from '@core/model'
import type { LedgerStorage } from '../../src/storage/types'
import { withLastVoucherNo } from '../fixtures/lastVoucherNo'
import { createDraftVoucher } from '../fixtures/ledgerBook'
import { SAMPLE_OFFICE_NAME, SAMPLE_YEAR } from '../fixtures/sampleBook'
import { CLOSED_AT, asClosedYear } from '../fixtures/closedYear'
import { createTrialBalanceYear } from '../fixtures/trialBalanceBook'
import { click, clickableByName, compact, hasClickable, mountApp, textOf, tableBodyOfHeading } from './mountApp'
import { PAPER_LANDSCAPE, PAPER_PORTRAIT, chooseOption, openPrint, paperPreview, printHeading, printPaper, printReceiver, savePdf, selectByLabel, selectedText, withPrintReceiver } from './printPage'
import { setupSampleLedger } from './transferLedger'
import { choosePeriod, openPage, periodText } from './transferPage'

enableAutoUnmount(afterEach)

// 年間推移試算表の画面（Issue 旧#52、order「担当する受け入れ条件」AC5・AC6、要件定義.md 3章・5.6、
// docs/design/SuiiBS.dc.html・Suii.dc.html）。
// 本物の store と画面で、試算表の見本の帳簿（tests/fixtures/trialBalanceBook.ts。2024年。今日は 2024-12-12）を開く。
// 金額の計算は core（tests/ledger-yearly-trend.test.ts）で確かめ、
// ここでは画面に出ること・切り替え・列の固定・元帳への移動・CSV の値が画面と同じこと・合計残高試算表の画面と同じ金額になることを確かめる。
//
// 試算表の見本の帳簿の伝票（どれも確定）:
//   1月: 売上高 500,000、売上値引 20,000、雑収入 10,000、商品仕入高 200,000
//   2月: 地代家賃 60,000（普通預金から）、消耗品費 5,000、仮払金の出し入れ 8,000
//   決算整理: 期首商品棚卸高 30,000、期末商品棚卸高 40,000、貸倒引当金繰入 9,000、貸倒引当金戻入 3,000
// 最後に入力のある月は2月なので、3月〜12月の欄は空。

const NOW = (): Date => new Date('2024-12-12T09:30:00+09:00')
const PAGE_NAME = '年間推移試算表'
const TRIAL_BALANCE_PAGE_NAME = '合計残高試算表'
const LEDGER_PAGE_NAME = '総勘定元帳・補助元帳'
const BALANCE_SHEET = '貸借対照表'
const INCOME_STATEMENT = '損益計算書'
const EXPORT = '書き出し（CSV）'
const MONTHS = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']
const BALANCE_SHEET_HEADINGS = ['勘定科目', '開始残高', ...MONTHS, '決算整理']
const INCOME_STATEMENT_HEADINGS = ['勘定科目', ...MONTHS, '決算整理', '合計']
const HEADINGS = { [BALANCE_SHEET]: BALANCE_SHEET_HEADINGS, [INCOME_STATEMENT]: INCOME_STATEMENT_HEADINGS } as const
const TRIAL_BALANCE_HEADINGS = ['勘定科目', '開始残高', '借方合計', '貸方合計', '終了残高', '比率（%）']
// 見本の列の幅（SuiiBS・Suii の .c）。どれも固定の幅で、合わせて 1562px
const MONTH_WIDTHS = Array<string>(12).fill('100px')
const COLUMN_WIDTHS = {
  [BALANCE_SHEET]: ['150px', '112px', ...MONTH_WIDTHS, '100px'],
  [INCOME_STATEMENT]: ['150px', ...MONTH_WIDTHS, '100px', '112px'],
} as const
const DRAFT_NOTICE = '入力途中の行が1件あります（帳票に入っていません）'
const BLUE_INCOME_NAME = '青色申告控除前所得'
const WHITE_INCOME_NAME = '所得金額'
const NOT_READY = 'この画面はまだありません'

type StatementName = typeof BALANCE_SHEET | typeof INCOME_STATEMENT

type MountOptions = {
  editYear?: (year: YearFile) => YearFile
  saveCsv?: LedgerStorage['saveCsv']
  receiver?: ReturnType<typeof printReceiver>
}

// 試算表の見本の帳簿を開き、メニューからこの画面を出す
async function mountYearlyTrend(options: MountOptions = {}) {
  const { storage: inner, folder } = await setupSampleLedger({
    editYear: () => asClosedYear((options.editYear ?? ((year) => year))(createTrialBalanceYear()), CLOSED_AT),
  })
  const printable = options.receiver === undefined ? inner : withPrintReceiver(inner, options.receiver)
  const storage: LedgerStorage = options.saveCsv === undefined ? printable : { ...printable, saveCsv: options.saveCsv }
  const mounted = await mountApp(storage, NOW)
  await mounted.session.openBook(folder)
  await flushPromises()
  await openPage(mounted.wrapper, PAGE_NAME)
  return { ...mounted, storage, folder }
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
const blanks = (count: number): string[] => Array<string>(count).fill('')

// ---- 切り替え ----

function statementGroup(wrapper: VueWrapper): DOMWrapper<Element> {
  const found = wrapper.get('main').findAll('[role="group"][aria-label="表示する帳票"]')
  if (found.length !== 1) throw new Error(`「表示する帳票」の切り替えが${found.length}個ある（1個のはず）`)
  return found[0]
}

// 選んでいる項目か。ボタンは aria-pressed、リンクは aria-current（見本は表示する帳票をリンクで描いている）
const isPressed = (item: DOMWrapper<Element>): boolean => item.attributes('aria-pressed') === 'true' || ['page', 'true'].includes(item.attributes('aria-current') ?? '')

function pressedStatements(wrapper: VueWrapper): string[] {
  return statementGroup(wrapper).findAll('button, a').filter(isPressed).map(textOf)
}

async function showStatement(wrapper: VueWrapper, name: StatementName): Promise<void> {
  await click(clickableByName(statementGroup(wrapper), name))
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

function requiredHeaderRow(wrapper: VueWrapper, headings: readonly string[]): Element {
  const header = headerRowOf(wrapper, headings)
  if (header === null) throw new Error(`見出しが「${headings.join('・')}」の表が無い`)
  return header
}

// 見出しの行のあとに並ぶ、表の行（上から順）
function tableRows(wrapper: VueWrapper, headings: readonly string[]): Element[] {
  const rows: Element[] = []
  for (let row = tableBodyOfHeading(requiredHeaderRow(wrapper, headings)).firstElementChild; row !== null; row = row.nextElementSibling) rows.push(row)
  return rows
}

// いま出ている年間推移試算表の表（貸借対照表か損益計算書）の見出し
function shownHeadings(wrapper: VueWrapper): readonly string[] {
  const shown = [BALANCE_SHEET_HEADINGS, INCOME_STATEMENT_HEADINGS].filter((headings) => headerRowOf(wrapper, headings) !== null)
  if (shown.length !== 1) throw new Error(`年間推移試算表の表が${shown.length}個ある（1個のはず）`)
  return shown[0]
}

const trendRows = (wrapper: VueWrapper): Element[] => tableRows(wrapper, shownHeadings(wrapper))

// 行の欄の文字。見出しの行を1つの欄で描いても、空の欄を並べても同じになるよう、列の数まで空で埋める
function trendTable(wrapper: VueWrapper): string[][] {
  const headings = shownHeadings(wrapper)
  return tableRows(wrapper, headings).map((row) => {
    const cells = cellTexts(row)
    return [...cells, ...blanks(headings.length - cells.length)]
  })
}

// 1列目がその名前の行。1つでなければ失敗させる
function rowNamed(wrapper: VueWrapper, name: string): Element {
  const found = trendRows(wrapper).filter((row) => cellTexts(row)[0] === compact(name))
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
  const found = trendRows(wrapper).filter((row) => row === active || row.contains(active) || active.contains(row))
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

// ---- 列の固定 ----

// 画面のファイルの中身。まだ無ければ入らない（読むときに失敗させる）
const PAGE_PATH = '../../src/pages/YearlyTrendPage.vue'
const SOURCES = import.meta.glob<string>(['../../src/pages/YearlyTrendPage.vue'], { query: '?raw', import: 'default', eager: true })

function pageSource(): string {
  const source = SOURCES[PAGE_PATH]
  if (source === undefined) throw new Error(`${PAGE_PATH} が無い`)
  return source
}

const scopeNamesOf = (element: Element): string[] => Array.from(element.attributes, (attribute) => attribute.name).filter((name) => name.startsWith('data-v-'))

// 画面の <style> を、表と行に付いている scope の属性（data-v-…）で組み立て、文書に入れる。
// Vitest は .vue の CSS を読み込まないので、happy-dom の getComputedStyle で規則を見るために、ここで入れる（usage-page.test.ts と同じ）。
// 表の部品（BookTable）と画面とで scope の属性が違うので、付いている属性ごとに組み立てる（合わない属性の規則は、どの要素にも当たらない）
async function applyPageStyles(elements: readonly Element[]): Promise<HTMLStyleElement> {
  const scopeNames = [...new Set(elements.flatMap(scopeNamesOf))]
  if (scopeNames.length === 0) throw new Error('表と行に scope の属性がない')
  const { descriptor } = parse(pageSource())
  const style = document.createElement('style')
  style.textContent = scopeNames
    .flatMap((id) => descriptor.styles.map((item) => compileStyle({ source: item.content, filename: 'YearlyTrendPage.vue', id, scoped: item.scoped }).code))
    .join('\n')
  document.head.appendChild(style)
  await flushPromises()
  return style
}

// 表のカード（BookTable のいちばん外側。横のスクロールはこの中で起きる）
function bookOf(header: Element): HTMLElement {
  const book = header.closest('.card.book')
  if (!(book instanceof HTMLElement)) throw new Error('表が、帳簿の表のカード（.card.book）の中に無い')
  return book
}

// ---- テスト ----

describe('メニューから開く', () => {
  it('帳票の「年間推移試算表」を押すと、この画面が出て、初めは貸借対照表', async () => {
    const { wrapper } = await mountYearlyTrend()

    expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    expect(mainText(wrapper)).not.toContain(NOT_READY)
    expect(pressedStatements(wrapper)).toEqual([BALANCE_SHEET])
    expect(headerRowOf(wrapper, BALANCE_SHEET_HEADINGS)).not.toBeNull()
  })
})

describe('表の切り替え', () => {
  it('損益計算書にすると、列が 勘定科目・1月〜12月・決算整理・合計 になり、貸借対照表に戻すと 勘定科目・開始残高・1月〜12月・決算整理 に戻る', async () => {
    const { wrapper } = await mountYearlyTrend()

    await showStatement(wrapper, INCOME_STATEMENT)

    expect(pressedStatements(wrapper)).toEqual([INCOME_STATEMENT])
    expect(headerRowOf(wrapper, INCOME_STATEMENT_HEADINGS)).not.toBeNull()
    expect(headerRowOf(wrapper, BALANCE_SHEET_HEADINGS)).toBeNull()
    const names = trendTable(wrapper).map((cells) => cells[0])
    expect(names).toContain('売上高')
    expect(names).not.toContain('資産の部合計')

    await showStatement(wrapper, BALANCE_SHEET)

    expect(pressedStatements(wrapper)).toEqual([BALANCE_SHEET])
    expect(headerRowOf(wrapper, BALANCE_SHEET_HEADINGS)).not.toBeNull()
    expect(headerRowOf(wrapper, INCOME_STATEMENT_HEADINGS)).toBeNull()
    expect(trendTable(wrapper).map((cells) => cells[0])).toContain('資産の部合計')
  })
})

describe('貸借対照表の金額', () => {
  it('左に開始残高、各月はその月の終わりの残高、右に決算整理後の残高。まだ入力のない月（3月〜12月）は空欄', async () => {
    const { wrapper } = await mountYearlyTrend()

    expect(rowCells(wrapper, '現金')).toEqual(['現金', '0', '290,000', '285,000', ...blanks(10), '285,000'])
    expect(rowCells(wrapper, '普通預金')).toEqual(['普通預金', '1,250,000', '1,250,000', '1,190,000', ...blanks(10), '1,190,000'])
    // 決算整理の列は、決算整理の増減（10,000）ではなく、決算整理後の残高
    expect(rowCells(wrapper, '商品')).toEqual(['商品', '30,000', '30,000', '30,000', ...blanks(10), '40,000'])
    expect(rowCells(wrapper, '資産の部合計')).toEqual(['資産の部合計', '1,472,000', '1,762,000', '1,697,000', ...blanks(10), '1,701,000'])
  })
})

describe('損益計算書の金額', () => {
  it('各月はその月の増減、続けて決算整理の増減と1年の合計。まだ入力のない月（3月〜12月）は空欄', async () => {
    const { wrapper } = await mountYearlyTrend()

    await showStatement(wrapper, INCOME_STATEMENT)

    // 2月の売上高は、1月からの累計（500,000）ではなく、2月の増減（0）
    expect(rowCells(wrapper, '売上高')).toEqual(['売上高', '500,000', '0', ...blanks(10), '0', '500,000'])
    expect(rowCells(wrapper, '地代家賃')).toEqual(['地代家賃', '0', '60,000', ...blanks(10), '0', '60,000'])
    expect(rowCells(wrapper, '貸倒引当金繰入')).toEqual(['貸倒引当金繰入', '0', '0', ...blanks(10), '9,000', '9,000'])
    expect(rowCells(wrapper, BLUE_INCOME_NAME)).toEqual([BLUE_INCOME_NAME, '290,000', '-65,000', ...blanks(10), '4,000', '229,000'])
  })

  it('見出しの行は、金額の欄が空', async () => {
    const { wrapper } = await mountYearlyTrend()

    await showStatement(wrapper, INCOME_STATEMENT)

    expect(trendTable(wrapper)).toContainEqual(['収入金額', ...blanks(14)])
  })
})

describe('合計残高試算表の画面と同じ金額', () => {
  // 合計残高試算表の画面（初めの状態: 全期間・取引のない勘定科目を隠す）の、勘定科目ごとの表の行
  async function trialBalanceTable(wrapper: VueWrapper, statement: StatementName): Promise<string[][]> {
    await openPage(wrapper, TRIAL_BALANCE_PAGE_NAME)
    await showStatement(wrapper, statement)
    return tableRows(wrapper, TRIAL_BALANCE_HEADINGS).map(cellTexts)
  }

  it('貸借対照表は、行の並びと、全部の行の開始残高・決算整理（期末の残高）が、合計残高試算表の開始残高・終了残高と同じ', async () => {
    const { wrapper } = await mountYearlyTrend()
    const expected = (await trialBalanceTable(wrapper, BALANCE_SHEET)).map((cells) => [cells[0], cells[1], cells[4]])

    await openPage(wrapper, PAGE_NAME)
    await showStatement(wrapper, BALANCE_SHEET)

    expect(trendTable(wrapper).map((cells) => [cells[0], cells[1], cells[14]])).toEqual(expected)
  })

  it('損益計算書は、行の並びと、全部の行の合計（1年の合計）が、合計残高試算表の終了残高と同じ', async () => {
    const { wrapper } = await mountYearlyTrend()
    const expected = (await trialBalanceTable(wrapper, INCOME_STATEMENT)).map((cells) => [cells[0], cells[4]])

    await openPage(wrapper, PAGE_NAME)
    await showStatement(wrapper, INCOME_STATEMENT)

    expect(trendTable(wrapper).map((cells) => [cells[0], cells[14]])).toEqual(expected)
  })
})

describe('勘定科目の列の固定と横のスクロール', () => {
  it.each([BALANCE_SHEET, INCOME_STATEMENT] as const)('%s の紫の行に共通の罫線を使い、損益計算書の見出しの行は分ける', async (statement) => {
    const { wrapper } = await mountYearlyTrend()
    await showStatement(wrapper, statement)
    const book = bookOf(requiredHeaderRow(wrapper, HEADINGS[statement]))
    expect(book.classList.contains('report-table')).toBe(true)
    const rows = trendRows(wrapper)
    const results = rows.filter((row) => row.matches('.strong-row.report-highlight'))
    expect(results.map((row) => cellTexts(row)[0])).toContain(statement === BALANCE_SHEET ? '資産の部合計' : '差引金額')
    expect(results.at(-1)).toBe(rows.at(-1))
    const headings = rows.filter((row) => row.classList.contains('report-heading'))
    if (statement === INCOME_STATEMENT) {
      expect(headings.map((row) => cellTexts(row)[0])).toContain('経費')
      expect(headings.every((row) => !row.classList.contains('report-highlight'))).toBe(true)
    } else {
      expect(headings).toEqual([])
    }
  })

  it.each([BALANCE_SHEET, INCOME_STATEMENT] as const)('%s の表は、帳簿の表のカードの中にあり、列の幅が見本どおりの固定の幅（カードより広ければ、カードの中を横にスクロールする）', async (statement) => {
    const { wrapper } = await mountYearlyTrend()
    await showStatement(wrapper, statement)

    const book = bookOf(requiredHeaderRow(wrapper, HEADINGS[statement]))

    expect(book.style.getPropertyValue('--book-columns').trim().split(/\s+/)).toEqual(COLUMN_WIDTHS[statement])
  })

  it.each([BALANCE_SHEET, INCOME_STATEMENT] as const)('%s の表は、見出しの行を含む全部の行で、勘定科目の欄だけを左に固定する（position: sticky、left: 0）', async (statement) => {
    const { wrapper } = await mountYearlyTrend()
    await showStatement(wrapper, statement)
    const header = requiredHeaderRow(wrapper, HEADINGS[statement])
    const rows = [header, ...trendRows(wrapper)]
    const style = await applyPageStyles([bookOf(header), ...rows])

    for (const row of rows) {
      const name = getComputedStyle(row.children[0])
      expect([name.position, name.left], `「${cellTexts(row)[0]}」の行の勘定科目の欄`).toEqual(['sticky', '0px'])
      if (row.children.length > 1) expect(getComputedStyle(row.children[1]).position, `「${cellTexts(row)[0]}」の行の2列目`).not.toBe('sticky')
    }
    style.remove()
  })

  it('金額の欄は、省略しない欄（.n）で、勘定科目の欄は違う', async () => {
    const { wrapper } = await mountYearlyTrend()

    const cells = Array.from(rowNamed(wrapper, '普通預金').children)

    expect(cells.map((cell) => cell.classList.contains('n'))).toEqual([false, ...Array<boolean>(14).fill(true)])
  })
})

describe('総勘定元帳へ移る', () => {
  it('勘定科目の行をクリックすると、その勘定科目の総勘定元帳を、全期間で開く（元帳で別の期間を選んであっても）', async () => {
    const { wrapper } = await mountYearlyTrend()
    await openPage(wrapper, LEDGER_PAGE_NAME)
    await choosePeriod(wrapper, '2月')
    await openPage(wrapper, PAGE_NAME)
    await showStatement(wrapper, INCOME_STATEMENT)

    await clickRow(rowNamed(wrapper, '売上高'))

    expect(pageTitle(wrapper)).toBe(LEDGER_PAGE_NAME)
    expect(shownLedger(wrapper)).toEqual({ accountName: '売上高', ending: '500,000' })
    expect(periodText(wrapper)).toBe('期間：全期間')
  })

  it('↓ ↑ で行を選び、return を押すと、選んだ勘定科目の総勘定元帳を、全期間で開く', async () => {
    const { wrapper } = await mountYearlyTrend()
    await showStatement(wrapper, INCOME_STATEMENT)
    focusTargetOf(rowNamed(wrapper, '売上高')).focus()

    await pressKey('ArrowDown')
    expect(focusedRowName(wrapper)).toBe('売上値引')
    await pressKey('ArrowDown')
    expect(focusedRowName(wrapper)).toBe('雑収入')
    await pressKey('ArrowDown')
    expect(focusedRowName(wrapper)).toBe('期首商品棚卸高')
    await pressKey('ArrowUp')
    expect(focusedRowName(wrapper)).toBe('雑収入')
    await pressKey('ArrowUp')
    expect(focusedRowName(wrapper)).toBe('売上値引')
    // 移るのは return を押したときだけ
    expect(pageTitle(wrapper)).toBe(PAGE_NAME)

    await pressKey('Enter')

    expect(pageTitle(wrapper)).toBe(LEDGER_PAGE_NAME)
    expect(shownLedger(wrapper)).toEqual({ accountName: '売上値引', ending: '20,000' })
    expect(periodText(wrapper)).toBe('期間：全期間')
  })

  it('最初と最後の勘定科目では、選んだ行を変えずに表の端までスクロールする', async () => {
    const { wrapper } = await mountYearlyTrend()
    await showStatement(wrapper, INCOME_STATEMENT)
    const main = wrapper.get('main').element
    const height = vi.spyOn(main, 'scrollHeight', 'get').mockReturnValue(2400)
    const scroll = vi.spyOn(main, 'scrollTo')
    try {
      focusTargetOf(rowNamed(wrapper, '売上高')).focus()
      await pressKey('ArrowUp')
      expect(focusedRowName(wrapper)).toBe('売上高')
      expect(scroll).toHaveBeenLastCalledWith({ top: 0 })

      focusTargetOf(rowNamed(wrapper, '貸倒引当金繰入')).focus()
      await pressKey('ArrowDown')
      expect(focusedRowName(wrapper)).toBe('貸倒引当金繰入')
      expect(scroll).toHaveBeenLastCalledWith({ top: 2400 })
    } finally {
      height.mockRestore()
      scroll.mockRestore()
    }
  })

  it('左のメニューのボタンで開いた直後（フォーカスはメニューのボタン）から、↓ で先頭の行を選び、return で元帳を開く', async () => {
    const { wrapper } = await mountYearlyTrend()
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

  it('ヘッダーの「戻る」で戻ると、表示する帳票は移る前のまま', async () => {
    const { wrapper } = await mountYearlyTrend()
    await showStatement(wrapper, INCOME_STATEMENT)
    await clickRow(rowNamed(wrapper, '地代家賃'))
    expect(pageTitle(wrapper)).toBe(LEDGER_PAGE_NAME)

    await goBack(wrapper)

    expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    expect(pressedStatements(wrapper)).toEqual([INCOME_STATEMENT])
    expect(headerRowOf(wrapper, INCOME_STATEMENT_HEADINGS)).not.toBeNull()
  })
})

describe('見出し・合計・計算の行では何もしない', () => {
  it.each([
    [INCOME_STATEMENT, '収入金額'],
    [INCOME_STATEMENT, '収入金額合計'],
    [INCOME_STATEMENT, '売上総損益'],
    [INCOME_STATEMENT, BLUE_INCOME_NAME],
    [BALANCE_SHEET, '現預金合計'],
    [BALANCE_SHEET, '資産の部合計'],
    [BALANCE_SHEET, BLUE_INCOME_NAME],
  ] as const)('%s の「%s」の行は、クリックしても画面が変わらず、キー選択の対象にもならない', async (statement, name) => {
    const { wrapper, session } = await mountYearlyTrend()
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
})

describe('白色申告の年度', () => {
  const white = (year: YearFile): YearFile => ({ ...year, filing: 'white' })

  it('損益計算書の最後の行は「所得金額」', async () => {
    const { wrapper } = await mountYearlyTrend({ editYear: white })

    await showStatement(wrapper, INCOME_STATEMENT)

    const rows = trendTable(wrapper)
    expect(rows.at(-1)).toEqual([WHITE_INCOME_NAME, '290,000', '-65,000', ...blanks(10), '4,000', '229,000'])
    expect(rows.map((cells) => cells[0]).filter((name) => name === BLUE_INCOME_NAME)).toEqual([])
  })

  it('貸借対照表の行も「所得金額」', async () => {
    const { wrapper } = await mountYearlyTrend({ editYear: white })

    const names = trendTable(wrapper).map((cells) => cells[0])
    expect(names.filter((name) => name === WHITE_INCOME_NAME)).toEqual([WHITE_INCOME_NAME])
    expect(names.filter((name) => name === BLUE_INCOME_NAME)).toEqual([])
  })
})

describe('入力途中の伝票', () => {
  // 3月10日の入力途中の伝票（普通預金 / 売上高 7,000、未払金 / 現金 900）
  const withDraft = (year: YearFile): YearFile => withLastVoucherNo({ ...year, vouchers: [...year.vouchers, createDraftVoucher('v_pdraftaaaaaa', 99, '2024-03-10', false)] })

  it('金額に入れず、その月（3月）も空欄のままで、ほかの帳票と同じ知らせを出す', async () => {
    const { wrapper } = await mountYearlyTrend({ editYear: withDraft })

    expect(mainText(wrapper)).toContain(compact(DRAFT_NOTICE))
    expect(hasClickable(wrapper.get('main'), '行を見る')).toBe(true)
    expect(rowCells(wrapper, '現金')).toEqual(['現金', '0', '290,000', '285,000', ...blanks(10), '285,000'])

    await showStatement(wrapper, INCOME_STATEMENT)

    expect(rowCells(wrapper, '売上高')).toEqual(['売上高', '500,000', '0', ...blanks(10), '0', '500,000'])
  })

  it('入力途中の伝票が無ければ、知らせを出さない', async () => {
    const { wrapper } = await mountYearlyTrend()

    expect(mainText(wrapper)).not.toContain('入力途中の行が')
  })
})

describe('書き出し（CSV）', () => {
  it('ボタンを押すと、見ている貸借対照表を、画面と同じ行・値で、決めた名前と列で書き出す', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountYearlyTrend({ saveCsv: receiver.saveCsv })

    await exportCsv(wrapper)

    expect(receiver.calls.map((call) => call.name)).toEqual([`${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_年間推移試算表_貸借対照表.csv`])
    const [header, ...rows] = parseCsv(receiver.calls[0].text)
    expect(header).toEqual(BALANCE_SHEET_HEADINGS)
    expect(rows.map(compactCells)).toEqual(trendTable(wrapper).map(withoutCommas))
  })

  it('損益計算書も、画面と同じ行・値で書き出す。見出しの行も入れ、金額の欄は空', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountYearlyTrend({ saveCsv: receiver.saveCsv })
    await showStatement(wrapper, INCOME_STATEMENT)

    await exportCsv(wrapper)

    expect(receiver.calls.map((call) => call.name)).toEqual([`${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_年間推移試算表_損益計算書.csv`])
    const [header, ...rows] = parseCsv(receiver.calls[0].text)
    expect(header).toEqual(INCOME_STATEMENT_HEADINGS)
    expect(rows.map(compactCells)).toEqual(trendTable(wrapper).map(withoutCommas))
    expect(rows.map(compactCells)).toContainEqual(['収入金額', ...blanks(14)])
  })

  it('一覧を出さず、押すたびに1回書き出す', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountYearlyTrend({ saveCsv: receiver.saveCsv })

    await exportCsv(wrapper)
    await exportCsv(wrapper)

    expect(receiver.calls).toHaveLength(2)
    expect(wrapper.get('main').findAll('[role="menu"]')).toHaveLength(0)
  })
})

describe('帳簿の開き直し', () => {
  it('同じ帳簿を開き直すと、表示する帳票を貸借対照表に戻す', async () => {
    const { wrapper, session, folder } = await mountYearlyTrend()
    await showStatement(wrapper, INCOME_STATEMENT)

    await session.openBook(folder)
    await flushPromises()
    await openPage(wrapper, PAGE_NAME)

    expect(pressedStatements(wrapper)).toEqual([BALANCE_SHEET])
    expect(headerRowOf(wrapper, BALANCE_SHEET_HEADINGS)).not.toBeNull()
  })
})

describe('帳簿を変えない', () => {
  it('表を切り替え、書き出し、行を選んでも、帳簿のファイルと伝票と履歴は変わらない', async () => {
    const receiver = csvReceiver()
    const { wrapper, store, storage, folder } = await mountYearlyTrend({ saveCsv: receiver.saveCsv })
    if (store.year.value === null) throw new Error('帳簿を開いていない')
    const before = JSON.parse(JSON.stringify({ vouchers: store.year.value.vouchers, history: store.year.value.history })) as Pick<YearFile, 'vouchers' | 'history'>
    const fileBefore = await storage.readText(folder, `${SAMPLE_YEAR}.json`)

    await exportCsv(wrapper)
    await showStatement(wrapper, INCOME_STATEMENT)
    await exportCsv(wrapper)
    focusTargetOf(rowNamed(wrapper, '売上高')).focus()
    await pressKey('ArrowDown')

    expect(receiver.calls).toHaveLength(2)
    expect(store.year.value?.vouchers).toEqual(before.vouchers)
    expect(store.year.value?.history).toEqual(before.history)
    expect(await storage.readText(folder, `${SAMPLE_YEAR}.json`)).toBe(fileBefore)
  })
})

describe('年間推移試算表の印刷・PDF', () => {
  function paperContents(sheet: Element) {
    const header = sheet.querySelector('.table-head')
    if (header === null) throw new Error('紙に列の見出しが無い')
    return {
      title: compact(sheet.querySelector('.report')?.textContent ?? ''),
      headings: cellTexts(header),
      rows: Array.from(sheet.querySelectorAll('[data-print-body] [data-print-row]'), cellTexts),
    }
  }

  function outputPages(wrapper: VueWrapper) {
    return Array.from(wrapper.get('[data-print-pages]').element.children, paperContents)
  }

  it('表示中の損益計算書を横で開き、縦では同じ行の月を先に送り、両方を選ぶと貸借対照表から出す', async () => {
    const receiver = printReceiver()
    const { wrapper } = await mountYearlyTrend({
      receiver,
      editYear: (year) => {
        const line = year.vouchers[0].lines[0]
        if (line.debit === null || line.credit === null) throw new Error('見本の売上伝票に借方・貸方が無い')
        line.debit.amount = 12_345_678
        line.credit.amount = 12_345_678
        return year
      },
    })
    const screenCash = cellTexts(rowNamed(wrapper, '現金'))
    expect(screenCash[2]).toBe('12,135,678')
    await showStatement(wrapper, INCOME_STATEMENT)
    const screenSales = cellTexts(rowNamed(wrapper, '売上高'))
    expect(screenSales[1]).toBe('12,345,678')

    let rowHeight = 0
    const rects = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const height = this.hasAttribute('data-print-body') ? 100 : this.hasAttribute('data-print-row') ? rowHeight : 0
      const width = this.closest('.landscape') === null ? 700 : 1032
      return new DOMRect(0, 0, width, height)
    })
    try {
      await openPrint(wrapper, '印刷・PDF')

      expect(printHeading(wrapper)).toBe(compact('印刷・PDF 年間推移試算表'))
      expect(selectedText(selectByLabel(wrapper, '用紙'))).toBe(compact(PAPER_LANDSCAPE))
      expect(selectedText(selectByLabel(wrapper, '出すもの'))).toBe(INCOME_STATEMENT)
      const landscape = outputPages(wrapper)
      expect(landscape).toHaveLength(1)
      expect(landscape[0].headings).toEqual(INCOME_STATEMENT_HEADINGS)
      expect(landscape[0].rows.find(([name]) => name === '売上高')).toEqual(screenSales)

      rowHeight = 30
      await chooseOption(wrapper, '用紙', PAPER_PORTRAIT)

      const portrait = outputPages(wrapper)
      expect(portrait.length).toBeGreaterThan(2)
      const rowsSeen: string[] = []
      let headingsSeen: string[] = []
      let currentRows: string[] = []
      for (const page of portrait) {
        expect(page.title).toBe('年間推移試算表（損益計算書）')
        const [account, ...headings] = page.headings
        expect(account).toBe('勘定科目')
        expect(headings.length).toBeLessThan(INCOME_STATEMENT_HEADINGS.length - 1)
        const names = page.rows.map(([name]) => name)
        if (headingsSeen.length === 0) currentRows = names
        expect(names).toEqual(currentRows)
        headingsSeen.push(...headings)

        const sales = page.rows.find(([name]) => name === '売上高')
        if (sales !== undefined) {
          expect(sales.slice(1)).toEqual(headings.map((heading) => screenSales[INCOME_STATEMENT_HEADINGS.indexOf(heading)]))
        }

        if (headingsSeen.includes('合計')) {
          expect(headingsSeen).toEqual(INCOME_STATEMENT_HEADINGS.slice(1))
          rowsSeen.push(...currentRows)
          headingsSeen = []
        }
      }
      expect(headingsSeen).toEqual([])
      expect(rowsSeen).toEqual(landscape[0].rows.map(([name]) => name))

      await chooseOption(wrapper, '出すもの', '両方')

      const both = outputPages(wrapper)
      const firstIncomePage = both.findIndex((page) => page.title === '年間推移試算表（損益計算書）')
      expect(firstIncomePage).toBeGreaterThan(0)
      expect(both.slice(0, firstIncomePage).map((page) => page.title)).toEqual(
        Array<string>(firstIncomePage).fill('年間推移試算表（貸借対照表）'),
      )
      expect(both.slice(firstIncomePage)).toEqual(portrait)

      for (const [index, page] of both.entries()) {
        if (index > 0) await click(clickableByName(wrapper, '次のページ'))
        const preview = paperPreview(wrapper)
        expect(paperContents(preview.element)).toEqual(page)
        expect(textOf(preview)).toMatch(new RegExp(`${index + 1}/${both.length}$`))
      }
      await savePdf(wrapper)
      expect(receiver.pdfCalls).toEqual([{ name: `${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_年間推移試算表.pdf`, orientation: 'portrait' }])
      await printPaper(wrapper)
      expect(receiver.printCalls).toEqual([{ orientation: 'portrait' }])

      rowHeight = 0
      await chooseOption(wrapper, '用紙', PAPER_LANDSCAPE)
      const landscapeBoth = outputPages(wrapper)
      expect(landscapeBoth.map((page) => page.headings)).toEqual([BALANCE_SHEET_HEADINGS, INCOME_STATEMENT_HEADINGS])
      expect(landscapeBoth[0].rows.find(([name]) => name === '現金')).toEqual(screenCash)
      expect(landscapeBoth[1]).toEqual(landscape[0])
    } finally {
      rects.mockRestore()
    }
  })
})
