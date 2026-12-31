<script setup lang="ts">
// 保存の直前に、ほかのパソコンが先に保存していたと分かったときの窓（保存形式.md 7章）。保存されている内容を読み直すか、この内容で上書きするかを選ぶ。
// 出すかどうかは store が決め（store.isConflictNoticeShown）、App が出している間だけこの部品を置く。
// 帳簿を変えないほう（読み直す。自分の変更は、年度のフォルダの写しに残る）を前に置く。esc では窓だけを閉じ、次に保存するときにまた出す。
// 入力の途中（行を離れたときの自動の保存）でも出るので、開いたときはボタンにフォーカスを置かない（続けて打った return や space で決めないため）。
// 選んだ操作が終わるまで、窓は閉じず、ボタンも押せない。できなかったときは、窓に理由を出す。
// 窓の中のキーは、後ろの画面（command + Z など）へ伝えない。
import { computed, shallowRef } from 'vue'
import { useAppContext } from '../stores/appContext'
import AlertDialog from './AlertDialog.vue'

const { store, session } = useAppContext()
const emit = defineEmits<{ returnFocus: [] }>()

// 選んだ操作を待っている間か
const isBusy = shallowRef(false)
// 選んだ操作ができなかった理由（なければ null）
const actionFailure = shallowRef<string | null>(null)
// 読み直しは、窓を閉じて開き直すので、理由は store が持つ
const failure = computed(() => actionFailure.value ?? store.reloadFailure.value)

async function run(action: () => Promise<string | null>): Promise<void> {
  isBusy.value = true
  actionFailure.value = null
  try {
    actionFailure.value = await action()
  } finally {
    isBusy.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <AlertDialog :is-busy="isBusy" is-focused-on-dialog @cancel="store.dismissConflictNotice()" @return-focus="emit('returnFocus')" @keydown.stop>
      <template #title>ほかのパソコンの内容と食い違っています</template>
      <template #body>
        <div>この帳簿は、ほかのパソコンで先に保存されたので、保存していません。</div>
        <div>読み直すと、この変更は帳簿のフォルダの別のファイルに残ります。上書きすると、ほかのパソコンで保存された内容はバックアップに残ります。</div>
        <div v-if="failure !== null" class="error-text">{{ failure }}</div>
      </template>
      <template #actions>
        <button type="button" class="b" :disabled="isBusy" @click="run(session.resolveConflictByReload)">保存されている内容を読み直す</button>
        <button type="button" class="b primary" :disabled="isBusy" @click="run(store.resolveConflictByOverwrite)">この内容で上書きする</button>
      </template>
    </AlertDialog>
  </Teleport>
</template>
