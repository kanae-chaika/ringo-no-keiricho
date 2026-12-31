<script lang="ts">
import type { Period } from '@core/ledger'

type MonthRange = Extract<Period, { type: 'range' }>
export const INITIAL_MONTH_RANGE: MonthRange = { type: 'range', from: 1, to: 12 }
</script>

<script setup lang="ts">
import { computed, useId } from 'vue'

defineProps<{ hasLabels?: boolean }>()
const range = defineModel<MonthRange>({ required: true })
const fromId = useId()
const toId = useId()

const from = computed({
  get: () => range.value.from,
  set: (month: number) => {
    range.value = { type: 'range', from: month, to: Math.max(month, range.value.to) }
  },
})
const to = computed({
  get: () => range.value.to,
  set: (month: number) => {
    range.value = { type: 'range', from: Math.min(month, range.value.from), to: month }
  },
})
</script>

<template>
  <label v-if="hasLabels" :for="fromId">開始の月</label>
  <select :id="fromId" v-model="from" class="fi" aria-label="開始の月">
    <option v-for="month in 12" :key="month" :value="month">{{ month }}月</option>
  </select>
  <label v-if="hasLabels" :for="toId">終了の月</label>
  <span v-else>〜</span>
  <select :id="toId" v-model="to" class="fi" aria-label="終了の月">
    <option v-for="month in 12" :key="month" :value="month">{{ month }}月</option>
  </select>
</template>
