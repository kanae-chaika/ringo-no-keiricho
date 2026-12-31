// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { transferInputFromVoucher } from '@core/ledger'
import type { DraftVoucherEntry, HistoryEntry, VoucherEntry, VoucherSnapshot, YearFile } from '@core/model'
import HistoryDateFilterSelect from '../../src/components/HistoryDateFilterSelect.vue'
import type { LedgerStorage } from '../../src/storage/types'
import { ACCOUNT, SAMPLE_OFFICE_NAME, SAMPLE_YEAR, SUB_ACCOUNT } from '../fixtures/sampleBook'
import { blankSide, line as inputLine } from '../fixtures/transferInput'
import { click, clickableByName, compact, firstMissingInOrder, hasClickable, mountApp, textOf, tableBodyOfHeading, tableOfHeading } from './mountApp'
import { setupSampleLedger } from './transferLedger'
import { paperText, previewPageRows, previewRowCells, printHeading, printedPageRows } from './printPage'
import { filledLines, openPage } from './transferPage'

enableAutoUnmount(afterEach)

// 訂正・削除の履歴の画面（order「作るもの」「人が決めたこと」「判断の基準」「確認」、要件定義.md 5.10、docs/design/Rireki.dc.html）。
// 本物の store と画面で、見本の帳簿（tests/fixtures/sampleBook.ts。2024年。今日は 2024-12-12）に、架空の履歴を足して開く。
//
// 足す履歴（上が新しい。番号の 9 は、今の帳簿に無い伝票）:
//   H 2024/12/5 17:05  確定の解除 上書き
//   G 2024/12/5 17:00  帳簿の確定 取り込み
//   F 2024/12/2 9:00   名前の変更 バックアップ  通信費 / 電話 → 通信費 / 架空の電話
//   E 2024/12/1 9:00   開始残高   自動          普通預金 / A銀行 800,000 → 900,000
//   I 2024/11/20 16:45 no4 復元 入力            カードの利用（入力した画面が無い）3/5
//   D 2024/11/15 10:01 no9 削除 入力            入力途中の 1/22「打ち合わせ」
//   C 2024/11/15 10:00 no9 訂正 やり直し        1/22「打ち合わせ」の借方の科目を空にして、入力途中に戻した
//   B 2024/11/2 8:00   no1 訂正 取り消し        出納帳 1/20 → 1/21、貸方の補助科目 A銀行 → B銀行
//   A 2024/10/20 14:30 no2 訂正 入力            振替伝票 2/29（3行）の、2行目の摘要 文房具 → 事務用品
//   J 2024/10/3 9:05   no8 訂正 自動            減価償却（決算整理）12/31 の、借方2行の金額

const NOW = (): Date => new Date('2024-12-12T09:30:00+09:00')
const PAGE_NAME = '訂正・削除の履歴'
const EMPTY = '訂正・削除の履歴はまだありません'
const NO_RESULT = '条件に合う履歴はありません'
const CLEAR = '絞り込みをやめる'
const EXPORT = '書き出し（CSV）'
const PRINT = '印刷・PDF'
const EXPORT_FAILED = '書き出せませんでした'
const OPERATED = '操作した日'
const VOUCHER_DATE = '取引の日付'
const NO_FIELD = '番号'
const HEADINGS = ['操作した日時', '番号', '種類', '方法', '変更前', '変更後']
const CSV_HEADER = '操作した日時,番号,種類,方法,変更前,変更後'
const CSV_NAME = `${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_訂正・削除の履歴.csv`
const DEVICE_ID = 'd_4h8s2k9w1m3p'

const CASHBOOK_ID = 'v_4k8m2x6c1v9n' // no1 出納帳
const RENT_ID = 'v_7m3x9c2v5n1k' // no2 振替伝票
const CARD_USE_ID = 'v_9n5m1x7c3v8k' // no4 カードの利用
const DEPRECIATION_ID = 'v_3m9x5c1v6n8k' // no8 減価償却
const GONE_ID = 'v_aaaaaaaaaaa9' // no9 帳簿に無い

// 振替伝票の画面で、no2 の伝票の1行目に見える値
const RENT_LINE = ['地代家賃', '', '70000', '普通預金', 'A銀行', '70000', '家賃']

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
type Change = DistributiveOmit<HistoryEntry, 'seq' | 'by' | 'batch'>
type Line = VoucherSnapshot['lines'][number]

const BANK_A = { id: SUB_ACCOUNT.bankA, name: 'A銀行' }
const BANK_B = { id: SUB_ACCOUNT.bankB, name: 'B銀行' }
const PHONE = { id: SUB_ACCOUNT.phone, name: '電話' }
const CARD_A = { id: SUB_ACCOUNT.cardA, name: 'Aカード' }

function side(accountId: string, accountName: string, amount: number, sub: { id: string; name: string } | null = null): VoucherEntry {
  return { accountId, accountName, subAccountId: sub?.id ?? null, subAccountName: sub?.name ?? null, amount }
}

const noAccount = (amount: number): DraftVoucherEntry => ({ accountId: null, accountName: null, subAccountId: null, subAccountName: null, amount })
const line = (debit: Line['debit'], credit: Line['credit'], text: string): Line => ({ debit, credit, text })

function snapshot(date: string, lines: Line[], flags: Partial<Pick<VoucherSnapshot, 'draft' | 'closing'>> = {}): VoucherSnapshot {
  return { date, closing: false, draft: false, enteredAt: '2024-01-21T10:02:11+09:00', businessPercent: null, lines, ...flags }
}

const CASH = (amount: number) => side(ACCOUNT.cash, '現金', amount)
const SUPPLIES = (amount: number) => side(ACCOUNT.supplies, '消耗品費', amount)

const rentWith = (secondText: string) =>
  snapshot('2024-02-29', [
    line(side(ACCOUNT.rent, '地代家賃', 70000), side(ACCOUNT.ordinaryDeposit, '普通預金', 70000, BANK_A), '家賃'),
    line(SUPPLIES(3300), null, secondText),
    line(null, CASH(3300), ''),
  ])
const phoneBill = (date: string, bank: { id: string; name: string }) =>
  snapshot(date, [line(side(ACCOUNT.communication, '通信費', 5500, PHONE), side(ACCOUNT.ordinaryDeposit, '普通預金', 5500, bank), '1月分')])
const MEETING = snapshot('2024-01-22', [line(SUPPLIES(3300), CASH(3300), '打ち合わせ')])
const MEETING_DRAFT = snapshot('2024-01-22', [line(noAccount(3300), CASH(3300), '打ち合わせ')], { draft: true })
const depreciation = (main: number, owner: number) =>
  snapshot(
    '2024-12-31',
    [
      line(side(ACCOUNT.depreciation, '減価償却費', main), side(ACCOUNT.equipment, '工具器具備品', 60000), 'ノートパソコン'),
      line(side(ACCOUNT.ownerDraw, '事業主貸', owner), null, ''),
    ],
    { closing: true },
  )
const SERVER = snapshot('2024-03-05', [line(side(ACCOUNT.communication, '通信費', 1320, PHONE), side(ACCOUNT.unpaid, '未払金', 1320, CARD_A), 'サーバー代')])

// 古い順
const CHANGES: Change[] = [
  { at: '2024-10-03T09:05:00+09:00', cause: 'auto', target: 'voucher', action: 'edit', id: DEPRECIATION_ID, no: 8, before: depreciation(48000, 12000), after: depreciation(54000, 6000) },
  { at: '2024-10-20T14:30:00+09:00', cause: 'input', target: 'voucher', action: 'edit', id: RENT_ID, no: 2, before: rentWith('文房具'), after: rentWith('事務用品') },
  { at: '2024-11-02T08:00:00+09:00', cause: 'undo', target: 'voucher', action: 'edit', id: CASHBOOK_ID, no: 1, before: phoneBill('2024-01-20', BANK_A), after: phoneBill('2024-01-21', BANK_B) },
  { at: '2024-11-15T10:00:00+09:00', cause: 'redo', target: 'voucher', action: 'edit', id: GONE_ID, no: 9, before: MEETING, after: MEETING_DRAFT },
  { at: '2024-11-15T10:01:00+09:00', cause: 'input', target: 'voucher', action: 'delete', id: GONE_ID, no: 9, before: MEETING_DRAFT, after: null },
  { at: '2024-11-20T16:45:00+09:00', cause: 'input', target: 'voucher', action: 'restore', id: CARD_USE_ID, no: 4, before: null, after: SERVER },
  { at: '2024-12-01T09:00:00+09:00', cause: 'auto', target: 'opening', action: 'edit', id: SUB_ACCOUNT.bankA, no: null, before: { name: 'A銀行', opening: 800000 }, after: { name: 'A銀行', opening: 900000 } },
  { at: '2024-12-02T09:00:00+09:00', cause: 'restoreBackup', target: 'account', action: 'edit', id: SUB_ACCOUNT.phone, no: null, before: { name: '電話' }, after: { name: '架空の電話' } },
  { at: '2024-12-05T17:00:00+09:00', cause: 'import', target: 'year', action: 'close', id: null, no: null, before: null, after: null },
  { at: '2024-12-05T17:05:00+09:00', cause: 'conflict', target: 'year', action: 'reopen', id: null, no: null, before: null, after: null },
]

// 画面の行の、操作した日時（上の表の A〜J）
const AT = {
  H: '2024/12/517:05',
  G: '2024/12/517:00',
  F: '2024/12/29:00',
  E: '2024/12/19:00',
  I: '2024/11/2016:45',
  D: '2024/11/1510:01',
  C: '2024/11/1510:00',
  B: '2024/11/28:00',
  A: '2024/10/2014:30',
  J: '2024/10/39:05',
} as const
type RowKey = keyof typeof AT
const ALL_ROWS: RowKey[] = ['H', 'G', 'F', 'E', 'I', 'D', 'C', 'B', 'A', 'J']

function withHistory(year: YearFile, changes: Change[]): YearFile {
  const history = changes.map((change, index) => ({ seq: index + 1, by: DEVICE_ID, batch: null, ...change })) as HistoryEntry[]
  const lastVoucherNo = Math.max(year.lastVoucherNo, ...history.map((entry) => entry.no ?? 0))
  return { ...year, lastVoucherNo, history }
}

type MountOptions = {
  changes?: Change[]
  now?: () => Date
  saveCsv?: LedgerStorage['saveCsv']
}

// 見本の帳簿に履歴を足して開き、メニューからこの画面を出す
async function mountHistory(options: MountOptions = {}) {
  const { storage: inner, folder, store: setup } = await setupSampleLedger({ editYear: (year) => withHistory(year, options.changes ?? CHANGES) })
  const storage: LedgerStorage = options.saveCsv === undefined ? inner : { ...inner, saveCsv: options.saveCsv }
  const mounted = await mountApp(storage, options.now ?? NOW)
  await mounted.session.openBook(folder)
  await flushPromises()
  await openPage(mounted.wrapper, PAGE_NAME)
  return { ...mounted, storage, folder, setup }
}

let scrollIntoView: MockInstance<Element['scrollIntoView']>

beforeEach(() => {
  // 番号から出納帳を開いたときに使う（happy-dom には無い）
  scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
})
afterEach(() => {
  scrollIntoView.mockRestore()
})

const pageTitle = (wrapper: VueWrapper): string => textOf(wrapper.get('main').get('h1'))

// ---- 表の読み方 ----

// 表の見出しの行。子の文字をつなぐと、見出しの名前の並びになる要素（変更前と変更後は、1つの子にまとめてあってもよい）。無ければ null。
function headerRow(wrapper: VueWrapper): Element | null {
  const found = wrapper
    .get('main')
    .findAll('*')
    .map((item) => item.element)
    .filter((element) => element.children.length >= 5 && compact(Array.from(element.children, (cell) => cell.textContent ?? '').join('')) === HEADINGS.join(''))
  if (found.length > 1) throw new Error(`表の見出しの行が${found.length}個ある（1個のはず）`)
  return found[0] ?? null
}

// 表の行（上から順）。見出しの行と同じ数の欄があるもの。表が無ければ空。
function rowElements(wrapper: VueWrapper): Element[] {
  const header = headerRow(wrapper)
  if (header === null) return []
  return Array.from(tableBodyOfHeading(header).children).filter(
    (element) => element.tagName === header.tagName && element.children.length === header.children.length,
  )
}

type HistoryCells = { at: Element; no: Element; kind: Element; cause: Element; before: Element; after: Element }

function cellsOf(row: Element): HistoryCells {
  const cells = Array.from(row.children)
  // 変更前と変更後を、1つの子（2つの列）にまとめてある形
  const [before, after] = cells.length === 5 ? Array.from(cells[4].children) : [cells[4], cells[5]]
  if (before === undefined || after === undefined) throw new Error('行に変更前と変更後の列が無い')
  return { at: cells[0], no: cells[1], kind: cells[2], cause: cells[3], before, after }
}

// 文字（空白を除く）。太字（b・strong の中）の所は [ ] で囲む。続けて太字の所は1つにまとめる
function markedText(node: Node, isBold = false): string {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = compact(node.textContent ?? '')
    return text === '' ? '' : isBold ? `[${text}]` : text
  }
  const isBoldHere = isBold || (node instanceof Element && (node.tagName === 'B' || node.tagName === 'STRONG'))
  return Array.from(node.childNodes, (child) => markedText(child, isBoldHere)).join('')
}

// 変更前・変更後の欄の行（上から順）。行ごとに、文字と太字の所
function contentLines(cell: Element): string[] {
  const lines = Array.from(cell.children)
  if (lines.length === 0) return compact(cell.textContent ?? '') === '' ? [] : [compact(cell.textContent ?? '')]
  return lines.map((item) => markedText(item).replaceAll('][', ''))
}

type ShownRow = { at: string; no: string; kind: string; cause: string; before: string[]; after: string[] }

function shownRows(wrapper: VueWrapper): ShownRow[] {
  return rowElements(wrapper).map((row) => {
    const cells = cellsOf(row)
    return {
      at: compact(cells.at.textContent ?? ''),
      no: compact(cells.no.textContent ?? ''),
      kind: compact(cells.kind.textContent ?? ''),
      cause: compact(cells.cause.textContent ?? ''),
      before: contentLines(cells.before),
      after: contentLines(cells.after),
    }
  })
}

// 出ている行が、上の表のどれか（上から順）
function shownKeys(wrapper: VueWrapper): RowKey[] {
  return shownRows(wrapper).map((row) => {
    const key = (Object.keys(AT) as RowKey[]).find((item) => AT[item] === row.at)
    if (key === undefined) throw new Error(`知らない日時の行: ${row.at}`)
    return key
  })
}

function rowOf(wrapper: VueWrapper, key: RowKey): Element {
  const found = rowElements(wrapper).filter((row) => compact(cellsOf(row).at.textContent ?? '') === AT[key])
  if (found.length !== 1) throw new Error(`${key} の行が${found.length}個ある（1個のはず）`)
  return found[0]
}

// 行の番号の列にある、押せる要素
function noLinks(wrapper: VueWrapper, key: RowKey): DOMWrapper<Element>[] {
  const cell = cellsOf(rowOf(wrapper, key)).no
  return wrapper.findAll('a, button').filter((item) => cell.contains(item.element))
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

// ---- 絞り込みの部品 ----

function filterGroup(wrapper: VueWrapper, name: typeof OPERATED | typeof VOUCHER_DATE): Omit<DOMWrapper<Element>, 'exists'> {
  return wrapper.get('main').get(`[role="group"][aria-label="${name}"]`)
}

// 「操作した日：すべて」などのボタン
function filterToggle(wrapper: VueWrapper, name: typeof OPERATED | typeof VOUCHER_DATE): DOMWrapper<Element> {
  const found = filterGroup(wrapper, name)
    .findAll('button')
    .filter((item) => textOf(item).startsWith(`${name}：`))
  if (found.length !== 1) throw new Error(`「${name}：」のボタンが${found.length}個ある（1個のはず）`)
  return found[0]
}

const toggleText = (wrapper: VueWrapper, name: typeof OPERATED | typeof VOUCHER_DATE): string => textOf(filterToggle(wrapper, name))

async function chooseDateFilter(wrapper: VueWrapper, name: typeof OPERATED | typeof VOUCHER_DATE, option: 'すべて' | '月ごと' | '期間を指定'): Promise<void> {
  await click(filterToggle(wrapper, name))
  const found = filterGroup(wrapper, name)
    .findAll('[role="menuitemradio"]')
    .filter((item) => textOf(item) === option)
  if (found.length !== 1) throw new Error(`「${option}」の項目が${found.length}個ある（1個のはず）`)
  await click(found[0])
}

function stepButton(wrapper: VueWrapper, name: typeof OPERATED | typeof VOUCHER_DATE, step: '前の月' | '次の月'): DOMWrapper<Element> {
  return clickableByName(filterGroup(wrapper, name), step)
}

const isDisabled = (button: DOMWrapper<Element>): boolean => button.attributes('disabled') !== undefined

// 入力の欄の名前。aria-label、label の for の順に見る
function fieldNameOf(element: Element): string {
  const label = element.getAttribute('aria-label')
  if (label !== null) return compact(label)
  const id = element.getAttribute('id')
  const labelled = id === null ? null : document.querySelector(`label[for="${id}"]`)
  return compact((labelled ?? element.closest('label'))?.textContent ?? '')
}

function fieldsNamed(wrapper: VueWrapper, name: string): DOMWrapper<HTMLInputElement>[] {
  return wrapper
    .get('main')
    .findAll('input')
    .filter((item) => fieldNameOf(item.element) === compact(name))
}

function field(wrapper: VueWrapper, name: string): DOMWrapper<HTMLInputElement> {
  const found = fieldsNamed(wrapper, name)
  if (found.length !== 1) throw new Error(`「${name}」の欄が${found.length}個ある（1個のはず）`)
  return found[0]
}

async function typeInto(wrapper: VueWrapper, name: string, text: string): Promise<void> {
  const target = field(wrapper, name)
  await target.setValue(text)
  await target.trigger('change')
  await flushPromises()
}

const rangeStart = (name: typeof OPERATED | typeof VOUCHER_DATE) => `${name}の始めの日`
const rangeEnd = (name: typeof OPERATED | typeof VOUCHER_DATE) => `${name}の終わりの日`

const mainText = (wrapper: VueWrapper): string => textOf(wrapper.get('main'))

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

// ----

describe('メニューから開く', () => {
  it('帳票のいちばん下の「訂正・削除の履歴」を押すと、この画面が出る', async () => {
    const { wrapper } = await mountHistory()

    const menu = wrapper
      .get('nav')
      .findAll('button, a')
      .map((item) => textOf(item))
    expect(menu.slice(menu.indexOf('年間推移試算表'), menu.indexOf('資産管理台帳'))).toEqual(['年間推移試算表', PAGE_NAME])
    expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    expect(mainText(wrapper)).not.toContain('この画面はまだありません')
  })
})

describe('一覧', () => {
  it('全部の種類と方法の履歴が、新しい操作を上にして、5.10 の言葉で出る。件数も出る', async () => {
    const { wrapper } = await mountHistory()

    expect(shownRows(wrapper).map((row) => [row.at, row.no, row.kind, row.cause])).toEqual([
      [AT.H, '', '確定の解除', '上書き'],
      [AT.G, '', '帳簿の確定', '取り込み'],
      [AT.F, '', '名前の変更', 'バックアップ'],
      [AT.E, '', '開始残高', '自動'],
      [AT.I, '4', '復元', '入力'],
      [AT.D, '9', '削除', '入力'],
      [AT.C, '9', '訂正', 'やり直し'],
      [AT.B, '1', '訂正', '取り消し'],
      [AT.A, '2', '訂正', '入力'],
      [AT.J, '8', '訂正', '自動'],
    ])
    expect(countTexts(wrapper)).toEqual(['10件'])
  })

  it('帳簿の確定と確定の解除は、番号・変更前・変更後が空', async () => {
    const { wrapper } = await mountHistory()

    for (const key of ['G', 'H'] as const) {
      const cells = cellsOf(rowOf(wrapper, key))
      expect([cells.no, cells.before, cells.after].map((cell) => compact(cell.textContent ?? ''))).toEqual(['', '', ''])
    }
  })

  it('履歴がまだ無い帳簿では「訂正・削除の履歴はまだありません」を出す', async () => {
    const { wrapper } = await mountHistory({ changes: [] })

    expect(mainText(wrapper)).toContain(compact(EMPTY))
    expect(shownRows(wrapper)).toEqual([])
    expect(mainText(wrapper)).not.toContain(compact(NO_RESULT))
  })
})

// 変わった所は [ ] で囲んで表す（太字）。札（入力途中・決算整理）は日付の後ろ、補助科目は「親 / 名前」、無い側は「（なし）」。
describe('変更前・変更後の見せ方と太字', () => {
  it.each<[string, RowKey, string[], string[]]>([
    [
      '日付と補助科目が変わった出納帳の伝票は、日付と、補助科目を含む名前だけが太字',
      'B',
      ['[1/20]1月分', '借方通信費/電話5,500', '貸方[普通預金/A銀行]5,500'],
      ['[1/21]1月分', '借方通信費/電話5,500', '貸方[普通預金/B銀行]5,500'],
    ],
    [
      '3行の伝票は、日付の行 → 借方を伝票の行の順に全部 → 貸方。2行目の摘要は科目名の後ろに添え、変わった摘要だけが太字',
      'A',
      ['2/29家賃', '借方地代家賃70,000', '借方消耗品費[（文房具）]3,300', '貸方普通預金/A銀行70,000', '貸方現金3,300'],
      ['2/29家賃', '借方地代家賃70,000', '借方消耗品費[（事務用品）]3,300', '貸方普通預金/A銀行70,000', '貸方現金3,300'],
    ],
    [
      '決算整理の伝票は日付の後ろに札を出し、変わった金額だけが太字',
      'J',
      ['12/31決算整理ノートパソコン', '借方減価償却費[48,000]', '借方事業主貸[12,000]', '貸方工具器具備品60,000'],
      ['12/31決算整理ノートパソコン', '借方減価償却費[54,000]', '借方事業主貸[6,000]', '貸方工具器具備品60,000'],
    ],
    [
      '入力途中に戻した伝票は、札を出し、空にした科目を「（なし）」として太字にする。札は太字にしない',
      'C',
      ['1/22打ち合わせ', '借方[消耗品費]3,300', '貸方現金3,300'],
      ['1/22入力途中打ち合わせ', '借方[（なし）]3,300', '貸方現金3,300'],
    ],
    ['削除は、変更後が「（なし）」で、太字は無い', 'D', ['1/22入力途中打ち合わせ', '借方（なし）3,300', '貸方現金3,300'], ['（なし）']],
    ['復元は、変更前が「（なし）」で、太字は無い', 'I', ['（なし）'], ['3/5サーバー代', '借方通信費/電話1,320', '貸方未払金/Aカード1,320']],
    ['補助科目の開始残高は、「親 / 名前」と金額を出し、金額だけが太字', 'E', ['普通預金/A銀行[800,000]'], ['普通預金/A銀行[900,000]']],
    ['補助科目の名前の変更は、「親 / 名前」を出して太字にする', 'F', ['[通信費/電話]'], ['[通信費/架空の電話]']],
  ])('%s', async (_label, key, before, after) => {
    const { wrapper } = await mountHistory()

    const row = shownRows(wrapper)[ALL_ROWS.indexOf(key)]
    expect(row.at).toBe(AT[key])
    expect(row.before).toEqual(before)
    expect(row.after).toEqual(after)
  })

  it('振替伝票を入力途中に戻して、2行目より後に摘要だけの行を残すと、変更後の欄の貸方の行のあとに「（摘要）」だけを太字で出す', async () => {
    const { wrapper, store } = await mountHistory({ changes: [] })
    const rent = store.year.value?.vouchers.find((voucher) => voucher.id === RENT_ID)
    if (rent === undefined) throw new Error('no2 の振替伝票が無い')
    const input = transferInputFromVoucher(rent)
    const [first, ...rest] = input.lines

    // 1行目の借方の科目を空にして入力途中に戻し、最後に摘要だけの行を足す
    const saved = store.saveTransferVoucher({
      voucherId: RENT_ID,
      input: { ...input, lines: [{ ...first, debit: { ...first.debit, accountId: null } }, ...rest, inputLine(blankSide(), blankSide(), '架空のメモ')] },
    })
    await flushPromises()

    expect(saved).toMatchObject({ draft: true })
    const rows = shownRows(wrapper)
    expect(rows).toHaveLength(1)
    expect(rows[0].before).toEqual(['2/29家賃', '借方[地代家賃]70,000', '借方消耗品費（文房具）3,300', '貸方普通預金/A銀行70,000', '貸方現金3,300'])
    expect(rows[0].after).toEqual(['2/29入力途中家賃', '借方[（なし）]70,000', '借方消耗品費（文房具）3,300', '貸方普通預金/A銀行70,000', '貸方現金3,300', '[（架空のメモ）]'])
  })
})

describe('番号から開く', () => {
  it('出納帳の伝票の番号を押すと、出納帳の画面へ移る', async () => {
    const { wrapper } = await mountHistory()

    const links = noLinks(wrapper, 'B')
    expect(links.map((item) => textOf(item))).toEqual(['1'])
    await click(links[0])

    expect(pageTitle(wrapper)).toBe('出納帳')
  })

  it('振替伝票の番号を押すと、振替伝票の画面で、その伝票を出す', async () => {
    const { wrapper } = await mountHistory()

    const links = noLinks(wrapper, 'A')
    expect(links.map((item) => textOf(item))).toEqual(['2'])
    await click(links[0])

    expect(pageTitle(wrapper)).toBe('振替伝票')
    expect(filledLines(wrapper)[0]).toEqual(RENT_LINE)
  })

  it('カードの伝票の番号を押すと、カードの画面へ移る', async () => {
    const { wrapper } = await mountHistory()

    const links = noLinks(wrapper, 'I')
    expect(links.map((item) => textOf(item))).toEqual(['4'])
    await click(links[0])

    expect(pageTitle(wrapper)).toBe('カード')
  })

  it.each<[string, RowKey, string]>([
    ['消した伝票（今の帳簿に無い）', 'C', '9'],
    ['消した伝票の削除の履歴', 'D', '9'],
  ])('%sの番号は、押せない文字で出す', async (_label, key, no) => {
    const { wrapper } = await mountHistory()

    expect(compact(cellsOf(rowOf(wrapper, key)).no.textContent ?? '')).toBe(no)
    expect(noLinks(wrapper, key)).toEqual([])
  })
})

describe('操作した日で絞り込む', () => {
  it('「月ごと」は今日の月から始まり、‹ › で、最も古い履歴の月から今日の月まで移れる', async () => {
    const { wrapper } = await mountHistory()

    await chooseDateFilter(wrapper, OPERATED, '月ごと')
    expect(toggleText(wrapper, OPERATED)).toBe('操作した日：12月')
    expect(shownKeys(wrapper)).toEqual(['H', 'G', 'F', 'E'])
    expect(isDisabled(stepButton(wrapper, OPERATED, '次の月'))).toBe(true)

    await click(stepButton(wrapper, OPERATED, '前の月'))
    expect(toggleText(wrapper, OPERATED)).toBe('操作した日：11月')
    expect(shownKeys(wrapper)).toEqual(['I', 'D', 'C', 'B'])

    await click(stepButton(wrapper, OPERATED, '前の月'))
    expect(toggleText(wrapper, OPERATED)).toBe('操作した日：10月')
    expect(shownKeys(wrapper)).toEqual(['A', 'J'])
    expect(isDisabled(stepButton(wrapper, OPERATED, '前の月'))).toBe(true)
    expect(isDisabled(stepButton(wrapper, OPERATED, '次の月'))).toBe(false)
  })

  it('年度と違う年の月は「2025年1月」の形で出し、翌年の今日の月まで移れる', async () => {
    const { wrapper } = await mountHistory({
      now: () => new Date('2025-01-15T09:30:00+09:00'),
      changes: [
        { at: '2024-12-20T10:00:00+09:00', cause: 'input', target: 'account', action: 'edit', id: ACCOUNT.cash, no: null, before: { name: '現金' }, after: { name: '架空の現金' } },
        { at: '2025-01-10T10:00:00+09:00', cause: 'input', target: 'account', action: 'edit', id: ACCOUNT.cash, no: null, before: { name: '架空の現金' }, after: { name: '現金' } },
      ],
    })

    await chooseDateFilter(wrapper, OPERATED, '月ごと')
    expect(toggleText(wrapper, OPERATED)).toBe('操作した日：2025年1月')
    expect(shownRows(wrapper).map((row) => row.at)).toEqual(['2025/1/1010:00'])
    expect(isDisabled(stepButton(wrapper, OPERATED, '次の月'))).toBe(true)

    await click(stepButton(wrapper, OPERATED, '前の月'))
    expect(toggleText(wrapper, OPERATED)).toBe('操作した日：12月')
    expect(shownRows(wrapper).map((row) => row.at)).toEqual(['2024/12/2010:00'])
    expect(isDisabled(stepButton(wrapper, OPERATED, '前の月'))).toBe(true)
  })

  it('履歴が無ければ、移れるのは今日の月だけ', async () => {
    const { wrapper } = await mountHistory({ changes: [] })

    await chooseDateFilter(wrapper, OPERATED, '月ごと')

    expect(toggleText(wrapper, OPERATED)).toBe('操作した日：12月')
    expect(isDisabled(stepButton(wrapper, OPERATED, '前の月'))).toBe(true)
    expect(isDisabled(stepButton(wrapper, OPERATED, '次の月'))).toBe(true)
  })

  it('画面を開いたまま月が変わってから「月ごと」を選ぶと、選んだ時点の今日の月から始まり、そこまで移れる', async () => {
    let current = NOW()
    const receiver = csvReceiver()
    const { wrapper } = await mountHistory({ now: () => current, saveCsv: receiver.saveCsv })
    expect(toggleText(wrapper, OPERATED)).toBe('操作した日：すべて')
    expect(shownKeys(wrapper)).toEqual(ALL_ROWS)

    // 帳簿を開き直さずに、時計だけを翌月へ進める
    current = new Date('2025-01-15T09:30:00+09:00')
    await chooseDateFilter(wrapper, OPERATED, '月ごと')

    expect(toggleText(wrapper, OPERATED)).toBe('操作した日：2025年1月')
    expect(shownRows(wrapper)).toEqual([])
    expect(mainText(wrapper)).toContain(compact(NO_RESULT))
    expect(isDisabled(stepButton(wrapper, OPERATED, '次の月'))).toBe(true)
    await exportCsv(wrapper)
    expect(parseCsv(receiver.calls[0].text)).toEqual([CSV_HEADER.split(',')])

    await click(stepButton(wrapper, OPERATED, '前の月'))
    expect(toggleText(wrapper, OPERATED)).toBe('操作した日：12月')
    expect(shownKeys(wrapper)).toEqual(['H', 'G', 'F', 'E'])
    expect(isDisabled(stepButton(wrapper, OPERATED, '次の月'))).toBe(false)
  })

  it('「期間を指定」は、2つの日付の欄に正しい日付が入ってから、その期間（両端を含む）で絞り込む', async () => {
    const { wrapper } = await mountHistory()

    await chooseDateFilter(wrapper, OPERATED, '期間を指定')
    expect(toggleText(wrapper, OPERATED)).toBe('操作した日：期間を指定')
    // 欄の読み上げ名は、部品の中の「日付」ではなく、渡した名前になる
    expect(fieldsNamed(wrapper, '日付')).toEqual([])

    await typeInto(wrapper, rangeStart(OPERATED), '11/15')
    expect(shownKeys(wrapper)).toEqual(ALL_ROWS)

    await typeInto(wrapper, rangeEnd(OPERATED), '11/20')
    expect(shownKeys(wrapper)).toEqual(['I', 'D', 'C'])
  })

  it('年度の翌年の日付は、年付きの形（2025/1/5）で入れられる', async () => {
    const { wrapper } = await mountHistory({
      now: () => new Date('2025-01-15T09:30:00+09:00'),
      changes: [
        { at: '2024-12-20T10:00:00+09:00', cause: 'input', target: 'account', action: 'edit', id: ACCOUNT.cash, no: null, before: { name: '現金' }, after: { name: '架空の現金' } },
        { at: '2025-01-10T10:00:00+09:00', cause: 'input', target: 'account', action: 'edit', id: ACCOUNT.cash, no: null, before: { name: '架空の現金' }, after: { name: '現金' } },
      ],
    })
    await chooseDateFilter(wrapper, OPERATED, '期間を指定')

    await typeInto(wrapper, rangeStart(OPERATED), '2025/1/5')
    await typeInto(wrapper, rangeEnd(OPERATED), '2025/1/31')

    expect(shownRows(wrapper).map((row) => row.at)).toEqual(['2025/1/1010:00'])
  })

  // Issue 旧#73 の2「出すとき」。存在しない日付（間違い）は、欄を離れたときに出し、打っている途中には出さない
  it('存在しない日付は、打っている間は理由を出さず、欄を離れると今あるエラーの文言を出す。その日付では絞り込まない', async () => {
    const { wrapper } = await mountHistory()
    await chooseDateFilter(wrapper, OPERATED, '期間を指定')
    const start = field(wrapper, rangeStart(OPERATED))

    start.element.focus()
    await typeInto(wrapper, rangeStart(OPERATED), '2/30')
    expect(mainText(wrapper)).not.toContain(compact('日付を修正してください。'))
    expect(field(wrapper, rangeStart(OPERATED)).classes()).not.toContain('has-error')

    start.element.blur()
    await flushPromises()
    await typeInto(wrapper, rangeEnd(OPERATED), '11/20')

    const alerts = wrapper.get('main').findAll('[role="alert"]')
    expect(alerts.map((item) => compact(item.text()))).toEqual([compact('2月30日はありません。日付を修正してください。')])
    expect(alerts[0].classes()).toContain('error-text')
    expect(field(wrapper, rangeStart(OPERATED)).classes()).toContain('has-error')
    expect(shownKeys(wrapper)).toEqual(ALL_ROWS)
  })

  it('離れて出た理由は、同じ欄でまた打ち始めると消え、離れるとまた出る。正しい日付にして離れると消える', async () => {
    const { wrapper } = await mountHistory()
    await chooseDateFilter(wrapper, OPERATED, '期間を指定')
    const start = () => field(wrapper, rangeStart(OPERATED)).element
    const message = compact('2月30日はありません。日付を修正してください。')
    const alertTexts = () => wrapper.get('main').findAll('[role="alert"]').map((item) => compact(item.text()))
    start().focus()
    await typeInto(wrapper, rangeStart(OPERATED), '2/30')
    start().blur()
    await flushPromises()
    expect(alertTexts()).toEqual([message])

    start().focus()
    await typeInto(wrapper, rangeStart(OPERATED), '2/3')
    await typeInto(wrapper, rangeStart(OPERATED), '2/30')
    expect(alertTexts()).toEqual([])
    start().blur()
    await flushPromises()
    expect(alertTexts()).toEqual([message])

    start().focus()
    await typeInto(wrapper, rangeStart(OPERATED), '2/3')
    start().blur()
    await flushPromises()
    expect(alertTexts()).toEqual([])
  })

  it('2つの欄が同じ存在しない日付なら、同じ文言を欄ごとに1つずつ出し、Vue の警告を出さない', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const { wrapper } = await mountHistory()
      await chooseDateFilter(wrapper, OPERATED, '期間を指定')

      field(wrapper, rangeStart(OPERATED)).element.focus()
      await typeInto(wrapper, rangeStart(OPERATED), '2/31')
      // 打ち終えて欄を離れてから（理由は、欄を離れてから出すため）
      field(wrapper, rangeStart(OPERATED)).element.blur()
      await flushPromises()
      // Vue が key の重なりを調べるのは、2つの欄の理由が一度に入れ替わるとき。欄を1つずつ打つのでは確かめられないので、値をまとめて変える
      const operated = wrapper.findAllComponents(HistoryDateFilterSelect).find((item) => item.props('label') === OPERATED)
      if (operated === undefined) throw new Error(`「${OPERATED}」の選択が無い`)
      operated.vm.$emit('update:modelValue', { type: 'range', fromText: '2/30', toText: '2/30' })
      await flushPromises()

      const message = compact('2月30日はありません。日付を修正してください。')
      const alerts = wrapper.get('main').findAll('[role="alert"]').map((item) => compact(item.text()))
      expect(alerts).toEqual([message, message])
      expect(warn).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })

  it('始めの日が終わりの日より後なら、0件として「条件に合う履歴はありません」を出す', async () => {
    const { wrapper } = await mountHistory()
    await chooseDateFilter(wrapper, OPERATED, '期間を指定')

    await typeInto(wrapper, rangeStart(OPERATED), '12/1')
    await typeInto(wrapper, rangeEnd(OPERATED), '11/1')

    expect(shownRows(wrapper)).toEqual([])
    expect(mainText(wrapper)).toContain(compact(NO_RESULT))
  })
})

describe('取引の日付で絞り込む', () => {
  it('「月ごと」は年度の1月から始まり、‹ › で1月〜12月を移る。変更前か変更後のどちらかの日付が合えば出し、日付の無い履歴は出さない', async () => {
    const { wrapper } = await mountHistory()

    await chooseDateFilter(wrapper, VOUCHER_DATE, '月ごと')
    expect(toggleText(wrapper, VOUCHER_DATE)).toBe('取引の日付：1月')
    // B は変更前が1/20、変更後が1/21
    expect(shownKeys(wrapper)).toEqual(['D', 'C', 'B'])
    expect(isDisabled(stepButton(wrapper, VOUCHER_DATE, '前の月'))).toBe(true)

    await click(stepButton(wrapper, VOUCHER_DATE, '次の月'))
    expect(toggleText(wrapper, VOUCHER_DATE)).toBe('取引の日付：2月')
    expect(shownKeys(wrapper)).toEqual(['A'])

    for (let month = 3; month <= 12; month++) await click(stepButton(wrapper, VOUCHER_DATE, '次の月'))
    expect(toggleText(wrapper, VOUCHER_DATE)).toBe('取引の日付：12月')
    expect(shownKeys(wrapper)).toEqual(['J'])
    expect(isDisabled(stepButton(wrapper, VOUCHER_DATE, '次の月'))).toBe(true)
  })

  it('「期間を指定」でも、日付の無い履歴（開始残高・名前の変更・年度）は出さない', async () => {
    const { wrapper } = await mountHistory()
    await chooseDateFilter(wrapper, VOUCHER_DATE, '期間を指定')
    expect(toggleText(wrapper, VOUCHER_DATE)).toBe('取引の日付：期間を指定')

    await typeInto(wrapper, rangeStart(VOUCHER_DATE), '1/1')
    await typeInto(wrapper, rangeEnd(VOUCHER_DATE), '12/31')

    expect(shownKeys(wrapper)).toEqual(['I', 'D', 'C', 'B', 'A', 'J'])
  })
})

describe('番号で絞り込む', () => {
  it.each([
    ['半角', '9'],
    ['全角', '９'],
  ])('%sの番号の、伝票の履歴だけを出す', async (_label, input) => {
    const { wrapper } = await mountHistory()

    await typeInto(wrapper, NO_FIELD, input)

    expect(shownKeys(wrapper)).toEqual(['D', 'C'])
    expect(countTexts(wrapper)).toEqual(['2件'])
  })

  it('数字として読めない値は、どの番号にも合わないものとして「条件に合う履歴はありません」を出す', async () => {
    const { wrapper } = await mountHistory()

    await typeInto(wrapper, NO_FIELD, 'abc')

    expect(shownRows(wrapper)).toEqual([])
    expect(mainText(wrapper)).toContain(compact(NO_RESULT))
  })
})

describe('絞り込みの組み合わせと「絞り込みをやめる」', () => {
  it('3つの条件を組み合わせると、すべてに合う履歴だけを出す', async () => {
    const { wrapper } = await mountHistory()

    await chooseDateFilter(wrapper, OPERATED, '月ごと')
    await click(stepButton(wrapper, OPERATED, '前の月'))
    await chooseDateFilter(wrapper, VOUCHER_DATE, '月ごと')
    expect(shownKeys(wrapper)).toEqual(['D', 'C', 'B'])

    await typeInto(wrapper, NO_FIELD, '1')
    expect(shownKeys(wrapper)).toEqual(['B'])

    await typeInto(wrapper, NO_FIELD, '2')
    expect(shownRows(wrapper)).toEqual([])
    expect(mainText(wrapper)).toContain(compact(NO_RESULT))
  })

  it('絞り込んでいる間に押すと、全部の条件と打ちかけの値を外して、全件に戻る', async () => {
    const { wrapper } = await mountHistory()
    expect(hasClickable(wrapper.get('main'), CLEAR)).toBe(false)

    await chooseDateFilter(wrapper, OPERATED, '期間を指定')
    await typeInto(wrapper, rangeStart(OPERATED), '11/1')
    await chooseDateFilter(wrapper, VOUCHER_DATE, '月ごと')
    await typeInto(wrapper, NO_FIELD, '9')

    await click(clickableByName(wrapper.get('main'), CLEAR))

    expect(shownKeys(wrapper)).toEqual(ALL_ROWS)
    expect(toggleText(wrapper, OPERATED)).toBe('操作した日：すべて')
    expect(toggleText(wrapper, VOUCHER_DATE)).toBe('取引の日付：すべて')
    expect(field(wrapper, NO_FIELD).element.value).toBe('')
    expect(fieldsNamed(wrapper, rangeStart(OPERATED))).toEqual([])
    expect(hasClickable(wrapper.get('main'), CLEAR)).toBe(false)
  })

  it('「期間を指定」を選んでも、両方の欄に正しい日付が入るまでは出さない', async () => {
    const { wrapper } = await mountHistory()

    // 欄が空
    await chooseDateFilter(wrapper, OPERATED, '期間を指定')
    expect(hasClickable(wrapper.get('main'), CLEAR)).toBe(false)
    expect(shownKeys(wrapper)).toEqual(ALL_ROWS)

    // 片方だけ
    await typeInto(wrapper, rangeStart(OPERATED), '11/15')
    expect(hasClickable(wrapper.get('main'), CLEAR)).toBe(false)
    expect(shownKeys(wrapper)).toEqual(ALL_ROWS)

    // 両方とも正しい日付
    await typeInto(wrapper, rangeEnd(OPERATED), '11/20')
    expect(hasClickable(wrapper.get('main'), CLEAR)).toBe(true)
    expect(shownKeys(wrapper)).toEqual(['I', 'D', 'C'])

    // 存在しない日付
    await typeInto(wrapper, rangeStart(OPERATED), '2/30')
    expect(hasClickable(wrapper.get('main'), CLEAR)).toBe(false)
    expect(shownKeys(wrapper)).toEqual(ALL_ROWS)
  })

  it('始めの日が終わりの日より後の期間は、絞り込んでいるものとして出す', async () => {
    const { wrapper } = await mountHistory()
    await chooseDateFilter(wrapper, OPERATED, '期間を指定')

    await typeInto(wrapper, rangeStart(OPERATED), '12/1')
    await typeInto(wrapper, rangeEnd(OPERATED), '11/1')

    expect(hasClickable(wrapper.get('main'), CLEAR)).toBe(true)
    expect(mainText(wrapper)).toContain(compact(NO_RESULT))
  })

  it.each([OPERATED, VOUCHER_DATE] as const)('%sの「月ごと」は、選んだだけで絞り込んでいるものとして出す', async (name) => {
    const { wrapper } = await mountHistory()

    await chooseDateFilter(wrapper, name, '月ごと')

    expect(hasClickable(wrapper.get('main'), CLEAR)).toBe(true)
  })

  it('取引の日付の「期間を指定」も、両方の欄に正しい日付が入ってから出す', async () => {
    const { wrapper } = await mountHistory()
    await chooseDateFilter(wrapper, VOUCHER_DATE, '期間を指定')

    await typeInto(wrapper, rangeStart(VOUCHER_DATE), '1/1')
    expect(hasClickable(wrapper.get('main'), CLEAR)).toBe(false)

    await typeInto(wrapper, rangeEnd(VOUCHER_DATE), '1/31')
    expect(hasClickable(wrapper.get('main'), CLEAR)).toBe(true)
  })

  it.each([
    ['読める番号', '9'],
    ['数字として読めない値', 'abc'],
  ])('番号の欄だけでも、%sが入っていれば出し、空に戻すと出さない', async (_label, input) => {
    const { wrapper } = await mountHistory()

    await typeInto(wrapper, NO_FIELD, input)
    expect(hasClickable(wrapper.get('main'), CLEAR)).toBe(true)

    await typeInto(wrapper, NO_FIELD, '')
    expect(hasClickable(wrapper.get('main'), CLEAR)).toBe(false)
    expect(shownKeys(wrapper)).toEqual(ALL_ROWS)
  })
})

describe('書き出し（CSV）', () => {
  it('絞り込んだ結果を、画面と同じ並びと内容で、決めた名前と形（CRLF、BOM は付けずに渡す）で書き出す', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountHistory({ saveCsv: receiver.saveCsv })
    await typeInto(wrapper, NO_FIELD, '9')

    await exportCsv(wrapper)

    expect(receiver.calls.map((call) => call.name)).toEqual([CSV_NAME])
    const { text } = receiver.calls[0]
    expect(text.startsWith('\uFEFF')).toBe(false)
    expect(parseCsv(text)).toEqual([
      CSV_HEADER.split(','),
      ['2024/11/15 10:01', '9', '削除', '入力', '2024/01/22 入力途中 打ち合わせ\n借方 （なし） 3300\n貸方 現金 3300', '（なし）'],
      [
        '2024/11/15 10:00',
        '9',
        '訂正',
        'やり直し',
        '2024/01/22 打ち合わせ\n借方 消耗品費 3300\n貸方 現金 3300',
        '2024/01/22 入力途中 打ち合わせ\n借方 （なし） 3300\n貸方 現金 3300',
      ],
    ])
  })

  it('絞り込んでいないときは、全部の履歴を画面と同じ順で書き出す', async () => {
    const receiver = csvReceiver()
    const { wrapper } = await mountHistory({ saveCsv: receiver.saveCsv })

    await exportCsv(wrapper)

    const [header, ...rows] = parseCsv(receiver.calls[0].text)
    expect(header).toEqual(CSV_HEADER.split(','))
    expect(rows.map((row) => row.slice(1, 4))).toEqual(shownRows(wrapper).map((row) => [row.no, row.kind, row.cause]))
    expect(rows.map((row) => row[0])).toEqual([
      '2024/12/05 17:05',
      '2024/12/05 17:00',
      '2024/12/02 9:00',
      '2024/12/01 9:00',
      '2024/11/20 16:45',
      '2024/11/15 10:01',
      '2024/11/15 10:00',
      '2024/11/02 8:00',
      '2024/10/20 14:30',
      '2024/10/03 9:05',
    ])
  })
})

describe('印刷・PDF', () => {
  async function openPrintPage(wrapper: VueWrapper): Promise<void> {
    await click(clickableByName(wrapper.get('main'), PRINT))
    await flushPromises()
  }

  it('押すと印刷の画面が開き、画面で絞り込んでいる条件のまま、同じ並びで紙に出す。期間の行に条件を並べる', async () => {
    const { wrapper } = await mountHistory()
    const allAts = shownRows(wrapper).map((row) => row.at)
    await typeInto(wrapper, NO_FIELD, '9')
    const filteredAts = shownRows(wrapper).map((row) => row.at)
    expect(filteredAts.length).toBeGreaterThan(0)
    expect(filteredAts.length).toBeLessThan(allAts.length)

    await openPrintPage(wrapper)

    expect(printHeading(wrapper)).toBe(compact('印刷・PDF　訂正・削除の履歴'))
    const paper = paperText(wrapper)
    expect(paper).toContain(compact('操作した日：すべて　取引の日付：すべて　番号：9'))
    const positions = filteredAts.map((at) => paper.indexOf(at))
    expect(positions.every((position) => position >= 0)).toBe(true)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
    for (const at of allAts.filter((item) => !filteredAts.includes(item))) {
      expect(paper).not.toContain(at)
    }
  })

  it('絞り込みが無ければ、期間の行は年度だけ', async () => {
    const { wrapper } = await mountHistory()

    await openPrintPage(wrapper)

    const paper = paperText(wrapper)
    expect(paper).toContain(`${SAMPLE_YEAR}年`)
    expect(paper).not.toContain('操作した日：')
  })

  // 紙の履歴の、操作した日時の欄（履歴1件の1行目にだけ出る）
  function paperAts(wrapper: VueWrapper): string[] {
    return previewRowCells(wrapper)
      .map((cells) => cells[0])
      .filter((at) => at !== '')
  }

  it('「操作した日」を月ごとに絞って開くと、期間の行に操作した日の月を出し、紙の履歴が画面の一覧と合う', async () => {
    const { wrapper } = await mountHistory()
    await chooseDateFilter(wrapper, OPERATED, '月ごと')
    const shownAts = shownRows(wrapper).map((row) => row.at)
    expect(shownAts).toEqual([AT.H, AT.G, AT.F, AT.E])

    await openPrintPage(wrapper)

    expect(paperText(wrapper)).toContain(compact(`操作した日：${SAMPLE_YEAR}年12月　取引の日付：すべて`))
    expect(paperAts(wrapper)).toEqual(shownAts)
  })

  it('「取引の日付」を月ごとに絞って開くと、期間の行に取引の日付の月を出し、紙の履歴が画面の一覧と合う', async () => {
    const { wrapper } = await mountHistory()
    await chooseDateFilter(wrapper, VOUCHER_DATE, '月ごと')
    const shownAts = shownRows(wrapper).map((row) => row.at)
    expect(shownAts).toEqual([AT.D, AT.C, AT.B])

    await openPrintPage(wrapper)

    expect(paperText(wrapper)).toContain(compact(`操作した日：すべて　取引の日付：${SAMPLE_YEAR}年1月`))
    expect(paperAts(wrapper)).toEqual(shownAts)
  })

  describe('履歴1件が1ページに収まらないとき', () => {
    // 紙の本文の高さと行の高さを差し替える（happy-dom では高さが測れないため）。本文は 100
    const BODY_HEIGHT = 100
    let rowHeight = 30
    let rects: MockInstance<Element['getBoundingClientRect']>

    beforeEach(() => {
      rects = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const height = this.hasAttribute('data-print-body') ? BODY_HEIGHT : this.hasAttribute('data-print-row') ? rowHeight : 0
        return new DOMRect(0, 0, 0, height)
      })
    })
    afterEach(() => {
      rects.mockRestore()
    })

    // 5行の振替伝票の訂正（5行目の金額 5,000 → 5,500）。変更前・変更後の欄は、日付の行・借方5行・貸方5行の11行
    const fiveLines = (last: number) => snapshot('2024-02-29', [1000, 2000, 3000, 4000, last].map((amount) => line(SUPPLIES(amount), CASH(amount), '架空の買い物')))
    const LONG_CHANGE: Change = { at: '2024-10-20T14:30:00+09:00', cause: 'input', target: 'voucher', action: 'edit', id: RENT_ID, no: 2, before: fiveLines(5000), after: fiveLines(5500) }
    const ROWS = [
      '2024/10/2014:30|2|訂正|入力|2/29架空の買い物|2/29架空の買い物',
      '||||借方消耗品費1,000|借方消耗品費1,000',
      '||||借方消耗品費2,000|借方消耗品費2,000',
      '||||借方消耗品費3,000|借方消耗品費3,000',
      '||||借方消耗品費4,000|借方消耗品費4,000',
      '||||借方消耗品費5,000|借方消耗品費5,500',
      '||||貸方現金1,000|貸方現金1,000',
      '||||貸方現金2,000|貸方現金2,000',
      '||||貸方現金3,000|貸方現金3,000',
      '||||貸方現金4,000|貸方現金4,000',
      '||||貸方現金5,000|貸方現金5,500',
    ]

    it('見本と印刷・PDF 用のページのどちらも、行と行の間で分け、変更前・変更後の最後の明細まで元の順で1回ずつ出す', async () => {
      rowHeight = 30
      const { wrapper } = await mountHistory({ changes: [LONG_CHANGE] })

      await openPrintPage(wrapper)

      const printed = printedPageRows(wrapper)
      expect(printed).toEqual([ROWS.slice(0, 3), ROWS.slice(3, 6), ROWS.slice(6, 9), ROWS.slice(9)])
      expect(await previewPageRows(wrapper)).toEqual(printed)
    })

    it('1ページに収まる履歴1件は、分けずに同じページにまとめる', async () => {
      // 11行で 99
      rowHeight = 9
      const { wrapper } = await mountHistory({ changes: [LONG_CHANGE, { ...LONG_CHANGE, at: '2024-10-21T09:00:00+09:00' }] })

      await openPrintPage(wrapper)

      const printed = printedPageRows(wrapper)
      // 新しい操作（10/21）が上。2件目は1ページ目の空きに入れず、次のページへ送る
      expect(printed).toEqual([[ROWS[0].replace('2024/10/2014:30', '2024/10/219:00'), ...ROWS.slice(1)], ROWS])
      expect(await previewPageRows(wrapper)).toEqual(printed)
    })
  })
})

// 表の下の案内（Issue 旧#31「変える文言」の訂正・削除の履歴、docs/design/Rireki.dc.html）
describe('表の下の案内', () => {
  it('「変わった所は太字です」と「番号クリック 入力した画面へ」を出し、「修正も削除もできない」は出さない', async () => {
    const { wrapper } = await mountHistory()

    expect(firstMissingInOrder(mainText(wrapper), ['変わった所は太字です。', '番号クリック 入力した画面へ'])).toBeNull()
    for (const old of ['番号を押すと、その伝票を入力した画面へ', 'この履歴は、修正も削除もできない']) {
      expect(mainText(wrapper)).not.toContain(compact(old))
    }
  })
})

describe('修正・削除の操作が無い', () => {
  it('表の中には入力の欄が無く、押せるものは伝票の番号だけ。この画面で操作しても、帳簿の履歴と伝票は変わらない', async () => {
    const receiver = csvReceiver()
    const { wrapper, store } = await mountHistory({ saveCsv: receiver.saveCsv })
    const before = store.year.value
    if (before === null) throw new Error('帳簿を開いていない')

    const header = headerRow(wrapper)
    if (header === null) throw new Error('表が無い')
    const table = tableOfHeading(header)
    expect(table.querySelectorAll('input, textarea, select, [contenteditable]')).toHaveLength(0)
    const pressable = Array.from(table.querySelectorAll('a, button, [role="button"]'), (element) => compact(element.textContent ?? ''))
    expect(pressable.every((text) => /^\d+$/.test(text))).toBe(true)

    await chooseDateFilter(wrapper, OPERATED, '月ごと')
    await click(stepButton(wrapper, OPERATED, '前の月'))
    await typeInto(wrapper, NO_FIELD, '9')
    await exportCsv(wrapper)
    await click(clickableByName(wrapper.get('main'), CLEAR))

    expect(store.year.value?.history).toEqual(before.history)
    expect(store.year.value?.vouchers).toEqual(before.vouchers)
  })
})

// 帳簿を開き直したとき・切り替えたときは、出納帳のタブだけになる（要件定義.md 3章「開いた画面のタブ」）。
// この画面へ戻っても、前の帳簿の絞り込み・打ちかけの値・札を残さない（order「判断の基準」）。
describe('帳簿の開き直しと切り替え', () => {
  // 絞り込み・打ちかけの期間・失敗の札を出したところ
  async function filterAndFail(wrapper: VueWrapper): Promise<void> {
    await chooseDateFilter(wrapper, OPERATED, '期間を指定')
    await typeInto(wrapper, rangeStart(OPERATED), '11/1')
    await chooseDateFilter(wrapper, VOUCHER_DATE, '月ごと')
    await typeInto(wrapper, NO_FIELD, '9')
    await exportCsv(wrapper)
    expect(mainText(wrapper)).toContain(compact(EXPORT_FAILED))
    expect(shownKeys(wrapper)).toEqual(['D', 'C'])
  }

  // 開き直した・切り替えたあとは出納帳が出る。この画面へ戻って確かめる
  async function expectCleared(wrapper: VueWrapper): Promise<void> {
    expect(pageTitle(wrapper)).toBe('出納帳')
    await openPage(wrapper, PAGE_NAME)
    expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    expect(toggleText(wrapper, OPERATED)).toBe('操作した日：すべて')
    expect(toggleText(wrapper, VOUCHER_DATE)).toBe('取引の日付：すべて')
    expect(fieldsNamed(wrapper, rangeStart(OPERATED))).toEqual([])
    expect(field(wrapper, NO_FIELD).element.value).toBe('')
    expect(hasClickable(wrapper.get('main'), CLEAR)).toBe(false)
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
    const { wrapper, session, folder } = await mountHistory({ saveCsv })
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

  it('同じ帳簿を開き直すと、絞り込みと打ちかけの値と札を残さず、全件を出す', async () => {
    const { wrapper, session, store, folder } = await mountHistory({ saveCsv: failingCsv })
    await filterAndFail(wrapper)
    const openedCount = store.openedCount.value

    await session.openBook(folder)
    await flushPromises()

    expect(store.openedCount.value).toBe(openedCount + 1)
    await expectCleared(wrapper)
    expect(shownKeys(wrapper)).toEqual(ALL_ROWS)
  })

  it('別の帳簿に切り替えると、前の帳簿の絞り込みと履歴を残さず、切り替えた帳簿の履歴を出す', async () => {
    const { wrapper, session, setup } = await mountHistory({ saveCsv: failingCsv })
    const created = await setup.createLedger({ name: '架空の第二事業所', filing: 'blue', year: SAMPLE_YEAR })
    if (!created.ok) throw new Error('帳簿を作れなかった')
    await filterAndFail(wrapper)

    await session.openBook(created.folder)
    await flushPromises()

    await expectCleared(wrapper)
    expect(shownRows(wrapper)).toEqual([])
    expect(mainText(wrapper)).toContain(compact(EMPTY))
  })
})

// ほかの画面から、番号で絞り込んだ状態で開く口（session.showVoucherHistory）。仕訳日記帳の「訂正済」から開くことは
// tests/app/journal-page.test.ts で確かめ、ここでは関数を直に呼ぶ。
describe('番号で絞り込んだ状態で開く', () => {
  it('ほかの画面から開くと、その番号で絞り込んだ状態で出す', async () => {
    const { wrapper, session } = await mountHistory()
    await openPage(wrapper, '出納帳')

    session.showVoucherHistory(9)
    await flushPromises()

    expect(pageTitle(wrapper)).toBe(PAGE_NAME)
    expect(field(wrapper, NO_FIELD).element.value).toBe('9')
    expect(shownKeys(wrapper)).toEqual(['D', 'C'])
    expect(hasClickable(wrapper.get('main'), CLEAR)).toBe(true)
  })

  it('指定は1回だけ使い、ほかの画面へ移ってからメニューで開き直すと、絞り込まない', async () => {
    const { wrapper, session } = await mountHistory()
    session.showVoucherHistory(9)
    await flushPromises()

    await openPage(wrapper, '出納帳')
    await openPage(wrapper, PAGE_NAME)

    expect(field(wrapper, NO_FIELD).element.value).toBe('')
    expect(shownKeys(wrapper)).toEqual(ALL_ROWS)
  })

  it('この画面を出しているときに別の番号で開くと、その番号で絞り込み直す', async () => {
    const { wrapper, session } = await mountHistory()
    await typeInto(wrapper, NO_FIELD, '1')
    await chooseDateFilter(wrapper, OPERATED, '月ごと')

    session.showVoucherHistory(2)
    await flushPromises()

    expect(field(wrapper, NO_FIELD).element.value).toBe('2')
    expect(toggleText(wrapper, OPERATED)).toBe('操作した日：すべて')
    expect(shownKeys(wrapper)).toEqual(['A'])
  })
})
