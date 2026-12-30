// KANA の欄（kanaInput.ts）。日本語入力がオンのままでも、打ったキーの英字が入る（要件定義.md 4章「キーの動き」）。
// 日本語入力は、打った文字を変換中の文字として欄に入れ、変換が終わるまで置き換えていく。ここでは1文字ごとに変換が終わる前提で入れる。
// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, ref, withDirectives, h } from 'vue'
import { vKanaInput } from '../../src/components/kanaInput'

let wrapper: VueWrapper
const text = ref('')
const blurred = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  text.value = ''
  blurred.mockClear()
  const Field = defineComponent(() => () =>
    withDirectives(
      h('input', {
        value: text.value,
        onInput: (event: Event) => (text.value = (event.target as HTMLInputElement).value),
        onBlur: blurred,
      }),
      [[vKanaInput]],
    ),
  )
  wrapper = mount(Field, { attachTo: document.body })
  field().focus()
})

afterEach(() => {
  wrapper.unmount()
  vi.useRealTimers()
})

function field(): HTMLInputElement {
  return wrapper.element as HTMLInputElement
}

// カーソルの位置に文字を入れる
async function insert(data: string, inputType: string): Promise<void> {
  const at = field().selectionStart ?? field().value.length
  field().value = field().value.slice(0, at) + data + field().value.slice(at)
  field().setSelectionRange(at + data.length, at + data.length)
  field().dispatchEvent(new InputEvent('input', { data, inputType, isComposing: inputType === 'insertCompositionText', bubbles: true }))
  vi.runAllTimers()
  await wrapper.vm.$nextTick()
}

async function compose(chars: string): Promise<void> {
  for (const char of chars) await insert(char, 'insertCompositionText')
}

describe('KANA の欄', () => {
  it.each([
    ['ｒｙお', 'ryo'],
    ['ｋあｋうｓいｎ', 'kakusin'],
    ['ＦうＴえ２', 'FuTe2'],
  ])('日本語入力がオンのまま打った文字（%s）は、打ったキーの英字（%s）になる', async (composed, typed) => {
    await compose(composed)
    expect(field().value).toBe(typed)
    expect(text.value).toBe(typed)
  })

  it('途中に打っても、カーソルは打った文字のすぐ後ろに残る', async () => {
    await compose('ｒお')
    field().setSelectionRange(1, 1)
    await compose('ｙ')
    expect(field().value).toBe('ryo')
    expect(field().selectionStart).toBe(2)
  })

  it('変換を終わらせる間も、欄を離れたことにならない', async () => {
    await compose('ｒｙお')
    expect(document.activeElement).toBe(field())
    expect(blurred).not.toHaveBeenCalled()
  })

  it('変換を通さずに入った全角の英字も、半角になる', async () => {
    await insert('Ａ', 'insertText')
    expect(text.value).toBe('A')
  })

  it('貼り付けた文字は直さない（確定のときに理由を出す）', async () => {
    await insert('あお', 'insertFromPaste')
    expect(text.value).toBe('あお')
  })
})
