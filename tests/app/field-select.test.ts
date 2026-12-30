// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { activeField, activeFieldName, press } from './cashbookInput'
import { click, clickableByName } from './mountApp'
import { enterLine, mountSampleBook, openSlip, selectTab } from './transferPage'

enableAutoUnmount(afterEach)

// tab・↑・↓ で入った欄の文字を全部選ぶ（要件定義.md 4章「キーの動き」）。窓の中の tab
function isAllSelected(): boolean {
  const { value, selectionStart, selectionEnd } = activeField()
  return value !== '' && selectionStart === 0 && selectionEnd === value.length
}

async function openFirstRow() {
  const mounted = await mountSampleBook()
  await selectTab(mounted.wrapper, '普通預金 / A銀行')
  await click(clickableByName(mounted.wrapper.get('main'), '1番の行を修正'))
  await flushPromises()
  return mounted
}

describe('欄に入ったときの選択', () => {
  it('出納帳で、押して入った日付の欄も、tab と ↓ で入った欄も全部選ぶ。選んだままの →・← は、隣の欄へ移る', async () => {
    await openFirstRow()
    expect(activeFieldName()).toBe('日付')
    expect(isAllSelected()).toBe(true)

    await press('Tab')
    expect(activeFieldName()).toBe('相手科目')
    expect(isAllSelected()).toBe(true)

    await press('ArrowRight')
    expect(activeFieldName()).toBe('補助科目')
    await press('Tab', { shiftKey: true })
    expect(isAllSelected()).toBe(true)
    await press('ArrowLeft')
    expect(activeFieldName()).toBe('日付')

    await press('ArrowDown')
    await flushPromises()
    expect(isAllSelected()).toBe(true)
  })

  it('一部だけ選んでいるときの → は、隣の欄へ移らない', async () => {
    await openFirstRow()
    await press('Tab')
    activeField().setSelectionRange(1, activeField().value.length)

    await press('ArrowRight')

    expect(activeFieldName()).toBe('相手科目')
  })

  it('開いた振替伝票でも、tab で入った欄は全部選ぶ', async () => {
    const { wrapper } = await mountSampleBook()
    await selectTab(wrapper, '普通預金 / A銀行')
    await openSlip(wrapper, '家賃')
    await enterLine(wrapper, 0, '借方科目')

    await press('Tab')

    expect(isAllSelected()).toBe(true)
  })
})

it('削除の確認の窓では、tab は窓の中のボタンだけを順に移る', async () => {
  await openFirstRow()
  await press('Backspace', { metaKey: true })
  const buttons = Array.from(document.querySelectorAll('dialog button'))
  expect(buttons).toHaveLength(2)
  expect(document.activeElement).toBe(buttons[1])

  for (const [shiftKey, index] of [[false, 0], [false, 1], [true, 0], [true, 1]] as const) {
    await press('Tab', { shiftKey })
    expect(document.activeElement).toBe(buttons[index])
  }
})
