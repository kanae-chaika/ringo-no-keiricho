<script setup lang="ts">
// 金額の欄（要件定義.md 4章「キーの動き」、docs/design/InputStates.dc.html の 4）。出納帳・カード・振替伝票で共通に使う。
// tab で止まらない側の欄は、空なら「—」を出す。押すと入力できる。
import { computed, nextTick, ref } from 'vue'
import { vNumberInput } from './numberInput'
import { useSelectOnPress } from './selectOnPress'

const props = defineProps<{
  // 欄の名前（「収入」など）
  label: string
  // tab で止まる欄か
  isStop: boolean
  hasError: boolean
}>()

const text = defineModel<string>({ required: true })

const input = ref<HTMLInputElement | null>(null)
const { onMousedown, onClick, focusAndSelect } = useSelectOnPress(input)
// 止まらない側の欄を押して、入力できるようにしたか
const isOpened = ref(false)

const isSkipped = computed(() => !props.isStop && text.value === '' && !isOpened.value)

async function focus(): Promise<void> {
  isOpened.value = true
  await nextTick()
  focusAndSelect()
}

// 中身のある止まらない側の欄へ直に入ったとき（欄を押す、tab）も、入力できるようにした欄として扱う。
// こうしないと、入っている間に空にした欄が「—」に替わり、続けて打った数字が入らない
function onFocus(): void {
  isOpened.value = true
}

// 止まらない側の欄を空のまま離れたら、「—」に戻す
function onBlur(): void {
  if (text.value === '') isOpened.value = false
}

defineExpose({ focus })
</script>

<template>
  <button v-if="isSkipped" type="button" class="skipped" tabindex="-1" :aria-label="`${label}を入れる`" @click="focus">—</button>
  <input
    v-else
    ref="input"
    v-model="text"
    v-number-input
    class="cell-input amount"
    :class="{ 'has-error': hasError }"
    :aria-label="label"
    autocomplete="off"
    inputmode="numeric"
    @focus="onFocus"
    @mousedown="onMousedown"
    @click="onClick"
    @blur="onBlur"
  />
</template>

<style scoped>
.skipped {
  display: block;
  width: 100%;
  border: none;
  background: none;
  padding: 3px 8px;
  font: inherit;
  text-align: right;
  color: var(--gray-skipped);
  cursor: text;
}
.amount {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
</style>
