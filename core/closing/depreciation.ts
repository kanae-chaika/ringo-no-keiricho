// 減価償却費の計算と、減価償却の伝票（要件定義.md 5.7、保存形式.md 4.6）。
// 資産管理台帳の入力欄の「この内容だと」、資産の保存、翌年の作成は、どれも calculateDepreciation の金額を使う（同じ計算を別に書かない）。
// 金額は整数（円）だけで計算する。ファイルには触らず、データを受け取ってデータを返す。渡された値は書き換えない。
//
// 確かめた国税庁の資料:
//   定額法の式（取得価額 × 定額法の償却率）・計算例・年の途中に取得したときの月割り:
//     https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2106.htm （タックスアンサー No.2106）
//   取得した月を1か月と数えること・未償却残高が1円になるまで償却すること・定額法の償却率の表（5ページ）:
//     https://www.nta.go.jp/taxes/shiraberu/shinkoku/tebiki/2025/pdf/037.pdf
//   償却費の1円未満を切り上げること:
//     https://www.keisan.nta.go.jp/r7yokuaru/aoiroshinkoku/hitsuyokeihi/genkashokyakuhi/hasushori.html
//   2007年3月31日以前に取得した資産は旧定額法で計算すること:
//     https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2100.htm （タックスアンサー No.2100）
// 経費に入る額（今年の償却費 × 事業割合）の1円未満を切り上げ、事業主貸を残りにすることは、国税庁の資料では確かめられていない（要件定義.md 10章）。
import type { Asset, AssetType, DepreciationMethod, PendingVoucher, PendingYearFile, VoucherEntry, VoucherLine, YearFile } from '../model'
import { findRoleAccount, indexAccounts, isSameVoucherContent } from '../ledger'
import { entryName } from '../ledger/entryInput'

// 今の定額法で計算できる、いちばん古い取得日（平成19年4月1日）。これより前に取得した資産は旧定額法で計算するので、登録を断る（国税庁 No.2100）
export const FIRST_ACQUIRED_ON = '2007-04-01'

// 資産管理台帳で使う償却方法（定額法だけ）
export const ASSET_METHOD: DepreciationMethod = 'straightLine'

// 定額法の償却率（平成19年4月1日以後に取得した資産）。耐用年数2年から50年までを、千分率の整数で持つ。
// 元: 国税庁 037.pdf の5ページ「減価償却資産の償却率等表」の「1 旧定額法、定額法の償却率表」の「定額法」の列
const STRAIGHT_LINE_RATES_PER_MILLE: ReadonlyMap<number, number> = new Map([
  [2, 500],
  [3, 334],
  [4, 250],
  [5, 200],
  [6, 167],
  [7, 143],
  [8, 125],
  [9, 112],
  [10, 100],
  [11, 91],
  [12, 84],
  [13, 77],
  [14, 72],
  [15, 67],
  [16, 63],
  [17, 59],
  [18, 56],
  [19, 53],
  [20, 50],
  [21, 48],
  [22, 46],
  [23, 44],
  [24, 42],
  [25, 40],
  [26, 39],
  [27, 38],
  [28, 36],
  [29, 35],
  [30, 34],
  [31, 33],
  [32, 32],
  [33, 31],
  [34, 30],
  [35, 29],
  [36, 28],
  [37, 28],
  [38, 27],
  [39, 26],
  [40, 25],
  [41, 25],
  [42, 24],
  [43, 24],
  [44, 23],
  [45, 23],
  [46, 22],
  [47, 22],
  [48, 21],
  [49, 21],
  [50, 20],
])

// 資産の種類ごとの耐用年数（要件定義.md 5.7 の表。元は「減価償却資産の耐用年数等に関する省令」の別表第一）
export const ASSET_TYPE_USEFUL_LIVES: Readonly<Record<AssetType, number>> = {
  computer: 4,
  camera: 5,
  copier: 5,
  metalDesk: 15,
  otherDesk: 8,
  keiCar: 4,
  passengerCar: 6,
  bicycle: 2,
}

function ratePerMilleOf(usefulLife: number): number {
  const rate = STRAIGHT_LINE_RATES_PER_MILLE.get(usefulLife)
  if (rate === undefined) throw new Error(`耐用年数 ${usefulLife}年 の定額法の償却率が、表にない`)
  return rate
}

// 定額法の償却率（0.25 など）。表にない耐用年数（2〜50年の外）では例外
export function straightLineRate(usefulLife: number): number {
  return ratePerMilleOf(usefulLife) / 1000
}

// 整数どうしの割り算の、1円未満の切り上げ。金額の端数は、すべてこの関数で切り上げる
function divideRoundingUp(numerator: number, denominator: number): number {
  const quotient = Math.floor(numerator / denominator)
  return numerator % denominator === 0 ? quotient : quotient + 1
}

function yearOf(date: string): number {
  return Number(date.slice(0, 4))
}

// その年度に償却する月数。年度より前に取得した資産は12か月。年度の中に取得した資産は、取得した月から12月まで（取得した月を1か月と数える）
export function depreciationMonths(acquiredOn: string, year: number): number {
  if (yearOf(acquiredOn) > year) throw new Error(`取得日 ${acquiredOn} が、年度 ${year} より後`)
  return yearOf(acquiredOn) < year ? 12 : 13 - Number(acquiredOn.slice(5, 7))
}

// 今年の償却費。取得価額 × 償却率 × 月数 ÷ 12 の1円未満を切り上げる。帳簿価額に1円を残すので、期首の帳簿価額 − 1円 を超えない
function depreciationOf(values: Pick<Asset, 'acquiredOn' | 'cost' | 'usefulLife' | 'openingBookValue'>, year: number): number {
  const full = divideRoundingUp(values.cost * ratePerMilleOf(values.usefulLife) * depreciationMonths(values.acquiredOn, year), 12 * 1000)
  return Math.max(0, Math.min(full, values.openingBookValue - 1))
}

export type DepreciationAmounts = {
  // 今年の償却費
  depreciation: number
  // 経費に入る額（今年の償却費 × 事業割合。1円未満は切り上げ）
  expense: number
  // 事業主貸にする額（今年の償却費 − 経費に入る額）
  ownerDraw: number
  // 期末の帳簿価額（期首の帳簿価額 − 今年の償却費）
  closingBookValue: number
}

// 今年の償却費を、経費に入る額と、事業主貸にする額に分ける。資産の表の「経費に入る額」と、減価償却の伝票の金額に使う
export function splitByBusinessPercent(depreciation: number, businessPercent: number): { expense: number; ownerDraw: number } {
  const expense = divideRoundingUp(depreciation * businessPercent, 100)
  return { expense, ownerDraw: depreciation - expense }
}

// その年度の償却費・経費に入る額・事業主貸にする額・期末の帳簿価額
export function calculateDepreciation(values: Pick<Asset, 'acquiredOn' | 'cost' | 'usefulLife' | 'businessPercent' | 'openingBookValue'>, year: number): DepreciationAmounts {
  const depreciation = depreciationOf(values, year)
  return { depreciation, ...splitByBusinessPercent(depreciation, values.businessPercent), closingBookValue: values.openingBookValue - depreciation }
}

// 期首の帳簿価額の初めの値。年度の中に取得した資産は取得価額。
// 年度より前に取得した資産は、取得した年から前の年まで、年ごとに償却したあとの帳簿価額（定額法）
export function initialOpeningBookValue(values: Pick<Asset, 'acquiredOn' | 'cost' | 'usefulLife'>, year: number): number {
  let bookValue = values.cost
  for (let passed = yearOf(values.acquiredOn); passed < year && bookValue > 1; passed++) {
    bookValue -= depreciationOf({ ...values, openingBookValue: bookValue }, passed)
  }
  return bookValue
}

// 翌年の帳簿に写す資産（保存形式.md 4.6）。期首の帳簿価額を前の年の期末にして、翌年の償却費と期末を計算する。
// 期首は取得日から計算し直さない（前の年に手で修正した値から続ける）
export function carryOverAssets(assets: readonly Asset[], nextYear: number): Asset[] {
  return assets.map((asset) => {
    const openingBookValue = asset.closingBookValue
    const { depreciation, closingBookValue } = calculateDepreciation({ ...asset, openingBookValue }, nextYear)
    return { ...asset, openingBookValue, depreciation, closingBookValue }
  })
}

function isDepreciationVoucher(voucher: PendingVoucher): voucher is Extract<PendingVoucher, { kind: 'depreciation' }> {
  return voucher.kind === 'depreciation'
}

// 伝票の ID・番号・日時のほかの、減価償却の伝票の中身。12月31日の決算整理で、借方が減価償却費（経費に入る額）と事業主貸（残り）、
// 貸方が資産の勘定科目（今年の償却費。減価償却累計額は使わない）。0円の行は作らない。摘要は資産の名前。
// 金額は、資産に保存してある今年の償却費と事業割合から作る（操作していない資産の償却費を、計算し直さない）
function depreciationContent(year: YearFile | PendingYearFile, asset: Asset) {
  const index = indexAccounts(year)
  const { expense, ownerDraw } = splitByBusinessPercent(asset.depreciation, asset.businessPercent)
  const credit: VoucherEntry = { ...entryName(index, asset.accountId, null), amount: asset.depreciation }
  const debits: VoucherEntry[] = []
  if (expense > 0) debits.push({ ...entryName(index, findRoleAccount(year, 'depreciation').id, null), amount: expense })
  if (ownerDraw > 0) debits.push({ ...entryName(index, findRoleAccount(year, 'ownerDraw').id, null), amount: ownerDraw })
  // 貸方は、1行目だけに書く
  const lines: VoucherLine<VoucherEntry>[] = debits.map((debit, lineIndex) => ({ debit, credit: lineIndex === 0 ? credit : null, text: asset.name }))
  return {
    date: `${year.year}-12-31`,
    closing: true,
    kind: 'depreciation' as const,
    draft: false as const,
    origin: { assetId: asset.id },
    lines,
    businessPercent: null,
  }
}

export type DepreciationVoucherContext = {
  // 新しい伝票と、訂正した伝票の日時
  at: string
  // 新しい伝票の ID（既にある伝票・履歴に残る伝票と重ならないもの）を作る
  newVoucherId: () => string
}

// 年度の伝票の全部を、年度の資産（year.assets）から作り直して返す（既にある伝票の順は保つ。新しい伝票は後ろに足す）。
// 資産1つにつき、減価償却の伝票を1つにする（保存形式.md 4.6）。
//   伝票がある資産: 同じ伝票（ID・番号・記帳日はそのまま）を、今の内容にする。中身が同じなら、そのまま使う
//   伝票がまだ無い資産: 新しい伝票を足す（番号と記帳日は、開いている帳簿を置き換える所が入れる）
//   資産を消した・今年の償却費が0円になった伝票: 消す
//   減価償却のほかの伝票: そのまま残す
export function rebuildDepreciationVouchers(year: YearFile | PendingYearFile, context: DepreciationVoucherContext): PendingVoucher[] {
  const depreciated = new Map(year.assets.filter((asset) => asset.depreciation > 0).map((asset) => [asset.id, asset]))
  const keptAssetIds = new Set<string>()
  const kept = year.vouchers.flatMap((voucher): PendingVoucher[] => {
    if (!isDepreciationVoucher(voucher)) return [voucher]
    const asset = depreciated.get(voucher.origin.assetId)
    // 同じ資産の伝票が2つあっても、残すのは1つだけ
    if (asset === undefined || keptAssetIds.has(asset.id)) return []
    keptAssetIds.add(asset.id)
    // 減価償却の伝票はアプリが作る確定した伝票で、入力途中にはならない
    if (voucher.draft) throw new Error(`減価償却の伝票 ${voucher.id} が入力途中になっている`)
    const updated = { ...voucher, ...depreciationContent(year, asset), updatedAt: context.at }
    return [isSameVoucherContent(updated, voucher) ? voucher : updated]
  })
  const added = [...depreciated.values()]
    .filter((asset) => !keptAssetIds.has(asset.id))
    .map((asset): PendingVoucher => ({ id: context.newVoucherId(), no: null, enteredAt: null, ...depreciationContent(year, asset), createdAt: context.at, updatedAt: context.at }))
  return [...kept, ...added]
}

// 前の年の期末の帳簿価額と、この年度の期首の帳簿価額が違う資産（資産管理台帳の知らせに使う）
export type OpeningBookValueGap = {
  assetId: string
  // この年度の資産の名前
  name: string
  // 前の年の期末の帳簿価額
  previousClosingBookValue: number
}

// この年度の資産のうち、前の年に同じ ID の資産があり、その期末の帳簿価額と、この年度の期首の帳簿価額が違うもの。この年度の資産の並びの順に返す。
// 前の年に同じ ID が無い資産（この年度で足した資産）は返さない
export function openingBookValueGaps(assets: readonly Asset[], previousAssets: readonly Asset[]): OpeningBookValueGap[] {
  const previousById = new Map(previousAssets.map((asset) => [asset.id, asset]))
  return assets.flatMap((asset): OpeningBookValueGap[] => {
    const previous = previousById.get(asset.id)
    if (previous === undefined || previous.closingBookValue === asset.openingBookValue) return []
    return [{ assetId: asset.id, name: asset.name, previousClosingBookValue: previous.closingBookValue }]
  })
}
