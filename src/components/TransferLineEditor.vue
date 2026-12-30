<script setup lang="ts">
// 振替伝票の、入力している行（要件定義.md 4章、docs/design/Furikae.dc.html の入力中の行）。
// 欄は 借方科目・補助科目・借方金額・貸方科目・補助科目・貸方金額・摘要。
// 行の値は伝票の表（TransferVoucherTable）が持ち、ここは欄の文字（打ちかけの科目の名前）だけを持つ。tab の移り先も表が決める。
import { computed, nextTick, reactive } from 'vue'
import type { TransferFieldPosition } from '@core/input'
import { counterpartForTab, countUsage, indexAccounts, sortAccountsByUsage } from '@core/ledger'
import type { TransferEntryInput, TransferLineInput } from '@core/ledger'
import type { Account, Side, Voucher } from '@core/model'
import { useAppContext } from '../stores/appContext'
import AmountInput from './AmountInput.vue'
import CandidateInput from './CandidateInput.vue'
import type { CandidateAdding, CandidateItem } from './CandidateInput.vue'
import RowAlerts from './RowAlerts.vue'
import { accountCandidate, descriptionCandidates, isCandidateName, subAccountCandidates } from './candidateItems'
import { heldTextActionOf } from './heldText'
import type { HeldTextAction } from './heldText'
import { isFocusKeptInside } from './outsidePress'
import { subAccountAdding } from './subAccountAdding'
import type { PlacedSubAccount } from './subAccountAdding'
import { transferLineAlerts } from './inputMessages'
import type { TransferAlert, UnchosenTransferText } from './inputMessages'

const props = defineProps<{
  // 伝票の中の何行目か（0から。空の行も数える）
  lineIndex: number
  line: TransferLineInput
  // 候補・名前・補助科目の欄の枠に使う科目の一覧。伝票は年度のファイルの科目、ブックマークの中身は事業所のファイルの科目（表が決める）
  accounts: readonly Account[]
  // 伝票の欄の下に出す理由（ほかの行と日付の分も含む。この行の分だけを出す）
  alerts: TransferAlert[]
  // 入力途中の伝票を直していて、まだ赤いままか
  isDraftKept: boolean
  // 補助科目の欄から、補助科目を足せるか（ブックマークの中身では足せない）
  canAddSubAccount: boolean
  // 保存してある伝票（まだ保存していない伝票とブックマークの中身は null）
  savedVoucher: Voucher | null
}>()

const emit = defineEmits<{
  // 摘要を変えた
  'update:line': [line: TransferLineInput]
  // 片側の記入（科目・補助科目・金額）を変えた。表は、表が持つ今の行に当てる
  'update:entry': [side: Side, patch: Partial<TransferEntryInput>]
  // 欄に入った・欄を離れた
  enter: [position: TransferFieldPosition]
  left: [position: TransferFieldPosition]
  // 勘定科目・補助科目の欄の文字を打った（選んでいない文字は入力の値に出ないので、打っている途中の欄を表へ知らせる）
  typing: [position: TransferFieldPosition]
  // 補助科目を足すときに、補助科目の無い行を補助科目に入れた（伝票のまだ保存していない記入も、同じ補助科目にするため）
  placed: [placed: PlacedSubAccount]
}>()

const SIDES: readonly { side: Side; name: string }[] = [
  { side: 'debit', name: '借方' },
  { side: 'credit', name: '貸方' },
]

const { store } = useAppContext()

const year = computed(() => {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
})

const index = computed(() => indexAccounts({ accounts: props.accounts }))
const counts = computed(() => countUsage(year.value))

const accountItems = computed(() => sortAccountsByUsage(props.accounts, counts.value).map(accountCandidate))

function subAccountItems(side: Side): CandidateItem[] {
  const accountId = props.line[side].accountId
  return subAccountCandidates(accountId === null ? null : index.value.account(accountId), counts.value)
}

// 帳簿にある伝票の、その勘定科目で補助科目の無い記入か。帳簿にある行でも、勘定科目を変えてまだ保存していない側は、新しい記入として扱う
function isSavedEntryOf(side: Side, accountId: string): boolean {
  return props.line.isSaved && (props.savedVoucher?.lines ?? []).some((line) => line[side]?.accountId === accountId && line[side]?.subAccountId === null)
}

// 出納帳と同じく、新しい行では足した欄に新しい補助科目を残す。保存済みの行では、前からある行の入れ先を上書きしない。
function addingOf(side: Side): CandidateAdding | null {
  const accountId = props.line[side].accountId
  if (!props.canAddSubAccount || accountId === null) return null
  return subAccountAdding(store, year.value.accounts.find((account) => account.id === accountId) ?? null, () => isSavedEntryOf(side, accountId), (placed) => onPlaced(side, placed))
}

// 補助科目の欄に、選んでいない文字が残ったまま離れようとしたときの動き（ブックマークの中身では、補助科目を足せないので留めない）
function heldSubAccountText(side: Side): HeldTextAction | null {
  const accountId = props.line[side].accountId
  return !props.canAddSubAccount || accountId === null ? null : heldTextActionOf(index.value.account(accountId))
}

// 補助科目の無い行を補助科目に入れたとき。同じ行のもう片側も同じ勘定科目で補助科目が無ければ、表がその補助科目にするので、欄の文字もその名前にする
// （足した側の欄の文字は、候補を選んだときに入る）
function onPlaced(side: Side, placed: PlacedSubAccount): void {
  const other: Side = side === 'debit' ? 'credit' : 'debit'
  const entry = props.line[other]
  if (entry.accountId === placed.accountId && entry.subAccountId === null) subAccountTexts[other] = placed.subAccountName
  emit('placed', placed)
}

// 摘要の候補に、過去に入れた摘要を出す勘定科目。借方があれば借方、無ければ貸方
const descriptionItems = computed(() => {
  const office = store.office.value
  if (office === null) throw new Error('帳簿を開いていない')
  return descriptionCandidates(office.descriptions, year.value, props.line.debit.accountId ?? props.line.credit.accountId, counts.value)
})

function accountName(entry: TransferEntryInput): string {
  return entry.accountId === null ? '' : index.value.account(entry.accountId).name
}

function subAccountName(entry: TransferEntryInput): string {
  return entry.accountId === null || entry.subAccountId === null ? '' : index.value.subAccount(entry.accountId, entry.subAccountId).name
}

// 勘定科目・補助科目の欄の文字。候補から確定すると、その名前になる。打ちかけの文字は、確定するまで科目にしない。
// 行に入るたびに作り直すので、初めの値だけを受け取る
const accountTexts = reactive<Record<Side, string>>({ debit: accountName(props.line.debit), credit: accountName(props.line.credit) })
const subAccountTexts = reactive<Record<Side, string>>({ debit: subAccountName(props.line.debit), credit: subAccountName(props.line.credit) })

// 片側の記入を変える。変えた所だけを表へ送る（表が同じ時に同じ行を変えたとき〔補助科目の無い行を入れたときなど〕に、
// この欄が受け取った前の行の値で、もう片側を戻さないため）
function updateSide(side: Side, patch: Partial<TransferEntryInput>): void {
  emit('update:entry', side, patch)
}

// 勘定科目を消す・選び直したときは、補助科目も空にする（出納帳と同じ）
function onAccountText(side: Side, text: string): void {
  accountTexts[side] = text
  subAccountTexts[side] = ''
  if (props.line[side].accountId !== null) updateSide(side, { accountId: null, subAccountId: null })
  emit('typing', positionOf('account', side))
}

function chooseAccount(side: Side, item: CandidateItem): void {
  accountTexts[side] = item.name
  if (item.id === props.line[side].accountId) return
  subAccountTexts[side] = ''
  updateSide(side, { accountId: item.id, subAccountId: null })
}

function onSubAccountText(side: Side, text: string): void {
  subAccountTexts[side] = text
  if (props.line[side].subAccountId !== null) updateSide(side, { subAccountId: null })
  emit('typing', positionOf('subAccount', side))
}

function chooseSubAccount(side: Side, item: CandidateItem): void {
  subAccountTexts[side] = item.name
  updateSide(side, { subAccountId: item.id })
}

// 手で書き換えた金額は、差額が自動で入った印を外す
function onAmount(side: Side, amountInput: string): void {
  updateSide(side, { amountInput, isAutoFilled: false })
}

function updateText(text: string): void {
  emit('update:line', { ...props.line, text })
}

// 補助科目のない勘定科目では、補助科目の欄に枠を出さない。勘定科目が決まっていなければ、まだ入れる欄として扱う
function isSubAccountSkipped(side: Side): boolean {
  return counterpartForTab({ accounts: props.accounts }, props.line[side].accountId)?.hasSubAccounts === false
}

type LineField = Exclude<TransferFieldPosition, { field: 'date' }>

function positionOf(field: 'account' | 'subAccount' | 'amount', side: Side): LineField {
  return { field, lineIndex: props.lineIndex, side }
}

const textPosition = computed<LineField>(() => ({ field: 'text', lineIndex: props.lineIndex }))

function fieldKey(position: LineField): string {
  return position.field === 'text' ? 'text' : `${position.side}/${position.field}`
}

const lineAlerts = computed(() => transferLineAlerts(props.alerts, props.lineIndex))
// 理由の出ている欄（赤い枠にする）
const errorKeys = computed(
  () => new Set(props.alerts.flatMap(({ position }) => (position.field === 'date' || position.lineIndex !== props.lineIndex ? [] : [fieldKey(position)]))),
)

type Focusable = { focus: () => void | Promise<void> }
const fields = new Map<string, Focusable>()

function setField(position: LineField, field: unknown): void {
  if (field === null) fields.delete(fieldKey(position))
  else fields.set(fieldKey(position), field as Focusable)
}

// 欄を入れ替えて描き直す（勘定科目を変えると、補助科目と金額の欄が変わる）のを待ってから移る
async function focus(position: LineField): Promise<void> {
  await nextTick()
  await fields.get(fieldKey(position))?.focus()
}

// 勘定科目・補助科目の欄に残っている、候補から選んでいない文字（入力の値には出ないので、理由を出す表へ知らせる）
const unchosenTexts = computed<UnchosenTransferText[]>(() =>
  SIDES.flatMap(({ side }) => {
    const accountText = props.line[side].accountId === null ? accountTexts[side].trim() : ''
    const subAccountText = props.line[side].subAccountId === null ? subAccountTexts[side].trim() : ''
    return [
      ...(accountText === ''
        ? []
        : [{ position: { field: 'account' as const, lineIndex: props.lineIndex, side }, text: accountText, isCandidateName: isCandidateName(accountItems.value, accountText), isNotAllowed: false }]),
      ...(subAccountText === ''
        ? []
        : [
            {
              position: { field: 'subAccount' as const, lineIndex: props.lineIndex, side },
              text: subAccountText,
              isCandidateName: isCandidateName(subAccountItems(side), subAccountText),
              isNotAllowed: heldSubAccountText(side) === 'refuse',
            },
          ]),
    ]
  }),
)

// 補助科目の欄に、候補から選んでいない文字が残っているか（行を離れてよいかを決める表へ知らせる）
const hasUnchosenSubAccountText = computed(() => unchosenTexts.value.some(({ position }) => position.field === 'subAccount'))

// 勘定科目・補助科目の欄に、候補から選んでいない文字が残っているか（新しい伝票へ進んでよいかを決める画面へ知らせる）
const hasUnchosenText = computed(() => unchosenTexts.value.length > 0)

defineExpose({ focus, hasUnchosenSubAccountText, hasUnchosenText, unchosenTexts })
</script>

<template>
  <div class="r book-row editing" :class="{ draft: isDraftKept }">
    <template v-for="{ side, name } in SIDES" :key="side">
      <!-- セルを押すと、その欄に入る（tab で止まらない金額の欄「—」も、セルのどこを押しても入力できる） -->
      <div class="cell" @click="focus(positionOf('account', side))" @focusin="emit('enter', positionOf('account', side))" @focusout="(event: FocusEvent) => isFocusKeptInside(event) || emit('left', positionOf('account', side))">
        <CandidateInput
          :ref="(field) => setField(positionOf('account', side), field)"
          :label="`${name}科目`"
          item-kind="勘定科目"
          :model-value="accountTexts[side]"
          :items="accountItems"
          :predicted="null"
          :is-free-text="false"
          :is-list-opened-on-focus="false"
          :has-error="errorKeys.has(fieldKey(positionOf('account', side)))"
          @update:model-value="(text: string) => onAccountText(side, text)"
          @choose="(item: CandidateItem) => chooseAccount(side, item)"
        />
      </div>
      <div
        class="cell"
        :class="{ skipped: isSubAccountSkipped(side) }"
        @click="focus(positionOf('subAccount', side))"
        @focusin="emit('enter', positionOf('subAccount', side))"
        @focusout="(event: FocusEvent) => isFocusKeptInside(event) || emit('left', positionOf('subAccount', side))"
      >
        <!-- 勘定科目が変わったら作り直す（候補と、打ちかけ・確定の状態を新しい科目のものにする） -->
        <CandidateInput
          :key="line[side].accountId ?? ''"
          :ref="(field) => setField(positionOf('subAccount', side), field)"
          :label="`${name}の補助科目`"
          item-kind="補助科目"
          :model-value="subAccountTexts[side]"
          :items="subAccountItems(side)"
          :predicted="null"
          :is-free-text="false"
          :is-list-opened-on-focus="true"
          :has-error="errorKeys.has(fieldKey(positionOf('subAccount', side)))"
          :adding="addingOf(side)"
          :held-text-action="heldSubAccountText(side)"
          @update:model-value="(text: string) => onSubAccountText(side, text)"
          @choose="(item: CandidateItem) => chooseSubAccount(side, item)"
          @refuse="emit('left', positionOf('subAccount', side))"
        />
      </div>
      <div
        class="cell"
        :class="{ 'auto-filled': line[side].isAutoFilled }"
        @click="focus(positionOf('amount', side))"
        @focusin="emit('enter', positionOf('amount', side))"
        @focusout="(event: FocusEvent) => isFocusKeptInside(event) || emit('left', positionOf('amount', side))"
      >
        <AmountInput
          :ref="(field) => setField(positionOf('amount', side), field)"
          :label="`${name}金額`"
          :model-value="line[side].amountInput"
          :is-stop="line[side].accountId !== null"
          :has-error="errorKeys.has(fieldKey(positionOf('amount', side)))"
          @update:model-value="(value: string) => onAmount(side, value)"
        />
      </div>
    </template>
    <div class="cell" @click="focus(textPosition)" @focusin="emit('enter', textPosition)" @focusout="(event: FocusEvent) => isFocusKeptInside(event) || emit('left', textPosition)">
      <CandidateInput
        :ref="(field) => setField(textPosition, field)"
        label="摘要"
        item-kind="摘要"
        :model-value="line.text"
        :items="descriptionItems"
        :predicted="null"
        :is-free-text="true"
        :is-list-opened-on-focus="false"
        @update:model-value="updateText"
        @choose="(item: CandidateItem) => updateText(item.name)"
      />
    </div>
    <RowAlerts v-if="lineAlerts.length > 0" :alerts="lineAlerts" />
  </div>
</template>

<style scoped>
/* 入力している行（docs/design/Furikae.dc.html の入力中の行） */
.editing {
  background: var(--sky-pale);
}
/* 直し終わるまで赤いままの伝票の行 */
.editing.draft {
  background: var(--red-pale);
}
/* 欄の枠と候補の一覧を、セルの外へはみ出させる */
.editing > .cell {
  padding: 3px 2px;
  overflow: visible;
}
/* 補助科目のない勘定科目では、補助科目の欄に枠を出さない（shift + tab で入ったときだけ、青い枠を出す） */
.skipped :deep(.candidate > .cell-input:not(:focus)) {
  border-color: transparent;
  box-shadow: none;
  background: transparent;
}
/* 差額が自動で入った金額（紫の数字） */
.auto-filled :deep(.cell-input) {
  color: var(--purple-text);
}
</style>
