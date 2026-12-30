// 振替伝票の入力（要件定義.md 4章・5.4、保存形式.md 4.3）。
// 入力の状態（確定できるか・足りない欄・エラー・合計）、入力と伝票の行き来、行の追加と削除、差額の自動入力。
import { parseAmountInput, parseDateInput, toDateInput } from '../input'
import type { AmountInputResult, DateInputResult, TransferLineForTab } from '../input'
import { LINE_AMOUNT, isInRange } from '../io/ranges'
import type { Account, DraftVoucherEntry, PendingVoucher, Side, Voucher, VoucherEntry, VoucherLine, VoucherOrigins, YearFile } from '../model'
import { counterpartForTab } from './cashbookInput'
import { dateErrors, entryName, textErrors } from './entryInput'
import type { DateFieldError, TextFieldError } from './entryInput'
import { isRecordedVoucherDeletion } from './history'
import { indexAccounts, isSubAccountMissing } from './names'
import type { AccountIndex } from './names'
import { canEditTransferVoucher } from './transferVouchers'
import type { EditableTransferVoucher } from './transferVouchers'
import { isUnchangedVoucher } from './voucherContent'

// 行の借方・貸方に入っている値。金額は、まだ解釈していない入力のまま持つ。
export type TransferEntryInput = {
  accountId: string | null
  subAccountId: string | null
  amountInput: string
  // 差額が自動で入った金額か（画面で紫にする）。伝票には保存しない
  isAutoFilled: boolean
  // 科目も金額も無いまま保存された側か（保存形式.md 4.3 の入力途中の伝票の、科目も金額も null の側）。
  // 開き直しても、使っている側のままにする（足りない欄が分かり、入力途中のままになる）。人がその側に手を入れたら偽にする
  isSavedBlank: boolean
}

export type TransferLineInput = {
  debit: TransferEntryInput
  credit: TransferEntryInput
  text: string
  // 保存してある伝票の行に当たる行か（足しただけの行は偽。入力が保存してある伝票と同じ中身になったら、中身のある行すべてが真になる）。
  // 行を消すと訂正・削除の履歴に残るかを決める。伝票には保存しない
  isSaved: boolean
}

export type TransferVoucherInput = {
  // 決算整理の伝票では使わない（日付はいつも12月31日）
  dateInput: string
  isClosing: boolean
  lines: TransferLineInput[]
}

// 行の借方・貸方の位置。lineIndex は、空の行も数えた入力の行の番号（0から）。
export type TransferEntryPosition = { lineIndex: number; side: Side }

// 確定に要る欄のうち、入っていない欄。entry は、借方も貸方も入っていない行。
export type TransferMissingField =
  | { field: 'date' }
  | ({ field: 'account' | 'subAccount' | 'amount' } & TransferEntryPosition)
  | { field: 'entry'; lineIndex: number }

// 摘要の間違いは、行の番号を持つ。
export type TransferVoucherError =
  | DateFieldError
  | ({ field: 'amount'; error: 'invalidFormat' | 'outOfRange' } & TransferEntryPosition)
  | (TextFieldError & { lineIndex: number })

export type TransferVoucherState = {
  date: DateInputResult
  missing: TransferMissingField[]
  errors: TransferVoucherError[]
  // 読めた金額だけの合計
  debitTotal: number
  creditTotal: number
  // 借方 − 貸方
  difference: number
  canConfirm: boolean
  // 何も入っていない伝票（新しい伝票で何も入れずに離れたときは保存しない）
  isEmpty: boolean
}

const SIDES: readonly Side[] = ['debit', 'credit']

function emptyEntryInput(): TransferEntryInput {
  return { accountId: null, subAccountId: null, amountInput: '', isAutoFilled: false, isSavedBlank: false }
}

export function emptyTransferLineInput(): TransferLineInput {
  return { debit: emptyEntryInput(), credit: emptyEntryInput(), text: '', isSaved: false }
}

export function emptyTransferVoucherInput(isClosing: boolean): TransferVoucherInput {
  return { dateInput: '', isClosing, lines: [emptyTransferLineInput()] }
}

// 借方・貸方を使っているか。使っていない側は、伝票でもブックマークでも null にする。
export function isTransferEntryUsed(entry: TransferEntryInput): boolean {
  return entry.accountId !== null || entry.amountInput.trim() !== '' || entry.isSavedBlank
}

function hasUsedEntry(line: TransferLineInput): boolean {
  return isTransferEntryUsed(line.debit) || isTransferEntryUsed(line.credit)
}

// 借方・貸方・摘要のどれかが入っている行か。入っていない行は、伝票にもブックマークにも入れない。
export function hasTransferLineContent(line: TransferLineInput): boolean {
  return hasUsedEntry(line) || line.text.trim() !== ''
}

// 行の入力がそろっているか（次の行へ進んでよいか）。使っている側のどれにも、科目・要る補助科目・読める金額がある行。
// ブックマークの中身（isBookmark）は、補助科目と金額が空でもよいので、科目だけを見る。
export function isTransferLineComplete(year: YearFile, line: TransferLineInput, isBookmark: boolean): boolean {
  if (!hasUsedEntry(line)) return false
  return SIDES.map((side) => line[side])
    .filter(isTransferEntryUsed)
    .every(
      (entry) =>
        entry.accountId !== null &&
        (isBookmark || (!isSubAccountMissing(year, entry.accountId, entry.subAccountId) && parseAmountInput(entry.amountInput).isValid)),
    )
}

// 日付のほかの欄（科目・金額・摘要）に、何も入れていないか（出納帳の hasOnlyCashbookDate と同じ決まり）。
// 科目も金額も無いまま保存された側の印（isSavedBlank）は、欄に見える値ではないので数えない。
export function hasOnlyTransferDate(input: TransferVoucherInput): boolean {
  return input.lines.every(
    (line) => line.text.trim() === '' && SIDES.every((side) => line[side].accountId === null && line[side].amountInput.trim() === ''),
  )
}

export function withTrailingBlankLine(input: TransferVoucherInput): TransferVoucherInput {
  const last = input.lines.at(-1)
  if (last !== undefined && !hasTransferLineContent(last)) return input
  return { ...input, lines: [...input.lines, emptyTransferLineInput()] }
}

// 行を消す。中身のある行が1つも残らなくなるときは消さない。
export function removeTransferLine(input: TransferVoucherInput, lineIndex: number): TransferVoucherInput {
  const lines = input.lines.filter((_, index) => index !== lineIndex)
  return lines.some(hasTransferLineContent) ? { ...input, lines } : input
}

// 入力が、保存してある伝票と同じ中身か（離れたときに、保存も履歴もしない入力か）。保存を省く基準は2つあり、どちらかに当たれば同じとみなす。
// 振替伝票の画面は、入力が出したときのままなら保存しない（入力どうしの比較）。入力から作り直すと値が変わる伝票（日付の無い決算整理の伝票など）があるため。
// 保存する所は、作り直した伝票の中身が同じなら保存も履歴もしない（保存形式.md 4.7）。
function isSameAsSavedVoucher(year: YearFile, savedVoucher: EditableTransferVoucher, input: TransferVoucherInput): boolean {
  return (
    isSameTransferInput(transferInputFromVoucher(savedVoucher), input) ||
    isUnchangedVoucher(buildTransferVoucher(year, input, { ...savedVoucher }), savedVoucher)
  )
}

// 入力が保存してある伝票と同じ中身になったら、中身のある行すべてを、保存してある伝票の行に当たる行にする
// （同じ中身の行を足してから元の行を消すと、残った行が保存してある行の代わりになる）。変わらなければ、渡された入力をそのまま返す。
export function withSavedLineMarks(year: YearFile, savedVoucher: Voucher | null, input: TransferVoucherInput): TransferVoucherInput {
  if (savedVoucher === null || !canEditTransferVoucher(year, savedVoucher) || !isSameAsSavedVoucher(year, savedVoucher, input)) return input
  if (input.lines.every((line) => line.isSaved || !hasTransferLineContent(line))) return input
  return { ...input, lines: input.lines.map((line) => (hasTransferLineContent(line) ? { ...line, isSaved: true } : line)) }
}

// 行を消した直後に伝票を離れると、伝票の訂正として履歴に残るか（要件定義.md 4章・5.10）。画面は、残るときに確認の窓を出す。
// savedVoucher は保存してある伝票で、まだ保存していない新しい伝票は null。
// 残るのは、振替伝票の画面で直せる、一度でも帳簿に入った伝票から、保存してある伝票の行に当たる中身のある行が実際に消え、
// 消したあとの入力が保存してある伝票と同じ中身にならないとき。
// 足しただけの行を消すときと、同じ中身の行を足してから元の行を消すときは、保存してある伝票が変わらないので残らない。
export function isRecordedTransferLineRemoval(year: YearFile, savedVoucher: Voucher | null, input: TransferVoucherInput, lineIndex: number): boolean {
  if (savedVoucher === null || !canEditTransferVoucher(year, savedVoucher) || !isRecordedVoucherDeletion(savedVoucher)) return false
  const line = input.lines[lineIndex]
  if (!line.isSaved || !hasTransferLineContent(line)) return false
  const after = removeTransferLine(input, lineIndex)
  return after !== input && !isSameAsSavedVoucher(year, savedVoucher, after)
}

function isSameEntryInput(a: TransferEntryInput, b: TransferEntryInput): boolean {
  return a.accountId === b.accountId && a.subAccountId === b.subAccountId && a.amountInput === b.amountInput && a.isSavedBlank === b.isSavedBlank
}

// 2つの入力の中身が同じか（まだ保存していない変更があるかを見る）。
// 差額が自動で入った印と、何も入っていない行（伝票に入れない行）は比べない。
export function isSameTransferInput(a: TransferVoucherInput, b: TransferVoucherInput): boolean {
  if (a.dateInput !== b.dateInput || a.isClosing !== b.isClosing) return false
  const linesOfA = a.lines.filter(hasTransferLineContent)
  const linesOfB = b.lines.filter(hasTransferLineContent)
  if (linesOfA.length !== linesOfB.length) return false
  return linesOfA.every((line, index) => {
    const other = linesOfB[index]
    return line.text === other.text && isSameEntryInput(line.debit, other.debit) && isSameEntryInput(line.credit, other.credit)
  })
}

type AmountReading = TransferEntryPosition & { result: AmountInputResult }

function readAmounts(lines: readonly TransferLineInput[]): AmountReading[] {
  return lines.flatMap((line, lineIndex) => SIDES.map((side) => ({ lineIndex, side, result: parseAmountInput(line[side].amountInput) })))
}

function totalOf(readings: readonly AmountReading[], side: Side): number {
  return readings.reduce((total, reading) => (reading.side === side && reading.result.isValid ? total + reading.result.amount : total), 0)
}

function amountErrors(readings: readonly AmountReading[]): TransferVoucherError[] {
  return readings.flatMap(({ lineIndex, side, result }): TransferVoucherError[] =>
    result.isValid || result.error === 'empty' ? [] : [{ field: 'amount', lineIndex, side, error: result.error }],
  )
}

// 中身のある行の摘要の間違い（先頭が式の記号）。
function lineTextErrors(lines: readonly TransferLineInput[]): TransferVoucherError[] {
  return lines.flatMap((line, lineIndex) => (hasTransferLineContent(line) ? textErrors(line.text).map((error) => ({ ...error, lineIndex })) : []))
}

function missingOfLine(year: YearFile, line: TransferLineInput, lineIndex: number): TransferMissingField[] {
  if (!hasTransferLineContent(line)) return []
  if (!hasUsedEntry(line)) return [{ field: 'entry', lineIndex }]
  return SIDES.flatMap((side): TransferMissingField[] => {
    const entry = line[side]
    if (!isTransferEntryUsed(entry)) return []
    if (entry.accountId === null) return [{ field: 'account', lineIndex, side }]
    const fields: ('subAccount' | 'amount')[] = []
    if (isSubAccountMissing(year, entry.accountId, entry.subAccountId)) fields.push('subAccount')
    if (entry.amountInput.trim() === '') fields.push('amount')
    return fields.map((field) => ({ field, lineIndex, side }))
  })
}

export function evaluateTransferVoucher(input: TransferVoucherInput, year: YearFile): TransferVoucherState {
  // 決算整理の伝票の日付は、読み込みの検査（core/io/validateVouchers.ts）と同じく、その年の12月31日だけ
  const date: DateInputResult = input.isClosing ? { isValid: true, date: `${year.year}-12-31` } : parseDateInput(input.dateInput, year.year)
  const amounts = readAmounts(input.lines)
  const hasContent = input.lines.some(hasTransferLineContent)

  const missing: TransferMissingField[] = []
  if (!date.isValid && date.error === 'empty') missing.push({ field: 'date' })
  if (hasContent) missing.push(...input.lines.flatMap((line, lineIndex) => missingOfLine(year, line, lineIndex)))
  else missing.push({ field: 'entry', lineIndex: 0 })

  const errors = [...dateErrors(input.dateInput, date), ...amountErrors(amounts), ...lineTextErrors(input.lines)]
  const debitTotal = totalOf(amounts, 'debit')
  const creditTotal = totalOf(amounts, 'credit')
  const difference = debitTotal - creditTotal

  return {
    date,
    missing,
    errors,
    debitTotal,
    creditTotal,
    difference,
    canConfirm: missing.length === 0 && errors.length === 0 && difference === 0,
    isEmpty: !hasContent && (input.isClosing || input.dateInput.trim() === ''),
  }
}

// 新しい伝票の伝票番号と記帳日は null（帳簿に入った時点で、開いている帳簿を置き換える所が入れる。保存形式.md 4.1・4.3）。
// 既にある伝票なら、その伝票の値を渡す。取り込みの伝票を直すときは、kind と origin も元のまま渡す。
export type TransferVoucherMeta = {
  id: string
  no: number | null
  enteredAt: string | null
  createdAt: string
  updatedAt: string
} & ({ kind: 'transfer'; origin: VoucherOrigins['transfer'] } | { kind: 'import'; origin: VoucherOrigins['import'] })

function draftEntry(index: AccountIndex, entry: TransferEntryInput): DraftVoucherEntry | null {
  if (!isTransferEntryUsed(entry)) return null
  const result = parseAmountInput(entry.amountInput)
  const amount = result.isValid ? result.amount : null
  if (entry.accountId === null) return { accountId: null, accountName: null, subAccountId: null, subAccountName: null, amount }
  return { ...entryName(index, entry.accountId, entry.subAccountId), amount }
}

function confirmedEntry(entry: DraftVoucherEntry | null): VoucherEntry | null {
  if (entry === null) return null
  if (entry.accountId === null || entry.amount === null) throw new Error('確定できる伝票に、科目か金額の無い欄がある')
  return { ...entry, amount: entry.amount }
}

// 入力から作る振替伝票。日付・科目・金額がそろい貸借が合うまでは、入力途中（draft が真）の伝票にする。
// 空か読めない日付と金額は null にする（代わりの値を入れて保存しない。保存形式.md 4.3）。
export function buildTransferVoucher(year: YearFile, input: TransferVoucherInput, meta: TransferVoucherMeta): PendingVoucher {
  const index = indexAccounts(year)
  const { date, canConfirm } = evaluateTransferVoucher(input, year)
  const lines: VoucherLine<DraftVoucherEntry>[] = input.lines
    .filter(hasTransferLineContent)
    .map((line) => ({ debit: draftEntry(index, line.debit), credit: draftEntry(index, line.credit), text: line.text }))
  // 個別の按分の割合は、出納帳とカードの利用だけが持つ（保存形式.md 4.3）
  const base = { ...meta, closing: input.isClosing, businessPercent: null }

  if (canConfirm && date.isValid) {
    return {
      ...base,
      date: date.date,
      draft: false,
      lines: lines.map((line) => ({ ...line, debit: confirmedEntry(line.debit), credit: confirmedEntry(line.credit) })),
    }
  }
  return { ...base, date: date.isValid ? date.date : null, draft: true, lines }
}

// 保存した伝票・ブックマークの行の借方・貸方を、入力の形に戻す。
export function transferEntryInputFrom(entry: { accountId: string | null; subAccountId: string | null; amount: number | null } | null): TransferEntryInput {
  if (entry === null) return emptyEntryInput()
  return {
    accountId: entry.accountId,
    subAccountId: entry.subAccountId,
    amountInput: entry.amount === null ? '' : String(entry.amount),
    isAutoFilled: false,
    isSavedBlank: false,
  }
}

// 保存した伝票の行の借方・貸方を、入力の形に戻す。科目も金額も無い側（null ではない側）は、使っている側のままにする。
function voucherEntryInput(entry: DraftVoucherEntry | null): TransferEntryInput {
  const input = transferEntryInputFrom(entry)
  return entry !== null && entry.accountId === null && entry.amount === null ? { ...input, isSavedBlank: true } : input
}

// 保存した伝票を入力の形に戻す。複製にも使う（日付・決算整理・行だけを写し、ID・番号・kind・origin は持たない）。
export function transferInputFromVoucher(voucher: PendingVoucher): TransferVoucherInput {
  return {
    dateInput: voucher.date === null ? '' : toDateInput(voucher.date),
    isClosing: voucher.closing,
    lines: voucher.lines.map((line) => ({ debit: voucherEntryInput(line.debit), credit: voucherEntryInput(line.credit), text: line.text, isSaved: true })),
  }
}

// 空の金額欄に、貸借の差額を入れる。入れるのは、その欄の側が足りないときだけ。
// ほかの欄に読めない金額があるときは、差額が決まらないので入れない。
export function fillBalancingAmount(input: TransferVoucherInput, position: TransferEntryPosition): TransferVoucherInput {
  const { lineIndex, side } = position
  const entry = input.lines[lineIndex][side]
  if (entry.accountId === null || entry.amountInput.trim() !== '') return input
  const amounts = readAmounts(input.lines)
  if (amountErrors(amounts).length > 0) return input
  const shortage = totalOf(amounts, side === 'debit' ? 'credit' : 'debit') - totalOf(amounts, side)
  if (!isInRange(shortage, LINE_AMOUNT)) return input
  const filled: TransferEntryInput = { ...entry, amountInput: String(shortage), isAutoFilled: true }
  return { ...input, lines: input.lines.map((line, index) => (index === lineIndex ? { ...line, [side]: filled } : line)) }
}

// tab の止まり方（nextTransferField）に渡す、行ごとの科目の情報。科目は、年度か事業所のファイルの科目から引く（counterpartForTab と同じ）。
export function transferLinesForTab(ledger: { accounts: readonly Account[] }, input: TransferVoucherInput): TransferLineForTab[] {
  return input.lines.map((line) => ({ debit: counterpartForTab(ledger, line.debit.accountId), credit: counterpartForTab(ledger, line.credit.accountId) }))
}
