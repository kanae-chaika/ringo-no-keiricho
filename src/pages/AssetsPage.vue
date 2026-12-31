<script setup lang="ts">
// 資産管理台帳（要件定義.md 5.7、保存形式.md 4.6、docs/design/Daicho.dc.html、docs/design/InputStates.dc.html の13・14、Issue 旧#58）。
// 減価償却する資産の表と、資産から自動で作った12月31日の仕訳（決算整理）の表を出す。
// 「＋ 減価償却する資産を追加」か、資産の名前の横の「修正」を押すと、ボタンの場所に入力欄が開く。
// 資産が無いときは、表とボタンの代わりに、追加の入力欄を初めから出す（見るだけのときは「資産はまだありません」の文だけ）。
// 打ちかけの値は、「追加」「保存」を押すまで帳簿に書かない。ほかの画面へ移っても pageState に残し、戻ったときに続きから入れられる。値の検査と金額の計算は core（assetValuesRejections・assetAmounts）、
// 保存・削除は store の changeAssets に任せる（減価償却の伝票を作り直すのは core）。
// 確定済みの年度は見るだけ（ボタンを押せなくする。store の側でも断る）。
// 閲覧のみで開いた帳簿（ほかのパソコンで開いている帳簿）も、確定済みの年度と同じく見るだけにする。
import { usePaneKeydown } from '../components/paneKeys'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import { ASSET_TYPE_USEFUL_LIVES, assetAmounts, assetValuesRejections, isAcquiredBeforeYear, isAssetAccount, rateOfUsefulLife, splitByBusinessPercent, suggestedOpeningBookValue } from '@core/closing'
import type { AssetEditRejection, AssetValues } from '@core/closing'
import { leadingFormulaSymbol, parseAllocationPercentInput, parseAmountInput, parseDateInputWithYear, parseSearchAmountInput } from '@core/input'
import type { AmountInputResult } from '@core/input'
import { MAX_AMOUNT, USEFUL_LIFE } from '@core/io'
import { isRecordedVoucherDeletion } from '@core/ledger'
import { ASSET_TYPES } from '@core/model'
import type { Asset, AssetType, VoucherEntry } from '@core/model'
import BookTable from '../components/BookTable.vue'
import type { BookColumn } from '../components/BookTable.vue'
import DateInput from '../components/DateInput.vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import { formatAmount, formatMonthSlashDay, formatYearSlashMonthDay } from '../components/format'
import { isComposingKey, undoRedoKey } from '../components/keyboard'
import { vNumberInput } from '../components/numberInput'
import { useSelectOnPress } from '../components/selectOnPress'
import { useTypingField } from '../components/typingField'
import { useAppContext } from '../stores/appContext'
import type { AssetEditor, AssetForm } from '../stores/pageState'

const { store, session } = useAppContext()

// 資産の表の列（見本の .c）
const COLUMNS: BookColumn[] = [
  { label: '資産の名前', width: 'minmax(120px,170px)', isNumber: false },
  { label: '', width: '60px', isNumber: false },
  { label: '取得日', width: '84px', isNumber: false },
  { label: '取得価額', width: '96px', isNumber: true },
  { label: '償却方法', width: '72px', isNumber: false },
  { label: '耐用年数', width: '56px', isNumber: true },
  { label: '償却率', width: '64px', isNumber: true },
  { label: '期首の帳簿価額', width: '96px', isNumber: true },
  { label: '今期の償却費', width: '96px', isNumber: true },
  { label: '事業割合', width: '64px', isNumber: true },
  { label: '経費に入る額', width: '96px', isNumber: true },
  { label: '期末の帳簿価額', width: '96px', isNumber: true },
]
// 減価償却の仕訳の表の列（見本の .j）
const VOUCHER_COLUMNS: BookColumn[] = [
  { label: '日付', width: '110px', isNumber: false },
  { label: '借方', width: 'minmax(104px,136px)', isNumber: false },
  { label: '金額', width: '96px', isNumber: true },
  { label: '貸方', width: 'minmax(104px,136px)', isNumber: false },
  { label: '金額', width: '96px', isNumber: true },
  { label: '摘要', width: 'minmax(140px,226px)', isNumber: false },
]

const METHOD_NAME = '定額法'
// 資産の種類の「一覧にないもの・中古」（保存するときは null）
const OTHER_TYPE = 'other'
// 資産の種類の名前（docs/design/InputStates.dc.html の13）。年数は core の表から出す
const ASSET_TYPE_NAMES: Readonly<Record<AssetType, string>> = {
  computer: 'パソコン',
  camera: 'カメラ',
  copier: 'コピー機',
  metalDesk: '事務机・事務いす 金属製',
  otherDesk: '事務机・事務いす 金属製以外',
  keiCar: '軽自動車',
  passengerCar: '普通の乗用車',
  bicycle: '自転車',
}
const ASSET_TYPE_OPTIONS: readonly { value: AssetType | typeof OTHER_TYPE; name: string }[] = [
  ...ASSET_TYPES.map((type) => ({ value: type, name: `${ASSET_TYPE_NAMES[type]}（${ASSET_TYPE_USEFUL_LIVES[type]}年）` })),
  { value: OTHER_TYPE, name: '一覧にないもの・中古（年数を入れる）' },
]

const ADD_FORM_LABEL = '減価償却する資産を追加'

// 「この内容だと」の、今期の償却費の後ろに出す月数の文（年度の中に取得した資産。months は、取得した月から12月までの月数）
function monthsTextOf(months: number): string {
  return months === 1 ? '（12月の1か月分）' : `（${13 - months}月から12月の${months}か月分）`
}
// 「この内容だと」の説明文
const PREVIEW_NOTES = {
  noVoucher: '今期の償却費が0円なので、仕訳は入りません。',
  add: '追加すると、12月31日の仕訳として帳簿に入ります。',
  update: '保存すると、12月31日の仕訳にも反映されます。',
} as const

// 「この内容だと」の高さを取るための、見えない文（下のボタンを動かさない）。
// 中身が空のときも入っているときも、同じ見えない文を同じ場所に重ねて置き、高さを「出うる文のうち、いちばん高いもの」で決める。
// 文が折り返す狭い幅でも、取得価額などを入れたり消したりしたときに高さが変わらない。
//   金額: 入れられる上限の金額（いちばん長い）
//   月数の文: 12とおりを全部重ねる（「10月から…」と「1月から…」では折り返す位置が違い、1つでは足りない幅がある）
//   説明文: 3つを全部重ねる
const SIZER_AMOUNT = formatAmount(MAX_AMOUNT)
const SIZER_MONTHS_TEXTS = Array.from({ length: 12 }, (_, index) => monthsTextOf(index + 1))
const SIZER_NOTES = Object.values(PREVIEW_NOTES)
const DELETE_TITLE = 'この資産を削除しますか？'

const year = computed(() => {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
})
// 帳簿を変えられない間か（確定済みの年度と、閲覧のみで開いた帳簿）
const isLedgerLocked = computed(() => !store.canEditLedger.value)
const assets = computed(() => year.value.assets)
const hasAssets = computed(() => assets.value.length > 0)

// 資産の表の行。経費に入る額は、減価償却の伝票と同じ分け方（core）で出す
const rows = computed(() => assets.value.map((asset) => ({ asset, expense: splitByBusinessPercent(asset.depreciation, asset.businessPercent).expense })))
const totals = computed(() => ({
  cost: rows.value.reduce((sum, row) => sum + row.asset.cost, 0),
  openingBookValue: rows.value.reduce((sum, row) => sum + row.asset.openingBookValue, 0),
  depreciation: rows.value.reduce((sum, row) => sum + row.asset.depreciation, 0),
  expense: rows.value.reduce((sum, row) => sum + row.expense, 0),
  closingBookValue: rows.value.reduce((sum, row) => sum + row.asset.closingBookValue, 0),
}))

// 前の年の期末と、この年度の期首がずれた資産の知らせ（比べるのは core。store が、読んだ前の年の資産を持つ）
const notices = computed(() =>
  store.openingBookValueNotices.value.map((gap) => ({
    assetId: gap.assetId,
    text: `「${gap.name}」の期首の帳簿価額が、前の年の期末（${formatAmount(gap.previousClosingBookValue)}）と違います。`,
  })),
)

function entryNameOf(entry: VoucherEntry): string {
  return entry.subAccountName === null ? entry.accountName : `${entry.accountName} / ${entry.subAccountName}`
}

// 減価償却の仕訳の表の行（帳簿に入っている伝票。資産の表と同じ順に並べる）。日付と摘要は、伝票の1行目にだけ出す
const voucherRows = computed(() => {
  const orderOf = new Map(assets.value.map((asset, index) => [asset.id, index]))
  return year.value.vouchers
    .flatMap((voucher) => (voucher.kind === 'depreciation' && !voucher.draft ? [voucher] : []))
    .sort((a, b) => (orderOf.get(a.origin.assetId) ?? assets.value.length) - (orderOf.get(b.origin.assetId) ?? assets.value.length))
    .flatMap((voucher) =>
      voucher.lines.map((line, index) => ({
        key: `${voucher.id}-${index}`,
        date: index === 0 ? voucher.date : null,
        debit: line.debit,
        credit: line.credit,
        text: index === 0 ? line.text : '',
        isLastLine: index === voucher.lines.length - 1,
      })),
    )
})

// ---- 入力欄 ----

// 開いている入力欄。画面を離れても打ちかけの値を残すために、pageState に持つ
const { assetEditor: editor } = session.pageState
const pendingDeleteId = ref<string | null>(null)

const ids = {
  name: useId(),
  account: useId(),
  acquired: useId(),
  cost: useId(),
  method: useId(),
  assetType: useId(),
  usefulLife: useId(),
  percent: useId(),
  opening: useId(),
}
// 欄の下に出す理由の文の id（欄の aria-describedby でつなぐ）
const reasonIds: Record<FormField, string> = {
  name: useId(),
  account: useId(),
  acquired: useId(),
  cost: useId(),
  assetType: useId(),
  usefulLife: useId(),
  percent: useId(),
  opening: useId(),
}
const nameInput = ref<HTMLInputElement | null>(null)
// 金額の欄（取得価額・期首の帳簿価額）は、押して入ったときに全部選ぶ。もう一度押すと、押した位置にカーソルを置く（要件定義.md 4章）。
// 選ぶだけでは input のイベントが出ないので、期首の帳簿価額は「手で修正した」扱いにならない
const costField = ref<HTMLInputElement | null>(null)
const openingField = ref<HTMLInputElement | null>(null)
const costPress = useSelectOnPress(costField)
const openingPress = useSelectOnPress(openingField)

// 資産の勘定科目の候補（固定資産・繰延資産の、表示する勘定科目）。修正している資産の勘定科目は、表示しない設定でも出す
const accountOptions = computed(() => year.value.accounts.filter((account) => isAssetAccount(account) && (account.visible || account.id === editor.value?.initial.accountId)))

// 資産を足すときの初めの値。勘定科目と資産の種類は、選び忘れたまま登録しないように空にする。事業割合は100
function initialForm(): AssetForm {
  return {
    name: '',
    accountId: '',
    acquiredInput: '',
    costInput: '',
    assetType: '',
    usefulLifeInput: '',
    percentInput: '100',
    openingInput: '',
    isOpeningEdited: false,
  }
}

// ボタンも「修正」も押していないときの入力欄。資産が無い間は、追加の入力欄をいつも開いておく
function idleEditor(): AssetEditor | null {
  if (hasAssets.value) return null
  const form = initialForm()
  return { assetId: null, form, initial: form }
}

function isSameForm(a: AssetForm, b: AssetForm): boolean {
  return (Object.keys(a) as (keyof AssetForm)[]).every((key) => a[key] === b[key])
}

function hasTypedValues({ form, initial }: AssetEditor): boolean {
  return !isSameForm(form, initial)
}

// 保存してある資産の値。取得日が年度より前の資産の期首の帳簿価額は、手で修正した値として扱う
// （取得日・取得価額・耐用年数を変えても、計算し直さない。前の年から引き継いだ値と、保存済みの値を、開いただけで変えないため）
function formOf(asset: Asset): AssetForm {
  const hasOpening = isAcquiredBeforeYear(asset.acquiredOn, year.value.year)
  return {
    name: asset.name,
    accountId: asset.accountId,
    acquiredInput: formatYearSlashMonthDay(asset.acquiredOn),
    costInput: formatAmount(asset.cost),
    assetType: asset.assetType ?? OTHER_TYPE,
    usefulLifeInput: String(asset.usefulLife),
    percentInput: String(asset.businessPercent),
    openingInput: hasOpening ? formatAmount(asset.openingBookValue) : '',
    isOpeningEdited: hasOpening,
  }
}

async function open(assetId: string | null, form: AssetForm): Promise<void> {
  if (isLedgerLocked.value) return
  typing.stopTyping()
  typing.resetSubmit()
  editor.value = { assetId, form, initial: form }
  await nextTick()
  nameInput.value?.focus()
}

function startAdding(): void {
  void open(null, initialForm())
}

function startEditing(asset: Asset): void {
  void open(asset.id, formOf(asset))
}

// 入力欄を閉じる。資産が無いときは、初めの値の入力欄に戻す
function closeForm(): void {
  typing.stopTyping()
  typing.resetSubmit()
  pendingDeleteId.value = null
  editor.value = idleEditor()
}

function update(patch: Partial<AssetForm>): void {
  const current = editor.value
  if (current === null) return
  editor.value = { ...current, form: { ...current.form, ...patch } }
}

// 資産の種類を選ぶと、耐用年数が入る。「一覧にないもの・中古」と「選んでください」では、入っている年数を残す
function chooseAssetType(value: string): void {
  const type = ASSET_TYPES.find((item) => item === value)
  if (type === undefined) update({ assetType: value === OTHER_TYPE ? OTHER_TYPE : '' })
  else update({ assetType: type, usefulLifeInput: String(ASSET_TYPE_USEFUL_LIVES[type]) })
}

function amountOf(result: AmountInputResult): number {
  return result.isValid ? result.amount : Number.NaN
}

// 数字だけの入力を整数にする。数字でなければ NaN（範囲は core が調べる）
function integerOf(input: string): number {
  const text = input.trim()
  return /^\d+$/.test(text) ? Number(text) : Number.NaN
}

// 入力欄から読んだ値。読めない日付は空、読めない数は NaN にして、core の検査に渡す
const entered = computed(() => {
  const form = editor.value?.form
  if (form === undefined) return null
  const acquired = parseDateInputWithYear(form.acquiredInput, year.value.year)
  const acquiredOn = acquired.isValid ? acquired.date : ''
  const cost = amountOf(parseAmountInput(form.costInput))
  const usefulLife = integerOf(form.usefulLifeInput)
  const percent = parseAllocationPercentInput(form.percentInput)
  // 手で修正していない間の、期首の帳簿価額（取得日・取得価額・耐用年数から計算した値）
  const suggestedOpening = suggestedOpeningBookValue({ acquiredOn, cost, usefulLife }, year.value.year)
  const values: AssetValues = {
    name: form.name.trim(),
    accountId: form.accountId,
    acquiredOn,
    cost,
    // まだ選んでいないときは、fieldMessages で断る
    assetType: form.assetType === OTHER_TYPE || form.assetType === '' ? null : form.assetType,
    usefulLife,
    businessPercent: percent.isValid ? percent.percent : Number.NaN,
    openingBookValue: form.isOpeningEdited ? amountOf(parseSearchAmountInput(form.openingInput)) : (suggestedOpening ?? Number.NaN),
  }
  return { values, suggestedOpening, isOpeningShown: acquired.isValid && isAcquiredBeforeYear(acquiredOn, year.value.year) }
})

// 期首の帳簿価額の欄に出す文字。手で修正するまでは、計算した値
const openingText = computed(() => {
  const form = editor.value?.form
  if (form === undefined || entered.value === null) return ''
  if (form.isOpeningEdited) return form.openingInput
  return entered.value.suggestedOpening === null ? '' : formatAmount(entered.value.suggestedOpening)
})

// 値を断る理由（core の検査）。期首の帳簿価額を計算できない間（取得日・取得価額・耐用年数のどれかを断っている間）は、その欄の理由を重ねて出さない
const rejections = computed<AssetEditRejection[]>(() => {
  const current = entered.value
  if (current === null) return []
  const found = assetValuesRejections(current.values, year.value)
  const isOpeningPending = editor.value?.form.isOpeningEdited !== true && current.suggestedOpening === null
  return isOpeningPending ? found.filter((rejection) => rejection !== 'invalidOpeningBookValue') : found
})

type FormField = 'name' | 'account' | 'acquired' | 'cost' | 'assetType' | 'usefulLife' | 'percent' | 'opening'

// 欄が空か（空の欄を断る理由は「足りない欄」、空でない欄を断る理由は「間違い」）
function isBlank(field: FormField, form: AssetForm): boolean {
  switch (field) {
    case 'name':
      return form.name.trim() === ''
    case 'account':
      return form.accountId === ''
    case 'acquired':
      return form.acquiredInput.trim() === ''
    case 'cost':
      return form.costInput.trim() === ''
    case 'assetType':
      return form.assetType === ''
    case 'usefulLife':
      return form.usefulLifeInput.trim() === ''
    case 'percent':
      return form.percentInput.trim() === ''
    case 'opening':
      return form.isOpeningEdited && form.openingInput.trim() === ''
  }
}

function alertOf(rejection: AssetEditRejection, name: string): { field: FormField; message: string } {
  switch (rejection) {
    case 'emptyName':
      return { field: 'name', message: '名前を入れてください' }
    case 'leadingFormulaSymbol':
      return { field: 'name', message: `名前の先頭に「${leadingFormulaSymbol(name) ?? ''}」は使えません` }
    case 'invalidAccount':
      return { field: 'account', message: '勘定科目を選んでください' }
    case 'invalidAcquiredOn':
      return { field: 'acquired', message: `取得日は ${year.value.year}/5/20 か 5/20 の形で入れてください` }
    case 'acquiredTooEarly':
      return { field: 'acquired', message: '2007年4月1日より前に取得した資産は、登録できません' }
    case 'acquiredAfterYear':
      return { field: 'acquired', message: `取得日は${year.value.year}年12月31日までの日付で入れてください` }
    case 'invalidCost':
      return { field: 'cost', message: '取得価額は1円以上の数字で入れてください' }
    case 'invalidUsefulLife':
      return { field: 'usefulLife', message: `耐用年数は${USEFUL_LIFE.min}から${USEFUL_LIFE.max}の数字で入れてください` }
    case 'invalidPercent':
      return { field: 'percent', message: '事業割合は0から100の数字で入れてください' }
    case 'invalidOpeningBookValue':
      return { field: 'opening', message: '期首の帳簿価額は、1円から取得価額までの数字で入れてください' }
  }
}

// 欄ごとの、値を断る理由の文。1つの欄には、先に見つけた1つだけ。
// 資産の種類を選ぶと耐用年数が入るので、選んでいない間は、空の耐用年数の理由を重ねて出さない
const fieldMessages = computed(() => {
  const messages = new Map<FormField, string>()
  const form = editor.value?.form
  if (form === undefined || entered.value === null) return messages
  const isTypeMissing = form.assetType === ''
  if (isTypeMissing) messages.set('assetType', '資産の種類を選んでください')
  for (const rejection of rejections.value) {
    const alert = alertOf(rejection, entered.value.values.name)
    if (isTypeMissing && alert.field === 'usefulLife' && isBlank('usefulLife', form)) continue
    if (!messages.has(alert.field)) messages.set(alert.field, alert.message)
  }
  return messages
})

// 欄の理由を出すとき（要件定義.md 3章）
const typing = useTypingField<FormField>(() => [...fieldMessages.value.keys()])

// 欄に打った文字を入力欄の値に入れる
function typeIn(field: FormField, patch: Partial<AssetForm>): void {
  typing.startTyping(field)
  update(patch)
}

// 赤い枠にする欄。間違い（空でない欄を断る理由）は、打っている途中の欄には出さず、欄を離れたときに出す。
// 足りない欄（空の欄）は、「追加」「保存」を押すまで出さない
const frames = computed(() => {
  const form = editor.value?.form
  return new Set(form === undefined ? [] : [...fieldMessages.value.keys()].filter((field) => typing.isFrameShown(field, isBlank(field, form))))
})

// 欄の下に出す理由の文。「追加」「保存」を押したときに出す
const alerts = computed(() => new Map([...fieldMessages.value].filter(([field]) => typing.isReasonShown(field))))

// 欄に付ける、読み上げのための属性。赤い枠の間は aria-invalid、理由の文が出ている間は、その文へのつながり
function ariaOf(field: FormField): { 'aria-invalid': 'true' | undefined; 'aria-describedby': string | undefined } {
  return { 'aria-invalid': frames.value.has(field) ? 'true' : undefined, 'aria-describedby': alerts.value.has(field) ? reasonIds[field] : undefined }
}

// 耐用年数の横に出す償却率（0.200 の形）。耐用年数を読めない間は出さない
const rateText = computed(() => {
  const rate = entered.value === null ? null : rateOfUsefulLife(entered.value.values.usefulLife)
  return rate === null ? null : rate.toFixed(3)
})

// 「この内容だと」に出す金額（core の計算）。金額に使う値を断っている間は出さない
const preview = computed(() => {
  const current = entered.value
  if (current === null) return null
  const amounts = assetAmounts(current.values, year.value)
  if (amounts === null) return null
  // 月数の文は、年度の中に取得した資産にだけ出す
  const monthsText = current.isOpeningShown ? '' : monthsTextOf(amounts.months)
  return { depreciation: formatAmount(amounts.depreciation), expense: formatAmount(amounts.expense), monthsText, hasVoucher: amounts.depreciation > 0 }
})

const editedAsset = computed(() => assets.value.find((asset) => asset.id === editor.value?.assetId) ?? null)
const formLabel = computed(() => (editedAsset.value === null ? ADD_FORM_LABEL : `${editedAsset.value.name}を修正`))
const previewNote = computed(() => {
  if (preview.value?.hasVoucher === false) return PREVIEW_NOTES.noVoucher
  return editedAsset.value === null ? PREVIEW_NOTES.add : PREVIEW_NOTES.update
})

function save(): void {
  const current = editor.value
  if (current === null || entered.value === null || isLedgerLocked.value) return
  typing.trySubmit()
  if (fieldMessages.value.size > 0) return
  const { values } = entered.value
  const result = store.changeAssets(current.assetId === null ? { type: 'add', ...values } : { type: 'update', id: current.assetId, ...values })
  if (result.ok) closeForm()
}

function deleteAsset(assetId: string): void {
  if (store.changeAssets({ type: 'delete', id: assetId }).ok) closeForm()
}

// 「この資産を削除」。消える伝票が訂正・削除の履歴に残るときは、確認の窓を出す（要件定義.md 4章）
function remove(): void {
  const asset = editedAsset.value
  if (asset === null || isLedgerLocked.value) return
  const voucher = year.value.vouchers.find((item) => item.kind === 'depreciation' && item.origin.assetId === asset.id)
  if (voucher !== undefined && isRecordedVoucherDeletion(voucher)) pendingDeleteId.value = asset.id
  else deleteAsset(asset.id)
}

function confirmDelete(): void {
  const assetId = pendingDeleteId.value
  pendingDeleteId.value = null
  if (assetId !== null) deleteAsset(assetId)
}

// command + Z で取り消し、shift + command + Z でやり直し。
// ボタンか「修正」で開いた入力欄がある間は、取り消しは入力欄を閉じるだけにし、やり直しは何もしない（カードの設定と同じ扱い）。
// 資産が無くて初めから出ている入力欄では、帳簿の取り消し・やり直しをする。ただし打ちかけの値があれば、取り消しは値を初めに戻すだけにし、やり直しは何もしない（勘定科目の画面と同じ扱い）
const onKeydown = usePaneKeydown(handlePaneKey)
function handlePaneKey(event: KeyboardEvent): void {
  if (isComposingKey(event)) return
  const undoRedo = undoRedoKey(event)
  if (undoRedo === null || isLedgerLocked.value) return
  event.preventDefault()
  if (editor.value !== null && hasAssets.value) {
    if (undoRedo === 'undo') closeForm()
    return
  }
  if (editor.value !== null && hasTypedValues(editor.value)) {
    if (undoRedo === 'undo') closeForm()
    return
  }
  if (undoRedo === 'redo') store.redo()
  else store.undo()
}

// 帳簿を開き直したとき・別の帳簿に切り替えたときは、前の帳簿の打ちかけの値を残さない
watch(store.openedCount, closeForm, { flush: 'sync' })
// 取り消し・やり直しや、ほかのウインドウでの変更で資産が変わったら、入力欄を合わせる。
// 修正している資産が無くなったときと、1つ目の資産が入って、初めから出ていた入力欄が要らなくなったときは閉じる。
// 資産が無くなったときは、追加の入力欄を出す（開いている追加の入力欄は、打ちかけの値を残す）
watch(assets, (_current, previous) => {
  const isEditedAssetGone = editor.value !== null && editor.value.assetId !== null && editedAsset.value === null
  const isFirstAssetAdded = previous.length === 0 && hasAssets.value
  const isFormMissing = editor.value === null && !hasAssets.value
  if (isEditedAssetGone || isFirstAssetAdded || isFormMissing) closeForm()
})
// 選んでいる勘定科目が候補から無くなったら（ほかの画面で表示しない設定にした・消した）、選んでいないことに戻す（ほかの欄の打ちかけの値は残す）
watch(accountOptions, dropMissingAccount)
function dropMissingAccount(): void {
  const accountId = editor.value?.form.accountId ?? ''
  if (accountId !== '' && !accountOptions.value.some((account) => account.id === accountId)) update({ accountId: '' })
}

// ほかの画面から戻ったとき。打ちかけの値があれば、続きから入れられるように残す。無ければ、初めの表示に戻す。
// 離れている間の取り消しなどで、修正していた資産が変わった・無くなったときは残さない（別の内容を、打ちかけの値で書き換えないため）
function resumeEditor(): void {
  const kept = editor.value
  const isSameTarget = kept !== null && (kept.assetId === null || (editedAsset.value !== null && isSameForm(formOf(editedAsset.value), kept.initial)))
  if (!isSameTarget || !hasTypedValues(kept)) editor.value = idleEditor()
  dropMissingAccount()
}
resumeEditor()

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="mw">
    <div class="head">
      <h1 class="title">資産管理台帳</h1>
      <span class="m">減価償却する資産の一覧です。</span>
    </div>

    <BookTable v-if="hasAssets" :columns="COLUMNS">
      <div v-for="row in rows" :key="row.asset.id" class="r book-row">
        <div>{{ row.asset.name }}</div>
        <div class="edit-cell">
          <button type="button" class="b edit" :aria-label="`${row.asset.name}を修正`" :disabled="isLedgerLocked" @click="startEditing(row.asset)">修正</button>
        </div>
        <div>{{ formatYearSlashMonthDay(row.asset.acquiredOn) }}</div>
        <div class="n">{{ formatAmount(row.asset.cost) }}</div>
        <div>{{ METHOD_NAME }}</div>
        <div class="n">{{ row.asset.usefulLife }}</div>
        <div class="n">{{ row.asset.rate.toFixed(3) }}</div>
        <div class="n">{{ formatAmount(row.asset.openingBookValue) }}</div>
        <div class="n">{{ formatAmount(row.asset.depreciation) }}</div>
        <div class="n">{{ row.asset.businessPercent }}%</div>
        <div class="n">{{ formatAmount(row.expense) }}</div>
        <div class="n">{{ formatAmount(row.asset.closingBookValue) }}</div>
      </div>
      <div class="r book-row total-row">
        <div>合計</div>
        <div></div>
        <div></div>
        <div class="n">{{ formatAmount(totals.cost) }}</div>
        <div></div>
        <div></div>
        <div></div>
        <div class="n">{{ formatAmount(totals.openingBookValue) }}</div>
        <div class="n">{{ formatAmount(totals.depreciation) }}</div>
        <div></div>
        <div class="n">{{ formatAmount(totals.expense) }}</div>
        <div class="n">{{ formatAmount(totals.closingBookValue) }}</div>
      </div>
    </BookTable>

    <p v-for="notice in notices" :key="notice.assetId" class="notice">{{ notice.text }}</p>

    <p v-if="!hasAssets && isLedgerLocked" class="message">資産はまだありません</p>
    <div v-else class="entry" :class="{ 'is-empty': !hasAssets }">
      <!-- 入力欄を開いたままほかの画面で確定したときは、欄を隠す（打ちかけの値は、確定を取り消すと戻る） -->
      <button v-if="editor === null || isLedgerLocked" type="button" class="b primary" :disabled="isLedgerLocked" @click="startAdding">＋ 減価償却する資産を追加</button>
      <form v-else class="asset-form" :aria-label="formLabel" @submit.prevent="save">
        <div class="fr">
          <label :for="ids.name">資産の名前</label>
          <div>
            <input
              :id="ids.name"
              ref="nameInput"
              class="fi name-input"
              :class="{ 'has-error': frames.has('name') }"
              v-bind="ariaOf('name')"
              :value="editor.form.name"
              autocomplete="off"
              @input="typeIn('name', { name: ($event.target as HTMLInputElement).value })"
              @blur="typing.leave"
            />
            <div v-if="alerts.has('name')" :id="reasonIds.name" role="alert" class="reason error-text">{{ alerts.get('name') }}</div>
          </div>
        </div>

        <div class="fr">
          <label :for="ids.account">勘定科目</label>
          <div>
            <select :id="ids.account" class="fi" :class="{ 'has-error': frames.has('account') }" v-bind="ariaOf('account')" :value="editor.form.accountId" @change="update({ accountId: ($event.target as HTMLSelectElement).value })">
              <option value="">選んでください</option>
              <option v-for="account in accountOptions" :key="account.id" :value="account.id">{{ account.name }}</option>
            </select>
            <div v-if="alerts.has('account')" :id="reasonIds.account" role="alert" class="reason error-text">{{ alerts.get('account') }}</div>
          </div>
        </div>

        <div class="fr">
          <label :for="ids.acquired">取得日</label>
          <div>
            <DateInput
              :id="ids.acquired"
              class="fi date-input"
              label="取得日"
              :model-value="editor.form.acquiredInput"
              :predicted="null"
              :previous-date="null"
              :has-error="frames.has('acquired')"
              v-bind="ariaOf('acquired')"
              @update:model-value="(value: string) => update({ acquiredInput: value })"
              @input="typing.startTyping('acquired')"
              @blur="typing.leave"
            />
            <div v-if="alerts.has('acquired')" :id="reasonIds.acquired" role="alert" class="reason error-text">{{ alerts.get('acquired') }}</div>
          </div>
        </div>

        <div class="fr">
          <label :for="ids.cost">取得価額</label>
          <div>
            <input
              :id="ids.cost"
              ref="costField"
              v-number-input
              class="fi amount-input"
              :class="{ 'has-error': frames.has('cost') }"
              v-bind="ariaOf('cost')"
              :value="editor.form.costInput"
              inputmode="numeric"
              autocomplete="off"
              @input="typeIn('cost', { costInput: ($event.target as HTMLInputElement).value })"
              @blur="typing.leave"
              @mousedown="costPress.onMousedown"
              @click="costPress.onClick"
            />
            円
            <div v-if="alerts.has('cost')" :id="reasonIds.cost" role="alert" class="reason error-text">{{ alerts.get('cost') }}</div>
          </div>
        </div>

        <div class="fr">
          <label :for="ids.method">償却方法</label>
          <div>
            <select :id="ids.method" class="fi">
              <option>{{ METHOD_NAME }}</option>
            </select>
          </div>
        </div>

        <div class="fr">
          <label :for="ids.assetType">資産の種類</label>
          <div>
            <select :id="ids.assetType" class="fi type-select" :class="{ 'has-error': frames.has('assetType') }" v-bind="ariaOf('assetType')" :value="editor.form.assetType" @change="chooseAssetType(($event.target as HTMLSelectElement).value)">
              <option value="">選んでください</option>
              <option v-for="option in ASSET_TYPE_OPTIONS" :key="option.value" :value="option.value">{{ option.name }}</option>
            </select>
            <div v-if="alerts.has('assetType')" :id="reasonIds.assetType" role="alert" class="reason error-text">{{ alerts.get('assetType') }}</div>
          </div>
        </div>

        <div class="fr">
          <label :for="ids.usefulLife">耐用年数</label>
          <div>
            <input
              :id="ids.usefulLife"
              v-number-input
              class="fi short-input"
              :class="{ 'has-error': frames.has('usefulLife') }"
              v-bind="ariaOf('usefulLife')"
              :value="editor.form.usefulLifeInput"
              inputmode="numeric"
              autocomplete="off"
              @input="typeIn('usefulLife', { usefulLifeInput: ($event.target as HTMLInputElement).value })"
              @blur="typing.leave"
            />
            年<span v-if="rateText !== null" class="m rate">償却率 {{ rateText }}</span>
            <div v-if="alerts.has('usefulLife')" :id="reasonIds.usefulLife" role="alert" class="reason error-text">{{ alerts.get('usefulLife') }}</div>
          </div>
        </div>

        <div class="fr">
          <label :for="ids.percent">事業割合</label>
          <div>
            <input
              :id="ids.percent"
              v-number-input
              class="fi short-input"
              :class="{ 'has-error': frames.has('percent') }"
              v-bind="ariaOf('percent')"
              :value="editor.form.percentInput"
              inputmode="numeric"
              autocomplete="off"
              @input="typeIn('percent', { percentInput: ($event.target as HTMLInputElement).value })"
              @blur="typing.leave"
            />
            %
            <div v-if="alerts.has('percent')" :id="reasonIds.percent" role="alert" class="reason error-text">{{ alerts.get('percent') }}</div>
          </div>
        </div>

        <div v-if="entered?.isOpeningShown" class="fr">
          <label :for="ids.opening">期首の帳簿価額</label>
          <div>
            <input
              :id="ids.opening"
              ref="openingField"
              v-number-input
              class="fi amount-input"
              :class="{ 'has-error': frames.has('opening') }"
              v-bind="ariaOf('opening')"
              :value="openingText"
              inputmode="numeric"
              autocomplete="off"
              @input="typeIn('opening', { openingInput: ($event.target as HTMLInputElement).value, isOpeningEdited: true })"
              @blur="typing.leave"
              @mousedown="openingPress.onMousedown"
              @click="openingPress.onClick"
            />
            円
            <div v-if="alerts.has('opening')" :id="reasonIds.opening" role="alert" class="reason error-text">{{ alerts.get('opening') }}</div>
            <div class="hp">前の年の期末の帳簿価額です。取得日・取得価額・耐用年数から計算した値が入ります。違うときは修正できます。</div>
          </div>
        </div>

        <div class="fr example">
          <div class="lb">この内容だと</div>
          <!-- 行ごとに、高さを取るための見えない文（sizer）と、見える文を、同じ場所に重ねる -->
          <div class="example-body">
            <div class="stack">
              <div v-for="text in SIZER_MONTHS_TEXTS" :key="text" class="sizer" aria-hidden="true">今期の償却費 <b>{{ SIZER_AMOUNT }}円</b>{{ text }}</div>
              <div v-if="preview !== null">今期の償却費 <b>{{ preview.depreciation }}円</b>{{ preview.monthsText }}</div>
            </div>
            <div class="stack">
              <div class="sizer" aria-hidden="true">経費に入る額 <b>{{ SIZER_AMOUNT }}円</b></div>
              <div v-if="preview !== null">経費に入る額 <b>{{ preview.expense }}円</b></div>
            </div>
            <div class="stack">
              <div v-for="note in SIZER_NOTES" :key="note" class="hp sizer" aria-hidden="true">{{ note }}</div>
              <div v-if="preview !== null" class="hp">{{ previewNote }}</div>
            </div>
          </div>
        </div>

        <div class="actions">
          <button v-if="editedAsset !== null" type="button" class="b remove-button" @click="remove">この資産を削除</button>
          <div class="form-actions">
            <button v-if="hasAssets" type="button" class="b" @click="closeForm">やめる</button>
            <button type="submit" class="b primary">{{ editedAsset === null ? '追加' : '保存' }}</button>
          </div>
        </div>
      </form>
    </div>

    <div v-if="hasAssets" class="vouchers">
      <div class="vouchers-head">
        <h2 class="vouchers-title">減価償却の仕訳</h2>
        <span class="m vouchers-message">資産を追加すると、12月31日の仕訳として自動で帳簿に入ります。</span>
      </div>
      <BookTable :columns="VOUCHER_COLUMNS">
        <div v-for="row in voucherRows" :key="row.key" class="r book-row" :class="{ joined: !row.isLastLine }">
          <div><template v-if="row.date !== null">{{ formatMonthSlashDay(row.date) }} <span class="tag">決算整理</span></template></div>
          <div>{{ row.debit === null ? '' : entryNameOf(row.debit) }}</div>
          <div class="n">{{ row.debit === null ? '' : formatAmount(row.debit.amount) }}</div>
          <div>{{ row.credit === null ? '' : entryNameOf(row.credit) }}</div>
          <div class="n">{{ row.credit === null ? '' : formatAmount(row.credit.amount) }}</div>
          <div>{{ row.text }}</div>
        </div>
      </BookTable>
    </div>

    <ConfirmDialog v-if="pendingDeleteId !== null" action="delete" :title="DELETE_TITLE" @confirm="confirmDelete" @cancel="pendingDeleteId = null" />
  </div>
</template>

<style scoped>
/* 値は docs/design/Daicho.dc.html と、docs/design/InputStates.dc.html の13・14のもの */
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}
.title {
  margin: 0 8px 0 0;
  font-size: 20px;
  font-weight: 700;
}
.edit-cell {
  padding: 3px 4px;
}
.edit {
  min-height: 26px;
  padding: 0 10px;
}
.total-row {
  background: var(--gray-totals);
  font-weight: 700;
  border-bottom: 0;
}
/* 前の年とのずれの知らせ。説明文と同じ普通の文字（赤くしない） */
.notice {
  margin: 8px 0 0;
}
.message {
  margin: 0;
}
.entry {
  margin-top: 18px;
}
/* 資産が無いとき。上の余白は .head の下の余白と重なり、大きいほうの16pxになる。
   幅を決める表が無いので、入力欄の最大の幅（620px と左右の枠）を取る */
.entry.is-empty {
  width: 622px;
  max-width: 100%;
  margin-top: 16px;
}
.asset-form {
  max-width: 620px;
  border: 1px solid var(--gray-row-line);
  border-radius: 8px;
  overflow: hidden;
  background: var(--gray-surface);
}
.fr {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  gap: 6px 14px;
  align-items: start;
  padding: 8px 16px;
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
.date-input {
  width: 120px;
  max-width: 100%;
}
.amount-input {
  width: 120px;
  max-width: 100%;
  text-align: right;
}
.short-input {
  width: 56px;
  max-width: 100%;
  text-align: right;
}
.type-select {
  max-width: 100%;
}
.rate {
  margin-left: 12px;
}
.reason {
  margin-top: 4px;
}
.example {
  background: var(--gray-totals);
}
.example-body {
  padding-top: 7px;
}
/* 「この内容だと」の1行。見えない文と見える文を同じ場所に重ね、高さを、いちばん高いものにする */
.stack {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
}
.stack > * {
  grid-area: 1 / 1;
}
.sizer {
  visibility: hidden;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 16px;
}
.remove-button {
  color: var(--red-text);
  margin-right: auto;
}
.form-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}
.vouchers {
  width: max-content;
  max-width: 100%;
}
.vouchers-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  margin: 36px 0 10px;
}
.vouchers-title {
  margin: 0;
  font-size: 13px;
  font-weight: 700;
}
.vouchers-message {
  font-size: 12px;
}
/* 1つの伝票の行のあいだには、線を引かない */
.joined {
  border-bottom: 0;
}
.tag {
  background: var(--gray-hover);
  color: var(--gray-heading);
  border-radius: 4px;
  padding: 1px 6px;
  font-size: 11px;
}
</style>
