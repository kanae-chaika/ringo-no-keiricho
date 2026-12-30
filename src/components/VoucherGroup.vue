<script setup lang="ts">
// 帳簿の表の、伝票のまとまり（仕訳日記帳・総勘定元帳・補助元帳）。クリックか return で、その伝票を入力した画面へ移る。
// まとまりの行は既定のスロットに置く。スロットには、開く操作（open）を渡す。
import type { VoucherKind } from '@core/model'
import { useAppContext } from '../stores/appContext'
import { isTextSelectionClick } from './rowClick'

const props = defineProps<{ voucherId: string; kind: VoucherKind }>()

const { session } = useAppContext()

function open(event?: MouseEvent): void {
  if (event !== undefined && isTextSelectionClick(event)) return
  session.showVoucher({ voucherId: props.voucherId, kind: props.kind })
}

// return は伝票のまとまりそのものにフォーカスがあるときだけ（番号の欄の return は番号の欄で受け、「訂正済」の return はその印の操作だけにする）
function onEnter(event: KeyboardEvent): void {
  if (event.target !== event.currentTarget) return
  open()
}
</script>

<template>
  <!-- Tab で止まるのは、伝票の番号の欄（「N番の伝票を開く」）だけ -->
  <div tabindex="-1" class="voucher open-row" @click="open" @keydown.enter="onEnter">
    <slot :open="open" />
  </div>
</template>
