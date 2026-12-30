// 按分一括の割合を足す・変える・消すときの決まりと、変えたあとの一覧（要件定義.md 5.5、保存形式.md 3.5）。
// 決まりに合わない変更は、一覧を作らずに理由を返す（登録してある行は、前の値のまま残る）。渡された値は書き換えない。
import { PERCENT, isInRange } from '../io/ranges'
import type { Allocation, CardUse, PendingVoucher, YearAccount } from '../model'
import { isExpenseAccount, isIndividuallyAllocated, overlapsAllocation } from './allocationTargets'
import type { AllocationTarget } from './allocationTargets'
import { indexAccounts } from './names'

type AllocationValues = AllocationTarget & {
  // 事業用の割合（0〜100の整数）
  businessPercent: number
}

export type AllocationOperation = ({ type: 'add' } & AllocationValues) | ({ type: 'update'; id: string } & AllocationValues) | { type: 'delete'; id: string }

export type AllocationEditRejection =
  // 経費でない勘定科目
  | 'notExpense'
  // 0〜100の整数でない割合
  | 'invalidPercent'
  // 同じ勘定科目・補助科目か、勘定科目でまとめた行と補助科目の行が、ほかの行と重なる
  | 'duplicate'
  // 個別に按分してある（一括と個別は、勘定科目・補助科目ごとに片方だけ）
  | 'individuallyAllocated'

// 変えたあとの一覧。今の値と同じ値への変更では、渡された一覧をそのまま返す（帳簿を置き換えず、取り消しの1回分にも積まないため）
export type AllocationEditResult = { ok: true; allocations: readonly Allocation[] } | { ok: false; reason: AllocationEditRejection }

export type AllocationEditContext = {
  // 年度の勘定科目（経費かどうかと、補助科目がその勘定科目のものかを見る）
  accounts: readonly YearAccount[]
  // 年度の伝票とカードの利用（個別に按分してあるかを見る）
  vouchers: readonly PendingVoucher[]
  cardUses: readonly CardUse[]
  // 足す行の ID（既にある ID と重ならないもの）を作る
  newId: () => string
}

function findAllocation(allocations: readonly Allocation[], id: string): Allocation {
  const found = allocations.find((allocation) => allocation.id === id)
  if (found === undefined) throw new Error(`按分一括の行 ${id} が、登録した割合の一覧にない`)
  return found
}

// 行の値の決まり。others は、ほかの行（自分の行とは比べない）。
// isTargetKept は、登録してある行の勘定科目・補助科目を変えないとき（割合だけを変えるときは、個別の按分との重なりを見直さない）
function valuesRejection(values: AllocationValues, others: readonly Allocation[], isTargetKept: boolean, context: AllocationEditContext): AllocationEditRejection | null {
  const index = indexAccounts(context)
  if (!isExpenseAccount(index.account(values.accountId))) return 'notExpense'
  // 補助科目が、その勘定科目のものであること（無ければ例外。画面は、その勘定科目の補助科目だけを選ばせる）
  if (values.subAccountId !== null) index.subAccount(values.accountId, values.subAccountId)
  if (!Number.isInteger(values.businessPercent) || !isInRange(values.businessPercent, PERCENT)) return 'invalidPercent'
  if (others.some((other) => overlapsAllocation(other, values))) return 'duplicate'
  if (!isTargetKept && isIndividuallyAllocated(context, values)) return 'individuallyAllocated'
  return null
}

function add(allocations: readonly Allocation[], operation: Extract<AllocationOperation, { type: 'add' }>, context: AllocationEditContext): AllocationEditResult {
  const rejection = valuesRejection(operation, allocations, false, context)
  if (rejection !== null) return { ok: false, reason: rejection }
  const added: Allocation = { id: context.newId(), accountId: operation.accountId, subAccountId: operation.subAccountId, businessPercent: operation.businessPercent }
  return { ok: true, allocations: [...allocations, added] }
}

function update(allocations: readonly Allocation[], operation: Extract<AllocationOperation, { type: 'update' }>, context: AllocationEditContext): AllocationEditResult {
  const target = findAllocation(allocations, operation.id)
  const isTargetKept = target.accountId === operation.accountId && target.subAccountId === operation.subAccountId
  if (isTargetKept && target.businessPercent === operation.businessPercent) return { ok: true, allocations }
  const others = allocations.filter((allocation) => allocation !== target)
  const rejection = valuesRejection(operation, others, isTargetKept, context)
  if (rejection !== null) return { ok: false, reason: rejection }
  const updated: Allocation = { id: target.id, accountId: operation.accountId, subAccountId: operation.subAccountId, businessPercent: operation.businessPercent }
  return { ok: true, allocations: allocations.map((allocation) => (allocation === target ? updated : allocation)) }
}

export function editAllocations(allocations: readonly Allocation[], operation: AllocationOperation, context: AllocationEditContext): AllocationEditResult {
  switch (operation.type) {
    case 'add':
      return add(allocations, operation, context)
    case 'update':
      return update(allocations, operation, context)
    case 'delete': {
      const target = findAllocation(allocations, operation.id)
      return { ok: true, allocations: allocations.filter((allocation) => allocation !== target) }
    }
  }
}
