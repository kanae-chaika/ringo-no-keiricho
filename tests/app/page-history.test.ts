import { describe, expect, it } from 'vitest'
import { createPageHistory } from '../../src/stores/pageHistory'
import { pageIdOf } from './pages'

// ヘッダーの「戻る」「進む」が使う、画面の移動の履歴（order「2. アプリの枠」）。
const CASHBOOK = pageIdOf('出納帳')
const DESCRIPTIONS = pageIdOf('摘要')
const YEARS = pageIdOf('年度（繰越・確定）')
const JOURNAL = pageIdOf('仕訳日記帳')

describe('画面の移動の履歴', () => {
  it('初めは、渡した画面にいて、戻ることも進むこともできない', () => {
    const history = createPageHistory(CASHBOOK)

    expect(history.current.value).toBe(CASHBOOK)
    expect(history.canGoBack.value).toBe(false)
    expect(history.canGoForward.value).toBe(false)
  })

  it('移った順に戻り、戻った順に進む', () => {
    const history = createPageHistory(CASHBOOK)
    history.navigate(DESCRIPTIONS)
    history.navigate(YEARS)

    history.goBack()
    expect(history.current.value).toBe(DESCRIPTIONS)
    expect(history.canGoBack.value).toBe(true)
    expect(history.canGoForward.value).toBe(true)

    history.goBack()
    expect(history.current.value).toBe(CASHBOOK)
    expect(history.canGoBack.value).toBe(false)

    history.goForward()
    expect(history.current.value).toBe(DESCRIPTIONS)
    history.goForward()
    expect(history.current.value).toBe(YEARS)
    expect(history.canGoForward.value).toBe(false)
  })

  it('戻れないときの「戻る」、進めないときの「進む」では、画面は変わらない', () => {
    const history = createPageHistory(CASHBOOK)
    history.navigate(DESCRIPTIONS)

    history.goForward()
    expect(history.current.value).toBe(DESCRIPTIONS)

    history.goBack()
    history.goBack()
    expect(history.current.value).toBe(CASHBOOK)
    expect(history.canGoForward.value).toBe(true)
  })

  it('戻ったあとに別の画面へ移ると、先の履歴は消え、進めなくなる', () => {
    const history = createPageHistory(CASHBOOK)
    history.navigate(DESCRIPTIONS)
    history.navigate(YEARS)
    history.goBack()

    history.navigate(JOURNAL)

    expect(history.current.value).toBe(JOURNAL)
    expect(history.canGoForward.value).toBe(false)
    history.goBack()
    expect(history.current.value).toBe(DESCRIPTIONS)
    history.goBack()
    expect(history.current.value).toBe(CASHBOOK)
  })

  it('今いる画面へ移っても、履歴は増えない', () => {
    const history = createPageHistory(CASHBOOK)
    history.navigate(DESCRIPTIONS)

    history.navigate(DESCRIPTIONS)

    history.goBack()
    expect(history.current.value).toBe(CASHBOOK)
    expect(history.canGoBack.value).toBe(false)
  })

  it('reset すると、渡した画面だけの履歴になる', () => {
    const history = createPageHistory(CASHBOOK)
    history.navigate(DESCRIPTIONS)
    history.navigate(YEARS)
    history.goBack()

    history.reset(JOURNAL)

    expect(history.current.value).toBe(JOURNAL)
    expect(history.canGoBack.value).toBe(false)
    expect(history.canGoForward.value).toBe(false)
  })
})
