// 縦に並んだ一覧の行を、つかんで動かして並べ替える。
// ブラウザのドラッグ（draggable）は、落とせる場所が行の上だけに限られるので使わず、押したまま動かした位置から、落とす位置を決める。
import { onScopeDispose, ref } from 'vue'
import type { Ref } from 'vue'
import { isComposingKey } from './keyboard'

// 押してから、これだけ動いたらドラッグとみなす（px）。それまでは、ふつうに押したものとして扱う
const DRAG_START_DISTANCE = 4

type DragReorderOptions = {
  list: Readonly<Ref<HTMLElement | null>>
  // 一覧の中の、行の要素
  rowSelector: string
  hasExtendedRowBounds?: boolean
  // 行の ID（上から順）
  ids: () => string[]
  canDrag: () => boolean
  canDrop?: (event: PointerEvent) => boolean
  // 行と行の間の位置（0がいちばん上）へ動かす
  move: (id: string, gapIndex: number) => void
}

export function useDragReorder({ list, rowSelector, hasExtendedRowBounds, ids, canDrag, canDrop, move }: DragReorderOptions) {
  // 持ち上げている行と、落とす位置（行と行の間）。放しても並びが変わらない所では、落とす位置は null
  const draggingId = ref<string | null>(null)
  const gapIndex = ref<number | null>(null)
  let pressed: { id: string; x: number; y: number } | null = null

  // 指している行の位置に入る。下へ動かすときはその行の下、上へ動かすときはその行の上。
  // 一覧の上・下に外れたら、いちばん上・いちばん下。左右に外れたら、動かさない
  // 行の下に補助科目や理由が続く一覧では、次の行の上端までをその行の範囲とする。
  function gapAt(id: string, x: number, y: number): number | null {
    if (list.value === null) return null
    const { left, right } = list.value.getBoundingClientRect()
    if (x < left || x > right) return null
    const from = ids().indexOf(id)
    const rows = Array.from(list.value.querySelectorAll(rowSelector), (row) => row.getBoundingClientRect())
    if (from === -1 || rows.length === 0) return null
    const below = rows.findIndex(({ bottom }, index) => {
      const next = rows[index + 1]
      return y < (hasExtendedRowBounds && next !== undefined ? next.top : bottom)
    })
    const over = below === -1 ? rows.length - 1 : below
    if (over === from) return null
    return over > from ? over + 1 : over
  }

  function onMove(event: PointerEvent): void {
    if (pressed === null) return
    if (draggingId.value === null) {
      if (Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < DRAG_START_DISTANCE) return
      draggingId.value = pressed.id
    }
    gapIndex.value = canDrop?.(event) === false ? null : gapAt(pressed.id, event.clientX, event.clientY)
  }

  function onUp(event: PointerEvent): void {
    onMove(event)
    const id = draggingId.value
    const gap = gapIndex.value
    clear()
    if (id === null) return
    ignoreNextClick()
    if (gap !== null && canDrag()) move(id, gap)
  }

  // esc でやめる
  function onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || draggingId.value === null) return
    event.preventDefault()
    event.stopPropagation()
    clear()
    // 放したときの click で、行を選んだことにしない
    window.addEventListener('pointerup', releaseCancelledDrag, true)
    window.addEventListener('pointercancel', clear, true)
  }

  function releaseCancelledDrag(): void {
    clear()
    ignoreNextClick()
  }

  function clear(): void {
    pressed = null
    draggingId.value = null
    gapIndex.value = null
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', clear)
    window.removeEventListener('keydown', onKeydown, true)
    window.removeEventListener('pointerup', releaseCancelledDrag, true)
    window.removeEventListener('pointercancel', clear, true)
  }

  // 行の pointerdown で呼ぶ
  function press(id: string, event: PointerEvent): void {
    clear()
    if (event.button !== 0 || !canDrag()) return
    pressed = { id, x: event.clientX, y: event.clientY }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', clear)
    window.addEventListener('keydown', onKeydown, true)
  }

  onScopeDispose(clear)
  return { draggingId, gapIndex, press, clear }
}

export function reorderStep(event: KeyboardEvent): -1 | 1 | null {
  if (isComposingKey(event) || !event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return null
  if (event.key === 'ArrowUp') return -1
  if (event.key === 'ArrowDown') return 1
  return null
}

// ドラッグの終わりに続けて届く click を、ボタンに渡さない
function ignoreNextClick(): void {
  const ignore = (event: Event): void => {
    event.preventDefault()
    event.stopPropagation()
  }
  window.addEventListener('click', ignore, { capture: true, once: true })
  setTimeout(() => window.removeEventListener('click', ignore, true))
}
