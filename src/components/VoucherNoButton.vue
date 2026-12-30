<script setup lang="ts">
// 伝票のまとまり（VoucherGroup）の番号の欄に置く「N番の伝票を開く」の操作。見える文字は番号のまま。
const props = defineProps<{ no: number }>()

const emit = defineEmits<{ open: [event?: MouseEvent] }>()
</script>

<template>
  <span role="button" tabindex="0" :aria-label="`${props.no}番の伝票を開く`" @click.stop="emit('open', $event)" @keydown.enter.space.prevent="emit('open')">{{ props.no }}</span>
</template>
