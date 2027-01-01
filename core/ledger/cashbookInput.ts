// 出納帳の入力の行（要件定義.md 4章「確定と間違い」、保存形式.md 4.3）。
// 行の状態（確定できるか・足りない欄・エラー）、行と伝票の行き来、入力途中を含む行の並び。
import { amountFieldOf, parseAmountInput, parseDateInput, toDateInput } from '../input'
import type { AmountInputResult, CounterpartForTab, DateInputResult } from '../input'
import type { Account, DraftVoucherEntry, PendingVoucher, Side, Voucher, VoucherEntry, VoucherKind, VoucherLine, YearFile } from '../model'
import { WITHOUT_SUB_ACCOUNT, counterpartOf, isLedgerTarget } from './accountLedger'
import { canAllocateIndividually, individualAllocationTarget, isExpenseAccount } from './allocationTargets'
import type { AllocationTarget } from './allocationTargets'
import { buildCashbook } from './cashbook'
import type { CashbookTab } from './cashbook'
import { dateErrors, entryName, textErrors } from './entryInput'
import type { DateFieldError, TextFieldError } from './entryInput'
import { findRoleAccount, indexAccounts, isSubAccountMissing } from './names'
import type { AccountIndex } from './names'
import { compareVouchers, compareVouchersByNo, isInPeriod } from './period'
import { evaluateRowAllocation } from './rowAllocation'
import type { RowAllocation, RowAllocationError } from './rowAllocation'
import type { Period } from './period'
import { listDraftTransferVouchers } from './transferVouchers'

// 入力の行に入っている値。日付と金額は、まだ解釈していない入力のまま持つ。
export type CashbookRowInput = {
  dateInput: string
  counterpartAccountId: string | null
  subAccountId: string | null
  text: string
  incomeInput: string
  expenseInput: string
  // 個別の按分の、事業用の割合の欄に入れた文字（要件定義.md 5.1「個別の按分」）。欄を開いていなければ null
  businessPercentInput: string | null
}

// 確定に要る欄のうち、入っていない欄。
export type CashbookMissingField = 'date' | 'counterpart' | 'subAccount' | 'amount'

// 入っている値の間違い。日付の間違いは、理由に出す月と日を持つ。摘要の間違いは、理由に出す記号を持つ。
export type CashbookRowError =
  | DateFieldError
  | TextFieldError
  | { field: 'income' | 'expense'; error: 'invalidFormat' | 'outOfRange' }
  // 収入と支出の両方に金額がある
  | { field: 'amount'; error: 'bothSides' }
  | RowAllocationError

export type CashbookRowState = {
  date: DateInputResult
  // 読めた金額と、その側。片方だけに読める金額があるときだけ持つ
  amount: { side: 'income' | 'expense'; amount: number } | null
  // 個別に按分する行の、割合と内訳。按分しない行（割合の欄が空・閉じている、按分できない行、割合が読めない）は null。
  // 事業用が0円になるので断った行（errors に noBusinessAmount）も、割合だけを持つ（内訳は null）
  allocation: RowAllocation | null
  missing: CashbookMissingField[]
  errors: CashbookRowError[]
  canConfirm: boolean
  // 何も入っていない行（新しい行で何も入れずに離れたときは保存しない）
  isEmpty: boolean
}

export function emptyCashbookRowInput(): CashbookRowInput {
  return { dateInput: '', counterpartAccountId: null, subAccountId: null, text: '', incomeInput: '', expenseInput: '', businessPercentInput: null }
}

// 相手科目が経費の、支出の行か（「按分」ボタンを出す行。要件定義.md 5.1「個別の按分」）。
// 按分一括に登録した勘定科目・補助科目の行にもボタンを出し、押したときに、個別には按分できない理由を出す（docs/design/InputStates.dc.html の11）
export function isExpenseCashbookRow(input: CashbookRowInput, year: YearFile): boolean {
  if (input.counterpartAccountId === null || input.incomeInput.trim() !== '') return false
  return isExpenseAccount(indexAccounts(year).account(input.counterpartAccountId))
}

// その行を、個別に按分できるか。按分できるのは、相手科目が経費で、按分一括に登録していない勘定科目・補助科目の、支出の行だけ
// （一括と個別は片方だけ。要件定義.md 5.5）。できない行の割合は、入っていても使わない。
// 按分一括の登録は、年度のファイルの割合（year.allocations）で見る。
// kept は、行の元の伝票が個別に按分していた経費（individualAllocationTarget）。新しい行と、按分していなかった伝票は null。
// 元の伝票が同じ経費を個別に按分していれば、按分一括に登録した経費でも按分を続ける（「この時点に戻す」で一括と個別が重なった伝票を、
// 摘要などを直しただけで按分なしにしないため。order の回答14）。新しく按分するときと、経費を変えたときは断る
export function canAllocateCashbookRow(input: CashbookRowInput, year: YearFile, kept: AllocationTarget | null = null): boolean {
  if (input.counterpartAccountId === null || !isExpenseCashbookRow(input, year)) return false
  return canAllocateIndividually(year.allocations, { accountId: input.counterpartAccountId, subAccountId: input.subAccountId }, kept)
}

// 出納帳の行の元の伝票（voucherId）が個別に按分していた経費（canAllocateCashbookRow の kept）。新しい行（null）と、按分していなかった伝票は null
export function keptAllocationOf(year: YearFile, voucherId: string | null): AllocationTarget | null {
  const voucher = voucherId === null ? undefined : year.vouchers.find((item) => item.id === voucherId)
  return voucher === undefined ? null : individualAllocationTarget(voucher)
}

function amountErrors(field: 'income' | 'expense', result: AmountInputResult): CashbookRowError[] {
  if (result.isValid || result.error === 'empty') return []
  return [{ field, error: result.error }]
}

// kept は canAllocateCashbookRow と同じ（行の元の伝票が個別に按分していた経費）
export function evaluateCashbookRow(input: CashbookRowInput, year: YearFile, kept: AllocationTarget | null = null): CashbookRowState {
  const date = parseDateInput(input.dateInput, year.year)
  const income = parseAmountInput(input.incomeInput)
  const expense = parseAmountInput(input.expenseInput)

  const rowAllocation = evaluateRowAllocation(input.businessPercentInput, canAllocateCashbookRow(input, year, kept), expense)
  const errors: CashbookRowError[] = [
    ...dateErrors(input.dateInput, date),
    ...textErrors(input.text),
    ...amountErrors('income', income),
    ...amountErrors('expense', expense),
    ...rowAllocation.errors,
  ]
  let amount: CashbookRowState['amount'] = null
  if (income.isValid && expense.isValid) errors.push({ field: 'amount', error: 'bothSides' })
  else if (income.isValid) amount = { side: 'income', amount: income.amount }
  else if (expense.isValid) amount = { side: 'expense', amount: expense.amount }

  const missing: CashbookMissingField[] = []
  if (!date.isValid && date.error === 'empty') missing.push('date')
  if (input.counterpartAccountId === null) missing.push('counterpart')
  if (isSubAccountMissing(year, input.counterpartAccountId, input.subAccountId)) missing.push('subAccount')
  if (!income.isValid && income.error === 'empty' && !expense.isValid && expense.error === 'empty') missing.push('amount')

  const isEmpty =
    input.dateInput.trim() === '' &&
    input.counterpartAccountId === null &&
    input.subAccountId === null &&
    input.text.trim() === '' &&
    input.incomeInput.trim() === '' &&
    input.expenseInput.trim() === ''

  return { date, amount, allocation: rowAllocation.allocation, missing, errors, canConfirm: missing.length === 0 && errors.length === 0, isEmpty }
}

// tab の止まり方に渡す相手科目の情報。表示する補助科目があるときだけ、補助科目に止まる（保存形式.md 3.1「visible が偽なら候補に出ない」）。
// 科目は、年度のファイルの科目か、事業所のファイルの科目（ブックマークの中身を変える画面）から引く。
export function counterpartForTab(ledger: { accounts: readonly Account[] }, counterpartAccountId: string | null): CounterpartForTab {
  if (counterpartAccountId === null) return null
  const account = indexAccounts(ledger).account(counterpartAccountId)
  return { side: account.side, hasSubAccounts: account.subAccounts.some((sub) => sub.visible) }
}

function opposite(side: Side): Side {
  return side === 'debit' ? 'credit' : 'debit'
}

// 収入か支出か。金額が片方だけに入っていればその側。どちらにも無い（または両方にある）ときは、相手科目で決まる側（tab で止まる側と同じ）。
function isIncomeRow(input: CashbookRowInput, state: CashbookRowState, counterpart: CounterpartForTab): boolean {
  if (state.amount !== null) return state.amount.side === 'income'
  const hasIncome = input.incomeInput.trim() !== ''
  const hasExpense = input.expenseInput.trim() !== ''
  if (hasIncome !== hasExpense) return hasIncome
  return amountFieldOf(counterpart) === 'income'
}

// 新しい行の伝票番号と記帳日は null（帳簿に入った時点で、開いている帳簿を置き換える所が入れる。保存形式.md 4.1・4.3）。
// 既にある伝票なら、その伝票の値を渡す。
export type CashbookVoucherMeta = {
  id: string
  no: number | null
  enteredAt: string | null
  createdAt: string
  updatedAt: string
}

// 行から作る出納帳の伝票（kind が cashbook、行が1つで、借方と貸方の両方がある）。
// 個別に按分した行だけ、行が2つになる（保存形式.md 4.3）。1行目は、借方が経費（事業用の分）、貸方が出納帳の科目（払った全額）。
// 2行目は、借方が事業主貸（私用の分）だけ。私用が0円のときは2行目を作らず、割合（businessPercent）だけを残す。
// 入力途中の伝票は、按分していても1行のまま、割合だけを持つ（開き直したときに、割合の欄を戻すため）。
// 収入は出納帳の科目を、その科目の貸借の側に置く。支出は反対の側に置く（buildCashbook と同じ向き）。
// 日付・相手科目・金額がそろっていなければ、入力途中（draft が真）の伝票にする。
// 入力途中の伝票の日付は、空か読めなければ null にする（代わりの日付を入れて保存しない。保存形式.md 4.3）。
// 相手がタブ自身の行は、相手科目の無い行として扱う（withoutTabCounterpart）。
// kept は canAllocateCashbookRow と同じ（既にある伝票なら、その伝票が個別に按分していた経費）。
export function buildCashbookVoucher(
  year: YearFile,
  tab: CashbookTab,
  rowInput: CashbookRowInput,
  meta: CashbookVoucherMeta,
  kept: AllocationTarget | null = null,
): PendingVoucher {
  const index = indexAccounts(year)
  const input = withoutTabCounterpart(tab, rowInput)
  const state = evaluateCashbookRow(input, year, kept)
  const counterpart = counterpartForTab(year, input.counterpartAccountId)
  const tabSide = isIncomeRow(input, state, counterpart) ? index.account(tab.accountId).side : opposite(index.account(tab.accountId).side)
  const tabName = entryName(index, tab.accountId, tab.subAccountId === WITHOUT_SUB_ACCOUNT ? null : tab.subAccountId)
  const counterpartName = input.counterpartAccountId === null ? null : entryName(index, input.counterpartAccountId, input.subAccountId)
  const base = {
    id: meta.id,
    no: meta.no,
    enteredAt: meta.enteredAt,
    businessPercent: state.allocation === null ? null : state.allocation.businessPercent,
    closing: false,
    kind: 'cashbook' as const,
    origin: null,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
  }

  if (state.canConfirm && state.date.isValid && state.amount !== null && counterpartName !== null) {
    const amount = state.amount.amount
    const tabEntry: VoucherEntry = { ...tabName, amount }
    const allocated = state.allocation === null ? null : state.allocation.amounts
    if (allocated !== null) {
      // 按分するのは支出の行だけなので、出納帳の科目は貸方、経費は借方に入る
      const lines: VoucherLine<VoucherEntry>[] = [{ debit: { ...counterpartName, amount: allocated.business }, credit: tabEntry, text: input.text }]
      if (allocated.private > 0) {
        const ownerDraw = entryName(index, findRoleAccount(year, 'ownerDraw').id, null)
        lines.push({ debit: { ...ownerDraw, amount: allocated.private }, credit: null, text: input.text })
      }
      return { ...base, date: state.date.date, draft: false, lines }
    }
    const counterpartEntry: VoucherEntry = { ...counterpartName, amount }
    return {
      ...base,
      date: state.date.date,
      draft: false,
      lines: [{ debit: tabSide === 'debit' ? tabEntry : counterpartEntry, credit: tabSide === 'credit' ? tabEntry : counterpartEntry, text: input.text }],
    }
  }

  const amount = state.amount?.amount ?? null
  const tabEntry: DraftVoucherEntry = { ...tabName, amount }
  const counterpartEntry: DraftVoucherEntry =
    counterpartName === null ? { accountId: null, accountName: null, subAccountId: null, subAccountName: null, amount } : { ...counterpartName, amount }
  return {
    ...base,
    date: state.date.isValid ? state.date.date : null,
    draft: true,
    lines: [{ debit: tabSide === 'debit' ? tabEntry : counterpartEntry, credit: tabSide === 'credit' ? tabEntry : counterpartEntry, text: input.text }],
  }
}

// 日付のほかの欄に、何も入れていないか。読めない金額を入れた行は、伝票にすると金額が無くなるので、入れた文字で見る
export function hasOnlyCashbookDate(input: CashbookRowInput): boolean {
  return input.counterpartAccountId === null && [input.text, input.incomeInput, input.expenseInput].every((text) => text.trim() === '')
}

// 科目と補助科目の組が、出納帳のタブ自身に当たるか（補助科目ごとのタブなら、同じ補助科目まで同じとき。
// 補助科目を付けていない分のタブなら、補助科目が無いとき）。buildAccountLedger の対象と同じ決まり。
// 出納帳の行の相手は、タブ自身にしない（両側がタブに当たる伝票は、行の形に戻せない）。
export function isTabAccount(tab: CashbookTab, accountId: string | null, subAccountId: string | null): boolean {
  return isLedgerTarget(tab, accountId, subAccountId)
}

// その科目を、出納帳の行の相手科目に選べるか。選べないのは、勘定科目の全部のタブの、その科目だけ。
// 補助科目で分けたタブでは、同じ科目の別の補助科目（または補助科目なし）との振替があるので、同じ科目も選べる。
export function canBeCounterpartAccount(tab: CashbookTab, accountId: string): boolean {
  return tab.subAccountId !== null || accountId !== tab.accountId
}

// 相手がタブ自身の入力から、相手科目と補助科目を除く。
// 補助科目を付けていない分のタブでは、相手に同じ科目を選び、補助科目を選ばないまま行を離れることがある。
// そのまま伝票にすると両側がタブ自身になり、行として直せなくなるため、相手科目が入っていない行として扱う。
export function withoutTabCounterpart(tab: CashbookTab, input: CashbookRowInput): CashbookRowInput {
  if (!isTabAccount(tab, input.counterpartAccountId, input.subAccountId)) return input
  return { ...input, counterpartAccountId: null, subAccountId: null }
}

function isTabEntry(entry: VoucherEntry | DraftVoucherEntry | null, tab: CashbookTab): entry is VoucherEntry | DraftVoucherEntry {
  return entry !== null && isTabAccount(tab, entry.accountId, entry.subAccountId)
}

// 口座全体のタブから複製するときも、元の口座側の補助科目で保存する。
export function cashbookTabForCopy(line: VoucherLine<VoucherEntry | DraftVoucherEntry>, tab: CashbookTab): CashbookTab {
  if (tab.subAccountId !== null) return tab
  const entry = [line.debit, line.credit].find((candidate) => isTabEntry(candidate, tab))
  if (entry?.subAccountId == null) return tab
  return { ...tab, subAccountId: entry.subAccountId, subAccountName: entry.subAccountName }
}

// 個別に按分した伝票の2行目（借方が事業主貸の私用の分だけで、貸方が無い。保存形式.md 4.3）がある伝票か
function hasPrivateLine(voucher: PendingVoucher): boolean {
  if (voucher.businessPercent === null || voucher.lines.length !== 2) return false
  const [, privateLine] = voucher.lines
  return privateLine.debit !== null && privateLine.credit === null
}

// 保存した伝票を、入力の行の形に戻す。出納帳の行として直せない伝票（ほかの kind、タブの科目が両側にある・どちらにも無い）は null。
// 個別に按分した伝票は、1行目から戻す（相手科目は経費、金額は出納帳の科目の側の払った全額）。割合は、割合の欄に戻す。
// 番号と記帳日は使わないので、帳簿に入る前の伝票も受け取る。
export function cashbookRowInputFromVoucher(voucher: PendingVoucher, tab: CashbookTab, year: YearFile): CashbookRowInput | null {
  if (voucher.kind !== 'cashbook' || (voucher.lines.length !== 1 && !hasPrivateLine(voucher))) return null
  const line = voucher.lines[0]
  const isDebitTab = isTabEntry(line.debit, tab)
  if (isDebitTab === isTabEntry(line.credit, tab)) return null
  const tabEntry = isDebitTab ? line.debit : line.credit
  const other = isDebitTab ? line.credit : line.debit
  if (tabEntry === null) throw new Error(`伝票 ${voucher.id} の出納帳の科目の欄がありません`)

  const isIncome = (isDebitTab ? 'debit' : 'credit') === indexAccounts(year).account(tab.accountId).side
  const amountInput = tabEntry.amount === null ? '' : String(tabEntry.amount)
  const counterpartAccountId = other?.accountId ?? null
  return {
    // 日付が null の入力途中の伝票は、日付の欄を空にする
    dateInput: voucher.date === null ? '' : toDateInput(voucher.date),
    counterpartAccountId,
    subAccountId: other?.subAccountId ?? null,
    text: line.text,
    incomeInput: isIncome ? amountInput : '',
    expenseInput: isIncome ? '' : amountInput,
    businessPercentInput: voucher.businessPercent === null ? null : String(voucher.businessPercent),
  }
}

// 出納帳の入力の画面の行。確定した行と、入力途中の行を並び順に混ぜる。
// 日付が null になりうるのは、入力途中の行だけ。入力途中の行は、出納帳の伝票の行と、振替伝票（取り込んだ伝票を含む）の行（要件定義.md 5.1）。
export type CashbookInputRow = (
  // 出納帳の行として直せるときの入力の形。直せない行（ほかの kind の伝票、入力途中の振替伝票など）は null
  | { isDraft: false; date: string; input: CashbookRowInput | null }
  | { isDraft: true; date: string | null; input: CashbookRowInput | null }
) & {
  voucherId: string
  // 帳簿にまだ入っていない入力途中の行は null
  no: number | null
  kind: VoucherKind
  counterpartAccountId: string | null
  counterpartName: string
  subAccountId: string | null
  subAccountName: string | null
  text: string
  income: number | null
  expense: number | null
  // 入力途中の行は、残高に入らないので null
  balance: number | null
  // 個別に按分した行の、事業用の割合（摘要の後ろの印に出す）。按分していなければ null
  businessPercent: number | null
}

export type CashbookInput = {
  // 期間の開始残高
  opening: number
  rows: CashbookInputRow[]
}

function draftRow(voucher: Voucher, input: CashbookRowInput, index: AccountIndex): CashbookInputRow {
  const counterpart = input.counterpartAccountId === null ? null : entryName(index, input.counterpartAccountId, input.subAccountId)
  const income = parseAmountInput(input.incomeInput)
  const expense = parseAmountInput(input.expenseInput)
  return {
    voucherId: voucher.id,
    no: voucher.no,
    date: voucher.date,
    kind: voucher.kind,
    isDraft: true,
    input,
    counterpartAccountId: counterpart?.accountId ?? null,
    counterpartName: counterpart?.accountName ?? '',
    subAccountId: counterpart?.subAccountId ?? null,
    subAccountName: counterpart?.subAccountName ?? null,
    text: input.text,
    income: income.isValid ? income.amount : null,
    expense: expense.isValid ? expense.amount : null,
    balance: null,
    businessPercent: voucher.businessPercent,
  }
}

// 入力途中の振替伝票（取り込んだ伝票を含む）の行。タブの科目の記入1つにつき1行。行を押すと伝票を開くので、入力の形は持たない。
// 収入・支出の向きは buildCashbook と同じ（科目の残高を増やす側が収入）。相手科目は元帳と同じ決め方（counterpartOf）。
function draftTransferRows(voucher: Voucher, tab: CashbookTab, index: AccountIndex): CashbookInputRow[] {
  const isDebitAccount = index.account(tab.accountId).side === 'debit'
  const lines: readonly VoucherLine<VoucherEntry | DraftVoucherEntry>[] = voucher.lines
  return lines.flatMap((line) =>
    (['debit', 'credit'] as const).flatMap((side): CashbookInputRow[] => {
      const entry = side === 'debit' ? line.debit : line.credit
      if (!isTabEntry(entry, tab)) return []
      const counterpart = counterpartOf(voucher, side, index)
      const isIncome = (side === 'debit') === isDebitAccount
      return [
        {
          voucherId: voucher.id,
          no: voucher.no,
          date: voucher.date,
          kind: voucher.kind,
          isDraft: true,
          input: null,
          // 反対の側に科目が1つも無い伝票は、相手科目を空にする
          counterpartAccountId: counterpart === null ? null : counterpart.accountId,
          counterpartName: counterpart === null ? '' : counterpart.accountName,
          subAccountId: counterpart === null ? null : counterpart.subAccountId,
          subAccountName: counterpart === null ? null : counterpart.subAccountName,
          text: line.text,
          income: isIncome ? entry.amount : null,
          expense: isIncome ? null : entry.amount,
          balance: null,
          businessPercent: null,
        },
      ]
    }),
  )
}

// 個別に按分した行の相手科目。伝票の借方は経費と事業主貸の2つなので、元帳と同じ決め方（counterpartOf）では「諸口」になる。
// 出納帳では1行にまとめ、相手科目に経費を出す（保存形式.md 4.3）。按分していない行は、何も変えない
function allocatedCounterpart(voucher: Voucher, input: CashbookRowInput | null, index: AccountIndex) {
  if (voucher.businessPercent === null || input === null || input.counterpartAccountId === null) return {}
  const { accountId, accountName, subAccountId, subAccountName } = entryName(index, input.counterpartAccountId, input.subAccountId)
  return { counterpartAccountId: accountId, counterpartName: accountName, subAccountId, subAccountName }
}

// 確定した行は buildCashbook のまま（残高の計算を二重に書かない）。入力途中の行は、期間に入る次の伝票。
// ・タブの科目がある出納帳の伝票
// ・タブの口座を使う振替伝票（取り込んだ伝票を含む）。口座の欄を空にした伝票は、タブの口座を使わないので出ない
export function buildCashbookInputRows(year: YearFile, tab: CashbookTab, period: Period): CashbookInput {
  const index = indexAccounts(year)
  const vouchersById = new Map(year.vouchers.map((voucher) => [voucher.id, voucher]))
  const voucherOf = (id: string): Voucher => {
    const found = vouchersById.get(id)
    if (found === undefined) throw new Error(`伝票 ${id} がありません`)
    return found
  }
  const book = buildCashbook(year, { period, accountId: tab.accountId, subAccountId: tab.subAccountId })
  // 同じ伝票から2行出るとき（タブの科目が両側にある）は、cashbookRowInputFromVoucher が null を返すので直せない行になる
  const confirmed = book.rows.map((row) => {
    const voucher = voucherOf(row.voucherId)
    const input = cashbookRowInputFromVoucher(voucher, tab, year)
    return { voucher, row: { ...row, ...allocatedCounterpart(voucher, input, index), isDraft: false as const, input, businessPercent: voucher.businessPercent } }
  })
  const cashbookDrafts = year.vouchers.flatMap((voucher) => {
    if (!voucher.draft || !isInPeriod(voucher, period)) return []
    const input = cashbookRowInputFromVoucher(voucher, tab, year)
    return input === null ? [] : [{ voucher, row: draftRow(voucher, input, index) }]
  })
  const transferDrafts = listDraftTransferVouchers(year, tab)
    .filter((voucher) => isInPeriod(voucher, period))
    .flatMap((voucher) => draftTransferRows(voucher, tab, index).map((row) => ({ voucher, row })))
  // まだ番号の無い出納帳の行は、日付を入れても、そろうまで上へ移さず、いちばん下に入れた順で残す。
  // 番号のある行（帳簿に入ったあと、入力途中に戻った行）は、元の場所から動かさないために、日付順のまま
  const isUnnumbered = ({ voucher }: { voucher: Voucher }): boolean => voucher.no === null
  const bottomDrafts = cashbookDrafts.filter(isUnnumbered).sort((a, b) => compareVouchersByNo(a.voucher, b.voucher))
  const numberedDrafts = cashbookDrafts.filter((item) => !isUnnumbered(item))
  // sort は安定なので、同じ伝票の2行は元の順のまま
  const datedRows = [...confirmed, ...numberedDrafts, ...transferDrafts].sort((a, b) => compareVouchers(a.voucher, b.voucher))
  return { opening: book.opening, rows: [...datedRows, ...bottomDrafts].map(({ row }) => row) }
}

// 行が rows の上から何行目か（1から）。開始残高は rows に入らないので数えない。
// 1つの伝票から2行出ることがあり voucherId では見分けられないので、行そのもので探す。
export function cashbookRowPosition(rows: readonly CashbookInputRow[], row: CashbookInputRow): number {
  const index = rows.indexOf(row)
  if (index === -1) throw new Error(`伝票 ${row.voucherId} の行が出納帳の行にありません`)
  return index + 1
}
