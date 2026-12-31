// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import type { Voucher, VoucherEntry, YearFile } from '@core/model'
import type { LedgerStorage } from '../../src/storage/types'
import { withLastVoucherNo } from '../fixtures/lastVoucherNo'
import { ACCOUNT, SAMPLE_OFFICE_NAME, SAMPLE_YEAR, SUB_ACCOUNT } from '../fixtures/sampleBook'
import { closedUnlessEditable } from '../fixtures/closedYear'
import { fieldIn, rowContaining, tableRows } from './cashbookInput'
import { click, clickableByName, compact, hasClickable, mountApp, selectedTabName, textOf, tableBodyOfHeading, tableOfHeading } from './mountApp'
import { setupSampleLedger } from './transferLedger'
import { paperText, printHeading, selectByLabel, selectedText } from './printPage'
import { chooseMonthRange, choosePeriod, elementsWithText, filledLines, openPage, periodText, selectTab } from './transferPage'

enableAutoUnmount(afterEach)

// 総勘定元帳の画面（Issue 旧#12、order「作るもの」「人が決めたこと」「確認」、要件定義.md 5.6、docs/design/Motocho.dc.html）。
// CSV の対象の選び方・「すべての勘定科目」に入れる勘定科目・勘定科目が無いときの見た目・「決算整理合計」は、
// 人が決めたこと（質問 5f564fc5 の回答1〜4）。
// 本物の store と画面で、見本の帳簿（tests/fixtures/sampleBook.ts。2024年。今日は 2024-12-12）を開く。
// 一覧に出す勘定科目・CSV の行の作り方は core（tests/ledger-general-ledger.test.ts）で確かめ、ここでは画面とつながって動くことを確かめる。
//
// 見本の帳簿の確定した伝票:
//   no1 出納帳 1/20 通信費/電話 ← 普通預金/A銀行 5,500「1月分」
//   no2 振替 2/29 地代家賃 70,000・消耗品費 3,300 ← 普通預金/A銀行 70,000・現金 3,300
//   no4 カードの利用 3/5 / no5 カードの引き落とし 4/30 未払金/Aカード ← 普通預金/A銀行 1,320
//   no6 取り込み 5/10 普通預金/B銀行 ← 売上高 110,000 / no7 按分（決算整理）12/31 事業主貸 ← 地代家賃 49,000
//   no8 減価償却（決算整理）12/31
// 入力途中の伝票: no3 振替 6/1「入力途中の見本」（貸方が現金）
// 開始残高: 普通預金 1,250,000（A銀行 800,000・B銀行 450,000）、工具器具備品 195,000、元入金 1,445,000

const NOW = (): Date => new Date('2024-12-12T09:30:00+09:00')
const PAGE_NAME = '総勘定元帳・補助元帳'
const EXPORT = '書き出し（CSV）'
const EXPORT_SHOWN = '表示中の勘定科目'
const EXPORT_ALL = 'すべての勘定科目'
const PRINT = '印刷・PDF'
const EXPORT_FAILED = '書き出せませんでした'
const HEADINGS = ['番号', '日付', '相手科目', '補助科目', '摘要', '借方', '貸方', '残高']
const CSV_HEADER = ['勘定科目', '番号', '日付', '決算整理', '相手科目', '補助科目', '摘要', '借方', '貸方', '残高']

// 左の一覧の初めの状態（仕訳か開始残高のある勘定科目を、勘定科目の一覧の順に。右は仕訳の件数）。
// 元入金は開始残高だけ。水道光熱費など、仕訳も開始残高も無い勘定科目は出ない
const NORMAL_LIST = [
  '現金1',
  '普通預金4',
  '事業主貸1',
  '工具器具備品1',
  '未払金2',
  '元入金0',
  '売上高1',
  '通信費2',
  '消耗品費1',
  '減価償却費1',
  '地代家賃2',
]
const NORMAL_ACCOUNT_NAMES = NORMAL_LIST.map((item) => item.replace(/\d+$/, ''))

// 普通預金の全期間の元帳。合計の行の、0 の金額は「0」と書く（画面で 0 を「0」と出すか空にするかは決めないので、比べる前にそろえる）
const DEPOSIT_ROWS = [
  ['', '期首', '', '', '前期繰越', '', '', '1,250,000'],
  ['1', '1/20', '通信費', 'A銀行', '1月分', '', '5,500', '1,244,500'],
  ['', '', '', '', '1月合計', '0', '5,500', ''],
  ['2', '2/29', '諸口', 'A銀行', '家賃', '', '70,000', '1,174,500'],
  ['', '', '', '', '2月合計', '0', '70,000', ''],
  ['5', '4/30', '未払金', 'A銀行', 'Aカード', '', '1,320', '1,173,180'],
  ['', '', '', '', '4月合計', '0', '1,320', ''],
  ['6', '5/10', '売上高', 'B銀行', '見本商店', '110,000', '', '1,283,180'],
  ['', '', '', '', '5月合計', '110,000', '0', ''],
  ['', '', '', '', '合計', '110,000', '76,820', ''],
]
const DEPOSIT_ENDING = '1,283,180'

// 地代家賃の全期間の元帳。決算整理の no7 は、12月とは別の「決算整理合計」にまとめる
const RENT_ROWS = [
  ['', '期首', '', '', '前期繰越', '', '', '0'],
  ['2', '2/29', '諸口', '', '家賃', '70,000', '', '70,000'],
  ['', '', '', '', '2月合計', '70,000', '0', ''],
  ['7', '12/31決算整理', '事業主貸', '', '家賃の家事分', '', '49,000', '21,000'],
  ['', '', '', '', '決算整理合計', '0', '49,000', ''],
  ['', '', '', '', '合計', '70,000', '49,000', ''],
]

// 振替伝票の画面で、no2 の伝票の1行目に見える値
const RENT_LINE = ['地代家賃', '', '70000', '普通預金', 'A銀行', '70000', '家賃']

type ConfirmedLine = Extract<Voucher, { draft: false }>['lines'][number]

const plain = (accountId: string, accountName: string, amount: number): VoucherEntry => ({
  accountId,
  accountName,
  subAccountId: null,
  subAccountName: null,
  amount,
})
const deposit = (subAccountId: string, subAccountName: string, amount: number): VoucherEntry => ({
  accountId: ACCOUNT.ordinaryDeposit,
  accountName: '普通預金',
  subAccountId,
  subAccountName,
  amount,
})

// テストの中だけで足す伝票（no9）
function addedVoucher(date: string, options: { isDraft: boolean }, lines: ConfirmedLine[]): Voucher {
  const at = '2024-12-01T10:00:00+09:00'
  return {
    id: 'v_aaaaaaaaaaa9',
    no: 9,
    date,
    closing: false,
    kind: 'transfer',
    draft: options.isDraft,
    origin: null,
    lines,
    createdAt: at,
    enteredAt: at,
    businessPercent: null,
    updatedAt: at,
  } as Voucher
}

const withVoucher =
  (voucher: Voucher) =>
  (year: YearFile): YearFile =>
    withLastVoucherNo({ ...year, vouchers: [...year.vouchers, voucher] })

// 決算整理でない12月31日の、地代家賃の伝票
const withDecemberRent = withVoucher(
  addedVoucher('2024-12-31', { isDraft: false }, [{ debit: plain(ACCOUNT.rent, '地代家賃', 7000), credit: plain(ACCOUNT.cash, '現金', 7000), text: '架空の12月の家賃' }]),
)

// 普通預金の記入が2つある伝票（A銀行とB銀行から払う）
const withTwoDepositLines = withVoucher(
  addedVoucher('2024-06-15', { isDraft: false }, [
    { debit: plain(ACCOUNT.communication, '通信費', 1000), credit: deposit(SUB_ACCOUNT.bankA, 'A銀行', 1000), text: '架空の通信費' },
    { debit: plain(ACCOUNT.supplies, '消耗品費', 500), credit: deposit(SUB_ACCOUNT.bankB, 'B銀行', 500), text: '架空の消耗品' },
  ]),
)

// 決算整理の、普通預金の記入が2つある伝票（no9）。記入の並びは渡した金額の順
function withClosingDepositLines(amounts: [number, number]) {
  const voucher = { ...addedVoucher('2024-12-31', { isDraft: false }, amounts.map((amount, index) => ({
    debit: deposit(SUB_ACCOUNT.bankA, 'A銀行', amount),
    credit: plain(ACCOUNT.sales, '売上高', amount),
    text: `架空の決算整理${index + 1}`,
  }))), closing: true } as Voucher
  return withVoucher(voucher)
}

// no1（通信費 5,500 ← 普通預金/A銀行）の取引の日付だけを変える
const withFirstVoucherOn =
  (date: string) =>
  (year: YearFile): YearFile => ({ ...year, vouchers: year.vouchers.map((voucher) => (voucher.no === 1 ? { ...voucher, date } : voucher)) })

// 水道光熱費だけを使う、入力途中の伝票（科目と金額はすべて入っている）
const withDraftUtilities = withVoucher(
  addedVoucher('2024-03-15', { isDraft: true }, [{ debit: plain(ACCOUNT.utilities, '水道光熱費', 4000), credit: plain(ACCOUNT.cash, '現金', 4000), text: '架空の電気代' }]),
)

// カンマ・二重引用符を含む摘要と、改行を含む摘要の、普通預金の2行の伝票
const QUOTED_TEXT = '架空, "見本"'
const MULTILINE_TEXT = '1行目\n2行目'
const withSpecialTexts = withVoucher(
  addedVoucher('2024-03-10', { isDraft: false }, [
    { debit: deposit(SUB_ACCOUNT.bankA, 'A銀行', 1000), credit: plain(ACCOUNT.sales, '売上高', 1000), text: QUOTED_TEXT },
    { debit: deposit(SUB_ACCOUNT.bankA, 'A銀行', 500), credit: plain(ACCOUNT.sales, '売上高', 500), text: MULTILINE_TEXT },
  ]),
)

type MountOptions = {
  // 見本の帳簿を、未確定のまま開くか（入力の画面で行を直す・勘定科目を消すテスト用）。渡さなければ、確定済みの年度として開く
  isEditable?: boolean
  editYear?: (year: YearFile) => YearFile
  saveCsv?: LedgerStorage['saveCsv']
}

// 見本の帳簿を開き、メニューからこの画面を出す
async function mountLedger(options: MountOptions = {}) {
  const { storage: inner, folder, store: setup } = await setupSampleLedger({ editYear: (year) => closedUnlessEditable((options.editYear ?? ((current) => current))(year), options.isEditable) })
  const storage: LedgerStorage = options.saveCsv === undefined ? inner : { ...inner, saveCsv: options.saveCsv }
  const mounted = await mountApp(storage, NOW)
  await mounted.session.openBook(folder)
  await flushPromises()
  await openPage(mounted.wrapper, PAGE_NAME)
  return { ...mounted, storage, folder, setup }
}

let scrollIntoView: MockInstance<Element['scrollIntoView']>

beforeEach(() => {
  // 行から出納帳を開いたときに使う（happy-dom には無い）
  scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
})
afterEach(() => {
  scrollIntoView.mockRestore()
})

const pageTitle = (wrapper: VueWrapper): string => textOf(wrapper.get('main').get('h1'))
const mainText = (wrapper: VueWrapper): string => textOf(wrapper.get('main'))

// ---- 左の勘定科目の一覧 ----

// 勘定科目の一覧（見本の aside aria-label="勘定科目"）
function accountPanel(wrapper: VueWrapper) {
  return wrapper.get('main').get('[aria-label="勘定科目"]')
}

// 一覧の勘定科目のボタン（名前と件数）
const accountItems = (wrapper: VueWrapper): DOMWrapper<Element>[] => accountPanel(wrapper).findAll('button')

const accountList = (wrapper: VueWrapper): string[] => accountItems(wrapper).map(textOf)

// 選んでいる勘定科目（aria-current="true"）の文字
function selectedAccounts(wrapper: VueWrapper): string[] {
  return accountItems(wrapper)
    .filter((item) => item.attributes('aria-current') === 'true')
    .map(textOf)
}

function accountItem(wrapper: VueWrapper, name: string): DOMWrapper<Element> {
  const pattern = new RegExp(`^${name}\\d+$`)
  const found = accountItems(wrapper).filter((item) => pattern.test(textOf(item)))
  if (found.length !== 1) throw new Error(`「${name}」の勘定科目のボタンが${found.length}個ある（1個のはず）`)
  return found[0]
}

async function chooseAccount(wrapper: VueWrapper, name: string): Promise<void> {
  await click(accountItem(wrapper, name))
}

// 勘定科目を探す欄（見本の読み上げ名「勘定科目を探す」）
function searchField(wrapper: VueWrapper): DOMWrapper<HTMLInputElement> {
  const found = accountPanel(wrapper)
    .findAll('input')
    .filter((item) => {
      const label = item.attributes('aria-label') ?? document.querySelector(`label[for="${item.attributes('id')}"]`)?.textContent ?? ''
      return compact(label) === '勘定科目を探す'
    })
  if (found.length !== 1) throw new Error(`「勘定科目を探す」の欄が${found.length}個ある（1個のはず）`)
  return found[0] as DOMWrapper<HTMLInputElement>
}

async function search(wrapper: VueWrapper, text: string): Promise<void> {
  await searchField(wrapper).setValue(text)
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

// 元帳の上の、勘定科目の名前と期末残高（見本の「普通預金 補助科目：すべて 期末残高 1,514,000」）
function ledgerHeading(wrapper: VueWrapper): { accountName: string; ending: string } | null {
  const pattern = /^(.+)補助科目：すべて期末残高(-?[\d,]+)$/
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
  return { accountName: matched[1], ending: matched[2] }
}

function shownLedger(wrapper: VueWrapper): { accountName: string; ending: string } {
  const heading = ledgerHeading(wrapper)
  if (heading === null) throw new Error('元帳の見出しが無い')
  return heading
}

const cellTexts = (row: Element): string[] => Array.from(row.children, (cell) => compact(cell.textContent ?? ''))

function headerRows(wrapper: VueWrapper): Element[] {
  return wrapper
    .get('main')
    .findAll('*')
    .map((item) => item.element)
    .filter((element) => element.children.length === HEADINGS.length && cellTexts(element).join('|') === HEADINGS.join('|'))
}

function headerRow(wrapper: VueWrapper): Element {
  const found = headerRows(wrapper)
  if (found.length !== 1) throw new Error(`表の見出しの行が${found.length}個ある（1個のはず）`)
  return found[0]
}

// 表の行（上から順。期首・合計の行も含む）。見出しの行と同じ要素・同じ数の子を持ち、ほかの行を中に持たないもの
function rowElements(wrapper: VueWrapper): Element[] {
  const header = headerRow(wrapper)
  const table = tableBodyOfHeading(header)
  const candidates = Array.from(table.querySelectorAll(header.tagName)).filter(
    (element) => element !== header && element.children.length === header.children.length,
  )
  return candidates.filter((element) => !candidates.some((other) => other !== element && element.contains(other)))
}

// 合計の行（番号が空で、摘要が「〜合計」か「合計」）
const isSummaryRow = (cells: string[]): boolean => cells[0] === '' && cells[1] === '' && cells[4].endsWith('合計')

// 画面の行の文字。合計の行の、空の借方・貸方は「0」にそろえる
function shownRows(wrapper: VueWrapper): string[][] {
  return rowElements(wrapper)
    .map(cellTexts)
    .map((cells) => (isSummaryRow(cells) ? cells.map((cell, index) => ((index === 5 || index === 6) && cell === '' ? '0' : cell)) : cells))
}

// 摘要がその文字の、記入の行
function rowByText(wrapper: VueWrapper, text: string): Element {
  const found = rowElements(wrapper).filter((row) => cellTexts(row)[4] === compact(text) && cellTexts(row)[0] !== '')
  if (found.length !== 1) throw new Error(`摘要が「${text}」の行が${found.length}個ある（1個のはず）`)
  return found[0]
}

// 表の列の幅（BookTable の --book-columns）のうち、日付の列
function dateColumnWidth(wrapper: VueWrapper): string {
  const table = tableOfHeading(headerRow(wrapper))
  const widths = table.style.getPropertyValue('--book-columns').trim().split(/\s+/)
  if (widths.length !== HEADINGS.length) throw new Error(`列の幅が${widths.length}個ある（${HEADINGS.length}個のはず）`)
  return widths[1]
}

const pxOf = (width: string): number => {
  const matched = /^(?:minmax\()?(\d+)px/.exec(width)
  if (matched === null) throw new Error(`列の幅「${width}」を読めない`)
  return Number(matched[1])
}

// ---- 伝票を開く操作 ----

async function clickRow(row: Element): Promise<void> {
  row.children[2].dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
  await flushPromises()
}

// 伝票のまとまり（Tab では止まらない tabindex="-1"）。仕訳日記帳と同じ作り
function voucherGroupOf(row: Element): HTMLElement {
  const group = row.closest('[tabindex="-1"]')
  if (!(group instanceof HTMLElement)) throw new Error('行が、フォーカスできる伝票のまとまりの中に無い')
  return group
}

const openVoucherName = (no: number): string => `${no}番の伝票を開く`

const openVoucherNames = (wrapper: VueWrapper): string[] =>
  wrapper
    .get('main')
    .findAll('[role="button"]')
    .map((item) => item.attributes('aria-label') ?? '')
    .filter((name) => name.endsWith('番の伝票を開く'))

function openVoucherButton(wrapper: VueWrapper, no: number): HTMLElement {
  const found = wrapper
    .get('main')
    .findAll('[role="button"]')
    .filter((item) => item.attributes('aria-label') === openVoucherName(no))
  if (found.length !== 1) throw new Error(`「${openVoucherName(no)}」の操作が${found.length}個ある（1個のはず）`)
  return found[0].element as HTMLElement
}

// Tab で止まる要素（tabindex="0"）のうち、表の中にあるもの
function tabStopsInTable(wrapper: VueWrapper): Element[] {
  const table = tableOfHeading(headerRow(wrapper))
  return Array.from(table.querySelectorAll('[tabindex="0"]'))
}

async function pressKey(target: HTMLElement, key: string): Promise<void> {
  target.focus()
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  await flushPromises()
}

// ---- CSV ----

// 書き出した CSV を受ける保存先の saveCsv。BOM を付ける前の、画面が渡した文字を残す
function csvReceiver(result: () => Promise<'saved' | 'canceled'> = async () => 'saved') {
  const calls: { name: string; text: string }[] = []
  const saveCsv: LedgerStorage['saveCsv'] = async (name, text) => {
    calls.push({ name, text })
    return result()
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

// 「書き出し（CSV）」を押して開く一覧の項目
const exportOption = (wrapper: VueWrapper, name: string): DOMWrapper<Element> => clickableByName(wrapper.get('main'), name)

const isUnavailable = (item: DOMWrapper<Element>): boolean => item.attributes('disabled') !== undefined || item.attributes('aria-disabled') === 'true'

async function openExportList(wrapper: VueWrapper): Promise<void> {
  await click(clickableByName(wrapper.get('main'), EXPORT))
}

// 書き出しの一覧を出す（出ていなければ「書き出し（CSV）」を押す）。選んだあとに一覧が閉じるかは決めていないので、どちらでも動くようにする
async function showExportList(wrapper: VueWrapper): Promise<void> {
  if (!hasClickable(wrapper.get('main'), EXPORT_ALL)) await openExportList(wrapper)
}

async function exportCsv(wrapper: VueWrapper, target: typeof EXPORT_SHOWN | typeof EXPORT_ALL): Promise<void> {
  await showExportList(wrapper)
  await click(exportOption(wrapper, target))
}

// n 回目（0 から）に書き出した CSV の、見出しの行のあとの行
function csvBodyAt(receiver: ReturnType<typeof csvReceiver>, index: number): string[][] {
  const call = receiver.calls[index]
  if (call === undefined) throw new Error(`${index + 1}回目の書き出しが無い`)
  const [header, ...rows] = parseCsv(call.text)
  expect(header).toEqual(CSV_HEADER)
  return rows
}

const amountOf = (text: string): number => (text === '' ? 0 : Number(text.replaceAll(',', '')))

// CSV の日付（YYYY/MM/DD）を、表の日付（M/D）にする
const monthSlashDay = (csvDate: string): string => {
  const [, month, day] = csvDate.split('/')
  return `${Number(month)}/${Number(day)}`
}

// 画面の表と、その勘定科目の CSV の行が、同じ行・同じ並び・同じ値か。
// 期首の行の日付の列（画面は「期首」）は、CSV での形を決めていないので比べない。
// 1つの伝票の2つ目からの記入の行で、画面が番号・日付を空にしているときは、その伝票の最初の行の番号・日付と比べる（CSV は記入の行ごとに入れる）。
function expectCsvMatchesScreen(wrapper: VueWrapper, accountName: string, csvRows: string[][]): void {
  const screen = shownRows(wrapper)
  expect(csvRows).toHaveLength(screen.length)
  let voucherCells = { no: '', date: '' }
  screen.forEach((cells, index) => {
    const csv = csvRows[index]
    const isOpening = cells[1] === '期首'
    const isSummary = isSummaryRow(cells)
    expect(csv[0]).toBe(accountName)
    if (isOpening || isSummary) {
      expect(csv[1]).toBe(cells[0])
    } else {
      if (cells[0] !== '') voucherCells = { no: cells[0], date: cells[1] }
      const date = cells[0] === '' ? voucherCells.date : cells[1]
      // 記入の行: 日付は年付き、決算整理の印は「決算整理」の列
      const isClosing = date.endsWith('決算整理')
      expect(csv[1]).toBe(voucherCells.no)
      expect(monthSlashDay(csv[2])).toBe(isClosing ? date.slice(0, -'決算整理'.length) : date)
      expect(csv[2]).toMatch(new RegExp(`^${SAMPLE_YEAR}/\\d{2}/\\d{2}$`))
      // 「決算整理」の列は、画面の印と同じく、伝票のまとまりの最初の行にだけ入る（2つ目からの記入の行は空）
      expect(csv[3]).toBe(cells[0] !== '' && isClosing ? '決算整理' : '')
    }
    if (isSummary) expect(csv[2]).toBe('')
    expect([csv[4], csv[5], csv[6]]).toEqual([cells[2], cells[3], cells[4]])
    if (isSummary) {
      expect([amountOf(csv[7]), amountOf(csv[8])]).toEqual([amountOf(cells[5]), amountOf(cells[6])])
    } else {
      // 記入と期首の行: 空の欄は空のまま、金額はカンマ無し
      expect([csv[7], csv[8]]).toEqual([cells[5].replaceAll(',', ''), cells[6].replaceAll(',', '')])
    }
    expect(csv[9]).toBe(cells[7].replaceAll(',', ''))
  })
}

// ---- 帳簿の切り替え（切り替える先の帳簿を作る） ----

async function createAnotherBook(mounted: Awaited<ReturnType<typeof mountLedger>>) {
  const created = await mounted.setup.createLedger({ name: '架空の第二事業所', filing: 'blue', year: SAMPLE_YEAR })
  if (!created.ok) throw new Error('帳簿を作れなかった')
  return created.folder
}

// ----

describe('メニューから開く', () => {
  it('帳票の「総勘定元帳・補助元帳」を押すと、この画面が出る', async () => {
    const { wrapper } = await mountLedger()

    expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    expect(mainText(wrapper)).not.toContain('この画面はまだありません')
  })
})

describe('左の勘定科目の一覧', () => {
  it('仕訳か開始残高のある勘定科目を、勘定科目の一覧の順に、仕訳の件数と出し、最初の勘定科目を選んでおく', async () => {
    const { wrapper } = await mountLedger()

    expect(accountList(wrapper)).toEqual(NORMAL_LIST)
    expect(selectedAccounts(wrapper)).toEqual(['現金1'])
    expect(shownLedger(wrapper).accountName).toBe('現金')
  })

  it('入力途中の伝票にだけある勘定科目は出さない', async () => {
    const { wrapper } = await mountLedger({ editYear: withDraftUtilities })

    expect(accountList(wrapper)).toEqual(NORMAL_LIST)
  })

  it('勘定科目を押すと、その勘定科目を選び、右にその元帳を出す', async () => {
    const { wrapper } = await mountLedger()

    await chooseAccount(wrapper, '普通預金')

    expect(selectedAccounts(wrapper)).toEqual(['普通預金4'])
    expect(shownLedger(wrapper)).toEqual({ accountName: '普通預金', ending: DEPOSIT_ENDING })
    expect(shownRows(wrapper)).toEqual(DEPOSIT_ROWS)
  })

  it('↓ で次の勘定科目、↑ で前の勘定科目に切り替え、右の元帳も切り替わる', async () => {
    const { wrapper } = await mountLedger()

    await pressArrow(wrapper, 'ArrowDown')
    expect(selectedAccounts(wrapper)).toEqual(['普通預金4'])
    expect(shownRows(wrapper)).toEqual(DEPOSIT_ROWS)

    await pressArrow(wrapper, 'ArrowDown')
    expect(selectedAccounts(wrapper)).toEqual(['事業主貸1'])
    expect(shownLedger(wrapper).accountName).toBe('事業主貸')

    await pressArrow(wrapper, 'ArrowUp')
    expect(selectedAccounts(wrapper)).toEqual(['普通預金4'])
    expect(shownLedger(wrapper).accountName).toBe('普通預金')
  })

  it('探す欄に入れると、仕訳の無い勘定科目も出て選べ、該当なしでは右の元帳を出さず、消すと初めの一覧に戻る', async () => {
    const { wrapper } = await mountLedger({ editYear: withDraftUtilities })

    await search(wrapper, 'suidou')
    expect(accountList(wrapper)).toEqual(['水道光熱費0'])

    await chooseAccount(wrapper, '水道光熱費')
    expect(selectedAccounts(wrapper)).toEqual(['水道光熱費0'])
    expect(shownLedger(wrapper)).toEqual({ accountName: '水道光熱費', ending: '0' })
    // 入力途中の伝票（架空の電気代）は元帳に入らない
    expect(shownRows(wrapper)).toEqual([
      ['', '期首', '', '', '前期繰越', '', '', '0'],
      ['', '', '', '', '合計', '0', '0', ''],
    ])

    await search(wrapper, '架空の勘定科目')
    expect(accountList(wrapper)).toEqual([])
    expect(ledgerHeading(wrapper)).toBeNull()
    expect(headerRows(wrapper)).toEqual([])

    await search(wrapper, '')
    expect(accountList(wrapper)).toEqual(NORMAL_LIST)
    expect(selectedAccounts(wrapper)).toHaveLength(1)
    expect(headerRows(wrapper)).toHaveLength(1)
  })

  it('探す欄に日本語入力で「つう」と打つと、変換中は一覧をそのまま出し、確定すると KANA が合う通信費に絞り込む', async () => {
    const { wrapper } = await mountLedger()
    // アルファベットで探したときの一覧（通信費の KANA は TSUUSHINHI）
    await search(wrapper, 'tsuu')
    const listByAlphabet = accountList(wrapper)
    expect(listByAlphabet).toEqual([expect.stringMatching(/^通信費\d+$/)])
    await search(wrapper, '')
    expect(accountList(wrapper)).toEqual(NORMAL_LIST)

    // 変換中（確定の前）
    const input = searchField(wrapper).element
    input.dispatchEvent(new Event('compositionstart', { bubbles: true }))
    input.value = 'つう'
    input.dispatchEvent(new InputEvent('input', { bubbles: true, data: 'つう', isComposing: true }))
    await flushPromises()
    expect(accountList(wrapper)).toEqual(NORMAL_LIST)

    // 変換を確定する
    input.dispatchEvent(new Event('compositionend', { bubbles: true }))
    await flushPromises()
    expect(accountList(wrapper)).toEqual(listByAlphabet)
  })

  it('探す欄は「勘定科目を探す」と読み上げる入力の欄', async () => {
    const { wrapper } = await mountLedger()

    expect(searchField(wrapper).element.tagName).toBe('INPUT')
  })
})

describe('元帳の表', () => {
  it('期首（前期繰越）・日付順の記入・月の合計・全体の合計の行を出し、相手科目が2つ以上ある伝票は「諸口」、補助科目はその勘定科目の側', async () => {
    const { wrapper } = await mountLedger()

    await chooseAccount(wrapper, '普通預金')

    expect(shownRows(wrapper)).toEqual(DEPOSIT_ROWS)
  })

  it('決算整理の仕訳は日付の横に「決算整理」の印を付け、12月とは別の「決算整理合計」にまとめる', async () => {
    const { wrapper } = await mountLedger({ editYear: withDecemberRent })

    await chooseAccount(wrapper, '地代家賃')

    expect(shownRows(wrapper)).toEqual([
      RENT_ROWS[0],
      RENT_ROWS[1],
      RENT_ROWS[2],
      ['9', '12/31', '現金', '', '架空の12月の家賃', '7,000', '', '77,000'],
      ['', '', '', '', '12月合計', '7,000', '0', ''],
      ['7', '12/31決算整理', '事業主貸', '', '家賃の家事分', '', '49,000', '28,000'],
      ['', '', '', '', '決算整理合計', '0', '49,000', ''],
      ['', '', '', '', '合計', '77,000', '49,000', ''],
    ])
    expect(shownLedger(wrapper).ending).toBe('28,000')
    const table = wrapper.get('.ledger-table.report-table')
    const totals = table.findAll('.totals.report-highlight')
    expect(totals.map((row) => row.get('.summary-text').text())).toEqual(['2月合計', '12月合計', '決算整理合計', '合計'])
    expect(totals.at(-1)?.element).toBe(table.get('.sticky-table-body').element.lastElementChild)
  })

  it('番号は仕訳日記帳と同じ伝票の番号', async () => {
    const { wrapper } = await mountLedger()

    await chooseAccount(wrapper, '地代家賃')
    expect(shownRows(wrapper)).toEqual(RENT_ROWS)

    await openPage(wrapper, '仕訳日記帳')
    // 仕訳日記帳の、摘要が「家賃の家事分」の行の番号
    const journalRow = rowContainingText(wrapper, '家賃の家事分')
    expect(compact(journalRow.children[0].textContent ?? '')).toBe('7')
  })

  it('印のある仕訳が表に無いときは日付の列を狭くし、期間や勘定科目を変えると、出ている印に合わせて変わる', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '地代家賃')

    const withMark = dateColumnWidth(wrapper)
    expect(pxOf(withMark)).toBeGreaterThan(60)

    await choosePeriod(wrapper, '2月')
    expect(dateColumnWidth(wrapper)).toBe('60px')

    await choosePeriod(wrapper, '決算整理')
    expect(dateColumnWidth(wrapper)).toBe(withMark)

    await choosePeriod(wrapper, '全期間')
    await chooseAccount(wrapper, '普通預金')
    expect(dateColumnWidth(wrapper)).toBe('60px')
  })

  it('表の中に入力の欄が無い（この画面では修正しない）', async () => {
    const { wrapper } = await mountLedger()

    await chooseAccount(wrapper, '普通預金')

    const table = tableOfHeading(headerRow(wrapper))
    expect(table.querySelectorAll('input, textarea, select, [contenteditable]')).toHaveLength(0)
    expect(mainText(wrapper)).not.toContain(compact('この画面でそのまま修正'))
  })
})

// 伝票のまとまりの境目と「決算整理」の印は、画面と CSV で同じ（core の groupGeneralLedgerRows）
describe('決算整理の、記入が2つある伝票', () => {
  it.each<[string, [number, number]]>([
    ['1,000 円・500 円の順', [1000, 500]],
    ['500 円・1,000 円の順', [500, 1000]],
  ])('%s: 印は伝票の最初の記入の行にだけ、画面とCSVで1つずつ付き、2つ目の行の CSV にも番号・日付が入る', async (_name, amounts) => {
    const receiver = csvReceiver()
    const { wrapper } = await mountLedger({ editYear: withClosingDepositLines(amounts), saveCsv: receiver.saveCsv })
    await chooseAccount(wrapper, '普通預金')

    await exportCsv(wrapper, EXPORT_SHOWN)

    const screen = shownRows(wrapper).filter((cells) => cells[4].startsWith('架空の決算整理'))
    expect(screen.map((cells) => [cells[0], cells[1], cells[5]])).toEqual([
      ['9', '12/31決算整理', amounts[0].toLocaleString('en-US')],
      ['', '', amounts[1].toLocaleString('en-US')],
    ])
    const rows = csvBodyAt(receiver, 0)
    expectCsvMatchesScreen(wrapper, '普通預金', rows)
    expect(rows.filter((row) => row[6].startsWith('架空の決算整理')).map((row) => [row[1], row[2], row[3], row[7]])).toEqual([
      ['9', '2024/12/31', '決算整理', String(amounts[0])],
      ['9', '2024/12/31', '', String(amounts[1])],
    ])
    expect(rows.filter((row) => row[3] === '決算整理')).toHaveLength(1)
  })
})

// 選んだ期間より前の仕訳だけがある勘定科目（期間の開始残高が0でない勘定科目）も、左の一覧と「すべての勘定科目」に入れる
describe('期間より前の仕訳による開始残高', () => {
  it('2月: 1月の仕訳だけがある通信費は、一覧に件数0で出て、「すべての勘定科目」と元帳の前期繰越は 5,500', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountLedger({ saveCsv: receiver.saveCsv })
    await choosePeriod(wrapper, '2月')

    expect(accountList(wrapper)).toContain('通信費0')
    await exportCsv(wrapper, EXPORT_ALL)
    const all = csvBodyAt(receiver, 0)
    expect(all.find((row) => row[0] === '通信費' && row[6] === '前期繰越')?.[9]).toBe('5500')
    // 並びは勘定科目の一覧の順のまま（一覧と同じ）
    expect([...new Set(all.map((row) => row[0]))]).toEqual(accountList(wrapper).map((item) => item.replace(/\d+$/, '')))

    await chooseAccount(wrapper, '通信費')
    expect(shownRows(wrapper)[0]).toEqual(['', '期首', '', '', '前期繰越', '', '', '5,500'])
    await exportCsv(wrapper, EXPORT_SHOWN)
    expect(csvBodyAt(receiver, 1)).toEqual(all.filter((row) => row[0] === '通信費'))

    // 探す欄の言葉には左右されない
    await search(wrapper, 'suidou')
    await exportCsv(wrapper, EXPORT_ALL)
    expect(receiver.calls[2].text).toBe(receiver.calls[0].text)
  })

  it('2月: 通信費の仕訳が3月より後だけなら、一覧と「すべての勘定科目」に入れず、探して出した元帳の前期繰越は 0', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountLedger({ editYear: withFirstVoucherOn('2024-03-20'), saveCsv: receiver.saveCsv })
    await choosePeriod(wrapper, '2月')

    expect(accountList(wrapper).some((item) => item.startsWith('通信費'))).toBe(false)
    await exportCsv(wrapper, EXPORT_ALL)
    expect(csvBodyAt(receiver, 0).map((row) => row[0])).not.toContain('通信費')

    await search(wrapper, '通信費')
    await chooseAccount(wrapper, '通信費')
    expect(shownRows(wrapper)[0]).toEqual(['', '期首', '', '', '前期繰越', '', '', '0'])
  })
})

// 見本（docs/design/Motocho.dc.html）の元帳には、表の下の案内が無い
describe('表の下の案内', () => {
  // 仕訳日記帳の表の下の案内
  const GUIDES = ['ダブルクリック・return 入力した画面へ', 'クリック・return 入力した画面へ']

  it('元帳を出しているときも、探して一覧が空のときも、出さない', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    for (const guide of GUIDES) expect(mainText(wrapper)).not.toContain(compact(guide))

    await search(wrapper, '架空の勘定科目')
    expect(ledgerHeading(wrapper)).toBeNull()
    for (const guide of GUIDES) expect(mainText(wrapper)).not.toContain(compact(guide))
  })
})

// 支援技術から、表・列の見出し・行・欄の関係が分かる（role="table"・"columnheader"・"row"・"cell"）
describe('表の役割', () => {
  function tableOf(wrapper: VueWrapper): Element {
    const found = wrapper.get('main').element.querySelectorAll('[role="table"]')
    if (found.length !== 1) throw new Error(`表が${found.length}個ある（1個のはず）`)
    return found[0]
  }

  // 表の行（見出しの行を含む）ごとの、欄の文字
  function roleRows(table: Element): { header: string[]; rows: string[][] } {
    const rows = Array.from(table.querySelectorAll('[role="row"]'))
    const [header, ...body] = rows
    return {
      header: Array.from(header.querySelectorAll(':scope > [role="columnheader"]'), (cell) => compact(cell.textContent ?? '')),
      rows: body.map((row) => Array.from(row.querySelectorAll(':scope > [role="cell"]'), (cell) => compact(cell.textContent ?? ''))),
    }
  }

  it('表に勘定科目の名前の読み上げ名を付け、8列の見出しと、期首・記入・合計の各行の8つの欄を、画面の行と同じ値で出す', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    const table = tableOf(wrapper)

    expect(table.getAttribute('aria-label')).toBe('普通預金の元帳')
    const { header, rows } = roleRows(table)
    expect(header).toEqual(HEADINGS)
    expect(rows.map((cells) => cells.length)).toEqual(DEPOSIT_ROWS.map(() => 8))
    expect(rows.map((cells) => (isSummaryRow(cells) ? cells.map((cell, index) => ((index === 5 || index === 6) && cell === '' ? '0' : cell)) : cells))).toEqual(DEPOSIT_ROWS)
  })

  it('開く操作は番号の欄の中に1つあり、金額の欄とは別。期首・合計の行には無い', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    const rows = Array.from(tableOf(wrapper).querySelectorAll('[role="row"]')).slice(1)

    const buttonsOf = (row: Element) => Array.from(row.querySelectorAll('[role="button"]'))
    const rowOf = (text: string) => rows.find((row) => compact(row.querySelectorAll(':scope > [role="cell"]')[4]?.textContent ?? '') === text) as Element
    const rent = rowOf('家賃')
    expect(buttonsOf(rent).map((button) => button.getAttribute('aria-label'))).toEqual([openVoucherName(2)])
    expect(buttonsOf(rent)[0].closest('[role="cell"]')).toBe(rent.querySelectorAll(':scope > [role="cell"]')[0])
    expect(buttonsOf(rowOf('Aカード')).map((button) => button.getAttribute('aria-label'))).toEqual([openVoucherName(5)])
    expect(buttonsOf(rowOf('前期繰越'))).toEqual([])
    expect(buttonsOf(rowOf('合計'))).toEqual([])
  })

  it('記入が2つある伝票は、2つ目の行に開く操作を出さない', async () => {
    const { wrapper } = await mountLedger({ editYear: withTwoDepositLines })
    await chooseAccount(wrapper, '普通預金')
    const rows = Array.from(tableOf(wrapper).querySelectorAll('[role="row"]')).filter((row) => compact(row.textContent ?? '').includes('架空の'))

    expect(rows.map((row) => row.querySelectorAll('[role="button"]').length)).toEqual([1, 0])
  })
})

// 仕訳日記帳の行（摘要の文字を含む行）。仕訳日記帳の表は10列
function rowContainingText(wrapper: VueWrapper, text: string): Element {
  const found = wrapper
    .get('main')
    .findAll('*')
    .map((item) => item.element)
    .filter((element) => element.children.length === 10 && Array.from(element.children).some((cell) => compact(cell.textContent ?? '') === compact(text)))
  if (found.length !== 1) throw new Error(`「${text}」の行が${found.length}個ある（1個のはず）`)
  return found[0]
}

describe('期間での絞り込み', () => {
  it('2月〜3月の元帳は1月末から始まり、CSVと印刷にも同じ残高を出す', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountLedger({ saveCsv: receiver.saveCsv })
    await chooseAccount(wrapper, '普通預金')
    await chooseMonthRange(wrapper, '2月', '3月')
    expect(shownRows(wrapper).map((cells) => cells[7])).toEqual(['1,244,500', '1,174,500', '', ''])
    await exportCsv(wrapper, EXPORT_SHOWN)
    expect(receiver.calls[0].name).toBe(`${SAMPLE_YEAR}年2月〜3月_${SAMPLE_OFFICE_NAME}_総勘定元帳_普通預金.csv`)
    expectCsvMatchesScreen(wrapper, '普通預金', csvBodyAt(receiver, 0))
    await click(clickableByName(wrapper.get('main'), PRINT))
    expect(paperText(wrapper)).toContain(compact('2024年2月1日 〜 2024年3月31日'))
    expect(paperText(wrapper)).toContain('1,174,500')
  })

  it('期間を選ぶと、期首・記入・合計・期末残高・件数がその期間の分になり、前の月・次の月へ移れる', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')

    await choosePeriod(wrapper, '2月')
    expect(periodText(wrapper)).toBe('期間：2月')
    expect(shownRows(wrapper)).toEqual([
      ['', '期首', '', '', '前期繰越', '', '', '1,244,500'],
      DEPOSIT_ROWS[3],
      DEPOSIT_ROWS[4],
      ['', '', '', '', '合計', '0', '70,000', ''],
    ])
    expect(shownLedger(wrapper)).toEqual({ accountName: '普通預金', ending: '1,174,500' })
    expect(textOf(accountItem(wrapper, '普通預金'))).toBe('普通預金1')

    await click(clickableByName(wrapper.get('main'), '次の月'))
    expect(periodText(wrapper)).toBe('期間：3月')
    // 3月には普通預金の記入が無い
    expect(shownRows(wrapper)).toEqual([
      ['', '期首', '', '', '前期繰越', '', '', '1,174,500'],
      ['', '', '', '', '合計', '0', '0', ''],
    ])

    await click(clickableByName(wrapper.get('main'), '前の月'))
    await click(clickableByName(wrapper.get('main'), '前の月'))
    expect(periodText(wrapper)).toBe('期間：1月')
    expect(shownRows(wrapper).map((cells) => cells[0])).toEqual(['', '1', '', ''])
  })

  it('「決算整理」を選べ、決算整理の仕訳だけを出す', async () => {
    const { wrapper } = await mountLedger({ editYear: withDecemberRent })
    await chooseAccount(wrapper, '地代家賃')

    await choosePeriod(wrapper, '決算整理')

    expect(shownRows(wrapper)).toEqual([
      ['', '期首', '', '', '前期繰越', '', '', '77,000'],
      ['7', '12/31決算整理', '事業主貸', '', '家賃の家事分', '', '49,000', '28,000'],
      ['', '', '', '', '決算整理合計', '0', '49,000', ''],
      ['', '', '', '', '合計', '0', '49,000', ''],
    ])
  })
})

// order「判断の基準」「確認」: 期末の元帳の残高は、出納帳の残高と同じ計算から出し、口座ごとに一致する。
describe('出納帳との残高の一致', () => {
  it('現金の期末残高は、出納帳の現金のタブの「現在の残高」と同じ', async () => {
    const { wrapper } = await mountLedger()

    const ending = shownLedger(wrapper).ending
    await openPage(wrapper, '出納帳')
    await selectTab(wrapper, '現金')

    const labels = elementsWithText(wrapper.get('main').element, '現在の残高')
    expect(labels).toHaveLength(1)
    expect(compact(labels[0].nextElementSibling?.textContent ?? '')).toBe(ending)
  })

  // 見本の帳簿と no9（6/15。A銀行から 1,000、B銀行から 500）で、A銀行は 800,000 − 5,500 − 70,000 − 1,320 − 1,000、B銀行は 450,000 + 110,000 − 500。
  // 普通預金の補助科目を付けていない分は、開始残高も記入も無いので、出納帳にそのタブは出ない
  it.each(['全期間', '6月'])('%s: 普通預金の期末残高は、出納帳の A銀行・B銀行のタブの「現在の残高」の合計と同じ', async (periodName) => {
    const { wrapper } = await mountLedger({ editYear: withTwoDepositLines })
    await choosePeriod(wrapper, periodName)
    await chooseAccount(wrapper, '普通預金')
    const ending = amountOf(shownLedger(wrapper).ending)
    // 表の最後の記入の行の残高も同じ
    const entries = shownRows(wrapper).filter((cells) => cells[1] !== '期首' && !isSummaryRow(cells))
    expect(amountOf(entries[entries.length - 1][7])).toBe(ending)

    await openPage(wrapper, '出納帳')
    await choosePeriod(wrapper, periodName)
    const balances: number[] = []
    for (const tab of ['普通預金 / A銀行', '普通預金 / B銀行']) {
      await selectTab(wrapper, tab)
      expect(selectedTabName(wrapper).endsWith(compact(tab))).toBe(true)
      const labels = elementsWithText(wrapper.get('main').element, '現在の残高')
      expect(labels).toHaveLength(1)
      balances.push(amountOf(compact(labels[0].nextElementSibling?.textContent ?? '')))
    }

    expect(balances).toEqual([722180, 559500])
    expect(ending).toBe(balances[0] + balances[1])
  })
})

describe('行から入力した画面へ移る', () => {
  it('振替伝票の行をクリックすると、振替伝票の画面でその伝票を出す', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')

    await clickRow(rowByText(wrapper, '家賃'))

    expect(pageTitle(wrapper)).toBe('振替伝票')
    expect(filledLines(wrapper)[0]).toEqual(RENT_LINE)
  })

  it('番号の欄をマウスで1回押すと、その伝票を1回だけ開く', async () => {
    const { wrapper, session } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    const showVoucher = vi.spyOn(session, 'showVoucher')

    // マウスで押したクリックは detail が1
    openVoucherButton(wrapper, 2).dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    await flushPromises()

    expect(showVoucher).toHaveBeenCalledTimes(1)
    expect(pageTitle(wrapper)).toBe('振替伝票')
    expect(filledLines(wrapper)[0]).toEqual(RENT_LINE)
  })

  it('行のクリックで開くと、その伝票を開く操作は1回だけ', async () => {
    const { wrapper, session } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    const showVoucher = vi.spyOn(session, 'showVoucher')

    await clickRow(rowByText(wrapper, '家賃'))

    expect(showVoucher).toHaveBeenCalledTimes(1)
    expect(pageTitle(wrapper)).toBe('振替伝票')
  })

  it('開ける伝票にだけ、番号の欄に「N番の伝票を開く」の操作が1つずつあり、Tab で止まるのはその操作だけ', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    // 1 出納帳・2 振替・5 カードの引き落とし・6 取り込み
    const names = [1, 2, 5, 6].map(openVoucherName)

    expect(openVoucherNames(wrapper)).toEqual(names)
    expect(tabStopsInTable(wrapper).map((element) => element.getAttribute('aria-label'))).toEqual(names)
    // 操作は番号の欄の中にあり、見える文字は番号のまま
    expect(openVoucherButton(wrapper, 2).parentElement).toBe(rowByText(wrapper, '家賃').children[0])
    expect(compact(openVoucherButton(wrapper, 2).textContent ?? '')).toBe('2')
  })

  it('1つの伝票にその勘定科目の記入が2つあっても、開く操作は1つで、どちらの行からも移れる', async () => {
    const { wrapper } = await mountLedger({ editYear: withTwoDepositLines })
    await chooseAccount(wrapper, '普通預金')
    await choosePeriod(wrapper, '6月')

    expect(shownRows(wrapper).filter((cells) => cells[0] !== '' || cells[4] === '架空の消耗品').map((cells) => [cells[3], cells[4], cells[6]])).toEqual([
      ['A銀行', '架空の通信費', '1,000'],
      ['B銀行', '架空の消耗品', '500'],
    ])
    expect(openVoucherNames(wrapper)).toEqual([openVoucherName(9)])

    await clickRow(rowElements(wrapper).find((row) => cellTexts(row)[4] === '架空の消耗品') as Element)
    expect(pageTitle(wrapper)).toBe('振替伝票')
    expect(filledLines(wrapper)[1][6]).toBe('架空の消耗品')
  })

  it('按分の伝票は、振替伝票の画面で開く', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '地代家賃')

    await clickRow(rowByText(wrapper, '家賃の家事分'))

    expect(pageTitle(wrapper)).toBe('振替伝票')
    expect(filledLines(wrapper)[0][6]).toBe('家賃の家事分')
  })

  it('カードの引き落としの伝票は、クリックでも return でも、カードの画面のそのカードのタブで開く', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')

    await clickRow(rowByText(wrapper, 'Aカード'))
    expect(pageTitle(wrapper)).toBe('カード')
    expect(wrapper.get('main').findAll('[role="tab"][aria-selected="true"]').map((tab) => textOf(tab))).toEqual([compact('⌘1 Aカード')])

    await openPage(wrapper, PAGE_NAME)
    await chooseAccount(wrapper, '普通預金')
    await pressKey(voucherGroupOf(rowByText(wrapper, 'Aカード')), 'Enter')
    expect(pageTitle(wrapper)).toBe('カード')
  })

  it('期首・合計の行には、開く操作が無く、クリックしても移らない', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    const summaries = rowElements(wrapper).filter((row) => cellTexts(row)[0] === '')
    expect(summaries.map((row) => cellTexts(row)[1] || cellTexts(row)[4])).toEqual([
      '期首', '1月合計', '2月合計', '4月合計', '5月合計', '合計',
    ])

    for (const row of summaries) {
      expect(row.querySelector('[role="button"]')).toBeNull()
      await clickRow(row)
      expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    }
  })
})

describe('入力途中の行の知らせ', () => {
  // 見本の帳簿の入力途中の行は、振替伝票の1件と、カードの行の1件
  const noticeText = '入力途中の行が2件あります（帳票に入っていません）'

  it('年度の全部の入力途中の行（伝票とカードの行）の件数を出し、期間や勘定科目を変えても同じ。「行を見る」でその伝票を開く', async () => {
    const { wrapper } = await mountLedger()
    expect(mainText(wrapper)).toContain(compact(noticeText))

    await choosePeriod(wrapper, '1月')
    await chooseAccount(wrapper, '普通預金')
    expect(mainText(wrapper)).toContain(compact(noticeText))
    // 入力途中の伝票は元帳に入らない
    expect(mainText(wrapper)).not.toContain('入力途中の見本')

    await click(clickableByName(wrapper.get('main'), '行を見る'))
    expect(pageTitle(wrapper)).toBe('振替伝票')
    expect(filledLines(wrapper)[0][6]).toBe('入力途中の見本')
  })
})

describe('書き出し（CSV）', () => {
  it('ボタンを押すと、すぐには書き出さず、その下に「表示中の勘定科目」「すべての勘定科目」をこの順で出す', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountLedger({ saveCsv: receiver.saveCsv })

    await openExportList(wrapper)

    expect(receiver.calls).toEqual([])
    const names = wrapper
      .get('main')
      .findAll('button, a')
      .map((item) => textOf(item))
      .filter((name) => name === EXPORT_SHOWN || name === EXPORT_ALL)
    expect(names).toEqual([EXPORT_SHOWN, EXPORT_ALL])
    expect(isUnavailable(exportOption(wrapper, EXPORT_SHOWN))).toBe(false)
  })

  it('「表示中の勘定科目」は、表示中の勘定科目の元帳を、画面と同じ行・並び・値で、決めた名前と形（CRLF、BOM は付けずに渡す）で書き出す', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountLedger({ saveCsv: receiver.saveCsv })
    await chooseAccount(wrapper, '普通預金')

    await exportCsv(wrapper, EXPORT_SHOWN)

    expect(receiver.calls.map((call) => call.name)).toEqual([`${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_総勘定元帳_普通預金.csv`])
    expect(receiver.calls[0].text.startsWith('\uFEFF')).toBe(false)
    const rows = csvBodyAt(receiver, 0)
    expectCsvMatchesScreen(wrapper, '普通預金', rows)
    // 記入の行の全部の列（日付は年付き、金額はカンマ無し）
    expect(rows[1]).toEqual(['普通預金', '1', '2024/01/20', '', '通信費', 'A銀行', '1月分', '', '5500', '1244500'])
    expect(rows.map((row) => row[6])).toEqual(DEPOSIT_ROWS.map((cells) => cells[4]))
  })

  it('決算整理の仕訳は「決算整理」の列に入れ、決算整理の合計の行の摘要は「決算整理合計」', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountLedger({ editYear: withDecemberRent, saveCsv: receiver.saveCsv })
    await chooseAccount(wrapper, '地代家賃')

    await exportCsv(wrapper, EXPORT_SHOWN)

    const rows = csvBodyAt(receiver, 0)
    expectCsvMatchesScreen(wrapper, '地代家賃', rows)
    expect(rows.map((row) => [row[1], row[2], row[3], row[6]])).toEqual([
      ['', expect.anything(), '', '前期繰越'],
      ['2', '2024/02/29', '', '家賃'],
      ['', '', '', '2月合計'],
      ['9', '2024/12/31', '', '架空の12月の家賃'],
      ['', '', '', '12月合計'],
      ['7', '2024/12/31', '決算整理', '家賃の家事分'],
      ['', '', expect.anything(), '決算整理合計'],
      ['', '', expect.anything(), '合計'],
    ])
  })

  it('期間・勘定科目を変えるたびに、ファイル名と行がそのときの表示に合う', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountLedger({ saveCsv: receiver.saveCsv })

    await chooseAccount(wrapper, '普通預金')
    await choosePeriod(wrapper, '2月')
    await exportCsv(wrapper, EXPORT_SHOWN)
    expectCsvMatchesScreen(wrapper, '普通預金', csvBodyAt(receiver, 0))

    await choosePeriod(wrapper, '決算整理')
    await chooseAccount(wrapper, '地代家賃')
    await exportCsv(wrapper, EXPORT_SHOWN)
    expectCsvMatchesScreen(wrapper, '地代家賃', csvBodyAt(receiver, 1))

    expect(receiver.calls.map((call) => call.name)).toEqual([
      `${SAMPLE_YEAR}年2月_${SAMPLE_OFFICE_NAME}_総勘定元帳_普通預金.csv`,
      `${SAMPLE_YEAR}年決算整理_${SAMPLE_OFFICE_NAME}_総勘定元帳_地代家賃.csv`,
    ])
  })

  it('探して選んだ勘定科目も「表示中の勘定科目」で書き出せる', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountLedger({ saveCsv: receiver.saveCsv })
    await search(wrapper, 'suidou')
    await chooseAccount(wrapper, '水道光熱費')

    await exportCsv(wrapper, EXPORT_SHOWN)

    expect(receiver.calls.map((call) => call.name)).toEqual([`${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_総勘定元帳_水道光熱費.csv`])
    expectCsvMatchesScreen(wrapper, '水道光熱費', csvBodyAt(receiver, 0))
  })

  it('「すべての勘定科目」は、初めの一覧の勘定科目を一覧の順に、勘定科目ごとに画面と同じ行で書き出す。列の名前の行は1つ', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountLedger({ saveCsv: receiver.saveCsv })
    await chooseAccount(wrapper, '普通預金')
    await exportCsv(wrapper, EXPORT_SHOWN)

    await exportCsv(wrapper, EXPORT_ALL)

    expect(receiver.calls.map((call) => call.name)).toEqual([`${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_総勘定元帳_普通預金.csv`, `${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_総勘定元帳.csv`])
    const rows = csvBodyAt(receiver, 1)
    expect(rows.filter((row) => row[0] === '勘定科目')).toEqual([])
    expect([...new Set(rows.map((row) => row[0]))]).toEqual(NORMAL_ACCOUNT_NAMES)
    // 普通預金の分は、「表示中の勘定科目」で書き出した行と同じ
    expect(rows.filter((row) => row[0] === '普通預金')).toEqual(csvBodyAt(receiver, 0))
    // 勘定科目ごとに、期首の行で始まり全体の合計の行で終わる
    for (const name of NORMAL_ACCOUNT_NAMES) {
      const part = rows.filter((row) => row[0] === name)
      expect([part[0][6], part[part.length - 1][6]]).toEqual(['前期繰越', '合計'])
    }
  })

  it('「すべての勘定科目」に入れる勘定科目は、探す欄に入れた言葉に左右されず、期間は選んでいる期間', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountLedger({ editYear: withDraftUtilities, saveCsv: receiver.saveCsv })
    await choosePeriod(wrapper, '2月')
    await exportCsv(wrapper, EXPORT_ALL)

    await search(wrapper, 'suidou')
    await chooseAccount(wrapper, '水道光熱費')
    await exportCsv(wrapper, EXPORT_ALL)

    expect(receiver.calls.map((call) => call.name)).toEqual([`${SAMPLE_YEAR}年2月_${SAMPLE_OFFICE_NAME}_総勘定元帳.csv`, `${SAMPLE_YEAR}年2月_${SAMPLE_OFFICE_NAME}_総勘定元帳.csv`])
    expect(receiver.calls[1].text).toBe(receiver.calls[0].text)
    const accountNames = csvBodyAt(receiver, 1).map((row) => row[0])
    expect(accountNames).not.toContain('水道光熱費')
    // 2月の期首は、その期間の開始残高
    const depositOpening = csvBodyAt(receiver, 1).find((row) => row[0] === '普通預金' && row[6] === '前期繰越')
    expect(depositOpening?.[9]).toBe('1244500')
  })

  it('探して一覧が空のときは、右の元帳を出さず、「表示中の勘定科目」は選べず、「すべての勘定科目」は書き出せる', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountLedger({ saveCsv: receiver.saveCsv })
    await search(wrapper, '架空の勘定科目')
    expect(ledgerHeading(wrapper)).toBeNull()

    await showExportList(wrapper)
    const shown = exportOption(wrapper, EXPORT_SHOWN)
    expect(isUnavailable(shown)).toBe(true)
    await click(shown)
    expect(receiver.calls).toEqual([])

    await exportCsv(wrapper, EXPORT_ALL)
    expect(receiver.calls.map((call) => call.name)).toEqual([`${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_総勘定元帳.csv`])
    expect([...new Set(csvBodyAt(receiver, 0).map((row) => row[0]))]).toEqual(NORMAL_ACCOUNT_NAMES)
  })

  describe('キーボードでの操作', () => {
    function expectExportList(wrapper: VueWrapper, isOpen: boolean): void {
      const main = wrapper.get('main')
      expect(main.find('[role="menu"]').exists()).toBe(isOpen)
      expect(clickableByName(main, EXPORT).attributes('aria-expanded')).toBe(String(isOpen))
    }

    const optionElement = (wrapper: VueWrapper, name: string): HTMLElement => exportOption(wrapper, name).element as HTMLElement
    const pressOn = async (key: string): Promise<void> => {
      const target = document.activeElement
      if (!(target instanceof HTMLElement)) throw new Error('フォーカスのある要素が無い')
      target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
      await flushPromises()
    }

    it('開くと「表示中の勘定科目」にフォーカスがあり、↓ ↑ で項目を移り、選ぶとその対象を1回書き出す', async () => {
      const receiver = csvReceiver()
      const { wrapper } = await mountLedger({ saveCsv: receiver.saveCsv })
      await chooseAccount(wrapper, '普通預金')

      await openExportList(wrapper)
      expect(document.activeElement).toBe(optionElement(wrapper, EXPORT_SHOWN))
      await pressOn('ArrowDown')
      expect(document.activeElement).toBe(optionElement(wrapper, EXPORT_ALL))
      await pressOn('ArrowDown')
      expect(document.activeElement).toBe(optionElement(wrapper, EXPORT_ALL))
      await pressOn('ArrowUp')
      expect(document.activeElement).toBe(optionElement(wrapper, EXPORT_SHOWN))
      expectExportList(wrapper, true)
      expect(receiver.calls).toEqual([])

      ;(document.activeElement as HTMLElement).click()
      await flushPromises()
      expect(receiver.calls.map((call) => call.name)).toEqual([`${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_総勘定元帳_普通預金.csv`])
      expectExportList(wrapper, false)
      expect(document.activeElement).toBe(clickableByName(wrapper.get('main'), EXPORT).element)
    })

    it('一覧が空のときは「すべての勘定科目」にフォーカスし、↑ でも選べない項目へ移らない', async () => {
      const receiver = csvReceiver()
      const { wrapper } = await mountLedger({ saveCsv: receiver.saveCsv })
      await search(wrapper, '架空の勘定科目')

      await openExportList(wrapper)
      expect(document.activeElement).toBe(optionElement(wrapper, EXPORT_ALL))
      await pressOn('ArrowUp')
      expect(document.activeElement).toBe(optionElement(wrapper, EXPORT_ALL))
      expectExportList(wrapper, true)
      expect(receiver.calls).toEqual([])

      ;(document.activeElement as HTMLElement).click()
      await flushPromises()
      expect(receiver.calls.map((call) => call.name)).toEqual([`${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_総勘定元帳.csv`])
      expectExportList(wrapper, false)
      expect(document.activeElement).toBe(clickableByName(wrapper.get('main'), EXPORT).element)
    })

    it('esc で一覧を閉じ、「書き出し（CSV）」へフォーカスを戻し、書き出さない', async () => {
      const receiver = csvReceiver()
      const { wrapper } = await mountLedger({ saveCsv: receiver.saveCsv })

      await openExportList(wrapper)
      await pressOn('ArrowDown')
      await pressOn('Escape')

      expectExportList(wrapper, false)
      expect(document.activeElement).toBe(clickableByName(wrapper.get('main'), EXPORT).element)
      expect(receiver.calls).toEqual([])
    })

    it.each([
      { query: '', first: EXPORT_SHOWN },
      { query: '架空の勘定科目', first: EXPORT_ALL },
    ])('先頭の「$first」から書き出しボタンに戻ると、保存せず一覧を閉じる', async ({ query, first }) => {
      const receiver = csvReceiver()
      const { wrapper } = await mountLedger({ saveCsv: receiver.saveCsv })
      if (query) await search(wrapper, query)
      const toggle = optionElement(wrapper, EXPORT)
      await openExportList(wrapper)
      expectExportList(wrapper, true)
      expect(isUnavailable(exportOption(wrapper, EXPORT_SHOWN))).toBe(first === EXPORT_ALL)
      expect(document.activeElement).toBe(optionElement(wrapper, first))

      toggle.focus()
      await flushPromises()

      expect(document.activeElement).toBe(toggle)
      expect(receiver.calls).toEqual([])
      expectExportList(wrapper, false)
    })

    it.each([true, false])('書き出しボタンを再度押すと保存せず一覧を閉じる（マウス押下あり %s）', async (hasMouseDown) => {
      const receiver = csvReceiver()
      const { wrapper } = await mountLedger({ saveCsv: receiver.saveCsv })
      const toggle = optionElement(wrapper, EXPORT)
      await openExportList(wrapper)
      expect(document.activeElement).toBe(optionElement(wrapper, EXPORT_SHOWN))

      if (hasMouseDown) {
        // happy-dom では押下の既定動作でフォーカスが移らないため、抑止されなかった場合に移す
        const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
        if (toggle.dispatchEvent(down)) toggle.focus()
        await flushPromises()
        toggle.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      }
      toggle.click()
      await flushPromises()

      expectExportList(wrapper, false)
      expect(document.activeElement).toBe(toggle)
      expect(receiver.calls).toEqual([])
    })

    it('フォーカスが一覧の外へ移ると一覧を閉じ、フォーカスは移った先のまま。一覧の中で移るときは閉じない', async () => {
      const receiver = csvReceiver()
      const { wrapper } = await mountLedger({ saveCsv: receiver.saveCsv })

      await openExportList(wrapper)
      optionElement(wrapper, EXPORT_ALL).focus()
      await flushPromises()
      expectExportList(wrapper, true)
      expect(document.activeElement).toBe(optionElement(wrapper, EXPORT_ALL))

      const outside = searchField(wrapper).element
      outside.focus()
      await flushPromises()

      expectExportList(wrapper, false)
      expect(document.activeElement).toBe(outside)
      expect(receiver.calls).toEqual([])
    })
  })

  describe('値の囲み', () => {
    it('カンマ・二重引用符・改行を含む値は二重引用符で囲み、値の中の改行はそのまま、行の区切りは CRLF', async () => {
      const receiver = csvReceiver()
      const { wrapper } = await mountLedger({ editYear: withSpecialTexts, saveCsv: receiver.saveCsv })
      await chooseAccount(wrapper, '普通預金')

      await exportCsv(wrapper, EXPORT_SHOWN)

      const texts = csvBodyAt(receiver, 0).map((row) => row[6])
      expect(texts).toContain(QUOTED_TEXT)
      expect(texts).toContain(MULTILINE_TEXT)
      expectCsvMatchesScreen(
        wrapper,
        '普通預金',
        // 画面では改行が詰まって見えるので、比べるときは CSV の改行も詰める
        csvBodyAt(receiver, 0).map((row) => row.map(compact)),
      )
    })
  })
})

// 補助元帳に切り替えたあとの動きは、tests/app/subsidiary-ledger-page.test.ts で確かめる
describe('元帳の種類', () => {
  it('初めは「総勘定元帳」を選んだ形で出し、「補助元帳」は押せる。「補助科目：すべて」は文字だけ', async () => {
    const { wrapper } = await mountLedger()

    const kinds = wrapper.get('main').get('[role="group"][aria-label="元帳の種類"]')
    expect(clickableByName(kinds, '総勘定元帳').attributes('aria-pressed')).toBe('true')
    expect(clickableByName(kinds, '補助元帳').attributes('aria-pressed')).toBe('false')
    expect(clickableByName(kinds, '補助元帳').attributes('disabled')).toBeUndefined()
    expect(mainText(wrapper)).toContain('補助科目：すべて')
    expect(hasClickable(wrapper.get('main'), '補助科目：すべて')).toBe(false)
  })
})

describe('印刷・PDF', () => {
  it('押すと印刷の画面が開き、画面で選んでいる期間と勘定科目を最初の値にする', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '普通預金')
    await choosePeriod(wrapper, '2月')

    await click(clickableByName(wrapper.get('main'), PRINT))
    await flushPromises()

    expect(printHeading(wrapper)).toBe(compact('印刷・PDF　総勘定元帳'))
    expect(selectedText(selectByLabel(wrapper, '期間'))).toBe('2月')
    expect(selectedText(selectByLabel(wrapper, '勘定科目'))).toBe('普通預金')
    // 2024年はうるう年
    const paper = paperText(wrapper)
    expect(paper).toContain('総勘定元帳（普通預金）')
    expect(paper).toContain(compact(`${SAMPLE_YEAR}年2月1日 〜 ${SAMPLE_YEAR}年2月29日`))
  })

  it('紙にも「決算整理」の印を出す', async () => {
    const { wrapper } = await mountLedger()
    await chooseAccount(wrapper, '地代家賃')

    await click(clickableByName(wrapper.get('main'), PRINT))
    await flushPromises()

    expect(paperText(wrapper)).toContain('12/31決算整理')
  })
})

describe('帳簿を変えない', () => {
  it('勘定科目・期間の選択、探す、書き出し、行の選択をしても、帳簿のファイルと伝票と履歴は変わらない', async () => {
    const receiver = csvReceiver()
    const { wrapper, store, storage, folder } = await mountLedger({ saveCsv: receiver.saveCsv })
    if (store.year.value === null) throw new Error('帳簿を開いていない')
    // 操作の前の値を、帳簿のオブジェクトとは別に取っておく（同じオブジェクトの中が書き換わっても差が出るように）
    const before = JSON.parse(JSON.stringify({ vouchers: store.year.value.vouchers, history: store.year.value.history })) as Pick<YearFile, 'vouchers' | 'history'>
    const fileBefore = await storage.readText(folder, `${SAMPLE_YEAR}.json`)

    await chooseAccount(wrapper, '普通預金')
    await choosePeriod(wrapper, '2月')
    await exportCsv(wrapper, EXPORT_SHOWN)
    await exportCsv(wrapper, EXPORT_ALL)
    voucherGroupOf(rowByText(wrapper, '家賃')).focus()
    await search(wrapper, 'suidou')
    await flushPromises()

    expect(store.year.value?.vouchers).toEqual(before.vouchers)
    expect(store.year.value?.history).toEqual(before.history)
    expect(await storage.readText(folder, `${SAMPLE_YEAR}.json`)).toBe(fileBefore)
  })
})

// 帳簿を開き直したとき・切り替えたときは、出納帳のタブだけになる（要件定義.md 3章「開いた画面のタブ」）。
// この画面へ戻っても、前の帳簿の勘定科目・期間・探す言葉・札・書き出しの一覧を残さない（order「既にあるもの」、goal の制約）。
describe('帳簿の開き直しと切り替え', () => {
  const failingCsv = async (): Promise<'saved'> => {
    throw new Error('架空の書き込みの失敗')
  }

  // 期間・勘定科目・探す言葉を変え、失敗の札と書き出しの一覧を出したところ
  async function changeEverything(wrapper: VueWrapper): Promise<void> {
    await choosePeriod(wrapper, '2月')
    await chooseAccount(wrapper, '普通預金')
    await exportCsv(wrapper, EXPORT_SHOWN)
    expect(mainText(wrapper)).toContain(compact(EXPORT_FAILED))
    await search(wrapper, 'futsuu')
    await showExportList(wrapper)
    expect(hasClickable(wrapper.get('main'), EXPORT_ALL)).toBe(true)
  }

  // 開き直した・切り替えたあとは出納帳が出る。この画面へ戻って確かめる
  async function expectCleared(wrapper: VueWrapper): Promise<void> {
    expect(pageTitle(wrapper)).toBe('出納帳')
    await openPage(wrapper, PAGE_NAME)
    expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    expect(periodText(wrapper)).toBe('期間：全期間')
    expect(searchField(wrapper).element.value).toBe('')
    expect(mainText(wrapper)).not.toContain(compact(EXPORT_FAILED))
    expect(hasClickable(wrapper.get('main'), EXPORT_SHOWN)).toBe(false)
    expect(hasClickable(wrapper.get('main'), EXPORT_ALL)).toBe(false)
  }

  it('同じ帳簿を開き直すと、前の状態を残さず、初めの一覧の最初の勘定科目の全期間の元帳を出す', async () => {
    const { wrapper, session, store, folder } = await mountLedger({ saveCsv: failingCsv })
    await changeEverything(wrapper)
    const openedCount = store.openedCount.value

    await session.openBook(folder)
    await flushPromises()

    expect(store.openedCount.value).toBe(openedCount + 1)
    await expectCleared(wrapper)
    expect(accountList(wrapper)).toEqual(NORMAL_LIST)
    expect(selectedAccounts(wrapper)).toEqual(['現金1'])
    expect(shownLedger(wrapper).accountName).toBe('現金')
  })

  it('別の帳簿に切り替えると、前の帳簿の勘定科目と行を残さず、切り替えた帳簿の内容を出す', async () => {
    const mounted = await mountLedger({ saveCsv: failingCsv })
    const { wrapper, session } = mounted
    const anotherFolder = await createAnotherBook(mounted)
    await changeEverything(wrapper)

    await session.openBook(anotherFolder)
    await flushPromises()

    await expectCleared(wrapper)
    // 作ったばかりの帳簿には、仕訳も開始残高も無い
    expect(accountList(wrapper)).toEqual([])
    expect(ledgerHeading(wrapper)).toBeNull()
    expect(mainText(wrapper)).not.toContain('1月分')
  })

  it('書き出している間に同じ帳簿を開き直し、そのあとに書き出しが失敗しても、札を出さない', async () => {
    let rejectSave: (error: Error) => void = () => {
      throw new Error('書き出しが始まっていない')
    }
    const saveCsv: LedgerStorage['saveCsv'] = () =>
      new Promise((_resolve, reject) => {
        rejectSave = reject
      })
    const { wrapper, session, store, folder } = await mountLedger({ saveCsv })
    await exportCsv(wrapper, EXPORT_SHOWN)
    const openedCount = store.openedCount.value

    await session.openBook(folder)
    await flushPromises()
    expect(store.openedCount.value).toBe(openedCount + 1)
    rejectSave(new Error('架空の書き込みの失敗'))
    await flushPromises()

    expect(pageTitle(wrapper)).toBe('出納帳')
    expect(mainText(wrapper)).not.toContain(compact(EXPORT_FAILED))
    await openPage(wrapper, PAGE_NAME)
    expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    expect(mainText(wrapper)).not.toContain(compact(EXPORT_FAILED))
  })

  it('前の帳簿で始めた書き出しが、切り替えたあとに失敗しても、切り替えた帳簿に札を出さない', async () => {
    let rejectSave: (error: Error) => void = () => {
      throw new Error('書き出しが始まっていない')
    }
    const saveCsv: LedgerStorage['saveCsv'] = () =>
      new Promise((_resolve, reject) => {
        rejectSave = reject
      })
    const mounted = await mountLedger({ saveCsv })
    const { wrapper, session } = mounted
    const anotherFolder = await createAnotherBook(mounted)
    await exportCsv(wrapper, EXPORT_SHOWN)

    await session.openBook(anotherFolder)
    await flushPromises()
    rejectSave(new Error('架空の書き込みの失敗'))
    await flushPromises()

    expect(pageTitle(wrapper)).toBe('出納帳')
    expect(mainText(wrapper)).not.toContain(compact(EXPORT_FAILED))
    await openPage(wrapper, PAGE_NAME)
    expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    expect(mainText(wrapper)).not.toContain(compact(EXPORT_FAILED))
  })
})
