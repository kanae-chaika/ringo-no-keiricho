// 取り込み（core/io・core/ledger・core/closing）のテストに使う、取り込み先の架空の年度と、帳簿の形にする前の仕訳の作り手。
// テストが書き換えても他のテストに響かないよう、呼ぶたびに新しく作る。
import { createOfficeFile, createYearFile } from '@core/io'
import type { ImportResolution } from '@core/ledger'
import type { ImportSource, ImportedEntry, ImportedJournal, ImportedLine, ImportedOpening, ImportedVoucher, YearAccount, YearFile } from '@core/model'

export const IMPORT_YEAR = 2025
export const IMPORT_AT = '2026-01-10T09:30:00+09:00'

// 取り込み先の年度（2025年、未確定、伝票なし、開始残高は全部0円）。普通預金に、補助科目「A銀行」「B銀行」がある。
export function createImportYear(): YearFile {
  const office = createOfficeFile({ year: IMPORT_YEAR, name: '架空商店', deviceId: 'd_1a2b3c4d5e6f', now: IMPORT_AT, random: () => 0.5 })
  const year = createYearFile({ office, year: IMPORT_YEAR, filing: 'blue', deviceId: 'd_1a2b3c4d5e6f', now: IMPORT_AT })
  return {
    ...year,
    accounts: year.accounts.map((account) =>
      account.name === '普通預金'
        ? {
            ...account,
            subAccounts: [
              { id: 's_banka0000001', name: 'A銀行', kana: 'AGINKOU', visible: true, opening: 0 },
              { id: 's_bankb0000001', name: 'B銀行', kana: 'BGINKOU', visible: true, opening: 0 },
            ],
          }
        : account,
    ),
  }
}

export function accountByName(year: Pick<YearFile, 'accounts'>, name: string): YearAccount {
  const found = year.accounts.find((account) => account.name === name)
  if (found === undefined) throw new Error(`勘定科目「${name}」が、年度の勘定科目の一覧に無い`)
  return found
}

export function accountIdOf(year: Pick<YearFile, 'accounts'>, name: string): string {
  return accountByName(year, name).id
}

export function subAccountIdOf(year: Pick<YearFile, 'accounts'>, accountName: string, subAccountName: string): string {
  const found = accountByName(year, accountName).subAccounts.find((sub) => sub.name === subAccountName)
  if (found === undefined) throw new Error(`補助科目「${subAccountName}」が、勘定科目「${accountName}」に無い`)
  return found.id
}

// 取り込む名前の当て先。取り込む名前と同じ名前の勘定科目・補助科目に当てる。
// aliases は、取り込む名前 → 年度の勘定科目の名前（名前が違うものの当て先）。
// 年度に無い名前は入れない（決まっていない名前として残る）
export function resolveByName(year: Pick<YearFile, 'accounts'>, journal: ImportedJournal, aliases: Readonly<Record<string, string>> = {}): ImportResolution {
  const accounts = new Map<string, { accountId: string; subAccounts: Map<string, string> }>()
  const add = (accountName: string, subAccountName: string | null): void => {
    const target = year.accounts.find((account) => account.name === (aliases[accountName] ?? accountName))
    if (target === undefined) return
    const resolved = accounts.get(accountName) ?? { accountId: target.id, subAccounts: new Map<string, string>() }
    accounts.set(accountName, resolved)
    if (subAccountName === null) return
    const sub = target.subAccounts.find((candidate) => candidate.name === subAccountName)
    if (sub !== undefined) resolved.subAccounts.set(subAccountName, sub.id)
  }
  for (const voucher of journal.vouchers) {
    for (const line of voucher.lines) {
      for (const side of [line.debit, line.credit]) {
        if (side !== null) add(side.accountName, side.subAccountName)
      }
    }
  }
  for (const opening of journal.openings ?? []) add(opening.accountName, opening.subAccountName)
  return { accounts }
}

export function importedEntry(accountName: string, amount: number, subAccountName: string | null = null, division: string | null = null): ImportedEntry {
  return { accountName, subAccountName, division, amount }
}

export function importedLine(sourceLine: number, debit: ImportedEntry | null, credit: ImportedEntry | null, text = ''): ImportedLine {
  return { sourceLine, debit, credit, text }
}

// date が null なら、決算整理の伝票。伝票の sourceLine は、1行目の sourceLine
export function importedVoucher(date: string | null, lines: ImportedLine[]): ImportedVoucher {
  return { sourceLine: lines[0].sourceLine, closing: date === null, date, lines }
}

// 行が1つの伝票
export function simpleVoucher(sourceLine: number, date: string | null, debitName: string, creditName: string, amount: number): ImportedVoucher {
  return importedVoucher(date, [importedLine(sourceLine, importedEntry(debitName, amount), importedEntry(creditName, amount))])
}

// openings が null なら、開始残高の入っていない取り込み元（書き出しテキスト）
export function importedJournal(vouchers: ImportedVoucher[], openings: ImportedOpening[] | null = null): ImportedJournal {
  return { vouchers, openings, skipped: [] }
}

// 伝票の ID を作る関数と、取り込み元（origin.source に入れる値）を持つ、伝票を作るときの入れ物
export function importContext(source: ImportSource = 'ringo'): { at: string; newVoucherId: () => string; source: ImportSource } {
  let count = 0
  return { at: IMPORT_AT, newVoucherId: () => `v_imp${String(++count).padStart(9, '0')}`, source }
}

// 1行の金額の上限（保存形式.md の金額の範囲）
const MAX_LINE_AMOUNT = 99_999_999_999
// 伝票1つの行の数。伝票ごとの合計は、安全な整数の範囲に収まる
const LINES_PER_VOUCHER = 10_000

// 借方・貸方の合計が、どちらもちょうど total 円の伝票（どの行も、読み取れる金額）。
// 行ごとに pairs の勘定科目の組（借方・貸方）を順に使う。lastExtra は、最後の行の金額に足す分（合計が、number で正しく表せない値になるときに使う）
export function vouchersTotaling(total: number, pairs: readonly (readonly [string, string])[], lastExtra = 0): ImportedVoucher[] {
  const fullLines = Math.floor(total / MAX_LINE_AMOUNT)
  const amounts = [...Array.from({ length: fullLines }, () => MAX_LINE_AMOUNT), total - fullLines * MAX_LINE_AMOUNT + lastExtra]
  const lines = amounts.map((amount, index) => {
    const [debitName, creditName] = pairs[index % pairs.length]
    return importedLine(index + 1, importedEntry(debitName, amount), importedEntry(creditName, amount))
  })
  const vouchers: ImportedVoucher[] = []
  for (let start = 0; start < lines.length; start += LINES_PER_VOUCHER) vouchers.push(importedVoucher('2025-01-08', lines.slice(start, start + LINES_PER_VOUCHER)))
  return vouchers
}
