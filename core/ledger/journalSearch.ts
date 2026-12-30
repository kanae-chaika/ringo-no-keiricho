// 仕訳の検索（要件定義.md 5.9「仕訳を検索」「空の欄を探す」）。
// 打った言葉を空白で区切って条件に読み、全部の条件に合う仕訳の行を出す。
// 判定は行の単位にする（1つの行で全部の条件に合う行を出す）。表は1行が仕訳の1行なので、出した行がどれも出ている条件を満たし、
// 件数と合計を、表に出した行の集まりから数えられる。
// 日付・金額・KANA の解釈は core/input の関数を使い、ここでは語の形の見分けだけを持つ。
import { isKanaOrNameEqual, isKanaOrNameIncluding, parseDateInput, parseSearchAmountInput, isTextIncluding, toDateInput } from '../input'
import { toHalfWidth } from '../input/width'
import { daysInMonth } from '../model'
import type { DraftVoucherEntry, Voucher, VoucherEntry, VoucherKind, YearFile } from '../model'
import { indexAccounts } from './names'
import type { AccountIndex } from './names'
import { isInPeriod, sortVouchers } from './period'
import type { Period } from './period'

// 日付の範囲の端。text は札に出す形（1/31 か 1月）
type SearchDateEnd = { date: string; text: string }

// 読み取った条件。tokenIndex は、空白で区切った語の位置（× で外すときに使う）
export type SearchCondition =
  | { type: 'date'; tokenIndex: number; from: string | null; to: string | null; isRange: boolean; fromText: string | null; toText: string | null }
  | { type: 'amount'; tokenIndex: number; min: number | null; max: number | null; isRange: boolean }
  | { type: 'voucherNo'; tokenIndex: number; no: number }
  | { type: 'account'; tokenIndex: number; field: 'account' | 'subAccount'; name: string; targets: SearchAccountTarget[] }
  | { type: 'word'; tokenIndex: number; text: string }

// 科目の条件の対象。subAccountId が null なら、補助科目にかかわらずその勘定科目
export type SearchAccountTarget = { accountId: string; subAccountId: string | null }

// 「空の欄を探す」で選べる欄（日付・勘定科目・補助科目・摘要・金額）
export type EmptyField = 'date' | 'account' | 'subAccount' | 'text' | 'amount'

export const EMPTY_FIELDS: readonly EmptyField[] = ['date', 'account', 'subAccount', 'text', 'amount']

// 結果の行の借方・貸方。側が無いか、科目の無い側は null
export type SearchRowSide = { accountName: string; subAccountName: string | null }

export type SearchRow = {
  voucherId: string
  kind: VoucherKind
  // 伝票の中の何行目か（1から）
  lineNo: number
  isDraft: boolean
  date: string | null
  debit: SearchRowSide | null
  credit: SearchRowSide | null
  text: string
  // 借方があれば借方の金額、無ければ貸方の金額
  amount: number | null
}

export type JournalSearchResult = {
  rows: SearchRow[]
  // 出した行の数（入力途中の行を含む）
  count: number
  // 出した行のうち、入力途中ではない行の金額の合計
  total: number
}

export type JournalSearchOptions = {
  conditions: readonly SearchCondition[]
  emptyFields: readonly EmptyField[]
  period: Period
}

// 範囲の印（波ダッシュ・全角チルダ・~・-）。日本語入力がオンのまま「-」を打つと入る「ー」「－」「−」（U+2212）も同じに扱う
const RANGE_MARK_PATTERN = /[〜～~ー－−-]/g
const TOKEN_SEPARATOR = /\s+/
const FULL_WIDTH_DIGIT_PATTERN = /[０-９]/g
const MONTH_PATTERN = /^(\d{1,2})月$/
const VOUCHER_NO_PATTERN = /^番号(\d+)$/

// 空白（全角を含む）で区切った語。空の語は捨てる
function splitTokens(query: string): string[] {
  return query.split(TOKEN_SEPARATOR).filter((token) => token !== '')
}

function toHalfWidthDigits(text: string): string {
  return toHalfWidth(text, FULL_WIDTH_DIGIT_PATTERN)
}

// 「N月」の月。形が違うか、1〜12でなければ null
function readMonth(token: string): number | null {
  const match = MONTH_PATTERN.exec(toHalfWidthDigits(token))
  if (match === null) return null
  const month = Number(match[1])
  return month >= 1 && month <= 12 ? month : null
}

function isoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

// 日付の語。「/」を含む語は parseDateInput で読み、「N月」はその月の1日〜末日にする。区切りの無い数字は日付にしない。
function readDate(token: string, year: number): { from: SearchDateEnd; to: SearchDateEnd } | null {
  if (/[/／]/.test(token)) {
    const parsed = parseDateInput(token, year)
    if (!parsed.isValid) return null
    const end = { date: parsed.date, text: toDateInput(parsed.date) }
    return { from: end, to: end }
  }
  const month = readMonth(token)
  if (month === null) return null
  const text = `${month}月`
  return { from: { date: isoDate(year, month, 1), text }, to: { date: isoDate(year, month, daysInMonth(year, month)), text } }
}

function readAmount(token: string): number | null {
  const parsed = parseSearchAmountInput(token)
  return parsed.isValid ? parsed.amount : null
}

// 範囲の印がちょうど1つある語を、日付か金額の範囲として読む。片側は空でもよい（両側とも空なら範囲にしない）
function readRange(token: string, year: number, tokenIndex: number): SearchCondition | null {
  if ((token.match(RANGE_MARK_PATTERN) ?? []).length !== 1) return null
  const [left, right] = token.split(RANGE_MARK_PATTERN)
  if (left === '' && right === '') return null

  const fromDate = left === '' ? null : readDate(left, year)
  const toDate = right === '' ? null : readDate(right, year)
  if ((left === '' || fromDate !== null) && (right === '' || toDate !== null)) {
    return {
      type: 'date',
      tokenIndex,
      from: fromDate?.from.date ?? null,
      to: toDate?.to.date ?? null,
      isRange: true,
      fromText: fromDate?.from.text ?? null,
      toText: toDate?.to.text ?? null,
    }
  }

  const min = left === '' ? null : readAmount(left)
  const max = right === '' ? null : readAmount(right)
  if ((left === '' || min !== null) && (right === '' || max !== null)) {
    return { type: 'amount', tokenIndex, min, max, isRange: true }
  }
  return null
}

// 名前か KANA が全部一致する、勘定科目・補助科目（表示していないものも含む）。勘定科目が1つでも一致すれば勘定科目の条件にする
function readAccount(token: string, year: YearFile, tokenIndex: number): SearchCondition | null {
  const accounts = year.accounts.filter((account) => isKanaOrNameEqual(account, 'name', token))
  const subAccounts = year.accounts.flatMap((account) =>
    account.subAccounts.filter((sub) => isKanaOrNameEqual(sub, 'name', token)).map((sub) => ({ account, sub })),
  )
  const targets: SearchAccountTarget[] = [
    ...accounts.map((account) => ({ accountId: account.id, subAccountId: null })),
    ...subAccounts.map(({ account, sub }) => ({ accountId: account.id, subAccountId: sub.id })),
  ]
  if (targets.length === 0) return null
  if (accounts.length > 0) return { type: 'account', tokenIndex, field: 'account', name: accounts[0].name, targets }
  return { type: 'account', tokenIndex, field: 'subAccount', name: subAccounts[0].sub.name, targets }
}

function readToken(token: string, year: YearFile, tokenIndex: number): SearchCondition {
  const range = readRange(token, year.year, tokenIndex)
  if (range !== null) return range

  const voucherNo = VOUCHER_NO_PATTERN.exec(toHalfWidthDigits(token))
  if (voucherNo !== null) return { type: 'voucherNo', tokenIndex, no: Number(voucherNo[1]) }

  const date = readDate(token, year.year)
  if (date !== null) {
    return { type: 'date', tokenIndex, from: date.from.date, to: date.to.date, isRange: false, fromText: date.from.text, toText: date.to.text }
  }

  const amount = readAmount(token)
  if (amount !== null) return { type: 'amount', tokenIndex, min: amount, max: amount, isRange: false }

  return readAccount(token, year, tokenIndex) ?? { type: 'word', tokenIndex, text: token }
}

// 打った言葉を、条件に読む（打った順）
export function parseSearchQuery(query: string, year: YearFile): SearchCondition[] {
  return splitTokens(query).map((token, index) => readToken(token, year, index))
}

// その位置の語を除いた言葉。残りの語は半角の空白でつなぐ
export function removeSearchToken(query: string, tokenIndex: number): string {
  return splitTokens(query)
    .filter((_, index) => index !== tokenIndex)
    .join(' ')
}

type SearchEntry = VoucherEntry | DraftVoucherEntry
type SearchLine = { debit: SearchEntry | null; credit: SearchEntry | null; text: string }

// 行が1つも無い伝票（入力途中だけ）も、空の行1つとして空の欄を探せるようにする
const EMPTY_LINE: SearchLine = { debit: null, credit: null, text: '' }

function linesOf(voucher: Voucher): SearchLine[] {
  const lines = voucher.lines as SearchLine[]
  return lines.length === 0 ? [EMPTY_LINE] : lines
}

function sidesOf(line: SearchLine): SearchEntry[] {
  return [line.debit, line.credit].filter((entry): entry is SearchEntry => entry !== null)
}

function sideAmountsOf(line: SearchLine): (number | null)[] {
  return sidesOf(line).map((entry) => entry.amount)
}

function isInRange(value: number | string, min: number | string | null, max: number | string | null): boolean {
  return (min === null || value >= min) && (max === null || value <= max)
}

function isMatchingCondition(voucher: Voucher, line: SearchLine, condition: SearchCondition, index: AccountIndex): boolean {
  switch (condition.type) {
    case 'date':
      return voucher.date !== null && isInRange(voucher.date, condition.from, condition.to)
    case 'amount':
      return sidesOf(line).some((entry) => entry.amount !== null && isInRange(entry.amount, condition.min, condition.max))
    case 'voucherNo':
      return voucher.no === condition.no
    case 'account':
      return sidesOf(line).some((entry) =>
        condition.targets.some(
          (target) => entry.accountId === target.accountId && (target.subAccountId === null || entry.subAccountId === target.subAccountId),
        ),
      )
    case 'word':
      return isTextIncluding(line.text, condition.text) || sidesOf(line).some((entry) => isEntryIncludingWord(entry, condition.text, index))
  }
}

// 側の勘定科目・補助科目の名前と KANA に、言葉を含むか。名前と KANA は年度の科目の一覧から引く
function isEntryIncludingWord(entry: SearchEntry, word: string, index: AccountIndex): boolean {
  if (entry.accountId === null) return false
  if (isKanaOrNameIncluding(index.account(entry.accountId), 'name', word)) return true
  if (entry.subAccountId === null) return false
  return isKanaOrNameIncluding(index.subAccount(entry.accountId, entry.subAccountId), 'name', word)
}

// 欄が空か。見落としが出ない側で決める（側の無い行は、勘定科目も補助科目も空とする。補助科目の無い勘定科目も、補助科目が空とする）
function isFieldEmpty(voucher: Voucher, line: SearchLine, field: EmptyField): boolean {
  switch (field) {
    case 'date':
      return voucher.date === null
    case 'account':
      return line.debit === null || line.credit === null || line.debit.accountId === null || line.credit.accountId === null
    case 'subAccount':
      return line.debit === null || line.credit === null || line.debit.subAccountId === null || line.credit.subAccountId === null
    case 'text':
      return line.text.trim() === ''
    case 'amount': {
      const amounts = sideAmountsOf(line)
      return amounts.length === 0 || amounts.includes(null)
    }
  }
}

function rowSide(entry: SearchEntry | null, index: AccountIndex): SearchRowSide | null {
  if (entry === null || entry.accountId === null) return null
  return {
    accountName: index.account(entry.accountId).name,
    subAccountName: entry.subAccountId === null ? null : index.subAccount(entry.accountId, entry.subAccountId).name,
  }
}

// 全部の条件と、選んだ空の欄のどれにも合う行を、並び順（日付順）で出す。
// 入力途中の伝票は、空の欄を1つ以上選んでいるときだけ入れる。
export function searchJournal(year: YearFile, options: JournalSearchOptions): JournalSearchResult {
  const index = indexAccounts(year)
  const isDraftIncluded = options.emptyFields.length > 0
  const vouchers = sortVouchers(year.vouchers.filter((voucher) => (isDraftIncluded || !voucher.draft) && isInPeriod(voucher, options.period)))
  const rows = vouchers.flatMap((voucher) =>
    linesOf(voucher).flatMap((line, lineIndex): SearchRow[] => {
      const isMatched =
        options.conditions.every((condition) => isMatchingCondition(voucher, line, condition, index)) &&
        options.emptyFields.every((field) => isFieldEmpty(voucher, line, field))
      if (!isMatched) return []
      return [
        {
          voucherId: voucher.id,
          kind: voucher.kind,
          lineNo: lineIndex + 1,
          isDraft: voucher.draft,
          date: voucher.date,
          debit: rowSide(line.debit, index),
          credit: rowSide(line.credit, index),
          text: line.text,
          amount: line.debit !== null ? line.debit.amount : (line.credit?.amount ?? null),
        },
      ]
    }),
  )
  const total = rows.reduce((sum, row) => (row.isDraft || row.amount === null ? sum : sum + row.amount), 0)
  return { rows, count: rows.length, total }
}
