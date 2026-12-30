// カードの画面とカードの設定の画面のテスト（happy-dom）で使う、行と欄の探し方。
// 見本の帳簿（tests/fixtures/sampleBook.ts。2024年度、今日は 2024-12-12）を、本物の store と画面で開く。
// 見本の帳簿のカードは、Aカード（普通預金 / A銀行 から引き落とし。月末締め・翌月27日払い）と Bカード（帳簿にない口座）。
// キーの押し方は cashbookInput.ts のものを使う。
import { flushPromises } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { clickRow, focusField } from './cashbookInput'
import { click, clickableByName, compact, tabs, textOf, tableBodyOfHeading } from './mountApp'
import { mountSampleBook, openPage } from './transferPage'
import type { MountSampleOptions } from './transferPage'

export type CardFieldName = '利用日' | '勘定科目' | '補助科目' | '摘要' | '金額' | '引き落とし日'

const COLUMN_LABELS = ['番号', '利用日', '勘定科目', '補助科目', '摘要', '金額', '引き落とし日']

// 見本の帳簿を開き、メニューからカードの画面を出す
export async function mountCardPage(options: MountSampleOptions = {}) {
  const mounted = await mountSampleBook(options)
  await openPage(mounted.wrapper, 'カード')
  return mounted
}

// カードの画面から「カードの設定」を押して、設定の画面を出す
export async function mountCardSettingPage(options: MountSampleOptions = {}) {
  const mounted = await mountCardPage(options)
  await click(clickableByName(mounted.wrapper.get('main'), 'カードの設定'))
  return mounted
}

// カードのタブを押す
export async function selectCardTab(wrapper: VueWrapper, name: string): Promise<void> {
  const tab = tabs(wrapper).find((item) => textOf(item).endsWith(compact(name)))
  if (tab === undefined) throw new Error(`「${name}」のタブがない`)
  await click(tab)
}

// 利用の表の行（見出しの行を除く。いちばん下の新しい行を含む）
export function cardRows(wrapper: VueWrapper): Element[] {
  const header = wrapper
    .get('main')
    .findAll('.book-row')
    .find((row) => {
      const cells = Array.from(row.element.children)
      return cells.length === COLUMN_LABELS.length && cells.every((cell, index) => compact(cell.textContent ?? '') === COLUMN_LABELS[index])
    })
  if (header === undefined) throw new Error('利用の表の見出しの行がありません')
  const rows: Element[] = []
  for (let row = tableBodyOfHeading(header.element).firstElementChild; row !== null; row = row.nextElementSibling) rows.push(row)
  return rows
}

// 行を「見出しの名前 → 同じ位置のセルの文字」にして読む（入力していない行に使う）
export function cardRowByColumn(row: Element): Record<string, string> {
  const cells = Array.from(row.children)
  return Object.fromEntries(COLUMN_LABELS.map((label, index) => [label, compact(cells[index]?.textContent ?? '')]))
}

// 摘要がその文字の行。1つでなければ失敗させる
export function cardRowByText(wrapper: VueWrapper, text: string): Element {
  const found = cardRows(wrapper).filter((row) => cardRowByColumn(row)['摘要'].startsWith(compact(text)))
  if (found.length !== 1) throw new Error(`摘要が「${text}」の行が${found.length}個ある（1個のはず）`)
  return found[0]
}

// いちばん下の行（新しい行）
export function newCardRow(wrapper: VueWrapper): Element {
  const row = cardRows(wrapper).at(-1)
  if (row === undefined) throw new Error('表に行がありません')
  return row
}

// 入力している行（1つでなければ失敗させる）
export function editingCardRow(wrapper: VueWrapper): Element {
  const found = cardRows(wrapper).filter((row) => row.classList.contains('editing'))
  if (found.length !== 1) throw new Error(`入力している行が${found.length}個ある（1個のはず）`)
  return found[0]
}

export function hasEditingCardRow(wrapper: VueWrapper): boolean {
  return cardRows(wrapper).some((row) => row.classList.contains('editing'))
}

// 行の中の、その名前の入力の欄
export function cardFieldIn(row: Element, name: CardFieldName): HTMLInputElement {
  const found = Array.from(row.querySelectorAll('input')).filter((input) => input.getAttribute('aria-label') === name)
  if (found.length !== 1) throw new Error(`行の中に「${name}」の入力の欄が${found.length}個ある（1個のはず）`)
  return found[0]
}

// 新しい行の利用日の欄に入る
export async function focusNewCardRow(wrapper: VueWrapper): Promise<void> {
  await clickRow(newCardRow(wrapper))
  await focusField(cardFieldIn(editingCardRow(wrapper), '利用日'))
}

// 表の外（ヘッダーの「仕訳を検索」のボタン）へ移って、入力している行を離れる
export async function leaveCardTable(wrapper: VueWrapper): Promise<void> {
  wrapper.get<HTMLButtonElement>('header .search').element.focus()
  await flushPromises()
}

// 「引き落としの予定」の箱
export function planOf(wrapper: VueWrapper) {
  return wrapper.get('aside[aria-label="引き落としの予定"]')
}

// 「引き落としの予定」の行の文字（日付・利用の件数・金額・済みか予定か）
export function planRows(wrapper: VueWrapper): string[] {
  return planOf(wrapper)
    .findAll('.plan-row')
    .map((row) => textOf(row))
}

// 「自動で作る仕訳」の行（見出しの行を除く）の、セルの文字
export function journalRows(wrapper: VueWrapper): string[][] {
  return wrapper
    .get('main')
    .findAll('details .journal-row')
    .filter((row) => !row.classes().includes('h'))
    .map((row) => Array.from(row.element.children).map((cell) => compact(cell.textContent ?? '')))
}

// 見出しの数字（「N月の利用」「未払いの残高」「次の引き落とし」）を「題名 → 数字」で読む
export function summaryOf(wrapper: VueWrapper): Record<string, string> {
  return Object.fromEntries(
    wrapper
      .get('main')
      .findAll('.summary > div')
      .map((item) => [textOf(item.get('.label')), textOf(item.get('.value'))]),
  )
}

// 設定の画面の、カードの入力の箱（form）
export function settingForm(wrapper: VueWrapper) {
  return wrapper.get<HTMLFormElement>('main form')
}

// 設定の画面の、その名前の欄（label の for か aria-label）
export function settingField<T extends HTMLInputElement | HTMLSelectElement>(wrapper: VueWrapper, name: string): DOMWrapper<T> {
  const form = settingForm(wrapper)
  const found = form.findAll<T>('input, select').filter((field) => {
    const label = field.attributes('aria-label')
    if (label !== undefined) return label === name
    const id = field.attributes('id')
    if (id === undefined) return false
    return compact(form.find(`label[for="${id}"]`).exists() ? form.get(`label[for="${id}"]`).text() : '') === compact(name)
  })
  if (found.length !== 1) throw new Error(`「${name}」の欄が${found.length}個ある（1個のはず）`)
  return found[0]
}

// 引き落とし口座のラジオボタン（「帳簿にある口座（事業用）」「帳簿にない口座（個人の口座）」）
export function payFromRadio(wrapper: VueWrapper, name: '帳簿にある口座（事業用）' | '帳簿にない口座（個人の口座）') {
  const labels = settingForm(wrapper)
    .findAll('[role="radiogroup"] label')
    .filter((label) => textOf(label).startsWith(compact(name)))
  if (labels.length !== 1) throw new Error(`「${name}」のラジオボタンが${labels.length}個ある（1個のはず）`)
  return labels[0].get<HTMLInputElement>('input[type="radio"]')
}

// 設定の画面の、カードの一覧の文字（キーの札・名前・口座）
export function settingCardList(wrapper: VueWrapper): string[] {
  return wrapper
    .get('nav[aria-label="カードの一覧"]')
    .findAll('button.item')
    .map((item) => textOf(item.get('.item-text')))
}
