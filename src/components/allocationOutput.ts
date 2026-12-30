// 印刷・PDF保存・CSV の書き出しの前の知らせ（要件定義.md 5.5）。確定する前と、確定を解除している間だけ出す。
// 帳票の画面（と印刷の画面）が、出力の操作を request に渡す。知らせが要らなければそのまま実行し、要るときは窓を出して、
// 「このまま出力」で続きを実行する。「確定へ進む」は年度の画面へ移り（押しただけでは確定しない）、「やめる」と esc は何もしない。
import { computed, shallowRef, watch } from 'vue'
import { useAppContext } from '../stores/appContext'
import { allocationOutputMessage, isAllocationPending } from './allocationAlerts'
import type { OutputKind } from './allocationAlerts'

type OutputAction = () => void | Promise<void>

export function useAllocationOutputGuard(kind: OutputKind) {
  const { store, session } = useAppContext()
  const pending = shallowRef<OutputAction | null>(null)

  const message = computed(() => {
    const state = store.allocationState.value
    return pending.value !== null && isAllocationPending(state) ? allocationOutputMessage(kind, state) : null
  })

  async function request(action: OutputAction): Promise<void> {
    if (!isAllocationPending(store.allocationState.value)) {
      await action()
      return
    }
    pending.value = action
  }

  async function continueOutput(): Promise<void> {
    const action = pending.value
    pending.value = null
    if (action !== null) await action()
  }

  function goClose(): void {
    pending.value = null
    session.navigate('years')
  }

  function cancel(): void {
    pending.value = null
  }

  watch(store.openedCount, cancel, { flush: 'sync' })

  return { canManageBook: session.canManageBook, message, request, continueOutput, goClose, cancel }
}

export type AllocationOutputGuard = ReturnType<typeof useAllocationOutputGuard>
