<script setup lang="ts">
// 按分一括の、入力できる行（要件定義.md 5.5、docs/design/Anbun.dc.html）。登録した行と、いちばん下の新しい行で共通に使う。
// 欄は勘定科目・補助科目・事業用の割合。補助科目のない勘定科目では、補助科目の欄を通りすぎる。
// 行を離れると保存する。足りない欄や間違いのある形のまま離れたときは、赤い行で理由を出したまま残し、帳簿は変えない（登録した行は前の値のまま。画面を離れると、前の値の行に戻る）。
// ⌘⌫ で行を削除する（確認の窓は出さない）。←・→ で隣の欄、↑・↓ で上・下の行の同じ欄へ移る（出納帳と同じ。どの行へ移るかは画面が決める）。
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import { allocationTotalsOf } from '@core/closing'
import type { AllocationAmount } from '@core/closing'
import { parseAllocationPercentInput } from '@core/input'
import { NO_SUB_ACCOUNT_NAME, isExpenseAccount } from '@core/ledger'
import type { Allocation, YearAccount } from '@core/model'
import { useAppContext } from '../stores/appContext'
import CandidateInput from './CandidateInput.vue'
import type { CandidateItem } from './CandidateInput.vue'
import { accountCandidate } from './candidateItems'
import { formatAmount } from './format'
import { horizontalMove, isComposingKey, placeCaretAtEdge } from './keyboard'
import { vNumberInput } from './numberInput'
import { allocationInputErrors, allocationRejectionMessage } from './allocationMessages'
import { joinMessages } from './inputMessages'
import { isFocusKeptInside } from './outsidePress'

const props = defineProps<{
  // 登録した行。いちばん下の新しい行は null
  allocation: Allocation | null
  // 登録した行の金額。新しい行は null
  amount: AllocationAmount | null
}>()

export type AllocationField = 'account' | 'subAccount' | 'percent'

// ↑・↓ で行を出る操作。field は、押したときにいた欄
const emit = defineEmits<{ move: [direction: 'up' | 'down', field: AllocationField] }>()

const { store } = useAppContext()

const year = computed(() => {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
})

// 「（補助科目なし）」の候補の ID（補助科目の ID は空文字にならない）
const WITHOUT_SUB_ACCOUNT_ID = ''

function accountOf(accountId: string | null): YearAccount | null {
  return accountId === null ? null : (year.value.accounts.find((account) => account.id === accountId) ?? null)
}

// 勘定科目の候補。経費の勘定科目だけ（表示している勘定科目と、この行が今使っている勘定科目）
const accountItems = computed(() =>
  year.value.accounts.filter((account) => isExpenseAccount(account) && (account.visible || account.id === props.allocation?.accountId)).map(accountCandidate),
)

// ---- 入力中の値 ----

type Draft = { accountId: string | null; accountText: string; subSelection: string | null; subText: string; percentText: string }

function draftOf(allocation: Allocation | null): Draft {
  if (allocation === null) return { accountId: null, accountText: '', subSelection: null, subText: '', percentText: '' }
  const account = accountOf(allocation.accountId)
  if (account === null) throw new Error(`按分一括の行 ${allocation.id} の科目 ${allocation.accountId} が、年度の科目の一覧にありません`)
  const sub = allocation.subAccountId === null ? null : account.subAccounts.find((item) => item.id === allocation.subAccountId)
  if (allocation.subAccountId !== null && sub === undefined) throw new Error(`按分一括の行 ${allocation.id} の補助科目が、科目の補助科目の一覧にありません`)
  return {
    accountId: account.id,
    accountText: account.name,
    subSelection: sub === null || sub === undefined ? WITHOUT_SUB_ACCOUNT_ID : sub.id,
    subText: sub === null || sub === undefined ? (account.subAccounts.length > 0 ? NO_SUB_ACCOUNT_NAME : '') : sub.name,
    percentText: String(allocation.businessPercent),
  }
}

const draft = ref<Draft>(draftOf(props.allocation))
// 登録できない形のまま行を離れたか。真の間は、直し終わるまで、足りない欄・間違いの理由を出す
const isChecked = ref(false)
// 帳簿に断られた勘定科目・補助科目と、その理由。ほかの勘定科目・補助科目に変えたら出さない。
// isError が偽の理由（個別に按分しているので登録できない）は、赤くしない普通の文字で出す（要件定義.md 5.5）
const rejection = ref<{ accountId: string | null; subSelection: string | null; text: string; isError: boolean } | null>(null)
// 打っている途中の欄（離れるまで）。その欄の理由は出さない（要件定義.md 4章。出納帳・カード・振替伝票と同じ）
const typingField = ref<AllocationField | null>(null)

function clearAlert(): void {
  isChecked.value = false
  rejection.value = null
}

// 帳簿の割合が変わったとき（取り消し・やり直し・自分の保存）は、その行の値で入力中の値を置き換える
watch(
  () => props.allocation,
  (allocation) => {
    draft.value = draftOf(allocation)
    clearAlert()
  },
)

const selectedAccount = computed(() => accountOf(draft.value.accountId))
// 補助科目を選ぶ欄を出すか（表示する補助科目がある勘定科目）
const hasSubAccountStop = computed(() => (selectedAccount.value?.subAccounts.some((sub) => sub.visible || sub.id === props.allocation?.subAccountId) ?? false))

// 補助科目の候補。候補ごとに1年の合計（按分一括の表と同じ計算）を出し、「（補助科目なし）」には勘定科目でまとめることを添える（docs/design/Anbun.dc.html）
const subAccountItems = computed<CandidateItem[]>(() => {
  const account = selectedAccount.value
  if (account === null) return []
  const totalOf = allocationTotalsOf(year.value)
  const subs = account.subAccounts
    .filter((sub) => sub.visible || sub.id === props.allocation?.subAccountId)
    .map((sub) => ({ ...accountCandidate(sub), total: totalOf({ accountId: account.id, subAccountId: sub.id }) }))
  const whole = { id: WITHOUT_SUB_ACCOUNT_ID, kana: '', name: NO_SUB_ACCOUNT_NAME, note: `${account.name}をまとめて`, total: totalOf({ accountId: account.id, subAccountId: null }) }
  return [...subs, whole]
})
// 補助科目の候補の一覧の見出し
const subAccountHeading = computed(() => ({ title: `${selectedAccount.value?.name ?? ''}の補助科目`, aside: '1年の合計' }))

function onAccountText(text: string): void {
  typingField.value = 'account'
  draft.value = { ...draft.value, accountText: text, accountId: null, subSelection: null, subText: '' }
}

function chooseAccount(item: CandidateItem): void {
  if (item.id === draft.value.accountId) return
  draft.value = { ...draft.value, accountId: item.id, accountText: item.name, subSelection: null, subText: '' }
}

function onSubAccountText(text: string): void {
  typingField.value = 'subAccount'
  draft.value = { ...draft.value, subText: text, subSelection: null }
}

function chooseSubAccount(item: CandidateItem): void {
  draft.value = { ...draft.value, subSelection: item.id, subText: item.name }
}

// ---- 保存 ----

// 入力中の値から、帳簿に送る値を作る。足りない欄があれば null
function valuesOf(): { accountId: string; subAccountId: string | null } | null {
  const { accountId, subSelection } = draft.value
  if (accountId === null) return null
  if (!hasSubAccountStop.value) return { accountId, subAccountId: null }
  if (subSelection === null) return null
  return { accountId, subAccountId: subSelection === WITHOUT_SUB_ACCOUNT_ID ? null : subSelection }
}

// 足りない欄と割合の間違い
const inputErrors = computed(() => {
  const missing = valuesOf() !== null ? null : draft.value.accountId === null ? 'account' : 'subAccount'
  const percent = parseAllocationPercentInput(draft.value.percentText)
  return allocationInputErrors(missing, percent.isValid ? null : percent.error)
})
// 断られたときのままの、勘定科目・補助科目の理由。どちらかの欄を打っている間は出さない
const shownRejection = computed(() => {
  const rejected = rejection.value
  if (rejected === null || typingField.value === 'account' || typingField.value === 'subAccount') return null
  return rejected.accountId === draft.value.accountId && rejected.subSelection === draft.value.subSelection ? rejected : null
})
// 行の下に出す理由と、赤い枠にする欄。間違いが無ければ、赤くしない案内を出す
const alert = computed<{ text: string; isError: boolean; fields: readonly AllocationField[] } | null>(() => {
  const rejected = shownRejection.value
  const errors = isChecked.value ? inputErrors.value.filter((error) => error.field !== typingField.value) : []
  const texts = [...(rejected?.isError === true ? [rejected.text] : []), ...errors.map((error) => error.text)]
  if (texts.length === 0) return rejected === null ? null : { text: rejected.text, isError: false, fields: [] }
  return { text: joinMessages(texts), isError: true, fields: [...(rejected?.isError === true ? (['account', 'subAccount'] as const) : []), ...errors.map((error) => error.field)] }
})

function isErrorField(field: AllocationField): boolean {
  return alert.value?.fields.includes(field) === true
}

function isEmptyNewRow(): boolean {
  const { accountText, subText, percentText } = draft.value
  return props.allocation === null && accountText.trim() === '' && subText.trim() === '' && percentText.trim() === ''
}

function commit(): void {
  typingField.value = null
  if (isEmptyNewRow()) {
    clearAlert()
    return
  }
  const values = valuesOf()
  const percent = parseAllocationPercentInput(draft.value.percentText)
  if (values === null || !percent.isValid) {
    isChecked.value = true
    return
  }
  const operation =
    props.allocation === null
      ? ({ type: 'add', ...values, businessPercent: percent.percent } as const)
      : ({ type: 'update', id: props.allocation.id, ...values, businessPercent: percent.percent } as const)
  const result = store.changeAllocations(operation)
  if (!result.ok) {
    const text = result.reason === 'closedYear' ? null : allocationRejectionMessage(result.reason)
    const { accountId, subSelection } = draft.value
    isChecked.value = true
    rejection.value = text === null ? null : { accountId, subSelection, text, isError: result.reason !== 'individuallyAllocated' }
    return
  }
  clearAlert()
  // 新しい行は、足したら空に戻す。登録した行は、帳簿の割合が変わったときに、watch が置き換える
  if (props.allocation === null) draft.value = draftOf(null)
}

// 新しい行は、打ちかけの値を捨てて、勘定科目の欄に戻る（出納帳と同じ）
function deleteRow(): void {
  if (props.allocation === null) {
    discardInput()
    void enterField('account')
    return
  }
  store.changeAllocations({ type: 'delete', id: props.allocation.id })
}

// ---- キー ----

const root = useTemplateRef<HTMLElement>('root')

// 行の中の欄の並び。補助科目のない勘定科目では、補助科目の欄を通りすぎる
const fields = computed<AllocationField[]>(() => (hasSubAccountStop.value ? ['account', 'subAccount', 'percent'] : ['account', 'percent']))

function fieldOf(target: EventTarget | null): AllocationField | null {
  const field = (target instanceof HTMLElement ? (target.closest('[data-field]') as HTMLElement | null) : null)?.dataset.field
  return field === 'account' || field === 'subAccount' || field === 'percent' ? field : null
}

function focusField(field: AllocationField): HTMLInputElement | null {
  const input = root.value?.querySelector<HTMLInputElement>(`[data-field="${field}"] input, input[data-field="${field}"]`) ?? null
  input?.focus()
  return input
}

// tab・↑・↓ で欄に入る。中の文字は全部選ぶ。補助科目の欄が無い行で補助科目に入るときは、勘定科目に入る（出納帳と同じ）
async function enterField(field: AllocationField): Promise<void> {
  await nextTick()
  focusField(field === 'subAccount' && !hasSubAccountStop.value ? 'account' : field)?.select()
}

// ←・→ で隣の欄へ移る。行の外へは出ない
async function moveSideways(field: AllocationField, direction: 'forward' | 'backward'): Promise<void> {
  const next = fields.value[fields.value.indexOf(field) + (direction === 'forward' ? 1 : -1)]
  if (next === undefined) return
  await nextTick()
  focusField(next)
  placeCaretAtEdge(direction)
}

// tab は、勘定科目 → 補助科目（ある勘定科目だけ）→ 割合の順に進む。割合から先は、ふつうの tab で行を出る（出たときに保存する）
function onKeydown(event: KeyboardEvent): void {
  if (isComposingKey(event)) return
  if (event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && event.key === 'Backspace') {
    event.preventDefault()
    deleteRow()
    return
  }
  const field = fieldOf(event.target)
  if (field === null || event.metaKey || event.ctrlKey || event.altKey) return
  if (event.key === 'Enter' && field === 'percent') {
    event.preventDefault()
    commit()
    return
  }
  // 候補の一覧を開いている間の矢印は、候補の欄が受け持つ（ここへは届かない）
  const sideways = horizontalMove(event)
  if (sideways !== null) {
    event.preventDefault()
    void moveSideways(field, sideways)
    return
  }
  if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.shiftKey) {
    event.preventDefault()
    emit('move', event.key === 'ArrowUp' ? 'up' : 'down', field)
    return
  }
  if (event.key !== 'Tab' || event.shiftKey) return
  if (field === 'account') {
    event.preventDefault()
    void enterField(hasSubAccountStop.value ? 'subAccount' : 'percent')
  } else if (field === 'subAccount') {
    event.preventDefault()
    void enterField('percent')
  }
}

// 行が消えるときに届く focusout では保存しない（消した行をまた保存しようとしたり、切り替えた先の帳簿に前の帳簿の入力を入れたりしないため）
let isUnmounting = false
onBeforeUnmount(() => {
  isUnmounting = true
})

// 行の中の移動と、別のアプリ・ウインドウへの切り替えでは保存せず、行から出たときに保存する
function onFocusout(event: FocusEvent): void {
  if (isUnmounting) return
  if (event.target !== document.activeElement) typingField.value = null
  if (isFocusKeptInside(event)) return
  commit()
}

// まだ帳簿に送っていない入力があるか（登録した行は帳簿の値から変えた、新しい行は何か入れた）
function hasPendingInput(): boolean {
  const saved = draftOf(props.allocation)
  const { accountText, subText, percentText } = draft.value
  return accountText !== saved.accountText || subText !== saved.subText || percentText !== saved.percentText || draft.value.subSelection !== saved.subSelection
}

// まだ帳簿に送っていない入力を捨てて、帳簿の値（新しい行は空）に戻す
function discardInput(): void {
  draft.value = draftOf(props.allocation)
  typingField.value = null
  clearAlert()
}

defineExpose({ commit, hasPendingInput, discardInput, enterField })

const isRed = computed(() => alert.value?.isError === true)
</script>

<template>
  <div ref="root" class="r book-row alloc-row" :class="{ draft: isRed }" @keydown="onKeydown" @focusout="onFocusout">
    <div class="cell" data-field="account">
      <CandidateInput
        label="勘定科目"
        item-kind="勘定科目"
        :model-value="draft.accountText"
        :items="accountItems"
        :predicted="null"
        :is-free-text="false"
        :is-list-opened-on-focus="false"
        :has-error="isErrorField('account')"
        :is-initial-text-unchosen="draft.accountId === null"
        @update:model-value="onAccountText"
        @choose="chooseAccount"
      />
    </div>
    <div class="cell" data-field="subAccount">
      <CandidateInput
        v-if="hasSubAccountStop"
        :key="draft.accountId ?? ''"
        label="補助科目"
        item-kind="補助科目"
        :model-value="draft.subText"
        :items="subAccountItems"
        :predicted="null"
        :is-free-text="false"
        :is-list-opened-on-focus="true"
        :has-error="isErrorField('subAccount')"
        :is-initial-text-unchosen="draft.subSelection === null"
        :list-heading="subAccountHeading"
        @update:model-value="onSubAccountText"
        @choose="chooseSubAccount"
      />
    </div>
    <div class="n m">{{ amount === null ? '' : formatAmount(amount.total) }}</div>
    <div class="cell percent-cell">
      <input
        v-model="draft.percentText"
        v-number-input
        class="cell-input amount"
        :class="{ 'has-error': isErrorField('percent') }"
        data-field="percent"
        aria-label="事業用の割合"
        autocomplete="off"
        inputmode="numeric"
        @input="typingField = 'percent'"
      />
      <span class="m">%</span>
    </div>
    <div class="n">{{ amount === null ? '' : formatAmount(amount.business) }}</div>
    <div class="n">{{ amount === null ? '' : formatAmount(amount.private) }}</div>
    <p v-if="alert !== null" class="reason" :class="alert.isError ? 'error-text' : 'guide'" :role="alert.isError ? 'alert' : 'status'">{{ alert.text }}</p>
  </div>
</template>

<style scoped>
.alloc-row {
  position: relative;
}
.alloc-row.draft {
  background: var(--red-pale);
}
.alloc-row > .cell {
  padding: 3px 2px;
  overflow: visible;
}
.percent-cell {
  display: flex;
  align-items: center;
  gap: 4px;
}
.amount {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
/* 理由は、行の下（欄の列をまたいで）に出す。間違いは赤い理由の文（base.css の .error-text）、個別に按分しているので登録できない案内は普通の文字 */
.reason {
  grid-column: 1 / -1;
  margin: 0;
  padding: 0 8px 6px;
}
.guide {
  font-size: 12px;
}
</style>
