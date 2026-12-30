// @vitest-environment happy-dom
import { enableAutoUnmount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { press } from './cashbookInput'
import { click, clickableByName } from './mountApp'
import { TAB_STEP, isCurrentTabWhollyVisible, layOutScreenTabs } from './screenTabsLayout'
import { mountSampleBook, openPage } from './transferPage'

enableAutoUnmount(afterEach)

// 開いた画面のタブが、縮めても入りきらないとき（要件定義.md 3章「開いた画面のタブ」）。
// タブの並びだけを横に動かせ、画面を移った・タブを足した・閉じたときは、いま見ている画面のタブ（× を含む）が全部見える位置まで動かす。
// happy-dom は大きさを計算しないので、タブの並びとタブの位置を screenTabsLayout.ts で決まった値にして確かめる。
// スクロールバーを出さないこと、画面全体や中身が横に動かないこと、入りきるときの見た目（下線とのつながり）は、Mac のアプリで確かめる。

// 出納帳のほかに開く11の画面（出納帳と合わせて12個のタブ）
const SCREENS = ['振替伝票', '按分一括', '仕訳日記帳', '総勘定元帳・補助元帳', '補助残高一覧表', '合計残高試算表', '年間推移試算表', '訂正・削除の履歴', '資産管理台帳', '勘定科目・補助科目', '摘要'] as const

// タブ4つ分ほどしか入らない並びの幅（タブ12個は入りきらない）
const NARROW_WIDTH = TAB_STEP * 4

let restoreLayout: (() => void) | null = null
afterEach(() => {
  restoreLayout?.()
  restoreLayout = null
})

function tabList(wrapper: VueWrapper): HTMLElement {
  return wrapper.get('[role="tablist"][aria-label="開いている画面"]').element as HTMLElement
}

async function mountWithWidth(width: number) {
  restoreLayout = layOutScreenTabs(width)
  return mountSampleBook()
}

async function openAll(wrapper: VueWrapper): Promise<void> {
  for (const screen of SCREENS) await openPage(wrapper, screen)
}

// タブの並びを、自分で右の端までスクロールしたところにする
function scrollToEnd(list: HTMLElement): void {
  list.scrollLeft = list.scrollWidth
  expect(list.scrollLeft).toBeGreaterThan(0)
}

async function selectScreen(wrapper: VueWrapper, name: string): Promise<void> {
  await click(clickableByName(wrapper.get('[role="tablist"][aria-label="開いている画面"]'), name))
}

describe('入りきらないとき', () => {
  it('タブを足すたびに、足したタブ（いま見ている画面）が全部見える位置まで並びを動かす', async () => {
    const { wrapper } = await mountWithWidth(NARROW_WIDTH)

    for (const screen of SCREENS) {
      await openPage(wrapper, screen)
      expect(isCurrentTabWhollyVisible(tabList(wrapper)), `「${screen}」を開いたあと`).toBe(true)
    }
    expect(tabList(wrapper).scrollLeft).toBeGreaterThan(0)
  })

  it('見えていない左のタブの画面へ移ると、そのタブが見える位置まで戻す', async () => {
    const { wrapper } = await mountWithWidth(NARROW_WIDTH)
    await openAll(wrapper)
    scrollToEnd(tabList(wrapper))

    await selectScreen(wrapper, '出納帳')

    expect(isCurrentTabWhollyVisible(tabList(wrapper))).toBe(true)
    expect(tabList(wrapper).scrollLeft).toBe(0)
  })

  it('メニューから、もう開いている見えないタブの画面を選んでも、そのタブが見える位置まで動かす', async () => {
    const { wrapper } = await mountWithWidth(NARROW_WIDTH)
    await openAll(wrapper)
    scrollToEnd(tabList(wrapper))

    await openPage(wrapper, '按分一括')

    expect(isCurrentTabWhollyVisible(tabList(wrapper))).toBe(true)
  })

  it('いま見ている画面のタブを閉じると、次に出す画面のタブが見える位置まで動かす', async () => {
    const { wrapper } = await mountWithWidth(NARROW_WIDTH)
    await openAll(wrapper)
    await selectScreen(wrapper, '振替伝票')
    scrollToEnd(tabList(wrapper))

    await click(clickableByName(wrapper.get('[role="tablist"][aria-label="開いている画面"]'), '振替伝票を閉じる'))

    expect(isCurrentTabWhollyVisible(tabList(wrapper))).toBe(true)
  })

  it('⌘[ で戻ったときも、戻った先の画面のタブが見える位置まで動かす', async () => {
    const { wrapper } = await mountWithWidth(NARROW_WIDTH)
    await openAll(wrapper)
    await selectScreen(wrapper, '出納帳')

    await press('[', { metaKey: true })

    expect(isCurrentTabWhollyVisible(tabList(wrapper))).toBe(true)
    expect(tabList(wrapper).scrollLeft).toBeGreaterThan(0)
  })
})

describe('入りきるとき', () => {
  it('全部のタブが入る幅では、タブを足しても移っても並びを動かさない', async () => {
    const { wrapper } = await mountWithWidth(TAB_STEP * (SCREENS.length + 1))

    await openAll(wrapper)
    expect(tabList(wrapper).scrollLeft).toBe(0)
    await selectScreen(wrapper, '出納帳')
    expect(tabList(wrapper).scrollLeft).toBe(0)
  })
})
