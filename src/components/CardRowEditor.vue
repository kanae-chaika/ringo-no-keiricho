<script setup lang="ts">
// カードの画面の、入力している行（要件定義.md 4章・5.2、docs/design/Card.dc.html の入力中の行）。
// 欄は利用日・勘定科目・補助科目・摘要・金額。tab の移り先は core/input の nextCardField で決める。
// 引き落とし日は、押したときだけ欄になる（tab では止まらない）。空にして離れると、自動で計算した日に戻る。
// 勘定科目が経費の行では、金額の欄の枠の中に「按分」ボタン（% キーでも同じ）を出す。動きは出納帳の行と同じ。
// 入力中の値はこの行が持ち、変えるたびに v-model で画面へ渡す。保存は、行を離れたときに画面が行う。
// 入力している最中は、行を赤くせず、足りない欄の理由も出さない（一度離れた欄の間違いだけを出す）。
// 「行を見る」などで開いた入力途中の行だけは、修正が終わるまで赤いまま理由を出す（isDraftKept）。
// どの行でも、打っている途中の欄のエラーは消し、直さずに欄を離れたらまた出す。ほかにエラーが無ければ、行の赤い背景も消す。
import { computed, onMounted, ref, useTemplateRef } from 'vue'
import type { ShallowRef } from 'vue'
import { nextCardField } from '@core/input'
import type { CardField } from '@core/input'
import {
  canAllocateCardRow,
  countUsage,
  evaluateCardRow,
  indexAccounts,
  isBookCard,
  isExpenseCardRow,
  isSubAccountMissing,
  isVisibleEntry,
  keptCardAllocationOf,
  sortAccountsByUsage,
} from '@core/ledger'
import type { CardRowInput } from '@core/ledger'
import type { Card } from '@core/model'
import { useAppContext } from '../stores/appContext'
import AllocateButton from './AllocateButton.vue'
import AmountInput from './AmountInput.vue'
import CandidateInput from './CandidateInput.vue'
import type { CandidateItem } from './CandidateInput.vue'
import DateInput from './DateInput.vue'
import RowAlerts from './RowAlerts.vue'
import RowAllocationLine from './RowAllocationLine.vue'
import { accountCandidate, descriptionCandidates, subAccountCandidates } from './candidateItems'
import { formatMonthSlashDay } from './format'
import { SUB_ACCOUNT_NOT_ALLOWED_MESSAGE, cardColumnAlerts, draftCardRowAlert, editingCardRowAlerts } from './inputMessages'
import type { CardAlert } from './inputMessages'
import { heldTextActionOf } from './heldText'
import { isFocusKeptInside } from './outsidePress'
import { useRowEditing } from './rowEditing'
import type { Focusable, RowLeaveReason } from './rowEditing'
import { subAccountAdding } from './subAccountAdding'
import type { PlacedSubAccount } from './subAccountAdding'

// 前の行（入る予定の値と、日付の +・- の基準に使う）
type PreviousCardRow = { date: string | null; accountId: string | null; subAccountId: string | null }

const props = defineProps<{
  card: Card
  // 入力している行の利用。新しい行は null
  cardUseId: string | null
  // 番号。新しい行と入力途中の行は null
  no: number | null
  // 入る予定の値（前の行の値）を見せる行か。新しい行と、入力途中の赤い行。確定した行では、直している途中で前の行の値が入らないよう、見せない
  isPredictedShown: boolean
  // 入力が、帳簿にある確定した行のままか。そのままの間は、先頭が式の記号の摘要の理由を出さない（次に修正するときに出す）
  isUntouchedConfirmedRow: boolean
  previous: PreviousCardRow | null
  // 行に入ったときに入力する欄
  initialField: CardField
  // 入力途中の行を修正するために開いたか。真なら、足りない欄と間違いが無くなるまで、離れたあとと同じ赤い行と理由を出す
  isDraftKept: boolean
}>()

const model = defineModel<CardRowInput>('input', { required: true })
// 自分で入れた値があるか（tab で入った、入る予定の値だけなら偽）。新しい行を残すかを画面が決めるのに使う
const hasOwnInput = defineModel<boolean>('hasOwnInput', { required: true })
// 行を離れる操作（最後の欄で tab、利用日の欄で shift + tab、↑、↓）。どの行へ移るかは画面が決める。field は、押したときにいた欄
const emit = defineEmits<{
  leave: [reason: RowLeaveReason, field: CardField]
  // return を押した。必要な欄がそろっていれば、画面が行を確定して閉じる
  confirm: []
  // 補助科目を足すときに、補助科目の無い行を補助科目に入れた（画面が、行を開いたときの入力を帳簿と同じにするため）
  placed: [placed: PlacedSubAccount]
}>()

const { store } = useAppContext()

const year = computed(() => {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
})

// 行の元の利用。新しい行は null
const savedUse = computed(() => year.value.cardUses.find((use) => use.id === props.cardUseId) ?? null)
// 行の元の利用が個別に按分していた経費。按分一括に登録してあっても、同じ経費のままなら按分を続ける
const keptAllocation = computed(() => keptCardAllocationOf(savedUse.value))
// 行の元の利用の、利用日の伝票（「前回の割合」を探すとき、自分の伝票は数えない）
const ownVoucherId = computed(() => year.value.vouchers.find((voucher) => voucher.kind === 'cardUse' && voucher.origin.cardUseId === props.cardUseId)?.id ?? null)

// この行の入力中の値。行に入るたびに作り直すので、初めの値だけを受け取る
const input = ref<CardRowInput>({ ...model.value })

// tab で入った、入る予定の値のままの欄
let predictedKeys: ReadonlySet<keyof CardRowInput> = new Set()

function publishOwnInput(): void {
  const keys = Object.keys(input.value) as (keyof CardRowInput)[]
  hasOwnInput.value = hasUnchosenText.value || keys.some((key) => !predictedKeys.has(key) && (input.value[key] ?? '').trim() !== '')
}

function update(patch: Partial<CardRowInput>): void {
  // 勘定科目を変えたら、補助科目の欄は、まだ離れていない欄に戻す（新しい科目の補助科目を選ぶ前に、赤くしないため）
  if (patch.accountId !== undefined && patch.accountId !== input.value.accountId) {
    leftFields.value = new Set([...leftFields.value].filter((field) => field !== 'subAccount'))
  }
  const next = { ...input.value, ...patch }
  const isTargetChanged = patch.accountId !== undefined || patch.subAccountId !== undefined
  // 勘定科目・補助科目を打ち直している間（選び終えていない）は、割合を外さない。選び終えたときの対象で、按分を続けられるかを決める
  const isTargetIncomplete = next.accountId === null || isSubAccountMissing(year.value, next.accountId, next.subAccountId)
  // 勘定科目・補助科目を変えたら、按分一括に登録している案内を消す（新しい行の形で、出すかを決め直す）
  if (isTargetChanged) isBulkNoticeShown.value = false
  // 按分できない行（勘定科目を経費でないものや按分一括に登録したものに変えた）になったら、按分をやめる。
  // 按分一括に登録した経費に変えてやめたときは、個別に按分できない案内を出す
  if (next.businessPercentInput !== null && !isTargetIncomplete && !canAllocateCardRow(next, year.value, keptAllocation.value)) {
    isBulkNoticeShown.value = isExpenseCardRow(next, year.value)
    next.businessPercentInput = null
  }
  input.value = next
  model.value = input.value
  predictedKeys = new Set([...predictedKeys].filter((key) => !(key in patch)))
  typingField.value = currentField.value
  publishOwnInput()
}

function markPredicted(key: keyof CardRowInput): void {
  predictedKeys = new Set([...predictedKeys, key])
  publishOwnInput()
}

const index = computed(() => indexAccounts(year.value))
const counts = computed(() => countUsage(year.value))

function accountItem(accountId: string): CandidateItem {
  return accountCandidate(index.value.account(accountId))
}

function subAccountItem(accountId: string, subAccountId: string): CandidateItem {
  return accountCandidate(index.value.subAccount(accountId, subAccountId))
}

const account = computed(() => (input.value.accountId === null ? null : index.value.account(input.value.accountId)))
const accountItems = computed(() => sortAccountsByUsage(year.value.accounts, counts.value).map(accountCandidate))
const subAccountItems = computed(() => subAccountCandidates(account.value, counts.value))

const descriptionItems = computed(() => {
  const office = store.office.value
  if (office === null) throw new Error('帳簿を開いていない')
  return descriptionCandidates(office.descriptions, year.value, input.value.accountId, counts.value)
})

// 入る予定の値（新しい行と、入力途中の行だけ）。表示を外した科目・補助科目は入れない
const predicted = computed(() => (props.isPredictedShown ? props.previous : null))
const predictedAccount = computed(() => {
  const previous = predicted.value
  if (previous === null || previous.accountId === null || !isVisibleEntry(year.value, previous.accountId, null)) return null
  return accountItem(previous.accountId)
})
// 補助科目は、勘定科目が前の行と同じときだけ入れる
const predictedSubAccount = computed(() => {
  const previous = predicted.value
  if (previous === null || previous.accountId === null || previous.subAccountId === null) return null
  const accountId = input.value.accountId ?? previous.accountId
  if (accountId !== previous.accountId || !isVisibleEntry(year.value, accountId, previous.subAccountId)) return null
  return subAccountItem(accountId, previous.subAccountId)
})

// 勘定科目・補助科目の欄の文字。候補から確定すると、その名前になる。打ちかけの文字は、確定するまで科目にしない
const accountText = ref(input.value.accountId === null ? '' : accountItem(input.value.accountId).name)
const subAccountText = ref(
  input.value.accountId === null || input.value.subAccountId === null ? '' : subAccountItem(input.value.accountId, input.value.subAccountId).name,
)

// 選んでいない欄の文字だけが変わったとき（入力の値は変わらない）。値を変えたとき（update）と同じく、打っている途中の欄にする
function publishTypedText(): void {
  typingField.value = currentField.value
  publishOwnInput()
}

function onAccountText(text: string): void {
  accountText.value = text
  subAccountText.value = ''
  if (input.value.accountId !== null) update({ accountId: null, subAccountId: null })
  else publishTypedText()
}

function chooseAccount(item: CandidateItem): void {
  accountText.value = item.name
  if (item.id === input.value.accountId) return
  subAccountText.value = ''
  update({ accountId: item.id, subAccountId: null })
}

function onSubAccountText(text: string): void {
  subAccountText.value = text
  if (input.value.subAccountId !== null) update({ subAccountId: null })
  else publishTypedText()
}

function chooseSubAccount(item: CandidateItem): void {
  subAccountText.value = item.name
  update({ subAccountId: item.id })
}

// 帳簿にある利用の、補助科目の無い記入か（補助科目を足して前からある行を入れると、この利用も入る）
const adding = computed(() =>
  subAccountAdding(
    store,
    account.value,
    () => savedUse.value !== null && savedUse.value.accountId === account.value?.id && savedUse.value.subAccountId === null,
    (placed) => emit('placed', placed),
  ),
)

// 補助科目を入れる欄か。勘定科目が決まっていなければ、まだ入れる欄として扱う
const hasSubAccountStop = computed(() => account.value === null || account.value.subAccounts.some((sub) => sub.visible))
const state = computed(() => evaluateCardRow(input.value, year.value, props.card, savedUse.value))

// 理由を出す、足りない欄と間違い。打っている途中の欄の分は、その欄を離れるまで出さない
const shownState = computed(() => ({
  ...state.value,
  missing: state.value.missing.filter((field) => field !== typingField.value),
  errors: state.value.errors.filter((error) => error.field !== typingField.value),
}))

// 修正が終わるまで出す、赤い行の理由。出す理由が無ければ（修正が終わったか、残りが打っている途中の欄だけなら）null
const keptDraft = computed(() => {
  if (!props.isDraftKept) return null
  const { fields, alert } = draftCardRowAlert(shownState.value)
  return alert === null ? null : { fields, alert }
})
// 補助科目の欄に、選んでいない文字が残ったまま離れようとしたときの動き
const heldSubAccountText = computed(() => heldTextActionOf(account.value))
// 補助科目を付けられない勘定科目で、補助科目の欄に文字を残して離れようとした理由。打ち直している間は出さない
const notAllowedAlerts = computed<CardAlert[]>(() =>
  heldSubAccountText.value === 'refuse' && hasUnchosenSubAccountText.value && leftFields.value.has('subAccount') && typingField.value !== 'subAccount'
    ? [{ field: 'subAccount', message: SUB_ACCOUNT_NOT_ALLOWED_MESSAGE }]
    : [],
)
const alerts = computed(() => [
  ...(keptDraft.value === null ? editingCardRowAlerts(shownState.value, leftFields.value, props.isUntouchedConfirmedRow) : [keptDraft.value.alert]),
  ...notAllowedAlerts.value,
])
// 補助科目を選ばずに欄を離れたか（行を離れる前でも、赤い行にする）
const isSubAccountAlerted = computed(() => alerts.value.some((alert) => alert.field === 'subAccount'))
const errorFields = computed(() => new Set([...(keptDraft.value === null ? alerts.value : notAllowedAlerts.value).map((alert) => alert.field), ...(keptDraft.value?.fields ?? [])]))

const fieldRefs: Record<CardField, Readonly<ShallowRef<Focusable | null>>> = {
  date: useTemplateRef<Focusable>('dateField'),
  account: useTemplateRef<Focusable>('accountField'),
  subAccount: useTemplateRef<Focusable>('subAccountField'),
  text: useTemplateRef<Focusable>('textField'),
  amount: useTemplateRef<Focusable>('amountField'),
  payDate: useTemplateRef<Focusable>('payDateField'),
  businessPercent: useTemplateRef<Focusable>('percentField'),
}

// 引き落とし日の欄を開いているか（押したときだけ欄になる）
const isPayDateOpen = ref(false)
// 引き落とし日の欄の文字（開いている間だけ使う）
const payDateText = ref('')
// 欄を開いたときの文字と、そのときの行の入力（開いただけで変えていなければ、手で修正したことにしない）
let payDateOpened: { text: string; input: string | null } = { text: '', input: null }
// 引き落とし日に出す文字。手で入れた月日か、自動で計算した日。まだ決まらない行は空
const payDateShown = computed(() => input.value.payDateInput ?? (state.value.payDate === null ? '' : formatMonthSlashDay(state.value.payDate)))
// 引き落とし日を持つカードか（帳簿にない口座のカードは持たない。列を空にし、押せない）
const hasPayDate = computed(() => isBookCard(props.card))

// 引き落とし日の欄は、入るときに開く（押したときだけ欄になる）。帳簿にない口座のカードには無いので、入らない
function preparePayDateField(field: CardField): boolean {
  if (field !== 'payDate') return true
  if (!hasPayDate.value) return false
  if (!isPayDateOpen.value) {
    payDateText.value = payDateShown.value
    payDateOpened = { text: payDateShown.value, input: input.value.payDateInput }
    isPayDateOpen.value = true
  }
  return true
}

// 引き落とし日の欄の文字を変えるたびに、行の入力へ入れる（利用日の欄と同じ。欄を離れる前に行を離れても、入れた日を保存する）。
// 空なら自動で計算した日に戻す。開いたときの文字に戻したら、開いたときの値に戻す（手で修正したことにしない）
function onPayDateText(value: string): void {
  payDateText.value = value
  const text = value.trim()
  const payDateInput = text === '' ? null : text === payDateOpened.text ? payDateOpened.input : text
  if (payDateInput !== input.value.payDateInput) update({ payDateInput })
}

// 引き落とし日の欄を離れる（欄を閉じる）
function leavePayDate(event: FocusEvent): void {
  if (isFocusKeptInside(event)) return
  isPayDateOpen.value = false
  markLeft('payDate')
}

// ---- 個別の按分（要件定義.md 5.1・5.2・5.5） ----

const allocationTarget = computed(() => {
  const accountId = input.value.accountId
  return accountId === null ? null : { accountId, subAccountId: input.value.subAccountId }
})
// 「按分」ボタンを出す行か（勘定科目が経費の行。按分一括に登録した経費の行にも出す）
const hasAllocateButton = computed(() => isExpenseCardRow(input.value, year.value))
// 割合の欄を開けるか（按分一括に登録していない経費か、元の利用が同じ経費を個別に按分していた）
const canAllocate = computed(() => canAllocateCardRow(input.value, year.value, keptAllocation.value))

const { leftFields, currentField, typingField, markLeft, focusField, enterField, moveByTab, onKeydown, isPercentOpen, isBulkNoticeShown, breakdown, allocationNote, togglePercent, onPercentFocusout } =
  useRowEditing<CardField>({
    year,
    index,
    initialField: props.initialField,
    fieldRefs,
    nextField: (field, direction, isOpen) => nextCardField(field, direction, hasSubAccountStop.value, isOpen),
    prepareField: preparePayDateField,
    amountField: 'amount',
    percentInput: computed(() => input.value.businessPercentInput),
    allocation: computed(() => state.value.allocation),
    allocationTarget,
    hasAllocateButton,
    canAllocate,
    ownVoucherId,
    updatePercent: (businessPercentInput) => update({ businessPercentInput }),
    leave: (reason, field) => emit('leave', reason, field),
    enterKindOf: (field) => (field === 'date' || field === 'payDate' ? 'date' : field === 'amount' ? 'amount' : 'candidate'),
    confirm: () => emit('confirm'),
  })

// 補助科目の欄に、候補から選んでいない文字が残っているか（入力の値には出ないので、行を離れてよいかを決める画面へ知らせる）
const hasUnchosenSubAccountText = computed(() => input.value.subAccountId === null && subAccountText.value.trim() !== '')
// 勘定科目・補助科目の欄に、候補から選んでいない文字が残っているか（何か入れた行として、離れたら赤い行で残す）
const hasUnchosenText = computed(() => hasUnchosenSubAccountText.value || (input.value.accountId === null && accountText.value.trim() !== ''))

// moveByTab は、return で欄から出たあとの tab を、画面が受けて次の欄へ移すために使う
defineExpose({ enterField, moveByTab, hasUnchosenSubAccountText, hasUnchosenText, currentField })

onMounted(() => focusField(props.initialField))
</script>

<template>
  <div class="r book-row editing" :class="{ draft: keptDraft !== null || isSubAccountAlerted }" @keydown="onKeydown">
    <div class="n m">{{ no ?? '' }}</div>
    <div class="cell" @focusin="currentField = 'date'" @focusout="(event: FocusEvent) => isFocusKeptInside(event) || markLeft('date')">
      <DateInput
        ref="dateField"
        label="利用日"
        :model-value="input.dateInput"
        :predicted="predicted?.date ?? null"
        :previous-date="previous?.date ?? null"
        :has-error="errorFields.has('date')"
        @update:model-value="(value: string) => update({ dateInput: value })"
        @fill-predicted="markPredicted('dateInput')"
      />
    </div>
    <div class="cell" @focusin="currentField = 'account'" @focusout="(event: FocusEvent) => isFocusKeptInside(event) || markLeft('account')">
      <CandidateInput
        ref="accountField"
        label="勘定科目"
        item-kind="勘定科目"
        :model-value="accountText"
        :items="accountItems"
        :predicted="predictedAccount"
        :is-free-text="false"
        :is-list-opened-on-focus="false"
        :has-error="errorFields.has('account')"
        @update:model-value="onAccountText"
        @choose="chooseAccount"
        @fill-predicted="markPredicted('accountId')"
      />
    </div>
    <div class="cell" :class="{ skipped: !hasSubAccountStop }" @focusin="currentField = 'subAccount'" @focusout="(event: FocusEvent) => isFocusKeptInside(event) || markLeft('subAccount')">
      <!-- 勘定科目が変わったら作り直す（候補と、打ちかけ・確定の状態を新しい科目のものにする） -->
      <CandidateInput
        :key="input.accountId ?? ''"
        ref="subAccountField"
        label="補助科目"
        item-kind="補助科目"
        :model-value="subAccountText"
        :items="subAccountItems"
        :predicted="predictedSubAccount"
        :is-free-text="false"
        :is-list-opened-on-focus="true"
        :has-error="errorFields.has('subAccount')"
        :adding="adding"
        :held-text-action="heldSubAccountText"
        @update:model-value="onSubAccountText"
        @choose="chooseSubAccount"
        @refuse="markLeft('subAccount')"
        @fill-predicted="markPredicted('subAccountId')"
      />
    </div>
    <div class="cell" @focusin="currentField = 'text'" @focusout="(event: FocusEvent) => isFocusKeptInside(event) || markLeft('text')">
      <CandidateInput
        ref="textField"
        label="摘要"
        item-kind="摘要"
        :model-value="input.text"
        :items="descriptionItems"
        :predicted="null"
        :is-free-text="true"
        :is-list-opened-on-focus="false"
        :has-error="errorFields.has('text')"
        @update:model-value="(value: string) => update({ text: value })"
        @choose="(item: CandidateItem) => update({ text: item.name })"
      />
    </div>
    <div class="cell amount-cell" @focusin="currentField = 'amount'" @focusout="(event: FocusEvent) => isFocusKeptInside(event) || markLeft('amount')">
      <AllocateButton v-if="hasAllocateButton" :is-pressed="isPercentOpen" @toggle="togglePercent" />
      <AmountInput
        ref="amountField"
        label="金額"
        :model-value="input.amountInput"
        :is-stop="true"
        :has-error="errorFields.has('amount')"
        @update:model-value="(value: string) => update({ amountInput: value })"
      />
    </div>
    <!-- 引き落とし日。押したときだけ欄になる。帳簿にない口座のカードでは空にし、押せない -->
    <div v-if="isPayDateOpen" class="cell" @focusin="currentField = 'payDate'" @focusout="leavePayDate">
      <DateInput ref="payDateField" :model-value="payDateText" label="引き落とし日" :predicted="null" :previous-date="null" :has-error="errorFields.has('payDate')" @update:model-value="onPayDateText" />
    </div>
    <div v-else-if="hasPayDate" class="cell">
      <button type="button" class="pay-date" :class="{ 'has-error': errorFields.has('payDate') }" tabindex="-1" aria-label="引き落とし日を修正" @click="enterField('payDate')">{{ payDateShown }}</button>
    </div>
    <div v-else></div>
    <RowAllocationLine
      ref="percentField"
      :percent-input="input.businessPercentInput"
      :has-error="errorFields.has('businessPercent')"
      :breakdown="breakdown"
      :note="allocationNote"
      @update:percent-input="(value: string) => update({ businessPercentInput: value })"
      @enter="currentField = 'businessPercent'"
      @leave="onPercentFocusout"
    />
    <RowAlerts v-if="alerts.length > 0" :alerts="cardColumnAlerts(alerts)" />
  </div>
</template>

<style scoped>
/* 入力している行（docs/design/Card.dc.html の入力中の行）。色と余白は、出納帳の入力している行と同じ */
.editing {
  background: var(--sky-pale);
}
/* 修正が終わるまで赤いままの行（離れたあとの入力途中の行と同じ色） */
.editing.draft {
  background: var(--red-pale);
}
/* 欄の枠と候補の一覧を、セルの外へはみ出させる */
.editing > .cell {
  padding: 3px 2px;
  overflow: visible;
}
/* 金額の欄の枠の中の左側に出す「按分」ボタン（tab では止まらない） */
.amount-cell {
  position: relative;
}
/* 引き落とし日（押すと欄になる）。見た目は、表の薄い文字のまま。枠＋余白は、表の中の欄（base.css の .cell-input）と同じ幅にする。
   理由が出ているときは、欄と同じ赤い枠にする（枠の色は base.css の .pay-date.has-error） */
.pay-date {
  display: block;
  width: 100%;
  min-height: calc(1.5em + 10px);
  padding: 4px 7px;
  border-width: 1px;
  border-style: solid;
  border-radius: var(--field-radius);
  font: inherit;
  color: var(--gray-heading);
  text-align: left;
  cursor: pointer;
}
.pay-date:not(.has-error) {
  border-color: transparent;
  background: transparent;
}
.pay-date.has-error {
  background: var(--gray-surface);
}
/* 補助科目のない勘定科目では、補助科目の欄に枠を出さない（shift + tab で入ったときだけ、青い枠を出す） */
.skipped :deep(.candidate > .cell-input:not(:focus)) {
  border-color: transparent;
  box-shadow: none;
  background: transparent;
}
</style>
