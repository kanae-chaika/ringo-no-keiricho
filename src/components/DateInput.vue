<script setup lang="ts">
// 日付の欄（要件定義.md 4章「キーの動き」）。出納帳・カード・振替伝票・訂正と削除の履歴の期間・資産管理台帳の取得日で共通に使う。
// T で今日の日付、+ で1日後、- で1日前（core/input の applyDateKey）。キーの文字は欄に入れない。
// 欄を離れると、区切りのない形（323）も 3/23 の形にそろえる。
// 空のまま tab を押すと、入る予定の値（前の行の日付）を入れる。次の欄へ移すのは呼び出し側（行）が受け持つ。
import { computed, onBeforeUnmount, ref } from 'vue'
import { applyDateKey, parseDateInput, toDateInput } from '@core/input'
import type { DateKey } from '@core/input'
import { useAppContext } from '../stores/appContext'
import { isComposingKey } from './keyboard'
import { vNumberInput } from './numberInput'
import { useSelectOnPress } from './selectOnPress'

const props = defineProps<{
  // 空のまま tab を押したときに入る日付（保存形式）。薄い文字で見せる。無ければ null
  predicted: string | null
  // 前の行の日付（保存形式）。欄が空のときの +・- の基準。無ければ null
  previousDate: string | null
  hasError: boolean
  // 欄の読み上げ名。渡さなければ「日付」（カードの画面は「利用日」「引き落とし日」）
  label?: string
}>()

const text = defineModel<string>({ required: true })
// 空のまま tab を押して、入る予定の値を入れた
const emit = defineEmits<{ fillPredicted: [] }>()

const { store, session } = useAppContext()
const input = ref<HTMLInputElement | null>(null)
const { onMousedown, onClick, focusAndSelect } = useSelectOnPress(input)

const year = computed(() => {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value.year
})

function dateKeyOf(event: KeyboardEvent): DateKey | null {
  if (event.metaKey || event.ctrlKey || event.altKey) return null
  if (event.key === 't' || event.key === 'T') return 'T'
  if (event.key === '+' || event.key === '-') return event.key
  return null
}

// 日本語入力がオンのときに、日付のキーを押すと入る文字。- のキーは長音「ー」になる
const COMPOSED_DATE_KEYS: Record<string, DateKey> = { t: 'T', T: 'T', 'ｔ': 'T', 'Ｔ': 'T', '+': '+', '＋': '+', '-': '-', '－': '-', 'ー': '-' }

function applyKey(key: DateKey, fieldInput: string): string {
  const result = applyDateKey(key, { year: year.value, today: session.today(), fieldInput, previousRowDate: props.previousDate })
  return result.hasDate ? toDateInput(result.date) : fieldInput
}

// 文字が入る前の欄の値
let textBeforeInput = ''

function onBeforeInput(): void {
  textBeforeInput = text.value
}

// 日付のキーを押す前の欄の値。data は、日本語入力が入れた文字。
// 「1/5-」と続けて打つと全体が変換中になり、data は「１／５ー」になる。このときは、欄の値から最後の1文字を除く。
function textBeforeKey(data: string): string {
  if (data.length === 1) return textBeforeInput
  const typed = input.value?.value ?? ''
  const end = typed.lastIndexOf(data) + data.length
  return typed.slice(0, end - 1) + typed.slice(end)
}

// 日本語入力がオンだと、日付のキーの文字は日本語入力が欄に入れ、keydown では止められない。
// 入れ方は、変換中の文字（T など）と、変換を通さずそのまま（数字の後ろの - など）の2とおりある。
// どちらも、その文字の代わりに日付を入れる（変換を終わらせるのは v-number-input）。日付のキーでなければ null
function convertDateKey(event: InputEvent): string | null {
  if (event.data === null || event.inputType === 'insertFromPaste' || event.inputType === 'insertFromDrop') return null
  const key = COMPOSED_DATE_KEYS[event.data.slice(-1)]
  return key === undefined ? null : applyKey(key, textBeforeKey(event.data))
}

function onKeydown(event: KeyboardEvent): void {
  // 日本語の変換中のキー（変換の確定の return など）は扱わない
  if (isComposingKey(event)) return
  const key = dateKeyOf(event)
  if (key !== null) {
    event.preventDefault()
    text.value = applyKey(key, text.value)
    return
  }
  if (event.key === 'Tab' && !event.shiftKey && text.value.trim() === '' && props.predicted !== null) {
    text.value = toDateInput(props.predicted)
    emit('fillPredicted')
  }
}

// 欄が消えるときに届く blur では、値を変えない（次に入力する行の値を書き換えないため）
let isUnmounting = false
onBeforeUnmount(() => {
  isUnmounting = true
})

// 読める日付なら 3/23 の形にそろえる。読めない日付と、年付きの形（履歴の期間）は、打ったまま残す
function onBlur(): void {
  if (isUnmounting) return
  const result = parseDateInput(text.value, year.value)
  if (!result.isValid) return
  const formatted = toDateInput(result.date)
  if (formatted !== text.value) text.value = formatted
}

defineExpose({ focus: focusAndSelect })
</script>

<template>
  <input
    ref="input"
    v-model="text"
    v-number-input="convertDateKey"
    class="cell-input predicted-value"
    :class="{ 'has-error': hasError }"
    :aria-label="label ?? '日付'"
    autocomplete="off"
    :placeholder="predicted === null ? '' : toDateInput(predicted)"
    @keydown="onKeydown"
    @beforeinput="onBeforeInput"
    @blur="onBlur"
    @mousedown="onMousedown"
    @click="onClick"
  />
</template>
