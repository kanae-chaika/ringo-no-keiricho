// 並べて表示と別ウインドウ（Issue 旧#61、要件定義.md 3章「並べて表示と別ウインドウ」、docs/design/TabsSplit.html）のテストで使う、
// 帳簿の用意と、画面の要素の探し方。store とセッションは本物を使い、保存先だけをメモリにする。帳簿は架空のもの。
//
// 画面の要素は、見本（docs/design/TabsSplit.html）の名前で探す。
//   ヘッダーのボタン: 「並べて表示」「別ウインドウで開く」（aria-label。並べている間の「並べて表示をやめる」も受ける）
//   選ぶメニュー: 開く一覧の枠（.popup-frame）で、見出し「右に並べるもの」「別ウインドウで開くもの」で始まるもの
//     帳簿の2択: 「いま開いている帳簿」「別の年の帳簿」で始まるボタン（下の説明の文もボタンの中にある）
//     期: 「<年>年」で始まるボタン。灰色の理由は、ボタンを包む要素の中に出す
//     画面: 画面の名前のボタン
//   左右のパネル: .book-pane（左、右の順）。使っている側には is-active を付ける
//     パネルの上の行: 「メニュー」「戻る」「進む」「左を閉じる」（左右とも開いている年度のときの左だけ）「閉じる」（右）「別ウインドウで開く」（右）
//     パネルのメニューの項目: 画面の名前の button・a・menuitem
//     開いた画面のタブ: [role="tablist"][aria-label="開いている画面"]
// 使っている側は、パネルを押した（pointerdown・mousedown・focusin）ときに替わる。
import { flushPromises } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { serializeOfficeFile } from '@core/io'
import type { LedgerStorage } from '../../src/storage/types'
import { click, clickableByName, compact, textOf } from './mountApp'
import {
  OFFICE, OFFICE_FILE, closeYearFile, createFilledBook, createYearsStorage, openWith, readOfficeIn, readYearIn, setupWorkStore,
  writeNextYearBook, writeSameOfficeBook, writeYearIn, yearFileOf,
} from './yearsPage'
import type { YearsStorage } from './yearsPage'

export const CURRENT_YEAR = 2026
export const PREVIOUS_YEAR = 2025
export const BEFORE_PREVIOUS_YEAR = 2024
export const REVISION_FILE = `${PREVIOUS_YEAR}-r1.json`

// 前年度の帳簿に入っている伝票の摘要（createFilledBook の内容）
export const PREVIOUS_TEXTS = ['架空の売上', '架空の生活費'] as const

export const SPLIT_HEADING = '右に並べるもの'
export const WINDOW_HEADING = '別ウインドウで開くもの'
export const CURRENT_BOOK = 'いま開いている帳簿'
export const OTHER_BOOK = '別の年の帳簿'
export const VIEW_ONLY_MARK = '閲覧のみ'

function entry(year: number, folder: string) {
  return { year, folder }
}

function sibling(year: number) {
  return entry(year, `../${year}_${OFFICE}.keiricho`)
}

// 年度の一覧（office.json の years）を書き換える
async function seedYears(target: YearsStorage, folder: string, years: ReturnType<typeof entry>[]): Promise<void> {
  const office = await readOfficeIn(target.inner, folder)
  await target.inner.saveText(folder, OFFICE_FILE, serializeOfficeFile({ ...office, years }), office.savedBy)
}

export type YearFolders = { current: string; previous: string; beforePrevious: string | null }

// 開いている年度（2026年）と、別の年の帳簿を用意する。
//   前年度（2025年）: createFilledBook の内容。確定済み。hasRevision なら、同じフォルダに修正版（2025-r1.json、未確定）も置く
//   前々年度（2024年）: hasBeforePrevious のときだけ。伝票なし
// 開いている年度の年度の一覧には、別の年を全部入れる。用意のための store は、最後に開いている年度を開いた状態にする（前年度のフォルダに印を残さない）
export async function prepareYears(options: { hasRevision: boolean; hasBeforePrevious: boolean }): Promise<{ target: YearsStorage; folders: YearFolders }> {
  const target = createYearsStorage()
  const work = await setupWorkStore(target.inner)
  const previous = await createFilledBook(work, { year: PREVIOUS_YEAR })
  const beforePrevious = options.hasBeforePrevious ? await writeSameOfficeBook(target, previous, PREVIOUS_YEAR, BEFORE_PREVIOUS_YEAR) : null
  await closeYearFile(target.inner, previous, yearFileOf(PREVIOUS_YEAR), '2026-01-05T09:00:00+09:00')
  const current = await writeNextYearBook(target, previous, PREVIOUS_YEAR)
  if (options.hasRevision) {
    const original = await readYearIn(target.inner, previous, yearFileOf(PREVIOUS_YEAR))
    await writeYearIn(target.inner, previous, REVISION_FILE, { ...original, status: 'open', closedAt: null, revisionOf: yearFileOf(PREVIOUS_YEAR) })
  }
  const others = beforePrevious === null ? [sibling(PREVIOUS_YEAR)] : [sibling(PREVIOUS_YEAR), sibling(BEFORE_PREVIOUS_YEAR)]
  await seedYears(target, current, [entry(CURRENT_YEAR, '.'), ...others])
  await openWith(work, current)
  target.clearWrites()
  return { target, folders: { current, previous, beforePrevious } }
}

// 年度のフォルダの中の、全部のファイル（中のフォルダ locks/・backups/ の中も）の、名前と中身
export async function folderSnapshot(storage: LedgerStorage, folder: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {}
  async function walk(path: string): Promise<void> {
    for (const item of await storage.listDir(folder, path === '' ? undefined : path)) {
      const child = path === '' ? item.name : `${path}/${item.name}`
      if (item.isDirectory) await walk(child)
      else files[child] = await storage.readText(folder, child)
    }
  }
  await walk('')
  return files
}

// 出ているか（v-if で無い、または v-show・hidden で隠していない）
export function isShown(element: Element | null | undefined): boolean {
  if (element === null || element === undefined) return false
  for (let current: Element | null = element; current !== null; current = current.parentElement) {
    if (current instanceof HTMLElement && (current.hidden || current.style.display === 'none')) return false
  }
  return true
}

function nameOf(element: Element): string {
  return compact(element.getAttribute('aria-label') ?? element.textContent ?? '')
}

// ヘッダーの「並べて表示」のボタン（並べている間の名前「並べて表示をやめる」も受ける）
export function splitButton(wrapper: VueWrapper): DOMWrapper<Element> {
  const found = wrapper
    .get('header')
    .findAll('button')
    .filter((button) => nameOf(button.element) === '並べて表示' || nameOf(button.element) === '並べて表示をやめる')
  if (found.length !== 1) throw new Error(`ヘッダーの「並べて表示」のボタンが${found.length}個ある（1個のはず）`)
  return found[0]
}

// 出している選ぶメニュー（見出しで探す）。無ければ null
export function viewMenuOrNull(wrapper: VueWrapper, heading: string): DOMWrapper<Element> | null {
  const found = wrapper.findAll('.popup-frame').filter((frame) => isShown(frame.element) && textOf(frame).startsWith(compact(heading)))
  if (found.length > 1) throw new Error(`「${heading}」のメニューが${found.length}個ある（1個のはず）`)
  return found[0] ?? null
}

export function viewMenu(wrapper: VueWrapper, heading: string): DOMWrapper<Element> {
  const menu = viewMenuOrNull(wrapper, heading)
  if (menu === null) throw new Error(`「${heading}」のメニューが出ていない`)
  return menu
}

// 帳簿の2択のボタン（名前で始まる。下の説明の文もボタンの中にある）
export function bookChoice(menu: DOMWrapper<Element>, name: string): DOMWrapper<Element> {
  const found = menu.findAll('button').filter((button) => textOf(button).startsWith(compact(name)))
  if (found.length !== 1) throw new Error(`「${name}」のボタンが${found.length}個ある（1個のはず）`)
  return found[0]
}

// 期のボタン（「<年>年」で始まるもの。並んでいる順）
export function periodButtons(menu: DOMWrapper<Element>): DOMWrapper<Element>[] {
  return menu.findAll('button').filter((button) => /^\d{4}年/.test(textOf(button)))
}

export function periodButton(menu: DOMWrapper<Element>, label: string): DOMWrapper<Element> {
  const found = periodButtons(menu).filter((button) => textOf(button) === compact(label))
  if (found.length !== 1) throw new Error(`「${label}」の期のボタンが${found.length}個ある（1個のはず）。あるもの: ${periodButtons(menu).map(textOf).join(' | ')}`)
  return found[0]
}

// 期のボタンを包む要素の文字から、ボタンの文字を除いたもの（灰色の理由の文）
export function periodReason(button: DOMWrapper<Element>): string {
  const parent = button.element.parentElement
  if (parent === null) return ''
  return compact(parent.textContent ?? '').replace(textOf(button), '')
}

// 画面のボタン（名前がちょうど一致するもの）
export function screenChoice(menu: DOMWrapper<Element>, name: string): DOMWrapper<Element> {
  return clickableByName(menu, name)
}

// ヘッダーの「並べて表示」から、右に画面を出す。period を渡すと別の年（その期のボタンの名前）、渡さなければいま開いている帳簿
export async function openSplit(wrapper: VueWrapper, screen: string, period: string | null = null): Promise<void> {
  await click(splitButton(wrapper))
  const menu = viewMenu(wrapper, SPLIT_HEADING)
  if (period === null) {
    await click(bookChoice(menu, CURRENT_BOOK))
  } else {
    await click(bookChoice(menu, OTHER_BOOK))
    await click(periodButton(viewMenu(wrapper, SPLIT_HEADING), period))
  }
  await click(screenChoice(viewMenu(wrapper, SPLIT_HEADING), screen))
}

export function panes(wrapper: VueWrapper): DOMWrapper<Element>[] {
  return wrapper.findAll('.book-pane').filter((pane) => isShown(pane.element))
}

function paneAt(wrapper: VueWrapper, index: 0 | 1): DOMWrapper<Element> {
  const found = panes(wrapper)
  if (found.length !== 2) throw new Error(`並べて表示のパネルが${found.length}個ある（2個のはず）`)
  return found[index]
}

export const leftPane = (wrapper: VueWrapper): DOMWrapper<Element> => paneAt(wrapper, 0)
export const rightPane = (wrapper: VueWrapper): DOMWrapper<Element> => paneAt(wrapper, 1)

// パネルを押して、使っている側にする
export async function usePane(pane: DOMWrapper<Element>): Promise<void> {
  for (const type of ['pointerdown', 'mousedown']) pane.element.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }))
  pane.element.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
  await flushPromises()
}

export function isActivePane(pane: DOMWrapper<Element>): boolean {
  return pane.classes().includes('is-active')
}

// 中の、出ている押せる要素の名前（aria-label か中の文字）
export function clickableNames(target: { findAll(selector: string): DOMWrapper<Element>[] }): string[] {
  return target
    .findAll('button, a')
    .filter((item) => isShown(item.element))
    .map((item) => nameOf(item.element))
}

// パネルのメニューから画面を開く
export async function openInPane(pane: DOMWrapper<Element>, screen: string): Promise<void> {
  await click(clickableByName(pane, 'メニュー'))
  const found = pane.findAll('[role="menu"] [role="menuitemradio"]').filter((item) => isShown(item.element) && nameOf(item.element) === compact(screen))
  if (found.length !== 1) throw new Error(`パネルのメニューに「${screen}」が${found.length}個ある（1個のはず）`)
  await click(found[0])
}

function paneTabs(target: DOMWrapper<Element> | VueWrapper): DOMWrapper<Element>[] {
  return target.get('[role="tablist"][aria-label="開いている画面"]').findAll('[role="tab"]')
}

// 開いた画面のタブの名前（左から）
export function screenTabNames(target: DOMWrapper<Element> | VueWrapper): string[] {
  return paneTabs(target).map(textOf)
}

// 選んでいる画面のタブの名前
export function currentScreen(target: DOMWrapper<Element> | VueWrapper): string {
  const selected = paneTabs(target).filter((tab) => tab.attributes('aria-selected') === 'true')
  if (selected.length !== 1) throw new Error(`選んでいる画面のタブが${selected.length}個ある（1個のはず）`)
  return textOf(selected[0])
}

export function paneMain(pane: DOMWrapper<Element>) {
  return pane.get('main')
}
