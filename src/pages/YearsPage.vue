<script setup lang="ts">
// 年度（繰越・確定）の画面（要件定義.md 6章、docs/design/Nendo.dc.html）。
// 表には、開いている年度と、同じ事業所のほかの年度（年度の一覧・同じ年度のフォルダの修正版）を出す。
// 「確定する」「確定を解除」「複製して修正版を作る」は、開いている年度の行にだけ出す（ほかの年度のファイルは、読むだけで書かない）。
// 帳簿の変更・ファイルの書き込みは store に任せ、ここでは押したあとの結果（赤い文・窓・進み具合）だけを持つ。
// バックアップの欄には、開いている年度のファイル（または「勘定科目などの設定」＝ office.json）のバックアップの一覧を出す。
// 「現在の時点を保存」・メモ・「削除」・「この時点に戻す」も、ファイルの読み書きは store に任せる（開いていない年度のファイルは変えない）。
// 閲覧のみで開いた帳簿（ほかのパソコンで開いている帳簿）では、帳簿やバックアップを変えるボタン・欄を押せなくする（store の側でも断る）。
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { BACKUP_MEMO_MAX_LENGTH } from '@core/io'
import type { OpeningConflict } from '@core/closing'
import type { BackupReason, ListedBackup } from '@core/io'
import { confirmedVouchers, countDraftRows } from '@core/ledger'
import AlertDialog from '../components/AlertDialog.vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import DraftVoucherNotice from '../components/DraftVoucherNotice.vue'
import ErrorNotice from '../components/ErrorNotice.vue'
import StickyTable from '../components/StickyTable.vue'
import { ALLOCATION_OVER_LIMIT_MESSAGE } from '../components/allocationMessages'
import { formatAmount, formatYearMonthDayTime } from '../components/format'
import { isComposingKey, keyLabel } from '../components/keyboard'
import { useAppContext } from '../stores/appContext'
import { useBookWindow } from '../stores/bookWindow'
import { describeReadFailure, describeOperationFailure } from '../stores/errorText'
import type { LedgerTarget } from '../stores/ledger'
import { isPageShown } from '../stores/pages'
import { combineYearRows, openedYearRow, revisionMark } from '../stores/yearFiles'
import type { OtherYearRow, YearRow as Row } from '../stores/yearFiles'

const { store, session } = useAppContext()
const { isSwitchingYear, isYearActionRunning, openYearBook, runYearSwitch } = useBookWindow()

const openedYear = computed(() => {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
})

// 開いている年度の行。中身は開いている帳簿から出すので、入力・確定のたびに変わる
const openedRow = computed<Row>(() => {
  const folder = store.folder.value
  const fileName = store.openedYearFile.value
  if (folder === null || fileName === null) throw new Error('帳簿を開いていない')
  return openedYearRow({ folder, fileName }, openedYear.value)
})

// 開いていない年度の行。画面を出したとき、帳簿を開き直したとき（行の「開く」・修正版の複製）、前の年の選び直しで開く窓を出したあとに読み直す。
// 開く窓で年度のフォルダを選ぶと、選び直せなかったとき・取りやめたときも、opening.from が同じままでも、そのフォルダが読めるようになって行が変わる（値の変化でも、選び直しの結果でも分からないので、窓を出した操作のあとに必ず読み直す）
const otherRows = shallowRef<readonly OtherYearRow[]>([])
// 始めた読み直しの数。読み直しが重なったときは、最後に始めたものの結果だけを入れる
let listRequestCount = 0

const rows = computed(() => combineYearRows(openedRow.value, otherRows.value))

// 押した操作ができなかったときの理由（赤い文）。次の操作を始めたら消す
const actionError = ref<string | null>(null)
// この画面の操作か、年度の切り替えが終わるのを待っている間（二重に押せないようにする）
const isBusy = computed(() => isYearActionRunning.value || isSwitchingYear.value)
// 入力途中の行が残っている年で「翌年を作成」を押したときの、警告の窓を出しているか
const isDraftWarningShown = ref(false)

const draftCount = computed(() => countDraftRows(openedYear.value))
const nextYear = computed(() => openedYear.value.year + 1)

const missingNotice = computed(() => (store.openingFollow.value.type === 'missing' ? '前の年の帳簿が見つかりません' : null))
// 前の年に合わせられない原因ごとの知らせ（要件定義.md 6章）。カードが原因のときは、年をまたぐ引き落としも合わせていない
function conflictMessage(conflict: OpeningConflict): string {
  if (conflict.cause === 'accountName') return `前の年の「${conflict.name}」が、この年度の別の勘定科目と同じ名前なので、開始残高を合わせられません`
  if (conflict.cause === 'cardName') return `前の年のカード「${conflict.name}」が、この年度の別のカードと同じ名前なので、開始残高と引き落としを合わせられません`
  if (conflict.cause === 'cardPayFromType') return `前の年のカード「${conflict.name}」の口座の種類が、この年度の設定と違うので、開始残高と引き落としを合わせられません`
  if (conflict.cause === 'cardAccount') return `前の年のカード「${conflict.name}」の引き落とし口座が、この年度の勘定科目に無いので、開始残高と引き落としを合わせられません`
  if (conflict.cause === 'cardSetting') return `前の年のカード「${conflict.name}」を、この年度のカードの設定に足せないので、開始残高と引き落としを合わせられません`
  return '前の年から続くカードの引き落としの合計が上限を超えるので、開始残高と引き落としを合わせられません'
}

const conflictNotice = computed(() => {
  const follow = store.openingFollow.value
  return follow.type === 'conflict' ? conflictMessage(follow.conflict) : null
})

// 開いていない年度の行を読み直す。読めなかったときは、理由を返す
async function reloadOtherRows(): Promise<string | null> {
  listRequestCount += 1
  const request = listRequestCount
  otherRows.value = []
  try {
    const listed = await store.listOtherYearRows()
    // 読んでいる間に別の帳簿を開いた・前の年を選び直したときは、そのあとに始めた読み直しの結果を待つ
    if (listRequestCount === request) otherRows.value = listed
    return null
  } catch (error) {
    console.error('ほかの年度を読めない', error)
    return listRequestCount === request ? describeReadFailure(error) : null
  }
}

watch(
  // 前の年の場所と確定の状態も見る（一覧に無い前の年の「見つかりません」の行が、これで出たり消えたりするため）
  [() => store.openedCount.value, () => store.office.value?.years, () => openedYear.value.opening.from, () => openedYear.value.status],
  async () => {
    const message = await reloadOtherRows()
    if (message !== null) actionError.value = message
  },
  { immediate: true },
)

// ダブルクリックの2回目が、1回目と違うボタンに当たったら受けない。
// 1回目で行が消えたりボタンが入れ替わったりすると、2回目が「確定する」などに当たり、頼んでいない操作になるため
const page = ref<HTMLElement | null>(null)
let firstPressedButton: Element | null = null
function ignoreSecondClickOnOther(event: MouseEvent): void {
  const button = event.target instanceof Element ? event.target.closest('button') : null
  if (event.detail <= 1) {
    firstPressedButton = button
    return
  }
  if (button !== firstPressedButton) event.stopPropagation()
}
// テンプレートの @click.capture だと、Vue が、付けたばかりのボタンのクリックを捨てることがある
onMounted(() => page.value?.addEventListener('click', ignoreSecondClickOnOther, true))

// 操作を1つずつ実行する。例外で止まったときも、理由を赤い文で出す
async function run(action: () => Promise<string | null>): Promise<void> {
  if (isYearActionRunning.value) return
  isYearActionRunning.value = true
  actionError.value = null
  try {
    actionError.value = await action()
  } catch (error) {
    console.error('年度の操作に失敗した', error)
    actionError.value = describeOperationFailure(error)
  } finally {
    isYearActionRunning.value = false
  }
}

// 「開く」の読み上げ名。行ごとのボタンを、年度と修正版の印で区別する
function openLabel(row: Row): string {
  return row.revisionNo === null ? `${row.year}年を開く` : `${row.year}年 ${revisionMark(row.revisionNo)}を開く`
}

async function openRow(row: Row): Promise<void> {
  if (isSwitchingYear.value) return
  await run(async () => {
    await openYearBook(row.folder, row.fileName)
    return null
  })
}

function closeYear(): Promise<void> {
  return run(async () => {
    const result = await store.closeYear()
    if (result.ok) return null
    if (result.reason === 'failed') return result.message
    return result.reason === 'allocationOverLimit' ? ALLOCATION_OVER_LIMIT_MESSAGE : null
  })
}

function reopenYear(): Promise<void> {
  return run(async () => {
    const result = await store.reopenYear()
    return !result.ok && result.reason === 'failed' ? result.message : null
  })
}

function createRevision(): Promise<void> {
  return runYearSwitch(() => run(async () => {
    const result = await session.createRevisionAndOpen()
    return result.ok || result.cancelled ? null : result.message
  }))
}

function createNextYear(): Promise<void> {
  return runYearSwitch(() => run(async () => {
    isDraftWarningShown.value = false
    const result = await session.createNextYearAndOpen()
    return result.ok || result.cancelled ? null : result.message
  }))
}

// 入力途中の行が残っている年は、翌年の開始残高に入らないことを先に知らせる
function startNextYear(): void {
  if (isSwitchingYear.value) return
  if (draftCount.value > 0) isDraftWarningShown.value = true
  else void createNextYear()
}

// ---- バックアップの欄 ----

// 節目のバックアップの「メモ」の欄に出す文言（保存形式.md 6章の表）
const REASON_LABELS: Record<BackupReason, string> = {
  close: '確定の直前',
  reopen: '確定の解除の直前',
  import: 'データの取り込みの直前',
  restore: 'バックアップに戻す直前',
  migrate: '保存形式の変換の直前',
  conflict: 'ほかのパソコンと食い違ったときの内容',
}

// 一覧に出すファイル。year は開いている年度のファイル、office は「勘定科目などの設定」（office.json）
const backupTarget = ref<LedgerTarget>('year')
// 選んでいるファイルのバックアップ（新しい順）
const backups = shallowRef<readonly ListedBackup[]>([])
// 始めた読み直しの数。読み直しが重なったときは、最後に始めたものの結果だけを入れる
let backupListRequestCount = 0
// 確認の窓を出しているバックアップ（出していなければ null）
const backupToDelete = shallowRef<ListedBackup | null>(null)
const backupToRestore = shallowRef<ListedBackup | null>(null)
// 窓の「この時点に戻す」を押してから、戻す操作が終わるまで。この間は窓を閉じず、窓のボタンを押せなくする（保存形式.md 6章）
const isRestoring = ref(false)

// 開いている年度の呼び方（年度の表と同じ。修正版は「2025年（修正版）」）
const openedYearLabel = computed(() => {
  const mark = revisionMark(openedRow.value.revisionNo)
  return mark === null ? `${openedRow.value.year}年` : `${openedRow.value.year}年（${mark}）`
})
const isOpenedYearClosed = computed(() => openedYear.value.status === 'closed')

const backupAbout = computed(() => {
  const about = backupTarget.value === 'year' ? `${openedYearLabel.value}の帳簿を、保存した時点に戻せます。ほかの年度は変わりません。` : '勘定科目などの設定を、保存した時点に戻せます。伝票は変わりません。'
  const restoreNote = isOpenedYearClosed.value ? '確定済みの年度は、確定を解除してから戻せます。' : ''
  return `${about}${restoreNote}メモは「現在の時点を保存」で保存した行に書けます。`
})

// 「現在の帳簿」の行。選んでいるファイルが最後に保存された日時と、現在の仕訳の合計（設定では空）
const currentBackupRow = computed(() => {
  if (backupTarget.value === 'year') return { savedAt: openedYear.value.savedAt, voucherCount: voucherCountText(confirmedVouchers(openedYear.value.vouchers).length) }
  if (store.office.value === null) throw new Error('帳簿を開いていない')
  return { savedAt: store.office.value.savedAt, voucherCount: '' }
})

function voucherCountText(count: number | null): string {
  return count === null ? '' : `${formatAmount(count)}件`
}

// メモの欄に打った、まだ保存していない文字（バックアップのファイルの名前ごと）。
// 一覧は打っている間にも読み直すので（前の行のメモの保存、command + S など）、欄に出す値をここに持ち、保存済みのメモで上書きしない
const memoDrafts = ref(new Map<string, string>())

function savedMemo(backup: ListedBackup): string {
  return backup.content.type === 'unreadable' ? '' : (backup.content.backup.memo ?? '')
}

// 一覧を読み直す。読めなかったときは、理由を返す
async function reloadBackups(): Promise<string | null> {
  backupListRequestCount += 1
  const request = backupListRequestCount
  try {
    const listed = await store.listBackups(backupTarget.value)
    if (backupListRequestCount === request) {
      backups.value = listed
      // 保存できたメモは、一覧の値に任せる
      for (const backup of listed) {
        if (memoDrafts.value.get(backup.name) === savedMemo(backup)) memoDrafts.value.delete(backup.name)
      }
    }
    return null
  } catch (error) {
    console.error('バックアップの一覧を読めない', error)
    return backupListRequestCount === request ? describeReadFailure(error) : null
  }
}

async function showBackups(): Promise<void> {
  const message = await reloadBackups()
  if (message !== null) actionError.value = message
}

// 帳簿を開き直したときは、開いている年度の一覧に戻す。選び直したときと合わせて、前の一覧と、出している確認の窓を消してから読む
// （前の帳簿・前に選んでいたファイルのバックアップを、今のものとして操作しないため）
watch(
  () => store.openedCount.value,
  () => {
    isDraftWarningShown.value = false
    backupTarget.value = 'year'
  },
)
watch(
  [() => store.openedCount.value, backupTarget],
  () => {
    backups.value = []
    memoDrafts.value.clear()
    backupToDelete.value = null
    backupToRestore.value = null
    void showBackups()
  },
  { immediate: true },
)
// バックアップが増えた・減った・変わったとき（command + S、閉じるときの自動の分など）は、出している一覧を残したまま読み直す
watch(() => store.backupChangeCount.value, showBackups)

function backupDateTime(backup: ListedBackup): string {
  return formatYearMonthDayTime(backup.parts.localTime)
}

// 行の読み上げ名に使う、行の呼び方（ファイルの名前ごと）。日時が同じ行がほかにあるときは、同じ日時の中での上からの順を足す（行ごとに名前を違えるため）
const backupCallNames = computed(() => {
  const counts = new Map<string, number>()
  for (const backup of backups.value) {
    const dateTime = backupDateTime(backup)
    counts.set(dateTime, (counts.get(dateTime) ?? 0) + 1)
  }
  const seen = new Map<string, number>()
  const names = new Map<string, string>()
  for (const backup of backups.value) {
    const dateTime = backupDateTime(backup)
    if (counts.get(dateTime) === 1) {
      names.set(backup.name, dateTime)
      continue
    }
    const order = (seen.get(dateTime) ?? 0) + 1
    seen.set(dateTime, order)
    names.set(backup.name, `${dateTime}（${order}番め）`)
  }
  return names
})

function backupCallName(backup: ListedBackup): string {
  const name = backupCallNames.value.get(backup.name)
  if (name === undefined) throw new Error(`一覧に無いバックアップ: ${backup.name}`)
  return name
}

// 読める自動の行は、節目でないものも「—」で示す。読めない行は空にする
function reasonLabel(backup: ListedBackup): string {
  if (backup.content.type === 'unreadable') return ''
  const { reason } = backup.content.backup
  return reason === null ? '—' : REASON_LABELS[reason]
}

function onMemoInput(backup: ListedBackup, event: Event): void {
  if (!(event.target instanceof HTMLInputElement)) return
  memoDrafts.value.set(backup.name, event.target.value)
  // 閉じる・終了する直前は、欄を離れるのを待つと書く前に閉じるので、打つたびに書く
  if (store.isAwaitingMemoWrites.value) void saveBackupMemo(backup.name)
}

// メモの欄を離れたとき。打っていなければ書かない。
// ほかの操作と重なっても捨てないよう、run を通さない（書き込みの順は store がそろえる）。書けなかったときは、打った文字を欄に残し、次に欄を離れたときにもう一度書く
async function saveBackupMemo(name: string): Promise<void> {
  const memo = memoDrafts.value.get(name)
  if (memo === undefined || store.isRestoringBackup.value) return
  const message = await store.setBackupMemo(backupTarget.value, name, memo)
  if (message !== null) actionError.value = message
}

// 欄を離れずに、ウインドウを閉じる・アプリを終える・別の帳簿へ切り替える・キーの「戻る」「進む」で画面が無くなるときも、打ったメモを書く（入力の画面と同じ）
function saveMemoDrafts(): void {
  for (const name of memoDrafts.value.keys()) void saveBackupMemo(name)
}
const stopCloseRequests = store.onCloseRequested(saveMemoDrafts)
const stopTerminateRequests = store.onTerminateRequested(saveMemoDrafts)
const stopLedgerOpens = store.onBeforeLedgerOpen(saveMemoDrafts)
onBeforeUnmount(() => {
  stopCloseRequests()
  stopTerminateRequests()
  stopLedgerOpens()
  saveMemoDrafts()
})

// return で、欄を離れて保存する。日本語の変換を決める return では離れない
function onMemoEnter(event: KeyboardEvent): void {
  if (isComposingKey(event) || !(event.target instanceof HTMLInputElement)) return
  event.target.blur()
}

function deleteBackup(): Promise<void> {
  const backup = backupToDelete.value
  backupToDelete.value = null
  if (backup === null) return Promise.resolve()
  const target = backupTarget.value
  return run(() => store.deleteBackup(target, backup.name))
}

// 窓の「やめる」と esc。戻している間は閉じない
function cancelRestore(): void {
  if (!isRestoring.value) backupToRestore.value = null
}

// 窓は、成功・失敗・例外のどれでも、戻す操作が終わってから閉じる
async function restoreBackup(): Promise<void> {
  const backup = backupToRestore.value
  if (backup === null || isRestoring.value) return
  const target = backupTarget.value
  isRestoring.value = true
  let isRestored = false
  try {
    await run(async () => {
      const result = await session.restoreBackup(target, backup.name)
      isRestored = result.ok
      return !result.ok && result.reason === 'failed' ? result.message : null
    })
  } finally {
    isRestoring.value = false
    backupToRestore.value = null
  }
  // 前の年の場所が同じでも、復元前に表示した件数や所得は変わっていることがある
  if (isRestored) await run(reloadOtherRows)
}

function chooseYearFolder(year: number): Promise<void> {
  return run(async () => {
    const before = store.office.value?.years
    const result = await store.chooseYearFolder(year)
    if (result.ok) return before === store.office.value?.years ? reloadOtherRows() : null
    if (result.reason === 'failed') return result.message
    const reloadError = await reloadOtherRows()
    switch (result.reason) {
      case 'otherOffice':
        return '選んだ帳簿は、別の事業所のものです'
      case 'otherYear':
        return `選んだ帳簿は、${result.expectedYear}年の帳簿ではありません`
      // 選ばなかったとき・取りやめたとき・選んだ帳簿を読めないときは、「前の年の帳簿が見つかりません」を出したままにする
      case 'cancelled':
      case 'missing':
        return reloadError
    }
  })
}
</script>

<template>
  <div ref="page" class="mw">
    <div class="head">
      <h1 class="title">年度（繰越・確定）</h1>
      <div class="head-actions">
        <template v-if="store.creatingNextYear.value !== null">
          <span role="status" class="progress">{{ store.creatingNextYear.value }}年の帳簿を作成しています</span>
          <button type="button" class="b" @click="store.cancelNextYearCreation()">やめる</button>
        </template>
        <button v-else-if="store.canCreateNextYear.value" type="button" class="b primary" :disabled="isBusy" @click="startNextYear">翌年（{{ nextYear }}年）を作成</button>
      </div>
    </div>
    <p v-if="actionError !== null" role="alert" class="error error-text">{{ actionError }}</p>
    <DraftVoucherNotice />
    <ErrorNotice :message="missingNotice" action-label="選び直す" @action="chooseYearFolder(openedYear.year - 1)" />
    <ErrorNotice :message="conflictNotice" />
    <StickyTable class="table">
      <template #heading>
        <div class="table-body">
          <div class="r years-row h">
            <div>年度</div>
            <div>状態</div>
            <div class="n">仕訳</div>
            <div class="n">所得金額</div>
            <div>できること</div>
          </div>
        </div>
      </template>
      <div class="table-body">
        <div v-for="row in rows" :key="`${row.folder}/${row.fileName}`" class="r years-row year">
          <div>
            <b>{{ row.year }}年</b> <span v-if="row.revisionNo !== null" class="m">{{ revisionMark(row.revisionNo) }}</span>
          </div>
          <div>
            <span v-if="row.isMissing" class="error-text">見つかりません</span>
            <span v-else-if="row.summary?.status === 'open'" class="bg open">未確定</span>
            <span v-else-if="row.summary?.status === 'closed'" class="bg closed">確定済み</span>
          </div>
          <div class="n">{{ row.summary === null ? '' : formatAmount(row.summary.voucherCount) }}</div>
          <div class="n">{{ row.summary === null ? '' : formatAmount(row.summary.income) }}</div>
          <div class="actions">
            <template v-if="row.isMissing">
              <button type="button" class="b action" :aria-label="`${row.year}年を選び直す`" :disabled="isBusy" @click="chooseYearFolder(row.year)">選び直す</button>
              <button type="button" class="b action" :aria-label="`${row.year}年を一覧から外す`" :disabled="isBusy" @click="run(() => store.removeYearFromList(row.year))">一覧から外す</button>
            </template>
            <button v-else type="button" class="b action" :aria-label="openLabel(row)" :disabled="isBusy" @click="openRow(row)">開く</button>
            <template v-if="row.isOpened && row.summary?.status === 'open'">
              <button type="button" class="b action" :disabled="isBusy || store.isReadOnly.value || draftCount > 0" @click="closeYear">確定する</button>
              <span v-if="draftCount > 0" class="error-text">入力途中の行が{{ draftCount }}件あるので確定できません</span>
            </template>
            <template v-else-if="row.isOpened">
              <button type="button" class="b action" :disabled="isBusy || store.isReadOnly.value" @click="reopenYear">確定を解除</button>
              <button type="button" class="b action" :disabled="isBusy || store.isReadOnly.value" @click="createRevision">複製して修正版を作る</button>
            </template>
          </div>
        </div>
        <div class="about">
          <b>翌年を作成すると</b>
          <ul class="about-list">
            <li>貸借の勘定科目の期末残高が、翌年の開始残高になります。</li>
            <li>勘定科目・補助科目・摘要・ブックマーク・カード・按分の割合・資産の台帳<template v-if="isPageShown('procedures', openedYear)">・事務手続の書類</template>を引き継ぎます。</li>
            <li>今年は自動では確定しません。あとから修正すると、翌年の開始残高も付いてきます。</li>
          </ul>
        </div>
      </div>
    </StickyTable>
    <section class="card backup">
      <div class="backup-head">
        <b class="backup-title">バックアップ</b>
        <select v-model="backupTarget" class="b backup-control" aria-label="バックアップを見る年度">
          <option value="year">{{ openedYearLabel }}</option>
          <option value="office">勘定科目などの設定</option>
        </select>
        <div class="backup-actions">
          <button type="button" class="b backup-control save-now" :disabled="store.isReadOnly.value" @click="session.saveCurrentPoint()"><span class="k">{{ keyLabel('⌘S') }}</span> 現在の時点を保存</button>
        </div>
      </div>
      <div class="m backup-about">{{ backupAbout }}</div>
      <div class="backup-list">
        <div class="backup-body">
          <div class="r backup-row h backup-columns">
            <div>保存した日時</div>
            <div>種類</div>
            <div>メモ</div>
            <div class="n">仕訳の合計</div>
            <div></div>
          </div>
          <div class="r backup-row backup-item">
            <div>{{ formatYearMonthDayTime(currentBackupRow.savedAt) }}</div>
            <div><span class="bg current">現在の帳簿</span></div>
            <div></div>
            <div class="n">{{ currentBackupRow.voucherCount }}</div>
            <div></div>
          </div>
          <div v-for="backup in backups" :key="backup.name" class="r backup-row backup-item">
            <div>{{ backupDateTime(backup) }}</div>
            <div>
              <span v-if="backup.parts.kind === 'auto'" class="bg auto">自動</span>
              <span v-else class="bg manual">自分で保存</span>
            </div>
            <div class="backup-memo">
              <!-- メモを書けるのは、自分で保存した、読める行だけ -->
              <input
                v-if="backup.parts.kind === 'manual' && backup.content.type !== 'unreadable'"
                class="fi memo-input"
                type="text"
                :value="memoDrafts.get(backup.name) ?? savedMemo(backup)"
                placeholder="メモを書く"
                :aria-label="`${backupCallName(backup)} のバックアップのメモ`"
                :maxlength="BACKUP_MEMO_MAX_LENGTH"
                :disabled="store.isReadOnly.value"
                @input="onMemoInput(backup, $event)"
                @blur="saveBackupMemo(backup.name)"
                @keydown.enter="onMemoEnter"
              />
              <span v-else class="m">{{ reasonLabel(backup) }}</span>
            </div>
            <div class="n">{{ backup.content.type === 'unreadable' ? '' : voucherCountText(backup.content.backup.voucherCount) }}</div>
            <div class="backup-buttons">
              <button type="button" class="b backup-button" :aria-label="`${backupCallName(backup)} のバックアップを削除`" :disabled="isBusy || store.isReadOnly.value" @click="backupToDelete = backup">削除</button>
              <button
                v-if="backup.content.type !== 'unreadable'"
                type="button"
                class="b backup-button"
                :aria-label="`${backupCallName(backup)} の時点に戻す`"
                :disabled="isBusy || store.isReadOnly.value || isOpenedYearClosed"
                @click="backupToRestore = backup"
              >
                この時点に戻す
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>
  <!-- 窓は、中身の幅（.mw）の外に置く（表の外の要素を表の幅にそろえる決まりが、窓に掛からないようにする） -->
  <!-- どの窓も、出している間は、window で受けるキー（command + S・command + F・「戻る」「進む」）を動かさない -->
  <AlertDialog v-if="isDraftWarningShown" @cancel="isDraftWarningShown = false" @keydown.stop>
    <template #title>入力途中の行が{{ draftCount }}件あります</template>
    <template #body>入力途中の行は、翌年の開始残高に入りません。</template>
    <template #actions>
      <button type="button" class="b" @click="isDraftWarningShown = false">やめる</button>
      <button type="button" class="b primary" :disabled="isSwitchingYear" @click="createNextYear">このまま作成</button>
    </template>
  </AlertDialog>
  <!-- バックアップの削除は取り消せないので、初めのフォーカスは「やめる」に置く -->
  <ConfirmDialog
    v-if="backupToDelete !== null"
    action="delete"
    title="このバックアップを削除しますか？"
    :body="`${backupDateTime(backupToDelete)} のバックアップを削除します。帳簿は変わりません。`"
    initial-focus="cancel"
    @confirm="deleteBackup"
    @cancel="backupToDelete = null"
  />
  <AlertDialog v-if="backupToRestore !== null" :is-busy="isRestoring" @cancel="cancelRestore" @keydown.stop>
    <template #title>この時点に戻しますか？</template>
    <template #body>
      <template v-if="backupTarget === 'year'">
        {{ openedYearLabel }}の帳簿を、{{ backupDateTime(backupToRestore) }} の内容に戻します。戻す直前の内容は、バックアップに残ります。訂正・削除の履歴と伝票番号は、今のまま残ります。
      </template>
      <template v-else>勘定科目などの設定を、{{ backupDateTime(backupToRestore) }} の内容に戻します。戻す直前の内容は、バックアップに残ります。伝票は変わりません。</template>
    </template>
    <template #actions>
      <button type="button" class="b" :disabled="isRestoring" @click="cancelRestore">やめる</button>
      <button type="button" class="b primary" :disabled="isRestoring" @click="restoreBackup">この時点に戻す</button>
    </template>
  </AlertDialog>
</template>

<style scoped>
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  /* 「翌年を作成」が出ない修正版でも、題名と表の位置を変えない（ボタンの高さ） */
  min-height: 34px;
  margin-bottom: 10px;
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
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}
/* できなかった理由（はじめの画面の、帳簿を作れなかった理由と同じ形） */
.error {
  margin: 0 0 10px;
  white-space: pre-line;
}
.table-body {
  min-width: 760px;
}
/* 列の幅は見本の .c */
.years-row {
  grid-template-columns: minmax(104px, 140px) 116px 80px 120px minmax(260px, 447px);
}
.year {
  min-height: 48px;
}
/* 状態の札（見本の .bg） */
.bg {
  border-radius: 6px;
  padding: 3px 9px;
  font-weight: 500;
  font-size: 12px;
}
.open {
  background: var(--yellow-pale);
  color: var(--yellow-text);
}
.closed {
  background: var(--teal-pale);
  color: var(--teal-text);
}
.r > .actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  white-space: normal;
  overflow: visible;
}
.action {
  min-height: 30px;
}
/* 説明の幅を決めるために、表の見えている幅を測れるようにする（100cqw） */
.sticky-table > :deep(.sticky-table-body) {
  container-type: inline-size;
}
/* 幅が狭くて表が横に動くときも、説明は見えている幅で折り返し、左に残す */
.about {
  position: sticky;
  left: 0;
  box-sizing: border-box;
  width: 100cqw;
  padding: 10px 14px 12px;
  white-space: normal;
}
.about-list {
  margin: 4px 0 0;
  padding-left: 18px;
  color: var(--gray-heading);
}
/* バックアップの欄（見本の section.card） */
.backup {
  margin-top: 12px;
  padding: 12px 14px;
}
.backup-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.backup-title {
  margin-right: 4px;
}
.backup-control {
  min-height: 30px;
}
.backup-actions {
  margin-left: auto;
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}
.save-now {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.backup-about {
  font-size: 12px;
  margin: 4px 0 8px;
}
/* 一覧の枠（見本の .bl）。行が増えたら、この中でスクロールする。スクロールバーはいつも見せる。
   scrollbar-width・scrollbar-color を書くと、下の ::-webkit-scrollbar が効かず、スクロールしていない間は消える */
.backup-list {
  overflow: auto;
  /* 行が増えてスクロールバーが出ても、画面の幅を変えない（幅は上の年度の表で決める） */
  width: 0;
  min-width: 100%;
  max-height: 236px;
  border: 1px solid var(--gray-row-line);
  border-radius: 6px;
}
.backup-list::-webkit-scrollbar {
  width: 12px;
  height: 12px;
}
.backup-list::-webkit-scrollbar-track {
  background: var(--button-hover);
}
.backup-list::-webkit-scrollbar-thumb {
  background: var(--scrollbar-thumb);
  border-radius: 6px;
  border: 3px solid var(--button-hover);
}
.backup-body {
  min-width: 740px;
}
/* 列の幅は見本の .bk */
.backup-row {
  grid-template-columns: minmax(150px, 170px) 104px minmax(200px, 320px) 84px 190px;
}
/* 見出しの行は、スクロールしても上に残す */
.backup-columns {
  position: sticky;
  top: 0;
  z-index: 1;
}
.backup-item {
  min-height: 40px;
}
.current {
  background: var(--ink);
  color: var(--gray-surface);
}
.auto {
  background: var(--gray-table-head);
  color: var(--gray-heading);
}
.manual {
  background: var(--purple-pale);
  color: var(--purple-badge-text);
}
/* メモの欄（base.css の .fi。文字の高さ＋14px）を入れても行の高さ（40px）が変わらないよう、上下の余白を狭くする */
.r > .backup-memo {
  overflow: visible;
  padding-top: 3px;
  padding-bottom: 3px;
}
/* メモの欄。形は、表の外の欄（base.css の .fi） */
.memo-input {
  width: 100%;
}
.r > .backup-buttons {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  overflow: visible;
}
.backup-button {
  min-height: 28px;
}
</style>
