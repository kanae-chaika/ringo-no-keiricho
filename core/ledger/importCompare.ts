// 取り込んだあとの試算表を、元の帳簿と比べる（要件定義.md 7章「取り込んだあと、試算表を RingoKeiriTien と見比べて確かめる」）。
//   元の側: 取り込んだ仕訳と開始残高を、当て先の勘定科目ごとに足したもの（人が RingoKeiriTien の試算表と見比べるため、勘定科目ごとに返す）
//   取り込んだあとの側: 試算表と共通の残高計算で、途中の範囲超過も確かめる
// 開始残高の入っていない取り込み元（書き出しテキスト）では、開始残高と終了残高を比べない。補助科目では比べない。
import type { ImportedJournal, Side, YearFile } from '../model'
import { calculateBalancesWithRangeCheck, signedAmount } from './balance'
import type { Balance } from './balance'
import type { UnresolvedImportName } from './importGuard'
import type { ImportResolution } from './importNames'

// 元の側の残高。開始残高の入っていない取り込み元では、開始残高と終了残高は null
export type SourceBalance = { opening: number | null; debitTotal: number; creditTotal: number; ending: number | null }

export type ComparedAccount = {
  accountId: string
  source: SourceBalance
  imported: Balance
  isMatched: boolean
}

export type ComparedTotal = { debitTotal: number; creditTotal: number }

export type TrialBalanceComparison = {
  // 年度の勘定科目の一覧の順
  accounts: ComparedAccount[]
  // 借方・貸方の総計（元の側は、当て先の決まっていない名前の金額も含む）
  total: { source: ComparedTotal; imported: ComparedTotal }
  // 当て先の決まっていない名前（あれば一致しない）
  unresolved: UnresolvedImportName[]
  isOutOfRange: boolean
  isMatched: boolean
}

function hasSafeTotals(total: ComparedTotal): boolean {
  return Number.isSafeInteger(total.debitTotal) && Number.isSafeInteger(total.creditTotal)
}

function isSafeBalance(balance: SourceBalance): boolean {
  return hasSafeTotals(balance) && (balance.opening === null || Number.isSafeInteger(balance.opening)) && (balance.ending === null || Number.isSafeInteger(balance.ending))
}

function isSameSource(source: SourceBalance, imported: Balance): boolean {
  if (source.debitTotal !== imported.debitTotal || source.creditTotal !== imported.creditTotal) return false
  return (source.opening === null || source.opening === imported.opening) && (source.ending === null || source.ending === imported.ending)
}

export function compareImportedTrialBalance(journal: ImportedJournal, year: YearFile, resolution: ImportResolution): TrialBalanceComparison {
  const hasOpenings = journal.openings !== null
  // 当て先の勘定科目ごとの、元の側の残高と、その勘定科目の貸借
  const sources = new Map<string, { balance: SourceBalance; side: Side }>(
    year.accounts.map((account) => [account.id, { balance: { opening: hasOpenings ? 0 : null, debitTotal: 0, creditTotal: 0, ending: hasOpenings ? 0 : null }, side: account.side }]),
  )
  const unresolved: UnresolvedImportName[] = []
  const sourceTotal: ComparedTotal = { debitTotal: 0, creditTotal: 0 }
  const targetOf = (accountName: string): { balance: SourceBalance; side: Side } | null => {
    const target = resolution.accounts.get(accountName)
    if (target === undefined) {
      if (!unresolved.some((item) => item.kind === 'unresolvedAccount' && item.name === accountName)) unresolved.push({ kind: 'unresolvedAccount', name: accountName })
      return null
    }
    const found = sources.get(target.accountId)
    if (found === undefined) throw new Error(`当て先の勘定科目 ${target.accountId} が、年度の勘定科目の一覧に無い`)
    return found
  }

  // 残高は後の仕訳で範囲内に戻っても、途中で失った精度は戻らない
  let isOutOfRange = false
  for (const opening of journal.openings ?? []) {
    // 勘定科目全体の開始残高は、補助科目の分を含む
    if (opening.subAccountName !== null) continue
    const target = targetOf(opening.accountName)
    if (target === null) continue
    const amount = signedAmount(target.side, opening.side, opening.amount)
    target.balance.opening = (target.balance.opening ?? 0) + amount
    target.balance.ending = (target.balance.ending ?? 0) + amount
    if (!Number.isSafeInteger(target.balance.opening)) isOutOfRange = true
  }
  for (const voucher of journal.vouchers) {
    for (const line of voucher.lines) {
      for (const [entry, entrySide] of [
        [line.debit, 'debit'],
        [line.credit, 'credit'],
      ] as const) {
        if (entry === null) continue
        if (entrySide === 'debit') sourceTotal.debitTotal += entry.amount
        else sourceTotal.creditTotal += entry.amount
        const target = targetOf(entry.accountName)
        if (target === null) continue
        if (entrySide === 'debit') target.balance.debitTotal += entry.amount
        else target.balance.creditTotal += entry.amount
        if (target.balance.ending !== null) {
          target.balance.ending += signedAmount(target.side, entrySide, entry.amount)
          if (!Number.isSafeInteger(target.balance.ending)) isOutOfRange = true
        }
      }
    }
  }

  const importedTotal: ComparedTotal = { debitTotal: 0, creditTotal: 0 }
  const imported = calculateBalancesWithRangeCheck(year, { type: 'all' })
  if (imported.isOutOfRange) isOutOfRange = true
  const accounts = imported.balances.map((row): ComparedAccount => {
    importedTotal.debitTotal += row.balance.debitTotal
    importedTotal.creditTotal += row.balance.creditTotal
    const source = sources.get(row.accountId)
    if (source === undefined) throw new Error(`勘定科目 ${row.accountId} の、元の側の残高が無い`)
    const isSafe = isSafeBalance(source.balance) && isSafeBalance(row.balance)
    if (!isSafe) isOutOfRange = true
    return { accountId: row.accountId, source: source.balance, imported: row.balance, isMatched: isSafe && isSameSource(source.balance, row.balance) }
  })
  if (!hasSafeTotals(sourceTotal) || !hasSafeTotals(importedTotal)) isOutOfRange = true
  const isTotalMatched = !isOutOfRange && sourceTotal.debitTotal === importedTotal.debitTotal && sourceTotal.creditTotal === importedTotal.creditTotal
  return {
    accounts,
    total: { source: sourceTotal, imported: importedTotal },
    unresolved,
    isOutOfRange,
    isMatched: unresolved.length === 0 && isTotalMatched && accounts.every((row) => row.isMatched),
  }
}
