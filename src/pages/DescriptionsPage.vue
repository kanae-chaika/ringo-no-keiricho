<script setup lang="ts">
// 摘要（要件定義.md 5.8「摘要の画面の動き」、docs/design/Tekiyo.dc.html）。
// 登録した摘要（「登録」）と、登録していないが確定した伝票で使った摘要（「履歴から」）を、1つの表に並べる。
// 登録の行の摘要・KANA の欄と、「履歴から」の行の KANA の欄は、押すと入力欄になる。return か、欄を離れると確定し、esc でやめる。
// 「履歴から」の行に KANA を入れると、その摘要を登録する。摘要を変えても消しても、伝票の摘要は変えない。
// 一覧の計算と決まりは core、帳簿の変更は store の changeDescriptions に任せる。
// 確定済みの年度（status が closed）は見るだけにする（「摘要を追加」と削除のボタンを出さず、どの欄も変えられない）。
// 閲覧のみで開いた帳簿（ほかのパソコンで開いている帳簿）も、確定済みの年度と同じく見るだけにする。
import { usePaneKeydown } from '../components/paneKeys'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, useId, useTemplateRef, watch } from 'vue'
import type { ComponentPublicInstance } from 'vue'
import { filterDescriptionRows, listDescriptionAccountChoices, listDescriptionRows } from '@core/ledger'
import type { DescriptionOperation, DescriptionRow } from '@core/ledger'
import AccountFilterSelect from '../components/AccountFilterSelect.vue'
import InlineEditInput from '../components/InlineEditInput.vue'
import type { CommitTrigger } from '../components/InlineEditInput.vue'
import StickyTable from '../components/StickyTable.vue'
import { descriptionAlertOf } from '../components/descriptionAlerts'
import type { DescriptionFieldAlert as FieldAlert, DescriptionFormField as FormField } from '../components/descriptionAlerts'
import { isComposingKey, undoRedoKey } from '../components/keyboard'
import { vKanaInput } from '../components/kanaInput'
import { useAppContext } from '../stores/appContext'

const { store, session } = useAppContext()

const EMPTY_MESSAGE = '摘要はまだありません'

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

// 表の列（摘要・KANA・よく使う勘定科目・使った回数・登録のしかた・削除）での、欄の位置（1から数える）。理由は、その欄の列から右へ出す
const FIELD_COLUMNS: Readonly<Record<FormField, number>> = { text: 1, kana: 2 }

const FIELD_NAMES: Readonly<Record<FormField, string>> = { text: '摘要', kana: 'KANA' }

const allRows = computed(() => listDescriptionRows(office.value.descriptions, year.value))

const accountChoices = computed(() => listDescriptionAccountChoices(allRows.value, year.value))

// 勘定科目での絞り込み（session が持つ。保存しない。開いた画面のタブごとに覚える。要件定義.md 3章「開いた画面のタブ」）。null は「すべて」
const { accountId } = session.pageState.descriptions
const filterAccount = computed({
  get: () => accountChoices.value.find((choice) => choice.accountId === accountId.value) ?? null,
  set: (next) => { accountId.value = next?.accountId ?? null },
})

// 選んでいる勘定科目を使った摘要が無くなったら（削除・取り消しなど）、「すべて」に戻す（選べない勘定科目で、空の表のままにしないため）
watch(accountChoices, (choices) => {
  if (accountId.value !== null && !choices.some((choice) => choice.accountId === accountId.value)) accountId.value = null
}, { immediate: true })

const rows = computed(() => filterDescriptionRows(allRows.value, accountId.value))

// 追加の行。「摘要を追加」を押すと、表のいちばん下に出る
const newDescription = reactive<{ isOpen: boolean; text: string; kana: string; alert: FieldAlert | null }>({
  isOpen: false,
  text: '',
  kana: '',
  alert: null,
})

function hasNewText(): boolean {
  return newDescription.text.trim() !== '' || newDescription.kana.trim() !== ''
}

function closeNewDescription(): void {
  Object.assign(newDescription, { isOpen: false, text: '', kana: '', alert: null })
}

function clearNewDescription(): void {
  Object.assign(newDescription, { text: '', kana: '', alert: null })
}

const addButton = useTemplateRef<HTMLButtonElement>('addButton')
const newDescriptionRow = useTemplateRef<HTMLElement>('newDescriptionRow')
// 次の空の行（hasNextDescriptionRow の間だけ出る）
const nextDescriptionRow = ref<HTMLElement | null>(null)

function setNextDescriptionRow(element: Element | ComponentPublicInstance | null): void {
  nextDescriptionRow.value = element instanceof HTMLElement ? element : null
}

// 摘要が入ったら、追加の行の下に、次の摘要の空の行を出す。断られている間は出さない
const hasNextDescriptionRow = computed(() => newDescription.text.trim() !== '' && newDescription.alert === null)

function focusNewDescription(field: FormField): void {
  void nextTick(() => newDescriptionRow.value?.querySelector<HTMLInputElement>(`[data-field="${field}"]`)?.focus())
}

// 「摘要を追加」。絞り込んでいるときは「すべて」に戻す（足した行と、ほかの登録が見えるように）
function openNewDescription(): void {
  filterAccount.value = null
  newDescription.isOpen = true
  focusNewDescription('text')
}

// 追加の行の摘要から、帳簿に送る文字を作る。前後の空白は除く。
// ただし「履歴から」の行の摘要と同じ文字なら、そのまま送る（伝票の摘要と同じ文字にしないと、行が1つにならないため。回答6）
function newDescriptionText(input: string): string {
  return allRows.value.some((row) => !row.isRegistered && row.text === input) ? input : input.trim()
}

// 追加の行に入れたものを、帳簿に足す。断られたら、入れた値を残して理由を出す。足したかを返す
function addNewDescription(): boolean {
  const text = newDescriptionText(newDescription.text)
  const result = store.changeDescriptions({ type: 'add', text, kana: newDescription.kana.trim() })
  if (!result.ok) {
    newDescription.alert = descriptionAlertOf(result.reason, text)
    return false
  }
  clearNewDescription()
  return true
}

// 追加の行を離れたとき・閉じる前に確定する。何も入っていなければ、足さずに行を閉じる（空のままの行は残さない）。
// 足せたら、行を閉じる。断られたら、理由を付けて行を残す
function commitNewDescription(): void {
  if (!newDescription.isOpen || isLedgerLocked.value) return
  if (!hasNewText()) {
    closeNewDescription()
    return
  }
  if (addNewDescription()) closeNewDescription()
}

// 追加の行を、何も足さずに閉じ、「摘要を追加」へ戻る（行が消えても、キーボードの位置を失わないため）
function dismissNewDescription(): void {
  closeNewDescription()
  addButton.value?.focus()
}

// return で足す（変換を確定する return では足さない）。足したら続けて次を入れられるよう、摘要の欄へ戻る。
// KANA の欄の tab でも、足して次の行の摘要の欄へ進む。足せないときは、理由のある欄へ戻る。何も入っていない行からは、ふつうに離れる。
// 何も入っていない行の return と、esc では、何も足さずに行を閉じる（空のままの行は残さない）
function onNewDescriptionKeydown(event: KeyboardEvent): void {
  if (isComposingKey(event)) return
  if (event.key === 'Escape' || (event.key === 'Enter' && !hasNewText())) {
    event.preventDefault()
    dismissNewDescription()
    return
  }
  const isLastFieldTab = event.key === 'Tab' && !event.shiftKey && (event.target as HTMLElement).dataset.field === 'kana' && hasNewText()
  if (event.key !== 'Enter' && !isLastFieldTab) return
  event.preventDefault()
  addNewDescription()
  focusNewDescription(newDescription.alert?.field ?? 'text')
}

// 追加の行を離れたら足す（勘定科目の画面の、補助科目の追加の行と同じ）。同じ行の中の移動と、別のウインドウへ移っただけのときは足さない。
// 次の空の行へ移ったときは、その行の focus で足す（ここで足すと、フォーカスが届く前に次の行が消えて、カーソルがどこにも無くなる）
function onNewDescriptionFocusout(event: FocusEvent): void {
  const row = event.currentTarget as HTMLElement
  if (nextDescriptionRow.value?.contains(event.relatedTarget as Node | null) === true) return
  if (row.contains(event.relatedTarget as Node | null) || row.contains(document.activeElement)) return
  commitNewDescription()
}

// 次の空の行の欄へ移ったとき。上の行を足すと、追加の行が空に戻るので、その同じ欄へ移す。断られたら、理由のある欄へ戻す
function enterNextDescription(field: FormField): void {
  addNewDescription()
  focusNewDescription(newDescription.alert?.field ?? field)
}

// 既にある行の、入力中の欄。欄ごとに持つ（断られた欄を入力中のまま残して、別の欄を開けるように）
type FieldEdit = {
  // 行の key（登録は ID、「履歴から」は `h:` + 摘要）
  key: string
  field: FormField
  text: string
  // 欄を開いたときの文字（まだ確定していない変更があるかを見る）
  initialText: string
  // 断られた理由。断られていなければ null
  message: string | null
}

const edits = reactive(new Map<string, FieldEdit>())

function editKey(key: string, field: FormField): string {
  return `${key}/${field}`
}

function isEditing(key: string, field: FormField): boolean {
  return edits.has(editKey(key, field))
}

// 画面を出したまま帳簿を開き直した・別の帳簿に切り替えたときは、前に入れたもの（入力中の欄・追加の行・理由）を捨てる。
// 開いた帳簿は保存先から読み直した内容なので、残すと別の内容の同じ ID へ確定してしまう。
// 帳簿を開いたのと同時に捨てる（開いたあとに届く確定が、前の入力を新しい帳簿へ入れないように）
watch(
  store.openedCount,
  () => {
    edits.clear()
    closeNewDescription()
  },
  { flush: 'sync' },
)

// 画面を出したまま年度を確定したら、入力中の欄と追加の行を捨てる（確定した年度には入れられないため）
watch(
  isLedgerLocked,
  (closed) => {
    if (!closed) return
    edits.clear()
    closeNewDescription()
  },
  { flush: 'sync' },
)

// その行の、その欄を変えられるか。確定済みの年度はどの欄も、「履歴から」の行は摘要の欄を変えられない
function canEdit(row: DescriptionRow, field: FormField): boolean {
  return !isLedgerLocked.value && (row.isRegistered || field === 'kana')
}

function valueOf(row: DescriptionRow, field: FormField): string {
  return field === 'text' ? row.text : row.kana
}

// 欄を入力欄にする。変えられない欄は、入力欄にしない
function startEdit(row: DescriptionRow, field: FormField): void {
  if (!canEdit(row, field) || isEditing(row.key, field)) return
  const text = valueOf(row, field)
  edits.set(editKey(row.key, field), { key: row.key, field, text, initialText: text, message: null })
}

// 欄の入口（押すと入力欄になるセル）に付ける、役割と読み上げ名。入力欄を開いている間と、変えられない欄には付けない
type Entrance = { role: 'button'; tabindex: 0; 'aria-label': string; 'aria-describedby'?: string } | Record<string, never>

// KANA の入口は、読み上げ名に今の値が入らないので、値の文字の要素を説明（aria-describedby）に指して伝える（勘定科目の画面と同じ形）
const valueIdBase = useId()

function kanaValueId(row: DescriptionRow): string | undefined {
  return canEdit(row, 'kana') ? `${valueIdBase}-${row.key}-kana` : undefined
}

function fieldEntrance(row: DescriptionRow, field: FormField): Entrance {
  if (!canEdit(row, field) || isEditing(row.key, field)) return {}
  return {
    role: 'button',
    tabindex: 0,
    'aria-label': `${row.text}の${FIELD_NAMES[field]}を変更`,
    'aria-describedby': field === 'kana' ? kanaValueId(row) : undefined,
  }
}

// 欄の入口の要素。入力欄を return か esc で閉じたあと、フォーカスを戻す先
const entrances = new Map<string, HTMLElement>()

function setEntrance(key: string, field: FormField, element: Element | ComponentPublicInstance | null): void {
  if (element instanceof HTMLElement) entrances.set(editKey(key, field), element)
  else entrances.delete(editKey(key, field))
}

// 入力欄が消えたあとで、その欄の入口へフォーカスを移す（キーボードの位置を失わないため）
function focusEntrance(key: string, field: FormField): void {
  void nextTick(() => {
    const entrance = entrances.get(editKey(key, field))
    if (entrance === undefined) throw new Error(`入力欄を閉じた欄の入口がない: ${editKey(key, field)}`)
    entrance.focus()
  })
}

function cancelEdit(key: string, field: FormField): void {
  edits.delete(editKey(key, field))
}

// 入力中の文字から、帳簿の変更を作る。前後の空白は除く。「履歴から」の行の KANA は、伝票の摘要の文字のまま登録する（同じ文字の行を1つにするため）。
// 登録の摘要を今と同じ文字のまま確定したときは、空白を除かずにそのまま送る（core が同じ文字として通し、帳簿を変えないため。回答9）。
// 「履歴から」の行で KANA が空なら、何もしない（null）
function operationOf(row: DescriptionRow, edit: FieldEdit): DescriptionOperation | null {
  const value = edit.text.trim()
  if (row.id === null) return value === '' ? null : { type: 'add', text: row.text, kana: value }
  if (edit.field === 'kana') return { type: 'setKana', id: row.id, kana: value }
  return { type: 'setText', id: row.id, text: edit.text === row.text ? edit.text : value }
}

// 確定したあとの行の key。「履歴から」の行を登録したときは、登録した摘要の ID の行になる
function committedKey(row: DescriptionRow): string {
  if (row.id !== null) return row.key
  const added = office.value.descriptions.find((description) => description.text === row.text)
  if (added === undefined) throw new Error(`「履歴から」の行を登録したのに、登録に無い: ${row.text}`)
  return added.id
}

// 入力中の欄を確定する。断られたら、欄を入力中のまま残し（入れた文字を消さない）、理由を出す。
// 確定して閉じたら、その行の key を返す（閉じなければ null）。return や esc で入力欄を閉じたあとに届く blur では、何もしない
function commitEdit(key: string, field: FormField): string | null {
  const edit = edits.get(editKey(key, field))
  if (edit === undefined) return null
  const row = allRows.value.find((item) => item.key === key)
  if (row === undefined || isLedgerLocked.value) {
    // 削除や取り消しで、行が無くなった（無くなった行の欄を捨てる監視が動く前に届いた確定）
    cancelEdit(key, field)
    return null
  }
  const operation = operationOf(row, edit)
  if (operation === null) {
    cancelEdit(key, field)
    return key
  }
  const result = store.changeDescriptions(operation)
  if (!result.ok) {
    edit.message = descriptionAlertOf(result.reason, operation.type === 'add' ? operation.text : edit.text.trim()).message
    return null
  }
  cancelEdit(key, field)
  return committedKey(row)
}

function commitAllEdits(): void {
  for (const edit of [...edits.values()]) commitEdit(edit.key, edit.field)
  commitNewDescription()
}

function onEditInput(key: string, field: FormField, text: string): void {
  const edit = edits.get(editKey(key, field))
  if (edit === undefined) return
  edit.text = text
  edit.message = null
}

// 入力欄（InlineEditInput）に渡すもの。枠は、勘定科目の画面の入力欄と同じ
function editorBinding(row: DescriptionRow, field: FormField) {
  const edit = edits.get(editKey(row.key, field))
  if (edit === undefined) throw new Error(`入力中でない欄の入力欄を出そうとした: ${editKey(row.key, field)}`)
  return {
    modelValue: edit.text,
    'onUpdate:modelValue': (text: string) => onEditInput(row.key, field, text),
    onCommit: (trigger: CommitTrigger) => {
      const closedKey = commitEdit(row.key, field)
      // 欄を離れて確定したときは、移した先のフォーカスを動かさない。断られたときは、入力欄にフォーカスが残る。
      // 絞り込み中に摘要を変えて、行が表から外れたときは、入口が無いので「摘要を追加」へ移す
      if (trigger !== 'enter' || closedKey === null) return
      if (shownKeys.value.has(closedKey)) focusEntrance(closedKey, field)
      else addButton.value?.focus()
    },
    onCancel: () => {
      cancelEdit(row.key, field)
      focusEntrance(row.key, field)
    },
    class: ['list-field', 'wide', { 'has-error': edit.message !== null }],
    'aria-label': `${row.text}の${FIELD_NAMES[field]}`,
    'aria-invalid': edit.message === null ? undefined : ('true' as const),
  }
}

// その行の、断られた欄の理由（表の列の順）
function editAlerts(key: string): FieldAlert[] {
  return (['text', 'kana'] as const).flatMap((field) => {
    const message = edits.get(editKey(key, field))?.message ?? null
    return message === null ? [] : [{ field, message }]
  })
}

const shownKeys = computed(() => new Set(rows.value.map((row) => row.key)))
const ledgerKeys = computed(() => new Set(allRows.value.map((row) => row.key)))

// 削除や取り消しで帳簿から無くなった行（登録した「履歴から」の行も）の、入力中の欄は捨てる
watch(ledgerKeys, (keys) => {
  for (const edit of [...edits.values()]) if (!keys.has(edit.key)) cancelEdit(edit.key, edit.field)
})

// 絞り込みを変えて、行が表から消えたときは、その行の入力中の欄を確定する。
// 断られた欄は、理由を付けて入力中のまま残す（入れた文字を消さない）。行が表に戻ると、入力欄と理由がまた出る
watch(shownKeys, (keys, previousKeys) => {
  for (const edit of [...edits.values()]) {
    if (previousKeys.has(edit.key) && !keys.has(edit.key) && ledgerKeys.value.has(edit.key)) commitEdit(edit.key, edit.field)
  }
})

// 勘定科目の画面と同じ扱い: まだ確定していない変更があれば、取り消しはその変更を捨てるだけ、やり直しは何もしない。
// 追加の行に打ちかけの値があるときも同じ（打った文字を消すつもりの取り消しで、帳簿が変わらないように）。
// 見るのは、表に出ている欄だけ（見えない欄のせいで、取り消し・やり直しが効かなくならないように）
function undoOrRedo(isRedo: boolean): void {
  const shownEdits = [...edits.values()].filter((edit) => shownKeys.value.has(edit.key))
  const hasUnsaved = shownEdits.some((edit) => edit.text !== edit.initialText)
  const hasNewInput = newDescription.isOpen && hasNewText()
  if ((hasUnsaved || hasNewInput) && isRedo) return
  for (const edit of shownEdits) cancelEdit(edit.key, edit.field)
  if (hasUnsaved) return
  if (hasNewInput) {
    closeNewDescription()
    return
  }
  if (isRedo) store.redo()
  else store.undo()
}

// command + Z で取り消し、shift + command + Z でやり直し
const onKeydown = usePaneKeydown(handlePaneKey)
function handlePaneKey(event: KeyboardEvent): void {
  if (isComposingKey(event)) return
  const undoRedo = undoRedoKey(event)
  if (undoRedo === null || isLedgerLocked.value) return
  event.preventDefault()
  undoOrRedo(undoRedo === 'redo')
}

function deleteDescription(id: string): void {
  store.changeDescriptions({ type: 'delete', id })
}

// ウインドウを閉じる・アプリを終える・別の帳簿へ切り替えるときは、入力中の欄を、入力した帳簿へ確定する（勘定科目の画面と同じ3つ）
const stopCloseRequests = store.onCloseRequested(commitAllEdits)
const stopTerminateRequests = store.onTerminateRequested(commitAllEdits)
const stopLedgerOpens = store.onBeforeLedgerOpen(commitAllEdits)

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  stopCloseRequests()
  stopTerminateRequests()
  stopLedgerOpens()
  commitAllEdits()
})
</script>

<template>
  <div class="mw">
    <div class="head">
      <h1 class="title">摘要</h1>
      <AccountFilterSelect v-model="filterAccount" :choices="accountChoices" />
      <div class="head-actions">
        <button v-if="!isLedgerLocked" ref="addButton" type="button" class="b" @click="openNewDescription">摘要を追加</button>
      </div>
    </div>
    <StickyTable class="table">
      <template #heading>
        <div class="rows">
          <div class="r h">
            <div>摘要</div>
            <div>KANA（入力用）</div>
            <div>よく使う勘定科目</div>
            <div class="n">使った回数</div>
            <div>登録のしかた</div>
            <div></div>
          </div>
        </div>
      </template>
      <div class="rows">
        <div v-for="row in rows" :key="row.key" class="r">
          <div
            :ref="(element) => setEntrance(row.key, 'text', element)"
            :class="{ open: isEditing(row.key, 'text') }"
            v-bind="fieldEntrance(row, 'text')"
            @click="startEdit(row, 'text')"
            @keydown.enter.self="startEdit(row, 'text')"
            @keydown.space.self.prevent="startEdit(row, 'text')"
          >
            <InlineEditInput v-if="isEditing(row.key, 'text')" v-bind="editorBinding(row, 'text')" />
            <template v-else>{{ row.text }}</template>
          </div>
          <div
            :ref="(element) => setEntrance(row.key, 'kana', element)"
            :class="isEditing(row.key, 'kana') ? 'open' : 'kn'"
            v-bind="fieldEntrance(row, 'kana')"
            @click="startEdit(row, 'kana')"
            @keydown.enter.self="startEdit(row, 'kana')"
            @keydown.space.self.prevent="startEdit(row, 'kana')"
          >
            <InlineEditInput v-if="isEditing(row.key, 'kana')" v-kana-input v-bind="editorBinding(row, 'kana')" />
            <span v-else :id="kanaValueId(row)">{{ row.kana }}</span>
          </div>
          <div>{{ row.counterpartNames.join('・') }}</div>
          <div class="n">{{ row.count }}</div>
          <div class="m">{{ row.isRegistered ? '登録' : '履歴から' }}</div>
          <div class="del">
            <button v-if="!isLedgerLocked && row.id !== null" type="button" class="b small" :aria-label="`${row.text}を削除`" @click="deleteDescription(row.id)">削除</button>
          </div>
          <div v-for="alert in editAlerts(row.key)" :key="alert.field" role="alert" class="alert error-text" :style="{ gridColumn: `${FIELD_COLUMNS[alert.field]} / -1` }">
            {{ alert.message }}
          </div>
        </div>
        <!-- 追加の行。「摘要を追加」を押すと出る。確定済みの年度には出さない -->
        <div v-if="!isLedgerLocked && newDescription.isOpen" ref="newDescriptionRow" class="r" @keydown="onNewDescriptionKeydown" @focusout="onNewDescriptionFocusout">
          <div class="open">
            <input
              v-model="newDescription.text"
              data-field="text"
              class="list-field wide"
              :class="{ 'has-error': newDescription.alert?.field === 'text' }"
              aria-label="新しい摘要"
              :aria-invalid="newDescription.alert?.field === 'text' ? 'true' : undefined"
              autocomplete="off"
              @input="newDescription.alert = null"
            />
          </div>
          <div class="open">
            <input
              v-model="newDescription.kana"
              v-kana-input
              data-field="kana"
              class="list-field wide"
              :class="{ 'has-error': newDescription.alert?.field === 'kana' }"
              aria-label="新しい摘要のKANA"
              :aria-invalid="newDescription.alert?.field === 'kana' ? 'true' : undefined"
              autocomplete="off"
              @input="newDescription.alert = null"
            />
          </div>
          <div v-if="newDescription.alert !== null" role="alert" class="alert error-text" :style="{ gridColumn: `${FIELD_COLUMNS[newDescription.alert.field]} / -1` }">
            {{ newDescription.alert.message }}
          </div>
        </div>
        <!-- 次の摘要の空の行。摘要が入ったら出る。欄へ移ると、上の行が足されて、この行が追加の行になる -->
        <div v-if="!isLedgerLocked && newDescription.isOpen && hasNextDescriptionRow" :ref="setNextDescriptionRow" class="r">
          <div class="open">
            <input class="list-field wide" aria-label="次の摘要" autocomplete="off" @focus="enterNextDescription('text')" />
          </div>
          <div class="open">
            <input class="list-field wide" aria-label="次の摘要のKANA" autocomplete="off" @focus="enterNextDescription('kana')" />
          </div>
        </div>
        <p v-if="rows.length === 0 && !newDescription.isOpen" class="message">{{ EMPTY_MESSAGE }}</p>
      </div>
    </StickyTable>
  </div>
</template>

<style scoped>
/* 見出しの行（仕訳日記帳の画面の .head と同じ形）。確定済みの年度で「摘要を追加」が無くても、高さをボタンの高さに保つ */
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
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
/* 横のスクロールバーはいつも見せる（年度の画面のバックアップの一覧と同じ形）。
   scrollbar-width・scrollbar-color を書くと、下の ::-webkit-scrollbar が効かず、スクロールしていない間は消える */
.table :deep(.sticky-table-body::-webkit-scrollbar) {
  width: 12px;
  height: 12px;
}
.table :deep(.sticky-table-body::-webkit-scrollbar-track) {
  background: var(--button-hover);
}
.table :deep(.sticky-table-body::-webkit-scrollbar-thumb) {
  background: var(--scrollbar-thumb);
  border-radius: 6px;
  border: 3px solid var(--button-hover);
}
/* 見本の最小幅（600px）に、削除の列の幅を足した幅 */
.rows {
  min-width: 668px;
}
/* 列の幅（見本の .c）。最後の68pxは削除の列 */
.rows > .r {
  grid-template-columns: minmax(150px, 222px) minmax(90px, 117px) minmax(100px, 130px) 72px 92px 68px;
}
.kn {
  font-family: ui-monospace, Menlo, monospace;
}
/* 入力欄の入るセルは、フォーカスの枠が切れないようにする。
   欄（base.css の .list-field。文字の高さ＋10px）を入れても行の高さが変わらないよう、上下の余白を、ほかのセル（6px）より 1px ずつ狭くする */
.r > div.open {
  overflow: visible;
  padding-top: 5px;
  padding-bottom: 5px;
}
.wide {
  width: 100%;
}
/* 削除のボタンの欄（勘定科目の画面と同じ、小さいボタン）。上下の余白を持たないので、行の高さを変えない */
.r > div.del {
  overflow: visible;
  padding-top: 0;
  padding-bottom: 0;
  text-align: right;
}
.small {
  min-height: 28px;
}
.del .b {
  font-weight: 400;
}
/* 断った理由。欄のすぐ下の段に、その欄の列から右へ出す（docs/design/InputStates.dc.html の 5） */
.r > div.alert {
  padding: 0 8px 6px;
  white-space: normal;
}
/* 行が無いときの知らせ。表の行の欄と同じ余白 */
.message {
  margin: 0;
  padding: 6px 8px;
}
</style>
