<script setup lang="ts">
// 新しい帳簿を作る窓（要件定義.md の画面の表の「はじめの画面」、docs/design/Start.dc.html）。
// 「新しい帳簿を作る」と「ほかのソフトの帳簿を取り込む」の両方で使う。取り込みは開いている帳簿に入れるので、先に入れ先の帳簿を作る。
// 置く側が出している間だけ、この部品を置く。作れたら、session が帳簿の画面へ移る。
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import { toHalfWidth } from '@core/input'
import type { Filing } from '@core/model'
import { useAppContext } from '../stores/appContext'
import { describeOpenFailure } from '../stores/errorText'
import { isLedgerYear, type RecentBookEntry } from '../stores/ledger'
import AlertDialog from './AlertDialog.vue'
import { NAME_MISSING_MESSAGE } from './inputMessages'
import { vNumberInput } from './numberInput'
import { useTypingField } from './typingField'

const props = defineProps<{
  // ほかのソフトの帳簿を取り込むために作るか（作ったあとに、データの取り込みを出す）
  isForImport: boolean
  recentBooks: readonly RecentBookEntry[]
}>()

// submit: 作り始めた（置く側が、前の失敗の理由を消す）。close: 窓を閉じる
const emit = defineEmits<{ submit: []; close: [] }>()

const { session } = useAppContext()

const formId = useId()
const newName = ref('')
const newFiling = ref<Filing>('blue')
const newYear = ref(session.today().slice(0, 4))
// 欄の文字は、打っている間は全角のことがある（v-number-input）
const newYearText = computed(() => toHalfWidth(newYear.value, /[０-９]/g).trim())
const createError = ref<string | null>(null)
// 作っている間（保存する場所を選ぶ窓を出している間も）は、esc で閉じず、続けて押しても2つ作らない
const isCreating = ref(false)

// 年度は4桁の数字だけを受け付ける（「0026」のように、数にすると4桁にならないものは断る）
const canCreate = computed(() => {
  const text = newYearText.value
  return /^\d{4}$/.test(text) && isLedgerYear(Number(text))
})

const isYearBlank = computed(() => newYearText.value === '')
// 事業所の名前が空か（足りない欄）。保存の処理（createLedger）と同じ見方
const trimmedName = computed(() => newName.value.trim())
const isNameBlank = computed(() => trimmedName.value === '')

// 年度と名前の理由を出すとき（要件定義.md 3章）。「作る」は、間違い・足りない欄があっても押せる。
// 理由の文は、「作る」を押したときに出す。4桁の数字でない年度（間違い）は、欄を離れたときに赤い枠だけを出す
type CreateField = 'name' | 'year'
const typing = useTypingField<CreateField>(() => [...(isNameBlank.value ? (['name'] as const) : []), ...(canCreate.value ? [] : (['year'] as const))])
const isYearFrameShown = computed(() => typing.isFrameShown('year', isYearBlank.value))
const isYearReasonShown = computed(() => typing.isReasonShown('year'))
const isNameReasonShown = computed(() => typing.isReasonShown('name'))

// 「作る」を押したときの入力検証と分け、注意は名前欄を離れたときに出す
const nameTyping = useTypingField<'name'>()
const duplicateNameNotice = computed(() => {
  if (nameTyping.typingField.value !== null || isNameBlank.value) return null
  const name = trimmedName.value
  const matchingYears = new Set<number>()
  for (const book of props.recentBooks) {
    // 許可が無いなどで開けない帳簿も数える。除くのは、元の場所に見つからない帳簿だけ
    const isMissing = !book.isAvailable && book.failure === undefined
    if (!isMissing && book.officeName.trim() === name) matchingYears.add(book.year)
  }
  if (matchingYears.size === 0) return null
  const years = [...matchingYears].sort((a, b) => a - b).map((year) => `${year}年`).join('・')
  return `「${name}」の帳簿（${years}）がすでにあります。続きの年度を作るときは、その帳簿の「年度（繰越・確定）」から作ってください。`
})
const nameNoticeId = `${formId}-name-notice`
const nameInput = ref<HTMLInputElement | null>(null)
const nameDescriptionId = computed(() => {
  if (isNameReasonShown.value) return `${formId}-name-alert`
  if (duplicateNameNotice.value !== null) return nameNoticeId
  return undefined
})

// 履歴を消して読んでいる注意がなくなるときは、注意を取り除く前に名前欄へ戻す
watch(duplicateNameNotice, (notice) => {
  if (notice !== null || isCreating.value) return
  const focused = document.activeElement
  if (focused?.id === nameNoticeId && focused.closest('dialog[open]')) nameInput.value?.focus()
})

function startTypingName(): void {
  typing.startTyping('name')
  nameTyping.startTyping('name')
}

// 名前を打っている途中に窓の中を押したときは、離して click が届くまで注意を出さない。
// 欄を離れた時点で出すと、押している途中にボタンが動き、click が起きないおそれがある
let isPressing = false
let releaseTimer: number | undefined

function holdNotice(event: MouseEvent): void {
  // 右クリック（control を押したクリックも）は、click が起きないので待たない
  if (event.button !== 0 || event.ctrlKey) return
  // 打っていなければ待たない（出ている注意を、押したときに消さない）
  if (nameTyping.typingField.value === null || event.target === nameInput.value) return
  window.clearTimeout(releaseTimer)
  isPressing = true
  window.addEventListener('mouseup', releaseNotice, { once: true })
}

function releaseNotice(): void {
  // click は mouseup のすぐあとに届くので、そのあとに片付ける
  releaseTimer = window.setTimeout(() => {
    isPressing = false
    if (document.activeElement !== nameInput.value) nameTyping.stopTyping()
  }, 0)
}

onBeforeUnmount(() => {
  window.removeEventListener('mouseup', releaseNotice)
  window.clearTimeout(releaseTimer)
})

function leaveName(event: FocusEvent): void {
  typing.leave(event)
  if (!isPressing) nameTyping.leave(event)
}

async function create(): Promise<void> {
  if (isCreating.value) return
  typing.trySubmit()
  createError.value = null
  // 間違い・足りない欄があるときは、作らずに、欄の理由だけを出す
  if (!canCreate.value || isNameBlank.value) return
  emit('submit')
  const focused = document.activeElement
  isCreating.value = true
  try {
    const input = { name: newName.value, filing: newFiling.value, year: Number(newYearText.value) }
    const result = await session.createAndOpen(input, props.isForImport ? 'import' : undefined)
    if (result.ok) {
      // 作れたが開けなかったときは、はじめの画面に出る理由が見えるように閉じる
      emit('close')
      return
    }
    // 保存の窓で選ばなかったときは、理由を出さない
    if (!result.cancelled) createError.value = result.message
  } catch (error) {
    createError.value = describeOpenFailure(error)
  } finally {
    isCreating.value = false
  }
  // 作れなかったときは、押したときの場所から続けられるようにする（ボタンがまた押せるようになってから戻す）
  await nextTick()
  if (focused instanceof HTMLElement && focused.isConnected) focused.focus()
}
</script>

<!-- 申告の種類は fieldset にしない。Mac のアプリ（WebKit）で、開いた直後だけ高さが余り、打ち始めると窓が動くため -->
<template>
  <AlertDialog is-form :is-busy="isCreating" @cancel="emit('close')" @mousedown="holdNotice">
    <template #title>{{ isForImport ? 'ほかのソフトの帳簿を取り込む' : '新しい帳簿を作る' }}</template>
    <template #body>
      <div v-if="isForImport" class="lead">
        <div>はじめに、取り込み先の帳簿を作ります。</div>
        <div>作ると、ファイルを選ぶ画面に進みます。</div>
      </div>
      <form :id="formId" class="create" @submit.prevent="create">
        <div class="field name-field">
          <label :for="`${formId}-name`">事業所の名前</label>
          <input
            ref="nameInput"
            :id="`${formId}-name`"
            v-model="newName"
            type="text"
            class="fi"
            data-initial-focus
            :class="{ 'has-error': isNameReasonShown }"
            :aria-invalid="isNameReasonShown ? 'true' : undefined"
            :aria-describedby="nameDescriptionId"
            @input="startTypingName"
            @blur="leaveName"
          />
          <div v-if="duplicateNameNotice !== null" :id="nameNoticeId" class="yellow-notice" tabindex="-1" data-dialog-scroll>
            {{ duplicateNameNotice }}
          </div>
          <p v-if="isNameReasonShown" :id="`${formId}-name-alert`" role="alert" class="create-error error-text">{{ NAME_MISSING_MESSAGE }}</p>
        </div>
        <div class="field" role="radiogroup" :aria-labelledby="`${formId}-filing-label`">
          <span :id="`${formId}-filing-label`">申告の種類</span>
          <div class="filing-choices">
            <label><input v-model="newFiling" type="radio" :name="`${formId}-filing`" value="blue" />青色申告</label>
            <label><input v-model="newFiling" type="radio" :name="`${formId}-filing`" value="white" />白色申告</label>
          </div>
        </div>
        <div class="field">
          <label :for="`${formId}-year`">年度</label>
          <input
            :id="`${formId}-year`"
            v-model="newYear"
            v-number-input
            type="text"
            inputmode="numeric"
            class="fi year"
            :class="{ 'has-error': isYearFrameShown }"
            :aria-invalid="isYearFrameShown ? 'true' : undefined"
            :aria-describedby="isYearReasonShown ? `${formId}-year-alert` : undefined"
            @input="typing.startTyping('year')"
            @blur="typing.leave"
          />
        </div>
        <p v-if="isYearReasonShown" :id="`${formId}-year-alert`" role="alert" class="create-error error-text">年度は4桁の数字で入れてください</p>
        <p v-if="createError !== null" role="alert" class="create-error error-text">{{ createError }}</p>
      </form>
    </template>
    <template #actions>
      <button type="button" class="b" :disabled="isCreating" @click="emit('close')">やめる</button>
      <button type="submit" :form="formId" class="b primary" :disabled="isCreating">{{ isForImport ? '作って進む' : '作る' }}</button>
    </template>
  </AlertDialog>
</template>

<style scoped>
.lead {
  margin-bottom: 12px;
}
.create {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.yellow-notice {
  /* 高さは、3行分と上下の余白・枠。超える分は、中でスクロールする */
  box-sizing: border-box;
  height: calc(3lh + 18px);
  overflow: auto;
  overflow-wrap: anywhere;
}
.filing-choices {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}
.filing-choices label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.year {
  width: 6em;
}
.create-error {
  margin: 0;
}
</style>
