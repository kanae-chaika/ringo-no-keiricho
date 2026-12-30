<script setup lang="ts">
// 表の行の、欄のすぐ下に赤で出す理由（要件定義.md 4章「確定と間違い」、docs/design/InputStates.dc.html の 5・7）。出納帳の行と、振替伝票の行で使う。
// 行（class="r book-row"）の最後の子として置き、行の幅いっぱいに、表と同じ列で並べる。理由は、その欄の列から右へ出す。
import type { ColumnAlert } from './inputMessages'

defineProps<{ alerts: ColumnAlert[] }>()
</script>

<template>
  <div class="alerts">
    <div v-for="alert in alerts" :key="`${alert.column}/${alert.message}`" role="alert" class="alert error-text" :style="{ gridColumn: `${alert.column} / -1` }">
      {{ alert.message }}
    </div>
  </div>
</template>

<style scoped>
.alerts {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: var(--book-columns);
  padding: 0 0 6px;
}
.alert {
  padding: 0 8px;
  white-space: normal;
}
</style>
