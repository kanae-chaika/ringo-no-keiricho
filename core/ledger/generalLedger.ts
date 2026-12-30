// 総勘定元帳（要件定義.md 5.6）。左の一覧に出す勘定科目、探す欄で出す勘定科目、画面と CSV で共通の行。
// 行は buildAccountLedger から作る（残高の計算を出納帳と共有する）。
// 補助元帳（1つの補助科目か、補助科目を付けていない分だけの元帳）も、同じ行の型・同じ CSV の列で作る。
import { searchByKanaOrName } from '../input'
import { formatCsvDate } from '../io/csv'
import type { VoucherKind, YearFile } from '../model'
import { buildAccountLedger, countVouchersByAccount } from './accountLedger'
import type { LedgerTarget } from './accountLedger'
import { calculateBalances } from './balance'
import type { AccountBalance } from './balance'
import { indexAccounts } from './names'
import type { Period, VoucherPeriod } from './period'
import type { SubAccountTarget } from './subAccountBalances'

export type GeneralLedgerAccount = {
  accountId: string
  accountName: string
  // 選んだ期間の、確定した仕訳（伝票）の件数
  count: number
}

// 元帳の行。画面と CSV は、この行から作る（並び・値・合計の文言をそろえる）。
export type GeneralLedgerRow =
  // 期首の行（前期繰越）
  | { type: 'opening'; text: string; balance: number }
  // 記入の行。no・date・isClosing は伝票の値（同じ伝票の2つ目からの記入にも入れる。画面・CSV で出す行は groupGeneralLedgerRows のまとまりで決める）
  | {
      type: 'entry'
      voucherId: string
      kind: VoucherKind
      no: number
      date: string
      isClosing: boolean
      counterpartName: string
      subAccountName: string | null
      text: string
      debit: number | null
      credit: number | null
      balance: number
    }
  // 月ごと・決算整理・全体の合計の行。残高は出さない（見本の合計の行）
  | { type: 'summary'; text: string; debitTotal: number; creditTotal: number }

type EntryRow = Extract<GeneralLedgerRow, { type: 'entry' }>

// 元帳の行のまとまり。画面と CSV は、このまとまりで伝票の境目を決める（番号・日付・決算整理の印を出す行をそろえる）。
// 記入の行は、続けて並ぶ同じ伝票の記入を1つの伝票のまとまりにする。期首・合計の行は1行で1つ。
export type GeneralLedgerBlock =
  | Extract<GeneralLedgerRow, { type: 'opening' }>
  | Extract<GeneralLedgerRow, { type: 'summary' }>
  | { type: 'voucher'; voucherId: string; kind: VoucherKind; no: number; date: string; isClosing: boolean; rows: EntryRow[] }

export type GeneralLedger = {
  accountId: string
  accountName: string
  rows: GeneralLedgerRow[]
  // 期間の終わりの残高
  ending: number
}

const OPENING_TEXT = '前期繰越'
const CLOSING_TOTAL_TEXT = '決算整理合計'
const TOTAL_TEXT = '合計'

function subtotalText(period: VoucherPeriod): string {
  return period.type === 'closing' ? CLOSING_TOTAL_TEXT : `${period.month}月合計`
}

// 年度の開始残高のある勘定科目か。補助科目の開始残高が打ち消し合って勘定科目の開始残高が0でも、補助科目に開始残高があれば当たる。
function hasOpeningBalance(account: YearFile['accounts'][number]): boolean {
  return account.opening !== 0 || account.subAccounts.some((sub) => sub.opening !== 0)
}

// 選んだ期間の開始残高（年度の開始残高 + 期間より前の確定した伝票の増減）のある勘定科目か。
// 元帳の前期繰越と同じ計算（calculateBalances）から決める。補助科目の扱いは hasOpeningBalance と同じ。
function hasPeriodOpeningBalance(balance: AccountBalance | undefined): boolean {
  if (balance === undefined) return false
  return balance.balance.opening !== 0 || balance.subAccounts.some((sub) => sub.balance.opening !== 0)
}

// 年度の勘定科目の一覧の順で、全部の勘定科目に名前と件数を付ける
function allAccounts(year: YearFile, period: Period): (GeneralLedgerAccount & { account: YearFile['accounts'][number] })[] {
  const counts = new Map(countVouchersByAccount(year, period).map((item) => [item.accountId, item.count]))
  return year.accounts.map((account) => ({ accountId: account.id, accountName: account.name, count: counts.get(account.id) ?? 0, account }))
}

function toListItem({ accountId, accountName, count }: GeneralLedgerAccount): GeneralLedgerAccount {
  return { accountId, accountName, count }
}

// 左の一覧の初めの状態に出す勘定科目。選んだ期間に確定した仕訳があるか、年度か選んだ期間の開始残高のある勘定科目を、年度の勘定科目の一覧の順で返す。
// 期間より前の仕訳だけがある勘定科目も、その期間の前期繰越が0でなければ出す（件数は0）。
// 「すべての勘定科目」の CSV も、この勘定科目を書き出す（探す欄の言葉には左右されない）。
export function listGeneralLedgerAccounts(year: YearFile, period: Period): GeneralLedgerAccount[] {
  const balances = new Map(calculateBalances(year, period).map((item) => [item.accountId, item]))
  return allAccounts(year, period)
    .filter((item) => item.count > 0 || hasOpeningBalance(item.account) || hasPeriodOpeningBalance(balances.get(item.accountId)))
    .map(toListItem)
}

// 探す欄で出す勘定科目。仕訳も開始残高も無い勘定科目も含め、年度の全部の勘定科目から、KANA か名前で探す。
export function searchGeneralLedgerAccounts(year: YearFile, period: Period, query: string): GeneralLedgerAccount[] {
  const items = allAccounts(year, period).map((item) => ({ ...item, kana: item.account.kana }))
  return searchByKanaOrName(items, 'accountName', query).map(toListItem)
}

// 補助元帳の左の一覧に出す勘定科目。補助科目が1つでもある勘定科目を、取引の有無にかかわらず、年度の勘定科目の一覧の順で返す。
// 件数は総勘定元帳と同じ（その勘定科目の仕訳の件数）。探す欄に言葉があれば、その中から KANA か名前で探す。
export function listSubsidiaryLedgerAccounts(year: YearFile, period: Period, query: string): GeneralLedgerAccount[] {
  const items = allAccounts(year, period)
    .filter((item) => item.account.subAccounts.length > 0)
    .map((item) => ({ ...item, kana: item.account.kana }))
  return (query.trim() === '' ? items : searchByKanaOrName(items, 'accountName', query)).map(toListItem)
}

// 勘定科目の全部（補助科目で絞らない）の元帳。
export function buildGeneralLedger(year: YearFile, period: Period, accountId: string): GeneralLedger {
  return buildLedger(year, period, { accountId, subAccountId: null })
}

// 補助元帳。1つの補助科目か、補助科目を付けていない分（WITHOUT_SUB_ACCOUNT）の記入だけの元帳。期首・合計・残高も、その分だけ。
export function buildSubsidiaryLedger(year: YearFile, period: Period, accountId: string, subAccountId: SubAccountTarget): GeneralLedger {
  return buildLedger(year, period, { accountId, subAccountId })
}

function buildLedger(year: YearFile, period: Period, target: LedgerTarget): GeneralLedger {
  const { accountId } = target
  const accountName = indexAccounts(year).account(accountId).name
  let ending = 0
  const rows = buildAccountLedger(year, { ...target, period }).map((row): GeneralLedgerRow => {
    switch (row.type) {
      case 'opening':
        return { type: 'opening', text: OPENING_TEXT, balance: row.balance }
      case 'entry':
        return {
          type: 'entry',
          voucherId: row.voucherId,
          kind: row.kind,
          no: row.no,
          date: row.date,
          isClosing: row.isClosing,
          counterpartName: row.counterpart.accountName,
          subAccountName: row.subAccountName,
          text: row.text,
          debit: row.debit,
          credit: row.credit,
          balance: row.balance,
        }
      case 'subtotal':
        return { type: 'summary', text: subtotalText(row.period), debitTotal: row.debitTotal, creditTotal: row.creditTotal }
      case 'total':
        ending = row.balance
        return { type: 'summary', text: TOTAL_TEXT, debitTotal: row.debitTotal, creditTotal: row.creditTotal }
    }
  })
  return { accountId, accountName, rows, ending }
}

// 元帳の行を、まとまりにする。buildAccountLedger は伝票の記入を続けて並べるので、続けて並ぶ同じ伝票の記入を1つにまとめる（仕訳日記帳の groupJournalRows と同じ考え方）。
export function groupGeneralLedgerRows(rows: readonly GeneralLedgerRow[]): GeneralLedgerBlock[] {
  const blocks: GeneralLedgerBlock[] = []
  for (const row of rows) {
    if (row.type !== 'entry') {
      blocks.push(row)
      continue
    }
    const last = blocks.at(-1)
    if (last?.type === 'voucher' && last.voucherId === row.voucherId) {
      last.rows.push(row)
    } else {
      const { voucherId, kind, no, date, isClosing } = row
      blocks.push({ type: 'voucher', voucherId, kind, no, date, isClosing, rows: [row] })
    }
  }
  return blocks
}

// ---- CSV（要件定義.md 5.6「CSV の書き出し」） ----

const CSV_HEADER = ['勘定科目', '番号', '日付', '決算整理', '相手科目', '補助科目', '摘要', '借方', '貸方', '残高']

function amountCell(amount: number | null): string {
  return amount === null ? '' : String(amount)
}

// 1つの勘定科目の元帳の行を、画面と同じ並びで、行ごとに1行にする。
// 番号・日付は記入の行ごとに入れ、「決算整理」は画面の印と同じく、伝票のまとまりの最初の行にだけ入れる（仕訳日記帳の CSV と同じ）。
// 期首・合計の行は、番号・日付・相手科目・補助科目を空にする。合計の行の残高は、画面と同じく空。
function ledgerCsvRows(ledger: GeneralLedger): string[][] {
  return groupGeneralLedgerRows(ledger.rows).flatMap((block) => {
    switch (block.type) {
      case 'opening':
        return [[ledger.accountName, '', '', '', '', '', block.text, '', '', String(block.balance)]]
      case 'summary':
        return [[ledger.accountName, '', '', '', '', '', block.text, String(block.debitTotal), String(block.creditTotal), '']]
      case 'voucher':
        return block.rows.map((row, index) => [
          ledger.accountName,
          String(row.no),
          formatCsvDate(row.date),
          index === 0 && block.isClosing ? '決算整理' : '',
          row.counterpartName,
          row.subAccountName ?? '',
          row.text,
          amountCell(row.debit),
          amountCell(row.credit),
          String(row.balance),
        ])
    }
  })
}

// 渡した勘定科目の順に、勘定科目ごとの元帳の行を続ける。列の名前の行は最初に1つだけ。
export function buildGeneralLedgerCsvRows(year: YearFile, period: Period, accountIds: readonly string[]): string[][] {
  return [CSV_HEADER, ...accountIds.flatMap((accountId) => ledgerCsvRows(buildGeneralLedger(year, period, accountId)))]
}

// 補助元帳の CSV。列は総勘定元帳と同じで、1列目は勘定科目の名前。表示中の補助科目の1つだけを書き出す。
export function buildSubsidiaryLedgerCsvRows(year: YearFile, period: Period, accountId: string, subAccountId: SubAccountTarget): string[][] {
  return [CSV_HEADER, ...ledgerCsvRows(buildSubsidiaryLedger(year, period, accountId, subAccountId))]
}
