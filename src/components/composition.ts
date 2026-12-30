// 日本語入力の変換を使わせない欄（numberInput.ts・kanaInput.ts）の、変換の終わらせ方。
// 変換中の文字が入るたびに変換を終わらせて、欄の値を入れ替える。変換を終わらせるために、欄のフォーカスを一度外す。

export interface InputReplacement {
  value: string
  caret: number
}

// フォーカスを外して戻す間に届くイベント。欄を離れた・入ったことにしない
const FOCUS_EVENTS = ['blur', 'focusout', 'focus', 'focusin'] as const

// 変換を終わらせて、欄の値を入れ替える。v-model へは、変換の終わりと input のイベントで伝える
function replaceValue(element: HTMLInputElement, value: string, caret: number): void {
  element.blur()
  element.value = value
  // 変換の終わりがまだ届いていないときのため（v-model は、変換の間の input を受け取らない）
  element.dispatchEvent(new Event('compositionend', { bubbles: true }))
  element.dispatchEvent(new Event('input', { bubbles: true }))
  element.focus()
  element.setSelectionRange(caret, caret)
}

export function isComposingInput(event: InputEvent): boolean {
  return event.isComposing || event.inputType === 'insertCompositionText'
}

// 欄に入った文字を、そのまま残す
export function keepValue(element: HTMLInputElement): InputReplacement {
  return { value: element.value, caret: element.selectionStart ?? element.value.length }
}

// 文字が入るたびに decide を呼び、返された関数の値に入れ替える（null なら何もしない）。
// 関数は、日本語入力がその文字を欄に入れ終わってから呼ぶ。
// 欄のほかの受け取り手より先に止められるよう、それらが付く前（ディレクティブの created）に呼ぶ。
// 戻り値は、入れ替えのためにフォーカスを外している間かどうか
export function replaceValueOnInput(
  element: HTMLInputElement,
  decide: (event: InputEvent) => ((element: HTMLInputElement) => InputReplacement) | null,
): () => boolean {
  let isReplacing = false
  for (const type of FOCUS_EVENTS) {
    element.addEventListener(type, (event) => {
      if (isReplacing) event.stopImmediatePropagation()
    })
  }
  element.addEventListener('input', (event) => {
    if (isReplacing || !(event instanceof InputEvent) || event.data === null) return
    const replace = decide(event)
    if (replace === null) return
    // 日本語入力がこの文字を欄に入れ終わってから、変換を終わらせる（入れている最中に終わらせると、文字が残る）
    setTimeout(() => {
      if (document.activeElement !== element) return
      const { value, caret } = replace(element)
      isReplacing = true
      try {
        replaceValue(element, value, caret)
      } finally {
        isReplacing = false
      }
    })
  })
  return () => isReplacing
}
