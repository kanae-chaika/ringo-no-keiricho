// 帳票の行（勘定科目の初期データ.md 6章）。並び順は表のとおり。
// 集計先の合計の行の名前と、まとまりの貸借は TOTALS（3章）を使う。
import type { Statement, TotalKey } from './chart'
import type { Filing } from './format'

// 6章の計算行のキー
export type StatementFormulaKey =
  | 'currentAssets'
  | 'fixedAssets'
  | 'assets'
  | 'liabilities'
  | 'liabilitiesAndEquity'
  | 'subtotal'
  | 'costOfSales'
  | 'grossProfit'
  | 'netAmount'
  | 'preTaxIncome'

// 式の項。集計先の合計の行か、計算行を指す。
export type StatementTerm = { ref: TotalKey | StatementFormulaKey; sign: 1 | -1 }

export type StatementRowDefinition =
  // 見出し
  | { type: 'heading'; name: string }
  // その集計先の科目の行（年度の科目の一覧の順）
  | { type: 'accounts'; total: TotalKey }
  // 集計先の合計の行。extraTerms は、集計先の科目のほかに足す行（純資産の部合計の青色申告控除前所得）。
  | { type: 'total'; total: TotalKey; extraTerms: readonly StatementTerm[] }
  // 計算行
  | { type: 'formula'; key: Exclude<StatementFormulaKey, 'preTaxIncome'>; name: string; terms: readonly StatementTerm[] }
  // 青色申告控除前所得。名前は PRE_TAX_INCOME_NAMES で、申告の種類によって変わる。
  | { type: 'preTaxIncome'; terms: readonly StatementTerm[] }
  // 貸借対照表で、損益計算書の青色申告控除前所得を写す行
  | { type: 'preTaxIncomeCopy' }

const plus = (ref: StatementTerm['ref']): StatementTerm => ({ ref, sign: 1 })
const minus = (ref: StatementTerm['ref']): StatementTerm => ({ ref, sign: -1 })

// 青色申告控除前所得の行の名前。白色申告の年度では「所得金額」。計算は同じ。
export const PRE_TAX_INCOME_NAMES: Readonly<Record<Filing, string>> = {
  blue: '青色申告控除前所得',
  white: '所得金額',
}

// 損益計算書（6章）。貸借対照表の青色申告控除前所得がこの表の行を写すので、こちらを先に計算する。
export const INCOME_STATEMENT_ROWS: readonly StatementRowDefinition[] = [
  { type: 'heading', name: '収入金額' },
  { type: 'accounts', total: 'income' },
  { type: 'total', total: 'income', extraTerms: [] },
  { type: 'heading', name: '売上原価' },
  { type: 'accounts', total: 'openingStock' },
  { type: 'total', total: 'openingStock', extraTerms: [] },
  { type: 'accounts', total: 'purchase' },
  { type: 'total', total: 'purchase', extraTerms: [] },
  { type: 'formula', key: 'subtotal', name: '小計', terms: [plus('openingStock'), plus('purchase')] },
  { type: 'accounts', total: 'closingStock' },
  { type: 'total', total: 'closingStock', extraTerms: [] },
  { type: 'formula', key: 'costOfSales', name: '売上原価', terms: [plus('subtotal'), minus('closingStock')] },
  { type: 'formula', key: 'grossProfit', name: '売上総損益', terms: [plus('income'), minus('costOfSales')] },
  { type: 'heading', name: '経費' },
  { type: 'accounts', total: 'expense' },
  { type: 'total', total: 'expense', extraTerms: [] },
  { type: 'formula', key: 'netAmount', name: '差引金額', terms: [plus('grossProfit'), minus('expense')] },
  { type: 'heading', name: '繰戻額等' },
  { type: 'accounts', total: 'reversal' },
  { type: 'total', total: 'reversal', extraTerms: [] },
  { type: 'heading', name: '繰入額等' },
  { type: 'accounts', total: 'provision' },
  { type: 'total', total: 'provision', extraTerms: [] },
  { type: 'preTaxIncome', terms: [plus('netAmount'), plus('reversal'), minus('provision')] },
]

// 貸借対照表（6章）
export const BALANCE_SHEET_ROWS: readonly StatementRowDefinition[] = [
  { type: 'accounts', total: 'cash' },
  { type: 'total', total: 'cash', extraTerms: [] },
  { type: 'accounts', total: 'otherCurrent' },
  { type: 'total', total: 'otherCurrent', extraTerms: [] },
  { type: 'formula', key: 'currentAssets', name: '流動資産合計', terms: [plus('cash'), plus('otherCurrent')] },
  { type: 'accounts', total: 'tangible' },
  { type: 'total', total: 'tangible', extraTerms: [] },
  { type: 'accounts', total: 'intangible' },
  { type: 'total', total: 'intangible', extraTerms: [] },
  { type: 'accounts', total: 'investment' },
  { type: 'total', total: 'investment', extraTerms: [] },
  { type: 'formula', key: 'fixedAssets', name: '固定資産合計', terms: [plus('tangible'), plus('intangible'), plus('investment')] },
  { type: 'accounts', total: 'deferred' },
  { type: 'total', total: 'deferred', extraTerms: [] },
  { type: 'formula', key: 'assets', name: '資産の部合計', terms: [plus('currentAssets'), plus('fixedAssets'), plus('deferred')] },
  { type: 'accounts', total: 'currentLiab' },
  { type: 'total', total: 'currentLiab', extraTerms: [] },
  { type: 'accounts', total: 'fixedLiab' },
  { type: 'total', total: 'fixedLiab', extraTerms: [] },
  { type: 'accounts', total: 'allowance' },
  { type: 'total', total: 'allowance', extraTerms: [] },
  { type: 'formula', key: 'liabilities', name: '負債の部合計', terms: [plus('currentLiab'), plus('fixedLiab'), plus('allowance')] },
  { type: 'accounts', total: 'equity' },
  { type: 'preTaxIncomeCopy' },
  // 純資産の部合計 = 元入金 + 青色申告控除前所得
  { type: 'total', total: 'equity', extraTerms: [plus('preTaxIncome')] },
  { type: 'formula', key: 'liabilitiesAndEquity', name: '負債・純資産の部合計', terms: [plus('liabilities'), plus('equity')] },
]

// 比率で100とする行。貸借対照表は資産の部合計、損益計算書は収入金額合計。
export const STATEMENT_RATIO_BASES: Readonly<Record<Statement, StatementTerm['ref']>> = {
  balanceSheet: 'assets',
  incomeStatement: 'income',
}
