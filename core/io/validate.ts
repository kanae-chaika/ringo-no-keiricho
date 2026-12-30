// 事業所のファイルと年度のファイルの検査（保存形式.md 2章〜4章）。
// 満たさない点を全部まとめて返す。文書に決まりが書かれていない点は調べない（order 61〜66行）。
import { ASSET_TYPES, DEPRECIATION_METHODS, OFFICE_FILE_FORMAT, YEAR_FILE_FORMAT } from '../model'
import type { Card, Filing, HolidayRule, OpeningMode, PayMonthOffset, YearStatus } from '../model'
import { resolveReference } from './accountIndex'
import type { AccountIndex } from './accountIndex'
import { toReader } from './checks'
import type { FieldReader } from './checks'
import { validateHeader } from './header'
import type { FileIssue } from './issue'
import { AMOUNT_UP_TO_MAX, BUSINESS_PERCENT, DAY_OF_MONTH, DRAFT_BUSINESS_PERCENT, LAST_VOUCHER_NO, PERCENT, USEFUL_LIFE } from './ranges'
import { validateAccounts } from './validateAccounts'
import { validateHistory } from './validateHistory'
import { validateVouchers } from './validateVouchers'

const FILINGS = ['blue', 'white'] as const satisfies readonly Filing[]
const YEAR_STATUSES = ['open', 'closed'] as const satisfies readonly YearStatus[]
const OPENING_MODES = ['manual', 'followPrevious', 'fixed'] as const satisfies readonly OpeningMode[]
const PAY_FROM_TYPES = ['book', 'private'] as const satisfies readonly Card['payFrom']['type'][]
const PAY_MONTH_OFFSETS = [0, 1, 2] as const satisfies readonly PayMonthOffset[]
const HOLIDAY_RULES = ['next', 'prev'] as const satisfies readonly HolidayRule[]

// 帳簿にない口座のカードで null の項目（3.4）。
const PRIVATE_CARD_NULL_KEYS = ['unpaidSubAccountId', 'closingDay', 'payMonthOffset', 'payDay', 'holidayRule']

// accountId・subAccountId の組が、科目の一覧にあるかを調べる。
// subAccountId の型が壊れているときは、科目だけを調べる。科目の一覧が壊れていれば調べない。
function checkReference(reader: FieldReader, index: AccountIndex | undefined, accountId: string | undefined, subAccountId: string | null | undefined): void {
  if (index === undefined || accountId === undefined) return
  resolveReference(reader.issues, index, accountId, subAccountId === undefined ? null : subAccountId, {
    accountId: reader.pathOf('accountId'),
    subAccountId: reader.pathOf('subAccountId'),
  })
}

function validateDescriptions(root: FieldReader): void {
  for (const description of root.objectArray('descriptions') ?? []) {
    if (description === undefined) continue
    description.string('id')
    description.string('text')
    description.string('kana')
  }
}

// ブックマーク（3.3）。行の形は伝票の行と同じだが、科目の名前を持たず、金額は null でもよい。
function validateBookmarks(root: FieldReader, index: AccountIndex | undefined): void {
  for (const bookmark of root.objectArray('bookmarks') ?? []) {
    if (bookmark === undefined) continue
    bookmark.string('id')
    bookmark.string('name')
    for (const line of bookmark.objectArray('lines') ?? []) {
      if (line === undefined) continue
      line.string('text')
      for (const side of ['debit', 'credit']) {
        const entry = line.objectOrNull(side)
        if (entry === null || entry === undefined) continue
        const accountId = entry.string('accountId')
        const subAccountId = entry.stringOrNull('subAccountId')
        entry.integerOrNull('amount', AMOUNT_UP_TO_MAX)
        checkReference(entry, index, accountId, subAccountId)
      }
    }
  }
}

// カード（3.4）。payFrom.type で、締め日などを持つか null かが決まる。
function validateCards(root: FieldReader, index: AccountIndex | undefined): void {
  for (const card of root.objectArray('cards') ?? []) {
    if (card === undefined) continue
    card.string('id')
    card.string('name')
    const payFrom = card.object('payFrom')
    const type = payFrom?.oneOf('type', PAY_FROM_TYPES)
    if (payFrom === undefined || type === undefined) continue

    if (type === 'private') {
      for (const key of PRIVATE_CARD_NULL_KEYS) card.nullValue(key, '帳簿にない口座のカードでは null です')
      continue
    }

    const unpaidSubAccountId = card.string('unpaidSubAccountId')
    if (index !== undefined && unpaidSubAccountId !== undefined) {
      if (!index.subAccountNames.has(unpaidSubAccountId)) {
        card.addIssue('unknownSubAccount', 'unpaidSubAccountId', `科目の一覧に無い補助科目の ID です（${unpaidSubAccountId}）`)
      } else if (!index.unpaidSubAccountIds.has(unpaidSubAccountId)) {
        card.addIssue('notUnpaidSubAccount', 'unpaidSubAccountId', `未払金の科目の補助科目ではありません（${unpaidSubAccountId}）`)
      }
    }
    card.integer('closingDay', DAY_OF_MONTH)
    card.oneOf('payMonthOffset', PAY_MONTH_OFFSETS)
    card.integer('payDay', DAY_OF_MONTH)
    card.oneOf('holidayRule', HOLIDAY_RULES)
    // 引き落とし口座の科目は必須。補助科目のない口座なら subAccountId だけ null。
    const accountId = payFrom.string('accountId')
    const subAccountId = payFrom.stringOrNull('subAccountId')
    checkReference(payFrom, index, accountId, subAccountId)
  }
}

// 按分の割合（3.5、4.5）。
function validateAllocations(root: FieldReader, index: AccountIndex | undefined): void {
  for (const allocation of root.objectArray('allocations') ?? []) {
    if (allocation === undefined) continue
    allocation.string('id')
    const accountId = allocation.string('accountId')
    const subAccountId = allocation.stringOrNull('subAccountId')
    allocation.integer('businessPercent', PERCENT)
    checkReference(allocation, index, accountId, subAccountId)
  }
}

// カードの利用（4.4）。cardId は年度のファイルの中だけでは確かめられないので調べない（order 49行）。
function validateCardUses(root: FieldReader, index: AccountIndex | undefined): void {
  for (const cardUse of root.objectArray('cardUses') ?? []) {
    if (cardUse === undefined) continue
    cardUse.string('id')
    cardUse.string('cardId')
    // 入力途中の行では、日付・科目の ID・金額が null でもよい（伝票と同じ）。
    // draft が壊れているときは、入力途中かが分からないので null を許す側で調べる（draft 自体の失敗は出る）。
    const isConfirmed = cardUse.boolean('draft') === false
    if (isConfirmed) cardUse.date('date')
    else cardUse.dateOrNull('date')
    const accountId = isConfirmed ? cardUse.string('accountId') : cardUse.stringOrNull('accountId')
    const subAccountId = cardUse.stringOrNull('subAccountId')
    cardUse.string('text')
    if (isConfirmed) cardUse.integer('amount', AMOUNT_UP_TO_MAX)
    else cardUse.integerOrNull('amount', AMOUNT_UP_TO_MAX)
    cardUse.dateOrNull('payDate')
    cardUse.boolean('payDateEdited')
    // 入力途中の行は、出納帳の入力途中の伝票と同じく 0〜100 を持てる。帳簿に入った行は 1〜99
    cardUse.integerOrNull('businessPercent', isConfirmed ? BUSINESS_PERCENT : DRAFT_BUSINESS_PERCENT)
    // 科目が決まっていない行の補助科目は、どの科目のものかが分からないので調べない。
    if (accountId !== null) checkReference(cardUse, index, accountId, subAccountId)
  }
}

// 資産（4.6）。帳簿価額は計算で決まるので、整数かどうかだけを調べる。
function validateAssets(root: FieldReader, index: AccountIndex | undefined): void {
  for (const asset of root.objectArray('assets') ?? []) {
    if (asset === undefined) continue
    asset.string('id')
    asset.string('name')
    const accountId = asset.string('accountId')
    asset.date('acquiredOn')
    asset.integer('cost', AMOUNT_UP_TO_MAX)
    asset.oneOf('method', DEPRECIATION_METHODS)
    asset.oneOfOrNull('assetType', ASSET_TYPES)
    asset.integer('usefulLife', USEFUL_LIFE)
    asset.finiteNumber('rate')
    asset.integer('businessPercent', PERCENT)
    asset.integer('openingBookValue')
    asset.integer('depreciation')
    asset.integer('closingBookValue')
    asset.dateOrNull('disposedOn')
    checkReference(asset, index, accountId, null)
  }
}

// 事務手続の書類（3.6）。
function validateProcedures(root: FieldReader): void {
  for (const procedure of root.objectArray('procedures') ?? []) {
    if (procedure === undefined) continue
    procedure.date('from')
    procedure.string('operator')
    procedure.string('deadline')
    procedure.string('location')
    procedure.string('other')
  }
}

function validateYears(root: FieldReader): void {
  if (!Object.hasOwn(root.value, 'years')) return
  const seen = new Set<number>()
  for (const row of root.objectArray('years') ?? []) {
    if (row === undefined) continue
    const year = row.integer('year')
    const folder = row.string('folder')
    if (folder !== undefined && (folder === '' || folder.startsWith('/'))) row.addIssue('invalidValue', 'folder', '帳簿の相対パスではありません')
    if (year === undefined) continue
    if (seen.has(year)) row.addIssue('invalidValue', 'year', '同じ年度が2つあります')
    seen.add(year)
  }
}

export function validateOfficeFile(value: unknown): FileIssue[] {
  const issues: FileIssue[] = []
  const root = toReader(issues, value, '')
  if (root === undefined) return issues

  validateHeader(root, OFFICE_FILE_FORMAT)
  root.string('id')
  root.string('name')
  const index = validateAccounts(root, false)
  validateDescriptions(root)
  validateBookmarks(root, index)
  validateCards(root, index)
  validateAllocations(root, index)
  validateProcedures(root)
  validateYears(root)
  return issues
}

export function validateYearFile(value: unknown): FileIssue[] {
  const issues: FileIssue[] = []
  const root = toReader(issues, value, '')
  if (root === undefined) return issues

  validateHeader(root, YEAR_FILE_FORMAT)
  root.string('officeId')
  root.string('officeName')
  const year = root.integer('year')
  root.stringOrNull('revisionOf')
  root.oneOf('filing', FILINGS)
  const status = root.oneOf('status', YEAR_STATUSES)
  const closedAt = root.dateTimeOrNull('closedAt')
  if (status === 'closed' && closedAt === null) root.addIssue('missingClosedAt', 'closedAt', '確定済みの年度には確定した日時が要ります')
  const opening = root.object('opening')
  if (opening !== undefined) {
    opening.oneOf('mode', OPENING_MODES)
    opening.stringOrNull('from')
    opening.integerOrNull('fromRevision')
  }

  const lastVoucherNo = root.integer('lastVoucherNo', LAST_VOUCHER_NO)

  const index = validateAccounts(root, true)
  validateVouchers(root, index, year, lastVoucherNo)
  validateCardUses(root, index)
  validateAllocations(root, index)
  validateAssets(root, index)
  validateHistory(root, lastVoucherNo)
  return issues
}
