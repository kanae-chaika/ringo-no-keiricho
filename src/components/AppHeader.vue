<script setup lang="ts">
// 上のバー（要件定義.md 3章、docs/design/Main.dc.html の header）。
// 「仕訳を検索」は、押すか command + F で検索の画面を開く（ヘッダーは帳簿の画面でだけ出るので、どの画面からでも開ける）。
// 「並べて表示」「別ウインドウで開く」は、アイコンだけのボタン（名前は、マウスを乗せると title で出す）。
// 家のボタンは、はじめの画面（帳簿を選ぶ・作る）へ戻る。事業所の名前は、文字だけで出す（押せない）。
// command + S は、どの画面でも「現在の時点を保存」（要件定義.md 6章）。結果は「保存しました」と同じ場所に、数秒だけ出す。
// 右端は表示の大きさ（ZoomControl）。
import { computed, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'
import { parseYearFileName } from '@core/io'
import { useAppContext } from '../stores/appContext'
import { describeReadFailure, describeWindowFailure } from '../stores/errorText'
import type { SaveCurrentPointResult } from '../stores/ledger'
import { pageNameOf } from '../stores/pages'
import { revisionMark } from '../stores/yearFiles'
import type { YearRow } from '../stores/yearFiles'
import DropdownMenu from './DropdownMenu.vue'
import ViewTargetMenu from './ViewTargetMenu.vue'
import WindowMark from './WindowMark.vue'
import SplitMark from './SplitMark.vue'
import { useBookWindow } from '../stores/bookWindow'
import AppLogo from './AppLogo.vue'
import ExportFailure from './ExportFailure.vue'
import StepMark from './StepMark.vue'
import UpdateButton from './UpdateButton.vue'
import YearStatusBadge from './YearStatusBadge.vue'
import ZoomControl from './ZoomControl.vue'
import { formatHourMinute } from './format'
import { historyKey, isComposingKey, keyLabel } from './keyboard'

const book = useBookWindow()
const { right, isSwitchingYear, isYearActionRunning } = book
const { store, session } = useAppContext()

const savedTime = computed(() => (store.lastSavedAt.value === null ? null : formatHourMinute(store.lastSavedAt.value)))
// 修正版を開いているときの印（「修正版」「修正版2」）。元の年度の帳簿では出さない
const revision = computed(() => {
  const fileName = store.openedYearFile.value
  const parts = fileName === null ? null : parseYearFileName(fileName)
  return parts === null ? null : revisionMark(parts.revisionNo)
})

const isYearMenuOpen = shallowRef(false)
const yearRows = shallowRef<YearRow[] | null>(null)

watch([isYearMenuOpen, store.openedCount], async ([opened, bookCount], [, previousBookCount], onCleanup) => {
  yearRows.value = null
  if (bookCount !== previousBookCount) {
    isYearMenuOpen.value = false
    book.clearYearMenuFailure()
    return
  }
  if (!opened) return

  // 閉じて開き直したときや帳簿が替わったときは、前回の取得結果を使わない。
  let isCurrentRequest = true
  onCleanup(() => { isCurrentRequest = false })
  try {
    const rows = await store.yearMenuRows()
    if (!isCurrentRequest) return
    yearRows.value = rows
    book.clearYearMenuFailure()
  } catch (error) {
    if (!isCurrentRequest) return
    book.showYearMenuFailure(describeReadFailure(error))
    isYearMenuOpen.value = false
  }
}, { flush: 'sync' })

function yearRowLabel(row: YearRow): string {
  const mark = revisionMark(row.revisionNo)
  if (row.isMissing) return `${row.year}年：見つかりません`
  return mark === null ? `${row.year}年` : `${row.year}年 ${mark}`
}

async function chooseYear(row: YearRow, close: () => void): Promise<void> {
  if (isSwitchingYear.value || isYearActionRunning.value || row.isMissing) return
  close()
  if (row.isOpened) return

  try {
    await book.openYearBook(row.folder, row.fileName)
  } catch (error) {
    console.error('年度の帳簿を開けない')
    book.showFailure(describeWindowFailure(error))
  }
}

function goToYears(close: () => void): void {
  close()
  session.navigate('years')
}

// 保存できなかったファイルと理由（札の title に出す。ヘッダーに全文を出すと並びが崩れるため）
const saveFailure = computed(() => (store.saveError.value === null ? null : `${store.saveError.value.message}\n保存先: ${store.saveError.value.path}`))

// 「現在の時点を保存」の結果を出しておく時間（ミリ秒）
const SAVE_POINT_NOTICE_MS = 4000
// 出している「現在の時点を保存」の結果（出していなければ null）
const savePointNotice = shallowRef<SaveCurrentPointResult | null>(null)
let savePointNoticeTimer: number | null = null
// 保存の失敗の札（ExportFailure）に出す理由。帳簿の保存の失敗を先にし、無ければ「現在の時点を保存」の失敗の理由
const saveFailureReason = computed(() => saveFailure.value ?? (savePointNotice.value?.type === 'failed' ? savePointNotice.value.message : null))

function stopSavePointNoticeTimer(): void {
  if (savePointNoticeTimer !== null) window.clearTimeout(savePointNoticeTimer)
  savePointNoticeTimer = null
}

watch(
  () => session.savePointNotice.value,
  (notice) => {
    stopSavePointNoticeTimer()
    savePointNotice.value = notice
    savePointNoticeTimer = window.setTimeout(() => {
      savePointNotice.value = null
    }, SAVE_POINT_NOTICE_MS)
  },
)

// command + F で仕訳の検索を開き、ブラウザと同じキーで「戻る」「進む」を動かす。日本語の変換中のキーでは動かさない。
// 事務手続の書類の知らせの窓・開始残高を作り直すかの窓・ほかのパソコンと食い違ったときの窓・ほかのパソコンで開いているときの窓を出している間も動かさない
// （窓は背景の画面を操作できなくするが、window で受けるキーは窓の中からも届くため）。
// 画面が止めている間（ブックマークの変更の画面を出している間）も動かさない。
// command + S は「現在の時点を保存」。既定の動き（ページの保存）は、いつも止める。押し続けのキーと、上の窓を出している間は動かさない
const isDialogShown = computed(
  () => session.procedureNotice.value !== null || store.openingRebuildQuestion.value !== null || store.isConflictNoticeShown.value || store.lockQuestion.value !== null
    || (book.update !== null && book.update.dialog.value !== null),
)

function onKeydown(event: KeyboardEvent): void {
  if (book.isBusy.value || book.printing.value || isComposingKey(event)) return
  const isSaveKey = event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 's'
  if (isSaveKey) {
    event.preventDefault()
    if (!event.repeat && !isDialogShown.value) void session.saveCurrentPoint()
    return
  }
  const isSearchKey = event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f'
  const direction = historyKey(event)
  if (!isSearchKey && direction === null) return
  const target = book.active.value.session
  if (isDialogShown.value || target.isSearchShortcutSuppressed.value) return
  event.preventDefault()
  if (isSearchKey) target.openSearch()
  else if (direction === 'back') target.goBack()
  else target.goForward()
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  stopSavePointNoticeTimer()
})
</script>

<template>
  <header class="header">
    <span class="brand"><AppLogo :size="26" />林檎の経理帳</span>
    <button v-if="book.isMain" type="button" class="b step with-icon" aria-label="はじめの画面" title="はじめの画面" @click="session.showStart()">
      <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M2 7.5L8 2.25l6 5.25" />
        <path d="M3.75 6.25v7.5h8.5v-7.5" />
        <path d="M6.5 13.75v-3.5h3v3.5" />
      </svg>
    </button>
    <button v-if="!right" type="button" class="b step" aria-label="戻る" :title="`戻る ${keyLabel('⌘[')}`" :disabled="!session.history.canGoBack.value" @click="session.goBack()"><StepMark direction="back" /></button>
    <button v-if="!right" type="button" class="b step" aria-label="進む" :title="`進む ${keyLabel('⌘]')}`" :disabled="!session.history.canGoForward.value" @click="session.goForward()"><StepMark direction="forward" /></button>
    <template v-if="store.office.value !== null && store.year.value !== null">
      <span class="office">{{ store.officeDisplayName.value }}</span>
      <DropdownMenu v-if="book.isMain" v-model:is-open="isYearMenuOpen" :disabled="isSwitchingYear || isYearActionRunning" aria-haspopup="menu">
        <template #toggle>{{ store.year.value.year }}年<span v-if="revision !== null" class="m revision">{{ revision }}</span></template>
        <template #default="{ close }">
          <span v-if="yearRows === null" class="m year-menu-status" role="status">読み取っています</span>
          <button
            v-for="row in yearRows"
            :key="JSON.stringify([row.folder, row.fileName])"
            type="button"
            role="menuitemradio"
            class="option"
            :aria-checked="row.isOpened"
            :disabled="row.isMissing"
            @click="chooseYear(row, close)"
          >
            {{ yearRowLabel(row) }}
          </button>
          <button v-if="yearRows?.length" type="button" role="menuitem" class="option" @click="goToYears(close)">
            {{ pageNameOf('years') }}
          </button>
        </template>
      </DropdownMenu>
      <span v-else>{{ store.year.value.year }}年 {{ revision }}</span>
      <YearStatusBadge v-if="!store.isViewOnly" :status="store.year.value.status" />
      <YearStatusBadge v-if="store.isReadOnly.value" status="viewOnly" />
    </template>
    <div class="tools">
      <span role="status" class="saved-slot">
        <UpdateButton :has-save-failure="saveFailureReason !== null" />
        <!-- 保存できなかったときは「保存しました」の代わりに出す（前の「保存しました」を残さない） -->
        <!-- 帳簿の保存の失敗と、「現在の時点を保存」の失敗の札は1つ。「現在の時点を保存」の結果で、帳簿の保存の失敗を隠さない -->
        <ExportFailure v-if="saveFailureReason !== null" kind="save" :failure="saveFailureReason" />
        <!-- 「現在の時点を保存」の結果 -->
        <span v-else-if="savePointNotice?.type === 'saved'" class="saved">現在の時点を保存しました</span>
        <span v-else-if="savePointNotice?.type === 'unchanged'" class="saved">前に保存してから変わっていません</span>
        <span v-else-if="savedTime !== null" class="saved">保存しました {{ savedTime }}</span>
      </span>
      <button v-if="!right" type="button" class="b search" @click="session.openSearch()"><span class="k">{{ keyLabel('⌘F') }}</span> 仕訳を検索</button>
      <button v-if="right" class="b with-icon selected" aria-label="並べて表示をやめる" title="並べて表示をやめる" @click="book.close(false)">
        <SplitMark />
      </button>
      <DropdownMenu v-else :has-mark="false" align="right" class="with-icon" aria-label="並べて表示" title="並べて表示">
        <template #toggle><SplitMark /></template>
        <template #default="{ close }"><ViewTargetMenu mode="split" @close="close()" /></template>
      </DropdownMenu>
      <DropdownMenu :has-mark="false" align="right" class="with-icon" aria-label="別ウインドウで開く" title="別ウインドウで開く" :disabled="!book.canOpenWindow">
        <template #toggle><WindowMark /></template>
        <template #default="{ close }"><ViewTargetMenu mode="window" @close="close()" /></template>
      </DropdownMenu>
      <ZoomControl />
    </div>
  </header>
</template>

<style scoped>
.year-menu-status { padding: 4px 9px; white-space: nowrap; }
.selected { background: var(--purple-pale); color: var(--purple-text); }
.header {
  position: relative;
  /* 中身の画面（いちばん手前の一覧は 6 で、後に描く）と同じ重なりにし、下の線を表の見出しより手前に出す */
  z-index: 6;
  flex: none;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 10px 16px;
  background: var(--gray-surface);
  border-bottom: 2px solid var(--apple);
}
/* 下の線をもう一度、手前に重ねる。Mac のアプリでは、表示の大きさによる端数で、
   スクロールした表の行が線に1px重なり、線が細くなって文字がのぞくため。will-change が無いと、重ねても手前に出ない */
.header::after {
  content: '';
  position: absolute;
  inset: 100% 0 auto;
  /* 高さと背景で描くと、90%のとき、元の線（border）より1px太くなる */
  border-bottom: 2px solid var(--apple);
  will-change: transform;
  pointer-events: none;
}
.brand {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-weight: 700;
  margin-right: 6px;
  white-space: nowrap;
}
.step {
  padding: 0 10px;
}
/* 押せない文字なので、枠を付けない */
.office {
  padding: 0 4px;
  white-space: nowrap;
}
/* 修正版の印。年とのあいだを、年度の表（年度の画面）と同じだけ空ける */
.revision {
  margin-left: 0.25em;
}
.tools {
  margin-left: auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}
/* 知らせが無いときも置いておく（読み上げの対象にするため）。右に寄せた並びの左端なので、空でも見た目は変わらない */
.saved-slot {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
/* docs/design/InputStates.dc.html の 6 */
.saved {
  background: var(--teal-pale);
  color: var(--teal-text);
  border-radius: 6px;
  padding: 4px 10px;
  font-weight: 500;
  white-space: nowrap;
}
.search {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 180px;
}
.header :deep(.with-icon) {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.with-icon svg {
  flex: none;
}
</style>
