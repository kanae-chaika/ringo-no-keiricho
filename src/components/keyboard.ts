// キーの扱いで共通に使う判定。
import { shortcutKeyLabel } from '@core/input'
import type { KeyPlatform, ZoomAction } from '@core/input'

// 日本語などの変換中のキーか。変換中のキー（変換の確定の return など）は、欄・行・画面のキーの処理で扱わない。
// keyCode 229 も見るのは、ブラウザによっては変換を確定する keydown が isComposing 偽・keyCode 229 で届くため（推定。実機では確かめていない）。
export function isComposingKey(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229
}

// 候補を選ぶのに使った return。候補の欄が印を付け、行・伝票の表は、同じ return で確定まで進めない（もう一度押すと確定する）
const choosingEnters = new WeakSet<KeyboardEvent>()

export function markChoosingEnter(event: KeyboardEvent): void {
  choosingEnters.add(event)
}

export function isChoosingEnter(event: KeyboardEvent): boolean {
  return choosingEnters.has(event)
}

// ←・→ で、隣の欄へ移る向き。文字の途中では文字の中を動かすので、→ は文字の終わり、← は文字の始めにいるときだけ移る。
// 欄の文字が全部選ばれているとき（tab などで入ったとき）は、どちらの向きにも移る。移らないときは null
export function horizontalMove(event: KeyboardEvent): 'forward' | 'backward' | null {
  if ((event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') || event.shiftKey || !(event.target instanceof HTMLInputElement)) return null
  const { selectionStart, selectionEnd, value } = event.target
  const isAllSelected = value !== '' && selectionStart === 0 && selectionEnd === value.length
  if (selectionStart !== selectionEnd && !isAllSelected) return null
  if (event.key === 'ArrowRight') return selectionEnd === value.length ? 'forward' : null
  return selectionStart === 0 ? 'backward' : null
}

// ←・→ で入った欄の、文字の位置。続けて押すと次の欄へ進めるよう、進む側の端に置く
export function placeCaretAtEdge(direction: 'forward' | 'backward'): void {
  const field = document.activeElement
  if (!(field instanceof HTMLInputElement)) return
  const caret = direction === 'forward' ? field.value.length : 0
  field.setSelectionRange(caret, caret)
}

// tab・↑・↓ で入った欄の文字を、全部選ぶ（続けて打つと置き換わるように。後ろに足すと、5500 が 55009 になる）
export function selectFocusedText(): void {
  if (document.activeElement instanceof HTMLInputElement) document.activeElement.select()
}

// command + Z（取り消し）か、shift + command + Z（やり直し）のキーか。どちらでもなければ null（要件定義.md 4章「キーの動き」）。
export function undoRedoKey(event: KeyboardEvent): 'undo' | 'redo' | null {
  if (!event.metaKey || event.ctrlKey || event.altKey || event.key.toLowerCase() !== 'z') return null
  return event.shiftKey ? 'redo' : 'undo'
}

// 表示の大きさのキーか（要件定義.md 3章「表示の大きさ」）。command + +（または =。+ は shift を押した = のため、shift は問わない）で拡大、
// command + - で縮小、command + 0 で100%に戻す。どれでもなければ null
export function zoomKey(event: KeyboardEvent): ZoomAction | null {
  if (!event.metaKey || event.ctrlKey || event.altKey) return null
  switch (event.key) {
    case '+':
    case '=':
      return 'in'
    case '-':
      return 'out'
    case '0':
      return 'reset'
    default:
      return null
  }
}

// ヘッダーの「戻る」「進む」のキーか。ブラウザと同じく、command + [・command + ← で戻り、command + ]・command + → で進む。どれでもなければ null。
// 文字の欄での command + ←・→ は、文字の始め・終わりへ動くキーなので、移動に使わない
export function historyKey(event: KeyboardEvent): 'back' | 'forward' | null {
  if (!event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return null
  if (event.key === '[') return 'back'
  if (event.key === ']') return 'forward'
  if (event.target instanceof Element && event.target.closest('input:not([type="checkbox"], [type="radio"]), textarea') !== null) return null
  if (event.key === 'ArrowLeft') return 'back'
  return event.key === 'ArrowRight' ? 'forward' : null
}

// この画面がどちらの版か。Windows 版を作るときは、ここだけを切り替える
const KEY_PLATFORM: KeyPlatform = 'mac'

// キーの札（.k）に出すキーの名前。名前は Mac の呼び方で渡す（要件定義.md 8章）
export function keyLabel(label: string): string {
  return shortcutKeyLabel(label, KEY_PLATFORM)
}
