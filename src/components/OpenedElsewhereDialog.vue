<script setup lang="ts">
// 帳簿を開くときに、ほかのパソコンでその帳簿を開いているときの窓（保存形式.md 7章）。閲覧のみで開くか、このパソコンで入力するかを選ぶ。
// 出すかどうかは store が決め（store.lockQuestion）、App が出している間だけこの部品を置く。
// 窓の開き方・フォーカス・esc の扱いは AlertDialog が受け持つ。帳簿を変えないほう（閲覧のみで開く）を前に置く。esc で閉じたときは開かない。
// 窓の中のキーは、後ろの画面（command + Z など）へ伝えない。
import { useAppContext } from '../stores/appContext'
import AlertDialog from './AlertDialog.vue'

const { store } = useAppContext()
</script>

<template>
  <Teleport to="body">
    <AlertDialog @cancel="store.lockQuestion.value?.answer('cancel')" @keydown.stop>
      <template #title>ほかのパソコンで開いています</template>
      <template #body>両方のパソコンで入力すると、内容が食い違うことがあります。入力するときは、どちらか1台だけにしてください。</template>
      <template #actions>
        <button type="button" class="b" @click="store.lockQuestion.value?.answer('readOnly')">閲覧のみで開く</button>
        <button type="button" class="b primary" @click="store.lockQuestion.value?.answer('write')">このパソコンで入力する</button>
      </template>
    </AlertDialog>
  </Teleport>
</template>
