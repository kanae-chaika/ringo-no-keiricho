// 押すと開く一覧（期間・勘定科目の絞り込み・CSV の書き出しなど）を、キーで選ぶ。
// 開いたら、選んでいる項目（無ければ、最初の選べる項目）にフォーカスを移す。↑・↓ で前・次の項目へ移り、return で選ぶ（ボタンの動き）。
// tab・shift + tab で一覧の外へ移ったら閉じる。
import { onScopeDispose, watch } from 'vue'
import type { Ref } from 'vue'

// toggle は、開閉するボタン。ボタンと、開いた一覧（role="menu"）は、同じ親の中に置く
export function useMenuKeys(isOpen: Ref<boolean>, toggle: Readonly<Ref<HTMLElement | null>>): void {
  let menu: HTMLElement | null = null

  // 選べない項目は飛ばす
  function items(): HTMLButtonElement[] {
    return Array.from(menu?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
  }

  function onKeydown(event: KeyboardEvent): void {
    if ((event.key !== 'ArrowDown' && event.key !== 'ArrowUp') || event.metaKey || event.ctrlKey || event.altKey) return
    event.preventDefault()
    const buttons = items()
    const index = buttons.findIndex((item) => item === document.activeElement)
    // 端では止まる
    buttons[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
  }

  // 移った先が無いとき（押せる要素の無い所を押したときなど）は、ここでは閉じない（useCloseOnOutsidePress が受け持つ）
  function onFocusout(event: FocusEvent): void {
    const next = event.relatedTarget
    if (next instanceof Node && menu?.contains(next) !== true) isOpen.value = false
  }

  // 開いている間にボタンを押したとき、フォーカスが移って先に閉じると、続くクリックでまた開いてしまう
  function onTogglePress(event: MouseEvent): void {
    if (event.button === 0) event.preventDefault()
  }

  let pressedToggle: HTMLElement | null = null

  let observer: MutationObserver | undefined
  function focusInitial() {
    const buttons = items()
    const initial = buttons.find(item => item.matches('[aria-checked="true"], [aria-pressed="true"]')) ?? buttons[0]
    initial?.focus()
    return !!initial
  }

  function detach(): void {
    observer?.disconnect()
    observer = undefined
    pressedToggle?.removeEventListener('mousedown', onTogglePress)
    pressedToggle?.removeEventListener('focusout', onFocusout)
    pressedToggle = null
    menu?.removeEventListener('keydown', onKeydown)
    menu?.removeEventListener('focusout', onFocusout)
    menu = null
  }

  watch(
    isOpen,
    (opened) => {
      detach()
      if (!opened) return
      menu = toggle.value?.parentElement?.querySelector<HTMLElement>('[role="menu"]') ?? null
      pressedToggle = toggle.value
      pressedToggle?.addEventListener('mousedown', onTogglePress)
      pressedToggle?.addEventListener('focusout', onFocusout)
      menu?.addEventListener('keydown', onKeydown)
      menu?.addEventListener('focusout', onFocusout)
      if (!menu || focusInitial()) return
      // 年度の読込中にほかへ移った場合は、フォーカスを戻さない。
      const openedMenu = menu
      const origin = document.activeElement
      observer = new MutationObserver(() => {
        if (openedMenu !== menu || !isOpen.value) return
        if (document.activeElement !== origin || focusInitial()) observer?.disconnect()
      })
      observer.observe(menu, { childList: true, subtree: true })
    },
    // 一覧が描かれてから、フォーカスを移す
    { flush: 'post' },
  )
  onScopeDispose(detach)
}
