<script setup lang="ts">
// 前・次へ動くボタン（戻る・進む、前の月・次の月など）の矢印。見本の、線で描いた 10px の印。
// 読み上げ名は、置く側がボタンの aria-label で付ける
defineProps<{ direction: 'back' | 'forward' }>()
</script>

<template>
  <svg class="step-mark" width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
    <path :d="direction === 'back' ? 'M7.8 2l-4 4 4 4' : 'M4.2 2l4 4-4 4'" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
  </svg>
</template>

<style scoped>
.step-mark {
  vertical-align: -1px;
  flex: none;
}
</style>
