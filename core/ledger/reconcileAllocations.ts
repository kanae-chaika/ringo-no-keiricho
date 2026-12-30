// 未確定の年度を開くときに、年度のファイルの按分の割合を office.json に合わせる計算（保存形式.md 4.5）。
// 割合は office.json を正とする。確定済みの年度は、確定したときの割合のまま残す。渡された値は書き換えない。
import { validateYearFile } from '../io/validate'
import type { Allocation, OfficeFile, YearFile } from '../model'

function isSameAllocation(a: Allocation, b: Allocation): boolean {
  return a.id === b.id && a.accountId === b.accountId && a.subAccountId === b.subAccountId && a.businessPercent === b.businessPercent
}

// 割合を合わせた年度。読んだ内容のまま開くとき（確定済みの年度、食い違いが無い、合わせると検査を通らない）は null。
export function reconcileAllocations(office: OfficeFile, year: YearFile): YearFile | null {
  if (year.status === 'closed') return null
  const isSame = office.allocations.length === year.allocations.length && office.allocations.every((allocation, index) => isSameAllocation(allocation, year.allocations[index]))
  if (isSame) return null
  const reconciled: YearFile = { ...year, allocations: office.allocations.map((allocation) => ({ ...allocation })) }
  // 年度のファイルに無い勘定科目を指す割合など。帳簿は必ず開けるようにする（reconcileAccounts と同じ決まり）
  return validateYearFile(reconciled).length === 0 ? reconciled : null
}
