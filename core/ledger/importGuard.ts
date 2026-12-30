// 取り込みを止める条件と、開始残高の扱い（Issue 旧#59 の Q7）。帳簿には入れず、判定だけを返す。渡された値は書き換えない。
//   伝票が1件でもある年度には取り込まない（消した伝票は年度の伝票に無いので数えない。自動で作った伝票と、入力途中の伝票は数える）
//   年度の外の日付が1件でもあれば止める。.tien の会計期間が、年度の1月1日〜12月31日でないときも止める
//   開始残高: 年度の開始残高が全部0円なら、取り込む値を入れる。0円でないときは、同じときだけ取り込める。違えば、差を返す
import { statementOfTotal } from '../model'
import type { ImportedJournal, ImportedOpening, YearAccount, YearFile } from '../model'
import { signedAmount } from './balance'
import type { ImportResolution } from './importNames'

export type ImportBlocker =
  | { kind: 'closedYear' }
  | { kind: 'hasVouchers' }
  // lines: 年度の外の日付の伝票の、1行目の sourceLine
  | { kind: 'datesOutsideYear'; lines: number[] }
  | { kind: 'periodMismatch' }

// 日付を持たない伝票（RingoKeiriTien の決算整理の伝票）は、年度の12月31日に入るので、年度の外にならない
export function isOutsideYear(date: string | null, year: number): boolean {
  return date !== null && (date < `${year}-01-01` || date > `${year}-12-31`)
}

// 取り込みを止める理由を、当たるものを全部返す（無ければ空）。
// tienPeriod は、.tien の会計期間（書き出しテキストでは null）
export function importTargetBlockers(year: YearFile, journal: ImportedJournal, tienPeriod: { start: string; end: string } | null): ImportBlocker[] {
  const blockers: ImportBlocker[] = []
  if (year.status === 'closed') blockers.push({ kind: 'closedYear' })
  if (year.vouchers.length > 0) blockers.push({ kind: 'hasVouchers' })
  const outside = journal.vouchers.filter((voucher) => isOutsideYear(voucher.date, year.year)).map((voucher) => voucher.sourceLine)
  if (outside.length > 0) blockers.push({ kind: 'datesOutsideYear', lines: outside })
  if (tienPeriod !== null && (tienPeriod.start !== `${year.year}-01-01` || tienPeriod.end !== `${year.year}-12-31`)) blockers.push({ kind: 'periodMismatch' })
  return blockers
}

// 帳簿の勘定科目・補助科目ごとの開始残高（勘定科目全体なら subAccountId は null。金額は勘定科目の貸借の側をプラスとする）
export type PlannedOpening = { accountId: string; subAccountId: string | null; opening: number }

export type OpeningDiff = { accountId: string; subAccountId: string | null; current: number; imported: number }

// 当て先の決まっていない名前
export type UnresolvedImportName = { kind: 'unresolvedAccount'; name: string } | { kind: 'unresolvedSubAccount'; accountName: string; name: string }

export type OpeningPlan =
  // 年度の開始残高が全部0円: 入れる値（取り込む値のある勘定科目・補助科目だけ）
  | { type: 'set'; openings: PlannedOpening[] }
  // 年度の開始残高が、取り込む値と全部同じ
  | { type: 'same' }
  // 違う（上書きしない）。損益の勘定科目に0円でない値を入れることになるときも、ここに入る
  | { type: 'mismatch'; diffs: OpeningDiff[] }
  // 当て先の決まっていない名前がある
  | { type: 'unresolved'; names: UnresolvedImportName[] }
  // 開始残高の入っていない取り込み元（書き出しテキスト）。開始残高に触れない
  | { type: 'none' }

function keyOf(accountId: string, subAccountId: string | null): string {
  return subAccountId === null ? accountId : `${accountId}/${subAccountId}`
}

function isProfitAndLoss(account: YearAccount): boolean {
  return statementOfTotal(account.total) === 'incomeStatement'
}

// 当て先の勘定科目・補助科目ごとに、取り込む開始残高を足す（同じ当て先になる名前は足し、貸借が当て先と違う金額は符号を変える）
function importedOpenings(year: YearFile, openings: readonly ImportedOpening[], resolution: ImportResolution): { amounts: Map<string, PlannedOpening>; unresolved: UnresolvedImportName[] } {
  const accountById = new Map(year.accounts.map((account) => [account.id, account]))
  const amounts = new Map<string, PlannedOpening>()
  const unresolved: UnresolvedImportName[] = []
  const addUnresolved = (name: UnresolvedImportName): void => {
    if (!unresolved.some((item) => JSON.stringify(item) === JSON.stringify(name))) unresolved.push(name)
  }
  for (const opening of openings) {
    const target = resolution.accounts.get(opening.accountName)
    if (target === undefined) {
      addUnresolved({ kind: 'unresolvedAccount', name: opening.accountName })
      continue
    }
    let subAccountId: string | null = null
    if (opening.subAccountName !== null) {
      const found = target.subAccounts.get(opening.subAccountName)
      if (found === undefined) {
        addUnresolved({ kind: 'unresolvedSubAccount', accountName: opening.accountName, name: opening.subAccountName })
        continue
      }
      subAccountId = found
    }
    const account = accountById.get(target.accountId)
    if (account === undefined) throw new Error(`当て先の勘定科目 ${target.accountId} が、年度の勘定科目の一覧に無い`)
    const key = keyOf(target.accountId, subAccountId)
    const planned = amounts.get(key) ?? { accountId: target.accountId, subAccountId, opening: 0 }
    planned.opening += signedAmount(account.side, opening.side, opening.amount)
    amounts.set(key, planned)
  }
  return { amounts, unresolved }
}

export function planImportOpenings(year: YearFile, openings: readonly ImportedOpening[] | null, resolution: ImportResolution): OpeningPlan {
  if (openings === null) return { type: 'none' }
  const { amounts, unresolved } = importedOpenings(year, openings, resolution)
  if (unresolved.length > 0) return { type: 'unresolved', names: unresolved }
  // 年度の勘定科目・補助科目の順。取り込む値の当て先は、どれも年度の勘定科目・補助科目にある
  const current = new Map<string, PlannedOpening>()
  for (const account of year.accounts) {
    current.set(keyOf(account.id, null), { accountId: account.id, subAccountId: null, opening: account.opening })
    for (const sub of account.subAccounts) current.set(keyOf(account.id, sub.id), { accountId: account.id, subAccountId: sub.id, opening: sub.opening })
  }
  for (const [key, item] of amounts) {
    if (!current.has(key)) throw new Error(`当て先の補助科目 ${item.subAccountId} が、勘定科目 ${item.accountId} の補助科目の一覧に無い`)
  }
  const diffOf = ([key, now]: [string, PlannedOpening]): OpeningDiff | null => {
    const imported = amounts.get(key)?.opening ?? 0
    return imported === now.opening ? null : { accountId: now.accountId, subAccountId: now.subAccountId, current: now.opening, imported }
  }
  const isAllZero = [...current.values()].every((item) => item.opening === 0)
  if (isAllZero) {
    // 損益の勘定科目には、開始残高を入れられない（保存形式.md 4.2）
    const profitAndLoss = new Set(year.accounts.filter(isProfitAndLoss).map((account) => account.id))
    const invalid = [...amounts.values()].filter((item) => item.opening !== 0 && profitAndLoss.has(item.accountId))
    if (invalid.length > 0) return { type: 'mismatch', diffs: invalid.map((item) => ({ accountId: item.accountId, subAccountId: item.subAccountId, current: 0, imported: item.opening })) }
    return { type: 'set', openings: [...amounts.values()].map((item) => ({ ...item })) }
  }
  const diffs = [...current].map(diffOf).filter((diff): diff is OpeningDiff => diff !== null)
  return diffs.length === 0 ? { type: 'same' } : { type: 'mismatch', diffs }
}
