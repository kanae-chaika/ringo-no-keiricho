<script setup lang="ts">
// ブックマークを追加・変更する画面（要件定義.md 5.4、docs/design/InputStates.dc.html の19）。振替伝票の画面で、伝票の表の場所に出す。
// 名前と行を変え、「保存」で確定する。「やめる」と esc では、帳簿を変えずに閉じる。出している間は、command + F で検索を開かない。
// 行の入力は、振替伝票の表（TransferVoucherTable）をそのまま使う。日付・番号・決算整理の印・合計は出さない。
// 保存できるかは、追加も変更も同じ判定（core の findBookmarkProblem）で決め、保存は store に任せる。
// 保存できなかったあとは、いまの中身で保存できない理由を、欄の下に赤で出し続ける。
import { usePaneKeydown } from './paneKeys'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useId, useTemplateRef } from 'vue'
import {
  bookmarkContentInput,
  buildBookmarkContent,
  evaluateTransferVoucher,
  findBookmarkProblem,
  isSameBookmarkContent,
  withTrailingBlankLine,
} from '@core/ledger'
import type { TransferVoucherInput } from '@core/ledger'
import type { Bookmark } from '@core/model'
import { useAppContext } from '../stores/appContext'
import TransferVoucherTable from './TransferVoucherTable.vue'
import { NAME_MISSING_MESSAGE, bookmarkInputAlert } from './inputMessages'
import { isComposingKey } from './keyboard'
import { useLeaveOnBlankPress } from './outsidePress'

// 変更するブックマークの ID か、追加するブックマークの初めの名前と行
export type BookmarkEditTarget = { bookmarkId: string } | { bookmarkId: null; name: string; input: TransferVoucherInput }

const { target } = defineProps<{ target: BookmarkEditTarget }>()

const emit = defineEmits<{
  // 保存した・やめた。どちらも、置く側が伝票の表に戻す
  close: []
}>()

const { store, session } = useAppContext()

const office = computed(() => {
  if (store.office.value === null) throw new Error('帳簿を開いていない')
  return store.office.value
})

const year = computed(() => {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
})

// 画面を開いたときの、帳簿にあるブックマーク。追加するときは null
function savedBookmark(): Bookmark | null {
  if (target.bookmarkId === null) return null
  const bookmark = office.value.bookmarks.find((item) => item.id === target.bookmarkId)
  if (bookmark === undefined) throw new Error('変更するブックマークが無い')
  return bookmark
}

const saved = savedBookmark()

function initialContent(): { name: string; input: TransferVoucherInput } {
  if (saved !== null) return { name: saved.name, input: bookmarkContentInput(saved) }
  if (target.bookmarkId === null) return target
  throw new Error('変更するブックマークが無い')
}

const initial = initialContent()
const title = target.bookmarkId === null ? 'ブックマークを追加' : 'ブックマークを変更'

const name = ref(initial.name)
// 行の入力（表が v-model で書き換える）。変更するときは、保存してある中身をそのまま写す。
// 新しい伝票を作るとき（年度に無い科目の側を空にする）とは違い、科目は事業所のファイルの科目で引く
const input = shallowRef<TransferVoucherInput>(withTrailingBlankLine(initial.input))

// 名前と行が、帳簿にあるブックマークの中身のままか。store の保存で「変わらない」とする基準と同じ（名前を変えても、変えたことになる）。
// そのままの間は、先頭が式の記号の摘要の理由を出さない（帳簿にある摘要は、中身を変えるときに理由を出す）
const isUntouchedSavedBookmark = computed(() => {
  if (saved === null) return false
  const result = buildBookmarkContent(office.value, name.value, input.value)
  return result.ok && isSameBookmarkContent(result.content, saved)
})

// 「保存」を押して、保存できなかったことがあるか。あれば、保存できない理由を出す。
// 行の理由は、中身を帳簿にあるブックマークのままに戻すと出さない（そのまま「保存」すると、帳簿を変えずに閉じる）
const hasTriedSave = ref(false)

const nameAlert = computed(() => (hasTriedSave.value && name.value.trim() === '' ? NAME_MISSING_MESSAGE : null))
const lineAlerts = computed(() => {
  if (!hasTriedSave.value || isUntouchedSavedBookmark.value) return []
  const problem = findBookmarkProblem(office.value, input.value)
  return problem === null ? [] : [bookmarkInputAlert(problem, evaluateTransferVoucher(input.value, year.value))]
})

function save(): void {
  const content = { name: name.value, input: input.value }
  const result = target.bookmarkId === null ? store.addBookmark(content) : store.updateBookmark({ bookmarkId: target.bookmarkId, ...content })
  if (result.ok) emit('close')
  else hasTriedSave.value = true
}

// 名前の欄の return は「保存」と同じ。日本語の変換を確定する return では保存しない。
// tab と ↓ は、1行目の借方科目へ移る。行は入るまでボタンなので、ブラウザに任せると、ボタンを飛ばす Mac の画面では移れない
function onNameKeydown(event: KeyboardEvent): void {
  if (isComposingKey(event) || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  if (event.key === 'Enter') {
    event.preventDefault()
    save()
  } else if (event.key === 'Tab' || event.key === 'ArrowDown') {
    event.preventDefault()
    // 表の keydown に伝えない。借方科目へ移ったあとに伝わると、同じ1回のキーでもう1つ先の欄へ進む
    event.stopPropagation()
    void table.value?.focusFirstAccount()
  }
}

const saveButton = useTemplateRef<HTMLButtonElement>('saveButton')

// 最後の摘要で tab を押すと、「保存」へ移る（保存はしない）
function focusSave(): void {
  saveButton.value?.focus()
}

// esc でやめる。候補の一覧を閉じた esc（既定の動作を止めてある）と、日本語の変換中の esc ではやめない
const onWindowKeydown = usePaneKeydown(handlePaneKey)
function handlePaneKey(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.defaultPrevented || isComposingKey(event)) return
  event.preventDefault()
  emit('close')
}

const nameId = useId()
const nameField = useTemplateRef<HTMLInputElement>('nameField')

// 名前の欄へ移る（開いたとき、1行目の借方科目から shift + tab を押したとき）
function focusName(): void {
  nameField.value?.focus()
}

// 何も無い所を押したら、行の入力をやめる（中身は残し、保存はしない）
const table = useTemplateRef<InstanceType<typeof TransferVoucherTable>>('table')
useLeaveOnBlankPress(
  () => table.value?.isEditing === true,
  () => void table.value?.reset(false),
)

// 出している間は、command + F で検索の画面へ移らない（移ると、打ちかけの名前と行が消える）
const releaseSearchShortcut = session.suppressSearchShortcut()

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown)
  focusName()
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown)
  releaseSearchShortcut()
})
</script>

<template>
  <form :aria-label="title" @submit.prevent>
    <TransferVoucherTable
      ref="table"
      v-model:input="input"
      :is-bookmark-content="true"
      :extra-alerts="lineAlerts"
      :is-untouched-saved-bookmark="isUntouchedSavedBookmark"
      @register="focusSave"
      @leave-backward="focusName"
    >
      <template #bar>
        <b>{{ title }}</b>
        <label :for="nameId" class="m name-label">名前</label>
        <!-- 名前の欄と、そのすぐ下に出す理由 -->
        <div class="name-field">
          <input :id="nameId" ref="nameField" v-model="name" class="fi" :class="{ 'has-error': nameAlert !== null }" autocomplete="off" @keydown="onNameKeydown" />
          <div v-if="nameAlert !== null" role="alert" class="error-text">{{ nameAlert }}</div>
        </div>
      </template>
      <template #footer>
        <div class="footer">
          <button type="button" class="b" @click="emit('close')">やめる</button>
          <button ref="saveButton" type="button" class="b primary" @click="save">保存</button>
        </div>
      </template>
    </TransferVoucherTable>
  </form>
</template>

<style scoped>
.name-label {
  margin-left: 8px;
}
.name-field {
  width: 200px;
  max-width: 100%;
}
/* 入力欄（事務手続の画面の .fi と同じ形） */
.fi {
  width: 100%;
}
.footer {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px 12px;
}
</style>
