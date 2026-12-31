<script setup lang="ts">
// 期間の選択（要件定義.md 4章「期間」）。全期間と月ごと。月のときは左右のボタンで前の月・次の月へ移る。
// 振替伝票の画面では「決算整理」も選べる（docs/design/Furikae.dc.html の設計メモ）。
// 見本: docs/design/Card.dc.html の期間（期間：1月 ▾ と、左右の矢印）、Main.dc.html の「期間：全期間 ▾」。
import { computed } from 'vue'
import type { Period } from '@core/ledger'
import DropdownMenu from './DropdownMenu.vue'
import { periodName } from './format'
import StepMark from './StepMark.vue'

import MonthRangeSelect, { INITIAL_MONTH_RANGE } from './MonthRangeSelect.vue'

const { hasClosingOption = false, hasRangeOption = false } = defineProps<{ hasClosingOption?: boolean; hasRangeOption?: boolean }>()

const period = defineModel<Period>({ required: true })

const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1)

const label = computed(() => `期間：${periodName(period.value)}`)

const month = computed(() => (period.value.type === 'month' ? period.value.month : null))

// 一覧を閉じてから、選んだ期間を知らせる
function choose(next: Period, close: () => void): void {
  close()
  period.value = next
}

// 1月の「前の月」と12月の「次の月」は押せない（disabled）
function moveMonth(step: number): void {
  if (month.value === null) return
  period.value = { type: 'month', month: month.value + step }
}
</script>

<template>
  <div role="group" aria-label="期間" class="period">
    <button v-if="month !== null" type="button" class="b step" aria-label="前の月" :disabled="month === 1" @click="moveMonth(-1)"><StepMark direction="back" /></button>
    <!-- 期間の一覧は、画面の上に残る知らせより上に出す -->
    <DropdownMenu v-slot="{ close }" :toggle-text="label" is-above-notice>
      <button
        type="button"
        role="menuitemradio"
        class="option"
        :aria-checked="period.type === 'all'"
        @click="choose({ type: 'all' }, close)"
      >
        全期間
      </button>
      <button
        v-for="item in MONTHS"
        :key="item"
        type="button"
        role="menuitemradio"
        class="option"
        :aria-checked="month === item"
        @click="choose({ type: 'month', month: item }, close)"
      >
        {{ item }}月
      </button>
      <button
        v-if="hasClosingOption"
        type="button"
        role="menuitemradio"
        class="option"
        :aria-checked="period.type === 'closing'"
        @click="choose({ type: 'closing' }, close)"
      >
        決算整理
      </button>
      <button
        v-if="hasRangeOption"
        type="button"
        role="menuitemradio"
        class="option"
        :aria-checked="period.type === 'range'"
        @click="choose(period.type === 'range' ? period : INITIAL_MONTH_RANGE, close)"
      >
        {{ periodName(INITIAL_MONTH_RANGE) }}
      </button>
    </DropdownMenu>
    <MonthRangeSelect v-if="period.type === 'range'" v-model="period" />
    <button v-if="month !== null" type="button" class="b step" aria-label="次の月" :disabled="month === 12" @click="moveMonth(1)"><StepMark direction="forward" /></button>
  </div>
</template>

<style scoped>
.period {
  display: flex;
  gap: 4px;
}
.step {
  padding: 0 10px;
}
</style>
