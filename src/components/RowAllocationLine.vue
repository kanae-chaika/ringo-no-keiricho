<script setup lang="ts">
// 入力している行の下に出す、個別の按分の割合の欄・内訳・案内（要件定義.md 5.1「個別の按分」・5.5、docs/design/InputStates.dc.html の9〜11）。
// 出納帳の行とカードの行で使う。行（class="r book-row"）の子として置き、行の幅いっぱいに出す。
// 割合の欄を開くか・按分できるか・内訳の中身は、行の側が決める。
import { useTemplateRef } from 'vue'
import { isBusinessPercentInputAllowed } from '@core/input'
import { vNumberInput } from './numberInput'

const props = defineProps<{
  // 割合の欄に入れた文字。欄を開いていなければ null
  percentInput: string | null
  hasError: boolean
  // 内訳（例: 通信費 8,500 と 事業主貸 1,500）
  breakdown: string[]
  // 欄の下の案内（赤くしない普通の文字）。無ければ null
  note: string | null
}>()

const emit = defineEmits<{
  'update:percentInput': [value: string]
  // 割合の欄に入った・割合の欄から出た
  enter: []
  leave: [event: FocusEvent]
}>()

const percentField = useTemplateRef<HTMLInputElement>('percentField')

// 割合の欄は、空欄と 0〜100 の整数だけを受け付ける（キー入力も貼り付けも）。入れてよくない文字列は、欄を前の値へ戻す。
// 日本語入力の変換中は、変換が終わった入力で調べる
function onInput(event: Event): void {
  const element = event.target as HTMLInputElement
  if (event instanceof InputEvent && event.isComposing) return
  if (isBusinessPercentInputAllowed(element.value)) {
    emit('update:percentInput', element.value)
    return
  }
  element.value = props.percentInput ?? ''
}

defineExpose({ focus: () => percentField.value?.focus() })
</script>

<template>
  <div v-if="percentInput !== null" class="percent-line" @focusin="emit('enter')" @focusout="(event: FocusEvent) => emit('leave', event)">
    <label class="percent-label">
      事業用
      <input
        ref="percentField"
        v-number-input
        class="cell-input percent-input"
        :class="{ 'has-error': hasError }"
        :value="percentInput"
        aria-label="事業用の割合"
        autocomplete="off"
        inputmode="numeric"
        @input="onInput"
      />
      %
    </label>
    <span v-for="item in breakdown" :key="item" class="breakdown">{{ item }}</span>
  </div>
  <div v-if="note !== null" role="status" class="note">
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" class="note-icon">
      <circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" stroke-width="1.3" />
      <path d="M7 6.2v3.6M7 4v.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
    </svg>
    <span>{{ note }}</span>
  </div>
</template>

<style scoped>
/* 行の下の、割合の欄と内訳（行の幅いっぱいに、右に寄せて出す。docs/design/InputStates.dc.html の9） */
.percent-line {
  grid-column: 1 / -1;
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  align-items: center;
  gap: 4px 10px;
  padding: 0 8px 8px;
  font-size: 12px;
  color: var(--gray-heading);
}
.percent-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.percent-input {
  width: 44px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.breakdown {
  font-variant-numeric: tabular-nums;
}
/* 案内は、赤くしない普通の文字で、アイコンを付けて出す（docs/design/InputStates.dc.html の10・11） */
.note {
  grid-column: 1 / -1;
  display: flex;
  gap: 6px;
  padding: 0 8px 6px;
  color: var(--gray-text);
}
.note-icon {
  flex: none;
  position: relative;
  top: 2px;
}
</style>
