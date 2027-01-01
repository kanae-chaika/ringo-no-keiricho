// @vitest-environment happy-dom
import { nextTick, ref } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import { useTypingField } from '../../src/components/typingField'

// 欄の間違いを出すとき（Issue 旧#73 の2）。打っている欄を覚え、欄を離れたら忘れる。
// 画面は、打っている欄の間違いを隠す（画面ごとの動きは、各画面のテストで確かめる）

function addInput(): HTMLInputElement {
  const input = document.createElement('input')
  document.body.append(input)
  return input
}

// 欄の blur を、処理に渡す
function connect(input: HTMLInputElement, leave: (event: FocusEvent) => void): void {
  input.addEventListener('blur', leave)
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('打っている欄', () => {
  it('はじめは、どの欄も打っていない', () => {
    const { typingField } = useTypingField<'name' | 'cost'>()

    expect(typingField.value).toBeNull()
  })

  it('打った欄を覚え、別の欄を打つと、その欄に変わる', () => {
    const { typingField, startTyping } = useTypingField<'name' | 'cost'>()

    startTyping('name')
    expect(typingField.value).toBe('name')

    startTyping('cost')
    expect(typingField.value).toBe('cost')
  })

  it('欄を離れる（フォーカスがほかへ移る）と、打っていないことになる', () => {
    const { typingField, startTyping, leave } = useTypingField<'name'>()
    const input = addInput()
    connect(input, leave)
    input.focus()
    startTyping('name')

    input.blur()

    expect(document.activeElement).not.toBe(input)
    expect(typingField.value).toBeNull()
  })

  it('別のウインドウへ移っただけ（欄にフォーカスが残る blur）では、打っている途中のまま', () => {
    const { typingField, startTyping, leave } = useTypingField<'name'>()
    const input = addInput()
    connect(input, leave)
    input.focus()
    startTyping('name')

    input.dispatchEvent(new FocusEvent('blur'))

    expect(document.activeElement).toBe(input)
    expect(typingField.value).toBe('name')
  })

  it('離れたあとに同じ欄をまた打つと、また打っている途中になる', () => {
    const { typingField, startTyping, leave } = useTypingField<'name'>()
    const input = addInput()
    connect(input, leave)
    input.focus()
    startTyping('name')
    input.blur()

    input.focus()
    startTyping('name')

    expect(typingField.value).toBe('name')
  })

  it('欄を離れなくても、打ち終えたことにできる（ボタンを押して確かめたとき）', () => {
    const { typingField, startTyping, stopTyping } = useTypingField<'name'>()
    startTyping('name')

    stopTyping()

    expect(typingField.value).toBeNull()
  })
})

// 保存のボタンの5画面の決まり（要件定義.md 3章。Issue 旧#73 の2と「仮に決めたこと」の1）。
// 赤い枠: 間違い（空でない欄を断る理由）は、打っている欄でなければ出す。足りない欄（空の欄）は、押すまで出さない。
// 理由の文: 「保存」「作る」などを押したときに、そのときの間違い・足りない欄に出す。その欄を打ち直すか、理由が無くなると消え、次に押すまで出さない
describe('押したときに出す理由', () => {
  // 画面が持つ「今、間違い・足りない欄」の代わり
  function setup() {
    const problems = ref<('name' | 'cost')[]>([])
    const field = useTypingField<'name' | 'cost'>(() => problems.value)
    return { problems, ...field }
  }

  it('押す前は、理由の文を出さない。間違いの欄は赤い枠にし、足りない欄は枠も出さない', () => {
    const { problems, isFrameShown, isReasonShown } = setup()
    problems.value = ['name', 'cost']

    expect(isReasonShown('name')).toBe(false)
    expect(isReasonShown('cost')).toBe(false)
    expect(isFrameShown('name', false)).toBe(true)
    expect(isFrameShown('cost', true)).toBe(false)
  })

  it('打っている欄は、間違いでも赤い枠にせず、離れると赤い枠にする', () => {
    const { problems, isFrameShown, isReasonShown, startTyping, stopTyping } = setup()
    problems.value = ['name']

    startTyping('name')
    expect(isFrameShown('name', false)).toBe(false)

    stopTyping()
    expect(isFrameShown('name', false)).toBe(true)
    expect(isReasonShown('name')).toBe(false)
  })

  it('押すと、そのときの間違い・足りない欄の両方に、理由の文と赤い枠を出し、打っている途中もやめる', () => {
    const { problems, isFrameShown, isReasonShown, typingField, startTyping, trySubmit } = setup()
    problems.value = ['name', 'cost']
    startTyping('name')

    trySubmit()

    expect(typingField.value).toBeNull()
    expect(isReasonShown('name')).toBe(true)
    expect(isReasonShown('cost')).toBe(true)
    expect(isFrameShown('name', false)).toBe(true)
    expect(isFrameShown('cost', true)).toBe(true)
  })

  it('押したときに理由の無かった欄には、文を出さない', () => {
    const { problems, isReasonShown, trySubmit } = setup()
    problems.value = ['cost']

    trySubmit()

    expect(isReasonShown('name')).toBe(false)
    expect(isReasonShown('cost')).toBe(true)
  })

  it('押して出た文は、その欄を打ち始めると消え、離れても赤い枠だけになる。ほかの欄の文は残る', () => {
    const { problems, isFrameShown, isReasonShown, startTyping, stopTyping, trySubmit } = setup()
    problems.value = ['name', 'cost']
    trySubmit()

    startTyping('name')
    expect(isReasonShown('name')).toBe(false)
    expect(isFrameShown('name', false)).toBe(false)
    expect(isReasonShown('cost')).toBe(true)

    stopTyping()
    expect(isReasonShown('name')).toBe(false)
    expect(isFrameShown('name', false)).toBe(true)

    trySubmit()
    expect(isReasonShown('name')).toBe(true)
  })

  it('押して出た文は、理由が無くなると消え、また同じ理由になっても、次に押すまで出さない', async () => {
    const { problems, isReasonShown, trySubmit } = setup()
    problems.value = ['name']
    trySubmit()

    problems.value = []
    await nextTick()
    expect(isReasonShown('name')).toBe(false)

    problems.value = ['name']
    await nextTick()
    expect(isReasonShown('name')).toBe(false)

    trySubmit()
    expect(isReasonShown('name')).toBe(true)
  })

  it('resetSubmit（入力欄を開き直した・取り消した）で、押して出た文と、足りない欄の赤い枠を出さなくなる', () => {
    const { problems, isFrameShown, isReasonShown, trySubmit, resetSubmit } = setup()
    problems.value = ['name', 'cost']
    trySubmit()

    resetSubmit()

    expect(isReasonShown('name')).toBe(false)
    expect(isReasonShown('cost')).toBe(false)
    expect(isFrameShown('cost', true)).toBe(false)
  })
})
