// 元帳（総勘定元帳・補助元帳）の行と、科目ごとの仕訳の件数（要件定義.md 5.6）。出納帳の画面も同じ計算を使う。
import type { DraftVoucherEntry, Side, Voucher, VoucherEntry, VoucherKind, VoucherLine, YearFile } from '../model'
import { calculateBalances, signedAmount } from './balance'
import type { Balance } from './balance'
import { indexAccounts } from './names'
import type { AccountIndex } from './names'
import { periodOfVoucher, vouchersInPeriod } from './period'
import type { ConfirmedVoucher, Period, VoucherPeriod } from './period'

// 相手の科目が2つ以上ある伝票の相手科目（保存形式.md 4.3）。保存はせず、元帳に出すときだけ使う。
const MULTIPLE_ACCOUNTS_NAME = '諸口'

// 対象の「補助科目を付けていない分だけ」の指定。対象の null は「勘定科目の全部」を表すので、別の値にして取り違えを型で防ぐ。
// 伝票・入力の行の subAccountId は、今までどおり null が「補助科目なし」。この値は伝票や保存するデータに入れない。
export const WITHOUT_SUB_ACCOUNT: unique symbol = Symbol('withoutSubAccount')

// 元帳・出納帳の対象
export type LedgerTarget = {
  accountId: string
  // null なら勘定科目の全部（総勘定元帳）、補助科目の ID ならその補助科目（補助元帳）、WITHOUT_SUB_ACCOUNT なら補助科目を付けていない分
  subAccountId: string | null | typeof WITHOUT_SUB_ACCOUNT
}

export type AccountLedgerOptions = LedgerTarget & { period: Period }

// 相手科目。「諸口」のときは accountId と補助科目が null。
export type Counterpart = {
  accountId: string | null
  accountName: string
  subAccountId: string | null
  subAccountName: string | null
}

export type AccountLedgerRow =
  // 期首の行（期間の開始残高）
  | { type: 'opening'; balance: number }
  // 記入の行。id と kind は、行から入力した画面へ移るために持つ。
  | {
      type: 'entry'
      voucherId: string
      kind: VoucherKind
      no: number
      date: string
      // 決算整理の伝票か。日付からは決めない（通常の12月31日の伝票と分ける）。
      isClosing: boolean
      counterpart: Counterpart
      // 対象の側の記入の補助科目の名前（年度の一覧の名前）。補助科目を付けていなければ null。
      subAccountName: string | null
      text: string
      debit: number | null
      credit: number | null
      balance: number
    }
  // 月ごとの合計の行。決算整理の伝票は12月の取引と分けて集計する（保存形式.md 4.3）ので、決算整理は別の区分にする。
  | { type: 'subtotal'; period: VoucherPeriod; debitTotal: number; creditTotal: number; balance: number }
  // 全体の合計の行
  | { type: 'total'; debitTotal: number; creditTotal: number; balance: number }

type EntryRow = Extract<AccountLedgerRow, { type: 'entry' }>

export type AccountVoucherCount = {
  accountId: string
  count: number
}

function opposite(side: Side): Side {
  return side === 'debit' ? 'credit' : 'debit'
}

function entryOf<E extends VoucherEntry | DraftVoucherEntry>(line: VoucherLine<E>, side: Side): E | null {
  return side === 'debit' ? line.debit : line.credit
}

// 相手は、同じ伝票の中で、記入と反対の側にある全記入。
// 片側だけの行がある伝票では同じ行の反対の側で相手が決まらないため、伝票全体で決める（文書も「相手の科目が2つ以上ある伝票」と伝票の単位で書いている）。
// 入力途中の伝票（出納帳に出す入力途中の振替伝票。要件定義.md 5.1）は、科目の無い記入を数えない。反対の側に科目が1つも無ければ相手なし（null）。
export function counterpartOf(voucher: ConfirmedVoucher, side: Side, index: AccountIndex): Counterpart
export function counterpartOf(voucher: Voucher, side: Side, index: AccountIndex): Counterpart | null
export function counterpartOf(voucher: Voucher, side: Side, index: AccountIndex): Counterpart | null {
  const lines: readonly VoucherLine<VoucherEntry | DraftVoucherEntry>[] = voucher.lines
  const others = lines.flatMap((line) => {
    const entry = entryOf(line, opposite(side))
    return entry === null || entry.accountId === null ? [] : [{ accountId: entry.accountId, subAccountId: entry.subAccountId }]
  })
  const accountIds = new Set(others.map((entry) => entry.accountId))
  if (accountIds.size === 0) {
    if (voucher.draft) return null
    // 確定した伝票は借方と貸方の合計が等しく（読み込みで検査している）、反対の側に必ず記入がある。
    throw new Error(`伝票 ${voucher.id} に、反対の側の記入がありません`)
  }
  if (accountIds.size > 1) {
    return { accountId: null, accountName: MULTIPLE_ACCOUNTS_NAME, subAccountId: null, subAccountName: null }
  }
  const accountId = others[0].accountId
  const subAccountIds = new Set(others.map((entry) => entry.subAccountId))
  const subAccountId = subAccountIds.size === 1 ? others[0].subAccountId : null
  return {
    accountId,
    accountName: index.account(accountId).name,
    subAccountId,
    subAccountName: subAccountId === null ? null : index.subAccount(accountId, subAccountId).name,
  }
}

function isSamePeriod(a: VoucherPeriod, b: VoucherPeriod): boolean {
  if (a.type === 'closing' || b.type === 'closing') return a.type === b.type
  return a.month === b.month
}

function subtotalOf(period: VoucherPeriod, entries: readonly EntryRow[]): AccountLedgerRow {
  return {
    type: 'subtotal',
    period,
    debitTotal: entries.reduce((total, row) => total + (row.debit === null ? 0 : row.debit), 0),
    creditTotal: entries.reduce((total, row) => total + (row.credit === null ? 0 : row.credit), 0),
    balance: entries[entries.length - 1].balance,
  }
}

// 記入の科目と補助科目の組が、対象に当たるか。
export function isLedgerTarget(target: LedgerTarget, accountId: string | null, subAccountId: string | null): boolean {
  if (accountId !== target.accountId) return false
  if (target.subAccountId === null) return true
  return subAccountId === (target.subAccountId === WITHOUT_SUB_ACCOUNT ? null : target.subAccountId)
}

// 伝票のどこかの行が、借方か貸方で対象を使っているか。入力途中の伝票も調べられる。
export function hasLedgerTargetEntry(voucher: Voucher, target: LedgerTarget): boolean {
  return voucher.lines.some((line) =>
    [line.debit, line.credit].some((entry) => entry !== null && isLedgerTarget(target, entry.accountId, entry.subAccountId)),
  )
}

// 対象の科目・補助科目の期間の残高。開始残高と合計は、calculateBalances の結果を使う（残高の計算を二重に書かない）。
export function targetBalance(year: YearFile, options: AccountLedgerOptions): Balance {
  const result = calculateBalances(year, options.period).find((item) => item.accountId === options.accountId)
  if (result === undefined) throw new Error(`科目 ${options.accountId} の残高がありません`)
  if (options.subAccountId === null) return result.balance
  if (options.subAccountId === WITHOUT_SUB_ACCOUNT) return result.unassigned
  const sub = result.subAccounts.find((item) => item.subAccountId === options.subAccountId)
  if (sub === undefined) throw new Error(`補助科目 ${options.subAccountId} の残高がありません`)
  return sub.balance
}

// 元帳の行。期首の行、日付順の記入の行（区分が変わるところに合計の行）、全体の合計の行の順に並べる。
// 絞った科目（補助元帳では補助科目も）に当たる記入1つにつき1行。同じ行の両側が当たるとき（口座の間の振替）は2行になる。
// 確定した伝票だけを使う。
export function buildAccountLedger(year: YearFile, options: AccountLedgerOptions): AccountLedgerRow[] {
  const index = indexAccounts(year)
  const account = index.account(options.accountId)
  if (typeof options.subAccountId === 'string') index.subAccount(options.accountId, options.subAccountId)

  const balance = targetBalance(year, options)
  const isTarget = (entry: VoucherEntry | null): entry is VoucherEntry =>
    entry !== null && isLedgerTarget(options, entry.accountId, entry.subAccountId)

  const rows: AccountLedgerRow[] = [{ type: 'opening', balance: balance.opening }]
  let running = balance.opening
  let group: { period: VoucherPeriod; entries: EntryRow[] } | null = null

  for (const voucher of vouchersInPeriod(year.vouchers, options.period)) {
    const period = periodOfVoucher(voucher)
    for (const line of voucher.lines) {
      for (const side of ['debit', 'credit'] as const) {
        const entry = entryOf(line, side)
        if (!isTarget(entry)) continue
        if (group !== null && !isSamePeriod(group.period, period)) {
          rows.push(subtotalOf(group.period, group.entries))
          group = null
        }
        running += signedAmount(account.side, side, entry.amount)
        const row: EntryRow = {
          type: 'entry',
          voucherId: voucher.id,
          kind: voucher.kind,
          no: voucher.no,
          date: voucher.date,
          isClosing: voucher.closing,
          counterpart: counterpartOf(voucher, side, index),
          subAccountName: entry.subAccountId === null ? null : index.subAccount(entry.accountId, entry.subAccountId).name,
          text: line.text,
          debit: side === 'debit' ? entry.amount : null,
          credit: side === 'credit' ? entry.amount : null,
          balance: running,
        }
        rows.push(row)
        if (group === null) group = { period, entries: [] }
        group.entries.push(row)
      }
    }
  }
  if (group !== null) rows.push(subtotalOf(group.period, group.entries))

  rows.push({ type: 'total', debitTotal: balance.debitTotal, creditTotal: balance.creditTotal, balance: balance.ending })
  return rows
}

// 科目ごとの仕訳の件数（元帳の画面の左の一覧に出す数）。年度の科目の一覧の順で、全科目を返す。
// 仕訳は伝票の単位で持つので、その科目を借方か貸方に持つ確定した伝票の数を数える。
export function countVouchersByAccount(year: YearFile, period: Period): AccountVoucherCount[] {
  const index = indexAccounts(year)
  const accountIdsByVoucher = vouchersInPeriod(year.vouchers, period).map(
    (voucher) =>
      new Set(
        voucher.lines.flatMap((line) => [line.debit, line.credit]).flatMap((entry) => (entry === null ? [] : [index.account(entry.accountId).id])),
      ),
  )
  return year.accounts.map((account) => ({
    accountId: account.id,
    count: accountIdsByVoucher.filter((accountIds) => accountIds.has(account.id)).length,
  }))
}
