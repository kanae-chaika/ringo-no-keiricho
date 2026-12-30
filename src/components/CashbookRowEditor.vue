<script setup lang="ts">
// 出納帳の、入力している行（要件定義.md 4章、docs/design/Main.dc.html の入力中の行、InputStates.dc.html）。
// 欄は日付・相手科目・補助科目・摘要・収入・支出。tab の移り先は core/input の nextCashbookField で決める。
// 相手科目が経費の行では、支出の欄の枠の中に「按分」ボタン（% キーでも同じ）を出し、押すと行の下に事業用の割合の欄と内訳を出す（要件定義.md 5.1「個別の按分」）。
// 入力中の値はこの行が持ち、変えるたびに v-model で画面へ渡す。保存は、行を離れたときに画面が行う。
// 入力している最中は、行を赤くせず、足りない欄の理由も出さない（一度離れた欄の間違いだけを出す）。
// 「行を見る」などで開いた入力途中の行だけは、直し終わるまで赤いまま理由を出す（isDraftKept）。
// どの行でも、打っている途中の欄のエラーは消し、直さずに欄を離れたらまた出す。ほかにエラーが無ければ、行の赤い背景も消す。
import { computed, onMounted, ref, useTemplateRef } from 'vue'
import type { ShallowRef } from 'vue'
import { isAmountStop, nextCashbookField } from '@core/input'
import type { CashbookField } from '@core/input'
import {
  canAllocateCashbookRow,
  canBeCounterpartAccount,
  counterpartForTab,
  countUsage,
  evaluateCashbookRow,
  indexAccounts,
  isExpenseCashbookRow,
  isSubAccountMissing,
  isTabAccount,
  isVisibleEntry,
  keptAllocationOf,
  sortAccountsByUsage,
} from '@core/ledger'
import type { CashbookInputRow, CashbookRowInput, CashbookTab } from '@core/ledger'
import type { YearAccount } from '@core/model'
import { useAppContext } from '../stores/appContext'
import AllocateButton from './AllocateButton.vue'
import AmountInput from './AmountInput.vue'
import CandidateInput from './CandidateInput.vue'
import type { CandidateItem } from './CandidateInput.vue'
import DateInput from './DateInput.vue'
import RowAlerts from './RowAlerts.vue'
import RowAllocationLine from './RowAllocationLine.vue'
import { accountCandidate, descriptionCandidates, isCandidateName, subAccountCandidates } from './candidateItems'
import { formatAmount } from './format'
import { heldTextActionOf } from './heldText'
import { placeCaretAtEdge } from './keyboard'
import { isFocusKeptInside } from './outsidePress'
import { useRowEditing } from './rowEditing'
import type { Focusable, RowLeaveReason } from './rowEditing'
import { subAccountAdding } from './subAccountAdding'
import type { PlacedSubAccount } from './subAccountAdding'
import { SUB_ACCOUNT_NOT_ALLOWED_MESSAGE, cashbookColumnAlerts, draftRowAlert, editingRowAlerts, unknownAccountMessage, unknownSubAccountMessage } from './inputMessages'
import type { CashbookAlert } from './inputMessages'

// 前の行（入る予定の値と、日付の +・- の基準に使う）
type PreviousCashbookRow = Pick<CashbookInputRow, 'date' | 'counterpartAccountId' | 'subAccountId'>

// 相手科目・補助科目の欄に残っている、候補から選んでいない文字（無ければ空文字）
export type UnchosenTexts = { counterpart: string; subAccount: string }

const props = defineProps<{
  // 出納帳のタブ。相手科目・補助科目の候補と入る予定の値から、タブ自身に当たる組を外す
  tab: CashbookTab
  // 番号と残高。新しい行は確定するまで null
  no: number | null
  balance: number | null
  // 入る予定の値（前の行の値）を見せる行か。新しい行と、入力途中の赤い行。確定した行では、直している途中で前の行の値が入らないよう、見せない
  isPredictedShown: boolean
  // 入力が、帳簿にある確定した行のままか。そのままの間は、先頭が式の記号の摘要の理由を出さない（次に修正するときに出す）。
  // 新しい行からは渡さない（帳簿に無いので、そのままの行にならない）
  isUntouchedConfirmedRow?: boolean
  previous: PreviousCashbookRow | null
  // 行に入ったときに入力する欄
  initialField: CashbookField
  // 入力している行の伝票。新しい行は null（「前回の割合」を探すとき、自分の伝票は数えない）
  voucherId?: string | null
  // 入力途中の行を直すために開いたか。真なら、足りない欄と間違いが無くなるまで、離れたあとと同じ赤い行と理由を出す
  isDraftKept?: boolean
  // 画面を移って戻ったときの、相手科目・補助科目の欄の打ちかけの文字（候補から選んでいなかった文字）
  resumedTexts?: UnchosenTexts
  // ↓ を押しても何も起きない行か（下へ進めないいちばん下の行。赤くせず、カーソルも動かさない）
  isDownIgnored: () => boolean
}>()

const model = defineModel<CashbookRowInput>('input', { required: true })
// 値の入った欄があるか（tab で入った、入る予定の値も数える。薄い文字のままの行は偽）。新しい行を残すかを画面が決めるのに使う
const hasOwnInput = defineModel<boolean>('hasOwnInput', { required: true })
// 行を離れる操作（最後の欄で tab、日付の欄で shift + tab、↑、↓）。どの行へ移るかは画面が決める。field は、押したときにいた欄
const emit = defineEmits<{
  leave: [reason: RowLeaveReason, field: CashbookField]
  // return を押した（候補を選ぶ return と、最後の金額の return を除く）。必要な欄がそろっていれば、画面が行を確定して閉じる
  confirm: []
  // 補助科目を足すときに、補助科目の無い行を補助科目に入れた（画面が、行を開いたときの入力を帳簿と同じにするため）
  placed: [placed: PlacedSubAccount]
}>()

const { store } = useAppContext()

const year = computed(() => {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
})

// 行の元の伝票が個別に按分していた経費。按分一括に登録してあっても、同じ経費のままなら按分を続ける（order の回答14）。新しい行は null
const keptAllocation = computed(() => keptAllocationOf(year.value, props.voucherId ?? null))

// この行の入力中の値。行に入るたびに作り直すので、初めの値だけを受け取る
const input = ref<CashbookRowInput>({ ...model.value })

function publishOwnInput(): void {
  const keys = Object.keys(input.value) as (keyof CashbookRowInput)[]
  hasOwnInput.value = hasUnchosenText.value || keys.some((key) => (input.value[key] ?? '').trim() !== '')
}

function update(patch: Partial<CashbookRowInput>): void {
  // 相手科目を変えたら、補助科目の欄は、まだ離れていない欄に戻す（新しい科目の補助科目を選ぶ前に、赤くしないため）
  if (patch.counterpartAccountId !== undefined && patch.counterpartAccountId !== input.value.counterpartAccountId) {
    leftFields.value = new Set([...leftFields.value].filter((field) => field !== 'subAccount'))
  }
  const next = { ...input.value, ...patch }
  const isTargetChanged = patch.counterpartAccountId !== undefined || patch.subAccountId !== undefined
  // 相手科目・補助科目を打ち直している間（選び終えていない）は、割合を外さない。選び終えたときの対象で、按分を続けられるかを決める
  // 摘要など対象以外の更新でも、選び終えていなければ同じく保持する（選択の途中で摘要を直しても割合を失わない）
  const isTargetIncomplete = (next.counterpartAccountId === null || isSubAccountMissing(year.value, next.counterpartAccountId, next.subAccountId))
  // 経費・補助科目・収入を変えたら、按分一括に登録している案内を消す（新しい行の形で、出すかを決め直す）
  if (isTargetChanged || patch.incomeInput !== undefined) isBulkNoticeShown.value = false
  // 按分できない行（相手科目を経費でないものや按分一括に登録したものに変えた、収入を入れた）になったら、按分をやめる。
  // 按分一括に登録した経費に変えてやめたときは、個別に按分できない案内を出す（order の回答12）
  if (next.businessPercentInput !== null && !isTargetIncomplete && !canAllocateCashbookRow(next, year.value, keptAllocation.value)) {
    isBulkNoticeShown.value = isExpenseCashbookRow(next, year.value)
    next.businessPercentInput = null
  }
  input.value = next
  model.value = input.value
  typingField.value = currentField.value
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

// 出納帳の行の相手は、タブ自身にしない。補助科目で分けたタブでは同じ科目も選べ、補助科目の候補からタブ自身だけを外す。
// 同じ科目は、選べる補助科目がほかに無ければ、相手にできない（補助科目は必ず選ぶため）
function hasSelectableSubAccount(account: YearAccount): boolean {
  return account.id !== props.tab.accountId || account.subAccounts.some((sub) => sub.visible && !isTabAccount(props.tab, account.id, sub.id))
}

const accountItems = computed(() =>
  sortAccountsByUsage(year.value.accounts, counts.value)
    .filter((account) => canBeCounterpartAccount(props.tab, account.id) && hasSelectableSubAccount(account))
    .map(accountCandidate),
)

const subAccountItems = computed(() => {
  const accountId = input.value.counterpartAccountId
  const account = accountId === null ? null : index.value.account(accountId)
  return subAccountCandidates(account, counts.value).filter((item) => accountId === null || !isTabAccount(props.tab, accountId, item.id))
})

const descriptionItems = computed(() => {
  const office = store.office.value
  if (office === null) throw new Error('帳簿を開いていない')
  return descriptionCandidates(office.descriptions, year.value, input.value.counterpartAccountId, counts.value)
})

// 入る予定の値（新しい行と、入力途中の行だけ）
const predicted = computed(() => (props.isPredictedShown ? props.previous : null))
// 前の行の相手がタブ自身に当たるとき（既にファイルにある、両側がタブの科目の伝票の行）と、表示を外した科目のときは、入れない
const predictedCounterpart = computed(() => {
  const previous = predicted.value
  if (previous === null || previous.counterpartAccountId === null) return null
  const accountId = previous.counterpartAccountId
  const isTabItself = previous.subAccountId === null ? isTabAccount(props.tab, accountId, null) : !canBeCounterpartAccount(props.tab, accountId)
  if (isTabItself || !isVisibleEntry(year.value, accountId, null)) return null
  return accountItem(accountId)
})
// 補助科目は、相手科目が前の行と同じときだけ入れる。表示を外した補助科目と、表示を外した科目の補助科目は入れない
const predictedSubAccount = computed(() => {
  const previous = predicted.value
  if (previous === null || previous.counterpartAccountId === null || previous.subAccountId === null) return null
  const accountId = input.value.counterpartAccountId ?? previous.counterpartAccountId
  if (accountId !== previous.counterpartAccountId || isTabAccount(props.tab, accountId, previous.subAccountId)) return null
  if (!isVisibleEntry(year.value, accountId, previous.subAccountId)) return null
  return subAccountItem(accountId, previous.subAccountId)
})

// 相手科目・補助科目の欄の文字。候補から確定すると、その名前になる。打ちかけの文字は、確定するまで科目にしない
const counterpartText = ref(input.value.counterpartAccountId === null ? (props.resumedTexts?.counterpart ?? '') : accountItem(input.value.counterpartAccountId).name)
const subAccountText = ref(
  input.value.counterpartAccountId === null || input.value.subAccountId === null
    ? (props.resumedTexts?.subAccount ?? '')
    : subAccountItem(input.value.counterpartAccountId, input.value.subAccountId).name,
)

// 選んでいない欄の文字だけが変わったとき（入力の値は変わらない）。値を変えたとき（update）と同じく、打っている途中の欄にする
function publishTypedText(): void {
  typingField.value = currentField.value
  publishOwnInput()
}

function onCounterpartText(text: string): void {
  counterpartText.value = text
  subAccountText.value = ''
  if (input.value.counterpartAccountId !== null) update({ counterpartAccountId: null, subAccountId: null })
  else publishTypedText()
}

function chooseCounterpart(item: CandidateItem): void {
  counterpartText.value = item.name
  if (item.id === input.value.counterpartAccountId) return
  subAccountText.value = ''
  update({ counterpartAccountId: item.id, subAccountId: null })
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

// 帳簿にある行の、補助科目の無い相手科目の記入か（補助科目を足して前からある行を入れると、この行も入る）
function isSavedEntryOf(accountId: string): boolean {
  const saved = props.voucherId === null || props.voucherId === undefined ? undefined : year.value.vouchers.find((voucher) => voucher.id === props.voucherId)
  return saved !== undefined && saved.lines.some((line) => [line.debit, line.credit].some((entry) => entry !== null && entry.accountId === accountId && entry.subAccountId === null))
}

const adding = computed(() => {
  const accountId = input.value.counterpartAccountId
  return accountId === null ? null : subAccountAdding(store, index.value.account(accountId), () => isSavedEntryOf(accountId), (placed) => emit('placed', placed))
})

// 補助科目の欄に、選んでいない文字が残ったまま離れようとしたときの動き
const heldSubAccountText = computed(() => heldTextActionOf(input.value.counterpartAccountId === null ? null : index.value.account(input.value.counterpartAccountId)))

const counterpart = computed(() => counterpartForTab(year.value, input.value.counterpartAccountId))
// 補助科目を入れる欄か。相手科目が決まっていなければ、まだ入れる欄として扱う（金額の欄と同じ）
const hasSubAccountStop = computed(() => counterpart.value === null || counterpart.value.hasSubAccounts)
const state = computed(() => evaluateCashbookRow(input.value, year.value, keptAllocation.value))

// 相手科目・補助科目の欄に残っている、候補から選んでいない文字（入力の値には出ない）
const unchosenTexts = computed<UnchosenTexts>(() => ({
  counterpart: input.value.counterpartAccountId === null ? counterpartText.value.trim() : '',
  subAccount: input.value.subAccountId === null ? subAccountText.value.trim() : '',
}))
// そのうち、候補に無い文字。候補の名前と全部一致する文字（選んでいないだけ）は、今までどおり「入れてください」「選んでください」の理由にするので、空にする
const unknownTexts = computed<UnchosenTexts>(() => {
  const { counterpart: counterpartName, subAccount: subAccountName } = unchosenTexts.value
  return {
    counterpart: isCandidateName(accountItems.value, counterpartName) ? '' : counterpartName,
    subAccount: isCandidateName(subAccountItems.value, subAccountName) ? '' : subAccountName,
  }
})
// 候補に無い文字の残っている欄には、「入れてください」「選んでください」を重ねない
function isUnknownField(field: string): boolean {
  return (field === 'counterpart' && unknownTexts.value.counterpart !== '') || (field === 'subAccount' && unknownTexts.value.subAccount !== '')
}

// 理由を出す、足りない欄と間違い。打っている途中の欄の分は、その欄を離れるまで出さない
const shownState = computed(() => {
  const typing = typingField.value
  // 収入・支出の両方に関わる理由（足りない・両方に入っている）は 'amount' に出る。形式・範囲の間違いは、それぞれの欄に出る
  const typingAmount = typing === 'income' || typing === 'expense' ? 'amount' : null
  return {
    ...state.value,
    missing: state.value.missing.filter((field) => field !== typing && field !== typingAmount && !isUnknownField(field)),
    errors: state.value.errors.filter((error) => error.field !== typing && error.field !== typingAmount),
  }
})

// 直し終わるまで出す、赤い行の理由。出す理由が無ければ（直し終わったか、残りが打っている途中の欄だけなら）null
const keptDraft = computed(() => {
  if (!props.isDraftKept) return null
  const { fields, alert } = draftRowAlert(shownState.value, counterpart.value)
  return alert === null ? null : { fields, alert }
})
// 候補に無い文字の理由。出すのは、その欄を離れたとき（赤いままの行では、離れていなくても出す）。打っている途中の欄には出さない
const unknownAlerts = computed<CashbookAlert[]>(() => {
  const isShown = (field: 'counterpart' | 'subAccount'): boolean => typingField.value !== field && (props.isDraftKept || leftFields.value.has(field))
  const { counterpart: counterpartName, subAccount: subAccountName } = unknownTexts.value
  return [
    ...(counterpartName !== '' && isShown('counterpart') ? [{ field: 'counterpart' as const, message: unknownAccountMessage(counterpartName) }] : []),
    ...(subAccountName !== '' && isShown('subAccount') ? [{ field: 'subAccount' as const, message: heldSubAccountText.value === 'refuse' ? SUB_ACCOUNT_NOT_ALLOWED_MESSAGE : unknownSubAccountMessage(subAccountName) }] : []),
  ]
})
const alerts = computed(() => {
  const rowAlerts =
    keptDraft.value === null
      ? editingRowAlerts(shownState.value, counterpart.value, leftFields.value, props.isUntouchedConfirmedRow)
      : [keptDraft.value.alert]
  return [...rowAlerts, ...unknownAlerts.value]
})
// 行を離れる前でも赤い行にするか（補助科目を選ばずに欄を離れたときと、候補に無い文字を打って欄を離れたとき）
const isAlertedBeforeLeaving = computed(() => unknownAlerts.value.length > 0 || alerts.value.some((alert) => alert.field === 'subAccount'))
const errorFields = computed(
  () => new Set([...(keptDraft.value === null ? alerts.value : unknownAlerts.value).map((alert) => alert.field), ...(keptDraft.value?.fields ?? [])]),
)

const fieldRefs: Record<CashbookField, Readonly<ShallowRef<Focusable | null>>> = {
  businessPercent: useTemplateRef<Focusable>('percentField'),
  date: useTemplateRef<Focusable>('dateField'),
  counterpart: useTemplateRef<Focusable>('counterpartField'),
  subAccount: useTemplateRef<Focusable>('subAccountField'),
  text: useTemplateRef<Focusable>('textField'),
  income: useTemplateRef<Focusable>('incomeField'),
  expense: useTemplateRef<Focusable>('expenseField'),
}

// ---- 個別の按分（要件定義.md 5.1・5.5） ----

const allocationTarget = computed(() => {
  const accountId = input.value.counterpartAccountId
  return accountId === null ? null : { accountId, subAccountId: input.value.subAccountId }
})
// 「按分」ボタンを出す行か（相手科目が経費の、支出の行。按分一括に登録した経費の行にも出す）
const hasAllocateButton = computed(() => isExpenseCashbookRow(input.value, year.value))
// 割合の欄を開けるか（按分一括に登録していない経費か、元の伝票が同じ経費を個別に按分していた）
const canAllocate = computed(() => canAllocateCashbookRow(input.value, year.value, keptAllocation.value))

const { leftFields, currentField, typingField, markLeft, focusField, enterField, moveByTab, onKeydown, isPercentOpen, isBulkNoticeShown, breakdown, allocationNote, togglePercent, onPercentFocusout } =
  useRowEditing<CashbookField>({
    year,
    index,
    initialField: props.initialField,
    fieldRefs,
    nextField: (field, direction, isOpen) => nextCashbookField(field, direction, counterpart.value, isOpen),
    amountField: 'expense',
    percentInput: computed(() => input.value.businessPercentInput),
    allocation: computed(() => state.value.allocation),
    allocationTarget,
    hasAllocateButton,
    canAllocate,
    ownVoucherId: computed(() => props.voucherId ?? null),
    updatePercent: (businessPercentInput) => update({ businessPercentInput }),
    leave: (reason, field) => emit('leave', reason, field),
    enterKindOf: (field) => (field === 'date' ? 'date' : field === 'income' || field === 'expense' ? 'amount' : 'candidate'),
    confirm: () => emit('confirm'),
    isDownIgnored: () => props.isDownIgnored(),
  })

// 補助科目の欄に、候補から選んでいない文字が残っているか（行を離れてよいかを決める画面へ知らせる）
const hasUnchosenSubAccountText = computed(() => unchosenTexts.value.subAccount !== '')

// 相手科目・補助科目の欄に、候補から選んでいない文字が残っているか（何か入れた行として、離れたら赤い行で残す）
const hasUnchosenText = computed(() => hasUnchosenSubAccountText.value || unchosenTexts.value.counterpart !== '')

// moveByTab は、return で欄から出たあとの tab を、画面が受けて次の欄へ移すために使う
defineExpose({ enterField, moveByTab, hasUnchosenSubAccountText, hasUnchosenText, unchosenTexts, currentField })

onMounted(async () => {
  await focusField(props.initialField)
  // 画面を移って戻ったときは、打ちかけの文字の続きを打てるよう、選ばずに文字の終わりに置く
  if (props.resumedTexts !== undefined) placeCaretAtEdge('forward')
})
</script>

<template>
  <div class="r book-row editing" :class="{ draft: keptDraft !== null || isAlertedBeforeLeaving }" @keydown="onKeydown">
    <div class="n m">{{ no ?? '' }}</div>
    <div class="cell" @focusin="currentField = 'date'" @focusout="(event: FocusEvent) => isFocusKeptInside(event) || markLeft('date')">
      <DateInput
        ref="dateField"
        :model-value="input.dateInput"
        :predicted="predicted?.date ?? null"
        :previous-date="previous?.date ?? null"
        :has-error="errorFields.has('date')"
        @update:model-value="(value: string) => update({ dateInput: value })"
      />
    </div>
    <div class="cell" @focusin="currentField = 'counterpart'" @focusout="(event: FocusEvent) => isFocusKeptInside(event) || markLeft('counterpart')">
      <CandidateInput
        ref="counterpartField"
        label="相手科目"
        item-kind="勘定科目"
        :model-value="counterpartText"
        :items="accountItems"
        :predicted="predictedCounterpart"
        :is-free-text="false"
        :is-list-opened-on-focus="false"
        :has-error="errorFields.has('counterpart')"
        :is-initial-text-unchosen="input.counterpartAccountId === null"
        @update:model-value="onCounterpartText"
        @choose="chooseCounterpart"
      />
    </div>
    <div class="cell" :class="{ skipped: !hasSubAccountStop }" @focusin="currentField = 'subAccount'" @focusout="(event: FocusEvent) => isFocusKeptInside(event) || markLeft('subAccount')">
      <!-- 相手科目が変わったら作り直す（候補と、打ちかけ・確定の状態を新しい科目のものにする） -->
      <CandidateInput
        :key="input.counterpartAccountId ?? ''"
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
        :is-initial-text-unchosen="input.subAccountId === null"
        @update:model-value="onSubAccountText"
        @choose="chooseSubAccount"
        @refuse="markLeft('subAccount')"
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
    <div class="cell" @focusin="currentField = 'income'" @focusout="(event: FocusEvent) => isFocusKeptInside(event) || markLeft('income')">
      <AmountInput
        ref="incomeField"
        label="収入"
        :model-value="input.incomeInput"
        :is-stop="isAmountStop('income', counterpart)"
        :has-error="errorFields.has('income')"
        @update:model-value="(value: string) => update({ incomeInput: value })"
      />
    </div>
    <div class="cell expense-cell" @focusin="currentField = 'expense'" @focusout="(event: FocusEvent) => isFocusKeptInside(event) || markLeft('expense')">
      <AllocateButton v-if="hasAllocateButton" :is-pressed="isPercentOpen" @toggle="togglePercent" />
      <AmountInput
        ref="expenseField"
        label="支出"
        :model-value="input.expenseInput"
        :is-stop="isAmountStop('expense', counterpart)"
        :has-error="errorFields.has('expense')"
        @update:model-value="(value: string) => update({ expenseInput: value })"
      />
    </div>
    <div class="n m">{{ balance === null ? '' : formatAmount(balance) }}</div>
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
    <RowAlerts v-if="alerts.length > 0" :alerts="cashbookColumnAlerts(alerts)" />
  </div>
</template>

<style scoped>
/* 入力している行（docs/design/Main.dc.html の入力中の行） */
.editing {
  background: var(--sky-pale);
}
/* 直し終わるまで赤いままの行（離れたあとの入力途中の行と同じ色） */
.editing.draft {
  background: var(--red-pale);
}
/* 欄の枠と候補の一覧を、セルの外へはみ出させる */
.editing > .cell {
  padding: 3px 2px;
  overflow: visible;
}
/* 支出の欄の枠の中の左側に出す「按分」ボタン（tab では止まらない） */
.expense-cell {
  position: relative;
}
/* 補助科目のない相手科目では、補助科目の欄に枠を出さない（shift + tab で入ったときだけ、青い枠を出す） */
.skipped :deep(.candidate > .cell-input:not(:focus)) {
  border-color: transparent;
  box-shadow: none;
  background: transparent;
}
</style>
