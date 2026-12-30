<script setup lang="ts" generic="K extends string">
// 補助科目の無い行（と、補助科目に分けていない開始残高）を、どの補助科目に入れるかを聞く窓（要件定義.md 5.1「補助科目の無い行」）。
// 勘定科目に初めて補助科目を足すとき（勘定科目・補助科目の画面、出納帳・振替伝票・カードの補助科目の欄）と、出納帳の知らせの「補助科目に入れる」で出す。
// 出すかどうかは置く側が決め（core の subAccountPlacementQuestion・listSubAccountRowNotices）、出している間だけこの部品を置く。
// 窓の開き方・フォーカス・tab は AlertDialog が受け持つ。開いたときのフォーカスは「やめる」。esc で「やめる」。
// 窓の中のキーは、後ろの画面（補助科目を足す欄の return・command + Z など）へ伝えない。押し続けている return では決めない。
// 窓は置いた場所に出す（補助科目を足す欄の小窓の中に置いたとき、フォーカスが小窓の外へ出たと受け取らせないため）。
import type { SubAccountPlacementQuestion } from '@core/ledger'
import AlertDialog from './AlertDialog.vue'
import { formatAmount } from './format'
import { isComposingKey } from './keyboard'
import type { SubAccountPlacementChoice } from './subAccountPlacementChoices'

defineProps<{
  accountName: string
  question: SubAccountPlacementQuestion
  // 「やめる」の後ろに、この順で並べる
  choices: readonly (SubAccountPlacementChoice & { key: K })[]
}>()

const emit = defineEmits<{ choose: [key: K]; cancel: [] }>()

function onKeydown(event: KeyboardEvent): void {
  event.stopPropagation()
  if (isComposingKey(event)) return
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('cancel')
    return
  }
  if (event.key === 'Enter' && event.repeat) event.preventDefault()
}
</script>

<template>
  <AlertDialog @cancel="emit('cancel')" @keydown="onKeydown">
    <template #title>{{ accountName }}の、前からある行をどこに入れますか？</template>
    <template #body>
      <template v-if="question.rowCount > 0">補助科目の無い行が{{ question.rowCount }}件あります。</template>
      <template v-else>開始残高が{{ formatAmount(question.opening) }}円あります。</template>
    </template>
    <template #actions>
      <button type="button" class="b" data-initial-focus @click="emit('cancel')">やめる</button>
      <button v-for="choice in choices" :key="choice.key" type="button" class="b" :class="{ primary: choice.isPrimary }" @click="emit('choose', choice.key)">{{ choice.name }}に入れる</button>
    </template>
  </AlertDialog>
</template>
