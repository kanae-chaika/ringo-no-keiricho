// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import type { LedgerStore } from '../../src/stores/ledger'
import { clickRow, fieldIn, focusField, newRow, press, typeAndTab, typeText } from './cashbookInput'
import { click, clickableByName, compact, hasClickable, tabs, textOf } from './mountApp'
import {
  VIEW_ONLY_MARK, BEFORE_PREVIOUS_YEAR, CURRENT_BOOK, OTHER_BOOK, PREVIOUS_YEAR, SPLIT_HEADING, bookChoice, clickableNames, currentScreen, isActivePane,
  isShown, leftPane, openInPane, openSplit, paneMain, panes, periodButtons, prepareYears, rightPane, screenChoice, screenTabNames,
  splitButton, usePane, viewMenu, viewMenuOrNull,
} from './splitView'
import { printHeader } from './printPage'
import { TAB_STEP, isCurrentTabWhollyVisible, layOutScreenTabs } from './screenTabsLayout'
import { readYearIn, accountByName, createFilledBook, createYearsStorage, mountBook, openYearOf, saveCashExpense, settle, setupWorkStore } from './yearsPage'

enableAutoUnmount(afterEach)

// 並べて表示（Issue 旧#61、要件定義.md 3章「並べて表示と別ウインドウ」、docs/design/TabsSplit.html）。
// 本物の store と画面で、架空の帳簿（開いている年度 2026年、前年度 2025年、前々年度 2024年）を開いて確かめる。
// 別ウインドウと、ウインドウをまたぐ数え方は book-windows.test.ts で確かめる。色・余白は確かめない。

const SEARCH_BUTTON = '⌘F 仕訳を検索'

async function mountCurrent(options: { hasRevision: boolean; hasBeforePrevious: boolean } = { hasRevision: false, hasBeforePrevious: true }) {
  const { target, folders } = await prepareYears(options)
  const mounted = await mountBook(target.storage, folders.current)
  await settle(mounted.store)
  return { ...mounted, target, folders }
}

function nav(wrapper: VueWrapper): Element | null {
  return wrapper.element.ownerDocument.querySelector('nav[aria-label="画面の切り替え"]')
}

function headerHas(wrapper: VueWrapper, name: string): boolean {
  return clickableNames(wrapper.get('header')).includes(compact(name))
}

describe('選ぶメニュー', () => {
  it('ヘッダーの「並べて表示」は押せて、押すと見出し「右に並べるもの」のメニューを出す', async () => {
    const { wrapper } = await mountCurrent()

    expect(splitButton(wrapper).attributes('disabled')).toBeUndefined()
    await click(splitButton(wrapper))

    expect(textOf(viewMenu(wrapper, SPLIT_HEADING)).startsWith(SPLIT_HEADING)).toBe(true)
  })

  it('帳簿を選んだだけでは並べず、画面を押したときに初めて右に出す', async () => {
    const { wrapper } = await mountCurrent()
    await click(splitButton(wrapper))

    await click(bookChoice(viewMenu(wrapper, SPLIT_HEADING), CURRENT_BOOK))
    expect(panes(wrapper)).toHaveLength(0)
    expect(viewMenuOrNull(wrapper, SPLIT_HEADING)).not.toBeNull()

    await click(screenChoice(viewMenu(wrapper, SPLIT_HEADING), '仕訳日記帳'))
    expect(panes(wrapper)).toHaveLength(2)
    expect(currentScreen(rightPane(wrapper))).toBe('仕訳日記帳')
    expect(viewMenuOrNull(wrapper, SPLIT_HEADING)).toBeNull()
  })

  it('別の年の帳簿を選んでも、期と画面を選ぶまでは並べない', async () => {
    const { wrapper } = await mountCurrent()
    await click(splitButton(wrapper))

    await click(bookChoice(viewMenu(wrapper, SPLIT_HEADING), OTHER_BOOK))
    expect(panes(wrapper)).toHaveLength(0)
    expect(periodButtons(viewMenu(wrapper, SPLIT_HEADING)).length).toBeGreaterThan(0)
  })

  it('期は「2025年（前の年）」「2024年（2年前）」と出し、修正版のある年は元と修正版を分けて出す', async () => {
    const { wrapper } = await mountCurrent({ hasRevision: true, hasBeforePrevious: true })
    await click(splitButton(wrapper))
    await click(bookChoice(viewMenu(wrapper, SPLIT_HEADING), OTHER_BOOK))

    const labels = periodButtons(viewMenu(wrapper, SPLIT_HEADING)).map(textOf)
    expect([...labels].sort()).toEqual([`${BEFORE_PREVIOUS_YEAR}年（2年前）`, `${PREVIOUS_YEAR}年（前の年）`, `${PREVIOUS_YEAR}年（前の年）修正版`].sort())
  })

  it('選んだ年と帳簿の中の年が違うときは並べず、理由だけを出す', async () => {
    const { wrapper, book, folders } = await mountCurrent()

    await book.open('split', {
      book: { folder: folders.previous, fileName: `${PREVIOUS_YEAR}.json`, year: BEFORE_PREVIOUS_YEAR, mark: null },
      page: 'journal',
      isCurrent: false,
    })
    await flushPromises()

    expect(panes(wrapper)).toHaveLength(0)
    expect(book.failure.value).toBe('年が一致しません')
  })

  it('別の年が1つも無い帳簿では、「別の年の帳簿」を選べない', async () => {
    const target = createYearsStorage()
    const work = await setupWorkStore(target.inner)
    const folder = await createFilledBook(work, { year: 2026 })
    const { wrapper, store } = await mountBook(target.storage, folder)
    await settle(store)
    await click(splitButton(wrapper))

    expect(bookChoice(viewMenu(wrapper, SPLIT_HEADING), OTHER_BOOK).attributes('disabled')).toBeDefined()
    expect(bookChoice(viewMenu(wrapper, SPLIT_HEADING), CURRENT_BOOK).attributes('disabled')).toBeUndefined()
  })
})

describe('並べている間の形', () => {
  it('左のメニューと、ヘッダーの戻る・進む・検索を隠し、左右それぞれにメニュー・戻る・進む・タブを置く', async () => {
    const { wrapper } = await mountCurrent()
    expect(isShown(nav(wrapper))).toBe(true)
    expect(headerHas(wrapper, '戻る')).toBe(true)

    await openSplit(wrapper, '仕訳日記帳')

    expect(isShown(nav(wrapper))).toBe(false)
    expect(headerHas(wrapper, '戻る')).toBe(false)
    expect(headerHas(wrapper, '進む')).toBe(false)
    expect(headerHas(wrapper, SEARCH_BUTTON)).toBe(false)
    for (const pane of [leftPane(wrapper), rightPane(wrapper)]) {
      expect(clickableNames(pane)).toEqual(expect.arrayContaining(['メニュー', '戻る', '進む']))
      expect(screenTabNames(pane).length).toBeGreaterThan(0)
    }
  })

  it('左右は別々のタブを持ち、右で画面を開いても左のタブは変わらない', async () => {
    const { wrapper } = await mountCurrent()
    await openSplit(wrapper, '出納帳')
    expect(screenTabNames(leftPane(wrapper))).toEqual(['出納帳'])

    await openInPane(rightPane(wrapper), '仕訳日記帳')

    expect(screenTabNames(rightPane(wrapper))).toEqual(['出納帳', '仕訳日記帳'])
    expect(currentScreen(rightPane(wrapper))).toBe('仕訳日記帳')
    expect(screenTabNames(leftPane(wrapper))).toEqual(['出納帳'])
    expect(currentScreen(leftPane(wrapper))).toBe('出納帳')
  })

  it('並べている間は、出納帳の口座のタブを勘定科目の欄に変え、閉じるとタブに戻る', async () => {
    const { wrapper } = await mountCurrent()
    expect(tabs(wrapper).length).toBeGreaterThan(0)

    await openSplit(wrapper, '出納帳')
    for (const pane of [leftPane(wrapper), rightPane(wrapper)]) {
      expect(paneMain(pane).findAll('[role="tab"]')).toHaveLength(0)
      expect(paneMain(pane).findAll('button').some((button) => textOf(button).startsWith('勘定科目：'))).toBe(true)
    }

    await click(splitButton(wrapper))
    expect(panes(wrapper)).toHaveLength(0)
    expect(tabs(wrapper).length).toBeGreaterThan(0)
  })

  it('押した側を使っている側にし、その側だけに印を付ける', async () => {
    const { wrapper } = await mountCurrent()
    await openSplit(wrapper, '出納帳')

    await usePane(rightPane(wrapper))
    expect([isActivePane(leftPane(wrapper)), isActivePane(rightPane(wrapper))]).toEqual([false, true])

    await usePane(leftPane(wrapper))
    expect([isActivePane(leftPane(wrapper)), isActivePane(rightPane(wrapper))]).toEqual([true, false])
  })
})

describe('閉じ方', () => {
  it('左右とも開いている年度なら、左右の両方に閉じるボタンを出す', async () => {
    const { wrapper } = await mountCurrent()
    await openSplit(wrapper, '仕訳日記帳')

    expect(clickableByName(rightPane(wrapper), '閉じる').attributes('title')).toBe('右を閉じる')
    expect(hasClickable(leftPane(wrapper), '左を閉じる')).toBe(true)
    expect(hasClickable(rightPane(wrapper), '閉じる')).toBe(true)
  })

  it('左右で期が違うなら、閉じるボタンは右だけに出す', async () => {
    const { wrapper } = await mountCurrent()
    await openSplit(wrapper, '仕訳日記帳', `${PREVIOUS_YEAR}年（前の年）`)

    expect(clickableByName(rightPane(wrapper), '閉じる').attributes('title')).toBe('閉じる')
    expect(hasClickable(leftPane(wrapper), '左を閉じる')).toBe(false)
    expect(hasClickable(leftPane(wrapper), '閉じる')).toBe(false)
    expect(hasClickable(rightPane(wrapper), '閉じる')).toBe(true)
  })

  it('右で印刷を開いて戻っても左の資産の入力欄とヘッダーを残す', async () => {
    const { wrapper } = await mountCurrent()
    await openSplit(wrapper, '仕訳日記帳')
    await openInPane(leftPane(wrapper), '資産管理台帳')
    await click(clickableByName(leftPane(wrapper), '＋ 減価償却する資産を追加'))
    const form = leftPane(wrapper).get('form')
    const name = form.get<HTMLInputElement>('input.name-input')
    const header = wrapper.get('header').element
    await name.setValue('入力中のカメラ')

    await click(clickableByName(rightPane(wrapper), '印刷・PDF'))
    expect(wrapper.element.contains(form.element)).toBe(true)
    expect(isShown(form.element)).toBe(false)
    expect(isShown(header)).toBe(false)
    expect(wrapper.findAll('[data-print-pages]')).toHaveLength(1)
    await press('f', { metaKey: true })
    await click(clickableByName(printHeader(wrapper), '仕訳日記帳へ戻る'))

    expect(wrapper.get('header').element).toBe(header)
    expect(leftPane(wrapper).get('form').element).toBe(form.element)
    expect(name.element.value).toBe('入力中のカメラ')
  })

  it('左を閉じて取り込みのタブが無くなったら、取り込みは最初から始める', async () => {
    const { wrapper } = await mountCurrent()
    await openSplit(wrapper, '仕訳日記帳')
    await openInPane(leftPane(wrapper), 'データの取り込み')
    await click(clickableByName(leftPane(wrapper), 'ほかの会計ソフト（仕訳の CSV）'))

    await click(clickableByName(leftPane(wrapper), '左を閉じる'))
    await click(clickableByName(wrapper.get('nav'), 'データの取り込み'))

    expect(clickableByName(wrapper.get('main'), 'RingoKeiriTien').attributes('aria-pressed')).toBe('true')
  })

  it('左を閉じると右がタブごと通常の画面になり、入力途中の行を続けて保存できる', async () => {
    const { wrapper, store, folders, target } = await mountCurrent()
    await openSplit(wrapper, '出納帳')
    await openInPane(rightPane(wrapper), '仕訳日記帳')
    await openInPane(rightPane(wrapper), '合計残高試算表')
    await openInPane(rightPane(wrapper), '仕訳日記帳')
    const left = leftPane(wrapper)
    await click(clickableByName(left, '新しい行を入力'))
    await focusField(fieldIn(left.get('.book-row.editing').element, '日付'))
    await typeAndTab('5/3')
    await typeAndTab('消耗')
    await typeAndTab('架空の入力途中')
    expect(openYearOf(store).vouchers).toHaveLength(0)

    await click(clickableByName(leftPane(wrapper), '左を閉じる'))

    expect(panes(wrapper)).toHaveLength(0)
    expect(isShown(nav(wrapper))).toBe(true)
    expect(screenTabNames(wrapper)).toEqual(['出納帳', '仕訳日記帳', '合計残高試算表'])
    expect(currentScreen(wrapper)).toBe('仕訳日記帳')
    expect(openYearOf(store).vouchers[0]?.draft).toBe(true)
    await click(clickableByName(wrapper.get('.screen-tabs'), '出納帳'))
    expect(fieldIn(newRow(wrapper), '摘要').value).toBe('架空の入力途中')
    await focusField(fieldIn(newRow(wrapper), '支出'))
    await typeAndTab('1230')
    await press('s', { metaKey: true })
    await settle(store)
    const saved = (await readYearIn(target.inner, folders.current, '2026.json')).vouchers
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({ draft: false, lines: [{ text: '架空の入力途中' }] })
  })

  it('左を閉じると右の出納帳の口座と期間を表示し、左の行も入力途中で残る', async () => {
    const target = createYearsStorage()
    const work = await setupWorkStore(target.inner)
    const created = await work.createLedger({ name: '架空', year: 2026, filing: 'blue' })
    if (!created.ok) throw new Error('作成失敗')
    const { wrapper, store } = await mountBook(target.storage, created.folder)
    await openSplit(wrapper, '出納帳')
    const right = rightPane(wrapper)
    await click(clickableByName(right, '勘定科目：現金'))
    await click(clickableByName(right, '普通預金'))
    await click(clickableByName(right, '期間：全期間'))
    await click(clickableByName(right, '6月'))
    const left = leftPane(wrapper)
    await click(clickableByName(left, '新しい行を入力'))
    await focusField(fieldIn(left.get('.book-row.editing').element, '日付'))
    await typeAndTab('5/3')
    await typeAndTab('消耗')
    await typeAndTab('架空の左の行')

    await click(clickableByName(left, '左を閉じる'))

    expect(tabs(wrapper).find((tab) => tab.attributes('aria-selected') === 'true')?.text()).toContain('普通預金')
    expect(hasClickable(wrapper.get('main'), '期間：6月')).toBe(true)
    expect(openYearOf(store).vouchers.filter((voucher) => voucher.draft)).toEqual([
      expect.objectContaining({ draft: true, lines: [expect.objectContaining({ text: '架空の左の行' })] }),
    ])
  })

  it('右を閉じると、左の画面が通常の画面として残る', async () => {
    const { wrapper } = await mountCurrent()
    await openSplit(wrapper, '仕訳日記帳', `${PREVIOUS_YEAR}年（前の年）`)
    await openInPane(leftPane(wrapper), '振替伝票')

    await click(clickableByName(rightPane(wrapper), '閉じる'))

    expect(panes(wrapper)).toHaveLength(0)
    expect(screenTabNames(wrapper)).toEqual(['出納帳', '振替伝票'])
    expect(currentScreen(wrapper)).toBe('振替伝票')
  })

  it('並べている間にヘッダーの「並べて表示」をもう一度押すと閉じ、左の画面が残る', async () => {
    const { wrapper } = await mountCurrent()
    await openSplit(wrapper, '仕訳日記帳')
    await openInPane(leftPane(wrapper), '振替伝票')

    await click(splitButton(wrapper))

    expect(panes(wrapper)).toHaveLength(0)
    expect(viewMenuOrNull(wrapper, SPLIT_HEADING)).toBeNull()
    expect(screenTabNames(wrapper)).toEqual(['出納帳', '振替伝票'])
    expect(currentScreen(wrapper)).toBe('振替伝票')
  })

  it('閉じたあと、もう一度「並べて表示」から並べられる', async () => {
    const { wrapper } = await mountCurrent()
    await openSplit(wrapper, '仕訳日記帳', `${PREVIOUS_YEAR}年（前の年）`)
    await click(clickableByName(rightPane(wrapper), '閉じる'))

    await openSplit(wrapper, '合計残高試算表', `${PREVIOUS_YEAR}年（前の年）`)

    expect(panes(wrapper)).toHaveLength(2)
    expect(currentScreen(rightPane(wrapper))).toBe('合計残高試算表')
  })
})

describe('キー', () => {
  // 左は 出納帳 → 振替伝票、右は 出納帳 → 仕訳日記帳 と移したところ
  async function mountMovedPanes() {
    const mounted = await mountCurrent()
    const { wrapper } = mounted
    await openSplit(wrapper, '出納帳')
    await openInPane(leftPane(wrapper), '振替伝票')
    await openInPane(rightPane(wrapper), '仕訳日記帳')
    return mounted
  }

  it('⌘[ は、使っている側（右）だけを戻す', async () => {
    const { wrapper } = await mountMovedPanes()
    await usePane(rightPane(wrapper))

    await press('[', { metaKey: true })

    expect(currentScreen(rightPane(wrapper))).toBe('出納帳')
    expect(currentScreen(leftPane(wrapper))).toBe('振替伝票')
  })

  it('⌘[ は、使っている側（左）だけを戻す', async () => {
    const { wrapper } = await mountMovedPanes()
    await usePane(leftPane(wrapper))

    await press('[', { metaKey: true })

    expect(currentScreen(leftPane(wrapper))).toBe('出納帳')
    expect(currentScreen(rightPane(wrapper))).toBe('仕訳日記帳')
  })

  it('パネルの「戻る」は、そのパネルだけを戻す', async () => {
    const { wrapper } = await mountMovedPanes()

    await click(clickableByName(rightPane(wrapper), '戻る'))

    expect(currentScreen(rightPane(wrapper))).toBe('出納帳')
    expect(currentScreen(leftPane(wrapper))).toBe('振替伝票')
  })

  it('⌘F は、使っている側に検索の画面を開く', async () => {
    const { wrapper } = await mountMovedPanes()
    await usePane(rightPane(wrapper))

    await press('f', { metaKey: true })

    expect(currentScreen(rightPane(wrapper))).toBe('仕訳を検索')
    expect(screenTabNames(leftPane(wrapper))).not.toContain('仕訳を検索')
  })

  // 取り消しの対象（開いている年度の行）を、左の出納帳から入れておく
  async function mountWithCurrentChange() {
    const mounted = await mountCurrent()
    const { wrapper, store } = mounted
    await openSplit(wrapper, '出納帳', `${PREVIOUS_YEAR}年（前の年）`)
    saveCashExpense(store, accountByName(openYearOf(store), '消耗品費').id, 2200, '架空の文房具')
    await settle(store)
    return mounted
  }

  it('別の年の側を使っているときの ⌘S も、開いている年度の帳簿の「現在の時点を保存」をする', async () => {
    const { wrapper, store, target, folders } = await mountWithCurrentChange()
    await usePane(rightPane(wrapper))
    target.clearWrites()

    await press('s', { metaKey: true })
    await settle(store)

    expect(textOf(wrapper.get('header'))).toContain('現在の時点を保存しました')
    expect(target.writesIn(folders.current).some((write) => write.startsWith('save:backups/'))).toBe(true)
    expect(target.writesIn(folders.previous)).toEqual([])
  })
})

describe('開いている年度を左右に出しているとき', () => {
  it('左の変更が右にすぐ出て、右では入力や取り消しができない', async () => {
    const { wrapper, store, target, folders } = await mountCurrent()
    await openSplit(wrapper, '出納帳')
    const right = rightPane(wrapper)
    const rightPage = paneMain(right).element.firstElementChild
    expect(right.classes()).toContain('old')
    expect(textOf(right)).toContain(VIEW_ONLY_MARK)
    expect(textOf(leftPane(wrapper))).not.toContain(VIEW_ONLY_MARK)

    saveCashExpense(store, accountByName(openYearOf(store), '消耗品費').id, 2200, '架空の文房具')
    await flushPromises()
    expect(paneMain(right).element.firstElementChild).toBe(rightPage)
    expect(textOf(paneMain(right))).toContain('架空の文房具')
    const row = paneMain(right).get('.book-row')
    await clickRow(row.element)
    await usePane(right)
    expect(paneMain(right).findAll('input:enabled')).toHaveLength(0)
    await press('Backspace', { metaKey: true })
    await press('z', { metaKey: true })
    expect(openYearOf(store).vouchers).toHaveLength(1)

    await press('s', { metaKey: true })
    await settle(store)
    expect(target.writesIn(folders.current).some(write => write.startsWith('save:backups/'))).toBe(true)

    await usePane(leftPane(wrapper))
    await press('z', { metaKey: true })
    expect(textOf(paneMain(right))).not.toContain('架空の文房具')
    await usePane(right)
    await press('z', { metaKey: true, shiftKey: true })
    expect(openYearOf(store).vouchers).toHaveLength(0)
    await usePane(leftPane(wrapper))
    await press('z', { metaKey: true, shiftKey: true })
    expect(textOf(paneMain(right))).toContain('架空の文房具')
  })
})

describe('並べている間のタブが入りきらないとき', () => {
  let restoreLayout: (() => void) | null = null
  afterEach(() => {
    restoreLayout?.()
    restoreLayout = null
  })

  function paneTabList(pane: ReturnType<typeof rightPane>): HTMLElement {
    return pane.get('[role="tablist"][aria-label="開いている画面"]').element as HTMLElement
  }

  it('右のパネルでタブを足しても移っても、右のタブの並びだけを動かして、いま見ている画面のタブを見せる', async () => {
    restoreLayout = layOutScreenTabs(TAB_STEP * 3)
    const { wrapper } = await mountCurrent()
    await openSplit(wrapper, '出納帳')
    for (const screen of ['振替伝票', '仕訳日記帳', '合計残高試算表', '年間推移試算表']) await openInPane(leftPane(wrapper), screen)
    expect(isCurrentTabWhollyVisible(paneTabList(leftPane(wrapper)))).toBe(true)
    const leftScroll = paneTabList(leftPane(wrapper)).scrollLeft
    expect(leftScroll).toBeGreaterThan(0)

    for (const screen of ['振替伝票', '仕訳日記帳', '合計残高試算表', '年間推移試算表', '摘要']) {
      await openInPane(rightPane(wrapper), screen)
      expect(isCurrentTabWhollyVisible(paneTabList(rightPane(wrapper))), `右で「${screen}」を開いたあと`).toBe(true)
    }
    expect(paneTabList(rightPane(wrapper)).scrollLeft).toBeGreaterThan(0)
    await click(clickableByName(rightPane(wrapper).get('[role="tablist"][aria-label="開いている画面"]'), '出納帳'))

    expect(isCurrentTabWhollyVisible(paneTabList(rightPane(wrapper)))).toBe(true)
    expect(paneTabList(rightPane(wrapper)).scrollLeft).toBe(0)
    expect(paneTabList(leftPane(wrapper)).scrollLeft).toBe(leftScroll)
  })
})

function income(store: LedgerStore, accountName: string, amount: number, text: string, voucherId: string | null = null) {
  const year = openYearOf(store)
  const tab = { accountId: accountByName(year, accountName).id, subAccountId: null, accountName, subAccountName: null }
  const input = { dateInput: '5/3', counterpartAccountId: accountByName(year, '売上高').id, subAccountId: null, text,
    incomeInput: String(amount), expenseInput: '', businessPercentInput: null }
  return store.saveCashbookRow({ tab, input, voucherId })!
}

it('右だけ普通預金を選ぶと明細と残高が切り替わり、左は現金のまま', async () => {
  const target = createYearsStorage()
  const work = await setupWorkStore(target.inner)
  const created = await work.createLedger({ name: '架空', year: 2026, filing: 'blue' })
  if (!created.ok) throw new Error('作成失敗')
  const { wrapper, store } = await mountBook(target.storage, created.folder)
  income(store, '現金', 100, '架空の現金売上')
  income(store, '普通預金', 200, '架空の振込売上')
  await settle(store)
  await openSplit(wrapper, '出納帳')
  const left = paneMain(leftPane(wrapper))
  const right = paneMain(rightPane(wrapper))
  for (const pane of [left, right]) {
    expect(textOf(pane)).toContain('勘定科目：現金')
    expect(pane.get('.value.current').text()).toBe('100')
    expect(textOf(pane)).toContain('架空の現金売上')
  }
  await click(clickableByName(right, '勘定科目：現金'))
  await click(clickableByName(right, '普通預金'))
  expect(textOf(right)).toContain('勘定科目：普通預金')
  expect(right.get('.value.current').text()).toBe('200')
  expect(textOf(right)).toContain('架空の振込売上')
  expect(textOf(right)).not.toContain('架空の現金売上')
  expect(textOf(left)).toContain('勘定科目：現金')
  expect(left.get('.value.current').text()).toBe('100')
  expect(textOf(left)).toContain('架空の現金売上')
  expect(textOf(left)).not.toContain('架空の振込売上')
})

it.each(['勘定科目：現金', 'メニュー'])('入力途中の行を見ているときは%sの一覧を知らせより手前に出す', async name => {
  const { wrapper } = await mountCurrent()
  await openSplit(wrapper, '仕訳日記帳')
  const left = leftPane(wrapper)
  await click(clickableByName(left, '新しい行を入力'))
  await focusField(fieldIn(left.get('.book-row.editing').element, '日付'))
  await typeAndTab('5/3')
  await openInPane(left, '仕訳日記帳')
  await click(clickableByName(left, '行を見る'))
  expect(textOf(left.get('.draft-review'))).toContain('入力途中の行')

  await click(clickableByName(left, name))
  expect(left.get('[role="menu"]').classes()).toContain('list-above-notice')
})

it('左から年度、取り込み、事務手続を開き、右のメニューには出さない', async () => {
  const { wrapper } = await mountCurrent()
  await openSplit(wrapper, '仕訳日記帳')
  const left = leftPane(wrapper)
  const right = rightPane(wrapper)
  const names = ['繰越・確定', 'データの取り込み', '事務手続の書類']
  for (const name of names) {
    await openInPane(left, name)
    expect(currentScreen(left)).toBe(name)
  }
  await click(clickableByName(right, 'メニュー'))
  const menu = right.get('[role="menu"]')
  expect(menu.get('[aria-checked="true"]').text()).toBe('仕訳日記帳')
  expect(document.activeElement).toBe(menu.get('[aria-checked="true"]').element)
  for (const name of names) expect(hasClickable(menu, name)).toBe(false)
})

it('白色申告の左では年度と取り込みを残し、事務手続を出さない', async () => {
  const target = createYearsStorage()
  const work = await setupWorkStore(target.inner)
  const folder = await createFilledBook(work, { year: 2026, filing: 'white' })
  const { wrapper } = await mountBook(target.storage, folder)
  await openSplit(wrapper, '出納帳')
  const left = leftPane(wrapper)
  await click(clickableByName(left, 'メニュー'))
  const menu = left.get('[role="menu"]')
  expect(hasClickable(menu, '繰越・確定')).toBe(true)
  expect(hasClickable(menu, 'データの取り込み')).toBe(true)
  expect(hasClickable(menu, '事務手続の書類')).toBe(false)
})

it('カード設定はカードに、検索は先頭にフォーカスする', async () => {
  const { wrapper, book } = await mountCurrent()
  await openSplit(wrapper, 'カード')
  const session = book.right.value!.session
  session.openCardSetting({ cardId: null, isAdding: true })
  await flushPromises()
  const pane = rightPane(wrapper)
  await click(clickableByName(pane, 'メニュー'))
  const card = pane.get('[role="menu"] [aria-checked="true"]')
  expect(card.text()).toBe('カード')
  expect(document.activeElement).toBe(card.element)
  await card.trigger('click')
  session.openSearch()
  await flushPromises()
  await click(clickableByName(pane, 'メニュー'))
  const menu = pane.get('[role="menu"]')
  expect(menu.findAll('[aria-checked="true"]')).toHaveLength(0)
  expect(document.activeElement).toBe(menu.get('button').element)
})
