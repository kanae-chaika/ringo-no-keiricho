<script setup lang="ts">
// 帳簿を作ったあとと、データを取り込んだあとに、事務手続の書類が無いことを知らせる窓（要件定義.md 5.11、docs/design/InputStates.dc.html の16）。
// 出すかどうかはセッションが決め（session.procedureNotice）、App が出している間だけこの部品を置く。
// 窓の開き方・フォーカス・esc の扱いは AlertDialog が受け持つ。esc で閉じたときも、「あとで作る」と同じにする。
// 開く前の要素が無くなっていたとき（はじめの画面の「作る」から開いたとき）は、戻す先を App に任せる（returnFocus）。
// 窓の中のキーは、後ろの画面（command + Z など）へ伝えない。
import { useAppContext } from '../stores/appContext'
import type { ProcedureNotice } from '../stores/appSession'
import AlertDialog from './AlertDialog.vue'
import ProcedureGuide from './ProcedureGuide.vue'

defineProps<{ notice: ProcedureNotice }>()

const { session } = useAppContext()
const emit = defineEmits<{ returnFocus: [] }>()
</script>

<template>
  <AlertDialog @cancel="session.closeProcedureNotice()" @return-focus="emit('returnFocus')" @keydown.stop>
    <template #title>{{ notice.year }}年の帳簿{{ notice.cause === 'imported' ? 'に取り込みました' : 'を作りました' }}</template>
    <template #body>
      <div class="short">事務手続の書類がまだありません。</div>
      <div>青色申告特別控除の最高額（75万円）を受けるために必要な書類です。</div>
      <ProcedureGuide lead="詳細は" />
    </template>
    <template #actions>
      <button type="button" class="b" @click="session.closeProcedureNotice()">あとで作る</button>
      <button type="button" class="b primary" @click="session.openProceduresFromNotice()">書類を作る</button>
    </template>
  </AlertDialog>
</template>

<style scoped>
/* 案内の1行目（短い文） */
.short {
  font-weight: 700;
}
</style>
