<script setup lang="ts">
// はじめの画面（要件定義.md の画面の表の「はじめの画面」、docs/design/Start.dc.html）。
// 「新しい帳簿を作る」と「帳簿を選ぶ」を並べ、その下に最近開いた帳簿の一覧を出す。
// 家のボタンで来たときは、題の上に、来る前に開いていた帳簿に戻るボタンを出す（キーはヘッダーの「戻る」と同じ）。
import { computed, onBeforeUnmount, onMounted, ref, shallowReactive, shallowRef, watch } from 'vue'
import AppLogo from '../components/AppLogo.vue'
import CreateBookDialog from '../components/CreateBookDialog.vue'
import StepMark from '../components/StepMark.vue'
import UpdateButton from '../components/UpdateButton.vue'
import { formatMonthDayTime } from '../components/format'
import { historyKey, isComposingKey, keyLabel } from '../components/keyboard'
import { UNREGISTERED_BOOK } from '../storage/types'
import { useAppContext } from '../stores/appContext'
import { useBookWindow } from '../stores/bookWindow'
import { describeOpenFailure, describeReadFailure, describeOperationFailure, isBookFileMissing, isBookUnregistered, openFailureGuide, withoutErrorPaths } from '../stores/errorText'
import type { OpenLedgerFailure, RecentBookEntry } from '../stores/ledger'
import type { PageId } from '../stores/pages'

const { store, session } = useAppContext()

const recentBooks = shallowRef<readonly RecentBookEntry[]>([])
const MISSING_MESSAGE = '帳簿が見つかりません。移動したり名前を変えたりした場合は選び直してください。'
const CHOOSE_BOOK = '帳簿を選ぶ'
const CHOOSE_AGAIN = '選び直す'
const recentBooksError = ref<string | null>(null)
const openError = ref<string | null>(null)
// 一覧に無い帳簿を開く途中で、例外になったときの理由と場所
const unlistedFailure = shallowRef<OpenLedgerFailure | null>(null)
const rowFailures = shallowReactive(new Map<string, OpenLedgerFailure>())
const checkedBooks = shallowRef(new Map<string, OpenLedgerFailure | null>())

function hasRecentBook(folder: string): boolean {
  return store.settings.value?.recentBooks.some((book) => book.folder === folder) === true
}

const topFailure = computed(() => {
  const failure = session.startFailure.value
  if (failure === null) return unlistedFailure.value
  if (failure.bookFolder != null && hasRecentBook(failure.bookFolder)) return null
  if (failure.pendingSave && failure.path === store.saveError.value?.path) return null
  return failure
})

function bookNameAndYear(book: RecentBookEntry): string {
  return JSON.stringify([book.officeName.trim(), book.year])
}

function unregisteredBookMessage(action: typeof CHOOSE_BOOK | typeof CHOOSE_AGAIN): string {
  return `${UNREGISTERED_BOOK}「${action}」を押して、同じ帳簿を選んでください。`
}

function topOpenMessage(message: string): string {
  if (!isBookUnregistered(message)) return message
  const guide = unregisteredBookMessage(CHOOSE_BOOK)
  return message === UNREGISTERED_BOOK ? guide : `${guide} 場所: ${message.slice(UNREGISTERED_BOOK.length + ': '.length)}`
}

// 最近開いた帳簿の行。message は開けない理由（開けるときは null）
const bookRows = computed(() => recentBooks.value.map((book) => {
    const failure = rowFailures.get(book.folder) ?? checkedBooks.value.get(book.folder)
    const availabilityFailure = book.isAvailable ? undefined : book.failure
    const missing = !book.isAvailable && availabilityFailure === undefined
    const message = missing ? MISSING_MESSAGE : failure?.message ?? availabilityFailure ?? null
    const isUnregistered = message !== null && isBookUnregistered(message)
    const guide = message === null ? null : openFailureGuide(message)
    const path = failure?.path ?? book.folder
    const rowMessage = message === null ? null : guide?.message ?? withoutErrorPaths(message, [path, book.folder], true)
    return {
      ...book,
      missing,
      path,
      fullMessage: message,
      message: isUnregistered ? unregisteredBookMessage(CHOOSE_AGAIN) : rowMessage,
      steps: guide?.steps ?? [],
      canChooseAgain: missing || isUnregistered || (message !== null && isBookFileMissing(message)),
      replaceOnChooseAgain: isUnregistered ? undefined : book.folder,
      canRetry: !missing && !isUnregistered,
      issues: missing ? [] : failure?.issues ?? [],
      openedAt: formatMonthDayTime(book.lastOpenedAt),
    }
}))
// 同じ名前・同じ年の開ける帳簿がほかにあるときは、開けない行を一覧に出さない
const visibleBooks = computed(() => bookRows.value.filter((book) => !isCoveredByAvailable(book)))
// 一覧に出さない帳簿のうち、見つからないもの以外は、画面の上に理由と場所を出す（開ける写しだけを見て、本物と思って入力を続けないように）
const coveredFailures = computed(() => bookRows.value.flatMap((book) => {
  if (book.missing || book.fullMessage === null || !isCoveredByAvailable(book)) return []
  return [{ folder: book.folder, path: book.path, message: withoutErrorPaths(book.fullMessage, [book.path, book.folder]), issues: book.issues }]
}))
const availableBooks = computed(() => new Set(
  bookRows.value.filter((book) => book.message === null && checkedBooks.value.get(book.folder) === null).map(bookNameAndYear),
))
function isCoveredByAvailable(book: RecentBookEntry & { message: string | null }): boolean {
  return book.message !== null && availableBooks.value.has(bookNameAndYear(book))
}
// 直し方の手順を開いている行（帳簿の場所）
const openedGuides = shallowReactive(new Set<string>())
function toggleGuide(folder: string): void {
  if (!openedGuides.delete(folder)) openedGuides.add(folder)
}
function rowName(book: { officeName: string; year: number; openedAt: string }): string {
  return `${book.officeName}、${book.year}年、${book.openedAt}`
}
// 履歴を消す前に始めた取得が遅れて終わっても、消した帳簿を戻さない
let recentBooksRequestCount = 0

async function loadRecentBooks(failedFolder?: string | null): Promise<void> {
  const request = ++recentBooksRequestCount
  try {
    const books = await store.listRecentBooks()
    if (request !== recentBooksRequestCount) return
    // 開けない行を省けるか、前の検査の理由が今も続くかを判断するときだけ、同名・同年の候補の内容を読む。
    const failedGroups = new Set(books.filter((book) => !book.isAvailable || rowFailures.has(book.folder) || checkedBooks.value.get(book.folder) != null).map(bookNameAndYear))
    const candidates = books.filter((book) => {
      const group = bookNameAndYear(book)
      if (!book.isAvailable || book.folder === failedFolder || !failedGroups.has(group)) return false
      const previous = rowFailures.get(book.folder)
      if (previous === undefined) return true
      // 読み直しても、設定保存など読込後の失敗が解消したかは分からない。
      return previous.readFailure && books.some((other) => other.folder !== book.folder && bookNameAndYear(other) === group)
    })
    const checks = await Promise.all(candidates.map(async (book) => [book.folder, await store.checkRecentBook(book.folder)] as const))
    if (request !== recentBooksRequestCount) return
    for (const [folder, failure] of checks) {
      if (!rowFailures.has(folder)) continue
      if (failure === null) rowFailures.delete(folder)
      else rowFailures.set(folder, { ...failure, readFailure: true })
    }
    checkedBooks.value = new Map(checks)
    recentBooks.value = books
    recentBooksError.value = null
  } catch (error) {
    if (request !== recentBooksRequestCount) return
    checkedBooks.value = new Map()
    recentBooks.value = []
    recentBooksError.value = `最近開いた帳簿の一覧を読めません: ${describeReadFailure(error)}`
  }
}

async function openBook(book: RecentBookEntry): Promise<void> {
  await openKnownBook(book.folder, () => session.openBook(book.folder))
}

async function returnToBook(): Promise<void> {
  const book = session.leftBook.value
  if (book === null) return
  await openKnownBook(book.folder, () => session.returnToBook(), (failure) => {
    unlistedFailure.value = failure
  })
}

// 開けなかった理由は、一覧のその帳簿の行に出す。一覧に無い帳簿のときは onUnlisted に任せる
async function openKnownBook(folder: string, open: () => Promise<void>, onUnlisted?: (failure: OpenLedgerFailure) => void): Promise<void> {
  clearOpenError()
  try {
    await open()
    if (session.startFailure.value?.pendingSave) await loadRecentBooks()
  } catch (error) {
    const failure: OpenLedgerFailure = { ok: false, path: folder, message: describeOpenFailure(error, folder), issues: [] }
    if (!hasRecentBook(folder)) {
      onUnlisted?.(failure)
      return
    }
    rowFailures.set(folder, failure)
    await loadRecentBooks(folder)
  }
}

async function chooseBook(page?: PageId, replaceRecentFolder?: string): Promise<void> {
  clearOpenError()
  try {
    await session.chooseAndOpen(page, replaceRecentFolder)
  } catch (error) {
    openError.value = describeOpenFailure(error)
  }
}

async function removeBook(folder: string): Promise<void> {
  clearOpenError()
  try {
    await store.removeRecentBook(folder)
  } catch (error) {
    openError.value = `一覧から外せません: ${describeOperationFailure(error)}`
  }
}

// 帳簿を作る窓。出していなければ null
const creating = ref<'new' | 'import' | null>(null)

const { update } = useBookWindow()

// 窓を出している間は動かさない（ヘッダーの「戻る」のキーと同じ）
function onKeydown(event: KeyboardEvent): void {
  if (session.leftBook.value === null || event.repeat || isComposingKey(event) || historyKey(event) !== 'back') return
  event.preventDefault()
  if (creating.value !== null || store.lockQuestion.value !== null || store.isConflictNoticeShown.value || store.closeQuestion.value !== null || (update !== null && update.dialog.value !== null)) return
  void returnToBook()
}
onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))

// 次の操作を始めても、帳簿ごとの理由はその行に残す。
function clearOpenError(): void {
  session.clearStartFailure()
  openError.value = null
  unlistedFailure.value = null
}

watch(session.startFailure, (failure, previous) => {
  if (failure?.bookFolder == null || !hasRecentBook(failure.bookFolder)) return
  rowFailures.set(failure.bookFolder, failure)
  if (previous !== undefined) void loadRecentBooks(failure.bookFolder)
}, { immediate: true, flush: 'sync' })

onMounted(() => loadRecentBooks(session.startFailure.value?.bookFolder))
// この画面を出している間に、設定の一覧が変わったとき（メニューバーの「履歴をクリア」）は、一覧を取り直す
watch(() => store.settings.value?.recentBooks, () => {
  for (const folder of rowFailures.keys()) {
    if (hasRecentBook(folder)) continue
    rowFailures.delete(folder)
    if (session.startFailure.value?.bookFolder === folder) session.clearStartFailure()
  }
  void loadRecentBooks()
}, { flush: 'sync' })
</script>

<template>
  <div class="start">
    <div class="content">
      <div class="brand"><AppLogo :size="48" /><b class="brand-name">林檎の経理帳</b><UpdateButton :has-save-failure="store.saveError.value !== null" /></div>
      <button v-if="session.leftBook.value !== null" type="button" class="b left-book" :title="`戻る ${keyLabel('⌘[')}`" @click="returnToBook">
        <StepMark direction="back" /><span class="left-book-name">{{ session.leftBook.value.officeName }}</span><span class="left-book-year">（{{ session.leftBook.value.year }}年）に戻る</span>
      </button>
      <h1 class="title">帳簿を選ぶ</h1>

      <div v-if="session.launchError.value !== null" role="alert" class="failure error-text">{{ session.launchError.value }}</div>
      <div v-if="recentBooksError !== null" role="alert" class="failure error-text">{{ recentBooksError }}</div>
      <div v-if="openError !== null" role="alert" class="failure error-text">{{ topOpenMessage(openError) }}</div>
      <div v-if="topFailure !== null" role="alert" class="failure error-text">
        <div class="failure-path">{{ topFailure.path }}</div>
        <div>{{ topOpenMessage(topFailure.message) }}</div>
        <ul v-if="topFailure.issues.length > 0" class="issues">
          <li v-for="(issue, index) in topFailure.issues" :key="index">
            <span v-if="issue.path !== ''" class="issue-path">{{ issue.path }}</span>{{ issue.message }}
          </li>
        </ul>
      </div>
      <div v-for="failure in coveredFailures" :key="failure.folder" role="alert" class="failure error-text">
        <div class="failure-path">{{ failure.path }}</div>
        <div>{{ topOpenMessage(failure.message) }}</div>
        <ul v-if="failure.issues.length > 0" class="issues">
          <li v-for="(issue, index) in failure.issues" :key="index">
            <span v-if="issue.path !== ''" class="issue-path">{{ issue.path }}</span>{{ issue.message }}
          </li>
        </ul>
      </div>
      <div v-if="store.saveError.value !== null" role="alert" class="failure error-text">
        <div>保存できませんでした</div>
        <div>{{ topOpenMessage(store.saveError.value.message) }}</div>
        <div>保存先: <span class="failure-path">{{ store.saveError.value.path }}</span></div>
      </div>

      <div class="profiles">
        <button type="button" class="card pf new" @click="creating = 'new'">＋ 新しい帳簿を作る</button>
        <button type="button" class="card pf new" @click="chooseBook()">{{ CHOOSE_BOOK }}</button>
      </div>

      <ul v-if="visibleBooks.length > 0" class="recent">
        <li v-for="book in visibleBooks" :key="book.folder" class="card recent-book" :class="{ 'card-error': book.message !== null }">
          <component
            :is="book.message === null ? 'button' : 'div'"
            :type="book.message === null ? 'button' : undefined"
            class="card-content"
            v-on="book.message === null ? { click: () => openBook(book) } : {}"
          >
            <b class="pf-name">{{ book.officeName }}</b>
            <span>{{ book.year }}年</span>
            <span class="m pf-opened">最後に開いた日時：{{ book.openedAt }}</span>
          </component>
          <div v-if="book.message !== null" class="card-details error-text">
            <div class="reason">
              <div role="alert">
                <div>{{ book.message }}</div>
                <ul v-if="book.issues.length > 0" class="issues">
                  <li v-for="(issue, index) in book.issues" :key="index">
                    <span v-if="issue.path !== ''" class="issue-path">{{ issue.path }}</span>{{ issue.message }}
                  </li>
                </ul>
              </div>
              <button
                v-if="book.steps.length > 0"
                type="button"
                class="guide-mark"
                :aria-label="`直し方（${rowName(book)}）`"
                :aria-expanded="openedGuides.has(book.folder)"
                @click="toggleGuide(book.folder)"
              >?</button>
            </div>
          </div>
          <div v-if="book.steps.length > 0 && openedGuides.has(book.folder)" class="guide">
            <b>直し方</b>
            <ol class="guide-steps">
              <li v-for="step in book.steps" :key="step">{{ step }}</li>
            </ol>
          </div>
          <div v-if="book.message !== null" class="card-actions">
            <button v-if="book.canRetry" type="button" class="b" :aria-label="`もう一度試す（${rowName(book)}）`" @click="openBook(book)">もう一度試す</button>
            <button v-if="book.canChooseAgain" type="button" class="b" :aria-label="`${CHOOSE_AGAIN}（${rowName(book)}）`" @click="chooseBook(undefined, book.replaceOnChooseAgain)">{{ CHOOSE_AGAIN }}</button>
            <button v-if="book.missing" type="button" class="b" :aria-label="`一覧から外す（${rowName(book)}）`" @click="removeBook(book.folder)">一覧から外す</button>
          </div>
        </li>
      </ul>

      <div class="footer">
        <button type="button" class="b" @click="creating = 'import'">ほかのソフトの帳簿を取り込む</button>
        <button type="button" class="b" @click="chooseBook('years')">バックアップから戻す</button>
      </div>
    </div>
    <CreateBookDialog
      v-if="creating !== null"
      :is-for-import="creating === 'import'"
      :recent-books="recentBooks"
      @submit="clearOpenError"
      @close="creating = null"
    />
  </div>
</template>

<style scoped>
/* 上に詰める（最近開いた帳簿の一覧が下に伸びるため。縦の真ん中に置くと、題名も動く） */
.start {
  min-height: 100vh;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 40px 24px;
}
.content {
  width: 100%;
  max-width: 960px;
}
.brand {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 22px;
}
.brand-name {
  font-size: 20px;
}
/* 事業所の名前が長いときは、名前だけを「…」で縮める */
.left-book {
  display: flex;
  align-items: center;
  max-width: 100%;
  margin-bottom: 18px;
}
.left-book-name {
  min-width: 0;
  margin-left: 8px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.left-book-year {
  flex: none;
}
.title {
  margin: 0 0 10px;
  font-size: 24px;
}
.lead {
  margin: 0 0 18px;
}
.profiles {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 14px;
}
.pf {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 1 1 240px;
  max-width: 300px;
  padding: 16px;
  text-align: left;
  font: inherit;
  color: var(--gray-text);
  cursor: pointer;
  box-sizing: border-box;
}
.pf:hover {
  border-color: var(--purple-mid);
  background: var(--purple-palest);
}
.pf-name {
  font-size: 14px;
}
.pf .pf-badge {
  border: none;
  padding: 2px 8px;
  font-size: 12px;
}
.pf-opened {
  font-size: 12px;
}
.new {
  border-color: var(--purple-mid);
  align-items: center;
  justify-content: center;
  color: var(--purple-text);
  font-weight: 700;
}
.failure {
  background: var(--red-pale);
  border-radius: 8px;
  padding: 8px 12px;
  margin-bottom: 14px;
}
.failure-path,
.issue-path {
  font-family: ui-monospace, Menlo, monospace;
}
.issue-path {
  margin-right: 8px;
}
.issues {
  margin: 4px 0 0;
  padding-left: 18px;
}
.footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 22px;
}
.spacer {
  flex: 1 1 0px;
}
.root {
  font-size: 12px;
}
.root-error {
  font-size: 12px;
}
/* 最近開いた帳簿の一覧（「新しい帳簿を作る」「帳簿を選ぶ」の下） */
.recent {
  list-style: none;
  margin: 22px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
/* 1件が1つの枠。枠の全体が帳簿を開くボタン。幅は、上の2つのボタンを合わせた幅にそろえる */
.recent-book {
  position: relative;
  display: flex;
  flex-direction: column;
  max-width: 614px;
  box-sizing: border-box;
}
/* 開けない理由と、直し方の手順を開く「?」 */
.reason {
  display: flex;
  align-items: center;
  gap: 4px;
}
.guide-mark {
  flex: none;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 1px solid var(--red-text);
  border-radius: 50%;
  background: var(--gray-surface);
  color: var(--red-text);
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
  cursor: pointer;
}
.guide-mark:focus {
  outline-color: var(--red-text);
  outline-offset: 0;
}
.guide {
  margin: 0 14px 10px;
  padding: 10px 12px;
  border-radius: 6px;
  background: var(--gray-surface);
}
.guide-steps {
  margin: 4px 0 0;
  padding-left: 20px;
}
</style>
