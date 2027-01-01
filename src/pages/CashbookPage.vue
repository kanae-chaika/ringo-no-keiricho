<script setup lang="ts">
// 出納帳（要件定義.md 4章・5.1、docs/design/Main.dc.html・InputStates.dc.html）。表の行を押すと、その行を入力できる。
// 「振伝」の印の行（出納帳の伝票ではない行）を押すと、その行のすぐ下に伝票の表を開き、その場で修正できる。
// タブ・行・残高・見出しの数値・行の状態は core/ledger の計算を使う。保存・削除・取り消しは store に任せる。
// 行と開いた伝票を離れたとき（ほかの行を押す、表の外へ移る、最後の欄で tab、日付の欄で shift + tab、いちばん下の行で ↓、画面を離れる、ウインドウを閉じる）に、保存する。
// 確定済みの年度（status が closed）は見るだけにする（入力の行を出さず、行を押しても入力にしない。伝票は、開いて見るだけ）。
// 閲覧のみで開いた帳簿（ほかのパソコンで開いている帳簿）も、確定済みの年度と同じく見るだけにする。
import { usePaneKeydown } from '../components/paneKeys'
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import { amountFieldOf } from '@core/input'
import type { CashbookField } from '@core/input'
import {
  buildCashbookInputRows,
  canEditTransferVoucher,
  cashbookRowInputFromVoucher,
  cashbookRowPosition,
  cashbookTabKey,
  counterpartForTab,
  emptyCashbookRowInput,
  evaluateCashbookRow,
  keptAllocationOf,
  evaluateTransferVoucher,
  findCashbookTabOfVoucher,
  hasLedgerTargetEntry,
  indexAccounts,
  isInPeriod,
  isLedgerTarget,
  isRecordedVoucherDeletion,
  isSameTransferInput,
  isCashbookTabUsed,
  listAddableCashbookTabs,
  listCashbookTabs,
  NO_SUB_ACCOUNT_NAME,
  WITHOUT_SUB_ACCOUNT,
  hasVoucherDate,
  periodOfVoucher,
  placeCashbookRowInput,
  subAccountRowNoticeAccountIdsOf,
  placeTransferInput,
  summarizeCashbook,
  transferInputFromVoucher,
  voucherScreenOf,
  withTrailingBlankLine,
} from '@core/ledger'
import type { CashbookInputRow, CashbookRowInput, CashbookTab, Period, PlacedRows, TransferVoucherInput } from '@core/ledger'
import type { Voucher, VoucherKind } from '@core/model'
import BookTable from '../components/BookTable.vue'
import type { BookColumn } from '../components/BookTable.vue'
import CashbookRowEditor from '../components/CashbookRowEditor.vue'
import type { UnchosenTexts } from '../components/CashbookRowEditor.vue'
import CashbookTabAdd from '../components/CashbookTabAdd.vue'
import DateKeyHints from '../components/DateKeyHints.vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import DraftReviewNotice from '../components/DraftReviewNotice.vue'
import ErrorNotice from '../components/ErrorNotice.vue'
import SubAccountRowsNotice from '../components/SubAccountRowsNotice.vue'
import PeriodSelect from '../components/PeriodSelect.vue'
import RowAlerts from '../components/RowAlerts.vue'
import { handleKeyOutsideFields, isSameRowInput, useRowNavigation } from '../components/rowNavigation'
import type { RowDirection } from '../components/rowNavigation'
import TransferVoucherTable from '../components/TransferVoucherTable.vue'
import { cashbookTabName, formatAmount, formatMonthSlashDay } from '../components/format'
import { cashbookColumnAlerts, draftRowAlert, draftTransferRowMessage } from '../components/inputMessages'
import type { ColumnAlert } from '../components/inputMessages'
import { isComposingKey, keyLabel, undoRedoKey } from '../components/keyboard'
import DropdownMenu from '../components/DropdownMenu.vue'
import { BOOK_WINDOW } from '../stores/bookWindow'
import { useAppContext } from '../stores/appContext'
import type { CashbookResume } from '../stores/appSession'

const { store, session } = useAppContext()
const bookWindow = inject(BOOK_WINDOW, null)

const COLUMNS: BookColumn[] = [
  { label: '番号', width: '56px', isNumber: true },
  { label: '日付', width: '64px', isNumber: false },
  { label: '相手科目', width: 'minmax(110px,146px)', isNumber: false },
  { label: '補助科目', width: 'minmax(96px,122px)', isNumber: false },
  { label: '摘要', width: 'minmax(150px,240px)', isNumber: false },
  { label: '収入', width: '104px', isNumber: true },
  { label: '支出', width: '120px', isNumber: true }, // 「按分」ボタンと9桁の金額が並ぶ幅
  { label: '残高', width: '112px', isNumber: true },
]

// 行のセル（番号・残高を除く）の並び。押したセルの欄から入力を始める
const CELL_FIELDS: readonly (CashbookField | null)[] = [null, 'date', 'counterpart', 'subAccount', 'text', 'income', 'expense', null]

// command + 数字で選べるのは9番目まで
const SHORTCUT_TAB_COUNT = 9

// タブと期間は session が持つ（保存しない。開いた画面のタブごとに覚える。要件定義.md 3章「開いた画面のタブ」）。
// ほかの画面へ移って戻っても残り、帳簿を開き直したとき・別の帳簿に切り替えたときは、先頭のタブと全期間に戻る
const { tabKey: selectedKey, period } = session.pageState.cashbook

const year = computed(() => {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
})

// 帳簿を変えられない間か（確定済みの年度と、閲覧のみで開いた帳簿）
const isLedgerLocked = computed(() => !store.canEditLedger.value)

// 出すタブは、その年度で使っている口座と「＋」で足した口座（足したタブは帳簿を開いている間だけ store が持つ。使っている口座が無い帳簿では、初めに現金と普通預金が入っている）
const tabs = computed(() => listCashbookTabs(year.value, store.addedCashbookTabs.value))
const addableTabs = computed(() => listAddableCashbookTabs(year.value, store.addedCashbookTabs.value))

// 選んだタブが一覧から無くなったとき（科目を表示しない設定にしたときなど）は、先頭のタブを出す
const selectedTab = computed(() => tabs.value.find((tab) => cashbookTabKey(tab) === selectedKey.value) ?? tabs.value[0] ?? null)

// 出していた勘定科目のタブが、補助科目を足して補助科目ごとのタブに分かれたら、同じ勘定科目のタブへ移る
// （開いている振替伝票か、入力している行の伝票の記入が入った補助科目のタブを先に選ぶ。伝票を開いたまま・行を入力したままにするため）
watch(tabs, (next, previous) => {
  const shown = previous.find((tab) => cashbookTabKey(tab) === selectedKey.value) ?? previous[0]
  if (shown?.subAccountId !== null || next.some((tab) => cashbookTabKey(tab) === cashbookTabKey(shown))) return
  const siblings = next.filter((tab) => tab.accountId === shown.accountId)
  const openedId = openSlip.value?.voucherId ?? active.value?.voucherId ?? null
  const opened = openedId === null ? null : (year.value.vouchers.find((voucher) => voucher.id === openedId) ?? null)
  const target = (opened === null ? undefined : siblings.find((tab) => hasLedgerTargetEntry(opened, tab))) ?? siblings[0]
  if (target !== undefined) selectedKey.value = cashbookTabKey(target)
})

const book = computed(() => {
  const tab = selectedTab.value
  if (tab === null) return null
  return { tab, ...buildCashbookInputRows(year.value, tab, period.value) }
})

const summary = computed(() => {
  const tab = selectedTab.value
  if (tab === null) return null
  return summarizeCashbook(year.value, tab, period.value, session.today())
})

// 表の1行。直せる行（出納帳の伝票）は、入力の形と、入力途中なら欄の下に出す理由と、理由の出る欄を持つ。
// 入力途中の振替伝票の行は、行の下に伝票の状態の文を1つ出す（欄の箱は出さない。足りない欄の理由は、行を押して開いた伝票に出す）
type RowView = {
  key: string
  // 同じ伝票の行のうち、何番目か（0から）。1つの伝票から2行出ることがある
  occurrence: number
  row: CashbookInputRow
  input: CashbookRowInput | null
  dateText: string
  alerts: ColumnAlert[]
  alertFields: ReadonlySet<CashbookField>
  // 行の下の文が、貸借が合わない振替伝票の差額の文か
  hasDifferenceAlert: boolean
}

// 入力途中の振替伝票の行の下の文は、表の左端（日付の列）から出す
const DRAFT_TRANSFER_ALERT_COLUMN = 1

function viewOf(row: CashbookInputRow, occurrence: number): RowView {
  const key = `${row.voucherId}/${occurrence}`
  if (!row.isDraft) return { key, occurrence, row, input: row.input, dateText: formatMonthSlashDay(row.date), alerts: [], alertFields: new Set(), hasDifferenceAlert: false }
  const input = row.input
  if (input === null) {
    const voucher = findVoucher(row.voucherId)
    if (voucher === null) throw new Error(`入力途中の伝票 ${row.voucherId} が帳簿にありません`)
    const state = evaluateTransferVoucher(transferInputFromVoucher(voucher), year.value)
    const dateText = row.date === null ? '' : formatMonthSlashDay(row.date)
    const alerts = [{ column: DRAFT_TRANSFER_ALERT_COLUMN, message: draftTransferRowMessage(state) }]
    return { key, occurrence, row, input, dateText, alerts, alertFields: new Set(), hasDifferenceAlert: state.difference !== 0 }
  }
  const state = evaluateCashbookRow(input, year.value, keptAllocationOf(year.value, row.voucherId))
  const { fields, alert } = draftRowAlert(state, counterpartForTab(year.value, input.counterpartAccountId))
  const alerts = cashbookColumnAlerts(alert === null ? [] : [alert])
  return { key, occurrence, row, input, dateText: input.dateInput, alerts, alertFields: new Set(fields), hasDifferenceAlert: false }
}

const rowViews = computed(() => {
  const counts = new Map<string, number>()
  return (book.value?.rows ?? []).map((row) => {
    const occurrence = counts.get(row.voucherId) ?? 0
    counts.set(row.voucherId, occurrence + 1)
    return viewOf(row, occurrence)
  })
})

// 入力している行。voucherId が null なら、いちばん下の新しい行。isDraftKept は、入力途中の行を直すために開いたか（直し終わるまで赤いまま出す）
type ActiveRow = { voucherId: string | null; initialInput: CashbookRowInput; initialField: CashbookField; isDraftKept: boolean; saveTab?: CashbookTab; resumedTexts?: UnchosenTexts }
const active = shallowRef<ActiveRow | null>(null)
const isCopy = computed(() => active.value?.voucherId === null && active.value.saveTab !== undefined)
const unplacedTab = computed(() => {
  const tab = active.value?.saveTab
  return tab?.subAccountId === WITHOUT_SUB_ACCOUNT ? tab : null
})
const unplacedVoucher = computed(() => {
  const id = active.value?.voucherId
  return unplacedTab.value !== null && id != null ? findVoucher(id) : null
})
// 入力している行の、いまの値（入力の行が v-model で書き換える）
const activeInput = shallowRef<CashbookRowInput>(emptyCashbookRowInput())
// 入力している行に、値の入った欄があるか（tab で入った、前の行の値も数える。入力の行が v-model で書き換える）
const hasOwnInput = ref(false)
const copyNotice = ref<string | null>(null)
watch([activeInput, () => active.value?.voucherId], () => { copyNotice.value = null })
// 入力している行の部品（既にある行と新しい行の、どちらか1つだけが出る）
type RowEditor = { enterField: (field: CashbookField) => Promise<void>; moveByTab: (isBackward: boolean) => void; hasUnchosenSubAccountText: boolean; hasUnchosenText: boolean; unchosenTexts: UnchosenTexts; currentField: CashbookField }
const rowEditor = shallowRef<RowEditor | null>(null)

function setRowEditor(editor: unknown): void {
  if (editor !== null) rowEditor.value = editor as RowEditor
}

// 入力の行を作り直すための番号（新しい行の確定のあとと、入れた値を捨てたとき）
const editorVersion = ref(0)

function isActiveRow(view: RowView): boolean {
  return unplacedTab.value === null && active.value !== null && view.input !== null && active.value.voucherId === view.row.voucherId
}

// 入力している行の、いまの値の状態（元の伝票が個別に按分していた経費は、按分を続ける。core の keptAllocationOf）
function evaluateActiveRow() {
  return evaluateCashbookRow(activeInput.value, year.value, keptAllocationOf(year.value, active.value?.voucherId ?? null))
}

function keepActiveDraft(): void {
  if (active.value !== null) active.value = { ...active.value, isDraftKept: true }
}

const isBottomRowActive = computed(() => active.value?.voucherId === null && unplacedTab.value === null)

// 既にある行を、全部の欄が空のまま入力しているか
const isEditingEmptyRow = computed(
  () => active.value !== null && active.value.voucherId !== null && evaluateActiveRow().isEmpty,
)

// いちばん下の行が、この画面で直せる入力途中の行なら、その行（入力途中の振替伝票の行は、この画面の欄では直せないので含めない）
const lastDraftRow = computed(() => {
  const view = rowViews.value.at(-1)
  return view !== undefined && view.row.isDraft && view.input !== null ? view : null
})

// 空の欄の行が2つ並ばないように、いちばん下の新しい行を出さないとき。
// 入力途中の行（と、空にした行）を入力している間。
// いちばん下の行が赤い（この画面で直せる入力途中の）間も出さない。先に、その行を直すか消す
const isNewRowHidden = computed(
  () =>
    isEditingEmptyRow.value ||
    rowViews.value.some((view) => isActiveRow(view) && view.row.isDraft) ||
    (!isBottomRowActive.value && lastDraftRow.value !== null),
)

// 前の行（入る予定の値と、日付の +・- の基準）。新しい行の前の行は、表のいちばん下の行
function previousRowOf(index: number): CashbookInputRow | null {
  return rowViews.value[index - 1]?.row ?? null
}

const lastRow = computed(() => rowViews.value.at(-1)?.row ?? null)

function activate(voucherId: string | null, input: CashbookRowInput, initialField: CashbookField, options: { isDraftKept?: boolean; saveTab?: CashbookTab } = {}): void {
  leftToOutside = null
  awaitingPlacement = null
  copyNotice.value = null
  active.value = { voucherId, initialInput: input, initialField, isDraftKept: options.isDraftKept === true, saveTab: options.saveTab }
  activeInput.value = input
  hasOwnInput.value = false
  editorVersion.value += 1
}

// 移る先の行に表示されない割合の欄は、その行の最後の欄にする（新しい行には割合の欄が無い）。ほかの欄はそのまま
function shownFieldOf(input: CashbookRowInput, field: CashbookField): CashbookField {
  return field === 'businessPercent' ? lastFieldOf(input) : field
}

// 新しい行の入力を始める。いちばん下に入力途中の行が残っていれば、その行に入る
function activateNewRow(field: CashbookField = 'date'): void {
  const remaining = lastDraftRow.value
  if (remaining !== null && remaining.input !== null) {
    activateRow(remaining, shownFieldOf(remaining.input, field))
    return
  }
  const input = emptyCashbookRowInput()
  activate(null, input, shownFieldOf(input, field))
}

// 月に絞っているときに、日付のある別の月の伝票にしたら、その伝票の月へ表示を移す。
// 日付が null の伝票は、どの月にも出るので移さない。
function followPeriodOf(saved: Voucher): void {
  if (hasVoucherDate(saved) && period.value.type === 'month' && !isInPeriod(saved, period.value)) {
    period.value = periodOfVoucher(saved)
  }
}

// 入力している行を離れ、保存する。既にある行は、値を変えていなければ保存しない
// （行の形は入力途中の伝票の中身をすべては持たず、保存すると、見ただけの伝票が変わることがあるため）。
// 新しい行は、どの欄にも値が無ければ（薄い文字のままなら）残さない。
// 返すのは、ほかの画面から戻ったときに続きから入力するための控え（入力している行が無かった・行が残らなかったときは null）
function leaveActiveRow(isExplicitConfirmation: boolean): CashbookResume | null {
  const current = active.value
  const tab = current?.saveTab ?? selectedTab.value
  if (current === null || tab === null) return null
  const tabKey = cashbookTabKey(selectedTab.value ?? tab)
  const hasUnchosenText = rowEditor.value?.hasUnchosenText === true
  // 画面を移って戻った行の、打ちかけの文字を自分で消したら、値は変わっていなくても保存する（全部空なら、store が行を残さない）
  const hasResumedText = current.resumedTexts !== undefined && Object.values(current.resumedTexts).some((text) => text !== '')
  const hasContentToSave = isCopy.value
    ? isExplicitConfirmation || hasUnsavedRowInput() || hasUnchosenText
    : current.voucherId === null ? hasOwnInput.value : hasUnsavedRowInput() || (hasResumedText && !hasUnchosenText)
  const field = rowEditor.value?.currentField ?? current.initialField
  const texts = rowEditor.value?.unchosenTexts ?? { counterpart: '', subAccount: '' }
  const input = activeInput.value
  active.value = null
  copyNotice.value = null
  const saved = hasContentToSave
    ? store.saveCashbookRow({ voucherId: current.voucherId, tab, input, hasUnchosenText })
    : null
  if (saved !== null) followPeriodOf(saved)
  const voucher = saved ?? (current.voucherId === null ? null : findVoucher(current.voucherId))
  if (tab.subAccountId === WITHOUT_SUB_ACCOUNT && voucher !== null) {
    awaitingPlacement = { voucher, target: tab }
  }
  // 帳簿に入っている行を開いて見ただけなら、入力の途中ではない
  if (voucher === null || (!voucher.draft && !hasContentToSave)) return null
  return { voucher, target: tab, tabKey, period: period.value, field, input, texts }
}

// その場で開いている伝票（「振伝」の印の行のすぐ下に出す）。同じ伝票の行が2つ以上あるときは、押した行（occurrence）の下にだけ出す
type OpenSlip = { voucherId: string; occurrence: number; initialInput: TransferVoucherInput }
const openSlip = shallowRef<OpenSlip | null>(null)
// 開いている伝票の、いまの入力（伝票の表が v-model で書き換える）
const slipInput = shallowRef<TransferVoucherInput | null>(null)
type SlipTable = { reset: (isStartingInput: boolean) => Promise<void>; focusLastText: () => Promise<void>; isConfirmingRemoval: boolean; isEditing: boolean; hasUnchosenText: boolean; canConfirmByEnter: () => boolean }
const slipTable = shallowRef<SlipTable | null>(null)
// 上の行の伝票を開き直すと、新しい表が届いたあとに、前の表が消えた知らせ（null）が届くので、どの行の表かも持つ
let slipTableKey: string | null = null

function setSlipTable(key: string, table: unknown): void {
  if (table === null && slipTableKey !== key) return
  slipTableKey = table === null ? null : key
  slipTable.value = table as SlipTable | null
}

// 押すと伝票が開く行か（出納帳の伝票ではない行）
function isSlipRow(view: RowView): boolean {
  return view.row.kind !== 'cashbook'
}

// 出納帳の伝票ではない行の印。カードの伝票は「カード」、ほかは「振伝」（要件定義.md 5.1）
function otherKindMark(kind: VoucherKind): string {
  return voucherScreenOf(kind) === 'card' ? 'カード' : '振伝'
}

function isOpenSlipRow(view: RowView): boolean {
  return openSlip.value !== null && openSlip.value.voucherId === view.row.voucherId && openSlip.value.occurrence === view.occurrence
}

// 行の下に出す文。貸借が合わない伝票を開いている間は、差額の文を、開いた伝票の金額の下にだけ出す（同じ文を2回並べない）
function rowAlerts(view: RowView): ColumnAlert[] {
  return view.hasDifferenceAlert && isOpenSlipRow(view) ? [] : view.alerts
}

function findVoucher(voucherId: string): Voucher | null {
  return year.value.vouchers.find((voucher) => voucher.id === voucherId) ?? null
}

const openSlipVoucher = computed(() => (openSlip.value === null ? null : findVoucher(openSlip.value.voucherId)))

// 開いた伝票が、見るだけの伝票か（確定済みの年度・閲覧のみで開いた帳簿と、手で修正できない伝票。振替伝票の画面と同じ）
const isOpenSlipReadOnly = computed(() => isLedgerLocked.value || openSlipVoucher.value === null || !canEditTransferVoucher(year.value, openSlipVoucher.value))

// 閲覧中に、開いている伝票の訂正・削除を反映する。
watch(openSlipVoucher, (voucher, previous) => {
  const opened = openSlip.value
  if (!store.isViewOnly || !previous || !opened) return
  if (voucher === null) {
    openSlip.value = null
    slipInput.value = null
  } else {
    const initialInput = withTrailingBlankLine(transferInputFromVoucher(voucher))
    if (isSameTransferInput(opened.initialInput, initialInput)) return
    openSlip.value = { ...opened, initialInput }
    slipInput.value = initialInput
  }
})

function openSlipAt(view: RowView): void {
  const voucher = findVoucher(view.row.voucherId)
  if (voucher === null) return
  // 日付だけの伝票は、行が0件で戻るので、空の行を足す
  const initialInput = withTrailingBlankLine(transferInputFromVoucher(voucher))
  openSlip.value = { voucherId: voucher.id, occurrence: view.occurrence, initialInput }
  slipInput.value = initialInput
}

// 開いている伝票を確定して閉じる。見るだけの伝票と、中身を変えていない伝票は、保存されない（store が断る）。
// 入力から作り直すと値が変わる伝票（日付の無い決算整理の伝票など）があるので、開いただけの伝票は作り直さない（振替伝票の画面と同じ）
function leaveOpenSlip(): void {
  const slip = openSlip.value
  const input = slipInput.value
  if (slip === null || input === null) return
  const isUntouched = !hasUnsavedSlipInput()
  // 候補から選んでいない文字は入力の値に出ないので、表を消す前に読む（文字が残っている間は、空にした伝票として消さない）
  const hasUnchosenText = slipTable.value?.hasUnchosenText === true
  openSlip.value = null
  slipInput.value = null
  if (isUntouched) return
  const saved = store.saveTransferVoucher({ voucherId: slip.voucherId, input, hasUnchosenText })
  if (saved !== null) followPeriodOf(saved)
}

// 伝票を開いている行（伝票の表のすぐ上の行）の中か。開いている伝票の欄から、この行へフォーカスが移っても、伝票を離れない。
// 行を押したときは、このあとの click が閉じる（先に閉じると、click が閉じた伝票を開き直す。
// 先に入力をやめると、候補から選んでいない文字を、閉じるときに読めない）
function isInOpenSlipRow(target: Node): boolean {
  const row = target instanceof Element ? target.closest('.book-row') : null
  return row?.nextElementSibling?.classList.contains('slip-row') === true
}

// 入力している行と、開いている伝票を離れ、保存する
function leaveInput(isExplicitConfirmation = false): CashbookResume | null {
  const resume = leaveActiveRow(isExplicitConfirmation)
  leaveOpenSlip()
  return resume
}

// メニューなど、画面の中身の外を押して離れた行。そのまま画面を移ったら、戻ったときに続きから入力できるようにする。
// ほかの所を押すか、行に入ったら、捨てる
let leftToOutside: CashbookResume | null = null

function isOutsidePageContent(target: Node): boolean {
  return pageElement.value?.closest('main')?.contains(target) === false
}

// 画面の中身の外（メニュー・ヘッダー）を押している間か。押した時点では行を離れず、ボタンを離してから決める（押している間だけ、離れた行として赤く出さないため）。
// 離して画面が移れば、画面を閉じるとき（onBeforeUnmount）に、続きから入力できる控えを残して保存する。移らなければ、そこで行を離れる
let isPressingOutside = false

// ボタンを離した。画面が移るのは、このあとの click なので、その処理が終わってから、画面が移らなかったときだけ行を離れる
function onReleaseOutside(): void {
  setTimeout(() => {
    if (!isPressingOutside) return
    isPressingOutside = false
    // 変換中の文字の確定と、全角の数字を半角に直すのは、欄を離れたときなので、先に欄を離れる
    if (document.activeElement instanceof HTMLElement && pageElement.value?.contains(document.activeElement) === true) document.activeElement.blur()
    leftToOutside = leaveInput()
  })
}

// 押した位置のセルの欄。番号・残高のセルや、セルの外なら日付
function fieldAt(event: MouseEvent): CashbookField {
  const cell = (event.target as Element).closest('.book-row > div')
  const field = cell === null ? null : CELL_FIELDS[Array.from(cell.parentElement?.children ?? []).indexOf(cell)]
  return field ?? 'date'
}

// 出納帳の伝票の行を、入力できる状態にする。確定済みの年度の行と、同じ伝票から2行出た行は、入力にしない
function activateRow(view: RowView, field: CashbookField, isDraftKept = false): void {
  if (isLedgerLocked.value || view.input === null) return
  activate(view.row.voucherId, view.input, field, { isDraftKept })
}

// 「振伝」の印の行を押すと、確定済みの年度でも、行のすぐ下に伝票を開く（見るだけ）。
// 伝票を開いている行をもう一度押すと、ほかの行へ移ったときと同じように保存してから閉じる（番号のボタンの return・space も、ここを通る）
function onRowClick(view: RowView, event: MouseEvent): void {
  if (isActiveRow(view)) return
  if (isOpenSlipRow(view)) {
    leaveOpenSlip()
    return
  }
  const periodBefore = period.value
  leaveInput()
  // 離れた行の保存で表示が別の月へ移ったら、押した行は表から消えているので、入力にしない
  if (period.value !== periodBefore) return
  if (isSlipRow(view)) {
    openSlipAt(view)
    return
  }
  activateRow(view, fieldAt(event))
}

function onNewRowClick(event: MouseEvent): void {
  if (isBottomRowActive.value) return
  const field = fieldAt(event)
  leaveInput()
  // 離れた行がいちばん下の赤い行になったら、新しい行は消えているので、入力にしない
  if (lastDraftRow.value !== null) return
  activateNewRow(field)
}

// tab で入れる行か。入力の行にできる行と、手で修正できる伝票の行
function isEnterableRow(view: RowView): boolean {
  if (isLedgerLocked.value) return false
  if (!isSlipRow(view)) return view.input !== null
  const voucher = findVoucher(view.row.voucherId)
  return voucher !== null && canEditTransferVoucher(year.value, voucher)
}

// いまの行から見て、tab（shift + tab）で移る行。無ければ null。同じ伝票の行が2つ以上あるときは、ほかの伝票の行まで進む
function neighborRow(direction: RowDirection): RowView | null {
  if (unplacedTab.value !== null) return null
  const views = rowViews.value
  const isCurrent = (view: RowView): boolean => isActiveRow(view) || isOpenSlipRow(view)
  const currentIndex = isBottomRowActive.value ? views.length : views.findIndex(isCurrent)
  const currentId = views[currentIndex]?.row.voucherId ?? null
  const candidates = direction === 'forward' ? views.slice(currentIndex + 1) : views.slice(0, currentIndex).reverse()
  return candidates.find((view) => view.row.voucherId !== currentId && isEnterableRow(view)) ?? null
}

// 行の金額の欄（相手科目で決まる側）
function amountFieldOfRow(input: CashbookRowInput): CashbookField {
  return amountFieldOf(counterpartForTab(year.value, input.counterpartAccountId))
}

// 行の最後の欄。割合の欄を開いている行（個別に按分した行）は割合、ほかは金額
function lastFieldOf(input: CashbookRowInput): CashbookField {
  return input.businessPercentInput === null ? amountFieldOfRow(input) : 'businessPercent'
}

// ↑・↓ で上・下の行へ移るときの欄。同じ欄に入る。金額は、その行の金額が入る側にし、補助科目の無い行では相手科目にする。
// 割合は、割合の欄を開いていない行では、金額にする（移る先の行に出ている欄に入る）
function sameFieldOf(input: CashbookRowInput, field: CashbookField): CashbookField {
  if (field === 'income' || field === 'expense') return amountFieldOfRow(input)
  if (field === 'businessPercent') return lastFieldOf(input)
  const counterpart = counterpartForTab(year.value, input.counterpartAccountId)
  return field === 'subAccount' && counterpart !== null && !counterpart.hasSubAccounts ? 'counterpart' : field
}

// 伝票の行へ移るときは、行のすぐ下に伝票を開き、表が描かれるのを待ってから欄に入る。
// 下の行から戻るときは最後の摘要に入る。日付の欄の ↑ では、普通の行と同じく日付に入る
async function enterSlipRow(view: RowView, direction: RowDirection, field: CashbookField | null): Promise<boolean> {
  if (!isSlipRow(view)) return false
  openSlipAt(view)
  await nextTick()
  if (direction === 'forward' || field === 'date') await slipTable.value?.reset(true)
  else await slipTable.value?.focusLastText()
  return true
}

// 上・下の行へ移る（カードの画面と同じ流れ）。補助科目なしのタブには新しい行が無い。伝票の行は、その場で伝票を開く
const { moveToNeighborRow, onEditorLeave, isDownIgnored, canLeaveLastRow } = useRowNavigation<CashbookField, RowView, CashbookRowInput>({
  firstField: 'date',
  hasActiveRow: () => active.value !== null,
  isNewRowActive: () => active.value?.voucherId === null,
  hasRowContent: () => active.value !== null && (active.value.voucherId !== null || isCopy.value || hasOwnInput.value),
  canConfirm: () => evaluateActiveRow().canConfirm,
  hasUnchosenSubAccountText: () => rowEditor.value?.hasUnchosenSubAccountText === true,
  problemFields: () => draftRowAlert(evaluateActiveRow(), counterpartForTab(year.value, activeInput.value.counterpartAccountId)).fields,
  savedRowOf: () => {
    const voucherId = active.value?.voucherId ?? null
    return voucherId === null ? null : findVoucher(voucherId)
  },
  hasUnsavedRowInput,
  isDownIgnoredOnLastRow: true,
  keepDraft: keepActiveDraft,
  enterField: async (field) => {
    await rowEditor.value?.enterField(field)
  },
  neighborRow,
  leave: (reason) => void leaveInput((reason === 'tab' || reason === 'down') && rowEditor.value?.hasUnchosenText !== true),
  findView: (neighbor) => rowViews.value.find((item) => item.row.voucherId === neighbor.row.voucherId && item.occurrence === neighbor.occurrence),
  enterOtherRow: enterSlipRow,
  inputOf: (view) => view.input,
  lastFieldOf,
  sameFieldOf,
  activateRow,
  activateNewRow,
})

// return で、必要な欄がそろっている行を確定して閉じる。そろっていなければ、行は入力中のまま残す
function confirmActiveRow(): void {
  if (rowEditor.value?.hasUnchosenText === true || !canLeaveLastRow()) return
  leaveInput(true)
}

function confirmOpenSlip(): void {
  if (slipTable.value?.canConfirmByEnter() === true) leaveOpenSlip()
}

// フォーカスが表の外の要素へ移ったら、行を離れたとみなす（移り先が無いとき＝ウインドウを離れたときなどは、離れない。何も無い所を押したときは onPress が受け持つ）
// 削除の確認の窓（行の窓と、開いた伝票の行の窓）を出している間は、フォーカスが窓へ移っても離れない（「やめる」で、打ちかけの値のまま戻るため）
function onTableFocusout(event: FocusEvent): void {
  if (pendingDeleteId.value !== null || slipTable.value?.isConfirmingRemoval === true) return
  // 画面の中身の外を押している間に、押した所へフォーカスが移っても、ボタンを離すまで離れない
  if (isPressingOutside) return
  const target = event.relatedTarget
  const table = event.currentTarget
  if (!(target instanceof Node) || !(table instanceof Node)) return
  if (target === duplicateButton.value) return
  if (!table.contains(target)) {
    const resume = leaveInput()
    if (resume !== null && isOutsidePageContent(target)) leftToOutside = resume
    return
  }
  // 伝票の欄から、伝票を開いている行へ移っただけでは、伝票を離れていない（isInOpenSlipRow）。
  // そこから、押さずに表の中のほかの行へ移ったら、ほかの行へ移ったときと同じように、保存して閉じる（伝票の欄へ戻ったときは、開いたまま）
  const left = event.target
  if (openSlip.value === null || slipTable.value?.isEditing !== true || !(left instanceof Node) || !isInOpenSlipRow(left)) return
  if (isInOpenSlipRow(target) || (target instanceof Element && target.closest('.slip-row') !== null)) return
  leaveOpenSlip()
}

// 入力している行と、押すと入れる行の外を押したら、行を離れる。押せる要素の無い所ではフォーカスの移り先が無く、focusout では離れたと分からないため。
// 押すと入れる行（番号のボタンか入力の欄がある行）と、その場で開いた伝票は、行の click が受け持つ
function onPress(event: PointerEvent): void {
  leftToOutside = null
  isPressingOutside = false
  if (event.button > 0 || (active.value === null && openSlip.value === null)) return
  if (pendingDeleteId.value !== null || slipTable.value?.isConfirmingRemoval === true) return
  if (!(event.target instanceof Element) || event.target.closest('.slip-row') !== null) return
  if (duplicateButton.value?.contains(event.target) === true) return
  if (isOutsidePageContent(event.target)) {
    isPressingOutside = true
    document.addEventListener('pointerup', onReleaseOutside, { once: true })
    return
  }
  const row = event.target.closest('.book-row')
  if (row !== null && row.querySelector('button, input') !== null) return
  // 変換中の文字の確定と、全角の数字を半角に直すのは、欄を離れたときなので、先に欄を離れる
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  leaveInput()
}

function selectTab(tab: CashbookTab): void {
  leaveInput()
  selectedKey.value = cashbookTabKey(tab)
}

// 「＋」の一覧で選んだ口座のタブを足して開く
function addTab(tab: CashbookTab): void {
  store.addCashbookTab(tab)
  selectTab(tab)
}

// 「×」で消せるタブか。足して（使っている口座が無い帳簿の、初めのタブを含む）、まだ開始残高も行も無いタブだけ（入れた行が見えなくならないように）
function isRemovableTab(tab: CashbookTab): boolean {
  const isAdded = store.addedCashbookTabs.value.some((added) => cashbookTabKey(added) === cashbookTabKey(tab))
  return isAdded && !isCashbookTabUsed(year.value, tab)
}

// 足したタブを消す。入力している行は先に離れる（行が保存されて使っているタブになれば、タブは残る）。選んでいたタブが消えたら、先頭のタブを出す。
// 出したタブを選んだことにする（消した口座を相手科目に使ってタブがまた出ても、そのタブへ勝手に移らないように）
function removeTab(tab: CashbookTab): void {
  leaveInput()
  store.removeCashbookTab(tab)
  if (selectedTab.value !== null) selectedKey.value = cashbookTabKey(selectedTab.value)
}

// 期間を変えると、入力している行が表から消えることがあるので、先に行を離れる
function changePeriod(next: Period): void {
  leaveInput()
  period.value = next
}

function hasUnsavedRowInput(): boolean {
  return active.value !== null && !isSameRowInput(active.value.initialInput, activeInput.value)
}

function hasUnsavedSlipInput(): boolean {
  return openSlip.value !== null && slipInput.value !== null && !isSameTransferInput(openSlip.value.initialInput, slipInput.value)
}

function hasUnsavedInput(): boolean {
  return hasUnsavedRowInput() || hasUnsavedSlipInput()
}

// 入力している行か、開いている伝票に、まだ保存していない変更があれば、その変更を捨てる（行・伝票を入れ直す）
function discardActiveInput(): boolean {
  const current = active.value
  if (isCopy.value) {
    active.value = null
    return true
  }
  if (current !== null && hasUnsavedRowInput()) {
    activate(current.voucherId, current.initialInput, current.initialField, {
      isDraftKept: current.voucherId !== null && current.isDraftKept,
      saveTab: current.saveTab,
    })
    return true
  }
  if (openSlip.value === null || !hasUnsavedSlipInput()) return false
  slipInput.value = openSlip.value.initialInput
  void slipTable.value?.reset(true)
  return true
}

// 補助科目を足して、前からある行を補助科目に入れたとき。入力している既にある行と、開いている伝票の、開いたときの入力を、帳簿と同じにする
// （入れた分は帳簿に入っているので、まだ保存していない変更として捨てず、command + Z で帳簿の取り消しへ進めるため）
function placeInitialInputs(placed: PlacedRows): void {
  if (active.value !== null && active.value.voucherId !== null) active.value = { ...active.value, initialInput: placeCashbookRowInput(active.value.initialInput, placed) }
  if (openSlip.value !== null) openSlip.value = { ...openSlip.value, initialInput: placeTransferInput(openSlip.value.initialInput, placed) }
}

// 取り消し・やり直しで、入力している既にある行と、開いている伝票が変わる（消える）ことがあるので、変更のない既にある行は離れ、伝票は閉じる。
// まだ保存していない変更があるときのやり直しは、何もしない（捨てた値は戻せず、先に保存すると、やり直しの履歴が消えるため）
function undoOrRedo(isRedo: boolean): void {
  if (isRedo ? hasUnsavedInput() : discardActiveInput()) return
  awaitingPlacement = null
  if (active.value !== null && active.value.voucherId !== null) active.value = null
  openSlip.value = null
  slipInput.value = null
  if (isRedo) store.redo()
  else store.undo()
}

// 削除の確認の窓を出している、消す伝票の ID（窓を出していなければ null）
const pendingDeleteId = shallowRef<string | null>(null)
const duplicateButton = ref<HTMLButtonElement | null>(null)
const duplicateTarget = computed(() => {
  const voucherId = active.value?.voucherId
  const tab = unplacedTab.value ?? selectedTab.value
  if (isLedgerLocked.value || pendingDeleteId.value !== null || voucherId == null || tab === null) return null
  return { voucherId, tab }
})

function duplicateRow(): void {
  const target = duplicateTarget.value
  if (target === null) return
  const source = store.duplicateCashbookRow(target.voucherId, target.tab)
  if (source === null) return
  const editor = rowEditor.value
  if (source.isDraft || !source.state.canConfirm || hasUnsavedRowInput() || editor?.hasUnchosenText === true) {
    const { fields } = draftRowAlert(evaluateActiveRow(), counterpartForTab(year.value, activeInput.value.counterpartAccountId))
    const field = editor?.unchosenTexts.counterpart ? 'counterpart' : editor?.hasUnchosenSubAccountText ? 'subAccount' : fields[0]
    if (editor !== null && field !== undefined) {
      keepActiveDraft()
      void editor.enterField(field)
    } else {
      copyNotice.value = '行を確定してから複製してください'
    }
    return
  }
  if (source.input.businessPercentInput !== null && source.state.allocation === null) {
    copyNotice.value = '同じ割合で個別に按分できないため、この行は複製できません'
    return
  }
  const remaining = lastDraftRow.value
  if (unplacedTab.value === null && remaining !== null) {
    activateRow(remaining, [...remaining.alertFields][0] ?? 'date', true)
    return
  }
  activate(null, source.input, 'date', { saveTab: source.saveTab })
}

// 帳簿に入ったことのある伝票（訂正・削除の履歴に残る削除）は、確認の窓を出してから消す。入力途中の伝票は、すぐ消す
function deleteActiveRow(): void {
  const current = active.value
  if (current === null) return
  if (current.voucherId === null) {
    activateNewRow()
    return
  }
  const voucher = findVoucher(current.voucherId)
  if (voucher !== null && isRecordedVoucherDeletion(voucher)) {
    pendingDeleteId.value = current.voucherId
    return
  }
  active.value = null
  store.deleteVoucher(current.voucherId)
}

// 確認の窓の「削除」
function confirmDelete(): void {
  const voucherId = pendingDeleteId.value
  if (voucherId === null) return
  pendingDeleteId.value = null
  active.value = null
  store.deleteVoucher(voucherId)
}

// 確認の窓の「やめる」。帳簿は変えず、行は打ちかけの値のまま残す
function cancelDelete(): void {
  pendingDeleteId.value = null
}

// command + 数字（1〜9）でタブの切り替え、command + Z で取り消し、shift + command + Z でやり直し、command + delete で行の削除。
// return で欄から出たあと（入力している行があり、フォーカスがどこにも無い）の tab は、出た欄の次の欄へ移し、return は、行を確定して閉じる。
// 開いた伝票でも、フォーカスがどこにも無いときの return は、伝票を確定して閉じる
const onKeydown = usePaneKeydown(handlePaneKey)
function handlePaneKey(event: KeyboardEvent): void {
  if (isComposingKey(event)) return
  const editor = active.value === null ? null : rowEditor.value
  const isHandled = handleKeyOutsideFields(event, {
    moveByTab: editor === null ? null : editor.moveByTab,
    confirm: active.value !== null ? confirmActiveRow : openSlip.value !== null ? confirmOpenSlip : null,
  })
  if (isHandled) return
  const undoRedo = undoRedoKey(event)
  if (undoRedo !== null) {
    if (isLedgerLocked.value) return
    event.preventDefault()
    undoOrRedo(undoRedo === 'redo')
    return
  }
  if (!event.metaKey || event.ctrlKey || event.altKey) return
  if (event.shiftKey) return
  if (event.key.toLowerCase() === 'd') {
    if (duplicateTarget.value === null) return
    event.preventDefault()
    duplicateRow()
    return
  }
  if (event.key === 'Backspace') {
    // 入力している行が無いとき（開いた伝票の日付の欄など）は、欄の文字を消すキーとして残す
    if (isLedgerLocked.value || active.value === null) return
    event.preventDefault()
    deleteActiveRow()
    return
  }
  if (!/^[1-9]$/.test(event.key)) return
  const tab = tabs.value[Number(event.key) - 1]
  if (tab === undefined) return
  event.preventDefault()
  selectTab(tab)
}

// 行の番号のボタンの読み上げ名。帳簿に入る前の入力途中の行は番号を持たない（保存形式.md 4.3）ので、表の中の何行目かで見分ける。
// 「振伝」の印の行は、伝票を開くボタン（帳簿に入る前の入力途中の振替伝票は、番号が無い）
function rowEntryLabel(rows: readonly CashbookInputRow[], view: RowView): string {
  if (isSlipRow(view)) {
    return view.row.no === null ? `入力途中の伝票（${cashbookRowPosition(rows, view.row)}行目）を開く` : `${view.row.no}番の伝票を開く`
  }
  if (view.row.no !== null) return `${view.row.no}番の行を修正`
  return `入力途中の行（${cashbookRowPosition(rows, view.row)}行目）を修正`
}

// 番号の無い行は、ボタンの説明（aria-describedby）に行の欄の中身も付ける
const ROW_DESCRIPTION_FIELDS: readonly CashbookField[] = ['date', 'counterpart', 'subAccount', 'text', 'income', 'expense']
const rowIdBase = useId()

// 番号の無い行の欄の id。番号のある行は undefined（id を付けない）
function describedCellId(view: RowView, field: CashbookField): string | undefined {
  return view.row.no === null ? `${rowIdBase}-${view.key}-${field}` : undefined
}

function rowEntryDescription(view: RowView): string | undefined {
  if (view.row.no !== null) return undefined
  return ROW_DESCRIPTION_FIELDS.map((field) => describedCellId(view, field)).join(' ')
}

// 番号をボタンにする行か。入力できる行（確定済みの年度と、同じ伝票から2行出た行は入れない）と、伝票を開ける行
function hasRowEntry(view: RowView): boolean {
  return isSlipRow(view) || (!isLedgerLocked.value && view.input !== null)
}

// 理由の出る欄は、入力の欄と同じ赤い枠の箱にする（値が空でも箱を出す）
function alertBoxClass(view: RowView, field: CashbookField): string[] {
  return view.alertFields.has(field) ? ['cell-input', 'has-error', 'field-box'] : []
}

function boxedCellClass(view: RowView, field: CashbookField): string[] {
  return view.alertFields.has(field) ? ['boxed'] : []
}

function amountText(amount: number | null): string {
  return amount === null ? '' : formatAmount(amount)
}

// ウインドウを閉じる要求のとき、この画面を出している間は入力中の行と伝票を確定する（保存を待って閉じさせるのは store。どの画面でも待つ）
const stopCloseRequests = store.onCloseRequested(() => void leaveInput())
// アプリの終了の要求のときも、この画面を出している間は入力中の行と伝票を確定する（保存を待って終わらせるのは store。どの画面でも待つ）
const stopTerminateRequests = store.onTerminateRequested(() => void leaveInput())
// 帳簿を開いたまま別の帳簿へ切り替わるときは、入力中の行と伝票を、入力した帳簿へ確定してから切り替える
const stopLedgerOpens = store.onBeforeLedgerOpen(() => void leaveInput())

// 伝票を指定して開かれたときは、その伝票の行が出るタブを全期間で出し、行を押したときと同じ状態にする。帳簿に無ければ、先頭のタブのまま。
// 入力途中の行（帳票の「行を見る」など）は、赤い行と理由を出したまま、いちばん左の直す欄から入力を始める
const requestedVoucherId = session.takeRequestedVoucherId()
const requestedTab = requestedVoucherId === null ? null : findCashbookTabOfVoucher(year.value, requestedVoucherId)
// 配置のボタンへ移ると行を離れるため、配置後に表示する記入を覚えておく。
let awaitingPlacement: Pick<CashbookResume, 'voucher' | 'target'> | null = null

function openRequestedRow(voucherId: string, tab: CashbookTab): void {
  // 期間は session が覚えているので、前に選んだ月のままにせず、全期間に戻す
  period.value = { type: 'all' }
  selectedKey.value = cashbookTabKey(tab)
  const view = rowViews.value.find((item) => item.row.voucherId === voucherId)
  if (view !== undefined) activateRow(view, [...view.alertFields][0] ?? 'date', view.row.isDraft)
}

if (requestedVoucherId !== null && requestedTab !== null) openRequestedRow(requestedVoucherId, requestedTab)

// 指定された伝票の行が補助科目に入っていないので、タブに出なかったときの、その伝票と、その行の知らせの勘定科目（要件定義.md 5.1「補助科目の無い行」）。
// その勘定科目の知らせから補助科目に入れたら、指定されたときと同じに、伝票の行を出す。ほかの勘定科目に入れたとき・やめたときは、指定を残す
type PendingRequest = { voucherId: string; accountIds: readonly string[] }
function pendingRequestOf(voucherId: string): PendingRequest | null {
  const accountIds = subAccountRowNoticeAccountIdsOf(year.value, voucherId)
  return accountIds.length === 0 ? null : { voucherId, accountIds }
}
const pendingRequest = shallowRef<PendingRequest | null>(requestedVoucherId !== null && requestedTab === null ? pendingRequestOf(requestedVoucherId) : null)

function onRowsPlaced(accountId: string): void {
  if (awaitingPlacement?.target.accountId === accountId) {
    const placed = findVoucher(awaitingPlacement.voucher.id)
    const tab = placed === null ? undefined : tabOfSavedEntry(awaitingPlacement, placed)
    if (tab !== undefined) {
      awaitingPlacement = null
      selectedKey.value = cashbookTabKey(tab)
    }
  }
  const pending = pendingRequest.value
  if (pending === null || !pending.accountIds.includes(accountId)) return
  const tab = findCashbookTabOfVoucher(year.value, pending.voucherId)
  if (tab === null) {
    // 伝票に、まだ補助科目に入っていない別の勘定科目の行が残っている
    pendingRequest.value = pendingRequestOf(pending.voucherId)
    return
  }
  pendingRequest.value = null
  leaveInput()
  openRequestedRow(pending.voucherId, tab)
  void nextTick(() => scrollToVoucherRow(pending.voucherId))
}

// 画面を出したまま帳簿を開き直した・別の帳簿に切り替えたときに、削除の確認の窓と、指定の残りを残さない（タブと期間は session が戻す）
watch(
  store.openedCount,
  () => {
    // 前の帳簿の伝票を消す窓は、開き直した帳簿では出さない
    pendingDeleteId.value = null
    pendingRequest.value = null
    awaitingPlacement = null
  },
  { flush: 'sync' },
)

// 入力の途中でほかの画面へ移って戻ったときは、離れたときのタブと期間で、同じ行の同じ欄から続ける。伝票を指定して開かれたときは続けない。
// 離れている間に伝票が変わっていたら（取り消しなど）、打ちかけの値は使わず、今の伝票の値で入る。無くなっていたら、続けない
const resumed = session.takeCashbookResume()

function tabOfSavedEntry(saved: Pick<CashbookResume, 'voucher' | 'target'>, voucher: Voucher): CashbookTab | undefined {
  if (voucher.kind !== 'cashbook') return undefined
  const debit = saved.voucher.lines[0].debit
  const side = debit !== null && isLedgerTarget(saved.target, debit.accountId, debit.subAccountId) ? 'debit' : 'credit'
  const entry = voucher.lines[0][side]
  if (entry === null || entry.accountId !== saved.target.accountId) return undefined
  return tabs.value.find((tab) => isLedgerTarget(tab, entry.accountId, entry.subAccountId))
}

function resumeInput(resume: CashbookResume): boolean {
  const voucher = findVoucher(resume.voucher.id)
  if (isLedgerLocked.value || voucher === null || !isInPeriod(voucher, resume.period)) return false
  const { accountId, subAccountId } = resume.target
  const isUnplaced = (subAccountId === null || subAccountId === WITHOUT_SUB_ACCOUNT) &&
    subAccountRowNoticeAccountIdsOf(year.value, voucher.id).includes(accountId)
  let tab: CashbookTab | undefined
  if (isUnplaced) {
    // 別の伝票で補助科目が表示に戻ると、保存した行がどのタブにも属さなくなる。
    const account = indexAccounts(year.value).account(accountId)
    tab = { accountId, accountName: account.name, subAccountId: WITHOUT_SUB_ACCOUNT, subAccountName: NO_SUB_ACCOUNT_NAME }
  } else {
    tab = tabs.value.find((item) => item.accountId === accountId && item.subAccountId === subAccountId && hasLedgerTargetEntry(voucher, item))
      ?? tabOfSavedEntry(resume, voucher)
  }
  if (tab === undefined) return false
  const input = cashbookRowInputFromVoucher(voucher, tab, year.value)
  if (input === null) return false
  const shown = isUnplaced ? tabs.value.find((item) => item.accountId === accountId) : tab
  if (shown !== undefined) selectedKey.value = cashbookTabKey(shown)
  period.value = resume.period
  activate(voucher.id, input, resume.field, { saveTab: isUnplaced ? tab : undefined })
  if (active.value !== null && voucher === resume.voucher) {
    activeInput.value = resume.input
    active.value = { ...active.value, resumedTexts: resume.texts }
  }
  return true
}

const isResumed = resumed !== null && requestedVoucherId === null && resumeInput(resumed)

const pageElement = ref<HTMLElement | null>(null)

// 指定された行か、続きから入力する行を、見える所に出す
function scrollToRequestedRow(): void {
  const voucherId = isResumed ? resumed?.voucher.id : requestedTab === null ? undefined : requestedVoucherId
  if (voucherId == null) return
  scrollToVoucherRow(voucherId)
}

function scrollToVoucherRow(voucherId: string): void {
  const row = pageElement.value?.querySelector(`[data-voucher-id="${voucherId}"]`)
  row?.scrollIntoView({ block: 'center', inline: 'nearest' })
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  document.addEventListener('pointerdown', onPress)
  scrollToRequestedRow()
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  document.removeEventListener('pointerdown', onPress)
  document.removeEventListener('pointerup', onReleaseOutside)
  isPressingOutside = false
  stopCloseRequests()
  stopTerminateRequests()
  stopLedgerOpens()
  const resume = leaveInput() ?? leftToOutside
  if (resume !== null) session.keepCashbookResume(resume)
})
</script>

<template>
  <div ref="pageElement" class="mw">
    <div class="top">
      <h1 class="title">出納帳</h1>
      <div v-if="bookWindow?.right.value" class="tabs">
        <DropdownMenu :toggle-text="'勘定科目：' + (selectedTab ? cashbookTabName(selectedTab) : '')" list-label="出納帳の科目" is-above-notice v-slot="{ close }">
          <button v-for="tab in tabs" :key="cashbookTabKey(tab)" type="button" role="menuitemradio" class="option"
            :aria-checked="selectedTab !== null && cashbookTabKey(tab) === cashbookTabKey(selectedTab)" @click="selectTab(tab); close()">
            {{ cashbookTabName(tab) }}
          </button>
        </DropdownMenu>
        <CashbookTabAdd :items="addableTabs" @choose="addTab" />
      </div>
      <div v-else role="tablist" aria-label="出納帳の科目" class="tabs">
        <span v-for="(tab, index) in tabs" :key="cashbookTabKey(tab)" class="b tab-group button-tab">
          <button
            type="button"
            role="tab"
            class="b"
            :aria-selected="selectedTab !== null && cashbookTabKey(tab) === cashbookTabKey(selectedTab)"
            @click="selectTab(tab)"
          >
            <span v-if="index < SHORTCUT_TAB_COUNT" class="k">{{ keyLabel(`⌘${index + 1}`) }}</span> {{ cashbookTabName(tab) }}
          </button>
          <button v-if="isRemovableTab(tab)" type="button" class="remove-mark" :aria-label="`${cashbookTabName(tab)}のタブを消す`" @click="removeTab(tab)">
            ×
          </button>
        </span>
        <CashbookTabAdd :items="addableTabs" @choose="addTab" />
      </div>
      <PeriodSelect :model-value="period" @update:model-value="changePeriod" />
      <div v-if="summary !== null" class="summary">
        <div>
          <div class="m label">現在の残高</div>
          <div class="n value current">{{ formatAmount(summary.balance) }}</div>
        </div>
        <div>
          <div class="m label">{{ summary.month }}月の収入</div>
          <div class="n value">{{ formatAmount(summary.income) }}</div>
        </div>
        <div>
          <div class="m label">{{ summary.month }}月の支出</div>
          <div class="n value">{{ formatAmount(summary.expense) }}</div>
        </div>
      </div>
    </div>

    <DraftReviewNotice />
    <SubAccountRowsNotice :requested-account-ids="pendingRequest?.accountIds" @placed="onRowsPlaced" />
    <template v-if="unplacedTab !== null && active !== null">
      <div class="hp">{{ cashbookTabName(unplacedTab) }}</div>
      <BookTable :columns="COLUMNS" @focusout="onTableFocusout">
        <CashbookRowEditor
          :key="editorVersion"
          :ref="setRowEditor"
          v-model:input="activeInput"
          v-model:has-own-input="hasOwnInput"
          :data-voucher-id="active.voucherId"
          :voucher-id="active.voucherId"
          :tab="unplacedTab"
          :no="unplacedVoucher?.no ?? null"
          :balance="null"
          :previous="null"
          :is-predicted-shown="false"
          :is-untouched-confirmed-row="unplacedVoucher?.draft === false && !hasUnsavedRowInput()"
          :initial-field="active.initialField"
          :is-draft-kept="active.isDraftKept"
          :resumed-texts="active.resumedTexts"
          :is-down-ignored="isDownIgnored"
          @leave="onEditorLeave"
          @confirm="confirmActiveRow"
          @placed="placeInitialInputs"
        />
      </BookTable>
    </template>
    <BookTable v-if="book !== null" :columns="COLUMNS" @focusout="onTableFocusout">
      <div class="r book-row">
        <div></div>
        <div class="m">{{ period.type === 'all' ? '期首' : '' }}</div>
        <div></div>
        <div></div>
        <div class="m">開始残高</div>
        <div></div>
        <div></div>
        <div class="n">{{ formatAmount(book.opening) }}</div>
      </div>
      <!-- 1つの伝票から2行出ることがある（同じ科目が伝票の中に2回あるとき）ので、key に伝票の中の何番目かを入れる -->
      <template v-for="(view, index) in rowViews" :key="view.key">
        <CashbookRowEditor
          v-if="isActiveRow(view)"
          :key="`editor/${editorVersion}`"
          :ref="setRowEditor"
          v-model:input="activeInput"
          v-model:has-own-input="hasOwnInput"
          :data-voucher-id="view.row.voucherId"
          :voucher-id="view.row.voucherId"
          :tab="book.tab"
          :no="view.row.no"
          :balance="view.row.balance"
          :is-predicted-shown="view.row.isDraft"
          :is-untouched-confirmed-row="!view.row.isDraft && !hasUnsavedRowInput()"
          :previous="previousRowOf(index)"
          :initial-field="active?.initialField ?? 'date'"
          :is-draft-kept="active?.isDraftKept ?? false"
          :resumed-texts="active?.resumedTexts"
          :is-down-ignored="isDownIgnored"
          @leave="onEditorLeave"
          @confirm="confirmActiveRow"
          @placed="placeInitialInputs"
        />
        <!-- 直せる行は、番号のボタンからキーボードでも入れる（ボタンの click は行の click へ伝わる） -->
        <div v-else class="r book-row" :class="{ draft: view.row.isDraft, openable: isSlipRow(view), 'open-slip': isOpenSlipRow(view) }" :data-voucher-id="view.row.voucherId" @click="onRowClick(view, $event)">
          <div class="n m">
            <button
              v-if="hasRowEntry(view)"
              type="button"
              class="row-entry"
              :aria-label="rowEntryLabel(book.rows, view)"
              :aria-describedby="rowEntryDescription(view)"
              :aria-expanded="isSlipRow(view) ? isOpenSlipRow(view) : undefined"
            >{{ view.row.no }}</button>
            <template v-else>{{ view.row.no }}</template>
          </div>
          <!-- 入力途中の行は、理由の出る欄を赤い枠の箱にする（InputStates.dc.html の 5・7） -->
          <div :class="boxedCellClass(view, 'date')"><span :id="describedCellId(view, 'date')" :class="alertBoxClass(view, 'date')">{{ view.dateText }}</span></div>
          <div :class="boxedCellClass(view, 'counterpart')">
            <span :id="describedCellId(view, 'counterpart')" :class="alertBoxClass(view, 'counterpart')">{{ view.row.counterpartName }}</span>
          </div>
          <div :class="boxedCellClass(view, 'subAccount')">
            <span :id="describedCellId(view, 'subAccount')" :class="alertBoxClass(view, 'subAccount')">{{ view.row.subAccountName ?? '' }}</span>
          </div>
          <div :class="[boxedCellClass(view, 'text'), { 'with-percent': view.row.businessPercent !== null }]">
            <span :id="describedCellId(view, 'text')" :class="[alertBoxClass(view, 'text'), { 'text-part': view.row.businessPercent !== null }]">{{ view.row.text }}</span
            ><span v-if="view.row.kind !== 'cashbook'" class="other-kind">{{ otherKindMark(view.row.kind) }}</span
            ><span v-if="view.row.businessPercent !== null" class="percent-mark">事業用 {{ view.row.businessPercent }}%</span>
          </div>
          <div class="n" :class="boxedCellClass(view, 'income')">
            <span :id="describedCellId(view, 'income')" :class="alertBoxClass(view, 'income')">{{ amountText(view.row.income) }}</span>
          </div>
          <div class="n" :class="boxedCellClass(view, 'expense')">
            <span :id="describedCellId(view, 'expense')" :class="alertBoxClass(view, 'expense')">{{ amountText(view.row.expense) }}</span>
          </div>
          <div class="n">{{ view.row.balance === null ? '' : formatAmount(view.row.balance) }}</div>
          <RowAlerts v-if="rowAlerts(view).length > 0" :alerts="rowAlerts(view)" />
        </div>
        <!-- 「振伝」の印の行を押すと、すぐ下に伝票の表を開く。新規・複製・ブックマーク・前後の伝票のボタンは出さない -->
        <div v-if="isOpenSlipRow(view) && slipInput !== null" class="slip-row open-slip" :class="{ draft: view.row.isDraft }">
          <TransferVoucherTable
            :ref="(table: unknown) => setSlipTable(view.key, table)"
            v-model:input="slipInput"
            :no="view.row.no"
            :saved-voucher="openSlipVoucher"
            :is-read-only="isOpenSlipReadOnly"
            :is-saved-draft="openSlipVoucher?.draft === true"
            :previous-date="previousRowOf(index)?.date ?? null"
            :is-kept-on-focus-to="isInOpenSlipRow"
            @leave="leaveOpenSlip"
            @confirm="leaveOpenSlip"
            @register="moveToNeighborRow('forward')"
            @leave-backward="(key) => moveToNeighborRow('backward', key === 'up' ? 'date' : null)"
            @leave-forward="moveToNeighborRow('forward')"
            @placed="placeInitialInputs"
          />
        </div>
      </template>
      <!-- いちばん下の新しい行。確定済みの年度と、入力途中の行を入力している間は出さない -->
      <template v-if="!isLedgerLocked && !isNewRowHidden">
        <CashbookRowEditor
          v-if="isBottomRowActive"
          :key="`new/${editorVersion}`"
          :ref="setRowEditor"
          v-model:input="activeInput"
          v-model:has-own-input="hasOwnInput"
          :tab="book.tab"
          :no="null"
          :balance="null"
          :is-predicted-shown="true"
          :previous="lastRow"
          :is-draft-kept="active?.isDraftKept ?? false"
          :initial-field="active?.initialField ?? 'date'"
          :is-down-ignored="isDownIgnored"
          @leave="onEditorLeave"
          @confirm="confirmActiveRow"
        />
        <div v-else class="r book-row" @click="onNewRowClick">
          <div><button type="button" class="row-entry" aria-label="新しい行を入力"></button></div>
          <!-- 押す前から、入力できる欄に枠を出す（見た目だけの箱。押した欄から入力が始まる） -->
          <div v-for="(field, index) in CELL_FIELDS.slice(1)" :key="index" :class="{ boxed: field !== null }">
            <span v-if="field !== null" class="cell-input field-box"></span>
          </div>
        </div>
      </template>
    </BookTable>

    <ErrorNotice :message="copyNotice" />
    <div v-if="!isLedgerLocked" class="keys">
      <span><span class="k">{{ keyLabel('tab') }}</span> 次の項目</span>
      <span><span class="k">{{ keyLabel('return') }}</span> 一覧を開く</span>
      <span><span class="k">{{ keyLabel('⌘Z') }}</span> 取り消し</span>
      <span><span class="k">{{ keyLabel('⌘⌫') }}</span> 行を削除</span>
      <button ref="duplicateButton" type="button" class="b" :disabled="duplicateTarget === null" @mousedown.prevent @click="duplicateRow"><span class="k">{{ keyLabel('⌘D') }}</span> 複製</button>
      <span><span class="k">%</span> 按分</span>
      <DateKeyHints />
      <span>行を離れると保存</span>
    </div>
    <ConfirmDialog v-if="pendingDeleteId !== null" action="delete" title="この行を削除しますか？" @confirm="confirmDelete" @cancel="cancelDelete" />
  </div>
</template>

<style scoped>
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
/* 伝票を開いている行と、開いた伝票のまわり。入力している行と同じ空色で、ひとまとまりに見せる（入力途中の伝票は、下の .draft の赤） */
.open-slip {
  background: var(--sky-pale);
}
/* 行を離れたあとの入力途中の行と、入力途中の振替伝票の行（docs/design/InputStates.dc.html の 7・8） */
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
/* 押すと伝票が開く「振伝」の行（開いている間は、押すと閉じる） */
.openable {
  cursor: pointer;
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
/* 表の下のキーの説明（docs/design/Main.dc.html） */
.keys {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  margin-top: 10px;
  font-size: 12px;
  color: var(--gray-heading);
}
/* 行のすぐ下に開いた伝票（振替伝票の画面と同じ表） */
.slip-row {
  padding: 8px 12px 12px;
  border-bottom: 1px solid var(--gray-row-line);
}
/* 伝票の幅は枠の幅までなので、狭いウインドウで表を横にずらしたときも、行の右端まで同じ色と下の線にする。
   border-image の外側への塗りは、スクロールの範囲を広げない */
.slip-row.open-slip {
  --slip-color: var(--sky-pale);
  border-image: linear-gradient(to top, var(--gray-row-line) 1px, var(--slip-color) 1px) 0 fill / 0 / 0 100vw 0 0;
}
.slip-row.draft {
  --slip-color: var(--red-pale);
}
/* ほかの kind の伝票で入った行の印 */
.other-kind {
  background: var(--gray-hover);
  color: var(--gray-heading);
  border-radius: 4px;
  padding: 1px 6px;
  font-size: 11px;
  margin-left: 6px;
}
</style>
