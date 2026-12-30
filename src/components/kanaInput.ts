// KANA の欄で、日本語入力がオンのままでも英字と数字を入れられるようにするディレクティブ（要件定義.md 4章「キーの動き」）。
// 1文字ごとに変換を終わらせるので、ローマ字は「ｒ」「ｙ」「お」のように、子音は全角の英字、母音はひらがなで入る。
// どちらも、打ったキーの英字に直す。
import type { ObjectDirective } from 'vue'
import { toHalfWidth } from '@core/input'
import { isComposingInput, replaceValueOnInput } from './composition'

const FULL_WIDTH_PATTERN = /[０-９Ａ-Ｚａ-ｚ]/g
const VOWELS: Readonly<Record<string, string>> = { あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o' }

// 文字の数は変わらない（カーソルの位置をそのまま使う）
function toTypedLetters(text: string): string {
  return toHalfWidth(text, FULL_WIDTH_PATTERN).replace(/[あいうえお]/g, (vowel) => VOWELS[vowel])
}

export const vKanaInput: ObjectDirective<HTMLInputElement> = {
  created(element) {
    replaceValueOnInput(element, (event) => {
      if (event.inputType === 'insertFromPaste' || event.inputType === 'insertFromDrop') return null
      // 変換を通さずに入る全角の英字（日本語入力の全角英字など）も直す
      if (!isComposingInput(event) && toTypedLetters(element.value) === element.value) return null
      return ({ value, selectionStart }) => ({ value: toTypedLetters(value), caret: selectionStart ?? value.length })
    })
  },
}
