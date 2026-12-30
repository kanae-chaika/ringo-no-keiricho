// 資産を足す・変える・消すときの決まりと、変えたあとの年度（要件定義.md 5.7、保存形式.md 4.6）。
// 決まりに合わない変更は、年度を作らずに理由を返す（登録してある資産は、前の値のまま残る）。渡された値は書き換えない。
// 資産を変えると、同じ年度の減価償却の伝票も、いっしょに作り直す（資産と伝票が食い違わないようにするため）。
import { isValidDate } from '../io/checks'
import { LINE_AMOUNT, PERCENT, USEFUL_LIFE, isInRange } from '../io/ranges'
import { leadingFormulaSymbol } from '../input'
import type { Asset, AssetType, CategoryKey, PendingYearFile, YearAccount, YearFile } from '../model'
import { ASSET_METHOD, FIRST_ACQUIRED_ON, calculateDepreciation, depreciationMonths, initialOpeningBookValue, rebuildDepreciationVouchers, straightLineRate } from './depreciation'
import type { DepreciationAmounts, DepreciationVoucherContext } from './depreciation'

// 入力欄で入れる値（追加と修正で同じ）
export type AssetValues = {
  name: string
  accountId: string
  // 取得日（YYYY-MM-DD）
  acquiredOn: string
  // 取得価額（整数、円）
  cost: number
  // 資産の種類。一覧にないもの・中古は null
  assetType: AssetType | null
  usefulLife: number
  // 事業割合（0〜100の整数）
  businessPercent: number
  // 期首の帳簿価額。取得日が年度より前の資産にだけ使う（年度の中に取得した資産は、取得価額にする）
  openingBookValue: number
}

export type AssetOperation = ({ type: 'add' } & AssetValues) | ({ type: 'update'; id: string } & AssetValues) | { type: 'delete'; id: string }

export type AssetEditRejection =
  | 'emptyName'
  // 名前の先頭が式の記号（資産の名前は、減価償却の伝票の摘要になる。要件定義.md 4章）
  | 'leadingFormulaSymbol'
  // 資産の勘定科目に選べない勘定科目
  | 'invalidAccount'
  // 実際にない日付
  | 'invalidAcquiredOn'
  // 2007年3月31日以前（今の定額法ではなく、旧定額法で計算する資産）
  | 'acquiredTooEarly'
  // 年度より後
  | 'acquiredAfterYear'
  // 1円以上の整数でない取得価額
  | 'invalidCost'
  // 2〜50年の整数でない耐用年数
  | 'invalidUsefulLife'
  // 0〜100の整数でない事業割合
  | 'invalidPercent'
  // 1円から取得価額までの整数でない期首の帳簿価額
  | 'invalidOpeningBookValue'

// 資産の勘定科目に選べる区分（勘定科目の初期データ.md 3章）
const ASSET_ACCOUNT_CATEGORIES: ReadonlySet<CategoryKey> = new Set<CategoryKey>(['tangible', 'intangible', 'investment', 'deferred'])

// 資産の勘定科目に選べる勘定科目か。固定資産・繰延資産の勘定科目。減価償却累計額は選べない
export function isAssetAccount(account: YearAccount): boolean {
  return ASSET_ACCOUNT_CATEGORIES.has(account.category) && account.role !== 'accumulatedDepreciation'
}

// 取得日が年度より前の資産か（期首の帳簿価額を入れる資産）
export function isAcquiredBeforeYear(acquiredOn: string, year: number): boolean {
  return acquiredOn < `${year}-01-01`
}

function isAcquiredOnInRange(acquiredOn: string, year: number): boolean {
  return isValidDate(acquiredOn) && acquiredOn >= FIRST_ACQUIRED_ON && acquiredOn <= `${year}-12-31`
}

function isCostValid(cost: number): boolean {
  return Number.isInteger(cost) && isInRange(cost, LINE_AMOUNT)
}

function isUsefulLifeValid(usefulLife: number): boolean {
  return Number.isInteger(usefulLife) && isInRange(usefulLife, USEFUL_LIFE)
}

// 入力欄の耐用年数の横に出す償却率。耐用年数が決まりに合わない間は null
export function rateOfUsefulLife(usefulLife: number): number | null {
  return isUsefulLifeValid(usefulLife) ? straightLineRate(usefulLife) : null
}

// 値の決まりに合わない点を、全部返す（合っていれば空）。資産管理台帳の入力欄と、帳簿を変える所の両方が使う。
// 期首の帳簿価額は、取得日が年度より前の資産でだけ調べる
export function assetValuesRejections(values: AssetValues, year: Pick<YearFile, 'year' | 'accounts'>): AssetEditRejection[] {
  const rejections: AssetEditRejection[] = []
  if (values.name.trim() === '') rejections.push('emptyName')
  else if (leadingFormulaSymbol(values.name) !== null) rejections.push('leadingFormulaSymbol')
  const account = year.accounts.find((item) => item.id === values.accountId)
  if (account === undefined || !isAssetAccount(account)) rejections.push('invalidAccount')
  if (!isValidDate(values.acquiredOn)) rejections.push('invalidAcquiredOn')
  else if (values.acquiredOn < FIRST_ACQUIRED_ON) rejections.push('acquiredTooEarly')
  else if (!isAcquiredOnInRange(values.acquiredOn, year.year)) rejections.push('acquiredAfterYear')
  if (!isCostValid(values.cost)) rejections.push('invalidCost')
  if (!isUsefulLifeValid(values.usefulLife)) rejections.push('invalidUsefulLife')
  if (!Number.isInteger(values.businessPercent) || !isInRange(values.businessPercent, PERCENT)) rejections.push('invalidPercent')
  // 取得日・取得価額を読めないときは、期首の帳簿価額の範囲が決まらないので、そちらの理由だけを返す
  if (isCostValid(values.cost) && isValidDate(values.acquiredOn) && isAcquiredBeforeYear(values.acquiredOn, year.year)) {
    if (!Number.isInteger(values.openingBookValue) || !isInRange(values.openingBookValue, { min: 1, max: values.cost })) rejections.push('invalidOpeningBookValue')
  }
  return rejections
}

// 入力欄の「期首の帳簿価額」に初めに入れる値（取得日・取得価額・耐用年数から、定額法で計算した値）。
// 3つのどれかが決まりに合わない間は null
export function suggestedOpeningBookValue(values: Pick<AssetValues, 'acquiredOn' | 'cost' | 'usefulLife'>, year: number): number | null {
  if (!isAcquiredOnInRange(values.acquiredOn, year) || !isCostValid(values.cost) || !isUsefulLifeValid(values.usefulLife)) return null
  return initialOpeningBookValue(values, year)
}

// 保存する資産の期首の帳簿価額。取得日が年度より前の資産は入れた値、年度の中に取得した資産は取得価額
function openingBookValueOf(values: AssetValues, year: number): number {
  return isAcquiredBeforeYear(values.acquiredOn, year) ? values.openingBookValue : values.cost
}

// 金額の計算に使わない値の理由（名前と勘定科目）
const REJECTIONS_OUTSIDE_AMOUNTS: ReadonlySet<AssetEditRejection> = new Set<AssetEditRejection>(['emptyName', 'leadingFormulaSymbol', 'invalidAccount'])

// 入力欄の「この内容だと」に出す金額と、今年に償却する月数（保存したときの金額と同じ計算）。
// 金額の計算に使う値（取得日・取得価額・耐用年数・事業割合・期首の帳簿価額）が決まりに合わない間は null
export function assetAmounts(values: AssetValues, year: Pick<YearFile, 'year' | 'accounts'>): (DepreciationAmounts & { months: number }) | null {
  if (assetValuesRejections(values, year).some((rejection) => !REJECTIONS_OUTSIDE_AMOUNTS.has(rejection))) return null
  const amounts = calculateDepreciation({ ...values, openingBookValue: openingBookValueOf(values, year.year) }, year.year)
  return { ...amounts, months: depreciationMonths(values.acquiredOn, year.year) }
}

// 決まりに合った値から、保存する資産を作る。償却率は耐用年数から、今年の償却費と期末の帳簿価額は calculateDepreciation で決める
function buildAsset(id: string, values: AssetValues, year: number): Asset {
  const openingBookValue = openingBookValueOf(values, year)
  const { depreciation, closingBookValue } = calculateDepreciation({ ...values, openingBookValue }, year)
  return {
    id,
    name: values.name,
    accountId: values.accountId,
    acquiredOn: values.acquiredOn,
    cost: values.cost,
    method: ASSET_METHOD,
    assetType: values.assetType,
    usefulLife: values.usefulLife,
    rate: straightLineRate(values.usefulLife),
    businessPercent: values.businessPercent,
    openingBookValue,
    depreciation,
    closingBookValue,
    disposedOn: null,
  }
}

function isSameAsset(a: Asset, b: Asset): boolean {
  return (Object.keys(a) as (keyof Asset)[]).every((key) => a[key] === b[key])
}

// 変えたあとの年度。今の値と同じ値への変更では、渡された年度をそのまま返す（帳簿を置き換えず、取り消しの1回分にも積まないため）。
// 新しく入る減価償却の伝票は、番号と記帳日をまだ持たない（開いている帳簿を置き換える所が入れる）
export type AssetEditResult = { ok: true; year: YearFile | PendingYearFile } | { ok: false; reason: AssetEditRejection }

export type AssetEditContext = DepreciationVoucherContext & {
  // 足す資産の ID（既にある資産と、帳簿に残る減価償却の伝票が指す資産の ID と重ならないもの）を作る
  newAssetId: () => string
}

function findAsset(year: YearFile | PendingYearFile, id: string): Asset {
  const found = year.assets.find((asset) => asset.id === id)
  if (found === undefined) throw new Error(`資産 ${id} が、資産の一覧にない`)
  return found
}

function withAssets(year: YearFile | PendingYearFile, assets: Asset[], context: AssetEditContext): PendingYearFile {
  const next = { ...year, assets }
  return { ...next, vouchers: rebuildDepreciationVouchers(next, context) }
}

// 資産を足す・変える・消す。確定済みの年度かどうかは、ここでは見ない（開いている帳簿を置き換える所が止める）。
// 番号と記帳日をまだ持たない伝票のある年度も受け取る（取り込みで、資産を続けて足すため）
export function editAssets(year: YearFile | PendingYearFile, operation: AssetOperation, context: AssetEditContext): AssetEditResult {
  if (operation.type === 'delete') {
    const target = findAsset(year, operation.id)
    return { ok: true, year: withAssets(year, year.assets.filter((asset) => asset !== target), context) }
  }
  const target = operation.type === 'update' ? findAsset(year, operation.id) : null
  const [rejection] = assetValuesRejections(operation, year)
  if (rejection !== undefined) return { ok: false, reason: rejection }
  // 資産の ID は、伝票の ID より先に作る
  const built = buildAsset(target === null ? context.newAssetId() : target.id, operation, year.year)
  if (target === null) return { ok: true, year: withAssets(year, [...year.assets, built], context) }
  // 売った日・捨てた日は、入力欄に無いので、保存してある値を残す
  const updated: Asset = { ...built, disposedOn: target.disposedOn }
  if (isSameAsset(updated, target)) return { ok: true, year }
  return { ok: true, year: withAssets(year, year.assets.map((asset) => (asset === target ? updated : asset)), context) }
}
