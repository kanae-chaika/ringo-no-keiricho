// 振替伝票の画面と、出納帳でその場で開いた伝票のテスト（happy-dom）で使う、伝票の表の探し方と入れ方。
// 見本の帳簿（tests/fixtures/sampleBook.ts。今日は 2024-12-12）を、本物の store と画面で開く。
// 欄は、利用者に見える名前（読み上げ名）で探す。キーの押し方は cashbookInput.ts のものを使う。
import { flushPromises } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { calculateBalances } from '@core/ledger'
import type { Period } from '@core/ledger'
import type { Voucher, YearFile } from '@core/model'
import type { LedgerStorage } from '../../src/storage/types'
import { activeFieldName, clickRow, focusField, press, rowByColumn, tableRows, typeAndTab, typeText } from './cashbookInput'
import { click, clickableByName, compact, mountApp, tabs, textOf } from './mountApp'
import { setupSampleLedger } from './transferLedger'
import type { SampleLedgerOptions } from './transferLedger'

const NOW = (): Date => new Date('2024-12-12T09:30:00+09:00')

// 伝票の行の欄の読み上げ名（表の列の順）
const LINE_FIELDS = ['借方科目', '借方の補助科目', '借方金額', '貸方科目', '貸方の補助科目', '貸方金額', '摘要'] as const
export type LineFieldName = (typeof LINE_FIELDS)[number]
export type SlipFieldName = LineFieldName | '日付'

const HEADINGS = ['借方科目', '補助科目', '借方金額', '貸方科目', '補助科目', '貸方金額', '摘要']

export type MountSampleOptions = SampleLedgerOptions & {
  // 画面に渡す保存先を、閉じる要求などを受けられるものに差し替える
  wrapStorage?: (inner: LedgerStorage) => LedgerStorage
}

// 見本の帳簿を開いた App（出納帳が出ている）
export async function mountSampleBook(options: MountSampleOptions = {}) {
  const { storage: inner, folder, store: setup } = await setupSampleLedger(options)
  const storage = options.wrapStorage === undefined ? inner : options.wrapStorage(inner)
  const mounted = await mountApp(storage, NOW)
  await mounted.session.openBook(folder)
  await flushPromises()
  return { ...mounted, storage, folder, setup }
}

// 見本の帳簿を開き、メニューから振替伝票の画面を出す
export async function mountTransferPage(options: MountSampleOptions = {}) {
  const mounted = await mountSampleBook(options)
  await openPage(mounted.wrapper, '振替伝票')
  return mounted
}

export async function openPage(wrapper: VueWrapper, name: string): Promise<void> {
  await click(clickableByName(wrapper.get('nav'), name))
}

// 出納帳の、口座のタブを押す
export async function selectTab(wrapper: VueWrapper, name: string): Promise<void> {
  // タブの文字は、キーの札（⌘1 など）のあとに名前が続く
  const tab = tabs(wrapper).find((item) => textOf(item).endsWith(compact(name)))
  if (tab === undefined) throw new Error(`「${name}」のタブがない`)
  await click(tab)
}

// 摘要がその文字で始まる、出納帳の行（開いた伝票の行は含めない）
export function bookRows(wrapper: VueWrapper, text: string): Element[] {
  return tableRows(wrapper).filter((row) => row.classList.contains('book-row') && rowByColumn(row)['摘要'].startsWith(text))
}

// 出納帳の「振伝」の行を押して、伝票を開く
export async function openSlip(wrapper: VueWrapper, text: string): Promise<void> {
  const rows = bookRows(wrapper, text)
  if (rows.length !== 1) throw new Error(`「${text}」の行が${rows.length}個ある（1個のはず）`)
  await clickRow(rows[0])
}

// 出納帳（普通預金 / A銀行 のタブ）で家賃の伝票を開き、1行目の借方だけを書き換えて、貸借を合わなくする（まだ離れない）
export async function unbalanceRent(wrapper: VueWrapper): Promise<void> {
  await openSlip(wrapper, '家賃')
  await enterLine(wrapper, 0, '借方金額')
  await typeText('71000')
}

// 出ている伝票の表の見出しの行（すべて）
export function slipHeaders(wrapper: VueWrapper): Element[] {
  return wrapper
    .get('main')
    .findAll('div')
    .map((item) => item.element)
    .filter((element) => {
      const cells = Array.from(element.children)
      return cells.length === HEADINGS.length && cells.every((cell, index) => compact(cell.textContent ?? '') === HEADINGS[index])
    })
}

function slipHeader(wrapper: VueWrapper): Element {
  const found = slipHeaders(wrapper)
  if (found.length !== 1) throw new Error(`伝票の表が${found.length}個ある（1個のはず）`)
  return found[0]
}

// 日付・行・合計を含む、伝票の表の全体
export function slip(wrapper: VueWrapper): Element {
  for (let element: Element | null = slipHeader(wrapper); element !== null; element = element.parentElement) {
    const text = compact(element.textContent ?? '')
    if (text.includes('日付') && text.includes('借方合計')) return element
  }
  throw new Error('日付と合計のある伝票の表がない')
}

// 伝票の行（上から順。いちばん下の空の行を含む）
export function slipLines(wrapper: VueWrapper): Element[] {
  const lines: Element[] = []
  for (let row = slipHeader(wrapper).nextElementSibling; row !== null; row = row.nextElementSibling) {
    if (row.classList.contains('r')) lines.push(row)
  }
  return lines
}

// セルの値。入力の欄なら入っている値を読む。金額は、入力している行でもほかの行でも比べられるよう、カンマを除く。
// 「—」（tab で止まらない、空の金額の欄）は空とみなす
function cellText(cell: Element): string {
  const input = cell.querySelector('input')
  const text = compact(input === null ? (cell.textContent ?? '') : input.value)
  return text === '—' ? '' : text.replace(/(\d),(?=\d)/g, '$1')
}

// 行の7つの欄に見えている値
export function lineTexts(line: Element): string[] {
  return Array.from(line.children).slice(0, HEADINGS.length).map(cellText)
}

// 中身のある行の値（空の行を除く）
export function filledLines(wrapper: VueWrapper): string[][] {
  return slipLines(wrapper)
    .map(lineTexts)
    .filter((texts) => texts.some((text) => text !== ''))
}

export function lineCell(wrapper: VueWrapper, lineIndex: number, name: LineFieldName): Element {
  return slipLines(wrapper)[lineIndex].children[LINE_FIELDS.indexOf(name)]
}

// 伝票の中の、その名前の入力の欄（すべて）
function slipInputs(wrapper: VueWrapper, name: SlipFieldName): HTMLInputElement[] {
  return Array.from(slip(wrapper).querySelectorAll('input')).filter((input) => {
    const label = input.getAttribute('aria-label') ?? document.querySelector(`label[for="${input.id}"]`)?.textContent ?? ''
    return compact(label) === name
  })
}

export function slipField(wrapper: VueWrapper, name: SlipFieldName): HTMLInputElement {
  const found = slipInputs(wrapper, name)
  if (found.length !== 1) throw new Error(`伝票に「${name}」の入力の欄が${found.length}個ある（1個のはず）`)
  return found[0]
}

export function hasSlipField(wrapper: VueWrapper, name: SlipFieldName): boolean {
  return slipInputs(wrapper, name).length > 0
}

// 行のセルを押して、その欄に入る
export async function enterLine(wrapper: VueWrapper, lineIndex: number, name: LineFieldName): Promise<void> {
  // 下の空の行は、移るまで出ない。中身のあるいちばん下の行から ↓ で出す
  if (lineIndex > 0 && lineIndex === slipLines(wrapper).length) {
    await enterLine(wrapper, lineIndex - 1, name)
    await press('ArrowDown')
  }
  if (lineCell(wrapper, lineIndex, name).querySelector('input') === null) await clickRow(lineCell(wrapper, lineIndex, name))
  const input = lineCell(wrapper, lineIndex, name).querySelector('input')
  if (input === null) throw new Error(`${lineIndex + 1}行目を押しても「${name}」の欄が出ない`)
  if (document.activeElement !== input) await focusField(input)
}

export async function enterDate(wrapper: VueWrapper): Promise<void> {
  await focusField(slipField(wrapper, '日付'))
}

// 借方・貸方に入れる値。null は、空のまま通りすぎる
export type SideText = { account: string; sub?: string; amount: string } | null

async function typeSide(side: SideText): Promise<void> {
  if (side === null) {
    await press('Tab')
    return
  }
  await typeAndTab(side.account)
  if (activeFieldName().endsWith('補助科目')) await typeAndTab(side.sub ?? '')
  await typeAndTab(side.amount)
}

// 借方科目の欄から1行を入れ、摘要の欄に残る
export async function typeLine(debit: SideText, credit: SideText, text: string): Promise<void> {
  if (activeFieldName() !== '借方科目') throw new Error(`借方科目の欄にいない（いまは「${activeFieldName()}」）`)
  await typeSide(debit)
  await typeSide(credit)
  await typeText(text)
}

// 新しい伝票に、消耗品費 / 現金 の1行を入れ、摘要の欄に残る
export async function typeSimpleSlip(wrapper: VueWrapper, slipText: { date: string; debit: string; credit: string; text: string }): Promise<void> {
  await enterDate(wrapper)
  await typeAndTab(slipText.date)
  await typeLine({ account: '消耗品費', amount: slipText.debit }, { account: '現金', amount: slipText.credit }, slipText.text)
}

// 期間の選択のボタン
function periodToggle(wrapper: VueWrapper): DOMWrapper<Element> {
  const found = wrapper
    .get('main')
    .findAll('button')
    .filter((item) => textOf(item).startsWith('期間：'))
  if (found.length !== 1) throw new Error(`期間のボタンが${found.length}個ある（1個のはず）`)
  return found[0]
}

export function periodText(wrapper: VueWrapper): string {
  return textOf(periodToggle(wrapper))
}

export async function choosePeriod(wrapper: VueWrapper, name: string): Promise<void> {
  await click(periodToggle(wrapper))
  await click(clickableByName(wrapper.get('main').get('[role="menu"]'), name))
}

export async function chooseMonth(scope: Pick<DOMWrapper<Element>, 'findAll'>, name: string, month: string): Promise<void> {
  const selects = scope.findAll('select').filter(({ element }) =>
    element.getAttribute('aria-label') === name || Array.from(element.labels ?? []).some((label) => compact(label.textContent ?? '') === name),
  )
  if (selects.length !== 1) throw new Error(`「${name}」の欄が${selects.length}個ある（1個のはず）`)
  const select = selects[0]
  const option = Array.from(select.element.options).find((item) => compact(item.text) === month)
  if (option === undefined) throw new Error(`「${name}」に「${month}」が無い`)
  await select.setValue(option.value)
  await flushPromises()
}

export async function chooseMonthRange(wrapper: VueWrapper, from: string, to: string): Promise<void> {
  await choosePeriod(wrapper, '期間を指定')
  await chooseMonth(wrapper.get('main'), '開始の月', from)
  await chooseMonth(wrapper.get('main'), '終了の月', to)
}

// 伝票の表の外（期間のボタン）へフォーカスを移す。伝票は画面に出たまま
export async function leaveSlip(wrapper: VueWrapper): Promise<void> {
  ;(periodToggle(wrapper).element as HTMLElement).focus()
  await flushPromises()
}

// 画面の上のボタン。押せない理由が読み上げ名に付くことがあるので、名前の始まりで探す（ブックマークの「〜を削除」には当たらない）。
// 名前の前のキーの札（⌘N など）は除いて比べる。
export function pageButton(wrapper: VueWrapper, name: '新規伝票' | '複製' | 'ブックマークを追加' | '削除' | '前の伝票' | '次の伝票'): DOMWrapper<Element> {
  const found = pageButtons(wrapper, name)
  if (found.length !== 1) throw new Error(`「${name}」のボタンが${found.length}個ある（1個のはず）`)
  return found[0]
}

export function pageButtons(wrapper: VueWrapper, name: string): DOMWrapper<Element>[] {
  return wrapper
    .get('main')
    .findAll('button')
    .filter((item) => nameWithoutLeadingKey(item).startsWith(name))
}

function nameWithoutLeadingKey(item: DOMWrapper<Element>): string {
  const label = item.attributes('aria-label')
  if (label !== undefined) return compact(label)
  const text = compact(item.text())
  const key = item.find('.k')
  if (!key.exists()) return text
  const keyText = textOf(key)
  return text.startsWith(keyText) ? text.slice(keyText.length) : text
}

export function isDisabled(button: DOMWrapper<Element>): boolean {
  return button.attributes('disabled') !== undefined
}

// 「1月の伝票 3 / 5」の文字（空白を除く）
export function slipCount(wrapper: VueWrapper): string {
  const pattern = /^(全期間|\d+月|決算整理)の伝票(新規|\d+)\/\d+$/
  const found = new Set(
    wrapper
      .get('main')
      .findAll('*')
      .map(textOf)
      .filter((text) => pattern.test(text)),
  )
  if (found.size !== 1) throw new Error(`伝票の枚数の表示が${found.size}個ある（1個のはず）: ${[...found].join(' | ')}`)
  return [...found][0]
}

// 文字がちょうど一致する、いちばん内側の要素
export function elementsWithText(root: Element, text: string): Element[] {
  return Array.from(root.querySelectorAll('*')).filter(
    (element) =>
      compact(element.textContent ?? '') === compact(text) &&
      !Array.from(element.children).some((child) => compact(child.textContent ?? '') === compact(text)),
  )
}

// 貸借が合わないときの文（Issue 旧#72 の12）。差額と次の文の間は全角の空白
export const differenceMessage = (amount: string): string => `差額 ${amount}　借方と貸方の合計を合わせてください`

// 伝票の表に出ている、「差額」で始まる文の要素（いちばん内側）
export function differenceElements(wrapper: VueWrapper): Element[] {
  const isDifference = (element: Element): boolean => compact(element.textContent ?? '').startsWith('差額')
  return Array.from(slip(wrapper).querySelectorAll('*')).filter((element) => isDifference(element) && !Array.from(element.children).some(isDifference))
}

// 差額の文。半角の空白と改行だけを1つにまとめ、全角の空白はそのまま読む
export function differenceTexts(wrapper: VueWrapper): string[] {
  return differenceElements(wrapper).map((element) => (element.textContent ?? '').replace(/[ \t\n]+/g, ' ').trim())
}

// 伝票の表が赤いか。伝票の行（いちばん下の空の行を除く）が、class="draft" の要素か、その中にある
export function isSlipRed(wrapper: VueWrapper): boolean {
  return slipLines(wrapper)[0].closest('.draft') !== null
}

// 差額が自動で入った金額として、紫で見せている欄か。欄か、その中の要素に class="auto-filled" が付く
export function isAutoFilled(cell: Element): boolean {
  return cell.classList.contains('auto-filled') || cell.querySelector('.auto-filled') !== null
}

export function voucherByText(year: YearFile, text: string): Voucher | undefined {
  return year.vouchers.find((voucher) => voucher.lines[0]?.text === text)
}

// 勘定科目の、期間の中の借方・貸方の合計
export function totalsOf(year: YearFile, period: Period, accountId: string): { debitTotal: number; creditTotal: number } {
  const found = calculateBalances(year, period).find((item) => item.accountId === accountId)
  if (found === undefined) throw new Error(`勘定科目 ${accountId} がない`)
  return { debitTotal: found.balance.debitTotal, creditTotal: found.balance.creditTotal }
}

// 閉じる要求（onCloseRequested）と終了の要求（onTerminateRequested）を、テストから送れるようにする。wrap した保存先を画面に渡す
export function createExitRequests() {
  // 閉じる要求の handler は、閉じてよいか（boolean）を返す。ここでは、終わるのを待つだけで使わない
  type Handler = () => Promise<unknown>
  const closeHandlers = new Set<Handler>()
  const terminateHandlers = new Set<Handler>()
  const registerTo =
    (handlers: Set<Handler>) =>
    (handler: Handler): (() => void) => {
      handlers.add(handler)
      return () => {
        handlers.delete(handler)
      }
    }
  async function send(handlers: Set<Handler>): Promise<void> {
    if (handlers.size !== 1) throw new Error(`要求を受ける handler が${handlers.size}個ある（1個のはず）`)
    for (const handler of [...handlers]) await handler()
  }
  return {
    wrap: (inner: LedgerStorage): LedgerStorage => ({
      ...inner,
      onCloseRequested: registerTo(closeHandlers),
      onTerminateRequested: registerTo(terminateHandlers),
    }),
    requestClose: () => send(closeHandlers),
    requestTerminate: () => send(terminateHandlers),
  }
}
