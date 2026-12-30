// 科目・補助科目の残高。元帳・試算表・繰越は、ここを使う。
import type { Side, VoucherEntry, YearFile } from '../model'
import { confirmedVouchers, isBeforePeriod, isInPeriod } from './period'
import type { Period } from './period'

// 期間の残高（整数、円）。残高は科目の貸借の側をプラスとする。
export type Balance = {
  // 開始残高 = 年度の開始残高 + 期間より前の伝票の増減
  opening: number
  // 期間内の借方・貸方の金額の合計（科目の貸借に関係なく足す）
  debitTotal: number
  creditTotal: number
  // 終了残高 = 開始残高 + 期間内の増減
  ending: number
}

export type SubAccountBalance = {
  subAccountId: string
  balance: Balance
}

export type AccountBalance = {
  accountId: string
  // 補助科目の分を含む、科目全体の残高
  balance: Balance
  // 補助科目ごとの残高（科目の補助科目の一覧の順）
  subAccounts: SubAccountBalance[]
  // 補助科目を付けていない分 = 科目 − 補助科目の合計（保存形式.md 4.2）
  unassigned: Balance
}

// 取引の無い残高（開始残高・借方合計・貸方合計・終了残高がすべて0）。試算表の「取引のない勘定科目を隠す」で使う
export function isInactiveBalance(balance: Balance): boolean {
  return balance.opening === 0 && balance.debitTotal === 0 && balance.creditTotal === 0 && balance.ending === 0
}

function startBalance(opening: number): Balance {
  return { opening, debitTotal: 0, creditTotal: 0, ending: opening }
}

// 科目の貸借の側をプラスとした増減。元帳の行ごとの残高も、これで積み上げる。
// 0 の符号を変えると -0 になり、画面に「-0」と出るので、0 はそのまま返す。
export function signedAmount(side: Side, entrySide: Side, amount: number): number {
  return side === entrySide || amount === 0 ? amount : -amount
}

function addEntry(balance: Balance, side: Side, entrySide: Side, amount: number, isInside: boolean): void {
  const delta = signedAmount(side, entrySide, amount)
  balance.ending += delta
  if (!isInside) {
    balance.opening += delta
    return
  }
  if (entrySide === 'debit') balance.debitTotal += amount
  else balance.creditTotal += amount
}

function subtract(whole: Balance, parts: readonly Balance[]): Balance {
  return parts.reduce<Balance>(
    (rest, part) => ({
      opening: rest.opening - part.opening,
      debitTotal: rest.debitTotal - part.debitTotal,
      creditTotal: rest.creditTotal - part.creditTotal,
      ending: rest.ending - part.ending,
    }),
    { ...whole },
  )
}

// 計算中の科目。貸借（side）は返さない。
type Target = { accountId: string; side: Side; balance: Balance; subAccounts: SubAccountBalance[] }

// 期間の残高を、年度の科目の一覧の順で全科目について返す。
// 確定した伝票だけを使い、科目・補助科目は ID で突き合わせる（伝票の名前は使わない）。
// 科目の貸借は、年度のファイルの科目の side を使う。
export function calculateBalances(year: YearFile, period: Period): AccountBalance[] {
  return calculateBalancesWithRangeCheck(year, period).balances
}

export function calculateBalancesWithRangeCheck(year: YearFile, period: Period): { balances: AccountBalance[]; isOutOfRange: boolean } {
  let isOutOfRange = false
  const targets: Target[] = year.accounts.map((account) => ({
    accountId: account.id,
    side: account.side,
    balance: startBalance(account.opening),
    subAccounts: account.subAccounts.map((sub) => ({ subAccountId: sub.id, balance: startBalance(sub.opening) })),
  }))
  const targetById = new Map(targets.map((target) => [target.accountId, target]))

  const addToTarget = (entry: VoucherEntry, entrySide: Side, isInside: boolean, voucherId: string): void => {
    const target = targetById.get(entry.accountId)
    if (target === undefined) {
      throw new Error(`伝票 ${voucherId} の科目 ${entry.accountId} が、年度の科目の一覧にありません`)
    }
    addEntry(target.balance, target.side, entrySide, entry.amount, isInside)
    if (!Number.isSafeInteger(target.balance.ending)) isOutOfRange = true
    if (entry.subAccountId === null) return
    const sub = target.subAccounts.find((candidate) => candidate.subAccountId === entry.subAccountId)
    if (sub === undefined) {
      throw new Error(`伝票 ${voucherId} の補助科目 ${entry.subAccountId} が、科目 ${entry.accountId} の補助科目の一覧にありません`)
    }
    addEntry(sub.balance, target.side, entrySide, entry.amount, isInside)
  }

  for (const voucher of confirmedVouchers(year.vouchers)) {
    const isInside = isInPeriod(voucher, period)
    if (!isInside && !isBeforePeriod(voucher, period)) continue
    for (const line of voucher.lines) {
      if (line.debit !== null) addToTarget(line.debit, 'debit', isInside, voucher.id)
      if (line.credit !== null) addToTarget(line.credit, 'credit', isInside, voucher.id)
    }
  }

  const balances = targets.map((target) => ({
    accountId: target.accountId,
    balance: target.balance,
    subAccounts: target.subAccounts,
    unassigned: subtract(
      target.balance,
      target.subAccounts.map((sub) => sub.balance),
    ),
  }))
  return { balances, isOutOfRange }
}
