// 按分一括の金額と、年度を確定したときに入れる按分の伝票（要件定義.md 5.5、保存形式.md 3.5・4.5）。
// 未確定の年度の按分一括の画面の表、確定する前の帳票の金額、確定したときの伝票は、どれも calculateAllocations の金額を使う（同じ計算を別に書かない）。
// 確定済みの年度の画面の表は、確定したときの伝票に合う金額（shownAllocations）を使う。
// ファイルには触らず、データを受け取ってデータを返す。渡された値は書き換えない。
import type { Allocation, PendingVoucher, PendingYearFile, Voucher, VoucherEntry, YearFile } from '../model'
import { LINE_AMOUNT, isInRange } from '../io/ranges'
import { businessAmountOf, calculateBalances, findRoleAccount, indexAccounts, isSameVoucherContent, showUsedAccounts, voucherOnlyUsage } from '../ledger'
import type { AccountBalance, AllocationTarget } from '../ledger'
import { entryName } from '../ledger/entryInput'

// 按分一括の1行の金額（整数、円）
export type AllocationAmount = {
  allocation: Allocation
  // 1年の合計。個別に按分した伝票の分は入れない
  total: number
  // 事業用の金額。1円未満は四捨五入する
  business: number
  // 私用の金額（事業主貸へ振り替える分）= 1年の合計 − 事業用
  private: number
}

type AllocationVoucher = Extract<Voucher, { kind: 'allocation' }>
type DepreciationVoucher = Extract<Voucher, { kind: 'depreciation' }>
// 減価償却の伝票が、資産の事業割合でもう按分してあるか
type IsAllocatedDepreciation = (voucher: DepreciationVoucher) => boolean

function isAllocationVoucher(voucher: Voucher): voucher is AllocationVoucher {
  return voucher.kind === 'allocation'
}

// 1年の合計を出すときに使わない伝票。按分一括の伝票（前に確定したときのもの）は、合計を減らしてしまう。
// 個別に按分した伝票（businessPercent の入った伝票）は、もう按分してあるので、一括でもう一度按分しない。
function isOutsideAllocationTotal(voucher: Voucher, isAllocatedDepreciation: IsAllocatedDepreciation): boolean {
  if (isAllocationVoucher(voucher) || voucher.businessPercent !== null) return true
  return voucher.kind === 'depreciation' && isAllocatedDepreciation(voucher)
}

// 資産の事業割合で判定する。減価償却費は事業用を切り上げるので、資産の事業割合が100未満でも事業主貸の行が無いことがある。
function allocatedByAssetPercent(year: YearFile): IsAllocatedDepreciation {
  const allocatedAssetIds = new Set(year.assets.filter((asset) => asset.businessPercent < 100).map((asset) => asset.id))
  return (voucher) => allocatedAssetIds.has(voucher.origin.assetId)
}

// 前の版の判定（事業主貸の行があるか）。前の版で確定した年度の、確定したときの1年の合計を出すためだけに使う
function allocatedByOwnerDrawLine(year: YearFile): IsAllocatedDepreciation {
  const ownerDrawId = findRoleAccount(year, 'ownerDraw').id
  return (voucher) => voucher.lines.some((line) => line.debit !== null && line.debit.accountId === ownerDrawId)
}

// 按分一括の1年の合計に数える、勘定科目ごとの残高（全期間）
function countedBalances(year: YearFile, isAllocatedDepreciation: IsAllocatedDepreciation): ReadonlyMap<string, AccountBalance> {
  const counted: YearFile = { ...year, vouchers: year.vouchers.filter((voucher) => !isOutsideAllocationTotal(voucher, isAllocatedDepreciation)) }
  return new Map(calculateBalances(counted, { type: 'all' }).map((balance) => [balance.accountId, balance]))
}

function totalOf(balances: ReadonlyMap<string, AccountBalance>, target: AllocationTarget): number {
  const account = balances.get(target.accountId)
  if (account === undefined) throw new Error(`按分の対象の科目 ${target.accountId} が、年度の科目の一覧にありません`)
  if (target.subAccountId === null) return account.balance.ending
  const sub = account.subAccounts.find((candidate) => candidate.subAccountId === target.subAccountId)
  if (sub === undefined) throw new Error(`按分の対象の補助科目 ${target.subAccountId} が、科目 ${target.accountId} の補助科目の一覧にありません`)
  return sub.balance.ending
}

// 1年の合計のうちの、事業用の金額。1年の合計が0円以下のときは按分しない（全額を事業用のままにし、私用を0円にする）
function businessAmount(total: number, businessPercent: number): number {
  return total > 0 ? businessAmountOf(total, businessPercent) : total
}

// 年度の按分一括の行（year.allocations）ごとの、1年の合計・事業用・私用（行の順）。年度の全期間の、確定した伝票から計算する。
// 未確定の年度の year.allocations は、office.json の割合と同じ（割合を変えるとき・帳簿を開くときに合わせる。保存形式.md 4.5）
export function calculateAllocations(year: YearFile): AllocationAmount[] {
  return allocationAmounts(year, allocatedByAssetPercent(year))
}

function allocationAmounts(year: YearFile, isAllocatedDepreciation: IsAllocatedDepreciation): AllocationAmount[] {
  const { allocations } = year
  if (allocations.length === 0) return []
  const balances = countedBalances(year, isAllocatedDepreciation)
  return allocations.map((allocation) => {
    const total = totalOf(balances, allocation)
    const business = businessAmount(total, allocation.businessPercent)
    return { allocation, total, business, private: total - business }
  })
}

// 按分一括の画面の表に出す金額。未確定の年度は、今の経費と割合から計算した金額（calculateAllocations）。
// 確定済みの年度は、帳簿に入っている按分の伝票の私用の金額に合わせる。前の版は、切り上げで私用が0円になった減価償却費も1年の合計に数えて確定したので、
// 今の計算が伝票と合わず、前の版の計算なら合う行は、前の版の金額にする。
// 1年の合計は保存していないので、どちらの計算でも私用が同じ行は見分けられず、今の計算の金額になる
export function shownAllocations(year: YearFile): AllocationAmount[] {
  const current = calculateAllocations(year)
  if (year.status !== 'closed') return current
  const enteredPrivate = new Map(year.vouchers.filter(isAllocationVoucher).map((voucher) => [voucher.origin.allocationId, voucher.lines[0]?.credit?.amount]))
  const isEntered = (amount: AllocationAmount): boolean => (hasAllocationVoucher(amount) ? amount.private : undefined) === enteredPrivate.get(amount.allocation.id)
  if (current.every(isEntered)) return current
  const previous = allocationAmounts(year, allocatedByOwnerDrawLine(year))
  return current.map((amount, index) => (!isEntered(amount) && isEntered(previous[index]) ? previous[index] : amount))
}

// 按分一括に登録するとしたときの、勘定科目・補助科目ごとの1年の合計を出す関数（calculateAllocations と同じ集計）。
// 按分一括の画面の、補助科目の候補に出す合計に使う。補助科目が null なら、勘定科目でまとめた合計
export function allocationTotalsOf(year: YearFile): (target: AllocationTarget) => number {
  const balances = countedBalances(year, allocatedByAssetPercent(year))
  return (target) => totalOf(balances, target)
}

// 按分の伝票の摘要
function allocationText(allocation: Allocation): string {
  return `家事按分（私用 ${100 - allocation.businessPercent}%）`
}

// 伝票の ID・番号・日時のほかの、按分の伝票の中身。12月31日の決算整理で、借方が事業主貸、貸方が経費。
// 勘定科目でまとめた行は、貸方を補助科目なしにする
function allocationContent(year: YearFile, amount: AllocationAmount) {
  const index = indexAccounts(year)
  const { allocation } = amount
  const debit: VoucherEntry = { ...entryName(index, findRoleAccount(year, 'ownerDraw').id, null), amount: amount.private }
  const credit: VoucherEntry = { ...entryName(index, allocation.accountId, allocation.subAccountId), amount: amount.private }
  return {
    date: `${year.year}-12-31`,
    closing: true,
    kind: 'allocation' as const,
    draft: false as const,
    origin: { allocationId: allocation.id },
    lines: [{ debit, credit, text: allocationText(allocation) }],
    businessPercent: null,
  }
}

// 私用が1円以上の行だけが、伝票になる（0円以下の行は、伝票を作らず、仕訳の表にも出さない）
function hasAllocationVoucher(amount: AllocationAmount): boolean {
  return amount.private > 0
}

export type AllocationVoucherContext = {
  // 確定した日時。新しい伝票と、訂正した伝票の日時にする
  at: string
  // 新しい伝票の ID（既にある伝票・履歴に残る伝票と重ならないもの）を作る
  newVoucherId: () => string
}

// 年度を確定したときの伝票の一覧。割合1行につき、按分の伝票を1つにする（保存形式.md 4.5）。
//   前に確定したときの伝票がある行: 同じ伝票（ID・番号・記帳日はそのまま）を、今の金額にする。中身が同じなら、そのまま使う
//   伝票がまだ無い行: 新しい伝票を足す（番号と記帳日は、開いている帳簿を置き換える所が入れる）
//   行を消した・私用が0円以下になった伝票: 消す
//   amounts は、伝票になる行（私用が1円以上）の金額
function withAllocationVouchers(year: YearFile, amounts: readonly AllocationAmount[], context: AllocationVoucherContext): PendingVoucher[] {
  const amountById = new Map(amounts.map((amount) => [amount.allocation.id, amount]))
  const keptAllocationIds = new Set<string>()
  const kept = year.vouchers.flatMap((voucher): Voucher[] => {
    if (!isAllocationVoucher(voucher)) return [voucher]
    const amount = amountById.get(voucher.origin.allocationId)
    // 同じ行の伝票が2つあっても、残すのは1つだけ
    if (amount === undefined || keptAllocationIds.has(amount.allocation.id)) return []
    keptAllocationIds.add(amount.allocation.id)
    // 按分の伝票はアプリが作る確定した伝票で、入力途中にはならない
    if (voucher.draft) throw new Error(`按分の伝票 ${voucher.id} が入力途中になっている`)
    const updated: AllocationVoucher = { ...voucher, ...allocationContent(year, amount), updatedAt: context.at }
    return [isSameVoucherContent(updated, voucher) ? voucher : updated]
  })
  const added = [...amountById.values()]
    .filter((amount) => !keptAllocationIds.has(amount.allocation.id))
    .map((amount): PendingVoucher => ({ id: context.newVoucherId(), no: null, enteredAt: null, ...allocationContent(year, amount), createdAt: context.at, updatedAt: context.at }))
  return [...kept, ...added]
}

// 按分一括の仕訳が、帳簿のどの段階にあるか（要件定義.md 5.5）。
//   none: 按分一括に登録が無く、前の按分の伝票も帳簿に残っていない（印も知らせも出さない）
//   beforeClose: 確定する前（按分の伝票が、まだ帳簿に入っていない）
//   reopened: 確定を解除している間（未確定で、前に確定したときの按分の伝票が帳簿に残っている。登録をすべて消したあとも同じ）
//   closed: 確定済み（帳簿に入っている）
export type AllocationState = 'none' | 'beforeClose' | 'reopened' | 'closed'

export function allocationState(year: YearFile): AllocationState {
  const hasVouchers = year.vouchers.some(isAllocationVoucher)
  if (year.allocations.length === 0 && !hasVouchers) return 'none'
  if (year.status === 'closed') return 'closed'
  return hasVouchers ? 'reopened' : 'beforeClose'
}

// 計算した按分の伝票の、仮の ID・番号・日時。帳票の金額を出すためだけに使い、保存しない
function currentAllocationVoucher(year: YearFile, amount: AllocationAmount): Voucher {
  return { id: `current-${amount.allocation.id}`, no: 0, enteredAt: year.savedAt, createdAt: year.savedAt, updatedAt: year.savedAt, ...allocationContent(year, amount) }
}

// 帳票（合計残高試算表・年間推移試算表・補助残高一覧表）に使う年度。
// 確定する前と、確定を解除している間は、帳簿に残っている按分の伝票の代わりに、今の経費と割合から計算した伝票を入れる（保存形式.md 4.5）。
// 確定済みの年度と、按分一括に関わりの無い年度は、帳簿のまま。この年度は保存しない。
// 計算した伝票が使う勘定科目の「表示」も付ける（外れたままだと、事業主貸の行が帳票に出ない）
export function withCurrentAllocations(year: YearFile): YearFile {
  const state = allocationState(year)
  if (state === 'none' || state === 'closed') return year
  const current = calculateAllocations(year)
    .filter(hasAllocationVoucher)
    .map((amount) => currentAllocationVoucher(year, amount))
  const vouchers = [...year.vouchers.filter((voucher) => !isAllocationVoucher(voucher)), ...current]
  return { ...year, vouchers, accounts: showUsedAccounts(year.accounts, voucherOnlyUsage(current)) }
}

// 年度を確定したときの、按分一括の分（按分の伝票と、伝票が使う勘定科目の「表示」）を入れた年度。
// 割合（year.allocations）は変えない。確定済みの年度の割合は office.json に合わせないので、確定したときの割合が年度のファイルに残る（保存形式.md 4.5）。
// 按分の伝票の金額（私用）が、伝票の行の金額の範囲（保存形式.md 2章・4.3。上限は MAX_AMOUNT）を超える行があるときは、年度を作らない（overLimit）。
// 1年の合計から作る金額は入力の検査を通らないので、ここで確かめる（範囲の外の行を書くと、次に帳簿を開いたときに読めない）
export function applyAllocationsOnClose(year: YearFile, context: AllocationVoucherContext): { ok: true; year: PendingYearFile } | { ok: false; reason: 'overLimit' } {
  const amounts = calculateAllocations(year).filter(hasAllocationVoucher)
  if (!amounts.every((amount) => isInRange(amount.private, LINE_AMOUNT))) return { ok: false, reason: 'overLimit' }
  const vouchers = withAllocationVouchers(year, amounts, context)
  // 按分の伝票が使う勘定科目・補助科目の「表示」を付ける（要件定義.md 5.8「アプリが使ったら「表示」を自動で付ける」）。ほかの伝票は見ない
  const usage = voucherOnlyUsage(vouchers.filter((voucher) => voucher.kind === 'allocation'))
  return { ok: true, year: { ...year, vouchers, accounts: showUsedAccounts(year.accounts, usage) } }
}
