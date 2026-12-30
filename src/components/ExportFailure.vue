<script setup lang="ts">
// 書き出し・保存・印刷ができなかったときの札。理由は title に出す。
// CSV の書き出し（仕訳日記帳・総勘定元帳・訂正・削除の履歴など）と、印刷の画面の「PDF保存」「印刷」と、ヘッダーの帳簿の保存（save）で使う。
export type ExportFailureKind = 'csv' | 'pdf' | 'print' | 'save'

const TEXTS: Record<ExportFailureKind, string> = {
  csv: '書き出せませんでした',
  pdf: '保存できませんでした',
  print: '印刷できませんでした',
  save: '保存できませんでした',
}

defineProps<{ kind: ExportFailureKind; failure: string | null }>()
</script>

<template>
  <span v-if="failure !== null" class="export-failed" :title="failure">{{ TEXTS[kind] }}</span>
</template>

<style scoped>
.export-failed {
  background: var(--red-pale);
  color: var(--red-text);
  border-radius: 6px;
  padding: 4px 10px;
  font-weight: 500;
  white-space: nowrap;
}
</style>
