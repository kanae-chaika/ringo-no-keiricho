import { inject } from 'vue'
import type { InjectionKey, Ref } from 'vue'

export const PANE_ACTIVE: InjectionKey<Readonly<Ref<boolean>>> = Symbol('paneActive')

export function usePaneKeydown(handle: (event: KeyboardEvent) => void) {
  const active = inject(PANE_ACTIVE, null)
  return (event: KeyboardEvent) => {
    if (!active || active.value) handle(event)
  }
}
