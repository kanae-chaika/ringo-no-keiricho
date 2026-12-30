// 出納帳の入力の画面のテスト（happy-dom）で使う、欄の探し方とキーの押し方。
// 欄は、利用者に見える名前（日付・相手科目・補助科目・摘要・収入・支出）で探す。
// キーは、いま入力している欄（document.activeElement）に送る。tab で進んだ先は、入力している欄の名前で確かめる。
import { flushPromises } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { parseYearFile } from '@core/io'
import type { YearFile } from '@core/model'
import type { LedgerStorage } from '../../src/storage/types'
import type { LedgerStore } from '../../src/stores/ledger'
import { compact, textOf, tableBodyOfHeading } from './mountApp'

export type FieldName = '日付' | '相手科目' | '補助科目' | '摘要' | '収入' | '支出'

const COLUMN_LABELS = ['番号', '日付', '相手科目', '補助科目', '摘要', '収入', '支出', '残高']

// 入力の欄の名前。aria-label、label の for、欄を包む label の順に見る。
function fieldNameOf(element: Element): string {
  const label = element.getAttribute('aria-label')
  if (label !== null) return compact(label)
  const id = element.getAttribute('id')
  const labelled = id === null ? null : document.querySelector(`label[for="${id}"]`)
  return compact((labelled ?? element.closest('label'))?.textContent ?? '')
}

// 表の見出しの行。子の文字が、見出しの名前と並びどおりに一致する要素。
function headerRow(wrapper: VueWrapper): Element {
  const header = wrapper
    .get('main')
    .findAll('div')
    .find((element) => {
      const cells = Array.from(element.element.children)
      return cells.length === COLUMN_LABELS.length && cells.every((cell, index) => compact(cell.textContent ?? '') === COLUMN_LABELS[index])
    })
  if (header === undefined) throw new Error('表の見出しの行がありません')
  return header.element
}

// 表の、見出しの行のあとに並ぶ要素（開始残高の行、伝票の行、新しい行）。
export function tableRows(wrapper: VueWrapper): Element[] {
  const rows: Element[] = []
  for (let row = tableBodyOfHeading(headerRow(wrapper)).firstElementChild; row !== null; row = row.nextElementSibling) rows.push(row)
  return rows
}

// その文字を含む行。1つでなければ失敗させる。
export function rowContaining(wrapper: VueWrapper, text: string): Element {
  const found = tableRows(wrapper).filter((row) => rowText(row).includes(compact(text)))
  if (found.length !== 1) throw new Error(`「${text}」を含む行が${found.length}個ある（1個のはず）`)
  return found[0]
}

// 行に見えている文字（空白を除く）。入力の欄は、入っている値を読む。
export function rowText(row: Element): string {
  const values = Array.from(row.querySelectorAll('input')).map((input) => input.value)
  return compact(`${row.textContent ?? ''}${values.join('')}`)
}

// 行の、入っている値として見えている文字と、薄く見せている値（入力の欄の placeholder）。
export function rowTextWithPlaceholders(row: Element): string {
  const placeholders = Array.from(row.querySelectorAll('input')).map((input) => input.getAttribute('placeholder') ?? '')
  return compact(`${rowText(row)}${placeholders.join('')}`)
}

// 表の行を「見出しの名前 → 同じ位置のセルの文字」にして読む（入力していない行に使う）。
export function rowByColumn(row: Element): Record<string, string> {
  const cells = Array.from(row.children)
  return Object.fromEntries(COLUMN_LABELS.map((label, index) => [label, compact(cells[index]?.textContent ?? '')]))
}

// 表より前（タブ・期間・見出しの数値）の文字
export function headingText(wrapper: VueWrapper): string {
  const text = textOf(wrapper.get('main'))
  return text.slice(0, text.indexOf('番号'))
}

// 行の中の、その名前の入力の欄。1つでなければ失敗させる。
export function fieldIn(row: Element, name: FieldName): HTMLInputElement {
  const found = Array.from(row.querySelectorAll('input')).filter((input) => fieldNameOf(input) === name)
  if (found.length !== 1) throw new Error(`行の中に「${name}」の入力の欄が${found.length}個ある（1個のはず）`)
  return found[0]
}

// いちばん下の行（新しい行）
export function newRow(wrapper: VueWrapper): Element {
  const row = tableRows(wrapper).at(-1)
  if (row === undefined) throw new Error('表に行がありません')
  return row
}

// 行を押して、入力できる状態にする。
export async function clickRow(row: Element): Promise<void> {
  row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  await flushPromises()
}

// 欄に入る（フォーカスを移す）。
export async function focusField(input: HTMLInputElement): Promise<void> {
  input.focus()
  await flushPromises()
}

// 表の外（ヘッダーの「仕訳を検索」のボタン）へ移って、入力している行を離れる。書きかけの行は、tab と ↓ では離れられないため
export async function leaveTable(wrapper: VueWrapper): Promise<void> {
  wrapper.get<HTMLButtonElement>('header .search').element.focus()
  await flushPromises()
}

// 新しい行の日付の欄に入る。
export async function focusNewRow(wrapper: VueWrapper): Promise<void> {
  await clickRow(newRow(wrapper))
  await focusField(fieldIn(newRow(wrapper), '日付'))
}

// いま入力している欄
export function activeField(): HTMLInputElement {
  const active = document.activeElement
  if (!(active instanceof HTMLInputElement)) throw new Error(`入力の欄にフォーカスがない（いまあるのは ${active?.tagName ?? 'なし'}）`)
  return active
}

// いま入力している欄の名前。入力の欄にフォーカスがなければ空文字。
export function activeFieldName(): string {
  const active = document.activeElement
  return active instanceof HTMLInputElement ? fieldNameOf(active) : ''
}

// いま入力している欄に、文字を打つ（欄の中身を、その文字にする）。
export async function typeText(text: string): Promise<void> {
  const input = activeField()
  input.value = text
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await flushPromises()
}

export type KeyModifiers = { shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; repeat?: boolean }

// Date.now() が、呼んだときより進むまで待つ。
async function waitForNextMillisecond(): Promise<void> {
  const start = Date.now()
  while (Date.now() <= start) await new Promise((resolve) => setTimeout(resolve, 0))
}

// いま入力している欄（なければ body）に、キーのイベントを送る。
// Vue のテンプレートの @keydown は、付けたのと同じミリ秒のイベントを、外側の要素では受け取らない（イベントの _vts と付けた時刻を比べる）。
// 行に入った直後に送るキーも行のキーの処理に届くよう、ミリ秒が進んでから送る。
async function dispatchKey(event: KeyboardEvent): Promise<void> {
  await waitForNextMillisecond()
  ;(document.activeElement ?? document.body).dispatchEvent(event)
  await flushPromises()
}

// いま入力している欄（なければ body）で、キーを押す。
export async function press(key: string, modifiers: KeyModifiers = {}): Promise<KeyboardEvent> {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...modifiers })
  await dispatchKey(event)
  return event
}

// 日本語の変換中のキーの届き方。isComposing が真のもの、isComposing が偽で keyCode が 229 のもの。
export type ComposingKind = 'isComposing' | 'keyCode229'

// いま入力している欄で、日本語の変換中にキーを押す（変換の確定の return など）。
export async function pressComposing(key: string, kind: ComposingKind, modifiers: KeyModifiers = {}): Promise<KeyboardEvent> {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...modifiers, isComposing: kind === 'isComposing' })
  if (kind === 'keyCode229') Object.defineProperty(event, 'keyCode', { value: 229 })
  await dispatchKey(event)
  return event
}

// 変換のイベント。happy-dom の CompositionEvent は data を持たないので、ここで付ける
function compositionEvent(type: 'compositionstart' | 'compositionupdate' | 'compositionend', data: string): Event {
  return Object.defineProperty(new Event(type, { bubbles: true }), 'data', { value: data })
}

// いま入力している欄に、日本語入力がオンのまま文字を打つ（変換中の文字として、欄の値の後ろに入る）。
// 変換中に欄のフォーカスが外れたら、ブラウザと同じように、その文字のまま変換を終わらせる。
export async function typeComposing(text: string): Promise<void> {
  const input = activeField()
  const before = input.value
  input.dispatchEvent(compositionEvent('compositionstart', ''))
  const endComposition = (): void => {
    input.value = `${before}${text}`
    input.dispatchEvent(compositionEvent('compositionend', text))
  }
  input.addEventListener('blur', endComposition, { once: true })
  input.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, data: text, isComposing: true }))
  input.value = `${before}${text}`
  input.dispatchEvent(compositionEvent('compositionupdate', text))
  input.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, isComposing: true }))
  // 変換中の文字への応答は、文字が欄に入り終わったあと（次のタイマー）に起きる
  await new Promise((resolve) => setTimeout(resolve, 0))
  await flushPromises()
}

// いま入力している欄で、日本語入力の変換を始める（まだ確定しない）。変換中の文字が、欄の値の後ろに入る。
// 確定は confirmComposition で送る。欄を離れても、自分では変換を終わらせない（typeComposing との違い）。
export async function startComposing(text: string): Promise<void> {
  const input = activeField()
  const value = `${input.value}${text}`
  input.dispatchEvent(compositionEvent('compositionstart', ''))
  input.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, data: text, isComposing: true }))
  input.value = value
  input.dispatchEvent(compositionEvent('compositionupdate', text))
  input.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, isComposing: true }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  await flushPromises()
}

// いま入力している欄の変換を確定する（startComposing で入れた文字のまま、変換を終わらせる）。
export async function confirmComposition(): Promise<void> {
  const input = activeField()
  input.dispatchEvent(compositionEvent('compositionend', input.value))
  await new Promise((resolve) => setTimeout(resolve, 0))
  await flushPromises()
}

// いま入力している欄に、日本語入力が変換を通さずに文字を入れる（数字の後ろの - など）。
export async function typeThroughInputMethod(text: string, inputType = 'insertText'): Promise<void> {
  const input = activeField()
  input.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, data: text, inputType }))
  input.value = `${input.value}${text}`
  input.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  await flushPromises()
}

// 文字を打って tab で次へ進む。
export async function typeAndTab(text: string): Promise<void> {
  await typeText(text)
  await press('Tab')
}

// 開いている候補の一覧の、項目の文字（空白を除く）。開いていなければ null。
export function candidateTexts(wrapper: VueWrapper): string[] | null {
  const lists = wrapper.findAll('[role="listbox"]')
  if (lists.length === 0) return null
  if (lists.length !== 1) throw new Error(`候補の一覧が${lists.length}個開いている（1個のはず）`)
  return lists[0].findAll('[role="option"]').map((option: DOMWrapper<Element>) => textOf(option))
}

// 欄の下に出ている理由（role="alert"）の文字
export function alertTexts(wrapper: VueWrapper): string[] {
  return wrapper.findAll('[role="alert"]').map((alert) => textOf(alert))
}

// 行の中の、赤い枠にしている入力の欄の名前（左から）
export function errorFieldNames(row: Element): string[] {
  return Array.from(row.querySelectorAll('input.has-error')).map(fieldNameOf)
}

// 入力途中として赤くしている行か。行の要素に class="draft" が付く。
export function isDraftRow(row: Element): boolean {
  return row.classList.contains('draft')
}

// 待っている保存と描き直しが終わるまで待つ。
export async function settle(store: LedgerStore): Promise<void> {
  await flushPromises()
  await store.flushSaves()
  await flushPromises()
}

// 保存先のその年の帳簿のファイルを読み、core/io の検査に通す。folder は年度のフォルダの場所。
export async function readSavedYear(storage: LedgerStorage, folder: string, year: number): Promise<YearFile> {
  const parsed = parseYearFile(await storage.readText(folder, `${year}.json`))
  if (!parsed.ok) throw new Error(`その年の帳簿のファイルが検査に通らない: ${JSON.stringify(parsed.issues)}`)
  return parsed.value
}
