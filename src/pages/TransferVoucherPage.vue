<script setup lang="ts">
// 振替伝票（要件定義.md 4章・5.4、docs/design/Furikae.dc.html）。伝票を1枚ずつ出し、表の行を押すと、その行を入力できる。
// 伝票の一覧・枚数・直せるか・入力の状態は core/ledger の計算を使う。保存・削除・複製・ブックマーク・取り消しは store に任せる。
// 伝票を離れたとき（表の外へ移る、別の伝票・新しい伝票へ移る、最後の摘要で tab、画面を離れる、ウインドウを閉じる）に、その伝票を保存する。
// 確定済みの年度（status が closed）は見るだけにする（伝票は見るだけで、変更のボタンは押せない）。
// 閲覧のみで開いた帳簿（ほかのパソコンで開いている帳簿）も、確定済みの年度と同じく見るだけにする。
// ブックマークは、「ブックマークを追加」と一覧の「変更」で伝票の表の場所に設定の画面を出し、行のドラッグと option + ↑ / ↓ で並べ替える（Issue 旧#32）。
import { usePaneKeydown } from '../components/paneKeys'
import { computed, nextTick, onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from 'vue'
import {
  canEditTransferVoucher,
  defaultBookmarkName,
  emptyTransferVoucherInput,
  evaluateTransferVoucher,
  findChangedTransferVoucher,
  hasVoucherDate,
  isInPeriod,
  isRecordedVoucherDeletion,
  isSameTransferInput,
  listTransferVouchers,
  newBookmarkInput,
  periodOfVoucher,
  placeTransferInput,
  previousTransferVoucherDate,
  transferInputFromVoucher,
  withTrailingBlankLine,
} from '@core/ledger'
import type { Period, PlacedRows, TransferVoucherInput } from '@core/ledger'
import type { Voucher, YearFile } from '@core/model'
import BookmarkEditor from '../components/BookmarkEditor.vue'
import type { BookmarkEditTarget } from '../components/BookmarkEditor.vue'
import DateKeyHints from '../components/DateKeyHints.vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import DraftReviewNotice from '../components/DraftReviewNotice.vue'
import PeriodSelect from '../components/PeriodSelect.vue'
import StepMark from '../components/StepMark.vue'
import TransferVoucherTable from '../components/TransferVoucherTable.vue'
import { useDragReorder } from '../components/dragReorder'
import { periodName } from '../components/format'
import { isComposingKey, keyLabel, undoRedoKey } from '../components/keyboard'
import { useLeaveOnBlankPress } from '../components/outsidePress'
import { useAppContext } from '../stores/appContext'

const { store, session } = useAppContext()

// control + 数字で選べるのは9番目まで
const SHORTCUT_BOOKMARK_COUNT = 9

// 期間は session が持つ（保存しない。開いた画面のタブごとに覚える。要件定義.md 3章「開いた画面のタブ」）。帳簿を開き直すと、全期間に戻る。
// shownVoucherId は、タブへ戻ったときと別ウインドウへ移したときに出し直す伝票。
const { period, voucherId: shownVoucherId } = session.pageState.transfer

const year = computed(() => {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
})

const office = computed(() => {
  if (store.office.value === null) throw new Error('帳簿を開いていない')
  return store.office.value
})

// 帳簿を変えられない間か（確定済みの年度と、閲覧のみで開いた帳簿）
const isLedgerLocked = computed(() => !store.canEditLedger.value)

// 出している伝票。voucherId が null なら、まだ保存していない新しい伝票。initialInput は、出したとき（保存したとき）の入力
type CurrentVoucher = { voucherId: string | null; initialInput: TransferVoucherInput }

function newVoucher(): CurrentVoucher {
  // 期間で「決算整理」を選んでいる間に作った伝票は、決算整理の伝票にする
  return { voucherId: null, initialInput: emptyTransferVoucherInput(period.value.type === 'closing') }
}

// 画面を開くと、空の新しい伝票を出す（帳票の「行を見る」などから来たときは、あとで指定の伝票に替える）
const current = shallowRef<CurrentVoucher>(newVoucher())
// 出している伝票の、いまの入力（伝票の表が v-model で書き換える）
const input = shallowRef<TransferVoucherInput>(current.value.initialInput)

type VoucherTable = {
  reset: (isStartingInput: boolean, keepsDraft?: boolean) => Promise<void>
  startAtProblem: () => Promise<void>
  isConfirmingRemoval: boolean
  isEditing: boolean
  hasUnchosenText: boolean
}
const table = useTemplateRef<VoucherTable>('table')

// 期間に入る伝票（振替・取り込み・按分・減価償却）。枚数と前後の伝票は、この一覧から出す
const vouchers = computed(() => listTransferVouchers(year.value, period.value))

function findVoucher(voucherId: string): Voucher | null {
  return year.value.vouchers.find((voucher) => voucher.id === voucherId) ?? null
}

const currentVoucher = computed(() => (current.value.voucherId === null ? null : findVoucher(current.value.voucherId)))
// 出している伝票が、一覧の何番目か（0から）。新しい伝票は -1
const currentIndex = computed(() => vouchers.value.findIndex((voucher) => voucher.id === current.value.voucherId))
const state = computed(() => evaluateTransferVoucher(input.value, year.value))

// 見るだけの伝票か（確定済みの年度と、手で修正できない伝票）
const isReadOnly = computed(() => isLedgerLocked.value || (currentVoucher.value !== null && !canEditTransferVoucher(year.value, currentVoucher.value)))
// 候補から選んでいない文字が、入力している行に残っているか
const hasUnchosenText = computed(() => table.value?.hasUnchosenText === true)
// 何も入っていない新しい伝票は、消すものが無い
const canDelete = computed(() => !isReadOnly.value && (current.value.voucherId !== null || !state.value.isEmpty || hasUnchosenText.value))
const canGoPrevious = computed(() => (currentIndex.value === -1 ? vouchers.value.length > 0 : currentIndex.value > 0))
const canGoNext = computed(() => currentIndex.value !== -1 && currentIndex.value < vouchers.value.length - 1)
const positionText = computed(() => (currentIndex.value === -1 ? '新規' : String(currentIndex.value + 1)))
const previousDate = computed(() => previousTransferVoucherDate(vouchers.value, current.value.voucherId))

// 伝票を出す。isStartingInput が真なら、最初の欄（決算整理の伝票は借方科目）から入力を始める
function show(next: CurrentVoucher, isStartingInput: boolean, keepsDraft = false): void {
  // 日付だけの伝票は、行が0件で戻るので、空の行を足す
  const initialInput = withTrailingBlankLine(next.initialInput)
  current.value = { voucherId: next.voucherId, initialInput }
  input.value = initialInput
  if (store.isViewOnly) shownVoucherId.value = next.voucherId
  void table.value?.reset(isStartingInput, keepsDraft)
}

function showVoucher(voucher: Voucher): void {
  show({ voucherId: voucher.id, initialInput: transferInputFromVoucher(voucher) }, false)
}

// 伝票が表示している期間に入らないときは、その伝票の入る期間へ表示を移す。日付のある伝票は、その伝票の月（決算整理の伝票は「決算整理」）へ。
// 日付が null の伝票は、どの月にも出るが、「決算整理」には出ないので、全期間へ移す
function followPeriodOf(voucher: Voucher): void {
  if (isInPeriod(voucher, period.value)) return
  period.value = hasVoucherDate(voucher) ? periodOfVoucher(voucher) : { type: 'all' }
}

// 出している伝票を保存する。保存したら、出している伝票を保存した伝票に置き換える（続けて呼ばれても、伝票を2枚作らない）。
// 確定済みの年度、手で修正できない伝票、何も入っていない新しい伝票、手を入れていない既にある伝票は保存しない
function commit(): void {
  // 入力から作り直すと値が変わる伝票（日付の無い決算整理の伝票など）があるので、出しただけの伝票は作り直さない
  if (current.value.voucherId !== null && !hasUnsavedInput()) {
    input.value = current.value.initialInput
    return
  }
  const saved = store.saveTransferVoucher({ voucherId: current.value.voucherId, input: input.value, hasUnchosenText: hasUnchosenText.value })
  if (saved === null) return
  const initialInput = withTrailingBlankLine(transferInputFromVoucher(saved))
  current.value = { voucherId: saved.id, initialInput }
  input.value = initialInput
  followPeriodOf(saved)
}

// 補助科目を足して、前からある行を補助科目に入れたとき。出している既にある伝票の、出したときの入力を、帳簿と同じにする
// （入れた分は帳簿に入っているので、まだ保存していない変更として捨てず、command + Z で帳簿の取り消しへ進めるため）
function placeInitialInput(placed: PlacedRows): void {
  if (current.value.voucherId !== null) current.value = { ...current.value, initialInput: placeTransferInput(current.value.initialInput, placed) }
}

// ボタンから伝票を離れる。押してもフォーカスが移らない環境でも、伝票を保存し、入力している最中の表示をやめる
function leaveVoucher(): void {
  commit()
  void table.value?.reset(false)
}

// 出している伝票が入力途中で、直すか消すまで、新しい伝票（新規・複製・ブックマーク）へ進めないか。
// 何も入れていない新しい伝票と、変えていない帳簿の伝票（前の決まりで確定したものを含む）・手で修正できない伝票からは進める
const isBlockedByDraft = computed(() => {
  if (isReadOnly.value || state.value.canConfirm) return false
  return currentVoucher.value?.draft === true || hasUnsavedInput() || hasUnchosenText.value
})

// 進めないときは、赤くして理由を出し、最初の直す欄に入る
function stopAtDraft(): boolean {
  if (!isBlockedByDraft.value) return false
  void table.value?.startAtProblem()
  return true
}

// 新しい伝票へ進む前に、出している伝票を保存する。進めないときは偽。
// 手を入れていない複製・ブックマークの伝票は、失うものが無いので、保存せずに入れ替える（ブックマークの選び間違いを、入力途中の伝票として残さない）
function leaveForNew(): boolean {
  const isUntouchedCopy = current.value.voucherId === null && isSameTransferInput(current.value.initialInput, input.value)
  if (isUntouchedCopy && !hasUnchosenText.value) return true
  if (stopAtDraft()) return false
  commit()
  return true
}

// 新規伝票のボタンと command + N
function createNew(): void {
  if (!leaveForNew()) return
  show(newVoucher(), true)
}

// 最後の摘要で tab を押したとき。登録して新しい伝票へ移る（手を入れていない複製も、入れ替えずに登録する）
function registerAndCreateNew(): void {
  if (stopAtDraft()) return
  commit()
  show(newVoucher(), true)
}

// 複製は、期間の選択に関係なく、元の伝票が決算整理なら決算整理の伝票にする
function duplicate(): void {
  if (stopAtDraft()) return
  commit()
  const { voucherId } = current.value
  const copy = voucherId === null ? null : store.duplicateTransferVoucher(voucherId)
  if (copy !== null) show({ voucherId: null, initialInput: copy }, true)
}

// 削除の確認の窓を出している、消す伝票の ID（窓を出していなければ null）
const pendingDeleteId = shallowRef<string | null>(null)

// 表の外の何も無い所を押したら、伝票を離れる（出納帳と同じ）。削除の確認の窓を出している間は離れない
useLeaveOnBlankPress(
  () => table.value?.isEditing === true && !table.value.isConfirmingRemoval && pendingDeleteId.value === null,
  leaveVoucher,
)

// 帳簿に入ったことのある伝票（訂正・削除の履歴に残る削除）は、確認の窓を出してから消す。入力途中の伝票は、すぐ消す。
// どちらも、まだ保存していない変更は保存してから消し、command + Z で変更した中身に戻せるようにする。
// 入力途中の伝票でも、まだ保存していない変更で欄がそろっていれば、保存すると帳簿に入るので、確認の窓を出す。
// 窓を出すときは、「削除」を押すまで変更を保存しない（「やめる」で帳簿を変えないため）。
// 新しい伝票は、保存してから決める（保存すると帳簿に入ることがある）
function deleteCurrent(): void {
  if (current.value.voucherId === null) commit()
  const { voucherId } = current.value
  const voucher = voucherId === null ? null : findVoucher(voucherId)
  if (voucher !== null && (isRecordedVoucherDeletion(voucher) || (hasUnsavedInput() && state.value.canConfirm))) {
    pendingDeleteId.value = voucher.id
    return
  }
  if (voucherId !== null) {
    commit()
    store.deleteTransferVoucher(voucherId)
  }
  show(newVoucher(), false)
}

// 確認の窓の「削除」。まだ保存していない変更は、保存してから消す（command + Z で、変更した中身に戻る）
function confirmDelete(): void {
  const voucherId = pendingDeleteId.value
  if (voucherId === null) return
  pendingDeleteId.value = null
  commit()
  store.deleteTransferVoucher(voucherId)
  show(newVoucher(), false)
}

// 確認の窓の「やめる」。伝票は消さず、出したままにする
function cancelDelete(): void {
  pendingDeleteId.value = null
}

// 前の伝票・次の伝票。移り先は、離れる前の一覧で決める。新しい伝票の「前の伝票」は、一覧の最後
function move(step: -1 | 1): void {
  const target = currentIndex.value === -1 ? (step === -1 ? vouchers.value.at(-1) : undefined) : vouchers.value[currentIndex.value + step]
  const periodBefore = period.value
  leaveVoucher()
  // 保存で表示が別の月へ移ったら、保存した伝票を出したままにする
  if (period.value !== periodBefore || target === undefined) return
  const voucher = findVoucher(target.id)
  if (voucher !== null) showVoucher(voucher)
}

// 期間を変えると、その期間の空の新しい伝票を出す（画面を開いたときと同じ）
function changePeriod(next: Period): void {
  commit()
  period.value = next
  show(newVoucher(), false)
}

function hasUnsavedInput(): boolean {
  if (!isSameTransferInput(current.value.initialInput, input.value)) return true
  // 新しい伝票（複製・ブックマークから作った伝票を含む）は、空でなければ、まだ保存していない
  return current.value.voucherId === null && !state.value.isEmpty
}

// まだ保存していない変更があれば、その変更を捨てる。手を入れていない複製・ブックマークの伝票は、空の新しい伝票に戻す
function discardInput(): boolean {
  if (!hasUnsavedInput()) return false
  const isUntouched = isSameTransferInput(current.value.initialInput, input.value)
  show(isUntouched ? newVoucher() : current.value, true, !isUntouched)
  return true
}

// 出している伝票が帳簿から無くなったら（取り消し・やり直し、帳簿の読み直し）、空の新しい伝票を出す。
// 無くなった時点で替える（無い伝票の入力を持ち続けると、そこへ入れた値が保存されないため）
watch(
  currentVoucher,
  (voucher) => {
    if (current.value.voucherId !== null && voucher === null) show(newVoucher(), false)
  },
  { flush: 'sync' },
)

// 閲覧中の伝票に、元の画面での訂正を反映する。
watch(currentVoucher, (voucher) => {
  if (!store.isViewOnly || voucher === null) return
  if (!isSameTransferInput(current.value.initialInput, withTrailingBlankLine(transferInputFromVoucher(voucher)))) {
    showVoucher(voucher)
    followPeriodOf(voucher)
  }
})

// 取り消し・やり直しで足された・中身が変わった伝票があれば、その伝票を出す
function showChangeSince(before: YearFile): void {
  if (year.value === before) return
  const changed = findChangedTransferVoucher(before, year.value)
  if (changed === null) return
  showVoucher(changed)
  followPeriodOf(changed)
}

// まだ保存していない変更があるときの取り消しは、その変更だけを捨てる。
// やり直しは、何もしない（捨てた値は戻せず、先に保存すると、やり直しの履歴が消えるため。出納帳と同じ）
function undoOrRedo(isRedo: boolean): void {
  if (isRedo ? hasUnsavedInput() : discardInput()) return
  const before = year.value
  if (isRedo) store.redo()
  else store.undo()
  showChangeSince(before)
}

const bookmarks = computed(() => office.value.bookmarks)

// ブックマークを選ぶと、ひな型を複製した新しい伝票ができる。「決算整理」を選んでいる間は、決算整理の伝票にする
function chooseBookmark(bookmarkId: string): void {
  if (!leaveForNew()) return
  const copy = store.createTransferInputFromBookmark({ bookmarkId, isClosing: period.value.type === 'closing' })
  if (copy !== null) show({ voucherId: null, initialInput: copy }, true)
}

// 確認の窓は出さない。command + Z で戻せる
function deleteBookmark(bookmarkId: string): void {
  leaveVoucher()
  store.deleteBookmark(bookmarkId)
}

// 設定の画面で追加・変更しているブックマーク（出していなければ null）
const editingBookmark = shallowRef<BookmarkEditTarget | null>(null)
const isEditingBookmark = computed(() => editingBookmark.value !== null)
const addBookmarkButton = useTemplateRef<HTMLButtonElement>('addBookmarkButton')

// 一覧の行の「変更」のボタン（閉じたあとにフォーカスを戻す先）
const editButtons = new Map<string, HTMLButtonElement>()

function setEditButton(bookmarkId: string, element: unknown): void {
  if (element instanceof HTMLButtonElement) editButtons.set(bookmarkId, element)
  else editButtons.delete(bookmarkId)
}

// 「変更」を押すと、出している伝票は、ほかの伝票へ移るときと同じく保存し、伝票の表の場所に設定の画面を出す
function startBookmarkEdit(bookmarkId: string): void {
  leaveVoucher()
  editingBookmark.value = { bookmarkId }
}

// 「ブックマークを追加」も、伝票を保存してから設定の画面を出す。出していた伝票の行と、それから決めた名前を、初めから入れておく
function startBookmarkAdd(): void {
  leaveVoucher()
  editingBookmark.value = { bookmarkId: null, name: defaultBookmarkName(input.value, year.value), input: newBookmarkInput(office.value, input.value) }
}

// 保存した・やめたら、伝票の表に戻し、押したボタン（その行の「変更」か「ブックマークを追加」）へフォーカスを戻す
async function closeBookmarkEdit(): Promise<void> {
  const target = editingBookmark.value
  if (target === null) return
  editingBookmark.value = null
  await nextTick()
  if (target.bookmarkId === null) addBookmarkButton.value?.focus()
  else editButtons.get(target.bookmarkId)?.focus()
}

// 並べ替えられるか（確定済みの年度と、設定の画面を出している間は、並べ替えない）
const canReorderBookmarks = computed(() => !isLedgerLocked.value && !isEditingBookmark.value)

// ブックマークを、一覧の行と行の間の位置（0がいちばん上）へ動かす。動かしたら真
function moveBookmarkTo(bookmarkId: string, gapIndex: number): boolean {
  if (!canReorderBookmarks.value) return false
  return store.moveBookmark({ bookmarkId, gapIndex })
}

// 行のボタンにフォーカスがあるときの option + ↑ / ↓ で、1つ上・下へ動かす。動かしたあとも、同じボタンにフォーカスを残す
async function onBookmarkKeydown(bookmarkId: string, index: number, event: KeyboardEvent): Promise<void> {
  if (isComposingKey(event) || !event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
  event.preventDefault()
  const focused = event.target
  if (!moveBookmarkTo(bookmarkId, event.key === 'ArrowUp' ? index - 1 : index + 2)) return
  // 行の要素は ID で作るので同じ要素のまま動くが、動かすとフォーカスが外れることがあるため、戻す
  await nextTick()
  if (focused instanceof HTMLElement) focused.focus()
}

// 行をつかんで動かして並べ替える
const bookmarkList = useTemplateRef<HTMLElement>('bookmarkList')
const {
  draggingId: draggingBookmarkId,
  gapIndex: dropGapIndex,
  press: pressBookmark,
  clear: clearDrag,
} = useDragReorder({
  list: bookmarkList,
  rowSelector: '.bookmark',
  ids: () => bookmarks.value.map((bookmark) => bookmark.id),
  canDrag: () => canReorderBookmarks.value,
  move: moveBookmarkTo,
})

// command + N で新規伝票、command + D で複製、control + 数字（1〜9）でブックマーク、command + Z で取り消し、shift + command + Z でやり直し。
// 行の削除（command + delete）は、伝票の表が受け持つ
const onKeydown = usePaneKeydown(handlePaneKey)
function handlePaneKey(event: KeyboardEvent): void {
  // ブックマークの設定の画面を出している間は、欄のキー（文字の取り消しなど）を取らない
  if (isComposingKey(event) || isLedgerLocked.value || isEditingBookmark.value) return
  const undoRedo = undoRedoKey(event)
  if (undoRedo !== null) {
    event.preventDefault()
    undoOrRedo(undoRedo === 'redo')
    return
  }
  if (event.altKey || event.shiftKey || event.metaKey === event.ctrlKey) return
  if (event.metaKey) {
    const key = event.key.toLowerCase()
    if (key !== 'n' && key !== 'd') return
    event.preventDefault()
    if (key === 'n') createNew()
    else duplicate()
    return
  }
  if (!/^[1-9]$/.test(event.key)) return
  const bookmark = bookmarks.value[Number(event.key) - 1]
  if (bookmark === undefined) return
  event.preventDefault()
  chooseBookmark(bookmark.id)
}

// 同じ画面のまま別の帳簿へ切り替わったら、前の帳簿の伝票（ID）を持ち続けず、全期間の空の新しい伝票に戻す。
// 切り替わった時点（描き直しの前）で戻す（前の帳簿の入力を、切り替えた帳簿へ保存しないため）
watch(
  store.folder,
  () => {
    pendingDeleteId.value = null
    period.value = { type: 'all' }
    editingBookmark.value = null
    clearDrag()
    show(newVoucher(), false)
  },
  { flush: 'sync' },
)

// 同じ場所の帳簿を開き直したときは、出している伝票を、開いた帳簿の中身で出し直す。
// 前の入力を持ち続けると、次に伝票を離れたときに、外で新しくなった伝票を古い中身で上書きするため
watch(
  store.openedCount,
  () => {
    // 開き直した帳簿では、前の中身で出した削除の確認の窓と、設定の画面（打ちかけの値は保存しない）を出さない
    pendingDeleteId.value = null
    editingBookmark.value = null
    clearDrag()
    if (currentVoucher.value !== null) showVoucher(currentVoucher.value)
  },
  { flush: 'sync' },
)

// ウインドウを閉じる要求・アプリの終了の要求・別の帳簿へ切り替える前に、入力中の伝票を確定する（保存を待つのは store）。
// 保存すると途中の空の行が詰まるので、入力している行の表示もやめる（終了が取りやめになったあとの入力が、別の行に入らないように）
const stopCloseRequests = store.onCloseRequested(leaveVoucher)
const stopTerminateRequests = store.onTerminateRequested(leaveVoucher)
const stopLedgerOpens = store.onBeforeLedgerOpen(leaveVoucher)

// 伝票を指定して開かれたとき（帳票の「行を見る」など）は、その伝票を出す。帳簿に無ければ、空の新しい伝票のまま。
// 指定が無く、開いているタブへ移ったときは、離れたときに出していた伝票を出す（帳簿に無くなっていれば、空の新しい伝票のまま）
const requestedVoucherId = session.takeRequestedVoucherId()
const requestedVoucher = requestedVoucherId === null ? null : findVoucher(requestedVoucherId)
const keptVoucher = requestedVoucherId === null && session.isEnteredFromTab.value && shownVoucherId.value !== null ? findVoucher(shownVoucherId.value) : null
// 指定された伝票は、全期間で出す（期間は session が覚えているので、前に選んだ月のままにしない）
if (requestedVoucher !== null) period.value = { type: 'all' }
const firstVoucher = requestedVoucher ?? keptVoucher
if (firstVoucher !== null) {
  showVoucher(firstVoucher)
  if (keptVoucher !== null) followPeriodOf(keptVoucher)
} else if (store.isViewOnly) shownVoucherId.value = null

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  // 入力途中の伝票は、直す欄から入力を始める
  if (requestedVoucher?.draft === true) void table.value?.startAtProblem()
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  stopCloseRequests()
  stopTerminateRequests()
  stopLedgerOpens()
  commit()
  shownVoucherId.value = current.value.voucherId
})
</script>

<template>
  <div class="mw">
    <div class="top">
      <h1 class="title">振替伝票</h1>
      <PeriodSelect :model-value="period" :has-closing-option="true" @update:model-value="changePeriod" />
      <div class="actions">
        <button
          ref="addBookmarkButton"
          type="button"
          class="b"
          :disabled="isLedgerLocked || isEditingBookmark"
          @click="startBookmarkAdd"
        >
          ブックマークを追加
        </button>
      </div>
    </div>

    <DraftReviewNotice />
    <div class="columns">
      <BookmarkEditor v-if="editingBookmark !== null" :target="editingBookmark" class="voucher" @close="closeBookmarkEdit" />
      <TransferVoucherTable
        v-else
        ref="table"
        v-model:input="input"
        class="voucher"
        :no="currentVoucher?.no ?? null"
        :saved-voucher="currentVoucher"
        :is-read-only="isReadOnly"
        :is-saved-draft="currentVoucher?.draft === true"
        :previous-date="previousDate"
        :is-confirming-voucher-deletion="pendingDeleteId !== null"
        @leave="commit"
        @placed="placeInitialInput"
        @register="registerAndCreateNew"
      >
        <template #previous>
          <button type="button" class="b step" aria-label="前の伝票" :disabled="!canGoPrevious" @click="move(-1)"><StepMark direction="back" /></button>
        </template>
        <template #next>
          <button type="button" class="b step" aria-label="次の伝票" :disabled="!canGoNext" @click="move(1)"><StepMark direction="forward" /></button>
        </template>
        <template #count>
          <span class="m count">{{ periodName(period) }}の伝票 {{ positionText }} / {{ vouchers.length }}</span>
        </template>
        <template #actions>
          <!-- 押してもフォーカスを伝票の欄から移さない（移ると伝票を離れたとみなして保存し、確認の窓の「やめる」でも帳簿が変わるため。
               赤い理由が出てボタンの位置が下がり、押したことにならないのも防ぐ） -->
          <button type="button" class="b" :disabled="isLedgerLocked" @mousedown.prevent @click="createNew"><span class="k">{{ keyLabel('⌘N') }}</span> 新規伝票</button>
          <button type="button" class="b" :disabled="isLedgerLocked" @mousedown.prevent @click="duplicate"><span class="k">{{ keyLabel('⌘D') }}</span> 複製</button>
          <button type="button" class="b" data-keeps-input :disabled="!canDelete" @mousedown.prevent @click="deleteCurrent">削除</button>
        </template>
      </TransferVoucherTable>

      <aside ref="bookmarkList" aria-label="ブックマーク" class="card bookmarks" :class="{ sorting: draggingBookmarkId !== null }">
        <h2 class="bookmarks-title">ブックマーク（定型の伝票）</h2>
        <template v-for="(bookmark, index) in bookmarks" :key="bookmark.id">
          <!-- 落とす位置の線（docs/design/InputStates.dc.html の19） -->
          <div v-if="dropGapIndex === index" class="drop-line"></div>
          <div
            class="bookmark"
            :class="{ reorderable: canReorderBookmarks, dragging: draggingBookmarkId === bookmark.id }"
            @pointerdown="pressBookmark(bookmark.id, $event)"
            @keydown="onBookmarkKeydown(bookmark.id, index, $event)"
          >
            <!-- つかめることを示す点々の印。並べ替えられないときは出さない（幅は残す） -->
            <svg class="grip" width="8" height="14" viewBox="0 0 8 14" aria-hidden="true">
              <path d="M2 2h.01M6 2h.01M2 7h.01M6 7h.01M2 12h.01M6 12h.01" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
            </svg>
            <button type="button" class="b choose" :disabled="isLedgerLocked || isEditingBookmark" @click="chooseBookmark(bookmark.id)">
              <span v-if="index < SHORTCUT_BOOKMARK_COUNT" class="k">{{ keyLabel(`⌃${index + 1}`) }}</span><span class="bookmark-name">{{ bookmark.name }}</span>
            </button>
            <button
              :ref="(element) => setEditButton(bookmark.id, element)"
              type="button"
              class="b small"
              :disabled="isLedgerLocked || isEditingBookmark"
              :aria-label="`${bookmark.name}を変更`"
              @click="startBookmarkEdit(bookmark.id)"
            >
              変更
            </button>
            <button
              type="button"
              class="b small"
              :disabled="isLedgerLocked || isEditingBookmark"
              :aria-label="`${bookmark.name}を削除`"
              @click="deleteBookmark(bookmark.id)"
            >
              削除
            </button>
          </div>
        </template>
        <div
          v-if="dropGapIndex !== null && dropGapIndex === bookmarks.length"
          class="drop-line"
        ></div>
        <p class="m note">選ぶと複製され、日付の入力から始まります。</p>
      </aside>
    </div>

    <div v-if="!isLedgerLocked" class="keys">
      <span><span class="k">{{ keyLabel('tab') }}</span> 次の項目</span>
      <span>金額の欄で <span class="k">{{ keyLabel('tab') }}</span> 差額が自動で入る</span>
      <DateKeyHints v-if="!isEditingBookmark && !input.isClosing" />
    </div>
    <ConfirmDialog v-if="pendingDeleteId !== null" action="delete" title="この伝票を削除しますか？" @confirm="confirmDelete" @cancel="cancelDelete" />
  </div>
</template>

<style scoped>
.top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
}
.title {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
}
.actions {
  margin-left: auto;
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}
.columns {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  align-items: flex-start;
}
.voucher {
  flex: 999 1 520px;
}
.step {
  padding: 0 10px;
}
.count {
  font-size: 12px;
}
.bookmarks {
  flex: 1 1 224px;
  max-width: 280px;
  padding: 10px;
}
.bookmarks-title {
  margin: 2px 6px 6px;
  font-size: 12px;
  font-weight: 500;
  color: var(--gray-muted);
}
.bookmark {
  display: flex;
  align-items: center;
  gap: 4px;
  user-select: none;
  -webkit-user-select: none;
}
/* つかめることを示す点々の印 */
.grip {
  flex: none;
  margin-left: 4px;
  color: var(--gray-muted);
}
.bookmark:not(.reorderable) .grip {
  visibility: hidden;
}
.choose {
  display: flex;
  flex: 1 1 0;
  min-width: 0;
  align-items: center;
  gap: 6px;
  padding: 0 6px;
  border-color: transparent;
  text-align: left;
}
/* 長い名前は、省略記号で切る（数字の印と「変更」「削除」を一覧の幅から出さない） */
.bookmark-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.choose .k {
  flex: none;
}
/* 小さい「変更」「削除」（勘定科目の画面の「削除」と同じ高さ。docs/design/Furikae.dc.html） */
.small {
  flex: none;
  min-height: 28px;
  padding: 0 6px;
  font-size: 11px;
  white-space: nowrap;
}
/* 並べ替えられる行（ドラッグで持ち上げられる）。行の大半を占める、名前のボタンの上でも grab にする */
.reorderable,
.reorderable .choose {
  cursor: grab;
}
.sorting,
.sorting .reorderable,
.sorting .b {
  cursor: grabbing;
}
/* ドラッグで持ち上げた行（docs/design/InputStates.dc.html の19） */
.dragging {
  opacity: 0.4;
}
/* 落とす位置の線（docs/design/InputStates.dc.html の19） */
.drop-line {
  height: 2px;
  background: var(--purple-text);
}
.note {
  margin: 6px 6px 2px;
  font-size: 11px;
}
/* 表の下のキーの説明（docs/design/Furikae.dc.html） */
.keys {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  margin-top: 10px;
  font-size: 12px;
  color: var(--gray-heading);
}
</style>
