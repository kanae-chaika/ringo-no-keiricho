// 数字を入れる欄で、日本語入力の変換を使わせないためのディレクティブ（要件定義.md 4章「キーの動き」）。
// 日本語入力がオンだと、打った数字は変換中の文字になり、tab が変換の候補の移動に使われて、次の欄へ進めない。
// 変換中の文字が入るたびに変換を終わらせて（composition.ts）、その文字を全角のまま欄に入れる。
// 半角に直すのは、欄を離れたとき（打つたびに直すと、文字の幅が変わって左右に揺れて見える）。
import type { ObjectDirective } from 'vue'
import { toHalfWidth } from '@core/input'
import { isComposingInput, keepValue, replaceValueOnInput } from './composition'

// 半角に直す文字（数字・カンマ・日付の「／」）。「－」は、開始残高の読み取りが直す
const FULL_WIDTH_PATTERN = /[０-９，／]/g

// 欄に入った文字を、別の値に置き換える欄（日付のキー）が渡す。置き換えないときは null
export type NumberInputConverter = (event: InputEvent) => string | null

// 全角の数字を半角に直す。直したら、v-model へ input のイベントで伝える
function normalize(element: HTMLInputElement): void {
  const value = toHalfWidth(element.value, FULL_WIDTH_PATTERN)
  if (value === element.value) return
  element.value = value
  element.dispatchEvent(new Event('input', { bubbles: true }))
}

// 数字の欄にいるまま、入れた値を使って欄を空に戻すときに、先に呼ぶ。
// 呼ばないと、あとで欄を離れたときに、画面に残った全角の数字が半角に直って、空にした値へ書き戻される
export function normalizeFocusedNumberInput(): void {
  const element = document.activeElement
  if (element instanceof HTMLInputElement && element.dataset.numberInput !== undefined) normalize(element)
}

// 画面から消える途中の欄
const unmountingInputs = new WeakSet<HTMLInputElement>()

export const vNumberInput: ObjectDirective<HTMLInputElement, NumberInputConverter | undefined> = {
  // 欄のほかの受け取り手より先に止められるよう、それらが付く前（created）に付ける
  created(element, binding) {
    // 全角の数字を半角と同じ幅で見せる目印（base.css）
    element.dataset.numberInput = ''
    const isReplacing = replaceValueOnInput(element, (event) => {
      const converted = binding.value?.(event) ?? null
      if (converted !== null) return () => ({ value: converted, caret: converted.length })
      return isComposingInput(event) ? keepValue : null
    })

    // 欄を離れたら半角に直す。欄が消えるときに届く blur では直さない（次に入力する行の値を書き換えないため）
    element.addEventListener('blur', () => {
      if (isReplacing() || unmountingInputs.has(element)) return
      normalize(element)
    })
  },
  beforeUnmount(element) {
    unmountingInputs.add(element)
  },
}
