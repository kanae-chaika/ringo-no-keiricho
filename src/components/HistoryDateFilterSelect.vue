<script setup lang="ts">
// 訂正・削除の履歴の「操作した日」「取引の日付」の選択（要件定義.md 5.10、order「人が決めたこと」1）。
// 「すべて」「月ごと」「期間を指定」から選ぶ。月のときは左右のボタンで前の月・次の月へ移る（期間の選択 PeriodSelect と同じ動き）。
// 「月ごと」の始めの月は、この部品では決めない。chooseMonth を知らせて、画面が決める。
// 期間を指定のときは、ボタンの右に日付の欄を2つ「〜」でつないで出す。欄は年付きの形（2027/1/5）も読む。
// 選ぶものと月の年が PeriodSelect と違う（年度の翌年の月もある）ので、別の部品にしている。
import { computed } from 'vue'
import { historyDateFieldError } from '@core/ledger'
import type { HistoryDateChoice, HistoryYearMonth } from '@core/ledger'
import { useAppContext } from '../stores/appContext'
import DateInput from './DateInput.vue'
import DropdownMenu from './DropdownMenu.vue'
import { errorMessage } from './inputMessages'
import StepMark from './StepMark.vue'
import { useTypingField } from './typingField'

const props = defineProps<{
  // 「操作した日」か「取引の日付」
  label: string
  // 月ごとで移れる、初めの月と終わりの月
  first: HistoryYearMonth
  last: HistoryYearMonth
}>()

// 「月ごと」に移るときに知らせる。始めの月は画面が決めて、v-model に入れる（操作した日は、選んだ時点の今日の月）
const emit = defineEmits<{ chooseMonth: [] }>()

const choice = defineModel<HistoryDateChoice>({ required: true })

const { store } = useAppContext()

// 年度。年度と同じ年の月は年を付けずに出し、年の無い日付はこの年で読む
const fiscalYear = computed(() => {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value.year
})

const OPTIONS = [
  { type: 'all', name: 'すべて' },
  { type: 'month', name: '月ごと' },
  { type: 'range', name: '期間を指定' },
] as const

function monthName({ year, month }: HistoryYearMonth): string {
  return year === fiscalYear.value ? `${month}月` : `${year}年${month}月`
}

const toggleText = computed(() => {
  const current = choice.value
  switch (current.type) {
    case 'all':
      return `${props.label}：すべて`
    case 'month':
      return `${props.label}：${monthName(current)}`
    case 'range':
      return `${props.label}：期間を指定`
  }
})

// 一覧を閉じてから選ぶ。同じものを選び直したときは、今の月・欄の値のまま。ほかのものに移るときは、期間の欄の値を残さない
function choose(type: HistoryDateChoice['type'], close: () => void): void {
  close()
  if (choice.value.type === type) return
  typing.stopTyping()
  switch (type) {
    case 'all':
      choice.value = { type: 'all' }
      return
    case 'month':
      emit('chooseMonth')
      return
    case 'range':
      choice.value = { type: 'range', fromText: '', toText: '' }
      return
  }
}

const month = computed(() => (choice.value.type === 'month' ? { year: choice.value.year, month: choice.value.month } : null))

function monthIndex({ year, month }: HistoryYearMonth): number {
  return year * 12 + month - 1
}

// 初めの月の「前の月」と、終わりの月の「次の月」は押せない（disabled）
const canGoPrevious = computed(() => month.value !== null && monthIndex(month.value) > monthIndex(props.first))
const canGoNext = computed(() => month.value !== null && monthIndex(month.value) < monthIndex(props.last))

function moveMonth(step: number): void {
  if (month.value === null) return
  const index = monthIndex(month.value) + step
  choice.value = { type: 'month', year: Math.floor(index / 12), month: (index % 12) + 1 }
}

const fromText = computed({
  get: () => (choice.value.type === 'range' ? choice.value.fromText : ''),
  set: (text: string) => {
    if (choice.value.type === 'range') choice.value = { ...choice.value, fromText: text }
  },
})
const toText = computed({
  get: () => (choice.value.type === 'range' ? choice.value.toText : ''),
  set: (text: string) => {
    if (choice.value.type === 'range') choice.value = { ...choice.value, toText: text }
  },
})

type RangeField = 'from' | 'to'

// 欄の下に出す理由（存在しない日付だけ）。打っている途中の欄の理由は出さず、欄を離れたときに出す（Issue 旧#73 の2）
const typing = useTypingField<RangeField>()

function shownErrorOf(field: RangeField, text: string) {
  return typing.typingField.value === field ? null : historyDateFieldError(text, fiscalYear.value)
}

const fromError = computed(() => shownErrorOf('from', fromText.value))
const toError = computed(() => shownErrorOf('to', toText.value))
// 2つの欄が同じ理由になることがあるので、どちらの欄のものかを付ける
const alerts = computed(() =>
  [
    { field: 'from', error: fromError.value },
    { field: 'to', error: toError.value },
  ].flatMap(({ field, error }) => (error === null ? [] : [{ field, message: errorMessage(error) }])),
)
</script>

<template>
  <div role="group" :aria-label="label" class="history-date">
    <div class="controls">
      <button v-if="month !== null" type="button" class="b step" aria-label="前の月" :disabled="!canGoPrevious" @click="moveMonth(-1)"><StepMark direction="back" /></button>
      <DropdownMenu v-slot="{ close }" :toggle-text="toggleText">
        <button
          v-for="option in OPTIONS"
          :key="option.type"
          type="button"
          role="menuitemradio"
          class="option"
          :aria-checked="choice.type === option.type"
          @click="choose(option.type, close)"
        >
          {{ option.name }}
        </button>
      </DropdownMenu>
      <button v-if="month !== null" type="button" class="b step" aria-label="次の月" :disabled="!canGoNext" @click="moveMonth(1)"><StepMark direction="forward" /></button>
      <template v-if="choice.type === 'range'">
        <DateInput
          v-model="fromText"
          class="fi range-field"
          :aria-label="`${label}の始めの日`"
          :predicted="null"
          :previous-date="null"
          :has-error="fromError !== null"
          @input="typing.startTyping('from')"
          @blur="typing.leave"
        />
        <span>〜</span>
        <DateInput
          v-model="toText"
          class="fi range-field"
          :aria-label="`${label}の終わりの日`"
          :predicted="null"
          :previous-date="null"
          :has-error="toError !== null"
          @input="typing.startTyping('to')"
          @blur="typing.leave"
        />
      </template>
    </div>
    <div v-for="alert in alerts" :key="alert.field" role="alert" class="alert error-text">{{ alert.message }}</div>
  </div>
</template>

<style scoped>
.controls {
  display: flex;
  align-items: center;
  gap: 4px;
}
.step {
  padding: 0 10px;
}
/* 一覧を開くボタン（共通の部品 DropdownMenu の中）の文字を、折り返さない */
.controls :deep(.toggle) {
  white-space: nowrap;
}
.range-field {
  width: 104px;
  min-height: 34px;
}
/* 欄の下の理由（色と太さは、表の行の RowAlerts と同じ base.css の .error-text） */
.alert {
  margin-top: 4px;
}
</style>
