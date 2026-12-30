<script setup lang="ts">
// 帳票の「行を見る」で開いた出納帳・振替伝票・カードの画面に出す、残りの件数と「次へ」（要件定義.md 5.6、docs/design/InputStates.dc.html の 8）。
// 「次へ」は、開いている行の次（並び順）の入力途中の行を開く。最後まで行ったら、残っている最初の行に回る。
// 「行を見る」で開いていないときと、全部直したときは、何も出さない。表が長くても押せるよう、画面の上に残す。
import { computed, onBeforeUnmount, onMounted, useTemplateRef } from 'vue'
import { countDraftRows, nextDraftRow } from '@core/ledger'
import { useAppContext } from '../stores/appContext'
import ErrorNotice from './ErrorNotice.vue'

const { store, session } = useAppContext()

const year = computed(() => store.year.value)
const message = computed(() => {
  const count = year.value === null ? 0 : countDraftRows(year.value)
  return session.reviewedDraft.value === null || count === 0 ? null : `入力途中の行　残り${count}件`
})
const next = computed(() => (year.value === null || session.reviewedDraft.value === null ? null : nextDraftRow(year.value, session.reviewedDraft.value)))

const notice = useTemplateRef<InstanceType<typeof ErrorNotice>>('notice')
let stopMeasuring: (() => void) | undefined

onMounted(() => {
  const element = notice.value?.$el
  if (!(element instanceof HTMLElement)) return
  const main = element.closest('main')
  if (main === null) return

  // 外側の高さには、カードの画面では下の余白も入るので、枠の高さを測る
  const updateHeight = (): void => {
    const box = element.querySelector<HTMLElement>('.notice')
    main.style.setProperty('--draft-review-height', `${box?.offsetHeight ?? 0}px`)
  }
  updateHeight()
  const observer = new ResizeObserver(updateHeight)
  observer.observe(element)
  stopMeasuring = () => {
    observer.disconnect()
    main.style.removeProperty('--draft-review-height')
  }
})

onBeforeUnmount(() => stopMeasuring?.())

function openNext(): void {
  if (next.value !== null) session.reviewDraft(next.value)
}
</script>

<template>
  <ErrorNotice ref="notice" class="draft-review" :message="message">
    <button type="button" class="b next" :disabled="next === null" @click="openNext">次へ</button>
  </ErrorNotice>
</template>

<style scoped>
.draft-review {
  position: sticky;
  /* main の上の余白の分だけ上げ、知らせの上に表の行が見えないようにする。 */
  top: calc(-1 * var(--content-padding-top, 14px));
  z-index: 5;
}
/* 件数の桁が減っても「次へ」を動かさない */
.draft-review :deep(.message) {
  min-width: 12em;
}
.next {
  min-height: 28px;
}
</style>
