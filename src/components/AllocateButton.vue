<script setup lang="ts">
// 入力している行の金額の欄の枠の中の左側に出す「按分」ボタン（要件定義.md 5.1「個別の按分」・5.2）。出納帳の行とカードの行で使う。
// tab では止まらない。置く側のセルは position: relative にする。
defineProps<{ isPressed: boolean }>()
const emit = defineEmits<{ toggle: [] }>()
</script>

<template>
  <button type="button" class="allocate" tabindex="-1" :aria-pressed="isPressed" @mousedown.prevent @click="emit('toggle')">按分</button>
</template>

<style scoped>
.allocate {
  position: absolute;
  left: 6px;
  top: 50%;
  transform: translateY(-50%);
  z-index: 1;
  border: 1px solid var(--gray-control-border);
  border-radius: 4px;
  background: var(--gray-surface);
  color: inherit;
  font: inherit;
  font-size: 11px;
  line-height: 1.4;
  padding: 0 6px;
  cursor: pointer;
}
.allocate[aria-pressed='true'] {
  background: var(--purple-pale);
  border-color: var(--purple-mid);
  color: var(--purple-text);
  font-weight: 700;
}
</style>
