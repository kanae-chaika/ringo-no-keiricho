// 画面と部品に store とセッションを配るための provide / inject のキー（props で親から子へ素通ししないため）。
import { inject } from 'vue'
import type { InjectionKey } from 'vue'
import type { AppSession } from './appSession'
import type { LedgerStore } from './ledger'

export type AppContext = {
  store: LedgerStore
  session: AppSession
}

export const APP_CONTEXT_KEY: InjectionKey<AppContext> = Symbol('appContext')

export function useAppContext(): AppContext {
  const context = inject(APP_CONTEXT_KEY)
  if (context === undefined) throw new Error('store とセッションが provide されていない')
  return context
}
