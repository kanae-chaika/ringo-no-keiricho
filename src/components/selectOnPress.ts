// 値の入っている日付・科目・補助科目・金額の欄を押して入ったら、tab で入ったときと同じく全部選ぶ（消さずに打ち直せるように。要件定義.md 4章「キーの動き」）。
// もう一度押すと、押した位置にカーソルを置ける。なぞって一部を選んだときは、そのままにする
import type { Ref } from 'vue'

export function useSelectOnPress(input: Readonly<Ref<HTMLInputElement | null>>) {
  let isEntering = false

  function onMousedown(): void {
    isEntering = document.activeElement !== input.value
  }

  function onClick(): void {
    const element = input.value
    if (isEntering && element !== null && element.selectionStart === element.selectionEnd) element.select()
    isEntering = false
  }

  // 欄のセルや、入力していない行を押したときに、置く側が欄に入れる。もう入っていれば、カーソルを動かさない
  function focusAndSelect(): void {
    if (input.value === null || document.activeElement === input.value) return
    input.value.focus()
    input.value.select()
  }

  return { onMousedown, onClick, focusAndSelect }
}
