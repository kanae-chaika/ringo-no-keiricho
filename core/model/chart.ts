// 区分・集計先・役割（勘定科目の初期データ.md 2章・3章・5章）。
import type { Filing } from './format'

// 貸借。借方科目なら debit。
export type Side = 'debit' | 'credit'

// 集計先が載る帳票。
export type Statement = 'balanceSheet' | 'incomeStatement'

type TotalDefinition = {
  key: string
  statement: Statement
  // 帳票の行の名前
  name: string
  // 合計での扱い（借方のまとまりか、貸方のまとまりか）
  side: Side
}

// 集計先（3章）。並び順は表のとおり。
export const TOTALS = [
  { key: 'cash', statement: 'balanceSheet', name: '現預金合計', side: 'debit' },
  { key: 'otherCurrent', statement: 'balanceSheet', name: 'その他の流動資産合計', side: 'debit' },
  { key: 'tangible', statement: 'balanceSheet', name: '有形固定資産合計', side: 'debit' },
  { key: 'intangible', statement: 'balanceSheet', name: '無形固定資産合計', side: 'debit' },
  { key: 'investment', statement: 'balanceSheet', name: '投資等合計', side: 'debit' },
  { key: 'deferred', statement: 'balanceSheet', name: '繰延資産合計', side: 'debit' },
  { key: 'currentLiab', statement: 'balanceSheet', name: '流動負債合計', side: 'credit' },
  { key: 'fixedLiab', statement: 'balanceSheet', name: '固定負債合計', side: 'credit' },
  { key: 'allowance', statement: 'balanceSheet', name: '引当金合計', side: 'credit' },
  { key: 'equity', statement: 'balanceSheet', name: '純資産の部合計', side: 'credit' },
  { key: 'income', statement: 'incomeStatement', name: '収入金額合計', side: 'credit' },
  { key: 'openingStock', statement: 'incomeStatement', name: '期首商品棚卸高', side: 'debit' },
  { key: 'purchase', statement: 'incomeStatement', name: '当期商品仕入高', side: 'debit' },
  { key: 'closingStock', statement: 'incomeStatement', name: '期末商品棚卸高', side: 'credit' },
  { key: 'expense', statement: 'incomeStatement', name: '経費合計', side: 'debit' },
  { key: 'reversal', statement: 'incomeStatement', name: '繰戻額等合計', side: 'credit' },
  { key: 'provision', statement: 'incomeStatement', name: '繰入額等合計', side: 'debit' },
] as const satisfies readonly TotalDefinition[]

export type TotalKey = (typeof TOTALS)[number]['key']

const TOTAL_BY_KEY = new Map<TotalKey, (typeof TOTALS)[number]>(TOTALS.map((total) => [total.key, total]))

function totalOf(key: TotalKey): (typeof TOTALS)[number] {
  const total = TOTAL_BY_KEY.get(key)
  if (total === undefined) throw new Error(`集計先 ${key} が TOTALS にない`)
  return total
}

// 集計先が載る帳票。開始残高を持つのは、貸借対照表に載る勘定科目だけ（保存形式.md 4.2）。
export function statementOfTotal(total: TotalKey): Statement {
  return totalOf(total).statement
}

// 集計先の、帳票の行の名前（「現預金合計」）
export function nameOfTotal(total: TotalKey): string {
  return totalOf(total).name
}

type CategoryDefinition = {
  key: string
  name: string
  // 追加した科目の貸借
  side: Side
  // 追加した科目の集計先
  total: TotalKey
  canAddAccount: boolean
}

// 区分（2章）。並び順は表のとおり。
// 2章の表の「集計先」は行の名前で書かれているので、3章で同じ名前の行のキーを入れる。
export const CATEGORIES = [
  { key: 'cash', name: '資産の部／流動資産／現預金', side: 'debit', total: 'cash', canAddAccount: true },
  { key: 'otherCurrent', name: '資産の部／流動資産／その他の流動資産', side: 'debit', total: 'otherCurrent', canAddAccount: true },
  { key: 'tangible', name: '資産の部／固定資産／有形固定資産', side: 'debit', total: 'tangible', canAddAccount: true },
  { key: 'intangible', name: '資産の部／固定資産／無形固定資産', side: 'debit', total: 'intangible', canAddAccount: true },
  { key: 'investment', name: '資産の部／固定資産／投資等', side: 'debit', total: 'investment', canAddAccount: true },
  { key: 'deferred', name: '資産の部／繰延資産', side: 'debit', total: 'deferred', canAddAccount: true },
  { key: 'currentLiab', name: '負債の部／流動負債', side: 'credit', total: 'currentLiab', canAddAccount: true },
  { key: 'fixedLiab', name: '負債の部／固定負債', side: 'credit', total: 'fixedLiab', canAddAccount: true },
  { key: 'allowance', name: '負債の部／引当金', side: 'credit', total: 'allowance', canAddAccount: true },
  { key: 'equity', name: '純資産の部', side: 'credit', total: 'equity', canAddAccount: false },
  { key: 'sales', name: '売上関係', side: 'credit', total: 'income', canAddAccount: true },
  { key: 'purchases', name: '仕入関係', side: 'debit', total: 'purchase', canAddAccount: true },
  { key: 'sga', name: '販売費及び一般管理費', side: 'debit', total: 'expense', canAddAccount: true },
  { key: 'nonOpIncome', name: '営業外損益／営業外収益', side: 'credit', total: 'income', canAddAccount: true },
  { key: 'nonOpExpense', name: '営業外損益／営業外費用', side: 'debit', total: 'expense', canAddAccount: true },
  { key: 'extraIncome', name: '特別損益／特別利益', side: 'credit', total: 'income', canAddAccount: true },
  { key: 'extraLoss', name: '特別損益／特別損失', side: 'debit', total: 'expense', canAddAccount: true },
  { key: 'other', name: 'その他', side: 'debit', total: 'provision', canAddAccount: false },
] as const satisfies readonly CategoryDefinition[]

export type CategoryKey = (typeof CATEGORIES)[number]['key']

// 区分の名前の区切り（「資産の部／流動資産／現預金」）
const CATEGORY_NAME_SEPARATOR = '／'

// 区分の木の1行。親（資産の部・流動資産など）は区分を持たず、勘定科目が入るのは葉の区分だけ。
export type CategoryTreeItem = {
  // 名前の、区切りで分けた最後の部分（「現預金」）
  label: string
  // 木の深さ（0 から）
  depth: number
  category: CategoryKey | null
}

// 区分の名前を区切りで分けて、木の行を上から順に並べる。同じ親は1回だけ出す。
function buildCategoryTree(): CategoryTreeItem[] {
  const items: CategoryTreeItem[] = []
  const seenParents = new Set<string>()
  for (const category of CATEGORIES) {
    const parts = category.name.split(CATEGORY_NAME_SEPARATOR)
    parts.forEach((label, depth) => {
      if (depth === parts.length - 1) {
        items.push({ label, depth, category: category.key })
        return
      }
      const path = parts.slice(0, depth + 1).join(CATEGORY_NAME_SEPARATOR)
      if (seenParents.has(path)) return
      seenParents.add(path)
      items.push({ label, depth, category: null })
    })
  }
  return items
}

// 区分の木（2章の表の順）
export const CATEGORY_TREE: readonly CategoryTreeItem[] = buildCategoryTree()

// 勘定科目・補助科目の名前の長さの上限（7章「勘定科目・補助科目の名前は、30文字まで」）。
export const MAX_ACCOUNT_NAME_LENGTH = 30

// 役割（5章）。自動で作る仕訳や繰越が、名前ではなくこの印で科目を探す。
export const ROLE_KEYS = [
  'ownerDraw',
  'ownerLoan',
  'capital',
  'unpaid',
  'depreciation',
  'accumulatedDepreciation',
] as const

export type RoleKey = (typeof ROLE_KEYS)[number]

// 確定申告の欄のキー（勘定科目の初期データ.md 8章の表）。損益の科目だけが持つ。
export const FORM_LINES = [
  'sales',
  'homeConsumption',
  'otherIncome',
  'openingStock',
  'purchase',
  'closingStock',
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
  'blank',
  'misc',
  'reversal',
  'familyWages',
  'provision',
  'none',
] as const

export type FormLineKey = (typeof FORM_LINES)[number]

// 確定申告の欄の、画面の候補に出す名前（8章の表の「確定申告の欄」）。
// 空いている欄は、8章の表では「㉕〜㉚ 空いている欄（勘定科目の名前を書く）」。候補には、見本（docs/design/Kamoku.dc.html）の「空いている欄に書く」を出す。
export const FORM_LINE_NAMES: Readonly<Record<FormLineKey, string>> = {
  sales: '① 売上（収入）金額（雑収入を含む）',
  // 家事消費・その他の収入は、青色申告決算書では ① に足す（Issue 旧#64）
  homeConsumption: '① 家事消費',
  otherIncome: '① その他の収入',
  openingStock: '② 期首商品（製品）棚卸高',
  purchase: '③ 仕入金額',
  closingStock: '⑤ 期末商品（製品）棚卸高',
  taxes: '⑧ 租税公課',
  shipping: '⑨ 荷造運賃',
  utilities: '⑩ 水道光熱費',
  travel: '⑪ 旅費交通費',
  communication: '⑫ 通信費',
  advertising: '⑬ 広告宣伝費',
  entertainment: '⑭ 接待交際費',
  insurance: '⑮ 損害保険料',
  repairs: '⑯ 修繕費',
  supplies: '⑰ 消耗品費',
  depreciation: '⑱ 減価償却費',
  welfare: '⑲ 福利厚生費',
  wages: '⑳ 給料賃金',
  outsourcing: '㉑ 外注工賃',
  interest: '㉒ 利子割引料',
  rent: '㉓ 地代家賃',
  badDebt: '㉔ 貸倒金',
  blank: '空いている欄に書く',
  misc: '㉛ 雑費',
  reversal: '㉞ 貸倒引当金（繰戻額等）',
  familyWages: '㊳ 専従者給与',
  provision: '㊴ 貸倒引当金（繰入額等）',
  none: '決算書に書かない',
}

// 白色申告の年度の、確定申告の欄の候補に出す名前（収支内訳書（一般用）の番号と名前。勘定科目の初期データ.md 8章）。
// 番号は、その欄の金額を書く収支内訳書の欄。空いている欄に出すもの（貸倒引当金の繰入）と、どこにも書かないもの（専従者給与）は番号を持たない。
const WHITE_FORM_LINE_NAMES: Readonly<Record<FormLineKey, string>> = {
  sales: '① 売上（収入）金額',
  homeConsumption: '② 家事消費',
  otherIncome: '③ その他の収入',
  openingStock: '⑤ 期首商品（製品）棚卸高',
  purchase: '⑥ 仕入金額',
  closingStock: '⑧ 期末商品（製品）棚卸高',
  taxes: '㋑ 租税公課',
  shipping: '㋺ 荷造運賃',
  utilities: '㋩ 水道光熱費',
  travel: '㋥ 旅費交通費',
  communication: '㋭ 通信費',
  advertising: '㋬ 広告宣伝費',
  entertainment: '㋣ 接待交際費',
  insurance: '㋠ 損害保険料',
  repairs: '㋷ 修繕費',
  supplies: '㋦ 消耗品費',
  depreciation: '⑬ 減価償却費',
  welfare: '㋸ 福利厚生費',
  wages: '⑪ 給料賃金',
  outsourcing: '⑫ 外注工賃',
  interest: '⑯ 利子割引料',
  rent: '⑮ 地代家賃',
  badDebt: '⑭ 貸倒金',
  blank: '空いている欄に書く',
  misc: '㋹ 雑費',
  reversal: '③ 貸倒引当金（繰戻額等）',
  familyWages: '専従者給与',
  provision: '貸倒引当金（繰入額等）',
  none: '決算書に書かない',
}

// 確定申告の欄の名前を、年度の申告の種類に合わせて返す（Issue 旧#64「欄の番号と名前は、その年度の申告の種類に合わせて出す」）
export function formLineName(key: FormLineKey, filing: Filing): string {
  return filing === 'white' ? WHITE_FORM_LINE_NAMES[key] : FORM_LINE_NAMES[key]
}

// 追加した科目の確定申告の欄の初めの値（8章「追加した勘定科目の、初めの値」の表）。
// 表に無い区分は、貸借対照表の区分（欄を持たない）と「その他」（科目を足せない区分）。
const DEFAULT_FORM_LINES: Partial<Record<CategoryKey, FormLineKey>> = {
  sales: 'sales',
  nonOpIncome: 'otherIncome',
  purchases: 'purchase',
  sga: 'blank',
  nonOpExpense: 'blank',
  extraLoss: 'blank',
  extraIncome: 'none',
}

// 追加した科目の確定申告の欄の初めの値。表に無い区分は null。
export function defaultFormLine(category: CategoryKey): FormLineKey | null {
  return DEFAULT_FORM_LINES[category] ?? null
}

// 「空いている欄に書く」（blank）を候補に出さない区分（Issue 旧#36、8章）。決算書の空いている欄（㉕〜㉚）は経費用なので、経費でない区分では出さない。
const BLANK_HIDDEN_CATEGORIES: ReadonlySet<CategoryKey> = new Set<CategoryKey>(['sales', 'purchases', 'nonOpIncome', 'extraIncome'])

// 確定申告の欄の候補（8章の表の順）。current は勘定科目が今選んでいる欄で、追加の欄では null。
// 出さない区分でも、すでに blank を選んでいる勘定科目には、値を変えずに済むよう blank を残す。
export function formLineChoices(category: CategoryKey, current: FormLineKey | null): FormLineKey[] {
  if (!BLANK_HIDDEN_CATEGORIES.has(category) || current === 'blank') return [...FORM_LINES]
  return FORM_LINES.filter((key) => key !== 'blank')
}
