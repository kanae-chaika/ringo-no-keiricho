// 入力の行で、欄の下に赤で出す理由の文言（要件定義.md 4章「確定と間違い」、docs/design/InputStates.dc.html の 5・7）。
// 句点は、1文なら付けず、2文以上なら全部の文に付ける。
import { MAX_AMOUNT } from '@core/io'
import { amountFieldOf } from '@core/input'
import type { CardField, CashbookField, CounterpartForTab, TransferFieldPosition } from '@core/input'
import type {
  BookmarkProblem,
  CardMissingField,
  CardRowError,
  CardRowState,
  CashbookMissingField,
  CashbookRowError,
  CashbookRowState,
  PayDateFieldError,
  TransferMissingField,
  TransferVoucherError,
  TransferVoucherState,
} from '@core/ledger'
import type { Side } from '@core/model'
import { formatAmount } from './format'

const MISSING_FIELD_NAMES: Record<CashbookMissingField, string> = { date: '日付', counterpart: '相手科目', subAccount: '補助科目', amount: '金額' }

// 補助科目のある勘定科目で、補助科目を選ばずに行を離れたときの理由（出納帳と按分一括の行で同じ文にする）
export const SUB_ACCOUNT_MISSING_MESSAGE = '補助科目を選んでください'

// 科目・補助科目の欄に、候補に無い文字が残っているときの理由（出納帳の相手科目・補助科目と、振替伝票の借方科目・貸方科目・補助科目で同じ文にする）
export function unknownAccountMessage(text: string): string {
  return `「${text}」という勘定科目はありません`
}

export function unknownSubAccountMessage(text: string): string {
  return `「${text}」という補助科目はありません`
}

// 補助科目を付けられない勘定科目（元入金）で、補助科目の欄に文字が残っているときの理由
export const SUB_ACCOUNT_NOT_ALLOWED_MESSAGE = 'この勘定科目には補助科目を付けられません'

// 足りない欄の理由。欄がいくつあっても、1つの文にまとめる。names は、欄の名前（出納帳とカードで違う）
function missingMessage<F extends string>(fields: readonly F[], names: Record<F, string>): string {
  if (fields.length === 1 && fields[0] === 'subAccount') return SUB_ACCOUNT_MISSING_MESSAGE
  return `${fields.map((field) => names[field]).join('・')}を入れてください`
}

// 理由を1つにまとめる。2文以上になるときは、全部の文に句点を付ける
export function joinMessages(messages: readonly string[]): string {
  if (messages.length === 1) return messages[0]
  return messages.map((message) => (message.endsWith('。') ? message : `${message}。`)).join('')
}

// 先頭が式の記号の摘要の理由。入力の行と、摘要の画面（descriptionAlerts.ts）で使う
export function leadingFormulaSymbolMessage(symbol: string): string {
  return `摘要の先頭に「${symbol}」は使えません`
}

export function errorMessage(error: CashbookRowError | TransferVoucherError | Exclude<CardRowError, PayDateFieldError>): string {
  switch (error.error) {
    case 'invalidFormat':
      return error.field === 'date' ? '日付は 1/1 か 101 の形で入れてください' : '金額は数字で入れてください'
    case 'invalidMonth':
      return `${error.month}月はありません。日付を修正してください。`
    case 'invalidDay':
      return `${error.month}月${error.day}日はありません。日付を修正してください。`
    case 'outOfRange':
      return `金額は1〜${formatAmount(MAX_AMOUNT)}の範囲で入れてください`
    case 'bothSides':
      return '収入か支出の片方だけに入れてください'
    case 'invalid':
      return '割合は1から99の数字で入れてください'
    case 'noBusinessAmount':
      return '事業用が0円になるため、按分できません'
    case 'leadingFormulaSymbol':
      return leadingFormulaSymbolMessage(error.symbol)
  }
}

// 出納帳の行の欄の下に出す理由（欄と文言）。
export type CashbookAlert = { field: CashbookField; message: string }

// 金額の理由は、相手科目で決まる側（tab で止まる側）の欄の下に出す。
function alertField(field: CashbookMissingField | CashbookRowError['field'], counterpart: CounterpartForTab): CashbookField {
  if (field !== 'amount') return field
  return amountFieldOf(counterpart)
}

function errorAlerts(errors: readonly CashbookRowError[], counterpart: CounterpartForTab): CashbookAlert[] {
  return errors.map((error) => ({ field: alertField(error.field, counterpart), message: errorMessage(error) }))
}

// 入力している最中に出す間違い。帳簿にある確定した中身のままの入力では、先頭が式の記号の摘要の間違いを外す
// （帳簿にある摘要は変えず、その行・伝票を次に修正するときに理由を出す。要件定義.md 4章「確定と間違い」）
function editingErrors<E extends { error: string }>(errors: readonly E[], isUntouchedConfirmedContent: boolean): readonly E[] {
  return isUntouchedConfirmedContent ? errors.filter((error) => error.error !== 'leadingFormulaSymbol') : errors
}

// 行を離れたあとの入力途中の行: 足りない欄と間違いの理由を、1つにまとめて出す。
// fields は理由のある欄（赤い枠にする）、alert はいちばん左の欄の下から出す理由（理由が無ければ null）。
export function draftRowAlert(state: CashbookRowState, counterpart: CounterpartForTab): { fields: CashbookField[]; alert: CashbookAlert | null } {
  const missing = state.missing.map((field) => alertField(field, counterpart))
  const errors = errorAlerts(state.errors, counterpart)
  const fields = [...missing, ...errors.map((error) => error.field)].sort((a, b) => CASHBOOK_FIELD_COLUMNS[a] - CASHBOOK_FIELD_COLUMNS[b])
  if (fields.length === 0) return { fields, alert: null }
  const messages = [...(missing.length > 0 ? [missingMessage(state.missing, MISSING_FIELD_NAMES)] : []), ...errors.map((error) => error.message)]
  return { fields, alert: { field: fields[0], message: joinMessages(messages) } }
}

// 入力している最中の行: 一度離れた欄の間違いと、選ばずに離れた補助科目の理由だけを出す（ほかの足りない欄の理由は出さない）。
// isUntouchedConfirmedContent は、入力が帳簿にある確定した行のままか。
export function editingRowAlerts(
  state: CashbookRowState,
  counterpart: CounterpartForTab,
  leftFields: ReadonlySet<CashbookField>,
  isUntouchedConfirmedContent: boolean,
): CashbookAlert[] {
  const missing: CashbookAlert[] =
    !isUntouchedConfirmedContent && state.missing.includes('subAccount') ? [{ field: 'subAccount', message: SUB_ACCOUNT_MISSING_MESSAGE }] : []
  return [...missing, ...errorAlerts(editingErrors(state.errors, isUntouchedConfirmedContent), counterpart)].filter((alert) => leftFields.has(alert.field))
}

// 表の行の欄の下に出す理由（表の列の位置と文言）。列は1から数える。
export type ColumnAlert = { column: number; message: string }

// 出納帳の表の列（番号・日付・相手科目・補助科目・摘要・収入・支出・残高）での、欄の位置。
// 割合の欄は、行を離れると閉じるので、離れたあとの行では、割合の理由を支出の列の下に出す
const CASHBOOK_FIELD_COLUMNS: Record<CashbookField, number> = {
  date: 2,
  counterpart: 3,
  subAccount: 4,
  text: 5,
  income: 6,
  expense: 7,
  businessPercent: 7,
}

export function cashbookColumnAlerts(alerts: readonly CashbookAlert[]): ColumnAlert[] {
  return alerts.map((alert) => ({ column: CASHBOOK_FIELD_COLUMNS[alert.field], message: alert.message }))
}

// ---- カードの画面の行（要件定義.md 5.2） ----

const CARD_MISSING_FIELD_NAMES: Record<CardMissingField, string> = { date: '利用日', account: '勘定科目', subAccount: '補助科目', amount: '金額' }

// 引き落とし日が、利用日より前か、利用日から6か月を超えるときの理由
const PAY_DATE_OUT_OF_RANGE_MESSAGE = '引き落とし日は、利用日以後の日付で入れてください'

// 引き落とし日の欄の読めない日付・無い日付には、出納帳の日付と同じ文を出す
function cardErrorMessage(error: CardRowError): string {
  if (error.field !== 'payDate') return errorMessage(error)
  return error.error === 'outOfRange' ? PAY_DATE_OUT_OF_RANGE_MESSAGE : errorMessage({ ...error, field: 'date' })
}

// カードの行の欄の下に出す理由（欄と文言）
export type CardAlert = { field: CardField; message: string }

// カードの表の列（番号・利用日・勘定科目・補助科目・摘要・金額・引き落とし日）での、欄の位置。
// 割合の欄は、行を離れると閉じるので、離れたあとの行では、割合の理由を金額の列の下に出す
const CARD_FIELD_COLUMNS: Record<CardField, number> = { date: 2, account: 3, subAccount: 4, text: 5, amount: 6, businessPercent: 6, payDate: 7 }

function cardErrorAlerts(errors: readonly CardRowError[]): CardAlert[] {
  return errors.map((error) => ({ field: error.field, message: cardErrorMessage(error) }))
}

// 行を離れたあとの入力途中のカードの行: 足りない欄と間違いの理由を、1つにまとめて出す（出納帳の draftRowAlert と同じ決まり）
export function draftCardRowAlert(state: Pick<CardRowState, 'missing' | 'errors'>): { fields: CardField[]; alert: CardAlert | null } {
  const errors = cardErrorAlerts(state.errors)
  const fields = [...state.missing, ...errors.map((error) => error.field)].sort((a, b) => CARD_FIELD_COLUMNS[a] - CARD_FIELD_COLUMNS[b])
  if (fields.length === 0) return { fields, alert: null }
  const messages = [...(state.missing.length > 0 ? [missingMessage(state.missing, CARD_MISSING_FIELD_NAMES)] : []), ...errors.map((error) => error.message)]
  return { fields, alert: { field: fields[0], message: joinMessages(messages) } }
}

// 入力している最中のカードの行: 一度離れた欄の間違いと、選ばずに離れた補助科目の理由だけを出す（出納帳の editingRowAlerts と同じ決まり）
export function editingCardRowAlerts(state: CardRowState, leftFields: ReadonlySet<CardField>, isUntouchedConfirmedContent: boolean): CardAlert[] {
  const missing: CardAlert[] =
    !isUntouchedConfirmedContent && state.missing.includes('subAccount') ? [{ field: 'subAccount', message: SUB_ACCOUNT_MISSING_MESSAGE }] : []
  return [...missing, ...cardErrorAlerts(editingErrors(state.errors, isUntouchedConfirmedContent))].filter((alert) => leftFields.has(alert.field))
}

export function cardColumnAlerts(alerts: readonly CardAlert[]): ColumnAlert[] {
  return alerts.map((alert) => ({ column: CARD_FIELD_COLUMNS[alert.field], message: alert.message }))
}

// 振替伝票の欄の下に出す理由（欄と文言）。貸借が合わないことは、合計の下に出す（transferDifferenceMessage）。
export type TransferAlert = { position: TransferFieldPosition; message: string }

const SIDE_NAMES: Record<Side, string> = { debit: '借方', credit: '貸方' }
// 借方・貸方の理由を出す順（表の列の順）
const SIDES: readonly Side[] = ['debit', 'credit']

// 借方も貸方も入っていない行（摘要だけの行）の理由は、借方科目の欄の下に出す。
function transferMissingAlert(missing: TransferMissingField): TransferAlert {
  switch (missing.field) {
    case 'date':
      return { position: { field: 'date' }, message: '日付を入れてください' }
    case 'account':
      return { position: { field: 'account', lineIndex: missing.lineIndex, side: missing.side }, message: `${SIDE_NAMES[missing.side]}科目を入れてください` }
    case 'subAccount':
      return { position: { field: 'subAccount', lineIndex: missing.lineIndex, side: missing.side }, message: SUB_ACCOUNT_MISSING_MESSAGE }
    case 'amount':
      return { position: { field: 'amount', lineIndex: missing.lineIndex, side: missing.side }, message: '金額を入れてください' }
    case 'entry':
      return { position: { field: 'account', lineIndex: missing.lineIndex, side: 'debit' }, message: `${SIDE_NAMES.debit}科目を入れてください` }
  }
}

function transferErrorPosition(error: TransferVoucherError): TransferFieldPosition {
  switch (error.field) {
    case 'date':
      return { field: 'date' }
    case 'text':
      return { field: 'text', lineIndex: error.lineIndex }
    case 'amount':
      return { field: 'amount', lineIndex: error.lineIndex, side: error.side }
  }
}

function transferErrorAlerts(errors: readonly TransferVoucherError[]): TransferAlert[] {
  return errors.map((error) => ({ position: transferErrorPosition(error), message: errorMessage(error) }))
}

// 伝票を離れたあとの入力途中の伝票: 足りない欄と間違いの理由をすべて出す。
// unchosenTexts は、候補から選んでいない文字の残っている欄（候補の名前と全部一致する文字も含む）。選んでいない文字は入力の値に出ないので、
// 文字だけを打った行は、借方も貸方も入っていない行か、中身の無い行になる。
// - 文字のある行の「借方も貸方も入っていない行」の理由（何も打っていない借方科目の下に出る）は、出さない。
// - 候補の名前と全部一致する文字のある科目の欄には、行がどの形でも、その側の「科目を入れてください」を1つ出す（候補に無い文字の理由は withUnknownTransferTexts が足す）。
//   日付の理由のすぐ後ろに置く（最初に直す欄を、日付 → 文字の残っている欄の順にするため。withUnknownTransferTexts と同じ決まり）。
// isTypingField は、打っている途中の欄か。その欄の理由は、間違い（打ちかけの日付など）も、足りないことも、欄を離れるまで出さない（出納帳と同じ）
export function draftTransferAlerts(
  state: TransferVoucherState,
  unchosenTexts: readonly UnchosenTransferText[],
  isTypingField: (position: TransferFieldPosition) => boolean = () => false,
): TransferAlert[] {
  const exactAccounts = unchosenTexts
    .filter(({ position, isCandidateName }) => isCandidateName && position.field === 'account')
    .map(({ position }) => ({ field: 'account' as const, lineIndex: position.lineIndex, side: position.side }))
    .sort((a, b) => a.lineIndex - b.lineIndex || SIDES.indexOf(a.side) - SIDES.indexOf(b.side))
  const isExactAccount = (item: TransferMissingField): boolean =>
    item.field === 'account' && exactAccounts.some((exact) => exact.lineIndex === item.lineIndex && exact.side === item.side)
  const hasUnchosenText = (lineIndex: number): boolean => unchosenTexts.some(({ position }) => position.lineIndex === lineIndex)
  const others = state.missing.filter((item) => !isExactAccount(item) && (item.field !== 'entry' || !hasUnchosenText(item.lineIndex)))
  const missing = [...others.filter((item) => item.field === 'date'), ...exactAccounts, ...others.filter((item) => item.field !== 'date')]
  return [...missing.map(transferMissingAlert), ...transferErrorAlerts(state.errors)].filter((alert) => !isTypingField(alert.position))
}

// 入力している最中の伝票: 一度離れた欄の間違いと、選ばずに離れた補助科目の理由だけを出す（ほかの足りない欄の理由は出さない）。
// isUntouchedConfirmedContent は、入力が帳簿にある確定した伝票・ブックマークの中身のままか。
export function editingTransferAlerts(
  state: TransferVoucherState,
  isLeftField: (position: TransferFieldPosition) => boolean,
  isUntouchedConfirmedContent: boolean,
): TransferAlert[] {
  const missing = isUntouchedConfirmedContent ? [] : state.missing.filter((item) => item.field === 'subAccount').map(transferMissingAlert)
  return [...missing, ...transferErrorAlerts(editingErrors(state.errors, isUntouchedConfirmedContent))].filter((alert) => isLeftField(alert.position))
}

// 振替伝票の科目・補助科目の欄に残っている、候補から選んでいない文字。
// isCandidateName は、文字が候補の名前か KANA と全部一致するか（候補にあるのに選んでいないだけの文字）。
// isNotAllowed は、補助科目を付けられない勘定科目の、補助科目の欄か
export type UnchosenTransferText = { position: { field: 'account' | 'subAccount'; lineIndex: number; side: Side }; text: string; isCandidateName: boolean; isNotAllowed?: boolean }

function isSameTransferField(a: TransferFieldPosition, b: TransferFieldPosition): boolean {
  if (a.field === 'date' || b.field === 'date') return a.field === b.field
  if (a.field !== b.field || a.lineIndex !== b.lineIndex) return false
  return a.field === 'text' || b.field === 'text' || a.side === b.side
}

// 候補に無い文字のある欄の理由を足す。isShown は、その欄の理由を出すときか（一度離れた欄など）。
// 文字のある欄には、「入れてください」「選んでください」を重ねない。ほかの欄の理由（金額だけを入れた側の科目の「入れてください」など）は残す。
// 足す理由は、日付の理由のすぐ後ろに置く（最初に直す欄を、日付 → 文字の残っている欄の順にするため）
export function withUnknownTransferTexts(
  alerts: readonly TransferAlert[],
  unknownTexts: readonly UnchosenTransferText[],
  isShown: (position: TransferFieldPosition) => boolean,
): TransferAlert[] {
  if (unknownTexts.length === 0) return [...alerts]
  const kept = alerts.filter(({ position }) => !unknownTexts.some((unknown) => isSameTransferField(unknown.position, position)))
  const added = unknownTexts
    .filter(({ position }) => isShown(position))
    .map(({ position, text, isNotAllowed }) => ({ position, message: position.field === 'account' ? unknownAccountMessage(text) : isNotAllowed ? SUB_ACCOUNT_NOT_ALLOWED_MESSAGE : unknownSubAccountMessage(text) }))
  const isDateAlert = (alert: TransferAlert): boolean => alert.position.field === 'date'
  return [...kept.filter(isDateAlert), ...added, ...kept.filter((alert) => !isDateAlert(alert))]
}

// 貸借が合わないときの文。符号を付けない差額を前に置き、文との間は全角の空白にする。
// 振替伝票の表の合計の下と、出納帳の入力途中の振替伝票の赤い行の下で、同じ文にする（要件定義.md 5.1・5.4）
export function transferDifferenceMessage(difference: number): string {
  return `差額 ${formatAmount(Math.abs(difference))}　借方と貸方の合計を合わせてください`
}

// 出納帳の、入力途中の振替伝票の赤い行の下に出す文（要件定義.md 5.1、InputStates.dc.html の8）。
// 足りない欄の理由は、行を押して開いた伝票の欄の下に出す。
export function draftTransferRowMessage(state: TransferVoucherState): string {
  return state.difference === 0 ? '入力途中の伝票です' : transferDifferenceMessage(state.difference)
}

// 振替伝票の表の列（借方科目・補助科目・借方金額・貸方科目・補助科目・貸方金額・摘要）での、欄の位置
const TRANSFER_SIDE_COLUMNS: Record<Side, number> = { debit: 1, credit: 4 }
const TRANSFER_FIELD_OFFSETS = { account: 0, subAccount: 1, amount: 2 } as const
const TRANSFER_TEXT_COLUMN = 7

// 伝票の行の下に出す理由。日付の理由（行の外に出す）は含めない。
export function transferLineAlerts(alerts: readonly TransferAlert[], lineIndex: number): ColumnAlert[] {
  return alerts.flatMap(({ position, message }): ColumnAlert[] => {
    if (position.field === 'date' || position.lineIndex !== lineIndex) return []
    const column = position.field === 'text' ? TRANSFER_TEXT_COLUMN : TRANSFER_SIDE_COLUMNS[position.side] + TRANSFER_FIELD_OFFSETS[position.field]
    return [{ column, message }]
  })
}

// 名前が空のときに名前の欄の下に出す理由（ブックマークの設定の画面、はじめの画面の事業所の名前）。
export const NAME_MISSING_MESSAGE = '名前を入れてください'

// 事務手続の書類で、空の欄があるまま「保存」を押したときに、その欄の下に出す理由（要件定義.md 5.11）。
export const PROCEDURE_FROM_MISSING_MESSAGE = '適用する日を入れてください'
export const PROCEDURE_OPERATOR_MISSING_MESSAGE = '担当者を入れてください'
export const PROCEDURE_DEADLINE_MISSING_MESSAGE = '入力の期限を入れてください'
export const PROCEDURE_LOCATION_MISSING_MESSAGE = '保存場所を入れてください'

// ブックマークの設定の画面で、行の中身を保存できない理由（欄と文言）。判定は core の findBookmarkProblem。
// 行が無いときは、摘要だけの行と同じく、1行目の借方科目の欄の下に出す。読めない金額と先頭が式の記号の摘要は、伝票の間違いと同じ文言にする。
export function bookmarkInputAlert(problem: BookmarkProblem, state: TransferVoucherState): TransferAlert {
  switch (problem.reason) {
    case 'noLines':
      return { position: { field: 'account', lineIndex: 0, side: 'debit' }, message: `${SIDE_NAMES.debit}科目を入れてください` }
    case 'missingAccount':
      return { position: { field: 'account', ...problem.position }, message: `${SIDE_NAMES[problem.position.side]}科目を入れてください` }
    case 'unknownAccount':
      return { position: { field: 'account', ...problem.position }, message: '事業所の勘定科目に無いものがあるので保存できません' }
    case 'invalidAmount': {
      const { lineIndex, side } = problem.position
      const error = state.errors.find((item) => item.field === 'amount' && item.lineIndex === lineIndex && item.side === side)
      if (error === undefined) throw new Error('読めない金額の欄に、金額の間違いが無い')
      return { position: { field: 'amount', lineIndex, side }, message: errorMessage(error) }
    }
    case 'leadingFormulaSymbol':
      return {
        position: { field: 'text', lineIndex: problem.lineIndex },
        message: errorMessage({ field: 'text', error: 'leadingFormulaSymbol', symbol: problem.symbol }),
      }
  }
}
