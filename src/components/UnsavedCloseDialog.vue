<script setup lang="ts">
// 保存できない変更が残ったままウインドウを閉じようとしたときに出す、確認の窓（要件定義.md の「自動で保存する」、Issue 旧#41）。
// 出すかどうかは store が決め（store.closeQuestion）、App が出している間だけこの部品を置く。
// 消える変更の中身（どの伝票の、どの変更か）を並べ、その下に保存できなかった理由を出す。多いときは一覧の中だけをスクロールする。
// 開いたときのフォーカスは「やめる」に置く（return で変更が消えないようにする）。esc も「やめる」。
// 窓の中のキーは、後ろの画面（command + Z など）へ伝えない。
import type { UnsavedChange } from '@core/ledger'
import type { SaveError } from '../stores/ledger'
import AlertDialog from './AlertDialog.vue'
import { formatAmount, formatMonthSlashDay } from './format'

defineProps<{ error: SaveError; changes: UnsavedChange[] }>()

const ACTION_TEXT: Record<UnsavedChange['action'], string> = { add: '追加', edit: '修正', delete: '削除' }

const emit = defineEmits<{ closeWithoutSaving: []; cancel: [] }>()
</script>

<template>
  <Teleport to="body">
    <AlertDialog @cancel="emit('cancel')" @keydown.stop>
      <template #title>保存できていない変更が{{ changes.length }}件あります</template>
      <template #body>
        <div>保存せずに閉じると、この変更は消えます。</div>
        <ul class="changes">
          <li v-for="(change, index) in changes" :key="index" class="change">
            <span class="action">{{ ACTION_TEXT[change.action] }}</span>
            <div class="what">
              <div>
                {{ change.target }}<template v-if="change.date !== null">　{{ formatMonthSlashDay(change.date) }}</template
                ><template v-if="change.title !== ''">　{{ change.title }}</template>
              </div>
              <div v-if="change.detail !== ''">{{ change.detail }}</div>
            </div>
            <span v-if="change.amount !== null" class="amount">{{ formatAmount(change.amount) }}</span>
          </li>
        </ul>
        <div class="reason">
          <div>保存できなかった理由</div>
          <div>{{ error.message }}</div>
          <div>保存先: <span class="path">{{ error.path }}</span></div>
        </div>
      </template>
      <template #actions>
        <button type="button" class="b" @click="emit('cancel')">やめる</button>
        <button type="button" class="b danger" @click="emit('closeWithoutSaving')">保存せずに閉じる</button>
      </template>
    </AlertDialog>
  </Teleport>
</template>

<style scoped>
.changes {
  list-style: none;
  margin: 10px 0 0;
  padding: 0;
  max-height: 230px;
  overflow-y: auto;
  border: 1px solid var(--gray-divider);
  border-radius: 8px;
}
.change {
  display: flex;
  gap: 10px;
  padding: 7px 12px;
}
.change + .change {
  border-top: 1px solid var(--gray-divider);
}
.action {
  flex: none;
  font-weight: 700;
}
.what {
  flex: 1 1 0;
  min-width: 0;
  overflow-wrap: anywhere;
}
.amount {
  flex: none;
  font-variant-numeric: tabular-nums;
}
/* 保存できなかったファイルと理由（はじめの画面の「保存できませんでした」と同じ見た目） */
.reason {
  margin-top: 10px;
  background: var(--red-pale);
  border-radius: 8px;
  padding: 8px 12px;
  color: var(--red-text);
  font-weight: 500;
  overflow-wrap: anywhere;
}
.path {
  font-family: ui-monospace, Menlo, monospace;
}
</style>
