<script setup lang="ts">
// 勘定科目での絞り込みの選択（docs/design/Nikki.dc.html の「勘定科目：すべて ▾」）。
// 一覧は「すべて」（補助残高一覧表では「補助科目があるものすべて」）と、渡された勘定科目。開閉と一覧の形は、共通の部品（DropdownMenu）が受け持つ。
// 選んでいる勘定科目が一覧に無くなっても（期間を変えたときなど）、選んだままにする。
import { computed } from 'vue'
import type { JournalAccountChoice } from '@core/ledger'
import DropdownMenu from './DropdownMenu.vue'

const { choices, allLabel = 'すべて' } = defineProps<{
  choices: JournalAccountChoice[]
  // 絞り込まないときの名前（ボタンと、一覧の1つ目の項目）
  allLabel?: string
}>()

// null は「すべて」
const account = defineModel<JournalAccountChoice | null>({ required: true })

const label = computed(() => `勘定科目：${account.value === null ? allLabel : account.value.accountName}`)

// 一覧を閉じてから、選んだ勘定科目を知らせる
function choose(next: JournalAccountChoice | null, close: () => void): void {
  close()
  account.value = next
}
</script>

<template>
  <div role="group" aria-label="勘定科目">
    <DropdownMenu v-slot="{ close }" :toggle-text="label">
      <button type="button" role="menuitemradio" class="option" :aria-checked="account === null" @click="choose(null, close)">{{ allLabel }}</button>
      <button
        v-for="choice in choices"
        :key="choice.accountId"
        type="button"
        role="menuitemradio"
        class="option"
        :aria-checked="account?.accountId === choice.accountId"
        @click="choose(choice, close)"
      >
        {{ choice.accountName }}
      </button>
    </DropdownMenu>
  </div>
</template>
