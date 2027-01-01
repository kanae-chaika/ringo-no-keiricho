// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  click,
  clickableByName,
  compact,
  editYearFile,
  firstMissingInOrder,
  hasClickable,
  mountApp,
  recentBookOpenButton,
  storageWithLedgers,
  textOf,
  timeLabel,
} from './mountApp'
import { TEST_YEAR, newCashIncomeVoucher, yearFolderOf } from './support'

enableAutoUnmount(afterEach)

// order「2. アプリの枠」「5. 保存したことの知らせ」。メニューは要件定義.md 3章の表のとおり（「使い方」は、見出しの無い、いちばん下の項目）。
const NOW = () => new Date('2026-12-12T09:30:00+09:00')
const OFFICE_A = '架空の事業所'
const OFFICE_B = '架空の第二事業所'
const OFFICE_NAME_PAGE = '事業所の名前'

const MENU: { title: string | null; pages: string[] }[] = [
  { title: '入力', pages: ['出納帳', 'カード', '振替伝票', '按分一括'] },
  { title: '帳票', pages: ['仕訳日記帳', '総勘定元帳・補助元帳', '補助残高一覧表', '合計残高試算表', '年間推移試算表', '訂正・削除の履歴'] },
  { title: '資産', pages: ['資産管理台帳'] },
  { title: '設定', pages: [OFFICE_NAME_PAGE, '勘定科目・補助科目', '摘要', '繰越・確定', 'データの取り込み', '事務手続の書類'] },
  { title: null, pages: ['使い方'] },
]
const PAGE_NAMES = MENU.flatMap((group) => group.pages)

// 帳簿を作り、1つ目を開いたところまで進める。
async function mountOpened(names: string[]) {
  const storage = await storageWithLedgers(names.map((name) => ({ name, filing: 'blue' as const, year: TEST_YEAR })))
  const mounted = await mountApp(storage, NOW)
  await mounted.session.openBook(yearFolderOf(names[0], TEST_YEAR))
  await flushPromises()
  return { storage, ...mounted }
}

function menuNames(wrapper: VueWrapper): string[] {
  return wrapper
    .get('nav')
    .findAll('button, a')
    .map((item) => textOf(item))
}

// メニューで選択中になっている画面の名前
function currentPage(wrapper: VueWrapper): string[] {
  return wrapper
    .get('nav')
    .findAll('[aria-current="page"]')
    .map((item) => textOf(item))
}

function isDisabled(wrapper: VueWrapper, name: string): boolean {
  const target = clickableByName(wrapper.get('header'), name)
  return target.element.tagName === 'BUTTON' && target.attributes('disabled') !== undefined
}

describe('メニュー', () => {
  it('4つの見出しと、全部の画面の名前が、要件定義の順に出る', async () => {
    const { wrapper } = await mountOpened([OFFICE_A])

    expect(menuNames(wrapper)).toEqual(PAGE_NAMES.map(compact))
    const officeNamePage = clickableByName(wrapper.get('nav'), OFFICE_NAME_PAGE)
    expect(officeNamePage.element.parentElement?.querySelector('.gl')?.textContent).toBe('設定')
    const sequence = MENU.flatMap((group) => (group.title === null ? group.pages : [group.title, ...group.pages]))
    expect(firstMissingInOrder(textOf(wrapper.get('nav')), sequence)).toBeNull()
  })

  it('いちばん下の「使い方」は、見出しを付けず、設定とは別のまとまりに出す。押すと使い方の画面が出る', async () => {
    const { wrapper } = await mountOpened([OFFICE_A])
    const nav = wrapper.get('nav')

    expect(textOf(nav).endsWith(compact('事務手続の書類使い方'))).toBe(true)
    expect(clickableByName(nav, '使い方').element.parentElement).not.toBe(clickableByName(nav, '事務手続の書類').element.parentElement)

    await click(clickableByName(nav, '使い方'))

    expect(currentPage(wrapper)).toEqual(['使い方'])
    expect(textOf(wrapper.get('main').get('h1'))).toBe('使い方')
  })

  it('開いた直後は出納帳が選択中で、中身に出納帳が出る', async () => {
    const { wrapper } = await mountOpened([OFFICE_A])

    expect(currentPage(wrapper)).toEqual(['出納帳'])
    expect(textOf(wrapper.get('main').get('h1'))).toBe('出納帳')
  })

  it('「データの取り込み」から出納帳を選ぶと、出納帳に戻る', async () => {
    const { wrapper } = await mountOpened([OFFICE_A])
    await click(clickableByName(wrapper.get('nav'), 'データの取り込み'))

    await click(clickableByName(wrapper.get('nav'), '出納帳'))

    expect(textOf(wrapper.get('main').get('h1'))).toBe('出納帳')
  })

  it('画面を移っても、ヘッダーとメニューは出たまま', async () => {
    const { wrapper } = await mountOpened([OFFICE_A])

    await click(clickableByName(wrapper.get('nav'), '仕訳日記帳'))

    expect(textOf(wrapper.get('header'))).toContain(compact(OFFICE_A))
    expect(menuNames(wrapper)).toEqual(PAGE_NAMES.map(compact))
  })
})

describe('戻る・進む', () => {
  async function pressCommand(target: Element, key: string): Promise<KeyboardEvent> {
    const event = new KeyboardEvent('keydown', { key, metaKey: true, bubbles: true, cancelable: true })
    target.dispatchEvent(event)
    await flushPromises()
    return event
  }

  it('開いた直後は、どちらも押せない', async () => {
    const { wrapper } = await mountOpened([OFFICE_A])

    expect(isDisabled(wrapper, '戻る')).toBe(true)
    expect(isDisabled(wrapper, '進む')).toBe(true)
  })

  it('移った順に戻り、戻った順に進む', async () => {
    const { wrapper } = await mountOpened([OFFICE_A])
    const header = wrapper.get('header')
    await click(clickableByName(wrapper.get('nav'), 'データの取り込み'))
    await click(clickableByName(wrapper.get('nav'), '繰越・確定'))

    await click(clickableByName(header, '戻る'))
    expect(currentPage(wrapper)).toEqual(['データの取り込み'])
    expect(textOf(wrapper.get('main').get('h1'))).toBe('データの取り込み')

    await click(clickableByName(header, '戻る'))
    expect(currentPage(wrapper)).toEqual(['出納帳'])
    expect(textOf(wrapper.get('main').get('h1'))).toBe('出納帳')
    expect(isDisabled(wrapper, '戻る')).toBe(true)
    expect(isDisabled(wrapper, '進む')).toBe(false)

    await click(clickableByName(header, '進む'))
    expect(currentPage(wrapper)).toEqual(['データの取り込み'])
    await click(clickableByName(header, '進む'))
    expect(currentPage(wrapper)).toEqual([compact('繰越・確定')])
    expect(isDisabled(wrapper, '進む')).toBe(true)
  })

  it.each([
    ['[', ']'],
    ['ArrowLeft', 'ArrowRight'],
  ])('command + %s で戻り、command + %s で進む。戻れないときは動かない', async (back, forward) => {
    const { wrapper } = await mountOpened([OFFICE_A])
    await click(clickableByName(wrapper.get('nav'), 'データの取り込み'))

    await pressCommand(document.body, back)
    expect(currentPage(wrapper)).toEqual(['出納帳'])
    await pressCommand(document.body, back)
    expect(currentPage(wrapper)).toEqual(['出納帳'])
    await pressCommand(document.body, forward)
    expect(currentPage(wrapper)).toEqual(['データの取り込み'])
  })

  it('文字の欄では、command + ← は文字の始めへ動くキーのまま残し、command + [ で戻る', async () => {
    const { wrapper } = await mountOpened([OFFICE_A])
    await click(clickableByName(wrapper.get('nav'), '訂正・削除の履歴'))
    const field = wrapper.get('main').get('input').element

    expect((await pressCommand(field, 'ArrowLeft')).defaultPrevented).toBe(false)
    expect(currentPage(wrapper)).toEqual([compact('訂正・削除の履歴')])
    expect((await pressCommand(field, '[')).defaultPrevented).toBe(true)
    expect(currentPage(wrapper)).toEqual(['出納帳'])
  })

  it('戻ったあとに別の画面へ移ると、進めなくなる', async () => {
    const { wrapper } = await mountOpened([OFFICE_A])
    await click(clickableByName(wrapper.get('nav'), 'データの取り込み'))
    await click(clickableByName(wrapper.get('header'), '戻る'))

    await click(clickableByName(wrapper.get('nav'), '仕訳日記帳'))

    expect(isDisabled(wrapper, '進む')).toBe(true)
    await click(clickableByName(wrapper.get('header'), '戻る'))
    expect(currentPage(wrapper)).toEqual(['出納帳'])
  })
})

describe('ヘッダー', () => {
  it('開いている帳簿の事業所・年度・確定の状態（未確定）を出す', async () => {
    const { wrapper } = await mountOpened([OFFICE_A])
    const header = wrapper.get('header')

    expect(textOf(header)).toContain(compact(OFFICE_A))
    expect(hasClickable(header, `${TEST_YEAR}年`)).toBe(true)
    expect(textOf(header)).toContain('未確定')
    expect(textOf(header)).not.toContain('確定済み')
  })

  it('確定した年度の帳簿では「確定済み」と年度に記録した事業所の名前を出す', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    await editYearFile(storage, yearFolderOf(OFFICE_A, TEST_YEAR), TEST_YEAR, (year) => ({
      ...year, officeName: OFFICE_B, status: 'closed', closedAt: '2027-03-01T10:00:00+09:00',
    }))
    const { wrapper, session } = await mountApp(storage, NOW)

    await session.openBook(yearFolderOf(OFFICE_A, TEST_YEAR))
    await flushPromises()

    expect(wrapper.get('header .office').text()).toBe(OFFICE_B)
    expect(textOf(wrapper.get('header'))).toContain('確定済み')
    expect(textOf(wrapper.get('header'))).not.toContain('未確定')

    await click(clickableByName(wrapper.get('header'), 'はじめの画面'))
    expect(wrapper.get('.left-book-name').text()).toBe(OFFICE_B)
  })

  it('別の帳簿を開き直すと、同じ画面のヘッダーが、開き直した帳簿の値に変わる', async () => {
    const storage = await storageWithLedgers([
      { name: OFFICE_A, filing: 'blue', year: TEST_YEAR },
      { name: OFFICE_B, filing: 'white', year: TEST_YEAR + 1 },
    ])
    await editYearFile(storage, yearFolderOf(OFFICE_B, TEST_YEAR + 1), TEST_YEAR + 1, (year) => ({ ...year, status: 'closed', closedAt: '2028-03-01T10:00:00+09:00' }))
    const { wrapper, session } = await mountApp(storage, NOW)
    await session.openBook(yearFolderOf(OFFICE_A, TEST_YEAR))
    await flushPromises()
    expect(textOf(wrapper.get('header'))).toContain(compact(OFFICE_A))

    await click(clickableByName(wrapper.get('header'), 'はじめの画面'))
    await click(recentBookOpenButton(wrapper, OFFICE_B, TEST_YEAR + 1))

    const header = wrapper.get('header')
    expect(textOf(header)).toContain(compact(OFFICE_B))
    expect(textOf(header)).not.toContain(compact(OFFICE_A))
    expect(hasClickable(header, `${TEST_YEAR + 1}年`)).toBe(true)
    expect(hasClickable(header, `${TEST_YEAR}年`)).toBe(false)
    expect(textOf(header)).toContain('確定済み')
    expect(textOf(header)).not.toContain('未確定')
  })

  it('家のボタンを押すと、はじめの画面へ移る。事業所の名前は、押せない文字で出す', async () => {
    const { wrapper } = await mountOpened([OFFICE_A])

    expect(hasClickable(wrapper.get('header'), OFFICE_A)).toBe(false)

    await click(clickableByName(wrapper.get('header'), 'はじめの画面'))

    expect(textOf(wrapper.get('h1'))).toBe('帳簿を選ぶ')
    expect(wrapper.find('nav').exists()).toBe(false)
  })

  it('年度のボタンを押すと、元の画面のまま、開いている年度に印が付いた一覧が出る', async () => {
    const { wrapper } = await mountOpened([OFFICE_A])
    await click(clickableByName(wrapper.get('nav'), '仕訳日記帳'))

    const header = wrapper.get('header')
    await click(clickableByName(header, `${TEST_YEAR}年`))

    expect(currentPage(wrapper)).toEqual(['仕訳日記帳'])
    expect(textOf(wrapper.get('main').get('h1'))).toBe('仕訳日記帳')
    const selected = header.get('[role="menu"]').get('[role="menuitemradio"][aria-checked="true"]')
    expect(textOf(selected)).toBe(`${TEST_YEAR}年`)
    expect(document.activeElement).toBe(selected.element)
  })

  it('ブラウザでは別ウインドウで開くボタンを押せない', async () => {
    const name = '別ウインドウで開く'
    const { wrapper } = await mountOpened([OFFICE_A])

    expect(isDisabled(wrapper, name)).toBe(true)
  })

  // アイコンだけのボタン。名前は、マウスを乗せると出る（title）
  it.each(['並べて表示', '別ウインドウで開く'])('「%s」はアイコンだけで文字を出さず、マウスを乗せると名前が出る', async (name) => {
    const { wrapper } = await mountOpened([OFFICE_A])

    const button = clickableByName(wrapper.get('header'), name)

    expect(textOf(button)).toBe('')
    expect(button.attributes('title')).toBe(name)
  })
})

describe('保存したことの知らせ', () => {
  function savedNotices(wrapper: VueWrapper): string[] {
    return wrapper
      .findAll('[role="status"]')
      .map((item) => textOf(item))
      .filter((text) => text.includes('保存しました'))
  }

  it('保存する前は出さず、保存すると、同じ画面に「保存しました」と保存した時刻が出る', async () => {
    const { wrapper, store } = await mountOpened([OFFICE_A])
    expect(savedNotices(wrapper)).toEqual([])
    expect(textOf(wrapper)).not.toContain('保存しました')

    store.applyChange('year', (year) => ({ ...year, vouchers: [...year.vouchers, newCashIncomeVoucher('v_aaaaaaaaaaa1')] }))
    await store.flushSaves()
    await flushPromises()

    expect(savedNotices(wrapper)).toEqual([`保存しました${timeLabel(NOW())}`])
  })

  it('出納帳以外の画面にいても出る', async () => {
    const { wrapper, store } = await mountOpened([OFFICE_A])
    await click(clickableByName(wrapper.get('nav'), 'データの取り込み'))

    store.applyChange('year', (year) => ({ ...year, vouchers: [...year.vouchers, newCashIncomeVoucher('v_aaaaaaaaaaa1')] }))
    await store.flushSaves()
    await flushPromises()

    expect(savedNotices(wrapper)).toEqual([`保存しました${timeLabel(NOW())}`])
    expect(textOf(wrapper.get('main').get('h1'))).toBe('データの取り込み')
  })

  it('「保存しました」のあとで保存に失敗すると、同じ画面で「保存しました」に代わって失敗を出し、次に保存できれば「保存しました」に戻る', async () => {
    const { wrapper, store, storage } = await mountOpened([OFFICE_A])
    store.applyChange('year', (year) => ({ ...year, vouchers: [...year.vouchers, newCashIncomeVoucher('v_aaaaaaaaaaa1')] }))
    await store.flushSaves()
    await flushPromises()
    expect(savedNotices(wrapper)).toEqual([`保存しました${timeLabel(NOW())}`])

    vi.spyOn(storage, 'saveText').mockRejectedValueOnce(new Error('書き込めない'))
    store.applyChange('year', (year) => ({ ...year, vouchers: [...year.vouchers, newCashIncomeVoucher('v_aaaaaaaaaaa2')] }))
    await store.flushSaves()
    await flushPromises()

    const failedHeader = textOf(wrapper.get('header'))
    expect(failedHeader).toContain('保存できませんでした')
    expect(failedHeader).not.toContain('保存しました')

    store.applyChange('year', (year) => ({ ...year, vouchers: [...year.vouchers, newCashIncomeVoucher('v_aaaaaaaaaaa3')] }))
    await store.flushSaves()
    await flushPromises()

    expect(savedNotices(wrapper)).toEqual([`保存しました${timeLabel(NOW())}`])
    expect(textOf(wrapper.get('header'))).not.toContain('保存できませんでした')
  })

  it('別の帳簿を開き直すと、前の帳簿の知らせは消える', async () => {
    const { wrapper, store } = await mountOpened([OFFICE_A, OFFICE_B])
    store.applyChange('year', (year) => ({ ...year, vouchers: [...year.vouchers, newCashIncomeVoucher('v_aaaaaaaaaaa1')] }))
    await store.flushSaves()
    await flushPromises()
    expect(savedNotices(wrapper)).toHaveLength(1)

    await click(clickableByName(wrapper.get('header'), 'はじめの画面'))
    await click(recentBookOpenButton(wrapper, OFFICE_B, TEST_YEAR))

    expect(textOf(wrapper.get('header'))).toContain(compact(OFFICE_B))
    expect(savedNotices(wrapper)).toEqual([])
  })
})

describe('ウインドウにファイルを落としたとき', () => {
  // webview の既定の動きでは、画面が落としたファイルに置き換わる
  function dropEvent(type: string, types: string[]): Event {
    return Object.defineProperty(new Event(type, { bubbles: true, cancelable: true }), 'dataTransfer', { value: { types, dropEffect: 'copy' } })
  }

  it('ファイルとリンクは既定の動きを止め、文字のドラッグは止めない', async () => {
    await mountOpened([OFFICE_A])

    for (const type of ['dragover', 'drop']) {
      const results = [['Files'], ['text/uri-list', 'text/plain'], ['text/plain']].map((types) => {
        const event = dropEvent(type, types)
        document.body.dispatchEvent(event)
        return event.defaultPrevented
      })
      expect(results).toEqual([true, true, false])
    }
  })
})
