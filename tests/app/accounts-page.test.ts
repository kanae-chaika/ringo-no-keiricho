// @vitest-environment happy-dom
import { DOMWrapper, enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseOfficeFile, parseYearFile, serializeOfficeFile } from '@core/io'
import { buildGeneralLedgerCsvRows, listGeneralLedgerAccounts } from '@core/ledger/generalLedger'
import { listSubAccountChoices } from '@core/ledger/subAccountBalances'
import { buildTrialBalance } from '@core/ledger/trialBalance'
import { buildTrialBalanceCsvRows } from '@core/ledger/trialBalanceCsv'
import { buildYearlyTrend } from '@core/ledger/yearlyTrend'
import { buildYearlyTrendCsvRows } from '@core/ledger/yearlyTrendCsv'
import type { OfficeFile, YearFile } from '@core/model'
import { asClosedYear } from '../fixtures/closedYear'
import { subAccountBalancesPaper, trialBalancePaper } from '../../src/components/printPaper'
import type { Paper } from '../../src/components/printPaper'
import type { LedgerStorage } from '../../src/storage/types'
import { formatDateTime } from '../../src/stores/dateTime'
import type { LedgerStore } from '../../src/stores/ledger'
import { activeField, focusField, typeComposing } from './cashbookInput'
import { confirmDelete, dialogButtonNames, dialogTitle, focusedButtonName } from './deleteConfirm'
import { click, clickableByName, compact, editYearFile, firstMissingInOrder, hasClickable, mountApp, storageWithLedgers, tabs, textOf } from './mountApp'
import { clickInDialog, openNoticeDialog } from './procedures'
import { createExitRequests } from './transferPage'
import { ACCOUNT, TEST_YEAR, storageWithOpenRequests, yearFolderOf } from './support'

enableAutoUnmount(afterEach)

// Issue 旧#9「勘定科目・補助科目」の画面（要件定義.md 5.8、docs/design/Kamoku.dc.html）。
// 決まりと計算は core と store（tests/app/ledger-accounts.test.ts）で確かめ、ここでは画面から操作でき、変えた内容が帳簿に入ることを確かめる。
// 読み上げ名（aria-label）は見本のもの。

const NOW = () => new Date('2026-05-20T09:30:00+09:00')
const OFFICE_NAME = '架空の事業所'
const FOLDER = yearFolderOf(OFFICE_NAME, TEST_YEAR)

// 見本の区分の木（上から順）。数字は階層（いちばん上が1）
const TREE_ITEMS: readonly (readonly [string, number])[] = [
  ['資産の部', 1],
  ['流動資産', 2],
  ['現預金', 3],
  ['その他の流動資産', 3],
  ['固定資産', 2],
  ['有形固定資産', 3],
  ['無形固定資産', 3],
  ['投資等', 3],
  ['繰延資産', 2],
  ['負債の部', 1],
  ['流動負債', 2],
  ['固定負債', 2],
  ['引当金', 2],
  ['純資産の部', 1],
  ['売上関係', 1],
  ['仕入関係', 1],
  ['販売費及び一般管理費', 1],
  ['営業外損益', 1],
  ['営業外収益', 2],
  ['営業外費用', 2],
  ['特別損益', 1],
  ['特別利益', 2],
  ['特別損失', 2],
  ['その他', 1],
]

// 勘定科目が入らない見出し（押せない）
const TREE_HEADINGS = ['資産の部', '流動資産', '固定資産', '負債の部', '営業外損益', '特別損益']

// 帳簿を作って開き、メニューから「勘定科目・補助科目」を選んだところまで進める。
async function mountAccountsPage() {
  const storage = await storageWithLedgers([{ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR }])
  const mounted = await mountApp(storage, NOW)
  await mounted.session.openBook(FOLDER)
  await flushPromises()
  await click(clickableByName(mounted.wrapper.get('nav'), '勘定科目・補助科目'))
  return { storage, ...mounted }
}

function main(wrapper: VueWrapper) {
  return wrapper.get('main')
}

function categoryList(wrapper: VueWrapper) {
  return main(wrapper).get('[role="list"][aria-label="勘定科目の区分"]')
}

// 区分の一覧の行（見出しも含む）
function categoryItems(wrapper: VueWrapper): DOMWrapper<Element>[] {
  return categoryList(wrapper).findAll('[role="listitem"]')
}

// 区分を選ぶボタン（見出しには無い）
function categoryButton(wrapper: VueWrapper, name: string): DOMWrapper<Element> {
  const found = categoryList(wrapper)
    .findAll('[role="button"]')
    .filter((item) => textOf(item) === compact(name))
  if (found.length !== 1) throw new Error(`区分「${name}」のボタンが${found.length}個ある（1個のはず）`)
  return found[0]
}

// 押せる欄（入力欄を開ける欄と、行を選ぶ欄）。役割が button で、読み上げ名がちょうどその名前のもの
function entrance(wrapper: VueWrapper, label: string): DOMWrapper<HTMLElement> {
  const found = main(wrapper).findAll<HTMLElement>(`[role="button"][aria-label="${label}"]`)
  if (found.length !== 1) throw new Error(`読み上げ名「${label}」の押せる欄が${found.length}個ある（1個のはず）`)
  return found[0]
}

// 押せる欄の説明（aria-describedby が指す要素の文字。指す順）
function descriptionOf(item: DOMWrapper<Element>): string[] {
  const ids = item.attributes('aria-describedby')
  if (ids === undefined) throw new Error('説明（aria-describedby）が無い')
  return ids.split(' ').map((id) => {
    const described = document.getElementById(id)
    if (described === null) throw new Error(`説明の指す要素が無い: ${id}`)
    return described.textContent ?? ''
  })
}

function byLabel(wrapper: VueWrapper, label: string): DOMWrapper<Element> {
  const found = main(wrapper).findAll(`[aria-label="${label}"]`)
  if (found.length !== 1) throw new Error(`読み上げ名「${label}」の要素が${found.length}個ある（1個のはず）`)
  return found[0]
}

function checkboxesByLabel(wrapper: VueWrapper, label: string): DOMWrapper<HTMLInputElement>[] {
  return main(wrapper).findAll<HTMLInputElement>(`input[type="checkbox"][aria-label="${label}"]`)
}

// 表の行（勘定科目の行か、補助科目の行）。3番目の欄（名前の欄）の文字が、ちょうどその名前の行
function rowOf(wrapper: VueWrapper, name: string): DOMWrapper<Element> {
  const found = main(wrapper)
    .findAll('.r')
    .filter((row) => compact(row.element.children[2]?.textContent ?? '') === compact(name))
  if (found.length !== 1) throw new Error(`「${name}」の行が${found.length}個ある（1個のはず）`)
  return found[0]
}

// 行の欄（左から 0: 表示、1: 貸借、2: 名前、3: KANA、4: 補助科目、5: 開始残高か確定申告の欄、6: 削除）
const COLUMN = { side: 1, name: 2, kana: 3, opening: 5 } as const

function cellOf(wrapper: VueWrapper, name: string, column: number): DOMWrapper<Element> {
  const cell = rowOf(wrapper, name).element.children[column]
  if (cell === undefined) throw new Error(`「${name}」の行に、${column}番目の欄がない`)
  return new DOMWrapper(cell)
}

// 勘定科目の行を選ぶ（貸借の欄を押す。名前の欄を押すと、入力欄になる）
async function selectRow(wrapper: VueWrapper, name: string): Promise<void> {
  await click(cellOf(wrapper, name, COLUMN.side))
}

function inputByLabel(wrapper: VueWrapper, label: string): DOMWrapper<HTMLInputElement> {
  return byLabel(wrapper, label) as DOMWrapper<HTMLInputElement>
}

function hasLabel(wrapper: VueWrapper, label: string): boolean {
  return main(wrapper).findAll(`[aria-label="${label}"]`).length > 0
}

// 欄を押して入力欄にし、文字を入れる（まだ確定しない）。入力欄を返す
async function typeInto(wrapper: VueWrapper, name: string, column: number, label: string, text: string): Promise<DOMWrapper<HTMLInputElement>> {
  await click(cellOf(wrapper, name, column))
  const input = inputByLabel(wrapper, label)
  await input.setValue(text)
  return input
}

async function pressEnter(input: DOMWrapper<Element>): Promise<void> {
  await input.trigger('keydown', { key: 'Enter' })
  await flushPromises()
}

// 勘定科目の追加の行（表の最後）に入れたものを、名前の欄の return で足す。損益の区分では、欄の読み上げ名の頭に区分の名前が付く
async function addNewAccount(wrapper: VueWrapper): Promise<void> {
  const found = main(wrapper).findAll('[aria-label$="新しい勘定科目の名前"]')
  if (found.length !== 1) throw new Error(`勘定科目の追加の行の名前の欄が${found.length}個ある（1個のはず）`)
  await pressEnter(found[0])
}

// 画面に出ている、断った理由（欄の下の赤い文）
function alerts(wrapper: VueWrapper): string[] {
  return main(wrapper)
    .findAll('[role="alert"]')
    .map((item) => item.text())
}

// 「削除」のボタン。削除できる行にだけ出し、名前（読み上げ名）は「<名前>を削除」
function deleteButton(wrapper: VueWrapper, label: string): DOMWrapper<HTMLButtonElement> {
  const found = main(wrapper)
    .findAll<HTMLButtonElement>('button')
    .filter((button) => (button.attributes('aria-label') ?? '').startsWith(`${label}を削除`))
  if (found.length !== 1) throw new Error(`「${label}を削除」のボタンが${found.length}個ある（1個のはず）`)
  return found[0]
}

// 削除できない行の「使用中」（Issue 旧#37）。ボタンにせず、読み上げ名は「<名前>は使用中（<理由>）」
function inUseMark(wrapper: VueWrapper, label: string): DOMWrapper<Element> {
  const found = main(wrapper)
    .findAll('[aria-label]')
    .filter((item) => (item.attributes('aria-label') ?? '').startsWith(`${label}は使用中`))
  if (found.length !== 1) throw new Error(`「${label}は使用中」の要素が${found.length}個ある（1個のはず）`)
  return found[0]
}

// 削除できない行の、削除の列が「使用中」の文字で、ボタンでなく、理由が読み上げ名にあること
function expectInUse(wrapper: VueWrapper, label: string, reason: string): void {
  const mark = inUseMark(wrapper, label)
  expect(mark.element.tagName).not.toBe('BUTTON')
  expect(mark.find('button').exists()).toBe(false)
  expect(mark.attributes('role')).toBe('img')
  expect(textOf(mark)).toBe('使用中')
  expect(mark.classes()).toContain('m')
  expect(mark.attributes('aria-label')).toBe(`${label}は使用中（${reason}）`)
  // 押せるボタンとしての「削除」は無い
  expect(main(wrapper).findAll('button').filter((button) => (button.attributes('aria-label') ?? '').startsWith(`${label}を削除`))).toHaveLength(0)
}

// 最初から入っていて使っていない勘定科目。削除できず、削除の列に「削除」も「使用中」も出ないこと
function expectDeleteColumnBlank(wrapper: VueWrapper, name: string): void {
  expect(rowOf(wrapper, name).findAll('.del')).toHaveLength(0)
}

// 選択の候補の文字（上から順）
function optionTexts(select: DOMWrapper<Element>): string[] {
  return select.findAll('option').map(textOf)
}

async function pressUndo(isRedo = false): Promise<void> {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, shiftKey: isRedo }))
  await flushPromises()
}

// 名前・KANA の変更の確認の窓（Issue 旧#72 の14）。入っている名前・KANA を別の文字に変えて確定すると出る。開いていなければ失敗させる
function requireChangeDialog(): HTMLElement {
  const dialog = openNoticeDialog()
  if (dialog === null) throw new Error('変更の確認の窓が出ていない')
  return dialog
}

// 窓の「変更」を押す
async function confirmChange(): Promise<void> {
  await clickInDialog(requireChangeDialog(), '変更')
}

// 窓の「やめる」を押す
async function cancelChange(): Promise<void> {
  await clickInDialog(requireChangeDialog(), 'やめる')
}

// 勘定科目の行の、補助科目を開け閉めする矢印のボタン（Issue 旧#72 の2）。行の中の、「削除」でないボタン
function toggleButton(wrapper: VueWrapper, name: string): DOMWrapper<HTMLButtonElement> {
  const found = rowOf(wrapper, name)
    .findAll<HTMLButtonElement>('button')
    .filter((button) => !(button.attributes('aria-label') ?? '').endsWith('を削除'))
  if (found.length !== 1) throw new Error(`「${name}」の行の、開け閉めのボタンが${found.length}個ある（1個のはず）`)
  return found[0]
}

// 勘定科目の行が伝えている、補助科目を開いているか（aria-expanded）。行の中のどの要素が持つかは決めない。持つ要素が無いか、値がそろっていなければ失敗させる
function isExpanded(wrapper: VueWrapper, name: string): boolean {
  const values = rowOf(wrapper, name)
    .findAll('[aria-expanded]')
    .map((item) => item.attributes('aria-expanded'))
  if (values.length === 0 || new Set(values).size !== 1) throw new Error(`「${name}」の行の aria-expanded が ${JSON.stringify(values)}（1つの値にそろうはず）`)
  return values[0] === 'true'
}

function header(wrapper: VueWrapper) {
  return wrapper.get('header')
}

// select の、文字がその候補の option を選ぶ
async function chooseOption(select: DOMWrapper<Element>, text: string): Promise<void> {
  const option = select.findAll('option').find((item) => textOf(item) === compact(text))
  if (option === undefined) throw new Error(`候補「${text}」がない`)
  await select.setValue((option.element as HTMLOptionElement).value)
  await flushPromises()
}

async function readOffice(storage: LedgerStorage): Promise<OfficeFile> {
  const result = parseOfficeFile(await storage.readText(FOLDER, 'office.json'))
  if (!result.ok) throw new Error(`office.json が検査に通らない: ${JSON.stringify(result.issues)}`)
  return result.value
}

async function readYear(storage: LedgerStorage): Promise<YearFile> {
  const result = parseYearFile(await storage.readText(FOLDER, `${TEST_YEAR}.json`))
  if (!result.ok) throw new Error(`年度のファイルが検査に通らない: ${JSON.stringify(result.issues)}`)
  return result.value
}

function yearAccount(store: LedgerStore, name: string) {
  const found = store.year.value?.accounts.filter((account) => account.name === name) ?? []
  if (found.length !== 1) throw new Error(`年度のファイルに「${name}」が${found.length}個ある（1個のはず）`)
  return found[0]
}

describe('勘定科目・補助科目の画面', () => {
  it('メニューで選ぶと、見出しと、見本の順の区分の木が出る', async () => {
    const { wrapper } = await mountAccountsPage()

    expect(textOf(main(wrapper).get('h1'))).toBe('勘定科目・補助科目')
    expect(categoryItems(wrapper).map(textOf)).toEqual(TREE_ITEMS.map(([name]) => name))
  })

  it('区分の一覧は、階層（aria-level）付きのリスト。区分だけが押せて、見出しは押せる要素でない', async () => {
    const { wrapper } = await mountAccountsPage()

    expect(categoryItems(wrapper).map((item) => [textOf(item), Number(item.attributes('aria-level'))])).toEqual(TREE_ITEMS)
    const buttons = categoryList(wrapper).findAll('[role="button"]')
    expect(buttons.map(textOf)).toEqual(TREE_ITEMS.map(([name]) => name).filter((name) => !TREE_HEADINGS.includes(name)))
    expect(buttons.every((button) => button.attributes('tabindex') === '0')).toBe(true)
    // キーボードで止まる所と、開閉・選択の状態を持つ所は、区分のボタンだけ
    expect(categoryList(wrapper).findAll('[tabindex], [aria-expanded], [aria-selected], [aria-current]')).toHaveLength(buttons.length)
  })

  it('区分は、return と space でも選べる', async () => {
    const { wrapper } = await mountAccountsPage()

    await categoryButton(wrapper, '販売費及び一般管理費').trigger('keydown', { key: 'Enter' })
    expect(textOf(main(wrapper).get('.category b'))).toBe('販売費及び一般管理費')

    await categoryButton(wrapper, '流動負債').trigger('keydown', { key: ' ' })
    expect(textOf(main(wrapper).get('.category b'))).toBe('負債の部／流動負債')
  })

  it('プルダウンで区分を選ぶと、表とボタンの区分名が変わり、一覧が閉じる', async () => {
    const { wrapper } = await mountAccountsPage()

    await click(clickableByName(main(wrapper), '区分：現預金'))
    const menu = main(wrapper).get('[role="menu"][aria-label="勘定科目の区分"]')
    expect(textOf(menu.get('[aria-checked="true"]'))).toBe('現預金')
    await click(clickableByName(menu, '販売費及び一般管理費'))

    expect(main(wrapper).find('[role="menu"]').exists()).toBe(false)
    expect(clickableByName(main(wrapper), '区分：販売費及び一般管理費').attributes('aria-expanded')).toBe('false')
    expect(textOf(main(wrapper).get('.category b'))).toBe('販売費及び一般管理費')
    expect(textOf(main(wrapper).get('.table'))).toContain('消耗品費')
  })

  it('プルダウンの見出しは選べず、押しても一覧が閉じない', async () => {
    const { wrapper } = await mountAccountsPage()
    const toggle = clickableByName(main(wrapper), '区分：現預金')
    await click(toggle)
    const menu = main(wrapper).get('[role="menu"][aria-label="勘定科目の区分"]')
    const heading = menu.findAll('.menu-heading').find((item) => textOf(item) === '資産の部')

    expect(heading?.element.closest('button, [role^="menuitem"], [tabindex]')).toBeNull()
    // 押したときにフォーカスが移ると、↑↓ と esc が効かなくなる
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    heading?.element.dispatchEvent(press)
    expect(press.defaultPrevented).toBe(true)
    await heading?.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(textOf(menu.get('[aria-checked="true"]'))).toBe('現預金')
  })

  it('現預金を選ぶと、その区分の勘定科目が表に並ぶ。区分の名前と表の見出しは見本のとおり', async () => {
    const { wrapper } = await mountAccountsPage()

    await click(categoryButton(wrapper, '現預金'))

    const text = textOf(main(wrapper))
    expect(text).toContain('資産の部／流動資産／現預金')
    expect(firstMissingInOrder(text, ['表示', '貸借', '名前', 'KANA（入力用）', '補助科目', '開始残高'])).toBeNull()
    expect(firstMissingInOrder(text, ['現金', '小口現金', '当座預金', '普通預金', '定期積立', '定期預金', 'その他の預金'])).toBeNull()
    expect(text).not.toContain('売上高')
  })

  it('現預金に開始残高のある勘定科目を足すと、帳簿の両方のファイルに入り、開始残高の合計に出て、出納帳の開始残高に反映される', async () => {
    const { wrapper, store, storage } = await mountAccountsPage()
    await click(categoryButton(wrapper, '現預金'))

    await byLabel(wrapper, '新しい勘定科目の名前').setValue('ネット銀行')
    await byLabel(wrapper, '新しい勘定科目のKANA').setValue('NETTOGINKOU')
    await byLabel(wrapper, '新しい勘定科目の開始残高').setValue('35000')
    await addNewAccount(wrapper)
    await store.flushSaves()

    const added = yearAccount(store, 'ネット銀行')
    expect(added).toMatchObject({ id: expect.stringMatching(/^a_[0-9a-z]{12}$/), kana: 'NETTOGINKOU', category: 'cash', opening: 35000 })
    expect((await readOffice(storage)).accounts.filter((account) => account.id === added.id)).toHaveLength(1)
    expect((await readYear(storage)).accounts.filter((account) => account.id === added.id)).toHaveLength(1)
    const text = textOf(main(wrapper))
    expect(text).toContain('ネット銀行')
    expect(firstMissingInOrder(text, ['開始残高の合計', '借方', '35,000', '貸方', '0'])).toBeNull()

    // 同じ App のまま出納帳へ移り、足した口座のタブを見る
    await click(clickableByName(wrapper.get('nav'), '出納帳'))
    // タブの文字は、キーの札（⌘1 など）のあとに名前が続く
    const tab = tabs(main(wrapper)).find((item) => textOf(item).endsWith('ネット銀行'))
    if (tab === undefined) throw new Error('ネット銀行のタブがない')
    await click(tab)
    expect(textOf(main(wrapper))).toContain('開始残高35,000')
  })

  it('貸借が合っているときは「✓ 貸借が合っています」が出る', async () => {
    const { wrapper } = await mountAccountsPage()
    await click(categoryButton(wrapper, '現預金'))

    expect(firstMissingInOrder(textOf(main(wrapper)), ['開始残高の合計', '借方', '0', '貸方', '0', '✓貸借が合っています'])).toBeNull()
  })

  it('名前が既にある勘定科目と重なる追加は断り、入れた値を残す', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await click(categoryButton(wrapper, '現預金'))
    const office = store.office.value

    await byLabel(wrapper, '新しい勘定科目の名前').setValue('現金')
    await addNewAccount(wrapper)

    expect(store.office.value).toBe(office)
    expect((byLabel(wrapper, '新しい勘定科目の名前').element as HTMLInputElement).value).toBe('現金')
    expect(alerts(wrapper)).toEqual(['同じ名前の勘定科目があります'])
  })

  it('勘定科目の行を選ぶと、補助科目の追加の行が出て、補助科目を足せる。勘定科目の開始残高は変わらない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    store.changeAccounts({ type: 'setOpening', id: yearAccount(store, '普通預金').id, opening: 800000 })
    await click(categoryButton(wrapper, '現預金'))

    await selectRow(wrapper, '普通預金')
    const nameInput = byLabel(wrapper, '普通預金の新しい補助科目の名前')
    await nameInput.setValue('A銀行')
    await byLabel(wrapper, '普通預金の新しい補助科目のKANA').setValue('AGINKOU')
    await byLabel(wrapper, '普通預金の新しい補助科目の開始残高').setValue('800000')
    await nameInput.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    // 開始残高がある勘定科目に1つ目の補助科目を足すので、入れる先を聞く窓が出る（要件定義.md 5.1）
    const dialog = openNoticeDialog()
    if (dialog === null) throw new Error('入れる先を聞く窓が出ていない')
    await clickInDialog(dialog, 'A銀行に入れる')

    const deposit = yearAccount(store, '普通預金')
    expect(deposit.subAccounts).toMatchObject([{ name: 'A銀行', kana: 'AGINKOU', opening: 800000 }])
    expect(deposit.opening).toBe(800000)
    expect(firstMissingInOrder(textOf(main(wrapper)), ['普通預金', '1件', '800,000', 'A銀行', 'AGINKOU', '800,000'])).toBeNull()
  })

  it('名前を入れると次の補助科目の空の行が出て、そこへ移ると上の行が足され、続けて次を入れられる', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await selectRow(wrapper, '普通預金')
    const nextLabel = '普通預金の次の補助科目の名前'
    expect(hasLabel(wrapper, nextLabel)).toBe(false)

    await focusField(inputByLabel(wrapper, '普通預金の新しい補助科目の名前').element)
    await byLabel(wrapper, '普通預金の新しい補助科目の名前').setValue('A銀行')
    expect(hasLabel(wrapper, nextLabel)).toBe(true)

    // 名前を消すと、次の行も消える
    await byLabel(wrapper, '普通預金の新しい補助科目の名前').setValue('')
    expect(hasLabel(wrapper, nextLabel)).toBe(false)

    // 同じ行の中の移動では足さない
    await byLabel(wrapper, '普通預金の新しい補助科目の名前').setValue('A銀行')
    await focusField(inputByLabel(wrapper, '普通預金の新しい補助科目のKANA').element)
    await byLabel(wrapper, '普通預金の新しい補助科目のKANA').setValue('AGINKOU')
    expect(yearAccount(store, '普通預金').subAccounts).toEqual([])

    await focusField(inputByLabel(wrapper, nextLabel).element)
    expect(yearAccount(store, '普通預金').subAccounts).toMatchObject([{ name: 'A銀行', kana: 'AGINKOU', opening: 0 }])
    const nameInput = byLabel(wrapper, '普通預金の新しい補助科目の名前').element as HTMLInputElement
    expect(document.activeElement).toBe(nameInput)
    expect(nameInput.value).toBe('')
    expect(hasLabel(wrapper, nextLabel)).toBe(false)
  })

  it('追加の行を空のまま離れても、何も足さず、理由も出さない。名前だけ無いまま離れると、入れた値を残して理由を出す', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await selectRow(wrapper, '普通預金')
    const year = store.year.value

    await focusField(inputByLabel(wrapper, '普通預金の新しい補助科目の名前').element)
    await focusField(inputByLabel(wrapper, '新しい勘定科目の名前').element)
    expect(alerts(wrapper)).toEqual([])

    await focusField(inputByLabel(wrapper, '普通預金の新しい補助科目のKANA').element)
    await byLabel(wrapper, '普通預金の新しい補助科目のKANA').setValue('AGINKOU')
    await focusField(inputByLabel(wrapper, '新しい勘定科目の名前').element)
    expect(alerts(wrapper)).toEqual(['名前を入れてください'])
    expect(inputByLabel(wrapper, '普通預金の新しい補助科目のKANA').element.value).toBe('AGINKOU')
    expect(store.year.value).toBe(year)
  })

  it('次の行へ移ったときに名前が重なっていると、足さずに理由を出し、名前の欄へ戻る', async () => {
    const { wrapper, store } = await mountAccountsPage()
    store.changeAccounts({ type: 'addSubAccount', accountId: yearAccount(store, '普通預金').id, name: 'A銀行', kana: 'AGINKOU', opening: 0 })
    await flushPromises()
    await selectRow(wrapper, '普通預金')

    await focusField(inputByLabel(wrapper, '普通預金の新しい補助科目の名前').element)
    await byLabel(wrapper, '普通預金の新しい補助科目の名前').setValue('A銀行')
    await focusField(inputByLabel(wrapper, '普通預金の次の補助科目のKANA').element)

    expect(yearAccount(store, '普通預金').subAccounts).toHaveLength(1)
    expect(alerts(wrapper)).toEqual(['同じ名前の補助科目があります'])
    expect(document.activeElement).toBe(byLabel(wrapper, '普通預金の新しい補助科目の名前').element)
  })

  it('追加の行に名前を入れたまま、ほかの画面へ移っても、補助科目は足される', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await selectRow(wrapper, '普通預金')
    await byLabel(wrapper, '普通預金の新しい補助科目の名前').setValue('A銀行')

    await click(clickableByName(wrapper.get('nav'), '摘要'))

    expect(yearAccount(store, '普通預金').subAccounts).toMatchObject([{ name: 'A銀行' }])
  })

  it('仕訳で使っている勘定科目の「表示」は外せない。使っていない勘定科目の「表示」は外せる', async () => {
    const { wrapper, store } = await mountAccountsPage()
    store.saveCashbookRow({
      voucherId: null,
      tab: { accountId: ACCOUNT.cash, subAccountId: null, accountName: '現金', subAccountName: null },
      input: { dateInput: '5/3', counterpartAccountId: ACCOUNT.supplies, subAccountId: null, text: '架空の封筒', incomeInput: '', expenseInput: '1280', businessPercentInput: null },
    })
    await click(categoryButton(wrapper, '現預金'))

    const locked = checkboxesByLabel(wrapper, '表示する（仕訳で使っているので外せません）')
    expect(locked).toHaveLength(1)
    expect(locked[0].element.disabled).toBe(true)
    expect(locked[0].element.checked).toBe(true)

    // 現金の次の行（小口現金）の「表示」を外す
    const [pettyCash] = checkboxesByLabel(wrapper, '表示する')
    await pettyCash.setValue(false)
    await flushPromises()
    expect(yearAccount(store, '小口現金').visible).toBe(false)
    expect(store.office.value?.accounts.find((account) => account.name === '小口現金')?.visible).toBe(false)
  })

  it('販売費及び一般管理費では、確定申告の欄を選べ、確定申告の欄を選んで勘定科目を足せる', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await click(categoryButton(wrapper, '販売費及び一般管理費'))

    expect(textOf(main(wrapper).get('.r.h'))).toContain(compact('確定申告の欄（任意）'))
    expect(textOf(main(wrapper))).not.toContain('決算書の欄')
    await chooseOption(byLabel(wrapper, '新聞図書費の確定申告の欄'), '⑰ 消耗品費')
    expect(yearAccount(store, '新聞図書費').formLine).toBe('supplies')

    await byLabel(wrapper, '販売費及び一般管理費の新しい勘定科目の名前').setValue('撮影費')
    await byLabel(wrapper, '販売費及び一般管理費の新しい勘定科目のKANA').setValue('SATSUEI')
    await chooseOption(byLabel(wrapper, '販売費及び一般管理費の新しい勘定科目の確定申告の欄'), '空いている欄に書く')
    await addNewAccount(wrapper)

    expect(yearAccount(store, '撮影費')).toMatchObject({ category: 'sga', formLine: 'blank', opening: 0 })
  })

  it.each(['販売費及び一般管理費', '営業外費用', '特別損失'])('「%s」では、行の選択にも追加の行の選択にも「空いている欄に書く」が出る', async (category) => {
    const { wrapper } = await mountAccountsPage()
    await click(categoryButton(wrapper, category))

    const rowSelects = main(wrapper).findAll('select[aria-label$="の確定申告の欄"]').filter((select) => !(select.attributes('aria-label') ?? '').includes('新しい勘定科目'))
    expect(rowSelects.length).toBeGreaterThan(0)
    for (const select of rowSelects) expect(optionTexts(select)).toContain('空いている欄に書く')
    expect(optionTexts(byLabel(wrapper, `${category}の新しい勘定科目の確定申告の欄`))).toContain('空いている欄に書く')
  })

  it.each(['売上関係', '仕入関係', '営業外収益', '特別利益'])('「%s」では、行の選択にも追加の行の選択にも「空いている欄に書く」が出ない。ほかの候補は出る', async (category) => {
    const { wrapper } = await mountAccountsPage()
    await click(categoryButton(wrapper, category))

    const rowSelects = main(wrapper).findAll('select[aria-label$="の確定申告の欄"]').filter((select) => !(select.attributes('aria-label') ?? '').includes('新しい勘定科目'))
    expect(rowSelects.length).toBeGreaterThan(0)
    for (const select of rowSelects) {
      expect(optionTexts(select)).not.toContain('空いている欄に書く')
      expect(optionTexts(select)).toContain(compact('⑫ 通信費'))
      expect(optionTexts(select)).toContain('決算書に書かない')
    }
    const addSelect = byLabel(wrapper, `${category}の新しい勘定科目の確定申告の欄`)
    expect(optionTexts(addSelect)).not.toContain('空いている欄に書く')
    expect(optionTexts(addSelect)).toContain('決算書に書かない')
  })

  it('画面からの変更も、取り消しで両方のファイルとも戻る', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await click(categoryButton(wrapper, '現預金'))
    await byLabel(wrapper, '新しい勘定科目の名前').setValue('ネット銀行')
    await addNewAccount(wrapper)
    const id = yearAccount(store, 'ネット銀行').id

    store.undo()
    await flushPromises()

    expect(store.office.value?.accounts.some((account) => account.id === id)).toBe(false)
    expect(store.year.value?.accounts.some((account) => account.id === id)).toBe(false)
    expect(textOf(main(wrapper))).not.toContain('ネット銀行')
  })

  it('初めは現預金を選んでいる。区分を選ぶと、選んだ区分だけに aria-current が付く', async () => {
    const { wrapper } = await mountAccountsPage()
    const current = () => categoryList(wrapper).findAll('[aria-current="true"]').map(textOf)

    expect(current()).toEqual(['現預金'])

    await click(categoryButton(wrapper, '販売費及び一般管理費'))

    expect(current()).toEqual(['販売費及び一般管理費'])
    // 見出し（資産の部など）は押しても区分が変わらない
    const [heading] = categoryItems(wrapper).filter((item) => textOf(item) === '資産の部')
    await click(heading.find('.ti'))
    expect(current()).toEqual(['販売費及び一般管理費'])
    expect(textOf(main(wrapper).get('.category b'))).toBe('販売費及び一般管理費')
  })

  it('断られた追加は、理由のある欄だけに印が付き、打ち直すと消える', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const year = store.year.value

    await byLabel(wrapper, '新しい勘定科目の名前').setValue('ネット銀行')
    await byLabel(wrapper, '新しい勘定科目のKANA').setValue('ねっと')
    await addNewAccount(wrapper)

    expect(store.year.value).toBe(year)
    expect(byLabel(wrapper, '新しい勘定科目のKANA').attributes('aria-invalid')).toBe('true')
    expect(byLabel(wrapper, '新しい勘定科目の名前').attributes('aria-invalid')).toBeUndefined()
    expect(alerts(wrapper)).toEqual(['KANAは半角の英字と数字で入れてください'])

    await byLabel(wrapper, '新しい勘定科目のKANA').setValue('NETTO')
    expect(byLabel(wrapper, '新しい勘定科目のKANA').attributes('aria-invalid')).toBeUndefined()
    expect(alerts(wrapper)).toEqual([])

    // 数字でない開始残高は、帳簿を変えずに開始残高の欄に印を付ける
    await byLabel(wrapper, '新しい勘定科目の開始残高').setValue('abc')
    await addNewAccount(wrapper)
    expect(store.year.value).toBe(year)
    expect(byLabel(wrapper, '新しい勘定科目の開始残高').attributes('aria-invalid')).toBe('true')
    expect(alerts(wrapper)).toEqual(['開始残高は数字で入れてください'])
  })

  it('日本語入力がオンのまま開始残高に数字を打っても、変換中にせず、離れると半角になる。表の欄は、打っている間に確定しない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await focusField(byLabel(wrapper, '新しい勘定科目の開始残高').element as HTMLInputElement)
    await typeComposing('１')
    await typeComposing('２')
    expect(activeField().value).toBe('１２')
    await focusField(byLabel(wrapper, '新しい勘定科目の名前').element as HTMLInputElement)
    expect(inputByLabel(wrapper, '新しい勘定科目の開始残高').element.value).toBe('12')

    const year = store.year.value
    const field = (await typeInto(wrapper, '現金', COLUMN.opening, '現金の開始残高', '')).element
    field.focus()
    await typeComposing('３')
    await typeComposing('４')
    expect(document.activeElement).toBe(field)
    expect(field.value).toBe('３４')
    expect(store.year.value).toBe(year)
  })

  it('足したあとは、追加の行が空に戻る', async () => {
    const { wrapper } = await mountAccountsPage()

    await byLabel(wrapper, '新しい勘定科目の名前').setValue('ネット銀行')
    await byLabel(wrapper, '新しい勘定科目の開始残高').setValue('-1,000')
    await addNewAccount(wrapper)

    expect((byLabel(wrapper, '新しい勘定科目の名前').element as HTMLInputElement).value).toBe('')
    expect((byLabel(wrapper, '新しい勘定科目の開始残高').element as HTMLInputElement).value).toBe('')
    expect(firstMissingInOrder(textOf(main(wrapper)), ['ネット銀行', '-1,000', '開始残高の合計', '借方', '-1,000', '貸方', '0'])).toBeNull()
  })

  it('貸借が合っていないときは「✓ 貸借が合っています」が出ない', async () => {
    const { wrapper, store } = await mountAccountsPage()

    store.changeAccounts({ type: 'setOpening', id: ACCOUNT.cash, opening: 35000 })
    await flushPromises()

    expect(textOf(main(wrapper))).not.toContain('貸借が合っています')
    expect(firstMissingInOrder(textOf(main(wrapper)), ['開始残高の合計', '借方', '35,000', '貸方', '0', '差額35,000', '貸借が合っていません'])).toBeNull()
  })

  it('補助科目のある勘定科目の開始残高には「補助科目の合計」の説明が付く。変換を確定する return では補助科目を足さない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await selectRow(wrapper, '普通預金')
    const nameInput = byLabel(wrapper, '普通預金の新しい補助科目の名前')
    await nameInput.setValue('A銀行')

    await nameInput.trigger('keydown', { key: 'Enter', isComposing: true })
    expect(yearAccount(store, '普通預金').subAccounts).toEqual([])
    expect(main(wrapper).findAll('[title="補助科目の合計"]')).toHaveLength(0)

    await nameInput.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(yearAccount(store, '普通預金').subAccounts).toHaveLength(1)
    expect(main(wrapper).findAll('[title="補助科目の合計"]')).toHaveLength(1)
    expect((byLabel(wrapper, '普通預金の新しい補助科目の名前').element as HTMLInputElement).value).toBe('')
  })

  it('勘定科目を足せない区分（純資産の部）には追加の行が出ず、元入金には補助科目の追加の行が出ない。使っていない間は「表示」を外せる', async () => {
    const { wrapper } = await mountAccountsPage()
    await click(categoryButton(wrapper, '純資産の部'))

    expect(main(wrapper).findAll('[aria-label$="新しい勘定科目の名前"]')).toHaveLength(0)
    const box = rowOf(wrapper, '元入金').get<HTMLInputElement>('input[type="checkbox"]')
    expect(box.element.disabled).toBe(false)

    await selectRow(wrapper, '元入金')
    expect(main(wrapper).findAll('[aria-label="元入金の新しい補助科目の名前"]')).toHaveLength(0)
  })

  it('開始残高のある補助科目の「表示」は外せず、理由が読み上げ名にある', async () => {
    const { wrapper, store } = await mountAccountsPage()
    store.changeAccounts({ type: 'addSubAccount', accountId: yearAccount(store, '定期積立').id, name: '架空の口座', kana: '', opening: 800 })
    await flushPromises()
    await selectRow(wrapper, '定期積立')

    const box = rowOf(wrapper, '架空の口座').get<HTMLInputElement>('input[type="checkbox"]')
    expect(box.element.disabled).toBe(true)
    expect(box.attributes('aria-label')).toBe('表示する（開始残高があるので外せません）')
  })

  it('確定済みの年度では、追加の行と削除のボタンも「使用中」も出ず、「表示」・確定申告の欄・名前・KANA・開始残高を変えられない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    store.applyChange('year', (file) => {
      return asClosedYear(file, '2026-05-20T09:30:00+09:00')
    })
    await flushPromises()

    expect(main(wrapper).findAll('[aria-label$="新しい勘定科目の名前"]')).toHaveLength(0)
    expect(checkboxesByLabel(wrapper, '表示する').every((checkbox) => checkbox.element.disabled)).toBe(true)
    await selectRow(wrapper, '普通預金')
    expect(main(wrapper).findAll('[aria-label="普通預金の新しい補助科目の名前"]')).toHaveLength(0)
    // 欄を押しても入力欄にならず、削除のボタンも無い
    for (const column of [COLUMN.name, COLUMN.kana, COLUMN.opening]) await click(cellOf(wrapper, '普通預金', column))
    expect(main(wrapper).findAll('input:not([type="checkbox"])')).toHaveLength(0)
    // 区分を選ぶボタンのほかに残るのは、補助科目を開け閉めする矢印だけ（見るだけの年度でも、補助科目は開け閉めできる。Issue 旧#72 の2）
    const buttons = main(wrapper).findAll('button').filter((button) => button.element.closest('.category-menu') === null)
    expect(buttons.filter((button) => !(button.attributes('aria-label') ?? '').endsWith('の補助科目'))).toHaveLength(0)
    expect(textOf(main(wrapper))).not.toContain('使用中')

    await click(categoryButton(wrapper, '純資産の部'))
    expect(textOf(main(wrapper))).not.toContain('使用中')
    expect(main(wrapper).findAll('[aria-label^="元入金は使用中"]')).toHaveLength(0)

    await click(categoryButton(wrapper, '販売費及び一般管理費'))
    expect((byLabel(wrapper, '新聞図書費の確定申告の欄').element as HTMLSelectElement).disabled).toBe(true)
  })

  it('確定済みの年度では、補助科目の行にも、仕訳で使っていてもいなくても、削除のボタンも「使用中」も出ない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const depositId = yearAccount(store, '普通預金').id
    store.changeAccounts({ type: 'addSubAccount', accountId: depositId, name: 'A銀行', kana: 'AGINKOU', opening: 0 })
    store.changeAccounts({ type: 'addSubAccount', accountId: depositId, name: 'B銀行', kana: 'BGINKOU', opening: 0 })
    const [bankA] = yearAccount(store, '普通預金').subAccounts
    store.saveCashbookRow({
      voucherId: null,
      tab: { accountId: depositId, subAccountId: bankA.id, accountName: '普通預金', subAccountName: 'A銀行' },
      input: { dateInput: '5/3', counterpartAccountId: ACCOUNT.supplies, subAccountId: null, text: '架空の封筒', incomeInput: '', expenseInput: '1280', businessPercentInput: null },
    })
    await flushPromises()
    await selectRow(wrapper, '普通預金')
    // 確定の前は、使っている補助科目は「使用中」、使っていない補助科目は「削除」のボタン
    expectInUse(wrapper, '普通預金の補助科目A銀行', '仕訳で使っているので削除できません')
    expect(deleteButton(wrapper, '普通預金の補助科目B銀行').exists()).toBe(true)

    store.applyChange('year', (file) => {
      return asClosedYear(file, '2026-05-20T09:30:00+09:00')
    })
    await flushPromises()

    // 補助科目の行は出たまま（行が無いと rowOf が例外を出す）で、削除の列に何も出ない
    for (const name of ['A銀行', 'B銀行']) {
      const row = rowOf(wrapper, name)
      expect(row.findAll('button')).toHaveLength(0)
      expect(textOf(row)).not.toContain('使用中')
      expect(textOf(row)).not.toContain('削除')
      expect(row.findAll('[aria-label*="は使用中"]')).toHaveLength(0)
      expect(row.findAll('[aria-label$="を削除"]')).toHaveLength(0)
    }
  })

  it('command + Z で取り消し、shift + command + Z でやり直す', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await byLabel(wrapper, '新しい勘定科目の名前').setValue('ネット銀行')
    await addNewAccount(wrapper)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true }))
    await flushPromises()
    expect(store.year.value?.accounts.some((account) => account.name === 'ネット銀行')).toBe(false)
    expect(textOf(main(wrapper))).not.toContain('ネット銀行')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, shiftKey: true }))
    await flushPromises()
    expect(store.office.value?.accounts.some((account) => account.name === 'ネット銀行')).toBe(true)
    expect(textOf(main(wrapper))).toContain('ネット銀行')
  })
})

// 帳簿の、その名前の勘定科目の履歴（訂正・削除の履歴）
function historyOf(store: LedgerStore, id: string) {
  return (store.year.value?.history ?? []).filter((entry) => entry.id === id)
}

describe('既にある勘定科目・補助科目の、名前・KANA・開始残高の変更', () => {
  it('名前の欄を押すと、行を選んで入力欄になり、return と確認の窓の「変更」で名前が変わって、両方のファイルと履歴に入る', async () => {
    const { wrapper, store, storage } = await mountAccountsPage()
    const id = yearAccount(store, '定期積立').id

    await click(cellOf(wrapper, '定期積立', COLUMN.name))
    const input = inputByLabel(wrapper, '定期積立の名前')
    expect(input.element.value).toBe('定期積立')
    expect(document.activeElement).toBe(input.element)
    // 行が選ばれて、補助科目の追加の行が出る
    expect(hasLabel(wrapper, '定期積立の新しい補助科目の名前')).toBe(true)

    await input.setValue('架空の積立')
    await pressEnter(input)
    await confirmChange()
    await store.flushSaves()

    expect(hasLabel(wrapper, '定期積立の名前')).toBe(false)
    expect(textOf(main(wrapper))).toContain('架空の積立')
    expect((await readOffice(storage)).accounts.find((account) => account.id === id)?.name).toBe('架空の積立')
    expect((await readYear(storage)).accounts.find((account) => account.id === id)?.name).toBe('架空の積立')
    expect(historyOf(store, id)).toMatchObject([{ target: 'account', action: 'edit', cause: 'input', before: { name: '定期積立' }, after: { name: '架空の積立' } }])
  })

  it('KANA の欄を押すと入力欄になり、欄を離れると確認の窓が出て、「変更」で KANA が変わる。履歴には残らない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const id = yearAccount(store, '定期積立').id

    const input = await typeInto(wrapper, '定期積立', COLUMN.kana, '定期積立のKANA', 'TSUMITATE')
    input.element.blur()
    await flushPromises()
    // 窓の答えを待つ間は、帳簿を変えない
    expect(yearAccount(store, '定期積立').kana).toBe('TEIKITSUMITATE')
    await confirmChange()

    expect(yearAccount(store, '定期積立').kana).toBe('TSUMITATE')
    expect(store.office.value?.accounts.find((account) => account.id === id)?.kana).toBe('TSUMITATE')
    expect(hasLabel(wrapper, '定期積立のKANA')).toBe(false)
    expect(textOf(cellOf(wrapper, '定期積立', COLUMN.kana))).toBe('TSUMITATE')
    expect(historyOf(store, id)).toEqual([])
  })

  it('開始残高の欄を押すと入力欄になり、return で開始残高が変わって、履歴に入る', async () => {
    const { wrapper, store, storage } = await mountAccountsPage()

    const input = await typeInto(wrapper, '現金', COLUMN.opening, '現金の開始残高', '35,000')
    await pressEnter(input)
    await store.flushSaves()

    expect(yearAccount(store, '現金').opening).toBe(35000)
    expect((await readYear(storage)).accounts.find((account) => account.id === ACCOUNT.cash)?.opening).toBe(35000)
    expect(textOf(cellOf(wrapper, '現金', COLUMN.opening))).toBe('35,000')
    expect(historyOf(store, ACCOUNT.cash)).toMatchObject([
      { target: 'opening', action: 'edit', cause: 'input', before: { name: '現金', opening: 0 }, after: { name: '現金', opening: 35000 } },
    ])
  })

  it('補助科目の名前・KANA・開始残高も変えられる。補助科目の開始残高を変えても、勘定科目の開始残高は変わらない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    store.changeAccounts({ type: 'setOpening', id: yearAccount(store, '普通預金').id, opening: 1000000 })
    store.changeAccounts({ type: 'addSubAccount', accountId: yearAccount(store, '普通預金').id, name: 'A銀行', kana: 'AGINKOU', opening: 800000 })
    await flushPromises()
    await selectRow(wrapper, '普通預金')

    await pressEnter(await typeInto(wrapper, 'A銀行', COLUMN.name, '普通預金の補助科目A銀行の名前', '架空の銀行'))
    await confirmChange()
    await pressEnter(await typeInto(wrapper, '架空の銀行', COLUMN.kana, '普通預金の補助科目架空の銀行のKANA', 'KAKUU'))
    await confirmChange()
    await pressEnter(await typeInto(wrapper, '架空の銀行', COLUMN.opening, '普通預金の補助科目架空の銀行の開始残高', '900000'))

    const deposit = yearAccount(store, '普通預金')
    expect(deposit.subAccounts).toMatchObject([{ name: '架空の銀行', kana: 'KAKUU', opening: 900000 }])
    expect(deposit.opening).toBe(1000000)
    expect(store.office.value?.accounts.find((account) => account.id === deposit.id)?.subAccounts).toMatchObject([{ name: '架空の銀行', kana: 'KAKUU' }])
    // 1件目は、開始残高のある補助科目を足したときの履歴
    expect(historyOf(store, deposit.subAccounts[0].id).map((entry) => entry.target)).toEqual(['opening', 'account', 'opening'])
  })

  it('日本語の変換を確定する return では確定しない。esc でやめると帳簿は変わらず、そのあとに届く blur でも値は入らない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const office = store.office.value
    const year = store.year.value

    const input = await typeInto(wrapper, '定期積立', COLUMN.name, '定期積立の名前', '架空の積立')
    await input.trigger('keydown', { key: 'Enter', isComposing: true })
    await flushPromises()
    expect(store.year.value).toBe(year)
    expect(inputByLabel(wrapper, '定期積立の名前').element.value).toBe('架空の積立')

    await input.trigger('keydown', { key: 'Escape' })
    input.element.blur()
    await flushPromises()

    expect(hasLabel(wrapper, '定期積立の名前')).toBe(false)
    expect(store.office.value).toBe(office)
    expect(store.year.value).toBe(year)
    expect(textOf(cellOf(wrapper, '定期積立', COLUMN.name))).toBe('定期積立')
  })

  it('値を変えずに確定しても、帳簿は変わらず、取り消しの1回分も積まれない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const year = store.year.value

    await click(cellOf(wrapper, '定期積立', COLUMN.name))
    await pressEnter(inputByLabel(wrapper, '定期積立の名前'))
    await click(cellOf(wrapper, '定期積立', COLUMN.opening))
    inputByLabel(wrapper, '定期積立の開始残高').element.blur()
    await flushPromises()

    expect(store.year.value).toBe(year)
    expect(store.canUndo.value).toBe(false)
    // 入力欄は閉じている
    expect(hasLabel(wrapper, '定期積立の名前')).toBe(false)
    expect(hasLabel(wrapper, '定期積立の開始残高')).toBe(false)
  })

  it.each([
    { title: 'ほかの勘定科目と同じ名前', column: COLUMN.name, label: '定期積立の名前', text: '現金', message: '同じ名前の勘定科目があります' },
    { title: '空の名前', column: COLUMN.name, label: '定期積立の名前', text: '  ', message: '名前を入れてください' },
    { title: '31文字の名前', column: COLUMN.name, label: '定期積立の名前', text: 'あ'.repeat(31), message: '名前は30文字まで入れられます' },
    { title: '全角のKANA', column: COLUMN.kana, label: '定期積立のKANA', text: 'ていき', message: 'KANAは半角の英字と数字で入れてください' },
    { title: '数字でない開始残高', column: COLUMN.opening, label: '定期積立の開始残高', text: 'abc', message: '開始残高は数字で入れてください' },
  ])('$title は断り、理由「$message」を出して、欄を入力中のまま残す（入れた文字を消さない）', async ({ column, label, text, message }) => {
    const { wrapper, store } = await mountAccountsPage()
    const office = store.office.value
    const year = store.year.value

    const input = await typeInto(wrapper, '定期積立', column, label, text)
    await pressEnter(input)

    expect(store.office.value).toBe(office)
    expect(store.year.value).toBe(year)
    expect(alerts(wrapper)).toEqual([message])
    expect(inputByLabel(wrapper, label).element.value).toBe(text)
    expect(inputByLabel(wrapper, label).attributes('aria-invalid')).toBe('true')

    // 欄を離れても、断られた欄は入力中のまま残る
    input.element.blur()
    await flushPromises()
    expect(inputByLabel(wrapper, label).element.value).toBe(text)
    expect(alerts(wrapper)).toEqual([message])
    expect(store.year.value).toBe(year)

    // 打ち直すと、理由が消える
    await inputByLabel(wrapper, label).setValue(`${text}1`)
    expect(alerts(wrapper)).toEqual([])
    expect(inputByLabel(wrapper, label).attributes('aria-invalid')).toBeUndefined()
  })

  it('30文字の名前は受け付ける', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const name = 'あ'.repeat(30)

    await pressEnter(await typeInto(wrapper, '定期積立', COLUMN.name, '定期積立の名前', name))
    await confirmChange()

    expect(alerts(wrapper)).toEqual([])
    expect(store.year.value?.accounts.some((account) => account.name === name)).toBe(true)
  })

  it('同じ勘定科目の補助科目と同じ名前は断り、「同じ名前の補助科目があります」を出す（変更でも、追加でも）', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const depositId = yearAccount(store, '普通預金').id
    store.changeAccounts({ type: 'addSubAccount', accountId: depositId, name: 'A銀行', kana: 'AGINKOU', opening: 0 })
    store.changeAccounts({ type: 'addSubAccount', accountId: depositId, name: 'B銀行', kana: 'BGINKOU', opening: 0 })
    await flushPromises()
    await selectRow(wrapper, '普通預金')
    const year = store.year.value

    await pressEnter(await typeInto(wrapper, 'B銀行', COLUMN.name, '普通預金の補助科目B銀行の名前', 'A銀行'))
    expect(alerts(wrapper)).toEqual(['同じ名前の補助科目があります'])
    expect(inputByLabel(wrapper, '普通預金の補助科目B銀行の名前').element.value).toBe('A銀行')

    const newName = byLabel(wrapper, '普通預金の新しい補助科目の名前')
    await newName.setValue('A銀行')
    await pressEnter(newName)
    expect(alerts(wrapper)).toEqual(['同じ名前の補助科目があります', '同じ名前の補助科目があります'])
    expect((newName.element as HTMLInputElement).value).toBe('A銀行')
    expect(store.year.value).toBe(year)
  })

  it('追加の行は、空のままの return では理由が出ず、名前が空・31文字のときに理由が出る', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const year = store.year.value

    await addNewAccount(wrapper)
    expect(alerts(wrapper)).toEqual([])

    await byLabel(wrapper, '新しい勘定科目のKANA').setValue('KAKUU')
    await addNewAccount(wrapper)
    expect(alerts(wrapper)).toEqual(['名前を入れてください'])
    await byLabel(wrapper, '新しい勘定科目のKANA').setValue('')

    await byLabel(wrapper, '新しい勘定科目の名前').setValue('あ'.repeat(31))
    await addNewAccount(wrapper)
    expect(alerts(wrapper)).toEqual(['名前は30文字まで入れられます'])
    expect(store.year.value).toBe(year)
  })

  it('断られた欄を残したまま、別の欄を変えられる', async () => {
    const { wrapper, store } = await mountAccountsPage()

    await pressEnter(await typeInto(wrapper, '定期積立', COLUMN.name, '定期積立の名前', '現金'))
    await pressEnter(await typeInto(wrapper, '定期預金', COLUMN.kana, '定期預金のKANA', 'TEIKI'))
    await confirmChange()

    expect(yearAccount(store, '定期預金').kana).toBe('TEIKI')
    expect(inputByLabel(wrapper, '定期積立の名前').element.value).toBe('現金')
    expect(alerts(wrapper)).toEqual(['同じ名前の勘定科目があります'])
  })

  it('名前を変えられない勘定科目（元入金）の名前の欄を押しても、行を選ぶだけで入力欄にならない。損益の区分には開始残高の欄が無い', async () => {
    const { wrapper } = await mountAccountsPage()
    await click(categoryButton(wrapper, '純資産の部'))

    await click(cellOf(wrapper, '元入金', COLUMN.name))

    expect(isExpanded(wrapper, '元入金')).toBe(true)
    expect(hasLabel(wrapper, '元入金の名前')).toBe(false)
    // KANA と開始残高は変えられる。別の欄を開くと、前の欄は（欄を離れたので）確定して閉じる
    await click(cellOf(wrapper, '元入金', COLUMN.kana))
    expect(hasLabel(wrapper, '元入金のKANA')).toBe(true)
    await click(cellOf(wrapper, '元入金', COLUMN.opening))
    expect(hasLabel(wrapper, '元入金の開始残高')).toBe(true)
    expect(hasLabel(wrapper, '元入金のKANA')).toBe(false)

    await click(categoryButton(wrapper, '販売費及び一般管理費'))
    await click(cellOf(wrapper, '新聞図書費', COLUMN.opening))
    expect(hasLabel(wrapper, '新聞図書費の開始残高')).toBe(false)
  })

  it('まだ確定していない変更があるときの command + Z は、その変更を捨てるだけで、帳簿は取り消さない。やり直しは何もしない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    store.changeAccounts({ type: 'setKana', id: yearAccount(store, '定期預金').id, kana: 'TEIKI' })
    await flushPromises()

    await typeInto(wrapper, '定期積立', COLUMN.name, '定期積立の名前', '架空の積立')
    await pressUndo(true)
    expect(inputByLabel(wrapper, '定期積立の名前').element.value).toBe('架空の積立')

    await pressUndo()
    expect(hasLabel(wrapper, '定期積立の名前')).toBe(false)
    expect(yearAccount(store, '定期積立').name).toBe('定期積立')
    expect(yearAccount(store, '定期預金').kana).toBe('TEIKI')

    // 入力中の変更が無くなったので、次の command + Z は帳簿を取り消す
    await pressUndo()
    expect(yearAccount(store, '定期預金').kana).toBe('TEIKIYOKIN')
  })

  it('追加の行に打ちかけの値があるときの command + Z も、その値を捨てるだけで、帳簿は取り消さない。やり直しは何もしない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    store.changeAccounts({ type: 'setKana', id: yearAccount(store, '定期預金').id, kana: 'TEIKI' })
    await selectRow(wrapper, '定期積立')

    for (const label of ['新しい勘定科目の名前', '定期積立の新しい補助科目の名前']) {
      await inputByLabel(wrapper, label).setValue('架空の名前')
      await pressUndo(true)
      expect(inputByLabel(wrapper, label).element.value).toBe('架空の名前')
      await pressUndo()
      expect(inputByLabel(wrapper, label).element.value).toBe('')
      expect(yearAccount(store, '定期預金').kana).toBe('TEIKI')
    }

    await pressUndo()
    expect(yearAccount(store, '定期預金').kana).toBe('TEIKIYOKIN')
  })

  it('別のウインドウへ移っただけ（欄が activeElement のまま届く blur）では、確定しない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const input = await typeInto(wrapper, '定期積立', COLUMN.name, '定期積立の名前', '架空の')

    await input.trigger('blur')
    await flushPromises()

    expect(yearAccount(store, '定期積立').name).toBe('定期積立')
    expect(inputByLabel(wrapper, '定期積立の名前').element.value).toBe('架空の')
  })

  it('区分を変えても、打っている途中の KANA の変更は帳簿に入らない（確認の窓で「変更」を選んでいないため）。区分を戻すと、入れた文字のまま出る。断られた欄も、入れた文字と理由のまま出る', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const year = store.year.value
    expect(yearAccount(store, '定期積立').kana).not.toBe('')

    // 断られる欄を先に入れる（KANA を先に入れると、次の欄を開いたときに KANA の欄を離れ、変更の確認の窓が出るため）
    await pressEnter(await typeInto(wrapper, '定期預金', COLUMN.name, '定期預金の名前', '現金'))
    await typeInto(wrapper, '定期積立', COLUMN.kana, '定期積立のKANA', 'TSUMITATE')
    await click(categoryButton(wrapper, '販売費及び一般管理費'))

    // 行が表から消えたときは、確認の窓を出せないので、KANA の変更を入れない。断られた欄も、帳簿に入っていない
    expect(openNoticeDialog()).toBeNull()
    expect(store.year.value).toBe(year)
    expect(alerts(wrapper)).toEqual([])

    await click(categoryButton(wrapper, '現預金'))

    expect(inputByLabel(wrapper, '定期預金の名前').element.value).toBe('現金')
    expect(inputByLabel(wrapper, '定期預金の名前').attributes('aria-invalid')).toBe('true')
    expect(alerts(wrapper)).toEqual(['同じ名前の勘定科目があります'])
    expect(inputByLabel(wrapper, '定期積立のKANA').element.value).toBe('TSUMITATE')
    expect(store.year.value).toBe(year)
  })

  it('区分を変えると、入力中の開始残高は確定する（確認の窓が要らない変更）', async () => {
    const { wrapper, store } = await mountAccountsPage()

    await typeInto(wrapper, '定期積立', COLUMN.opening, '定期積立の開始残高', '5000')
    await click(categoryButton(wrapper, '販売費及び一般管理費'))

    expect(openNoticeDialog()).toBeNull()
    expect(yearAccount(store, '定期積立').opening).toBe(5000)

    await click(categoryButton(wrapper, '現預金'))

    expect(hasLabel(wrapper, '定期積立の開始残高')).toBe(false)
  })

  it('別の勘定科目を選んで補助科目の行が消えても、打っている途中の KANA の変更は帳簿に入らない。断られた補助科目の欄も、元の勘定科目を選ぶと、入れた文字と理由のまま出る', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const depositId = yearAccount(store, '普通預金').id
    store.changeAccounts({ type: 'addSubAccount', accountId: depositId, name: 'A銀行', kana: 'AGINKOU', opening: 0 })
    store.changeAccounts({ type: 'addSubAccount', accountId: depositId, name: 'B銀行', kana: 'BGINKOU', opening: 0 })
    await flushPromises()
    await selectRow(wrapper, '普通預金')
    // 断られる欄を先に入れる（KANA を先に入れると、次の欄を開いたときに KANA の欄を離れ、変更の確認の窓が出るため）
    await pressEnter(await typeInto(wrapper, 'B銀行', COLUMN.name, '普通預金の補助科目B銀行の名前', 'A銀行'))
    await typeInto(wrapper, 'A銀行', COLUMN.kana, '普通預金の補助科目A銀行のKANA', 'KAKUU')

    await selectRow(wrapper, '定期預金')

    // 行が表から消えたときは、確認の窓を出せないので、KANA の変更を入れない
    expect(openNoticeDialog()).toBeNull()
    expect(alerts(wrapper)).toEqual([])
    expect(yearAccount(store, '普通預金').subAccounts).toMatchObject([
      { name: 'A銀行', kana: 'AGINKOU' },
      { name: 'B銀行', kana: 'BGINKOU' },
    ])

    await selectRow(wrapper, '普通預金')

    expect(inputByLabel(wrapper, '普通預金の補助科目B銀行の名前').element.value).toBe('A銀行')
    expect(alerts(wrapper)).toEqual(['同じ名前の補助科目があります'])
    expect(inputByLabel(wrapper, '普通預金の補助科目A銀行のKANA').element.value).toBe('KAKUU')
  })

  it('表に出ていない、断られた欄があっても、command + Z は帳簿を取り消し、やり直しも効く。その欄は残る', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await pressEnter(await typeInto(wrapper, '定期預金', COLUMN.name, '定期預金の名前', '現金'))
    await click(categoryButton(wrapper, '販売費及び一般管理費'))
    await pressEnter(await typeInto(wrapper, '新聞図書費', COLUMN.kana, '新聞図書費のKANA', 'SHINBUN'))
    await confirmChange()
    expect(yearAccount(store, '新聞図書費').kana).toBe('SHINBUN')

    await pressUndo()
    expect(yearAccount(store, '新聞図書費').kana).toBe('SHINBUNTOSHOHI')

    await pressUndo(true)
    expect(yearAccount(store, '新聞図書費').kana).toBe('SHINBUN')

    await click(categoryButton(wrapper, '現預金'))
    expect(inputByLabel(wrapper, '定期預金の名前').element.value).toBe('現金')
    expect(alerts(wrapper)).toEqual(['同じ名前の勘定科目があります'])
  })

  it('断られた欄のある補助科目が、勘定科目の削除で帳簿から無くなると、取り消しで戻しても、前の入力欄は出ない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await byLabel(wrapper, '新しい勘定科目の名前').setValue('ネット銀行')
    await addNewAccount(wrapper)
    const bankId = yearAccount(store, 'ネット銀行').id
    store.changeAccounts({ type: 'addSubAccount', accountId: bankId, name: 'A支店', kana: 'ASHITEN', opening: 0 })
    store.changeAccounts({ type: 'addSubAccount', accountId: bankId, name: 'B支店', kana: 'BSHITEN', opening: 0 })
    await flushPromises()
    await selectRow(wrapper, 'ネット銀行')
    await pressEnter(await typeInto(wrapper, 'B支店', COLUMN.name, 'ネット銀行の補助科目B支店の名前', 'A支店'))
    // 補助科目の行を表から消してから（欄は断られたまま残る）、勘定科目を消す
    await selectRow(wrapper, '定期預金')

    await click(deleteButton(wrapper, 'ネット銀行'))
    await confirmDelete()
    await pressUndo()
    await selectRow(wrapper, 'ネット銀行')

    expect(textOf(rowOf(wrapper, 'B支店'))).toContain('B支店')
    expect(hasLabel(wrapper, 'ネット銀行の補助科目B支店の名前')).toBe(false)
    expect(alerts(wrapper)).toEqual([])
  })

  it('ほかの画面へ移ると、入力中の開始残高は確定する', async () => {
    const { wrapper, store } = await mountAccountsPage()

    await typeInto(wrapper, '定期積立', COLUMN.opening, '定期積立の開始残高', '5000')
    await click(clickableByName(wrapper.get('nav'), '出納帳'))

    expect(yearAccount(store, '定期積立').opening).toBe(5000)
  })

  it('ほかの画面へ移っても、打っている途中の KANA の変更は帳簿に入らない（確認の窓で「変更」を選んでいないため）', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const year = store.year.value
    expect(yearAccount(store, '定期積立').kana).toBe('TEIKITSUMITATE')

    await typeInto(wrapper, '定期積立', COLUMN.kana, '定期積立のKANA', 'TSUMITATE')
    await click(clickableByName(wrapper.get('nav'), '出納帳'))

    expect(store.year.value).toBe(year)
    expect(openNoticeDialog()).toBeNull()
  })
})

// 名前の先頭が式の記号なら、名前が空のときと同じく断り、理由を出す（要件定義.md 5.8、Issue 旧#35）。
// 帳簿にある名前は変えず、その名前を次に修正するときに理由を出す。
describe('名前の先頭の式の記号', () => {
  const SUB_ACCOUNT_ID = 's_aaaaaaaaaaa1'

  // 定期積立の名前を「+架空の科目」に、普通預金の補助科目を「＝架空の銀行」にした帳簿（前からある帳簿）
  async function mountWithSymbolNames() {
    const storage = await storageWithLedgers([{ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR }])
    await editYearFile(storage, FOLDER, TEST_YEAR, (year) => ({
      ...year,
      accounts: year.accounts.map((account) => {
        if (account.name === '定期積立') return { ...account, name: '+架空の科目' }
        if (account.name === '普通預金') return { ...account, subAccounts: [{ id: SUB_ACCOUNT_ID, name: '＝架空の銀行', kana: 'GINKOU', visible: true, opening: 0 }] }
        return account
      }),
    }))
    const mounted = await mountApp(storage, NOW)
    await mounted.session.openBook(FOLDER)
    await flushPromises()
    await click(clickableByName(mounted.wrapper.get('nav'), '勘定科目・補助科目'))
    return { storage, ...mounted }
  }

  it.each([
    ['=', '=架空の積立'],
    ['+', '+架空の積立'],
    ['-', '-架空の積立'],
    ['＝', '＝架空の積立'],
    ['＋', '＋架空の積立'],
    ['－', '－架空の積立'],
    ['−', '−架空の積立'],
  ])('勘定科目の名前を「%s」で始めると断り、理由を出して、欄を入力中のまま残す', async (symbol, text) => {
    const { wrapper, store } = await mountAccountsPage()
    const office = store.office.value
    const year = store.year.value

    const input = await typeInto(wrapper, '定期積立', COLUMN.name, '定期積立の名前', text)
    await pressEnter(input)

    expect(store.office.value).toBe(office)
    expect(store.year.value).toBe(year)
    expect(alerts(wrapper)).toEqual([`名前の先頭に「${symbol}」は使えません`])
    expect(inputByLabel(wrapper, '定期積立の名前').element.value).toBe(text)
    expect(inputByLabel(wrapper, '定期積立の名前').attributes('aria-invalid')).toBe('true')
  })

  it('追加の行で、勘定科目の名前を記号で始めると断り、理由を出す', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const year = store.year.value

    await byLabel(wrapper, '新しい勘定科目の名前').setValue('－架空の銀行')
    await addNewAccount(wrapper)

    expect(alerts(wrapper)).toEqual(['名前の先頭に「－」は使えません'])
    expect(store.year.value).toBe(year)
  })

  it('補助科目の名前を、追加でも変更でも記号で始めると断り、理由を出す', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const depositId = yearAccount(store, '普通預金').id
    store.changeAccounts({ type: 'addSubAccount', accountId: depositId, name: 'A銀行', kana: 'AGINKOU', opening: 0 })
    await flushPromises()
    await selectRow(wrapper, '普通預金')
    const year = store.year.value

    await pressEnter(await typeInto(wrapper, 'A銀行', COLUMN.name, '普通預金の補助科目A銀行の名前', '＝架空の銀行'))
    expect(alerts(wrapper)).toEqual(['名前の先頭に「＝」は使えません'])
    expect(inputByLabel(wrapper, '普通預金の補助科目A銀行の名前').element.value).toBe('＝架空の銀行')

    const newName = byLabel(wrapper, '普通預金の新しい補助科目の名前')
    await newName.setValue('+架空の銀行')
    await pressEnter(newName)
    expect(alerts(wrapper)).toEqual(['名前の先頭に「＝」は使えません', '名前の先頭に「+」は使えません'])
    expect(store.year.value).toBe(year)
  })

  it.each([
    ['先頭の @', '@架空'],
    ['2文字目の -', '架-空の積立'],
    ['2文字目より後の +', '架空+積立'],
  ])('%sの名前は受け付ける', async (_label, text) => {
    const { wrapper, store } = await mountAccountsPage()

    await pressEnter(await typeInto(wrapper, '定期積立', COLUMN.name, '定期積立の名前', text))
    await confirmChange()

    expect(alerts(wrapper)).toEqual([])
    expect(store.year.value?.accounts.some((account) => account.name === text)).toBe(true)
  })

  it('帳簿にある記号の名前は、そのまま出て理由も出ない。名前の欄を押して何も変えずに離れても、理由を出さず、帳簿は変わらない', async () => {
    const { wrapper, store, storage } = await mountWithSymbolNames()
    const officeBefore = await readOffice(storage)
    const yearBefore = await readYear(storage)

    expect(rowOf(wrapper, '+架空の科目').exists()).toBe(true)
    expect(alerts(wrapper)).toEqual([])

    await click(cellOf(wrapper, '+架空の科目', COLUMN.name))
    await pressEnter(inputByLabel(wrapper, '+架空の科目の名前'))
    await click(cellOf(wrapper, '+架空の科目', COLUMN.name))
    inputByLabel(wrapper, '+架空の科目の名前').element.blur()
    await flushPromises()

    expect(alerts(wrapper)).toEqual([])
    expect(hasLabel(wrapper, '+架空の科目の名前')).toBe(false)

    await selectRow(wrapper, '普通預金')
    await click(cellOf(wrapper, '＝架空の銀行', COLUMN.name))
    await pressEnter(inputByLabel(wrapper, '普通預金の補助科目＝架空の銀行の名前'))
    await store.flushSaves()

    expect(alerts(wrapper)).toEqual([])
    expect(hasLabel(wrapper, '普通預金の補助科目＝架空の銀行の名前')).toBe(false)
    expect(await readOffice(storage)).toEqual(officeBefore)
    expect(await readYear(storage)).toEqual(yearBefore)
    expect(store.canUndo.value).toBe(false)
  })

  it('帳簿にある記号の名前を、別の記号の名前に直すと理由を出し、記号の無い名前には直せる', async () => {
    const { wrapper, store } = await mountWithSymbolNames()

    const input = await typeInto(wrapper, '+架空の科目', COLUMN.name, '+架空の科目の名前', '+架空の科目2')
    await pressEnter(input)
    expect(alerts(wrapper)).toEqual(['名前の先頭に「+」は使えません'])

    await inputByLabel(wrapper, '+架空の科目の名前').setValue('架空の科目')
    await pressEnter(inputByLabel(wrapper, '+架空の科目の名前'))
    await confirmChange()

    expect(alerts(wrapper)).toEqual([])
    expect(store.year.value?.accounts.some((account) => account.name === '架空の科目')).toBe(true)
  })
})

describe('押せる欄の役割・読み上げ名・開閉の状態', () => {
  it('勘定科目の名前・KANA・開始残高の欄は、押せる要素として、勘定科目の名前と欄の名前を含む読み上げ名を持つ', async () => {
    const { wrapper } = await mountAccountsPage()

    const name = entrance(wrapper, '定期積立の名前を変更')
    const kana = entrance(wrapper, '定期積立のKANAを変更')
    const opening = entrance(wrapper, '定期積立の開始残高を変更')

    expect(name.element).toBe(cellOf(wrapper, '定期積立', COLUMN.name).element)
    expect(kana.element).toBe(cellOf(wrapper, '定期積立', COLUMN.kana).element)
    expect(opening.element).toBe(cellOf(wrapper, '定期積立', COLUMN.opening).element)
    for (const item of [name, kana, opening]) expect(item.attributes('tabindex')).toBe('0')
  })

  it('補助科目の名前・KANA・開始残高の欄も、勘定科目の名前を含む読み上げ名を持つ', async () => {
    const { wrapper, store } = await mountAccountsPage()
    store.changeAccounts({ type: 'addSubAccount', accountId: yearAccount(store, '普通預金').id, name: 'A銀行', kana: 'AGINKOU', opening: 0 })
    await flushPromises()
    await selectRow(wrapper, '普通預金')

    expect(entrance(wrapper, '普通預金の補助科目A銀行の名前を変更').element).toBe(cellOf(wrapper, 'A銀行', COLUMN.name).element)
    expect(entrance(wrapper, '普通預金の補助科目A銀行のKANAを変更').element).toBe(cellOf(wrapper, 'A銀行', COLUMN.kana).element)
    expect(entrance(wrapper, '普通預金の補助科目A銀行の開始残高を変更').element).toBe(cellOf(wrapper, 'A銀行', COLUMN.opening).element)
  })

  // 読み上げ名のある押せる欄では、中の文字が名前に使われないので、今の値は説明（aria-describedby）で伝える
  it('勘定科目と補助科目の、KANA・開始残高の押せる欄は、入力欄を開く前の値を説明として持つ。読み上げ名は変わらない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    store.changeAccounts({ type: 'setKana', id: yearAccount(store, '定期積立').id, kana: 'TSUMITATE' })
    store.changeAccounts({ type: 'setOpening', id: yearAccount(store, '定期積立').id, opening: 120000 })
    store.changeAccounts({ type: 'addSubAccount', accountId: yearAccount(store, '普通預金').id, name: 'A銀行', kana: 'AGINKOU', opening: 34000 })
    store.changeAccounts({ type: 'setOpening', id: yearAccount(store, '普通預金').id, opening: 50000 })
    store.changeAccounts({ type: 'setKana', id: yearAccount(store, '定期預金').id, kana: '' })
    await flushPromises()
    await selectRow(wrapper, '普通預金')

    expect(descriptionOf(entrance(wrapper, '定期積立のKANAを変更'))).toEqual(['TSUMITATE'])
    expect(descriptionOf(entrance(wrapper, '定期積立の開始残高を変更'))).toEqual(['120,000'])
    expect(descriptionOf(entrance(wrapper, '普通預金の補助科目A銀行のKANAを変更'))).toEqual(['AGINKOU'])
    expect(descriptionOf(entrance(wrapper, '普通預金の補助科目A銀行の開始残高を変更'))).toEqual(['34,000'])
    // 補助科目の合計と違う額の勘定科目の開始残高は、額だけ
    expect(descriptionOf(entrance(wrapper, '普通預金の開始残高を変更'))).toEqual(['50,000'])
    // KANA が空の欄の説明は、空
    expect(descriptionOf(entrance(wrapper, '定期預金のKANAを変更'))).toEqual([''])
    // 欄の文字は、これまでどおり値だけ
    expect(cellOf(wrapper, '定期積立', COLUMN.kana).text()).toBe('TSUMITATE')
    expect(cellOf(wrapper, 'A銀行', COLUMN.opening).text()).toBe('34,000')
    // 名前の欄は、読み上げ名に今の名前が入っているので、説明を付けない
    expect(entrance(wrapper, '定期積立の名前を変更').attributes('aria-describedby')).toBeUndefined()
    expect(entrance(wrapper, '普通預金の補助科目A銀行の名前を変更').attributes('aria-describedby')).toBeUndefined()
    // id は重ならない
    const ids = main(wrapper)
      .findAll('[id]')
      .map((item) => item.attributes('id'))
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('補助科目の合計と同じ額の勘定科目の開始残高は、説明に額と「補助科目の合計」の両方を持つ。title も残る', async () => {
    const { wrapper, store } = await mountAccountsPage()
    store.changeAccounts({ type: 'addSubAccount', accountId: yearAccount(store, '普通預金').id, name: 'A銀行', kana: 'AGINKOU', opening: 34000 })
    store.changeAccounts({ type: 'setOpening', id: yearAccount(store, '普通預金').id, opening: 34000 })
    await flushPromises()

    const opening = entrance(wrapper, '普通預金の開始残高を変更')

    expect(descriptionOf(opening)).toEqual(['34,000', '補助科目の合計'])
    expect(opening.attributes('title')).toBe('補助科目の合計')
    expect(cellOf(wrapper, '普通預金', COLUMN.opening).text()).toBe('34,000')
  })

  it('入力欄を開いている間と、確定済みの年度では、KANA・開始残高の欄に説明を付けず、値の id も出さない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const idCount = () => main(wrapper).findAll('.r [id]').length
    expect(idCount()).toBeGreaterThan(0)

    // 欄を1つずつ開く（別の欄を開くと、前の欄は離れた時点で確定して閉じるため）
    for (const [column, field] of [
      [COLUMN.kana, 'KANA'],
      [COLUMN.opening, '開始残高'],
    ] as const) {
      await click(entrance(wrapper, `定期積立の${field}を変更`))
      expect(cellOf(wrapper, '定期積立', column).attributes('aria-describedby')).toBeUndefined()
      expect(cellOf(wrapper, '定期積立', column).findAll('[id]')).toHaveLength(0)
      await inputByLabel(wrapper, `定期積立の${field}`).trigger('keydown', { key: 'Escape' })
      await flushPromises()
      expect(descriptionOf(entrance(wrapper, `定期積立の${field}を変更`))).toHaveLength(1)
    }

    store.applyChange('year', (file) => {
      return asClosedYear(file, '2026-05-20T09:30:00+09:00')
    })
    await flushPromises()

    expect(main(wrapper).findAll('.r [aria-describedby]')).toHaveLength(0)
    expect(idCount()).toBe(0)
  })

  it('補助科目を開いているかは、勘定科目の行の aria-expanded で伝える（選んだ勘定科目だけ true）', async () => {
    const { wrapper } = await mountAccountsPage()
    // aria-expanded が true の要素がある行の、名前
    const expandedRows = () =>
      main(wrapper)
        .findAll('.r')
        .filter((row) => row.find('[aria-expanded="true"]').exists())
        .map((row) => compact(row.element.children[2]?.textContent ?? ''))

    expect(isExpanded(wrapper, '普通預金')).toBe(false)
    expect(expandedRows()).toEqual([])

    await selectRow(wrapper, '普通預金')

    expect(isExpanded(wrapper, '普通預金')).toBe(true)
    expect(expandedRows()).toEqual(['普通預金'])
    // 開閉の状態を持つのは、役割のある要素（役割を付けた要素か、ボタン）だけ
    expect(main(wrapper).findAll('[aria-expanded]:not([role]):not(button), [aria-selected]:not([role])')).toHaveLength(0)
  })

  it('押せる欄は、return でも space でも入力欄になる。入力欄を開いている間は、押せる要素としての役割と読み上げ名を持たない', async () => {
    const { wrapper } = await mountAccountsPage()

    await entrance(wrapper, '定期積立のKANAを変更').trigger('keydown', { key: 'Enter' })
    expect(hasLabel(wrapper, '定期積立のKANA')).toBe(true)
    expect(hasLabel(wrapper, '定期積立のKANAを変更')).toBe(false)
    expect(cellOf(wrapper, '定期積立', COLUMN.kana).attributes('role')).toBeUndefined()
    expect(cellOf(wrapper, '定期積立', COLUMN.kana).attributes('tabindex')).toBeUndefined()

    await entrance(wrapper, '定期預金の開始残高を変更').trigger('keydown', { key: ' ' })
    expect(hasLabel(wrapper, '定期預金の開始残高')).toBe(true)

    await entrance(wrapper, '普通預金の名前を変更').trigger('keydown', { key: ' ' })
    expect(hasLabel(wrapper, '普通預金の名前')).toBe(true)
    expect(hasLabel(wrapper, '普通預金の新しい補助科目の名前')).toBe(true)
  })

  it('名前を変えられない勘定科目と、確定済みの年度の名前の欄は、行を選ぶだけなので「<名前>を選ぶ」。確定済みの年度の KANA・開始残高は押せる要素でない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await click(categoryButton(wrapper, '純資産の部'))
    expect(entrance(wrapper, '元入金を選ぶ').element).toBe(cellOf(wrapper, '元入金', COLUMN.name).element)
    expect(hasLabel(wrapper, '元入金の名前を変更')).toBe(false)
    expect(entrance(wrapper, '元入金のKANAを変更').attributes('tabindex')).toBe('0')

    store.applyChange('year', (file) => {
      return asClosedYear(file, '2026-05-20T09:30:00+09:00')
    })
    await flushPromises()
    await click(categoryButton(wrapper, '現預金'))

    await entrance(wrapper, '普通預金を選ぶ').trigger('keydown', { key: 'Enter' })
    expect(isExpanded(wrapper, '普通預金')).toBe(true)
    expect(main(wrapper).findAll('[aria-label$="を変更"]')).toHaveLength(0)
    expect(cellOf(wrapper, '普通預金', COLUMN.kana).attributes('role')).toBeUndefined()
    expect(cellOf(wrapper, '普通預金', COLUMN.kana).attributes('tabindex')).toBeUndefined()
    expect(cellOf(wrapper, '普通預金', COLUMN.opening).attributes('role')).toBeUndefined()
  })
})

describe('入力欄を閉じたあとのフォーカス', () => {
  it('return で確定が通ると、フォーカスはその欄に戻る（KANA は、確認の窓の「変更」のあと）', async () => {
    const { wrapper, store } = await mountAccountsPage()

    await pressEnter(await typeInto(wrapper, '定期積立', COLUMN.opening, '定期積立の開始残高', '1000'))
    expect(yearAccount(store, '定期積立').opening).toBe(1000)
    expect(document.activeElement).toBe(entrance(wrapper, '定期積立の開始残高を変更').element)

    await pressEnter(await typeInto(wrapper, '定期積立', COLUMN.kana, '定期積立のKANA', 'TSUMITATE'))
    await confirmChange()

    expect(yearAccount(store, '定期積立').kana).toBe('TSUMITATE')
    expect(document.activeElement).toBe(entrance(wrapper, '定期積立のKANAを変更').element)
  })

  it('esc でやめると、フォーカスはその欄に戻る', async () => {
    const { wrapper } = await mountAccountsPage()

    const input = await typeInto(wrapper, '定期積立', COLUMN.name, '定期積立の名前', '架空の積立')
    await input.trigger('keydown', { key: 'Escape' })
    await flushPromises()

    expect(hasLabel(wrapper, '定期積立の名前')).toBe(false)
    expect(document.activeElement).toBe(entrance(wrapper, '定期積立の名前を変更').element)
  })

  // 確認の窓を出さない欄（開始残高）で確かめる。名前・KANA を変えて離れたときは、窓へフォーカスが移る
  it('欄を離れて確定したときは、移した先のフォーカスを動かさない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const other = inputByLabel(wrapper, '新しい勘定科目の名前')

    await typeInto(wrapper, '定期積立', COLUMN.opening, '定期積立の開始残高', '1000')
    other.element.focus()
    await flushPromises()

    expect(yearAccount(store, '定期積立').opening).toBe(1000)
    expect(hasLabel(wrapper, '定期積立の開始残高')).toBe(false)
    expect(document.activeElement).toBe(other.element)
  })

  it('return で断られたときは、フォーカスは入力欄に残る', async () => {
    const { wrapper } = await mountAccountsPage()

    await pressEnter(await typeInto(wrapper, '定期積立', COLUMN.name, '定期積立の名前', '現金'))

    expect(alerts(wrapper)).toEqual(['同じ名前の勘定科目があります'])
    expect(document.activeElement).toBe(inputByLabel(wrapper, '定期積立の名前').element)
  })
})

// 帳簿を開いたまま、OS からの要求（Finder でのダブルクリック）で別の帳簿へ切り替わるとき。
// 新しく作った帳簿どうしは、初めの勘定科目の ID が同じなので、ID だけで欄を持つと、切り替え先の同じ ID の勘定科目へ入力が入る。
describe('入力している間に、開く要求で別の帳簿へ切り替わるとき', () => {
  const OTHER_OFFICE = '架空の第二事業所'
  const OTHER_FOLDER = yearFolderOf(OTHER_OFFICE, TEST_YEAR)
  const YEAR_FILE = `${TEST_YEAR}.json`

  // 元の帳簿の勘定科目の画面で、断られる名前（元の帳簿にだけある「架空の口座」）と、断られない欄（lastField。KANA の変更は確認の窓が要り、開始残高は要らない）を入れたところまで進める。
  // 帳簿を開くと、いつも出納帳が出る（要件定義.md 3章「開いた画面のタブ」）。切り替えた帳簿の勘定科目の画面は、切り替えたあとにメニューから開く
  async function mountWithRejectedEdit(lastField: 'kana' | 'opening' = 'kana') {
    const inner = await storageWithLedgers([
      { name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR },
      { name: OTHER_OFFICE, filing: 'blue', year: TEST_YEAR },
    ])
    const { storage, request } = storageWithOpenRequests(inner)
    const { wrapper, store, session } = await mountApp(storage, NOW)
    await session.openBook(FOLDER)
    await flushPromises()
    await click(clickableByName(wrapper.get('nav'), '勘定科目・補助科目'))

    await byLabel(wrapper, '新しい勘定科目の名前').setValue('架空の口座')
    await addNewAccount(wrapper)
    await pressEnter(await typeInto(wrapper, '定期預金', COLUMN.name, '定期預金の名前', '架空の口座'))
    expect(alerts(wrapper)).toEqual(['同じ名前の勘定科目があります'])
    if (lastField === 'kana') await typeInto(wrapper, '定期積立', COLUMN.kana, '定期積立のKANA', 'TSUMITATE')
    else await typeInto(wrapper, '定期積立', COLUMN.opening, '定期積立の開始残高', '5000')
    await store.flushSaves()

    const otherBefore = { office: await storage.readText(OTHER_FOLDER, 'office.json'), year: await storage.readText(OTHER_FOLDER, YEAR_FILE) }
    // 切り替えた帳簿の、保存先の2つのファイルと、開いている帳簿（履歴・取り消しの履歴）が変わっていないこと
    async function expectOtherUnchanged(): Promise<void> {
      await store.flushSaves()
      expect(await storage.readText(OTHER_FOLDER, 'office.json')).toBe(otherBefore.office)
      expect(await storage.readText(OTHER_FOLDER, YEAR_FILE)).toBe(otherBefore.year)
      expect(store.office.value?.name).toBe(OTHER_OFFICE)
      expect(store.year.value?.accounts.map((account) => account.name)).toContain('定期預金')
      expect(store.year.value?.history).toEqual([])
      expect(store.canUndo.value).toBe(false)
    }
    async function switchToOther(): Promise<void> {
      request(OTHER_FOLDER)
      await vi.waitFor(() => expect(store.office.value?.name).toBe(OTHER_OFFICE))
      await flushPromises()
    }
    return { wrapper, store, storage, switchToOther, expectOtherUnchanged }
  }

  it('切り替える前に確定できる欄（開始残高）は、入力した帳簿に保存される', async () => {
    const { storage, switchToOther } = await mountWithRejectedEdit('opening')

    await switchToOther()

    expect((await readYear(storage)).accounts.find((account) => account.name === '定期積立')?.opening).toBe(5000)
    // 断られた名前は、入力した帳簿にも入っていない
    expect((await readYear(storage)).accounts.filter((account) => account.name === '架空の口座')).toHaveLength(1)
  })

  it('打っている途中の KANA の変更は、切り替える前に、入力した帳簿へ入らない（確認の窓で「変更」を選んでいないため）', async () => {
    const { storage, switchToOther } = await mountWithRejectedEdit()

    await switchToOther()

    expect((await readOffice(storage)).accounts.find((account) => account.name === '定期積立')?.kana).toBe('TEIKITSUMITATE')
    expect((await readYear(storage)).accounts.find((account) => account.name === '定期積立')?.kana).toBe('TEIKITSUMITATE')
  })

  it('変更の確認の窓を出したまま切り替えても、窓に出した KANA の変更は、入力した帳簿にも、切り替えた帳簿にも入らない', async () => {
    const { wrapper, storage, switchToOther, expectOtherUnchanged } = await mountWithRejectedEdit()
    await pressEnter(inputByLabel(wrapper, '定期積立のKANA'))
    expect(openNoticeDialog()).not.toBeNull()

    await switchToOther()

    expect((await readYear(storage)).accounts.find((account) => account.name === '定期積立')?.kana).toBe('TEIKITSUMITATE')
    expect(openNoticeDialog()).toBeNull()
    await expectOtherUnchanged()
  })

  it('切り替えると出納帳を出し、断られて残った欄は、切り替えた帳簿に入らない', async () => {
    const { wrapper, switchToOther, expectOtherUnchanged } = await mountWithRejectedEdit()

    await switchToOther()

    // 出納帳の画面に替わっている（勘定科目の画面は、もう無い）
    expect(tabs(main(wrapper)).length).toBeGreaterThan(0)
    expect(main(wrapper).findAll('[aria-label="勘定科目の区分"]')).toHaveLength(0)
    await expectOtherUnchanged()
  })

  it('切り替えたあと勘定科目の画面を開いても、断られて残った欄は画面に出ず、そのあと画面を移っても、切り替えた帳簿に入らない', async () => {
    const { wrapper, switchToOther, expectOtherUnchanged } = await mountWithRejectedEdit()

    await switchToOther()
    await click(clickableByName(wrapper.get('nav'), '勘定科目・補助科目'))

    expect(textOf(main(wrapper).get('h1'))).toBe('勘定科目・補助科目')
    expect(hasLabel(wrapper, '定期預金の名前')).toBe(false)
    expect(alerts(wrapper)).toEqual([])
    expect(textOf(cellOf(wrapper, '定期預金', COLUMN.name))).toBe('定期預金')
    await expectOtherUnchanged()

    await click(clickableByName(wrapper.get('nav'), '出納帳'))

    await expectOtherUnchanged()
  })

  it('切り替えたあと勘定科目の画面を開くと、断られて残った勘定科目と補助科目の追加の行は、空に戻り、理由も出ない', async () => {
    const { wrapper, switchToOther, expectOtherUnchanged } = await mountWithRejectedEdit()
    const valueOf = (label: string) => inputByLabel(wrapper, label).element.value
    await selectRow(wrapper, '普通預金')
    await byLabel(wrapper, '普通預金の新しい補助科目の名前').setValue('A銀行')
    await pressEnter(byLabel(wrapper, '普通預金の新しい補助科目の名前'))
    await byLabel(wrapper, '普通預金の新しい補助科目の名前').setValue('A銀行')
    await pressEnter(byLabel(wrapper, '普通預金の新しい補助科目の名前'))
    await byLabel(wrapper, '新しい勘定科目の名前').setValue('架空の口座')
    await addNewAccount(wrapper)
    expect(alerts(wrapper)).toEqual(expect.arrayContaining(['同じ名前の補助科目があります', '同じ名前の勘定科目があります']))
    expect(valueOf('普通預金の新しい補助科目の名前')).toBe('A銀行')
    expect(valueOf('新しい勘定科目の名前')).toBe('架空の口座')

    await switchToOther()
    await click(clickableByName(wrapper.get('nav'), '勘定科目・補助科目'))

    // 選んでいた行は、切り替えると残らない（新しく作った帳簿どうしで同じ ID の普通預金にも、補助科目の追加の行を出さない）
    expect(textOf(main(wrapper).get('h1'))).toBe('勘定科目・補助科目')
    expect(hasLabel(wrapper, '普通預金の新しい補助科目の名前')).toBe(false)
    expect(valueOf('新しい勘定科目の名前')).toBe('')
    expect(alerts(wrapper)).toEqual([])
    await expectOtherUnchanged()
  })
})

// 画面を出したまま、同じ場所の帳簿を開き直したとき。開き直した帳簿は、保存先から読み直した新しい内容なので、前に入れた値を残さない
describe('入力している間に、同じ帳簿を開き直したとき', () => {
  it('入力中の欄と、勘定科目・補助科目の追加の行は空に戻り、理由も出ない。追加の行は、開き直す前に足されて保存される。打っている途中の KANA の変更は入らない', async () => {
    const { wrapper, storage, session } = await mountAccountsPage()
    const valueOf = (label: string) => inputByLabel(wrapper, label).element.value
    // 行を選ぶと補助科目の追加の行が空に戻るので、既にある行の入力を先に済ませる
    await pressEnter(await typeInto(wrapper, '定期預金', COLUMN.name, '定期預金の名前', '現金'))
    await typeInto(wrapper, '定期積立', COLUMN.kana, '定期積立のKANA', 'TSUMITATE')
    await byLabel(wrapper, '新しい勘定科目の名前').setValue('現金')
    await addNewAccount(wrapper)
    await selectRow(wrapper, '普通預金')
    await byLabel(wrapper, '普通預金の新しい補助科目の名前').setValue('A銀行')
    await byLabel(wrapper, '普通預金の新しい補助科目のKANA').setValue('AGINKOU')
    await byLabel(wrapper, '普通預金の新しい補助科目の開始残高').setValue('50000')
    expect(alerts(wrapper)).toEqual(expect.arrayContaining(['同じ名前の勘定科目があります']))
    expect(valueOf('新しい勘定科目の名前')).toBe('現金')
    expect(valueOf('普通預金の新しい補助科目の開始残高')).toBe('50000')

    await session.openBook(FOLDER)
    await flushPromises()
    // 帳簿を開き直すと出納帳が出る。メニューから勘定科目の画面を開くと、選んでいた行は残らない
    expect(textOf(main(wrapper).get('h1'))).toBe('出納帳')
    await click(clickableByName(wrapper.get('nav'), '勘定科目・補助科目'))
    expect(hasLabel(wrapper, '普通預金の新しい補助科目の名前')).toBe(false)
    await selectRow(wrapper, '普通預金')

    expect(valueOf('普通預金の新しい補助科目の名前')).toBe('')
    expect(valueOf('普通預金の新しい補助科目のKANA')).toBe('')
    expect(valueOf('普通預金の新しい補助科目の開始残高')).toBe('')
    expect(valueOf('新しい勘定科目の名前')).toBe('')
    expect(hasLabel(wrapper, '定期預金の名前')).toBe(false)
    // 打ちかけの補助科目は、開き直す前に足されて保存される（出ているのは、開始残高の差額の知らせだけ）
    expect(alerts(wrapper)).toEqual(['普通預金の開始残高が、補助科目の合計と合っていません（差額 50,000）'])
    expect((await readYear(storage)).accounts.find((account) => account.name === '普通預金')?.subAccounts).toMatchObject([{ name: 'A銀行', kana: 'AGINKOU', opening: 50000 }])
    // 入っている KANA を変える変更は、確認の窓で「変更」を選んでいないので、入らない
    expect(hasLabel(wrapper, '定期積立のKANA')).toBe(false)
    expect((await readYear(storage)).accounts.find((account) => account.name === '定期積立')?.kana).toBe('TEIKITSUMITATE')
  })
})

describe('勘定科目・補助科目の削除', () => {
  // 現金の出納帳に、消耗品費の行（確定した伝票）を入れる
  function saveCashExpense(store: LedgerStore): void {
    store.saveCashbookRow({
      voucherId: null,
      tab: { accountId: ACCOUNT.cash, subAccountId: null, accountName: '現金', subAccountName: null },
      input: { dateInput: '5/3', counterpartAccountId: ACCOUNT.supplies, subAccountId: null, text: '架空の封筒', incomeInput: '', expenseInput: '1280', businessPercentInput: null },
    })
  }

  it('あとから足して、使っていない勘定科目は、「削除」を押して確認の窓の「削除」で両方のファイルから消え、command + Z で戻る', async () => {
    const { wrapper, store, storage } = await mountAccountsPage()
    store.changeAccounts({ type: 'addAccount', category: 'cash', name: '架空の積立', kana: 'TSUMITATE', opening: 0, formLine: null })
    await flushPromises()
    const id = yearAccount(store, '架空の積立').id

    const button = deleteButton(wrapper, '架空の積立')
    expect(textOf(button)).toBe('削除')
    expect(button.attributes('aria-label')).toBe('架空の積立を削除')
    expect(button.attributes('title')).toBeUndefined()
    expect(button.element.disabled).toBe(false)
    await click(button)
    await confirmDelete()
    await store.flushSaves()

    expect(store.year.value?.accounts.some((account) => account.id === id)).toBe(false)
    expect((await readOffice(storage)).accounts.some((account) => account.id === id)).toBe(false)
    expect((await readYear(storage)).accounts.some((account) => account.id === id)).toBe(false)
    expect(textOf(main(wrapper))).not.toContain('架空の積立')

    await pressUndo()
    await store.flushSaves()

    expect((await readOffice(storage)).accounts.some((account) => account.id === id)).toBe(true)
    expect((await readYear(storage)).accounts.some((account) => account.id === id)).toBe(true)
    expect(textOf(main(wrapper))).toContain('架空の積立')
  })

  it('使っていない補助科目も消せて、command + Z で戻る。消しても戻しても、勘定科目の開始残高は変わらない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    store.changeAccounts({ type: 'setOpening', id: yearAccount(store, '普通預金').id, opening: 800000 })
    store.changeAccounts({ type: 'addSubAccount', accountId: yearAccount(store, '普通預金').id, name: 'A銀行', kana: 'AGINKOU', opening: 800000 })
    await flushPromises()
    await selectRow(wrapper, '普通預金')

    await click(deleteButton(wrapper, '普通預金の補助科目A銀行'))
    // 開始残高のある補助科目なので、確認の窓が出る（Issue 旧#30）
    await confirmDelete()

    expect(yearAccount(store, '普通預金')).toMatchObject({ opening: 800000, subAccounts: [] })
    expect(store.office.value?.accounts.find((account) => account.name === '普通預金')?.subAccounts).toEqual([])

    await pressUndo()

    expect(yearAccount(store, '普通預金')).toMatchObject({ opening: 800000, subAccounts: [{ name: 'A銀行', opening: 800000 }] })
    expect(textOf(rowOf(wrapper, 'A銀行'))).toContain('800,000')
  })

  it('最初から入っている勘定科目は、開始残高があっても、名前を変えても、「削除」が出ない。補助科目は消せる', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const { id } = yearAccount(store, '定期積立')
    expectDeleteColumnBlank(wrapper, '定期積立')

    store.changeAccounts({ type: 'rename', id, name: '架空の積立' })
    store.changeAccounts({ type: 'setOpening', id, opening: 30000 })
    store.changeAccounts({ type: 'addSubAccount', accountId: id, name: 'A銀行', kana: 'AGINKOU', opening: 0 })
    await flushPromises()
    await selectRow(wrapper, '架空の積立')

    expectDeleteColumnBlank(wrapper, '架空の積立')
    expect(textOf(deleteButton(wrapper, '架空の積立の補助科目A銀行'))).toBe('削除')
  })

  it('選んでいる勘定科目を消すと、選んでいない状態に戻る', async () => {
    const { wrapper, store } = await mountAccountsPage()
    store.changeAccounts({ type: 'addAccount', category: 'cash', name: '架空の積立', kana: 'TSUMITATE', opening: 0, formLine: null })
    await flushPromises()
    await selectRow(wrapper, '架空の積立')

    await click(deleteButton(wrapper, '架空の積立'))
    await confirmDelete()

    expect(main(wrapper).findAll('[aria-expanded="true"]')).toHaveLength(0)
    expect(main(wrapper).findAll('[aria-label$="の新しい補助科目の名前"]')).toHaveLength(0)
  })

  it('仕訳で使っている勘定科目は、ボタンでない「使用中」が出て、理由が読み上げ名にある。押しても帳簿は変わらない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    saveCashExpense(store)
    await flushPromises()
    const year = store.year.value

    expectInUse(wrapper, '現金', '仕訳で使っているので非表示にできません')
    await click(inUseMark(wrapper, '現金'))
    expect(store.year.value).toBe(year)
    // 最初から入っていて使っていない勘定科目は、削除の列に何も出ない
    expectDeleteColumnBlank(wrapper, '小口現金')

    await click(categoryButton(wrapper, '販売費及び一般管理費'))
    expectInUse(wrapper, '消耗品費', '仕訳で使っているので非表示にできません')
    expectDeleteColumnBlank(wrapper, '新聞図書費')
  })

  it('選んで太字になっている行でも、「使用中」は削除の列の同じ所に出る', async () => {
    const { wrapper, store } = await mountAccountsPage()
    saveCashExpense(store)
    await flushPromises()
    await selectRow(wrapper, '現金')

    const mark = inUseMark(wrapper, '現金')
    expect(rowOf(wrapper, '現金').element.children[6].contains(mark.element)).toBe(true)
    expect(textOf(mark)).toBe('使用中')
  })

  it('入力途中の行だけで使っている勘定科目も「使用中」', async () => {
    const { wrapper, store } = await mountAccountsPage()
    // 金額が無いので、入力途中の伝票になる
    store.saveCashbookRow({
      voucherId: null,
      tab: { accountId: ACCOUNT.cash, subAccountId: null, accountName: '現金', subAccountName: null },
      input: { dateInput: '5/3', counterpartAccountId: ACCOUNT.supplies, subAccountId: null, text: '', incomeInput: '', expenseInput: '', businessPercentInput: null },
    })
    await flushPromises()
    expect(store.year.value?.vouchers.map((voucher) => voucher.draft)).toEqual([true])

    await click(categoryButton(wrapper, '販売費及び一般管理費'))

    expectInUse(wrapper, '消耗品費', '仕訳で使っているので非表示にできません')
  })

  it('補助科目を仕訳で使っていると、その補助科目も、その勘定科目も「使用中」。使っていない補助科目は「削除」のボタン', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const depositId = yearAccount(store, '普通預金').id
    store.changeAccounts({ type: 'addSubAccount', accountId: depositId, name: 'A銀行', kana: 'AGINKOU', opening: 0 })
    store.changeAccounts({ type: 'addSubAccount', accountId: depositId, name: 'B銀行', kana: 'BGINKOU', opening: 0 })
    const [bankA] = yearAccount(store, '普通預金').subAccounts
    store.saveCashbookRow({
      voucherId: null,
      tab: { accountId: depositId, subAccountId: bankA.id, accountName: '普通預金', subAccountName: 'A銀行' },
      input: { dateInput: '5/3', counterpartAccountId: ACCOUNT.supplies, subAccountId: null, text: '架空の封筒', incomeInput: '', expenseInput: '1280', businessPercentInput: null },
    })
    await flushPromises()
    await selectRow(wrapper, '普通預金')

    expectInUse(wrapper, '普通預金の補助科目A銀行', '仕訳で使っているので削除できません')
    expectInUse(wrapper, '普通預金', '仕訳で使っているので非表示にできません')
    expect(deleteButton(wrapper, '普通預金の補助科目B銀行').element.disabled).toBe(false)
    expect(deleteButton(wrapper, '普通預金の補助科目B銀行').attributes('aria-label')).toBe('普通預金の補助科目B銀行を削除')
    // 「使用中」の補助科目の行も、削除の列（7番目の欄）に出す
    expect(rowOf(wrapper, 'A銀行').element.children[6].contains(inUseMark(wrapper, '普通預金の補助科目A銀行').element)).toBe(true)
  })

  it('役割のある勘定科目（元入金・未払金）も、使うまでは削除の列に何も出ない。仕訳で使うと「使用中」になる', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await click(categoryButton(wrapper, '純資産の部'))
    expectDeleteColumnBlank(wrapper, '元入金')
    await click(categoryButton(wrapper, '流動負債'))
    expectDeleteColumnBlank(wrapper, '未払金')

    store.saveCashbookRow({
      voucherId: null,
      tab: { accountId: ACCOUNT.cash, subAccountId: null, accountName: '現金', subAccountName: null },
      input: { dateInput: '5/3', counterpartAccountId: yearAccount(store, '未払金').id, subAccountId: null, text: '架空の支払い', incomeInput: '', expenseInput: '1280', businessPercentInput: null },
    })
    await flushPromises()

    expectInUse(wrapper, '未払金', '仕訳で使っているので非表示にできません')
  })

  // 仕訳のほかに、勘定科目・補助科目の ID を持つ場所（保存形式.md 3.3・3.4・3.5・4.4・4.5・4.6）
  it.each([
    {
      place: 'ブックマーク',
      category: '販売費及び一般管理費',
      account: '地代家賃',
      reason: 'ブックマークで使っているので非表示にできません',
      refer: (store: LedgerStore, accountId: string) =>
        store.applyChange('office', (file) => ({
          ...file,
          bookmarks: [{ id: 'b_aaaaaaaaaaa1', name: '架空の家賃', lines: [{ debit: { accountId, subAccountId: null, amount: null }, credit: null, text: '' }] }],
        })),
    },
    {
      place: '按分の割合（勘定科目などの設定）',
      category: '販売費及び一般管理費',
      account: '通信費',
      reason: '按分で使っているので非表示にできません',
      refer: (store: LedgerStore, accountId: string) =>
        store.applyChange('office', (file) => ({ ...file, allocations: [{ id: 'p_aaaaaaaaaaa1', accountId, subAccountId: null, businessPercent: 60 }] })),
    },
    {
      place: '按分の割合（年度）',
      category: '販売費及び一般管理費',
      account: '水道光熱費',
      reason: '按分で使っているので非表示にできません',
      refer: (store: LedgerStore, accountId: string) =>
        store.applyChange('year', (file) => ({ ...file, allocations: [{ id: 'p_aaaaaaaaaaa1', accountId, subAccountId: null, businessPercent: 50 }] })),
    },
    {
      place: 'カードの利用',
      category: '販売費及び一般管理費',
      account: '新聞図書費',
      reason: 'カードで使っているので非表示にできません',
      refer: (store: LedgerStore, accountId: string) =>
        store.applyChange('year', (file) => ({
          ...file,
          cardUses: [
            { id: 'u_aaaaaaaaaaa1', cardId: 'c_aaaaaaaaaaa1', subAccountId: null, text: '架空の本', payDate: null, payDateEdited: false, businessPercent: null, draft: false, date: '2026-05-03', accountId, amount: 500 },
          ],
        })),
    },
    {
      place: '資産',
      category: '有形固定資産',
      account: '工具器具備品',
      reason: '資産で使っているので非表示にできません',
      refer: (store: LedgerStore, accountId: string) =>
        store.applyChange('year', (file) => ({
          ...file,
          assets: [
            {
              id: 'e_aaaaaaaaaaa1',
              name: '架空のパソコン',
              accountId,
              acquiredOn: '2026-02-01',
              cost: 200000,
              method: 'straightLine',
              assetType: 'computer',
              usefulLife: 4,
              rate: 0.25,
              businessPercent: 100,
              openingBookValue: 0,
              depreciation: 45834,
              closingBookValue: 154166,
              disposedOn: null,
            },
          ],
        })),
    },
  ])('$place から参照している勘定科目は、「使用中」が出て、理由「$reason」が読み上げ名にある', async ({ category, account, reason, refer }) => {
    const { wrapper, store } = await mountAccountsPage()
    await click(categoryButton(wrapper, category))
    expectDeleteColumnBlank(wrapper, account)

    refer(store, yearAccount(store, account).id)
    await flushPromises()

    expectInUse(wrapper, account, reason)
  })

  it('カードの引き落とし口座と、カードの未払金の補助科目は「使用中」で、理由が読み上げ名にある', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const depositId = yearAccount(store, '普通預金').id
    store.changeAccounts({ type: 'addSubAccount', accountId: depositId, name: 'A銀行', kana: 'AGINKOU', opening: 0 })
    store.changeAccounts({ type: 'addSubAccount', accountId: yearAccount(store, '未払金').id, name: '架空のカード', kana: 'KAKUUNOKADO', opening: 0 })
    const [bankA] = yearAccount(store, '普通預金').subAccounts
    const [cardSub] = yearAccount(store, '未払金').subAccounts
    store.applyChange('office', (file) => ({
      ...file,
      cards: [
        {
          id: 'c_aaaaaaaaaaa1',
          name: '架空のカード',
          unpaidSubAccountId: cardSub.id,
          payFrom: { type: 'book', accountId: depositId, subAccountId: bankA.id },
          closingDay: 15,
          payMonthOffset: 1,
          payDay: 10,
          holidayRule: 'next',
        },
      ],
    }))
    await flushPromises()
    const reason = 'カードで使っているので削除できません'

    await selectRow(wrapper, '普通預金')
    expectInUse(wrapper, '普通預金', 'カードで使っているので非表示にできません')
    expectInUse(wrapper, '普通預金の補助科目A銀行', reason)

    await click(categoryButton(wrapper, '流動負債'))
    await selectRow(wrapper, '未払金')
    expectInUse(wrapper, '未払金の補助科目架空のカード', reason)
  })
})

// Issue 旧#29、要件定義.md 5.8、docs/design/InputStates.dc.html の18・Kamoku.dc.html の例2。
// 開始残高の貸借が合っていない間は、ヘッダーではなく、画面の中身のいちばん上（見出しの上）に赤い知らせを出す。
describe('開始残高の貸借の知らせ（画面の上と「開始残高の合計」）', () => {
  const VIEW_ACCOUNTS = '勘定科目を見る'
  const noticeMessage = (difference: string): string => `開始残高の貸借が合っていません（差額 ${difference}）`

  // main の中の、開始残高の貸借の知らせ（role="status"）。出ていなければ null
  function openingNotice(wrapper: VueWrapper): DOMWrapper<Element> | null {
    const found = main(wrapper)
      .findAll('[role="status"]')
      .filter((status) => textOf(status).includes('開始残高の貸借'))
    if (found.length > 1) throw new Error(`開始残高の貸借の知らせが${found.length}個ある（1個まで）`)
    return found[0] ?? null
  }

  function requireNotice(wrapper: VueWrapper): DOMWrapper<Element> {
    const notice = openingNotice(wrapper)
    if (notice === null) throw new Error('開始残高の貸借の知らせが出ていない')
    return notice
  }

  // 知らせが、画面の見出し（h1）より前にある
  function expectAboveTitle(wrapper: VueWrapper, notice: DOMWrapper<Element>): void {
    const title = main(wrapper).find('h1')
    if (!title.exists()) return
    expect(notice.element.compareDocumentPosition(title.element) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
  }

  // ヘッダーに、開始残高の貸借の札が出ていない
  function expectNoHeaderWarning(wrapper: VueWrapper): void {
    expect(textOf(header(wrapper))).not.toContain('開始残高の貸借')
    expect(textOf(header(wrapper))).not.toContain('差額')
  }

  // 「開始残高の合計」の札。文がちょうど「貸借が合っていません」の要素
  const unbalancedBadges = (wrapper: VueWrapper): DOMWrapper<Element>[] => main(wrapper).findAll('*').filter((element) => textOf(element) === '貸借が合っていません')

  it('勘定科目・補助科目の画面のまま、合わなくなると見出しの上に差額付きで出て、合うと消え、取り消しでまた出る。この画面では「勘定科目を見る」を出さない', async () => {
    const { wrapper } = await mountAccountsPage()
    expect(openingNotice(wrapper)).toBeNull()
    expect(textOf(main(wrapper))).toContain('✓貸借が合っています')

    // 借方が多い
    await pressEnter(await typeInto(wrapper, '現金', COLUMN.opening, '現金の開始残高', '12000'))
    const notice = requireNotice(wrapper)
    expect(notice.text()).toBe(noticeMessage('12,000'))
    expect(hasClickable(main(wrapper), VIEW_ACCOUNTS)).toBe(false)
    expectAboveTitle(wrapper, notice)
    expectNoHeaderWarning(wrapper)

    // 貸方が多いときも、差額はマイナスにしない
    await click(categoryButton(wrapper, '純資産の部'))
    await pressEnter(await typeInto(wrapper, '元入金', COLUMN.opening, '元入金の開始残高', '1,012,000'))
    expect(requireNotice(wrapper).text()).toBe(noticeMessage('1,000,000'))

    // 合うと消える
    await pressEnter(await typeInto(wrapper, '元入金', COLUMN.opening, '元入金の開始残高', '12000'))
    expect(openingNotice(wrapper)).toBeNull()
    expect(textOf(main(wrapper))).toContain('✓貸借が合っています')

    // 取り消しでまた出る。やり直しで消える
    await pressUndo()
    expect(requireNotice(wrapper).text()).toBe(noticeMessage('1,000,000'))
    await pressUndo(true)
    expect(openingNotice(wrapper)).toBeNull()
  })

  it('「開始残高の合計」は、借方・貸方・差額の順に並べ、最後に「貸借が合っていません」だけの札を置く', async () => {
    const { wrapper } = await mountAccountsPage()

    await pressEnter(await typeInto(wrapper, '現金', COLUMN.opening, '現金の開始残高', '12000'))

    expect(firstMissingInOrder(textOf(main(wrapper)), ['開始残高の合計', '借方', '12,000', '貸方', '0', '差額12,000', '貸借が合っていません'])).toBeNull()
    expect(unbalancedBadges(wrapper)).not.toEqual([])
    expect(textOf(main(wrapper))).not.toContain('✓貸借が合っています')
  })

  it('帳簿のどの画面へ移っても、見出しの上に出し続け、ヘッダーには出さない。勘定科目・補助科目の画面のほかでは「勘定科目を見る」を添える', async () => {
    const { wrapper } = await mountAccountsPage()
    await pressEnter(await typeInto(wrapper, '現金', COLUMN.opening, '現金の開始残高', '12000'))
    const pageNames = wrapper.get('nav').findAll('button').map(textOf)
    expect(pageNames.length).toBeGreaterThan(1)

    for (const name of pageNames) {
      await click(clickableByName(wrapper.get('nav'), name))
      const notice = requireNotice(wrapper)
      const isAccountsPage = name === '勘定科目・補助科目'
      expect([name, textOf(notice)]).toEqual([name, compact(isAccountsPage ? noticeMessage('12,000') : `${noticeMessage('12,000')}${VIEW_ACCOUNTS}`)])
      expect([name, hasClickable(notice, VIEW_ACCOUNTS)]).toEqual([name, !isAccountsPage])
      expectAboveTitle(wrapper, notice)
      expectNoHeaderWarning(wrapper)
    }
  })

  it('「勘定科目を見る」を押すと、勘定科目・補助科目の画面が開く', async () => {
    const { wrapper } = await mountAccountsPage()
    await pressEnter(await typeInto(wrapper, '現金', COLUMN.opening, '現金の開始残高', '12000'))
    await click(clickableByName(wrapper.get('nav'), '出納帳'))
    const button = clickableByName(requireNotice(wrapper), VIEW_ACCOUNTS)
    expect(button.element.tagName).toBe('BUTTON')

    await click(button)

    expect(textOf(main(wrapper).get('h1'))).toBe('勘定科目・補助科目')
    expect(requireNotice(wrapper).text()).toBe(noticeMessage('12,000'))
  })
})

describe('区分の説明文', () => {
  it.each([
    ['現預金', 'この区分の勘定科目は出納帳のタブに出ます。帳票の「現預金合計」に入ります。'],
    ['販売費及び一般管理費', '帳票の「経費合計」に入ります。「確定申告の欄（任意）」は青色申告決算書で金額を書く欄です。合算するときは同じ欄を選びます。'],
    ['その他の流動資産', '帳票の「その他の流動資産合計」に入ります。'],
    ['有形固定資産', '帳票の「有形固定資産合計」に入ります。'],
    ['無形固定資産', '帳票の「無形固定資産合計」に入ります。'],
    ['投資等', '帳票の「投資等合計」に入ります。'],
    ['繰延資産', '帳票の「繰延資産合計」に入ります。'],
    ['流動負債', '帳票の「流動負債合計」に入ります。'],
    ['固定負債', '帳票の「固定負債合計」に入ります。'],
    ['引当金', '帳票の「引当金合計」に入ります。'],
    ['純資産の部', '帳票の「純資産の部合計」に入ります。'],
    ['売上関係', '帳票の「収入金額合計」に入ります。'],
    ['仕入関係', '帳票の「当期商品仕入高」に入ります。'],
    ['営業外収益', '帳票の「収入金額合計」に入ります。'],
    ['営業外費用', '帳票の「経費合計」に入ります。'],
    ['特別利益', '帳票の「収入金額合計」に入ります。'],
    ['特別損失', '帳票の「経費合計」に入ります。'],
    ['その他', '帳票の「繰入額等合計」に入ります。'],
  ])('「%s」の説明文は「%s」', async (category, note) => {
    const { wrapper } = await mountAccountsPage()

    await click(categoryButton(wrapper, category))

    expect(main(wrapper).findAll('.note').map((item) => item.text())).toEqual([note])
  })
})

describe('補助科目を足す欄の案内', () => {
  it('補助科目の名前の欄の案内は「補助科目を追加」', async () => {
    const { wrapper } = await mountAccountsPage()
    await selectRow(wrapper, '普通預金')

    expect(byLabel(wrapper, '普通預金の新しい補助科目の名前').attributes('placeholder')).toBe('補助科目を追加')
  })
})

// Issue 旧#36。確定申告の欄の値（formLine のキー）とファイルの形は変えない。
// 経費でない区分の勘定科目が、すでに「空いている欄に書く」（blank）を選んでいる帳簿を、そのまま開ける。
describe('「空いている欄に書く」を選んでいる、経費でない区分の勘定科目がある帳簿', () => {
  const ACCOUNT_NAME = '売上値引'

  async function mountWithBlankSales() {
    const storage = await storageWithLedgers([{ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR }])
    await editYearFile(storage, FOLDER, TEST_YEAR, (file) => ({
      ...file,
      accounts: file.accounts.map((account) => (account.name === ACCOUNT_NAME ? { ...account, formLine: 'blank' } : account)),
    }))
    const before = { office: await storage.readText(FOLDER, 'office.json'), year: await storage.readText(FOLDER, `${TEST_YEAR}.json`) }
    const mounted = await mountApp(storage, NOW)
    await mounted.session.openBook(FOLDER)
    await flushPromises()
    await click(clickableByName(mounted.wrapper.get('nav'), '勘定科目・補助科目'))
    await click(categoryButton(mounted.wrapper, '売上関係'))
    return { storage, before, ...mounted }
  }

  it('開いて勘定科目の画面に出しても、値は blank のままで、帳簿の両方のファイルの中身も変わらない', async () => {
    const { wrapper, store, storage, before } = await mountWithBlankSales()

    const select = byLabel(wrapper, `${ACCOUNT_NAME}の確定申告の欄`)
    expect((select.element as HTMLSelectElement).value).toBe('blank')
    expect(yearAccount(store, ACCOUNT_NAME).formLine).toBe('blank')
    expect(store.office.value?.accounts.find((account) => account.name === ACCOUNT_NAME)?.formLine).toBe('blank')

    await store.flushSaves()
    expect(await storage.readText(FOLDER, 'office.json')).toBe(before.office)
    expect(await storage.readText(FOLDER, `${TEST_YEAR}.json`)).toBe(before.year)
  })

  it('「空いている欄に書く」は、選んでいる勘定科目の候補にだけ残り、同じ区分のほかの行と追加の行には出ない', async () => {
    const { wrapper } = await mountWithBlankSales()

    expect(optionTexts(byLabel(wrapper, `${ACCOUNT_NAME}の確定申告の欄`))).toContain('空いている欄に書く')
    expect(optionTexts(byLabel(wrapper, '売上高の確定申告の欄'))).not.toContain('空いている欄に書く')
    expect(optionTexts(byLabel(wrapper, '売上戻しの確定申告の欄'))).not.toContain('空いている欄に書く')
    expect(optionTexts(byLabel(wrapper, '売上関係の新しい勘定科目の確定申告の欄'))).not.toContain('空いている欄に書く')
  })

  it('ほかの欄に変えると、その勘定科目の候補からも「空いている欄に書く」が消える', async () => {
    const { wrapper, store } = await mountWithBlankSales()

    await chooseOption(byLabel(wrapper, `${ACCOUNT_NAME}の確定申告の欄`), '① 売上（収入）金額（雑収入を含む）')

    expect(yearAccount(store, ACCOUNT_NAME).formLine).toBe('sales')
    expect(optionTexts(byLabel(wrapper, `${ACCOUNT_NAME}の確定申告の欄`))).not.toContain('空いている欄に書く')
  })
})

describe('「（補助科目なし）」の行', () => {
  it('勘定科目の開始残高が補助科目の合計と違うときだけ、差の金額の行が出る。この行は変えられず、削除のボタンも無い', async () => {
    const { wrapper, store } = await mountAccountsPage()
    store.changeAccounts({ type: 'setOpening', id: yearAccount(store, '普通預金').id, opening: 800000 })
    store.changeAccounts({ type: 'addSubAccount', accountId: yearAccount(store, '普通預金').id, name: 'A銀行', kana: 'AGINKOU', opening: 800000 })
    await flushPromises()
    await selectRow(wrapper, '普通預金')

    // 差が0円のときは出さない。勘定科目の開始残高には「補助科目の合計」の説明が付く
    expect(textOf(main(wrapper))).not.toContain('（補助科目なし）')
    expect(cellOf(wrapper, '普通預金', COLUMN.opening).attributes('title')).toBe('補助科目の合計')

    await pressEnter(await typeInto(wrapper, '普通預金', COLUMN.opening, '普通預金の開始残高', '812000'))

    const rest = rowOf(wrapper, '（補助科目なし）')
    expect(firstMissingInOrder(textOf(main(wrapper)), ['普通預金', '1件', '812,000', 'A銀行', '800,000', '（補助科目なし）', '12,000'])).toBeNull()
    expect(textOf(rest)).toBe('（補助科目なし）12,000')
    expect(cellOf(wrapper, '普通預金', COLUMN.opening).attributes('title')).toBeUndefined()
    // 見るだけの行: 「表示」のチェックも削除のボタンも無く、欄を押しても入力欄にならない
    expect(rest.findAll('input, button')).toHaveLength(0)
    const inputCount = main(wrapper).findAll('input').length
    for (const column of [COLUMN.name, COLUMN.kana, COLUMN.opening]) await click(cellOf(wrapper, '（補助科目なし）', column))
    expect(main(wrapper).findAll('input')).toHaveLength(inputCount)

    // 補助科目の合計の方が多いときは、マイナスの額を出す
    await pressEnter(await typeInto(wrapper, '普通預金', COLUMN.opening, '普通預金の開始残高', '790000'))
    expect(textOf(rowOf(wrapper, '（補助科目なし）'))).toBe('（補助科目なし）-10,000')

    // 差が無くなると消える
    await pressEnter(await typeInto(wrapper, '普通預金', COLUMN.opening, '普通預金の開始残高', '800000'))
    expect(textOf(main(wrapper))).not.toContain('（補助科目なし）')
  })

  it('補助科目のない勘定科目では、開始残高があっても出さない', async () => {
    const { wrapper } = await mountAccountsPage()

    await pressEnter(await typeInto(wrapper, '現金', COLUMN.opening, '現金の開始残高', '35000'))
    await selectRow(wrapper, '現金')

    expect(textOf(main(wrapper))).not.toContain('（補助科目なし）')
  })
})

// 補助科目の開始残高の合計が、勘定科目の開始残高を超えたとき（Issue 旧#27、docs/design/Kamoku.dc.html の例1）。
// 勘定科目の行と「（補助科目なし）」の行を赤く（mismatch）し、勘定科目の行のすぐ下に理由を出す。保存や入力は止めない。
describe('補助科目の合計が、勘定科目の開始残高を超えたとき', () => {
  const mismatchMessage = (name: string, difference: string): string => `${name}の開始残高が、補助科目の合計と合っていません（差額 ${difference}）`

  // 赤くした行（勘定科目の行か「（補助科目なし）」の行）の名前の欄の文字
  function mismatchRowNames(wrapper: VueWrapper): string[] {
    return main(wrapper)
      .findAll('.r.mismatch')
      .map((row) => compact(row.element.children[2]?.textContent ?? ''))
  }

  // 勘定科目の行のすぐ次の要素
  function nextOfRow(wrapper: VueWrapper, name: string): Element | null {
    return rowOf(wrapper, name).element.nextElementSibling
  }

  // 普通預金 100,000 に、補助科目を 70,000 と 50,000 で足す
  async function mountWithExcess() {
    const mounted = await mountAccountsPage()
    const { store } = mounted
    const depositId = yearAccount(store, '普通預金').id
    expect(store.changeAccounts({ type: 'setOpening', id: depositId, opening: 100000 })).toEqual({ ok: true })
    expect(store.changeAccounts({ type: 'addSubAccount', accountId: depositId, name: 'A銀行', kana: 'AGINKOU', opening: 70000 })).toEqual({ ok: true })
    expect(store.changeAccounts({ type: 'addSubAccount', accountId: depositId, name: 'B銀行', kana: 'BGINKOU', opening: 50000 })).toEqual({ ok: true })
    await flushPromises()
    return mounted
  }

  it('補助科目を閉じていても、勘定科目の行を赤くし、すぐ下に理由を出す。勘定科目の開始残高は変わらない', async () => {
    const { wrapper, store } = await mountWithExcess()

    expect(yearAccount(store, '普通預金').opening).toBe(100000)
    expect(mismatchRowNames(wrapper)).toEqual(['普通預金'])
    const reason = nextOfRow(wrapper, '普通預金')
    expect(reason?.getAttribute('role')).toBe('alert')
    expect((reason?.textContent ?? '').trim()).toBe(mismatchMessage('普通預金', '20,000'))
    expect(alerts(wrapper)).toEqual([mismatchMessage('普通預金', '20,000')])
  })

  it('補助科目を開くと、「（補助科目なし）」の行にマイナスの額を出して赤くする。理由は勘定科目の行のすぐ下のまま', async () => {
    const { wrapper } = await mountWithExcess()

    await selectRow(wrapper, '普通預金')

    expect(textOf(rowOf(wrapper, '（補助科目なし）'))).toBe('（補助科目なし）-20,000')
    expect(mismatchRowNames(wrapper)).toEqual(['普通預金', '（補助科目なし）'])
    expect((nextOfRow(wrapper, '普通預金')?.textContent ?? '').trim()).toBe(mismatchMessage('普通預金', '20,000'))
    expect(alerts(wrapper)).toEqual([mismatchMessage('普通預金', '20,000')])
  })

  it('理由の文には、超えた勘定科目の名前と差額を入れる', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const timeDepositId = yearAccount(store, '定期預金').id
    expect(store.changeAccounts({ type: 'setOpening', id: timeDepositId, opening: 30000 })).toEqual({ ok: true })
    expect(store.changeAccounts({ type: 'addSubAccount', accountId: timeDepositId, name: 'C銀行', kana: 'CGINKOU', opening: 42000 })).toEqual({ ok: true })
    await flushPromises()

    const reason = nextOfRow(wrapper, '定期預金')
    expect(reason?.getAttribute('role')).toBe('alert')
    expect((reason?.textContent ?? '').trim()).toBe(mismatchMessage('定期預金', '12,000'))
    expect(mismatchRowNames(wrapper)).toEqual(['定期預金'])
    expect(alerts(wrapper)).toEqual([mismatchMessage('定期預金', '12,000')])
  })

  it('表の下の「開始残高の合計」の欄には、理由を出さない', async () => {
    const { wrapper } = await mountWithExcess()

    const totals = main(wrapper).get('.totals')
    expect(totals.findAll('[role="alert"]')).toHaveLength(0)
    expect(textOf(totals)).not.toContain(compact('補助科目'))
  })

  it('同じ画面の上で、超える → 差額が変わる → 合う、と赤い行と理由が追いかける', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const depositId = yearAccount(store, '普通預金').id
    store.changeAccounts({ type: 'setOpening', id: depositId, opening: 100000 })
    store.changeAccounts({ type: 'addSubAccount', accountId: depositId, name: 'A銀行', kana: 'AGINKOU', opening: 70000 })
    await flushPromises()
    await selectRow(wrapper, '普通預金')

    // 補助科目の合計の方が少ないとき（補助科目なし 30,000）は、赤くせず、理由も出さない
    expect(textOf(rowOf(wrapper, '（補助科目なし）'))).toBe('（補助科目なし）30,000')
    expect(mismatchRowNames(wrapper)).toEqual([])
    expect(alerts(wrapper)).toEqual([])

    // 画面から B銀行を 50,000 で足す（入力は止めない）
    const nameInput = byLabel(wrapper, '普通預金の新しい補助科目の名前')
    await nameInput.setValue('B銀行')
    await byLabel(wrapper, '普通預金の新しい補助科目の開始残高').setValue('50000')
    await pressEnter(nameInput)
    expect(yearAccount(store, '普通預金')).toMatchObject({ opening: 100000, subAccounts: [{ name: 'A銀行' }, { name: 'B銀行', opening: 50000 }] })
    expect(mismatchRowNames(wrapper)).toEqual(['普通預金', '（補助科目なし）'])
    expect(alerts(wrapper)).toEqual([mismatchMessage('普通預金', '20,000')])

    // B銀行を 45,000 にすると、差額が変わる
    await pressEnter(await typeInto(wrapper, 'B銀行', COLUMN.opening, '普通預金の補助科目B銀行の開始残高', '45000'))
    expect(textOf(rowOf(wrapper, '（補助科目なし）'))).toBe('（補助科目なし）-15,000')
    expect(alerts(wrapper)).toEqual([mismatchMessage('普通預金', '15,000')])

    // B銀行を 30,000 にすると合う。「（補助科目なし）」の行も、赤い行も、理由も消える
    await pressEnter(await typeInto(wrapper, 'B銀行', COLUMN.opening, '普通預金の補助科目B銀行の開始残高', '30000'))
    expect(textOf(main(wrapper))).not.toContain('（補助科目なし）')
    expect(mismatchRowNames(wrapper)).toEqual([])
    expect(alerts(wrapper)).toEqual([])
  })
})

function press(target: Element, key: string): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
}

describe('追加の行の tab・return と、行を離れたとき', () => {
  const CATEGORY = '販売費及び一般管理費'

  // 入力欄でない所（別の行の欄の入口、区分のボタン）へフォーカスを移して、行を離れる
  async function focusOn(target: HTMLElement): Promise<void> {
    target.focus()
    await flushPromises()
  }

  it('補助科目の最後の欄の tab で、補助科目が足され、次の行の名前へ進む', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await selectRow(wrapper, '普通預金')
    await inputByLabel(wrapper, '普通預金の新しい補助科目の名前').setValue('架空銀行')
    const opening = inputByLabel(wrapper, '普通預金の新しい補助科目の開始残高')
    opening.element.focus()

    press(opening.element, 'Tab')
    await flushPromises()

    expect(yearAccount(store, '普通預金').subAccounts.map((sub) => sub.name)).toContain('架空銀行')
    const name = inputByLabel(wrapper, '普通預金の新しい補助科目の名前').element
    expect(document.activeElement).toBe(name)
    expect(name.value).toBe('')
  })

  it('勘定科目の追加の行は、表の最後にあり、欄が表の列にそろう。表の下の帯と「追加」のボタンは無い', async () => {
    const { wrapper } = await mountAccountsPage()

    const rows = main(wrapper).findAll('.rows > .r')
    const row = rows[rows.length - 1]
    const name = inputByLabel(wrapper, '新しい勘定科目の名前')
    expect(name.attributes('placeholder')).toBe('勘定科目を追加')
    // 補助科目の追加の行と同じ形（表の中の欄）
    for (const label of ['新しい勘定科目の名前', '新しい勘定科目のKANA', '新しい勘定科目の開始残高']) expect(byLabel(wrapper, label).classes()).toContain('list-field')
    expect(row.element.children[COLUMN.name].contains(name.element)).toBe(true)
    expect(row.element.children[COLUMN.kana].contains(byLabel(wrapper, '新しい勘定科目のKANA').element)).toBe(true)
    expect(row.element.children[COLUMN.opening].contains(byLabel(wrapper, '新しい勘定科目の開始残高').element)).toBe(true)
    expect(main(wrapper).findAll('form')).toHaveLength(0)
    expect(main(wrapper).findAll('button').filter((button) => textOf(button) === '追加')).toHaveLength(0)
    expect(textOf(main(wrapper))).not.toContain('に勘定科目を追加')

    // 「確定申告の欄」のある区分では、その選択も同じ行の「確定申告の欄」の列にある
    await click(categoryButton(wrapper, CATEGORY))
    const incomeRows = main(wrapper).findAll('.rows > .r')
    const incomeRow = incomeRows[incomeRows.length - 1]
    expect(incomeRow.element.children[COLUMN.opening].contains(byLabel(wrapper, `${CATEGORY}の新しい勘定科目の確定申告の欄`).element)).toBe(true)
  })

  it('勘定科目の最後の欄の tab で、勘定科目が足され、次の行の名前へ進む', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await inputByLabel(wrapper, '新しい勘定科目の名前').setValue('架空の預金')
    const opening = inputByLabel(wrapper, '新しい勘定科目の開始残高')
    opening.element.focus()

    press(opening.element, 'Tab')
    await flushPromises()

    expect(yearAccount(store, '架空の預金').category).toBe('cash')
    const name = inputByLabel(wrapper, '新しい勘定科目の名前').element
    expect(document.activeElement).toBe(name)
    expect(name.value).toBe('')
  })

  it('確定申告の欄のある区分では、その選択が最後の欄で、tab で足される', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await click(categoryButton(wrapper, CATEGORY))
    await inputByLabel(wrapper, `${CATEGORY}の新しい勘定科目の名前`).setValue('架空費')
    const select = byLabel(wrapper, `${CATEGORY}の新しい勘定科目の確定申告の欄`).element as HTMLSelectElement
    select.focus()

    press(select, 'Tab')
    await flushPromises()

    expect(yearAccount(store, '架空費').category).toBe('sga')
    expect(document.activeElement).toBe(inputByLabel(wrapper, `${CATEGORY}の新しい勘定科目の名前`).element)
  })

  it('勘定科目の追加は、return で足し、名前の欄へ戻る。日本語の変換を確定する return では足さない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const year = store.year.value
    const name = inputByLabel(wrapper, '新しい勘定科目の名前')
    name.element.focus()
    await name.setValue('架空の預金')

    await name.trigger('keydown', { key: 'Enter', isComposing: true })
    await flushPromises()
    expect(store.year.value).toBe(year)

    const kana = inputByLabel(wrapper, '新しい勘定科目のKANA')
    kana.element.focus()
    await pressEnter(kana)
    expect(yearAccount(store, '架空の預金').category).toBe('cash')
    expect(document.activeElement).toBe(inputByLabel(wrapper, '新しい勘定科目の名前').element)
  })

  it('名前を入れると次の勘定科目の空の行が出て、そこへ移ると上の行が足され、続けて次を入れられる', async () => {
    const { wrapper, store } = await mountAccountsPage()
    expect(hasLabel(wrapper, '次の勘定科目の名前')).toBe(false)

    await focusField(inputByLabel(wrapper, '新しい勘定科目の名前').element)
    await inputByLabel(wrapper, '新しい勘定科目の名前').setValue('架空の預金')
    expect(hasLabel(wrapper, '次の勘定科目の名前')).toBe(true)

    await focusField(inputByLabel(wrapper, '次の勘定科目のKANA').element)
    await flushPromises()

    expect(yearAccount(store, '架空の預金').category).toBe('cash')
    expect(hasLabel(wrapper, '次の勘定科目の名前')).toBe(false)
    expect(document.activeElement).toBe(inputByLabel(wrapper, '新しい勘定科目のKANA').element)
  })

  it('次の勘定科目の空の行の確定申告の欄は、移る前から、移ったあとの追加の行と同じ値を出す', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await click(categoryButton(wrapper, CATEGORY))
    await inputByLabel(wrapper, `${CATEGORY}の新しい勘定科目の名前`).setValue('架空費')
    const next = byLabel(wrapper, `${CATEGORY}の次の勘定科目の確定申告の欄`).element as HTMLSelectElement
    expect(next.value).toBe('blank')

    await focusOn(next)

    expect(yearAccount(store, '架空費').formLine).toBe('blank')
    const added = byLabel(wrapper, `${CATEGORY}の新しい勘定科目の確定申告の欄`).element as HTMLSelectElement
    expect(document.activeElement).toBe(added)
    expect(added.value).toBe('blank')
  })

  it('勘定科目の追加の行を離れると足す。同じ行の中の移動では足さず、空のまま離れたときは足さず理由も出ない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const year = store.year.value

    // 空のまま離れる
    await focusField(inputByLabel(wrapper, '新しい勘定科目の名前').element)
    await focusOn(entrance(wrapper, '普通預金のKANAを変更').element)
    expect(store.year.value).toBe(year)
    expect(alerts(wrapper)).toEqual([])

    // 同じ行の中の移動
    await focusField(inputByLabel(wrapper, '新しい勘定科目の名前').element)
    await inputByLabel(wrapper, '新しい勘定科目の名前').setValue('架空の預金')
    await focusField(inputByLabel(wrapper, '新しい勘定科目のKANA').element)
    expect(store.year.value).toBe(year)

    // 行を離れる
    await focusOn(entrance(wrapper, '普通預金のKANAを変更').element)
    expect(yearAccount(store, '架空の預金').category).toBe('cash')
    expect(inputByLabel(wrapper, '新しい勘定科目の名前').element.value).toBe('')
  })

  it('別の区分や画面へ移るために行を離れたときも足す。断られた値は、その区分に残り、帳簿を開き直すと消える', async () => {
    const { wrapper, store, session } = await mountAccountsPage()
    const nameOf = (): string => inputByLabel(wrapper, `${CATEGORY}の新しい勘定科目の名前`).element.value
    await click(categoryButton(wrapper, CATEGORY))

    // 足せる値: 別の区分のボタンへ移ると足される
    await focusField(inputByLabel(wrapper, `${CATEGORY}の新しい勘定科目の名前`).element)
    await inputByLabel(wrapper, `${CATEGORY}の新しい勘定科目の名前`).setValue('架空費')
    await focusOn(categoryButton(wrapper, '現預金').element as HTMLElement)
    await click(categoryButton(wrapper, '現預金'))
    expect(yearAccount(store, '架空費').category).toBe('sga')
    await click(categoryButton(wrapper, CATEGORY))
    expect(nameOf()).toBe('')

    // 断られる値（同じ名前）: 残る
    await focusField(inputByLabel(wrapper, `${CATEGORY}の新しい勘定科目の名前`).element)
    await inputByLabel(wrapper, `${CATEGORY}の新しい勘定科目の名前`).setValue('架空費')
    await focusOn(categoryButton(wrapper, '現預金').element as HTMLElement)
    await click(categoryButton(wrapper, '現預金'))
    expect(inputByLabel(wrapper, '新しい勘定科目の名前').element.value).toBe('')

    await click(clickableByName(wrapper.get('nav'), '出納帳'))
    await click(clickableByName(wrapper.get('nav'), '勘定科目・補助科目'))
    await click(categoryButton(wrapper, CATEGORY))
    expect(nameOf()).toBe('架空費')
    expect(store.year.value?.accounts.filter((account) => account.name === '架空費')).toHaveLength(1)

    // 帳簿を開き直すと出納帳が出るので、メニューから勘定科目の画面を開く
    await session.openBook(FOLDER)
    await flushPromises()
    await click(clickableByName(wrapper.get('nav'), '勘定科目・補助科目'))
    await click(categoryButton(wrapper, CATEGORY))
    expect(nameOf()).toBe('')
  })

  it('画面を移るときに行に残っている値も足す', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await inputByLabel(wrapper, '新しい勘定科目の名前').setValue('架空の預金')

    await click(clickableByName(wrapper.get('nav'), '出納帳'))

    expect(yearAccount(store, '架空の預金').category).toBe('cash')
  })
})

// Issue 旧#73 の「仮に決めたこと」の3・4。追加の行の欄の、薄く出す文字。
// 何を入れるかを示す文字（名前・KANA）は斜体なしの薄い色、開始残高の「0」は入る予定の値と同じ薄い斜体（base.css の predicted-value で決める）
describe('追加の行の、薄く出す文字', () => {
  const PREDICTED = 'predicted-value'

  it('勘定科目の追加の行と次の空の行の開始残高の「0」は、入る予定の値の形。名前・KANA の案内は、その形にしない', async () => {
    const { wrapper } = await mountAccountsPage()
    await inputByLabel(wrapper, '新しい勘定科目の名前').setValue('架空の預金')

    for (const label of ['新しい勘定科目の開始残高', '次の勘定科目の開始残高']) {
      expect(byLabel(wrapper, label).attributes('placeholder'), label).toBe('0')
      expect(byLabel(wrapper, label).classes(), label).toContain(PREDICTED)
    }
    for (const label of ['新しい勘定科目の名前', '新しい勘定科目のKANA', '次の勘定科目の名前', '次の勘定科目のKANA']) {
      expect(byLabel(wrapper, label).classes(), label).not.toContain(PREDICTED)
    }
  })

  it('補助科目の追加の行と次の空の行の開始残高の「0」も、入る予定の値の形。名前・KANA の案内は、その形にしない', async () => {
    const { wrapper } = await mountAccountsPage()
    await selectRow(wrapper, '普通預金')
    await inputByLabel(wrapper, '普通預金の新しい補助科目の名前').setValue('架空銀行')

    for (const label of ['普通預金の新しい補助科目の開始残高', '普通預金の次の補助科目の開始残高']) {
      expect(byLabel(wrapper, label).attributes('placeholder'), label).toBe('0')
      expect(byLabel(wrapper, label).classes(), label).toContain(PREDICTED)
    }
    for (const label of ['普通預金の新しい補助科目の名前', '普通預金の新しい補助科目のKANA', '普通預金の次の補助科目の名前', '普通預金の次の補助科目のKANA']) {
      expect(byLabel(wrapper, label).classes(), label).not.toContain(PREDICTED)
    }
  })
})

// Issue 旧#73 の「仮に決めたこと」の4a・5（案B）。確定申告の欄だけを選んで行を離れたときは、選んだ値を残し、名前の欄に理由を出す
describe('確定申告の欄だけを選んだ、勘定科目の追加の行', () => {
  const CATEGORY = '販売費及び一般管理費'
  const formLineOf = (wrapper: VueWrapper): HTMLSelectElement => byLabel(wrapper, `${CATEGORY}の新しい勘定科目の確定申告の欄`).element as HTMLSelectElement
  const nameOf = (wrapper: VueWrapper) => inputByLabel(wrapper, `${CATEGORY}の新しい勘定科目の名前`)

  // 行の外（別の行の欄の入口）へフォーカスを移して、追加の行を離れる
  async function leaveRow(wrapper: VueWrapper): Promise<void> {
    entrance(wrapper, '新聞図書費のKANAを変更').element.focus()
    await flushPromises()
  }

  async function chooseFormLineOnly(wrapper: VueWrapper): Promise<void> {
    await click(categoryButton(wrapper, CATEGORY))
    formLineOf(wrapper).focus()
    await chooseOption(byLabel(wrapper, `${CATEGORY}の新しい勘定科目の確定申告の欄`), '⑰ 消耗品費')
  }

  it('確定申告の欄を選んでも、次の空の行は出さない（次の行は、名前を入れたときに出す）', async () => {
    const { wrapper } = await mountAccountsPage()
    await chooseFormLineOnly(wrapper)

    expect(hasLabel(wrapper, `${CATEGORY}の次の勘定科目の名前`)).toBe(false)
  })

  it('確定申告の欄だけを選んで行を離れると、選んだ値を残し、名前の欄に「名前を入れてください」を出して、勘定科目を足さない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await chooseFormLineOnly(wrapper)
    const year = store.year.value
    const chosen = formLineOf(wrapper).value
    expect(chosen).not.toBe('blank')

    await leaveRow(wrapper)

    expect(formLineOf(wrapper).value).toBe(chosen)
    expect(alerts(wrapper)).toEqual(['名前を入れてください'])
    expect(nameOf(wrapper).attributes('aria-invalid')).toBe('true')
    expect(nameOf(wrapper).classes()).toContain('has-error')
    expect(store.year.value).toBe(year)
  })

  it('確定申告の欄だけを選んで tab を押すと、選んだ値を残し、名前の欄に「名前を入れてください」を出して名前の欄へ戻り、勘定科目を足さない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await chooseFormLineOnly(wrapper)
    const year = store.year.value
    const chosen = formLineOf(wrapper).value
    expect(chosen).not.toBe('blank')

    press(formLineOf(wrapper), 'Tab')
    await flushPromises()

    expect(formLineOf(wrapper).value).toBe(chosen)
    expect(alerts(wrapper)).toEqual(['名前を入れてください'])
    expect(document.activeElement).toBe(nameOf(wrapper).element)
    expect(store.year.value).toBe(year)
  })

  it('名前を入れて離れると、選んだ確定申告の欄で勘定科目を足す', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await chooseFormLineOnly(wrapper)
    await leaveRow(wrapper)
    expect(alerts(wrapper)).toEqual(['名前を入れてください'])

    await focusField(nameOf(wrapper).element)
    await nameOf(wrapper).setValue('撮影費')
    expect(alerts(wrapper)).toEqual([])
    await leaveRow(wrapper)

    expect(yearAccount(store, '撮影費')).toMatchObject({ category: 'sga', formLine: 'supplies' })
  })

  it('確定申告の欄を初めの値のままにして空の行を離れたときは、今のまま何も足さず、理由も出さない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await click(categoryButton(wrapper, CATEGORY))
    const year = store.year.value
    formLineOf(wrapper).focus()

    await leaveRow(wrapper)

    expect(formLineOf(wrapper).value).toBe('blank')
    expect(alerts(wrapper)).toEqual([])
    expect(store.year.value).toBe(year)
  })
})

// Issue 旧#72 の2。名前の左の矢印はボタンで、押すたびに補助科目を開け閉めする。矢印を押したときは、名前を入力欄にしない。
// KANA・開始残高・確定申告の欄を押したときも、名前と同じように補助科目を開く。
describe('補助科目の開け閉め', () => {
  // 補助科目を開いている勘定科目にだけ出る、補助科目の追加の行があるか
  function hasSubAccountRows(wrapper: VueWrapper, name: string): boolean {
    return hasLabel(wrapper, `${name}の新しい補助科目の名前`)
  }

  // 本物のマウスで押したときに届くイベントを、順に送る（押した所へフォーカスも移す）
  async function pressWithMouse(target: HTMLElement): Promise<void> {
    target.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    target.focus()
    target.dispatchEvent(new Event('pointerup', { bubbles: true }))
    target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }))
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await flushPromises()
  }

  it('開いている勘定科目の矢印を押すと、補助科目が閉じ、名前は入力欄にならない', async () => {
    const { wrapper } = await mountAccountsPage()
    await selectRow(wrapper, '普通預金')
    expect(isExpanded(wrapper, '普通預金')).toBe(true)
    expect(hasSubAccountRows(wrapper, '普通預金')).toBe(true)

    await click(toggleButton(wrapper, '普通預金'))

    expect(isExpanded(wrapper, '普通預金')).toBe(false)
    expect(hasSubAccountRows(wrapper, '普通預金')).toBe(false)
    expect(hasLabel(wrapper, '普通預金の名前')).toBe(false)
  })

  it('閉じている勘定科目にも矢印のボタンがあり、押すと補助科目が開き、名前は入力欄にならない。もう一度押すと閉じる', async () => {
    const { wrapper } = await mountAccountsPage()
    expect(isExpanded(wrapper, '普通預金')).toBe(false)
    const toggle = toggleButton(wrapper, '普通預金')
    // アイコンのボタンに文字を付けない
    expect(textOf(toggle)).toBe('')

    await click(toggle)

    expect(isExpanded(wrapper, '普通預金')).toBe(true)
    expect(hasSubAccountRows(wrapper, '普通預金')).toBe(true)
    expect(hasLabel(wrapper, '普通預金の名前')).toBe(false)

    await click(toggleButton(wrapper, '普通預金'))

    expect(isExpanded(wrapper, '普通預金')).toBe(false)
    expect(hasSubAccountRows(wrapper, '普通預金')).toBe(false)
  })

  it('ほかの勘定科目を開いている間に、閉じている勘定科目の矢印を押すと、押した勘定科目だけが開く', async () => {
    const { wrapper } = await mountAccountsPage()
    await selectRow(wrapper, '定期預金')

    await click(toggleButton(wrapper, '普通預金'))

    expect(isExpanded(wrapper, '普通預金')).toBe(true)
    expect(isExpanded(wrapper, '定期預金')).toBe(false)
    expect(hasSubAccountRows(wrapper, '定期預金')).toBe(false)
  })

  it.each([
    ['KANA', COLUMN.kana, '普通預金のKANA'],
    ['開始残高', COLUMN.opening, '普通預金の開始残高'],
  ] as const)('閉じている勘定科目の%sを押すと、その欄が入力欄になり、補助科目が開く', async (_name, column, label) => {
    const { wrapper } = await mountAccountsPage()
    expect(hasSubAccountRows(wrapper, '普通預金')).toBe(false)

    await click(cellOf(wrapper, '普通預金', column))

    expect(hasLabel(wrapper, label)).toBe(true)
    expect(isExpanded(wrapper, '普通預金')).toBe(true)
    expect(hasSubAccountRows(wrapper, '普通預金')).toBe(true)
  })

  it('閉じている勘定科目の確定申告の欄を押すと、補助科目が開く', async () => {
    const { wrapper } = await mountAccountsPage()
    await click(categoryButton(wrapper, '販売費及び一般管理費'))
    expect(hasSubAccountRows(wrapper, '消耗品費')).toBe(false)

    await pressWithMouse(byLabel(wrapper, '消耗品費の確定申告の欄').element as HTMLElement)

    expect(isExpanded(wrapper, '消耗品費')).toBe(true)
    expect(hasSubAccountRows(wrapper, '消耗品費')).toBe(true)
  })

  it.each([
    ['同じ勘定科目', '普通預金', false],
    ['別の勘定科目', '定期預金', true],
  ] as const)('補助科目の追加の行に名前を入れて、%sの矢印を押すと、開いていた勘定科目に補助科目が足される', async (_label, pressed, isPressedExpanded) => {
    const { wrapper, store } = await mountAccountsPage()
    await selectRow(wrapper, '普通預金')
    await byLabel(wrapper, '普通預金の新しい補助科目の名前').setValue('A銀行')
    await byLabel(wrapper, '普通預金の新しい補助科目のKANA').setValue('AGINKOU')

    await click(toggleButton(wrapper, pressed))

    expect(yearAccount(store, '普通預金').subAccounts).toMatchObject([{ name: 'A銀行', kana: 'AGINKOU' }])
    expect(yearAccount(store, '定期預金').subAccounts).toEqual([])
    expect(isExpanded(wrapper, '普通預金')).toBe(false)
    expect(isExpanded(wrapper, pressed)).toBe(isPressedExpanded)
    expect(alerts(wrapper)).toEqual([])
  })

  it('補助科目の追加の行に、断られる名前を入れて矢印を押すと、足さず、開いたまま、入れた値と理由が残る', async () => {
    const { wrapper, store } = await mountAccountsPage()
    store.changeAccounts({ type: 'addSubAccount', accountId: yearAccount(store, '普通預金').id, name: 'A銀行', kana: 'AGINKOU', opening: 0 })
    await flushPromises()
    await selectRow(wrapper, '普通預金')
    const year = store.year.value
    await byLabel(wrapper, '普通預金の新しい補助科目の名前').setValue('A銀行')

    await click(toggleButton(wrapper, '定期預金'))

    expect(store.year.value).toBe(year)
    expect(isExpanded(wrapper, '普通預金')).toBe(true)
    expect(isExpanded(wrapper, '定期預金')).toBe(false)
    expect(inputByLabel(wrapper, '普通預金の新しい補助科目の名前').element.value).toBe('A銀行')
    expect(alerts(wrapper)).toEqual(['同じ名前の補助科目があります'])
  })

  // 確定申告の欄は、押した時点（mousedown）で行を選ぶ。追加の行は、足す先が替わる前に、開いていた勘定科目へ足す
  it('補助科目の追加の行に名前を入れて、別の勘定科目の確定申告の欄を押すと、開いていた勘定科目に補助科目が足され、押した勘定科目が開く', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await click(categoryButton(wrapper, '販売費及び一般管理費'))
    await selectRow(wrapper, '消耗品費')
    const name = inputByLabel(wrapper, '消耗品費の新しい補助科目の名前')
    await focusField(name.element)
    await name.setValue('架空の文具店')

    await pressWithMouse(byLabel(wrapper, '新聞図書費の確定申告の欄').element as HTMLElement)

    expect(yearAccount(store, '消耗品費').subAccounts).toMatchObject([{ name: '架空の文具店' }])
    expect(yearAccount(store, '新聞図書費').subAccounts).toEqual([])
    expect(isExpanded(wrapper, '消耗品費')).toBe(false)
    expect(isExpanded(wrapper, '新聞図書費')).toBe(true)
    expect(alerts(wrapper)).toEqual([])
  })

  it('補助科目の追加の行に、断られる名前を入れて、別の勘定科目の確定申告の欄を押すと、足さず、開いたまま、入れた値と理由が残る', async () => {
    const { wrapper, store } = await mountAccountsPage()
    store.changeAccounts({ type: 'addSubAccount', accountId: yearAccount(store, '消耗品費').id, name: '架空の文具店', kana: '', opening: 0 })
    await flushPromises()
    await click(categoryButton(wrapper, '販売費及び一般管理費'))
    await selectRow(wrapper, '消耗品費')
    const year = store.year.value
    const name = inputByLabel(wrapper, '消耗品費の新しい補助科目の名前')
    await focusField(name.element)
    await name.setValue('架空の文具店')

    await pressWithMouse(byLabel(wrapper, '新聞図書費の確定申告の欄').element as HTMLElement)

    expect(store.year.value).toBe(year)
    expect(isExpanded(wrapper, '消耗品費')).toBe(true)
    expect(isExpanded(wrapper, '新聞図書費')).toBe(false)
    expect(inputByLabel(wrapper, '消耗品費の新しい補助科目の名前').element.value).toBe('架空の文具店')
    expect(alerts(wrapper)).toEqual(['同じ名前の補助科目があります'])
  })

  it.each(['KANA', '開始残高', '名前'])('補助科目の追加の行に、断られる名前を入れて、別の勘定科目の%sを押しても、開いたまま、入れた値と理由が残る', async (field) => {
    const { wrapper, store } = await mountAccountsPage()
    store.changeAccounts({ type: 'addSubAccount', accountId: yearAccount(store, '普通預金').id, name: 'A銀行', kana: 'AGINKOU', opening: 0 })
    await flushPromises()
    await selectRow(wrapper, '普通預金')
    await byLabel(wrapper, '普通預金の新しい補助科目の名前').setValue('A銀行')

    await click(byLabel(wrapper, `定期預金の${field}を変更`))

    expect(isExpanded(wrapper, '普通預金')).toBe(true)
    expect(inputByLabel(wrapper, '普通預金の新しい補助科目の名前').element.value).toBe('A銀行')
    expect(alerts(wrapper)).toEqual(['同じ名前の補助科目があります'])
  })

  it('補助科目の追加の行が空なら、別の勘定科目の確定申告の欄を押しても何も足さず、押した勘定科目が開く', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await click(categoryButton(wrapper, '販売費及び一般管理費'))
    await selectRow(wrapper, '消耗品費')
    const year = store.year.value
    await focusField(inputByLabel(wrapper, '消耗品費の新しい補助科目の名前').element)

    await pressWithMouse(byLabel(wrapper, '新聞図書費の確定申告の欄').element as HTMLElement)

    expect(store.year.value).toBe(year)
    expect(isExpanded(wrapper, '新聞図書費')).toBe(true)
    expect(alerts(wrapper)).toEqual([])
  })

  it('補助科目の追加の行が空なら、矢印を押しても何も足さずに閉じる', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await selectRow(wrapper, '普通預金')
    const year = store.year.value

    await click(toggleButton(wrapper, '普通預金'))

    expect(store.year.value).toBe(year)
    expect(isExpanded(wrapper, '普通預金')).toBe(false)
    expect(alerts(wrapper)).toEqual([])
  })

  it('補助科目の名前を打っている途中で親の勘定科目の矢印を押しても、名前の変更は帳簿に入らない（確認の窓で「変更」を選んでいないため）。開き直すと、入れた文字のまま出る', async () => {
    const { wrapper, store } = await mountAccountsPage()
    store.changeAccounts({ type: 'addSubAccount', accountId: yearAccount(store, '普通預金').id, name: 'A銀行', kana: 'AGINKOU', opening: 0 })
    await flushPromises()
    await selectRow(wrapper, '普通預金')
    const year = store.year.value
    await typeInto(wrapper, 'A銀行', COLUMN.name, '普通預金の補助科目A銀行の名前', '架空の銀行')

    await click(toggleButton(wrapper, '普通預金'))

    expect(openNoticeDialog()).toBeNull()
    expect(store.year.value).toBe(year)
    expect(isExpanded(wrapper, '普通預金')).toBe(false)

    await click(toggleButton(wrapper, '普通預金'))

    expect(inputByLabel(wrapper, '普通預金の補助科目A銀行の名前').element.value).toBe('架空の銀行')
    expect(store.year.value).toBe(year)
  })

  // 名前を変えて欄を離れるので、変更の確認の窓（Issue 旧#72 の14）が出る。「変更」で名前が入る
  it('名前を打っている途中でその行の矢印を押すと、打った名前が入り、補助科目が閉じる', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const id = yearAccount(store, '定期積立').id
    await selectRow(wrapper, '定期積立')
    const toggle = toggleButton(wrapper, '定期積立')
    await typeInto(wrapper, '定期積立', COLUMN.name, '定期積立の名前', '架空の積立')

    await click(toggle)
    await confirmChange()

    expect(yearAccount(store, '架空の積立').id).toBe(id)
    expect(hasLabel(wrapper, '定期積立の名前')).toBe(false)
    expect(isExpanded(wrapper, '架空の積立')).toBe(false)
    expect(hasSubAccountRows(wrapper, '架空の積立')).toBe(false)
  })
})

// Issue 旧#72 の14。入っている名前・KANA を別の文字に変えて確定するとき（return・欄を離れたとき）に、確認の窓を出す。
// 窓を出してから答えるまでを、同じ画面の上で続けて確かめる。
describe('名前・KANA を変えるときの確認の窓', () => {
  // 窓の説明（見出しとボタンを除いた文）に、その文があるか
  function hasDescription(dialog: HTMLElement, description: string): boolean {
    return compact(dialog.textContent ?? '').includes(compact(description))
  }

  // 欄に出ている値（入力欄を開いていればその文字、閉じていれば欄の文字）
  function shownValue(cell: DOMWrapper<Element>): string {
    const input = cell.find('input')
    return input.exists() ? (input.element as HTMLInputElement).value : textOf(cell)
  }

  // KANA が空の補助科目「架空の口座」を普通預金に足し、普通預金の行を選ぶ
  async function withSubAccountWithoutKana(wrapper: VueWrapper, store: LedgerStore): Promise<void> {
    expect(store.changeAccounts({ type: 'addSubAccount', accountId: yearAccount(store, '普通預金').id, name: '架空の口座', kana: '', opening: 0 })).toEqual({ ok: true })
    await flushPromises()
    await selectRow(wrapper, '普通預金')
  }

  it('KANA を変えて return を押すと、「KANAを変更しますか？」の窓が出る。説明は元と新しい KANA、ボタンは「やめる」「変更」で、初めは「変更」を選んでいる。答えるまで帳簿は変わらない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const year = store.year.value
    expect(yearAccount(store, '普通預金').kana).toBe('FUTSUUYOKIN')

    await pressEnter(await typeInto(wrapper, '普通預金', COLUMN.kana, '普通預金のKANA', 'FUTSUYOKIN'))

    const dialog = requireChangeDialog()
    expect(dialog.getAttribute('role')).toBe('alertdialog')
    expect(dialogTitle(dialog)).toBe('KANAを変更しますか？')
    expect(hasDescription(dialog, '普通預金のKANAを「FUTSUUYOKIN」から「FUTSUYOKIN」に変更します。')).toBe(true)
    expect(dialogButtonNames(dialog)).toEqual(['やめる', '変更'])
    expect(focusedButtonName()).toBe('変更')
    expect(store.year.value).toBe(year)
  })

  it('窓の「やめる」で、元の KANA に戻り、帳簿は変わらない。もう一度変えて「変更」を押すと新しい KANA になり、command + Z の1回で元に戻る', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const year = store.year.value

    await pressEnter(await typeInto(wrapper, '普通預金', COLUMN.kana, '普通預金のKANA', 'FUTSUYOKIN'))
    await cancelChange()

    expect(openNoticeDialog()).toBeNull()
    expect(store.year.value).toBe(year)
    expect(shownValue(cellOf(wrapper, '普通預金', COLUMN.kana))).toBe('FUTSUUYOKIN')
    expect(alerts(wrapper)).toEqual([])

    await pressEnter(await typeInto(wrapper, '普通預金', COLUMN.kana, '普通預金のKANA', 'FUTSUYOKIN'))
    await confirmChange()

    expect(openNoticeDialog()).toBeNull()
    expect(yearAccount(store, '普通預金').kana).toBe('FUTSUYOKIN')
    expect(shownValue(cellOf(wrapper, '普通預金', COLUMN.kana))).toBe('FUTSUYOKIN')

    await pressUndo()

    expect(openNoticeDialog()).toBeNull()
    expect(yearAccount(store, '普通預金').kana).toBe('FUTSUUYOKIN')
    // 保存の回数（revision・savedAt）は進むので、勘定科目の中身で比べる
    expect(store.year.value?.accounts).toEqual(year?.accounts)
  })

  it('名前を変えて return を押すと、「名前を変更しますか？」の窓が出る。説明は元と新しい名前。「やめる」で元の名前に戻る', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await click(categoryButton(wrapper, '販売費及び一般管理費'))
    const year = store.year.value

    await pressEnter(await typeInto(wrapper, '消耗品費', COLUMN.name, '消耗品費の名前', '消耗品'))

    const dialog = requireChangeDialog()
    expect(dialogTitle(dialog)).toBe('名前を変更しますか？')
    expect(hasDescription(dialog, '「消耗品費」を「消耗品」に変更します。')).toBe(true)
    expect(dialogButtonNames(dialog)).toEqual(['やめる', '変更'])
    expect(focusedButtonName()).toBe('変更')
    expect(store.year.value).toBe(year)

    await cancelChange()

    expect(openNoticeDialog()).toBeNull()
    expect(store.year.value).toBe(year)
    expect(shownValue(cellOf(wrapper, '消耗品費', COLUMN.name))).toBe('消耗品費')
  })

  it('名前を変えて欄を離れたときも、窓が出る。「変更」で名前が変わり、command + Z の1回で元に戻る', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const year = store.year.value
    const id = yearAccount(store, '定期積立').id

    const input = await typeInto(wrapper, '定期積立', COLUMN.name, '定期積立の名前', '架空の積立')
    input.element.blur()
    await flushPromises()

    expect(dialogTitle(requireChangeDialog())).toBe('名前を変更しますか？')
    expect(store.year.value).toBe(year)

    await confirmChange()

    expect(yearAccount(store, '架空の積立').id).toBe(id)

    await pressUndo()

    expect(yearAccount(store, '定期積立').id).toBe(id)
    // 名前の変更は訂正・削除の履歴に残り、取り消しも、元の名前へ戻す訂正として残る
    expect(store.year.value?.history.map((entry) => [entry.before, entry.after])).toEqual([
      [{ name: '定期積立' }, { name: '架空の積立' }],
      [{ name: '架空の積立' }, { name: '定期積立' }],
    ])
    expect(store.year.value?.accounts).toEqual(year?.accounts)
  })

  it.each([
    ['名前', COLUMN.name, '普通預金の名前', '普通預金'],
    ['KANA', COLUMN.kana, '普通預金のKANA', 'FUTSUUYOKIN'],
  ] as const)('%sを変えずに return を押したときは、窓を出さない', async (_name, column, label, value) => {
    const { wrapper, store } = await mountAccountsPage()
    const year = store.year.value
    await click(cellOf(wrapper, '普通預金', column))
    const input = inputByLabel(wrapper, label)
    expect(input.element.value).toBe(value)

    await pressEnter(input)

    expect(openNoticeDialog()).toBeNull()
    expect(store.year.value).toBe(year)
  })

  it('空の KANA に初めて入れたときは、窓を出さずに、そのまま入る', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await withSubAccountWithoutKana(wrapper, store)

    await pressEnter(await typeInto(wrapper, '架空の口座', COLUMN.kana, '普通預金の補助科目架空の口座のKANA', 'KAKUU'))

    expect(openNoticeDialog()).toBeNull()
    expect(yearAccount(store, '普通預金').subAccounts).toMatchObject([{ name: '架空の口座', kana: 'KAKUU' }])
  })

  it.each([
    ['KANA に使えない文字', '普通預金', COLUMN.kana, '普通預金のKANA', 'te-suto', 'KANAは半角の英字と数字で入れてください'],
    ['同じ名前の勘定科目がある名前', '普通預金', COLUMN.name, '普通預金の名前', '現金', '同じ名前の勘定科目があります'],
  ] as const)('%sで断るときは、窓を出さずに、欄の下に理由を出す', async (_label, name, column, label, text, message) => {
    const { wrapper, store } = await mountAccountsPage()
    const year = store.year.value

    await pressEnter(await typeInto(wrapper, name, column, label, text))

    expect(openNoticeDialog()).toBeNull()
    expect(alerts(wrapper)).toEqual([message])
    expect(inputByLabel(wrapper, label).element.value).toBe(text)
    expect(store.year.value).toBe(year)
  })

  it('KANA を消して空にするときは、説明が「「FUTSUUYOKIN」を消します。」になる。「変更」で KANA が空になる', async () => {
    const { wrapper, store } = await mountAccountsPage()

    await pressEnter(await typeInto(wrapper, '普通預金', COLUMN.kana, '普通預金のKANA', ''))

    const dialog = requireChangeDialog()
    expect(dialogTitle(dialog)).toBe('KANAを変更しますか？')
    expect(hasDescription(dialog, '「FUTSUUYOKIN」を消します。')).toBe(true)
    expect(hasDescription(dialog, 'に変更します。')).toBe(false)
    expect(dialogButtonNames(dialog)).toEqual(['やめる', '変更'])

    await confirmChange()

    expect(yearAccount(store, '普通預金').kana).toBe('')
  })

  it('補助科目の名前・KANA でも、同じ窓が出る。「やめる」で元の文字に戻る', async () => {
    const { wrapper, store } = await mountAccountsPage()
    store.changeAccounts({ type: 'addSubAccount', accountId: yearAccount(store, '普通預金').id, name: 'A銀行', kana: 'AGINKOU', opening: 0 })
    await flushPromises()
    await selectRow(wrapper, '普通預金')
    const year = store.year.value

    await pressEnter(await typeInto(wrapper, 'A銀行', COLUMN.name, '普通預金の補助科目A銀行の名前', '架空の銀行'))

    const nameDialog = requireChangeDialog()
    expect(dialogTitle(nameDialog)).toBe('名前を変更しますか？')
    expect(hasDescription(nameDialog, '「A銀行」を「架空の銀行」に変更します。')).toBe(true)
    await cancelChange()
    expect(store.year.value).toBe(year)
    expect(shownValue(cellOf(wrapper, 'A銀行', COLUMN.name))).toBe('A銀行')

    await pressEnter(await typeInto(wrapper, 'A銀行', COLUMN.kana, '普通預金の補助科目A銀行のKANA', 'KAKUU'))

    const kanaDialog = requireChangeDialog()
    expect(dialogTitle(kanaDialog)).toBe('KANAを変更しますか？')
    expect(hasDescription(kanaDialog, 'のKANAを「AGINKOU」から「KAKUU」に変更します。')).toBe(true)
    await cancelChange()
    expect(store.year.value).toBe(year)
    expect(shownValue(cellOf(wrapper, 'A銀行', COLUMN.kana))).toBe('AGINKOU')
  })

  // 窓を出したまま、答えを待てない確定（ウインドウを閉じる・アプリを終える・ほかの画面へ移る）が来ても、窓に出した変更は帳簿に入らない
  it.each([
    ['ウインドウを閉じる要求', 'requestClose'],
    ['アプリを終える要求', 'requestTerminate'],
  ] as const)('窓を出したまま%sが来ても、帳簿は変わらない。窓は出たままで、「変更」を押すと入る', async (_label, request) => {
    const exits = createExitRequests()
    const storage = exits.wrap(await storageWithLedgers([{ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR }]))
    const { wrapper, store, session } = await mountApp(storage, NOW)
    await session.openBook(FOLDER)
    await flushPromises()
    await click(clickableByName(wrapper.get('nav'), '勘定科目・補助科目'))
    const year = store.year.value
    await pressEnter(await typeInto(wrapper, '普通預金', COLUMN.name, '普通預金の名前', '架空の預金'))
    requireChangeDialog()

    await exits[request]()
    await flushPromises()

    expect(store.year.value).toBe(year)
    expect(dialogTitle(requireChangeDialog())).toBe('名前を変更しますか？')

    await confirmChange()

    expect(yearAccount(store, '架空の預金').id).toBe(year?.accounts.find((account) => account.name === '普通預金')?.id)
  })

  it('窓を出したままほかの画面へ移っても、帳簿は変わらない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const year = store.year.value
    await pressEnter(await typeInto(wrapper, '普通預金', COLUMN.kana, '普通預金のKANA', 'FUTSUYOKIN'))
    requireChangeDialog()

    await click(clickableByName(wrapper.get('nav'), '出納帳'))

    expect(store.year.value).toBe(year)
    expect(openNoticeDialog()).toBeNull()
  })

  it('窓を出したまま区分を変えても、帳簿は変わらない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const year = store.year.value
    await pressEnter(await typeInto(wrapper, '普通預金', COLUMN.kana, '普通預金のKANA', 'FUTSUYOKIN'))
    requireChangeDialog()

    await click(categoryButton(wrapper, '販売費及び一般管理費'))

    expect(store.year.value).toBe(year)
  })

  it('新しく足すときの欄（勘定科目・補助科目の追加の行）では、窓を出さない', async () => {
    const { wrapper, store } = await mountAccountsPage()

    await byLabel(wrapper, '新しい勘定科目の名前').setValue('架空の預金')
    await byLabel(wrapper, '新しい勘定科目のKANA').setValue('KAKUU')
    await addNewAccount(wrapper)

    expect(openNoticeDialog()).toBeNull()
    expect(yearAccount(store, '架空の預金').kana).toBe('KAKUU')

    await selectRow(wrapper, '普通預金')
    await byLabel(wrapper, '普通預金の新しい補助科目の名前').setValue('A銀行')
    await byLabel(wrapper, '普通預金の新しい補助科目のKANA').setValue('AGINKOU')
    await pressEnter(byLabel(wrapper, '普通預金の新しい補助科目の名前'))

    expect(openNoticeDialog()).toBeNull()
    expect(yearAccount(store, '普通預金').subAccounts).toMatchObject([{ name: 'A銀行', kana: 'AGINKOU' }])
  })
})

// Issue 旧#72 の16。追加の行（勘定科目・補助科目）の欄を離れたときに、その欄だけを調べて、間違いがあれば赤い枠と理由を出す。
// カーソルは次の欄へ進み、勘定科目・補助科目は足さない（足すのは、行を離れたとき・return・最後の欄の tab）。
describe('追加の行の欄を離れたとき', () => {
  const INVALID_KANA = 'KANAは半角の英字と数字で入れてください'

  // 欄に文字を入れ、同じ行の別の欄へ移る（tab で次の欄へ進んだとき・別の欄を押したときと同じ）
  async function typeAndMove(wrapper: VueWrapper, label: string, text: string, nextLabel: string): Promise<void> {
    const field = inputByLabel(wrapper, label)
    await focusField(field.element)
    await field.setValue(text)
    press(field.element, 'Tab')
    await focusField(inputByLabel(wrapper, nextLabel).element)
  }

  function hasErrorFrame(wrapper: VueWrapper, label: string): boolean {
    const field = byLabel(wrapper, label)
    return field.classes().includes('has-error') && field.attributes('aria-invalid') === 'true'
  }

  // 赤い枠の欄（読み上げ名）
  function errorFields(wrapper: VueWrapper, labels: readonly string[]): string[] {
    return labels.filter((label) => byLabel(wrapper, label).classes().includes('has-error') || byLabel(wrapper, label).attributes('aria-invalid') === 'true')
  }

  describe.each([
    ['勘定科目', '新しい勘定科目', async () => {}],
    ['補助科目', '普通預金の新しい補助科目', (wrapper: VueWrapper) => selectRow(wrapper, '普通預金')],
  ] as const)('%sの追加の行', (_kind, prefix, open) => {
    const NAME = `${prefix}の名前`
    const KANA = `${prefix}のKANA`
    const OPENING = `${prefix}の開始残高`
    const FIELDS = [NAME, KANA, OPENING]

    it('KANA に「te-suto」と入れて次の欄へ進むと、カーソルは次の欄にあり、KANA の欄が赤い枠になって理由が出る。足さない。「TESUTO」に修正して進むと、赤い枠と理由が消える', async () => {
      const { wrapper, store } = await mountAccountsPage()
      await open(wrapper)
      const year = store.year.value

      await typeAndMove(wrapper, KANA, 'te-suto', OPENING)

      expect(document.activeElement).toBe(byLabel(wrapper, OPENING).element)
      expect(hasErrorFrame(wrapper, KANA)).toBe(true)
      expect(errorFields(wrapper, FIELDS)).toEqual([KANA])
      expect(alerts(wrapper)).toEqual([INVALID_KANA])
      expect(inputByLabel(wrapper, KANA).element.value).toBe('te-suto')
      expect(store.year.value).toBe(year)

      await typeAndMove(wrapper, KANA, 'TESUTO', OPENING)

      expect(errorFields(wrapper, FIELDS)).toEqual([])
      expect(alerts(wrapper)).toEqual([])
      expect(store.year.value).toBe(year)
    })

    // 開始残高は最後の欄で、tab を押すと足す動きになるので、同じ行の別の欄を押して離れる
    it('開始残高に数字でない文字を入れて同じ行の別の欄を押すと、開始残高の欄が赤い枠になって理由が出る。足さない', async () => {
      const { wrapper, store } = await mountAccountsPage()
      await open(wrapper)
      const year = store.year.value
      const opening = inputByLabel(wrapper, OPENING)
      await focusField(opening.element)
      await opening.setValue('abc')

      await focusField(inputByLabel(wrapper, KANA).element)

      expect(document.activeElement).toBe(byLabel(wrapper, KANA).element)

      expect(errorFields(wrapper, FIELDS)).toEqual([OPENING])
      expect(alerts(wrapper)).toEqual(['開始残高は数字で入れてください'])
      expect(store.year.value).toBe(year)
    })

    it('空の欄を離れても、何も出ない。名前が空のまま KANA を入れて次の欄へ進んでも、「名前を入れてください」は出ない', async () => {
      const { wrapper, store } = await mountAccountsPage()
      await open(wrapper)
      const year = store.year.value

      await typeAndMove(wrapper, NAME, '', KANA)
      expect(errorFields(wrapper, FIELDS)).toEqual([])
      expect(alerts(wrapper)).toEqual([])

      await typeAndMove(wrapper, KANA, 'TESUTO', OPENING)
      expect(errorFields(wrapper, FIELDS)).toEqual([])
      expect(alerts(wrapper)).toEqual([])
      expect(store.year.value).toBe(year)
    })
  })

  describe.each([
    ['勘定科目', '新しい勘定科目', async () => {}],
    ['補助科目', '普通預金の新しい補助科目', (wrapper: VueWrapper) => selectRow(wrapper, '普通預金')],
  ] as const)('%sの追加の行を離れたとき', (_kind, prefix, open) => {
    const NAME = `${prefix}の名前`
    const KANA = `${prefix}のKANA`
    const FIELDS = [NAME, KANA, `${prefix}の開始残高`]

    it('名前が空のまま KANA に「te-suto」と入れて行の外へ移ると、KANA の欄の理由と、名前の不足の理由の両方が出る。足さない', async () => {
      const { wrapper, store } = await mountAccountsPage()
      await open(wrapper)
      const year = store.year.value
      const kana = inputByLabel(wrapper, KANA)
      await focusField(kana.element)
      await kana.setValue('te-suto')

      ;(clickableByName(wrapper.get('nav'), '出納帳').element as HTMLElement).focus()
      await flushPromises()

      expect(errorFields(wrapper, FIELDS)).toEqual([NAME, KANA])
      expect(alerts(wrapper)).toEqual(['名前を入れてください', INVALID_KANA])
      expect(inputByLabel(wrapper, KANA).element.value).toBe('te-suto')
      expect(store.year.value).toBe(year)
    })
  })

  it.each([
    ['今ある勘定科目と同じ名前', '現金', '同じ名前の勘定科目があります'],
    ['先頭が式の記号の名前', '=架空の預金', '名前の先頭に「=」は使えません'],
    ['31文字の名前', 'あ'.repeat(31), '名前は30文字まで入れられます'],
  ])('勘定科目の追加の行で、%sを入れて次の欄へ進むと、名前の欄が赤い枠になって理由が出る。足さない', async (_label, name, message) => {
    const { wrapper, store } = await mountAccountsPage()
    const year = store.year.value

    await typeAndMove(wrapper, '新しい勘定科目の名前', name, '新しい勘定科目のKANA')

    expect(document.activeElement).toBe(byLabel(wrapper, '新しい勘定科目のKANA').element)
    expect(hasErrorFrame(wrapper, '新しい勘定科目の名前')).toBe(true)
    expect(alerts(wrapper)).toEqual([message])
    expect(store.year.value).toBe(year)
  })

  it('補助科目の追加の行で、同じ勘定科目の補助科目と同じ名前を入れて次の欄へ進むと、名前の欄が赤い枠になって理由が出る。足さない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    store.changeAccounts({ type: 'addSubAccount', accountId: yearAccount(store, '普通預金').id, name: 'A銀行', kana: 'AGINKOU', opening: 0 })
    await flushPromises()
    await selectRow(wrapper, '普通預金')

    await typeAndMove(wrapper, '普通預金の新しい補助科目の名前', 'A銀行', '普通預金の新しい補助科目のKANA')

    expect(document.activeElement).toBe(byLabel(wrapper, '普通預金の新しい補助科目のKANA').element)
    expect(hasErrorFrame(wrapper, '普通預金の新しい補助科目の名前')).toBe(true)
    expect(alerts(wrapper)).toEqual(['同じ名前の補助科目があります'])
    expect(yearAccount(store, '普通預金').subAccounts).toHaveLength(1)
  })

  it('間違いの無い欄を進んでも、行を離れるまでは足さず、離れたときに足す', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const year = store.year.value

    await typeAndMove(wrapper, '新しい勘定科目の名前', '架空の預金', '新しい勘定科目のKANA')
    await typeAndMove(wrapper, '新しい勘定科目のKANA', 'KAKUU', '新しい勘定科目の開始残高')

    expect(alerts(wrapper)).toEqual([])
    expect(store.year.value).toBe(year)

    entrance(wrapper, '普通預金のKANAを変更').element.focus()
    await flushPromises()

    expect(yearAccount(store, '架空の預金').kana).toBe('KAKUU')
  })
})

// Issue 旧#64「収入の3つの欄」。確定申告の欄に「家事消費」「その他の収入」を足す。
// 候補の番号と名前は、その年度の申告の種類に合わせる（青色申告は青色申告決算書、白色申告は収支内訳書（一般用））。
describe('確定申告の欄の「家事消費」「その他の収入」', () => {
  async function mountWithFiling(filing: 'blue' | 'white') {
    const storage = await storageWithLedgers([{ name: OFFICE_NAME, filing, year: TEST_YEAR }])
    const mounted = await mountApp(storage, NOW)
    await mounted.session.openBook(FOLDER)
    await flushPromises()
    await click(clickableByName(mounted.wrapper.get('nav'), '勘定科目・補助科目'))
    return { storage, ...mounted }
  }

  it('青色申告の年度では、売上の直後に「① 家事消費」「① その他の収入」が出て、選ぶと欄が変わる', async () => {
    const { wrapper, store } = await mountWithFiling('blue')
    await click(categoryButton(wrapper, '売上関係'))

    const options = optionTexts(byLabel(wrapper, '売上値引の確定申告の欄'))
    expect(options.slice(0, 3)).toEqual(['① 売上（収入）金額（雑収入を含む）', '① 家事消費', '① その他の収入'].map(compact))
    expect(optionTexts(byLabel(wrapper, '売上関係の新しい勘定科目の確定申告の欄'))).toContain(compact('① 家事消費'))

    await chooseOption(byLabel(wrapper, '売上値引の確定申告の欄'), '① その他の収入')
    expect(yearAccount(store, '売上値引').formLine).toBe('otherIncome')
    await chooseOption(byLabel(wrapper, '売上値引の確定申告の欄'), '① 家事消費')
    expect(yearAccount(store, '売上値引').formLine).toBe('homeConsumption')
  })

  it('白色申告の年度では、候補を収支内訳書の番号と名前で出す。青色申告決算書の番号は出さない', async () => {
    const { wrapper, store } = await mountWithFiling('white')
    await click(categoryButton(wrapper, '売上関係'))

    const options = optionTexts(byLabel(wrapper, '売上値引の確定申告の欄'))
    expect(options.slice(0, 3)).toEqual(['① 売上（収入）金額', '② 家事消費', '③ その他の収入'].map(compact))
    expect(options).toContain(compact('⑪ 給料賃金'))
    expect(options).toContain(compact('㋦ 消耗品費'))
    expect(options).toContain('専従者給与')
    expect(options).not.toContain(compact('① 売上（収入）金額（雑収入を含む）'))
    expect(options).not.toContain(compact('⑳ 給料賃金'))
    expect(optionTexts(byLabel(wrapper, '売上関係の新しい勘定科目の確定申告の欄'))).toContain(compact('② 家事消費'))

    await chooseOption(byLabel(wrapper, '売上値引の確定申告の欄'), '② 家事消費')
    expect(yearAccount(store, '売上値引').formLine).toBe('homeConsumption')
  })

  it('白色申告の年度では、販売費及び一般管理費の説明に、書く先の書類を「収支内訳書」と出す', async () => {
    const { wrapper } = await mountWithFiling('white')
    await click(categoryButton(wrapper, '販売費及び一般管理費'))

    expect(main(wrapper).text()).toContain('「確定申告の欄（任意）」は収支内訳書で金額を書く欄です。')
    expect(main(wrapper).text()).not.toContain('青色申告決算書')
  })

  it('営業外収益に足す勘定科目は、初めに「その他の収入」を選んでいる', async () => {
    const { wrapper } = await mountWithFiling('white')
    await click(categoryButton(wrapper, '営業外収益'))

    expect((byLabel(wrapper, '営業外収益の新しい勘定科目の確定申告の欄').element as HTMLSelectElement).value).toBe('otherIncome')
  })

  it('新しく作った帳簿の雑収入は「その他の収入」を選んでいる', async () => {
    const { wrapper, store } = await mountWithFiling('white')
    await click(categoryButton(wrapper, '営業外収益'))

    expect(yearAccount(store, '雑収入').formLine).toBe('otherIncome')
    expect((byLabel(wrapper, '雑収入の確定申告の欄').element as HTMLSelectElement).value).toBe('otherIncome')
  })

  it('前からある帳簿の雑収入（「売上（収入）金額」）は、開いて勘定科目の画面に出しても変わらず、帳簿の両方のファイルの中身も変わらない', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE_NAME, filing: 'white', year: TEST_YEAR }])
    await editYearFile(storage, FOLDER, TEST_YEAR, (file) => ({
      ...file,
      accounts: file.accounts.map((account) => (account.name === '雑収入' ? { ...account, formLine: 'sales' } : account)),
    }))
    const before = { office: await storage.readText(FOLDER, 'office.json'), year: await storage.readText(FOLDER, `${TEST_YEAR}.json`) }
    const { wrapper, store, session } = await mountApp(storage, NOW)
    await session.openBook(FOLDER)
    await flushPromises()
    await click(clickableByName(wrapper.get('nav'), '勘定科目・補助科目'))
    await click(categoryButton(wrapper, '営業外収益'))

    expect((byLabel(wrapper, '雑収入の確定申告の欄').element as HTMLSelectElement).value).toBe('sales')
    expect(yearAccount(store, '雑収入').formLine).toBe('sales')
    await store.flushSaves()
    expect(await storage.readText(FOLDER, 'office.json')).toBe(before.office)
    expect(await storage.readText(FOLDER, `${TEST_YEAR}.json`)).toBe(before.year)
  })
})

type ReorderPoint = { x: number; y: number }

// happy-dom は行の位置を計算しない。押す場所と放す場所を同じ仮の配置から求める。
function arrangeAccountRows(wrapper: VueWrapper) {
  const rows = main(wrapper).findAll('.rows .r:not(.h)').map(({ element }) => element)
  const height = 32
  const left = 240
  const width = 720
  const rectangles = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const index = rows.findIndex((row) => row.contains(this))
    const members = rows.filter((row) => this.contains(row))
    if (index >= 0) return new DOMRect(left, index * height, width, height)
    if (members.length > 0) return new DOMRect(left, rows.indexOf(members[0]) * height, width, members.length * height)
    if (categoryList(wrapper).element.contains(this)) return new DOMRect(0, 0, left, rows.length * height)
    return new DOMRect()
  })
  return {
    restore: () => rectangles.mockRestore(),
    center: (name: string): ReorderPoint => {
      const index = rows.indexOf(rowOf(wrapper, name).element)
      if (index === -1) throw new Error(`「${name}」が並べ替えの表にない`)
      return { x: left + 40, y: (index + 0.5) * height }
    },
  }
}

async function dragAccountRow(
  wrapper: VueWrapper,
  name: string,
  destination: { row: string } | { target: Element; point: ReorderPoint },
  cancelWithEscape = false,
) {
  const layout = arrangeAccountRows(wrapper)
  try {
    const source = cellOf(wrapper, name, COLUMN.name).element
    const target = 'row' in destination ? rowOf(wrapper, destination.row).element : destination.target
    const to = 'row' in destination ? layout.center(destination.row) : destination.point
    const sendPointer = (element: Element, type: string, { x, y }: ReorderPoint) => {
      element.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }))
    }
    sendPointer(source, 'pointerdown', layout.center(name))
    sendPointer(target, 'pointermove', to)
    await flushPromises()
    if (cancelWithEscape) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    sendPointer(target, 'pointerup', to)
    await flushPromises()
  } finally {
    layout.restore()
  }
}

function renderedOrder(wrapper: VueWrapper, names: string[]): string[] {
  const displayed = main(wrapper).findAll('.rows .r').map(({ element }) => compact(element.children[COLUMN.name]?.textContent ?? ''))
  return displayed.filter((name) => names.includes(name))
}

async function optionArrow(wrapper: VueWrapper, label: string, key: 'ArrowUp' | 'ArrowDown', isComposing: boolean) {
  const button = entrance(wrapper, label).element
  button.focus()
  expect(document.activeElement).toBe(button)
  button.dispatchEvent(new KeyboardEvent('keydown', { key, altKey: true, isComposing, bubbles: true, cancelable: true }))
  await flushPromises()
}

function printedNames(paper: Paper): string[] {
  return paper.groups.flat().flatMap((item) => {
    const cell = item.type === 'row' ? item.cells[0] : undefined
    return cell?.type === 'text' ? [cell.segments.map(({ text }) => text).join('')] : []
  })
}

describe('勘定科目・補助科目の並べ替え', () => {
  const accountNames = ['当座預金', '普通預金', '定期積立']

  it.each([
    ['当座預金', ['普通預金', '当座預金', '定期積立']],
    ['普通預金', accountNames],
  ] as const)('%sを普通預金の補助科目の上に落とすと、普通預金の行の上に落としたときと同じ順になる', async (source, expected) => {
    const { wrapper, store } = await mountAccountsPage()
    const parent = yearAccount(store, '普通預金')
    expect(store.changeAccounts({ type: 'addSubAccount', accountId: parent.id, name: 'A銀行', kana: '', opening: 0 })).toEqual({ ok: true })
    await selectRow(wrapper, parent.name)
    const before = store.year.value?.accounts
    expect(renderedOrder(wrapper, accountNames)).toEqual(accountNames)

    await dragAccountRow(wrapper, source, { row: 'A銀行' })

    expect(renderedOrder(wrapper, accountNames)).toEqual(expected)
    expect(store.year.value?.accounts.map(({ name }) => name).filter((name) => accountNames.includes(name))).toEqual(expected)
    if (source === parent.name) expect(store.year.value?.accounts).toEqual(before)
  })

  it('追加した科目を通信費の直後へドラッグでき、区分外・左右の範囲外・Escape では動かない', async () => {
    const { wrapper, store, storage, session } = await mountAccountsPage()
    const category = '販売費及び一般管理費'
    const targetName = '通信費'
    const name = 'サーバー代'
    await click(categoryButton(wrapper, category))
    await byLabel(wrapper, `${category}の新しい勘定科目の名前`).setValue(name)
    await addNewAccount(wrapper)
    const account = yearAccount(store, name)
    const target = yearAccount(store, targetName)
    const year = store.year.value
    if (year === null) throw new Error('帳簿を開いていない')
    const following = year.accounts[year.accounts.findIndex(({ id }) => id === target.id) + 1]
    expect(following.category).toBe('sga')
    const expense = (counterpartAccountId: string, expenseInput: string) => store.saveCashbookRow({
      voucherId: null,
      tab: { accountId: ACCOUNT.cash, subAccountId: null, accountName: '現金', subAccountName: null },
      input: { dateInput: '5/3', counterpartAccountId, subAccountId: null, text: '', incomeInput: '', expenseInput, businessPercentInput: null },
    })
    expect(expense(target.id, '1500')).not.toBeNull()
    expect(expense(account.id, '2300')).not.toBeNull()
    expect(expense(following.id, '3100')).not.toBeNull()
    await store.flushSaves()

    const yearBefore = await readYear(storage)
    const officeBefore = await readOffice(storage)
    const original = yearBefore.accounts.map(({ id }) => id)
    const moved = original.filter((id) => id !== account.id)
    moved.splice(moved.indexOf(target.id) + 1, 0, account.id)
    expect(moved).not.toEqual(original)
    expect(original.indexOf(following.id)).toBeLessThan(original.indexOf(account.id))

    await dragAccountRow(wrapper, name, { target: categoryButton(wrapper, '現預金').element, point: { x: 100, y: 16 } })
    await dragAccountRow(wrapper, name, { target: main(wrapper).element, point: { x: 1000, y: 16 } })
    await dragAccountRow(wrapper, name, { row: following.name }, true)
    expect(store.year.value?.accounts.map(({ id }) => id)).toEqual(original)

    await dragAccountRow(wrapper, name, { row: following.name })

    const names = [targetName, name, following.name]
    expect(renderedOrder(wrapper, names)).toEqual(names)
    await store.flushSaves()
    const saved = await readYear(storage)
    expect(saved.accounts.map(({ id }) => id)).toEqual(moved)
    expect((await readOffice(storage)).accounts.map(({ id }) => id)).toEqual(moved)
    expect(saved.vouchers).toEqual(yearBefore.vouchers)
    expect(saved.history).toEqual(yearBefore.history)

    const period = { type: 'all' } as const
    const ledger = listGeneralLedgerAccounts(saved, period)
    expect(ledger.map(({ accountName }) => accountName).filter((item) => names.includes(item))).toEqual(names)
    const ledgerCsv = buildGeneralLedgerCsvRows(saved, period, ledger.map(({ accountId }) => accountId))
    expect([...new Set(ledgerCsv.map(([item]) => item).filter((item) => names.includes(item)))]).toEqual(names)

    const { incomeStatement } = buildTrialBalance(saved, { period, isInactiveHidden: true })
    expect(incomeStatement.filter((row) => row.type === 'account' && names.includes(row.name))).toMatchObject([
      { accountId: target.id, name: targetName, amounts: { debitTotal: 1500 } },
      { accountId: account.id, name, amounts: { debitTotal: 2300 } },
      { accountId: following.id, name: following.name, amounts: { debitTotal: 3100 } },
    ])
    expect(printedNames(trialBalancePaper(incomeStatement)).filter((item) => names.includes(item))).toEqual(names)
    expect(buildTrialBalanceCsvRows(incomeStatement).map(([item]) => item).filter((item) => names.includes(item))).toEqual(names)
    const trend = buildYearlyTrend(saved)
    expect(trend.incomeStatement.map(({ name: item }) => item).filter((item) => names.includes(item))).toEqual(names)
    expect(buildYearlyTrendCsvRows(trend, 'incomeStatement').map(([item]) => item).filter((item) => names.includes(item))).toEqual(names)

    store.changeAccounts({ type: 'move', accountId: null, id: account.id, targetId: target.id, position: 'after' })
    await pressUndo()
    await store.flushSaves()
    expect((await readYear(storage)).accounts).toEqual(yearBefore.accounts)
    expect((await readOffice(storage)).accounts).toEqual(officeBefore.accounts)
    await pressUndo(true)
    await store.flushSaves()

    const openedCount = store.openedCount.value
    await session.openBook(FOLDER)
    expect(store.openedCount.value).toBeGreaterThan(openedCount)
    expect(store.year.value?.accounts.map(({ id }) => id)).toEqual(moved)

    await click(clickableByName(wrapper.get('nav'), '合計残高試算表'))
    await click(clickableByName(main(wrapper), '損益計算書'))
    const reportNames = main(wrapper).findAll('.book-row').map(({ element }) => compact(element.children[0].textContent ?? ''))
    expect(reportNames.filter((name) => names.includes(name))).toEqual(names)
  })

  it('補助科目は同じ親の中だけでドラッグでき、開始残高とともに保存される', async () => {
    const { wrapper, store, storage, session } = await mountAccountsPage()
    const parent = '普通預金'
    const otherParent = '定期積立'
    const first = 'A銀行'
    const second = 'B銀行'
    const parentId = yearAccount(store, parent).id
    for (const [accountId, name, opening] of [
      [parentId, first, 800],
      [parentId, second, 200],
      [yearAccount(store, otherParent).id, '別の銀行', 100],
    ] as const) {
      expect(store.changeAccounts({ type: 'addSubAccount', accountId, name, kana: '', opening })).toEqual({ ok: true })
    }
    await store.flushSaves()
    const yearBefore = await readYear(storage)
    const otherBefore = yearAccount(store, otherParent)
    const before = yearAccount(store, parent).subAccounts
    await selectRow(wrapper, parent)

    await dragAccountRow(wrapper, first, { row: otherParent })
    expect(renderedOrder(wrapper, [first, second])).toEqual([first, second])
    expect(store.year.value?.accounts).toEqual(yearBefore.accounts)

    await dragAccountRow(wrapper, first, { row: second })
    expect(renderedOrder(wrapper, [first, second])).toEqual([second, first])
    await store.flushSaves()

    const saved = await readYear(storage)
    expect(saved.accounts.find(({ id }) => id === parentId)?.subAccounts).toEqual([before[1], before[0]])
    expect(saved.accounts.find(({ id }) => id === otherBefore.id)).toEqual(otherBefore)
    const office = await readOffice(storage)
    expect(office.accounts.find(({ id }) => id === parentId)?.subAccounts.map(({ id }) => id)).toEqual([before[1].id, before[0].id])
    const period = { type: 'all' } as const
    expect(listSubAccountChoices(saved, period, parentId).map(({ name }) => name).filter((name) => [first, second].includes(name))).toEqual([second, first])
    expect(printedNames(subAccountBalancesPaper(saved, { period, accountId: parentId })).filter((name) => [first, second].includes(name))).toEqual([second, first])

    const openedCount = store.openedCount.value
    await session.openBook(FOLDER)
    expect(store.openedCount.value).toBeGreaterThan(openedCount)
    expect(yearAccount(store, parent).subAccounts).toEqual([before[1], before[0]])
  })

  it('Option と矢印で一段移動し、フォーカスを残す。日本語変換中は動かない', async () => {
    const { wrapper } = await mountAccountsPage()
    const names = ['現金', '小口現金', '当座預金']
    const label = '現金の名前を変更'

    expect(renderedOrder(wrapper, names)).toEqual(names)
    await optionArrow(wrapper, label, 'ArrowDown', true)
    expect(renderedOrder(wrapper, names)).toEqual(names)

    await optionArrow(wrapper, label, 'ArrowDown', false)
    expect(renderedOrder(wrapper, names)).toEqual(['小口現金', '現金', '当座預金'])
    expect(document.activeElement).toBe(entrance(wrapper, label).element)

    await optionArrow(wrapper, label, 'ArrowUp', false)
    expect(renderedOrder(wrapper, names)).toEqual(names)
    expect(document.activeElement).toBe(entrance(wrapper, label).element)
  })

  it('補助科目をキーで移動しても同じ行にフォーカスが残る', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const parent = '普通預金'
    const accountId = yearAccount(store, parent).id
    const names = ['A銀行', 'B銀行', 'C銀行']
    for (const name of names) {
      expect(store.changeAccounts({ type: 'addSubAccount', accountId, name, kana: '', opening: 0 })).toEqual({ ok: true })
    }
    await selectRow(wrapper, parent)
    const label = '普通預金の補助科目C銀行の名前を変更'
    expect(renderedOrder(wrapper, names)).toEqual(names)

    await optionArrow(wrapper, label, 'ArrowUp', false)

    expect(renderedOrder(wrapper, names)).toEqual(['A銀行', 'C銀行', 'B銀行'])
    expect(document.activeElement).toBe(entrance(wrapper, label).element)
  })

  it('事業所の順序が異なっても確定済みの年度は元の順に開き、画面からも移動できない', async () => {
    const { wrapper, store, storage, session } = await mountAccountsPage()
    expect(await store.closeYear()).toEqual({ ok: true })
    await store.flushSaves()
    const closed = await readYear(storage)
    const office = await readOffice(storage)
    const names = ['現金', '小口現金']
    const cash = office.accounts.findIndex(({ name }) => name === names[0])
    expect(office.accounts.slice(cash, cash + 2).map(({ name }) => name)).toEqual(names)
    const reordered = office.accounts.slice()
    reordered.splice(cash, 2, office.accounts[cash + 1], office.accounts[cash])
    const officeText = serializeOfficeFile({ ...office, accounts: reordered })
    await storage.saveText(FOLDER, 'office.json', officeText, office.savedBy)

    await session.openBook(FOLDER, `${TEST_YEAR}.json`)
    await click(clickableByName(wrapper.get('nav'), '勘定科目・補助科目'))
    expect(store.office.value?.accounts.map(({ id }) => id)).toEqual(reordered.map(({ id }) => id))
    expect(store.year.value?.status).toBe('closed')
    expect(renderedOrder(wrapper, names)).toEqual(names)

    await optionArrow(wrapper, '現金を選ぶ', 'ArrowDown', false)
    await dragAccountRow(wrapper, names[0], { row: names[1] })
    await store.flushSaves()

    expect(renderedOrder(wrapper, names)).toEqual(names)
    expect((await readYear(storage)).accounts).toEqual(closed.accounts)
    expect((await readOffice(storage)).accounts).toEqual(reordered)
    expect(store.canUndo.value).toBe(false)
  })

  it('閲覧のみで開いた未確定の年度では、キーでもドラッグでも移動できない', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR }])
    const lockedAt = formatDateTime(NOW())
    const otherLock = { deviceId: 'd_bbbbbbbbbbbb', deviceName: null, openedAt: lockedAt, heartbeatAt: lockedAt }
    await storage.saveText(FOLDER, 'locks/d_bbbbbbbbbbbb.json', `${JSON.stringify(otherLock)}\n`, otherLock.deviceId)
    const { wrapper, store, session } = await mountApp(storage, NOW)
    const opening = session.openBook(FOLDER)
    await flushPromises()
    const dialog = openNoticeDialog()
    if (dialog === null) throw new Error('ほかのパソコンで開いているときの窓が出ていない')
    await clickInDialog(dialog, '閲覧のみで開く')
    await opening
    expect([store.isReadOnly.value, store.year.value?.status]).toEqual([true, 'open'])
    await click(clickableByName(wrapper.get('nav'), '勘定科目・補助科目'))
    const names = ['現金', '小口現金']
    const yearBefore = await readYear(storage)
    const officeBefore = await readOffice(storage)

    await optionArrow(wrapper, '現金を選ぶ', 'ArrowDown', false)
    await dragAccountRow(wrapper, names[0], { row: names[1] })
    await store.flushSaves()

    expect(renderedOrder(wrapper, names)).toEqual(names)
    expect(await readYear(storage)).toEqual(yearBefore)
    expect(await readOffice(storage)).toEqual(officeBefore)
  })
})
