<script setup lang="ts">
// 開いた画面のタブ（要件定義.md 3章「開いた画面のタブ」、docs/design/TabsSplit.html の通常の画面）。中身の上に置く。
// タブを押すと、その画面へ移る。タブが2つ以上のときは、どのタブにも「×」を出す。
// 入りきらないときは、長い名前を「…」で縮める（4文字までは縮めない）。縮めても分かるよう、名前は title にも全部入れる
import { computed, nextTick, onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import { useAppContext } from '../stores/appContext'
import { menuPageOf, screenNameOf } from '../stores/pages'
import type { PageId } from '../stores/pages'

const { session } = useAppContext()

// 今いる画面のタブ（カードの設定は「カード」のタブ）
const currentTab = computed(() => menuPageOf(session.history.current.value))

// 縮めない文字数
const UNSHRUNK_LENGTH = 4

// 画面ごとのタブのボタン（閉じたあとにフォーカスを置くため）
const buttons = new Map<PageId, HTMLButtonElement>()

function setButton(page: PageId, element: unknown): void {
  if (element instanceof HTMLButtonElement) buttons.set(page, element)
  else buttons.delete(page)
}

// タブの最小の幅。名前の4文字分と、左右の余白（「×」があればその幅も）
function minWidthOf(page: PageId): string {
  const length = Math.min(screenNameOf(page).length, UNSHRUNK_LENGTH)
  return `calc(${length}em + ${session.tabs.canClose.value ? 44 : 26}px)`
}

// 閉じたあとは、出している画面のタブにフォーカスを置く（押した「×」は無くなるため）。描き直しを待ってから置く
async function close(page: PageId): Promise<void> {
  session.closeTab(page)
  await nextTick()
  buttons.get(currentTab.value)?.focus()
}
const strip = useTemplateRef<HTMLElement>('strip')
function reveal(): void {
  const list = strip.value
  const tab = buttons.get(currentTab.value)?.parentElement
  if (!list || !tab || !list.clientWidth) return
  const right = tab.offsetLeft + tab.offsetWidth
  if (tab.offsetLeft < list.scrollLeft) list.scrollLeft = tab.offsetLeft
  else if (right > list.scrollLeft + list.clientWidth) list.scrollLeft = right - list.clientWidth
}

watch([session.history.current, session.tabs.pages], reveal, { flush: 'post' })
const resize = new ResizeObserver(reveal)
onMounted(() => {
  if (strip.value) resize.observe(strip.value)
  reveal()
})
onBeforeUnmount(() => resize.disconnect())
</script>

<template>
  <div ref="strip" role="tablist" aria-label="開いている画面" class="screen-tabs">
    <span
      v-for="page in session.tabs.pages.value"
      :key="page"
      class="tab-group screen-tab"
      :class="{ on: page === currentTab }"
      :style="{ minWidth: minWidthOf(page) }"
    >
      <button
        :ref="(element) => setButton(page, element)"
        type="button"
        role="tab"
        class="name"
        :title="screenNameOf(page)"
        :aria-selected="page === currentTab"
        @click="session.selectTab(page)"
      >
        {{ screenNameOf(page) }}
      </button>
      <button
        v-if="session.tabs.canClose.value"
        type="button"
        class="remove-mark"
        :aria-label="`${screenNameOf(page)}を閉じる`"
        title="閉じる"
        @click="close(page)"
      >
        ×
      </button>
    </span>
  </div>
</template>

<style scoped>
/* 見本の body.mN .tb・.tab。「×」は共通の .remove-mark にする */
.screen-tabs {
  display: flex;
  flex: none;
  gap: 4px;
  margin: 14px 16px 0;
  position: relative;
  overflow-x: auto;
  scrollbar-width: none;
  background: linear-gradient(var(--gray-control-border), var(--gray-control-border)) bottom / 100% 1px no-repeat;
}
.screen-tabs::-webkit-scrollbar {
  display: none;
}
.screen-tab {
  flex: 0 1 auto;
  min-width: 0;
  border: 1px solid var(--gray-divider);
  border-bottom-color: var(--gray-control-border);
  border-radius: 6px 6px 0 0;
  background: var(--gray-table-head);
  color: var(--gray-heading);
}
.screen-tab:hover {
  background: var(--gray-tab-hover);
}
.screen-tab.on {
  background: var(--gray-background);
  border-color: var(--gray-control-border);
  border-bottom-color: transparent;
  color: var(--purple-text);
  font-weight: 700;
}
.name {
  min-width: 0;
  width: 100%;
  padding: 6px 12px;
  border: 0;
  background: none;
  font: inherit;
  color: inherit;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}
.name:focus {
  outline-color: var(--purple-text);
}
</style>
