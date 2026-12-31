<script setup lang="ts">
// カード（要件定義.md 5.2、docs/design/Card.dc.html）。カードごとのタブで、利用を1行ずつ入れる。表の行を押すと、その行を入力できる。
// 仕訳（利用日の仕訳と引き落とし日の仕訳）は、保存のたびに store・core が作り直す。この画面は、利用の行だけを保存する。
// 行・見出しの数字・引き落としの予定・自動で作る仕訳は core/ledger の計算を使う。保存・削除・取り消しは store に任せる。
// 行を離れたとき（ほかの行を押す、表の外へ移る、最後の欄で tab、利用日の欄で shift + tab、いちばん下の行で ↓、画面を離れる、ウインドウを閉じる）に、保存する。
// 確定済みの年度（status が closed）は見るだけにする（入力の行を出さず、行を押しても入力にしない）。
// 閲覧のみで開いた帳簿（ほかのパソコンで開いている帳簿）も、確定済みの年度と同じく見るだけにする。
import { usePaneKeydown } from '../components/paneKeys'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import type { CardField } from '@core/input'
import {
  buildCardJournal,
  buildCardRows,
  cardRowPosition,
  closingDayText,
  emptyCardRowInput,
  evaluateCardRow,
  indexAccounts,
  isBookCard,
  isRecordedVoucherDeletion,
  listCardPayments,
  payFromAccountNames,
  payDayText,
  placeCardRowInput,
  summarizeCard,
} from '@core/ledger'
import type { CardRow, CardRowInput, Period, PlacedRows } from '@core/ledger'
import type { CardUse } from '@core/model'
import BookTable from '../components/BookTable.vue'
import type { BookColumn } from '../components/BookTable.vue'
import CardRowEditor from '../components/CardRowEditor.vue'
import DateKeyHints from '../components/DateKeyHints.vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import DraftReviewNotice from '../components/DraftReviewNotice.vue'
import DropdownMark from '../components/DropdownMark.vue'
import ErrorNotice from '../components/ErrorNotice.vue'
import PeriodSelect from '../components/PeriodSelect.vue'
import RowAlerts from '../components/RowAlerts.vue'
import { handleKeyOutsideFields, isSameRowInput, useRowNavigation } from '../components/rowNavigation'
import type { RowDirection } from '../components/rowNavigation'
import { cashbookTabName, formatAmount, formatMonthSlashDay, formatMonthSlashDayWeekday } from '../components/format'
import { cardColumnAlerts, draftCardRowAlert } from '../components/inputMessages'
import type { ColumnAlert } from '../components/inputMessages'
import { isComposingKey, keyLabel, undoRedoKey } from '../components/keyboard'
import { useAppContext } from '../stores/appContext'
import type { SaveCardUseResult } from '../stores/ledger'

const { store, session } = useAppContext()

const COLUMNS: BookColumn[] = [
  { label: '番号', width: '44px', isNumber: true },
  { label: '利用日', width: '64px', isNumber: false },
  { label: '勘定科目', width: 'minmax(110px,146px)', isNumber: false },
  { label: '補助科目', width: 'minmax(96px,122px)', isNumber: false },
  { label: '摘要', width: 'minmax(150px,240px)', isNumber: false },
  { label: '金額', width: '120px', isNumber: true }, // 「按分」ボタンと9桁の金額が並ぶ幅
  { label: '引き落とし日', width: '104px', isNumber: false },
]

// 行のセル（番号を除く）の並び。押したセルの欄から入力を始める
const CELL_FIELDS: readonly (CardField | null)[] = [null, 'date', 'account', 'subAccount', 'text', 'amount', 'payDate']
// いちばん下の新しい行で、押す前から枠を出す欄（引き落とし日は、自動で出るので枠を出さない）
const NEW_ROW_BOXES: readonly boolean[] = [true, true, true, true, true, false]

// command + 数字で選べるのは9番目まで
const SHORTCUT_TAB_COUNT = 9

// 保存できなかったときの文。ErrorNotice に出すので、ほかの ErrorNotice の文と同じく「。」を付けない
const SAVE_FAILURE_MESSAGES: Record<Extract<SaveCardUseResult, { ok: false }>['reason'], string | null> = {
  closedYear: null,
  overLimit: '引き落としの合計が上限を超えるので、保存できません',
  payDateBeforeYear: '引き落とし日がこの年より前になる利用があるので、保存できません',
}

const office = computed(() => {
  if (store.office.value === null) throw new Error('帳簿を開いていない')
  return store.office.value
})

const year = computed(() => {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
})

// 帳簿を変えられない間か（確定済みの年度と、閲覧のみで開いた帳簿）
const isLedgerLocked = computed(() => !store.canEditLedger.value)

// タブと期間は session が持つ（保存しない。開いた画面のタブごとに覚える。要件定義.md 3章「開いた画面のタブ」）。
// ほかの画面へ移って戻っても残り、帳簿を開き直したとき・別の帳簿に切り替えたときは、先頭のタブと全期間に戻る
const { cardId: selectedCardId, period } = session.pageState.card

const cards = computed(() => office.value.cards)
// 選んだカードが一覧から無くなったとき（削除を取り消しで戻したときなど）は、先頭のカードを出す
const card = computed(() => cards.value.find((item) => item.id === selectedCardId.value) ?? cards.value[0] ?? null)
const bookCard = computed(() => (card.value !== null && isBookCard(card.value) ? card.value : null))

const today = computed(() => session.today())

const rows = computed(() => (card.value === null ? [] : buildCardRows(year.value, card.value, period.value)))
const summary = computed(() => (card.value === null ? null : summarizeCard(year.value, card.value, period.value, today.value)))
const payments = computed(() => (bookCard.value === null ? [] : listCardPayments(year.value, bookCard.value, today.value)))
const journal = computed(() => (card.value === null ? [] : buildCardJournal(year.value, card.value, rows.value)))

// 引き落とし口座の名前（「普通預金 / A銀行」）
const payFromName = computed(() => (bookCard.value === null ? null : cashbookTabName(payFromAccountNames(year.value, office.value, bookCard.value.payFrom))))

function findUse(cardUseId: string): CardUse | null {
  return year.value.cardUses.find((use) => use.id === cardUseId) ?? null
}

// 表の1行。入力途中の行は、欄の下に出す理由と、理由の出る欄を持つ
type RowView = { row: CardRow; dateText: string; alerts: ColumnAlert[]; alertFields: ReadonlySet<CardField> }

function viewOf(row: CardRow): RowView {
  if (!row.isDraft || card.value === null) return { row, dateText: row.date === null ? '' : formatMonthSlashDay(row.date), alerts: [], alertFields: new Set() }
  const state = evaluateCardRow(row.input, year.value, card.value, findUse(row.cardUseId))
  const { fields, alert } = draftCardRowAlert(state)
  return { row, dateText: row.input.dateInput, alerts: cardColumnAlerts(alert === null ? [] : [alert]), alertFields: new Set(fields) }
}

const rowViews = computed(() => rows.value.map(viewOf))

// 入力している行。cardUseId が null なら、いちばん下の新しい行。isDraftKept は、入力途中の行を修正するために開いたか（修正が終わるまで赤いまま出す）
type ActiveRow = { cardUseId: string | null; initialInput: CardRowInput; initialField: CardField; isDraftKept: boolean }
const active = shallowRef<ActiveRow | null>(null)
// 入力している行の、いまの値（入力の行が v-model で書き換える）
const activeInput = shallowRef<CardRowInput>(emptyCardRowInput())
// 入力している行に、自分で入れた値があるか（tab で入った、前の行の値だけなら偽）
const hasOwnInput = ref(false)
type RowEditor = { enterField: (field: CardField) => Promise<void>; moveByTab: (isBackward: boolean) => void; hasUnchosenSubAccountText: boolean; hasUnchosenText: boolean; currentField: CardField }
const rowEditor = shallowRef<RowEditor | null>(null)

function setRowEditor(editor: unknown): void {
  if (editor !== null) rowEditor.value = editor as RowEditor
}

// 入力の行を作り直すための番号（新しい行の確定のあとと、入れた値を捨てたとき）
const editorVersion = ref(0)
// 保存できなかったときの知らせ（次に行に入ると消す）
const saveFailure = ref<string | null>(null)
// 最後に選んだ行（入力している行か、最後に入力していた行）。引き落としの予定と、自動で作る仕訳の、その行の分に色を付ける
const selectedUseId = ref<string | null>(null)

function isActiveRow(view: RowView): boolean {
  return active.value !== null && active.value.cardUseId === view.row.cardUseId
}

function evaluateActiveRow() {
  if (card.value === null) throw new Error('カードが無い')
  const use = active.value?.cardUseId == null ? null : findUse(active.value.cardUseId)
  return evaluateCardRow(activeInput.value, year.value, card.value, use)
}

const isNewRowActive = computed(() => active.value !== null && active.value.cardUseId === null)
// 既にある行を、全部の欄が空のまま入力しているか
const isEditingEmptyRow = computed(() => active.value !== null && active.value.cardUseId !== null && evaluateActiveRow().isEmpty)
// いちばん下の行が入力途中の行なら、その行
const lastDraftRow = computed(() => {
  const view = rowViews.value.at(-1)
  return view !== undefined && view.row.isDraft ? view : null
})

// 空の欄の行が2つ並ばないように、いちばん下の新しい行を出さないとき（出納帳と同じ決まり）。
// 入力途中の行（と、空にした行）を入力している間と、いちばん下の行が赤い間は出さない。先に、その行を修正するか消す
const isNewRowHidden = computed(
  () => isEditingEmptyRow.value || rowViews.value.some((view) => isActiveRow(view) && view.row.isDraft) || (!isNewRowActive.value && lastDraftRow.value !== null),
)

function previousRowOf(index: number): CardRow | null {
  return rowViews.value[index - 1]?.row ?? null
}

// 前の行の値（入る予定の値と、日付の +・- の基準）
function previousOf(row: CardRow | null): { date: string | null; accountId: string | null; subAccountId: string | null } | null {
  return row === null ? null : { date: row.date, accountId: row.input.accountId, subAccountId: row.input.subAccountId }
}

const lastRow = computed(() => rowViews.value.at(-1)?.row ?? null)

function activate(cardUseId: string | null, input: CardRowInput, initialField: CardField, isDraftKept = false): void {
  saveFailure.value = null
  active.value = { cardUseId, initialInput: input, initialField, isDraftKept }
  activeInput.value = input
  hasOwnInput.value = false
  selectedUseId.value = cardUseId
  editorVersion.value += 1
}

// 移る先の行に出ていない欄（割合の欄を開いていない行の割合、引き落とし日）は、金額の欄にする
function shownFieldOf(input: CardRowInput, field: CardField): CardField {
  if (field === 'payDate') return 'amount'
  return field === 'businessPercent' && input.businessPercentInput === null ? 'amount' : field
}

// 確定済みの年度の行は、入力にしない
function activateRow(view: RowView, field: CardField, isDraftKept = false): void {
  if (isLedgerLocked.value) return
  // 帳簿にない口座のカードの行には、引き落とし日の欄が無い
  activate(view.row.cardUseId, view.row.input, field === 'payDate' && bookCard.value === null ? 'date' : field, isDraftKept)
}

// 新しい行の入力を始める。いちばん下に入力途中の行が残っていれば、その行に入る
function activateNewRow(field: CardField = 'date'): void {
  const remaining = lastDraftRow.value
  if (remaining !== null) {
    activateRow(remaining, shownFieldOf(remaining.row.input, field))
    return
  }
  const input = emptyCardRowInput()
  activate(null, input, shownFieldOf(input, field))
}

// 補助科目を足して、前からある行を補助科目に入れたとき。入力している既にある利用の、開いたときの入力を、帳簿と同じにする
// （入れた分は帳簿に入っているので、まだ保存していない変更として捨てず、command + Z で帳簿の取り消しへ進めるため）
function placeInitialInput(placed: PlacedRows): void {
  if (active.value !== null && active.value.cardUseId !== null) active.value = { ...active.value, initialInput: placeCardRowInput(active.value.initialInput, placed) }
}

function hasUnsavedRowInput(): boolean {
  return active.value !== null && !isSameRowInput(active.value.initialInput, activeInput.value)
}

// 月に絞っているときに、別の月の利用日にしたら、その月へ表示を移す（docs/design/Card.dc.html の設計メモ）。利用日の無い行は、どの月にも出るので移さない
function followPeriodOf(saved: CardUse): void {
  if (saved.date === null || period.value.type !== 'month') return
  const month = Number(saved.date.slice(5, 7))
  if (month !== period.value.month) period.value = { type: 'month', month }
}

// 入力している行を離れ、保存する。既にある行は、値を変えていなければ保存しない。新しい行は、tab で前の行の値が入っただけなら残さない
function leaveActiveRow(): void {
  const current = active.value
  const target = card.value
  if (current === null || target === null) return
  const hasUnchosenText = rowEditor.value?.hasUnchosenText === true
  const hasContentToSave = current.cardUseId === null ? hasOwnInput.value : hasUnsavedRowInput()
  const input = activeInput.value
  active.value = null
  if (!hasContentToSave) return
  const result = store.saveCardUse({ cardUseId: current.cardUseId, cardId: target.id, input, hasUnchosenText })
  if (!result.ok) {
    saveFailure.value = SAVE_FAILURE_MESSAGES[result.reason]
    return
  }
  if (result.cardUse === null) return
  selectedUseId.value = result.cardUse.id
  followPeriodOf(result.cardUse)
}

// 押した位置のセルの欄。番号のセルや、セルの外なら利用日
function fieldAt(event: MouseEvent): CardField {
  const cell = (event.target as Element).closest('.book-row > div')
  const field = cell === null ? null : CELL_FIELDS[Array.from(cell.parentElement?.children ?? []).indexOf(cell)]
  return field ?? 'date'
}

function onRowClick(view: RowView, event: MouseEvent): void {
  if (isLedgerLocked.value || isActiveRow(view)) return
  const periodBefore = period.value
  leaveActiveRow()
  // 離れた行の保存で表示が別の月へ移ったら、押した行は表から消えているので、入力にしない
  if (period.value !== periodBefore) return
  const current = rowViews.value.find((item) => item.row.cardUseId === view.row.cardUseId)
  if (current !== undefined) activateRow(current, fieldAt(event))
}

function onNewRowClick(event: MouseEvent): void {
  if (isNewRowActive.value) return
  const field = fieldAt(event)
  leaveActiveRow()
  // 離れた行がいちばん下の赤い行になったら、新しい行は消えているので、入力にしない
  if (lastDraftRow.value !== null) return
  activateNewRow(field)
}

// いまの行から見て、tab（shift + tab）で移る行。無ければ null
function neighborRow(direction: RowDirection): RowView | null {
  const views = rowViews.value
  const currentIndex = isNewRowActive.value ? views.length : views.findIndex(isActiveRow)
  return (direction === 'forward' ? views[currentIndex + 1] : views[currentIndex - 1]) ?? null
}

// 行の最後の欄。割合の欄を開いている行（個別に按分した行）は割合、ほかは金額
function lastFieldOf(input: CardRowInput): CardField {
  return input.businessPercentInput === null ? 'amount' : 'businessPercent'
}

// ↑・↓ で上・下の行へ移るときの欄。同じ欄に入る。補助科目の無い行では勘定科目にする
function sameFieldOf(input: CardRowInput, field: CardField): CardField {
  const shown = shownFieldOf(input, field)
  if (shown !== 'subAccount' || input.accountId === null) return shown
  return indexAccounts(year.value).account(input.accountId).subAccounts.some((sub) => sub.visible) ? shown : 'account'
}

// 上・下の行へ移る（出納帳の画面と同じ流れ）。利用日の欄が、行の最初の欄
const { onEditorLeave, canLeaveLastRow } = useRowNavigation<CardField, RowView, CardRowInput>({
  firstField: 'date',
  hasActiveRow: () => active.value !== null,
  isNewRowActive: () => isNewRowActive.value,
  hasRowContent: () => active.value !== null && (active.value.cardUseId !== null || hasOwnInput.value),
  canConfirm: () => evaluateActiveRow().canConfirm,
  hasUnchosenSubAccountText: () => rowEditor.value?.hasUnchosenSubAccountText === true,
  problemFields: () => draftCardRowAlert(evaluateActiveRow()).fields,
  savedRowOf: () => (active.value?.cardUseId == null ? null : findUse(active.value.cardUseId)),
  hasUnsavedRowInput,
  keepDraft: () => {
    if (active.value !== null) active.value = { ...active.value, isDraftKept: true }
  },
  enterField: async (field) => {
    await rowEditor.value?.enterField(field)
  },
  neighborRow,
  leave: leaveActiveRow,
  findView: (neighbor) => rowViews.value.find((item) => item.row.cardUseId === neighbor.row.cardUseId),
  inputOf: (view) => view.row.input,
  lastFieldOf,
  sameFieldOf,
  activateRow,
  activateNewRow,
})

// return で、必要な欄がそろっている行を確定して閉じる。そろっていなければ、行は入力中のまま残す
function confirmActiveRow(): void {
  if (rowEditor.value?.hasUnchosenText === true || !canLeaveLastRow()) return
  leaveActiveRow()
}

// フォーカスが表の外の要素へ移ったら、行を離れたとみなす（移り先が無いときは、離れない。何も無い所を押したときは onPress が受け持つ）。
// 削除の確認の窓を出している間は、フォーカスが窓へ移っても離れない（「やめる」で、打ちかけの値のまま戻るため）
function onTableFocusout(event: FocusEvent): void {
  if (pendingDeleteId.value !== null) return
  const target = event.relatedTarget
  const table = event.currentTarget
  if (target instanceof Node && table instanceof Node && !table.contains(target)) leaveActiveRow()
}

// 入力している行と、押すと入れる行の外を押したら、行を離れる。押せる要素の無い所ではフォーカスの移り先が無く、focusout では離れたと分からないため
function onPress(event: PointerEvent): void {
  if (event.button > 0 || active.value === null || pendingDeleteId.value !== null) return
  if (!(event.target instanceof Element)) return
  const row = event.target.closest('.book-row')
  if (row !== null && row.querySelector('button, input') !== null) return
  // 変換中の文字の確定と、全角の数字を半角にそろえるのは、欄を離れたときなので、先に欄を離れる
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  leaveActiveRow()
}

function selectCard(cardId: string): void {
  leaveActiveRow()
  selectedCardId.value = cardId
  selectedUseId.value = null
}

// 期間を変えると、入力している行が表から消えることがあるので、先に行を離れる。期間の選択は、決算整理を出さない
function changePeriod(next: Period): void {
  if (next.type !== 'all' && next.type !== 'month') return
  leaveActiveRow()
  period.value = next
}

// カードの設定を開く。入力している行は、先に確定する
function openSetting(isAdding: boolean): void {
  leaveActiveRow()
  session.openCardSetting({ cardId: card.value?.id ?? null, isAdding })
}

// 入力している行に、まだ保存していない変更があれば、その変更を捨てる（行を入れ直す）
function discardActiveInput(): boolean {
  const current = active.value
  if (current === null || !hasUnsavedRowInput()) return false
  activate(current.cardUseId, current.initialInput, current.initialField, current.cardUseId !== null && current.isDraftKept)
  return true
}

// 取り消し・やり直しで、入力している既にある行が変わる（消える）ことがあるので、変更のない既にある行は離れる。
// まだ保存していない変更があるときのやり直しは、何もしない（捨てた値は戻せず、先に保存すると、やり直しの履歴が消えるため）
function undoOrRedo(isRedo: boolean): void {
  if (isRedo ? hasUnsavedRowInput() : discardActiveInput()) return
  if (active.value !== null && active.value.cardUseId !== null) active.value = null
  if (isRedo) store.redo()
  else store.undo()
}

// 削除の確認の窓を出している、消す利用の ID（窓を出していなければ null）
const pendingDeleteId = shallowRef<string | null>(null)

// 利用日の伝票が帳簿に入ったことのある利用（訂正・削除の履歴に残る削除）は、確認の窓を出してから消す。入力途中の行は、すぐ消す
function deleteActiveRow(): void {
  const current = active.value
  if (current === null) return
  if (current.cardUseId === null) {
    activateNewRow()
    return
  }
  const voucher = year.value.vouchers.find((item) => item.kind === 'cardUse' && item.origin.cardUseId === current.cardUseId)
  if (voucher !== undefined && isRecordedVoucherDeletion(voucher)) {
    pendingDeleteId.value = current.cardUseId
    return
  }
  active.value = null
  store.deleteCardUse(current.cardUseId)
}

function confirmDelete(): void {
  const cardUseId = pendingDeleteId.value
  if (cardUseId === null) return
  pendingDeleteId.value = null
  active.value = null
  store.deleteCardUse(cardUseId)
}

// 確認の窓の「やめる」。帳簿は変えず、行は打ちかけの値のまま残す
function cancelDelete(): void {
  pendingDeleteId.value = null
}

// command + 数字（1〜9）でタブの切り替え、command + Z で取り消し、shift + command + Z でやり直し、command + delete で行の削除。
// return で欄から出たあとの tab は、出た欄の次の欄へ移し、return は、行を確定して閉じる（出納帳と同じ）
const onKeydown = usePaneKeydown(handlePaneKey)
function handlePaneKey(event: KeyboardEvent): void {
  if (isComposingKey(event)) return
  const editor = active.value === null ? null : rowEditor.value
  if (handleKeyOutsideFields(event, { moveByTab: editor === null ? null : editor.moveByTab, confirm: active.value === null ? null : confirmActiveRow })) return
  const undoRedo = undoRedoKey(event)
  if (undoRedo !== null) {
    if (isLedgerLocked.value) return
    event.preventDefault()
    undoOrRedo(undoRedo === 'redo')
    return
  }
  if (!event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  if (event.key === 'Backspace') {
    if (isLedgerLocked.value || active.value === null) return
    event.preventDefault()
    deleteActiveRow()
    return
  }
  if (!/^[1-9]$/.test(event.key)) return
  const target = cards.value[Number(event.key) - 1]
  if (target === undefined) return
  event.preventDefault()
  selectCard(target.id)
}

// 行の番号のボタンの読み上げ名。入力途中の行は番号を持たないので、表の中の何行目かで見分ける
function rowEntryLabel(view: RowView): string {
  if (view.row.no !== null) return `${view.row.no}番の行を修正`
  return `入力途中の行（${cardRowPosition(rows.value, view.row)}行目）を修正`
}

// 番号の無い行は、ボタンの説明（aria-describedby）に行の欄の中身も付ける
const ROW_DESCRIPTION_FIELDS: readonly CardField[] = ['date', 'account', 'subAccount', 'text', 'amount']
const rowIdBase = useId()

function describedCellId(view: RowView, field: CardField): string | undefined {
  return view.row.no === null ? `${rowIdBase}-${view.row.cardUseId}-${field}` : undefined
}

function rowEntryDescription(view: RowView): string | undefined {
  if (view.row.no !== null) return undefined
  return ROW_DESCRIPTION_FIELDS.map((field) => describedCellId(view, field)).join(' ')
}

// 理由の出る欄は、入力の欄と同じ赤い枠の箱にする（値が空でも箱を出す）
function alertBoxClass(view: RowView, field: CardField): string[] {
  return view.alertFields.has(field) ? ['cell-input', 'has-error', 'field-box'] : []
}

function boxedCellClass(view: RowView, field: CardField): string[] {
  return view.alertFields.has(field) ? ['boxed'] : []
}

// ---- 引き落としの予定と、自動で作る仕訳の色 ----

// 表に出ている行の引き落とし日（引き落としの予定の、その分に色を付ける）
const shownPayDates = computed(() => new Set(rows.value.filter((row) => !row.isDraft && row.payDate !== null).map((row) => row.payDate)))
// 選んでいる行（自動で作る仕訳の、その行の分に色を付ける）
const selectedRow = computed(() => rows.value.find((row) => row.cardUseId === selectedUseId.value) ?? null)

function isSelectedJournalRow(row: { cardUseId: string | null; payDate: string | null }): boolean {
  const selected = selectedRow.value
  if (selected === null || selected.isDraft) return false
  return row.cardUseId === selected.cardUseId || (row.payDate !== null && row.payDate === selected.payDate)
}

// ウインドウを閉じる要求・アプリの終了の要求・別の帳簿への切り替えのとき、この画面を出している間は入力中の行を確定する（保存を待つのは store）
const stopCloseRequests = store.onCloseRequested(() => leaveActiveRow())
const stopTerminateRequests = store.onTerminateRequested(() => leaveActiveRow())
const stopLedgerOpens = store.onBeforeLedgerOpen(() => leaveActiveRow())

// 利用か伝票を指定して開かれたときは、そのカードのタブを全期間で出し、行を押したときと同じ状態にする。
// 引き落としの伝票は、そのカードのタブを出す。帳簿に無ければ、先頭のタブのまま。
// 入力途中の行（帳票の「行を見る」など）は、赤い行と理由を出したまま、いちばん左の修正する欄から入力を始める
function requestedTarget(): { cardId: string; cardUseId: string | null } | null {
  const cardUseId = session.takeRequestedCardUseId()
  const voucherId = session.takeRequestedVoucherId()
  const cardId = session.takeRequestedCardId()
  if (cardId !== null) return { cardId, cardUseId: null }
  const voucher = voucherId === null ? undefined : year.value.vouchers.find((item) => item.id === voucherId)
  if (voucher?.kind === 'cardPayment') return { cardId: voucher.origin.cardId, cardUseId: null }
  const use = findUse(cardUseId ?? (voucher?.kind === 'cardUse' ? voucher.origin.cardUseId : ''))
  return use === null ? null : { cardId: use.cardId, cardUseId: use.id }
}

const requested = requestedTarget()
if (requested !== null && cards.value.some((item) => item.id === requested.cardId)) {
  // 期間は session が覚えているので、前に選んだ月のままにせず、全期間に戻す
  period.value = { type: 'all' }
  selectedCardId.value = requested.cardId
  selectedUseId.value = requested.cardUseId
  const view = rowViews.value.find((item) => item.row.cardUseId === requested.cardUseId)
  if (view !== undefined) activateRow(view, [...view.alertFields][0] ?? 'date', view.row.isDraft)
}

// 取り消し・やり直しで出しているカードが消えると、先頭のカードに移る。消えたカードの行に打った利用を、移った先のカードに保存しない。
// 自分でタブを切り替えるときは、先に行を離れて保存しているので、ここでは何も閉じない
watch(
  () => card.value?.id,
  () => {
    active.value = null
  },
)

// 画面を出したまま帳簿を開き直した・別の帳簿に切り替えたときに、削除の確認の窓と、保存できなかった知らせを残さない（タブと期間は session が戻す）
watch(
  store.openedCount,
  () => {
    pendingDeleteId.value = null
    saveFailure.value = null
  },
  { flush: 'sync' },
)

const pageElement = ref<HTMLElement | null>(null)

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  document.addEventListener('pointerdown', onPress)
  if (requested?.cardUseId != null) pageElement.value?.querySelector(`[data-card-use-id="${requested.cardUseId}"]`)?.scrollIntoView({ block: 'center', inline: 'nearest' })
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  document.removeEventListener('pointerdown', onPress)
  stopCloseRequests()
  stopTerminateRequests()
  stopLedgerOpens()
  leaveActiveRow()
})
</script>

<template>
  <div ref="pageElement" class="mw page">
    <div class="top">
      <h1 class="title">カード</h1>
      <div role="tablist" aria-label="カード" class="tabs">
        <button
          v-for="(item, index) in cards"
          :key="item.id"
          type="button"
          role="tab"
          class="b"
          :class="{ selected: item.id === card?.id }"
          :aria-selected="item.id === card?.id"
          @click="selectCard(item.id)"
        >
          <span v-if="index < SHORTCUT_TAB_COUNT" class="k">{{ keyLabel(`⌘${index + 1}`) }}</span> {{ item.name }}
        </button>
        <button type="button" class="b" aria-label="カードを追加" @click="openSetting(true)">＋</button>
      </div>
      <PeriodSelect v-if="card !== null" :model-value="period" @update:model-value="changePeriod" />
      <div v-if="summary !== null" class="summary">
        <div>
          <div class="m label">{{ summary.usageMonth === null ? '1年の利用' : `${summary.usageMonth}月の利用` }}</div>
          <div class="n value current">{{ formatAmount(summary.usage) }}</div>
        </div>
        <div>
          <div class="m label">未払いの残高</div>
          <div class="n value">{{ summary.unpaid === null ? '—' : formatAmount(summary.unpaid) }}</div>
        </div>
        <div>
          <div class="m label">次の引き落とし{{ summary.nextPayment === null ? '' : ` ${formatMonthSlashDay(summary.nextPayment.payDate)}` }}</div>
          <div class="n value">{{ summary.nextPayment === null ? '—' : formatAmount(summary.nextPayment.amount) }}</div>
        </div>
      </div>
    </div>

    <!-- カードが1件も無いとき -->
    <div v-if="card === null" class="empty">
      <p class="empty-text">カードはまだありません</p>
      <button type="button" class="b" @click="openSetting(false)">カードの設定</button>
    </div>
    <template v-else>
      <div class="setting-line">
        <template v-if="bookCard !== null">
          <span>締め日 <b>{{ closingDayText(bookCard.closingDay) }}</b></span>
          <span>支払日 <b>{{ payDayText(bookCard) }}</b></span>
          <span>引き落とし口座 <b>{{ payFromName }}</b></span>
        </template>
        <span v-else>帳簿にない口座から引き落とし</span>
        <button type="button" class="b setting-button" @click="openSetting(false)">カードの設定</button>
      </div>

      <DraftReviewNotice />
      <ErrorNotice :message="saveFailure" />
      <div class="layout">
        <div class="main">
          <BookTable :columns="COLUMNS" @focusout="onTableFocusout">
            <template v-for="(view, index) in rowViews" :key="view.row.cardUseId">
              <CardRowEditor
                v-if="isActiveRow(view)"
                :key="`editor/${editorVersion}`"
                :ref="setRowEditor"
                v-model:input="activeInput"
                v-model:has-own-input="hasOwnInput"
                :data-card-use-id="view.row.cardUseId"
                :card="card"
                :card-use-id="view.row.cardUseId"
                :no="view.row.no"
                :is-predicted-shown="view.row.isDraft"
                :is-untouched-confirmed-row="!view.row.isDraft && !hasUnsavedRowInput()"
                :previous="previousOf(previousRowOf(index))"
                :initial-field="active?.initialField ?? 'date'"
                :is-draft-kept="active?.isDraftKept ?? false"
                @leave="onEditorLeave"
                @confirm="confirmActiveRow"
                @placed="placeInitialInput"
              />
              <!-- 修正できる行は、番号のボタンからキーボードでも入れる（ボタンの click は行の click へ伝わる） -->
              <div v-else class="r book-row" :class="{ draft: view.row.isDraft }" :data-card-use-id="view.row.cardUseId" @click="onRowClick(view, $event)">
                <div class="n m">
                  <button v-if="!isLedgerLocked" type="button" class="row-entry" :aria-label="rowEntryLabel(view)" :aria-describedby="rowEntryDescription(view)">{{ view.row.no }}</button>
                  <template v-else>{{ view.row.no }}</template>
                </div>
                <div :class="boxedCellClass(view, 'date')"><span :id="describedCellId(view, 'date')" :class="alertBoxClass(view, 'date')">{{ view.dateText }}</span></div>
                <div :class="boxedCellClass(view, 'account')"><span :id="describedCellId(view, 'account')" :class="alertBoxClass(view, 'account')">{{ view.row.accountName }}</span></div>
                <div :class="boxedCellClass(view, 'subAccount')">
                  <span :id="describedCellId(view, 'subAccount')" :class="alertBoxClass(view, 'subAccount')">{{ view.row.subAccountName ?? '' }}</span>
                </div>
                <div :class="[boxedCellClass(view, 'text'), { 'with-percent': view.row.businessPercent !== null }]">
                  <span :id="describedCellId(view, 'text')" :class="[alertBoxClass(view, 'text'), { 'text-part': view.row.businessPercent !== null }]">{{ view.row.text }}</span
                  ><span v-if="view.row.businessPercent !== null" class="percent-mark">事業用 {{ view.row.businessPercent }}%</span>
                </div>
                <div class="n" :class="boxedCellClass(view, 'amount')">
                  <span :id="describedCellId(view, 'amount')" :class="alertBoxClass(view, 'amount')">{{ view.row.amount === null ? '' : formatAmount(view.row.amount) }}</span>
                </div>
                <div class="m" :class="boxedCellClass(view, 'payDate')">
                  <span :class="alertBoxClass(view, 'payDate')">{{ view.row.payDate === null ? (view.alertFields.has('payDate') ? (view.row.input.payDateInput ?? '') : '') : formatMonthSlashDay(view.row.payDate) }}</span>
                </div>
                <RowAlerts v-if="view.alerts.length > 0" :alerts="view.alerts" />
              </div>
            </template>
            <!-- いちばん下の新しい行。確定済みの年度と、入力途中の行を入力している間は出さない -->
            <template v-if="!isLedgerLocked && !isNewRowHidden">
              <CardRowEditor
                v-if="isNewRowActive"
                :key="`new/${editorVersion}`"
                :ref="setRowEditor"
                v-model:input="activeInput"
                v-model:has-own-input="hasOwnInput"
                :card="card"
                :card-use-id="null"
                :no="null"
                :is-predicted-shown="true"
                :is-untouched-confirmed-row="false"
                :previous="previousOf(lastRow)"
                :initial-field="active?.initialField ?? 'date'"
                :is-draft-kept="active?.isDraftKept ?? false"
                @leave="onEditorLeave"
                @confirm="confirmActiveRow"
              />
              <div v-else class="r book-row" @click="onNewRowClick">
                <div><button type="button" class="row-entry" aria-label="新しい行を入力"></button></div>
                <!-- 押す前から、入力できる欄に枠を出す（見た目だけの箱。押した欄から入力が始まる） -->
                <div v-for="(hasBox, index) in NEW_ROW_BOXES" :key="index" :class="{ boxed: hasBox }">
                  <span v-if="hasBox" class="cell-input field-box"></span>
                </div>
              </div>
            </template>
          </BookTable>
          <div v-if="!isLedgerLocked" class="keys">
            <span><span class="k">{{ keyLabel('tab') }}</span> 次の項目</span>
            <span><span class="k">{{ keyLabel('return') }}</span> 一覧を開く</span>
            <span><span class="k">{{ keyLabel('⌘Z') }}</span> 取り消し</span>
            <span><span class="k">{{ keyLabel('⌘⌫') }}</span> 行を削除</span>
            <span><span class="k">%</span> 按分</span>
            <DateKeyHints />
            <span>行を離れると保存</span>
          </div>
        </div>

        <aside aria-label="引き落としの予定" class="card plan">
          <h2 class="plan-title">引き落としの予定</h2>
          <p v-if="bookCard === null" class="plan-empty">帳簿にない口座から落ちるので、引き落としの仕訳は作りません。</p>
          <p v-else-if="payments.length === 0" class="plan-empty">引き落としの予定はありません</p>
          <template v-else>
            <div v-for="payment in payments" :key="payment.payDate" class="plan-row" :class="{ shown: shownPayDates.has(payment.payDate) }">
              <div class="plan-date">
                <div>{{ formatMonthSlashDayWeekday(payment.payDate) }}</div>
                <div v-if="payment.uses !== null" class="m plan-uses">{{ payment.uses.closingMonth }}月の利用 {{ payment.uses.count }}件</div>
              </div>
              <div class="n">{{ formatAmount(payment.amount) }}</div>
              <span class="status" :class="payment.isPaid ? 'paid' : 'planned'">{{ payment.isPaid ? '済み' : '予定' }}</span>
            </div>
            <p class="m plan-note">引き落とし日に、出納帳（{{ payFromName }}）へ1行で入ります。通帳との突き合わせは出納帳で行います。金額が通帳と違うときは、足りない利用の行をこの画面に追加します。</p>
          </template>
        </aside>
      </div>

      <details open class="journal">
        <summary><DropdownMark class="journal-mark" />自動で作る仕訳</summary>
        <div class="journal-body">
          <div class="journal-table">
            <div class="r journal-row h journal-head"><div>日付</div><div>借方</div><div class="n">金額</div><div>貸方</div><div class="n">金額</div><div></div></div>
            <div v-for="row in journal" :key="row.key" class="r journal-row" :class="{ selected: isSelectedJournalRow(row) }">
              <div>{{ formatMonthSlashDay(row.date) }}</div>
              <div>{{ row.debit?.name ?? '' }}</div>
              <div class="n">{{ row.debit === null ? '' : formatAmount(row.debit.amount) }}</div>
              <div>{{ row.credit?.name ?? '' }}</div>
              <div class="n">{{ row.credit === null ? '' : formatAmount(row.credit.amount) }}</div>
              <div class="m">{{ row.text }}</div>
            </div>
          </div>
        </div>
      </details>
    </template>
    <ConfirmDialog v-if="pendingDeleteId !== null" action="delete" title="この行を削除しますか？" @confirm="confirmDelete" @cancel="cancelDelete" />
  </div>
</template>

<style scoped>
/* 行が少ないときも「自動で作る仕訳」がいちばん下に付くよう、画面の高さいっぱいに広げる */
.page {
  display: flex;
  flex-direction: column;
  min-height: 100%;
}
/* 見出しの行・タブ・見出しの数字・行の箱・キーの説明は、出納帳（CashbookPage.vue）と同じ形（docs/design/Card.dc.html も同じ値） */
.top {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px;
  margin-bottom: 10px;
}
.title {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
}
.tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.tabs > .selected {
  background: var(--purple-pale);
  border-color: var(--purple-mid);
  font-weight: 700;
  color: var(--purple-text);
}
.summary {
  margin-left: auto;
  display: flex;
  gap: 18px;
  flex-wrap: wrap;
  justify-content: flex-end;
}
.label {
  font-size: 11px;
}
.value {
  font-size: 18px;
}
.current {
  font-weight: 700;
}
/* カードが1件も無いとき */
.empty {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}
.empty-text {
  margin: 0;
}
/* 締め日・支払日・引き落とし口座の行 */
.setting-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 18px;
  margin-bottom: 10px;
  font-size: 12px;
  color: var(--gray-heading);
}
.setting-line b {
  color: var(--gray-text);
}
.setting-button {
  min-height: 28px;
  font-size: 12px;
}
.layout {
  margin-bottom: 14px;
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  align-items: flex-start;
}
.main {
  flex: 999 1 520px;
  min-width: 0;
  max-width: max-content;
}
/* 按分した行は、摘要の後ろに「事業用 85%」の印を出す。摘要が長いときは、摘要のほうを「…」で切り、印は必ず見せる */
.with-percent {
  display: flex;
  align-items: center;
  gap: 6px;
}
.text-part {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.percent-mark {
  flex: none;
  background: var(--gray-hover);
  color: var(--gray-heading);
  border-radius: 4px;
  padding: 1px 6px;
  font-size: 11px;
}
/* 行を離れたあとの入力途中の行 */
.draft {
  background: var(--red-pale);
}
/* 入力していない行に出す、欄の箱（理由の出る欄と、いちばん下の新しい行）。入力の欄（.cell-input）と同じ高さにし、空でも箱を出す */
.field-box {
  display: block;
  min-height: calc(1.5em + 10px);
}
/* 箱を入れたセルは、入力している行の欄と同じ余白にする */
.boxed {
  padding: 3px 2px;
  overflow: visible;
}
/* 行に入るボタン（番号のセル）。見た目は番号の文字のまま */
.row-entry {
  width: 100%;
  min-height: 1.5em;
  padding: 0;
  border: 0;
  background: transparent;
  font: inherit;
  color: inherit;
  text-align: inherit;
  cursor: pointer;
}
.keys {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  margin-top: 10px;
  font-size: 12px;
  color: var(--gray-heading);
}
/* 引き落としの予定 */
.plan {
  flex: 1 1 250px;
  max-width: 300px;
  padding: 10px 12px;
  box-sizing: border-box;
}
.plan-title {
  margin: 2px 0 8px;
  font-size: 12px;
  font-weight: 500;
  color: var(--gray-muted);
}
.plan-empty {
  margin: 0 0 2px;
}
.plan-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 0;
  border-bottom: 1px solid var(--gray-row-line);
}
/* 表に出ている行の引き落とし */
.plan-row.shown {
  padding: 8px 6px;
  margin: 0 -6px;
  background: var(--sky-pale);
  border-radius: 6px;
}
.plan-date {
  flex: 1 1 0;
  min-width: 0;
}
.plan-uses {
  font-size: 11px;
}
.status {
  border-radius: 4px;
  padding: 1px 6px;
  font-size: 11px;
  white-space: nowrap;
}
.paid {
  background: var(--teal-pale);
  color: var(--teal-text);
}
.planned {
  background: var(--gray-hover);
  color: var(--gray-heading);
}
.plan-note {
  margin: 8px 0 2px;
  font-size: 11px;
}
/* 自動で作る仕訳。画面のいちばん下に固定して出す（main の下の余白 20px の分だけ下げる） */
.journal {
  margin-top: auto;
  margin-bottom: -20px;
  position: sticky;
  bottom: -20px;
  /* 表の上に残る見出しの行より手前に出す */
  z-index: 4;
  background: var(--gray-surface);
  border: 1px solid var(--sky-mid);
  border-bottom: 0;
  border-radius: 10px 10px 0 0;
  box-shadow: 0 -4px 12px var(--journal-shadow);
}
.journal summary {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  list-style: none;
}
.journal summary::-webkit-details-marker {
  display: none;
}
.journal-mark {
  flex: none;
  transform: rotate(-90deg);
}
.journal[open] .journal-mark {
  transform: none;
}
.journal-body {
  overflow: auto;
  max-height: 216px;
  border-top: 1px solid var(--gray-divider);
}
.journal-body::-webkit-scrollbar {
  width: 12px;
  height: 12px;
}
.journal-body::-webkit-scrollbar-track {
  background: var(--button-hover);
}
.journal-body::-webkit-scrollbar-thumb {
  background: var(--scrollbar-thumb);
  border-radius: 6px;
  border: 3px solid var(--button-hover);
}
.journal-table {
  min-width: 540px;
}
.journal-row {
  grid-template-columns: 64px minmax(160px, 208px) 96px minmax(130px, 169px) 96px minmax(0, 1.6fr);
}
.journal-head {
  position: sticky;
  top: 0;
}
.journal-row.selected {
  background: var(--sky-pale);
}
</style>
