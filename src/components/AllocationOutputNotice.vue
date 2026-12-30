<script setup lang="ts">
// 印刷・PDF保存・CSV の書き出しの前の知らせの窓（要件定義.md 5.5、docs/design/InputStates.dc.html の12）。文も背景も赤にする。
// 見本のとおり見出しは置かず、知らせの文を窓の読み上げ名にする。
// ボタンは見本の順に「やめる」（初めのフォーカス。esc も同じ）「このまま出力」「確定へ進む」（主のボタン）。窓の開き方・フォーカス・esc は AlertDialog が受け持つ。
// 窓の中のキーは、後ろの画面（command + Z など）へ伝えない。
import AlertDialog from './AlertDialog.vue'
import type { AllocationOutputGuard } from './allocationOutput'

defineProps<{ guard: AllocationOutputGuard }>()
</script>

<template>
  <!-- 窓は、中身の幅（.mw）の外に置く（表の外の要素を表の幅にそろえる決まりが、窓に掛からないようにする） -->
  <Teleport to="body">
    <AlertDialog v-if="guard.message.value !== null" class="alert-red" @cancel="guard.cancel()" @keydown.stop>
      <template #body>
        <span class="message">{{ guard.message.value }}</span>
      </template>
      <template #actions>
        <button type="button" class="b" data-initial-focus @click="guard.cancel()">やめる</button>
        <button type="button" class="b" @click="guard.continueOutput()">このまま出力</button>
        <button v-if="guard.canManageBook" type="button" class="b primary" @click="guard.goClose()">確定へ進む</button>
      </template>
    </AlertDialog>
  </Teleport>
</template>

<style scoped>
/* 文も背景も赤にする（AlertDialog の外枠の色を、この窓だけ赤に替える。docs/design/InputStates.dc.html の12） */
.alert-red.notice {
  background: var(--red-pale);
  color: var(--red-text);
  border: 1px solid var(--red-mid);
}
.message {
  font-weight: 500;
}
</style>
