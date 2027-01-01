// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import type { Period } from '@core/ledger'
import PeriodSelect from '../../src/components/PeriodSelect.vue'
import { clickableByName, hasClickable } from './mountApp'

enableAutoUnmount(afterEach)

// 期間の選択（要件定義.md 4章「期間」）。出納帳と、あとの画面が共通で使う部品。
// 見本（docs/design/Card.dc.html）: 月のときは「前の月」「期間：1月」「次の月」のボタンが並ぶ。
function mountPeriod(period: Period) {
  return mount(PeriodSelect, { props: { modelValue: period } })
}

const month = (value: number): Period => ({ type: 'month', month: value })

describe('期間の選択', () => {
  it('全期間のときは「期間：全期間」を出し、前の月・次の月のボタンは出さない', () => {
    const wrapper = mountPeriod({ type: 'all' })

    expect(hasClickable(wrapper, '期間：全期間')).toBe(true)
    expect(hasClickable(wrapper, '前の月')).toBe(false)
    expect(hasClickable(wrapper, '次の月')).toBe(false)
  })

  it('月のときは「期間：N月」と、前の月・次の月のボタンを出す', () => {
    const wrapper = mountPeriod(month(3))

    expect(hasClickable(wrapper, '期間：3月')).toBe(true)
    expect(hasClickable(wrapper, '前の月')).toBe(true)
    expect(hasClickable(wrapper, '次の月')).toBe(true)
  })

  it('「前の月」を押すと、前の月を知らせる', async () => {
    const wrapper = mountPeriod(month(3))

    await clickableByName(wrapper, '前の月').trigger('click')

    expect(wrapper.emitted('update:modelValue')).toEqual([[month(2)]])
  })

  it('「次の月」を押すと、次の月を知らせる', async () => {
    const wrapper = mountPeriod(month(3))

    await clickableByName(wrapper, '次の月').trigger('click')

    expect(wrapper.emitted('update:modelValue')).toEqual([[month(4)]])
  })

  it('1月では「前の月」を押せず、「次の月」で2月へ移れる', async () => {
    const wrapper = mountPeriod(month(1))

    expect(clickableByName(wrapper, '前の月').attributes('disabled')).toBeDefined()
    await clickableByName(wrapper, '前の月').trigger('click')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()

    await clickableByName(wrapper, '次の月').trigger('click')
    expect(wrapper.emitted('update:modelValue')).toEqual([[month(2)]])
  })

  it('12月では「次の月」を押せず、「前の月」で11月へ移れる', async () => {
    const wrapper = mountPeriod(month(12))

    expect(clickableByName(wrapper, '次の月').attributes('disabled')).toBeDefined()
    await clickableByName(wrapper, '次の月').trigger('click')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()

    await clickableByName(wrapper, '前の月').trigger('click')
    expect(wrapper.emitted('update:modelValue')).toEqual([[month(11)]])
  })

  it('渡す期間が変わると、表示も変わる', async () => {
    const wrapper = mountPeriod(month(3))

    await wrapper.setProps({ modelValue: month(4) })
    expect(hasClickable(wrapper, '期間：4月')).toBe(true)

    await wrapper.setProps({ modelValue: { type: 'all' } })
    expect(hasClickable(wrapper, '期間：全期間')).toBe(true)
    expect(hasClickable(wrapper, '前の月')).toBe(false)
  })

  it('「期間：…」を押すと選べる期間の一覧が出て、月を選ぶとその月を知らせ、一覧を閉じる', async () => {
    const wrapper = mountPeriod({ type: 'all' })
    expect(hasClickable(wrapper, '3月')).toBe(false)

    await clickableByName(wrapper, '期間：全期間').trigger('click')
    expect(wrapper.findAll('[role="menuitemradio"]').map((item) => item.text())).toEqual(['全期間', ...Array.from({ length: 12 }, (_, index) => `${index + 1}月`)])
    await clickableByName(wrapper, '3月').trigger('click')

    expect(wrapper.emitted('update:modelValue')).toEqual([[month(3)]])
    expect(hasClickable(wrapper, '3月')).toBe(false)
  })

  it('一覧の中を押しても閉じず、外側を押すと閉じる', async () => {
    const wrapper = mountPeriod({ type: 'all' })
    await clickableByName(wrapper, '期間：全期間').trigger('click')

    await clickableByName(wrapper, '3月').trigger('pointerdown')
    expect(hasClickable(wrapper, '3月')).toBe(true)

    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(hasClickable(wrapper, '3月')).toBe(false)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })

  it('月のときに一覧から「全期間」を選ぶと、全期間を知らせる', async () => {
    const wrapper = mountPeriod(month(5))

    await clickableByName(wrapper, '期間：5月').trigger('click')
    await clickableByName(wrapper, '全期間').trigger('click')

    expect(wrapper.emitted('update:modelValue')).toEqual([[{ type: 'all' }]])
  })

  it('決算整理も選べるようにすると、12月の下に「決算整理」が出て、選ぶと知らせる', async () => {
    const wrapper = mount(PeriodSelect, { props: { modelValue: { type: 'all' }, hasClosingOption: true } })

    await clickableByName(wrapper, '期間：全期間').trigger('click')
    expect(wrapper.findAll('[role="menuitemradio"]').map((item) => item.text()).slice(-2)).toEqual(['12月', '決算整理'])
    await clickableByName(wrapper, '決算整理').trigger('click')

    expect(wrapper.emitted('update:modelValue')).toEqual([[{ type: 'closing' }]])
  })

  it('月の前後が逆になるときは、変更した月にもう一方の月を合わせる', async () => {
    const wrapper = mount(PeriodSelect, { props: { modelValue: { type: 'range', from: 2, to: 3 }, hasRangeOption: true } })
    await wrapper.get('select[aria-label="開始の月"]').setValue('4')
    await wrapper.setProps({ modelValue: { type: 'range', from: 4, to: 4 } })
    await wrapper.get('select[aria-label="終了の月"]').setValue('1')
    expect(wrapper.emitted('update:modelValue')).toEqual([[{ type: 'range', from: 4, to: 4 }], [{ type: 'range', from: 1, to: 1 }]])
  })

  // focus を確かめるため、文書につないでマウントする
  function mountAttached(period: Period) {
    return mount(PeriodSelect, { props: { modelValue: period }, attachTo: document.body })
  }

  it('一覧から選んで閉じると、focus が「期間：…」のボタンに戻る', async () => {
    const wrapper = mountAttached({ type: 'all' })
    const toggle = clickableByName(wrapper, '期間：全期間')

    await toggle.trigger('click')
    const option = clickableByName(wrapper, '3月')
    ;(option.element as HTMLElement).focus()
    await option.trigger('click')

    expect(hasClickable(wrapper, '3月')).toBe(false)
    expect(document.activeElement).toBe(toggle.element)
  })

  it('一覧の中で Esc を押して閉じると、focus が「期間：…」のボタンに戻る', async () => {
    const wrapper = mountAttached({ type: 'all' })
    const toggle = clickableByName(wrapper, '期間：全期間')

    await toggle.trigger('click')
    const option = clickableByName(wrapper, '3月')
    ;(option.element as HTMLElement).focus()
    await option.trigger('keydown', { key: 'Escape' })

    expect(hasClickable(wrapper, '3月')).toBe(false)
    expect(document.activeElement).toBe(toggle.element)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })
})
