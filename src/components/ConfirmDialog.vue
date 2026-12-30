<script setup lang="ts">
// 削除・変更の前に出す、確認の窓。
// 削除（action が delete）: 訂正・削除の履歴に残る削除などの前に出す（要件定義.md 4章、Issue 旧#30、docs/design/InputStates.dc.html の16）。実行のボタンは赤い「削除」。
// 変更（action が change）: 入っている値を別の値に変える前に出す（要件定義.md 5.8。勘定科目・補助科目の名前と KANA）。実行のボタンは墨の「変更」。
// 出すかどうかは置く側が決め（削除は core の判定 isRecordedVoucherDeletion など）、出している間だけこの部品を置く。
// 開いたときのフォーカスは実行のボタンに置く（initialFocus が cancel のときは「やめる」。取り消せない削除で使う）。return で実行（「やめる」にフォーカスを移したときは「やめる」）、esc で「やめる」。
// 押し続けている return では決めない（窓を出した return のまま、実行まで進めないため）。窓の中のキーは、後ろの画面（command + Z・command + delete など）へ伝えない。
// 窓は body の直下に出す（後ろの表の要素の中に置かないため）。窓へフォーカスが移ったことを「入力を離れた」と受け取らないようにするのは、置く側が行う。
import { ref } from 'vue'
import AlertDialog from './AlertDialog.vue'
import { confirmDialogAnswer } from './confirmDialogKeys'

type ConfirmAction = 'delete' | 'change'

// 実行のボタンの言葉と見た目（base.css の .b.danger・.b.primary）
const CONFIRM_BUTTONS: Record<ConfirmAction, { label: string; className: string }> = {
  delete: { label: '削除', className: 'danger' },
  change: { label: '変更', className: 'primary' },
}

withDefaults(
  defineProps<{
    // 確かめる操作。実行のボタンの言葉と見た目が決まる
    action: ConfirmAction
    // 見出し（「この伝票を削除しますか？」「名前を変更しますか？」など）
    title: string
    // 説明。変更（元の値と新しい値）と、訂正・削除の履歴に残らない削除（バックアップの削除）では、置く側が渡す
    body?: string
    // 開いたときにフォーカスを置くボタン
    initialFocus?: 'confirm' | 'cancel'
  }>(),
  { body: '削除したことは、訂正・削除の履歴に残ります。', initialFocus: 'confirm' },
)

const emit = defineEmits<{ confirm: []; cancel: [] }>()

const cancelButton = ref<HTMLButtonElement | null>(null)

function onKeydown(event: KeyboardEvent): void {
  const answer = confirmDialogAnswer(event, cancelButton.value)
  if (answer === 'confirm') emit('confirm')
  else if (answer === 'cancel') emit('cancel')
}
</script>

<template>
  <Teleport to="body">
    <AlertDialog @cancel="emit('cancel')" @keydown="onKeydown">
      <template #title>{{ title }}</template>
      <template #body>{{ body }}</template>
      <template #actions>
        <button ref="cancelButton" type="button" class="b" @click="emit('cancel')">やめる</button>
        <button type="button" class="b" :class="CONFIRM_BUTTONS[action].className" :data-initial-focus="initialFocus === 'confirm' ? '' : undefined" @click="emit('confirm')">
          {{ CONFIRM_BUTTONS[action].label }}
        </button>
      </template>
    </AlertDialog>
  </Teleport>
</template>
