<script setup lang="ts">
// 年度の確定の状態の札（未確定: 黄、確定済み: 青緑）と、「閲覧のみ」の札（グレー）。
// 「閲覧のみ」は、並べて表示の右側と別ウインドウ（要件定義.md 3章）と、ほかのパソコンで開いているので閲覧のみで開いた帳簿（保存形式.md 7章）で出す
import type { YearStatus } from '@core/model'

defineProps<{ status: YearStatus | 'viewOnly' }>()
</script>

<template>
  <span v-if="status === 'open'" class="badge open">未確定</span>
  <span v-else-if="status === 'viewOnly'" class="badge view-only">閲覧のみ</span>
  <span v-else class="badge closed">確定済み</span>
</template>

<style scoped>
.badge {
  border-radius: 6px;
  padding: 4px 10px;
  font-weight: 500;
  white-space: nowrap;
}
.open {
  background: var(--yellow-pale);
  color: var(--yellow-text);
  border: 1px solid var(--yellow-mid);
}
.closed {
  background: var(--teal-pale);
  color: var(--teal-text);
  border: 1px solid var(--teal-mid);
}
.view-only {
  background: var(--view-head);
  color: var(--gray-heading);
  border: 1px solid var(--gray-control-border);
}
</style>
