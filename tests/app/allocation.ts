// 按分（一括・個別）のテストで使う、帳簿の用意と store の操作。
// store は本物を使い、保存先だけをメモリにする。帳簿は架空のもの。
import { expect } from 'vitest'
import { buildTrialBalance, emptyCashbookRowInput } from '@core/ledger'
import type { Allocation, Voucher, YearFile } from '@core/model'
import type { LedgerStore } from '../../src/stores/ledger'
import { createBackupStorage } from './backups'
import { ACCOUNT, setupStore, steppingClock } from './support'
import { accountByName, createFilledBook, openOfficeOf, openWith, openYearOf, setupWorkStore, yearFileOf } from './yearsPage'

export const ALLOCATION_YEAR = 2026
export const ALLOCATION_YEAR_FILE = yearFileOf(ALLOCATION_YEAR)

const CASH_TAB = { accountId: ACCOUNT.cash, subAccountId: null, accountName: '現金', subAccountName: null }

// 架空の帳簿（2026年。確定した伝票は2件で、経費は無い。tests/app/yearsPage.ts の createFilledBook）を、別の store で開いたところ。
// 時計は呼ぶたびに1分進む（確定・保存のたびに日時が変わる）。
export async function setupAllocationBook() {
  const target = createBackupStorage()
  const work = await setupWorkStore(target.inner)
  const folder = await createFilledBook(work, { year: ALLOCATION_YEAR })
  const { store } = await setupStore({ storage: target.storage, now: steppingClock(new Date('2027-01-10T09:30:00+09:00')).now })
  await openWith(store, folder)
  const year = openYearOf(store)
  return {
    ...target,
    store,
    folder,
    rent: accountByName(year, '地代家賃').id,
    communication: accountByName(year, '通信費').id,
    supplies: accountByName(year, '消耗品費').id,
    ownerDraw: accountByName(year, '事業主貸').id,
  }
}

export type AllocationBook = Awaited<ReturnType<typeof setupAllocationBook>>

export type ExpenseOptions = {
  subAccountId?: string | null
  // 割合の欄に入れた文字。欄を開いていなければ null
  businessPercentInput?: string | null
  dateInput?: string
}

// 現金のタブの、経費の支出の行の入力
export function expenseRowInput(accountId: string, amount: number, text: string, options: ExpenseOptions = {}) {
  return {
    ...emptyCashbookRowInput(),
    dateInput: options.dateInput ?? '6/10',
    counterpartAccountId: accountId,
    subAccountId: options.subAccountId ?? null,
    text,
    expenseInput: String(amount),
    businessPercentInput: options.businessPercentInput ?? null,
  }
}

// 現金のタブで、経費の支出の行を保存する。保存した伝票を返す
export function payExpense(store: LedgerStore, accountId: string, amount: number, text: string, options: ExpenseOptions = {}): Voucher {
  const saved = store.saveCashbookRow({ voucherId: null, tab: CASH_TAB, input: expenseRowInput(accountId, amount, text, options) })
  if (saved === null) throw new Error('伝票を保存できなかった')
  return saved
}

// 既にある出納帳の行を、渡した入力で保存し直す
export function resaveExpense(store: LedgerStore, voucherId: string, accountId: string, amount: number, text: string, options: ExpenseOptions = {}): Voucher | null {
  return store.saveCashbookRow({ voucherId, tab: CASH_TAB, input: expenseRowInput(accountId, amount, text, options) })
}

// 按分一括に1行登録する。登録した行を返す
export function registerAllocation(store: LedgerStore, accountId: string, subAccountId: string | null, businessPercent: number): Allocation {
  expect(store.changeAllocations({ type: 'add', accountId, subAccountId, businessPercent })).toEqual({ ok: true })
  const added = openOfficeOf(store).allocations.at(-1)
  if (added === undefined) throw new Error('按分一括に登録できなかった')
  return added
}

// 勘定科目に補助科目を足す。足した補助科目の ID を返す
export function addSubAccount(store: LedgerStore, accountId: string, name: string, kana: string): string {
  expect(store.changeAccounts({ type: 'addSubAccount', accountId, name, kana, opening: 0 })).toEqual({ ok: true })
  const found = openYearOf(store).accounts.find((account) => account.id === accountId)?.subAccounts.find((sub) => sub.name === name)
  if (found === undefined) throw new Error(`補助科目「${name}」を足せなかった`)
  return found.id
}

export async function closeOpenYear(store: LedgerStore): Promise<void> {
  expect(await store.closeYear()).toEqual({ ok: true })
  await store.flushSaves()
}

export async function reopenClosedYear(store: LedgerStore): Promise<void> {
  expect(await store.reopenYear()).toEqual({ ok: true })
  await store.flushSaves()
}

export function allocationVouchersOf(year: YearFile): Voucher[] {
  return year.vouchers.filter((voucher) => voucher.kind === 'allocation')
}

// 按分の伝票の、見分けに使う中身（ID・番号・割合の行の ID・借方と貸方の勘定科目と金額）
export function allocationSummary(year: YearFile) {
  return allocationVouchersOf(year).map((voucher) => {
    const [line] = voucher.lines
    return {
      id: voucher.id,
      no: voucher.no,
      origin: voucher.origin,
      lineCount: voucher.lines.length,
      debit: [line.debit?.accountId, line.debit?.subAccountId, line.debit?.amount],
      credit: [line.credit?.accountId, line.credit?.subAccountId, line.credit?.amount],
    }
  })
}

// 合計残高試算表（全期間）の、その勘定科目の終了残高
export function endingOf(year: YearFile, accountId: string): number {
  const balance = buildTrialBalance(year, { period: { type: 'all' }, isInactiveHidden: false })
  const row = [...balance.balanceSheet, ...balance.incomeStatement].find((item) => item.type === 'account' && item.accountId === accountId)
  if (row === undefined || row.type !== 'account') throw new Error(`勘定科目 ${accountId} の行がない`)
  return row.amounts.ending
}
