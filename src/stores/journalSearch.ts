// 仕訳の検索の言葉と条件（要件定義.md 5.9）。検索の画面を離れても残し、仕訳を開いたあと「戻る」で戻ったときに同じ条件で出す。
// 帳簿を開き直したとき・別の帳簿に切り替えたとき（store.openedCount が変わったとき）は、初めの値に戻す。
import { ref, watch } from 'vue'
import type { EmptyField, Period } from '@core/ledger'
import type { LedgerStore } from './ledger'

export function createJournalSearchState(store: LedgerStore) {
  const query = ref('')
  const period = ref<Period>({ type: 'all' })
  const emptyFields = ref<EmptyField[]>([])

  watch(
    store.openedCount,
    () => {
      query.value = ''
      period.value = { type: 'all' }
      emptyFields.value = []
    },
    { flush: 'sync' },
  )

  return { query, period, emptyFields }
}
