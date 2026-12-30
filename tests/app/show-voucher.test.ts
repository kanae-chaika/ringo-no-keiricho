// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import type { DraftVoucherEntry, Voucher, VoucherEntry, YearFile } from '@core/model'
import { withLastVoucherNo } from '../fixtures/lastVoucherNo'
import { accountByName, draftVoucher } from '../fixtures/inputBook'
import { ACCOUNT, SUB_ACCOUNT } from '../fixtures/sampleBook'
import { activeField, activeFieldName, alertTexts, clickRow, confirmComposition, fieldIn, focusField, focusNewRow, isDraftRow, newRow, rowContaining, settle, startComposing, tableRows, typeAndTab, typeText } from './cashbookInput'
import type { FieldName } from './cashbookInput'
import { click, clickableByName, compact, selectedTabName, textOf } from './mountApp'
import type { mountApp } from './mountApp'
import { cardFieldIn, editingCardRow, hasEditingCardRow } from './cardPage'
import { closeSampleYear, readYear } from './transferLedger'
import { choosePeriod, enterLine, filledLines, mountSampleBook, openPage, periodText, selectTab, slipCount, voucherByText } from './transferPage'

enableAutoUnmount(afterEach)

// 伝票を入力した画面で開く移動（session.showVoucher）を、本物の store と画面で確かめる。
// 入口の画面（仕訳日記帳の行など）からの操作は各画面のテストで確かめ、ここでは移動の関数を直に呼ぶ。
//
// 見本の帳簿（2024年）: 出納帳の先頭のタブは現金。
//   no1 出納帳 1/20「1月分」（普通預金 / A銀行）/ no2 振替「家賃」/ no6 取り込み / no7 按分 / no8 減価償却
const CASH_TAB = '現金'
const BANK_A = '普通預金 / A銀行'
const BANK_B = '普通預金 / B銀行'
const FIRST = { voucherId: 'v_4k8m2x6c1v9n', kind: 'cashbook' } as const
const RENT = { voucherId: 'v_7m3x9c2v5n1k', kind: 'transfer' } as const
const RENT_LINE = ['地代家賃', '', '70000', '普通預金', 'A銀行', '70000', '家賃']
const IMPORT_LINE = ['普通預金', 'B銀行', '110000', '売上高', '', '110000', '見本商店']

const ADDED_ID = 'v_aaaaaaaaaaa1'
const ADDED = { voucherId: ADDED_ID, kind: 'cashbook' } as const
const ADDED_TEXT = '架空の足した行'

type Session = Awaited<ReturnType<typeof mountApp>>['session']

let scrollIntoView: MockInstance<Element['scrollIntoView']>

beforeEach(() => {
  scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
})
afterEach(() => {
  scrollIntoView.mockRestore()
})

async function show(session: Session, target: Parameters<Session['showVoucher']>[0]): Promise<void> {
  session.showVoucher(target)
  await flushPromises()
}

const pageTitle = (wrapper: VueWrapper): string => textOf(wrapper.get('main').get('h1'))

function expectSelectedTab(wrapper: VueWrapper, name: string): void {
  expect(selectedTabName(wrapper).endsWith(compact(name))).toBe(true)
}

// 入力できる状態の行（入力の欄がある行）
const editingRows = (wrapper: VueWrapper): Element[] => tableRows(wrapper).filter((row) => row.querySelector('input') !== null)

function expectScrolledTo(row: Element): void {
  const scrolled = scrollIntoView.mock.contexts as Element[]
  expect(scrolled.length).toBeGreaterThan(0)
  expect(scrolled.every((element) => row.contains(element))).toBe(true)
}

// 出納帳で、その伝票の行が、押したときと同じ状態で見えている
function expectEditing(wrapper: VueWrapper, tab: string, text: string): void {
  expect(pageTitle(wrapper)).toBe('出納帳')
  expectSelectedTab(wrapper, tab)
  expect(periodText(wrapper)).toContain('全期間')
  const row = rowContaining(wrapper, text)
  expect(editingRows(wrapper)).toEqual([row])
  expect(fieldIn(row, '摘要').value).toBe(text)
  expect(activeFieldName()).toBe('日付')
  expectScrolledTo(row)
}

// 入力途中の伝票の行が、赤い行と理由を出したまま、直す欄にカーソルのある状態で見えている
function expectFixing(wrapper: VueWrapper, tab: string, text: string, field: FieldName): void {
  expect(pageTitle(wrapper)).toBe('出納帳')
  expectSelectedTab(wrapper, tab)
  expect(periodText(wrapper)).toContain('全期間')
  const row = rowContaining(wrapper, text)
  expect(editingRows(wrapper)).toEqual([row])
  expect(isDraftRow(row)).toBe(true)
  expect(row.querySelector('.alert')).not.toBeNull()
  expect(activeFieldName()).toBe(field)
  expect(activeField().classList.contains('has-error')).toBe(true)
  expectScrolledTo(row)
}

// 普通に出納帳を開いたときと同じ
function expectPlainCashbook(wrapper: VueWrapper): void {
  expect(pageTitle(wrapper)).toBe('出納帳')
  expectSelectedTab(wrapper, CASH_TAB)
  expect(periodText(wrapper)).toContain('全期間')
  expect(editingRows(wrapper)).toEqual([])
}

function entryOf(accountId: string, accountName: string, amount: number, sub: { id: string; name: string } | null = null): VoucherEntry {
  return { accountId, accountName, subAccountId: sub?.id ?? null, subAccountName: sub?.name ?? null, amount }
}

const bankB = (amount: number): VoucherEntry => entryOf(ACCOUNT.ordinaryDeposit, '普通預金', amount, { id: SUB_ACCOUNT.bankB, name: 'B銀行' })
const bankA = (amount: number): VoucherEntry => entryOf(ACCOUNT.ordinaryDeposit, '普通預金', amount, { id: SUB_ACCOUNT.bankA, name: 'A銀行' })

const withVoucher =
  (voucherOf: (year: YearFile) => Voucher) =>
  (year: YearFile): YearFile =>
    withLastVoucherNo({ ...year, vouchers: [...year.vouchers, voucherOf(year)] })

// no1 の伝票の、ID・番号・行だけを替えた、確定した出納帳の伝票
function confirmed(debit: VoucherEntry, credit: VoucherEntry) {
  return withVoucher((year) => {
    const base = year.vouchers[0]
    return { ...base, id: ADDED_ID, no: 9, date: '2024-11-20', draft: false, lines: [{ debit, credit, text: ADDED_TEXT }] } as Voucher
  })
}

function drafted(date: string | null, debit: DraftVoucherEntry, credit: DraftVoucherEntry) {
  return withVoucher(() => draftVoucher({ id: ADDED_ID, no: 9, date }, debit, credit, ADDED_TEXT))
}

const NO_ACCOUNT = { accountId: null, accountName: null, subAccountId: null, subAccountName: null } as const

describe('出納帳の伝票', () => {
  it('ほかの画面から、伝票のタブを全期間で出し、その行を入力できる状態にして、見える位置までスクロールする', async () => {
    const { wrapper, session } = await mountSampleBook()
    await openPage(wrapper, '勘定科目・補助科目')

    await show(session, FIRST)

    expectEditing(wrapper, BANK_A, '1月分')
  })

  it('出納帳の別のタブ・別の期間を出しているときも、同じように出す', async () => {
    const { wrapper, session } = await mountSampleBook()
    await selectTab(wrapper, BANK_B)
    await choosePeriod(wrapper, '5月')

    await show(session, FIRST)

    expectEditing(wrapper, BANK_A, '1月分')
  })

  it('出した伝票を離れて、同じ伝票をもう一度指定しても、また出す', async () => {
    const { wrapper, session } = await mountSampleBook()
    await show(session, FIRST)
    await selectTab(wrapper, CASH_TAB)
    scrollIntoView.mockClear()

    await show(session, FIRST)

    expectEditing(wrapper, BANK_A, '1月分')
  })

  it('出納帳で入力している行は、1回だけ保存してから、指定の伝票を出す', async () => {
    const { wrapper, session, store, storage, folder } = await mountSampleBook()
    await selectTab(wrapper, CASH_TAB)
    await focusNewRow(wrapper)
    await typeAndTab('12/1')
    await typeAndTab('消耗品費')
    await focusField(fieldIn(newRow(wrapper), '摘要'))
    await typeText('架空の封筒')
    await focusField(fieldIn(newRow(wrapper), '支出'))
    await typeText('500')

    await show(session, FIRST)
    await settle(store)

    expectEditing(wrapper, BANK_A, '1月分')
    const saved = await readYear(storage, folder)
    expect(saved.vouchers).toHaveLength(9)
    expect(voucherByText(saved, '架空の封筒')).toMatchObject({ kind: 'cashbook', draft: false, lines: [{ credit: { accountId: ACCOUNT.cash, amount: 500 } }] })
    expect(saved.history).toEqual([])
  })

  it('確定済みの年度では、行が見えるだけで、入力できる状態にしない', async () => {
    const { wrapper, session } = await mountSampleBook({ editYear: closeSampleYear })

    await show(session, FIRST)

    expectSelectedTab(wrapper, BANK_A)
    expect(periodText(wrapper)).toContain('全期間')
    expect(editingRows(wrapper)).toEqual([])
    expectScrolledTo(rowContaining(wrapper, '1月分'))
  })

  it('口座の間の振替は、どちらかの口座のタブに、入力できる状態で出す', async () => {
    const { wrapper, session } = await mountSampleBook({ editYear: confirmed(bankB(3000), bankA(3000)) })

    await show(session, ADDED)

    expect([BANK_A, BANK_B].map(compact).some((name) => selectedTabName(wrapper).endsWith(name))).toBe(true)
    const row = rowContaining(wrapper, ADDED_TEXT)
    expect(editingRows(wrapper)).toEqual([row])
    expectScrolledTo(row)
  })

  it('ほかに使っていない口座の伝票も、その口座のタブに出す', async () => {
    const { wrapper, session } = await mountSampleBook({
      editYear: (year) => {
        const account = accountByName(year, '当座預金')
        return confirmed(entryOf(ACCOUNT.supplies, '消耗品費', 400), entryOf(account.id, account.name, 400))(year)
      },
    })

    await show(session, ADDED)

    expectEditing(wrapper, '当座預金', ADDED_TEXT)
  })
})

describe('開いただけで、伝票も履歴も変わらない', () => {
  const VOUCHERS: [string, FieldName | null, (year: YearFile) => YearFile][] = [
    ['相手科目と金額の無い入力途中の', '日付', drafted(null, { ...NO_ACCOUNT, amount: null }, { ...bankB(1), amount: null })],
    // 入力の行から作り直すと、相手の側だけにある金額が消える
    ['相手の側だけに金額のある入力途中の', '相手科目', drafted('2024-11-20', { ...NO_ACCOUNT, amount: 700 }, { ...bankB(1), amount: null })],
    ['口座の側だけに金額のある入力途中の', '相手科目', drafted('2024-11-20', { ...NO_ACCOUNT, amount: null }, bankB(700))],
    ['確定した', null, confirmed(entryOf(ACCOUNT.supplies, '消耗品費', 400), bankB(400))],
  ]

  // 離れ方ごとに、保存する入口が違う
  const LEAVES: [string, (wrapper: VueWrapper) => Promise<void>][] = [
    ['ほかの画面へ移る', (wrapper) => openPage(wrapper, '振替伝票')],
    ['ほかの行を押す', (wrapper) => clickRow(newRow(wrapper))],
  ]

  describe.each(VOUCHERS)('%s伝票', (_label, field, editYear) => {
    it.each(LEAVES)('行を入力できる状態で出し、%sと、元のまま残る', async (_leave, leave) => {
      const { wrapper, session, store, storage, folder } = await mountSampleBook({ editYear })
      const before = await readYear(storage, folder)

      await show(session, ADDED)
      if (field === null) expectEditing(wrapper, BANK_B, ADDED_TEXT)
      else expectFixing(wrapper, BANK_B, ADDED_TEXT, field)
      await leave(wrapper)
      await settle(store)

      const after = await readYear(storage, folder)
      expect(after.vouchers).toEqual(before.vouchers)
      expect(after.history).toEqual(before.history)
    })
  })

  it.each(['abc', '0'])('読めない金額（%s）も、打ち直し始めると理由と赤い背景が消え、直さずに離れるとまた出る', async (wrong) => {
    const { wrapper, session } = await mountSampleBook({ editYear: drafted('2024-11-20', { ...NO_ACCOUNT, amount: null }, bankB(700)) })
    await show(session, ADDED)
    const isRed = () => editingRows(wrapper).some(isDraftRow)
    await typeAndTab('消耗品費')
    const expense = () => fieldIn(editingRows(wrapper)[0], '支出')
    await focusField(expense())
    await typeText(wrong)
    await focusField(fieldIn(editingRows(wrapper)[0], '摘要'))
    const before = alertTexts(wrapper)
    expect(before).toHaveLength(1)
    expect(isRed()).toBe(true)

    await focusField(expense())
    expect(alertTexts(wrapper)).toEqual(before)
    await typeText(`${wrong}x`)
    expect(alertTexts(wrapper)).toEqual([])
    expect(isRed()).toBe(false)

    await focusField(fieldIn(editingRows(wrapper)[0], '摘要'))
    expect(alertTexts(wrapper)).toHaveLength(1)
    expect(isRed()).toBe(true)
  })

  it('入力途中の行は、直し終わるまで赤いままで、理由は残りの欄に合わせて変わる。打ちかけの日付は間違いにしない', async () => {
    const { wrapper, session, store, storage, folder } = await mountSampleBook({ editYear: drafted(null, { ...NO_ACCOUNT, amount: null }, bankB(700)) })
    await show(session, ADDED)
    const alerts = () => alertTexts(wrapper).filter((text) => text.includes('入れてください'))
    const isRed = () => editingRows(wrapper).some(isDraftRow)
    expect(alerts()).toEqual(['日付・相手科目を入れてください'])

    await typeText('11/')
    expect(alerts()).toEqual(['相手科目を入れてください'])
    await typeAndTab('11/20')
    expect(isRed()).toBe(true)
    // 残りのエラーが相手科目だけなら、打ち始めると赤い背景も消え、直さずに離れるとまた出る
    await typeText('ほげほげ')
    expect(alerts()).toEqual([])
    expect(isRed()).toBe(false)
    // tab で離れると前の行の値が入るので、ほかの欄を押して離れる
    await typeText('')
    await focusField(fieldIn(editingRows(wrapper)[0], '摘要'))
    expect(isRed()).toBe(true)
    // 日本語入力の変換を確定する前でも同じ
    await focusField(fieldIn(editingRows(wrapper)[0], '相手科目'))
    await startComposing('ほげ')
    expect(alerts()).toEqual([])
    expect(isRed()).toBe(false)
    await confirmComposition()
    await typeText('')
    await focusField(fieldIn(editingRows(wrapper)[0], '摘要'))
    expect(alerts()).toEqual(['相手科目を入れてください'])
    expect(isRed()).toBe(true)
    await focusField(fieldIn(editingRows(wrapper)[0], '相手科目'))
    await typeAndTab('消耗品費')
    expect(alerts()).toEqual([])
    expect(isRed()).toBe(false)

    await openPage(wrapper, '振替伝票')
    await settle(store)
    expect(voucherByText(await readYear(storage, folder), ADDED_TEXT)).toMatchObject({ draft: false, date: '2024-11-20' })
  })

  it('出した行に手を入れて離れると、保存する', async () => {
    const { wrapper, session, store, storage, folder } = await mountSampleBook()
    await show(session, FIRST)
    await focusField(fieldIn(rowContaining(wrapper, '1月分'), '摘要'))
    await typeText('架空の2月分')

    await openPage(wrapper, '振替伝票')
    await settle(store)

    const saved = await readYear(storage, folder)
    expect(saved.vouchers.find((voucher) => voucher.id === FIRST.voucherId)).toMatchObject({ no: 1, lines: [{ text: '架空の2月分' }] })
    expect(saved.history.map((entry) => entry.action)).toEqual(['edit'])
  })
})

describe('振替伝票の画面で出す伝票', () => {
  it('入力途中の伝票は、赤いまま理由を出して、最初の直す欄にカーソルを置く。確定した伝票には置かない', async () => {
    const { wrapper, session, store } = await mountSampleBook()
    const sample = store.year.value?.vouchers.find((voucher) => voucher.draft)
    if (sample === undefined) throw new Error('見本の帳簿に入力途中の伝票がない')
    await show(session, RENT)
    expect(wrapper.get('main').element.contains(document.activeElement)).toBe(false)

    await openPage(wrapper, '摘要')
    await show(session, { voucherId: sample.id, kind: 'transfer' })
    expect(document.activeElement?.getAttribute('aria-label')).toBe('借方科目')
    expect(document.activeElement?.classList.contains('has-error')).toBe(true)
    expect(wrapper.find('.lines.draft').exists()).toBe(true)
    expect(alertTexts(wrapper).some((text) => text.includes('借方科目を入れてください'))).toBe(true)
  })

  it.each([
    ['振替', RENT, RENT_LINE, '全期間の伝票1/5'],
    ['取り込み', { voucherId: 'v_1k6m3x8c4v2n', kind: 'import' }, IMPORT_LINE, '全期間の伝票2/5'],
    ['按分', { voucherId: 'v_6v2n8m4x1c7k', kind: 'allocation' }, ['事業主貸', '', '49000', '地代家賃', '', '49000', '家賃の家事分'], '全期間の伝票4/5'],
    ['減価償却', { voucherId: 'v_3m9x5c1v6n8k', kind: 'depreciation' }, ['減価償却費', '', '60000', '工具器具備品', '', '60000', 'ノートパソコン'], '全期間の伝票5/5'],
  ] as const)('%sの伝票を、振替伝票の画面に全期間で出す', async (_label, target, line, count) => {
    const { wrapper, session } = await mountSampleBook()

    await show(session, target)

    expect(pageTitle(wrapper)).toBe('振替伝票')
    expect(filledLines(wrapper)[0]).toEqual(line)
    expect(slipCount(wrapper)).toBe(count)
  })

  it('振替伝票の画面で別の月を選んでいたときも、指定の伝票を全期間で出す', async () => {
    const { wrapper, session } = await mountSampleBook()
    await openPage(wrapper, '振替伝票')
    await choosePeriod(wrapper, '3月')
    await openPage(wrapper, '仕訳日記帳')

    await show(session, RENT)

    expect(filledLines(wrapper)[0]).toEqual(RENT_LINE)
    expect(slipCount(wrapper)).toBe('全期間の伝票1/5')
  })

  it('振替伝票の画面にいるときも、入力している伝票を1回だけ保存してから、指定の伝票を出す', async () => {
    const { wrapper, session, store, storage, folder } = await mountSampleBook()
    await show(session, RENT)
    await enterLine(wrapper, 0, '摘要')
    await typeText('架空の家賃')

    await show(session, { voucherId: 'v_1k6m3x8c4v2n', kind: 'import' })
    await settle(store)

    expect(filledLines(wrapper)).toEqual([IMPORT_LINE])
    const saved = await readYear(storage, folder)
    expect(saved.vouchers).toHaveLength(8)
    expect(saved.vouchers.find((voucher) => voucher.id === RENT.voucherId)?.lines[0].text).toBe('架空の家賃')
    expect(saved.history).toHaveLength(1)
  })
})

// カードの利用はカードの画面のその行を、引き落としはそのカードのタブを開く（order の回答22）。
// 開いた行・タブの見え方は、カードの画面のテストで確かめる
describe('カードの伝票', () => {
  it.each([
    ['カードの利用', { voucherId: 'v_9n5m1x7c3v8k', kind: 'cardUse' }],
    ['カードの引き落とし', { voucherId: 'v_5x1c9v3n7m2k', kind: 'cardPayment' }],
  ] as const)('%sの伝票を指定すると、カードの画面へ移る', async (_label, target) => {
    const { wrapper, session } = await mountSampleBook()
    await selectTab(wrapper, BANK_B)

    await show(session, target)

    expect(pageTitle(wrapper)).toBe('カード')
  })

  // 見本の帳簿の Aカード には利用（サーバー代）と引き落とし（4/30）がある。
  // カードの並びを逆にして、カードの画面を開いたときの初めのタブを Bカード にし、指定でタブが変わることを見る
  async function mountOnPrivateCardTab() {
    const mounted = await mountSampleBook({ editOffice: (office) => ({ ...office, cards: [...office.cards].reverse() }) })
    await openPage(mounted.wrapper, 'カード')
    expect(selectedTabName(mounted.wrapper).endsWith(compact('Bカード'))).toBe(true)
    await openPage(mounted.wrapper, '仕訳日記帳')
    return mounted
  }

  it('利用の伝票では、そのカードのタブを選び、その利用の行を入力の状態で開く', async () => {
    const { wrapper, session } = await mountOnPrivateCardTab()

    await show(session, { voucherId: 'v_9n5m1x7c3v8k', kind: 'cardUse' })

    expect(selectedTabName(wrapper).endsWith(compact('Aカード'))).toBe(true)
    expect(cardFieldIn(editingCardRow(wrapper), '摘要').value).toBe('サーバー代')
  })

  // サーバー代の利用日は3月5日。カードの画面で5月を選んでいても、全期間で出す
  it('カードの画面で別の月を選んでいたときも、利用の行を全期間で開く', async () => {
    const { wrapper, session } = await mountSampleBook()
    await openPage(wrapper, 'カード')
    await choosePeriod(wrapper, '5月')
    await openPage(wrapper, '仕訳日記帳')

    await show(session, { voucherId: 'v_9n5m1x7c3v8k', kind: 'cardUse' })

    expect(periodText(wrapper)).toContain('全期間')
    expect(cardFieldIn(editingCardRow(wrapper), '摘要').value).toBe('サーバー代')
  })

  it('引き落としの伝票では、そのカードのタブを選び、行は開かない', async () => {
    const { wrapper, session } = await mountOnPrivateCardTab()

    await show(session, { voucherId: 'v_5x1c9v3n7m2k', kind: 'cardPayment' })

    expect(selectedTabName(wrapper).endsWith(compact('Aカード'))).toBe(true)
    expect(hasEditingCardRow(wrapper)).toBe(false)
  })
})

describe('帳簿に無い伝票', () => {
  it('ほかの画面から出納帳の伝票を指定すると、普通に出納帳を開いたときと同じになる', async () => {
    const { wrapper, session } = await mountSampleBook()
    await openPage(wrapper, '勘定科目・補助科目')

    await show(session, { voucherId: 'v_zzzzzzzzzzzz', kind: 'cashbook' })

    expectPlainCashbook(wrapper)
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('振替伝票の画面で別の伝票を出しているときも、前の伝票を残さず、空の新しい伝票を出す', async () => {
    const { wrapper, session } = await mountSampleBook()
    await show(session, RENT)

    await show(session, { voucherId: 'v_zzzzzzzzzzzz', kind: 'transfer' })

    expect(pageTitle(wrapper)).toBe('振替伝票')
    expect(filledLines(wrapper)).toEqual([])
    expect(slipCount(wrapper)).toBe('全期間の伝票新規/5')
  })
})

describe('指定は1回だけ', () => {
  async function mountAndShow() {
    const mounted = await mountSampleBook()
    await openPage(mounted.wrapper, '勘定科目・補助科目')
    await show(mounted.session, FIRST)
    expectEditing(mounted.wrapper, BANK_A, '1月分')
    return mounted
  }

  // 指定で移ったタブと期間は、出納帳のタブの覚えた値として残る（要件定義.md 3章「開いた画面のタブ」）。指定の行は、もう入力の状態にしない
  function expectRequestDone(wrapper: VueWrapper): void {
    expect(pageTitle(wrapper)).toBe('出納帳')
    expectSelectedTab(wrapper, BANK_A)
    expect(periodText(wrapper)).toContain('全期間')
    expect(editingRows(wrapper)).toEqual([])
  }

  it('メニューからほかの画面へ移り、出納帳を開くと、指定で移ったタブのまま、行は入力の状態にならない', async () => {
    const { wrapper } = await mountAndShow()

    await openPage(wrapper, '振替伝票')
    scrollIntoView.mockClear()
    await openPage(wrapper, '出納帳')

    expectRequestDone(wrapper)
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('「戻る」のあとに「進む」で開くと、指定で移ったタブのまま、行は入力の状態にならない', async () => {
    const { wrapper } = await mountAndShow()
    const header = wrapper.get('header')

    await click(clickableByName(header, '戻る'))
    expect(pageTitle(wrapper)).toBe('勘定科目・補助科目')
    scrollIntoView.mockClear()
    await click(clickableByName(header, '進む'))

    expectRequestDone(wrapper)
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  // ここから下は、出納帳を出したまま帳簿だけが変わる
  it('出納帳を出したまま同じ帳簿を開き直すと、普通の出納帳になる', async () => {
    const { wrapper, session, folder } = await mountAndShow()

    await session.openBook(folder)
    await flushPromises()

    expectPlainCashbook(wrapper)
  })

  it('出納帳を出したまま別の帳簿へ切り替え、元の帳簿に戻しても、前の指定のタブと行は残らない', async () => {
    const { wrapper, session, setup, folder } = await mountAndShow()
    const created = await setup.createLedger({ name: '架空の第二事業所', filing: 'blue', year: 2024 })
    if (!created.ok) throw new Error('帳簿を作れなかった')

    await session.openBook(created.folder)
    await flushPromises()
    expectPlainCashbook(wrapper)
    await session.openBook(folder)
    await flushPromises()

    expectPlainCashbook(wrapper)
  })

  it('指定のあとに自分で選んだタブも、同じ帳簿を開き直すと残らず、普通の出納帳になる', async () => {
    const { wrapper, session, folder } = await mountAndShow()
    await selectTab(wrapper, BANK_B)
    await choosePeriod(wrapper, '5月')

    await session.openBook(folder)
    await flushPromises()

    expectPlainCashbook(wrapper)
  })
})

// 振替伝票の画面へ出した指定も、1回だけ。開き直すと、指定した伝票ではなく空の新しい伝票が出る
describe('振替伝票の画面への指定は1回だけ', () => {
  async function mountAndShowRent() {
    const mounted = await mountSampleBook()
    await show(mounted.session, RENT)
    expect(filledLines(mounted.wrapper)[0]).toEqual(RENT_LINE)
    return mounted
  }

  function expectNewSlip(wrapper: VueWrapper): void {
    expect(pageTitle(wrapper)).toBe('振替伝票')
    expect(filledLines(wrapper)).toEqual([])
    expect(slipCount(wrapper)).toBe('全期間の伝票新規/5')
  }

  it('メニューから開き直すと、空の新しい伝票が出る', async () => {
    const { wrapper } = await mountAndShowRent()

    await openPage(wrapper, '出納帳')
    await openPage(wrapper, '振替伝票')

    expectNewSlip(wrapper)
  })

  it('「戻る」で出納帳に戻り、「進む」で開くと、空の新しい伝票が出る', async () => {
    const { wrapper } = await mountAndShowRent()
    const header = wrapper.get('header')

    await click(clickableByName(header, '戻る'))
    expect(pageTitle(wrapper)).toBe('出納帳')
    await click(clickableByName(header, '進む'))

    expectNewSlip(wrapper)
  })

  it('別の帳簿に切り替えてから元の帳簿を開くと、空の新しい伝票が出る', async () => {
    const { wrapper, session, setup, folder } = await mountAndShowRent()
    const created = await setup.createLedger({ name: '架空の第二事業所', filing: 'blue', year: 2024 })
    if (!created.ok) throw new Error('帳簿を作れなかった')

    await session.openBook(created.folder)
    await flushPromises()
    expect(pageTitle(wrapper)).toBe('出納帳')
    await session.openBook(folder)
    await flushPromises()
    // 帳簿を開くと出納帳が出るので、メニューから振替伝票を開く
    expect(pageTitle(wrapper)).toBe('出納帳')
    await openPage(wrapper, '振替伝票')

    expectNewSlip(wrapper)
  })
})
