<script setup lang="ts">
// 年度のフォルダの直下に、決まった名前でない JSON（クラウドが作った「2026 2.json」のような写し）があるときに、帳簿を開いているすべての画面の中身のいちばん上に出す知らせ（保存形式.md 7章）。
// 帳簿を開いたときに store が見つけたもの（store.strayJsonFiles）を出す。開き直すまで出したまま。
import { computed } from 'vue'
import { useAppContext } from '../stores/appContext'
import ErrorNotice from './ErrorNotice.vue'

const { store } = useAppContext()

const message = computed(() => {
  const names = store.strayJsonFiles.value
  return names.length === 0 ? null : `年度のフォルダに、帳簿のものでないファイルがあります（${names.join('、')}）。クラウドの同期で作られた写しかもしれません。`
})
</script>

<template>
  <ErrorNotice :message="message" />
</template>
