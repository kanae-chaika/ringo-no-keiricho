import { describe, expect, it } from 'vitest'
import { createScreenTabs } from '../../src/stores/screenTabs'
import { pageIdOf } from './pages'

// 開いた画面のタブの一覧（要件定義.md 3章「開いた画面のタブ」、docs/design/TabsSplit.html の move・shut）。
const CASHBOOK = pageIdOf('出納帳')
const JOURNAL = pageIdOf('仕訳日記帳')
const DESCRIPTIONS = pageIdOf('摘要')

describe('開いた画面のタブの一覧', () => {
  it('初めは、渡した画面のタブだけがあり、閉じられない', () => {
    const tabs = createScreenTabs(CASHBOOK)

    expect(tabs.pages.value).toEqual([CASHBOOK])
    expect(tabs.canClose.value).toBe(false)
  })

  it('開くと末尾に足し、もう開いている画面を開いても、同じ画面のタブは増えない', () => {
    const tabs = createScreenTabs(CASHBOOK)

    tabs.open(JOURNAL)
    tabs.open(DESCRIPTIONS)
    tabs.open(CASHBOOK)

    expect(tabs.pages.value).toEqual([CASHBOOK, JOURNAL, DESCRIPTIONS])
    expect(tabs.canClose.value).toBe(true)
  })

  it('タブが1つだけのときは、閉じても残る', () => {
    const tabs = createScreenTabs(CASHBOOK)

    tabs.close(CASHBOOK)

    expect(tabs.pages.value).toEqual([CASHBOOK])
  })

  it('閉じたタブは一覧から消え、ほかのタブの並びは変わらない。1つになると閉じられない', () => {
    const tabs = createScreenTabs(CASHBOOK)
    tabs.open(JOURNAL)
    tabs.open(DESCRIPTIONS)

    tabs.close(JOURNAL)
    expect(tabs.pages.value).toEqual([CASHBOOK, DESCRIPTIONS])

    tabs.close(CASHBOOK)
    expect(tabs.pages.value).toEqual([DESCRIPTIONS])
    expect(tabs.canClose.value).toBe(false)
  })

  it('隣のタブは右隣で、右隣が無ければ左隣', () => {
    const tabs = createScreenTabs(CASHBOOK)
    tabs.open(JOURNAL)
    tabs.open(DESCRIPTIONS)

    expect(tabs.neighborOf(CASHBOOK)).toBe(JOURNAL)
    expect(tabs.neighborOf(JOURNAL)).toBe(DESCRIPTIONS)
    expect(tabs.neighborOf(DESCRIPTIONS)).toBe(JOURNAL)
  })

  it('閉じたあとに開き直すと、末尾に足す', () => {
    const tabs = createScreenTabs(CASHBOOK)
    tabs.open(JOURNAL)
    tabs.open(DESCRIPTIONS)
    tabs.close(JOURNAL)

    tabs.open(JOURNAL)

    expect(tabs.pages.value).toEqual([CASHBOOK, DESCRIPTIONS, JOURNAL])
  })

  it('reset すると、渡した画面のタブだけになる', () => {
    const tabs = createScreenTabs(CASHBOOK)
    tabs.open(JOURNAL)
    tabs.open(DESCRIPTIONS)

    tabs.reset(CASHBOOK)

    expect(tabs.pages.value).toEqual([CASHBOOK])
    expect(tabs.canClose.value).toBe(false)
  })
})
