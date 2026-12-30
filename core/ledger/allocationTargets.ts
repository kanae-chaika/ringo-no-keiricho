// 按分の対象（勘定科目・補助科目）の判定（要件定義.md 5.1「個別の按分」・5.5「一括と個別の使い分け」、保存形式.md 3.5）。
// 一括か個別かは、勘定科目・補助科目ごとに、年度の中でどちらか片方だけにする。出納帳・按分一括・年度の確定が、ここを使う。
import type { Account, Allocation, CardUse, PendingVoucher } from '../model'

// 按分する経費（勘定科目と、補助科目。補助科目が無ければ null）
export type AllocationTarget = { accountId: string; subAccountId: string | null }

// 按分できる勘定科目か。按分できるのは経費（集計先が「経費合計」の勘定科目）だけ
export function isExpenseAccount(account: Pick<Account, 'total'>): boolean {
  return account.total === 'expense'
}

// 事業用の金額。全額 × 割合 ÷ 100 を四捨五入する（要件定義.md 5.1・5.5、保存形式.md 4.3）。私用の分は、全額からこの金額を引いて出す。
// 割合は整数（%）なので、整数のまま計算する（小数の誤差を出さない）。total は1以上
export function businessAmountOf(total: number, businessPercent: number): number {
  return Math.floor((total * businessPercent + 50) / 100)
}

// 按分一括の行が、その経費を按分するか。補助科目が null の行は、勘定科目でまとめて按分する
export function coversAllocationTarget(allocation: AllocationTarget, target: AllocationTarget): boolean {
  return allocation.accountId === target.accountId && (allocation.subAccountId === null || allocation.subAccountId === target.subAccountId)
}

// 按分一括の2つの行が、同じ経費を按分するか（同じ勘定科目・補助科目か、片方が勘定科目でまとめた行）
export function overlapsAllocation(a: AllocationTarget, b: AllocationTarget): boolean {
  return coversAllocationTarget(a, b) || coversAllocationTarget(b, a)
}

// その経費が、按分一括に登録してあるか
export function isBulkAllocated(allocations: readonly Allocation[], target: AllocationTarget): boolean {
  return allocations.some((allocation) => coversAllocationTarget(allocation, target))
}

// その経費を、個別に按分できるか（一括と個別は片方だけ。要件定義.md 5.5）。按分一括に登録した勘定科目・補助科目は、個別には按分できない。
// kept は、行の元の伝票・カードの利用が個別に按分していた経費。同じ経費を個別に按分していれば、按分一括に登録した経費でも按分を続ける
// （「この時点に戻す」で一括と個別が重なった行を、摘要などを直しただけで按分なしにしないため）。新しく按分するときと、経費を変えたときは断る
export function canAllocateIndividually(allocations: readonly Allocation[], target: AllocationTarget, kept: AllocationTarget | null): boolean {
  if (kept !== null && kept.accountId === target.accountId && kept.subAccountId === target.subAccountId) return true
  return !isBulkAllocated(allocations, target)
}

// 個別に按分した伝票の経費。個別に按分したかは、伝票に businessPercent が入っているかで見る（保存形式.md 3.5。別の印は持たない）。
// 経費は、1行目の借方（4.3）。勘定科目がまだ入っていない入力途中の伝票は null
export function individualAllocationTarget(voucher: PendingVoucher): AllocationTarget | null {
  if (voucher.businessPercent === null) return null
  const expense = voucher.lines[0]?.debit ?? null
  if (expense === null || expense.accountId === null) return null
  return { accountId: expense.accountId, subAccountId: expense.subAccountId }
}

// 個別に按分したカードの利用の経費。勘定科目がまだ入っていない入力途中の行は null
function cardUseAllocationTarget(use: CardUse): AllocationTarget | null {
  return use.businessPercent === null || use.accountId === null ? null : { accountId: use.accountId, subAccountId: use.subAccountId }
}

// 按分一括の行にしようとする経費が、個別に按分してあるか。出納帳の伝票と、カードの利用（入力途中の行は伝票が無いので、利用の側で見る）の両方を見る
export function isIndividuallyAllocated(year: { vouchers: readonly PendingVoucher[]; cardUses: readonly CardUse[] }, allocation: AllocationTarget): boolean {
  const targets = [...year.vouchers.map(individualAllocationTarget), ...year.cardUses.map(cardUseAllocationTarget)]
  return targets.some((target) => target !== null && coversAllocationTarget(allocation, target))
}

// 同じ勘定科目・補助科目で、前に個別に按分した伝票の割合（要件定義.md 5.1「前回の割合」）。最後に変えた伝票（updatedAt がいちばん新しいもの）の割合。
// 入力途中の伝票は数えない（確定できていない割合を、次の初期値にしないため）。
// exceptVoucherId は、いま入力している行の伝票（自分自身は「前回」に数えない）。前に按分していなければ null
export function previousBusinessPercent(vouchers: readonly PendingVoucher[], target: AllocationTarget, exceptVoucherId: string | null): number | null {
  let latest: PendingVoucher | null = null
  for (const voucher of vouchers) {
    if (voucher.id === exceptVoucherId || voucher.draft) continue
    const allocated = individualAllocationTarget(voucher)
    if (allocated === null || allocated.accountId !== target.accountId || allocated.subAccountId !== target.subAccountId) continue
    if (latest === null || Date.parse(voucher.updatedAt) > Date.parse(latest.updatedAt)) latest = voucher
  }
  return latest === null ? null : latest.businessPercent
}
