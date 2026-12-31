// カードの画面とカードの設定に出すもの（要件定義.md 5.2・5.3、docs/design/Card.dc.html・CardSetting.dc.html）。
// 表の行、見出しの数字、引き落としの予定、自動で作る仕訳、締め日・支払日の書き方。
// 金額と残高は、年度のファイルの利用と伝票から出す（別の計算で持たない）。
import type { BookCard, Card, CardUse, Voucher, VoucherEntry, YearFile } from '../model'
import { signedAmount } from './balance'
import { targetBalance } from './accountLedger'
import { cardRowInputFromUse } from './cardInput'
import type { CardRowInput } from './cardInput'
import { closingMonthOf } from './cardPayDate'
import { isBookCard } from './cardVouchers'
import { findRoleAccount, indexAccounts } from './names'
import { confirmedVouchers } from './period'
import type { Period } from './period'

// カードの画面の期間（全期間と月だけ。決算整理は選べない）
export type CardPeriod = Extract<Period, { type: 'all' | 'month' }>

// 表の1行（カードの利用1件）
export type CardRow = {
  cardUseId: string
  // 利用日の伝票の番号。入力途中の行（伝票がまだ無い）は null
  no: number | null
  isDraft: boolean
  date: string | null
  accountName: string
  subAccountName: string | null
  text: string
  amount: number | null
  // 引き落とし日。帳簿にない口座のカードと、まだ決まらない行は null
  payDate: string | null
  businessPercent: number | null
  input: CardRowInput
}

type CardUseVoucher = Extract<Voucher, { kind: 'cardUse' }>
type CardPaymentVoucher = Extract<Voucher, { kind: 'cardPayment' }>

function useVoucherByUseId(year: YearFile): Map<string, CardUseVoucher> {
  const vouchers = year.vouchers.filter((voucher): voucher is CardUseVoucher => voucher.kind === 'cardUse')
  return new Map(vouchers.map((voucher) => [voucher.origin.cardUseId, voucher]))
}

function paymentVouchersOf(year: YearFile, cardId: string): CardPaymentVoucher[] {
  return year.vouchers.filter((voucher): voucher is CardPaymentVoucher => voucher.kind === 'cardPayment' && voucher.origin.cardId === cardId)
}

// 利用が期間に入るか。日付の無い入力途中の行は、どの月に絞っても出す（出納帳と同じ）
function isUseInPeriod(use: CardUse, period: CardPeriod): boolean {
  return period.type === 'all' || use.date === null || Number(use.date.slice(5, 7)) === period.month
}

// 日付順（日付の無い行は最後）。同じ日付は、番号の順（番号の無い行は最後）、その次はファイルの中の順
function compareRows(a: CardRow, b: CardRow): number {
  if (a.date !== b.date) {
    if (a.date === null || b.date === null) return a.date === null ? 1 : -1
    return a.date < b.date ? -1 : 1
  }
  if (a.no !== b.no) {
    if (a.no === null || b.no === null) return a.no === null ? 1 : -1
    return a.no - b.no
  }
  return 0
}

// カードの表の行。期間に入る利用を、日付順に並べる。
export function buildCardRows(year: YearFile, card: Card, period: CardPeriod): CardRow[] {
  const index = indexAccounts(year)
  const vouchers = useVoucherByUseId(year)
  return year.cardUses
    .filter((use) => use.cardId === card.id && isUseInPeriod(use, period))
    .map((use): CardRow => {
      const account = use.accountId === null ? null : index.account(use.accountId)
      const sub = account === null || use.subAccountId === null ? null : index.subAccount(account.id, use.subAccountId)
      return {
        cardUseId: use.id,
        no: vouchers.get(use.id)?.no ?? null,
        isDraft: use.draft,
        date: use.date,
        accountName: account?.name ?? '',
        subAccountName: sub?.name ?? null,
        text: use.text,
        amount: use.amount,
        payDate: isBookCard(card) ? use.payDate : null,
        businessPercent: use.businessPercent,
        input: cardRowInputFromUse(use),
      }
    })
    .sort(compareRows)
}

// 行が、表の中の何行目か（1から数える）。番号の無い行のボタンの読み上げ名に使う
export function cardRowPosition(rows: readonly CardRow[], row: CardRow): number {
  const position = rows.indexOf(row)
  if (position === -1) throw new Error(`利用 ${row.cardUseId} の行がカードの行にありません`)
  return position + 1
}

// 引き落としの予定の1件（カードと引き落とし日ごと）
export type CardPayment = {
  payDate: string
  amount: number
  isPaid: boolean
  // 「N月の利用 M件」の月（いちばん早い利用の締めの月）と件数。
  // 前の年の利用が入っていて、中身がこの年度から分からないときは null（行を出さない）
  uses: { closingMonth: number; count: number } | null
  // この引き落としに入る、この年度の利用
  cardUseIds: string[]
}

function paymentAmountOf(voucher: CardPaymentVoucher): number | null {
  const entry = voucher.lines[0]?.debit ?? null
  return entry === null ? null : entry.amount
}

// カードの引き落としの全部（引き落とし日の順）。確定した利用を引き落とし日でまとめる。
// 金額は、引き落としの伝票があればその金額（前の年の利用の分を含む）、無ければ（翌年に落ちる分）利用の合計。
function allCardPayments(year: YearFile, card: BookCard, today: string): CardPayment[] {
  const groups = new Map<string, CardUse[]>()
  for (const use of year.cardUses) {
    if (use.cardId !== card.id || use.draft || use.payDate === null) continue
    groups.set(use.payDate, [...(groups.get(use.payDate) ?? []), use])
  }
  const voucherAmounts = new Map<string, number>()
  for (const voucher of paymentVouchersOf(year, card.id)) {
    const amount = paymentAmountOf(voucher)
    if (!voucher.draft && amount !== null) voucherAmounts.set(voucher.origin.payDate, amount)
  }
  const payDates = [...new Set([...groups.keys(), ...voucherAmounts.keys()])].sort()
  return payDates.map((payDate): CardPayment => {
    const uses = groups.get(payDate) ?? []
    const useTotal = uses.reduce((sum, use) => sum + (use.amount ?? 0), 0)
    const amount = voucherAmounts.get(payDate) ?? useTotal
    const dates = uses.map((use) => use.date).filter((date): date is string => date !== null).sort()
    const isWhole = amount === useTotal && dates.length > 0
    return {
      payDate,
      amount,
      isPaid: payDate <= today,
      uses: isWhole ? { closingMonth: closingMonthOf(card, dates[0]).month, count: uses.length } : null,
      cardUseIds: uses.map((use) => use.id),
    }
  })
}

// 引き落としの予定に出すもの。期間に関係なく、直近の済み1件と、これからの予定の全部（docs/design/Card.dc.html の設計メモ）。
// 済みは引き落とし日が今日以前、予定は今日より後。
export function listCardPayments(year: YearFile, card: BookCard, today: string): CardPayment[] {
  const payments = allCardPayments(year, card, today)
  const lastPaid = payments.filter((payment) => payment.isPaid).at(-1)
  return [...(lastPaid === undefined ? [] : [lastPaid]), ...payments.filter((payment) => !payment.isPaid)]
}

// 見出しの数字（order の回答12）
export type CardSummary = {
  // 利用の合計を数えた月。全期間なら null（「1年の利用」）
  usageMonth: number | null
  usage: number
  // 未払いの残高（今日の時点。今日が年度の外なら、年度の終わりの時点）。帳簿にない口座のカードは null（「—」）
  unpaid: number | null
  // 次の引き落とし（今日より後で最初の予定）。帳簿にない口座のカードと、予定が無いときは null（「—」）
  nextPayment: { payDate: string; amount: number } | null
}

// 未払金 / カード の、date の時点の残高。年度の終わりの残高から、date より後の伝票の増減を引く
function unpaidBalanceAt(year: YearFile, card: BookCard, date: string): number {
  const unpaid = findRoleAccount(year, 'unpaid')
  // 同じ年度のほかのファイルで足したカードは、確定済みの年度に補助科目が無い。その年度の仕訳では使っていないので、残高は0円
  if (!unpaid.subAccounts.some((sub) => sub.id === card.unpaidSubAccountId)) return 0
  const target = { accountId: unpaid.id, subAccountId: card.unpaidSubAccountId }
  const isTarget = (entry: VoucherEntry | null): entry is VoucherEntry => entry !== null && entry.accountId === target.accountId && entry.subAccountId === target.subAccountId
  let balance = targetBalance(year, { ...target, period: { type: 'all' } }).ending
  for (const voucher of confirmedVouchers(year.vouchers)) {
    if (voucher.date <= date) continue
    for (const line of voucher.lines) {
      if (isTarget(line.debit)) balance -= signedAmount(unpaid.side, 'debit', line.debit.amount)
      if (isTarget(line.credit)) balance -= signedAmount(unpaid.side, 'credit', line.credit.amount)
    }
  }
  return balance
}

export function summarizeCard(year: YearFile, card: Card, period: CardPeriod, today: string): CardSummary {
  const usage = year.cardUses
    .filter((use) => use.cardId === card.id && !use.draft && isUseInPeriod(use, period))
    .reduce((sum, use) => sum + (use.amount ?? 0), 0)
  const usageMonth = period.type === 'month' ? period.month : null
  if (!isBookCard(card)) return { usageMonth, usage, unpaid: null, nextPayment: null }
  const yearEnd = `${year.year}-12-31`
  const isTodayInYear = today >= `${year.year}-01-01` && today <= yearEnd
  const next = allCardPayments(year, card, today).find((payment) => !payment.isPaid)
  return {
    usageMonth,
    usage,
    unpaid: unpaidBalanceAt(year, card, isTodayInYear ? today : yearEnd),
    nextPayment: next === undefined ? null : { payDate: next.payDate, amount: next.amount },
  }
}

// 「自動で作る仕訳」の1行（伝票の1行）。借方・貸方は、無い側が null
export type CardJournalRow = {
  key: string
  date: string
  debit: { name: string; amount: number } | null
  credit: { name: string; amount: number } | null
  // 引き落としの仕訳の摘要。利用日の仕訳では出さない（docs/design/Card.dc.html）
  text: string
  // 利用日の仕訳なら、その利用。引き落としの仕訳なら null
  cardUseId: string | null
  // 引き落としの仕訳なら、その引き落とし日。利用日の仕訳なら null
  payDate: string | null
}

function entryText(entry: VoucherEntry | null): { name: string; amount: number } | null {
  if (entry === null) return null
  return { name: entry.subAccountName === null ? entry.accountName : `${entry.accountName} / ${entry.subAccountName}`, amount: entry.amount }
}

// 自動で作る仕訳。表に出ている行から作るものを全部出す（利用日の仕訳と、その引き落とし日の仕訳）。日付順、同じ日付は番号の順
export function buildCardJournal(year: YearFile, card: Card, rows: readonly CardRow[]): CardJournalRow[] {
  const useIds = new Set(rows.map((row) => row.cardUseId))
  const payDates = new Set(rows.filter((row) => !row.isDraft).map((row) => row.payDate))
  const vouchers = confirmedVouchers(year.vouchers).filter((voucher) => {
    if (voucher.kind === 'cardUse') return useIds.has(voucher.origin.cardUseId)
    return voucher.kind === 'cardPayment' && voucher.origin.cardId === card.id && payDates.has(voucher.origin.payDate)
  })
  return vouchers
    .sort((a, b) => (a.date === b.date ? a.no - b.no : a.date < b.date ? -1 : 1))
    .flatMap((voucher) =>
      voucher.lines.map((line, lineIndex): CardJournalRow => ({
        key: `${voucher.id}/${lineIndex}`,
        date: voucher.date,
        debit: entryText(line.debit),
        credit: entryText(line.credit),
        text: voucher.kind === 'cardPayment' ? line.text : '',
        cardUseId: voucher.kind === 'cardUse' ? voucher.origin.cardUseId : null,
        payDate: voucher.kind === 'cardPayment' ? voucher.origin.payDate : null,
      })),
    )
}

// 締め日の書き方。31は「月末」
export function closingDayText(closingDay: number): string {
  return closingDay === 31 ? '月末' : `${closingDay}日`
}

const PAY_MONTH_NAMES: Record<BookCard['payMonthOffset'], string> = { 0: '当月', 1: '翌月', 2: '翌々月' }

// 支払いの月の書き方（「当月」「翌月」「翌々月」）
export function payMonthText(payMonthOffset: BookCard['payMonthOffset']): string {
  return PAY_MONTH_NAMES[payMonthOffset]
}

// 支払日の書き方。「翌月27日」。31は「翌月末」
export function payDayText(card: Pick<BookCard, 'payMonthOffset' | 'payDay'>): string {
  return `${payMonthText(card.payMonthOffset)}${card.payDay === 31 ? '末' : `${card.payDay}日`}`
}

// カードの設定の「この設定だと」の例の利用日。今日。今日が年度の外なら、その年度の1月20日（order の回答17）
export function cardExampleUseDate(year: Pick<YearFile, 'year'>, today: string): string {
  return today.slice(0, 4) === String(year.year) ? today : `${year.year}-01-20`
}
