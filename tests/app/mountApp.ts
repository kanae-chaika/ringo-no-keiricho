// 画面の部品のテスト（happy-dom）で使う、App のマウントと、画面の要素の探し方。
// store とセッションは本物を使い、保存先だけをメモリにする。
import { flushPromises, mount } from '@vue/test-utils'
import type { DOMWrapper } from '@vue/test-utils'
import { parseOfficeFile, parseYearFile, serializeOfficeFile, serializeYearFile } from '@core/io'
import type { YearFile } from '@core/model'
import App from '../../src/App.vue'
import type { LedgerStorage } from '../../src/storage/types'
import { APP_CONTEXT_KEY } from '../../src/stores/appContext'
import { serializeSettings } from '../../src/stores/appSettings'
import { BOOK_WINDOW, createBookWindow } from '../../src/stores/bookWindow'
import { formatDateTime } from '../../src/stores/dateTime'
import type { CreateLedgerInput } from '../../src/stores/ledger'
import { withoutOpening } from '../fixtures/accountLists'
import { sequenceRandom, setupStore } from './support'

// 文字を読み、中の要素を探せるもの（マウントした部品、find・get・findAll で得た要素）。
type Wrapper = {
  text(): string
  findAll(selector: string): DOMWrapper<Element>[]
}

// src/main.ts と同じ順（store とセッションを作って渡し、起動する）で App を出す。
export async function mountApp(storage: LedgerStorage, now: () => Date) {
  const book = await createBookWindow(storage, now, sequenceRandom())
  const { store, session } = book.left
  const wrapper = mount(App, {
    attachTo: document.body,
    global: { provide: { [BOOK_WINDOW as symbol]: book, [APP_CONTEXT_KEY as symbol]: { store, session } } },
  })
  if (book.isMain) await session.start()
  await flushPromises()
  return { wrapper, store, session, book }
}

// 空白と改行を除く。要素の間の空白は、テンプレートの書き方で有無が変わるので、比べるときは除いておく。
export function compact(text: string): string {
  return text.replace(/\s+/g, '')
}

// 画面に出る文字（空白と改行を除いたもの）。
export function textOf(target: { text(): string }): string {
  return compact(target.text())
}

export function tableOfHeading(heading: Element): HTMLElement {
  const table = heading.closest('.sticky-table')
  if (!(table instanceof HTMLElement)) throw new Error('表の見出しを含む表の枠がない')
  return table
}

export function tableBodyOfHeading(heading: Element): HTMLElement {
  const body = tableOfHeading(heading).querySelector(':scope > .sticky-table-body')
  if (!(body instanceof HTMLElement)) throw new Error('表の行の入れ物がない')
  return body
}

// 押せる要素の名前。aria-label があればそれ、なければ中の文字。
function nameOf(target: DOMWrapper<Element>): string {
  return compact(target.attributes('aria-label') ?? target.text())
}

// 名前がちょうど一致する、押せる要素（button・a）。1つでなければ失敗させる。
export function clickableByName(target: Wrapper, name: string): DOMWrapper<Element> {
  const found = target.findAll('button, a').filter((item) => nameOf(item) === compact(name))
  if (found.length !== 1) {
    const names = target.findAll('button, a').map(nameOf)
    throw new Error(`「${name}」という名前の押せる要素が${found.length}個ある（1個のはず）。あるもの: ${names.join(' | ')}`)
  }
  return found[0]
}

export function hasClickable(target: Wrapper, name: string): boolean {
  return target.findAll('button, a').some((item) => nameOf(item) === compact(name))
}

// はじめの画面の、最近開いた帳簿の一覧の行（li）。行の文字は事業所の名前で始まり、年度（「<年>年」）を含む。
// 同じ名前の事業所の、別の年の帳簿と区別できるよう、年度も渡す。1つでなければ失敗させる。
export function recentBookRow(target: Wrapper, officeName: string, year: number): DOMWrapper<Element> {
  const found = target.findAll('li').filter((item) => {
    const text = textOf(item)
    return text.startsWith(compact(officeName)) && text.includes(`${year}年`)
  })
  if (found.length !== 1) throw new Error(`「${officeName}」${year}年の帳簿の行が${found.length}個ある（1個のはず）`)
  return found[0]
}

// 画面にある一覧の行（li）の文字（上から順）。
export function recentBookTexts(target: Wrapper): string[] {
  return target.findAll('li').map((item) => textOf(item))
}

// 一覧の行の、帳簿を開くボタン（行の中の、文字が事業所の名前で始まるボタン）。
export function recentBookOpenButton(target: Wrapper, officeName: string, year: number): DOMWrapper<Element> {
  const buttons = recentBookRow(target, officeName, year)
    .findAll('button')
    .filter((item) => textOf(item).startsWith(compact(officeName)))
  if (buttons.length !== 1) throw new Error(`「${officeName}」${year}年の行に、開くボタンが${buttons.length}個ある（1個のはず）`)
  return buttons[0]
}

// 画面の中のタブ（出納帳の口座・カード）。中身の上の、開いた画面のタブ（main の外）は含めない。
export function tabs(target: Wrapper): DOMWrapper<Element>[] {
  return target.findAll('main [role="tab"]')
}

export function selectedTabName(target: Wrapper): string {
  const selected = tabs(target).filter((tab) => tab.attributes('aria-selected') === 'true')
  if (selected.length !== 1) throw new Error(`選択中のタブが${selected.length}個ある（1個のはず）`)
  return textOf(selected[0])
}

// 文字（空白を除いたもの）の中に、items がこの順で（重ならずに）出てくるか。出てこない最初の項目を返す。すべて出てくれば null。
export function firstMissingInOrder(text: string, items: string[]): string | null {
  let from = 0
  for (const item of items) {
    const index = text.indexOf(compact(item), from)
    if (index === -1) return item
    from = index + compact(item).length
  }
  return null
}

// 押して、そのあとの読み書きと描き直しが終わるまで待つ。
export async function click(target: DOMWrapper<Element>): Promise<void> {
  await target.trigger('click')
  await flushPromises()
}

// 最後に開いた日時の、日付の表示（M月D日）
export function monthDayLabel(date: Date): string {
  return `${date.getMonth() + 1}月${date.getDate()}日`
}

// 保存した時刻の表示（HH:MM）。store が持つ時刻の文字列（この端末の時差つき）と同じ時計で作る。
export function timeLabel(date: Date): string {
  return formatDateTime(date).slice(11, 16)
}

// 帳簿を作った保存先。どの帳簿も最近開いた帳簿の一覧にあり（先に作ったものほど古い）、最後に開いた帳簿は無い（起動しても、はじめの画面のまま）。
// 年度のフォルダの場所は、yearFolderOf(事業所の名前, 年度)。
export async function storageWithLedgers(inputs: CreateLedgerInput[]): Promise<LedgerStorage> {
  const { storage, store } = await setupStore()
  for (const input of inputs) {
    const created = await store.createLedger(input)
    if (!created.ok) throw new Error(`帳簿を作れなかった: ${JSON.stringify(created)}`)
    const opened = await store.openLedger(created.folder)
    if (!opened.ok) throw new Error(`作った帳簿を開けなかった: ${JSON.stringify(opened)}`)
  }
  const settings = store.settings.value
  if (settings === null) throw new Error('アプリの設定を読み込んでいない')
  await storage.writeSettings(serializeSettings({ ...settings, lastBook: null }))
  return storage
}

// 保存先のその年の帳簿のファイルを書き換える（App を出す前の用意）。core/io の検査と書き出しを通す。folder は年度のフォルダの場所。
// 開くときに office.json に合わせて勘定科目が変わらないよう、office.json の勘定科目も同じ内容にする。
export async function editYearFile(storage: LedgerStorage, folder: string, year: number, edit: (current: YearFile) => YearFile): Promise<void> {
  const path = `${year}.json`
  const parsed = parseYearFile(await storage.readText(folder, path))
  if (!parsed.ok) throw new Error(`その年の帳簿のファイルが検査に通らない: ${JSON.stringify(parsed.issues)}`)
  const office = parseOfficeFile(await storage.readText(folder, 'office.json'))
  if (!office.ok) throw new Error(`office.json が検査に通らない: ${JSON.stringify(office.issues)}`)
  const edited = edit(parsed.value)
  const text = serializeYearFile(edited)
  if (!text.ok) throw new Error(`その年の帳簿のファイルを書き出せない: ${JSON.stringify(text.issues)}`)
  await storage.saveText(folder, path, text.value, 'd_aaaaaaaaaaaa')
  const officeText = serializeOfficeFile({ ...office.value, accounts: edited.accounts.map(withoutOpening) })
  await storage.saveText(folder, 'office.json', officeText, 'd_aaaaaaaaaaaa')
}
