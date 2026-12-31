<script setup lang="ts">
// アプリの更新の窓（要件定義.md 3章「アプリの更新」）。確かめる・落とす・入れ替える・できなかった・最新のときを、1つの窓で出す。
// 出すかどうかは store（stores/appUpdate.ts）が決め、App が出している間だけこの部品を置く。
// 開いたときのフォーカスは、窓そのものに置く（入力の途中で開いても、打っていたキーで更新を始めないため）。
// 窓の中のキーは、後ろの画面（command + Z など）へ伝えない。
import { ref, watch } from 'vue'
import type { AppUpdate, UpdateDialogState } from '../stores/appUpdate'
import AlertDialog from './AlertDialog.vue'

const props = defineProps<{ update: AppUpdate; state: UpdateDialogState }>()

const emit = defineEmits<{ returnFocus: [] }>()

// 進むたびに、押したボタンが押せなくなったり消えたりしてフォーカスが外れ、後ろの画面へキーが届くので、窓そのものに置き直す
const dialog = ref<InstanceType<typeof AlertDialog> | null>(null)
watch(() => props.state.type, () => (dialog.value?.$el as HTMLElement | undefined)?.focus(), { flush: 'post' })

function titleOf(state: UpdateDialogState): string {
  switch (state.type) {
    case 'checking': return '新しいバージョンを確かめています'
    case 'latest': return '最新のバージョンです'
    case 'confirm':
    case 'downloading':
    case 'installing': return `新しいバージョン（${state.version}）に更新しますか？`
    case 'failed': return state.retry === 'check' ? '新しいバージョンを確かめられませんでした' : '更新できませんでした'
    case 'notRestarted': return '新しいバージョンに入れ替えました'
  }
}
</script>

<template>
  <Teleport to="body">
    <AlertDialog ref="dialog" is-focused-on-dialog :is-busy="state.type === 'installing'" @cancel="update.closeDialog()" @return-focus="emit('returnFocus')" @keydown.stop>
      <template #title>{{ titleOf(state) }}</template>
      <template #body>
        <div v-if="state.type === 'latest'">今のバージョンは {{ state.version }} です</div>
        <div v-else-if="state.type === 'confirm' || state.type === 'downloading' || state.type === 'installing'">
          帳簿を保存してから、アプリを入れ替えて開き直します
        </div>
        <template v-else-if="state.type === 'failed'">
          <div>{{ state.message }}</div>
          <div v-if="state.retry !== null">今のバージョンのまま使えます。</div>
        </template>
        <div v-else-if="state.type === 'notRestarted'">帳簿を閉じられなかったので、開き直していません。保存できたことを確かめてから、アプリを終了して、開き直してください。</div>
        <div role="status">
          <template v-if="state.type === 'downloading'">ダウンロードしています<template v-if="state.percent !== null">（{{ state.percent }}%）</template></template>
          <template v-else-if="state.type === 'installing'">保存して、入れ替えています</template>
        </div>
      </template>
      <template #actions>
        <template v-if="state.type === 'latest' || state.type === 'notRestarted' || (state.type === 'failed' && state.retry === null)">
          <button type="button" class="b" @click="update.closeDialog()">閉じる</button>
        </template>
        <template v-else>
          <button type="button" class="b" :disabled="state.type === 'installing'" @click="update.closeDialog()">やめる</button>
          <button v-if="state.type === 'failed'" type="button" class="b primary" @click="update.retry()">もう一度試す</button>
          <button v-else-if="state.type !== 'checking'" type="button" class="b primary" :disabled="state.type !== 'confirm'" @click="update.update()">更新</button>
        </template>
      </template>
    </AlertDialog>
  </Teleport>
</template>
