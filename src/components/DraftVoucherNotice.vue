<script setup lang="ts">
// 帳票の画面に共通の、入力途中の行の知らせ（要件定義.md 5.6、docs/design/InputStates.dc.html の 8）。形は ErrorNotice と同じ。
// 件数は入力途中の行（伝票と、カードの利用）の数で、画面の期間の絞り込みに関係なく、年度の全部から数える。入力途中の行が無ければ出さない。
// 「行を見る」は、並び順で最初の入力途中の行を、入力した画面で開く。開いた画面には、残りの件数と「次へ」（DraftReviewNotice）が出る。
import { computed } from 'vue'
import { countDraftRows, firstDraftRow } from '@core/ledger'
import { useAppContext } from '../stores/appContext'
import ErrorNotice from './ErrorNotice.vue'

const { store, session } = useAppContext()

const year = computed(() => {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
})

const count = computed(() => countDraftRows(year.value))

function viewFirstDraft(): void {
  const row = firstDraftRow(year.value)
  if (row === null) throw new Error('入力途中の行が無い')
  session.reviewDraft(row)
}
</script>

<template>
  <ErrorNotice :message="count > 0 ? `入力途中の行が${count}件あります（帳票に入っていません）` : null" action-label="行を見る" @action="viewFirstDraft" />
</template>
