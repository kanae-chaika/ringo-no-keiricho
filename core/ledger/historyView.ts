// 訂正・削除の履歴の見せ方（要件定義.md 5.10、docs/design/Rireki.dc.html）。
// 種類・方法の言葉、日時の形、変更前・変更後の行を、ここ1か所で作る。画面と CSV は、同じ行から作る（画面と CSV がずれないため）。
// 画面がするのは、日付を M/D にすることと、金額をカンマ区切りにすることだけ。
import type { HistoryCause, YearFile } from '../model'
import { formatCsvDate } from '../io/csv'
import { parseDateInputWithYear, readYearMonthDay } from '../input'
import { toHalfWidth } from '../input/width'
import type { DateFieldError } from './entryInput'
import { buildHistoryRows } from './historyRows'
import type { HistoryDateFilter, HistoryRow, HistoryVoucherContent, HistoryVoucherEntry } from './historyRows'

// 無い側・空にした欄に出す印（見本の「（なし）」）
export const HISTORY_NONE = '（なし）'

const KIND_TEXTS: Record<HistoryRow['type'], string> = {
  correction: '訂正',
  deletion: '削除',
  restoration: '復元',
  opening: '開始残高',
  accountName: '名前の変更',
  yearClose: '帳簿の確定',
  yearReopen: '確定の解除',
}

const CAUSE_TEXTS: Record<HistoryCause, string> = {
  input: '入力',
  undo: '取り消し',
  redo: 'やり直し',
  auto: '自動',
  restoreBackup: 'バックアップ',
  import: '取り込み',
  conflict: '上書き',
}

// 種類（5.10 の表）
export function historyKindText(row: HistoryRow): string {
  return KIND_TEXTS[row.type]
}

// 方法（5.10 の表）
export function historyCauseText(cause: HistoryCause): string {
  return CAUSE_TEXTS[cause]
}

// 保存した日時の文字の数字をそのまま使う（操作した日の絞り込みも、日時の文字の先頭10文字で比べるため）。
function dateTimeParts(at: string) {
  return { year: at.slice(0, 4), month: at.slice(5, 7), day: at.slice(8, 10), hour: Number(at.slice(11, 13)), minute: at.slice(14, 16) }
}

// 画面の操作した日時（2026/1/9 9:40）。月・日・時は0で埋めない
export function formatHistoryDateTime(at: string): string {
  const { year, month, day, hour, minute } = dateTimeParts(at)
  return `${year}/${Number(month)}/${Number(day)} ${hour}:${minute}`
}

// CSV の操作した日時。日付の部分は 5.6「CSV の書き出し」の形（2026/01/09 9:40）
export function formatHistoryCsvDateTime(at: string): string {
  const { year, month, day, hour, minute } = dateTimeParts(at)
  return `${year}/${month}/${day} ${hour}:${minute}`
}

// 変更前・変更後の欄の、名前の部分。変わった所だけを太字にするため、部分ごとに変わったかを持つ
export type HistoryNamePart = { text: string; isChanged: boolean }

// 変更前・変更後の欄の1行。
// heading は左の見出し。日付の行は日付（保存形式。空にした日付は null）、伝票の借方・貸方の行は「借方」「貸方」、開始残高・名前の行は無い（null）。
// 札（入力途中・決算整理）は日付の行だけが持つ。amount は金額の無い行で null、金額の欄を空にした行では value が null。
export type HistoryContentLine = {
  heading: { type: 'date'; date: string | null; isChanged: boolean } | { type: 'side'; text: '借方' | '貸方' } | null
  tags: string[]
  name: HistoryNamePart[]
  amount: { value: number | null; isChanged: boolean } | null
}

const NONE_LINE: HistoryContentLine = { heading: null, tags: [], name: [{ text: HISTORY_NONE, isChanged: false }], amount: null }

function entryName(entry: HistoryVoucherEntry): string {
  if (entry.accountName === null) return HISTORY_NONE
  return entry.subAccountName === null ? entry.accountName : `${entry.accountName} / ${entry.subAccountName}`
}

function entryLine(side: '借方' | '貸方', entry: HistoryVoucherEntry, memo: HistoryNamePart | null): HistoryContentLine {
  const name = { text: entryName(entry), isChanged: entry.isAccountChanged || entry.isSubAccountChanged }
  return {
    heading: { type: 'side', text: side },
    tags: [],
    name: memo === null ? [name] : [name, memo],
    amount: { value: entry.amount, isChanged: entry.isAmountChanged },
  }
}

// 伝票の行（order「人が決めたこと」2）: 日付の行 → 借方を伝票の行の順に全部 → 貸方を伝票の行の順に全部。
// 1行目の摘要は日付の行に出す。2行目より後の摘要は、空でなく1行目と違うときだけ、その行の科目名（借方が無ければ貸方）の後ろに「（摘要）」で添える。
// 借方も貸方も無い行の摘要は、見出しを付けずに、貸方の行のあとに「（摘要）」だけを出す（伝票の行の順）。
function voucherLines(content: HistoryVoucherContent | null): HistoryContentLine[] {
  if (content === null) return [NONE_LINE]
  const firstText = content.lines[0]?.text ?? ''
  const tags = [...(content.isDraft ? ['入力途中'] : []), ...(content.isClosing ? ['決算整理'] : [])]
  const dateLine: HistoryContentLine = {
    heading: { type: 'date', date: content.date, isChanged: content.isDateChanged },
    tags,
    name: [{ text: firstText, isChanged: content.lines[0]?.isTextChanged ?? false }],
    amount: null,
  }
  const debits: HistoryContentLine[] = []
  const credits: HistoryContentLine[] = []
  const memoOnlyLines: HistoryContentLine[] = []
  content.lines.forEach((line, index) => {
    const hasMemo = index > 0 && line.text !== '' && line.text !== firstText
    const memo = hasMemo ? { text: `（${line.text}）`, isChanged: line.isTextChanged } : null
    if (line.debit !== null) debits.push(entryLine('借方', line.debit, memo))
    if (line.credit !== null) credits.push(entryLine('貸方', line.credit, line.debit === null ? memo : null))
    if (line.debit === null && line.credit === null && memo !== null) memoOnlyLines.push({ heading: null, tags: [], name: [memo], amount: null })
  })
  return [dateLine, ...debits, ...credits, ...memoOnlyLines]
}

// 開始残高・名前の名前。補助科目は「親 / 名前」
function accountName(name: string, parentName: string | null): string {
  return parentName === null ? name : `${parentName} / ${name}`
}

// 変更前・変更後の欄の行。年度の確定・確定の解除は、どちらも空
export function historyContentLines(row: HistoryRow): { before: HistoryContentLine[]; after: HistoryContentLine[] } {
  switch (row.type) {
    case 'correction':
    case 'deletion':
    case 'restoration':
      return { before: voucherLines(row.before), after: voucherLines(row.after) }
    case 'opening': {
      const isNameChanged = row.before.name !== row.after.name
      const isAmountChanged = row.before.opening !== row.after.opening
      const line = (name: string, opening: number): HistoryContentLine => ({
        heading: null,
        tags: [],
        name: [{ text: accountName(name, row.parentName), isChanged: isNameChanged }],
        amount: { value: opening, isChanged: isAmountChanged },
      })
      return { before: [line(row.before.name, row.before.opening)], after: [line(row.after.name, row.after.opening)] }
    }
    case 'accountName': {
      const isChanged = row.before.name !== row.after.name
      const line = (name: string): HistoryContentLine => ({ heading: null, tags: [], name: [{ text: accountName(name, row.parentName), isChanged }], amount: null })
      return { before: [line(row.before.name)], after: [line(row.after.name)] }
    }
    case 'yearClose':
    case 'yearReopen':
      return { before: [], after: [] }
  }
}

// ---- CSV（5.10、5.6「CSV の書き出し」、order「人が決めたこと」3） ----

const CSV_HEADER = ['操作した日時', '番号', '種類', '方法', '変更前', '変更後']

// CSV の日付（5.6 の形。年を付ける）
function csvDate(date: string | null): string {
  return date === null ? HISTORY_NONE : formatCsvDate(date)
}

function csvHeading(heading: HistoryContentLine['heading']): string {
  if (heading === null) return ''
  return heading.type === 'date' ? csvDate(heading.date) : heading.text
}

// 1行の中は半角スペースで区切る。札は日付の後ろ。金額はカンマ無し。
function csvLine(line: HistoryContentLine): string {
  const amount = line.amount === null ? '' : line.amount.value === null ? HISTORY_NONE : String(line.amount.value)
  const name = line.name.map((part) => part.text).join('')
  return [csvHeading(line.heading), ...line.tags, name, amount].filter((part) => part !== '').join(' ')
}

// 変更前・変更後のセル。画面の行を、LF の改行でつなぐ
function csvContent(lines: HistoryContentLine[]): string {
  return lines.map(csvLine).join('\n')
}

// 書き出す CSV の値。はじめの行は列の名前、そのあとは履歴1件を1行にする（rows の並びのまま）
export function buildHistoryCsvRows(rows: readonly HistoryRow[]): string[][] {
  return [
    CSV_HEADER,
    ...rows.map((row) => {
      const { before, after } = historyContentLines(row)
      return [
        formatHistoryCsvDateTime(row.at),
        row.no === null ? '' : String(row.no),
        historyKindText(row),
        historyCauseText(row.cause),
        csvContent(before),
        csvContent(after),
      ]
    }),
  ]
}

// ---- 絞り込み ----

// 番号の欄の値（order「人が決めたこと」4）。前後の空白（全角を含む）は除き、全角数字は半角に直す。数字として読めない値は、どの番号にも合わない
export type HistoryNoInput = { type: 'none' } | { type: 'no'; no: number } | { type: 'unreadable' }

const FULL_WIDTH_DIGIT_PATTERN = /[０-９]/g

export function readHistoryNoInput(text: string): HistoryNoInput {
  const trimmed = text.trim()
  if (trimmed === '') return { type: 'none' }
  const digits = toHalfWidth(trimmed, FULL_WIDTH_DIGIT_PATTERN)
  return /^\d+$/.test(digits) ? { type: 'no', no: Number(digits) } : { type: 'unreadable' }
}

// 画面の絞り込みの条件。日付は一覧に効いている条件（historyDateFilterOf の結果）、番号は欄の文字のまま
export type HistoryCondition = { operatedDate: HistoryDateFilter; voucherDate: HistoryDateFilter; noText: string }

// 条件に合う履歴の行（画面の一覧と、印刷・PDF の紙が使う）。番号の欄が数字として読めないときは、どの番号にも合わないので0件
export function historyRowsOf(year: YearFile, condition: HistoryCondition): HistoryRow[] {
  const no = readHistoryNoInput(condition.noText)
  if (no.type === 'unreadable') return []
  return buildHistoryRows(year, { operatedDate: condition.operatedDate, voucherDate: condition.voucherDate, no: no.type === 'no' ? no.no : null })
}

export type HistoryYearMonth = { year: number; month: number }

function yearMonthOf(date: string): HistoryYearMonth {
  return { year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) }
}

function compareYearMonth(a: HistoryYearMonth, b: HistoryYearMonth): number {
  return a.year - b.year || a.month - b.month
}

// 操作した日の「月ごと」で移れる範囲（order「人が決めたこと」1）。最も古い履歴の月から今日の月まで。履歴が無ければ今日の月だけ。
// 時計がずれて、履歴が今日より新しいときも範囲が空にならないよう、始まりは最も古い履歴の月と今日の月の早いほう。today は保存形式の日付。
export function historyOperatedMonthRange(year: YearFile, today: string): { first: HistoryYearMonth; last: HistoryYearMonth } {
  const last = yearMonthOf(today)
  const first = year.history.map((entry) => yearMonthOf(entry.at)).reduce((earliest, item) => (compareYearMonth(item, earliest) < 0 ? item : earliest), last)
  return { first, last }
}

// 「操作した日」「取引の日付」で選んでいるもの。期間は、2つの日付の欄に入れたままの文字で持つ（年付きの形も読む）
export type HistoryDateChoice = { type: 'all' } | ({ type: 'month' } & HistoryYearMonth) | { type: 'range'; fromText: string; toText: string }

// 選んでいるものから、絞り込みの条件を作る。期間は、両方の欄に正しい日付が入るまでは絞り込まない（order「人が決めたこと」1）。
// 始めの日が終わりの日より後なら、どの日付も合わない条件のまま返す（0件になる）。year は年の無い日付の年（年度）
export function historyDateFilterOf(choice: HistoryDateChoice, year: number): HistoryDateFilter {
  switch (choice.type) {
    case 'all':
      return { type: 'all' }
    case 'month':
      return { type: 'month', year: choice.year, month: choice.month }
    case 'range': {
      const from = parseDateInputWithYear(choice.fromText, year)
      const to = parseDateInputWithYear(choice.toText, year)
      return from.isValid && to.isValid ? { type: 'range', from: from.date, to: to.date } : { type: 'all' }
    }
  }
}

// 期間の日付の欄の下に出す理由。存在しない日付（月か日が無い）だけを理由にする。
// 空の欄と、形の違う入力は、理由を出さず、その日付で絞り込まないだけにする（新しい文言を作らないため）
export function historyDateFieldError(text: string, year: number): DateFieldError | null {
  const result = parseDateInputWithYear(text, year)
  if (result.isValid || result.error === 'empty' || result.error === 'invalidFormat') return null
  const parts = readYearMonthDay(text, year)
  if (parts === null) throw new Error(`年・月・日を読めない日付の入力に ${result.error} が出た: ${text}`)
  if (result.error === 'invalidMonth') return { field: 'date', error: 'invalidMonth', month: parts.month }
  return { field: 'date', error: 'invalidDay', month: parts.month, day: parts.day }
}
