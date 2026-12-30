// 伝票の検査（保存形式.md 4.3）。
import type { ImportSource, VoucherKind } from '../model'
import { resolveReference, resolveSubAccountName } from './accountIndex'
import type { AccountIndex } from './accountIndex'
import { isJsonObject, FieldReader } from './checks'
import { addIssue } from './issue'
import { BUSINESS_PERCENT, DRAFT_BUSINESS_PERCENT, LINE_AMOUNT, VOUCHER_NO, describeRange, isInRange } from './ranges'

// kind ごとの origin の形（4.3 の表）。null の kind は origin も null。
// Record にしておくと、kind を足したときにここを書き忘れると型の検査で分かる。
// 取り込み元の値。Record にしておくと、型（ImportSource）に値を足したときにここを書き忘れると型の検査で分かる。
const IMPORT_SOURCE_FLAGS: Record<ImportSource, true> = { ringo: true, yayoi: true, moneyforward: true, csv: true }
const IMPORT_SOURCES = Object.keys(IMPORT_SOURCE_FLAGS) as ImportSource[]

const ORIGIN_CHECKS: Record<VoucherKind, ((origin: FieldReader) => void) | null> = {
  cashbook: null,
  transfer: null,
  import: (origin) => {
    origin.oneOf('source', IMPORT_SOURCES)
    origin.integer('line')
  },
  cardUse: (origin) => {
    origin.string('cardUseId')
  },
  cardPayment: (origin) => {
    origin.string('cardId')
    origin.date('payDate')
  },
  allocation: (origin) => {
    origin.string('allocationId')
  },
  depreciation: (origin) => {
    origin.string('assetId')
  },
}

const VOUCHER_KINDS = Object.keys(ORIGIN_CHECKS) as VoucherKind[]

// 個別の按分の割合を持てる伝票（4.3「出納帳の伝票と、カードを利用した日の伝票だけが持つ」）。ほかの伝票では null。
const BUSINESS_PERCENT_KINDS: ReadonlySet<VoucherKind> = new Set(['cashbook', 'cardUse'])

// 借方・貸方の欄を調べた結果。absent は欄が null（その側が無い）、invalid は欄の中に誤りがある。
type EntryResult = 'absent' | 'invalid' | { amount: number | null }

// 名前（accountName・subAccountName）は、対になる ID が文字列なら文字列、null なら null。
// 名前の中身は保存のたびに科目の一覧から書き直すので、一覧の名前と同じかは調べない。
// ID の型が壊れているときは、名前の失敗を重ねない。
function checkName(entry: FieldReader, key: string, id: string | null | undefined, idKey: string): void {
  if (typeof id === 'string') entry.string(key)
  else if (id === null) entry.nullValue(key, `${idKey} が null の欄では null です`)
  else entry.stringOrNull(key)
}

function validateEntry(line: FieldReader, side: 'debit' | 'credit', index: AccountIndex | undefined, isDraft: boolean): EntryResult {
  const entry = line.objectOrNull(side)
  if (entry === null) return 'absent'
  if (entry === undefined) return 'invalid'

  // 入力途中の伝票では、科目の ID・金額が null でもよい。
  const accountId = isDraft ? entry.stringOrNull('accountId') : entry.filledString('accountId')
  checkName(entry, 'accountName', accountId, 'accountId')
  const subAccountId = entry.stringOrNull('subAccountId')
  checkName(entry, 'subAccountName', subAccountId, 'subAccountId')
  const amount = isDraft ? entry.integerOrNull('amount', LINE_AMOUNT) : entry.filledInteger('amount', LINE_AMOUNT)

  // subAccountId の型が壊れているときは、科目だけを調べる。
  if (index !== undefined && typeof accountId === 'string') {
    resolveReference(entry.issues, index, accountId, subAccountId === undefined ? null : subAccountId, {
      accountId: entry.pathOf('accountId'),
      subAccountId: entry.pathOf('subAccountId'),
    })
  } else if (index !== undefined && accountId === null && typeof subAccountId === 'string') {
    // 科目が決まっていない欄の補助科目は、どの科目のものかが分からないので、ファイル全体の補助科目から探す。
    resolveSubAccountName(entry.issues, index, subAccountId, entry.pathOf('subAccountId'))
  }
  return amount === undefined ? 'invalid' : { amount }
}

function checkOrigin(voucher: FieldReader, kind: VoucherKind): void {
  const field = voucher.raw('origin')
  if (field === undefined) return
  const check = ORIGIN_CHECKS[kind]
  if (check === null) {
    if (field.value !== null) voucher.addIssue('originMismatch', 'origin', `kind が ${kind} の伝票の origin は null です`)
    return
  }
  if (!isJsonObject(field.value)) {
    voucher.addIssue('originMismatch', 'origin', `kind が ${kind} の伝票の origin の形ではありません`)
    return
  }
  check(new FieldReader(voucher.issues, field.value, voucher.pathOf('origin')))
}

type LineResult = { line: FieldReader; debit: EntryResult; credit: EntryResult }

// 出納帳の伝票の行に、借方と貸方の両方があるかを調べる。無い側があれば true を返す。
function checkBothSides({ line, debit, credit }: LineResult): boolean {
  if (debit === 'absent') line.addIssue('cashbookShape', 'debit', '出納帳の伝票には借方が要ります')
  if (credit === 'absent') line.addIssue('cashbookShape', 'credit', '出納帳の伝票には貸方が要ります')
  return debit === 'absent' || credit === 'absent'
}

// 個別の按分をした出納帳の伝票の2行目（4.3）。借方（事業主貸の私用の分）だけがあり、貸方は無い。形が違えば true を返す。
function checkPrivateLine({ line, debit, credit }: LineResult): boolean {
  if (debit === 'absent') line.addIssue('cashbookShape', 'debit', '個別の按分をした出納帳の伝票の2行目には借方が要ります')
  if (credit !== 'absent') line.addIssue('cashbookShape', 'credit', '個別の按分をした出納帳の伝票の2行目には貸方を書きません')
  return debit === 'absent' || credit !== 'absent'
}

// 行の形の決まり（出納帳の伝票、確定した伝票）を調べる。行数と行ごとの形は別々の決まりなので、どちらも調べる。
// 出納帳の伝票の行の形が違えば true を返す。そのときの貸借のずれは同じ誤りから生じるので、呼ぶ側は貸借を比べない。
// isAllocated は、個別の按分をした確定した伝票か（businessPercent が入っている）。そのときだけ、行が2つの形も通す。
function checkLineShape(voucher: FieldReader, kind: VoucherKind | undefined, isConfirmed: boolean, isAllocated: boolean, lineCount: number, results: LineResult[]): boolean {
  if (kind === 'cashbook') {
    // 出納帳の伝票は、確定・入力途中とも、行が1つで借方と貸方の両方がある。個別の按分をした確定した伝票だけ、2行目に私用の分を持てる。
    if (isAllocated && lineCount === 2 && results.length === 2) {
      const hasWrongFirstLine = checkBothSides(results[0])
      const hasWrongPrivateLine = checkPrivateLine(results[1])
      return hasWrongFirstLine || hasWrongPrivateLine
    }
    if (lineCount !== 1) voucher.addIssue('cashbookShape', 'lines', isAllocated ? '個別の按分をした出納帳の伝票の行は1つか2つです' : '出納帳の伝票の行は1つです')
    return results.map(checkBothSides).some((hasMissingSide) => hasMissingSide)
  }
  if (!isConfirmed) return false
  if (lineCount === 0) voucher.addIssue('noLines', 'lines', '確定した伝票には行が1つ以上要ります')
  for (const { line, debit, credit } of results) {
    if (debit === 'absent' && credit === 'absent') {
      addIssue(voucher.issues, 'emptyLine', line.path, '確定した伝票の行に、借方も貸方もありません')
    }
  }
  return false
}

function sumAmounts(entries: EntryResult[]): number | undefined {
  let sum = 0
  for (const entry of entries) {
    if (entry === 'absent') continue
    if (entry === 'invalid' || entry.amount === null) return undefined
    sum += entry.amount
  }
  return sum
}

function validateVoucher(voucher: FieldReader, index: AccountIndex | undefined, year: number | undefined, lastVoucherNo: number | undefined, usedNos: Set<number>): void {
  voucher.string('id')
  // draft が壊れているときは、確定か入力途中かが分からないので、確定した伝票の決まりをかけない（draft 自体の失敗は下で出る）。
  const isConfirmed = voucher.value.draft === false
  // 伝票番号は、帳簿に初めて入るまでは null（4.3）。確定した伝票は必ず持つ。
  const no = isConfirmed ? voucher.filledInteger('no') : voucher.integerOrNull('no')
  if (typeof no === 'number') {
    // 範囲と重なりは別々の決まりなので、範囲の外の番号でも重なりを調べる。
    if (!isInRange(no, VOUCHER_NO)) voucher.addIssue('outOfRange', 'no', describeRange(VOUCHER_NO))
    if (usedNos.has(no)) voucher.addIssue('duplicateNo', 'no', `伝票番号 ${no} が重なっています`)
    usedNos.add(no)
    // 次の伝票の番号は lastVoucherNo + 1 なので、それより大きい番号があると重なる（4.1）。
    if (lastVoucherNo !== undefined && no > lastVoucherNo) voucher.addIssue('outOfRange', 'no', `lastVoucherNo（${lastVoucherNo}）より大きいです`)
  }
  voucher.boolean('draft')
  // 入力途中の伝票では、日付が null でもよい。
  const date = isConfirmed ? voucher.filledDate('date') : voucher.dateOrNull('date')
  const closing = voucher.boolean('closing')
  const kind = voucher.oneOf('kind', VOUCHER_KINDS)
  voucher.dateTime('createdAt')
  voucher.dateTime('updatedAt')
  // 記帳日は、帳簿に初めて入るまでは null（4.3）。確定した伝票は必ず持つ。
  const enteredAt = isConfirmed ? voucher.filledDateTime('enteredAt') : voucher.dateTimeOrNull('enteredAt')
  // 番号と記帳日は、帳簿に初めて入った時点で両方付く（4.3）。片方だけの伝票は、どちらが正しいか分からない。
  if (no !== undefined && enteredAt !== undefined && (no === null) !== (enteredAt === null)) {
    voucher.addIssue('invalidValue', 'enteredAt', 'no と enteredAt は、帳簿に入る前はどちらも null、入ったあとはどちらも値を持ちます')
  }
  // kind が壊れているときは、割合を持てる伝票かが分からないので、値の範囲だけを調べる。
  if (kind === undefined || BUSINESS_PERCENT_KINDS.has(kind)) voucher.integerOrNull('businessPercent', isConfirmed ? BUSINESS_PERCENT : DRAFT_BUSINESS_PERCENT)
  else voucher.nullValue('businessPercent', `kind が ${kind} の伝票は個別の按分の割合を持ちません`)
  // 個別の按分をした確定した伝票か。入力途中の伝票は、按分していても行が1つのまま（4.3）
  const isAllocated = isConfirmed && typeof voucher.value.businessPercent === 'number'
  if (kind !== undefined) checkOrigin(voucher, kind)

  const lines = voucher.objectArray('lines')
  if (lines !== undefined) {
    const results: LineResult[] = []
    for (const line of lines) {
      if (line === undefined) continue
      line.string('text')
      results.push({
        line,
        debit: validateEntry(line, 'debit', index, !isConfirmed),
        credit: validateEntry(line, 'credit', index, !isConfirmed),
      })
    }
    const hasMissingCashbookSide = checkLineShape(voucher, kind, isConfirmed, isAllocated, lines.length, results)
    // オブジェクトでない行があると、合計を出せない。行数や空の行の誤りは合計に関わらないので、貸借は比べる。
    const hasBrokenLine = results.length !== lines.length
    if (isConfirmed && !hasBrokenLine && !hasMissingCashbookSide) {
      const debitSum = sumAmounts(results.map((result) => result.debit))
      const creditSum = sumAmounts(results.map((result) => result.credit))
      if (debitSum !== undefined && creditSum !== undefined && debitSum !== creditSum) {
        voucher.addIssue('unbalanced', 'lines', `借方の合計（${debitSum}）と貸方の合計（${creditSum}）が違います`)
      }
    }
  }

  // 日付が null の入力途中の伝票には、日付の決まりをかけない。
  if (typeof date === 'string' && year !== undefined) {
    if (closing === true) {
      // 決算整理の伝票は、確定・入力途中とも、その年の12月31日。
      if (date !== `${year}-12-31`) voucher.addIssue('closingDateMismatch', 'date', `決算整理の伝票の日付は ${year}-12-31 です`)
    } else if (isConfirmed && !date.startsWith(`${year}-`)) {
      voucher.addIssue('dateOutOfYear', 'date', `確定した伝票の日付が${year}年ではありません`)
    }
  }
}

// year・lastVoucherNo は年度のファイルの値。壊れていれば undefined で、その値と比べる決まりは調べない。
export function validateVouchers(root: FieldReader, index: AccountIndex | undefined, year: number | undefined, lastVoucherNo: number | undefined): void {
  const usedNos = new Set<number>()
  for (const voucher of root.objectArray('vouchers') ?? []) {
    if (voucher !== undefined) validateVoucher(voucher, index, year, lastVoucherNo, usedNos)
  }
}
