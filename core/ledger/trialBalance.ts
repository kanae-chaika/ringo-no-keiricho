// 合計残高試算表（貸借対照表・損益計算書）。行の並びと式は core/model の6章の定義、まとまりの合計は TOTALS（3章）を使う。
import { BALANCE_SHEET_ROWS, INCOME_STATEMENT_ROWS, PRE_TAX_INCOME_NAMES, STATEMENT_RATIO_BASES, TOTALS } from '../model'
import type { Statement, StatementFormulaKey, StatementRowDefinition, StatementTerm, TotalKey, YearAccount, YearFile } from '../model'
import { calculateBalances, isInactiveBalance, signedAmount } from './balance'
import type { Balance } from './balance'
import type { Period } from './period'

export type TrialBalanceOptions = {
  period: Period
  // 取引のない科目（開始残高・借方合計・貸方合計・終了残高がどれも0）を出さない
  isInactiveHidden: boolean
}

// 行の金額。4列の意味は calculateBalances と同じ（損益計算書も、年度の開始からの累計）。
// ratio は終了残高の、比率で100とする行に対する割合（%）。小数点以下2桁に四捨五入し、分母が0なら null。
export type TrialBalanceAmounts = Balance & { ratio: number | null }

export type TrialBalanceRow =
  | { type: 'heading'; name: string }
  // 科目の行。accountId で元帳へたどる。
  | { type: 'account'; accountId: string; name: string; amounts: TrialBalanceAmounts }
  | { type: 'total'; key: TotalKey; name: string; amounts: TrialBalanceAmounts }
  | { type: 'formula'; key: StatementFormulaKey; name: string; amounts: TrialBalanceAmounts }

export type TrialBalance = {
  balanceSheet: TrialBalanceRow[]
  incomeStatement: TrialBalanceRow[]
  // 青色申告控除前所得（白色申告では所得金額）。繰越はここを使う。
  preTaxIncome: Balance
}

type AccountWithBalance = { account: YearAccount; balance: Balance }

// 比率を付ける前の行
type DraftRow =
  | { type: 'heading'; name: string }
  | { type: 'account'; accountId: string; name: string; balance: Balance }
  | { type: 'total'; key: TotalKey; name: string; balance: Balance }
  | { type: 'formula'; key: StatementFormulaKey; name: string; balance: Balance }

// 集計先の合計の行・計算行の金額。式の項から引く。
type ResolvedValues = Map<StatementTerm['ref'], Balance>

const ZERO: Balance = { opening: 0, debitTotal: 0, creditTotal: 0, ending: 0 }

const TOTAL_BY_KEY = new Map(TOTALS.map((total) => [total.key, total]))

function totalDefinition(key: TotalKey): (typeof TOTALS)[number] {
  const total = TOTAL_BY_KEY.get(key)
  if (total === undefined) throw new Error(`集計先 ${key} が TOTALS にありません`)
  return total
}

// 集計先ごとの科目（年度の科目の一覧の順）。科目は ID で残高と突き合わせる。
function groupAccounts(year: YearFile, period: Period): Map<TotalKey, AccountWithBalance[]> {
  const balanceById = new Map(calculateBalances(year, period).map((result) => [result.accountId, result.balance]))
  // 科目が1つも無い集計先も、合計の行は0で出す。
  const groups = new Map<TotalKey, AccountWithBalance[]>(TOTALS.map((total) => [total.key, []]))
  for (const account of year.accounts) {
    const balance = balanceById.get(account.id)
    if (balance === undefined) throw new Error(`科目 ${account.id} の残高がありません`)
    membersOf(groups, account.total).push({ account, balance })
  }
  return groups
}

function membersOf<T>(groups: ReadonlyMap<TotalKey, T>, key: TotalKey): T {
  const members = groups.get(key)
  if (members === undefined) throw new Error(`集計先 ${key} が TOTALS にありません`)
  return members
}

// まとまりの合計。開始残高・終了残高は、科目の貸借がまとまりと同じなら足し、違えば引く。借方合計・貸方合計はそのまま足す。
function sumTotal(key: TotalKey, members: readonly AccountWithBalance[]): Balance {
  const side = totalDefinition(key).side
  return members.reduce<Balance>(
    (sum, { account, balance }) => ({
      opening: sum.opening + signedAmount(side, account.side, balance.opening),
      debitTotal: sum.debitTotal + balance.debitTotal,
      creditTotal: sum.creditTotal + balance.creditTotal,
      ending: sum.ending + signedAmount(side, account.side, balance.ending),
    }),
    ZERO,
  )
}

// 式の計算。開始残高・終了残高は項の符号で足し引きし、借方合計・貸方合計は符号に関係なく足す。
function applyTerms(start: Balance, terms: readonly StatementTerm[], values: ResolvedValues): Balance {
  return terms.reduce<Balance>((sum, term) => {
    const value = values.get(term.ref)
    if (value === undefined) throw new Error(`帳票の行 ${term.ref} が、使う前に計算されていません`)
    return {
      opening: sum.opening + term.sign * value.opening,
      debitTotal: sum.debitTotal + value.debitTotal,
      creditTotal: sum.creditTotal + value.creditTotal,
      ending: sum.ending + term.sign * value.ending,
    }
  }, start)
}

// 帳票の行を作る。values に、この帳票で計算した合計の行・計算行の金額を足していく。
// 隠す科目も合計には入れる（合計は集計先の全科目から計算する）。
function buildRows(
  definitions: readonly StatementRowDefinition[],
  groups: ReadonlyMap<TotalKey, readonly AccountWithBalance[]>,
  values: ResolvedValues,
  preTaxIncomeName: string,
  options: TrialBalanceOptions,
): DraftRow[] {
  const rows: DraftRow[] = []
  for (const definition of definitions) {
    switch (definition.type) {
      case 'heading':
        rows.push({ type: 'heading', name: definition.name })
        break
      case 'accounts':
        for (const { account, balance } of membersOf(groups, definition.total)) {
          if (!account.visible) continue
          if (options.isInactiveHidden && isInactiveBalance(balance)) continue
          rows.push({ type: 'account', accountId: account.id, name: account.name, balance: { ...balance } })
        }
        break
      case 'total': {
        const base = sumTotal(definition.total, membersOf(groups, definition.total))
        const balance = applyTerms(base, definition.extraTerms, values)
        values.set(definition.total, balance)
        rows.push({ type: 'total', key: definition.total, name: totalDefinition(definition.total).name, balance })
        break
      }
      case 'formula': {
        const balance = applyTerms(ZERO, definition.terms, values)
        values.set(definition.key, balance)
        rows.push({ type: 'formula', key: definition.key, name: definition.name, balance })
        break
      }
      case 'preTaxIncome': {
        const balance = applyTerms(ZERO, definition.terms, values)
        values.set('preTaxIncome', balance)
        rows.push({ type: 'formula', key: 'preTaxIncome', name: preTaxIncomeName, balance })
        break
      }
      case 'preTaxIncomeCopy': {
        const balance = applyTerms(ZERO, [{ ref: 'preTaxIncome', sign: 1 }], values)
        rows.push({ type: 'formula', key: 'preTaxIncome', name: preTaxIncomeName, balance })
        break
      }
    }
  }
  return rows
}

// 比率（%）。小数点以下2桁に四捨五入する。負の値は絶対値を四捨五入してから符号を付ける。分母が0なら null。
// 比率のほかは整数で計算するので、小数を作るのはここだけ。
function ratioOf(value: number, base: number): number | null {
  if (base === 0) return null
  // 割合を先に小数にすると、小数点以下3桁目が5ちょうどの値が誤差で切り捨てになることがあるので、整数のまま丸める。
  const numerator = BigInt(Math.abs(value)) * 10000n
  const denominator = BigInt(Math.abs(base))
  // 分子と分母を2倍にして、「商に0.5を足して切り捨てる」を整数だけで計算する。
  const hundredths = (numerator * 2n + denominator) / (denominator * 2n)
  const rounded = Number(hundredths) / 100
  return value * base < 0 ? -rounded : rounded
}

function withRatios(rows: readonly DraftRow[], statement: Statement, values: ResolvedValues): TrialBalanceRow[] {
  const baseRef = STATEMENT_RATIO_BASES[statement]
  const base = values.get(baseRef)
  if (base === undefined) throw new Error(`比率の分母の行 ${baseRef} が計算されていません`)
  return rows.map((row) => {
    if (row.type === 'heading') return row
    const { balance, ...rest } = row
    return { ...rest, amounts: { ...balance, ratio: ratioOf(balance.ending, base.ending) } }
  })
}

// 合計残高試算表を作る。確定した伝票だけを使う（calculateBalances と同じ）。
export function buildTrialBalance(year: YearFile, options: TrialBalanceOptions): TrialBalance {
  const groups = groupAccounts(year, options.period)
  const preTaxIncomeName = PRE_TAX_INCOME_NAMES[year.filing]

  const incomeValues: ResolvedValues = new Map()
  const incomeRows = buildRows(INCOME_STATEMENT_ROWS, groups, incomeValues, preTaxIncomeName, options)
  const preTaxIncome = incomeValues.get('preTaxIncome')
  if (preTaxIncome === undefined) throw new Error('損益計算書に青色申告控除前所得の行がありません')

  // 貸借対照表は、損益計算書の青色申告控除前所得だけを受け取る。
  const balanceValues: ResolvedValues = new Map([['preTaxIncome', preTaxIncome]])
  const balanceRows = buildRows(BALANCE_SHEET_ROWS, groups, balanceValues, preTaxIncomeName, options)

  return {
    balanceSheet: withRatios(balanceRows, 'balanceSheet', balanceValues),
    incomeStatement: withRatios(incomeRows, 'incomeStatement', incomeValues),
    preTaxIncome: { ...preTaxIncome },
  }
}
