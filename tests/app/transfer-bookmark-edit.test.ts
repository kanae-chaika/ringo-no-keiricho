// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bookmark, OfficeFile, YearFile } from '@core/model'
import { ACCOUNT, SUB_ACCOUNT, createSampleOffice } from '../fixtures/sampleBook'
import type { ComposingKind } from './cashbookInput'
import { activeFieldName, candidateTexts, focusField, press, pressComposing, settle, typeText } from './cashbookInput'
import { click, clickableByName, compact, firstMissingInOrder, textOf } from './mountApp'
import { openNoticeDialog } from './procedures'
import { storageWithOpenRequests } from './support'
import { closeSampleYear, readOffice, readYear } from './transferLedger'
import {
  choosePeriod,
  enterLine,
  filledLines,
  isAutoFilled,
  isDisabled,
  lineCell,
  mountTransferPage,
  openPage,
  pageButton,
  slipCount,
  slipField,
  slipHeaders,
  typeLine,
  typeSimpleSlip,
  voucherByText,
} from './transferPage'

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.restoreAllMocks()
})

// ブックマークの中身の変更と並べ替え（Issue 旧#32、要件定義.md 5.4、docs/design/InputStates.dc.html の19）。
// 判定と並べ替えの計算は core、保存と取り消しは store のテストで確かめ、ここでは、画面から押す操作とキーで、それらがつながって動くことを確かめる。

const [RENT] = createSampleOffice().bookmarks
const POWER: Bookmark = {
  id: 'b_aaaaaaaaaaa1',
  name: '架空の電気代',
  lines: [{ debit: { accountId: ACCOUNT.utilities, subAccountId: null, amount: 3000 }, credit: { accountId: ACCOUNT.cash, subAccountId: null, amount: 3000 }, text: '架空の電気代' }],
}
const INCOME: Bookmark = {
  id: 'b_aaaaaaaaaaa2',
  name: '架空の売上の入金',
  lines: [{ debit: { accountId: ACCOUNT.cash, subAccountId: null, amount: 5000 }, credit: { accountId: ACCOUNT.sales, subAccountId: null, amount: 5000 }, text: '架空の売上' }],
}
// 摘要だけの行が1つのブックマーク（摘要を消すと、行が無くなる）
const TEXT_ONLY: Bookmark = { id: 'b_aaaaaaaaaaa3', name: '架空の摘要だけ', lines: [{ debit: null, credit: null, text: '架空の摘要' }] }

// 一覧の並び: 家賃の支払い・架空の電気代・架空の売上の入金
const withThreeBookmarks = (office: OfficeFile): OfficeFile => ({ ...office, bookmarks: [RENT, POWER, INCOME] })
const NAMES = [RENT.name, POWER.name, INCOME.name]

const RENT_LINES = [
  ['地代家賃', '', '70000', '普通預金', 'A銀行', '70000', '家賃'],
  ['水道光熱費', '', '', '普通預金', 'A銀行', '', '電気代'],
]

function bookmarkList(wrapper: VueWrapper) {
  return wrapper.get('[aria-label="ブックマーク"]')
}

// 一覧の、ブックマークを選ぶボタン（読み上げ名を付けていないボタン。「〜を変更」「〜を削除」は含めない）
function chooseButtons(wrapper: VueWrapper): DOMWrapper<Element>[] {
  return bookmarkList(wrapper)
    .findAll('button')
    .filter((item) => item.attributes('aria-label') === undefined)
}

// 名前の前の数字の印（⌃1）を除いた名前
function nameWithoutShortcut(button: DOMWrapper<Element>): string {
  return textOf(button).replace(/^⌃\d/, '')
}

// 一覧に並んでいる名前（上から順）
function listedNames(wrapper: VueWrapper): string[] {
  return chooseButtons(wrapper).map(nameWithoutShortcut)
}

function chooseButton(wrapper: VueWrapper, name: string): DOMWrapper<Element> {
  const found = chooseButtons(wrapper).filter((item) => nameWithoutShortcut(item) === compact(name))
  if (found.length !== 1) throw new Error(`ブックマーク「${name}」が${found.length}個ある（1個のはず）`)
  return found[0]
}

// 名前の前の数字の印（無ければ null）
function shortcutOf(wrapper: VueWrapper, name: string): string | null {
  return textOf(chooseButton(wrapper, name)).match(/^⌃\d/)?.[0] ?? null
}

type RowButton = '選ぶ' | '変更' | '削除'

function rowButton(wrapper: VueWrapper, name: string, kind: RowButton): DOMWrapper<Element> {
  return kind === '選ぶ' ? chooseButton(wrapper, name) : clickableByName(bookmarkList(wrapper), `${name}を${kind}`)
}

// 開いている設定の画面（追加・変更のどちらも）
function editors(wrapper: VueWrapper): DOMWrapper<Element>[] {
  return wrapper.get('main').findAll('form[aria-label^="ブックマークを"]')
}

function editor(wrapper: VueWrapper): DOMWrapper<Element> {
  const found = editors(wrapper)
  if (found.length !== 1) throw new Error(`変更の画面が${found.length}個ある（1個のはず）`)
  return found[0]
}

function isEditorOpen(wrapper: VueWrapper): boolean {
  return editors(wrapper).length > 0
}

// 変更の画面の中の、その名前の入力の欄（aria-label か、label の for で探す）
function editorInputs(wrapper: VueWrapper, name: string): HTMLInputElement[] {
  return Array.from(editor(wrapper).element.querySelectorAll('input')).filter((input) => {
    const label = input.getAttribute('aria-label') ?? document.querySelector(`label[for="${input.id}"]`)?.textContent ?? ''
    return compact(label) === name
  })
}

function nameField(wrapper: VueWrapper): HTMLInputElement {
  const found = editorInputs(wrapper, '名前')
  if (found.length !== 1) throw new Error(`変更の画面に「名前」の欄が${found.length}個ある（1個のはず）`)
  return found[0]
}

async function typeName(wrapper: VueWrapper, name: string): Promise<void> {
  await focusField(nameField(wrapper))
  await typeText(name)
}

function editorAlerts(wrapper: VueWrapper): string[] {
  return editor(wrapper)
    .findAll('[role="alert"]')
    .map((alert) => textOf(alert))
}

async function openEditor(wrapper: VueWrapper, name: string): Promise<void> {
  await click(rowButton(wrapper, name, '変更'))
}

async function clickInEditor(wrapper: VueWrapper, name: '保存' | 'やめる'): Promise<void> {
  await click(clickableByName(editor(wrapper), name))
}

// キーを、その要素に送る（押せなくしてあるボタンなど、フォーカスを置けない要素にも送れる）
async function pressOn(element: Element, key: string, modifiers: KeyboardEventInit): Promise<void> {
  // Vue の @keydown は、付けたのと同じミリ秒のイベントを受け取らないので、ミリ秒が進んでから送る
  const start = Date.now()
  while (Date.now() <= start) await new Promise((resolve) => setTimeout(resolve, 0))
  element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...modifiers }))
  await flushPromises()
}

async function focusRowButton(wrapper: VueWrapper, name: string, kind: RowButton): Promise<void> {
  ;(rowButton(wrapper, name, kind).element as HTMLElement).focus()
  await flushPromises()
}

// フォーカスのあるボタンの、ブックマークの名前（「選ぶ」「変更」「削除」のどれか）。ブックマークの行のボタンでなければ null
function focusedBookmarkName(wrapper: VueWrapper): string | null {
  const active = document.activeElement
  if (!(active instanceof HTMLButtonElement) || !bookmarkList(wrapper).element.contains(active)) return null
  const label = active.getAttribute('aria-label')
  if (label === null) return compact(active.textContent ?? '').replace(/^⌃\d/, '')
  return compact(label).replace(/を(変更|削除)$/, '')
}

async function bookmarkNamesInFile(mounted: Awaited<ReturnType<typeof mountTransferPage>>): Promise<string[]> {
  return (await readOffice(mounted.storage, mounted.folder)).bookmarks.map((bookmark) => bookmark.name)
}

describe('ブックマークの「変更」を押す', () => {
  it('「削除」のすぐ左に「変更」がある', async () => {
    const { wrapper } = await mountTransferPage({ editOffice: withThreeBookmarks })

    const names = bookmarkList(wrapper)
      .findAll('button')
      .map((button) => compact(button.attributes('aria-label') ?? ''))
    for (const name of NAMES) expect(names.indexOf(`${name}を変更`) + 1).toBe(names.indexOf(`${name}を削除`))
    expect(textOf(rowButton(wrapper, RENT.name, '変更'))).toBe('変更')
  })

  it('伝票の表の場所に、名前と行が入って開く。日付・番号・決算整理の印・合計は無い', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage({ editOffice: withThreeBookmarks })
    const officeBefore = await readOffice(storage, folder)
    // 「決算整理」を選んでいる間に選ぶと決算整理の伝票になるが、変更の画面には決算整理の印を出さない
    await choosePeriod(wrapper, '決算整理')

    await openEditor(wrapper, RENT.name)
    await settle(store)

    expect(nameField(wrapper).value).toBe(RENT.name)
    expect(filledLines(wrapper)).toEqual(RENT_LINES)
    // 表は変更の画面の中の1つだけ（伝票の表は出ていない）
    expect(slipHeaders(wrapper)).toHaveLength(1)
    expect(editor(wrapper).element.contains(slipHeaders(wrapper)[0])).toBe(true)
    const text = textOf(editor(wrapper))
    for (const absent of ['日付', '番号', '決算整理', '借方合計', '貸方合計', '差額']) expect(text).not.toContain(absent)
    expect(editorInputs(wrapper, '日付')).toHaveLength(0)
    // 開いただけでは、帳簿を変えない
    expect(await readOffice(storage, folder)).toEqual(officeBefore)
    expect((await readYear(storage, folder)).vouchers).toHaveLength(8)
  })

  // 変更の画面も伝票の表を使い、tab で次の項目へ進み、金額の欄の tab で差額が入るので、振替伝票の2つの案内をそのまま出す（Issue 旧#31）
  it('変更の画面を開いている間も、表の下に「tab 次の項目」「金額の欄で tab 差額が自動で入る」を出し、「登録して新しい伝票へ」は出さない', async () => {
    const { wrapper, store } = await mountTransferPage({ editOffice: withThreeBookmarks })

    await openEditor(wrapper, RENT.name)
    await settle(store)

    expect(isEditorOpen(wrapper)).toBe(true)
    const text = textOf(wrapper.get('main'))
    expect(firstMissingInOrder(text, ['tab 次の項目', '金額の欄で tab 差額が自動で入る'])).toBeNull()
    expect(text).not.toContain(compact('登録して新しい伝票へ'))
    // 変更の画面には日付の欄が無い
    expect(text).not.toContain(compact('日付の欄で'))
  })

  it('確定済みの年度では押せない', async () => {
    const { wrapper } = await mountTransferPage({ editYear: closeSampleYear })

    expect(isDisabled(rowButton(wrapper, RENT.name, '変更'))).toBe(true)
    await click(rowButton(wrapper, RENT.name, '変更'))
    expect(isEditorOpen(wrapper)).toBe(false)
  })
})

describe('「ブックマークを追加」を押す', () => {
  async function openAdd(wrapper: VueWrapper): Promise<void> {
    await click(pageButton(wrapper, 'ブックマークを追加'))
  }

  it('出していた伝票の行と、1行目の摘要の名前が入って開き、「保存」で一覧の最後に入る。command + Z で戻る', async () => {
    const mounted = await mountTransferPage()
    const { wrapper, store } = mounted
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text: '架空の文具' })

    await openAdd(wrapper)
    expect(editor(wrapper).attributes('aria-label')).toBe('ブックマークを追加')
    expect(textOf(editor(wrapper))).toContain('ブックマークを追加')
    expect(nameField(wrapper).value).toBe('架空の文具')
    expect(document.activeElement).toBe(nameField(wrapper))
    expect(filledLines(wrapper)[0]).toEqual(['消耗品費', '', '1000', '現金', '', '1000', '架空の文具'])

    await typeName(wrapper, '毎月の文具')
    await clickInEditor(wrapper, '保存')
    await settle(store)
    expect(isEditorOpen(wrapper)).toBe(false)
    expect(await bookmarkNamesInFile(mounted)).toEqual([RENT.name, '毎月の文具'])
    expect(document.activeElement).toBe(pageButton(wrapper, 'ブックマークを追加').element)

    await press('z', { metaKey: true })
    await settle(store)
    expect(await bookmarkNamesInFile(mounted)).toEqual([RENT.name])
  })

  it('補助科目を選ばずに欄を離れても赤くせず、保存できる', async () => {
    const mounted = await mountTransferPage()
    const { wrapper, store } = mounted
    await openAdd(wrapper)
    await typeName(wrapper, '架空の引き落とし')
    await enterLine(wrapper, 0, '借方科目')
    await typeText('普通')
    await press('Tab')
    expect(activeFieldName()).toBe('借方の補助科目')
    await press('Tab')
    expect(textOf(editor(wrapper))).not.toContain('補助科目を選んでください')

    await clickInEditor(wrapper, '保存')
    await settle(store)
    expect(await bookmarkNamesInFile(mounted)).toEqual([RENT.name, '架空の引き落とし'])
  })

  it('空の伝票からも開け、その場で入れて保存できる。伝票はできない', async () => {
    const mounted = await mountTransferPage()
    const { wrapper, store } = mounted
    const count = slipCount(wrapper)
    await openAdd(wrapper)
    expect(nameField(wrapper).value).toBe('')

    await typeName(wrapper, '架空の家賃')
    await enterLine(wrapper, 0, '借方科目')
    await typeLine({ account: '消耗品費', amount: '' }, { account: '現金', amount: '' }, '架空の毎月')
    await clickInEditor(wrapper, '保存')
    await settle(store)

    expect(await bookmarkNamesInFile(mounted)).toEqual([RENT.name, '架空の家賃'])
    expect(slipCount(wrapper)).toBe(count)
  })

  it('何も入れずに「保存」を押すと、理由を出して追加しない', async () => {
    const mounted = await mountTransferPage()
    const { wrapper, store } = mounted
    await openAdd(wrapper)

    await clickInEditor(wrapper, '保存')
    await settle(store)

    expect(editorAlerts(wrapper)).toEqual(['名前を入れてください', '借方科目を入れてください'])
    expect(await bookmarkNamesInFile(mounted)).toEqual([RENT.name])
  })

  it.each(['やめる', 'esc'] as const)('%s でやめると、追加しない', async (way) => {
    const mounted = await mountTransferPage()
    const { wrapper, store } = mounted
    await openAdd(wrapper)
    await typeName(wrapper, 'やめる名前')

    if (way === 'esc') await press('Escape')
    else await clickInEditor(wrapper, way)
    await settle(store)

    expect(isEditorOpen(wrapper)).toBe(false)
    expect(await bookmarkNamesInFile(mounted)).toEqual([RENT.name])
  })

  it('確定済みの年度では押せない', async () => {
    const { wrapper } = await mountTransferPage({ editYear: closeSampleYear })

    expect(isDisabled(pageButton(wrapper, 'ブックマークを追加'))).toBe(true)
  })
})

describe('変更の画面で保存する', () => {
  it('名前・金額・摘要を変え、行を消して足して「保存」を押すと、そのブックマークの中身だけが変わり、伝票の表に戻る', async () => {
    const mounted = await mountTransferPage({ editOffice: withThreeBookmarks })
    const { wrapper, store, storage, folder } = mounted
    const yearBefore = await readYear(storage, folder)
    await openEditor(wrapper, RENT.name)

    await typeName(wrapper, '架空の家賃と文具')
    await enterLine(wrapper, 0, '借方金額')
    await typeText('80000')
    await enterLine(wrapper, 0, '摘要')
    await typeText('架空の家賃')
    // 2行目（電気代）を消す。伝票ではないので、確認の窓は出ない
    await enterLine(wrapper, 1, '摘要')
    const removal = await press('Backspace', { metaKey: true })
    expect(removal.defaultPrevented).toBe(true)
    expect(openNoticeDialog()).toBeNull()
    expect(filledLines(wrapper)).toHaveLength(1)
    // 空の行に、新しい行を足す
    await enterLine(wrapper, 1, '借方科目')
    await typeLine({ account: '消耗品費', amount: '500' }, { account: '現金', amount: '500' }, '架空の文具')
    await clickInEditor(wrapper, '保存')
    await settle(store)

    expect((await readOffice(storage, folder)).bookmarks).toEqual([
      {
        id: RENT.id,
        name: '架空の家賃と文具',
        lines: [
          {
            debit: { accountId: ACCOUNT.rent, subAccountId: null, amount: 80000 },
            credit: { accountId: ACCOUNT.ordinaryDeposit, subAccountId: SUB_ACCOUNT.bankA, amount: 70000 },
            text: '架空の家賃',
          },
          { debit: { accountId: ACCOUNT.supplies, subAccountId: null, amount: 500 }, credit: { accountId: ACCOUNT.cash, subAccountId: null, amount: 500 }, text: '架空の文具' },
        ],
      },
      POWER,
      INCOME,
    ])
    // 伝票は作らず、前に作った伝票も変えない
    expect(await readYear(storage, folder)).toEqual(yearBefore)
    expect(isEditorOpen(wrapper)).toBe(false)
    expect(listedNames(wrapper)).toEqual(['架空の家賃と文具', POWER.name, INCOME.name])
    expect(slipCount(wrapper)).toBe('全期間の伝票新規/5')
    expect(filledLines(wrapper)).toEqual([])
  })

  it('補助科目を選び直して「保存」を押すと、その補助科目になる', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage({ editOffice: withThreeBookmarks })
    await openEditor(wrapper, RENT.name)
    await enterLine(wrapper, 0, '貸方の補助科目')
    await typeText('B銀行')
    expect(candidateTexts(wrapper)).toEqual(['BGINKOUB銀行'])
    await press('Tab')
    await clickInEditor(wrapper, '保存')
    await settle(store)

    const [first, second] = RENT.lines
    expect((await readOffice(storage, folder)).bookmarks).toEqual([
      { ...RENT, lines: [{ ...first, credit: { accountId: ACCOUNT.ordinaryDeposit, subAccountId: SUB_ACCOUNT.bankB, amount: 70000 } }, second] },
      POWER,
      INCOME,
    ])
  })

  it('保存したあとで名前を押すと、変えた中身の新しい伝票ができる', async () => {
    const { wrapper, store } = await mountTransferPage({ editOffice: withThreeBookmarks })
    await openEditor(wrapper, POWER.name)
    await enterLine(wrapper, 0, '摘要')
    await typeText('架空の12月分')
    await clickInEditor(wrapper, '保存')
    await settle(store)

    await click(chooseButton(wrapper, POWER.name))

    expect(filledLines(wrapper)).toEqual([['水道光熱費', '', '3000', '現金', '', '3000', '架空の12月分']])
    expect(slipField(wrapper, '日付').value).toBe('')
  })

  it('command + Z で元の中身に戻り、shift + command + Z で変えた中身になる', async () => {
    const mounted = await mountTransferPage({ editOffice: withThreeBookmarks })
    const { wrapper, store } = mounted
    await openEditor(wrapper, POWER.name)
    await typeName(wrapper, '架空の水道代')
    await clickInEditor(wrapper, '保存')
    await settle(store)
    expect(await bookmarkNamesInFile(mounted)).toEqual([RENT.name, '架空の水道代', INCOME.name])

    await press('z', { metaKey: true })
    await settle(store)
    expect(await bookmarkNamesInFile(mounted)).toEqual(NAMES)
    expect(listedNames(wrapper)).toEqual(NAMES)

    await press('z', { metaKey: true, shiftKey: true })
    await settle(store)
    expect(await bookmarkNamesInFile(mounted)).toEqual([RENT.name, '架空の水道代', INCOME.name])
  })
})

describe('変更の画面の行の入力', () => {
  it.each(['Tab', 'ArrowDown'])('名前の欄で %s を押すと、1行目の借方科目の欄へ移る', async (key) => {
    const { wrapper, store } = await mountTransferPage({ editOffice: withThreeBookmarks })
    await openEditor(wrapper, POWER.name)
    await settle(store)
    expect(document.activeElement).toBe(nameField(wrapper))
    // 本物のキーでは、名前の欄の処理と表の処理の間に借方科目へ移るので、表に伝わると、もう1つ先の欄へ進む
    const onTableKeydown = vi.fn()
    editor(wrapper).element.addEventListener('keydown', onTableKeydown)

    const event = await press(key)

    expect(event.defaultPrevented).toBe(true)
    expect(onTableKeydown).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(editorInputs(wrapper, '借方科目')[0])
  })

  it('空の伝票から「ブックマークを追加」を開いたときも、名前の欄の tab で、空の行の借方科目の欄へ移る', async () => {
    const { wrapper, store } = await mountTransferPage()
    await click(pageButton(wrapper, 'ブックマークを追加'))
    await settle(store)

    await press('Tab')

    expect(document.activeElement).toBe(editorInputs(wrapper, '借方科目')[0])
  })

  it('1行目の借方科目で shift + tab を押すと、名前の欄へ移る', async () => {
    const { wrapper, store } = await mountTransferPage({ editOffice: withThreeBookmarks })
    await openEditor(wrapper, POWER.name)
    await settle(store)
    await enterLine(wrapper, 0, '借方科目')

    const event = await press('Tab', { shiftKey: true })

    expect(event.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(nameField(wrapper))
  })

  it('金額が空のまま tab で、貸借の差額が紫で入る', async () => {
    const { wrapper } = await mountTransferPage({ editOffice: withThreeBookmarks })
    await openEditor(wrapper, RENT.name)
    // 2行目（電気代）は、借方も貸方も金額が空
    await enterLine(wrapper, 1, '借方金額')
    await typeText('1200')
    await enterLine(wrapper, 1, '貸方金額')

    await press('Tab')

    expect(filledLines(wrapper)[1]).toEqual(['水道光熱費', '', '1200', '普通預金', 'A銀行', '1200', '電気代'])
    expect(isAutoFilled(lineCell(wrapper, 1, '貸方金額'))).toBe(true)
  })

  it('開くと名前の欄、最後の摘要の tab で「保存」、閉じるとその行の「変更」にフォーカスが移る', async () => {
    const { wrapper, store } = await mountTransferPage({ editOffice: withThreeBookmarks })
    await openEditor(wrapper, POWER.name)
    await settle(store)
    expect(document.activeElement).toBe(nameField(wrapper))

    await enterLine(wrapper, 1, '摘要')
    await press('Tab')
    expect(document.activeElement).toBe(clickableByName(editor(wrapper), '保存').element)

    await clickInEditor(wrapper, 'やめる')
    await settle(store)
    expect(document.activeElement).toBe(rowButton(wrapper, POWER.name, '変更').element)
  })

  it('最後の摘要で tab を押しても、保存も、やめて閉じることもしない', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage({ editOffice: withThreeBookmarks })
    const officeBefore = await readOffice(storage, folder)
    await openEditor(wrapper, POWER.name)
    await enterLine(wrapper, 0, '摘要')
    await typeText('架空の12月分')
    await enterLine(wrapper, 1, '摘要')

    await press('Tab')
    await settle(store)

    expect(isEditorOpen(wrapper)).toBe(true)
    expect(filledLines(wrapper)[0][6]).toBe('架空の12月分')
    expect(await readOffice(storage, folder)).toEqual(officeBefore)
    expect((await readYear(storage, folder)).vouchers).toHaveLength(8)
  })
})

describe('事業所と年度の勘定科目を合わせられない帳簿', () => {
  // 合わせると別の ID で同じ名前が重なる帳簿（保存形式.md 4.2）は、読んだ内容のまま開くので、事業所にだけある科目・補助科目が残る。
  // ブックマークは事業所の科目を指すので、変更の画面は事業所の科目で開き、保存する
  const YEAR_ONLY_NAME = '架空の電子マネー'
  const OFFICE_ONLY_ACCOUNT = 'a_aaaaaaaaaaa1'
  const OFFICE_ONLY_SUB_ACCOUNT = 's_aaaaaaaaaaa1'
  const OFFICE_ONLY: Bookmark = {
    id: 'b_aaaaaaaaaaa4',
    name: '架空の事業所だけ',
    lines: [
      { debit: { accountId: OFFICE_ONLY_ACCOUNT, subAccountId: null, amount: null }, credit: null, text: '架空の会費' },
      {
        debit: { accountId: ACCOUNT.rent, subAccountId: null, amount: 5000 },
        credit: { accountId: ACCOUNT.ordinaryDeposit, subAccountId: OFFICE_ONLY_SUB_ACCOUNT, amount: 5000 },
        text: '架空の駐車場',
      },
    ],
  }
  const withYearOnlyAccount = (year: YearFile): YearFile => {
    const base = year.accounts.find((account) => account.id === ACCOUNT.supplies)
    if (base === undefined) throw new Error('消耗品費がない')
    return { ...year, accounts: [...year.accounts, { ...base, id: 'k_901', name: YEAR_ONLY_NAME, kana: 'KAKUUDENSHI', opening: 0, subAccounts: [] }] }
  }
  const withOfficeOnlyEntries = (office: OfficeFile): OfficeFile => {
    const base = office.accounts.find((account) => account.id === ACCOUNT.supplies)
    if (base === undefined) throw new Error('消耗品費がない')
    const accounts = office.accounts.map((account) => {
      if (account.name === '小口現金') return { ...account, name: YEAR_ONLY_NAME }
      if (account.id !== ACCOUNT.ordinaryDeposit) return account
      return { ...account, subAccounts: [...account.subAccounts, { id: OFFICE_ONLY_SUB_ACCOUNT, name: '架空のC銀行', kana: 'CGINKOU', visible: true }] }
    })
    return {
      ...office,
      accounts: [...accounts, { ...base, id: OFFICE_ONLY_ACCOUNT, name: '架空の会費', kana: 'KAKUUKAIHI', subAccounts: [] }],
      bookmarks: [OFFICE_ONLY],
    }
  }

  it('年度に無い科目・補助科目も名前で出し、名前だけ変えて保存すると、行は変わらない', async () => {
    const mounted = await mountTransferPage({ editYear: withYearOnlyAccount, editOffice: withOfficeOnlyEntries })
    const { wrapper, store, storage, folder } = mounted
    // 前提: 開いた帳簿の年度に、事業所にだけある科目・補助科目が無い
    const year = store.year.value
    if (year === null) throw new Error('帳簿を開いていない')
    expect(year.accounts.some((account) => account.id === OFFICE_ONLY_ACCOUNT)).toBe(false)
    const deposit = year.accounts.find((account) => account.id === ACCOUNT.ordinaryDeposit)
    expect(deposit?.subAccounts.some((sub) => sub.id === OFFICE_ONLY_SUB_ACCOUNT)).toBe(false)

    await openEditor(wrapper, OFFICE_ONLY.name)
    await settle(store)

    expect(filledLines(wrapper)).toEqual([
      ['架空の会費', '', '', '', '', '', '架空の会費'],
      ['地代家賃', '', '5000', '普通預金', '架空のC銀行', '5000', '架空の駐車場'],
    ])

    // 行に入っても、科目の名前が欄に入り、tab で次の欄へ進む（補助科目の無い科目なので、借方金額へ）
    await enterLine(wrapper, 0, '借方科目')
    expect((document.activeElement as HTMLInputElement).value).toBe('架空の会費')
    await press('Tab')
    expect(activeFieldName()).toBe('借方金額')

    await typeName(wrapper, '架空の会費と駐車場')
    await clickInEditor(wrapper, '保存')
    await settle(store)

    expect(isEditorOpen(wrapper)).toBe(false)
    expect((await readOffice(storage, folder)).bookmarks).toEqual([{ ...OFFICE_ONLY, name: '架空の会費と駐車場' }])
  })
})

describe('保存できない中身', () => {
  it.each<[string, string, (wrapper: VueWrapper) => Promise<void>]>([
    ['名前が空', POWER.name, (wrapper) => typeName(wrapper, '')],
    [
      '読めない金額がある',
      POWER.name,
      async (wrapper) => {
        await enterLine(wrapper, 0, '借方金額')
        await typeText('1a')
      },
    ],
    [
      '勘定科目を選んでいない金額がある',
      POWER.name,
      async (wrapper) => {
        await enterLine(wrapper, 1, '貸方金額')
        await typeText('1000')
      },
    ],
    [
      '行が無い',
      TEXT_ONLY.name,
      async (wrapper) => {
        await enterLine(wrapper, 0, '摘要')
        await typeText('')
      },
    ],
  ])('%sときは、「保存」を押しても保存せず、変更の画面に赤で理由を出す', async (_label, name, edit) => {
    const { wrapper, store, storage, folder } = await mountTransferPage({
      editOffice: (office) => ({ ...office, bookmarks: [RENT, POWER, INCOME, TEXT_ONLY] }),
    })
    const officeBefore = await readOffice(storage, folder)
    await openEditor(wrapper, name)
    await edit(wrapper)

    await clickInEditor(wrapper, '保存')
    await settle(store)

    expect(editorAlerts(wrapper).length).toBeGreaterThan(0)
    expect(isEditorOpen(wrapper)).toBe(true)
    expect(await readOffice(storage, folder)).toEqual(officeBefore)
    expect(store.canUndo.value).toBe(false)
  })

  it('名前の理由は名前の欄の下、行の理由はその行の下に出し、直すと消える', async () => {
    const { wrapper, store } = await mountTransferPage({ editOffice: withThreeBookmarks })
    await openEditor(wrapper, POWER.name)
    await typeName(wrapper, '')
    await enterLine(wrapper, 1, '貸方金額')
    await typeText('1000')

    await clickInEditor(wrapper, '保存')
    await settle(store)

    const nameAlert = nameField(wrapper).parentElement?.querySelector('[role="alert"]')
    expect(nameAlert?.textContent?.trim()).toBe('名前を入れてください')
    const lineAlerts = Array.from(lineCell(wrapper, 1, '借方科目').parentElement?.querySelectorAll('[role="alert"]') ?? []).map((alert) => alert.textContent?.trim())
    expect(lineAlerts).toEqual(['貸方科目を入れてください'])

    await typeName(wrapper, '架空の水道代')
    expect(editorAlerts(wrapper)).toEqual(['貸方科目を入れてください'])
  })

  it('金額が空で、貸借が合っていなくても、理由を出さずに保存する', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage({ editOffice: withThreeBookmarks })
    await openEditor(wrapper, POWER.name)
    await enterLine(wrapper, 0, '貸方金額')
    await typeText('')

    await clickInEditor(wrapper, '保存')
    await settle(store)

    expect(isEditorOpen(wrapper)).toBe(false)
    expect((await readOffice(storage, folder)).bookmarks[1].lines).toEqual([
      { debit: { accountId: ACCOUNT.utilities, subAccountId: null, amount: 3000 }, credit: { accountId: ACCOUNT.cash, subAccountId: null, amount: null }, text: '架空の電気代' },
    ])
  })
})

// 変更の画面の摘要は、振替伝票の表と同じく、先頭が式の記号なら保存できず、摘要の欄の下に理由を出す（要件定義.md 4章・5.4、Issue 旧#35）。
describe('先頭が式の記号の摘要', () => {
  // 行の摘要の欄と同じ行の、理由の文言
  function lineAlertTexts(wrapper: VueWrapper, lineIndex: number): string[] {
    return Array.from(lineCell(wrapper, lineIndex, '摘要').parentElement?.querySelectorAll('[role="alert"]') ?? []).map((alert) => compact(alert.textContent ?? ''))
  }

  it.each([
    ['=', '=40/10'],
    ['＋', '＋架空の電気代'],
    ['−', '−架空の電気代'],
  ])('摘要を「%s」で始めて「保存」を押すと、保存せず、画面は閉じず、摘要の欄の下に理由を出す', async (symbol, text) => {
    const { wrapper, store, storage, folder } = await mountTransferPage({ editOffice: withThreeBookmarks })
    const officeBefore = await readOffice(storage, folder)
    await openEditor(wrapper, POWER.name)
    await enterLine(wrapper, 0, '摘要')
    await typeText(text)

    await clickInEditor(wrapper, '保存')
    await settle(store)

    expect(isEditorOpen(wrapper)).toBe(true)
    expect(lineAlertTexts(wrapper, 0)).toEqual([`摘要の先頭に「${symbol}」は使えません`])
    expect(editorAlerts(wrapper)).toEqual([`摘要の先頭に「${symbol}」は使えません`])
    expect(await readOffice(storage, folder)).toEqual(officeBefore)
    expect(store.canUndo.value).toBe(false)
  })

  it('理由が出たあと、摘要の記号を消して「保存」を押すと、保存して閉じる', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage({ editOffice: withThreeBookmarks })
    await openEditor(wrapper, POWER.name)
    await enterLine(wrapper, 0, '摘要')
    await typeText('-架空の電気代')
    await clickInEditor(wrapper, '保存')
    await settle(store)

    await enterLine(wrapper, 0, '摘要')
    await typeText('架空の電気代2')
    await clickInEditor(wrapper, '保存')
    await settle(store)

    expect(isEditorOpen(wrapper)).toBe(false)
    expect((await readOffice(storage, folder)).bookmarks[1].lines[0].text).toBe('架空の電気代2')
  })

  it.each([
    ['先頭の @', '@架空の店名'],
    ['2文字目の -', '電-気代'],
  ])('%sの摘要は、保存して閉じる', async (_label, text) => {
    const { wrapper, store, storage, folder } = await mountTransferPage({ editOffice: withThreeBookmarks })
    await openEditor(wrapper, POWER.name)
    await enterLine(wrapper, 0, '摘要')
    await typeText(text)

    await clickInEditor(wrapper, '保存')
    await settle(store)

    expect(isEditorOpen(wrapper)).toBe(false)
    expect((await readOffice(storage, folder)).bookmarks[1].lines[0].text).toBe(text)
  })

  const symbolPower: Bookmark = { ...POWER, lines: [{ ...POWER.lines[0], text: '-架空の電気代' }] }
  const withSymbolPower = (office: OfficeFile): OfficeFile => ({ ...office, bookmarks: [RENT, symbolPower, INCOME] })

  it('帳簿にある記号の摘要のブックマークは、何も変えずに摘要の欄から同じ画面の別の欄へ移っても、理由を出さない', async () => {
    const { wrapper } = await mountTransferPage({ editOffice: withSymbolPower })
    await openEditor(wrapper, POWER.name)
    await enterLine(wrapper, 0, '摘要')

    await enterLine(wrapper, 0, '借方金額')

    expect(lineAlertTexts(wrapper, 0)).toEqual([])
    expect(editorAlerts(wrapper)).toEqual([])
  })

  it('帳簿にある記号の摘要のブックマークでも、摘要の欄を離れたあとに金額を変えると理由を出し、「保存」を押しても閉じない', async () => {
    const { wrapper, store } = await mountTransferPage({ editOffice: withSymbolPower })
    await openEditor(wrapper, POWER.name)
    await enterLine(wrapper, 0, '摘要')
    await enterLine(wrapper, 0, '借方金額')

    await typeText('3500')

    expect(lineAlertTexts(wrapper, 0)).toEqual(['摘要の先頭に「-」は使えません'])

    await clickInEditor(wrapper, '保存')
    await settle(store)

    expect(isEditorOpen(wrapper)).toBe(true)
    expect(lineAlertTexts(wrapper, 0)).toEqual(['摘要の先頭に「-」は使えません'])
  })

  it('保存を断られたあと、金額を帳簿の中身に戻すと理由が消え、「保存」を押すと、帳簿を変えずに閉じる', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage({ editOffice: withSymbolPower })
    const officeBefore = await readOffice(storage, folder)
    await openEditor(wrapper, POWER.name)
    await enterLine(wrapper, 0, '摘要')
    await enterLine(wrapper, 0, '借方金額')
    await typeText('3500')
    await clickInEditor(wrapper, '保存')
    await settle(store)
    expect(lineAlertTexts(wrapper, 0)).toEqual(['摘要の先頭に「-」は使えません'])

    await enterLine(wrapper, 0, '借方金額')
    await typeText('3000')
    await enterLine(wrapper, 0, '摘要')

    expect(lineAlertTexts(wrapper, 0)).toEqual([])
    expect(editorAlerts(wrapper)).toEqual([])

    await clickInEditor(wrapper, '保存')
    await settle(store)

    expect(isEditorOpen(wrapper)).toBe(false)
    expect(await readOffice(storage, folder)).toEqual(officeBefore)
    expect(store.canUndo.value).toBe(false)
  })

  it('帳簿にある記号の摘要のブックマークは、開いても理由を出さず、何も変えずに「保存」を押すと、帳簿を変えずに閉じる', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage({ editOffice: withSymbolPower })
    const officeBefore = await readOffice(storage, folder)

    await openEditor(wrapper, POWER.name)
    expect(editorAlerts(wrapper)).toEqual([])

    await clickInEditor(wrapper, '保存')
    await settle(store)

    expect(isEditorOpen(wrapper)).toBe(false)
    expect(await readOffice(storage, folder)).toEqual(officeBefore)
    expect(store.canUndo.value).toBe(false)
  })
})

describe('変更をやめる', () => {
  // Issue 旧#73 の3。閉じるボタンの言葉は「やめる」で、左が「やめる」、右が実行
  it('下のボタンは、左から「やめる」「保存」', async () => {
    const { wrapper } = await mountTransferPage({ editOffice: withThreeBookmarks })
    await openEditor(wrapper, POWER.name)

    const footerNames = editor(wrapper)
      .findAll('button')
      .map((button) => compact(button.text()))
      .filter((name) => name === 'やめる' || name === '保存' || name === '取り消し')
    expect(footerNames).toEqual(['やめる', '保存'])
  })

  it.each<[string, (wrapper: VueWrapper) => Promise<unknown>]>([
    ['「やめる」', (wrapper) => clickInEditor(wrapper, 'やめる')],
    ['esc', () => press('Escape')],
  ])('%sで、帳簿を変えずに閉じ、伝票の表に戻る', async (_label, cancel) => {
    const { wrapper, store, storage, folder } = await mountTransferPage({ editOffice: withThreeBookmarks })
    const officeBefore = await readOffice(storage, folder)
    await openEditor(wrapper, POWER.name)
    await enterLine(wrapper, 0, '借方金額')
    await typeText('9999')
    await typeName(wrapper, '架空の水道代')

    await cancel(wrapper)
    await settle(store)

    expect(isEditorOpen(wrapper)).toBe(false)
    expect(listedNames(wrapper)).toEqual(NAMES)
    expect(await readOffice(storage, folder)).toEqual(officeBefore)
    expect(store.canUndo.value).toBe(false)
    expect(slipCount(wrapper)).toBe('全期間の伝票新規/5')
    // やめたあとに開き直すと、元の中身が入っている
    await openEditor(wrapper, POWER.name)
    expect(nameField(wrapper).value).toBe(POWER.name)
    expect(filledLines(wrapper)).toEqual([['水道光熱費', '', '3000', '現金', '', '3000', '架空の電気代']])
  })

  it('候補の一覧が開いているときの esc は、一覧を閉じるだけで、変更の画面は閉じない', async () => {
    const { wrapper } = await mountTransferPage({ editOffice: withThreeBookmarks })
    await openEditor(wrapper, POWER.name)
    await enterLine(wrapper, 0, '借方科目')
    await typeText('消耗')
    expect(candidateTexts(wrapper)).not.toBeNull()

    await press('Escape')

    expect(candidateTexts(wrapper)).toBeNull()
    expect(isEditorOpen(wrapper)).toBe(true)
  })
})

describe('開く前に入力していた伝票', () => {
  it.each([
    ['貸借が合っている伝票は、番号が付いて', '1000', { draft: false, no: 9 }],
    ['貸借が合っていない伝票は、入力途中として', '900', { draft: true }],
  ])('%s保存され、変更の画面を閉じると、その伝票が出る', async (_label, credit, expected) => {
    const { wrapper, store, storage, folder } = await mountTransferPage({ editOffice: withThreeBookmarks })
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit, text: '架空の文具' })

    await openEditor(wrapper, POWER.name)
    await settle(store)
    expect(voucherByText(await readYear(storage, folder), '架空の文具')).toMatchObject(expected)

    await clickInEditor(wrapper, 'やめる')
    await settle(store)
    expect(slipField(wrapper, '日付').value).toBe('7/31')
    expect(filledLines(wrapper)).toEqual([['消耗品費', '', '1000', '現金', '', credit, '架空の文具']])
    expect((await readYear(storage, folder)).vouchers).toHaveLength(9)
  })
})

describe('変更の画面を開いている間のキー', () => {
  const pageTitle = (wrapper: VueWrapper): string => textOf(wrapper.get('main').get('h1'))
  const MOVED = [POWER.name, RENT.name, INCOME.name]

  // 3件目の変更の画面を開き、1行目の摘要と名前を打ちかける
  async function openAndType(wrapper: VueWrapper): Promise<void> {
    await openEditor(wrapper, INCOME.name)
    await enterLine(wrapper, 0, '摘要')
    await typeText('架空の売上（変更）')
    await typeName(wrapper, '架空の入金')
  }

  // 並べ替えを1回した状態（取り消せる）で、3件目の変更の画面を開き、行と名前を打ちかける
  async function openAfterMove() {
    const mounted = await mountTransferPage({ editOffice: withThreeBookmarks })
    const { wrapper, store } = mounted
    await focusRowButton(wrapper, RENT.name, '選ぶ')
    await press('ArrowDown', { altKey: true })
    await settle(store)
    expect(await bookmarkNamesInFile(mounted)).toEqual(MOVED)
    await openAndType(wrapper)
    return mounted
  }

  // 変更の画面が開いたままで、打ちかけの値が残っている
  function expectEditorKept(wrapper: VueWrapper): void {
    expect(isEditorOpen(wrapper)).toBe(true)
    expect(nameField(wrapper).value).toBe('架空の入金')
    expect(filledLines(wrapper)).toEqual([['現金', '', '5000', '売上高', '', '5000', '架空の売上（変更）']])
  }

  it('control + 数字・command + N・command + D・option + ↑ では、伝票も帳簿も並びも変わらない', async () => {
    const mounted = await openAfterMove()
    const { wrapper, store, storage, folder } = mounted

    await press('1', { ctrlKey: true })
    await press('n', { metaKey: true })
    await press('d', { metaKey: true })
    await pressOn(chooseButton(wrapper, RENT.name).element, 'ArrowUp', { altKey: true })
    await settle(store)

    expectEditorKept(wrapper)
    expect(listedNames(wrapper)).toEqual(MOVED)
    expect(await bookmarkNamesInFile(mounted)).toEqual(MOVED)
    expect((await readYear(storage, folder)).vouchers).toHaveLength(8)
  })

  it('command + Z では、取り消さない', async () => {
    const mounted = await openAfterMove()
    const { wrapper, store } = mounted
    expect([store.canUndo.value, store.canRedo.value]).toEqual([true, false])

    await press('z', { metaKey: true })
    await settle(store)

    expectEditorKept(wrapper)
    expect(listedNames(wrapper)).toEqual(MOVED)
    expect(await bookmarkNamesInFile(mounted)).toEqual(MOVED)
    expect([store.canUndo.value, store.canRedo.value]).toEqual([true, false])
  })

  it('shift + command + Z では、やり直さない', async () => {
    const mounted = await openAfterMove()
    const { wrapper, store } = mounted
    await clickInEditor(wrapper, 'やめる')
    await press('z', { metaKey: true })
    await settle(store)
    expect(await bookmarkNamesInFile(mounted)).toEqual(NAMES)
    await openAndType(wrapper)
    expect([store.canUndo.value, store.canRedo.value]).toEqual([false, true])

    await press('z', { metaKey: true, shiftKey: true })
    await settle(store)

    expectEditorKept(wrapper)
    expect(listedNames(wrapper)).toEqual(NAMES)
    expect(await bookmarkNamesInFile(mounted)).toEqual(NAMES)
    expect([store.canUndo.value, store.canRedo.value]).toEqual([false, true])
  })

  it('command + F では検索の画面へ移らず、閉じたあとは移る', async () => {
    const { wrapper, store } = await openAfterMove()

    const event = await press('f', { metaKey: true })
    await settle(store)

    expect(event.defaultPrevented).toBe(false)
    expect(pageTitle(wrapper)).toBe('振替伝票')
    expectEditorKept(wrapper)

    await clickInEditor(wrapper, 'やめる')
    await settle(store)
    await press('f', { metaKey: true })
    await settle(store)

    expect(pageTitle(wrapper)).toBe('仕訳を検索')
  })
})

describe('変更の画面を開いたまま、帳簿が替わる', () => {
  it('同じ場所の帳簿を開き直すと、変更の画面を閉じて伝票の表を出し、打ちかけの値を保存しない', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage({ editOffice: withThreeBookmarks })
    await openEditor(wrapper, POWER.name)
    await typeName(wrapper, '架空の水道代')

    expect((await store.openLedger(folder)).ok).toBe(true)
    await settle(store)

    expect(isEditorOpen(wrapper)).toBe(false)
    expect(slipCount(wrapper)).toBe('全期間の伝票新規/5')
    expect(listedNames(wrapper)).toEqual(NAMES)
    expect((await readOffice(storage, folder)).bookmarks).toEqual([RENT, POWER, INCOME])
  })

  it('開き直して変更の画面が閉じたあとは、command + F で検索の画面へ移る', async () => {
    const { wrapper, store, folder } = await mountTransferPage({ editOffice: withThreeBookmarks })
    await openEditor(wrapper, POWER.name)

    expect((await store.openLedger(folder)).ok).toBe(true)
    await settle(store)
    expect(isEditorOpen(wrapper)).toBe(false)

    // 変更の画面が閉じるときに、command + F を止める登録もやめている
    await press('f', { metaKey: true })
    await settle(store)

    expect(textOf(wrapper.get('main').get('h1'))).toBe('仕訳を検索')
  })

  it('別の帳簿へ切り替わると、変更の画面を閉じ、どちらの帳簿のブックマークも変えない', async () => {
    const openRequests: ((folder: string) => void)[] = []
    const { wrapper, store, setup, storage, folder } = await mountTransferPage({
      editOffice: withThreeBookmarks,
      wrapStorage: (inner) => {
        const requests = storageWithOpenRequests(inner)
        openRequests.push(requests.request)
        return requests.storage
      },
    })
    const created = await setup.createLedger({ name: '架空の第二事業所', filing: 'blue', year: 2024 })
    if (!created.ok) throw new Error('帳簿を作れなかった')
    await openEditor(wrapper, POWER.name)
    await typeName(wrapper, '架空の水道代')

    openRequests[0](created.folder)
    await vi.waitFor(() => expect(store.folder.value).toBe(created.folder))
    await settle(store)

    // 帳簿を開くと出納帳が出る（要件定義.md 3章「開いた画面のタブ」）。振替伝票を開いても、変更の画面は残らない
    expect(textOf(wrapper.get('main').get('h1'))).toBe('出納帳')
    await openPage(wrapper, '振替伝票')
    await settle(store)
    expect(isEditorOpen(wrapper)).toBe(false)
    expect(slipCount(wrapper)).toBe('全期間の伝票新規/0')
    expect(listedNames(wrapper)).toEqual([])
    expect((await readOffice(storage, created.folder)).bookmarks).toEqual([])
    expect((await readOffice(storage, folder)).bookmarks).toEqual([RENT, POWER, INCOME])
  })
})

describe('option + ↑ / ↓ で並べ替える', () => {
  it.each<RowButton>(['選ぶ', '変更', '削除'])('行の「%s」のボタンで option + ↓ を押すと、1つ下へ動き、その行にフォーカスが残る', async (kind) => {
    const mounted = await mountTransferPage({ editOffice: withThreeBookmarks })
    const { wrapper, store, storage, folder } = mounted
    await focusRowButton(wrapper, POWER.name, kind)

    const event = await press('ArrowDown', { altKey: true })
    await settle(store)

    expect(event.defaultPrevented).toBe(true)
    expect(listedNames(wrapper)).toEqual([RENT.name, INCOME.name, POWER.name])
    expect((await readOffice(storage, folder)).bookmarks).toEqual([RENT, INCOME, POWER])
    expect(focusedBookmarkName(wrapper)).toBe(POWER.name)
    // 伝票は作らない
    expect(filledLines(wrapper)).toEqual([])
    expect((await readYear(storage, folder)).vouchers).toHaveLength(8)
  })

  it('option + ↑ で1つ上へ動き、続けて押すと、いちばん上で止まる', async () => {
    const mounted = await mountTransferPage({ editOffice: withThreeBookmarks })
    const { wrapper, store } = mounted
    await focusRowButton(wrapper, INCOME.name, '選ぶ')

    await press('ArrowUp', { altKey: true })
    await settle(store)
    expect(await bookmarkNamesInFile(mounted)).toEqual([RENT.name, INCOME.name, POWER.name])
    expect(listedNames(wrapper)).toEqual([RENT.name, INCOME.name, POWER.name])
    expect(focusedBookmarkName(wrapper)).toBe(INCOME.name)

    await press('ArrowUp', { altKey: true })
    await press('ArrowUp', { altKey: true })
    await settle(store)

    expect(await bookmarkNamesInFile(mounted)).toEqual([INCOME.name, RENT.name, POWER.name])
    expect(focusedBookmarkName(wrapper)).toBe(INCOME.name)
  })

  it.each<[string, string, string, { altKey?: boolean; shiftKey?: boolean; metaKey?: boolean }]>([
    ['いちばん上の行の option + ↑', RENT.name, 'ArrowUp', { altKey: true }],
    ['いちばん下の行の option + ↓', INCOME.name, 'ArrowDown', { altKey: true }],
    ['option を押さない ↓', RENT.name, 'ArrowDown', {}],
    ['command + option + ↓', RENT.name, 'ArrowDown', { altKey: true, metaKey: true }],
  ])('%sでは、並びを変えず、取り消しの1回分も積まない', async (_label, name, key, modifiers) => {
    const mounted = await mountTransferPage({ editOffice: withThreeBookmarks })
    const { wrapper, store } = mounted
    await focusRowButton(wrapper, name, '選ぶ')

    await press(key, modifiers)
    await settle(store)

    expect(listedNames(wrapper)).toEqual(NAMES)
    expect(await bookmarkNamesInFile(mounted)).toEqual(NAMES)
    expect(store.canUndo.value).toBe(false)
  })

  it.each<ComposingKind>(['isComposing', 'keyCode229'])('日本語の変換中の option + ↓（%s）では、並びを変えない', async (kind) => {
    const mounted = await mountTransferPage({ editOffice: withThreeBookmarks })
    const { wrapper, store } = mounted
    await focusRowButton(wrapper, RENT.name, '選ぶ')

    await pressComposing('ArrowDown', kind, { altKey: true })
    await settle(store)

    expect(await bookmarkNamesInFile(mounted)).toEqual(NAMES)
    expect(store.canUndo.value).toBe(false)
  })

  it('数字の印と control + 数字は、並べ替えたあとの順番に付く', async () => {
    const { wrapper, store } = await mountTransferPage({ editOffice: withThreeBookmarks })
    expect(NAMES.map((name) => shortcutOf(wrapper, name))).toEqual(['⌃1', '⌃2', '⌃3'])
    await focusRowButton(wrapper, INCOME.name, '選ぶ')
    await press('ArrowUp', { altKey: true })
    await press('ArrowUp', { altKey: true })
    await settle(store)

    expect([INCOME.name, RENT.name, POWER.name].map((name) => shortcutOf(wrapper, name))).toEqual(['⌃1', '⌃2', '⌃3'])
    await press('1', { ctrlKey: true })

    expect(filledLines(wrapper)).toEqual([['現金', '', '5000', '売上高', '', '5000', '架空の売上']])
  })

  it('command + Z で元の並びに戻り、shift + command + Z で並べ替えた並びになる', async () => {
    const mounted = await mountTransferPage({ editOffice: withThreeBookmarks })
    const { wrapper, store } = mounted
    await focusRowButton(wrapper, RENT.name, '選ぶ')
    await press('ArrowDown', { altKey: true })
    await settle(store)

    await press('z', { metaKey: true })
    await settle(store)
    expect(await bookmarkNamesInFile(mounted)).toEqual(NAMES)
    expect(listedNames(wrapper)).toEqual(NAMES)

    await press('z', { metaKey: true, shiftKey: true })
    await settle(store)
    expect(await bookmarkNamesInFile(mounted)).toEqual([POWER.name, RENT.name, INCOME.name])
  })

  it('確定済みの年度では、並びを変えない', async () => {
    const mounted = await mountTransferPage({ editYear: closeSampleYear, editOffice: withThreeBookmarks })
    const { wrapper, store } = mounted

    await pressOn(chooseButton(wrapper, RENT.name).element, 'ArrowDown', { altKey: true })
    await dragBookmark(wrapper, RENT.name, INCOME.name)
    await settle(store)

    expect(listedNames(wrapper)).toEqual(NAMES)
    expect(await bookmarkNamesInFile(mounted)).toEqual(NAMES)
  })
})

// 行の高さ（テストの中だけの値。happy-dom は配置を計算しないので、行の位置を決めて返す）
const ROW_HEIGHT = 32

// 一覧の行（ブックマークを選ぶボタンを入れている、一覧のすぐ下の要素）
function bookmarkRows(wrapper: VueWrapper): Element[] {
  const list = bookmarkList(wrapper).element
  return chooseButtons(wrapper).map((button) => {
    let row = button.element
    while (row.parentElement !== null && row.parentElement !== list) row = row.parentElement
    return row
  })
}

// 一覧の行と、その中の要素が、上から ROW_HEIGHT ずつ並んでいることにする
function layOutRows(wrapper: VueWrapper): void {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const index = bookmarkRows(wrapper).findIndex((row) => row.contains(this))
    const top = index === -1 ? 0 : index * ROW_HEIGHT
    const height = index === -1 ? 0 : ROW_HEIGHT
    return { x: 0, y: top, left: 0, top, right: 240, bottom: top + height, width: 240, height, toJSON: () => ({}) }
  })
}

type Point = { x: number; y: number }

function rowCenter(wrapper: VueWrapper, name: string): Point {
  return { x: 20, y: (listedNames(wrapper).indexOf(compact(name)) + 0.5) * ROW_HEIGHT }
}

async function pointer(target: Element, type: string, { x, y }: Point): Promise<void> {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }))
  await flushPromises()
}

// name の行を押したまま to へ動かす（まだ放さない）
async function holdBookmark(wrapper: VueWrapper, name: string, to: Point): Promise<Element> {
  layOutRows(wrapper)
  const source = chooseButton(wrapper, name).element
  await pointer(source, 'pointerdown', rowCenter(wrapper, name))
  await pointer(document.body, 'pointermove', to)
  return source
}

// 放す。ブラウザは、押し始めた要素の上で放すと、続けて click を送る
async function release(source: Element, to: Point): Promise<void> {
  // 間を空けずに送る
  await Promise.all([pointer(source, 'pointerup', to), pointer(source, 'click', to)])
}

async function dragBookmark(wrapper: VueWrapper, name: string, to: string | Point): Promise<void> {
  layOutRows(wrapper)
  const point = typeof to === 'string' ? rowCenter(wrapper, to) : to
  await release(await holdBookmark(wrapper, name, point), point)
}

// 一覧の、線と行の並び（線は '線'）
function rowsWithLine(wrapper: VueWrapper): string[] {
  const rows = bookmarkRows(wrapper)
  return Array.from(bookmarkList(wrapper).element.children).flatMap((child) => {
    if (child.classList.contains('drop-line')) return ['線']
    const at = rows.indexOf(child)
    return at === -1 ? [] : [listedNames(wrapper)[at]]
  })
}

describe('ドラッグで並べ替える', () => {
  it('行の左に、つかめることを示す点々の印がある', async () => {
    const { wrapper } = await mountTransferPage({ editOffice: withThreeBookmarks })

    expect(bookmarkRows(wrapper).map((row) => row.firstElementChild?.classList.contains('grip'))).toEqual([true, true, true])
  })

  it.each<[string, string, string | Point, string[]]>([
    ['いちばん上の行を、いちばん下の行', RENT.name, INCOME.name, [POWER.name, INCOME.name, RENT.name]],
    ['いちばん下の行を、いちばん上の行', INCOME.name, RENT.name, [INCOME.name, RENT.name, POWER.name]],
    ['いちばん上の行を、すぐ下の行', RENT.name, POWER.name, [POWER.name, RENT.name, INCOME.name]],
    ['いちばん上の行を、すぐ下の行の上の端', RENT.name, { x: 20, y: ROW_HEIGHT + 1 }, [POWER.name, RENT.name, INCOME.name]],
    ['いちばん下の行を、すぐ上の行の下の端', INCOME.name, { x: 20, y: ROW_HEIGHT * 2 - 1 }, [RENT.name, INCOME.name, POWER.name]],
    ['いちばん上の行を、一覧の下の空いた所', RENT.name, { x: 20, y: ROW_HEIGHT * 5 }, [POWER.name, INCOME.name, RENT.name]],
    ['いちばん下の行を、一覧の上', INCOME.name, { x: 20, y: -20 }, [INCOME.name, RENT.name, POWER.name]],
  ])('%sへ落とすと、その位置へ動き、伝票は作らない', async (_label, name, to, expected) => {
    const mounted = await mountTransferPage({ editOffice: withThreeBookmarks })
    const { wrapper, store, storage, folder } = mounted

    await dragBookmark(wrapper, name, to)
    await settle(store)

    expect(listedNames(wrapper)).toEqual(expected)
    expect(await bookmarkNamesInFile(mounted)).toEqual(expected)
    expect(filledLines(wrapper)).toEqual([])
    expect(slipCount(wrapper)).toBe('全期間の伝票新規/5')
    expect((await readYear(storage, folder)).vouchers).toHaveLength(8)
  })

  it('動かしている間は、持ち上げた行を薄くし、落とす位置に線を出す。放すと消える', async () => {
    const { wrapper } = await mountTransferPage({ editOffice: withThreeBookmarks })
    const isDragging = () => bookmarkRows(wrapper).map((row) => row.classList.contains('dragging'))
    layOutRows(wrapper)
    const to = rowCenter(wrapper, POWER.name)

    const source = await holdBookmark(wrapper, RENT.name, to)
    expect(isDragging()).toEqual([true, false, false])
    expect(rowsWithLine(wrapper)).toEqual([RENT.name, POWER.name, '線', INCOME.name].map(compact))

    await release(source, to)
    expect(isDragging()).toEqual([false, false, false])
    expect(rowsWithLine(wrapper)).not.toContain('線')
  })

  it.each<[string, Point]>([
    ['自分の行の中', { x: 60, y: ROW_HEIGHT / 2 }],
    ['一覧の左右の外', { x: 600, y: ROW_HEIGHT * 2.5 }],
  ])('%sで放すと、並びを変えず、伝票も作らず、取り消しの1回分も積まない', async (_label, to) => {
    const mounted = await mountTransferPage({ editOffice: withThreeBookmarks })
    const { wrapper, store } = mounted

    await dragBookmark(wrapper, RENT.name, to)
    await settle(store)

    expect(await bookmarkNamesInFile(mounted)).toEqual(NAMES)
    expect(filledLines(wrapper)).toEqual([])
    expect(store.canUndo.value).toBe(false)
  })

  it('esc を押すとやめる。そのまま放しても、並びを変えず、伝票も作らない', async () => {
    const mounted = await mountTransferPage({ editOffice: withThreeBookmarks })
    const { wrapper, store } = mounted
    layOutRows(wrapper)
    const to = rowCenter(wrapper, INCOME.name)
    const source = await holdBookmark(wrapper, RENT.name, to)

    await pressOn(document.body, 'Escape', {})
    expect(rowsWithLine(wrapper)).not.toContain('線')
    await release(source, to)
    await settle(store)

    expect(await bookmarkNamesInFile(mounted)).toEqual(NAMES)
    expect(filledLines(wrapper)).toEqual([])
  })

  it('ほとんど動かさずに放すと、ふつうに押したことになり、伝票を作る', async () => {
    const mounted = await mountTransferPage({ editOffice: withThreeBookmarks })
    const { wrapper } = mounted
    layOutRows(wrapper)
    const { x, y } = rowCenter(wrapper, INCOME.name)

    await dragBookmark(wrapper, INCOME.name, { x: x + 2, y: y + 1 })

    expect(filledLines(wrapper)).toEqual([['現金', '', '5000', '売上高', '', '5000', '架空の売上']])
    expect(await bookmarkNamesInFile(mounted)).toEqual(NAMES)
  })

  it('ドラッグでの並べ替えも、command + Z で戻る', async () => {
    const mounted = await mountTransferPage({ editOffice: withThreeBookmarks })
    const { wrapper, store } = mounted
    await dragBookmark(wrapper, RENT.name, INCOME.name)
    await settle(store)
    expect(await bookmarkNamesInFile(mounted)).toEqual([POWER.name, INCOME.name, RENT.name])

    await press('z', { metaKey: true })
    await settle(store)

    expect(await bookmarkNamesInFile(mounted)).toEqual(NAMES)
    expect(listedNames(wrapper)).toEqual(NAMES)
  })

  it('変更の画面を開いている間は、ドラッグしても並びを変えない', async () => {
    const mounted = await mountTransferPage({ editOffice: withThreeBookmarks })
    const { wrapper, store } = mounted
    await openEditor(wrapper, POWER.name)

    await dragBookmark(wrapper, RENT.name, INCOME.name)
    await settle(store)

    expect(await bookmarkNamesInFile(mounted)).toEqual(NAMES)
    expect(isEditorOpen(wrapper)).toBe(true)
  })
})
