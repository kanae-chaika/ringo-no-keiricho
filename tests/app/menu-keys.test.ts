// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { press } from './cashbookInput'
import { click, clickableByName, compact, textOf } from './mountApp'
import { mountSampleBook, openPage, periodText } from './transferPage'

enableAutoUnmount(afterEach)

// 押して開く一覧をキーで選ぶ・総勘定元帳の ↑・↓・窓の中の tab・画面を離れても残す絞り込み（要件定義.md 4章・5章）
const focusedText = (): string => compact(document.activeElement?.textContent ?? '')

describe('押して開く一覧のキー', () => {
  it('開くと選んでいる項目に入り、↑・↓ で移って（端では止まる）、選ぶとボタンに戻る', async () => {
    const { wrapper } = await mountSampleBook()
    await openPage(wrapper, '仕訳日記帳')

    await click(clickableByName(wrapper.get('main'), '期間：全期間'))
    expect(focusedText()).toBe('全期間')
    await press('ArrowUp')
    expect(focusedText()).toBe('全期間')
    await press('ArrowDown')
    await press('ArrowDown')
    expect(focusedText()).toBe('2月')

    ;(document.activeElement as HTMLElement).click()
    await flushPromises()
    expect(focusedText()).toBe('期間：2月')

    await click(clickableByName(wrapper.get('main'), '期間：2月'))
    expect(focusedText()).toBe('2月')
  })

  it.each([
    ['仕訳日記帳', '勘定科目：すべて', 'すべて'],
    ['訂正・削除の履歴', '操作した日：すべて', 'すべて'],
    ['総勘定元帳・補助元帳', '書き出し（CSV）', '表示中の勘定科目'],
  ])('%s の「%s」も、開くと「%s」に入り、一覧の外へ移ると閉じる', async (page, toggle, first) => {
    const { wrapper } = await mountSampleBook()
    await openPage(wrapper, page)
    await click(clickableByName(wrapper.get('main'), toggle))
    expect(focusedText()).toBe(first)

    wrapper.get('nav').get('button').element.focus()
    await flushPromises()

    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
  })
})

describe('総勘定元帳の ↑・↓', () => {
  const shown = (wrapper: Awaited<ReturnType<typeof mountSampleBook>>['wrapper']): string => textOf(wrapper.get('.ledger-name'))
  const names = (wrapper: Awaited<ReturnType<typeof mountSampleBook>>['wrapper']): string[] =>
    wrapper.findAll('.account').map((item) => textOf(item).replace(/\d+$/, ''))

  it('フォーカスがどこにも無くても、探す欄にいても切り替わる。探す欄では、欄に残る', async () => {
    const { wrapper } = await mountSampleBook()
    await openPage(wrapper, '総勘定元帳・補助元帳')
    const [first, second, third] = names(wrapper)
    ;(document.activeElement as HTMLElement | null)?.blur()
    expect(shown(wrapper)).toBe(first)

    await press('ArrowDown')
    expect(shown(wrapper)).toBe(second)

    const query = wrapper.get<HTMLInputElement>('#general-ledger-account-query').element
    query.focus()
    await press('ArrowDown')
    expect(shown(wrapper)).toBe(third)
    expect(document.activeElement).toBe(query)
  })

  it('書き出しの一覧を開いている間は、一覧の項目を移り、勘定科目は変わらない', async () => {
    const { wrapper } = await mountSampleBook()
    await openPage(wrapper, '総勘定元帳・補助元帳')
    const before = shown(wrapper)
    await click(clickableByName(wrapper.get('main'), '書き出し（CSV）'))

    await press('ArrowDown')

    expect(focusedText()).toBe('すべての勘定科目')
    expect(shown(wrapper)).toBe(before)
  })
})

describe('画面を離れても残す絞り込み', () => {
  it('仕訳日記帳と総勘定元帳の期間は、ほかの画面から戻っても残り、帳簿を開き直すと戻る', async () => {
    const { wrapper, session, folder } = await mountSampleBook()
    for (const page of ['仕訳日記帳', '総勘定元帳・補助元帳']) {
      await openPage(wrapper, page)
      await click(clickableByName(wrapper.get('main'), '期間：全期間'))
      await click(clickableByName(wrapper.get('main'), '1月'))
    }
    await openPage(wrapper, '出納帳')

    session.goBack()
    await flushPromises()
    expect(periodText(wrapper)).toContain('1月')
    session.goBack()
    await flushPromises()
    expect(periodText(wrapper)).toContain('1月')

    await session.openBook(folder)
    await flushPromises()
    expect(periodText(wrapper)).toContain('全期間')
  })
})
