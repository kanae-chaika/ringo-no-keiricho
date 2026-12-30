<script setup lang="ts">
// 「未確定 今の時点の金額」の黄色い印（要件定義.md 5.5、docs/design/Anbun.dc.html）。印の後ろの文は置く側がスロットに入れる。
// 紙には出さない（画面だけで使う）。
import { ALLOCATION_BADGE_TEXT } from './allocationAlerts'

const [head, tail] = ALLOCATION_BADGE_TEXT.split(' ')
</script>

<template>
  <span class="alloc-badge"><b>{{ head }}</b>&ensp;{{ tail }}</span>
</template>

<style scoped>
.alloc-badge {
  background: var(--yellow-pale);
  color: var(--yellow-text);
  border: 1px solid var(--yellow-mid);
  border-radius: 6px;
  padding: 2px 10px;
  font-size: 12px;
  white-space: nowrap;
}
</style>
