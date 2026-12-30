<script setup lang="ts">
import { computed, provide, useTemplateRef, watch } from 'vue'
import { APP_CONTEXT_KEY } from '../stores/appContext'
import type { AppContext } from '../stores/appContext'
import { useBookWindow } from '../stores/bookWindow'
import PrintPage from '../pages/PrintPage.vue'
import OpeningBalanceNotice from './OpeningBalanceNotice.vue'
import StrayJsonNotice from './StrayJsonNotice.vue'
import ScreenTabs from './ScreenTabs.vue'
import PaneBar from './PaneBar.vue'
import PageContent from './PageContent.vue'
import { PANE_ACTIVE } from './paneKeys'

const { pane } = defineProps<{ pane: AppContext }>()
const book = useBookWindow()
const isRight = pane !== book.left
const isActive = computed(() => book.isRightActive.value === isRight)
provide(APP_CONTEXT_KEY, pane)
provide(PANE_ACTIVE, computed(() => isActive.value && !book.isBusy.value && !book.printing.value))
const content = useTemplateRef<HTMLElement>('content')
watch(pane.session.history.current, () => {
  if (content.value) content.value.scrollTop = 0
})
function activate() {
  book.isRightActive.value = isRight
}
</script>

<template>
  <PrintPage v-if="pane.session.printRequest.value" />
  <div v-else class="pane" :class="{ 'book-pane': book.right.value, 'is-active': isActive, old: pane.store.isReadOnly.value }"
    @pointerdown.capture="activate" @focusin="activate">
    <PaneBar v-if="book.right.value" />
    <ScreenTabs />
    <button v-if="book.right.value" type="button" class="b search" @click="pane.session.openSearch()">
      <span class="k">⌘F</span> {{ isRight && !book.right.value?.isCurrent ? pane.store.year.value?.year + '年の' : '' }}仕訳を検索
    </button>
    <main ref="content" class="content">
      <StrayJsonNotice />
      <OpeningBalanceNotice />
      <PageContent />
    </main>
  </div>
</template>

<style scoped>
.book-pane {
  border: 1px solid var(--gray-divider);
  border-radius: 10px;
  --gray-background: var(--gray-surface);
  background: var(--gray-background);
}
.old {
  --gray-background: var(--view-background);
  --gray-surface: var(--view-background);
  --gray-table-head: var(--view-head);
  background: var(--gray-background);
}
.book-pane:not(.is-active) :deep(.screen-tab.on) { color: var(--gray-heading); }
.book-pane :deep(.screen-tabs) { margin: 4px 10px 0; }
/* 上に残る表の見出しの塗り（StickyTable の 3）より手前に重ね、ボタンの下の線が隠れないようにする。
   will-change が無いと、Mac のアプリ（WebKit）では、スクロールする中身の層がボタンの下端に重なったままになる */
.search { position: relative; z-index: 4; will-change: transform; align-self: flex-end; margin: 8px 10px 0; }
.pane {
  display: flex;
  flex-direction: column;
  flex: 1 1 0;
  min-width: 0;
}
.content {
  --content-padding-top: 14px;
  flex: 1 1 0;
  min-width: 0;
  overflow: auto;
  padding: var(--content-padding-top) 16px 20px;
  box-sizing: border-box;
}
/* 使い方では、開始残高の知らせの下に、項目と本文を収める */
.content:has(> .usage-page) {
  display: flex;
  flex-direction: column;
}
</style>
