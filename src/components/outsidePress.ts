// 押すと開く窓・一覧（期間の選択、表示の大きさなど）を、外側を押したら閉じる。伝票の表は、何も無い所を押したら離れる。
import { onBeforeUnmount, onMounted, onScopeDispose, watch } from 'vue'
import type { Ref } from 'vue'

// toggle は、開閉するボタン。ボタンと、開いた窓・一覧は、同じ親の中に置く。
// 押した先の操作（行の入力など）を妨げないよう、focus はボタンへ戻さず、押した操作も止めない。
export function useCloseOnOutsidePress(isOpen: Ref<boolean>, toggle: Readonly<Ref<HTMLElement | null>>): void {
  function onPress(event: Event): void {
    if (event.target instanceof Node && toggle.value?.parentElement?.contains(event.target)) return
    isOpen.value = false
  }

  function stop(): void {
    document.removeEventListener('pointerdown', onPress, true)
  }

  watch(isOpen, (opened) => {
    if (opened) document.addEventListener('pointerdown', onPress, true)
    else stop()
  })
  onScopeDispose(stop)
}

// 伝票の表の行・日付の欄・ボタンのほかの、何も無い所を押したら、leave を呼ぶ。
// 押せる要素の無い所ではフォーカスの移り先が無く、表の focusout では離れたと分からないため。行とボタンは、それぞれの click が受け持つ
export function useLeaveOnBlankPress(canLeave: () => boolean, leave: () => void): void {
  function onPress(event: PointerEvent): void {
    if (event.button > 0 || !canLeave()) return
    if (!(event.target instanceof Element) || event.target.closest('.book-row:not(.h), button, a, input, label, [role="alertdialog"]') !== null) return
    // 変換中の文字の確定と、全角の数字を半角に直すのは、欄を離れたときなので、先に欄を離れる
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    leave()
  }

  onMounted(() => document.addEventListener('pointerdown', onPress))
  onBeforeUnmount(() => document.removeEventListener('pointerdown', onPress))
}

// focusout が届いても、欄を離れたことにしないか。同じ要素（セル）の中の別の欄へ移っただけのとき（補助科目の欄から、すぐ下の足す欄へ移ったときなど）と、
// 別のウインドウやアプリへ移ったとき（戻ったときのために、欄が activeElement のまま残る）
export function isFocusKeptInside(event: FocusEvent): boolean {
  if (event.target === document.activeElement) return true
  return event.currentTarget instanceof Element && event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)
}
