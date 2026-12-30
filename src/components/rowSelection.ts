// 元帳を開ける行に tabindex="-1" を付ける。↑↓ で選び、return でクリックと同じ動きをする。
import { usePaneKeydown } from './paneKeys'
import { onBeforeUnmount, onMounted } from 'vue'
import type { Ref } from 'vue'
import { isComposingKey } from './keyboard'

export function useRowSelection(page: Readonly<Ref<HTMLElement | null>>): void {
  // 表の外から ↑↓ で行を選び始められる場所。どこにも無いときと、この画面・左のメニューのボタン。
  // チェックボックスなどの入力欄と、この画面の外の窓のボタンは入れない
  function isRowSelectionStart(focused: Element | null): boolean {
    if (focused === null || focused === document.body) return true
    if (!(focused instanceof HTMLButtonElement)) return false
    return page.value?.contains(focused) === true || focused.closest('nav') !== null
  }

  // 表の外（isRowSelectionStart）からは、↓ で最初の行、↑ で最後の行を選ぶ。それ以外の場所にいるときは何もしない
  const onKeydown = usePaneKeydown(handlePaneKey)
  function handlePaneKey(event: KeyboardEvent): void {
    if (event.defaultPrevented || isComposingKey(event)) return
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    if (event.key !== 'Enter' && event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    const rows = page.value?.querySelectorAll<HTMLElement>('.book-row[tabindex="-1"]')
    if (rows === undefined || rows.length === 0) return
    const focused = document.activeElement
    const index = Array.from(rows).findIndex((row) => row === focused)
    if (event.key === 'Enter') {
      if (index === -1) return
      event.preventDefault()
      rows[index].click()
      return
    }
    if (index === -1 && !isRowSelectionStart(focused)) return
    event.preventDefault()
    const step = event.key === 'ArrowDown' ? 1 : -1
    const next = index === -1 ? (step === 1 ? rows[0] : rows[rows.length - 1]) : rows[index + step]
    if (next === undefined) {
      const main = page.value?.closest('main')
      main?.scrollTo({ top: step === 1 ? main.scrollHeight : 0 })
      return
    }
    next.focus({ preventScroll: true })
    next.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  onMounted(() => window.addEventListener('keydown', onKeydown))
  onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
}
