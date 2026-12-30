// 補助科目の欄に、候補から選んでいない文字が残ったまま離れようとしたときに、欄から離さない（要件定義.md 4章「科目・補助科目・摘要の選び方」）。
// 表示中の補助科目が無い勘定科目では、補助科目が空でも行がそろうので、離すと、打った文字が知らせなしに消えるため。
import { onBeforeUnmount, watch } from 'vue'
import type { Ref } from 'vue'
import { canHaveSubAccounts } from '@core/ledger'
import type { Account } from '@core/model'
import { historyKey, horizontalMove } from './keyboard'

// 離さないときの動き。add は、補助科目を足す欄を出す。refuse は、欄に留まって理由を出す（補助科目を付けられない勘定科目）
export type HeldTextAction = 'add' | 'refuse'

// 文字が残ったまま離れようとしたときの動き。表示中の補助科目がある勘定科目は、選んでいない行として赤く残るので null
export function heldTextActionOf(account: Account | null): HeldTextAction | null {
  if (account === null) return null
  if (!canHaveSubAccounts(account)) return 'refuse'
  return account.subAccounts.some((sub) => sub.visible) ? null : 'add'
}

// 欄から離れるキーか。isListShown は、候補の一覧が出ているか（出ている間の矢印は、候補を選ぶのに使う）
export function isLeavingKey(event: KeyboardEvent, isListShown: boolean): boolean {
  if (isScreenCommandKey(event)) return true
  if (event.metaKey || event.ctrlKey || event.altKey) return false
  if (event.key === 'Tab' || event.key === 'Enter') return true
  if (isListShown) return false
  return ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.shiftKey) || horizontalMove(event) !== null
}

// 別の伝票・タブ・画面へ移るキーか（command + N・D・F・[・]・数字と、control + 数字）
export function isScreenCommandKey(event: KeyboardEvent): boolean {
  if (event.altKey || event.shiftKey || event.metaKey === event.ctrlKey) return false
  if (/^[1-9]$/.test(event.key)) return true
  return event.metaKey && (historyKey(event) !== null || ['n', 'd', 'f'].includes(event.key.toLowerCase()))
}

// 確認の窓の中か（行の削除などの窓は、欄に文字が残っていても使える）
export function isInAlertDialog(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[role="alertdialog"]') !== null
}

// 押しても欄から離れない所か（表示の大きさ、振替伝票の「削除」）。押してもフォーカスを移さないボタンのうち、別の伝票へ移らないものに data-keeps-input を付ける
function isKeepingInput(target: Element): boolean {
  return target.closest('[data-keeps-input]') !== null
}

const PRESS_EVENTS = ['pointerdown', 'mousedown', 'click'] as const

// 文字が残っている間、欄（root）の外を押す操作を、押した先（ほかの欄・行・ボタン・メニュー）へ渡さず、代わりに hold を呼ぶ
export function useHeldPress(root: Readonly<Ref<HTMLElement | null>>, isHeld: Readonly<Ref<boolean>>, hold: () => void): void {
  // 欄の中で押し始めたか。欄の文字をなぞって選び、欄の外で離すと、click だけが欄の外（行など）に届く
  let isStartedInside = false

  function onPress(event: MouseEvent): void {
    if (event.button > 0 || !(event.target instanceof Element)) return
    const isInside = root.value?.contains(event.target) !== false
    if (event.type === 'pointerdown') isStartedInside = isInside
    if (isInside || isInAlertDialog(event.target) || isKeepingInput(event.target)) return
    event.preventDefault()
    event.stopPropagation()
    // なぞり終わりの click は、離れようとしたのではないので、行へ渡さないだけにする
    if (event.type !== 'click' || !isStartedInside) hold()
  }

  function stop(): void {
    for (const type of PRESS_EVENTS) window.removeEventListener(type, onPress, true)
  }

  watch(isHeld, (held) => {
    if (held) for (const type of PRESS_EVENTS) window.addEventListener(type, onPress, true)
    else stop()
  }, { immediate: true })
  onBeforeUnmount(stop)
}
