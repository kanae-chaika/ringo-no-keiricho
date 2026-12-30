// 確認の窓（削除を確かめる窓・変更を確かめる窓）のキーの動き。
// return で決める（「やめる」にフォーカスを移したときは、やめる）。esc でやめる。
// 押し続けている return では決めない（窓を出した return のまま、先へ進めないため）。窓の中のキーは、後ろの画面（command + Z・command + delete など）へ伝えない。
import { isComposingKey } from './keyboard'

// キーで決まった答え。決まらなければ null
export function confirmDialogAnswer(event: KeyboardEvent, cancelButton: HTMLButtonElement | null): 'confirm' | 'cancel' | null {
  event.stopPropagation()
  if (isComposingKey(event)) return null
  if (event.key === 'Enter') {
    event.preventDefault()
    if (event.repeat) return null
    return event.target === cancelButton ? 'cancel' : 'confirm'
  }
  if (event.key === 'Escape') {
    event.preventDefault()
    return 'cancel'
  }
  return null
}
