<script setup lang="ts">
// 事務手続の書類（要件定義.md 5.11、保存形式.md 3.6、docs/design/Jimu.dc.html）。
// 左に入れる内容と過去の書類の一覧、右（狭いときは下）に書類の見本を出す。見本は、打つとその場で変わる。
// 書類を保存すると、左は文字だけになる。入力欄が出るのは、書類がまだ無いときと、「修正」「次の書類を作る」を押したとき。
// 打ちかけの値（draft）は画面が持ち、「保存」を押すまでファイルに書かない。保存は store の saveProcedure に任せる。
// 確定済みの年度と、前の書類を選んでいるときは見るだけ（修正できるのは最後の書類だけ）。
// 閲覧のみで開いた帳簿（ほかのパソコンで開いている帳簿）も、確定済みの年度と同じく見るだけにする。
// 「PDF保存」「印刷」は、どちらも印刷の画面（PrintPage）を開く。保存するまでは押せない（要件定義.md 5.11）。
// ほかの画面か印刷の画面へ移ると、この画面は無くなるので、打ちかけの値と、開いている入力欄の種類は session に預け、戻ったときに取り出す。
// 帳簿を開き直したとき・別の帳簿に切り替えたときは、打ちかけの値と選んでいた書類を捨てる。
import { usePaneKeydown } from '../components/paneKeys'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'
import {
  FREE_DEADLINE,
  INITIAL_PROCEDURE_INPUT,
  PROCEDURE_DEADLINE_CHOICES,
  applyProcedureChange,
  buildProcedureDocument,
  canSaveProcedure,
  findProcedureDateProblem,
  firstProcedureFrom,
  formatProcedureDate,
  hasProcedureChanges,
  isBeforeProcedureStart,
  isProcedureLate,
} from '@core/ledger'
import type { ProcedureSaveMode } from '@core/ledger'
import type { Procedure } from '@core/model'
import {
  PROCEDURE_DEADLINE_MISSING_MESSAGE,
  PROCEDURE_FROM_MISSING_MESSAGE,
  PROCEDURE_LOCATION_MISSING_MESSAGE,
  PROCEDURE_OPERATOR_MISSING_MESSAGE,
} from '../components/inputMessages'
import { isComposingKey, undoRedoKey } from '../components/keyboard'
import { useTypingField } from '../components/typingField'
import ProcedureGuide from '../components/ProcedureGuide.vue'
import { useAppContext } from '../stores/appContext'
import type { ProcedureDraft, ProcedureForm } from '../stores/appSession'

const { store, session } = useAppContext()

const ids = {
  from: useId(),
  fromReason: useId(),
  operator: useId(),
  operatorReason: useId(),
  deadline: useId(),
  deadlineReason: useId(),
  location: useId(),
  locationReason: useId(),
  other: useId(),
  past: useId(),
}

const office = computed(() => {
  if (store.office.value === null) throw new Error('帳簿を開いていない')
  return store.office.value
})

const year = computed(() => {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
})

const procedures = computed(() => office.value.procedures)
// 保存してある最後の書類（修正できるのはこれだけ）。まだ保存していなければ null
const saved = computed<Procedure | null>(() => procedures.value.at(-1) ?? null)
// 帳簿を変えられない間か（確定済みの年度と、閲覧のみで開いた帳簿）
const isLedgerLocked = computed(() => !store.canEditLedger.value)

// 戻ってきたときは、離れるときに預けた打ちかけの値と、開いていた入力欄から始める。
// 離れている間の取り消しなどで最後の書類が変わっていたら、使わない（別の書類を、打ちかけの値で書き換えないため）
function takeDraft(): ProcedureDraft | null {
  const draft = session.takeProcedureDraft()
  if (draft === null) return null
  const isSameTarget = draft.target === null || saved.value === null ? draft.target === saved.value : !hasProcedureChanges(draft.target, saved.value)
  return isSameTarget ? draft : null
}

const kept = takeDraft()
// 打ちかけの値。null なら、もとの値（base）を出す
const draft = shallowRef<ProcedureForm | null>(kept?.form ?? null)
// 「過去の書類」で選んだ書類の位置。null なら最後の書類
const selectedIndex = ref<number | null>(null)
// 「修正」「次の書類を作る」で開いた入力欄。どちらも押していなければ null
const editMode = ref<ProcedureSaveMode | null>(kept?.editMode ?? null)

function formOf(procedure: Procedure): ProcedureForm {
  const isChoice = PROCEDURE_DEADLINE_CHOICES.includes(procedure.deadline)
  return {
    from: procedure.from,
    operator: procedure.operator,
    deadlineChoice: isChoice ? procedure.deadline : FREE_DEADLINE,
    freeDeadline: isChoice ? '' : procedure.deadline,
    location: procedure.location,
    other: procedure.other,
  }
}

function procedureOf(form: ProcedureForm): Procedure {
  return {
    from: form.from,
    operator: form.operator,
    deadline: form.deadlineChoice === FREE_DEADLINE ? form.freeDeadline : form.deadlineChoice,
    location: form.location,
    other: form.other,
  }
}

// 見ている書類の位置。選んだ位置が無くなった（取り消しで書類が減った）ときは、最後の書類
const shownIndex = computed<number | null>(() => {
  const last = procedures.value.length - 1
  if (last < 0) return null
  return selectedIndex.value !== null && selectedIndex.value < last ? selectedIndex.value : last
})
const isPastSelected = computed(() => shownIndex.value !== null && shownIndex.value < procedures.value.length - 1)
// 過去の書類（最後の書類のほか）。新しいものから並べる
const pastItems = computed(() => procedures.value.slice(0, -1).map((procedure, index) => ({ index, from: procedure.from })).reverse())
const isReadOnly = computed(() => isLedgerLocked.value || isPastSelected.value)

// 入力欄を出しているか。書類がまだ無ければ、いつも出す
const isFormShown = computed(() => saved.value === null || (editMode.value !== null && !isReadOnly.value))
// 保存のしかた。書類がまだ無いときは、どちらでも同じ
const saveMode = computed<ProcedureSaveMode>(() => editMode.value ?? 'fix')

// 入力欄のもとの値。初めての書類は初めの値、修正は最後の書類、次の書類は最後の書類の内容で日付だけ空
const base = computed<Procedure>(() => {
  if (saved.value === null) return { from: firstProcedureFrom(year.value.year), ...INITIAL_PROCEDURE_INPUT }
  return editMode.value === 'next' ? { ...saved.value, from: '' } : saved.value
})
const form = computed<ProcedureForm>(() => draft.value ?? formOf(base.value))
const input = computed(() => procedureOf(form.value))

// もとの値から変えた打ちかけがあるか
const hasChanges = computed(() => draft.value !== null && hasProcedureChanges(input.value, base.value))

// 今日の日付。画面を開いたまま日付が変わることがあるので、操作のたび（内容を変えた・帳簿を開き直した）に読み直す
const today = ref(session.today())

function refreshToday(): void {
  today.value = session.today()
}

// 適用する日の問題（空・年が4桁でない・前の書類より後でない）。無ければ null
const dateProblem = computed(() => findProcedureDateProblem(procedures.value, form.value.from, saveMode.value))
// 「保存」を押せるか（要件定義.md 3章）。間違い・足りない欄があっても押せ、押したときに理由を出す。
// 見るだけの書類（確定した年度・過去の書類）と、保存済みの書類の「修正」で何も変えていない間は、押せない
const canPressSave = computed(() => {
  if (isReadOnly.value) return false
  const last = procedures.value.at(-1)
  return last === undefined || saveMode.value === 'next' || hasProcedureChanges(input.value, last)
})
// 書類を使い始める前の年度（2026年以前）では、いつから使うかと、繰越で引き継がれることを足す
const isBeforeStart = computed(() => isBeforeProcedureStart(year.value.year))
const isLate = computed(() => isProcedureLate(year.value.year, procedures.value, today.value))

type FormField = 'from' | 'operator' | 'deadline' | 'location'

// 足りない欄の理由（要件定義.md 5.11）
const BLANK_FIELDS = [
  { field: 'operator', message: PROCEDURE_OPERATOR_MISSING_MESSAGE },
  { field: 'deadline', message: PROCEDURE_DEADLINE_MISSING_MESSAGE },
  { field: 'location', message: PROCEDURE_LOCATION_MISSING_MESSAGE },
] as const satisfies readonly { field: Exclude<FormField, 'from'>; message: string }[]

// 欄の理由を出すとき（要件定義.md 3章）。理由の文は、「保存」を押したときに出す。
// 適用する日の間違いは、欄を離れたときに赤い枠だけを出す（年を打っている途中の「0002」などでは出さない）
const typing = useTypingField<FormField>(() => [
  ...(dateProblem.value === null ? [] : (['from'] as const)),
  ...BLANK_FIELDS.filter(({ field }) => input.value[field].trim() === '').map(({ field }) => field),
])

const isDateFrameShown = computed(() => typing.isFrameShown('from', dateProblem.value?.type === 'empty'))

// 適用する日の欄の下に出す理由
const dateReason = computed<string | null>(() => {
  const problem = dateProblem.value
  if (problem === null || !typing.isReasonShown('from')) return null
  switch (problem.type) {
    case 'empty':
      return PROCEDURE_FROM_MISSING_MESSAGE
    case 'invalidYear':
      return '年は4桁の数字で入れてください'
    case 'notAfterPrevious':
      return `${formatProcedureDate(problem.previous)}より後の日付を選んでください`
  }
})

// 担当者・入力の期限・保存場所の欄の下に出す理由
const blankReasons = computed(() => new Map<FormField, string>(BLANK_FIELDS.filter(({ field }) => typing.isReasonShown(field)).map(({ field, message }) => [field, message])))
const operatorReason = computed(() => blankReasons.value.get('operator') ?? null)
const deadlineReason = computed(() => blankReasons.value.get('deadline') ?? null)
const locationReason = computed(() => blankReasons.value.get('location') ?? null)

// 文字だけで出す書類（保存してある書類のうち、選んでいるもの）。無ければ null
const shown = computed<Procedure | null>(() => (shownIndex.value === null ? null : procedures.value[shownIndex.value]))

// 書類の見本。入力欄を出していれば、いま保存したときにできる書類（保存と同じ core の決まりで作る）。ほかは、選んでいる保存してある書類
const preview = computed(() => {
  const list = isFormShown.value ? applyProcedureChange(procedures.value, input.value, saveMode.value) : procedures.value
  const index = isFormShown.value || shownIndex.value === null ? list.length - 1 : shownIndex.value
  return buildProcedureDocument({ officeName: office.value.name, procedure: list[index], isFirst: index === 0 })
})

type FramedText = { before: string; frame: string; after: string }

// 書類の見本の文を、枠で囲む所（frame）とその前後に分ける。囲まないときは null。
// 囲むのは、画面で入れる内容（適用する日・担当者・入力の期限・保存場所）が入る所。入力欄を出している間だけ囲む
function framedText(text: string, range: { start: number; end: number } | null): FramedText | null {
  if (range === null || !isFormShown.value) return null
  return { before: text.slice(0, range.start), frame: text.slice(range.start, range.end).trim(), after: text.slice(range.end) }
}

const previewApplyParts = computed(() => framedText(preview.value.applyLine, preview.value.applyInputRange))
const previewSections = computed(() =>
  preview.value.sections.map(({ heading, body, inputRange }) => ({ heading, body, parts: framedText(body, inputRange) })),
)

// 印刷の画面に出す書類（選んでいる、保存してある書類の適用する日）。保存してある書類が無ければ null
const printFrom = computed(() => (shownIndex.value === null ? null : procedures.value[shownIndex.value].from))

// 「PDF保存」「印刷」。保存してある内容を、印刷の画面で出す（打ちかけの内容は出さない）
function openPrint(): void {
  if (printFrom.value === null) return
  session.openPrint({ type: 'procedures', from: printFrom.value })
}

function update(field: keyof ProcedureForm, event: Event): void {
  const target = event.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
  refreshToday()
  draft.value = { ...form.value, [field]: target.value }
}

function onFromInput(event: Event): void {
  typing.startTyping('from')
  update('from', event)
}

// 文字の欄（担当者・入力の期限の自由記入・保存場所）に打った
function typeIn(field: Exclude<FormField, 'from'>, formField: 'operator' | 'freeDeadline' | 'location', event: Event): void {
  typing.startTyping(field)
  update(formField, event)
}

// 過去の書類を選ぶ。null なら、最後の書類に戻る
function selectProcedure(index: number | null): void {
  selectedIndex.value = index
}

const fromInput = useTemplateRef<HTMLInputElement>('fromInput')

// 「修正」「次の書類を作る」。入力欄を開き、いちばん上の日付の欄から始める
async function startEditing(mode: ProcedureSaveMode): Promise<void> {
  editMode.value = mode
  await nextTick()
  fromInput.value?.focus()
}

// 打ちかけの値を捨て、入力欄を閉じる（書類がまだ無ければ、初めの値に戻す）
function discardDraft(): void {
  draft.value = null
  editMode.value = null
  typing.stopTyping()
  typing.resetSubmit()
}

function save(): void {
  typing.trySubmit()
  if (isReadOnly.value || !canSaveProcedure(procedures.value, input.value, saveMode.value)) return
  const result = store.saveProcedure({ procedure: input.value, mode: saveMode.value })
  if (!result.ok) return
  discardDraft()
  selectedIndex.value = null
}

// 勘定科目の画面と同じ扱い: 打ちかけの値があるか、入力欄を開いていれば、取り消しはそれを閉じるだけ、やり直しは何もしない
function undoOrRedo(isRedo: boolean): void {
  if (hasChanges.value || editMode.value !== null) {
    if (!isRedo) discardDraft()
    return
  }
  if (isRedo) store.redo()
  else store.undo()
}

// command + Z で取り消し、shift + command + Z でやり直し
const onKeydown = usePaneKeydown(handlePaneKey)
function handlePaneKey(event: KeyboardEvent): void {
  if (isComposingKey(event)) return
  const undoRedo = undoRedoKey(event)
  if (undoRedo === null || isLedgerLocked.value) return
  event.preventDefault()
  undoOrRedo(undoRedo === 'redo')
}

// 帳簿を開き直したとき・別の帳簿に切り替えたときは、前の帳簿の打ちかけの値と選んでいた書類を残さない
watch(
  store.openedCount,
  () => {
    discardDraft()
    selectedIndex.value = null
    refreshToday()
  },
  { flush: 'sync' },
)

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  session.keepProcedureDraft({ target: saved.value, form: draft.value, editMode: editMode.value })
})
</script>

<template>
  <div class="page">
    <div class="head">
      <h1 class="title">事務手続の書類</h1>
      <!-- どちらも印刷の画面を開く。保存してある書類が無いうちは押せない -->
      <div class="head-actions">
        <button type="button" class="b" :disabled="printFrom === null" @click="openPrint">PDF保存</button>
        <button type="button" class="b primary" :disabled="printFrom === null" @click="openPrint">印刷</button>
      </div>
    </div>
    <div v-if="isLate" role="status" class="yellow-notice late">
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" class="late-mark" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
        <circle cx="8" cy="8" r="6.25" />
        <path d="M8 7.25v3.75M8 5v.01" />
      </svg>
      <div>
        <div class="short">{{ year.year }}年分の青色申告特別控除が、最高額（75万円）にならないかもしれません。</div>
        <div>最高額の控除には、この書類などを1月1日からそろえておく必要があります。</div>
        <div>過ぎてから作った場合に受けられるかは、税務署に確かめてください。</div>
      </div>
    </div>
    <div class="lead">
      <div>青色申告特別控除の最高額（75万円）に必要な優良な電子帳簿のための書類です。</div>
      <div v-if="isBeforeStart">2027年の帳簿から使います。ここで作った書類は繰越すれば引き継がれます。</div>
      <ProcedureGuide lead="控除の種類と条件は、" />
    </div>
    <div class="layout">
      <div class="side">
        <form v-if="isFormShown" class="card" aria-label="書類に入れる内容" @submit.prevent>
          <div v-if="saved !== null && editMode === 'next'" class="keep-note">{{ formatProcedureDate(saved.from) }}からの書類は、そのまま残ります。</div>
          <div class="fr">
            <label :for="ids.from">いつから適用するか</label>
            <div>
              <input
                :id="ids.from"
                ref="fromInput"
                type="date"
                max="9999-12-31"
                class="fi"
                :class="{ 'has-error': isDateFrameShown }"
                :value="form.from"
                :disabled="isReadOnly"
                :aria-invalid="isDateFrameShown"
                :aria-describedby="dateReason === null ? undefined : ids.fromReason"
                @input="onFromInput"
                @blur="typing.leave"
              />
              <div v-if="dateReason !== null" :id="ids.fromReason" role="alert" class="reason error-text">{{ dateReason }}</div>
            </div>
          </div>
          <div class="fr">
            <label :for="ids.operator">担当者（帳簿を入力する人）</label>
            <div>
              <input
                :id="ids.operator"
                class="fi"
                :class="{ 'has-error': operatorReason !== null }"
                :value="form.operator"
                :disabled="isReadOnly"
                :aria-invalid="operatorReason !== null"
                :aria-describedby="operatorReason === null ? undefined : ids.operatorReason"
                @input="typeIn('operator', 'operator', $event)"
                @blur="typing.leave"
              />
              <div v-if="operatorReason !== null" :id="ids.operatorReason" role="alert" class="reason error-text">{{ operatorReason }}</div>
            </div>
          </div>
          <div class="fr">
            <label :for="ids.deadline">入力の期限</label>
            <div>
              <select :id="ids.deadline" class="fi" :value="form.deadlineChoice" :disabled="isReadOnly" @change="update('deadlineChoice', $event)">
                <option v-for="choice in PROCEDURE_DEADLINE_CHOICES" :key="choice" :value="choice">{{ choice }}</option>
                <option :value="FREE_DEADLINE">{{ FREE_DEADLINE }}</option>
              </select>
              <input
                v-if="form.deadlineChoice === FREE_DEADLINE"
                class="fi free"
                :class="{ 'has-error': deadlineReason !== null }"
                aria-label="入力の期限（自由記入）"
                :value="form.freeDeadline"
                :disabled="isReadOnly"
                :aria-invalid="deadlineReason !== null"
                :aria-describedby="deadlineReason === null ? undefined : ids.deadlineReason"
                @input="typeIn('deadline', 'freeDeadline', $event)"
                @blur="typing.leave"
              />
              <div v-if="deadlineReason !== null" :id="ids.deadlineReason" role="alert" class="reason error-text">{{ deadlineReason }}</div>
            </div>
          </div>
          <div class="fr">
            <label :for="ids.location">帳簿の保存場所</label>
            <div>
              <input
                :id="ids.location"
                class="fi"
                :class="{ 'has-error': locationReason !== null }"
                placeholder="例: 事務所のパソコン"
                :value="form.location"
                :disabled="isReadOnly"
                :aria-invalid="locationReason !== null"
                :aria-describedby="locationReason === null ? undefined : ids.locationReason"
                @input="typeIn('location', 'location', $event)"
                @blur="typing.leave"
              />
              <div v-if="locationReason !== null" :id="ids.locationReason" role="alert" class="reason error-text">{{ locationReason }}</div>
            </div>
          </div>
          <div class="fr">
            <label :for="ids.other">その他（空欄でもよい）</label>
            <div>
              <textarea :id="ids.other" class="fi other" rows="4" :value="form.other" :disabled="isReadOnly" @input="update('other', $event)"></textarea>
            </div>
          </div>
          <div class="form-actions">
            <button type="button" class="b" :disabled="isReadOnly" @click="discardDraft">取り消し</button>
            <button type="button" class="b primary" :disabled="!canPressSave" @click="save">保存</button>
          </div>
        </form>
        <section v-else-if="shown !== null" class="card" aria-label="保存した内容">
          <div class="fr"><div><span class="saved">保存済み</span></div></div>
          <div class="fr"><div class="name">いつから適用するか</div><div>{{ formatProcedureDate(shown.from) }}</div></div>
          <div class="fr"><div class="name">担当者（帳簿を入力する人）</div><div class="value">{{ shown.operator }}</div></div>
          <div class="fr"><div class="name">入力の期限</div><div class="value">{{ shown.deadline }}</div></div>
          <div class="fr"><div class="name">帳簿の保存場所</div><div class="value">{{ shown.location }}</div></div>
          <div v-if="shown.other.trim() !== ''" class="fr"><div class="name">その他</div><div class="value">{{ shown.other }}</div></div>
          <div v-if="isPastSelected" class="form-actions">
            <button type="button" class="b" @click="selectProcedure(null)">最新の書類に戻る</button>
          </div>
          <div v-else-if="!isReadOnly" class="form-actions">
            <button type="button" class="b" @click="startEditing('next')">次の書類を作る</button>
            <button type="button" class="b" @click="startEditing('fix')">修正</button>
          </div>
        </section>
        <section v-if="pastItems.length > 0" class="card" :aria-labelledby="ids.past">
          <h2 :id="ids.past" class="past-title">過去の書類</h2>
          <ul class="past-list">
            <li v-for="item in pastItems" :key="item.from">
              <button type="button" class="past" :aria-pressed="item.index === shownIndex" :disabled="isFormShown" @click="selectProcedure(item.index)">
                {{ formatProcedureDate(item.from) }}から
              </button>
            </li>
          </ul>
        </section>
      </div>
      <div class="document">
        <div class="pp" role="group" aria-label="書類の見本">
          <h2>
            <template v-for="(line, index) in preview.titleLines" :key="line"><br v-if="index > 0" />{{ line }}</template>
          </h2>
          <div class="office">{{ preview.officeName }}</div>
          <div v-if="previewApplyParts === null">{{ preview.applyLine }}</div>
          <div v-else><span v-if="previewApplyParts.frame === ''" class="blank" role="img" aria-label="空欄"></span><span v-else class="filled">{{ previewApplyParts.frame }}</span>{{ previewApplyParts.after }}</div>
          <template v-for="section in previewSections" :key="section.heading">
            <h3>{{ section.heading }}</h3>
            <div v-if="section.parts === null" class="section-body">{{ section.body }}</div>
            <div v-else class="section-body">{{ section.parts.before }}<span v-if="section.parts.frame === ''" class="blank" role="img" aria-label="空欄"></span><span v-else class="filled">{{ section.parts.frame }}</span>{{ section.parts.after }}</div>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.page {
  max-width: 900px;
}
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}
.title {
  margin: 0 8px 0 0;
  font-size: 20px;
  font-weight: 700;
}
.head-actions {
  margin-left: auto;
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}
/* 1月1日を過ぎたときの案内。色と枠は base.css の .yellow-notice */
.late {
  display: flex;
  gap: 6px;
  margin-bottom: 12px;
}
.late-mark {
  flex: none;
  margin-top: 2px;
}
.lead {
  margin-bottom: 12px;
}
/* 案内の1行目（短い文）。説明は、その下に普通の太さで出す */
.short {
  font-weight: 700;
}
.layout {
  display: flex;
  flex-wrap: wrap;
  gap: 20px;
  align-items: flex-start;
}
.side {
  flex: 1 1 280px;
  max-width: 320px;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}
.side > .card {
  max-width: none;
}
.fr {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
  align-items: start;
  padding: 14px 12px;
  border-bottom: 1px solid var(--gray-row-line);
}
.fr > label,
.name {
  font-weight: 500;
}
.fi {
  width: 100%;
}
.free {
  margin-top: 6px;
}
.other {
  resize: vertical;
}
/* 文字だけの内容。その他の改行は、そのまま出す */
.value {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
/* ヘッダーの「保存しました」と同じ形 */
.saved {
  display: inline-block;
  background: var(--teal-pale);
  color: var(--teal-text);
  border-radius: 6px;
  padding: 4px 10px;
  font-weight: 500;
  white-space: nowrap;
}
.keep-note {
  padding: 14px 12px;
  border-bottom: 1px solid var(--gray-row-line);
}
.reason {
  margin-top: 4px;
}
.form-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  padding: 14px 12px;
}
.document {
  flex: 1 1 440px;
  max-width: 540px;
  min-width: 0;
}
/* 過去の書類。押すと、内容と書類の見本が、その書類になる */
.past-title {
  margin: 0;
  padding: 14px 12px;
  border-bottom: 1px solid var(--gray-row-line);
  font-size: inherit;
  font-weight: 500;
}
.past-list {
  margin: 0;
  padding: 6px;
  list-style: none;
}
.past {
  width: 100%;
  padding: 8px 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--gray-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.past:hover:enabled {
  background: var(--button-hover);
}
.past[aria-pressed='true'],
.past[aria-pressed='true']:hover:enabled {
  background: var(--purple-pale);
  color: var(--purple-text);
  font-weight: 700;
}
.past:disabled {
  color: var(--gray-muted);
  cursor: not-allowed;
}
/* 書類の見本（A4 の紙） */
.pp {
  box-sizing: border-box;
  min-height: 720px;
  background: var(--gray-surface);
  box-shadow: 0 2px 14px var(--popup-shadow);
  padding: 40px 38px;
  color: var(--gray-text);
  font-size: 12px;
  line-height: 1.75;
}
.pp h2 {
  margin: 0 0 14px;
  font-size: 15px;
  line-height: 1.5;
  text-align: center;
}
.pp h3 {
  margin: 14px 0 0;
  font-size: 12px;
  font-weight: 700;
}
.pp div {
  overflow-wrap: anywhere;
}
.office {
  text-align: right;
}
/* その他の改行は、そのまま出す */
.section-body {
  white-space: pre-wrap;
}
/* まだ入れていない内容の所（左の入力欄と同じ白い枠） */
.blank {
  display: inline-block;
  width: 96px;
  height: 20px;
  margin: 0 4px;
  box-sizing: border-box;
  border: 1px solid var(--gray-control-border);
  border-radius: 4px;
  background: var(--gray-surface);
  vertical-align: middle;
}
/* 入力欄を出している間の、入れた内容の所（空の所と同じ白い枠）。長い文は、枠ごと折り返す */
.filled {
  margin: 0 4px;
  padding: 1px 6px;
  border: 1px solid var(--gray-control-border);
  border-radius: 4px;
  background: var(--gray-surface);
  -webkit-box-decoration-break: clone;
  box-decoration-break: clone;
}
</style>
