<script setup lang="ts">
// ボタンの文字の右の「▾」（見本の 12px の下向きの印）。
// 開け閉めする行の頭の印では、閉じている間を右向き（direction="right"）にする
withDefaults(defineProps<{ direction?: 'down' | 'right' }>(), { direction: 'down' })
</script>

<template>
  <svg class="dropdown-mark" :class="{ right: direction === 'right' }" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <path d="M2 4.2l4 4 4-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
  </svg>
</template>

<style scoped>
.dropdown-mark {
  margin-left: 6px;
  vertical-align: -1px;
  flex: none;
}
.right {
  transform: rotate(-90deg);
}
</style>
