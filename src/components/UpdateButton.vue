<script setup lang="ts">
// 新しいバージョンがあるときに出す、薄い赤のボタン（要件定義.md 3章「アプリの更新」）。ヘッダーと、はじめの画面で使う。
// 押すと、更新するかを確かめる窓（UpdateDialog）を出す。色と高さは、同じ場所に出る「保存できませんでした」の札（ExportFailure）にそろえる。
// 保存できていない間は出さない（更新を進められず、赤い札と見分けにくいため）。
import { computed } from 'vue'
import { useBookWindow } from '../stores/bookWindow'

const props = defineProps<{ hasSaveFailure: boolean }>()

const { update } = useBookWindow()
const isShown = computed(() => update !== null && update.newVersion.value !== null && !props.hasSaveFailure)
</script>

<template>
  <button v-if="isShown" type="button" class="b update" @click="update?.askUpdate()">
    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
      <path d="M8 2v8" />
      <path d="M4.75 7L8 10.25 11.25 7" />
      <path d="M2.5 13.5h11" />
    </svg>
    新しいバージョンがあります
  </button>
</template>

<style scoped>
.update {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 0;
  border: none;
  background: var(--red-pale);
  color: var(--red-text);
  font-weight: 500;
  /* 左右は、いちばん狭いウインドウ（幅630）でも、ヘッダーの右側が1段に収まる幅にする */
  padding: 4px 9px;
  white-space: nowrap;
}
.update svg {
  flex: none;
}
</style>
