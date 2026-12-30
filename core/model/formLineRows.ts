// 合計残高試算表の損益計算書「確定申告の欄ごと」の行（要件定義.md 5.6、勘定科目の初期データ.md 8章）。
// 青色申告の年度は青色申告決算書（一般用）の損益計算書（order「人が決めたこと」Q1）、
// 白色申告の年度は収支内訳書（一般用）の、並びと番号・名前・式のとおり（Issue 旧#64）。
import { formLineName } from './chart'
import type { FormLineKey, Side } from './chart'
import type { Filing } from './format'

// 計算の行のキー
export type FormLineFormulaKey =
  | 'incomeTotal' // 白 ④ 計
  | 'subtotal' // 青 ④・白 ⑦ 小計
  | 'costOfSales' // 青 ⑥・白 ⑨ 差引原価
  | 'grossAmount' // 青 ⑦・白 ⑩ 差引金額
  | 'otherExpenses' // 白 ⑰ 小計（その他の経費）
  | 'expenses' // 青 ㉜ 計・白 ⑱ 経費計
  | 'netAmount' // 青 ㉝ 差引金額
  | 'reversalTotal' // 青 ㊲ 計
  | 'provisionTotal' // 青 ㊷ 計
  | 'preDeductionIncome' // 青 ㊸ 青色申告特別控除前の所得金額
  | 'preFamilyDeductionIncome' // 白 ⑲ 専従者控除前の所得金額

// 金額を持たない行のキー（白 ⑳ 専従者控除・㉑ 所得金額）。専従者控除はこの帳簿で計算しないので、金額は使う人が書く
export type FormLineUnfilledKey = 'familyDeduction' | 'income'

// 欄の行に入る確定申告の欄（空いている欄と「決算書に書かない」を除く）
export type FormLineEntryKey = Exclude<FormLineKey, 'blank' | 'none'>

// 式の項。欄の行か、計算の行を指す。'blank' は空いている欄の勘定科目の全部
export type FormLineTerm = { ref: FormLineEntryKey | FormLineFormulaKey | 'blank'; sign: 1 | -1 }

export type FormLineRowDefinition =
  | { type: 'heading'; name: string }
  | { type: 'line'; key: FormLineEntryKey }
  // 空いている欄（青 ㉕〜㉚、白 ㋾〜㋟）。勘定科目ごとに1行
  | { type: 'blank' }
  | { type: 'formula'; key: FormLineFormulaKey; number: string; name: string; terms: readonly FormLineTerm[] }
  | { type: 'unfilled'; key: FormLineUnfilledKey; number: string; name: string }

// 勘定科目の確定申告の欄を、表のどこに入れるか。'blank' は空いている欄。
// 'unlisted'（決算書に書かない）と 'familyWages'（白色申告の専従者給与）は、どの欄にも入れずに知らせる
export type FormLinePlacement = { type: 'line'; key: FormLineEntryKey } | { type: 'blank' } | { type: 'unlisted' } | { type: 'familyWages' }

export type FormLineLayout = {
  rows: readonly FormLineRowDefinition[]
  // 空いている欄の番号。数を超えた勘定科目には番号を付けない（Q2）
  blankNumbers: readonly string[]
  placementOf: (key: FormLineKey) => FormLinePlacement
}

const plus = (ref: FormLineTerm['ref']): FormLineTerm => ({ ref, sign: 1 })
const minus = (ref: FormLineTerm['ref']): FormLineTerm => ({ ref, sign: -1 })

const line = (key: FormLineEntryKey): FormLineRowDefinition => ({ type: 'line', key })

// 青色申告決算書の経費の欄（⑧〜㉔）。㉜ の計に入る
const EXPENSE_LINES: readonly FormLineEntryKey[] = [
  'taxes',
  'shipping',
  'utilities',
  'travel',
  'communication',
  'advertising',
  'entertainment',
  'insurance',
  'repairs',
  'supplies',
  'depreciation',
  'welfare',
  'wages',
  'outsourcing',
  'interest',
  'rent',
  'badDebt',
]

const BLUE_ROWS: readonly FormLineRowDefinition[] = [
  line('sales'),
  line('openingStock'),
  line('purchase'),
  { type: 'formula', key: 'subtotal', number: '④', name: '小計', terms: [plus('openingStock'), plus('purchase')] },
  line('closingStock'),
  { type: 'formula', key: 'costOfSales', number: '⑥', name: '差引原価', terms: [plus('subtotal'), minus('closingStock')] },
  { type: 'formula', key: 'grossAmount', number: '⑦', name: '差引金額', terms: [plus('sales'), minus('costOfSales')] },
  { type: 'heading', name: '経費' },
  ...EXPENSE_LINES.map(line),
  { type: 'blank' },
  line('misc'),
  { type: 'formula', key: 'expenses', number: '㉜', name: '計', terms: [...EXPENSE_LINES.map(plus), plus('blank'), plus('misc')] },
  { type: 'formula', key: 'netAmount', number: '㉝', name: '差引金額', terms: [plus('grossAmount'), minus('expenses')] },
  { type: 'heading', name: '繰戻額等' },
  line('reversal'),
  { type: 'formula', key: 'reversalTotal', number: '㊲', name: '計', terms: [plus('reversal')] },
  { type: 'heading', name: '繰入額等' },
  line('familyWages'),
  line('provision'),
  { type: 'formula', key: 'provisionTotal', number: '㊷', name: '計', terms: [plus('familyWages'), plus('provision')] },
  {
    type: 'formula',
    key: 'preDeductionIncome',
    number: '㊸',
    name: '青色申告特別控除前の所得金額',
    terms: [plus('netAmount'), plus('reversalTotal'), minus('provisionTotal')],
  },
]

// 青色申告決算書の空いている欄の番号（6つ）
const BLUE_BLANK_NUMBERS: readonly string[] = ['㉕', '㉖', '㉗', '㉘', '㉙', '㉚']

// 青色申告決算書では、家事消費・その他の収入は ① に足す（Issue 旧#64「青色申告決算書の ① の金額は変えない」）
function bluePlacement(key: FormLineKey): FormLinePlacement {
  switch (key) {
    case 'blank':
      return { type: 'blank' }
    case 'none':
      return { type: 'unlisted' }
    case 'homeConsumption':
    case 'otherIncome':
      return { type: 'line', key: 'sales' }
    default:
      return { type: 'line', key }
  }
}

// 収支内訳書の経費の欄（⑪〜⑯）。⑱ の経費計に入る
const WHITE_EXPENSE_LINES: readonly FormLineEntryKey[] = ['wages', 'outsourcing', 'depreciation', 'badDebt', 'rent', 'interest']
// 収支内訳書のその他の経費の欄（㋑〜㋸）。空いている欄と ㋹ 雑費と合わせて ⑰ の小計に入る
const WHITE_OTHER_EXPENSE_LINES: readonly FormLineEntryKey[] = [
  'taxes',
  'shipping',
  'utilities',
  'travel',
  'communication',
  'advertising',
  'entertainment',
  'insurance',
  'repairs',
  'supplies',
  'welfare',
]

const WHITE_ROWS: readonly FormLineRowDefinition[] = [
  line('sales'),
  line('homeConsumption'),
  line('otherIncome'),
  { type: 'formula', key: 'incomeTotal', number: '④', name: '計', terms: [plus('sales'), plus('homeConsumption'), plus('otherIncome')] },
  line('openingStock'),
  line('purchase'),
  { type: 'formula', key: 'subtotal', number: '⑦', name: '小計', terms: [plus('openingStock'), plus('purchase')] },
  line('closingStock'),
  { type: 'formula', key: 'costOfSales', number: '⑨', name: '差引原価', terms: [plus('subtotal'), minus('closingStock')] },
  { type: 'formula', key: 'grossAmount', number: '⑩', name: '差引金額', terms: [plus('incomeTotal'), minus('costOfSales')] },
  { type: 'heading', name: '経費' },
  ...WHITE_EXPENSE_LINES.map(line),
  { type: 'heading', name: 'その他の経費' },
  ...WHITE_OTHER_EXPENSE_LINES.map(line),
  { type: 'blank' },
  line('misc'),
  {
    type: 'formula',
    key: 'otherExpenses',
    number: '⑰',
    name: '小計',
    terms: [...WHITE_OTHER_EXPENSE_LINES.map(plus), plus('blank'), plus('misc')],
  },
  { type: 'formula', key: 'expenses', number: '⑱', name: '経費計', terms: [...WHITE_EXPENSE_LINES.map(plus), plus('otherExpenses')] },
  {
    type: 'formula',
    key: 'preFamilyDeductionIncome',
    number: '⑲',
    name: '専従者控除前の所得金額',
    terms: [plus('grossAmount'), minus('expenses')],
  },
  { type: 'unfilled', key: 'familyDeduction', number: '⑳', name: '専従者控除' },
  { type: 'unfilled', key: 'income', number: '㉑', name: '所得金額' },
]

// 収支内訳書の空いている欄の番号（5つ）
const WHITE_BLANK_NUMBERS: readonly string[] = ['㋾', '㋻', '㋕', '㋵', '㋟']

// 収支内訳書には引当金の欄が無い。繰戻（戻入）は ③ その他の収入、繰入は空いている欄に出す（Issue 旧#64「貸倒引当金」）。
// 白色申告では専従者に払った給与は経費にならないので、専従者給与はどの欄にも入れずに知らせる（Issue 旧#64「専従者」）
function whitePlacement(key: FormLineKey): FormLinePlacement {
  switch (key) {
    case 'blank':
    case 'provision':
      return { type: 'blank' }
    case 'none':
      return { type: 'unlisted' }
    case 'familyWages':
      return { type: 'familyWages' }
    case 'reversal':
      return { type: 'line', key: 'otherIncome' }
    default:
      return { type: 'line', key }
  }
}

const LAYOUTS: Readonly<Record<Filing, FormLineLayout>> = {
  blue: { rows: BLUE_ROWS, blankNumbers: BLUE_BLANK_NUMBERS, placementOf: bluePlacement },
  white: { rows: WHITE_ROWS, blankNumbers: WHITE_BLANK_NUMBERS, placementOf: whitePlacement },
}

// 年度の申告の種類の、確定申告の欄ごとの表の並びと、勘定科目の欄の入れ先
export function formLineLayout(filing: Filing): FormLineLayout {
  return LAYOUTS[filing]
}

// 貸方の欄（売上・家事消費・その他の収入・期末棚卸高・繰戻額等）。ほかは借方の欄
const CREDIT_FORM_LINES: ReadonlySet<FormLineKey> = new Set<FormLineKey>(['sales', 'homeConsumption', 'otherIncome', 'closingStock', 'reversal'])

export function sideOfFormLine(key: FormLineKey): Side {
  return CREDIT_FORM_LINES.has(key) ? 'credit' : 'debit'
}

// 決算書の欄に無い言葉（青色申告の①の「（雑収入を含む）」）。見本と同じく画面に出さない
const SALES_NOTE = '（雑収入を含む）'

// 欄の番号と名前。候補の名前（例: 「① 売上（収入）金額（雑収入を含む）」）を番号と名前に分ける
export function formLineLabel(key: FormLineEntryKey, filing: Filing): { number: string; name: string } {
  const full = formLineName(key, filing)
  const separator = full.indexOf(' ')
  if (separator === -1) throw new Error(`確定申告の欄 ${key} の名前に番号がありません`)
  return { number: full.slice(0, separator), name: full.slice(separator + 1).replace(SALES_NOTE, '') }
}
