<script setup lang="ts">
// 表の欄を押したときに、その場に出す入力欄。出た時点でフォーカスを受ける。
// return か、欄を離れると確定（commit）、esc でやめる（cancel）。日本語の変換を確定する return では確定しない。
// 別のウインドウやアプリへ移っただけでは確定しない（打ちかけの値を帳簿に入れないため）。
// 確定は、return か、欄を離れたかを付けて知らせる（置く側が、return のときだけフォーカスを元の欄へ戻せるように）。
// 枠の形と読み上げ名は、置く側が class と aria-label で渡す（この部品のいちばん外側が input なので、そのまま input に付く）。
import { onMounted, useTemplateRef } from 'vue'
import { isComposingKey } from './keyboard'

const text = defineModel<string>({ required: true })

export type CommitTrigger = 'enter' | 'blur'

const emit = defineEmits<{ commit: [trigger: CommitTrigger]; cancel: [] }>()

const input = useTemplateRef('input')

onMounted(() => {
  input.value?.focus()
  input.value?.select()
})

// ウインドウがフォーカスを失ったときも blur は届くが、戻ったときのために、この欄が activeElement のまま残る
function onBlur(): void {
  if (document.activeElement === input.value) return
  emit('commit', 'blur')
}

function onKeydown(event: KeyboardEvent): void {
  if (isComposingKey(event)) return
  if (event.key === 'Enter') {
    event.preventDefault()
    emit('commit', 'enter')
  } else if (event.key === 'Escape') {
    event.preventDefault()
    emit('cancel')
  }
}
</script>

<template>
  <input ref="input" v-model="text" autocomplete="off" @keydown="onKeydown" @blur="onBlur" />
</template>
