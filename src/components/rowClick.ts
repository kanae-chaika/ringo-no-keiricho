// 行のクリックで別の画面へ移る表（仕訳日記帳・元帳・試算表・補助残高一覧表・仕訳を検索）に共通の、クリックの扱い。
import { onBeforeUnmount, onMounted } from 'vue'

// 行の文字をなぞって選んだときに届くクリックか。選んだ文字を残すため、このクリックでは移らない
export function isTextSelectionClick(event: MouseEvent): boolean {
  const row = event.currentTarget
  if (!(row instanceof HTMLElement)) return false
  const selection = row.ownerDocument.getSelection()
  return selection !== null && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(row)
}

// ダブルクリックの1回目で画面が替わったとき、2回目を、替わった画面が受けないようにする。
// 受けると、同じ位置にある別の行が入力中になり、違う伝票を直してしまうため。
// 1回目に押したものが画面に残っているとき（「戻る」の続けての押下など）は止めない
export function useDoubleClickGuard(currentPage: () => unknown): void {
  let firstPress: { target: EventTarget | null; page: unknown } | null = null

  function onPress(event: MouseEvent): void {
    if (event.detail <= 1) {
      if (event.type === 'mousedown') firstPress = { target: event.target, page: currentPage() }
      return
    }
    if (firstPress === null || firstPress.page === currentPage()) return
    if (firstPress.target instanceof Node && firstPress.target.isConnected) return
    event.preventDefault()
    event.stopPropagation()
  }

  const types = ['mousedown', 'click', 'dblclick'] as const
  onMounted(() => types.forEach((type) => window.addEventListener(type, onPress, true)))
  onBeforeUnmount(() => types.forEach((type) => window.removeEventListener(type, onPress, true)))
}
