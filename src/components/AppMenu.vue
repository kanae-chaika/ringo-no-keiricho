<script setup lang="ts">
// 左のメニュー（要件定義.md 3章「メニュー」、docs/design/Main.dc.html の nav）
import { computed, nextTick } from 'vue'
import { useAppContext } from '../stores/appContext'
import { PANE_GROUPS, PAGE_GROUPS, isPageShown, menuPageOf } from '../stores/pages'
import type { PageId } from '../stores/pages'

const { store, session } = useAppContext()

// 開いている帳簿の年度で出す画面だけを並べる（白色申告の年度では「事務手続の書類」を出さない）
const groups = computed(() => {
  const year = store.year.value
  if (year === null) throw new Error('帳簿を開いていない')
  return (session.canManageBook ? PAGE_GROUPS : PANE_GROUPS).map((group) => ({ ...group, pages: group.pages.filter((page) => isPageShown(page.id, year)) }))
})

// 画面ごとのボタン（フォーカスを置くため）
const buttons = new Map<PageId, HTMLButtonElement>()

function setButton(page: PageId, element: unknown): void {
  if (element instanceof HTMLButtonElement) buttons.set(page, element)
  else buttons.delete(page)
}

// 今出している画面のボタンにフォーカスを置く（窓を閉じたあと、戻す先の要素が無くなっていたとき）。描き直しを待ってから置く
async function focusCurrentPage(): Promise<void> {
  await nextTick()
  buttons.get(menuPageOf(session.history.current.value))?.focus()
}

defineExpose({ focusCurrentPage })
</script>

<template>
  <nav class="nv" :class="{ 'view-only': store.isReadOnly.value }" aria-label="画面の切り替え">
    <div v-for="(group, groupIndex) in groups" :key="groupIndex" class="group">
      <div v-if="group.title !== null" class="gl">{{ group.title }}</div>
      <button
        v-for="page in group.pages"
        :key="page.id"
        :ref="(element) => setButton(page.id, element)"
        type="button"
        class="item"
        :class="{ on: menuPageOf(session.history.current.value) === page.id, untitled: group.title === null }"
        :aria-current="menuPageOf(session.history.current.value) === page.id ? 'page' : undefined"
        @click="session.navigate(page.id)"
      >
        {{ page.name }}
      </button>
    </div>
  </nav>
</template>

<style scoped>
.nv {
  flex: 0 0 190px;
  overflow-y: auto;
  padding: 12px 10px;
  box-sizing: border-box;
}
/* 項目と区切りの間は、ウインドウの高さが初めの大きさ（884）より70ほど低くなっても、最後の「使い方」まで見える詰め方。
   Mac のアプリは画面を 14 ÷ 13 倍で出す（core/input/zoom.ts）ので、高さはその倍率で測る */
.group {
  margin-bottom: 8px;
}
.group + .group {
  border-top: 1px solid var(--gray-divider);
  padding-top: 8px;
}
.gl {
  font-size: 13px;
  font-weight: 700;
  color: var(--gray-text);
  padding: 2px 10px 4px;
}
/* 見本の .nv a。画面の中の切り替えなので、リンクではなくボタンにする */
.item {
  display: block;
  width: calc(100% - 10px);
  margin-left: 10px;
  padding: 4px 10px 4px 12px;
  border: none;
  border-radius: 6px;
  background: none;
  font: inherit;
  text-align: left;
  /* スクロールバーが出て幅が狭くなっても、「総勘定元帳・補助元帳」を1行で出す */
  white-space: nowrap;
  color: var(--gray-text);
  cursor: pointer;
}
/* 見出しの無いまとまり（使い方）の項目は、見出しの位置から始める（見本の「使い方」） */
.item.untitled {
  width: 100%;
  margin-left: 0;
  padding-left: 10px;
}
.item:hover {
  background: var(--gray-hover);
  color: var(--gray-text);
}
.item:focus {
  outline-color: var(--purple-text);
}
.item.on {
  background: var(--purple-pale);
  color: var(--purple-text);
  font-weight: 700;
}
/* 閲覧のみの帳簿（別ウインドウと、ほかのパソコンで開いている帳簿）では、中身と同じグレーの背景にし、選んでいる項目もグレーにする */
.view-only {
  background: var(--view-background);
}
.view-only .item.on {
  background: var(--view-head);
  color: var(--gray-text);
}
</style>
