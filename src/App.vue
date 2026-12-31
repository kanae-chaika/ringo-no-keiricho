<script setup lang="ts">
// アプリの枠（要件定義.md 3章、docs/design/Main.dc.html）。ヘッダーと左のメニューは固定で、スクロールするのは中身だけ。
// 中身の上に、開いた画面のタブを置く（docs/design/TabsSplit.html。中身と一緒にスクロールさせない）。
// 帳簿を開いていないときは、はじめの画面を出す。印刷の画面は、ヘッダーとメニューの無いウインドウ全体の画面にする（docs/design/Print.dc.html）。
// 表示の大きさのキー（⌘+・⌘-・⌘0）は、はじめの画面でも受ける（メニューバーの「表示」も、どの画面でも選べるため）。
// 画面が替わったら、中身の欄をいちばん上から出す（行を指定して開いた画面は、その行へスクロールした位置のままにする）。
// 2台のパソコンで同じ帳簿を開いたとき（保存形式.md 7章）の、開くときの窓・食い違ったときの窓・決まった名前でない JSON の知らせも置く。
import { onBeforeUnmount, onMounted, ref } from 'vue'
import BookPane from './components/BookPane.vue'
import ErrorNotice from './components/ErrorNotice.vue'
import { useBookWindow } from './stores/bookWindow'
import AppHeader from './components/AppHeader.vue'
import AppMenu from './components/AppMenu.vue'
import OpenedElsewhereDialog from './components/OpenedElsewhereDialog.vue'
import OpeningRebuildDialog from './components/OpeningRebuildDialog.vue'
import ProcedureNoticeDialog from './components/ProcedureNoticeDialog.vue'
import SaveConflictDialog from './components/SaveConflictDialog.vue'
import UnsavedCloseDialog from './components/UnsavedCloseDialog.vue'
import UpdateDialog from './components/UpdateDialog.vue'
import StartPage from './pages/StartPage.vue'
import { isComposingKey, zoomKey } from './components/keyboard'
import { useDoubleClickGuard } from './components/rowClick'
import { useAppContext } from './stores/appContext'

const { store, session } = useAppContext()
// 知らせの窓を閉じたとき、戻す先の要素が無くなっていれば、メニューの今の画面にフォーカスを置く
const menu = ref<InstanceType<typeof AppMenu> | null>(null)
const book = useBookWindow()
const { left, right, printing, update } = book

useDoubleClickGuard(() => book.active.value.session.history.current.value)

// 日本語の変換中のキーでは変えない。ブラウザの既定の拡大（webview の既定のキー）にはさせない
function onKeydown(event: KeyboardEvent): void {
  if (isComposingKey(event)) return
  const action = zoomKey(event)
  if (action === null) return
  event.preventDefault()
  // 書けなかったときの失敗は、キーの操作では扱えないので、ここで止めずに投げたままにする
  void store.changeZoom(action)
}

// ウインドウにファイルやリンクを落としても、何もしない（webview の既定の動きで、画面がそのファイルに置き換わるのを防ぐ）
function onExternalDrag(event: DragEvent): void {
  const types = event.dataTransfer?.types ?? []
  if (!types.includes('Files') && !types.includes('text/uri-list')) return
  event.preventDefault()
  if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'none'
}

// ウインドウを閉じる要求は、どの画面を出していても受ける（確定する値は無い）。表示の大きさの書き込みと帳簿の保存は、
// どの画面からでも始まるので、受ける口が無い画面で閉じると、書き終わる前に閉じてしまうため
const stopCloseRequests = store.onCloseRequested(() => {})

onMounted(() => {
  void update?.checkAtStartup()
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('dragover', onExternalDrag)
  window.addEventListener('drop', onExternalDrag)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('dragover', onExternalDrag)
  window.removeEventListener('drop', onExternalDrag)
  stopCloseRequests()
  book.dispose()
})
</script>

<template>
  <StartPage v-if="session.view.value === 'start'" />
  <BookPane v-if="printing && session.view.value === 'book'" :pane="printing" :key="printing === left ? 'print-left' : 'print-right'" />
  <div v-if="session.view.value === 'book' && (!printing || right)" v-show="!printing" class="frame">
    <AppHeader :inert="book.isBusy.value" />
    <ErrorNotice v-if="book.failure.value" :message="book.failure.value" />
    <!-- 取り消し・やり直しは、どの画面でも押せるので、断った理由は画面の上に出す -->
    <ErrorNotice :message="store.historyFailure.value" />
    <div class="body" :class="{ split: right }" :inert="book.isBusy.value">
      <AppMenu v-if="!right" ref="menu" />
      <BookPane v-if="book.hasLeft.value && printing !== left" :pane="left" />
      <BookPane v-if="right && printing !== right" :pane="right" />
    </div>
    <ProcedureNoticeDialog v-if="session.procedureNotice.value !== null" :notice="session.procedureNotice.value" @return-focus="menu?.focusCurrentPage()" />
    <OpeningRebuildDialog v-if="store.openingRebuildQuestion.value !== null" @return-focus="menu?.focusCurrentPage()" />
  </div>
  <UnsavedCloseDialog
    v-if="store.closeQuestion.value !== null"
    :error="store.closeQuestion.value.error"
    :changes="store.closeQuestion.value.changes"
    @close-without-saving="store.closeQuestion.value.answer(true)"
    @cancel="store.closeQuestion.value.answer(false)"
  />
  <!-- ほかのパソコンと食い違ったときの窓は、はじめの画面からも、帳簿の画面からも出る（はじめの画面に戻る・帳簿を開くときの保存で食い違ったときも、選べるように）。
       閉じる確認の窓を出している間は出さない（窓が重ならないように） -->
  <SaveConflictDialog
    v-else-if="store.isConflictNoticeShown.value"
    @return-focus="menu?.focusCurrentPage()"
  />
  <!-- 更新の途中で上の窓が出たら、そちらを先に答えてもらう -->
  <UpdateDialog
    v-else-if="update !== null && update.dialog.value !== null && store.lockQuestion.value === null"
    :update="update"
    :state="update.dialog.value"
    @return-focus="menu?.focusCurrentPage()"
  />
  <!-- 開くときの知らせは、はじめの画面からも、帳簿の画面からも出る -->
  <OpenedElsewhereDialog v-if="store.lockQuestion.value !== null" />
</template>

<style scoped>
.frame {
  height: 100vh;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.body {
  display: flex;
  flex: 1 1 0;
  min-height: 0;
}
.split {
  padding: 12px 14px 20px;
  gap: 12px;
}
</style>
