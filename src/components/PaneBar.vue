<script setup lang="ts">
import { useAppContext } from '../stores/appContext'
import { useBookWindow } from '../stores/bookWindow'
import DropdownMenu from './DropdownMenu.vue'
import PanePages from './PanePages.vue'
import StepMark from './StepMark.vue'
import WindowMark from './WindowMark.vue'
import YearStatusBadge from './YearStatusBadge.vue'

const { store, session } = useAppContext()
const book = useBookWindow()
const isRight = session !== book.left.session
</script>

<template>
  <div class="bar" :class="{ 'view-only': store.isReadOnly.value }">
    <DropdownMenu :has-mark="false" is-above-notice aria-label="メニュー" title="メニュー">
      <template #toggle>
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M2 3.5h10M2 7h10M2 10.5h10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
      </template>
      <template #default="{ close }">
        <PanePages :current="session.history.current.value" @choose="session.navigate($event); close()" />
      </template>
    </DropdownMenu>
    <button class="b" aria-label="戻る" title="戻る ⌘[" :disabled="!session.history.canGoBack.value" @click="session.goBack()"><StepMark direction="back" /></button>
    <button class="b" aria-label="進む" title="進む ⌘]" :disabled="!session.history.canGoForward.value" @click="session.goForward()"><StepMark direction="forward" /></button>
    <b>{{ store.year.value?.year }}年</b>
    <YearStatusBadge v-if="store.isReadOnly.value" status="viewOnly" />
    <span class="space" />
    <button v-if="isRight" class="b" aria-label="別ウインドウで開く" title="別ウインドウで開く" :disabled="!book.canOpenWindow" @click="book.move()"><WindowMark /></button>
    <button v-if="isRight || book.canCloseLeft.value" class="b" :aria-label="isRight ? '閉じる' : '左を閉じる'" :title="isRight ? (book.canCloseLeft.value ? '右を閉じる' : '閉じる') : '左を閉じる'" @click="book.close(!isRight)">×</button>
  </div>
</template>

<style scoped>
.bar { display: flex; align-items: center; gap: 6px; padding: 8px 10px 4px; }
.bar :deep(.b) { min-height: 30px; padding: 0 9px; display: inline-flex; align-items: center; }
/* 閲覧のみの側では、メニューの枠と選んでいる項目もグレーにする */
.view-only :deep(.popup-frame) { border-color: var(--gray-control-border); }
.bar.view-only :deep(.option[aria-checked='true']) { background: var(--view-head); border-color: var(--gray-control-border); color: var(--gray-text); }
.space { flex: 1; }
b { margin-left: 6px; font-size: 16px; }
</style>
