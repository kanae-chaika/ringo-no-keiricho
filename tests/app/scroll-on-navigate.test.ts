// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { click, clickableByName, textOf } from './mountApp'
import { leftPane, openInPane, openSplit, rightPane } from './splitView'
import { elementsWithText, mountSampleBook, openPage } from './transferPage'

enableAutoUnmount(afterEach)

// 画面を切り替えたとき、いちばん上から表示する（Issue 旧#48）。
// 中身の欄（App の main）は画面が替わっても同じ要素のままなので、前の画面のスクロールの位置が残らないことを確かめる。
// 行を指定して開いた画面（仕訳日記帳の行をクリックして開く出納帳など）は、その行へスクロールした位置のままにする。
// happy-dom は scrollTop を入れても丸めないので、スクロールした位置は scrollTop を入れて表す。
//
// 見本の帳簿（2024年）: 開くと出納帳が出る。no1 は出納帳の伝票「1月分」（普通預金 / A銀行）。
const FIRST_VOUCHER_ID = 'v_4k8m2x6c1v9n'
const FIRST_TEXT = '1月分'

const mainOf = (wrapper: VueWrapper): HTMLElement => wrapper.get('main').element as HTMLElement
const pageTitle = (wrapper: VueWrapper): string => textOf(wrapper.get('main').get('h1'))

let scrollIntoView: MockInstance<Element['scrollIntoView']>

beforeEach(() => {
  // 出納帳が、指定された行を見える所に出すときに使う（happy-dom には無い）
  scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
})
afterEach(() => {
  scrollIntoView.mockRestore()
})

describe('メニューで画面を切り替えたとき', () => {
  it('勘定科目・補助科目を下へスクロールしてから仕訳日記帳を押すと、仕訳日記帳はいちばん上から出る', async () => {
    const { wrapper } = await mountSampleBook()
    await openPage(wrapper, '勘定科目・補助科目')
    const main = mainOf(wrapper)
    main.scrollTop = 1200

    await openPage(wrapper, '仕訳日記帳')

    expect(pageTitle(wrapper)).toBe('仕訳日記帳')
    // 中身の欄は作り直されず、同じ要素のまま
    expect(mainOf(wrapper)).toBe(main)
    expect(main.scrollTop).toBe(0)
  })

  it('いま出している画面をメニューで押しても、画面は替わらないので、スクロールの位置はそのまま', async () => {
    const { wrapper } = await mountSampleBook()
    await openPage(wrapper, '仕訳日記帳')
    const main = mainOf(wrapper)
    main.scrollTop = 600

    await openPage(wrapper, '仕訳日記帳')

    expect(pageTitle(wrapper)).toBe('仕訳日記帳')
    expect(main.scrollTop).toBe(600)
  })
})

describe('戻る・進むで画面を切り替えたとき', () => {
  it('「戻る」でも「進む」でも、移った先の画面はいちばん上から出る', async () => {
    const { wrapper } = await mountSampleBook()
    const header = wrapper.get('header')
    await openPage(wrapper, '勘定科目・補助科目')
    await openPage(wrapper, '仕訳日記帳')
    const main = mainOf(wrapper)

    main.scrollTop = 800
    await click(clickableByName(header, '戻る'))
    expect(pageTitle(wrapper)).toBe('勘定科目・補助科目')
    expect(main.scrollTop).toBe(0)

    main.scrollTop = 800
    await click(clickableByName(header, '進む'))
    expect(pageTitle(wrapper)).toBe('仕訳日記帳')
    expect(main.scrollTop).toBe(0)
  })
})

describe('行を指定して、その行のある画面へ移ったとき', () => {
  it('仕訳日記帳を下へスクロールして出納帳の伝票の行をクリックすると、出納帳はその行へスクロールした位置のままになる', async () => {
    // 行を見える所に出したときの、中身の欄の位置
    const ROW_SCROLL_TOP = 900
    scrollIntoView.mockImplementation(function (this: Element) {
      const area = this.closest('main')
      if (area !== null) area.scrollTop = ROW_SCROLL_TOP
    })
    const { wrapper } = await mountSampleBook()
    await openPage(wrapper, '仕訳日記帳')
    const main = mainOf(wrapper)
    main.scrollTop = 1500
    const found = elementsWithText(main, FIRST_TEXT)
    if (found.length !== 1) throw new Error(`仕訳日記帳に「${FIRST_TEXT}」が${found.length}個ある（1個のはず）`)

    found[0].dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    await flushPromises()

    expect(pageTitle(wrapper)).toBe('出納帳')
    const scrolled = scrollIntoView.mock.contexts as Element[]
    expect(scrolled.length).toBeGreaterThan(0)
    expect(scrolled.every((element) => element.closest(`[data-voucher-id="${FIRST_VOUCHER_ID}"]`) !== null)).toBe(true)
    // 先頭へ戻す処理が、行へスクロールしたあとに動いて、位置を 0 に上書きしない
    expect(main.scrollTop).toBe(ROW_SCROLL_TOP)
  })
})

it('並べて表示では画面を移った側だけを先頭へ戻す', async () => {
  const { wrapper } = await mountSampleBook()
  await openSplit(wrapper, '出納帳')
  const left = leftPane(wrapper).get('main').element
  const right = rightPane(wrapper).get('main').element
  left.scrollTop = 300
  right.scrollTop = 600

  await openInPane(rightPane(wrapper), '仕訳日記帳')

  expect(textOf(rightPane(wrapper).get('main h1'))).toBe('仕訳日記帳')
  expect(rightPane(wrapper).get('main').element.scrollTop).toBe(0)
  expect(leftPane(wrapper).get('main').element.scrollTop).toBe(300)
})
