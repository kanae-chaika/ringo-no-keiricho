// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import type { HistoryEntry, Voucher, VoucherSnapshot, YearFile } from '@core/model'
import type { LedgerStorage } from '../../src/storage/types'
import { withLastVoucherNo } from '../fixtures/lastVoucherNo'
import { ACCOUNT, SAMPLE_OFFICE_NAME, SAMPLE_YEAR } from '../fixtures/sampleBook'
import { closedUnlessEditable } from '../fixtures/closedYear'
import { fieldIn, rowContaining, tableRows } from './cashbookInput'
import { click, clickableByName, compact, firstMissingInOrder, hasClickable, mountApp, selectedTabName, textOf, tableBodyOfHeading, tableOfHeading } from './mountApp'
import { setupSampleLedger } from './transferLedger'
import { chooseOption, paperText, previewRowCells, printHeading, selectByLabel, selectedText } from './printPage'
import { chooseMonthRange, choosePeriod, filledLines, openPage, periodText } from './transferPage'

enableAutoUnmount(afterEach)

// 仕訳日記帳の画面（Issue 旧#11、order「作るもの」「人が決めたこと」「確認」、要件定義.md 5.6、docs/design/Nikki.dc.html）。
// 本物の store と画面で、見本の帳簿（tests/fixtures/sampleBook.ts。2024年。今日は 2024-12-12）を開く。
// 行・合計・件数・CSV の行の作り方は core（tests/ledger-journal.test.ts）で確かめ、ここでは画面とつながって動くことを確かめる。
//
// 見本の帳簿の確定した伝票（記帳日はどれも 2024-01-21）:
//   no1 出納帳 1/20「1月分」/ no2 振替 2/29（3行）「家賃」「文房具」「」/ no4 カードの利用 3/5 / no5 カードの引き落とし 4/30
//   no6 取り込み 5/10 / no7 按分（決算整理）12/31 / no8 減価償却（決算整理）12/31
// 入力途中の伝票: no3 振替 6/1「入力途中の見本」

const NOW = (): Date => new Date('2024-12-12T09:30:00+09:00')
const PAGE_NAME = '仕訳日記帳'
const EXPORT = '書き出し（CSV）'
const PRINT = '印刷・PDF'
const EXPORT_FAILED = '書き出せませんでした'
const HEADINGS = ['番号', '日付', '借方科目', '補助科目', '借方金額', '貸方科目', '補助科目', '貸方金額', '摘要', '記帳日']
const CSV_HEADER = ['番号', '日付', '決算整理', '訂正済', '借方科目', '借方補助科目', '借方金額', '貸方科目', '貸方補助科目', '貸方金額', '摘要', '記帳日']

// 見本の帳簿の、全期間・すべての勘定科目・日付順の表（番号・日付・記帳日は伝票の最初の行にだけ出す）
const SAMPLE_ROWS = [
  ['1', '1/20', '通信費', '電話', '5,500', '普通預金', 'A銀行', '5,500', '1月分', '1/21'],
  ['2', '2/29', '地代家賃', '', '70,000', '普通預金', 'A銀行', '70,000', '家賃', '1/21'],
  ['', '', '消耗品費', '', '3,300', '', '', '', '文房具', ''],
  ['', '', '', '', '', '現金', '', '3,300', '', ''],
  ['4', '3/5', '通信費', '電話', '1,320', '未払金', 'Aカード', '1,320', 'サーバー代', '1/21'],
  ['5', '4/30', '未払金', 'Aカード', '1,320', '普通預金', 'A銀行', '1,320', 'Aカード', '1/21'],
  ['6', '5/10', '普通預金', 'B銀行', '110,000', '売上高', '', '110,000', '見本商店', '1/21'],
  ['7', '12/31決算整理', '事業主貸', '', '49,000', '地代家賃', '', '49,000', '家賃の家事分', '1/21'],
  ['8', '12/31決算整理', '減価償却費', '', '60,000', '工具器具備品', '', '60,000', 'ノートパソコン', '1/21'],
]
// 5,500 + 70,000 + 3,300 + 1,320 + 1,320 + 110,000 + 49,000 + 60,000
const SAMPLE_TOTAL = '300,440'

// 振替伝票の画面で、no2 の伝票の1行目に見える値
const RENT_LINE = ['地代家賃', '', '70000', '普通預金', 'A銀行', '70000', '家賃']

type ConfirmedLine = Extract<Voucher, { draft: false }>['lines'][number]

// テストの中だけで足す、確定した伝票（no9）。記帳日は年度の翌年
function addedVoucher(kind: 'cashbook' | 'transfer', date: string, lines: ConfirmedLine[]): Voucher {
  const at = '2025-01-12T10:00:00+09:00'
  return {
    id: 'v_aaaaaaaaaaa9',
    no: 9,
    date,
    closing: false,
    kind,
    draft: false,
    origin: null,
    lines,
    createdAt: at,
    enteredAt: at,
    businessPercent: null,
    updatedAt: at,
  }
}

// 出納帳の伝票（現金の収入）を足す。日付は no1 より前
const withLateEntry = (year: YearFile): YearFile =>
  withLastVoucherNo({
    ...year,
    vouchers: [
      ...year.vouchers,
      addedVoucher('cashbook', '2024-01-10', [
        {
          debit: { accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount: 2000 },
          credit: { accountId: ACCOUNT.sales, accountName: '売上高', subAccountId: null, subAccountName: null, amount: 2000 },
          text: '架空の売上',
        },
      ]),
    ],
  })

// 伝票を訂正した履歴を足す（訂正済の印が付く）
function withCorrected(nos: number[]): (year: YearFile) => YearFile {
  return (year) => {
    const history = nos.map((no, index) => {
      const voucher = year.vouchers.find((item) => item.no === no)
      if (voucher === undefined) throw new Error(`no${no} の伝票がない`)
      const { date, closing, draft, enteredAt, businessPercent, lines } = structuredClone(voucher)
      const after: VoucherSnapshot = { date, closing, draft, enteredAt, businessPercent, lines }
      return {
        seq: index + 1,
        at: '2024-12-05T10:00:00+09:00',
        by: 'd_4h8s2k9w1m3p',
        target: 'voucher',
        cause: 'input',
        batch: null,
        id: voucher.id,
        no,
        action: 'edit',
        before: { ...after, date: '2024-01-02' },
        after,
      }
    }) as HistoryEntry[]
    return { ...year, history }
  }
}

type MountOptions = {
  // 見本の帳簿を、未確定のまま開くか（入力の画面で行を直す・勘定科目を消すテスト用）。渡さなければ、確定済みの年度として開く
  isEditable?: boolean
  editYear?: (year: YearFile) => YearFile
  saveCsv?: LedgerStorage['saveCsv']
}

// 見本の帳簿を開き、メニューからこの画面を出す
async function mountJournal(options: MountOptions = {}) {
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

// ---- 表の読み方 ----

const cellTexts = (row: Element): string[] => Array.from(row.children, (cell) => compact(cell.textContent ?? ''))

// 表の見出しの行。子の文字が、見出しの名前の並びになる要素
function headerRow(wrapper: VueWrapper): Element {
  const found = wrapper
    .get('main')
    .findAll('*')
    .map((item) => item.element)
    .filter((element) => element.children.length === HEADINGS.length && cellTexts(element).join('|') === HEADINGS.join('|'))
  if (found.length !== 1) throw new Error(`表の見出しの行が${found.length}個ある（1個のはず）`)
  return found[0]
}

// 表の行（上から順。合計の行も含む）。見出しの行と同じ要素・同じ数の子を持ち、ほかの行を中に持たないもの
function rowElements(wrapper: VueWrapper): Element[] {
  const header = headerRow(wrapper)
  const table = tableBodyOfHeading(header)
  const candidates = Array.from(table.querySelectorAll(header.tagName)).filter(
    (element) => element !== header && element.children.length === header.children.length,
  )
  return candidates.filter((element) => !candidates.some((other) => other !== element && element.contains(other)))
}

// 合計の行は、借方科目の列が「合計」
const isTotalRow = (row: Element): boolean => cellTexts(row)[2] === '合計'

function dataRowElements(wrapper: VueWrapper): Element[] {
  return rowElements(wrapper).filter((row) => !isTotalRow(row))
}

const shownRows = (wrapper: VueWrapper): string[][] => dataRowElements(wrapper).map(cellTexts)

function totalRow(wrapper: VueWrapper): string[] {
  const found = rowElements(wrapper).filter(isTotalRow)
  if (found.length !== 1) throw new Error(`合計の行が${found.length}個ある（1個のはず）`)
  return cellTexts(found[0])
}

// 合計の行の、借方金額・貸方金額・件数（摘要の列）
function totals(wrapper: VueWrapper): { debit: string; credit: string; count: string } {
  const cells = totalRow(wrapper)
  return { debit: cells[4], credit: cells[7], count: cells[8] }
}

// 件数（「N件」だけの要素）
function countTexts(wrapper: VueWrapper): string[] {
  const texts = wrapper
    .get('main')
    .findAll('*')
    .map((item) => compact(item.element.textContent ?? ''))
    .filter((text) => /^\d+件$/.test(text))
  return [...new Set(texts)]
}

// 摘要がその文字の行
function rowByText(wrapper: VueWrapper, text: string): Element {
  const found = dataRowElements(wrapper).filter((row) => cellTexts(row)[8] === compact(text))
  if (found.length !== 1) throw new Error(`摘要が「${text}」の行が${found.length}個ある（1個のはず）`)
  return found[0]
}

// 表の番号の列を、空の行は上の行の番号で埋めたもの（伝票の2行目以降も、その伝票の番号にする）
function shownNos(wrapper: VueWrapper): string[] {
  let current = ''
  return shownRows(wrapper).map((cells) => {
    if (cells[0] !== '') current = cells[0]
    return current
  })
}

// ---- 操作 ----

// 行のどこかをクリックする（借方科目の列）
async function clickRow(row: Element): Promise<void> {
  row.children[2].dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
  await flushPromises()
}

// 伝票のまとまり（Tab では止まらない tabindex="-1"）
function voucherGroupOf(row: Element): HTMLElement {
  const group = row.closest('[tabindex="-1"]')
  if (!(group instanceof HTMLElement)) throw new Error('行が、フォーカスできる伝票のまとまりの中に無い')
  return group
}

const openVoucherName = (no: number): string => `${no}番の伝票を開く`

// 伝票を開く操作（番号の欄。role="button"）の名前の並び
const openVoucherNames = (wrapper: VueWrapper): string[] =>
  wrapper
    .get('main')
    .findAll('[role="button"]')
    .map((item) => item.attributes('aria-label') ?? '')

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
  const header = headerRow(wrapper)
  const table = tableOfHeading(header)
  return Array.from(table.querySelectorAll('[tabindex="0"]'))
}

async function pressEnter(target: HTMLElement): Promise<void> {
  target.focus()
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await flushPromises()
}

function orderButton(wrapper: VueWrapper, name: '日付順' | '入力順'): DOMWrapper<Element> {
  return clickableByName(wrapper.get('main').get('[role="group"][aria-label="並び順"]'), name)
}

// 勘定科目の選択のボタン（「勘定科目：すべて」など）
function accountToggle(wrapper: VueWrapper): DOMWrapper<Element> {
  const found = wrapper
    .get('main')
    .findAll('button')
    .filter((item) => textOf(item).startsWith('勘定科目：'))
  if (found.length !== 1) throw new Error(`勘定科目のボタンが${found.length}個ある（1個のはず）`)
  return found[0]
}

const accountOptionItems = (wrapper: VueWrapper): DOMWrapper<Element>[] => wrapper.get('main').findAll('[role="menuitemradio"]')

// 勘定科目の一覧を開いて、項目の名前を読み、閉じる
async function accountOptions(wrapper: VueWrapper): Promise<string[]> {
  await click(accountToggle(wrapper))
  const names = accountOptionItems(wrapper).map((item) => textOf(item))
  await click(accountToggle(wrapper))
  return names
}

async function chooseAccount(wrapper: VueWrapper, name: string): Promise<void> {
  await click(accountToggle(wrapper))
  const found = accountOptionItems(wrapper).filter((item) => textOf(item) === compact(name))
  if (found.length !== 1) throw new Error(`「${name}」の項目が${found.length}個ある（1個のはず）`)
  await click(found[0])
}

const correctedLinkName = (no: number): string => `番号${no}の訂正の履歴を見る`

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

async function exportCsv(wrapper: VueWrapper): Promise<void> {
  await click(clickableByName(wrapper.get('main'), EXPORT))
}

// 書き出した CSV の、見出しの行のあとの行
function csvBody(receiver: ReturnType<typeof csvReceiver>): string[][] {
  if (receiver.calls.length !== 1) throw new Error(`書き出しが${receiver.calls.length}回ある（1回のはず）`)
  const [header, ...rows] = parseCsv(receiver.calls[0].text)
  expect(header).toEqual(CSV_HEADER)
  return rows
}

const formatAmount = (value: number): string => new Intl.NumberFormat('ja-JP').format(value)

function expectCsvMatchesJournal(wrapper: VueWrapper, rows: string[][]): void {
  const nos = rows.map((row) => row[0])
  expect(nos).toEqual(shownNos(wrapper))
  expect(rows.map((row) => row[10])).toEqual(shownRows(wrapper).map((cells) => cells[8]))
  const sum = (column: number): number => rows.reduce((total, row) => total + Number(row[column]), 0)
  expect(totals(wrapper)).toEqual({
    debit: formatAmount(sum(6)),
    credit: formatAmount(sum(9)),
    count: `${new Set(nos).size}件`,
  })
}

// ----

describe('メニューから開く', () => {
  it('帳票の「仕訳日記帳」を押すと、この画面が出る', async () => {
    const { wrapper } = await mountJournal()

    expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    expect(mainText(wrapper)).not.toContain('この画面はまだありません')
  })
})

describe('表', () => {
  it('帳簿に入った仕訳がすべて、見本の列で出る。入力途中の行は出ない', async () => {
    const { wrapper } = await mountJournal()

    expect(shownRows(wrapper)).toEqual(SAMPLE_ROWS)
    expect(mainText(wrapper)).not.toContain('入力途中の見本')
  })

  it('合計の行に、借方金額と貸方金額の合計と、伝票の数の件数を出す', async () => {
    const { wrapper } = await mountJournal()

    // 行は9行、伝票は7件
    expect(totals(wrapper)).toEqual({ debit: SAMPLE_TOTAL, credit: SAMPLE_TOTAL, count: '7件' })
  })

  it('仕訳が0件の期間では、表の行は無く「0件」と出す', async () => {
    const { wrapper } = await mountJournal()

    // 7月には、確定した伝票も入力途中の伝票も無い
    await choosePeriod(wrapper, '7月')

    expect(shownRows(wrapper)).toEqual([])
    expect(countTexts(wrapper)).toEqual(['0件'])
  })

  it('見本の「この画面でそのまま修正することもできる」の説明は出さず、表の中に入力の欄が無い', async () => {
    const { wrapper } = await mountJournal()

    expect(mainText(wrapper)).not.toContain(compact('この画面でそのまま修正することもできる'))
    const header = headerRow(wrapper)
    const table = tableOfHeading(header)
    expect(table.querySelectorAll('input, textarea, select, [contenteditable]')).toHaveLength(0)
  })
})

// 表の行の最小幅（狭いウインドウでは行を縮めず、表の中だけを横にスクロールする。要件定義.md 3）。
// 日付の列のほかの列の最小幅の合計は 784px（44+96+76+96+96+76+96+120+84）。日付の列は、出ている印で 60・104・112・164px
describe('表の行の最小幅', () => {
  const minWidthOf = (wrapper: VueWrapper): string => {
    const table = tableOfHeading(headerRow(wrapper))
    return table.style.getPropertyValue('--journal-min-width')
  }

  it.each<[string, ((year: YearFile) => YearFile) | undefined, string, string]>([
    ['印なし', undefined, '2月', '844px'],
    ['訂正済だけ', withCorrected([2]), '2月', '888px'],
    ['決算整理だけ', undefined, '決算整理', '896px'],
    ['両方', withCorrected([2]), '全期間', '948px'],
  ])('%sの表は、行の最小幅が日付の列に合わせた列の最小幅の合計', async (_label, editYear, period, expected) => {
    const { wrapper } = await mountJournal({ editYear })

    if (period !== '全期間') await choosePeriod(wrapper, period)

    expect(minWidthOf(wrapper)).toBe(expected)
  })
})

describe('記帳日', () => {
  it('年度と同じ年なら月日だけ、違う年なら年も出す', async () => {
    const { wrapper } = await mountJournal({ editYear: withLateEntry })

    expect(cellTexts(rowByText(wrapper, '架空の売上'))[9]).toBe('2025/1/12')
    expect(cellTexts(rowByText(wrapper, '1月分'))[9]).toBe('1/21')
  })
})

describe('訂正済・決算整理の印', () => {
  it('印は伝票の最初の行の日付の横にだけ出し、両方あるときは「訂正済」を先に出す', async () => {
    const { wrapper } = await mountJournal({ editYear: withCorrected([2, 8]) })

    expect(shownRows(wrapper).map((cells) => [cells[0], cells[1]])).toEqual([
      ['1', '1/20'],
      ['2', '2/29訂正済'],
      ['', ''],
      ['', ''],
      ['4', '3/5'],
      ['5', '4/30'],
      ['6', '5/10'],
      ['7', '12/31決算整理'],
      ['8', '12/31訂正済決算整理'],
    ])
    // 3行の伝票でも、押せる「訂正済」は1つ
    expect(hasClickable(wrapper.get('main'), correctedLinkName(2))).toBe(true)
    expect(hasClickable(wrapper.get('main'), correctedLinkName(8))).toBe(true)
    expect(hasClickable(wrapper.get('main'), correctedLinkName(1))).toBe(false)
  })

  it('勘定科目で絞って伝票の1行目が出ないときは、出した中で最初の行に番号・日付・印・記帳日を出す', async () => {
    const { wrapper } = await mountJournal({ editYear: withCorrected([2]) })

    // no2 の3行のうち、消耗品費を持つのは2行目だけ
    await chooseAccount(wrapper, '消耗品費')

    expect(shownRows(wrapper)).toEqual([['2', '2/29訂正済', '消耗品費', '', '3,300', '', '', '', '文房具', '1/21']])
    expect(hasClickable(wrapper.get('main'), correctedLinkName(2))).toBe(true)
  })

  it('「訂正済」を押すと、訂正・削除の履歴を、その伝票の番号で絞り込んだ状態で開く', async () => {
    const { wrapper, session } = await mountJournal({ editYear: withCorrected([2, 8]) })
    const showVoucher = vi.spyOn(session, 'showVoucher')

    await clickableByName(wrapper.get('main'), correctedLinkName(2)).trigger('click', { detail: 1 })
    await flushPromises()

    expect(showVoucher).not.toHaveBeenCalled()
    expect(pageTitle(wrapper)).toBe('訂正・削除の履歴')
    const noField = wrapper
      .get('main')
      .findAll('input')
      .filter((item) => {
        const id = item.attributes('id')
        return id !== undefined && compact(document.querySelector(`label[for="${id}"]`)?.textContent ?? '') === '番号'
      })
    expect(noField.map((item) => (item.element as HTMLInputElement).value)).toEqual(['2'])
  })

  it('「訂正済」で return を押しても、伝票を入力した画面へは移らない', async () => {
    const { wrapper } = await mountJournal({ editYear: withCorrected([2]) })
    const link = clickableByName(wrapper.get('main'), correctedLinkName(2))

    await pressEnter(link.element as HTMLElement)

    expect(pageTitle(wrapper)).not.toBe('振替伝票')
  })
})

// 表の下の案内（Issue 旧#31「変える文言」の仕訳日記帳、docs/design/Nikki.dc.html）
describe('表の下の案内', () => {
  // 案内の「訂正済」。表の中の印（a.ed）と同じ札のクラスを、押せない要素に付ける
  const guideMarks = (wrapper: VueWrapper): DOMWrapper<Element>[] =>
    wrapper
      .get('main')
      .findAll('.ed')
      .filter((item) => item.element.closest('.book-row') === null)

  it('「クリック・return 入力した画面へ」と「訂正済 訂正の履歴へ」を出し、前の長い文は出さない', async () => {
    const { wrapper } = await mountJournal()

    expect(firstMissingInOrder(mainText(wrapper), ['クリック・return 入力した画面へ', '訂正済 訂正の履歴へ'])).toBeNull()
    for (const old of ['行をダブルクリック', 'その仕訳を入力した画面', '日付の横の「訂正済」を押すと', 'この画面でそのまま修正']) {
      expect(mainText(wrapper)).not.toContain(compact(old))
    }
  })

  it('案内の「訂正済」は、表の中の印と同じ札（.ed）で、キーの札にはしない', async () => {
    const { wrapper } = await mountJournal({ editYear: withCorrected([2]) })

    const marks = guideMarks(wrapper)
    expect(marks.map(textOf)).toEqual(['訂正済'])
    const tableMark = wrapper.get('main').findAll('a.ed')
    expect(tableMark).toHaveLength(1)
    expect(marks[0].classes()).toEqual(tableMark[0].classes())
    expect(marks[0].classes()).not.toContain('k')
    // 札のすぐ後ろに「訂正の履歴へ」が続く
    expect(compact(marks[0].element.parentElement?.textContent ?? '')).toBe('訂正済訂正の履歴へ')
  })

  it('案内の「訂正済」は押せない（button・リンクでなく、focus も受けない）。押しても画面は移らない', async () => {
    const { wrapper } = await mountJournal({ editYear: withCorrected([2]) })

    const [mark] = guideMarks(wrapper)
    expect(mark.element.closest('button, a, [role="button"], [role="link"]')).toBeNull()
    expect(mark.attributes('tabindex')).toBeUndefined()
    expect(mark.attributes('href')).toBeUndefined()

    await click(mark)

    expect(pageTitle(wrapper)).toBe(PAGE_NAME)
  })
})

describe('期間での絞り込み', () => {
  it('2月〜3月の確定した仕訳だけを画面・CSV・印刷に出す', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountJournal({ saveCsv: receiver.saveCsv })
    await chooseMonthRange(wrapper, '2月', '3月')
    expect(shownRows(wrapper)).toEqual(SAMPLE_ROWS.slice(1, 5))
    await exportCsv(wrapper)
    expect(receiver.calls[0].name).toBe(`${SAMPLE_YEAR}年2月〜3月_${SAMPLE_OFFICE_NAME}_仕訳日記帳.csv`)
    expect(csvBody(receiver).map((row) => [row[0], row[6]])).toEqual([['2', '70000'], ['2', '3300'], ['2', ''], ['4', '1320']])
    await click(clickableByName(wrapper.get('main'), PRINT))
    expect(previewRowCells(wrapper).at(-1)?.slice(4, 9)).toEqual(['74,620', '', '', '74,620', '2件'])
  })

  it('月を選ぶと、その月の仕訳だけを出し、合計と件数もその月の分になる', async () => {
    const { wrapper } = await mountJournal()

    await choosePeriod(wrapper, '2月')

    expect(periodText(wrapper)).toBe('期間：2月')
    expect(shownRows(wrapper)).toEqual(SAMPLE_ROWS.slice(1, 4))
    expect(totals(wrapper)).toEqual({ debit: '73,300', credit: '73,300', count: '1件' })
  })

  it('「決算整理」を選べ、決算整理の仕訳だけを出す', async () => {
    const { wrapper } = await mountJournal()

    await choosePeriod(wrapper, '決算整理')

    expect(periodText(wrapper)).toBe('期間：決算整理')
    expect(shownRows(wrapper)).toEqual(SAMPLE_ROWS.slice(7))
    expect(totals(wrapper)).toEqual({ debit: '109,000', credit: '109,000', count: '2件' })
  })
})

describe('勘定科目での絞り込み', () => {
  it('一覧は「すべて」と、選んでいる期間に仕訳のある勘定科目（勘定科目の一覧の順）', async () => {
    const { wrapper } = await mountJournal()

    expect(textOf(accountToggle(wrapper))).toBe('勘定科目：すべて')
    expect(await accountOptions(wrapper)).toEqual([
      'すべて',
      '現金',
      '普通預金',
      '事業主貸',
      '工具器具備品',
      '未払金',
      '売上高',
      '通信費',
      '消耗品費',
      '減価償却費',
      '地代家賃',
    ])

    await choosePeriod(wrapper, '2月')
    expect(await accountOptions(wrapper)).toEqual(['すべて', '現金', '普通預金', '消耗品費', '地代家賃'])

    await choosePeriod(wrapper, '決算整理')
    expect(await accountOptions(wrapper)).toEqual(['すべて', '事業主貸', '工具器具備品', '減価償却費', '地代家賃'])
  })

  it('入力途中の伝票にだけある勘定科目は、一覧に出ない', async () => {
    const { wrapper } = await mountJournal()

    // 6月の伝票は、入力途中の no3（貸方が現金）だけ
    await choosePeriod(wrapper, '6月')

    expect(await accountOptions(wrapper)).toEqual(['すべて'])
  })

  it('勘定科目を選ぶと、その勘定科目を借方か貸方に持つ行だけを出し、「すべて」で全部に戻る', async () => {
    const { wrapper } = await mountJournal()

    await chooseAccount(wrapper, '未払金')
    expect(textOf(accountToggle(wrapper))).toBe('勘定科目：未払金')
    expect(shownRows(wrapper)).toEqual([SAMPLE_ROWS[4], SAMPLE_ROWS[5]])
    expect(totals(wrapper)).toEqual({ debit: '2,640', credit: '2,640', count: '2件' })

    await chooseAccount(wrapper, 'すべて')
    expect(textOf(accountToggle(wrapper))).toBe('勘定科目：すべて')
    expect(shownRows(wrapper)).toEqual(SAMPLE_ROWS)
  })
})

describe('並び順', () => {
  it('はじめは日付順で、入力順を押すと番号の順に、日付順を押すと日付順（決算整理は最後）に戻る', async () => {
    const { wrapper } = await mountJournal({ editYear: withLateEntry })
    const dateOrder = ['9', '1', '2', '2', '2', '4', '5', '6', '7', '8']
    const noOrder = ['1', '2', '2', '2', '4', '5', '6', '7', '8', '9']

    expect(orderButton(wrapper, '日付順').attributes('aria-pressed')).toBe('true')
    expect(orderButton(wrapper, '入力順').attributes('aria-pressed')).toBe('false')
    expect(shownNos(wrapper)).toEqual(dateOrder)

    await click(orderButton(wrapper, '入力順'))
    expect(orderButton(wrapper, '入力順').attributes('aria-pressed')).toBe('true')
    expect(orderButton(wrapper, '日付順').attributes('aria-pressed')).toBe('false')
    expect(shownNos(wrapper)).toEqual(noOrder)

    await click(orderButton(wrapper, '日付順'))
    expect(shownNos(wrapper)).toEqual(dateOrder)
  })
})

describe('行から入力した画面へ移る', () => {
  it('出納帳の仕訳の行を1回クリックすると、入力した行が開き、「戻る」で仕訳日記帳へ戻る', async () => {
    const { wrapper } = await mountJournal({ isEditable: true })

    await clickRow(rowByText(wrapper, '1月分'))

    expect(pageTitle(wrapper)).toBe('出納帳')
    expect(selectedTabName(wrapper).endsWith(compact('普通預金 / A銀行'))).toBe(true)
    expect(fieldIn(rowContaining(wrapper, '1月分'), '摘要').value).toBe('1月分')

    await click(clickableByName(wrapper.get('header'), '戻る'))

    expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    expect(shownRows(wrapper)).toEqual(SAMPLE_ROWS)
  })

  it('摘要の文字を選んだときは画面が移らず、文字の選択が残る', async () => {
    const { wrapper, session } = await mountJournal()
    const showVoucher = vi.spyOn(session, 'showVoucher')
    const description = rowByText(wrapper, '文房具').children[8]
    const selection = document.getSelection()!
    const range = document.createRange()
    range.selectNodeContents(description)
    selection.addRange(range)

    try {
      description.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
      await flushPromises()

      expect(showVoucher).not.toHaveBeenCalled()
      expect(pageTitle(wrapper)).toBe(PAGE_NAME)
      expect(selection.toString()).toBe('文房具')
    } finally {
      selection.removeAllRanges()
    }
  })

  it('ダブルクリックの2回目は、移った先の出納帳で同じ位置にある別の行に届かない', async () => {
    const { wrapper } = await mountJournal({ isEditable: true })
    const press = (target: Element, detail: number): boolean[] =>
      ['mousedown', 'click'].map((type) => target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail })))

    press(rowByText(wrapper, '1月分').children[8], 1)
    await flushPromises()
    expect(pageTitle(wrapper)).toBe('出納帳')

    const other = [...wrapper.get('main').element.querySelectorAll('.book-row')].find((row) => row.querySelector('input') === null && row.querySelector('.row-entry') !== null)!
    expect(press(other, 2)).toEqual([false, false])
    await flushPromises()
    expect(fieldIn(rowContaining(wrapper, '1月分'), '摘要').value).toBe('1月分')

    // 次の1回のクリックは、今までどおり受ける
    expect(press(other, 1)[1]).toBe(true)
  })

  it('振替伝票の行をクリックすると、振替伝票の画面でその伝票を出す（2行目以降の行でも）', async () => {
    const { wrapper } = await mountJournal({ isEditable: true })

    await clickRow(dataRowElements(wrapper)[3])

    expect(pageTitle(wrapper)).toBe('振替伝票')
    expect(filledLines(wrapper)[0]).toEqual(RENT_LINE)
  })

  it('出納帳の伝票の「N番の伝票を開く」で return を押すと、その口座のタブで選んだ行を入力できる', async () => {
    const { wrapper } = await mountJournal({ editYear: withLateEntry, isEditable: true })

    await pressEnter(openVoucherButton(wrapper, 1))

    expect(pageTitle(wrapper)).toBe('出納帳')
    expect(selectedTabName(wrapper).endsWith(compact('普通預金 / A銀行'))).toBe(true)
    const row = rowContaining(wrapper, '1月分')
    expect(tableRows(wrapper).filter((item) => item.querySelector('input') !== null)).toEqual([row])
    expect(fieldIn(row, '摘要').value).toBe('1月分')
  })

  it('伝票のまとまりにフォーカスがあるときに return を押しても、その伝票を入力した画面へ移る', async () => {
    const { wrapper } = await mountJournal({ isEditable: true })

    await pressEnter(voucherGroupOf(rowByText(wrapper, '1月分')))

    expect(pageTitle(wrapper)).toBe('出納帳')
    expect(fieldIn(rowContaining(wrapper, '1月分'), '摘要').value).toBe('1月分')
  })

  it('開ける伝票にだけ、番号の欄に「N番の伝票を開く」の操作が1つずつあり、Tab で止まるのはその操作だけ', async () => {
    const { wrapper } = await mountJournal()
    // 1 出納帳・2 振替（3行）・4 カードの利用・5 カードの引き落とし・6 取り込み・7 按分・8 減価償却
    const names = [1, 2, 4, 5, 6, 7, 8].map(openVoucherName)

    expect(openVoucherNames(wrapper)).toEqual(names)
    expect(tabStopsInTable(wrapper).map((element) => element.getAttribute('aria-label'))).toEqual(names)
    // 操作は番号の欄の中にあり、見える文字は番号のまま
    expect(cellTexts(rowByText(wrapper, '家賃'))[0]).toBe('2')
    expect(openVoucherButton(wrapper, 2).parentElement).toBe(rowByText(wrapper, '家賃').children[0])
  })

  it('勘定科目で絞って伝票の1行目が出ないときも、出した中で最初の行の番号の欄に操作がある', async () => {
    const { wrapper } = await mountJournal()

    await chooseAccount(wrapper, '消耗品費')

    expect(openVoucherNames(wrapper)).toEqual([openVoucherName(2)])
    expect(openVoucherButton(wrapper, 2).parentElement).toBe(rowByText(wrapper, '文房具').children[0])
  })

  it('伝票の行はどれも同じまとまりにあり、別の伝票とは別のまとまり', async () => {
    const { wrapper } = await mountJournal()
    const rows = dataRowElements(wrapper)

    expect(new Set(rows.slice(1, 4).map(voucherGroupOf)).size).toBe(1)
    expect(voucherGroupOf(rows[0])).not.toBe(voucherGroupOf(rows[1]))
  })

  it.each<[string, string]>([
    ['按分', '家賃の家事分'],
    ['減価償却', 'ノートパソコン'],
  ])('%sの伝票は、振替伝票の画面で開く', async (_label, text) => {
    const { wrapper } = await mountJournal()

    await clickRow(rowByText(wrapper, text))

    expect(pageTitle(wrapper)).toBe('振替伝票')
    expect(filledLines(wrapper)[0][6]).toBe(text)
  })

  it.each<[string, string]>([
    ['カードの利用', 'サーバー代'],
    ['カードの引き落とし', 'Aカード'],
  ])('%sの伝票は、クリックでも return でも、カードの画面のそのカードのタブで開く', async (_label, text) => {
    const { wrapper } = await mountJournal()

    await clickRow(rowByText(wrapper, text))
    expect(pageTitle(wrapper)).toBe('カード')
    expect(wrapper.get('main').findAll('[role="tab"][aria-selected="true"]').map((tab) => textOf(tab))).toEqual([compact('⌘1 Aカード')])

    await openPage(wrapper, PAGE_NAME)
    await pressEnter(voucherGroupOf(rowByText(wrapper, text)))
    expect(pageTitle(wrapper)).toBe('カード')
  })
})

describe('書き出し（CSV）', () => {
  it('全部の仕訳を、画面と同じ並びで、決めた名前と形（CRLF、BOM は付けずに渡す）で書き出す。番号・日付・記帳日はどの行にも入れる', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountJournal({ saveCsv: receiver.saveCsv })

    await exportCsv(wrapper)

    expect(receiver.calls.map((call) => call.name)).toEqual([`${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_仕訳日記帳.csv`])
    expect(receiver.calls[0].text.startsWith('\uFEFF')).toBe(false)
    expect(csvBody(receiver)).toEqual([
      ['1', '2024/01/20', '', '', '通信費', '電話', '5500', '普通預金', 'A銀行', '5500', '1月分', '2024/01/21'],
      ['2', '2024/02/29', '', '', '地代家賃', '', '70000', '普通預金', 'A銀行', '70000', '家賃', '2024/01/21'],
      ['2', '2024/02/29', '', '', '消耗品費', '', '3300', '', '', '', '文房具', '2024/01/21'],
      ['2', '2024/02/29', '', '', '', '', '', '現金', '', '3300', '', '2024/01/21'],
      ['4', '2024/03/05', '', '', '通信費', '電話', '1320', '未払金', 'Aカード', '1320', 'サーバー代', '2024/01/21'],
      ['5', '2024/04/30', '', '', '未払金', 'Aカード', '1320', '普通預金', 'A銀行', '1320', 'Aカード', '2024/01/21'],
      ['6', '2024/05/10', '', '', '普通預金', 'B銀行', '110000', '売上高', '', '110000', '見本商店', '2024/01/21'],
      ['7', '2024/12/31', '決算整理', '', '事業主貸', '', '49000', '地代家賃', '', '49000', '家賃の家事分', '2024/01/21'],
      ['8', '2024/12/31', '決算整理', '', '減価償却費', '', '60000', '工具器具備品', '', '60000', 'ノートパソコン', '2024/01/21'],
    ])
  })

  it('絞り込んだ結果を、画面の並びで書き出し、件数と合計が画面と一致する', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountJournal({ editYear: withLateEntry, saveCsv: receiver.saveCsv })
    await chooseAccount(wrapper, '現金')
    await click(orderButton(wrapper, '入力順'))

    await exportCsv(wrapper)

    expectCsvMatchesJournal(wrapper, csvBody(receiver))
  })

  it('期間を変えるたびに、ファイル名に期間を付け、画面と同じ並び・件数・合計で書き出す', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountJournal({ saveCsv: receiver.saveCsv })

    await choosePeriod(wrapper, '1月')
    await exportCsv(wrapper)
    expect(shownNos(wrapper)).toEqual(['1'])
    expect(totals(wrapper)).toEqual({ debit: '5,500', credit: '5,500', count: '1件' })
    expectCsvMatchesJournal(wrapper, csvBody(receiver))

    await choosePeriod(wrapper, '決算整理')
    await exportCsv(wrapper)

    expect(receiver.calls.map((call) => call.name)).toEqual([`${SAMPLE_YEAR}年1月_${SAMPLE_OFFICE_NAME}_仕訳日記帳.csv`, `${SAMPLE_YEAR}年決算整理_${SAMPLE_OFFICE_NAME}_仕訳日記帳.csv`])
    expect(shownNos(wrapper)).toEqual(['7', '8'])
    expect(totals(wrapper)).toEqual({ debit: '109,000', credit: '109,000', count: '2件' })
    expectCsvMatchesJournal(wrapper, parseCsv(receiver.calls[1].text).slice(1))
  })

  it('年度と違う年の記帳日も、年付きの形で書き出す', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountJournal({ editYear: withLateEntry, saveCsv: receiver.saveCsv })

    await exportCsv(wrapper)

    const row = csvBody(receiver).find((item) => item[10] === '架空の売上')
    expect(row?.slice(0, 2)).toEqual(['9', '2024/01/10'])
    expect(row?.[11]).toBe('2025/01/12')
  })

  describe('値の囲み', () => {
    // カンマ・二重引用符を含む摘要と、改行を含む摘要の、2行の振替伝票
    const QUOTED_TEXT = '架空, "見本"'
    const MULTILINE_TEXT = '1行目\n2行目'
    function withSpecialTexts(year: YearFile): YearFile {
      const voucher = addedVoucher('transfer', '2024-03-10', [
        {
          debit: { accountId: ACCOUNT.supplies, accountName: '消耗品費', subAccountId: null, subAccountName: null, amount: 1000 },
          credit: { accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount: 1000 },
          text: QUOTED_TEXT,
        },
        {
          debit: { accountId: ACCOUNT.supplies, accountName: '消耗品費', subAccountId: null, subAccountName: null, amount: 500 },
          credit: { accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount: 500 },
          text: MULTILINE_TEXT,
        },
      ])
      return withLastVoucherNo({ ...year, vouchers: [...year.vouchers, voucher] })
    }

    it('カンマ・二重引用符・改行を含む値は二重引用符で囲み、値の中の改行はそのまま、行の区切りは CRLF', async () => {
      const receiver = csvReceiver()
      const { wrapper } = await mountJournal({ editYear: withSpecialTexts, saveCsv: receiver.saveCsv })

      await exportCsv(wrapper)

      const texts = csvBody(receiver).map((row) => row[10])
      expect(texts).toContain(QUOTED_TEXT)
      expect(texts).toContain(MULTILINE_TEXT)
    })
  })
})

describe('印刷・PDF', () => {
  it('押すと印刷の画面が開き、紙にも「記帳日」の列と、日付の横の「訂正済」「決算整理」の印を出す', async () => {
    const { wrapper } = await mountJournal({ editYear: withCorrected([2, 8]) })

    await click(clickableByName(wrapper.get('main'), PRINT))
    await flushPromises()

    expect(printHeading(wrapper)).toBe(compact('印刷・PDF　仕訳日記帳'))
    const paper = paperText(wrapper)
    expect(paper).toContain('記帳日')
    expect(paper).toContain('2/29訂正済')
    expect(paper).toContain('12/31訂正済決算整理')
    expect(paper).toContain('12/31決算整理')
  })

  it('画面で選んでいる勘定科目と並び順を、印刷の画面の最初の値にし、紙の期間の行に勘定科目を出す', async () => {
    const { wrapper } = await mountJournal()
    await chooseAccount(wrapper, '現金')
    await click(orderButton(wrapper, '入力順'))

    await click(clickableByName(wrapper.get('main'), PRINT))
    await flushPromises()

    expect(selectedText(selectByLabel(wrapper, '勘定科目'))).toBe('現金')
    expect(selectedText(selectByLabel(wrapper, '並び順'))).toBe('入力順')
    expect(paperText(wrapper)).toContain(compact(`${SAMPLE_YEAR}年1月1日 〜 ${SAMPLE_YEAR}年12月31日　勘定科目：現金`))
  })

  it('紙の「記帳日」の欄に、年度と同じ年なら月日だけ、違う年なら年も出す', async () => {
    const { wrapper } = await mountJournal({ editYear: withLateEntry })

    await click(clickableByName(wrapper.get('main'), PRINT))
    await flushPromises()

    // 欄は左から 番号・日付・借方科目・補助科目・借方金額・貸方科目・補助科目・貸方金額・摘要・記帳日
    const rows = previewRowCells(wrapper)
    expect(rows.find((cells) => cells[8] === '架空の売上')?.[9]).toBe('2025/1/12')
    expect(rows.find((cells) => cells[8] === '1月分')?.[9]).toBe('1/21')
  })

  it('入力順で開くと紙の伝票も番号の順で、印刷の画面で「日付順」にすると紙の伝票が日付の順に変わる', async () => {
    const { wrapper } = await mountJournal({ editYear: withLateEntry })
    await click(orderButton(wrapper, '入力順'))

    await click(clickableByName(wrapper.get('main'), PRINT))
    await flushPromises()

    // 紙の番号の欄（伝票の1行目にだけ出る）
    const paperNos = (): string[] =>
      previewRowCells(wrapper)
        .map((cells) => cells[0])
        .filter((no) => no !== '')
    expect(paperNos()).toEqual(['1', '2', '4', '5', '6', '7', '8', '9'])

    await chooseOption(wrapper, '並び順', '日付順')

    // no9 は 1/12 の伝票。決算整理（no7・no8）は最後
    expect(paperNos()).toEqual(['9', '1', '2', '4', '5', '6', '7', '8'])
  })
})

describe('帳簿を変えない', () => {
  it('絞り込み・並べ替え・書き出し・行の選択をしても、帳簿のファイルと伝票と履歴は変わらない', async () => {
    const receiver = csvReceiver()
    const { wrapper, store, storage, folder } = await mountJournal({ editYear: withCorrected([2]), saveCsv: receiver.saveCsv })
    const before = store.year.value
    if (before === null) throw new Error('帳簿を開いていない')
    const fileBefore = await storage.readText(folder, `${SAMPLE_YEAR}.json`)

    await choosePeriod(wrapper, '2月')
    await chooseAccount(wrapper, '消耗品費')
    await click(orderButton(wrapper, '入力順'))
    await exportCsv(wrapper)
    voucherGroupOf(dataRowElements(wrapper)[0]).focus()
    await flushPromises()

    expect(store.year.value?.vouchers).toEqual(before.vouchers)
    expect(store.year.value?.history).toEqual(before.history)
    expect(await storage.readText(folder, `${SAMPLE_YEAR}.json`)).toBe(fileBefore)
  })
})

// 帳簿を開き直したとき・切り替えたときは、出納帳のタブだけになる（要件定義.md 3章「開いた画面のタブ」）。
// この画面へ戻っても、前の帳簿の絞り込み・並び順・札を残さない（order「既にあるもの」）。
describe('帳簿の開き直しと切り替え', () => {
  // 絞り込み・並び順・失敗の札を出したところ
  async function filterAndFail(wrapper: VueWrapper): Promise<void> {
    await choosePeriod(wrapper, '2月')
    await chooseAccount(wrapper, '消耗品費')
    await click(orderButton(wrapper, '入力順'))
    await exportCsv(wrapper)
    expect(mainText(wrapper)).toContain(compact(EXPORT_FAILED))
    expect(shownNos(wrapper)).toEqual(['2'])
  }

  // 開き直した・切り替えたあとは出納帳が出る。この画面へ戻って確かめる
  async function expectCleared(wrapper: VueWrapper): Promise<void> {
    expect(pageTitle(wrapper)).toBe('出納帳')
    await openPage(wrapper, PAGE_NAME)
    expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    expect(periodText(wrapper)).toBe('期間：全期間')
    expect(textOf(accountToggle(wrapper))).toBe('勘定科目：すべて')
    expect(orderButton(wrapper, '日付順').attributes('aria-pressed')).toBe('true')
    expect(mainText(wrapper)).not.toContain(compact(EXPORT_FAILED))
  }

  const failingCsv = async (): Promise<'saved'> => {
    throw new Error('架空の書き込みの失敗')
  }

  // 開き直すとこの画面を閉じるので、前の書き出しの失敗は、出納帳にも、戻ったこの画面にも出ない
  it('書き出している間に同じ帳簿を開き直し、そのあとに書き出しが失敗しても、札を出さない', async () => {
    let rejectSave: (error: Error) => void = () => {
      throw new Error('書き出しが始まっていない')
    }
    const saveCsv: LedgerStorage['saveCsv'] = () =>
      new Promise((_resolve, reject) => {
        rejectSave = reject
      })
    const { wrapper, session, folder } = await mountJournal({ saveCsv })
    await exportCsv(wrapper)

    await session.openBook(folder)
    await flushPromises()
    expect(mainText(wrapper)).not.toContain(compact(EXPORT_FAILED))
    rejectSave(new Error('架空の書き込みの失敗'))
    await flushPromises()

    expect(pageTitle(wrapper)).toBe('出納帳')
    expect(mainText(wrapper)).not.toContain(compact(EXPORT_FAILED))
    await openPage(wrapper, PAGE_NAME)
    expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    expect(mainText(wrapper)).not.toContain(compact(EXPORT_FAILED))
  })

  it('同じ帳簿を開き直すと、絞り込み・並び順・札を残さず、全部の仕訳を日付順で出す', async () => {
    const { wrapper, session, store, folder } = await mountJournal({ saveCsv: failingCsv })
    await filterAndFail(wrapper)
    const openedCount = store.openedCount.value

    await session.openBook(folder)
    await flushPromises()

    expect(store.openedCount.value).toBe(openedCount + 1)
    await expectCleared(wrapper)
    expect(shownRows(wrapper)).toEqual(SAMPLE_ROWS)
  })

  it('別の帳簿に切り替えると、前の帳簿の絞り込みと行を残さず、切り替えた帳簿の仕訳を出す', async () => {
    const { wrapper, session, setup } = await mountJournal({ saveCsv: failingCsv })
    const created = await setup.createLedger({ name: '架空の第二事業所', filing: 'blue', year: SAMPLE_YEAR })
    if (!created.ok) throw new Error('帳簿を作れなかった')
    await filterAndFail(wrapper)

    await session.openBook(created.folder)
    await flushPromises()

    await expectCleared(wrapper)
    expect(shownRows(wrapper)).toEqual([])
    expect(countTexts(wrapper)).toEqual(['0件'])
  })
})
