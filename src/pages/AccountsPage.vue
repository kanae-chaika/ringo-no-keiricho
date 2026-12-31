<script setup lang="ts">
// 勘定科目・補助科目（要件定義.md 5.8、勘定科目の初期データ.md、docs/design/Kamoku.dc.html）。
// 区分（左の一覧。狭いときは表の上のプルダウン）を選ぶと、その区分の勘定科目が並び、表の最後に勘定科目の追加の行が出る。勘定科目の行を選ぶと、すぐ下に補助科目と追加の行が出る。
// 名前・KANA・開始残高の欄は、押すと入力欄になる。return か、欄を離れると確定し、esc でやめる。入っている名前・KANA を別の文字に変えるときは、確認の窓を出す。
// 名前の左の矢印のボタンで、補助科目を開け閉めする。追加の行は、欄を離れたときに、その欄だけを調べて理由を出す。
// 決まり・開始残高の合計・使っているかの判定は core の計算を使い、帳簿の変更は store の changeAccounts に任せる。
// 確定済みの年度（status が closed）は見るだけにする（追加の行と削除のボタンを出さず、どの欄も変えられない）。
// 閲覧のみで開いた帳簿（ほかのパソコンで開いている帳簿）も、確定済みの年度と同じく見るだけにする。
import { usePaneKeydown } from '../components/paneKeys'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, useId, useTemplateRef, watch } from 'vue'
import type { ComponentPublicInstance, Ref } from 'vue'
import { parseOpeningInput } from '@core/input'
import {
  NO_SUB_ACCOUNT_NAME,
  canHaveSubAccounts,
  canRenameAccount,
  deleteRejection,
  hideRejection,
  isRecordedAccountDeletion,
  openingWithoutSubAccount,
  subAccountOpeningExcess,
  subAccountPlacementQuestion,
} from '@core/ledger'
import type { AccountUsedReason, AccountHideRejection, AccountOperation, SubAccountPlacementQuestion, SubAccountPlacementTarget } from '@core/ledger'
import { CATEGORIES, CATEGORY_TREE, FORM_LINES, defaultFormLine, formLineChoices, formLineName, isInitialAccount, nameOfTotal, statementOfTotal } from '@core/model'
import type { CategoryKey, FormLineKey, Side, YearAccount, YearSubAccount } from '@core/model'
import AccountCategoryTree from '../components/AccountCategoryTree.vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import DropdownMark from '../components/DropdownMark.vue'
import InlineEditInput from '../components/InlineEditInput.vue'
import SubAccountPlacementDialog from '../components/SubAccountPlacementDialog.vue'
import type { CommitTrigger } from '../components/InlineEditInput.vue'
import StickyTable from '../components/StickyTable.vue'
import { INVALID_OPENING_MESSAGE, accountAlertOf, newAccountFieldAlert } from '../components/accountAlerts'
import type { AccountFieldAlert as FieldAlert, AccountFormField as FormField } from '../components/accountAlerts'
import { reorderStep, useDragReorder } from '../components/dragReorder'
import { formatAmount } from '../components/format'
import { isComposingKey, keyLabel, undoRedoKey } from '../components/keyboard'
import { vKanaInput } from '../components/kanaInput'
import { normalizeFocusedNumberInput, vNumberInput } from '../components/numberInput'
import { addingPlacementChoices } from '../components/subAccountPlacementChoices'
import { useAppContext } from '../stores/appContext'
import type { NewAccountInput } from '../stores/pageState'

const { store, session } = useAppContext()

const SIDE_NAMES: Readonly<Record<Side, string>> = { debit: '借方', credit: '貸方' }

// 区分の名前の横に出す説明のうち、見本にある区分のもの。ほかの区分は、集計先の名前から作る
const SAMPLE_CATEGORY_NOTES: Readonly<Partial<Record<CategoryKey, string>>> = {
  cash: 'この区分の勘定科目は出納帳のタブに出ます。帳票の「現預金合計」に入ります。',
}

const VISIBLE_LABEL = '表示する'
// 勘定科目の開始残高が、補助科目の合計と同じ額のときの説明
const SUB_ACCOUNT_TOTAL_NOTE = '補助科目の合計'
// 使っている場所（「使用中」の読み上げ名と、外せない「表示」の読み上げ名に出す）
const USED_PLACES: Readonly<Record<AccountUsedReason, string>> = {
  usedInVouchers: '仕訳',
  usedInBookmarks: 'ブックマーク',
  usedInCards: 'カード',
  usedInAllocations: '按分',
  usedInAssets: '資産',
}

// 「表示」を外せないときの読み上げ名
function lockedVisibleLabel(rejection: AccountHideRejection): string {
  const reason = rejection === 'hasOpening' ? '開始残高がある' : `${USED_PLACES[rejection]}で使っている`
  return `表示する（${reason}ので外せません）`
}


// 区分と、選んだ勘定科目は session が持つ（保存しない。開いた画面のタブごとに覚える。要件定義.md 3章「開いた画面のタブ」）。
// 初めは、見本と同じ先頭の区分（現預金）。帳簿を開き直したとき・別の帳簿に切り替えたときは、初めに戻る
const { category: selectedCategory, accountId: selectedAccountId } = session.pageState.accounts

const office = computed(() => {
  if (store.office.value === null) throw new Error('帳簿を開いていない')
  return store.office.value
})

const year = computed(() => {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
})

const usage = computed(() => {
  if (store.accountUsage.value === null) throw new Error('帳簿を開いていない')
  return store.accountUsage.value
})

const openingBalance = computed(() => {
  if (store.openingBalance.value === null) throw new Error('帳簿を開いていない')
  return store.openingBalance.value
})

// 帳簿を変えられない間か（確定済みの年度と、閲覧のみで開いた帳簿）
const isLedgerLocked = computed(() => !store.canEditLedger.value)

const category = computed(() => {
  const found = CATEGORIES.find((item) => item.key === selectedCategory.value)
  if (found === undefined) throw new Error(`区分 ${selectedCategory.value} が CATEGORIES にない`)
  return found
})

// 区分の名前の最後の部分（「現預金」）
const categoryLabel = computed(() => {
  const found = CATEGORY_TREE.find((item) => item.category === selectedCategory.value)
  if (found === undefined) throw new Error(`区分 ${selectedCategory.value} が区分の木にない`)
  return found.label
})

// 区分の名前の横に出す説明。見本に無い区分は、集計先（勘定科目の初期データ.md 2章の表）の名前を出す
const categoryNote = computed(() => {
  if (selectedCategory.value === 'sga') {
    const form = year.value.filing === 'white' ? '収支内訳書' : '青色申告決算書'
    return `帳票の「経費合計」に入ります。「確定申告の欄（任意）」は${form}で金額を書く欄です。合算するときは同じ欄を選びます。`
  }
  return SAMPLE_CATEGORY_NOTES[selectedCategory.value] ?? `帳票の「${nameOfTotal(category.value.total)}」に入ります。`
})

// 損益の区分か。損益の勘定科目は、開始残高の代わりに確定申告の欄を持つ
const isIncomeStatement = computed(() => statementOfTotal(category.value.total) === 'incomeStatement')

const accounts = computed(() => year.value.accounts.filter((account) => account.category === selectedCategory.value))

// 勘定科目の追加の行の、欄の読み上げ名の頭。損益の区分の欄にだけ区分の名前を付けている
const newAccountLabelPrefix = computed(() => (isIncomeStatement.value ? `${categoryLabel.value}の` : ''))


// 断った欄と、その下に赤で出す理由

// 開始残高を、前の年の終了残高に自動で合わせている間か（要件定義.md 6章）。この間は、開始残高を手で変えられない
const isOpeningFollowed = computed(() => store.openingFollow.value.type === 'following')
// 追加の行に、開始残高の入力欄を出すか。損益の区分と、自動で合わせている間は出さない
const hasOpeningInput = computed(() => !isIncomeStatement.value && !isOpeningFollowed.value)

// 表の列（表示・貸借・名前・KANA・補助科目・開始残高・削除）での、欄の位置（1から数える）。理由は、その欄の列から右へ出す
const FIELD_COLUMNS: Readonly<Record<FormField, number>> = { name: 3, kana: 4, opening: 6 }

const FIELD_NAMES: Readonly<Record<FormField, string>> = { name: '名前', kana: 'KANA', opening: '開始残高' }

// 勘定科目の追加の行（表の最後）。値は区分ごとに持つ。行を離れると足すので、別の区分や画面へ移っても残るのは、断られた値
const { newAccounts } = session.pageState

function emptyNewAccount(): NewAccountInput {
  return { name: '', kana: '', opening: '', formLine: defaultFormLine(selectedCategory.value) }
}

// 追加の行の理由は、欄ごとに1つ持つ（表の列の順に並べる）。alert が null なら、その欄の理由を消す
function withFieldAlert(alerts: readonly FieldAlert[], field: FormField, alert: FieldAlert | null): FieldAlert[] {
  const others = alerts.filter((item) => item.field !== field)
  return (alert === null ? others : [...others, alert]).sort((a, b) => FIELD_COLUMNS[a.field] - FIELD_COLUMNS[b.field])
}

function hasFieldAlert(alerts: readonly FieldAlert[], field: FormField): boolean {
  return alerts.some((alert) => alert.field === field)
}

// 表示している区分の、追加の行の値
const newAccount = computed(() => newAccounts.get(selectedCategory.value) ?? emptyNewAccount())
const newAccountAlerts = ref<FieldAlert[]>([])

function setNewAccountAlert(field: FormField, alert: FieldAlert | null): void {
  newAccountAlerts.value = withFieldAlert(newAccountAlerts.value, field, alert)
}

function updateNewAccount(changes: Partial<NewAccountInput>): void {
  newAccounts.set(selectedCategory.value, { ...newAccount.value, ...changes })
}

// 追加の行の欄の文字を変えた。その欄に出ている理由は消す
function onNewAccountInput(field: FormField, event: Event): void {
  updateNewAccount({ [field]: (event.target as HTMLInputElement).value })
  setNewAccountAlert(field, null)
}

function onNewAccountFormLineChange(event: Event): void {
  const formLine = FORM_LINES.find((key) => key === (event.target as HTMLSelectElement).value)
  if (formLine !== undefined) updateNewAccount({ formLine })
}

const newSubAccount = reactive<{ name: string; kana: string; opening: string; alerts: FieldAlert[] }>({
  name: '',
  kana: '',
  opening: '',
  alerts: [],
})

function setNewSubAccountAlert(field: FormField, alert: FieldAlert | null): void {
  newSubAccount.alerts = withFieldAlert(newSubAccount.alerts, field, alert)
}

// 追加の行に、打ちかけの値があるか
function hasText(form: Record<FormField, string>): boolean {
  return form.name !== '' || form.kana !== '' || form.opening !== ''
}

function resetNewAccount(): void {
  newAccounts.delete(selectedCategory.value)
  newAccountAlerts.value = []
}

function resetNewSubAccount(): void {
  Object.assign(newSubAccount, { name: '', kana: '', opening: '', alerts: [] })
}

// 区分を変えたら、選んだ勘定科目と、追加の行の理由を残さない（追加の行に残った値は、区分ごとに残す）
watch(selectedCategory, () => {
  selectedAccountId.value = null
  newAccountAlerts.value = []
})

watch(selectedAccountId, resetNewSubAccount)

// 補助科目の追加の行に、断られた理由が出ているか、入れる先を聞いている（打った名前を残すため、開いている勘定科目を変えない）
function isAddingSubAccountUnsettled(): boolean {
  return newSubAccount.alerts.length > 0 || pendingPlacement.value !== null
}

// 行を選ぶ（補助科目を開く）。ほかの勘定科目へ移るときは、補助科目の追加の行に入れたものを、開いている勘定科目へ先に足す。
// 断られたか、入れる先を聞く窓を出したら、値を残すため、選んだ勘定科目を変えない
function selectAccount(accountId: string): void {
  if (accountId === selectedAccountId.value) return
  commitNewSubAccount()
  if (isAddingSubAccountUnsettled()) return
  selectedAccountId.value = accountId
}

type AccountItem = YearAccount | YearSubAccount

// 行の読み上げ名の頭。補助科目は、勘定科目の名前も付ける（同じ名前の勘定科目と区別するため）
function itemLabel(account: YearAccount, sub: YearSubAccount | null): string {
  return sub === null ? account.name : `${account.name}の補助科目${sub.name}`
}

type VisibleCheck = { label: string; isLocked: boolean }

// 「表示」のチェックの読み上げ名と、変えられるか。外せないのは、使っているものと、開始残高のあるもの
function visibleCheck(item: AccountItem): VisibleCheck {
  if (isLedgerLocked.value) return { label: VISIBLE_LABEL, isLocked: true }
  const rejection = item.visible ? hideRejection({ office: office.value.accounts, year: year.value.accounts }, item.id, usage.value) : null
  return rejection === null ? { label: VISIBLE_LABEL, isLocked: false } : { label: lockedVisibleLabel(rejection), isLocked: true }
}

function onVisibleChange(item: AccountItem, event: Event): void {
  const checkbox = event.target as HTMLInputElement
  const result = store.changeAccounts({ type: 'setVisible', id: item.id, isVisible: checkbox.checked })
  // 断られたら、チェックを帳簿の値に戻す
  if (!result.ok) checkbox.checked = item.visible
}

function onFormLineChange(account: YearAccount, event: Event): void {
  const select = event.target as HTMLSelectElement
  const formLine = FORM_LINES.find((key) => key === select.value)
  if (formLine === undefined) throw new Error(`確定申告の欄の候補に無い値: ${select.value}`)
  const result = store.changeAccounts({ type: 'setFormLine', accountId: account.id, formLine })
  if (!result.ok && account.formLine !== null) select.value = account.formLine
}

type DeleteState = { label: string; isUsed: boolean }

// 「使用中」の理由。最初から入っている勘定科目は、使っていなくても削除できないので、「表示」を外せないことを書く
function usedReasonOf(item: AccountItem, reason: AccountUsedReason): string {
  return `${USED_PLACES[reason]}で使っているので${isInitialAccount(item.id) ? '非表示に' : '削除'}できません`
}

// 削除の列に出すもの。削除できるときは「削除」のボタン（読み上げ名は「<名前>を削除」。isUsed は false）、
// 仕訳や帳簿のほかの場所（ブックマーク・カード・按分・資産）で使っているときは「使用中」（「<名前>は使用中（<理由>）」）。
// 最初から入っていて（役割のある勘定科目を含む）使っていない勘定科目は、削除できず「使用中」でもないので、何も出さない（null）
function deleteState(account: YearAccount, sub: YearSubAccount | null): DeleteState | null {
  const name = itemLabel(account, sub)
  const item = sub ?? account
  const rejection = deleteRejection({ office: office.value.accounts, year: year.value.accounts }, item.id, usage.value)
  if (rejection === null) return { label: `${name}を削除`, isUsed: false }
  if (rejection === 'hasRole' || rejection === 'isInitial') return null
  return { label: `${name}は使用中（${usedReasonOf(item, rejection)}）`, isUsed: true }
}

// 削除の確認の窓を出している、消す勘定科目・補助科目（窓を出していなければ null）。見出しには、その勘定科目・補助科目の名前を出す。
// isRecorded は、訂正・削除の履歴に残る削除か（開始残高が0円でないもの。勘定科目は、補助科目の開始残高も見る）。窓の説明を分ける
const pendingDelete = ref<{ id: string; name: string; isRecorded: boolean } | null>(null)

// 履歴に残らない削除（開始残高が0円のもの）の、窓の説明
const UNDOABLE_DELETE_BODY = `削除しても、${keyLabel('⌘Z')} で戻せます。`

// 「削除」を押したら、開始残高が0円でも、確認の窓を出してから消す（どちらも command + Z で戻せる）
function deleteItem(item: AccountItem): void {
  pendingDelete.value = { id: item.id, name: item.name, isRecorded: isRecordedAccountDeletion(item) }
}

// 確認の窓の「削除」
function confirmDelete(): void {
  const pending = pendingDelete.value
  if (pending === null) return
  pendingDelete.value = null
  store.changeAccounts({ type: 'delete', id: pending.id })
}

// 確認の窓の「やめる」。帳簿は変えない
function cancelDelete(): void {
  pendingDelete.value = null
}

// 開始残高の欄の値。欄を出していないとき（損益の区分・前の年に自動で合わせている間）は、0円
function openingOf(input: string): ReturnType<typeof parseOpeningInput> {
  return hasOpeningInput.value ? parseOpeningInput(input) : { isValid: true, amount: 0 }
}

// 断られたときは、入れた値を残して、理由のある欄の枠を赤くし、理由を出す
function addAccount(): void {
  const opening = openingOf(newAccount.value.opening)
  if (!opening.isValid) {
    setNewAccountAlert('opening', { field: 'opening', message: INVALID_OPENING_MESSAGE })
    return
  }
  const name = newAccount.value.name.trim()
  const result = store.changeAccounts({
    type: 'addAccount',
    category: selectedCategory.value,
    name,
    kana: newAccount.value.kana.trim(),
    opening: opening.amount,
    formLine: newAccount.value.formLine,
  })
  if (result.ok) {
    resetNewAccount()
    return
  }
  const alert = accountAlertOf(result.reason, 'account', name)
  setNewAccountAlert(alert.field, alert)
}

// 追加の行（勘定科目・補助科目）ごとに違うもの。足して次へ進む動きは useAddingRow が持つ
type AddingRow<Field extends string> = {
  rowElement: Readonly<Ref<HTMLElement | null>>
  // 次の空の行（名前が入っている間だけ出る）
  nextRowElement: Readonly<Ref<HTMLElement | null>>
  input: () => Record<FormField, string>
  // 文字の欄のほかに、初めの値から変えて選んだ値があるか（勘定科目の確定申告の欄）
  hasChosenValue: () => boolean
  // 欄ごとの理由（表の列の順）と、その書き換え（null で消す）
  alerts: () => readonly FieldAlert[]
  setAlert: (field: FormField, alert: FieldAlert | null) => void
  // 補助科目を足す先の勘定科目。勘定科目の追加の行は null（名前が重なる範囲を決める）
  parentAccountId: () => string | null
  lastField: () => Field
  reset: () => void
  // 帳簿に足す。足せない状態（確定済みの年度など）では何もしない
  add: () => void
}

// 追加の行の動き。勘定科目と補助科目で同じ
function useAddingRow<Field extends FormField | 'formLine'>(row: AddingRow<Field>) {
  // 名前が入ったら、追加の行の下に、次の空の行を出す。断られている間は出さない
  const hasNextRow = computed(() => row.input().name.trim() !== '' && row.alerts().length === 0)

  // 追加の行に入れたものを、帳簿に足す。何も入っていなければ、足さずに空へ戻す（理由も出さず、空のままの行は残さない）。
  // 確定申告の欄だけを選んだ行も、足す（名前が空なので断られ、選んだ値を残して名前の欄に理由を出す。Issue 旧#73 の「仮に決めたこと」の5）
  function commit(): void {
    normalizeFocusedNumberInput()
    const input = row.input()
    if (input.name.trim() === '' && input.kana.trim() === '' && input.opening.trim() === '' && !row.hasChosenValue()) {
      row.reset()
      return
    }
    row.add()
  }

  function focusField(field: Field | FormField): void {
    row.rowElement.value?.querySelector<HTMLElement>(`[data-field="${field}"]`)?.focus()
  }

  // return で足し（変換を確定する return では足さない）、続けて次を入れられるよう、名前の欄へ戻る。
  // 最後の欄の tab でも、足して次の行の名前へ進む。足せないときは、理由のある欄へ戻る。何も入っていない行からは、ふつうに離れる
  function onKeydown(event: KeyboardEvent): void {
    if (isComposingKey(event)) return
    if (event.key === 'Tab' && !event.shiftKey && (event.target as HTMLElement).dataset.field === row.lastField() && (hasText(row.input()) || row.hasChosenValue())) {
      event.preventDefault()
      enterNext('name')
      return
    }
    if (event.key !== 'Enter') return
    event.preventDefault()
    commit()
    if (row.alerts().length === 0) focusField('name')
  }

  // 欄を離れて、同じ行の別の欄へ移ったとき。足さずに、離れた欄だけを調べて、間違いがあれば理由を出す（空の欄では出さない。直すと消える）。
  // 調べるのは、名前（先頭の記号・長さ・同じ名前）、KANA（半角の英字と数字）、開始残高（数字）。「名前を入れてください」は、行を離れて足すときに出す
  function checkField(field: FormField): void {
    const text = row.input()[field].trim()
    if (text === '') row.setAlert(field, null)
    else if (field === 'opening') row.setAlert(field, parseOpeningInput(text).isValid ? null : { field, message: INVALID_OPENING_MESSAGE })
    else row.setAlert(field, newAccountFieldAlert({ office: office.value.accounts, year: year.value.accounts }, row.parentAccountId(), field, text))
  }

  // 追加の行を離れたら足す（出納帳の新しい行と同じ。別の区分や画面へ移るために離れたときも）。同じ行の中の移動と、別のウインドウへ移っただけのときは足さない。
  // 次の空の行へ移ったときは、その行の focus で足す（ここで足すと、フォーカスが届く前に次の行が消えて、カーソルがどこにも無くなる）
  function onFocusout(event: FocusEvent): void {
    const element = event.currentTarget as HTMLElement
    if (row.nextRowElement.value?.contains(event.relatedTarget as Node | null) === true) return
    if (element.contains(event.relatedTarget as Node | null)) {
      const field = (event.target as HTMLElement).dataset.field
      if (field === 'name' || field === 'kana' || field === 'opening') checkField(field)
      return
    }
    if (element.contains(document.activeElement)) return
    // 行の外へ移ったときも、離れた欄は調べる（足すときの理由は最初の1つだけなので、離れた欄の間違いも出すため）
    const field = (event.target as HTMLElement).dataset.field
    if ((field === 'name' || field === 'kana' || field === 'opening') && row.input()[field].trim() !== '') checkField(field)
    commit()
  }

  // 次の空の行の欄へ移ったとき。上の行を足すと、追加の行が空に戻るので、その同じ欄へ移す。断られたら、理由のある欄へ戻す
  function enterNext(field: Field | FormField): void {
    commit()
    focusField(row.alerts().at(0)?.field ?? field)
  }

  return { hasNextRow, commit, onKeydown, onFocusout, enterNext }
}

// 勘定科目の追加の行と、次の空の行（hasNextAccountRow の間だけ出る）
const newAccountRow = ref<HTMLElement | null>(null)
const nextAccountRow = ref<HTMLElement | null>(null)

// 勘定科目の追加の行の欄。確定申告の欄の選択は、損益の区分にだけ出る
type NewAccountField = FormField | 'formLine'

// 勘定科目の追加の行の、最後の欄。損益の区分は確定申告の欄、貸借の区分で開始残高の欄を出していない間は KANA
const lastNewAccountField = computed<NewAccountField>(() => {
  if (isIncomeStatement.value) return 'formLine'
  return hasOpeningInput.value ? 'opening' : 'kana'
})

const {
  hasNextRow: hasNextAccountRow,
  commit: commitNewAccount,
  onKeydown: onNewAccountKeydown,
  onFocusout: onNewAccountFocusout,
  enterNext: enterNextAccount,
} = useAddingRow<NewAccountField>({
  rowElement: newAccountRow,
  nextRowElement: nextAccountRow,
  input: () => newAccount.value,
  hasChosenValue: () => newAccount.value.formLine !== defaultFormLine(selectedCategory.value),
  alerts: () => newAccountAlerts.value,
  setAlert: setNewAccountAlert,
  parentAccountId: () => null,
  lastField: () => lastNewAccountField.value,
  reset: resetNewAccount,
  add: () => {
    if (isLedgerLocked.value || !category.value.canAddAccount) return
    addAccount()
  },
})

// 補助科目の無い行がある勘定科目に、初めての補助科目を足すときに、入れる先を聞いている間の値（SubAccountPlacementDialog を出す）
type PendingSubAccountPlacement = {
  operation: Extract<AccountOperation, { type: 'addSubAccount' }>
  accountName: string
  question: SubAccountPlacementQuestion
}

const pendingPlacement = ref<PendingSubAccountPlacement | null>(null)

function addSubAccount(account: YearAccount): void {
  // 入れる先を聞いている間は、窓へフォーカスが移って行を離れても、足さない
  if (pendingPlacement.value !== null) return
  const opening = openingOf(newSubAccount.opening)
  if (!opening.isValid) {
    setNewSubAccountAlert('opening', { field: 'opening', message: INVALID_OPENING_MESSAGE })
    return
  }
  const name = newSubAccount.name.trim()
  const operation = { type: 'addSubAccount' as const, accountId: account.id, name, kana: newSubAccount.kana.trim(), opening: opening.amount }
  // 補助科目の無い行か、勘定科目の開始残高があれば、決まりに合うのを確かめてから、入れる先を聞く（要件定義.md 5.1）
  const question = subAccountPlacementQuestion(year.value, account.id)
  const result = question === null ? store.changeAccounts(operation) : store.checkAccountChange(operation)
  if (result.ok) {
    if (question === null) resetNewSubAccount()
    else pendingPlacement.value = { operation, accountName: account.name, question }
    return
  }
  const alert = accountAlertOf(result.reason, 'subAccount', name)
  setNewSubAccountAlert(alert.field, alert)
}

// 入れる先を選んだとき。補助科目を足し、前からある行を入れる
function choosePlacement(target: SubAccountPlacementTarget): void {
  const pending = pendingPlacement.value
  if (pending === null) return
  pendingPlacement.value = null
  const result = store.addSubAccountWithPlacement({ ...pending.operation, target })
  if (result.ok) {
    resetNewSubAccount()
    return
  }
  const alert = accountAlertOf(result.reason, 'subAccount', pending.operation.name)
  setNewSubAccountAlert(alert.field, alert)
}

// 「やめる」・esc。足さず、打った名前は欄に残す
function cancelPlacement(): void {
  pendingPlacement.value = null
}

// 補助科目の追加の行（選んだ勘定科目の下に1つだけ出る）
const newSubAccountRow = ref<HTMLElement | null>(null)

function setNewSubAccountRow(element: Element | ComponentPublicInstance | null): void {
  newSubAccountRow.value = element instanceof HTMLElement ? element : null
}

// 次の空の行（hasNextSubAccountRow の間だけ出る）
const nextSubAccountRow = ref<HTMLElement | null>(null)

function setNextSubAccountRow(element: Element | ComponentPublicInstance | null): void {
  nextSubAccountRow.value = element instanceof HTMLElement ? element : null
}

// 補助科目の追加の行の、最後の欄
const lastSubAccountField = computed<FormField>(() => (hasOpeningInput.value ? 'opening' : 'kana'))

const {
  hasNextRow: hasNextSubAccountRow,
  commit: commitNewSubAccount,
  onKeydown: onNewSubAccountKeydown,
  onFocusout: onNewSubAccountFocusout,
  enterNext: enterNextSubAccount,
} = useAddingRow<FormField>({
  rowElement: newSubAccountRow,
  nextRowElement: nextSubAccountRow,
  input: () => newSubAccount,
  hasChosenValue: () => false,
  alerts: () => newSubAccount.alerts,
  setAlert: setNewSubAccountAlert,
  parentAccountId: () => selectedAccountId.value,
  lastField: () => lastSubAccountField.value,
  reset: resetNewSubAccount,
  add: () => {
    const account = year.value.accounts.find((item) => item.id === selectedAccountId.value)
    if (account === undefined || isLedgerLocked.value) return
    addSubAccount(account)
  },
})

// 既にある行の、入力中の欄。欄ごとに持つ（断られた欄を入力中のまま残して、別の欄を開けるように）
type FieldEdit = {
  // 勘定科目の ID か補助科目の ID
  id: string
  field: FormField
  text: string
  // 欄を開いたときの文字（まだ確定していない変更があるかを見る）
  initialText: string
  // 断られた理由。断られていなければ null
  message: string | null
}

const edits = reactive(new Map<string, FieldEdit>())

// 画面を出したまま帳簿を開き直した・別の帳簿に切り替えたときは、前に入れたもの（既にある行の入力中の欄・補助科目の追加の行・理由・削除の確認の窓）を捨てる。勘定科目の追加の行の値は session が捨てる。
// 開いた帳簿は保存先から読み直した内容で、勘定科目の ID は新しく作った帳簿どうしで同じなので、残すと別の内容の同じ ID へ確定してしまう。
// 帳簿を開いたのと同時に捨てる（開いたあとに届く確定が、前の入力を新しい帳簿へ入れないように）
watch(
  store.openedCount,
  () => {
    edits.clear()
    newAccountAlerts.value = []
    resetNewSubAccount()
    pendingPlacement.value = null
    pendingDelete.value = null
    pendingChange.value = null
  },
  { flush: 'sync' },
)

function editKey(id: string, field: FormField): string {
  return `${id}/${field}`
}

function isEditing(id: string, field: FormField): boolean {
  return edits.has(editKey(id, field))
}

// その欄を変えられないか。確定済みの年度はどの欄も、開始残高を前の年に自動で合わせている間は開始残高の欄だけ
function isFieldLocked(field: FormField): boolean {
  return isLedgerLocked.value || (field === 'opening' && isOpeningFollowed.value)
}

// 欄を入力欄にする。変えられない欄は、入力欄にしない
function startEdit(id: string, field: FormField, text: string): void {
  if (isFieldLocked(field) || isEditing(id, field)) return
  edits.set(editKey(id, field), { id, field, text, initialText: text, message: null })
}

// 勘定科目の名前を、この画面で変えられるか
function canEditAccountName(account: YearAccount): boolean {
  return !isLedgerLocked.value && canRenameAccount(account)
}

// 勘定科目の名前の欄を押すと、行を選び、名前を変えられる勘定科目なら入力欄にする
function openAccountName(account: YearAccount): void {
  selectAccount(account.id)
  if (canEditAccountName(account)) startEdit(account.id, 'name', account.name)
}

// 勘定科目の KANA・開始残高の欄を押すと、名前の欄と同じように行を選び（補助科目を開き）、入力欄にする
function openAccountField(account: YearAccount, field: 'kana' | 'opening'): void {
  selectAccount(account.id)
  startEdit(account.id, field, field === 'kana' ? account.kana : String(account.opening))
}

// 名前の左の矢印のボタン。押すたびに、補助科目を開け閉めする（名前は入力欄にしない）。
// 名前を打っている途中なら、欄を離れたときと同じように確定する（ボタンは、押しても入力欄からフォーカスを取らないので、ここで確定する）。
// 補助科目の追加の行に入れたものも、行を離れたときと同じように、開いている勘定科目へ先に足す。断られたか、入れる先を聞く窓を出したら、値を残すため、開いたままにする
function toggleAccount(account: YearAccount): void {
  commitEdit(account.id, 'name', true)
  commitNewSubAccount()
  if (isAddingSubAccountUnsettled()) return
  selectedAccountId.value = account.id === selectedAccountId.value ? null : account.id
}

// 欄の入口（押すと入力欄になるセル）に付ける、役割と読み上げ名。入力欄を開いている間と、変えられない欄には付けない
type Entrance = { role: 'button'; tabindex: 0; 'aria-label': string; 'aria-expanded'?: 'true' | 'false'; 'aria-describedby'?: string } | Record<string, never>

// describedBy は、説明の文字の要素の id（空白区切り）。説明を付けない欄は undefined
function fieldEntrance(id: string, field: FormField, item: string, describedBy: string | undefined): Entrance {
  if (isFieldLocked(field) || isEditing(id, field)) return {}
  return { role: 'button', tabindex: 0, 'aria-label': `${item}の${FIELD_NAMES[field]}を変更`, 'aria-describedby': describedBy }
}

// KANA・開始残高の入口は、読み上げ名に今の値が入らない（読み上げ名のある押せる要素では、中の文字が名前に使われない）。
// 今の値は、値の文字の要素を説明（aria-describedby）に指して伝える（出納帳の、番号の無い行のボタンと同じ形）
const valueIdBase = useId()
const subAccountTotalNoteId = `${valueIdBase}-sub-account-total`

// 値の文字の要素の id。入口でない欄（変えられない欄）には付けない
function valueId(id: string, field: 'kana' | 'opening'): string | undefined {
  return isFieldLocked(field) ? undefined : `${valueIdBase}-${id}-${field}`
}

// 補助科目の開始残高の合計が、勘定科目の開始残高を超えているか（行を赤くし、理由を出す。Issue 旧#27）
function hasSubAccountExcess(account: YearAccount): boolean {
  return subAccountOpeningExcess(account) > 0
}

// 勘定科目の開始残高が、補助科目の合計と同じ額か（「補助科目の合計」の説明を付ける）
function isSubAccountTotal(account: YearAccount): boolean {
  return account.subAccounts.length > 0 && openingWithoutSubAccount(account) === 0
}

// KANA・開始残高の入口。説明があると title は説明に使われないので、「補助科目の合計」も説明に入れる
function valueEntrance(id: string, field: 'kana' | 'opening', item: string, hasSubAccountTotalNote: boolean): Entrance {
  const value = valueId(id, field)
  if (value === undefined) return {}
  return fieldEntrance(id, field, item, hasSubAccountTotalNote ? `${value} ${subAccountTotalNoteId}` : value)
}

// 勘定科目の名前の欄は、行を選ぶ（補助科目を開く）入口でもある。名前を変えられないときも、行を選ぶために押せる
function accountNameEntrance(account: YearAccount): Entrance {
  if (isEditing(account.id, 'name')) return {}
  return {
    role: 'button',
    tabindex: 0,
    'aria-label': canEditAccountName(account) ? `${account.name}の${FIELD_NAMES.name}を変更` : `${account.name}を選ぶ`,
    'aria-expanded': account.id === selectedAccountId.value ? 'true' : 'false',
  }
}

// 欄の入口の要素。入力欄を return か esc で閉じたあと、フォーカスを戻す先
const entrances = new Map<string, HTMLElement>()

function setEntrance(id: string, field: FormField, element: Element | ComponentPublicInstance | null): void {
  if (element instanceof HTMLElement) entrances.set(editKey(id, field), element)
  else entrances.delete(editKey(id, field))
}

// 入力欄が消えたあとで、その欄の入口へフォーカスを移す（キーボードの位置を失わないため）
function focusEntrance(id: string, field: FormField): void {
  void nextTick(() => {
    const entrance = entrances.get(editKey(id, field))
    if (entrance === undefined) throw new Error(`入力欄を閉じた欄の入口がない: ${editKey(id, field)}`)
    entrance.focus()
  })
}

function cancelEdit(id: string, field: FormField): void {
  edits.delete(editKey(id, field))
}

// 入力中の文字から、帳簿の変更を作る。開始残高が数字として読めないときは null
function operationOf(edit: FieldEdit): AccountOperation | null {
  switch (edit.field) {
    case 'name':
      return { type: 'rename', id: edit.id, name: edit.text.trim() }
    case 'kana':
      return { type: 'setKana', id: edit.id, kana: edit.text.trim() }
    case 'opening': {
      const opening = parseOpeningInput(edit.text)
      return opening.isValid ? { type: 'setOpening', id: edit.id, opening: opening.amount } : null
    }
  }
}

// 開いている帳簿に、その ID の勘定科目・補助科目があるか。補助科目なら 'subAccount'
function kindOf(id: string): 'account' | 'subAccount' | null {
  for (const account of year.value.accounts) {
    if (account.id === id) return 'account'
    if (account.subAccounts.some((sub) => sub.id === id)) return 'subAccount'
  }
  return null
}

// 帳簿にある、その ID の勘定科目・補助科目
function findItem(id: string): AccountItem | null {
  for (const account of year.value.accounts) {
    if (account.id === id) return account
    const sub = account.subAccounts.find((item) => item.id === id)
    if (sub !== undefined) return sub
  }
  return null
}

// 変更の確認の窓を出している、名前・KANA の変更（窓を出していなければ null）
type PendingChange = { id: string; field: 'name' | 'kana'; title: string; body: string; operation: AccountOperation }
const pendingChange = ref<PendingChange | null>(null)

// 入っている名前・KANA を、別の文字に変える確定なら、確認の窓に出す見出しと説明を返す。窓を出さない確定は null。
// 窓を出さないのは、開始残高、文字を変えていないとき、空の KANA に初めて入れたとき、決まりで断るとき（今までと同じく、欄の下に理由を出す）
function changeToConfirm(edit: FieldEdit, operation: AccountOperation): PendingChange | null {
  if (operation.type !== 'rename' && operation.type !== 'setKana') return null
  const item = findItem(edit.id)
  if (item === null) return null
  const from = operation.type === 'rename' ? item.name : item.kana
  const to = operation.type === 'rename' ? operation.name : operation.kana
  if (from === to || from === '' || !store.checkAccountChange(operation).ok) return null
  if (operation.type === 'rename') {
    return { id: edit.id, field: 'name', title: '名前を変更しますか？', body: `「${from}」を「${to}」に変更します。`, operation }
  }
  const body = to === '' ? `「${from}」を消します。` : `${item.name}のKANAを「${from}」から「${to}」に変更します。`
  return { id: edit.id, field: 'kana', title: 'KANAを変更しますか？', body, operation }
}

// 入力中の欄を確定する。断られたら、欄を入力中のまま残し（入れた文字を消さない）、理由を出す。
// return や esc で入力欄を閉じたあとに届く blur では、入力中の欄がもう無いので、何もしない。
// 入っている名前・KANA を別の文字に変える変更は、確認の窓の「変更」を選ぶまで帳簿に入れない。canAsk が真（return・欄を離れたとき）なら、窓を出す。
// 答えを待てない確定（画面を離れる・帳簿を閉じる・行が表から消えた）では、窓を出さず、確定もしないで、欄を入力中のまま残す
function commitEdit(id: string, field: FormField, canAsk = false): void {
  const edit = edits.get(editKey(id, field))
  if (edit === undefined) return
  // 窓を出している間は、同じ欄の確定を受けない（窓へフォーカスが移って届く blur で、答える前に確定しないため）
  if (canAsk && pendingChange.value?.id === id && pendingChange.value.field === field) return
  const kind = kindOf(id)
  const operation = operationOf(edit)
  if (kind === null) {
    // 削除や取り消しで、勘定科目・補助科目が帳簿から無くなった（無くなった行の欄を捨てる監視が動く前に届いた確定）
    cancelEdit(id, field)
  } else if (operation === null) {
    edit.message = INVALID_OPENING_MESSAGE
  } else {
    const change = changeToConfirm(edit, operation)
    if (change !== null) {
      if (canAsk) pendingChange.value = change
      return
    }
    applyEdit(edit, kind, operation)
  }
}

// 帳簿を変えて、入力欄を閉じる。断られたら、欄を入力中のまま残し、理由を出す
function applyEdit(edit: FieldEdit, kind: 'account' | 'subAccount', operation: AccountOperation): void {
  const result = store.changeAccounts(operation)
  if (result.ok) cancelEdit(edit.id, edit.field)
  else edit.message = accountAlertOf(result.reason, kind, edit.text.trim()).message
}

// 確認の窓の「変更」。窓に出した変更で帳簿を変えて、入力欄を閉じ、その欄の入口へ戻る
function confirmChange(): void {
  const pending = pendingChange.value
  if (pending === null) return
  pendingChange.value = null
  const edit = edits.get(editKey(pending.id, pending.field))
  const kind = kindOf(pending.id)
  if (edit === undefined || kind === null) return
  applyEdit(edit, kind, pending.operation)
  if (!isEditing(pending.id, pending.field) && shownIds.value.has(pending.id)) focusEntrance(pending.id, pending.field)
}

// 確認の窓の「やめる」と esc。帳簿は変えず、元の文字に戻す（入力欄を閉じる）
function cancelChange(): void {
  const pending = pendingChange.value
  if (pending === null) return
  pendingChange.value = null
  cancelEdit(pending.id, pending.field)
  if (shownIds.value.has(pending.id)) focusEntrance(pending.id, pending.field)
}

// 答えを待てないので、確認の窓が要る名前・KANA の変更と、前からある行を入れる先を聞く補助科目は入れない（commitEdit・commitNewSubAccount が、入力中のまま残す）
function commitAllEdits(): void {
  for (const edit of [...edits.values()]) commitEdit(edit.id, edit.field)
  commitNewSubAccount()
  commitNewAccount()
}

function onEditInput(id: string, field: FormField, text: string): void {
  const edit = edits.get(editKey(id, field))
  if (edit === undefined) return
  edit.text = text
  edit.message = null
}

// 入力欄（InlineEditInput）に渡すもの。枠は、見本の「補助科目を追加」の行の入力欄と同じ
function editorBinding(id: string, field: FormField, label: string) {
  const edit = edits.get(editKey(id, field))
  if (edit === undefined) throw new Error(`入力中でない欄の入力欄を出そうとした: ${editKey(id, field)}`)
  return {
    modelValue: edit.text,
    'onUpdate:modelValue': (text: string) => onEditInput(id, field, text),
    onCommit: (trigger: CommitTrigger) => {
      commitEdit(id, field, true)
      // 欄を離れて確定したときは、移した先のフォーカスを動かさない。断られたときは、入力欄にフォーカスが残る
      if (trigger === 'enter' && !isEditing(id, field)) focusEntrance(id, field)
    },
    onCancel: () => {
      cancelEdit(id, field)
      focusEntrance(id, field)
    },
    class: ['list-field', 'wide', { amount: field === 'opening', 'has-error': edit.message !== null }],
    'aria-label': label,
    'aria-invalid': edit.message === null ? undefined : ('true' as const),
    inputmode: field === 'opening' ? ('numeric' as const) : undefined,
  }
}

// その行の、断られた欄の理由（表の列の順）
function editAlerts(id: string): FieldAlert[] {
  return (['name', 'kana', 'opening'] as const).flatMap((field) => {
    const message = edits.get(editKey(id, field))?.message ?? null
    return message === null ? [] : [{ field, message }]
  })
}

// 表に出ている勘定科目・補助科目の ID（補助科目は、選んだ勘定科目のものだけ）
const shownIds = computed(
  () => new Set(accounts.value.flatMap((account) => (account.id === selectedAccountId.value ? [account.id, ...account.subAccounts.map((sub) => sub.id)] : [account.id]))),
)

// 帳簿にある勘定科目・補助科目の ID
const ledgerIds = computed(() => new Set(year.value.accounts.flatMap((account) => [account.id, ...account.subAccounts.map((sub) => sub.id)])))

// 削除や取り消しで帳簿から無くなった行の、入力中の欄は捨てる（表に出ていない補助科目の欄も。同じ ID の行が取り消しで戻ったときに、前の入力欄を出さないため）
watch(ledgerIds, (ids) => {
  for (const edit of [...edits.values()]) if (!ids.has(edit.id)) cancelEdit(edit.id, edit.field)
})

// 区分や選んだ勘定科目を変えて、行が表から消えたときは、その行の入力中の欄を確定する（確認の窓が要る名前・KANA の変更は入れず、入力中のまま残す）。
// 断られた欄は、理由を付けて入力中のまま残す（入れた文字を消さない）。行が表に戻ると、入力欄と理由がまた出る
watch(shownIds, (ids, previousIds) => {
  if (selectedAccountId.value !== null && !ids.has(selectedAccountId.value)) selectedAccountId.value = null
  for (const edit of [...edits.values()]) {
    if (previousIds.has(edit.id) && !ids.has(edit.id)) commitEdit(edit.id, edit.field)
  }
})

// 出納帳の画面と同じ扱い: まだ確定していない変更があれば、取り消しはその変更を捨てるだけ、やり直しは何もしない
// （捨てた値は戻せず、先に確定すると、やり直しの履歴が消えるため）。
// 取り消し・やり直しで、入力中の欄の勘定科目・補助科目が変わる（消える）ことがあるので、変更のない入力欄は閉じる。
// 追加の行に打ちかけの値があるときも同じ（打った文字を消すつもりの取り消しで、帳簿が変わらないように）。
// 見るのは、表に出ている欄だけ。表に出ていない、断られた欄は残す（見えない欄のせいで、取り消し・やり直しが効かなくならないように）
function undoOrRedo(isRedo: boolean): void {
  const shownEdits = [...edits.values()].filter((edit) => shownIds.value.has(edit.id))
  const hasUnsaved = shownEdits.some((edit) => edit.text !== edit.initialText)
  const hasNewInput = hasText(newAccount.value) || (selectedAccountId.value !== null && hasText(newSubAccount))
  if ((hasUnsaved || hasNewInput) && isRedo) return
  for (const edit of shownEdits) cancelEdit(edit.id, edit.field)
  if (hasUnsaved) return
  if (hasNewInput) {
    resetNewAccount()
    resetNewSubAccount()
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

// ウインドウを閉じる・アプリを終える・別の帳簿へ切り替えるときは、入力中の欄を、入力した帳簿へ確定する（出納帳の画面と同じ3つ。確認の窓が要る名前・KANA の変更は入れない）。
// 切り替えの前の確定で断られた欄は、帳簿を開いたときに store.openedCount の監視が捨てる
const stopCloseRequests = store.onCloseRequested(commitAllEdits)
const stopTerminateRequests = store.onTerminateRequested(commitAllEdits)
const stopLedgerOpens = store.onBeforeLedgerOpen(commitAllEdits)

const accountRows = useTemplateRef<HTMLElement>('accountRows')
const accountRowIds = computed(() => accounts.value.map(({ id }) => id))
const subAccountRowIds = computed(() => {
  const account = accounts.value.find(({ id }) => id === selectedAccountId.value)
  return account === undefined ? [] : account.subAccounts.map(({ id }) => id)
})
const canReorderAccounts = computed(() => !isLedgerLocked.value && pendingPlacement.value === null && pendingDelete.value === null && pendingChange.value === null)

function moveRow(id: string, gapIndex: number, accountId: string | null): boolean {
  if (!canReorderAccounts.value) return false
  const ids = accountId === null ? accountRowIds.value : subAccountRowIds.value
  const from = ids.indexOf(id)
  if (from === -1 || gapIndex < 0 || gapIndex > ids.length || gapIndex === from || gapIndex === from + 1) return false
  const isMovingDown = gapIndex > from
  return store.changeAccounts({
    type: 'move',
    id,
    accountId,
    targetId: ids[isMovingDown ? gapIndex - 1 : gapIndex],
    position: isMovingDown ? 'after' : 'before',
  }).ok
}

function isRowEditor(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('input, select, textarea, [contenteditable="true"]') !== null
}

function canDropAccount(event: PointerEvent): boolean {
  const bounds = accountRows.value?.parentElement?.getBoundingClientRect()
  return bounds !== undefined && event.clientX >= bounds.left && event.clientX <= bounds.right &&
    !(event.target instanceof Element && event.target.closest('[data-account-category-picker]') !== null)
}

const accountDrag = useDragReorder({
  list: accountRows,
  rowSelector: '.account-row',
  hasExtendedRowBounds: true,
  ids: () => accountRowIds.value,
  canDrag: () => canReorderAccounts.value,
  canDrop: canDropAccount,
  move: (id, gap) => moveRow(id, gap, null),
})
const subAccountDrag = useDragReorder({
  list: accountRows,
  rowSelector: '.sub-account-row',
  ids: () => subAccountRowIds.value,
  canDrag: () => canReorderAccounts.value && selectedAccountId.value !== null,
  canDrop: (event) => {
    const bounds = accountRows.value?.querySelector('.sub-account-group')?.getBoundingClientRect()
    return bounds !== undefined && event.clientY >= bounds.top && event.clientY < bounds.bottom && canDropAccount(event)
  },
  move: (id, gap) => {
    if (selectedAccountId.value !== null) moveRow(id, gap, selectedAccountId.value)
  },
})
const { draggingId: draggingAccountId, gapIndex: accountDropGap } = accountDrag
const { draggingId: draggingSubAccountId, gapIndex: subAccountDropGap } = subAccountDrag

watch([store.openedCount, selectedCategory, selectedAccountId, canReorderAccounts], () => {
  accountDrag.clear()
  subAccountDrag.clear()
}, { flush: 'sync' })

function pressRow(drag: typeof accountDrag, id: string, event: PointerEvent): void {
  if (!isRowEditor(event.target)) drag.press(id, event)
}

async function onRowReorderKeydown(id: string, accountId: string | null, event: KeyboardEvent): Promise<void> {
  const step = reorderStep(event)
  const focused = event.target
  if (step === null || !canReorderAccounts.value || !(focused instanceof HTMLElement) || isRowEditor(focused)) return
  const ids = accountId === null ? accountRowIds.value : subAccountRowIds.value
  const from = ids.indexOf(id)
  if (from === -1) return
  event.preventDefault()
  if (!moveRow(id, from + (step < 0 ? -1 : 2), accountId)) return
  await nextTick()
  focused.focus()
}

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
  <div class="mw accounts-page">
    <h1 class="title">勘定科目・補助科目</h1>
    <div class="layout">
      <AccountCategoryTree v-model="selectedCategory" data-account-category-picker />
      <div class="detail">
        <AccountCategoryTree v-model="selectedCategory" is-dropdown data-account-category-picker />
        <div class="category" :class="{ beside: selectedCategory === 'sga' }">
          <b>{{ category.name }}</b>
          <span class="m note">{{ categoryNote }}</span>
        </div>
        <StickyTable class="table">
          <template #heading>
            <div class="rows" :class="isIncomeStatement ? 'income' : 'balance'">
              <div class="r h">
                <div class="center">表示</div>
                <div>貸借</div>
                <div class="name-head">名前</div>
                <div>KANA（入力用）</div>
                <div class="n">補助科目</div>
                <div v-if="isIncomeStatement">確定申告の欄（任意）</div>
                <div v-else class="n">開始残高</div>
                <div></div>
              </div>
            </div>
          </template>
          <template #default>
            <div ref="accountRows" class="rows" :class="[isIncomeStatement ? 'income' : 'balance', { sorting: draggingAccountId !== null || draggingSubAccountId !== null }]">
              <template v-for="(account, index) in accounts" :key="account.id">
                <div v-if="accountDropGap === index" class="drop-line"></div>
                <div
                  class="r account-row"
                  :class="{ sel: account.id === selectedAccountId, mismatch: hasSubAccountExcess(account), reorderable: canReorderAccounts, dragging: draggingAccountId === account.id }"
                  @pointerdown="pressRow(accountDrag, account.id, $event)"
                  @keydown="onRowReorderKeydown(account.id, null, $event)"
                >
                  <div class="cb">
                    <span class="grip" aria-hidden="true"></span>
                    <input
                      type="checkbox"
                      :checked="account.visible"
                      :disabled="visibleCheck(account).isLocked"
                      :aria-label="visibleCheck(account).label"
                      @change="onVisibleChange(account, $event)"
                    />
                  </div>
                  <!-- 貸借と補助科目の件数の欄を押すと、行を選ぶだけ（入力欄を開かずに、補助科目を見られる） -->
                  <div @click="selectAccount(account.id)">{{ SIDE_NAMES[account.side] }}</div>
                  <!-- 名前の欄を押すと、行を選び、入力欄にする（キーボードでは return か space）。補助科目を開いているかは、この欄と矢印のボタンの aria-expanded で伝える -->
                  <div
                    :ref="(element) => setEntrance(account.id, 'name', element)"
                    class="nm"
                    :class="{ open: isEditing(account.id, 'name') }"
                    v-bind="accountNameEntrance(account)"
                    @click="openAccountName(account)"
                    @keydown.enter.self="openAccountName(account)"
                    @keydown.space.self.prevent="openAccountName(account)"
                  >
                    <!-- 補助科目を開け閉めする矢印。押しても名前の欄は押したことにしない（click を伝えない）。入力中の欄からフォーカスを取らない（mousedown を止める） -->
                    <span class="tr">
                      <button
                        type="button"
                        class="mark-button"
                        :aria-label="`${account.name}の補助科目`"
                        :aria-expanded="account.id === selectedAccountId ? 'true' : 'false'"
                        @mousedown.prevent
                        @click.stop="toggleAccount(account)"
                      >
                        <DropdownMark :direction="account.id === selectedAccountId ? 'down' : 'right'" />
                      </button>
                    </span>
                    <InlineEditInput v-if="isEditing(account.id, 'name')" v-bind="editorBinding(account.id, 'name', `${itemLabel(account, null)}の名前`)" />
                    <template v-else>{{ account.name }}</template>
                  </div>
                  <div
                    :ref="(element) => setEntrance(account.id, 'kana', element)"
                    :class="isEditing(account.id, 'kana') ? 'open' : 'kn'"
                    v-bind="valueEntrance(account.id, 'kana', itemLabel(account, null), false)"
                    @click="openAccountField(account, 'kana')"
                    @keydown.enter.self="openAccountField(account, 'kana')"
                    @keydown.space.self.prevent="openAccountField(account, 'kana')"
                  >
                    <InlineEditInput v-if="isEditing(account.id, 'kana')" v-kana-input v-bind="editorBinding(account.id, 'kana', `${itemLabel(account, null)}のKANA`)" />
                    <span v-else :id="valueId(account.id, 'kana')">{{ account.kana }}</span>
                  </div>
                  <div class="n" @click="selectAccount(account.id)">{{ account.subAccounts.length > 0 ? `${account.subAccounts.length}件` : '' }}</div>
                  <!-- 確定申告の欄を押したときも、名前の欄と同じように行を選ぶ（補助科目を開く）。追加の行に入れたものは、先に足す -->
                  <div v-if="isIncomeStatement" class="form-line">
                    <select
                      class="list-field row-select"
                      :aria-label="`${account.name}の確定申告の欄`"
                      :value="account.formLine"
                      :disabled="isLedgerLocked"
                      @mousedown="selectAccount(account.id)"
                      @change="onFormLineChange(account, $event)"
                    >
                      <option v-for="key in formLineChoices(account.category, account.formLine)" :key="key" :value="key">{{ formLineName(key, year.filing) }}</option>
                    </select>
                  </div>
                  <!-- 「補助科目の合計」の説明は、補助科目の合計と同じ額のときだけ付ける -->
                  <div
                    v-else
                    :ref="(element) => setEntrance(account.id, 'opening', element)"
                    class="n"
                    :class="{ open: isEditing(account.id, 'opening') }"
                    :title="isSubAccountTotal(account) ? SUB_ACCOUNT_TOTAL_NOTE : undefined"
                    v-bind="valueEntrance(account.id, 'opening', itemLabel(account, null), isSubAccountTotal(account))"
                    @click="openAccountField(account, 'opening')"
                    @keydown.enter.self="openAccountField(account, 'opening')"
                    @keydown.space.self.prevent="openAccountField(account, 'opening')"
                  >
                    <InlineEditInput v-if="isEditing(account.id, 'opening')" v-number-input v-bind="editorBinding(account.id, 'opening', `${itemLabel(account, null)}の開始残高`)" />
                    <span v-else :id="valueId(account.id, 'opening')">{{ formatAmount(account.opening) }}</span>
                  </div>
                  <!-- 使っている行は、ボタンにせず「使用中」と出す。理由は読み上げ名にだけ出す（Issue 旧#37） -->
                  <template v-if="!isLedgerLocked && deleteState(account, null) !== null">
                    <div v-if="deleteState(account, null)?.isUsed !== true" class="del">
                      <button type="button" class="b small" :aria-label="deleteState(account, null)?.label" @click="deleteItem(account)">削除</button>
                    </div>
                    <div v-else class="del m in-use" role="img" :aria-label="deleteState(account, null)?.label">使用中</div>
                  </template>
                  <div v-for="alert in editAlerts(account.id)" :key="alert.field" role="alert" class="alert error-text" :style="{ gridColumn: `${FIELD_COLUMNS[alert.field]} / -1` }">
                    {{ alert.message }}
                  </div>
                </div>
                <!-- 補助科目の合計が勘定科目の開始残高を超えた理由。補助科目を閉じていても出す（docs/design/Kamoku.dc.html の例1） -->
                <div v-if="hasSubAccountExcess(account)" role="alert" class="mismatch-reason" :class="{ selected: account.id === selectedAccountId }">
                  {{ account.name }}の開始残高が、補助科目の合計と合っていません（差額 {{ formatAmount(subAccountOpeningExcess(account)) }}）
                </div>
                <div v-if="account.id === selectedAccountId" class="sub-account-group">
                  <template v-for="(sub, subIndex) in account.subAccounts" :key="sub.id">
                  <div v-if="subAccountDropGap === subIndex" class="drop-line"></div>
                  <div
                    class="r sub sub-account-row"
                    :class="{ reorderable: canReorderAccounts, dragging: draggingSubAccountId === sub.id }"
                    @pointerdown="pressRow(subAccountDrag, sub.id, $event)"
                    @keydown="onRowReorderKeydown(sub.id, account.id, $event)"
                  >
                    <div class="cb">
                      <span class="grip" aria-hidden="true"></span>
                      <input
                        type="checkbox"
                        :checked="sub.visible"
                        :disabled="visibleCheck(sub).isLocked"
                        :aria-label="visibleCheck(sub).label"
                        @change="onVisibleChange(sub, $event)"
                      />
                    </div>
                    <div></div>
                    <div
                      :ref="(element) => setEntrance(sub.id, 'name', element)"
                      class="sn"
                      :class="{ open: isEditing(sub.id, 'name') }"
                      v-bind="fieldEntrance(sub.id, 'name', itemLabel(account, sub), undefined)"
                      @click="startEdit(sub.id, 'name', sub.name)"
                      @keydown.enter.self="startEdit(sub.id, 'name', sub.name)"
                      @keydown.space.self.prevent="startEdit(sub.id, 'name', sub.name)"
                    >
                      <span class="cn" aria-hidden="true"></span>
                      <InlineEditInput v-if="isEditing(sub.id, 'name')" v-bind="editorBinding(sub.id, 'name', `${itemLabel(account, sub)}の名前`)" />
                      <template v-else>{{ sub.name }}</template>
                    </div>
                    <div
                      :ref="(element) => setEntrance(sub.id, 'kana', element)"
                      :class="isEditing(sub.id, 'kana') ? 'open' : 'kn'"
                      v-bind="valueEntrance(sub.id, 'kana', itemLabel(account, sub), false)"
                      @click="startEdit(sub.id, 'kana', sub.kana)"
                      @keydown.enter.self="startEdit(sub.id, 'kana', sub.kana)"
                      @keydown.space.self.prevent="startEdit(sub.id, 'kana', sub.kana)"
                    >
                      <InlineEditInput v-if="isEditing(sub.id, 'kana')" v-kana-input v-bind="editorBinding(sub.id, 'kana', `${itemLabel(account, sub)}のKANA`)" />
                      <span v-else :id="valueId(sub.id, 'kana')">{{ sub.kana }}</span>
                    </div>
                    <div></div>
                    <div v-if="isIncomeStatement"></div>
                    <div
                      v-else
                      :ref="(element) => setEntrance(sub.id, 'opening', element)"
                      class="n"
                      :class="{ open: isEditing(sub.id, 'opening') }"
                      v-bind="valueEntrance(sub.id, 'opening', itemLabel(account, sub), false)"
                      @click="startEdit(sub.id, 'opening', String(sub.opening))"
                      @keydown.enter.self="startEdit(sub.id, 'opening', String(sub.opening))"
                      @keydown.space.self.prevent="startEdit(sub.id, 'opening', String(sub.opening))"
                    >
                      <InlineEditInput v-if="isEditing(sub.id, 'opening')" v-number-input v-bind="editorBinding(sub.id, 'opening', `${itemLabel(account, sub)}の開始残高`)" />
                      <span v-else :id="valueId(sub.id, 'opening')">{{ formatAmount(sub.opening) }}</span>
                    </div>
                    <template v-if="!isLedgerLocked && deleteState(account, sub) !== null">
                      <div v-if="deleteState(account, sub)?.isUsed !== true" class="del">
                        <button type="button" class="b small" :aria-label="deleteState(account, sub)?.label" @click="deleteItem(sub)">削除</button>
                      </div>
                      <div v-else class="del m in-use" role="img" :aria-label="deleteState(account, sub)?.label">使用中</div>
                    </template>
                    <div v-for="alert in editAlerts(sub.id)" :key="alert.field" role="alert" class="alert error-text" :style="{ gridColumn: `${FIELD_COLUMNS[alert.field]} / -1` }">
                      {{ alert.message }}
                    </div>
                  </div>
                  </template>
                  <div v-if="subAccountDropGap === account.subAccounts.length" class="drop-line"></div>
                  <!-- 勘定科目の開始残高のうち、補助科目に分けていない額。差があるときだけ出す。見るだけの行（変えられず、削除もできない） -->
                  <div v-if="openingWithoutSubAccount(account) !== 0" class="r sub" :class="{ mismatch: hasSubAccountExcess(account) }">
                    <div></div>
                    <div></div>
                    <div class="sn"><span class="cn" aria-hidden="true"></span>{{ NO_SUB_ACCOUNT_NAME }}</div>
                    <div></div>
                    <div></div>
                    <div class="n" :class="{ 'mismatch-amount': hasSubAccountExcess(account) }">{{ formatAmount(openingWithoutSubAccount(account)) }}</div>
                  </div>
                  <!-- 補助科目の追加の行。確定済みの年度と、補助科目を付けられない勘定科目（元入金）には出さない -->
                  <div
                    v-if="!isLedgerLocked && canHaveSubAccounts(account)"
                    :ref="setNewSubAccountRow"
                    class="r sub"
                    @keydown="onNewSubAccountKeydown"
                    @focusout="onNewSubAccountFocusout"
                  >
                    <div></div>
                    <div></div>
                    <div class="sn open">
                      <span class="cn" aria-hidden="true"></span>
                      <input
                        v-model="newSubAccount.name"
                        data-field="name"
                        class="list-field wide"
                        :class="{ 'has-error': hasFieldAlert(newSubAccount.alerts, 'name') }"
                        :aria-label="`${account.name}の新しい補助科目の名前`"
                        :aria-invalid="hasFieldAlert(newSubAccount.alerts, 'name') ? 'true' : undefined"
                        placeholder="補助科目を追加"
                        autocomplete="off"
                        @input="setNewSubAccountAlert('name', null)"
                      />
                    </div>
                    <div class="open">
                      <input
                        v-model="newSubAccount.kana"
                        data-field="kana"
                        v-kana-input
                        class="list-field wide"
                        :class="{ 'has-error': hasFieldAlert(newSubAccount.alerts, 'kana') }"
                        :aria-label="`${account.name}の新しい補助科目のKANA`"
                        :aria-invalid="hasFieldAlert(newSubAccount.alerts, 'kana') ? 'true' : undefined"
                        placeholder="KANA"
                        autocomplete="off"
                        @input="setNewSubAccountAlert('kana', null)"
                      />
                    </div>
                    <div></div>
                    <div class="open">
                      <input
                        v-if="hasOpeningInput"
                        v-model="newSubAccount.opening"
                        data-field="opening"
                        v-number-input
                        class="list-field wide amount predicted-value"
                        :class="{ 'has-error': hasFieldAlert(newSubAccount.alerts, 'opening') }"
                        :aria-label="`${account.name}の新しい補助科目の開始残高`"
                        :aria-invalid="hasFieldAlert(newSubAccount.alerts, 'opening') ? 'true' : undefined"
                        placeholder="0"
                        autocomplete="off"
                        inputmode="numeric"
                        @input="setNewSubAccountAlert('opening', null)"
                      />
                    </div>
                    <div v-for="alert in newSubAccount.alerts" :key="alert.field" role="alert" class="alert error-text" :style="{ gridColumn: `${FIELD_COLUMNS[alert.field]} / -1` }">
                      {{ alert.message }}
                    </div>
                  </div>
                  <!-- 次の補助科目の空の行。名前が入ったら出る。欄へ移ると、上の行が足されて、この行が追加の行になる -->
                  <div v-if="!isLedgerLocked && canHaveSubAccounts(account) && hasNextSubAccountRow" :ref="setNextSubAccountRow" class="r sub">
                    <div></div>
                    <div></div>
                    <div class="sn open">
                      <span class="cn" aria-hidden="true"></span>
                      <input class="list-field wide" :aria-label="`${account.name}の次の補助科目の名前`" placeholder="補助科目を追加" autocomplete="off" @focus="enterNextSubAccount('name')" />
                    </div>
                    <div class="open">
                      <input class="list-field wide" :aria-label="`${account.name}の次の補助科目のKANA`" placeholder="KANA" autocomplete="off" @focus="enterNextSubAccount('kana')" />
                    </div>
                    <div></div>
                    <div class="open">
                      <input
                        v-if="hasOpeningInput"
                        class="list-field wide amount predicted-value"
                        :aria-label="`${account.name}の次の補助科目の開始残高`"
                        placeholder="0"
                        autocomplete="off"
                        @focus="enterNextSubAccount('opening')"
                      />
                    </div>
                  </div>
                </div>
              </template>
              <div v-if="accountDropGap === accounts.length" class="drop-line"></div>
              <!-- 勘定科目の追加の行。確定済みの年度と、勘定科目を足せない区分（純資産の部・その他）には出さない。見た目と動きは、補助科目の追加の行と同じ -->
              <div v-if="!isLedgerLocked && category.canAddAccount" ref="newAccountRow" class="r" @keydown="onNewAccountKeydown" @focusout="onNewAccountFocusout">
                <div></div>
                <div></div>
                <div class="nm open">
                  <span class="tr"></span>
                  <input
                    :value="newAccount.name"
                    data-field="name"
                    class="list-field wide"
                    :class="{ 'has-error': hasFieldAlert(newAccountAlerts, 'name') }"
                    :aria-label="`${newAccountLabelPrefix}新しい勘定科目の名前`"
                    :aria-invalid="hasFieldAlert(newAccountAlerts, 'name') ? 'true' : undefined"
                    placeholder="勘定科目を追加"
                    autocomplete="off"
                    @input="onNewAccountInput('name', $event)"
                  />
                </div>
                <div class="open">
                  <input
                    :value="newAccount.kana"
                    data-field="kana"
                    v-kana-input
                    class="list-field wide"
                    :class="{ 'has-error': hasFieldAlert(newAccountAlerts, 'kana') }"
                    :aria-label="`${newAccountLabelPrefix}新しい勘定科目のKANA`"
                    :aria-invalid="hasFieldAlert(newAccountAlerts, 'kana') ? 'true' : undefined"
                    placeholder="KANA"
                    autocomplete="off"
                    @input="onNewAccountInput('kana', $event)"
                  />
                </div>
                <div></div>
                <div v-if="isIncomeStatement" class="form-line">
                  <select
                    :value="newAccount.formLine"
                    data-field="formLine"
                    class="list-field row-select"
                    :aria-label="`${newAccountLabelPrefix}新しい勘定科目の確定申告の欄`"
                    @change="onNewAccountFormLineChange"
                  >
                    <option v-for="key in formLineChoices(selectedCategory, null)" :key="key" :value="key">{{ formLineName(key, year.filing) }}</option>
                  </select>
                </div>
                <div v-else class="open">
                  <input
                    v-if="hasOpeningInput"
                    :value="newAccount.opening"
                    data-field="opening"
                    v-number-input
                    class="list-field wide amount predicted-value"
                    :class="{ 'has-error': hasFieldAlert(newAccountAlerts, 'opening') }"
                    :aria-label="`${newAccountLabelPrefix}新しい勘定科目の開始残高`"
                    :aria-invalid="hasFieldAlert(newAccountAlerts, 'opening') ? 'true' : undefined"
                    placeholder="0"
                    autocomplete="off"
                    inputmode="numeric"
                    @input="onNewAccountInput('opening', $event)"
                  />
                </div>
                <div v-for="alert in newAccountAlerts" :key="alert.field" role="alert" class="alert error-text" :style="{ gridColumn: `${FIELD_COLUMNS[alert.field]} / -1` }">
                  {{ alert.message }}
                </div>
              </div>
              <!-- 次の勘定科目の空の行。名前が入ったら出る。欄へ移ると、上の行が足されて、この行が追加の行になる -->
              <div v-if="!isLedgerLocked && category.canAddAccount && hasNextAccountRow" ref="nextAccountRow" class="r">
                <div></div>
                <div></div>
                <div class="nm open">
                  <span class="tr"></span>
                  <input class="list-field wide" :aria-label="`${newAccountLabelPrefix}次の勘定科目の名前`" placeholder="勘定科目を追加" autocomplete="off" @focus="enterNextAccount('name')" />
                </div>
                <div class="open">
                  <input class="list-field wide" :aria-label="`${newAccountLabelPrefix}次の勘定科目のKANA`" placeholder="KANA" autocomplete="off" @focus="enterNextAccount('kana')" />
                </div>
                <div></div>
                <div v-if="isIncomeStatement" class="form-line">
                  <select
                    :value="defaultFormLine(selectedCategory)"
                    class="list-field row-select"
                    :aria-label="`${newAccountLabelPrefix}次の勘定科目の確定申告の欄`"
                    @focus="enterNextAccount('formLine')"
                  >
                    <option v-for="key in formLineChoices(selectedCategory, null)" :key="key" :value="key">{{ formLineName(key, year.filing) }}</option>
                  </select>
                </div>
                <div v-else class="open">
                  <input
                    v-if="hasOpeningInput"
                    class="list-field wide amount predicted-value"
                    :aria-label="`${newAccountLabelPrefix}次の勘定科目の開始残高`"
                    placeholder="0"
                    autocomplete="off"
                    @focus="enterNextAccount('opening')"
                  />
                </div>
              </div>
            </div>
          </template>
        </StickyTable>
        <div class="totals">
          <b>開始残高の合計</b>
          <span>借方 <span class="figure">{{ formatAmount(openingBalance.debit) }}</span></span>
          <span>貸方 <span class="figure">{{ formatAmount(openingBalance.credit) }}</span></span>
          <span v-if="openingBalance.isBalanced" class="balanced">✓ 貸借が合っています</span>
          <template v-else>
            <span class="difference">差額 <span class="figure">{{ formatAmount(openingBalance.difference) }}</span></span>
            <span class="unbalanced">貸借が合っていません</span>
          </template>
        </div>
        <p v-if="isOpeningFollowed" class="m follow-note">開始残高は、前の年（{{ year.year - 1 }}年）の終了残高に合わせています。</p>
      </div>
    </div>
    <!-- 開始残高の入口の説明（aria-describedby）が指す文。画面には出さない -->
    <span v-if="!isLedgerLocked" :id="subAccountTotalNoteId" hidden>{{ SUB_ACCOUNT_TOTAL_NOTE }}</span>
    <ConfirmDialog v-if="pendingChange !== null" action="change" :title="pendingChange.title" :body="pendingChange.body" @confirm="confirmChange" @cancel="cancelChange" />
    <ConfirmDialog
      v-if="pendingDelete !== null"
      action="delete"
      :title="`「${pendingDelete.name}」を削除しますか？`"
      :body="pendingDelete.isRecorded ? undefined : UNDOABLE_DELETE_BODY"
      @confirm="confirmDelete"
      @cancel="cancelDelete"
    />
    <!-- 窓は、中身の幅（.mw）の外に置く（表の外の要素を表の幅にそろえる決まりが、窓に掛からないようにする） -->
    <Teleport to="body">
      <SubAccountPlacementDialog
        v-if="pendingPlacement !== null"
        :account-name="pendingPlacement.accountName"
        :question="pendingPlacement.question"
        :choices="addingPlacementChoices(pendingPlacement.operation.name)"
        @choose="choosePlacement"
        @cancel="cancelPlacement"
      />
    </Teleport>
  </div>
</template>

<style scoped>
/* 表が決める .mw の幅ではなく、左右それぞれの中身の幅で区分の選び方を切り替える。 */
:global(main:has(> .accounts-page)) {
  container: accounts / inline-size;
}
.title {
  margin: 0 0 10px;
  font-size: 20px;
  font-weight: 700;
}
.layout {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 12px;
}
.detail {
  flex: 1 1 560px;
  min-width: 0;
  /* 見本の幅（760px）に、削除の列の幅を足した幅 */
  max-width: 828px;
}
.category {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 12px;
  margin-bottom: 6px;
}
.note {
  font-size: 12px;
}
/* 販売費及び一般管理費の説明文は、区分の名前の横に折り返さずに並べる（docs/design/Kamoku.dc.html、Issue 旧#36） */
.category.beside {
  flex-wrap: nowrap;
}
.category.beside > b {
  flex: none;
}
.category.beside > .note {
  flex: 1 1 0;
  min-width: 0;
}
/* 列の幅（見本の .c と、確定申告の欄のある表）。最後の68pxは削除の列。
   見本の列の幅を変えないよう、表の幅を削除の列の分だけ広げる（足りない幅は、表の中の横スクロールに任せる） */
.balance {
  min-width: 688px;
}
.balance > .r,
.balance > .sub-account-group > .r {
  grid-template-columns: 48px 56px minmax(180px, 256px) minmax(100px, 130px) 84px 120px 68px;
}
.income {
  min-width: 728px;
}
.income > .r,
.income > .sub-account-group > .r {
  grid-template-columns: 48px 56px minmax(150px, 222px) minmax(148px, 154px) 76px minmax(170px, 204px) 68px;
}
.center {
  text-align: center;
}
.r > div.name-head {
  padding-left: 30px;
}
.kn {
  font-family: ui-monospace, Menlo, monospace;
}
/* 選んだ勘定科目の行と、その補助科目の行 */
.sel {
  background: var(--purple-pale);
  font-weight: 700;
  box-shadow: inset 3px 0 0 var(--purple-text);
}
.sub {
  background: var(--purple-palest);
  box-shadow: inset 3px 0 0 var(--purple-mid);
  min-height: 30px;
}
.r.sub > div {
  padding-top: 4px;
  padding-bottom: 4px;
}
.r > div.nm {
  display: flex;
  align-items: center;
  gap: 6px;
}
.r > div.cb {
  position: relative;
  overflow: visible;
  text-align: center;
}
.cb > .grip {
  position: absolute;
  inset-inline-start: 0;
  top: 50%;
  transform: translateY(-50%);
}
.rows .drop-line {
  position: relative;
  z-index: 1;
  margin-bottom: -2px;
  pointer-events: none;
}
.cb input {
  margin: 0;
  vertical-align: middle;
}
.tr {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  flex: none;
  color: var(--purple-text);
}
/* 見本の行の印は、ボタンの文字の右の印と違い、左の余白を持たない */
.tr :deep(.dropdown-mark) {
  margin-left: 0;
}
.r > div.sn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding-left: 34px;
}
/* 補助科目の行の頭の、かぎ形の印 */
.cn {
  flex: none;
  width: 7px;
  height: 7px;
  margin: -6px 1px 0 2px;
  border-left: 1.5px solid var(--purple-mid);
  border-bottom: 1.5px solid var(--purple-mid);
  border-bottom-left-radius: 2px;
}
/* 入力欄の入るセルは、フォーカスの枠が切れないようにする。
   欄（base.css の .list-field。文字の高さ＋10px）を入れても行の高さが変わらないよう、上下の余白を、ほかのセル（6px。補助科目の行は 4px）より 1px ずつ狭くする */
.r > div.open {
  overflow: visible;
  padding-top: 5px;
  padding-bottom: 5px;
}
.r.sub > div.open {
  padding-top: 3px;
  padding-bottom: 3px;
}
/* 確定申告の欄の選択を入れたセル。欄を入れても、行の高さ（34px）を超えない余白にする */
.r > div.form-line {
  padding: 2px 8px;
}
.row-select {
  width: 100%;
}
.wide {
  width: 100%;
}
.amount {
  text-align: right;
}
/* 削除のボタンの欄（docs/design/Nendo.dc.html のバックアップの行の、小さいボタン）。
   上下の余白を持たないので、補助科目の行（30px）の高さを変えない */
.r > div.del {
  overflow: visible;
  padding-top: 0;
  padding-bottom: 0;
  text-align: right;
}
.small {
  min-height: 28px;
}
/* 「削除」と「使用中」は、選んで太字になっている行でも太字にしない（docs/design/Kamoku.dc.html、Issue 旧#37） */
.del .b {
  font-weight: 400;
}
/* 削除できない行の「使用中」。小さめの灰色（.m）の文字で、列の中央に置く */
.r > div.del.in-use {
  font-size: 12px;
  font-weight: 400;
  text-align: center;
}
/* 補助科目の合計が勘定科目の開始残高を超えた行（docs/design/Kamoku.dc.html の例1）。
   .sel と .sub より後に置き、背景を赤にする（.sel の太字と左の線は残す） */
.r.mismatch {
  background: var(--red-pale);
}
/* 勘定科目の行の下の線は、すぐ下の理由の文が受け持つ */
.r.mismatch:not(.sub) {
  border-bottom: 0;
}
.mismatch-amount {
  color: var(--red-text);
  font-weight: 700;
}
/* 勘定科目の行のすぐ下の理由。左の余白は「表示」48px＋「貸借」56px＋名前の字下げ30px */
.mismatch-reason {
  padding: 0 8px 8px 134px;
  background: var(--red-pale);
  color: var(--red-text);
  font-weight: 500;
  border-bottom: 1px solid var(--gray-row-line);
  white-space: normal;
}
/* 選んだ勘定科目の理由は、行の続きとして同じ左の線を持つ */
.mismatch-reason.selected {
  box-shadow: inset 3px 0 0 var(--purple-text);
}
/* 断った理由。欄のすぐ下の段に、その欄の列から右へ出す（docs/design/InputStates.dc.html の 5） */
.r > div.alert {
  padding: 0 8px 6px;
  white-space: normal;
}
.totals {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 18px;
  box-sizing: border-box;
  margin-top: 8px;
  padding: 8px 12px;
  background: var(--gray-surface);
  border: 1px solid var(--gray-divider);
  border-radius: 10px;
}
.figure {
  font-variant-numeric: tabular-nums;
}
.balanced {
  background: var(--teal-pale);
  color: var(--teal-text);
  border-radius: 6px;
  padding: 2px 9px;
  font-weight: 500;
}
/* 開始残高を前の年に合わせている間の説明（薄い小さな文字） */
.follow-note {
  margin: 4px 0 0;
  font-size: 12px;
}
/* 貸借が合っていないときの差額（札の外に、赤の太字で出す。docs/design/Kamoku.dc.html の例2） */
.difference {
  color: var(--red-text);
  font-weight: 700;
}
/* 貸借が合っていないときの赤い札。大きさは .balanced と同じ */
.unbalanced {
  background: var(--red-pale);
  color: var(--red-text);
  border-radius: 6px;
  padding: 2px 9px;
  font-weight: 500;
}
</style>
