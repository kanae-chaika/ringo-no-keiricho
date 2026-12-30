// @vitest-environment happy-dom
import { enableAutoUnmount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { clickRow, press, rowContaining, settle } from './cashbookInput'
import { readYear } from './transferLedger'
import { mountSampleBook, selectTab } from './transferPage'

enableAutoUnmount(afterEach)

// 出納帳に出るカードの伝票の行の印（order の回答22）。カードの伝票は「カード」、ほかの kind の伝票は「振伝」のまま。
// 見本の帳簿（2024年）の 普通預金 / A銀行 のタブには、カードの引き落とし（摘要「Aカード」）と振替伝票（摘要「家賃」）の行がある。
// カードの利用の伝票（経費 ／ 未払金）は口座を使わないので、出納帳のタブには出ない。

const markOf = (row: Element): string | null => {
  const mark = row.querySelector('.other-kind')
  return mark === null ? null : (mark.textContent ?? '').trim()
}

describe('出納帳のカードの伝票の印', () => {
  it('引き落としの伝票の行は「カード」、振替伝票の行は「振伝」', async () => {
    const { wrapper } = await mountSampleBook()
    await selectTab(wrapper, '普通預金 / A銀行')

    expect(markOf(rowContaining(wrapper, 'Aカード'))).toBe('カード')
    expect(markOf(rowContaining(wrapper, '家賃'))).toBe('振伝')
  })

  it('引き落としの伝票の行は、押しても入力の欄にならず（中身を見せるだけ）、command + delete でも伝票は消えず、確認の窓も出ない', async () => {
    const { wrapper, store, storage, folder } = await mountSampleBook()
    await selectTab(wrapper, '普通預金 / A銀行')
    const before = store.year.value

    const row = rowContaining(wrapper, 'Aカード')

    await clickRow(row)
    await press('Backspace', { metaKey: true })
    await settle(store)

    expect(row.querySelectorAll('input')).toHaveLength(0)
    expect(document.querySelector('[role="alertdialog"], [role="dialog"]')).toBeNull()
    expect(store.year.value).toEqual(before)
    expect((await readYear(storage, folder)).vouchers.find((voucher) => voucher.id === 'v_5x1c9v3n7m2k')).toMatchObject({ kind: 'cardPayment', date: '2024-04-30' })
  })
})
