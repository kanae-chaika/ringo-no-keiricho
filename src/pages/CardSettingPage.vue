<script setup lang="ts">
// カードの設定（要件定義.md 5.3、保存形式.md 3.4、docs/design/CardSetting.dc.html）。
// 左にカードの一覧、右に選んだカード（か、新しく足すカード）の設定の欄を出す。
// 打ちかけの値（draft）は画面が持ち、「保存」を押すまでファイルに書かない。保存・削除は store の changeCards に任せる
// （未払金の補助科目を作る・名前を合わせる・引き落とし日を計算し直す・仕訳を作り直すのは core）。
// 新しく足すカードは、保存するまで一覧に出さない。保存していない変更は、画面を離れると捨てる
// （足している途中だったことは覚えていて、戻ると足す欄を初めの値で出す）。
// 確定済みの年度は見るだけ（欄とボタンを押せなくする。store の側でも断る）。
// 閲覧のみで開いた帳簿（ほかのパソコンで開いている帳簿）も、確定済みの年度と同じく見るだけにする。
import { usePaneKeydown } from '../components/paneKeys'
import { computed, onBeforeUnmount, onMounted, shallowRef, useId, watch } from 'vue'
import {
  CLOSING_DAY_OPTIONS,
  NO_SUB_ACCOUNT_NAME,
  cardExampleUseDate,
  cardScheduleRejection,
  cashbookTabKey,
  closingDayText,
  findRoleAccount,
  initialPayFromTab,
  isBookCard,
  isCardUsed,
  listCashbookTabCandidates,
  nameRejection,
  parsePayDayInput,
  payDateOf,
  payFromAccountNames,
  payMonthText,
} from '@core/ledger'
import type { CardEditRejection, CardOperation, CardValues, CashbookTab } from '@core/ledger'
import type { BookCard, Card, HolidayRule, PayMonthOffset } from '@core/model'
import StepMark from '../components/StepMark.vue'
import { accountAlertOf } from '../components/accountAlerts'
import { cashbookTabName, formatMonthSlashDay, formatMonthSlashDayWeekday } from '../components/format'
import { isComposingKey, keyLabel, undoRedoKey } from '../components/keyboard'
import { vNumberInput } from '../components/numberInput'
import { useTypingField } from '../components/typingField'
import { useAppContext } from '../stores/appContext'

const { store, session } = useAppContext()

// command + 数字で選べるのは9番目まで
const SHORTCUT_CARD_COUNT = 9
// 支払いの月の選択肢の並び（docs/design/CardSetting.dc.html）
const PAY_MONTH_OPTIONS: readonly PayMonthOffset[] = [1, 2, 0]
const HOLIDAY_RULES: readonly { value: HolidayRule; name: string }[] = [
  { value: 'next', name: '次の平日' },
  { value: 'prev', name: '前の平日' },
]

const INVALID_PAY_DAY_MESSAGE = '支払日は1から31の数字で入れてください'
const PAY_DAY_NOT_AFTER_CLOSING_MESSAGE = '当月の支払日は、締め日より後の日にしてください'
const PAY_FROM_TYPE_FIXED_MESSAGE = '利用を入れたカードは、帳簿にある口座と帳簿にない口座を切り替えられません'
const USED_CARD_MESSAGE = '仕訳で使っているカードは削除できません。'
// 同じ年度のほかのファイルを読めず、使っているカードか確かめられないときの文
const PAY_FROM_TYPE_UNCONFIRMED_MESSAGE = '同じ年度のほかのファイル（元の年度・修正版）を読めないので、帳簿にある口座と帳簿にない口座を切り替えられません'
const CARD_USE_UNCONFIRMED_MESSAGE = '同じ年度のほかのファイル（元の年度・修正版）を読めないので、カードを削除できません。'
const DUPLICATE_CARD_NAME_MESSAGE = '同じ名前のカードがあります'
// 保存で、引き落とし日が年度より前になる・引き落としの合計が上限を超えるときの文
const PAY_DATE_BEFORE_YEAR_MESSAGE = '引き落とし日が年度より前になる利用があるので、保存できません'
const OVER_LIMIT_MESSAGE = '引き落としの合計が上限を超えるので、保存できません'

const ids = { name: useId(), nameReason: useId(), payFrom: useId(), closing: useId(), pay: useId(), payReason: useId() }
const radioName = useId()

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
const cards = computed(() => office.value.cards)

// 口座の候補は、出納帳のタブと同じ（order の回答11）
const accountOptions = computed(() => listCashbookTabCandidates(year.value))

// 設定の欄の値。支払日の日は、打った文字のまま持つ
type CardForm = {
  name: string
  payFromType: 'book' | 'private'
  // 口座（cashbookTabKey）。口座が1つも無ければ null
  accountKey: string | null
  closingDay: number
  payMonthOffset: PayMonthOffset
  payDayInput: string
  holidayRule: HolidayRule
}

// 見本の締め日・支払日（月末締め・翌月27日払い・次の平日。docs/design/CardSetting.dc.html の値）
const SAMPLE_SCHEDULE = { closingDay: 31, payMonthOffset: 1, payDay: 27, holidayRule: 'next' } as const satisfies Pick<BookCard, 'closingDay' | 'payMonthOffset' | 'payDay' | 'holidayRule'>

// カードを足すときの初めの値（docs/design/CardSetting.dc.html の値。名前は空。order の回答11）。
// 口座は「普通預金」（補助科目があれば、いちばん上の補助科目）。帳簿に口座が1つも無いときは、「帳簿にない口座」を初めの値にする
function initialForm(): CardForm {
  const account = initialPayFromTab(year.value)
  return {
    name: '',
    payFromType: account === null ? 'private' : 'book',
    accountKey: account === null ? null : cashbookTabKey(account),
    closingDay: SAMPLE_SCHEDULE.closingDay,
    payMonthOffset: SAMPLE_SCHEDULE.payMonthOffset,
    payDayInput: String(SAMPLE_SCHEDULE.payDay),
    holidayRule: SAMPLE_SCHEDULE.holidayRule,
  }
}

function formOf(card: Card): CardForm {
  if (!isBookCard(card)) return { ...initialForm(), name: card.name, payFromType: 'private' }
  return {
    name: card.name,
    payFromType: 'book',
    accountKey: cashbookTabKey({ accountId: card.payFrom.accountId, subAccountId: card.payFrom.subAccountId }),
    closingDay: card.closingDay,
    payMonthOffset: card.payMonthOffset,
    payDayInput: String(card.payDay),
    holidayRule: card.holidayRule,
  }
}

const request = session.takeCardSettingRequest()
// selectedId は選んでいるカード。新しいカードを足している間も、「取り消し」で戻る先として持つ。
// isAddingRequested は新しいカードを足す欄を開いているか。カードが1件も無いときは、いつも足す欄を出す。
// どちらも、ほかのタブから戻ったときに続きを出せるよう session が持つ
const { cardId: selectedId, isAdding: isAddingRequested } = session.pageState.cardSetting
if (request) {
  selectedId.value = request.cardId
  isAddingRequested.value = request.isAdding
} else if (isLedgerLocked.value) {
  // 帳簿を変えられない間は、足す操作も「取り消し」もできないので、戻ったときに足す欄を残さない
  isAddingRequested.value = false
}
watch(cards, (choices) => {
  if (selectedId.value !== null && !choices.some((card) => card.id === selectedId.value)) selectedId.value = null
}, { immediate: true })
const selectedCard = computed(() => cards.value.find((card) => card.id === selectedId.value) ?? cards.value[0] ?? null)
const isAdding = computed(() => isAddingRequested.value || selectedCard.value === null)
// 設定を出しているカード。新しいカードを足しているときは null
const editedCard = computed(() => (isAdding.value ? null : selectedCard.value))

// 打ちかけの値。null なら、もとの値（base）を出す
const draft = shallowRef<CardForm | null>(null)
const base = computed(() => (editedCard.value === null ? initialForm() : formOf(editedCard.value)))
const form = computed(() => draft.value ?? base.value)
const hasChanges = computed(() => draft.value !== null && (Object.keys(base.value) as (keyof CardForm)[]).some((key) => draft.value?.[key] !== base.value[key]))

// 保存を断られた理由（欄を変えるか、カードを選び直すと消す）
const rejection = shallowRef<{ reason: CardEditRejection | 'siblingsUnreadable'; name: string } | null>(null)

function update(patch: Partial<CardForm>): void {
  draft.value = { ...form.value, ...patch }
  rejection.value = null
}

function onNameInput(event: Event): void {
  typing.startTyping('name')
  update({ name: (event.target as HTMLInputElement).value })
}

function onPayDayInput(event: Event): void {
  typing.startTyping('payDay')
  update({ payDayInput: (event.target as HTMLInputElement).value })
}

// 打ちかけの値を捨てる。新しいカードを足していたら、足すのをやめる
function discardDraft(): void {
  draft.value = null
  rejection.value = null
  isAddingRequested.value = false
  typing.stopTyping()
  typing.resetSubmit()
}

function selectCard(cardId: string): void {
  discardDraft()
  selectedId.value = cardId
}

function startAdding(): void {
  discardDraft()
  isAddingRequested.value = true
}

// 同じ年度のほかのファイル（元の年度・修正版）で使っているカード。カードの設定は、これらのファイルで共通
const { siblingCardIds } = store

// 仕訳で使っているカードか（削除できず、口座の種類を切り替えられない）
const isUsed = computed(() => {
  const card = editedCard.value
  if (card === null) return false
  return isCardUsed(year.value, card.id) || (typeof siblingCardIds.value !== 'string' && siblingCardIds.value.has(card.id))
})
// 使っていないと確かめられたカードのほかは、削除と口座の種類の切り替えを止める（ほかのファイルを読んでいる間と、読めないときを含む）
const isProtected = computed(() => editedCard.value !== null && (isUsed.value || typeof siblingCardIds.value === 'string'))
// ほかのファイルを読めないために止めているか（開いている年度で使っているカードは、使っている理由を出す）
const isUseUnconfirmed = computed(() => editedCard.value !== null && !isUsed.value && siblingCardIds.value === 'unreadable')
// 選べない側の口座の種類
function isPayFromTypeFixed(type: CardForm['payFromType']): boolean {
  return isProtected.value && base.value.payFromType !== type
}

const isPrivate = computed(() => form.value.payFromType === 'private')

// 口座の選択肢。今のカードの口座が候補に無いとき（表示しない設定にした口座、確定済みの年度に無い口座）は、その口座も後ろに出す
// （勘定科目の並びと、勘定科目を変えたときに選ぶ「いちばん上」を、候補のとおりにするため）
const shownAccountOptions = computed<CashbookTab[]>(() => {
  const card = editedCard.value
  if (card === null || !isBookCard(card)) return accountOptions.value
  const key = cashbookTabKey({ accountId: card.payFrom.accountId, subAccountId: card.payFrom.subAccountId })
  if (accountOptions.value.some((tab) => cashbookTabKey(tab) === key)) return accountOptions.value
  const { accountId, subAccountId } = card.payFrom
  const current: CashbookTab = { accountId, subAccountId, ...payFromAccountNames(year.value, office.value, card.payFrom) }
  return [...accountOptions.value, current]
})

const selectedAccount = computed(() => shownAccountOptions.value.find((tab) => cashbookTabKey(tab) === form.value.accountKey) ?? null)

// 勘定科目のプルダウンの選択肢（同じ勘定科目の口座を1つにまとめる）
const payFromAccounts = computed(() => shownAccountOptions.value.filter((tab, index, tabs) => tabs.findIndex((item) => item.accountId === tab.accountId) === index))
// 補助科目のプルダウンの選択肢。選んでいる勘定科目に補助科目が無ければ空（プルダウンを出さない）
const payFromSubAccounts = computed(() => {
  const tabs = shownAccountOptions.value.filter((tab) => tab.accountId === selectedAccount.value?.accountId)
  return tabs.some((tab) => tab.subAccountId !== null) ? tabs : []
})

// 勘定科目を変えたら、補助科目はいちばん上にする
function onPayFromAccountChange(event: Event): void {
  const accountId = (event.target as HTMLSelectElement).value
  const first = payFromAccounts.value.find((tab) => tab.accountId === accountId)
  if (first !== undefined) update({ accountKey: cashbookTabKey(first) })
}

// 支払日の日（1〜31の整数）。読めなければ null
const payDay = computed(() => parsePayDayInput(form.value.payDayInput))

// 支払日の欄を断る理由（帳簿にない口座のカードは、締め日・支払日を使わない）
const scheduleMessage = computed(() => {
  if (isPrivate.value) return null
  if (payDay.value === null) return INVALID_PAY_DAY_MESSAGE
  const reason = cardScheduleRejection({ closingDay: form.value.closingDay, payMonthOffset: form.value.payMonthOffset, payDay: payDay.value, holidayRule: form.value.holidayRule })
  if (reason === 'invalidPayDay') return INVALID_PAY_DAY_MESSAGE
  return reason === 'payDayNotAfterClosing' ? PAY_DAY_NOT_AFTER_CLOSING_MESSAGE : null
})

const isPayDayBlank = computed(() => !isPrivate.value && form.value.payDayInput.trim() === '')
const isNameBlank = computed(() => form.value.name.trim() === '')
// 名前の欄の下に出す、名前を断る理由
const NAME_REASONS: readonly CardEditRejection[] = ['emptyName', 'leadingFormulaSymbol', 'nameTooLong', 'duplicateSubAccountName', 'duplicateCardName']

// 名前がほかのカード・補助科目と重なるかを、保存せずに調べるための操作。帳簿にある口座を選べないときは null（調べない）。
// 締め日・支払日は、見本の値で調べる。名前の決まりは締め日・支払日を見ないので、打った支払日を断っている間も、保存のときと同じ理由になる
const nameCheckOperation = computed<CardOperation | null>(() => {
  const name = form.value.name.trim()
  const account = selectedAccount.value
  let checked: CardValues
  if (isPrivate.value) {
    checked = { name, payFrom: { type: 'private' } }
  } else {
    if (account === null || typeof account.subAccountId === 'symbol') return null
    checked = { name, payFrom: { type: 'book', accountId: account.accountId, subAccountId: account.subAccountId }, ...SAMPLE_SCHEDULE }
  }
  const card = editedCard.value
  return card === null ? { type: 'add', values: checked } : { type: 'update', id: card.id, values: checked }
})

// ほかのカード・補助科目との重なりで名前を断る理由（core の editCards が決める）。
// 見本の値で調べたために出る、名前のほかの理由（引き落とし日など）は、名前の理由にしない。
// store は、帳簿の2つのファイル（年度・事業所）を順に置き換える。置き換えの途中（片方だけが新しい時点）で調べないように、
// 算出値の中では調べず、通常の監視（置き換えが両方終わったあとに動く）で調べる
const duplicateNameReason = shallowRef<CardEditRejection | null>(null)
watch(
  [nameCheckOperation, store.office, store.year],
  ([operation]) => {
    const checked = operation === null ? null : store.checkCardChange(operation)
    duplicateNameReason.value = checked !== null && checked !== 'closedYear' && NAME_REASONS.includes(checked) ? checked : null
  },
  { immediate: true },
)

// 名前を断る理由。空・先頭の記号・長さと、上の重なり
const nameReason = computed<CardEditRejection | null>(() => {
  const basic = nameRejection(form.value.name.trim(), [])
  return basic !== null && basic !== 'duplicateName' ? basic : duplicateNameReason.value
})

// 名前と支払日の理由を出すとき（要件定義.md 3章）。「保存」は、間違い・足りない欄があっても押せる。
// 理由の文は、「保存」を押したときに出す。空でない名前・支払日を断るとき（間違い）は、欄を離れたときに赤い枠だけを出す
type CardField = 'name' | 'payDay'
const typing = useTypingField<CardField>(() => [...(nameReason.value === null ? [] : (['name'] as const)), ...(scheduleMessage.value === null ? [] : (['payDay'] as const))])
const isPayDayFrameShown = computed(() => typing.isFrameShown('payDay', isPayDayBlank.value))
const shownScheduleMessage = computed(() => (typing.isReasonShown('payDay') ? scheduleMessage.value : null))

// 保存する値。支払日を断っている間と、帳簿にある口座を選べないときは null
const values = computed<CardValues | null>(() => {
  const name = form.value.name.trim()
  if (isPrivate.value) return { name, payFrom: { type: 'private' } }
  const account = selectedAccount.value
  if (account === null || payDay.value === null || scheduleMessage.value !== null || typeof account.subAccountId === 'symbol') return null
  return {
    name,
    payFrom: { type: 'book', accountId: account.accountId, subAccountId: account.subAccountId },
    closingDay: form.value.closingDay,
    payMonthOffset: form.value.payMonthOffset,
    payDay: payDay.value,
    holidayRule: form.value.holidayRule,
  }
})

// 名前を断る理由の文（要件定義.md 5.8 の補助科目の文にそろえる）。名前の理由でなければ null
function nameMessageOf(reason: CardEditRejection | 'siblingsUnreadable', name: string): string | null {
  switch (reason) {
    case 'emptyName':
    case 'leadingFormulaSymbol':
    case 'nameTooLong':
      return accountAlertOf(reason, 'subAccount', name).message
    case 'duplicateSubAccountName':
      return accountAlertOf('duplicateName', 'subAccount', name).message
    case 'duplicateCardName':
      return DUPLICATE_CARD_NAME_MESSAGE
    default:
      return null
  }
}

// 保存のときに store が断った、名前の理由
const rejectedNameMessage = computed(() => (rejection.value === null ? null : nameMessageOf(rejection.value.reason, rejection.value.name)))

// 名前の欄の下に出す理由。store が断った理由のほか、「保存」を押したときに、名前を断る理由を出す
// （支払日も断っている間は store に渡さないので、ここで出す）
const nameMessage = computed(() => {
  if (rejectedNameMessage.value !== null) return rejectedNameMessage.value
  const reason = nameReason.value
  return reason !== null && typing.isReasonShown('name') ? nameMessageOf(reason, form.value.name.trim()) : null
})
const isNameFrameShown = computed(() => rejectedNameMessage.value !== null || typing.isFrameShown('name', isNameBlank.value))

// ボタンの上に出す、保存を断られた理由（名前と支払日の欄に出すもののほか）
const saveMessage = computed(() => {
  switch (rejection.value?.reason) {
    case 'payFromTypeFixed':
      return PAY_FROM_TYPE_FIXED_MESSAGE
    case 'siblingsUnreadable':
      return PAY_FROM_TYPE_UNCONFIRMED_MESSAGE
    case 'payDateBeforeYear':
      return PAY_DATE_BEFORE_YEAR_MESSAGE
    case 'overLimit':
      return OVER_LIMIT_MESSAGE
    default:
      return null
  }
})

// 「保存」を押せるか。支払日が間違い・空でも押せ、押したときに理由を出す。
// 確定した年度、何も変えていない保存済みのカード、帳簿にある口座を選べないとき（理由の文が無い）は、押せない
const canSave = computed(() => !isLedgerLocked.value && (values.value !== null || scheduleMessage.value !== null) && (isAdding.value || hasChanges.value))

// 画面を離れたか
let hasLeftPage = false

// ほかのファイルの使用状況は、画面を開いたあとにも変わるので、カードを消す・口座の種類を変える直前に読み直す。
// 読む間に帳簿・選んだカード・打ちかけの値が変わったら、押したときの内容ではないので 'changed' を返す。
// 画面を離れたときも、保存していない変更は捨てる決まり（要件定義.md 5.3）なので 'changed' を返す
async function confirmUnusedInSiblings(card: Card): Promise<'unused' | 'used' | 'unreadable' | 'changed'> {
  const opened = store.openedCount.value
  const input = draft.value
  const ids = await store.listCardIdsUsedInSiblings()
  if (hasLeftPage || store.openedCount.value !== opened || draft.value !== input || editedCard.value?.id !== card.id) return 'changed'
  if (ids === null) return 'unreadable'
  return ids.has(card.id) ? 'used' : 'unused'
}

async function save(): Promise<void> {
  typing.trySubmit()
  const next = values.value
  if (!canSave.value || next === null) return
  const card = editedCard.value
  // 開いている年度で使っているカードは、読まなくても、下の changeCards が断る
  if (card !== null && next.payFrom.type !== card.payFrom.type && !isCardUsed(year.value, card.id)) {
    const use = await confirmUnusedInSiblings(card)
    if (use === 'changed') return
    if (use !== 'unused') {
      rejection.value = { reason: use === 'used' ? 'payFromTypeFixed' : 'siblingsUnreadable', name: next.name }
      return
    }
  }
  const result = store.changeCards(card === null ? { type: 'add', values: next } : { type: 'update', id: card.id, values: next })
  if (!result.ok) {
    if (result.reason !== 'closedYear') rejection.value = { reason: result.reason, name: next.name }
    return
  }
  discardDraft()
  if (result.addedCardId !== null) selectedId.value = result.addedCardId
}

// カードの削除。確認の窓は出さない（訂正・削除の履歴に残らず、command + Z で戻せるため。order の回答19）
async function remove(): Promise<void> {
  const card = editedCard.value
  if (card === null || isProtected.value || isLedgerLocked.value) return
  // 断る理由は、読み直した結果から、ボタンの下に出る
  if ((await confirmUnusedInSiblings(card)) !== 'unused') return
  const result = store.changeCards({ type: 'delete', id: card.id })
  if (!result.ok) return
  discardDraft()
  selectedId.value = null
}

// 帳簿にある口座のカードの、仕訳の説明の文。支払日は使わない。帳簿にない口座のときと、口座を選べないときは null
const bookNote = computed(() => {
  if (isPrivate.value || selectedAccount.value === null) return null
  const unpaid = findRoleAccount(year.value, 'unpaid').name
  const name = form.value.name.trim()
  return `仕訳は、利用した日に「経費 ／ ${unpaid} / ${name}」、引き落としの日に「${unpaid} / ${name} ／ ${cashbookTabName(selectedAccount.value)}」です。`
})

// 「この設定だと」の例。支払日を断っている間は出さない（題名だけを残す）
const example = computed(() => {
  const next = values.value
  if (next === null) return null
  if (next.payFrom.type === 'private') {
    return { useDate: null, payDate: null, note: `仕訳は、利用した日に「経費 ／ ${findRoleAccount(year.value, 'ownerLoan').name}」の1本だけです。` }
  }
  if (!('closingDay' in next) || bookNote.value === null) return null
  const useDate = cardExampleUseDate(year.value, session.today())
  const schedule: Pick<BookCard, 'closingDay' | 'payMonthOffset' | 'payDay' | 'holidayRule'> = next
  return { useDate: formatMonthSlashDay(useDate), payDate: formatMonthSlashDayWeekday(payDateOf(schedule, useDate)), note: bookNote.value }
})

// 一覧の2行目（引き落とし口座か「個人の口座」）
function payFromTextOf(card: Card): string {
  if (!isBookCard(card)) return '個人の口座'
  return cashbookTabName(payFromAccountNames(year.value, office.value, card.payFrom))
}

const formLabel = computed(() => (editedCard.value === null ? '新しいカードの設定' : `${editedCard.value.name}の設定`))

// 打ちかけの値があるか、新しいカードを足していれば、取り消しはそれを捨てるだけ、やり直しは何もしない（事務手続の書類の画面と同じ扱い）
function undoOrRedo(isRedo: boolean): void {
  if (hasChanges.value || isAddingRequested.value) {
    if (!isRedo) discardDraft()
    return
  }
  rejection.value = null
  if (isRedo) store.redo()
  else store.undo()
}

// command + 数字（1〜9）でカードの切り替え、command + Z で取り消し、shift + command + Z でやり直し
const onKeydown = usePaneKeydown(handlePaneKey)
function handlePaneKey(event: KeyboardEvent): void {
  if (isComposingKey(event)) return
  const undoRedo = undoRedoKey(event)
  if (undoRedo !== null) {
    if (isLedgerLocked.value) return
    event.preventDefault()
    undoOrRedo(undoRedo === 'redo')
    return
  }
  if (!event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || !/^[1-9]$/.test(event.key)) return
  const card = cards.value[Number(event.key) - 1]
  if (card === undefined) return
  event.preventDefault()
  selectCard(card.id)
}

// 帳簿を開き直したとき・別の帳簿に切り替えたときは、前の帳簿の打ちかけの値を残さない
watch(
  store.openedCount,
  () => {
    discardDraft()
    void store.listCardIdsUsedInSiblings()
  },
  { flush: 'sync' },
)

// 取り消し・やり直しで選んでいるカードが消えると、先頭のカードに移る。消えたカードに打ちかけた値を、移った先のカードに保存しない。
// 新しいカードを足す欄の値は、どのカードのものでもないので残す
watch(
  () => selectedCard.value?.id,
  () => {
    if (!isAddingRequested.value) discardDraft()
  },
)

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  void store.listCardIdsUsedInSiblings()
})
onBeforeUnmount(() => {
  hasLeftPage = true
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <div class="mw">
    <div class="head">
      <button type="button" class="b back" aria-label="カードの画面へ戻る" @click="session.showCard(editedCard?.id ?? null)"><StepMark direction="back" /></button>
      <h1 class="title">カードの設定</h1>
    </div>

    <div class="layout">
      <nav aria-label="カードの一覧" class="card list">
        <button
          v-for="(card, index) in cards"
          :key="card.id"
          type="button"
          class="b item"
          :class="{ current: card.id === editedCard?.id }"
          :aria-current="card.id === editedCard?.id ? 'true' : undefined"
          @click="selectCard(card.id)"
        >
          <span v-if="index < SHORTCUT_CARD_COUNT" class="k">{{ keyLabel(`⌘${index + 1}`) }}</span>
          <span class="item-text">{{ card.name }}<br /><span class="item-account" :class="{ m: card.id !== editedCard?.id }">{{ payFromTextOf(card) }}</span></span>
        </button>
        <button type="button" class="b add" :disabled="isLedgerLocked" @click="startAdding">＋ カードを追加</button>
      </nav>

      <div class="side">
        <form class="card form" :aria-label="formLabel" @submit.prevent="save">
          <div class="fr">
            <label :for="ids.name">カードの名前</label>
            <div>
              <input
                :id="ids.name"
                class="fi name-input"
                :class="{ 'has-error': isNameFrameShown }"
                :value="form.name"
                :disabled="isLedgerLocked"
                autocomplete="off"
                :aria-invalid="isNameFrameShown ? 'true' : undefined"
                :aria-describedby="nameMessage === null ? undefined : ids.nameReason"
                @input="onNameInput"
                @blur="typing.leave"
              />
              <div v-if="nameMessage !== null" :id="ids.nameReason" role="alert" class="reason error-text">{{ nameMessage }}</div>
            </div>
          </div>

          <div class="fr">
            <div :id="ids.payFrom" class="lb">引き落とし口座</div>
            <div>
              <div role="radiogroup" :aria-labelledby="ids.payFrom">
                <label class="ro">
                  <input
                    type="radio"
                    :name="radioName"
                    :checked="!isPrivate"
                    :disabled="isLedgerLocked || isPayFromTypeFixed('book') || shownAccountOptions.length === 0"
                    @change="update({ payFromType: 'book' })"
                  />
                  <span>
                    帳簿にある口座（事業用）<br />
                    <span class="account-selects">
                      <select
                        class="fi account-select"
                        aria-label="引き落とし口座の勘定科目"
                        :value="selectedAccount?.accountId ?? ''"
                        :disabled="isLedgerLocked || isPrivate"
                        @change="onPayFromAccountChange"
                      >
                        <option v-for="tab in payFromAccounts" :key="tab.accountId" :value="tab.accountId">{{ tab.accountName }}</option>
                      </select>
                      <select
                        v-if="payFromSubAccounts.length > 0"
                        class="fi account-select"
                        aria-label="引き落とし口座の補助科目"
                        :value="form.accountKey ?? ''"
                        :disabled="isLedgerLocked || isPrivate"
                        @change="update({ accountKey: ($event.target as HTMLSelectElement).value })"
                      >
                        <option v-for="tab in payFromSubAccounts" :key="cashbookTabKey(tab)" :value="cashbookTabKey(tab)">{{ tab.subAccountName ?? NO_SUB_ACCOUNT_NAME }}</option>
                      </select>
                    </span>
                  </span>
                </label>
                <label class="ro">
                  <input type="radio" :name="radioName" :checked="isPrivate" :disabled="isLedgerLocked || isPayFromTypeFixed('private')" @change="update({ payFromType: 'private' })" />
                  <span>帳簿にない口座（個人の口座）</span>
                </label>
              </div>
              <div v-if="isUsed" class="hp">{{ PAY_FROM_TYPE_FIXED_MESSAGE }}。</div>
              <div v-else-if="isUseUnconfirmed" class="hp">{{ PAY_FROM_TYPE_UNCONFIRMED_MESSAGE }}。</div>
            </div>
          </div>

          <div class="fr">
            <label :for="ids.closing">締め日</label>
            <div>
              <select :id="ids.closing" class="fi" :value="form.closingDay" :disabled="isLedgerLocked || isPrivate" @change="update({ closingDay: Number(($event.target as HTMLSelectElement).value) })">
                <option v-for="day in CLOSING_DAY_OPTIONS" :key="day" :value="day">{{ closingDayText(day) }}</option>
              </select>
            </div>
          </div>

          <div class="fr">
            <div :id="ids.pay" class="lb">支払日</div>
            <div>
              <div class="pay" role="group" :aria-labelledby="ids.pay">
                <select
                  class="fi"
                  aria-label="支払いの月"
                  :value="form.payMonthOffset"
                  :disabled="isLedgerLocked || isPrivate"
                  @change="update({ payMonthOffset: Number(($event.target as HTMLSelectElement).value) as PayMonthOffset })"
                >
                  <option v-for="offset in PAY_MONTH_OPTIONS" :key="offset" :value="offset">{{ payMonthText(offset) }}</option>
                </select>
                <input
                  v-number-input
                  class="fi pay-day"
                  :class="{ 'has-error': isPayDayFrameShown }"
                  aria-label="支払いの日"
                  inputmode="numeric"
                  autocomplete="off"
                  :value="form.payDayInput"
                  :disabled="isLedgerLocked || isPrivate"
                  :aria-invalid="isPayDayFrameShown ? 'true' : undefined"
                  :aria-describedby="shownScheduleMessage === null ? undefined : ids.payReason"
                  @input="onPayDayInput"
                  @blur="typing.leave"
                />
                日
              </div>
              <!-- 支払日を断っていない間も、理由の1行分の高さを残す（下の「土日祝のとき」・例・ボタンを動かさない） -->
              <div class="pay-reason">
                <div v-if="shownScheduleMessage !== null" :id="ids.payReason" role="alert" class="error-text">{{ shownScheduleMessage }}</div>
              </div>
              <div class="ro holiday">
                <span>土日祝のとき</span>
                <select
                  class="fi holiday-select"
                  aria-label="土日祝のとき"
                  :value="form.holidayRule"
                  :disabled="isLedgerLocked || isPrivate"
                  @change="update({ holidayRule: ($event.target as HTMLSelectElement).value as HolidayRule })"
                >
                  <option v-for="rule in HOLIDAY_RULES" :key="rule.value" :value="rule.value">{{ rule.name }}</option>
                </select>
              </div>
            </div>
          </div>

          <div class="fr example">
            <div class="lb">この設定だと</div>
            <!-- 支払日を断っている間は、題名だけを残して中身を空にする（高さは残し、下のボタンを動かさない） -->
            <div class="example-body">
              <template v-if="example !== null">
                <div v-if="example.useDate !== null">{{ example.useDate }}に利用 → <b>{{ example.payDate }}</b>に引き落とし</div>
                <div class="hp">{{ example.note }}</div>
              </template>
            </div>
          </div>

          <div class="actions">
            <div v-if="saveMessage !== null" role="alert" class="save-reason error-text">{{ saveMessage }}</div>
            <div v-if="editedCard !== null" class="remove">
              <button type="button" class="b remove-button" :disabled="isLedgerLocked || isProtected" @click="remove">このカードを削除</button>
              <div v-if="isUsed" class="hp">{{ USED_CARD_MESSAGE }}</div>
              <div v-else-if="isUseUnconfirmed" class="hp">{{ CARD_USE_UNCONFIRMED_MESSAGE }}</div>
            </div>
            <div class="form-actions">
              <button type="button" class="b" :disabled="isLedgerLocked || (!hasChanges && !isAddingRequested)" @click="discardDraft">取り消し</button>
              <button type="submit" class="b primary" :disabled="!canSave">保存</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 値は docs/design/CardSetting.dc.html のもの */
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
}
.back {
  padding: 0 10px;
}
.title {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
}
.layout {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  align-items: flex-start;
}
.list {
  flex: 0 0 200px;
  padding: 8px;
  box-sizing: border-box;
}
.item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  text-align: left;
  border-color: transparent;
  padding: 6px 10px;
  min-height: 44px;
}
.item.current {
  background: var(--purple-pale);
  color: var(--purple-text);
  font-weight: 700;
}
.item-text {
  flex: 1 1 0;
  min-width: 0;
  overflow-wrap: anywhere;
}
.item-account {
  font-size: 11px;
  font-weight: 400;
}
.add {
  width: 100%;
  margin-top: 6px;
}
.side {
  flex: 1 1 480px;
  min-width: 0;
  max-width: 620px;
}
/* 枠の幅は、中身（口座の種類で変わる説明の文など）によらず同じにする。ウインドウが狭いときだけ縮める */
.form {
  box-sizing: border-box;
  width: 620px;
  max-width: 100%;
}
.fr {
  display: grid;
  grid-template-columns: 132px minmax(0, 1fr);
  gap: 6px 14px;
  align-items: start;
  padding: 11px 16px;
  border-bottom: 1px solid var(--gray-row-line);
}
.fr > label,
.fr > .lb {
  padding-top: 7px;
  font-weight: 500;
}
.name-input {
  width: 220px;
  max-width: 100%;
}
.ro {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 5px 0;
}
.ro input {
  margin-top: 3px;
}
/* 長い補助科目の名前でも、枠からはみ出さないように縮める */
.ro > span {
  min-width: 0;
}
.account-selects {
  display: flex;
  flex-wrap: wrap;
  gap: 0 8px;
}
.account-select {
  margin-top: 5px;
  max-width: 100%;
}
.pay {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.pay-day {
  width: 56px;
  text-align: right;
}
.holiday {
  padding-top: 8px;
}
.holiday-select {
  margin-top: -6px;
}
.reason {
  margin-top: 4px;
}
/* 理由の文は、枠の幅を決める計算に入れない（理由が出ても枠の幅を変えず、長い理由は折り返す。base.css の .mw の表の外の文と同じ決め方） */
.reason,
.pay-reason,
.save-reason {
  width: 0;
  min-width: 100%;
}
/* 支払日の理由の入れ物。理由の行と同じ上の間（4px）と1行分の高さを、いつも確保する */
.pay-reason {
  padding-top: 4px;
  min-height: 1.5em;
}
.example {
  background: var(--gray-totals);
}
/* 例の1行と説明文（2行まで）の高さを、中身が空のときも残す */
.example-body {
  padding-top: 7px;
  min-height: calc(1.5em + 12px * 1.5 * 2 + 4px);
}
.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 8px;
  padding: 12px 16px;
}
.remove-button:enabled {
  color: var(--red-text);
}
.form-actions {
  margin-left: auto;
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  align-items: center;
  gap: 8px;
}
/* ボタンの上の理由は、ボタンの行の上に1行を取り、ボタンの側（右）に寄せる */
.save-reason {
  text-align: right;
}
</style>
