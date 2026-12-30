// @vitest-environment happy-dom
import { DOMWrapper, enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Description, OfficeFile, Voucher, YearFile } from '@core/model'
import { asClosedYear } from '../fixtures/closedYear'
import type { LedgerStore } from '../../src/stores/ledger'
import { confirmedVoucher, entry } from '../fixtures/inputBook'
import { activeField, candidateTexts, clickRow, focusNewRow, press, rowContaining, typeAndTab, typeText } from './cashbookInput'
import { click, clickableByName, compact, hasClickable, textOf } from './mountApp'
import { confirmDelete } from './deleteConfirm'
import { enterDate, mountSampleBook, openPage, typeLine } from './transferPage'

enableAutoUnmount(afterEach)

// Issue 旧#55「摘要」の画面（要件定義.md 5.8「摘要の画面の動き」、docs/design/Tekiyo.dc.html、order の人の回答1〜13）。
// 決まりと計算は core（tests/ledger-description-edit.test.ts・tests/ledger-description-rows.test.ts）と
// store（tests/app/ledger-descriptions.test.ts）で確かめ、ここでは画面から操作でき、変えた内容が帳簿に入ることを確かめる。

const DESCRIPTIONS: Description[] = [
  { id: 't_aaaaaaaaaaa1', text: '架空の定期便', kana: 'TEIKIBIN' },
  { id: 't_aaaaaaaaaaa2', text: '1月分', kana: '1GATSU' },
]

// 見本の帳簿の伝票を、次の確定した伝票に置き換える（相手科目 / 使った回数）。
//   架空の定期便（登録）: 出納帳 通信費1・地代家賃2 → 3回、よく使う勘定科目は「地代家賃・通信費」
//   1月分（登録）: 使っていない → 0回
//   架空の切手（登録に無い）: 出納帳 通信費3 → 3回
//   -架空の返金（登録に無い）: 出納帳 消耗品費1 → 1回
//   架空の封筒（登録に無い）: 振替伝票 消耗品費/現金 1 → 1回、よく使う勘定科目は「現金・消耗品費」
function withDescriptionVouchers(year: YearFile): YearFile {
  let no = 0
  const next = (kind: 'cashbook' | 'transfer') => {
    no += 1
    return { id: `v_${String(no).padStart(12, 'a')}`, no, date: `2024-03-0${no}`, kind }
  }
  const cashbook = (accountName: string, text: string): Voucher => confirmedVoucher(next('cashbook'), entry(year, accountName, 1000), entry(year, '現金', 1000), text)
  return {
    ...year,
    vouchers: [
      cashbook('通信費', '架空の定期便'),
      cashbook('地代家賃', '架空の定期便'),
      cashbook('地代家賃', '架空の定期便'),
      cashbook('通信費', '架空の切手'),
      cashbook('通信費', '架空の切手'),
      cashbook('通信費', '架空の切手'),
      cashbook('消耗品費', '-架空の返金'),
      confirmedVoucher(next('transfer'), entry(year, '消耗品費', 1000), entry(year, '現金', 1000), '架空の封筒'),
    ],
  }
}

type MountOptions = {
  descriptions?: Description[]
  editYear?: (year: YearFile) => YearFile
}

// 見本の帳簿を開き、メニューから「摘要」を選んだところまで進める。
async function mountDescriptionsPage(options: MountOptions = {}) {
  const descriptions = options.descriptions ?? DESCRIPTIONS
  const editYear = options.editYear ?? ((year: YearFile) => year)
  const mounted = await mountSampleBook({
    editOffice: (office: OfficeFile) => ({ ...office, descriptions }),
    editYear: (year) => editYear(withDescriptionVouchers(year)),
  })
  await openPage(mounted.wrapper, '摘要')
  return mounted
}

function main(wrapper: VueWrapper) {
  return wrapper.get('main')
}

function descriptionsOf(store: LedgerStore): Description[] {
  if (store.office.value === null) throw new Error('帳簿を開いていない')
  return store.office.value.descriptions
}

function voucherTexts(store: LedgerStore): string[] {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value.vouchers.flatMap((voucher) => voucher.lines.map((line) => line.text))
}

function headerRow(wrapper: VueWrapper): Element {
  return main(wrapper).get('.r.h').element
}

// 表の行（見出しの行を除く）
function bodyRows(wrapper: VueWrapper): DOMWrapper<Element>[] {
  return main(wrapper)
    .findAll('.r')
    .filter((row) => !row.classes().includes('h'))
}

function cellTexts(row: Element): string[] {
  return Array.from(row.children, (cell) => compact(cell.textContent ?? ''))
}

// 1列目（摘要）の文字が、ちょうどその摘要の行
function rowsOf(wrapper: VueWrapper, text: string): DOMWrapper<Element>[] {
  return bodyRows(wrapper).filter((row) => compact(row.element.children[0]?.textContent ?? '') === compact(text))
}

function rowOf(wrapper: VueWrapper, text: string): DOMWrapper<Element> {
  const found = rowsOf(wrapper, text)
  if (found.length !== 1) throw new Error(`「${text}」の行が${found.length}個ある（1個のはず）`)
  return found[0]
}

// 行の欄（左から 0: 摘要、1: KANA、2: よく使う勘定科目、3: 使った回数、4: 登録のしかた、5: 削除）
const COLUMN = { text: 0, kana: 1 } as const

function cellOf(wrapper: VueWrapper, text: string, column: number): DOMWrapper<Element> {
  const cell = rowOf(wrapper, text).element.children[column]
  if (cell === undefined) throw new Error(`「${text}」の行に、${column}番目の欄がない`)
  return new DOMWrapper(cell)
}

// 行の 摘要・KANA・よく使う勘定科目・使った回数・登録のしかた（削除の列を除く）
function shownRow(wrapper: VueWrapper, text: string): string[] {
  return cellTexts(rowOf(wrapper, text).element).slice(0, 5)
}

function shownTexts(wrapper: VueWrapper): string[] {
  return bodyRows(wrapper).map((row) => compact(row.element.children[0]?.textContent ?? ''))
}

// 押せる欄。役割が button で、読み上げ名がちょうどその名前のもの
function entrance(wrapper: VueWrapper, label: string): DOMWrapper<HTMLElement> {
  const found = main(wrapper).findAll<HTMLElement>(`[role="button"][aria-label="${label}"]`)
  if (found.length !== 1) throw new Error(`読み上げ名「${label}」の押せる欄が${found.length}個ある（1個のはず）`)
  return found[0]
}

function hasLabel(wrapper: VueWrapper, label: string): boolean {
  return main(wrapper).findAll(`[aria-label="${label}"]`).length > 0
}

function inputByLabel(wrapper: VueWrapper, label: string): DOMWrapper<HTMLInputElement> {
  const found = main(wrapper).findAll<HTMLInputElement>(`input[aria-label="${label}"]`)
  if (found.length !== 1) throw new Error(`読み上げ名「${label}」の入力欄が${found.length}個ある（1個のはず）`)
  return found[0]
}

// 欄を押して入力欄にし、文字を入れる（まだ確定しない）。入力欄を返す
async function typeInto(wrapper: VueWrapper, entranceLabel: string, inputLabel: string, text: string): Promise<DOMWrapper<HTMLInputElement>> {
  await click(entrance(wrapper, entranceLabel))
  const input = inputByLabel(wrapper, inputLabel)
  await input.setValue(text)
  return input
}

async function pressKey(input: DOMWrapper<Element>, key: string, modifiers: { shiftKey?: boolean } = {}): Promise<void> {
  await input.trigger('keydown', { key, ...modifiers })
  await flushPromises()
}

// 画面に出ている、断った理由（欄の下の赤い文）
function alerts(wrapper: VueWrapper): string[] {
  return main(wrapper)
    .findAll('[role="alert"]')
    .map((item) => item.text())
}

function addButton(wrapper: VueWrapper): DOMWrapper<Element> {
  return clickableByName(main(wrapper), '摘要を追加')
}

// 「摘要を追加」を押し、追加の行の摘要と KANA に文字を入れる（まだ確定しない）。摘要の入力欄を返す
async function typeNew(wrapper: VueWrapper, text: string, kana: string): Promise<DOMWrapper<HTMLInputElement>> {
  await click(addButton(wrapper))
  const textInput = inputByLabel(wrapper, '新しい摘要')
  await textInput.setValue(text)
  await inputByLabel(wrapper, '新しい摘要のKANA').setValue(kana)
  return textInput
}

function deleteButtons(wrapper: VueWrapper): DOMWrapper<HTMLButtonElement>[] {
  return main(wrapper)
    .findAll<HTMLButtonElement>('button')
    .filter((button) => (button.attributes('aria-label') ?? '').endsWith('を削除'))
}

function deleteButton(wrapper: VueWrapper, text: string): DOMWrapper<HTMLButtonElement> {
  const found = deleteButtons(wrapper).filter((button) => button.attributes('aria-label') === `${text}を削除`)
  if (found.length !== 1) throw new Error(`「${text}を削除」のボタンが${found.length}個ある（1個のはず）`)
  return found[0]
}

async function pressUndo(isRedo = false): Promise<void> {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, shiftKey: isRedo }))
  await flushPromises()
}

// 勘定科目の絞り込みのボタン（「勘定科目：すべて」など）
function accountToggle(wrapper: VueWrapper): DOMWrapper<Element> {
  const found = main(wrapper)
    .findAll('button')
    .filter((item) => textOf(item).startsWith('勘定科目：'))
  if (found.length !== 1) throw new Error(`勘定科目のボタンが${found.length}個ある（1個のはず）`)
  return found[0]
}

const accountOptionItems = (wrapper: VueWrapper): DOMWrapper<Element>[] => main(wrapper).findAll('[role="menuitemradio"]')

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

// 表の外（勘定科目の絞り込みのボタン）へフォーカスを移して、入力している欄や行を離れる
async function leaveTo(target: DOMWrapper<Element>): Promise<void> {
  ;(target.element as HTMLElement).focus()
  await flushPromises()
}

// 前後に半角の空白がある摘要
const SPACED_TEXT = ' 架空の送料 '

// 前後に空白のある登録と、その空白を除いた文字の登録が、両方ある帳簿
const SPACED_AND_TRIMMED_DESCRIPTIONS: Description[] = [
  { id: 't_aaaaaaaaaaa3', text: SPACED_TEXT, kana: 'SORYO' },
  { id: 't_aaaaaaaaaaa4', text: '架空の送料', kana: 'SORYO2' },
]

// 伝票の摘要は、出納帳と振替伝票で打った文字のまま入る（前後の空白も残る）。その形の摘要の伝票を1つ足す
function withSpacedTextVoucher(year: YearFile): YearFile {
  const no = 9
  const voucher = confirmedVoucher({ id: 'v_bbbbbbbbbbb1', no, date: '2024-03-09' }, entry(year, '通信費', 500), entry(year, '現金', 500), SPACED_TEXT)
  return { ...year, vouchers: [...year.vouchers, voucher], lastVoucherNo: Math.max(year.lastVoucherNo, no) }
}

function closeOpenYear(store: LedgerStore): void {
  store.applyChange('year', (file) => {
    return asClosedYear(file, '2024-12-12T09:30:00+09:00')
  })
}

describe('摘要の画面を開く', () => {
  it('メニューの「摘要」を押すと、見出し「摘要」と、見本の5列の見出しが出る', async () => {
    const { wrapper } = await mountDescriptionsPage()

    expect(textOf(main(wrapper).get('h1'))).toBe('摘要')
    expect(cellTexts(headerRow(wrapper)).slice(0, 5)).toEqual(['摘要', 'KANA（入力用）', 'よく使う勘定科目', '使った回数', '登録のしかた'])
    expect(textOf(main(wrapper))).not.toContain('この画面はまだありません')
  })

  it('登録の行を使った回数の多い順に出し、そのあとに伝票だけにある摘要を「履歴から」の行として出す', async () => {
    const { wrapper } = await mountDescriptionsPage()

    expect(shownTexts(wrapper)).toEqual(['架空の定期便', '1月分', '架空の切手', '-架空の返金', '架空の封筒'])
    expect(shownRow(wrapper, '架空の定期便')).toEqual(['架空の定期便', 'TEIKIBIN', '地代家賃・通信費', '3', '登録'])
    expect(shownRow(wrapper, '1月分')).toEqual(['1月分', '1GATSU', '', '0', '登録'])
    expect(shownRow(wrapper, '架空の切手')).toEqual(['架空の切手', '', '通信費', '3', '履歴から'])
    expect(shownRow(wrapper, '架空の封筒')).toEqual(['架空の封筒', '', '現金・消耗品費', '1', '履歴から'])
  })

  it('登録も伝票の摘要も無ければ、表の中に「摘要はまだありません」と出す', async () => {
    const { wrapper } = await mountDescriptionsPage({ descriptions: [], editYear: (year) => ({ ...year, vouchers: [] }) })

    expect(textOf(main(wrapper).get('.card'))).toContain('摘要はまだありません')
    expect(bodyRows(wrapper)).toHaveLength(0)
  })
})

describe('勘定科目で絞り込む', () => {
  it('選べるのは、どれかの摘要で使った勘定科目だけで、勘定科目の一覧の順に並ぶ', async () => {
    const { wrapper } = await mountDescriptionsPage()

    expect(textOf(accountToggle(wrapper))).toBe('勘定科目：すべて')
    expect(await accountOptions(wrapper)).toEqual(['すべて', '現金', '通信費', '消耗品費', '地代家賃'])
  })

  it('勘定科目を選ぶと、その勘定科目で使った摘要だけを出し、使っていない登録は出さない。「すべて」で戻る', async () => {
    const { wrapper } = await mountDescriptionsPage()

    await chooseAccount(wrapper, '通信費')
    expect(shownTexts(wrapper)).toEqual(['架空の定期便', '架空の切手'])

    await chooseAccount(wrapper, 'すべて')
    expect(shownTexts(wrapper)).toEqual(['架空の定期便', '1月分', '架空の切手', '-架空の返金', '架空の封筒'])
  })

  it('別のタブで勘定科目を使う最後の行を削除して戻ると「すべて」を出す', async () => {
    const { wrapper } = await mountDescriptionsPage({
      editYear: (year) => ({ ...year, vouchers: year.vouchers.filter((_, index) => index !== 0 && index !== 2) }),
    })
    await chooseAccount(wrapper, '地代家賃')
    await click(clickableByName(wrapper.get('.screen-tabs'), '出納帳'))
    await clickRow(rowContaining(wrapper, '架空の定期便'))
    await press('Backspace', { metaKey: true })
    await confirmDelete()
    await click(clickableByName(wrapper.get('.screen-tabs'), '摘要'))

    expect(textOf(accountToggle(wrapper))).toBe('勘定科目：すべて')
    expect(shownTexts(wrapper)).toContain('1月分')
  })

  it('絞り込んでいる間に摘要を変えて行が表から外れても、絞り込みは保ち、フォーカスは「摘要を追加」へ移る', async () => {
    const { wrapper, store } = await mountDescriptionsPage()
    await chooseAccount(wrapper, '通信費')

    await pressKey(await typeInto(wrapper, '架空の定期便の摘要を変更', '架空の定期便の摘要', '架空の宅配便'), 'Enter')

    expect(descriptionsOf(store)[0]).toEqual({ id: 't_aaaaaaaaaaa1', text: '架空の宅配便', kana: 'TEIKIBIN' })
    expect(textOf(accountToggle(wrapper))).toBe('勘定科目：通信費')
    expect(shownTexts(wrapper)).toEqual(['架空の定期便', '架空の切手'])
    expect(shownRow(wrapper, '架空の定期便')[4]).toBe('履歴から')
    expect(document.activeElement).toBe(addButton(wrapper).element)
  })

  it('絞り込んでいないときは、摘要を変えて return を押すと、フォーカスがその行の摘要の欄に戻る', async () => {
    const { wrapper } = await mountDescriptionsPage()

    await pressKey(await typeInto(wrapper, '架空の定期便の摘要を変更', '架空の定期便の摘要', '架空の宅配便'), 'Enter')

    expect(document.activeElement).toBe(entrance(wrapper, '架空の宅配便の摘要を変更').element)
  })

  it('絞り込んでいる間に「摘要を追加」を押すと、絞り込みを「すべて」に戻して追加の行を出す', async () => {
    const { wrapper } = await mountDescriptionsPage()
    await chooseAccount(wrapper, '通信費')

    await click(addButton(wrapper))

    expect(textOf(accountToggle(wrapper))).toBe('勘定科目：すべて')
    expect(shownTexts(wrapper)).toContain('1月分')
    expect(document.activeElement).toBe(inputByLabel(wrapper, '新しい摘要').element)
  })
})

describe('摘要を追加する', () => {
  it('「摘要を追加」を押すと、表のいちばん下に摘要と KANA の入力欄の行が出て、摘要の欄にカーソルがある', async () => {
    const { wrapper } = await mountDescriptionsPage()
    expect(hasLabel(wrapper, '新しい摘要')).toBe(false)

    await click(addButton(wrapper))

    const rows = bodyRows(wrapper)
    const lastRow = rows[rows.length - 1]
    expect(lastRow.find('input[aria-label="新しい摘要"]').exists()).toBe(true)
    expect(lastRow.find('input[aria-label="新しい摘要のKANA"]').exists()).toBe(true)
    expect(document.activeElement).toBe(inputByLabel(wrapper, '新しい摘要').element)
  })

  it('return で、office.json の摘要の最後に入り、表に「登録」の行が出る。伝票は変わらない', async () => {
    const { wrapper, store } = await mountDescriptionsPage()
    const textsBefore = voucherTexts(store)

    await pressKey(await typeNew(wrapper, '架空の文房具', 'BUNBOGU'), 'Enter')

    expect(descriptionsOf(store)).toEqual([...DESCRIPTIONS, { id: expect.stringMatching(/^t_[0-9a-z]{12}$/), text: '架空の文房具', kana: 'BUNBOGU' }])
    expect(shownRow(wrapper, '架空の文房具')).toEqual(['架空の文房具', 'BUNBOGU', '', '0', '登録'])
    expect(voucherTexts(store)).toEqual(textsBefore)
  })

  it('摘要と KANA の前後の空白は除いて登録する', async () => {
    const { wrapper, store } = await mountDescriptionsPage()

    await pressKey(await typeNew(wrapper, '  架空の文房具 ', ' BUNBOGU '), 'Enter')

    expect(descriptionsOf(store).at(-1)).toMatchObject({ text: '架空の文房具', kana: 'BUNBOGU' })
  })

  it('入れたまま行を離れると登録する', async () => {
    const { wrapper, store } = await mountDescriptionsPage()
    await typeNew(wrapper, '架空の文房具', 'BUNBOGU')

    await leaveTo(accountToggle(wrapper))

    expect(descriptionsOf(store).at(-1)).toMatchObject({ text: '架空の文房具', kana: 'BUNBOGU' })
  })

  it('空のまま行を離れると、何も足さず、行を残さず、理由も出さない', async () => {
    const { wrapper, store } = await mountDescriptionsPage()
    await click(addButton(wrapper))

    await leaveTo(accountToggle(wrapper))

    expect(descriptionsOf(store)).toEqual(DESCRIPTIONS)
    expect(hasLabel(wrapper, '新しい摘要')).toBe(false)
    expect(alerts(wrapper)).toEqual([])
  })

  it.each([
    ['空', ''],
    ['空白だけ', '  '],
  ])('摘要も KANA も%sのまま return を押すと、何も足さず、理由を出さずに行を閉じ、フォーカスが「摘要を追加」に戻る', async (_label, text) => {
    const { wrapper, store } = await mountDescriptionsPage()

    await pressKey(await typeNew(wrapper, text, ''), 'Enter')

    expect(descriptionsOf(store)).toEqual(DESCRIPTIONS)
    expect(store.canUndo.value).toBe(false)
    expect(alerts(wrapper)).toEqual([])
    expect(hasLabel(wrapper, '新しい摘要')).toBe(false)
    expect(document.activeElement).toBe(addButton(wrapper).element)
  })

  it('前後に空白のある「履歴から」の摘要と同じ文字を足すと、その文字のまま登録し、行は1つのまま札が「登録」になる', async () => {
    const { wrapper, store } = await mountDescriptionsPage({ editYear: withSpacedTextVoucher })

    await pressKey(await typeNew(wrapper, SPACED_TEXT, 'SORYO'), 'Enter')

    expect(alerts(wrapper)).toEqual([])
    expect(descriptionsOf(store).at(-1)).toMatchObject({ text: SPACED_TEXT, kana: 'SORYO' })
    expect(rowsOf(wrapper, SPACED_TEXT)).toHaveLength(1)
    expect(shownRow(wrapper, SPACED_TEXT)).toEqual(['架空の送料', 'SORYO', '通信費', '1', '登録'])
  })

  it('前後に空白のある「履歴から」の摘要と同じ文字を入れたまま画面を移っても、その文字のまま登録し、行は1つのまま札が「登録」になる', async () => {
    const { wrapper, store } = await mountDescriptionsPage({ editYear: withSpacedTextVoucher })
    await typeNew(wrapper, SPACED_TEXT, 'SORYO')

    await openPage(wrapper, '出納帳')
    expect(descriptionsOf(store).at(-1)).toMatchObject({ text: SPACED_TEXT, kana: 'SORYO' })

    await openPage(wrapper, '摘要')
    expect(rowsOf(wrapper, SPACED_TEXT)).toHaveLength(1)
    expect(shownRow(wrapper, SPACED_TEXT)).toEqual(['架空の送料', 'SORYO', '通信費', '1', '登録'])
  })

  it('「履歴から」の行と完全には同じでない文字は、前後の空白を除いて登録する', async () => {
    const { wrapper, store } = await mountDescriptionsPage({ editYear: withSpacedTextVoucher })

    await pressKey(await typeNew(wrapper, '  架空の文房具 ', ''), 'Enter')

    expect(descriptionsOf(store).at(-1)?.text).toBe('架空の文房具')
  })

  it('esc でやめると、何も足さずに行を閉じ、フォーカスが「摘要を追加」に戻る', async () => {
    const { wrapper, store } = await mountDescriptionsPage()

    await pressKey(await typeNew(wrapper, '架空の文房具', 'BUNBOGU'), 'Escape')

    expect(descriptionsOf(store)).toEqual(DESCRIPTIONS)
    expect(hasLabel(wrapper, '新しい摘要')).toBe(false)
    expect(document.activeElement).toBe(addButton(wrapper).element)
  })

  it('KANA の欄の tab で登録し、次の行の空の摘要の欄へ進む', async () => {
    const { wrapper, store } = await mountDescriptionsPage()
    await typeNew(wrapper, '架空の文房具', 'BUNBOGU')

    await pressKey(inputByLabel(wrapper, '新しい摘要のKANA'), 'Tab')

    expect(descriptionsOf(store).at(-1)).toMatchObject({ text: '架空の文房具', kana: 'BUNBOGU' })
    expect(activeField().getAttribute('aria-label')).toBe('新しい摘要')
    expect(activeField().value).toBe('')
  })

  it('「履歴から」にある摘要を足しても断らず、その摘要の行は1つだけで、札は「登録」になる', async () => {
    const { wrapper, store } = await mountDescriptionsPage()

    await pressKey(await typeNew(wrapper, '架空の切手', 'KITTE'), 'Enter')

    expect(alerts(wrapper)).toEqual([])
    expect(descriptionsOf(store).at(-1)).toMatchObject({ text: '架空の切手', kana: 'KITTE' })
    expect(rowsOf(wrapper, '架空の切手')).toHaveLength(1)
    expect(shownRow(wrapper, '架空の切手')).toEqual(['架空の切手', 'KITTE', '通信費', '3', '登録'])
  })
})

describe('断る理由', () => {
  it('追加の行で摘要を空のまま KANA だけ入れて return を押すと、「摘要を入れてください」と出し、KANA を残す', async () => {
    const { wrapper, store } = await mountDescriptionsPage()

    await pressKey(await typeNew(wrapper, '', 'BUNBOGU'), 'Enter')

    expect(alerts(wrapper)).toEqual(['摘要を入れてください'])
    expect(inputByLabel(wrapper, '新しい摘要のKANA').element.value).toBe('BUNBOGU')
    expect(descriptionsOf(store)).toEqual(DESCRIPTIONS)
  })

  it('登録にある摘要と同じ文字を足すと、「同じ摘要があります」と出す', async () => {
    const { wrapper, store } = await mountDescriptionsPage()

    await pressKey(await typeNew(wrapper, '1月分', 'ICHIGATSU'), 'Enter')

    expect(alerts(wrapper)).toEqual(['同じ摘要があります'])
    expect(descriptionsOf(store)).toEqual(DESCRIPTIONS)
  })

  it('KANA が半角の英字と数字でなければ、「KANAは半角の英字と数字で入れてください」と出す', async () => {
    const { wrapper, store } = await mountDescriptionsPage()

    await pressKey(await typeInto(wrapper, '架空の定期便のKANAを変更', '架空の定期便のKANA', '定期'), 'Enter')

    expect(alerts(wrapper)).toEqual(['KANAは半角の英字と数字で入れてください'])
    expect(inputByLabel(wrapper, '架空の定期便のKANA').element.value).toBe('定期')
    expect(descriptionsOf(store)).toEqual(DESCRIPTIONS)
  })

  it.each([
    ['=', '=架空の返金'],
    ['+', '+架空の返金'],
    ['-', '-架空の値引き'],
    ['＝', '＝架空の返金'],
    ['＋', '＋架空の返金'],
    ['－', '－返金'],
    ['−', '−架空の返金'],
  ])('先頭が「%s」の摘要は足さず、理由を出し、入れた文字を残す', async (symbol, text) => {
    const { wrapper, store } = await mountDescriptionsPage()

    await pressKey(await typeNew(wrapper, text, 'HENKIN'), 'Enter')

    expect(alerts(wrapper)).toEqual([`摘要の先頭に「${symbol}」は使えません`])
    expect(inputByLabel(wrapper, '新しい摘要').element.value).toBe(text)
    expect(descriptionsOf(store)).toEqual(DESCRIPTIONS)
  })

  it('先頭の @ と、2文字目より後の記号は断らない', async () => {
    const { wrapper, store } = await mountDescriptionsPage()

    await pressKey(await typeNew(wrapper, '@会費', 'KAIHI'), 'Enter')
    await pressKey(await typeNew(wrapper, '会費-1月', 'KAIHI1'), 'Enter')

    expect(alerts(wrapper)).toEqual([])
    expect(descriptionsOf(store).slice(-2).map((description) => description.text)).toEqual(['@会費', '会費-1月'])
  })

  it('登録にある記号の摘要を別の記号の摘要に変えると断り、同じ文字のまま確定すると断らず帳簿も取り消しも変わらない', async () => {
    const symbolDescription: Description = { id: 't_aaaaaaaaaaa3', text: '=架空の古い摘要', kana: 'FURUI' }
    const { wrapper, store } = await mountDescriptionsPage({ descriptions: [symbolDescription] })
    const office = store.office.value

    await pressKey(await typeInto(wrapper, '=架空の古い摘要の摘要を変更', '=架空の古い摘要の摘要', '=架空の古い摘要'), 'Enter')
    expect(alerts(wrapper)).toEqual([])
    expect(store.office.value).toBe(office)
    expect(store.canUndo.value).toBe(false)

    await pressKey(await typeInto(wrapper, '=架空の古い摘要の摘要を変更', '=架空の古い摘要の摘要', '＋架空の新しい摘要'), 'Enter')
    expect(alerts(wrapper)).toEqual(['摘要の先頭に「＋」は使えません'])
    expect(descriptionsOf(store)).toEqual([symbolDescription])
  })

  it('摘要の文字数には上限がない', async () => {
    const { wrapper, store } = await mountDescriptionsPage()
    const long = '架'.repeat(200)

    await pressKey(await typeNew(wrapper, long, ''), 'Enter')

    expect(alerts(wrapper)).toEqual([])
    expect(descriptionsOf(store).at(-1)?.text).toBe(long)
  })
})

describe('登録した摘要を変える', () => {
  it('摘要の欄を押すと入力欄になり、文字が全部選ばれている', async () => {
    const { wrapper } = await mountDescriptionsPage()

    await click(entrance(wrapper, '架空の定期便の摘要を変更'))

    const input = inputByLabel(wrapper, '架空の定期便の摘要').element
    expect(input.value).toBe('架空の定期便')
    expect(document.activeElement).toBe(input)
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, '架空の定期便'.length])
  })

  it('return で摘要が変わり、ID は同じまま。伝票の摘要は変えず、前の文字は「履歴から」の行に残る', async () => {
    const { wrapper, store } = await mountDescriptionsPage()

    await pressKey(await typeInto(wrapper, '架空の定期便の摘要を変更', '架空の定期便の摘要', '架空の宅配便'), 'Enter')

    expect(descriptionsOf(store)[0]).toEqual({ id: 't_aaaaaaaaaaa1', text: '架空の宅配便', kana: 'TEIKIBIN' })
    expect(voucherTexts(store).filter((text) => text === '架空の定期便')).toHaveLength(3)
    expect(shownRow(wrapper, '架空の宅配便')).toEqual(['架空の宅配便', 'TEIKIBIN', '', '0', '登録'])
    expect(shownRow(wrapper, '架空の定期便')).toEqual(['架空の定期便', '', '地代家賃・通信費', '3', '履歴から'])
  })

  it('KANA の欄を押して入力欄にし、欄を離れると KANA が変わる', async () => {
    const { wrapper, store } = await mountDescriptionsPage()

    await typeInto(wrapper, '架空の定期便のKANAを変更', '架空の定期便のKANA', 'TEIKI')
    await leaveTo(accountToggle(wrapper))

    expect(descriptionsOf(store)[0]).toEqual({ id: 't_aaaaaaaaaaa1', text: '架空の定期便', kana: 'TEIKI' })
    expect(hasLabel(wrapper, '架空の定期便のKANA')).toBe(false)
  })

  it('KANA の入力欄に全角の英字を打つと、半角になる', async () => {
    const { wrapper } = await mountDescriptionsPage()
    await click(entrance(wrapper, '架空の定期便のKANAを変更'))
    const input = inputByLabel(wrapper, '架空の定期便のKANA').element
    input.value = ''

    input.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, data: 'ＴＥＩ', inputType: 'insertText' }))
    input.value = 'ＴＥＩ'
    input.dispatchEvent(new InputEvent('input', { bubbles: true, data: 'ＴＥＩ', inputType: 'insertText' }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flushPromises()

    expect(input.value).toBe('TEI')
  })

  it('esc でやめると帳簿は変わらず、フォーカスがその欄に戻る', async () => {
    const { wrapper, store } = await mountDescriptionsPage()

    await pressKey(await typeInto(wrapper, '架空の定期便の摘要を変更', '架空の定期便の摘要', '架空の宅配便'), 'Escape')

    expect(descriptionsOf(store)).toEqual(DESCRIPTIONS)
    expect(hasLabel(wrapper, '架空の定期便の摘要')).toBe(false)
    expect(document.activeElement).toBe(entrance(wrapper, '架空の定期便の摘要を変更').element)
  })

  it('return で断られたときは、入力欄が開いたまま、フォーカスも入力欄に残る', async () => {
    const { wrapper } = await mountDescriptionsPage()

    await pressKey(await typeInto(wrapper, '架空の定期便の摘要を変更', '架空の定期便の摘要', '1月分'), 'Enter')

    expect(alerts(wrapper)).toEqual(['同じ摘要があります'])
    const input = inputByLabel(wrapper, '架空の定期便の摘要')
    expect(input.element.value).toBe('1月分')
    expect(input.attributes('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(input.element)
  })

  it('前後に空白のある登録の摘要を、変えずに return で確定すると、空白を除いた同じ摘要があっても断らず、帳簿も取り消しも変わらない', async () => {
    const { wrapper, store } = await mountDescriptionsPage({ descriptions: SPACED_AND_TRIMMED_DESCRIPTIONS })
    const office = store.office.value

    await click(entrance(wrapper, `${SPACED_TEXT}の摘要を変更`))
    await pressKey(inputByLabel(wrapper, `${SPACED_TEXT}の摘要`), 'Enter')

    expect(alerts(wrapper)).toEqual([])
    expect(store.office.value).toBe(office)
    expect(store.canUndo.value).toBe(false)
  })

  it('前後に空白のある登録の摘要を、変えずに欄を離れても、画面を移っても、帳簿も取り消しも変わらない', async () => {
    const { wrapper, store } = await mountDescriptionsPage({ descriptions: [{ id: 't_aaaaaaaaaaa3', text: SPACED_TEXT, kana: 'SORYO' }] })
    const office = store.office.value

    await click(entrance(wrapper, `${SPACED_TEXT}の摘要を変更`))
    await leaveTo(accountToggle(wrapper))
    expect(alerts(wrapper)).toEqual([])
    expect(store.office.value).toBe(office)

    await click(entrance(wrapper, `${SPACED_TEXT}の摘要を変更`))
    await openPage(wrapper, '出納帳')
    expect(store.office.value).toBe(office)
    expect(store.canUndo.value).toBe(false)
  })

  it('空白を除いた同じ摘要が登録にあっても、前後に空白のある登録の摘要を、変えずに欄を離れると、断らず、帳簿も取り消しも変わらない', async () => {
    const { wrapper, store } = await mountDescriptionsPage({ descriptions: SPACED_AND_TRIMMED_DESCRIPTIONS })
    const office = store.office.value

    await click(entrance(wrapper, `${SPACED_TEXT}の摘要を変更`))
    await leaveTo(accountToggle(wrapper))

    expect(alerts(wrapper)).toEqual([])
    expect(store.office.value).toBe(office)
    expect(store.canUndo.value).toBe(false)
  })

  it('空白を除いた同じ摘要が登録にあっても、前後に空白のある登録の摘要を、変えずに画面を移ると、断らず、帳簿も取り消しも変わらない', async () => {
    const { wrapper, store } = await mountDescriptionsPage({ descriptions: SPACED_AND_TRIMMED_DESCRIPTIONS })
    const office = store.office.value

    await click(entrance(wrapper, `${SPACED_TEXT}の摘要を変更`))
    // 画面を移ると、理由を出す欄ごと無くなる。断られたかは、store が返した結果で見る
    const changeDescriptions = vi.spyOn(store, 'changeDescriptions')
    await openPage(wrapper, '出納帳')

    expect(changeDescriptions).toHaveBeenCalledTimes(1)
    expect(changeDescriptions).toHaveReturnedWith({ ok: true })
    expect(store.office.value).toBe(office)
    expect(store.canUndo.value).toBe(false)
  })

  it('空白を除いた同じ摘要が登録にあるとき、前後に空白のある登録の摘要を、空白を除いた文字に変えて画面を移ると、断り、帳簿は変わらない', async () => {
    const { wrapper, store } = await mountDescriptionsPage({ descriptions: SPACED_AND_TRIMMED_DESCRIPTIONS })
    const office = store.office.value

    await typeInto(wrapper, `${SPACED_TEXT}の摘要を変更`, `${SPACED_TEXT}の摘要`, '架空の送料')
    const changeDescriptions = vi.spyOn(store, 'changeDescriptions')
    await openPage(wrapper, '出納帳')

    expect(changeDescriptions).toHaveBeenCalledTimes(1)
    expect(changeDescriptions).toHaveReturnedWith({ ok: false, reason: 'duplicateText' })
    expect(store.office.value).toBe(office)
  })

  it('前後に空白のある登録の摘要の文字を変えたときは、今のとおり前後の空白を除いて確定する', async () => {
    const { wrapper, store } = await mountDescriptionsPage({ descriptions: [{ id: 't_aaaaaaaaaaa3', text: SPACED_TEXT, kana: 'SORYO' }] })

    await pressKey(await typeInto(wrapper, `${SPACED_TEXT}の摘要を変更`, `${SPACED_TEXT}の摘要`, '架空の送料 '), 'Enter')

    expect(descriptionsOf(store)).toEqual([{ id: 't_aaaaaaaaaaa3', text: '架空の送料', kana: 'SORYO' }])
  })

  it('摘要を空にして return を押すと、「摘要を入れてください」と出す', async () => {
    const { wrapper, store } = await mountDescriptionsPage()

    await pressKey(await typeInto(wrapper, '架空の定期便の摘要を変更', '架空の定期便の摘要', ''), 'Enter')

    expect(alerts(wrapper)).toEqual(['摘要を入れてください'])
    expect(descriptionsOf(store)).toEqual(DESCRIPTIONS)
  })
})

describe('「履歴から」の行', () => {
  it('摘要の欄と削除は無く、KANA の欄だけが押せる', async () => {
    const { wrapper } = await mountDescriptionsPage()

    expect(cellOf(wrapper, '架空の切手', COLUMN.text).attributes('role')).toBeUndefined()
    expect(rowOf(wrapper, '架空の切手').findAll('[role="button"]').map((item) => item.attributes('aria-label'))).toEqual(['架空の切手のKANAを変更'])
    expect(rowOf(wrapper, '架空の切手').findAll('button')).toHaveLength(0)
  })

  it('KANA を入れて return を押すと登録になり、行は1つのまま、札が「登録」に変わる', async () => {
    const { wrapper, store } = await mountDescriptionsPage()

    await pressKey(await typeInto(wrapper, '架空の切手のKANAを変更', '架空の切手のKANA', 'KITTE'), 'Enter')

    expect(descriptionsOf(store).at(-1)).toEqual({ id: expect.stringMatching(/^t_[0-9a-z]{12}$/), text: '架空の切手', kana: 'KITTE' })
    expect(rowsOf(wrapper, '架空の切手')).toHaveLength(1)
    expect(shownRow(wrapper, '架空の切手')).toEqual(['架空の切手', 'KITTE', '通信費', '3', '登録'])
  })

  it('KANA を空のまま確定しても、何も登録しない', async () => {
    const { wrapper, store } = await mountDescriptionsPage()

    await pressKey(await typeInto(wrapper, '架空の切手のKANAを変更', '架空の切手のKANA', ''), 'Enter')

    expect(descriptionsOf(store)).toEqual(DESCRIPTIONS)
    expect(store.canUndo.value).toBe(false)
    expect(shownRow(wrapper, '架空の切手')[4]).toBe('履歴から')
  })

  it('先頭が記号の摘要は、KANA を入れても登録せず、理由を出し、伝票の摘要は変えない', async () => {
    const { wrapper, store } = await mountDescriptionsPage()

    await pressKey(await typeInto(wrapper, '-架空の返金のKANAを変更', '-架空の返金のKANA', 'HENKIN'), 'Enter')

    expect(alerts(wrapper)).toEqual(['摘要の先頭に「-」は使えません'])
    expect(descriptionsOf(store)).toEqual(DESCRIPTIONS)
    expect(voucherTexts(store)).toContain('-架空の返金')
  })
})

describe('摘要を削除する', () => {
  it('登録の行にだけ「削除」があり、押すと確認の窓を出さずに消える', async () => {
    const { wrapper, store } = await mountDescriptionsPage()
    expect(deleteButtons(wrapper).map((button) => button.attributes('aria-label'))).toEqual(['架空の定期便を削除', '1月分を削除'])

    await click(deleteButton(wrapper, '1月分'))

    expect(wrapper.findAll('[role="dialog"], [role="alertdialog"], dialog')).toHaveLength(0)
    expect(descriptionsOf(store)).toEqual([DESCRIPTIONS[0]])
    expect(rowsOf(wrapper, '1月分')).toHaveLength(0)
  })

  it('伝票で使っている摘要も消せて、伝票の摘要は変わらず、「履歴から」の行として残る', async () => {
    const { wrapper, store } = await mountDescriptionsPage()
    const textsBefore = voucherTexts(store)

    await click(deleteButton(wrapper, '架空の定期便'))

    expect(descriptionsOf(store)).toEqual([DESCRIPTIONS[1]])
    expect(voucherTexts(store)).toEqual(textsBefore)
    expect(shownRow(wrapper, '架空の定期便')).toEqual(['架空の定期便', '', '地代家賃・通信費', '3', '履歴から'])
  })
})

describe('取り消し・やり直し', () => {
  it('追加を command + Z で取り消し、shift + command + Z でやり直す', async () => {
    const { wrapper, store } = await mountDescriptionsPage()
    await pressKey(await typeNew(wrapper, '架空の文房具', 'BUNBOGU'), 'Enter')
    const added = descriptionsOf(store)
    await leaveTo(accountToggle(wrapper))

    await pressUndo()
    expect(descriptionsOf(store)).toEqual(DESCRIPTIONS)
    expect(rowsOf(wrapper, '架空の文房具')).toHaveLength(0)

    await pressUndo(true)
    expect(descriptionsOf(store)).toEqual(added)
    expect(rowsOf(wrapper, '架空の文房具')).toHaveLength(1)
  })

  it('変更・削除・「履歴から」の登録も、command + Z の1回で戻る', async () => {
    const { wrapper, store } = await mountDescriptionsPage()

    await pressKey(await typeInto(wrapper, '架空の定期便の摘要を変更', '架空の定期便の摘要', '架空の宅配便'), 'Enter')
    await pressUndo()
    expect(descriptionsOf(store)).toEqual(DESCRIPTIONS)

    await click(deleteButton(wrapper, '1月分'))
    await pressUndo()
    expect(descriptionsOf(store)).toEqual(DESCRIPTIONS)

    await pressKey(await typeInto(wrapper, '架空の切手のKANAを変更', '架空の切手のKANA', 'KITTE'), 'Enter')
    await pressUndo()
    expect(descriptionsOf(store)).toEqual(DESCRIPTIONS)
    expect(shownRow(wrapper, '架空の切手')[4]).toBe('履歴から')
  })

  it('打ちかけの値があるときの command + Z は、その値を捨てるだけで帳簿は取り消さず、やり直しは何もしない', async () => {
    const { wrapper, store } = await mountDescriptionsPage()
    await click(deleteButton(wrapper, '1月分'))
    const deleted = descriptionsOf(store)
    await typeInto(wrapper, '架空の定期便のKANAを変更', '架空の定期便のKANA', 'TEIKI')

    await pressUndo()
    expect(hasLabel(wrapper, '架空の定期便のKANA')).toBe(false)
    expect(descriptionsOf(store)).toEqual(deleted)

    await pressUndo(true)
    expect(descriptionsOf(store)).toEqual(deleted)
  })
})

describe('確定した年度', () => {
  it('「摘要を追加」と「削除」が無く、どの欄も押せる要素でない', async () => {
    const { wrapper } = await mountDescriptionsPage({ editYear: (year) => ({ ...year, status: 'closed', closedAt: '2024-12-11T09:30:00+09:00' }) })

    expect(hasClickable(main(wrapper), '摘要を追加')).toBe(false)
    expect(deleteButtons(wrapper)).toHaveLength(0)
    expect(main(wrapper).find('.card').findAll('[role="button"]')).toHaveLength(0)
    expect(main(wrapper).findAll('[aria-label$="を変更"]')).toHaveLength(0)
  })

  it('画面を出したまま確定すると、command + Z / shift + command + Z を押しても帳簿は変わらない', async () => {
    const { wrapper, store } = await mountDescriptionsPage()
    await pressKey(await typeNew(wrapper, '架空の文房具', 'BUNBOGU'), 'Enter')
    await leaveTo(accountToggle(wrapper))
    closeOpenYear(store)
    await flushPromises()
    const added = descriptionsOf(store)

    await pressUndo()
    expect(descriptionsOf(store)).toEqual(added)
    await pressUndo(true)
    expect(descriptionsOf(store)).toEqual(added)
    expect(hasClickable(main(wrapper), '摘要を追加')).toBe(false)
  })
})

describe('この画面で登録した摘要が、入力の候補に出る', () => {
  async function registerStationery(wrapper: VueWrapper): Promise<void> {
    await pressKey(await typeNew(wrapper, '架空の文房具', 'BUNBOGU'), 'Enter')
    await leaveTo(accountToggle(wrapper))
  }

  it.each(['bun', '文房'])('出納帳の摘要の欄に「%s」と打つと、候補に出る', async (query) => {
    const { wrapper } = await mountDescriptionsPage()
    await registerStationery(wrapper)

    await openPage(wrapper, '出納帳')
    await focusNewRow(wrapper)
    await typeAndTab('3/10')
    await typeAndTab('消耗')
    await typeText(query)

    expect(candidateTexts(wrapper)?.some((item) => item.endsWith('架空の文房具'))).toBe(true)
  })

  it.each(['bun', '文房'])('振替伝票の摘要の欄に「%s」と打つと、候補に出る', async (query) => {
    const { wrapper } = await mountDescriptionsPage()
    await registerStationery(wrapper)

    await openPage(wrapper, '振替伝票')
    await enterDate(wrapper)
    await typeAndTab('3/10')
    await typeLine({ account: '消耗品費', amount: '100' }, { account: '現金', amount: '100' }, query)

    expect(candidateTexts(wrapper)?.some((item) => item.endsWith('架空の文房具'))).toBe(true)
  })
})
