// 印刷の画面（Issue 旧#16、docs/design/Print.dc.html）のテストで使う、保存先の差し替えと要素の探し方。
import { DOMWrapper, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import type { LedgerStorage } from '../../src/storage/types'
import { click, clickableByName, compact, textOf } from './mountApp'

export const PRINT_HEADING = '印刷・PDF'
export const SAVE_PDF = 'PDF保存'
export const PRINT = '印刷'
export const PDF_FAILED = '保存できませんでした'
export const PRINT_FAILED = '印刷できませんでした'
export const PAPER_PORTRAIT = 'A4 縦'
export const PAPER_LANDSCAPE = 'A4 横'

// get で得た要素（exists を持たない DOMWrapper）
type Found<T extends Element> = Omit<DOMWrapper<T>, 'exists'>

type PdfResult = Awaited<ReturnType<LedgerStorage['savePdf']>>
type PrintResult = Awaited<ReturnType<LedgerStorage['print']>>
type Orientation = Parameters<LedgerStorage['print']>[0]

// 保存の窓と印刷の窓の代わり。呼ばれた引数を残し、渡した関数の結果を返す（失敗させるときは throw する）。
export function printReceiver(options: { savePdf?: () => Promise<PdfResult>; print?: () => Promise<PrintResult> } = {}) {
  const pdfCalls: { name: string; orientation: Orientation }[] = []
  const printCalls: { orientation: Orientation }[] = []
  const savePdf: LedgerStorage['savePdf'] = async (name, orientation) => {
    pdfCalls.push({ name, orientation })
    return (options.savePdf ?? (async () => 'saved' as const))()
  }
  const print: LedgerStorage['print'] = async (orientation) => {
    printCalls.push({ orientation })
    return (options.print ?? (async () => 'printed' as const))()
  }
  return { pdfCalls, printCalls, savePdf, print }
}

export function withPrintReceiver(storage: LedgerStorage, receiver: ReturnType<typeof printReceiver>): LedgerStorage {
  return { ...storage, savePdf: receiver.savePdf, print: receiver.print }
}

// 印刷の画面の見出し（「印刷・PDF　仕訳日記帳」）。印刷の画面が出ていなければ null
export function printHeading(wrapper: VueWrapper): string | null {
  const found = wrapper.findAll('h1').filter((item) => textOf(item).startsWith(compact(PRINT_HEADING)))
  if (found.length > 1) throw new Error(`印刷の画面の見出しが${found.length}個ある（1個のはず）`)
  return found.length === 0 ? null : textOf(found[0])
}

// 印刷の画面の見出しの行（戻る・見出し・「PDF保存」・「印刷」・失敗の札がある所）。見出しの親の要素
export function printHeader(wrapper: VueWrapper): DOMWrapper<Element> {
  const heading = wrapper.findAll('h1').find((item) => textOf(item).startsWith(compact(PRINT_HEADING)))
  if (heading === undefined) throw new Error('印刷の画面が出ていない')
  const parent = heading.element.parentElement
  if (parent === null) throw new Error('印刷の画面の見出しに親が無い')
  return new DOMWrapper(parent)
}

export function printSettings(wrapper: VueWrapper): Found<Element> {
  return wrapper.get('form[aria-label="印刷の設定"]')
}

// 左の設定の、選ぶ項目（label の for で select を指すもの）の名前の並び
export function selectNames(wrapper: VueWrapper): string[] {
  return printSettings(wrapper)
    .findAll('label[for]')
    .filter((label) => wrapper.find(`select[id="${label.attributes('for')}"]`).exists())
    .map((label) => textOf(label))
}

export function selectByLabel(wrapper: VueWrapper, label: string): Found<HTMLSelectElement> {
  const labels = printSettings(wrapper)
    .findAll('label[for]')
    .filter((item) => textOf(item) === compact(label))
  if (labels.length !== 1) throw new Error(`「${label}」というラベルが${labels.length}個ある（1個のはず）`)
  return wrapper.get<HTMLSelectElement>(`select[id="${labels[0].attributes('for')}"]`)
}

export function optionTexts(select: Found<HTMLSelectElement>): string[] {
  return Array.from(select.element.options, (option) => compact(option.text))
}

export function selectedText(select: Found<HTMLSelectElement>): string {
  const option = select.element.selectedOptions[0]
  if (option === undefined) throw new Error('選んでいるものが無い')
  return compact(option.text)
}

// 選択肢を、出ている文字で選ぶ
export async function chooseOption(wrapper: VueWrapper, label: string, text: string): Promise<void> {
  const select = selectByLabel(wrapper, label)
  const option = Array.from(select.element.options).find((item) => compact(item.text) === compact(text))
  if (option === undefined) throw new Error(`「${label}」に「${text}」が無い。あるもの: ${optionTexts(select).join(' | ')}`)
  await select.setValue(option.value)
  await flushPromises()
}

// 「入れるもの」の項目（checkbox）。ラベルの文字と、入れているか
export function checkboxStates(wrapper: VueWrapper): [string, boolean][] {
  return printSettings(wrapper)
    .findAll<HTMLInputElement>('input[type="checkbox"]')
    .map((input) => {
      const label = input.element.closest('label') ?? (input.element.id === '' ? null : document.querySelector(`label[for="${input.element.id}"]`))
      if (label === null) throw new Error('ラベルの無い checkbox がある')
      return [compact(label.textContent ?? ''), input.element.checked]
    })
}

export async function toggleCheckbox(wrapper: VueWrapper, label: string): Promise<void> {
  const found = printSettings(wrapper)
    .findAll<HTMLInputElement>('input[type="checkbox"]')
    .filter((input) => {
      const owner = input.element.closest('label') ?? document.querySelector(`label[for="${input.element.id}"]`)
      return compact(owner?.textContent ?? '') === compact(label)
    })
  if (found.length !== 1) throw new Error(`「${label}」の checkbox が${found.length}個ある（1個のはず）`)
  await found[0].setValue(!found[0].element.checked)
  await flushPromises()
}

// 紙の見本（role="img"、aria-label「紙の見本：…」）。いま見ている1ページ
export function paperPreview(wrapper: VueWrapper): DOMWrapper<Element> {
  const found = wrapper.findAll('[role="img"]').filter((item) => (item.attributes('aria-label') ?? '').startsWith('紙の見本：'))
  if (found.length !== 1) throw new Error(`紙の見本が${found.length}個ある（1個のはず）`)
  return found[0]
}

export function paperText(wrapper: VueWrapper): string {
  return textOf(paperPreview(wrapper))
}

// 紙の本文の行（data-print-row）ごとの、欄の文字。書類の行は、欄が無いので行の文字1つ
function rowCellsIn(target: Element): string[][] {
  return Array.from(target.querySelectorAll('[data-print-row]'), (row) =>
    row.children.length === 0 || row.querySelector(':scope > br') !== null ? [compact(row.textContent ?? '')] : Array.from(row.children, (cell) => compact(cell.textContent ?? '')),
  )
}

// 紙の見本（いま見ている1ページ）の行ごとの、欄の文字
export function previewRowCells(wrapper: VueWrapper): string[][] {
  return rowCellsIn(paperPreview(wrapper).element)
}

// 紙の見本を1ページ目から最後まで「次のページ」で送り、ページごとの行の文字（欄をつないだもの）を返す。1ページ目を見ているときに呼ぶ
export async function previewPageRows(wrapper: VueWrapper): Promise<string[][]> {
  const pages: string[][] = []
  for (;;) {
    pages.push(previewRowCells(wrapper).map((cells) => cells.join('|')))
    const next = clickableByName(wrapper, '次のページ')
    if (next.attributes('disabled') !== undefined) return pages
    await click(next)
  }
}

// 印刷・PDF に出すページ（data-print-pages の中の紙）ごとの、行の文字（欄をつないだもの）
export function printedPageRows(wrapper: VueWrapper): string[][] {
  return Array.from(wrapper.get('[data-print-pages]').element.children, (sheet) => rowCellsIn(sheet).map((cells) => cells.join('|')))
}

export async function openPrint(wrapper: VueWrapper, buttonName: string): Promise<void> {
  await click(clickableByName(wrapper.get('main'), buttonName))
  await flushPromises()
}

export async function savePdf(wrapper: VueWrapper): Promise<void> {
  await click(clickableByName(printHeader(wrapper), SAVE_PDF))
  await flushPromises()
}

export async function printPaper(wrapper: VueWrapper): Promise<void> {
  await click(clickableByName(printHeader(wrapper), PRINT))
  await flushPromises()
}

// 見出しの行の、失敗の札（文字と、title の理由）。無ければ null
export function failureBadge(wrapper: VueWrapper): { text: string; title: string } | null {
  const found = printHeader(wrapper)
    .findAll('[title]')
    .filter((item) => [PDF_FAILED, PRINT_FAILED].includes(textOf(item)))
  if (found.length > 1) throw new Error(`失敗の札が${found.length}個ある（1個のはず）`)
  return found.length === 0 ? null : { text: textOf(found[0]), title: found[0].attributes('title') ?? '' }
}
