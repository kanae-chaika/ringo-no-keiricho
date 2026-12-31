// @vitest-environment happy-dom
import { DOMWrapper, enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LedgerStorage } from '../../src/storage/types'
import { formatDateTime } from '../../src/stores/dateTime'
import { activeFieldName, clickRow, fieldIn, focusField, focusNewRow, rowContaining, settle, typeAndTab, typeText } from './cashbookInput'
import { click, clickableByName, compact, hasClickable, mountApp, selectedTabName, storageWithLedgers, textOf } from './mountApp'
import { clickInDialog, openNoticeDialog } from './procedures'
import { TEST_YEAR, yearFolderOf } from './support'
import { readYear } from './transferLedger'
import { bookRows, choosePeriod, enterDate, filledLines, mountSampleBook, openPage, openSlip, pageButton, periodText, selectTab, slipCount, slipField, typeSimpleSlip, voucherByText } from './transferPage'

enableAutoUnmount(afterEach)

// 開いた画面のタブ（Issue 旧#67、要件定義.md 3章「開いた画面のタブ」、docs/design/TabsSplit.html）。
// 本物の store と画面で、見本の帳簿（tests/fixtures/sampleBook.ts。2024年）を開いて確かめる。タブの一覧の動きは screen-tabs-store.test.ts で確かめる。
// 縮めた見た目と、はみ出さないことは、Mac のアプリで確かめる（見た目のテストは書かない）。

// 中身の上の、開いた画面のタブの帯
function screenTabList(wrapper: VueWrapper) {
  return wrapper.get('[role="tablist"][aria-label="開いている画面"]')
}

function screenTabs(wrapper: VueWrapper): DOMWrapper<Element>[] {
  return screenTabList(wrapper).findAll('[role="tab"]')
}

function screenTabNames(wrapper: VueWrapper): string[] {
  return screenTabs(wrapper).map(textOf)
}

function screenTab(wrapper: VueWrapper, name: string): DOMWrapper<Element> {
  const found = screenTabs(wrapper).filter((tab) => textOf(tab) === compact(name))
  if (found.length !== 1) throw new Error(`「${name}」の画面のタブが${found.length}個ある（1個のはず）。あるもの: ${screenTabNames(wrapper).join(' | ')}`)
  return found[0]
}

// 選んでいる画面のタブの名前
function currentScreenTab(wrapper: VueWrapper): string {
  const selected = screenTabs(wrapper).filter((tab) => tab.attributes('aria-selected') === 'true')
  if (selected.length !== 1) throw new Error(`選んでいる画面のタブが${selected.length}個ある（1個のはず）`)
  return textOf(selected[0])
}

// タブの帯の中の「×」のボタン（読み上げ名は「<画面の名前>を閉じる」）
function closeMarkNames(wrapper: VueWrapper): string[] {
  return screenTabList(wrapper)
    .findAll('button')
    .map((button) => compact(button.attributes('aria-label') ?? ''))
    .filter((name) => name.endsWith('を閉じる'))
}

async function closeScreen(wrapper: VueWrapper, name: string): Promise<void> {
  await click(clickableByName(screenTabList(wrapper), `${name}を閉じる`))
}

async function selectScreen(wrapper: VueWrapper, name: string): Promise<void> {
  await click(screenTab(wrapper, name))
}

const pageTitle = (wrapper: VueWrapper): string => textOf(wrapper.get('main').get('h1'))

async function pressHeader(wrapper: VueWrapper, name: '戻る' | '進む'): Promise<void> {
  await click(clickableByName(wrapper.get('header'), name))
}

describe('メニューで開く', () => {
  it('帳簿を開くと、出納帳のタブが1つだけあり、「×」は無い。タブの帯は中身（main）の外にある', async () => {
    const { wrapper } = await mountSampleBook()

    expect(screenTabNames(wrapper)).toEqual(['出納帳'])
    expect(currentScreenTab(wrapper)).toBe('出納帳')
    expect(closeMarkNames(wrapper)).toEqual([])
    expect(screenTabList(wrapper).element.closest('main')).toBeNull()
  })

  it('メニューで選ぶとタブで開き、もう開いている画面なら、タブを増やさずにそのタブへ移る', async () => {
    const { wrapper } = await mountSampleBook()

    await openPage(wrapper, '仕訳日記帳')

    expect(screenTabNames(wrapper)).toEqual(['出納帳', '仕訳日記帳'])
    expect(currentScreenTab(wrapper)).toBe('仕訳日記帳')
    expect(pageTitle(wrapper)).toBe('仕訳日記帳')

    await openPage(wrapper, '出納帳')

    expect(screenTabNames(wrapper)).toEqual(['出納帳', '仕訳日記帳'])
    expect(currentScreenTab(wrapper)).toBe('出納帳')
    expect(pageTitle(wrapper)).toBe('出納帳')
  })

  it('仕訳を検索は、画面の題名のタブで開く。カードの設定は、タブを作らず「カード」のタブの中で開き、戻るボタンでもタブを増やさない', async () => {
    const { wrapper, session } = await mountSampleBook()

    await click(clickableByName(wrapper.get('header'), '⌘F 仕訳を検索'))
    session.openCardSetting({ cardId: null, isAdding: false })
    await flushPromises()

    expect(screenTabNames(wrapper)).toEqual(['出納帳', '仕訳を検索', 'カード'])
    expect(currentScreenTab(wrapper)).toBe('カード')
    expect(pageTitle(wrapper)).toBe('カードの設定')

    await click(clickableByName(wrapper.get('main'), 'カードの画面へ戻る'))
    expect(screenTabNames(wrapper)).toEqual(['出納帳', '仕訳を検索', 'カード'])
    expect(pageTitle(wrapper)).toBe('カード')
  })

  it('カードの設定を出しているとき、「カード」のタブを閉じると隣のタブへ移る', async () => {
    const { wrapper, session } = await mountSampleBook()
    session.openCardSetting({ cardId: null, isAdding: false })
    await flushPromises()

    await closeScreen(wrapper, 'カード')

    expect(screenTabNames(wrapper)).toEqual(['出納帳'])
    expect(pageTitle(wrapper)).toBe('出納帳')
  })

  it('タブを押すと、その画面へ移る', async () => {
    const { wrapper } = await mountSampleBook()
    await openPage(wrapper, '仕訳日記帳')

    await selectScreen(wrapper, '出納帳')

    expect(currentScreenTab(wrapper)).toBe('出納帳')
    expect(pageTitle(wrapper)).toBe('出納帳')
    expect(screenTabNames(wrapper)).toEqual(['出納帳', '仕訳日記帳'])
  })

  it('タブの名前は、縮めて出しても分かるよう、title にも全部入れる。「×」の title は「閉じる」', async () => {
    const { wrapper } = await mountSampleBook()
    await openPage(wrapper, '総勘定元帳・補助元帳')

    expect(screenTabs(wrapper).map((tab) => tab.attributes('title'))).toEqual(['出納帳', '総勘定元帳・補助元帳'])
    expect(clickableByName(screenTabList(wrapper), '総勘定元帳・補助元帳を閉じる').attributes('title')).toBe('閉じる')
  })
})

describe('「×」で閉じる', () => {
  it('タブが2つ以上あるときは、どのタブにも「×」を出す', async () => {
    const { wrapper } = await mountSampleBook()

    await openPage(wrapper, '仕訳日記帳')

    expect(closeMarkNames(wrapper)).toEqual(['出納帳を閉じる', '仕訳日記帳を閉じる'])
  })

  it('見ているタブを閉じると右隣のタブへ移り、右隣が無ければ左隣へ移る', async () => {
    const { wrapper } = await mountSampleBook()
    await openPage(wrapper, '仕訳日記帳')
    await openPage(wrapper, '摘要')
    await selectScreen(wrapper, '仕訳日記帳')

    await closeScreen(wrapper, '仕訳日記帳')

    expect(screenTabNames(wrapper)).toEqual(['出納帳', '摘要'])
    expect(currentScreenTab(wrapper)).toBe('摘要')
    expect(pageTitle(wrapper)).toBe('摘要')

    await closeScreen(wrapper, '摘要')

    expect(screenTabNames(wrapper)).toEqual(['出納帳'])
    expect(currentScreenTab(wrapper)).toBe('出納帳')
    expect(pageTitle(wrapper)).toBe('出納帳')
    expect(closeMarkNames(wrapper)).toEqual([])
  })

  it('見ているタブを閉じると、移った先のタブにフォーカスを置く', async () => {
    const { wrapper } = await mountSampleBook()
    await openPage(wrapper, '仕訳日記帳')
    await openPage(wrapper, '摘要')
    await selectScreen(wrapper, '仕訳日記帳')

    await closeScreen(wrapper, '仕訳日記帳')

    expect(document.activeElement).toBe(screenTab(wrapper, '摘要').element)
  })

  it('見ていないタブを閉じても、見ている画面のまま', async () => {
    const { wrapper } = await mountSampleBook()
    await openPage(wrapper, '仕訳日記帳')
    await openPage(wrapper, '摘要')

    await closeScreen(wrapper, '出納帳')

    expect(screenTabNames(wrapper)).toEqual(['仕訳日記帳', '摘要'])
    expect(currentScreenTab(wrapper)).toBe('摘要')
    expect(pageTitle(wrapper)).toBe('摘要')
  })

  it('6つの画面を開いても、どのタブの「×」も押せて、押したタブが閉じる', async () => {
    const { wrapper } = await mountSampleBook()
    const names = ['出納帳', 'カード', '振替伝票', '仕訳日記帳', '総勘定元帳・補助元帳', '合計残高試算表']
    for (const name of names.slice(1)) await openPage(wrapper, name)
    expect(screenTabNames(wrapper)).toEqual(names)

    const remaining = [...names]
    for (const name of ['総勘定元帳・補助元帳', '出納帳', '合計残高試算表', 'カード', '振替伝票']) {
      await closeScreen(wrapper, name)
      remaining.splice(remaining.indexOf(name), 1)
      expect(screenTabNames(wrapper)).toEqual(remaining)
    }

    expect(screenTabNames(wrapper)).toEqual(['仕訳日記帳'])
    expect(pageTitle(wrapper)).toBe('仕訳日記帳')
    expect(closeMarkNames(wrapper)).toEqual([])
  })
})

describe('入力途中の行があるタブを閉じる', () => {
  it('出納帳のタブを閉じても行は帳簿に残り、開き直すと、同じ口座のタブの同じ欄から、打った文字のまま続けられる', async () => {
    const { wrapper, store, storage, folder } = await mountSampleBook()
    await openPage(wrapper, '仕訳日記帳')
    await selectScreen(wrapper, '出納帳')
    await selectTab(wrapper, '普通預金 / A銀行')
    const accountTab = selectedTabName(wrapper)
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('消耗')
    await typeText('架空の途中')
    expect(activeFieldName()).toBe('摘要')

    await closeScreen(wrapper, '出納帳')
    await settle(store)

    expect(screenTabNames(wrapper)).toEqual(['仕訳日記帳'])
    expect(voucherByText(await readYear(storage, folder), '架空の途中')).toMatchObject({ kind: 'cashbook', draft: true, date: '2024-05-03' })

    await openPage(wrapper, '出納帳')

    expect(screenTabNames(wrapper)).toEqual(['仕訳日記帳', '出納帳'])
    expect(selectedTabName(wrapper)).toBe(accountTab)
    expect(activeFieldName()).toBe('摘要')
    const editing = document.activeElement?.closest('.book-row') as Element
    expect(['日付', '相手科目', '摘要'].map((name) => fieldIn(editing, name as '日付').value)).toEqual(['5/3', '消耗品費', '架空の途中'])
  })

  it('貸借が合わない振替伝票のタブを閉じても、伝票は入力途中として帳簿に残る', async () => {
    const { wrapper, store, storage, folder } = await mountSampleBook()
    await openPage(wrapper, '振替伝票')
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '800', text: '架空の文具' })

    await closeScreen(wrapper, '振替伝票')
    await settle(store)

    expect(screenTabNames(wrapper)).toEqual(['出納帳'])
    expect(voucherByText(await readYear(storage, folder), '架空の文具')).toMatchObject({ kind: 'transfer', date: '2024-07-31', draft: true, no: null })
  })
})

describe('タブごとに覚える値', () => {
  it('出納帳の口座のタブと期間は、ほかのタブへ移って戻っても変わらず、帳簿を開き直すと初めに戻る', async () => {
    const { wrapper, session, folder } = await mountSampleBook()
    const firstAccountTab = selectedTabName(wrapper)
    const firstPeriod = periodText(wrapper)
    await selectTab(wrapper, '普通預金 / A銀行')
    await choosePeriod(wrapper, '3月')
    const chosen = { tab: selectedTabName(wrapper), period: periodText(wrapper) }
    expect(chosen).not.toEqual({ tab: firstAccountTab, period: firstPeriod })
    await openPage(wrapper, '仕訳日記帳')

    await selectScreen(wrapper, '出納帳')

    expect({ tab: selectedTabName(wrapper), period: periodText(wrapper) }).toEqual(chosen)

    await session.openBook(folder)
    await flushPromises()

    expect({ tab: selectedTabName(wrapper), period: periodText(wrapper) }).toEqual({ tab: firstAccountTab, period: firstPeriod })
  })

  // 続きから入力できないとき（要件定義.md 5.1）も、続きからにしないだけで、覚えた口座のタブと期間は残す
  it('入力の途中で離れた行が、離れている間に取り消しで無くなっても、出納帳の口座のタブと期間は変わらない', async () => {
    const { wrapper, store } = await mountSampleBook()
    await selectTab(wrapper, '普通預金 / A銀行')
    await choosePeriod(wrapper, '3月')
    const chosen = { tab: selectedTabName(wrapper), period: periodText(wrapper) }
    await focusNewRow(wrapper)
    await typeAndTab('3/5')
    await openPage(wrapper, '仕訳日記帳')
    store.undo()
    await settle(store)

    await selectScreen(wrapper, '出納帳')

    expect({ tab: selectedTabName(wrapper), period: periodText(wrapper) }).toEqual(chosen)
    expect(document.activeElement?.closest('.book-row') ?? null).toBeNull()
  })

  it('入力の途中で離れたあと、離れている間に年度を確定しても、出納帳の口座のタブと期間は変わらない', async () => {
    // 入力途中の伝票があると確定できないので、見本の帳簿から除いておく
    const { wrapper, store } = await mountSampleBook({
      editYear: (year) => ({ ...year, vouchers: year.vouchers.filter((voucher) => !voucher.draft), cardUses: year.cardUses.filter((use) => !use.draft) }),
    })
    await selectTab(wrapper, '普通預金 / A銀行')
    await choosePeriod(wrapper, '1月')
    const chosen = { tab: selectedTabName(wrapper), period: periodText(wrapper) }
    // 下書きでない行の摘要を書き換えたまま、ほかの画面へ移る
    const row = rowContaining(wrapper, '1月分')
    await clickRow(row)
    const text = fieldIn(rowContaining(wrapper, '1月分'), '摘要')
    await focusField(text)
    await typeText('の架空')
    await openPage(wrapper, '仕訳日記帳')
    await settle(store)
    expect(await store.closeYear()).toMatchObject({ ok: true })
    await settle(store)

    await selectScreen(wrapper, '出納帳')

    expect({ tab: selectedTabName(wrapper), period: periodText(wrapper) }).toEqual(chosen)
    expect(document.activeElement?.closest('.book-row') ?? null).toBeNull()
  })

  it.each(['カード', '振替伝票'])('%sの期間は、ほかのタブへ移って戻っても変わらない', async (name) => {
    const { wrapper } = await mountSampleBook()
    await openPage(wrapper, name)
    const firstPeriod = periodText(wrapper)
    await choosePeriod(wrapper, '3月')
    const chosen = periodText(wrapper)
    expect(chosen).not.toBe(firstPeriod)

    await selectScreen(wrapper, '出納帳')
    await selectScreen(wrapper, name)

    expect(periodText(wrapper)).toBe(chosen)
  })

  it('摘要の勘定科目の絞り込みは、ほかのタブへ移って戻っても変わらず、帳簿を開き直すと「すべて」に戻る', async () => {
    const { wrapper, session, folder } = await mountSampleBook()
    await openPage(wrapper, '摘要')
    const toggle = (): DOMWrapper<Element> => {
      const found = wrapper.get('main').findAll('button').filter((item) => textOf(item).startsWith('勘定科目：'))
      if (found.length !== 1) throw new Error(`勘定科目の絞り込みのボタンが${found.length}個ある（1個のはず）`)
      return found[0]
    }
    expect(textOf(toggle())).toBe('勘定科目：すべて')
    await click(toggle())
    const option = wrapper.get('main').findAll('[role="menuitemradio"]').find((item) => textOf(item) !== 'すべて')
    if (option === undefined) throw new Error('絞り込める勘定科目が無い')
    const chosen = `勘定科目：${textOf(option)}`
    await click(option)
    expect(textOf(toggle())).toBe(chosen)

    await selectScreen(wrapper, '出納帳')
    await selectScreen(wrapper, '摘要')

    expect(textOf(toggle())).toBe(chosen)

    await session.openBook(folder)
    await flushPromises()
    await openPage(wrapper, '摘要')

    expect(textOf(toggle())).toBe('勘定科目：すべて')
  })

  it('勘定科目・補助科目の区分と、補助科目を開いた勘定科目は、ほかのタブへ移って戻っても変わらず、帳簿を開き直すと初めに戻る', async () => {
    const { wrapper, session, folder } = await mountSampleBook()
    await openPage(wrapper, '勘定科目・補助科目')
    const tree = () => wrapper.get('main').get('[role="list"][aria-label="勘定科目の区分"]')
    const currentCategory = (): string => textOf(tree().get('[aria-current="true"]'))
    // 補助科目を開いている勘定科目の行の名前（3番目の欄）
    const expandedAccounts = (): string[] =>
      wrapper
        .get('main')
        .findAll('.r')
        .filter((row) => row.find('[aria-expanded="true"]').exists())
        .map((row) => compact(row.element.children[2]?.textContent ?? ''))
    expect(currentCategory()).toBe('現預金')
    const category = tree()
      .findAll('[role="button"]')
      .find((item) => textOf(item) === compact('販売費及び一般管理費'))
    if (category === undefined) throw new Error('区分「販売費及び一般管理費」のボタンが無い')
    await click(category)
    const rent = wrapper
      .get('main')
      .findAll('.r')
      .find((row) => compact(row.element.children[2]?.textContent ?? '') === compact('地代家賃'))
    if (rent === undefined) throw new Error('「地代家賃」の行が無い')
    // 貸借の欄を押して、行を選ぶ（名前の欄を押すと入力欄になる）
    await click(new DOMWrapper(rent.element.children[1] as Element))
    expect({ category: currentCategory(), expanded: expandedAccounts() }).toEqual({ category: '販売費及び一般管理費', expanded: ['地代家賃'] })

    await selectScreen(wrapper, '出納帳')
    await selectScreen(wrapper, '勘定科目・補助科目')

    expect({ category: currentCategory(), expanded: expandedAccounts() }).toEqual({ category: '販売費及び一般管理費', expanded: ['地代家賃'] })

    await session.openBook(folder)
    await flushPromises()
    await openPage(wrapper, '勘定科目・補助科目')

    expect({ category: currentCategory(), expanded: expandedAccounts() }).toEqual({ category: '現預金', expanded: [] })
  })

  it('仕訳を検索の言葉は、ほかのタブへ移って戻っても変わらない', async () => {
    const { wrapper } = await mountSampleBook()
    await click(clickableByName(wrapper.get('header'), '⌘F 仕訳を検索'))
    const query = wrapper.get('#journal-search-query').element as HTMLInputElement
    query.focus()
    query.value = '家賃'
    query.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()

    await selectScreen(wrapper, '出納帳')
    await selectScreen(wrapper, '仕訳を検索')

    expect((wrapper.get('#journal-search-query').element as HTMLInputElement).value).toBe('家賃')
  })
})

// 見本の帳簿の、振替伝票の画面に出る伝票（並び順）: 2/29 no2 家賃 / 5/10 no6 見本商店 / 6/1 入力途中の見本 / 12/31 no7 / 12/31 no8
describe('振替伝票のタブの伝票', () => {
  // 振替伝票の画面で、2月の家賃の伝票（2月の伝票 1/1）を出す
  async function showRentSlip(wrapper: VueWrapper): Promise<void> {
    await openPage(wrapper, '振替伝票')
    await choosePeriod(wrapper, '2月')
    await click(pageButton(wrapper, '前の伝票'))
    expect(slipCount(wrapper)).toBe('2月の伝票1/1')
  }

  it('タブを押して戻ると、出していた伝票が出る', async () => {
    const { wrapper } = await mountSampleBook()
    await showRentSlip(wrapper)

    await selectScreen(wrapper, '出納帳')
    await selectScreen(wrapper, '振替伝票')

    expect(slipCount(wrapper)).toBe('2月の伝票1/1')
  })

  it('出納帳で日付を別の月に変えてタブへ戻ると、同じ振替伝票が訂正後の月と位置で出る', async () => {
    const { wrapper } = await mountSampleBook({
      editYear: (year) => ({
        ...year,
        vouchers: year.vouchers.map((voucher) => voucher.no === 2 ? { ...voucher, date: '2024-04-29' } : voucher),
      }),
    })
    await openPage(wrapper, '振替伝票')
    await choosePeriod(wrapper, '4月')
    await click(pageButton(wrapper, '前の伝票'))
    expect(periodText(wrapper)).toBe('期間：4月')
    expect(slipCount(wrapper)).toBe('4月の伝票1/1')
    expect(slipField(wrapper, '日付').value).toBe('4/29')
    expect(filledLines(wrapper)[0][6]).toBe('家賃')

    await selectScreen(wrapper, '出納帳')
    await selectTab(wrapper, '普通預金 / A銀行')
    await openSlip(wrapper, '家賃')
    await enterDate(wrapper)
    await typeAndTab('5/11')
    await clickRow(bookRows(wrapper, '家賃')[0])
    await selectScreen(wrapper, '振替伝票')

    expect(slipField(wrapper, '日付').value).toBe('5/11')
    expect(filledLines(wrapper)[0][6]).toBe('家賃')
    expect({ period: periodText(wrapper), position: slipCount(wrapper) }).toEqual({
      period: '期間：5月',
      position: '5月の伝票2/2',
    })
  })

  it('隣のタブを閉じて振替伝票のタブへ移ったときも、出していた伝票が出る', async () => {
    const { wrapper } = await mountSampleBook()
    await showRentSlip(wrapper)
    await openPage(wrapper, '仕訳日記帳')

    await closeScreen(wrapper, '仕訳日記帳')

    expect(currentScreenTab(wrapper)).toBe('振替伝票')
    expect(slipCount(wrapper)).toBe('2月の伝票1/1')
  })

  it.each<[string, (wrapper: VueWrapper) => Promise<void>]>([
    ['メニューの「振替伝票」', (wrapper) => openPage(wrapper, '振替伝票')],
    ['「戻る」', (wrapper) => pressHeader(wrapper, '戻る')],
  ])('ほかの画面から%sで移ると、新しい伝票が出る', async (_label, move) => {
    const { wrapper } = await mountSampleBook()
    await showRentSlip(wrapper)
    await openPage(wrapper, '仕訳日記帳')

    await move(wrapper)

    expect(currentScreenTab(wrapper)).toBe('振替伝票')
    expect(slipCount(wrapper)).toBe('2月の伝票新規/1')
  })
})

describe('「戻る」「進む」で閉じた画面へ移る', () => {
  it('「戻る」で閉じた画面へ移ると、その画面のタブを末尾に開き直す', async () => {
    const { wrapper } = await mountSampleBook()
    await openPage(wrapper, '仕訳日記帳')
    await openPage(wrapper, '摘要')
    await closeScreen(wrapper, '仕訳日記帳')

    await pressHeader(wrapper, '戻る')

    expect(screenTabNames(wrapper)).toEqual(['出納帳', '摘要', '仕訳日記帳'])
    expect(currentScreenTab(wrapper)).toBe('仕訳日記帳')
    expect(pageTitle(wrapper)).toBe('仕訳日記帳')
  })

  it('「進む」で閉じた画面へ移ると、その画面のタブを末尾に開き直す', async () => {
    const { wrapper } = await mountSampleBook()
    await openPage(wrapper, '仕訳日記帳')
    await openPage(wrapper, '摘要')
    await pressHeader(wrapper, '戻る')
    await pressHeader(wrapper, '戻る')
    await closeScreen(wrapper, '仕訳日記帳')

    await pressHeader(wrapper, '進む')

    expect(screenTabNames(wrapper)).toEqual(['出納帳', '摘要', '仕訳日記帳'])
    expect(currentScreenTab(wrapper)).toBe('仕訳日記帳')
    expect(pageTitle(wrapper)).toBe('仕訳日記帳')
  })
})

describe('開いていたタブは残さない', () => {
  it('タブを増やしてから同じ帳簿を開き直すと、出納帳のタブが1つだけになる', async () => {
    const { wrapper, session, folder } = await mountSampleBook()
    await openPage(wrapper, '仕訳日記帳')
    await openPage(wrapper, '摘要')

    await session.openBook(folder)
    await flushPromises()

    expect(screenTabNames(wrapper)).toEqual(['出納帳'])
    expect(pageTitle(wrapper)).toBe('出納帳')
    expect(hasClickable(screenTabList(wrapper), '出納帳を閉じる')).toBe(false)
  })

  it('ほかの画面を見ていた帳簿を、起動し直して開いても、出納帳のタブが1つだけ', async () => {
    const first = await mountSampleBook()
    await openPage(first.wrapper, '摘要')
    await settle(first.store)
    first.wrapper.unmount()

    const second = await mountApp(first.storage, () => new Date('2024-12-12T09:30:00+09:00'))
    await second.session.openBook(first.folder)
    await flushPromises()

    expect(screenTabNames(second.wrapper)).toEqual(['出納帳'])
    expect(pageTitle(second.wrapper)).toBe('出納帳')
  })
})

describe('閲覧のみで開いた帳簿', () => {
  const NOW = new Date('2026-12-12T09:30:00+09:00')
  const OFFICE = '架空の事業所'
  const FOLDER = yearFolderOf(OFFICE, TEST_YEAR)
  const OTHER_DEVICE = 'd_bbbbbbbbbbbb'

  // 年度のフォルダの、すべてのファイルの場所と中身
  async function folderContents(storage: LedgerStorage): Promise<Record<string, string>> {
    const contents: Record<string, string> = {}
    const readIn = async (dir?: string): Promise<void> => {
      for (const entry of await storage.listDir(FOLDER, dir)) {
        const path = dir === undefined ? entry.name : `${dir}/${entry.name}`
        if (entry.isDirectory) await readIn(path)
        else contents[path] = await storage.readText(FOLDER, path)
      }
    }
    await readIn()
    return contents
  }

  it('タブを開く・移る・閉じるができ、年度のフォルダのファイルは変わらない', async () => {
    // 1分ごとの印の書き直しを、テストの間に走らせない
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      const storage = await storageWithLedgers([{ name: OFFICE, filing: 'blue', year: TEST_YEAR }])
      const lock = { deviceId: OTHER_DEVICE, deviceName: null, openedAt: formatDateTime(NOW), heartbeatAt: formatDateTime(NOW) }
      await storage.saveText(FOLDER, `locks/${OTHER_DEVICE}.json`, `${JSON.stringify(lock)}\n`, OTHER_DEVICE)
      const { wrapper, store, session } = await mountApp(storage, () => NOW)
      const opening = session.openBook(FOLDER)
      await flushPromises()
      const dialog = openNoticeDialog()
      if (dialog === null) throw new Error('ほかのパソコンで開いているときの窓が出ていない')
      await clickInDialog(dialog, '閲覧のみで開く')
      await opening
      await flushPromises()
      expect(store.canEditLedger.value).toBe(false)
      const before = await folderContents(storage)

      await openPage(wrapper, '仕訳日記帳')
      await openPage(wrapper, '摘要')
      await selectScreen(wrapper, '出納帳')
      await closeScreen(wrapper, '仕訳日記帳')
      await closeScreen(wrapper, '出納帳')
      await settle(store)

      expect(screenTabNames(wrapper)).toEqual(['摘要'])
      expect(pageTitle(wrapper)).toBe('摘要')
      expect(await folderContents(storage)).toEqual(before)
    } finally {
      vi.useRealTimers()
    }
  })
})
