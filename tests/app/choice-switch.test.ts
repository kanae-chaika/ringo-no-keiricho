// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import ChoiceSwitch from '../../src/components/ChoiceSwitch.vue'
import { clickableByName, textOf } from './mountApp'

enableAutoUnmount(afterEach)

// 2つ以上から1つを選ぶ切り替え（Issue 旧#66）。仕訳日記帳の並び順、総勘定元帳の元帳の種類、
// 合計残高試算表の表示する帳票と並べ方、年間推移試算表の表示する帳票で使う。
// ほかの画面のテストは、切り替えを [role="group"][aria-label=…] と aria-pressed で探すので、その形を保つ。
const CHOICES = [
  { value: 'balanceSheet', label: '貸借対照表' },
  { value: 'incomeStatement', label: '損益計算書' },
] as const

type Choice = (typeof CHOICES)[number]['value']

function mountSwitch(modelValue: Choice) {
  return mount(ChoiceSwitch, { props: { modelValue, choices: CHOICES, label: '表示する帳票' } })
}

function buttonsOf(wrapper: ReturnType<typeof mountSwitch>) {
  return wrapper.get('[role="group"][aria-label="表示する帳票"]').findAll('button')
}

describe('切り替えのボタン', () => {
  it('渡した名前のグループの中に、選択肢のボタンを渡した順に並べる', () => {
    const wrapper = mountSwitch('balanceSheet')

    const buttons = buttonsOf(wrapper)
    expect(buttons.map((button) => textOf(button))).toEqual(['貸借対照表', '損益計算書'])
    // 共通のボタンの形（.b）で、押しても送信しない
    for (const button of buttons) {
      expect(button.classes()).toContain('b')
      expect(button.attributes('type')).toBe('button')
    }
  })

  it('選んでいる選択肢だけ aria-pressed を "true" にし、ほかは "false" にする', () => {
    const wrapper = mountSwitch('incomeStatement')

    expect(buttonsOf(wrapper).map((button) => button.attributes('aria-pressed'))).toEqual(['false', 'true'])
  })

  it('選んでいない選択肢を押すと、その値を知らせる', async () => {
    const wrapper = mountSwitch('balanceSheet')

    await clickableByName(wrapper, '損益計算書').trigger('click')

    expect(wrapper.emitted('update:modelValue')).toEqual([['incomeStatement']])
  })

  it('値が変わると、押されている選択肢も変わる', async () => {
    const wrapper = mountSwitch('balanceSheet')

    await wrapper.setProps({ modelValue: 'incomeStatement' })

    expect(buttonsOf(wrapper).map((button) => button.attributes('aria-pressed'))).toEqual(['false', 'true'])
  })

  it('選択肢が3つ以上でも、同じ形で並べる', () => {
    const wrapper = mount(ChoiceSwitch, {
      props: {
        modelValue: 'b',
        choices: [
          { value: 'a', label: '一つ目' },
          { value: 'b', label: '二つ目' },
          { value: 'c', label: '三つ目' },
        ],
        label: '架空の切り替え',
      },
    })

    const buttons = wrapper.get('[role="group"][aria-label="架空の切り替え"]').findAll('button')
    expect(buttons.map((button) => textOf(button))).toEqual(['一つ目', '二つ目', '三つ目'])
    expect(buttons.map((button) => button.attributes('aria-pressed'))).toEqual(['false', 'true', 'false'])
  })
})
