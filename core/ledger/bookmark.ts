// ブックマーク（振替伝票のひな型。保存形式.md 3.3）と、振替伝票の入力の行き来。
import { leadingFormulaSymbol, parseAmountInput } from '../input'
import type { Bookmark, BookmarkEntry, OfficeFile, Side, YearFile } from '../model'
import { indexAccounts } from './names'
import { hasTransferLineContent, isTransferEntryUsed, transferEntryInputFrom } from './transferInput'
import type { TransferEntryInput, TransferEntryPosition, TransferLineInput, TransferVoucherInput } from './transferInput'

// 名前のほかに、入力をブックマークにできない理由。
export type BookmarkInputRejection = 'noLines' | 'invalidAmount' | 'missingAccount' | 'unknownAccount'

// ブックマークにできない理由。
export type BookmarkRejection = 'emptyName' | BookmarkInputRejection

export type BookmarkContentResult = { ok: true; content: Omit<Bookmark, 'id'> } | { ok: false; reason: BookmarkRejection }

const SIDES: readonly Side[] = ['debit', 'credit']

type AccountReference = { accountId: string; subAccountId: string | null }
type AccountList = readonly { id: string; subAccounts: readonly { id: string }[] }[]

function isListed(accounts: AccountList, { accountId, subAccountId }: AccountReference): boolean {
  const account = accounts.find((item) => item.id === accountId)
  return account !== undefined && (subAccountId === null || account.subAccounts.some((sub) => sub.id === subAccountId))
}

function entryRejection(accounts: AccountList, entry: TransferEntryInput): 'missingAccount' | 'unknownAccount' | null {
  const { accountId, subAccountId } = entry
  if (accountId === null) return 'missingAccount'
  return isListed(accounts, { accountId, subAccountId }) ? null : 'unknownAccount'
}

function bookmarkEntry(entry: TransferEntryInput): BookmarkEntry | null {
  if (entry.accountId === null) return null
  const result = parseAmountInput(entry.amountInput)
  return { accountId: entry.accountId, subAccountId: entry.subAccountId, amount: result.isValid ? result.amount : null }
}

// 科目も金額も無いまま保存された側（isSavedBlank）は、ブックマークでは使っていない側として扱う。
function asBookmarkLine(line: TransferLineInput): TransferLineInput {
  const asEntered = (entry: TransferEntryInput): TransferEntryInput => ({ ...entry, isSavedBlank: false })
  return { ...line, debit: asEntered(line.debit), credit: asEntered(line.credit) }
}

// ブックマークに入れる行。
function bookmarkLines(input: TransferVoucherInput): TransferLineInput[] {
  return input.lines.map(asBookmarkLine).filter(hasTransferLineContent)
}

// 入力をブックマークにできない理由と、その理由を出す欄の位置。position は、空の行も数えた入力の行の番号で持つ。
export type BookmarkInputProblem =
  | { reason: 'noLines' }
  | { reason: Exclude<BookmarkInputRejection, 'noLines'>; position: TransferEntryPosition }

// 名前のほかに、入力をブックマークにできない理由と、その欄の位置。できるなら null。
// 金額の読めない欄を、科目の欄より先に見る。
export function findBookmarkInputProblem(office: OfficeFile, input: TransferVoucherInput): BookmarkInputProblem | null {
  const lines = input.lines.map((line, lineIndex) => ({ line: asBookmarkLine(line), lineIndex })).filter(({ line }) => hasTransferLineContent(line))
  if (lines.length === 0) return { reason: 'noLines' }

  const entries = lines.flatMap(({ line, lineIndex }) =>
    SIDES.map((side) => ({ entry: line[side], position: { lineIndex, side } })).filter(({ entry }) => isTransferEntryUsed(entry)),
  )

  const invalid = entries.find(({ entry }) => {
    const result = parseAmountInput(entry.amountInput)
    return !result.isValid && result.error !== 'empty'
  })
  if (invalid !== undefined) return { reason: 'invalidAmount', position: invalid.position }
  for (const { entry, position } of entries) {
    const reason = entryRejection(office.accounts, entry)
    if (reason !== null) return { reason, position }
  }
  return null
}

// ブックマークの追加と変更で共通の、行の中身をブックマークにできない理由と、その理由を出す欄の位置。
// 中身の形の理由に、先頭が式の記号の摘要（振替伝票の表と同じ扱い。要件定義.md 4章「確定と間違い」・5.4）を足したもの。symbol は入れた記号。
export type BookmarkProblem = BookmarkInputProblem | { reason: 'leadingFormulaSymbol'; lineIndex: number; symbol: string }

// 名前のほかに、行の中身をブックマークにできない理由と、その欄の位置。できるなら null。追加と変更の両方に使う。
// 中身の形の理由を先に見て、無ければ、中身のある行の摘要の先頭の記号を見る。
export function findBookmarkProblem(office: OfficeFile, input: TransferVoucherInput): BookmarkProblem | null {
  const problem = findBookmarkInputProblem(office, input)
  if (problem !== null) return problem
  for (const [lineIndex, line] of input.lines.entries()) {
    if (!hasTransferLineContent(asBookmarkLine(line))) continue
    const symbol = leadingFormulaSymbol(line.text)
    if (symbol !== null) return { reason: 'leadingFormulaSymbol', lineIndex, symbol }
  }
  return null
}

// 名前のほかに、入力をブックマークにできない、中身の形の理由。できるなら null。
// ブックマークの中身の組み立てに使う。先頭が式の記号の摘要は見ない（設定の画面で、記号の摘要のブックマークを中身を変えずに保存できるようにするため）。
export function bookmarkInputRejection(office: OfficeFile, input: TransferVoucherInput): BookmarkInputRejection | null {
  const problem = findBookmarkInputProblem(office, input)
  return problem === null ? null : problem.reason
}

// 入力から作るブックマークの中身。日付・決算整理・科目の名前は持たない。空の金額は null のまま入れる。
export function buildBookmarkContent(office: OfficeFile, name: string, input: TransferVoucherInput): BookmarkContentResult {
  if (name.trim() === '') return { ok: false, reason: 'emptyName' }
  const reason = bookmarkInputRejection(office, input)
  if (reason !== null) return { ok: false, reason }
  const lines = bookmarkLines(input)
  return {
    ok: true,
    content: { name, lines: lines.map((line) => ({ debit: bookmarkEntry(line.debit), credit: bookmarkEntry(line.credit), text: line.text })) },
  }
}

// ブックマークから作る、新しい伝票の入力。日付は空で始める。
// 年度のファイルに無い科目・補助科目の側は、科目を選んでいない状態にする（無い科目を指す伝票は作れないため）。
export function transferInputFromBookmark(year: YearFile, bookmark: Bookmark, isClosing: boolean): TransferVoucherInput {
  return bookmarkInput(bookmark, isClosing, (entry) =>
    entry === null || isListed(year.accounts, entry) ? entry : { accountId: null, subAccountId: null, amount: entry.amount },
  )
}

// ブックマークの中身を変える画面の、初めの入力。保存してある科目・補助科目をそのまま写す（参照先は office.json の科目。保存形式.md 3.3）。
export function bookmarkContentInput(bookmark: Bookmark): TransferVoucherInput {
  return bookmarkInput(bookmark, false, (entry) => entry)
}

// ブックマークを追加する画面の、初めの入力。出している伝票の行だけを写す（日付と決算整理は、ブックマークに無い）。
// 事業所のファイルに無い科目・補助科目の側は、科目を選んでいない状態にする（無い科目を指すブックマークは作れないため）。
export function newBookmarkInput(office: OfficeFile, input: TransferVoucherInput): TransferVoucherInput {
  const entryOf = (entry: TransferEntryInput): TransferEntryInput => {
    const { accountId, subAccountId } = entry
    const canKeep = accountId === null || isListed(office.accounts, { accountId, subAccountId })
    return { ...entry, isSavedBlank: false, ...(canKeep ? {} : { accountId: null, subAccountId: null }) }
  }
  return {
    dateInput: '',
    isClosing: false,
    lines: input.lines.map((line) => ({ ...line, debit: entryOf(line.debit), credit: entryOf(line.credit), isSaved: false })),
  }
}

type EntrySource = Parameters<typeof transferEntryInputFrom>[0]

function bookmarkInput(bookmark: Bookmark, isClosing: boolean, sourceOf: (entry: BookmarkEntry | null) => EntrySource): TransferVoucherInput {
  const entryInput = (entry: BookmarkEntry | null): TransferEntryInput => transferEntryInputFrom(sourceOf(entry))
  return {
    dateInput: '',
    isClosing,
    lines: bookmark.lines.map((line) => ({ debit: entryInput(line.debit), credit: entryInput(line.credit), text: line.text, isSaved: false })),
  }
}

// ブックマークの名前の初めの値。1行目の摘要、空なら1行目の借方科目の名前、どちらも無ければ空。
export function defaultBookmarkName(input: TransferVoucherInput, year: YearFile): string {
  const first = input.lines.at(0)
  // 日付だけで保存した伝票を入力に戻すと、行が1つも無い
  if (first === undefined) return ''
  if (first.text.trim() !== '') return first.text
  return first.debit.accountId === null ? '' : indexAccounts(year).account(first.debit.accountId).name
}

// ブックマークを、並びの中の別の位置へ動かした一覧（保存形式.md 3.3。配列の順が一覧の並び順）。
// gapIndex は、元の並びの行と行の間の位置（0がいちばん上、件数がいちばん下）。
// 動かないとき（今と同じ位置、一覧に無い ID、範囲の外の位置）は、渡された一覧をそのまま返す。渡された一覧は書き換えない。
export function moveBookmark(bookmarks: Bookmark[], bookmarkId: string, gapIndex: number): Bookmark[] {
  const from = bookmarks.findIndex((bookmark) => bookmark.id === bookmarkId)
  if (from === -1 || gapIndex < 0 || gapIndex > bookmarks.length || gapIndex === from || gapIndex === from + 1) return bookmarks
  const moving = bookmarks[from]
  const rest = bookmarks.filter((_, index) => index !== from)
  const to = gapIndex > from ? gapIndex - 1 : gapIndex
  return [...rest.slice(0, to), moving, ...rest.slice(to)]
}

function isSameBookmarkEntry(a: BookmarkEntry | null, b: BookmarkEntry | null): boolean {
  if (a === null || b === null) return a === b
  return a.accountId === b.accountId && a.subAccountId === b.subAccountId && a.amount === b.amount
}

// ブックマークの中身（名前と行）が同じか。同じ中身への変更では、帳簿を変えず、取り消しにも積まない。
export function isSameBookmarkContent(a: Omit<Bookmark, 'id'>, b: Omit<Bookmark, 'id'>): boolean {
  if (a.name !== b.name || a.lines.length !== b.lines.length) return false
  return a.lines.every((line, index) => {
    const other = b.lines[index]
    return line.text === other.text && isSameBookmarkEntry(line.debit, other.debit) && isSameBookmarkEntry(line.credit, other.credit)
  })
}
