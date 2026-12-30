// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import type { Voucher, YearFile } from '@core/model'
import type { LedgerStorage } from '../../src/storage/types'
import {
  activeFieldName,
  alertTexts,
  candidateTexts,
  clickRow,
  fieldIn,
  focusField,
  focusNewRow,
  isDraftRow,
  press,
  readSavedYear,
  rowContaining,
  rowText,
  settle,
  tableRows,
  typeAndTab,
  typeText,
} from './cashbookInput'
import { click, clickableByName, editYearFile, mountApp, selectedTabName, storageWithLedgers, tabs, textOf } from './mountApp'
import { ACCOUNT, TEST_YEAR, cashIncomeVoucher, yearFolderOf } from './support'
import { enterLine, openPage, slipLines } from './transferPage'

enableAutoUnmount(afterEach)

// 出納帳の、補助科目のある口座のタブと補助科目の欄（要件定義.md 5.1）。計算は core（tests/ledger-cashbook*.test.ts）で確かめ、
// ここでは、画面で入力・修正したときに、それらがつながって動くことを確かめる。
const NOW = () => new Date('2026-05-20T09:30:00+09:00')
const OFFICE = '架空の事業所'
const FOLDER = yearFolderOf(OFFICE, TEST_YEAR)

const DEPOSIT_ID = 'k_004' // 普通預金
const BANK_A_ID = 's_aaaaaaaaaaa1'
const BANK_B_ID = 's_aaaaaaaaaaa2'

const BANK_A_TAB = '普通預金/A銀行'

// 普通預金に A銀行（開始残高 800,000）と B銀行（0）を足し、現金の収入（no1）を1件入れる。
function withBanks(depositOpening: number): (year: YearFile) => YearFile {
  return (year) => ({
    ...year,
    accounts: year.accounts.map((account) =>
      account.id !== DEPOSIT_ID
        ? account
        : {
            ...account,
            opening: depositOpening,
            subAccounts: [
              { id: BANK_A_ID, name: 'A銀行', kana: 'AGINKOU', visible: true, opening: 800000 },
              { id: BANK_B_ID, name: 'B銀行', kana: 'BGINKOU', visible: true, opening: 0 },
            ],
          },
    ),
    lastVoucherNo: 1,
    vouchers: [cashIncomeVoucher('v_aaaaaaaaaaa1', 1)],
  })
}

async function mountBanks(...edits: ((year: YearFile) => YearFile)[]) {
  const storage = await storageWithLedgers([{ name: OFFICE, filing: 'blue', year: TEST_YEAR }])
  await editYearFile(storage, FOLDER, TEST_YEAR, (year) => edits.reduce((current, edit) => edit(current), year))
  const mounted = await mountApp(storage, NOW)
  await mounted.session.openBook(FOLDER)
  await flushPromises()
  return { ...mounted, storage }
}

// 分けていない開始残高が 200,000 ある帳簿
const SPLIT = withBanks(1000000)

async function openTab(wrapper: VueWrapper, name: string): Promise<void> {
  const found = tabs(wrapper).filter((tab) => textOf(tab).endsWith(name))
  if (found.length !== 1) throw new Error(`「${name}」のタブが${found.length}個ある（1個のはず）`)
  await click(found[0])
}

function tabNames(wrapper: VueWrapper): string[] {
  return tabs(wrapper).map(textOf)
}

function tableText(wrapper: VueWrapper): string {
  return tableRows(wrapper).map(rowText).join('')
}

async function savedVoucherByText(storage: LedgerStorage, text: string): Promise<Voucher> {
  const found = (await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers.filter((voucher) => voucher.lines[0]?.text === text)
  if (found.length !== 1) throw new Error(`摘要が「${text}」の伝票が${found.length}件ある（1件のはず）`)
  return found[0]
}

// Issue 旧#89。「（補助科目なし）」のタブは出さない（補助科目の無い行の扱いは tests/app/sub-account-placement.test.ts）。
describe('出納帳のタブ', () => {
  it('分けていない開始残高があっても、「（補助科目なし）」のタブは出さない', async () => {
    const { wrapper } = await mountBanks(SPLIT)

    expect(tabNames(wrapper)).toEqual(['⌘1現金', `⌘2${BANK_A_TAB}`])
    expect(tabNames(wrapper).some((name) => name.includes('（補助科目なし）'))).toBe(false)
  })

  it('「＋」の一覧にも出ない', async () => {
    const { wrapper } = await mountBanks(withBanks(800000))
    expect(tabNames(wrapper)).toEqual(['⌘1現金', `⌘2${BANK_A_TAB}`])

    await click(clickableByName(wrapper.get('main'), '出納帳を追加'))

    expect(wrapper.get('main').findAll('[role="menu"] button').map(textOf)).toEqual([
      '小口現金',
      '当座預金',
      '普通預金/B銀行',
      '定期積立',
      '定期預金',
      'その他の預金',
    ])
  })
})

describe('補助科目のある相手科目で、補助科目を選ばないとき', () => {
  it('入力途中の赤い行になって理由が出る。選ぶと確定する', async () => {
    const { wrapper, store, storage } = await mountBanks(SPLIT)
    await openTab(wrapper, '現金')
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('普通')
    expect(activeFieldName()).toBe('補助科目')
    expect(candidateTexts(wrapper)).toEqual(['AGINKOUA銀行', 'BGINKOUB銀行'])
    await press('Tab')
    await typeAndTab('架空の引き出し')
    await typeText('1000')
    await openTab(wrapper, BANK_A_TAB)
    await openTab(wrapper, '現金')
    await settle(store)

    expect(await savedVoucherByText(storage, '架空の引き出し')).toMatchObject({ draft: true, no: null })
    expect(isDraftRow(rowContaining(wrapper, '架空の引き出し'))).toBe(true)
    expect(alertTexts(wrapper)).toContain('補助科目を選んでください')

    await clickRow(rowContaining(wrapper, '架空の引き出し'))
    await focusField(fieldIn(rowContaining(wrapper, '架空の引き出し'), '補助科目'))
    await typeAndTab('A')
    await openTab(wrapper, BANK_A_TAB)
    await settle(store)

    expect(await savedVoucherByText(storage, '架空の引き出し')).toMatchObject({ draft: false })
    expect(tableText(wrapper)).toContain('架空の引き出し')
  })
})

describe('補助科目を選ばずに、補助科目の欄を離れたとき', () => {
  const REASON = '補助科目を選んでください'
  // 支出の欄を押す・表の外を押すなど、tab のほかの離れ方も同じ
  const LEAVING: [string, (wrapper: VueWrapper, row: () => Element) => Promise<unknown>][] = [
    ['tab', () => press('Tab')],
    ['shift + tab', () => press('Tab', { shiftKey: true })],
    ['ほかの欄を押す', (_wrapper, row) => focusField(fieldIn(row(), '支出'))],
  ]

  it.each(LEAVING)('出納帳の新しい行（%s）: 行を離れる前に赤くなり、いちばん下のまま。選ぶと消える', async (_name, leave) => {
    const { wrapper } = await mountBanks(SPLIT)
    await openTab(wrapper, '現金')
    await focusNewRow(wrapper)
    const editing = (): Element => tableRows(wrapper).at(-1) as Element
    await typeAndTab('1/3')
    await typeAndTab('普通')
    expect(activeFieldName()).toBe('補助科目')
    expect(isDraftRow(editing())).toBe(false)

    await leave(wrapper, editing)
    expect(fieldIn(editing(), '日付').value).toBe('1/3')
    expect(isDraftRow(editing())).toBe(true)
    expect(alertTexts(wrapper)).toEqual([REASON])

    await focusField(fieldIn(editing(), '補助科目'))
    await typeAndTab('A')
    expect(isDraftRow(editing())).toBe(false)
    expect(alertTexts(wrapper)).toEqual([])
  })

  it('出納帳の新しい行: 欄に戻っただけでは赤いまま。打ち始めると理由と赤い背景が消え、直さずに離れるとまた出る', async () => {
    const { wrapper } = await mountBanks(SPLIT)
    await openTab(wrapper, '現金')
    await focusNewRow(wrapper)
    const editing = (): Element => tableRows(wrapper).at(-1) as Element
    await typeAndTab('1/3')
    await typeAndTab('普通')
    await press('Tab')

    await focusField(fieldIn(editing(), '補助科目'))
    expect(isDraftRow(editing())).toBe(true)
    expect(alertTexts(wrapper)).toEqual([REASON])

    await typeText('A')
    expect(isDraftRow(editing())).toBe(false)
    expect(alertTexts(wrapper)).toEqual([])

    await typeText('')
    expect(isDraftRow(editing())).toBe(false)
    await focusField(fieldIn(editing(), '支出'))
    expect(isDraftRow(editing())).toBe(true)
    expect(alertTexts(wrapper)).toEqual([REASON])
  })

  it('相手科目を選び直したら、新しい科目の補助科目の欄を離れるまで赤くしない', async () => {
    const { wrapper } = await mountBanks(SPLIT)
    await openTab(wrapper, '現金')
    await focusNewRow(wrapper)
    const editing = (): Element => tableRows(wrapper).at(-1) as Element
    await typeAndTab('5/3')
    await typeAndTab('普通')
    await press('Tab')
    expect(isDraftRow(editing())).toBe(true)

    await focusField(fieldIn(editing(), '相手科目'))
    await typeAndTab('消耗')
    expect(isDraftRow(editing())).toBe(false)
    await focusField(fieldIn(editing(), '相手科目'))
    await typeAndTab('普通')
    expect(activeFieldName()).toBe('補助科目')
    expect(isDraftRow(editing())).toBe(false)
  })

  it('振替伝票の行: 伝票を離れる前に、その行が赤くなる。選ぶと消える', async () => {
    const { wrapper } = await mountBanks(SPLIT)
    await openPage(wrapper, '振替伝票')
    const line = (): Element => slipLines(wrapper)[0]
    await enterLine(wrapper, 0, '借方科目')
    await typeAndTab('普通')
    expect(isDraftRow(line())).toBe(false)

    await press('Tab')
    expect(isDraftRow(line())).toBe(true)
    expect(alertTexts(wrapper)).toEqual([REASON])

    await enterLine(wrapper, 0, '借方の補助科目')
    await typeAndTab('A')
    expect(isDraftRow(line())).toBe(false)
    expect(alertTexts(wrapper)).toEqual([])
  })
})

describe('補助科目の欄から、その場で補助科目を足す', () => {
  const NAME = '追加する補助科目の名前'
  const KANA = '追加する補助科目のKANA（入力用）'
  const formField = (wrapper: VueWrapper, label: string): HTMLInputElement => wrapper.get<HTMLInputElement>(`[aria-label="${label}"]`).element
  const hasForm = (wrapper: VueWrapper): boolean => wrapper.find(`[aria-label="${NAME}"]`).exists()
  const editing = (wrapper: VueWrapper): Element => tableRows(wrapper).at(-1) as Element

  async function openNewRow(counterpart: string) {
    const mounted = await mountBanks(SPLIT)
    await openTab(mounted.wrapper, '現金')
    await focusNewRow(mounted.wrapper)
    await typeAndTab('5/3')
    await typeAndTab(counterpart)
    return mounted
  }

  it('候補に無い名前で return を押すと、名前と KANA の欄が出て、return で足して選ばれる。金額が空でも足せ、行は赤くならない', async () => {
    const { wrapper, store, storage } = await openNewRow('普通')
    await typeText('C銀行')
    expect(candidateTexts(wrapper)).toEqual(['＋「C銀行」を追加'])
    await press('Enter')
    expect(formField(wrapper, NAME).value).toBe('C銀行')
    expect(document.activeElement).toBe(formField(wrapper, KANA))
    expect(isDraftRow(editing(wrapper))).toBe(false)

    await typeText('CGINKOU')
    await press('Enter')
    expect(hasForm(wrapper)).toBe(false)
    expect(activeFieldName()).toBe('補助科目')
    expect(fieldIn(editing(wrapper), '補助科目').value).toBe('C銀行')
    expect(isDraftRow(editing(wrapper))).toBe(false)

    await press('Tab')
    expect(activeFieldName()).toBe('摘要')
    await typeText('架空の引き出し')
    await focusField(fieldIn(editing(wrapper), '支出'))
    await typeText('100')
    await openTab(wrapper, BANK_A_TAB)
    await settle(store)
    const added = store.year.value?.accounts.find((account) => account.id === DEPOSIT_ID)?.subAccounts.at(-1)
    expect(added).toMatchObject({ name: 'C銀行', kana: 'CGINKOU', opening: 0 })
    expect(await savedVoucherByText(storage, '架空の引き出し')).toMatchObject({ draft: false, lines: [{ debit: { subAccountId: added?.id } }] })
  })

  it('補助科目がまだ無い勘定科目にも、KANA を空のまま足せる', async () => {
    const { wrapper, store } = await openNewRow('消耗')
    await focusField(fieldIn(editing(wrapper), '補助科目'))
    await typeText('テスト')
    await press('Enter')
    await press('Enter')
    expect(fieldIn(editing(wrapper), '補助科目').value).toBe('テスト')
    expect(store.year.value?.accounts.find((account) => account.id === ACCOUNT.supplies)?.subAccounts).toMatchObject([{ name: 'テスト', kana: '' }])
  })

  it('tab では足さない。esc でやめると、打った文字のまま欄に戻る', async () => {
    const { wrapper, store } = await openNewRow('普通')
    const count = () => store.year.value?.accounts.find((account) => account.id === DEPOSIT_ID)?.subAccounts.length
    await typeText('ZZZ')
    await press('Enter')
    await press('Escape')
    expect(hasForm(wrapper)).toBe(false)
    expect(activeFieldName()).toBe('補助科目')
    expect(fieldIn(editing(wrapper), '補助科目').value).toBe('ZZZ')
    await press('Tab')
    expect(count()).toBe(2)
    // 候補に無い文字が残っている欄には、その文字を出した理由を出す（Issue 旧#72 の13）
    expect(alertTexts(wrapper)).toEqual(['「ZZZ」という補助科目はありません'])
  })

  it('似た名前の候補があれば、その下に「追加」が出る。同じ名前なら出ない', async () => {
    const { wrapper } = await openNewRow('普通')
    await typeText('A')
    expect(candidateTexts(wrapper)).toEqual(['AGINKOUA銀行', '＋「A」を追加'])
    await typeText('A銀行')
    expect(candidateTexts(wrapper)).toEqual(['AGINKOUA銀行'])
  })

  it('KANA が半角の英字と数字でなければ、理由を出して足さない', async () => {
    const { wrapper } = await openNewRow('普通')
    await typeText('C銀行')
    await press('Enter')
    await typeText('シー')
    await press('Enter')
    expect(hasForm(wrapper)).toBe(true)
    expect(alertTexts(wrapper)).toEqual(['KANAは半角の英字と数字で入れてください'])
    // Issue 旧#73 の2。補助科目を足す窓の理由の文も、共通の赤い理由の文の形（base.css の .error-text。13px・500）
    expect(wrapper.findAll('[role="alert"]').map((alert) => alert.classes())).toEqual([expect.arrayContaining(['error-text'])])
  })

  // Issue 旧#72 の16。名前・KANA の欄を離れたときに、その欄だけを調べる（足さない）。return で足す動きは変えない
  it('KANA に使えない文字を入れて欄を離れると、足さずに、KANA の欄を赤い枠にして理由を出す。修正して離れると消える', async () => {
    const { wrapper, store } = await openNewRow('普通')
    const count = () => store.year.value?.accounts.find((account) => account.id === DEPOSIT_ID)?.subAccounts.length
    await typeText('C銀行')
    await press('Enter')
    await typeText('te-suto')

    // 窓の中の tab は、名前の欄へ移る
    await press('Tab')

    expect(document.activeElement).toBe(formField(wrapper, NAME))
    expect(count()).toBe(2)
    expect(formField(wrapper, KANA).classList.contains('has-error')).toBe(true)
    expect(formField(wrapper, NAME).classList.contains('has-error')).toBe(false)
    expect(alertTexts(wrapper)).toEqual(['KANAは半角の英字と数字で入れてください'])

    await focusField(formField(wrapper, KANA))
    await typeText('TESUTO')
    await press('Tab')

    expect(hasForm(wrapper)).toBe(true)
    expect(count()).toBe(2)
    expect(formField(wrapper, KANA).classList.contains('has-error')).toBe(false)
    expect(alertTexts(wrapper)).toEqual([])
  })

  it('名前を今ある補助科目と同じにして欄を離れると、足さずに、名前の欄を赤い枠にして理由を出す。空の欄では出さない', async () => {
    const { wrapper, store } = await openNewRow('普通')
    const count = () => store.year.value?.accounts.find((account) => account.id === DEPOSIT_ID)?.subAccounts.length
    await typeText('C銀行')
    await press('Enter')
    await focusField(formField(wrapper, NAME))
    // KANA は空のまま離れたので、何も出ない
    expect(alertTexts(wrapper)).toEqual([])
    await typeText('A銀行')

    await press('Tab')

    expect(document.activeElement).toBe(formField(wrapper, KANA))
    expect(count()).toBe(2)
    expect(formField(wrapper, NAME).classList.contains('has-error')).toBe(true)
    expect(alertTexts(wrapper)).toEqual(['同じ名前の補助科目があります'])

    await focusField(formField(wrapper, NAME))
    await typeText('')
    await press('Tab')

    expect(hasForm(wrapper)).toBe(true)
    expect(count()).toBe(2)
    expect(formField(wrapper, NAME).classList.contains('has-error')).toBe(false)
    expect(alertTexts(wrapper)).toEqual([])
  })

  it('振替伝票でも足せて、伝票は離れたことにならない', async () => {
    const { wrapper, store } = await mountBanks(SPLIT)
    await openPage(wrapper, '振替伝票')
    await enterLine(wrapper, 0, '借方科目')
    await typeAndTab('普通')
    await typeText('C銀行')
    await press('Enter')
    await press('Enter')
    expect(activeFieldName()).toBe('借方の補助科目')
    expect(slipLines(wrapper)[0].querySelectorAll('input')[1].value).toBe('C銀行')
    expect(isDraftRow(slipLines(wrapper)[0])).toBe(false)
    expect(store.year.value?.vouchers).toHaveLength(1)
  })
})

describe('値の入っている欄を押したとき', () => {
  // 本物のマウスと同じく、押した時点でフォーカスとカーソルの位置が決まってから、click が届く
  async function pressField(input: HTMLInputElement, caret: number): Promise<void> {
    input.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    input.focus()
    input.setSelectionRange(caret, caret)
    input.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flushPromises()
  }
  const selection = (input: HTMLInputElement) => [input.selectionStart, input.selectionEnd]

  it('出納帳では、入った1回目は全部選び、もう一度押すと押した位置にカーソルを置く', async () => {
    const { wrapper } = await mountBanks(SPLIT)
    await openTab(wrapper, '現金')
    await focusNewRow(wrapper)
    const input = fieldIn(tableRows(wrapper).at(-1) as Element, '支出')
    await focusField(input)
    await typeText('5500')
    await focusField(fieldIn(tableRows(wrapper).at(-1) as Element, '日付'))

    await pressField(input, 2)
    expect(selection(input)).toEqual([0, 4])
    await pressField(input, 2)
    expect(selection(input)).toEqual([2, 2])
  })

  it.each(['出納帳', '振替伝票'])('%sの日付の欄でも同じ', async (page) => {
    const { wrapper } = await mountBanks(SPLIT)
    if (page === '出納帳') await openTab(wrapper, '現金')
    await openPage(wrapper, page)
    if (page === '出納帳') await focusNewRow(wrapper)
    const date = () => wrapper.findAll<HTMLInputElement>('input[aria-label="日付"]').at(-1)?.element as HTMLInputElement
    await focusField(date())
    await typeText('5/3')
    await press('Tab')
    await pressField(date(), 1)
    expect(selection(date())).toEqual([0, 3])
    await pressField(date(), 1)
    expect(selection(date())).toEqual([1, 1])
  })

  it.each([
    ['出納帳', '相手科目', '消耗品費'],
    ['振替伝票', '借方科目', '消耗品費'],
  ])('%sの%sの欄でも同じ', async (page, label, name) => {
    const { wrapper } = await mountBanks(SPLIT)
    if (page === '出納帳') await openTab(wrapper, '現金')
    await openPage(wrapper, page)
    if (page === '出納帳') await focusNewRow(wrapper)
    else await enterLine(wrapper, 0, '借方科目')
    const field = (aria: string) => wrapper.findAll<HTMLInputElement>(`input[aria-label="${aria}"]`).at(-1)?.element as HTMLInputElement
    await focusField(field(label))
    await typeAndTab('消耗')
    await pressField(field(label), 1)
    expect(field(label).value).toBe(name)
    expect(selection(field(label))).toEqual([0, name.length])
    await pressField(field(label), 1)
    expect(selection(field(label))).toEqual([1, 1])
  })

  it('摘要は、押した位置にカーソルを置く', async () => {
    const { wrapper } = await mountBanks(SPLIT)
    await openTab(wrapper, '現金')
    await focusNewRow(wrapper)
    const input = fieldIn(tableRows(wrapper).at(-1) as Element, '摘要')
    await focusField(input)
    await typeText('架空の摘要')
    await focusField(fieldIn(tableRows(wrapper).at(-1) as Element, '日付'))
    await pressField(input, 2)
    expect(selection(input)).toEqual([2, 2])
  })

  it('入力していない行の金額を押して入ったときも、全部選ぶ', async () => {
    const { wrapper } = await mountBanks(SPLIT)
    await openTab(wrapper, '現金')
    const amountCell = tableRows(wrapper)
      .flatMap((row) => Array.from(row.children))
      .find((cell) => /^[\d,]{3,}$/.test(cell.textContent?.trim() ?? '')) as Element
    amountCell.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flushPromises()
    const input = document.activeElement as HTMLInputElement
    expect(['収入', '支出']).toContain(activeFieldName())
    expect(selection(input)).toEqual([0, input.value.length])
  })

  it('振替伝票でも同じ', async () => {
    const { wrapper } = await mountBanks(SPLIT)
    await openPage(wrapper, '振替伝票')
    await enterLine(wrapper, 0, '借方科目')
    await typeAndTab('消耗')
    const input = Array.from(slipLines(wrapper)[0].querySelectorAll('input')).find((item) => item.getAttribute('aria-label')?.includes('金額')) as HTMLInputElement
    await focusField(input)
    await typeText('5500')
    await focusField(slipLines(wrapper)[0].querySelectorAll('input')[0])
    await pressField(input, 2)
    expect(selection(input)).toEqual([0, 4])
    await pressField(input, 2)
    expect(selection(input)).toEqual([2, 2])
  })
})

describe('入力の途中でほかの画面へ移って戻ったとき', () => {
  const goTo = (wrapper: VueWrapper, name: string): Promise<void> => click(clickableByName(wrapper.get('nav'), name))
  const editing = (): Element => document.activeElement?.closest('.book-row') as Element
  // 本物のマウスでは、メニューを押し（pointerdown）、離した時点（click）で画面が替わる
  const pressMenu = async (wrapper: VueWrapper, name: string): Promise<void> => {
    clickableByName(wrapper.get('nav'), name).element.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await flushPromises()
    await goTo(wrapper, name)
  }

  it.each([
    ['メニューを押して', pressMenu],
    ['キーで', goTo],
  ])('%s移っても、同じタブの同じ行の同じ欄から、赤くせずに続けられる。打ちかけの値も残る', async (_name, move) => {
    const { wrapper, store, storage } = await mountBanks(SPLIT)
    await openTab(wrapper, BANK_A_TAB)
    await focusNewRow(wrapper)
    await typeAndTab('1/3')
    await focusField(fieldIn(editing(), '支出'))
    await typeText('1,00')
    await focusField(fieldIn(editing(), '相手科目'))
    await typeText('消耗')
    await move(wrapper, '勘定科目・補助科目')
    expect(store.year.value?.vouchers).toHaveLength(2)
    await goTo(wrapper, '出納帳')

    expect(selectedTabName(wrapper)).toContain('A銀行')
    expect(activeFieldName()).toBe('相手科目')
    // 続けて打っても打ちかけの文字が消えないよう、文字の終わりから始まる
    const resumedField = document.activeElement as HTMLInputElement
    expect([resumedField.selectionStart, resumedField.selectionEnd]).toEqual([2, 2])
    expect(tableRows(wrapper).filter(isDraftRow)).toEqual([])
    expect(['日付', '相手科目', '支出'].map((name) => fieldIn(editing(), name as '日付').value)).toEqual(['1/3', '消耗', '1,00'])

    await focusField(fieldIn(editing(), '支出'))
    await typeText('100')
    await focusField(fieldIn(editing(), '相手科目'))
    await typeAndTab('消耗')
    await typeText('架空の続き')
    await openTab(wrapper, '現金')
    await settle(store)
    expect(await savedVoucherByText(storage, '架空の続き')).toMatchObject({ draft: false, date: '2026-01-03' })
    expect(store.year.value?.vouchers).toHaveLength(2)
  })

  // Issue 旧#72 の3。画面の中身の外（メニュー・ヘッダー）を押したときは、ボタンを離すまで行を離れない。
  // 押した所へフォーカスが移るブラウザと同じに、押した時点でフォーカスも移す
  const holdDown = async (target: HTMLElement): Promise<void> => {
    target.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    target.focus()
    await flushPromises()
  }
  // 押したボタンを離す。離した時点の処理が、次のタイマーで動いても待てるようにする
  const release = async (target: HTMLElement): Promise<void> => {
    target.dispatchEvent(new Event('pointerup', { bubbles: true }))
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flushPromises()
  }
  const pageTitle = (wrapper: VueWrapper): string => textOf(wrapper.get('main h1'))

  it('メニューを押している間は、行を赤くせず、保存もしない。離すと画面が移り、入力途中の行として保存される。戻ると赤くなく同じ欄から続けられ、余白を押すと赤くなって理由が出る', async () => {
    const { wrapper, store, storage } = await mountBanks(SPLIT)
    await openTab(wrapper, '現金')
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('消耗')
    expect(activeFieldName()).toBe('摘要')
    const menu = clickableByName(wrapper.get('nav'), '振替伝票').element as HTMLElement

    await holdDown(menu)

    expect(pageTitle(wrapper)).toBe('出納帳')
    expect(tableRows(wrapper).filter(isDraftRow)).toEqual([])
    expect(alertTexts(wrapper)).toEqual([])
    expect(store.year.value?.vouchers).toHaveLength(1)

    await release(menu)
    await settle(store)

    expect(pageTitle(wrapper)).toBe('振替伝票')
    const saved = (await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers.filter((voucher) => voucher.date === '2026-05-03')
    expect(saved).toMatchObject([{ kind: 'cashbook', draft: true, no: null }])

    await goTo(wrapper, '出納帳')

    expect(tableRows(wrapper).filter(isDraftRow)).toEqual([])
    expect(alertTexts(wrapper)).toEqual([])
    expect(activeFieldName()).toBe('摘要')
    expect([fieldIn(editing(), '日付').value, fieldIn(editing(), '相手科目').value]).toEqual(['5/3', '消耗品費'])

    wrapper.get('main h1').element.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await flushPromises()

    expect(tableRows(wrapper).filter(isDraftRow)).toHaveLength(1)
    expect(alertTexts(wrapper)).toEqual(['金額を入れてください'])
  })

  it('画面が移らない所（ヘッダーのボタンの無い所）を押している間は、行を赤くしない。離すと、そこで行を離れて赤くなり理由が出る', async () => {
    const { wrapper, store } = await mountBanks(SPLIT)
    await openTab(wrapper, '現金')
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('消耗')
    const header = wrapper.get('header').element as HTMLElement

    await holdDown(header)

    expect(tableRows(wrapper).filter(isDraftRow)).toEqual([])
    expect(alertTexts(wrapper)).toEqual([])
    expect(store.year.value?.vouchers).toHaveLength(1)

    await release(header)

    expect(pageTitle(wrapper)).toBe('出納帳')
    expect(tableRows(wrapper).filter(isDraftRow)).toHaveLength(1)
    expect(alertTexts(wrapper)).toEqual(['金額を入れてください'])
    expect(store.year.value?.vouchers).toHaveLength(2)
  })

  it('余白を押して赤くなった行は、画面を移って戻っても赤いまま', async () => {
    const { wrapper } = await mountBanks(SPLIT)
    await openTab(wrapper, '現金')
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    wrapper.get('main h1').element.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await flushPromises()
    expect(tableRows(wrapper).filter(isDraftRow)).toHaveLength(1)
    await pressMenu(wrapper, '勘定科目・補助科目')
    await goTo(wrapper, '出納帳')
    expect(tableRows(wrapper).filter(isDraftRow)).toHaveLength(1)
  })

  it('移った先の画面で補助科目を足して戻ると、その補助科目を選んで続けられる', async () => {
    const { wrapper, store } = await mountBanks(SPLIT)
    await openTab(wrapper, '現金')
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('普通')
    await pressMenu(wrapper, '勘定科目・補助科目')
    store.changeAccounts({ type: 'addSubAccount', accountId: DEPOSIT_ID, name: 'C銀行', kana: '', opening: 0 })
    await goTo(wrapper, '出納帳')
    expect(activeFieldName()).toBe('補助科目')
    expect(candidateTexts(wrapper)).toContain('C銀行')
  })

  it('離れている間に行が取り消しで無くなったら、普通の出納帳が出る', async () => {
    const { wrapper, store } = await mountBanks(SPLIT)
    await openTab(wrapper, '現金')
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await pressMenu(wrapper, '勘定科目・補助科目')
    store.undo()
    await goTo(wrapper, '出納帳')
    expect(store.year.value?.vouchers).toHaveLength(1)
    expect(document.activeElement?.closest('.book-row') ?? null).toBeNull()
  })
})
