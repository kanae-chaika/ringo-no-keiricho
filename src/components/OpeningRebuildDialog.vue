<script setup lang="ts">
// 開始残高を固めたあとで、前の年の帳簿が確定し直されていたときに、開始残高を作り直すかを聞く窓（要件定義.md 6章）。
// 出すかどうかは store が決め（store.openingRebuildQuestion）、App が出している間だけこの部品を置く。
// 窓の開き方・フォーカス・esc の扱いは AlertDialog が受け持つ。esc で閉じたときは、何も変えない（次に帳簿を開いたときに、また聞く）。
// 窓の中のキーは、後ろの画面（command + Z など）へ伝えない。
import { useAppContext } from '../stores/appContext'
import AlertDialog from './AlertDialog.vue'

const { store } = useAppContext()
const emit = defineEmits<{ returnFocus: [] }>()
</script>

<template>
  <AlertDialog @cancel="store.dismissOpeningQuestion()" @return-focus="emit('returnFocus')" @keydown.stop>
    <template #title>開始残高を作り直しますか？</template>
    <template #body>前の年（{{ store.openingRebuildQuestion.value?.previousYear }}年）の帳簿が確定し直されています。作り直すと、開始残高が前の年の終了残高に合います。</template>
    <template #actions>
      <button type="button" class="b" @click="store.keepOpening()">そのままにする</button>
      <button type="button" class="b primary" @click="store.rebuildOpening()">作り直す</button>
    </template>
  </AlertDialog>
</template>
