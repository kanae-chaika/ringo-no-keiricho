// 出納帳の入力（候補の並び・行の状態・伝票の組み立て）のテストに使う、架空の帳簿。
// 新しい帳簿（初めの科目）に、補助科目と伝票を足して作る。科目は名前で引く（ID の並びをテストに写さないため）。
// テストが書き換えても他のテストに響かないよう、呼ぶたびに新しく作る。
import { createOfficeFile, createYearFile } from '@core/io'
import { listCashbookTabs } from '@core/ledger'
import type { CashbookTab } from '@core/ledger'
import type { DraftVoucherEntry, Voucher, VoucherEntry, YearAccount, YearFile, YearSubAccount } from '@core/model'

export const INPUT_YEAR = 2026

const NOW = '2026-01-05T10:00:00+09:00'
const DEVICE_ID = 'd_aaaaaaaaaaaa'

export function createInputYear(): YearFile {
  const office = createOfficeFile({ year: INPUT_YEAR, name: '架空の事業所', deviceId: DEVICE_ID, now: NOW, random: () => 0.5 })
  return createYearFile({ office, year: INPUT_YEAR, filing: 'blue', deviceId: DEVICE_ID, now: NOW })
}

export function accountByName(year: YearFile, name: string): YearAccount {
  const found = year.accounts.filter((account) => account.name === name)
  if (found.length !== 1) throw new Error(`「${name}」という名前の科目が${found.length}個ある（1個のはず）`)
  return found[0]
}

export function subAccountByName(year: YearFile, accountName: string, name: string): YearSubAccount {
  const found = accountByName(year, accountName).subAccounts.filter((sub) => sub.name === name)
  if (found.length !== 1) throw new Error(`「${accountName}」に「${name}」という名前の補助科目が${found.length}個ある（1個のはず）`)
  return found[0]
}

// 科目を1つ書き換えた年度を返す。
export function editAccount(year: YearFile, name: string, edit: (account: YearAccount) => YearAccount): YearFile {
  const target = accountByName(year, name)
  return { ...year, accounts: year.accounts.map((account) => (account === target ? edit(account) : account)) }
}

export function subAccount(id: string, name: string, kana: string, isVisible = true): YearSubAccount {
  return { id, name, kana, visible: isVisible, opening: 0 }
}

// 伝票の行の借方・貸方。名前は科目の一覧から入れる。
export function entry(year: YearFile, accountName: string, amount: number, subAccountName: string | null = null): VoucherEntry {
  const account = accountByName(year, accountName)
  const sub = subAccountName === null ? null : subAccountByName(year, accountName, subAccountName)
  return { accountId: account.id, accountName: account.name, subAccountId: sub?.id ?? null, subAccountName: sub?.name ?? null, amount }
}

export type VoucherBase = { id: string; no: number; date: string; kind?: 'cashbook' | 'transfer' }

const VOUCHER_TIME = '2026-01-06T10:00:00+09:00'

// 確定した伝票（行が1つ）
export function confirmedVoucher(base: VoucherBase, debit: VoucherEntry, credit: VoucherEntry, text: string): Voucher {
  return {
    id: base.id,
    no: base.no,
    date: base.date,
    closing: false,
    kind: base.kind ?? 'cashbook',
    draft: false,
    origin: null,
    lines: [{ debit, credit, text }],
    createdAt: VOUCHER_TIME,
    enteredAt: VOUCHER_TIME,
    businessPercent: null,
    updatedAt: VOUCHER_TIME,
  }
}

// 入力途中の伝票（出納帳、行が1つ）。入力途中の伝票は、日付が null でもよい。
export function draftVoucher(base: { id: string; no: number; date: string | null }, debit: DraftVoucherEntry, credit: DraftVoucherEntry, text: string): Voucher {
  return {
    id: base.id,
    no: base.no,
    date: base.date,
    closing: false,
    kind: 'cashbook',
    draft: true,
    origin: null,
    lines: [{ debit, credit, text }],
    createdAt: VOUCHER_TIME,
    // 番号を持つ入力途中の伝票は、帳簿に入ったあと入力途中に戻ったもの（保存形式.md 4.7）なので、記帳日も持つ
    enteredAt: VOUCHER_TIME,
    businessPercent: null,
    updatedAt: VOUCHER_TIME,
  }
}

// 科目も金額も入っていない欄
export const EMPTY_ENTRY: DraftVoucherEntry = { accountId: null, accountName: null, subAccountId: null, subAccountName: null, amount: null }

// 出納帳のタブ（補助科目ごとのタブではない科目）
export function tabOf(year: YearFile, accountName: string): CashbookTab {
  const account = accountByName(year, accountName)
  return { accountId: account.id, subAccountId: null, accountName: account.name, subAccountName: null }
}

// 出ているタブのうち、補助科目ごとのタブと「（補助科目なし）」のタブ。補助科目の名前で引く。
export function shownTabOf(year: YearFile, accountName: string, subAccountName: string): CashbookTab {
  const found = listCashbookTabs(year, []).filter((tab) => tab.accountName === accountName && tab.subAccountName === subAccountName)
  if (found.length !== 1) throw new Error(`「${accountName} / ${subAccountName}」のタブが${found.length}個ある（1個のはず）`)
  return found[0]
}
