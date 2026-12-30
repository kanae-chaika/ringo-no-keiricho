<script setup lang="ts">
// 振替伝票の表（日付・行・合計。要件定義.md 4章・5.4、docs/design/Furikae.dc.html）。振替伝票の画面と、出納帳でその場で開く表示で使う。
// ブックマークの設定の画面（docs/design/InputStates.dc.html の19）でも、行の入力にこの表を使う（isBookmarkContent）。
// 入力している1行だけを欄にし、ほかの行は文字で出す。合計・差額・足りない欄・tab の移り先・差額の自動入力・行の削除は core の計算を使う。
// 表の下は、合計・差額の文・ボタンの3段。差額の文は、貸借が合っていないときだけ赤文字で出す（段の高さは、出ていないときも空けておく）。
// 入力の値は v-model で置く側へ渡す。保存は、伝票を離れたとき（leave）と、最後の摘要で tab を押したとき（register）に、置く側が行う。
// 入力している最中は赤くせず、足りない欄の理由も出さない（一度離れた欄の間違いだけを出す）。伝票を離れたあとの入力途中の伝票は、表を赤くして理由を出す。
import { computed, nextTick, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { nextTransferField, parseAmountInput } from '@core/input'
import type { TransferFieldPosition } from '@core/input'
import {
  evaluateTransferVoucher,
  fillBalancingAmount,
  hasTransferLineContent,
  indexAccounts,
  isRecordedTransferLineRemoval,
  isSameTransferInput,
  removeTransferLine,
  transferInputFromVoucher,
  transferLinesForTab,
  withSavedLineMarks,
  isTransferLineComplete,
  placeTransferInput,
  withTrailingBlankLine,
} from '@core/ledger'
import type { TransferEntryInput, TransferLineInput, TransferVoucherInput } from '@core/ledger'
import type { Account, Side, Voucher } from '@core/model'
import { useAppContext } from '../stores/appContext'
import DateInput from './DateInput.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import RowAlerts from './RowAlerts.vue'
import TransferLineEditor from './TransferLineEditor.vue'
import type { PlacedSubAccount } from './subAccountAdding'
import { formatAmount, formatMonthSlashDay } from './format'
import { draftTransferAlerts, editingTransferAlerts, transferDifferenceMessage, transferLineAlerts, withUnknownTransferTexts } from './inputMessages'
import type { TransferAlert, UnchosenTransferText } from './inputMessages'
import { horizontalMove, isChoosingEnter, isComposingKey, placeCaretAtEdge, selectFocusedText } from './keyboard'
import { isFocusKeptInside } from './outsidePress'

// 伝票の5つ（no・savedVoucher・isReadOnly・isSavedDraft・previousDate）は、伝票を出す側（振替伝票の画面・出納帳）が渡す。
// ブックマークの中身を入れる表（isBookmarkContent）は伝票を持たないので、渡さず既定の値（無い・偽）にする
const props = withDefaults(
  defineProps<{
    // 伝票番号。新しい伝票と、帳簿に入る前の入力途中の伝票は null
    no?: number | null
    // 保存してある伝票（行を消すと訂正・削除の履歴に残るかを、この伝票と比べて決める）。まだ保存していない新しい伝票は null
    savedVoucher?: Voucher | null
    // 見るだけの伝票か（手で修正できない伝票と、確定済みの年度）
    isReadOnly?: boolean
    // 保存してある伝票が、入力途中の伝票か（まだ保存していない伝票は偽）
    isSavedDraft?: boolean
    // 前の伝票・前の行の日付（保存形式）。日付が空のまま tab を押したときに入る値と、+・- の基準。無ければ null
    previousDate?: string | null
    // 置く側が、この伝票を消す確認の窓を出しているか（伝票全体を消せる振替伝票の画面だけが渡す）
    isConfirmingVoucherDeletion?: boolean
    // ブックマークの中身を入れる表か（ブックマークの設定の画面だけが渡す）。日付・番号・決算整理の印・合計を出さず、
    // 上の段と下の段は置く側が slot（bar・footer）で入れる。足りない欄の理由と、入力途中の赤は出さない。
    // 科目は事業所のファイル（office.json）の科目から引く（ブックマークの参照先。保存形式.md 3.3）
    isBookmarkContent?: boolean
    // 置く側が決めた、欄の下に出す理由（ブックマークの設定の画面の、保存できない理由）
    extraAlerts?: readonly TransferAlert[]
    // 入力が、帳簿にあるブックマークの中身のままか（ブックマークの設定の画面だけが渡す）
    isUntouchedSavedBookmark?: boolean
    // 伝票の外の、フォーカスが移っても伝票を離れない所か（出納帳だけが渡す。伝票を開いている行。行を押すと、置く側が click で閉じる）。
    // 離れないので、入力をやめず、欄に打った文字も、置く側が閉じるまで残る
    isKeptOnFocusTo?: (target: Node) => boolean
  }>(),
  {
    no: null,
    savedVoucher: null,
    isReadOnly: false,
    isSavedDraft: false,
    previousDate: null,
    isConfirmingVoucherDeletion: false,
    isBookmarkContent: false,
    isUntouchedSavedBookmark: false,
  },
)

const model = defineModel<TransferVoucherInput>('input', { required: true })

const emit = defineEmits<{
  // 伝票の欄から、伝票の外へフォーカスが移った
  leave: []
  // 最後の摘要で tab を押した
  register: []
  // 最初の欄（日付。日付の欄が無ければ1行目の借方科目）で shift + tab か ↑ を押した。置く側が、表の前の欄・行へ移す。
  // どちらのキーかも渡す（出納帳では、shift + tab は上の行の最後の欄、↑ は日付へ移る）
  leaveBackward: [key: 'shiftTab' | 'up']
  // いちばん下の行で ↓ を押した。置く側が、表の下の行へ移す
  leaveForward: []
  // 必要な欄のそろった伝票で return を押した（候補を選ぶ return と、候補を開く return を除く）。出納帳が、確定して閉じる
  confirm: []
  // 補助科目を足すときに、補助科目の無い行を補助科目に入れた
  placed: [placed: PlacedSubAccount]
}>()

defineSlots<{
  // 日付の前と、番号の後ろ（前の伝票・次の伝票のボタン）、右端（枚数）。置く側が要るものだけを入れる
  previous?: () => unknown
  next?: () => unknown
  count?: () => unknown
  // 表のいちばん下の段（「新規伝票」「複製」「削除」）
  actions?: () => unknown
  // ブックマークの中身を入れる表の、上の段（日付の段の代わり）と下の段（合計の段の代わり）
  bar?: () => unknown
  footer?: () => unknown
}>()

const COLUMN_LABELS = ['借方科目', '補助科目', '借方金額', '貸方科目', '補助科目', '貸方金額', '摘要']
const AMOUNT_COLUMNS: ReadonlySet<number> = new Set([2, 5])
// 表の列の幅（docs/design/Furikae.dc.html の .c）
const COLUMNS_STYLE = {
  '--book-columns': 'minmax(104px,138px) minmax(80px,99px) 100px minmax(104px,138px) minmax(80px,99px) 100px minmax(120px,178px)',
}

type LineField = Exclude<TransferFieldPosition, { field: 'date' }>

// 行のセルの並び。押したセルの欄から入力を始める
function cellFields(lineIndex: number): LineField[] {
  return [
    { field: 'account', lineIndex, side: 'debit' },
    { field: 'subAccount', lineIndex, side: 'debit' },
    { field: 'amount', lineIndex, side: 'debit' },
    { field: 'account', lineIndex, side: 'credit' },
    { field: 'subAccount', lineIndex, side: 'credit' },
    { field: 'amount', lineIndex, side: 'credit' },
    { field: 'text', lineIndex },
  ]
}

const { store } = useAppContext()

const year = computed(() => {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
})

// 科目を引く一覧。ブックマークの中身は事業所のファイルの科目、伝票は年度のファイルの科目
const accounts = computed<readonly Account[]>(() => {
  if (!props.isBookmarkContent) return year.value.accounts
  if (store.office.value === null) throw new Error('帳簿を開いていない')
  return store.office.value.accounts
})

const index = computed(() => indexAccounts({ accounts: accounts.value }))

// いまの入力。欄のキーの処理は、置く側の描き直しを待たずに続けて値を読むので、ここにも持つ。置く側が入れ替えたら（保存のあと、別の伝票）合わせる
const input = shallowRef(model.value)
watch(
  model,
  (next) => {
    input.value = next
  },
  { flush: 'sync' },
)

// 入力している最中か（伝票の欄にフォーカスがある、または欄の値を変えた）
const isEditing = ref(false)
// 入力している行（欄を出している行）。日付だけを入力しているときと、入力していないときは null
const activeLine = ref<number | null>(null)
// フォーカスのある欄
const currentField = shallowRef<TransferFieldPosition | null>(null)
// 一度離れた欄。間違いの理由は、欄を離れてから出す
const leftFields = ref<ReadonlySet<string>>(new Set())
// 入力途中の伝票を直すために開いたか（startAtProblem）。真の間は、入力していても、直し終わるまで赤いまま理由を出す
const isDraftKept = ref(false)
// 打っている途中の欄（離れるまで。打ちかけの日付や金額を、間違いとして出さないため）
const typingKey = ref<string | null>(null)
// 入力の行を作り直すための番号（別の伝票に替わったときと、行を消したとき）
const lineVersion = ref(0)

function update(next: TransferVoucherInput): void {
  // 打っている途中の欄は、値より先に決める（値が変わったときに、打っている途中かを見て差額の文を出すかを決めるため）
  typingKey.value = currentField.value === null ? null : fieldKey(currentField.value)
  input.value = withTrailingBlankLine(withSavedLineMarks(year.value, props.savedVoucher, next))
  model.value = input.value
  isEditing.value = true
}

const state = computed(() => evaluateTransferVoucher(input.value, year.value))
const hasDateField = computed(() => !props.isReadOnly && !input.value.isClosing && !props.isBookmarkContent)
// 入力が、保存してある伝票を出したときのままか。帳簿にある確定した伝票は、今の決まりで確定できない中身（先頭が式の記号の摘要）でも、
// 出しただけでは入力途中に戻さないので、保存してある伝票の状態で決める（要件定義.md 4章「確定と間違い」）
const isUntouchedSavedVoucher = computed(
  () => props.savedVoucher !== null && isSameTransferInput(transferInputFromVoucher(props.savedVoucher), input.value),
)
// 伝票を離れたあとの入力途中の伝票（赤くして、理由を出す）。
// 日付も行も無いまま保存した入力途中の伝票は、入力からは空の新しい伝票と見分けられないので、保存してある伝票の状態も見る
const isDraftShown = computed(
  () =>
    !props.isBookmarkContent &&
    (isEditing.value
      ? isDraftKept.value && !state.value.canConfirm
      : props.isSavedDraft || (!isUntouchedSavedVoucher.value && !state.value.canConfirm && !state.value.isEmpty)),
)

// 借方と貸方の両方に金額が入っているか
const hasBothAmounts = computed(() => (['debit', 'credit'] as const).every((side) => input.value.lines.some((line) => line[side].amountInput.trim() !== '')))
// 差額の文を出し始める場面か。両方に金額があって合っていない（金額を打っている間は除く）か、伝票を離れた・「新規伝票」などで止まったあと
const isDifferenceDue = computed(() => {
  if (props.isBookmarkContent || state.value.difference === 0) return false
  const isTypingAmount = typingKey.value?.endsWith('/amount') === true
  return isDraftShown.value || (hasBothAmounts.value && !isTypingAmount)
})
// 差額の文を一度出したか。出したあとは、金額を直している間も出したままにする（差額を見ながら直せるように）。別の伝票に替えたら戻す
const hasShownDifference = ref(false)
watch(
  isDifferenceDue,
  (isDue) => {
    if (isDue) hasShownDifference.value = true
  },
  { immediate: true, flush: 'sync' },
)
// 合計の下に出す差額の文。貸借が合っているときと、まだ出す場面でないときは null
const differenceMessage = computed(() =>
  state.value.difference !== 0 && (isDifferenceDue.value || hasShownDifference.value) ? transferDifferenceMessage(state.value.difference) : null,
)

function fieldKey(position: TransferFieldPosition): string {
  if (position.field === 'date') return 'date'
  return position.field === 'text' ? `${position.lineIndex}/text` : `${position.lineIndex}/${position.side}/${position.field}`
}

// 入力している行の科目・補助科目の欄に残っている、候補から選んでいない文字（候補の名前と全部一致する文字も含む）。ブックマークの中身では、理由を出さない。
// 文字のある行・側を見分けるのに使う（draftTransferAlerts）
const unchosenTexts = computed<readonly UnchosenTransferText[]>(() => (props.isBookmarkContent ? [] : (lineEditor.value?.unchosenTexts ?? [])))

// そのうちの、候補に無い文字。「ありません」の理由にする（withUnknownTransferTexts）。
// 候補の名前と全部一致する文字（選んでいないだけ）は、今までどおり「入れてください」「選んでください」の理由にするので、ここに入れない
const unknownTexts = computed<readonly UnchosenTransferText[]>(() => unchosenTexts.value.filter((unchosen) => !unchosen.isCandidateName))

function isTypingField(position: TransferFieldPosition): boolean {
  return isEditing.value && fieldKey(position) === typingKey.value
}
// 一度離れた欄か（打ち直している途中を除く）
function isLeftField(position: TransferFieldPosition): boolean {
  return leftFields.value.has(fieldKey(position)) && !isTypingField(position)
}

const fieldAlerts = computed(() => {
  if (isDraftShown.value) {
    return withUnknownTransferTexts(draftTransferAlerts(state.value, unchosenTexts.value, isTypingField), unknownTexts.value, (position) => !isTypingField(position))
  }
  if (!isEditing.value) return []
  // 帳簿にある確定した伝票・ブックマークの中身のままの間は、先頭が式の記号の摘要の理由を出さない（次に修正するときに出す）
  const isUntouchedConfirmedContent = (isUntouchedSavedVoucher.value && !props.isSavedDraft) || props.isUntouchedSavedBookmark
  // ブックマークの中身は、補助科目を決めずに保存できるので、選ばずに離れた理由を出さない
  const editingState = props.isBookmarkContent ? { ...state.value, missing: [] } : state.value
  return withUnknownTransferTexts(editingTransferAlerts(editingState, isLeftField, isUntouchedConfirmedContent), unknownTexts.value, isLeftField)
})

// 置く側の理由も、同じ欄の下に出す。同じ欄に同じ文言の理由は、1つだけ出す
const alerts = computed(() => {
  if (props.extraAlerts === undefined) return fieldAlerts.value
  const extra = props.extraAlerts.filter(
    (alert) => !fieldAlerts.value.some((shown) => fieldKey(shown.position) === fieldKey(alert.position) && shown.message === alert.message),
  )
  return [...fieldAlerts.value, ...extra]
})
// 伝票の表の背景を赤くするか。入力途中の伝票でも、出す理由が打っている途中の欄の分だけだった間は、赤くしない
const isDraftRed = computed(() => isDraftShown.value && (typingKey.value === null || alerts.value.length > 0 || differenceMessage.value !== null))
// 伝票を離れる前でも赤くする行か（補助科目を選ばずに欄を離れた行と、候補に無い文字を打って欄を離れた行）
function isLineAlerted(lineIndex: number): boolean {
  if (unknownTexts.value.some(({ position }) => position.lineIndex === lineIndex && isLeftField(position))) return true
  return alerts.value.some(({ position }) => position.field === 'subAccount' && position.lineIndex === lineIndex)
}
const dateAlerts = computed(() => alerts.value.filter((alert) => alert.position.field === 'date'))

const lastContentIndex = computed(() => input.value.lines.map(hasTransferLineContent).lastIndexOf(true))

// 表に出す行。入力には、いちばん下にいつも空の行があるが、そこへ移るまでは出さない（空の欄の行を並べない）。
// 中身のある行が1つも無ければ、最初の行を出す。見るだけの伝票では、空の行を出さない
const lines = computed(() =>
  input.value.lines
    .map((line, lineIndex) => ({ line, lineIndex }))
    .filter(({ line, lineIndex }) =>
      props.isReadOnly
        ? hasTransferLineContent(line)
        : lineIndex <= Math.max(0, lastContentIndex.value) || lineIndex === activeLine.value,
    ),
)

// 見出しの日付。決算整理の伝票は、いつも12月31日
const dateText = computed(() => (input.value.isClosing ? formatMonthSlashDay(`${year.value.year}-12-31`) : input.value.dateInput))

function accountName(entry: TransferEntryInput): string {
  return entry.accountId === null ? '' : index.value.account(entry.accountId).name
}

function subAccountName(entry: TransferEntryInput): string {
  return entry.accountId === null || entry.subAccountId === null ? '' : index.value.subAccount(entry.accountId, entry.subAccountId).name
}

// 読めた金額はカンマ区切りで、読めない金額は入れた文字のまま出す
function amountText(entry: TransferEntryInput): string {
  const result = parseAmountInput(entry.amountInput)
  return result.isValid ? formatAmount(result.amount) : entry.amountInput
}

function cellTexts(line: TransferLineInput): { text: string; isAutoFilled: boolean }[] {
  const sideTexts = (entry: TransferEntryInput) => [
    { text: accountName(entry), isAutoFilled: false },
    { text: subAccountName(entry), isAutoFilled: false },
    { text: amountText(entry), isAutoFilled: entry.isAutoFilled },
  ]
  return [...sideTexts(line.debit), ...sideTexts(line.credit), { text: line.text, isAutoFilled: false }]
}

// いちばん下の空の行か（押す前から、入力できる欄に枠を出す）
function isBlankLine(line: TransferLineInput): boolean {
  return !props.isReadOnly && !hasTransferLineContent(line)
}

function lineEntryLabel(line: TransferLineInput, lineIndex: number): string {
  return isBlankLine(line) ? '新しい行を入力' : `${lineIndex + 1}行目を修正`
}

type Focusable = { focus: () => void }
const dateField = useTemplateRef<Focusable>('dateField')
type LineEditor = { focus: (position: LineField) => Promise<void>; hasUnchosenSubAccountText: boolean; hasUnchosenText: boolean; unchosenTexts: UnchosenTransferText[] }
const lineEditor = shallowRef<LineEditor | null>(null)

// 下の行から上の行へ移ると、新しい行の部品が届いたあとに、前の行の部品が消えた知らせ（null）が届く。
// 前の行の知らせで新しい行の部品を消さないように、どの行の部品かも持つ
let lineEditorIndex: number | null = null

function setLineEditor(lineIndex: number, editor: unknown): void {
  if (editor === null && lineEditorIndex !== lineIndex) return
  lineEditorIndex = editor === null ? null : lineIndex
  lineEditor.value = editor as LineEditor | null
}

// 欄へ移る。行の欄は、その行を入力の行にして、描き直しを待ってから移る
async function focusField(position: TransferFieldPosition): Promise<void> {
  isEditing.value = true
  if (position.field === 'date') {
    await nextTick()
    dateField.value?.focus()
    return
  }
  activeLine.value = position.lineIndex
  await nextTick()
  await lineEditor.value?.focus(position)
}

// tab・↑・↓ などのキーで欄に入る。中の文字は全部選ぶ
async function enterField(position: TransferFieldPosition): Promise<void> {
  await focusField(position)
  selectFocusedText()
}

function markLeft(position: TransferFieldPosition): void {
  typingKey.value = null
  const key = fieldKey(position)
  if (!leftFields.value.has(key)) leftFields.value = new Set([...leftFields.value, key])
}

function stopEditing(): void {
  isEditing.value = false
  isDraftKept.value = false
  activeLine.value = null
  currentField.value = null
}

// 置く側が、別の伝票に替えたあと（isStartingInput が真なら、最初の欄から入力を始める）と、フォーカスを移さずに伝票を離れたあとに呼ぶ。
// keepsDraft が真なら、直すために開いた入力途中の伝票の、赤い表示と理由を残す（打ちかけの変更だけを捨てたとき）。
// 最初の欄は日付。決算整理の伝票は日付を変えられないので、借方科目。見るだけの伝票では、入力を始めない
async function reset(isStartingInput: boolean, keepsDraft = false): Promise<void> {
  const isKept = keepsDraft && isDraftKept.value
  pendingRemovalLine.value = null
  leftFields.value = new Set()
  lineVersion.value += 1
  stopEditing()
  isDraftKept.value = isKept
  typingKey.value = null
  // 日付の欄は作り直さないので、カーソルが残っていれば、いまの欄も日付のままにする（tab と矢印で移れるように）
  const focused = document.activeElement
  if (focused instanceof HTMLInputElement && dateArea.value?.contains(focused) === true) currentField.value = { field: 'date' }
  // 置く側が替えた入力が届くのを待ってから、差額の文と最初の欄を決める
  await nextTick()
  // 伝票を離れただけなら、出ている差額の文を残す。別の伝票に替えたあとは、その伝票で出す場面かで決め直す
  hasShownDifference.value = isDifferenceDue.value
  if (!isStartingInput || props.isReadOnly) return
  await enterField(input.value.isClosing ? { field: 'account', lineIndex: 0, side: 'debit' } : { field: 'date' })
}

// 帳票の「行を見る」などで開いた入力途中の伝票を、赤いまま理由を出して、最初の直す欄から入力を始める。
// 入力途中の伝票から、新しい伝票へ進もうとしたときも同じ。
// 直す欄が無いとき（貸借だけが合わない）は、どの欄を直すかが決まらないので、欄を移さずに、赤い表示と理由だけを出す
async function startAtProblem(): Promise<void> {
  if (props.isReadOnly) return
  isDraftKept.value = true
  typingKey.value = null
  const first = withUnknownTransferTexts(draftTransferAlerts(state.value, unchosenTexts.value), unknownTexts.value, () => true).at(0)
  if (first === undefined) return
  await focusField(first.position)
}

function updateLine(lineIndex: number, line: TransferLineInput): void {
  // 勘定科目を変えた側の補助科目の欄は、まだ離れていない欄に戻す（新しい科目の補助科目を選ぶ前に、赤くしないため）
  const current = input.value.lines[lineIndex]
  const changedKeys = (['debit', 'credit'] as const)
    .filter((side) => line[side].accountId !== current[side].accountId)
    .map((side) => fieldKey({ field: 'subAccount', lineIndex, side }))
  if (changedKeys.some((key) => leftFields.value.has(key))) leftFields.value = new Set([...leftFields.value].filter((key) => !changedKeys.includes(key)))
  update({ ...input.value, lines: input.value.lines.map((current, at) => (at === lineIndex ? line : current)) })
}

// 行の片側の記入を変える。表が持つ今の行に当てる（同じ行のもう片側は、今の値のまま残す）。
// 人が科目・補助科目・金額を変えた側は、科目も金額も無いまま保存された側の印（isSavedBlank）を外す。
// 値の変わらない選び直し（同じ補助科目を選ぶなど）では、印を残す
function updateEntry(lineIndex: number, side: Side, patch: Partial<TransferEntryInput>): void {
  const line = input.value.lines[lineIndex]
  const current = line[side]
  const next = { ...current, ...patch }
  const isChanged = next.accountId !== current.accountId || next.subAccountId !== current.subAccountId || next.amountInput !== current.amountInput
  updateLine(lineIndex, { ...line, [side]: { ...next, isSavedBlank: isChanged ? false : current.isSavedBlank } })
}

// 補助科目の無い行を補助科目に入れたとき、伝票の同じ勘定科目の、補助科目の無い記入も、その補助科目にする（保存すると、帳簿の行と同じになる）
// 伝票を出す側にも知らせる（出したときの入力を、帳簿と同じにするため）
function placeEntries(placed: PlacedSubAccount): void {
  update(placeTransferInput(input.value, placed))
  emit('placed', placed)
}

// 押した位置のセルの欄。セルの外なら借方科目
function fieldAt(lineIndex: number, event: MouseEvent): LineField {
  const fields = cellFields(lineIndex)
  const cell = (event.target as Element).closest('.book-row > div')
  const at = cell === null ? -1 : Array.from(cell.parentElement?.children ?? []).indexOf(cell)
  return fields[at] ?? fields[0]
}

function onLineClick(lineIndex: number, event: MouseEvent): void {
  if (props.isReadOnly) return
  void focusField(fieldAt(lineIndex, event))
}

function onFieldsFocusin(event: FocusEvent): void {
  isEditing.value = true
  // 行に入るボタンにフォーカスがあるときは、tab を欄の移動に使わない
  if (!(event.target instanceof HTMLInputElement)) currentField.value = null
}

// フォーカスが伝票の欄の外の要素へ移ったら、伝票を離れたとみなす（移り先が無いとき＝ウインドウを離れたときなどは、離れない）
const dateArea = useTemplateRef<HTMLElement>('dateArea')
const lineArea = useTemplateRef<HTMLElement>('lineArea')

// 削除の確認の窓（行の窓と、置く側の伝票の窓）を出している間は、フォーカスが窓へ移っても離れない
// （離れると保存し、「やめる」でも帳簿が変わるため。「やめる」では、入力していた欄に戻る）
function onFieldsFocusout(event: FocusEvent): void {
  if (isConfirmingRemoval.value || props.isConfirmingVoucherDeletion) return
  const target = event.relatedTarget
  if (!(target instanceof Node)) return
  if (dateArea.value?.contains(target) === true || lineArea.value?.contains(target) === true) return
  if (props.isKeptOnFocusTo?.(target) === true) return
  stopEditing()
  emit('leave')
}

// 削除の確認の窓を出している、消す行（窓を出していなければ null）
const pendingRemovalLine = ref<number | null>(null)
const isConfirmingRemoval = computed(() => pendingRemovalLine.value !== null)

// 入力している行を消す。中身のある行が1つも残らなくなるときは消さない。
// 消すと保存してある伝票が変わり、訂正・削除の履歴に残る行は、確認の窓を出してから消す
function removeActiveLine(): void {
  const lineIndex = activeLine.value
  if (lineIndex === null) return
  if (isRecordedTransferLineRemoval(year.value, props.savedVoucher, input.value, lineIndex)) {
    pendingRemovalLine.value = lineIndex
    return
  }
  removeLine(lineIndex)
}

// 確認の窓の「削除」
function confirmRemoval(): void {
  const lineIndex = pendingRemovalLine.value
  if (lineIndex === null) return
  pendingRemovalLine.value = null
  removeLine(lineIndex)
}

// 確認の窓の「やめる」。行は消さず、入力していた欄に戻る（戻すのは窓）
function cancelRemoval(): void {
  pendingRemovalLine.value = null
}

function removeLine(lineIndex: number): void {
  const next = removeTransferLine(input.value, lineIndex)
  if (next === input.value) return
  update(next)
  // 欄は行の番号で見分けるので、残すと、繰り上がった行の欄を打っている途中とみなしてしまう
  typingKey.value = null
  leftFields.value = new Set()
  lineVersion.value += 1
  void focusField({ field: 'account', lineIndex: Math.min(lineIndex, input.value.lines.length - 1), side: 'debit' })
}

// ↑・↓ で移る欄。すぐ上・下の行の同じ欄（補助科目の無い側の補助科目からは、科目）。1行目の上は日付。
// 表の外へ出るときは 'above'・'below'。空の行の下には、中身のある行があるときだけ進む（空の行が2つ以上続くことがあるため）
function verticalTarget(position: TransferFieldPosition, step: 1 | -1): TransferFieldPosition | 'above' | 'below' {
  if (position.field === 'date') return step === 1 ? { field: 'account', lineIndex: 0, side: 'debit' } : 'above'
  const { lines } = input.value
  const lineIndex = position.lineIndex + step
  if (lineIndex < 0) return hasDateField.value ? { field: 'date' } : 'above'
  if (step === 1 && position.lineIndex === lastContentIndex.value && !canLeaveLastLine()) return 'below'
  if (step === 1 && (lineIndex >= lines.length || !lines.slice(position.lineIndex).some(hasTransferLineContent))) return 'below'
  if (position.field !== 'subAccount') return { ...position, lineIndex }
  const account = transferLinesForTab({ accounts: accounts.value }, input.value)[lineIndex][position.side]
  return { ...position, lineIndex, field: account?.hasSubAccounts === true ? 'subAccount' : 'account' }
}

function moveVertically(position: TransferFieldPosition, step: 1 | -1): void {
  const target = verticalTarget(position, step)
  if (target === 'above') emit('leaveBackward', 'up')
  else if (target === 'below') emit('leaveForward')
  else void enterField(target)
}

// ←・→ で隣の欄へ移る。行の外へは出ない
async function moveSideways(position: TransferFieldPosition, direction: 'forward' | 'backward'): Promise<void> {
  const next = nextTransferField(position, direction, transferLinesForTab({ accounts: accounts.value }, input.value))
  if (next === null || next === 'register' || next.field === 'date' || position.field === 'date' || next.lineIndex !== position.lineIndex) return
  await focusField(next)
  placeCaretAtEdge(direction)
}

// 中身のあるいちばん下の行の、入力がそろっているか（そろうまでは、下の空の行へ移らない）。
// 帳簿にある確定した伝票は、開いただけなら、今の決まりでそろっていなくても移れる
function canLeaveLastLine(): boolean {
  const hasUnchosenText = lineEditor.value?.hasUnchosenSubAccountText === true
  if (props.savedVoucher?.draft === false && isUntouchedSavedVoucher.value && !hasUnchosenText) return true
  return isTransferLineComplete(year.value, input.value.lines[lastContentIndex.value], props.isBookmarkContent)
}

// 中身のあるいちばん下の行の、最後の欄の tab で移る先。
// 書きかけの行なら、同じ行の先頭（出納帳と同じ）。貸借が合っていれば登録。合っていなければ（とブックマークの中身では）、下の空の行
function targetAfterLastText(lineIndex: number): TransferFieldPosition | 'register' {
  if (!canLeaveLastLine()) return { field: 'account', lineIndex, side: 'debit' }
  if (!props.isBookmarkContent && state.value.difference === 0) return 'register'
  return { field: 'account', lineIndex: lineIndex + 1, side: 'debit' }
}

// return で確定してよい伝票か。必要な欄がそろっているか、帳簿にある確定した伝票を開いただけのとき
function canConfirmByEnter(): boolean {
  if (lineEditor.value?.hasUnchosenText === true) return false
  return state.value.canConfirm || (props.savedVoucher?.draft === false && isUntouchedSavedVoucher.value)
}

function onEnter(event: KeyboardEvent, position: TransferFieldPosition): void {
  if (!(event.target instanceof HTMLInputElement) || event.shiftKey || event.repeat || isChoosingEnter(event)) return
  // 空の科目・補助科目・摘要では、欄の部品が候補を全部出す
  if (position.field !== 'date' && position.field !== 'amount' && event.target.value.trim() === '') return
  if (canConfirmByEnter()) emit('confirm')
}

// 欄の部品が tab で値を確定したあと（キーは欄から表へ伝わる）、次の欄へ移す。command + delete は、入力している行を消す。
// 矢印は、上下左右の欄へ移す（候補の一覧が開いている間の ↑・↓ は、候補の欄が使い、ここへ伝わらない）
function onKeydown(event: KeyboardEvent): void {
  // 日本語の変換中のキー（変換の確定の return など）は扱わない
  if (isComposingKey(event) || props.isReadOnly) return
  if (event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && event.key === 'Backspace' && activeLine.value !== null) {
    // 日付の欄では、行を消さない（欄の文字を消すキーとして使う）
    if (currentField.value?.field === 'date') return
    event.preventDefault()
    removeActiveLine()
    return
  }
  const position = currentField.value
  if (event.metaKey || event.ctrlKey || event.altKey) return
  if (position === null) return
  if (event.key === 'Enter') {
    onEnter(event, position)
    return
  }
  if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.shiftKey) {
    event.preventDefault()
    moveVertically(position, event.key === 'ArrowDown' ? 1 : -1)
    return
  }
  const sideways = horizontalMove(event)
  if (sideways !== null) {
    event.preventDefault()
    void moveSideways(position, sideways)
    return
  }
  if (event.key !== 'Tab') return
  event.preventDefault()
  markLeft(position)
  // 金額が空のまま進むと、貸借の差額が入る
  if (!event.shiftKey && position.field === 'amount') {
    const filled = fillBalancingAmount(input.value, position)
    if (filled !== input.value) update(filled)
  }
  const next =
    !event.shiftKey && position.field === 'text' && position.lineIndex === lastContentIndex.value
      ? targetAfterLastText(position.lineIndex)
      : nextTransferField(position, event.shiftKey ? 'backward' : 'forward', transferLinesForTab({ accounts: accounts.value }, input.value))
  if (next === 'register') emit('register')
  else if (next === null || (next.field === 'date' && !hasDateField.value)) emit('leaveBackward', 'shiftTab')
  else void enterField(next)
}

// 中身のあるいちばん下の行の摘要へ移る（出納帳で、下の行から shift + tab で戻ったとき）
async function focusLastText(): Promise<void> {
  const lineIndex = Math.max(0, input.value.lines.map(hasTransferLineContent).lastIndexOf(true))
  await enterField({ field: 'text', lineIndex })
}

// 1行目の借方科目へ移る（ブックマークの設定の画面で、名前の欄から tab で進んだとき）
async function focusFirstAccount(): Promise<void> {
  await enterField({ field: 'account', lineIndex: 0, side: 'debit' })
}

const dateId = useId()

// 画面を出したまま帳簿を開き直した・別の帳簿に切り替えたときは、前の帳簿の行を消す窓を残さない
watch(
  store.openedCount,
  () => {
    pendingRemovalLine.value = null
  },
  { flush: 'sync' },
)

// isConfirmingRemoval は、置く側が、窓へフォーカスが移ったことを「離れた」と受け取らないために読む。
// isEditing は、置く側が、何も無い所を押したときに離れるかを決めるために読む。
// hasUnchosenText は、置く側が、候補から選んでいない文字を捨てて新しい伝票へ進まないために読む（入力の値には出ない）
const hasUnchosenText = computed(() => lineEditor.value?.hasUnchosenText === true)
defineExpose({ reset, startAtProblem, focusLastText, focusFirstAccount, isConfirmingRemoval, isEditing, hasUnchosenText, canConfirmByEnter })
</script>

<template>
  <div class="card slip" :class="{ 'bookmark-content': isBookmarkContent }" @keydown="onKeydown">
    <div v-if="isBookmarkContent" class="bar">
      <slot name="bar" />
    </div>
    <div v-else class="bar">
      <slot name="previous" />
      <label v-if="hasDateField" :for="dateId" class="m">日付</label>
      <span v-else class="m">日付</span>
      <!-- 日付の欄と、そのすぐ下に出す理由 -->
      <div class="date-field">
        <div
          v-if="hasDateField"
          ref="dateArea"
          class="date"
          @focusin="currentField = { field: 'date' }; onFieldsFocusin($event)"
          @focusout="isFocusKeptInside($event) || markLeft({ field: 'date' }); onFieldsFocusout($event)"
        >
          <DateInput
            :id="dateId"
            ref="dateField"
            :model-value="input.dateInput"
            :predicted="previousDate"
            :previous-date="previousDate"
            :has-error="dateAlerts.length > 0"
            @update:model-value="(value: string) => update({ ...input, dateInput: value })"
          />
        </div>
        <span v-else>{{ dateText }}</span>
        <div v-for="alert in dateAlerts" :key="alert.message" role="alert" class="date-alert error-text">{{ alert.message }}</div>
      </div>
      <!-- 決算整理の伝票の印（docs/design/Nikki.dc.html） -->
      <span v-if="input.isClosing" class="closing-mark">決算整理</span>
      <span v-if="no !== null" class="m">番号 {{ no }}</span>
      <slot name="next" />
      <span class="spacer"></span>
      <slot name="count" />
    </div>
    <div class="scroll">
      <div ref="lineArea" class="lines" :class="{ draft: isDraftRed }" :style="COLUMNS_STYLE" @focusin="onFieldsFocusin" @focusout="onFieldsFocusout">
        <div class="r book-row h">
          <div v-for="(label, column) in COLUMN_LABELS" :key="column" :class="{ n: AMOUNT_COLUMNS.has(column) }">{{ label }}</div>
        </div>
        <template v-for="{ line, lineIndex } in lines" :key="lineIndex">
          <TransferLineEditor
            v-if="activeLine === lineIndex && !isReadOnly"
            :key="`editor/${lineVersion}/${lineIndex}`"
            :ref="(editor: unknown) => setLineEditor(lineIndex, editor)"
            :line-index="lineIndex"
            :line="line"
            :accounts="accounts"
            :alerts="alerts"
            :is-draft-kept="isDraftRed || isLineAlerted(lineIndex)"
            :can-add-sub-account="!isBookmarkContent"
            :saved-voucher="savedVoucher"
            @update:line="(next: TransferLineInput) => updateLine(lineIndex, next)"
            @update:entry="(side: Side, patch: Partial<TransferEntryInput>) => updateEntry(lineIndex, side, patch)"
            @enter="(position: TransferFieldPosition) => (currentField = position)"
            @left="markLeft"
            @typing="(position: TransferFieldPosition) => (typingKey = fieldKey(position))"
            @placed="placeEntries"
          />
          <!-- 入力していない行。行のどこかを押すか、先頭のボタンからキーボードで入る（ボタンの click は行の click へ伝わる） -->
          <div v-else class="r book-row" :class="{ enterable: !isReadOnly, draft: isLineAlerted(lineIndex) }" @click="onLineClick(lineIndex, $event)">
            <div v-for="(cell, column) in cellTexts(line)" :key="column" :class="{ n: AMOUNT_COLUMNS.has(column), boxed: isBlankLine(line) }">
              <button
                v-if="column === 0 && !isReadOnly"
                type="button"
                class="line-entry"
                :class="{ 'cell-input': isBlankLine(line), 'field-box': isBlankLine(line) }"
                :aria-label="lineEntryLabel(line, lineIndex)"
              >{{ cell.text }}</button>
              <span v-else-if="isBlankLine(line)" class="cell-input field-box"></span>
              <span v-else-if="cell.isAutoFilled" class="auto-filled">{{ cell.text }}</span>
              <template v-else>{{ cell.text }}</template>
            </div>
            <RowAlerts v-if="transferLineAlerts(alerts, lineIndex).length > 0" :alerts="transferLineAlerts(alerts, lineIndex)" />
          </div>
        </template>
      </div>
    </div>
    <slot v-if="isBookmarkContent" name="footer" />
    <div v-else class="summary">
      <div class="totals">
        <span>借方合計 <b class="n">{{ formatAmount(state.debitTotal) }}</b></span>
        <span>貸方合計 <b class="n">{{ formatAmount(state.creditTotal) }}</b></span>
      </div>
      <!-- 差額の文の段。出ていないときも高さを空けて、下のボタンの位置を動かさない -->
      <div class="difference error-text">
        <span v-if="differenceMessage !== null" role="alert">{{ differenceMessage }}</span>
      </div>
      <div v-if="$slots.actions" class="actions"><slot name="actions" /></div>
    </div>
    <ConfirmDialog v-if="isConfirmingRemoval" action="delete" title="この行を削除しますか？" @confirm="confirmRemoval" @cancel="cancelRemoval" />
  </div>
</template>

<style scoped>
.slip {
  min-width: 0;
}
/* ブックマークを追加・変更している間の表。伝票の表と見分けられるように、紫にする（docs/design/InputStates.dc.html の19） */
.bookmark-content {
  /* 入力中の行・欄の枠・候補の一覧の空色も、この中では紫にする（紫の地に空色を重ねない） */
  --sky-pale: var(--purple-pale);
  --sky-mid: var(--purple-mid);
  --sky-dark: var(--purple-text);
  background: var(--purple-palest);
  border-color: var(--purple-mid);
}
.bookmark-content .bar,
.bookmark-content .h {
  background: var(--purple-pale);
}
/* 地の色を、カードの角の丸みからはみ出させない */
.bookmark-content .bar {
  border-radius: 9px 9px 0 0;
}
.bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--gray-row-line);
}
.date {
  width: 64px;
}
.spacer {
  flex: 1 1 10px;
}
/* 日付の理由。日付の欄のすぐ下に出す（欄の幅で折り返さない） */
.date-alert {
  white-space: nowrap;
}
/* 決算整理の印（docs/design/Nikki.dc.html） */
.closing-mark {
  background: var(--gray-hover);
  color: var(--gray-heading);
  border-radius: 4px;
  padding: 1px 6px;
  font-size: 11px;
}
.scroll {
  overflow-x: auto;
}
.lines {
  min-width: 720px;
}
/* 伝票を離れたあとの入力途中の伝票（docs/design/InputStates.dc.html の 7 と同じ赤） */
.draft {
  background: var(--red-pale);
}
.enterable {
  cursor: pointer;
}
/* 入力していない行に出す、欄の箱（いちばん下の空の行）。入力の欄（.cell-input）と同じ高さにし、空でも箱を出す */
.field-box {
  display: block;
  min-height: calc(1.5em + 10px);
}
/* 箱を入れたセルは、入力している行の欄と同じ余白にする */
.r > div.boxed {
  padding: 3px 2px;
  overflow: visible;
}
/* 行に入るボタン（借方科目のセル）。見た目は科目の名前の文字のまま */
.line-entry {
  width: 100%;
  min-height: 1.5em;
  font: inherit;
  color: inherit;
  text-align: inherit;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}
.line-entry:not(.cell-input) {
  border: 0;
  padding: 0;
  background: transparent;
}
/* 空の行のボタンは、ほかの欄と同じ箱にする（枠と余白は base.css の .cell-input） */
.line-entry.cell-input {
  min-height: calc(1.5em + 10px);
}
/* 差額が自動で入った金額（docs/design/Furikae.dc.html の紫の数字） */
.auto-filled {
  color: var(--purple-text);
}
/* 表の下の3段（合計・差額の文・ボタン）。どの段も右寄せ */
.summary {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  background: var(--gray-totals);
  border-radius: 0 0 10px 10px;
}
.totals,
.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  align-items: center;
}
.totals {
  gap: 6px 18px;
}
.actions {
  gap: 8px;
}
/* 差額の文の段。1行分の高さをいつも空ける。幅を0から広げるのは、文の長さで表の幅が変わらないようにするため */
.difference {
  width: 0;
  min-width: 100%;
  min-height: 1.5em;
  text-align: right;
}
</style>
