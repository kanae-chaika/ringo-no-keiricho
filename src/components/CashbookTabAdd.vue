<script setup lang="ts">
// 出納帳のタブを足す「＋」（docs/design/Main.dc.html の「出納帳を追加」）。
// 押すと、まだタブに出ていない口座の一覧を開く。開閉と一覧の形は、共通の部品（DropdownMenu）が受け持つ。
// 足せる口座が無ければ押せない。
import { computed } from 'vue'
import { cashbookTabKey } from '@core/ledger'
import type { CashbookTab } from '@core/ledger'
import DropdownMenu from './DropdownMenu.vue'
import { cashbookTabName } from './format'

const props = defineProps<{
  // 足せるタブ（候補の順）
  items: readonly CashbookTab[]
}>()

const emit = defineEmits<{ choose: [tab: CashbookTab] }>()

const canAdd = computed(() => props.items.length > 0)

// 選んだあとは「＋」が押せなくなることがあるので、focus は戻さない（足したタブの表へ移る）
function choose(tab: CashbookTab, close: (options: { isFocusReturned: boolean }) => void): void {
  close({ isFocusReturned: false })
  emit('choose', tab)
}
</script>

<template>
  <!-- 「＋」には印（▾）を付けない。一覧は、画面の上に残る知らせより上に出す -->
  <DropdownMenu
    v-slot="{ close }"
    toggle-text="＋"
    :has-mark="false"
    is-above-notice
    list-label="追加する出納帳"
    aria-label="出納帳を追加"
    :disabled="!canAdd"
  >
    <button
      v-for="item in items"
      :key="cashbookTabKey(item)"
      type="button"
      role="menuitem"
      class="option"
      @click="choose(item, close)"
    >
      {{ cashbookTabName(item) }}
    </button>
  </DropdownMenu>
</template>
