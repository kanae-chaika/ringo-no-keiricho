<script setup lang="ts">
// 勘定科目の区分を、左の一覧または狭いときのプルダウンから選ぶ（docs/design/Kamoku.dc.html）。
// 木の並びと深さは core の CATEGORY_TREE を使う。
// 支援技術には、深さ（aria-level）付きのリストとして伝える。押せるのは区分だけで、見出し（資産の部など）は押せる要素にしない。
import { computed } from 'vue'
import { CATEGORY_TREE } from '@core/model'
import type { CategoryKey } from '@core/model'
import DropdownMark from './DropdownMark.vue'
import DropdownMenu from './DropdownMenu.vue'

// 狭いときに出すプルダウンの形にするか（どちらを見せるかは、下の @container で決める）
defineProps<{ isDropdown?: boolean }>()

const selected = defineModel<CategoryKey>({ required: true })
const label = computed(() => CATEGORY_TREE.find((item) => item.category === selected.value)?.label)

// 見本の字下げ: 深さ0が 6px で、1段ごとに 16px
function indent(depth: number): number {
  return 6 + 16 * depth
}

function choose(category: CategoryKey, close: () => void): void {
  close()
  selected.value = category
}
</script>

<template>
  <div v-if="isDropdown" class="category-menu">
    <DropdownMenu v-slot="{ close }" :toggle-text="`区分：${label}`" list-label="勘定科目の区分">
      <template v-for="item in CATEGORY_TREE" :key="item.label">
        <!-- 押してもフォーカスを移さない（移ると、↑↓ と esc が効かなくなる） -->
        <div v-if="item.category === null" class="menu-heading" @mousedown.prevent :style="{ paddingLeft: `${indent(item.depth) + 20}px` }">
          {{ item.label }}
        </div>
        <button
          v-else
          type="button"
          role="menuitemradio"
          class="option"
          :aria-checked="item.category === selected"
          :style="{ paddingLeft: `${indent(item.depth) + 20}px` }"
          @click="choose(item.category, close)"
        >
          {{ item.label }}
        </button>
      </template>
    </DropdownMenu>
  </div>
  <div v-else class="card tree" role="list" aria-label="勘定科目の区分">
    <div v-for="item in CATEGORY_TREE" :key="item.label" role="listitem" :aria-level="item.depth + 1">
      <div v-if="item.category === null" class="ti gp" :style="{ paddingLeft: `${indent(item.depth)}px` }">
        <span class="tr"><DropdownMark /></span>{{ item.label }}
      </div>
      <div
        v-else
        role="button"
        tabindex="0"
        class="ti"
        :class="{ on: item.category === selected }"
        :aria-current="item.category === selected ? 'true' : undefined"
        :style="{ paddingLeft: `${indent(item.depth)}px` }"
        @click="selected = item.category"
        @keydown.enter="selected = item.category"
        @keydown.space.prevent="selected = item.category"
      >
        <span class="tr"></span>{{ item.label }}
      </div>
    </div>
  </div>
</template>

<style scoped>
.tree {
  flex: 0 0 216px;
  padding: 6px;
  box-sizing: border-box;
  font-size: 13px;
}
.ti {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px 4px 6px;
  border-radius: 6px;
  white-space: nowrap;
  cursor: pointer;
}
.ti:hover {
  background: var(--gray-hover);
}
.ti.gp {
  font-weight: 500;
  color: var(--gray-heading);
}
.ti.on {
  background: var(--purple-pale);
  color: var(--purple-text);
  font-weight: 700;
}
.tr {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  flex: none;
  color: var(--purple-text);
}
/* 見本の木の印は、ボタンの文字の右の印と違い、左の余白を持たない */
.tr :deep(.dropdown-mark) {
  margin-left: 0;
}
.category-menu {
  display: none;
  width: fit-content;
  margin-bottom: 6px;
}
/* 区分は多く、そのまま開くと、選んでいる区分を見せるために画面ごと下へ動いてしまう。一覧の中だけを動かす。 */
.category-menu :deep(.list) {
  /* 330px は、画面の上からボタンの下までの高さと、下の余白。ウインドウが低いときも、一覧が画面に収まるようにする */
  max-height: clamp(120px, calc(100vh - 330px), 340px);
  overflow-y: auto;
}
.category-menu :deep(.option),
.menu-heading {
  flex: none;
}
.menu-heading {
  padding: 5px 10px;
  font-weight: 500;
  color: var(--gray-heading);
}
/* 区分の一覧216px、すき間12px、表560px。 */
@container accounts (width < 788px) {
  .tree {
    display: none;
  }
  .category-menu {
    display: block;
  }
}
</style>
