// カードの利用から作る伝票（要件定義.md 5.2、保存形式.md 4.3・4.4）。
//   利用日の伝票（kind が cardUse）: 確定した利用1行につき1つ。
//     帳簿にある口座のカードは「経費 ／ 未払金 / カードの補助科目」、帳簿にない口座のカードは「経費 ／ 事業主借」
//   引き落とし日の伝票（kind が cardPayment）: 帳簿にある口座のカードの、引き落とし日ごとに1つ。「未払金 / カードの補助科目 ／ 引き落とし口座」
// 利用を変えるたびに、利用の一覧から作り直す（1件ずつ足したり引いたりしない。合計がずれたり、二重になったりしないようにするため）。
// 前の伝票とは origin で突き合わせ、中身が同じなら前の伝票をそのまま使う（伝票番号と履歴を変えない）。
// ファイルには触らず、データを受け取ってデータを返す。渡された値は書き換えない。
import { LINE_AMOUNT, isInRange } from '../io/ranges'
import type { BookCard, Card, CardUse, PendingVoucher, PendingYearFile, VoucherEntry, VoucherLine, YearFile } from '../model'
import { businessAmountOf } from './allocationTargets'
import { entryName } from './entryInput'
import { findRoleAccount, indexAccounts } from './names'
import type { AccountIndex } from './names'
import { isSameVoucherContent } from './voucherContent'

type CardUseVoucher = Extract<PendingVoucher, { kind: 'cardUse' }>
type CardPaymentVoucher = Extract<PendingVoucher, { kind: 'cardPayment' }>
type ConfirmedCardUse = Extract<CardUse, { draft: false }>

// 年をまたぐ引き落とし（前の年の利用を、この年に払う分）。この年の cardUses には無いので、金額を別に渡す
export type CarriedCardPayment = { cardId: string; payDate: string; amount: number }

export type CardVoucherContext = {
  // 今日（YYYY-MM-DD）。引き落とし日が今日以前の伝票は「済んだ引き落とし」で、口座と摘要を変えない
  today: string
  // 新しい伝票と、訂正した伝票の日時
  at: string
  // 新しい伝票の ID（既にある伝票・履歴に残る伝票と重ならないもの）を作る
  newVoucherId: () => string
  // 年をまたぐ引き落とし。無ければ空
  carried: readonly CarriedCardPayment[]
}

export function isBookCard(card: Card): card is BookCard {
  return card.payFrom.type === 'book'
}

function isConfirmedUse(use: CardUse): use is ConfirmedCardUse {
  return !use.draft
}

function paymentKey(cardId: string, payDate: string): string {
  return `${cardId}\n${payDate}`
}

// 引き落としの伝票の摘要（order の回答21）
function cardPaymentText(card: Pick<Card, 'name'>): string {
  return `${card.name}の引き落とし`
}

// 利用日の伝票の中身。個別に按分した利用は、経費（事業用）と事業主貸（私用）に分ける。貸方（未払金・事業主借）は全額のまま。
// 私用が0円のときは、私用の行を作らない（保存形式.md 4.3）
function cardUseContent(year: YearFile | PendingYearFile, index: AccountIndex, card: Card, use: ConfirmedCardUse) {
  const credit: VoucherEntry = isBookCard(card)
    ? { ...entryName(index, findRoleAccount(year, 'unpaid').id, card.unpaidSubAccountId), amount: use.amount }
    : { ...entryName(index, findRoleAccount(year, 'ownerLoan').id, null), amount: use.amount }
  const business = use.businessPercent === null ? use.amount : businessAmountOf(use.amount, use.businessPercent)
  // 事業用が0円になる按分は、入力の検査（core/ledger/cardInput.ts）が入力途中の行にする。確定した利用には無い
  if (business < 1) throw new Error(`カードの利用 ${use.id} の按分で、事業用が0円になる`)
  const lines: VoucherLine<VoucherEntry>[] = [{ debit: { ...entryName(index, use.accountId, use.subAccountId), amount: business }, credit, text: use.text }]
  const privateAmount = use.amount - business
  if (privateAmount > 0) lines.push({ debit: { ...entryName(index, findRoleAccount(year, 'ownerDraw').id, null), amount: privateAmount }, credit: null, text: use.text })
  return {
    date: use.date,
    closing: false,
    kind: 'cardUse' as const,
    draft: false as const,
    origin: { cardUseId: use.id },
    lines,
    businessPercent: use.businessPercent,
  }
}

// 引き落とし日の伝票の中身（今のカードの設定の口座で作る）
function cardPaymentContent(year: YearFile | PendingYearFile, index: AccountIndex, card: BookCard, payDate: string, amount: number) {
  const debit: VoucherEntry = { ...entryName(index, findRoleAccount(year, 'unpaid').id, card.unpaidSubAccountId), amount }
  const credit: VoucherEntry = { ...entryName(index, card.payFrom.accountId, card.payFrom.subAccountId), amount }
  return {
    date: payDate,
    closing: false,
    kind: 'cardPayment' as const,
    draft: false as const,
    origin: { cardId: card.id, payDate },
    lines: [{ debit, credit, text: cardPaymentText(card) }],
    businessPercent: null,
  }
}

// 済んだ引き落とし（引き落とし日が今日以前）の伝票は、口座と摘要を前のまま残し、金額だけを合計に合わせる（order の回答5、要件定義.md 5.3）
function withPaymentAmount(voucher: CardPaymentVoucher, amount: number, at: string): CardPaymentVoucher {
  if (voucher.draft) throw new Error(`カードの引き落としの伝票 ${voucher.id} が入力途中になっている`)
  const lines = voucher.lines.map((line) => ({
    ...line,
    debit: line.debit === null ? null : { ...line.debit, amount },
    credit: line.credit === null ? null : { ...line.credit, amount },
  }))
  return { ...voucher, lines, updatedAt: at }
}

// この年に落ちる引き落としの合計（カードと引き落とし日ごと）。確定した利用のうち、引き落とし日がこの年のものと、年をまたぐ分を足す。
// 引き落とし日が翌年の利用は、翌年の帳簿で引き落としになる（保存形式.md 4.4）
function paymentTotals(year: YearFile | PendingYearFile, bookCards: ReadonlyMap<string, BookCard>, carried: readonly CarriedCardPayment[]): Map<string, { card: BookCard; payDate: string; amount: number }> {
  const totals = new Map<string, { card: BookCard; payDate: string; amount: number }>()
  const add = (cardId: string, payDate: string, amount: number): void => {
    const card = bookCards.get(cardId)
    if (card === undefined || Number(payDate.slice(0, 4)) !== year.year) return
    const key = paymentKey(cardId, payDate)
    const total = totals.get(key)
    if (total === undefined) totals.set(key, { card, payDate, amount })
    else total.amount += amount
  }
  for (const item of carried) add(item.cardId, item.payDate, item.amount)
  for (const use of year.cardUses) if (isConfirmedUse(use) && use.payDate !== null) add(use.cardId, use.payDate, use.amount)
  return totals
}

// 年度の伝票の全部を、カードの利用から作り直して返す（既にある伝票の順は保つ。新しい伝票は後ろに足す）。
//   利用日の伝票: 確定した利用にだけ作る。入力途中に戻した・消した利用の伝票は消す
//   引き落とし日の伝票: 合計が変われば金額を変え、利用が無くなれば消す
//   設定（cards）に無いカードの伝票と、カードのほかの伝票は、そのまま残す
export function rebuildCardVouchers(year: YearFile | PendingYearFile, cards: readonly Card[], context: CardVoucherContext): PendingVoucher[] {
  const index = indexAccounts(year)
  const cardById = new Map(cards.map((card) => [card.id, card]))
  const bookCards = new Map(cards.filter(isBookCard).map((card) => [card.id, card]))
  const useById = new Map(year.cardUses.map((use) => [use.id, use]))
  const totals = paymentTotals(year, bookCards, context.carried)
  const keptUseIds = new Set<string>()
  const keptPaymentKeys = new Set<string>()

  const rebuildUse = (voucher: CardUseVoucher): PendingVoucher[] => {
    const use = useById.get(voucher.origin.cardUseId)
    // 利用を消した伝票は消す
    if (use === undefined) return []
    // 設定に無いカードの利用の伝票は、作り直せないので、そのまま残す
    const card = cardById.get(use.cardId)
    if (card === undefined) return [voucher]
    // 同じ利用の伝票が2つあっても、残すのは1つだけ
    if (!isConfirmedUse(use) || keptUseIds.has(use.id)) return []
    keptUseIds.add(use.id)
    const updated: CardUseVoucher = { ...voucher, ...cardUseContent(year, index, card, use), updatedAt: context.at }
    return [isSameVoucherContent(updated, voucher) ? voucher : updated]
  }

  const rebuildPayment = (voucher: CardPaymentVoucher): PendingVoucher[] => {
    const card = cardById.get(voucher.origin.cardId)
    if (card === undefined) return [voucher]
    const key = paymentKey(voucher.origin.cardId, voucher.origin.payDate)
    const total = totals.get(key)
    if (total === undefined || keptPaymentKeys.has(key)) return []
    keptPaymentKeys.add(key)
    const isSettled = voucher.origin.payDate <= context.today
    const updated: CardPaymentVoucher = isSettled
      ? withPaymentAmount(voucher, total.amount, context.at)
      : { ...voucher, ...cardPaymentContent(year, index, total.card, total.payDate, total.amount), updatedAt: context.at }
    return [isSameVoucherContent(updated, voucher) ? voucher : updated]
  }

  const kept = year.vouchers.flatMap((voucher): PendingVoucher[] => {
    if (voucher.kind === 'cardUse') return rebuildUse(voucher)
    if (voucher.kind === 'cardPayment') return rebuildPayment(voucher)
    return [voucher]
  })

  const addedUses = year.cardUses.flatMap((use): PendingVoucher[] => {
    const card = cardById.get(use.cardId)
    if (card === undefined || !isConfirmedUse(use) || keptUseIds.has(use.id)) return []
    return [{ id: context.newVoucherId(), no: null, enteredAt: null, ...cardUseContent(year, index, card, use), createdAt: context.at, updatedAt: context.at }]
  })
  const addedPayments = [...totals.entries()]
    .filter(([key]) => !keptPaymentKeys.has(key))
    .map(([, total]) => total)
    .sort((a, b) => (a.payDate < b.payDate ? -1 : a.payDate > b.payDate ? 1 : 0))
    .map((total): PendingVoucher => ({
      id: context.newVoucherId(),
      no: null,
      enteredAt: null,
      ...cardPaymentContent(year, index, total.card, total.payDate, total.amount),
      createdAt: context.at,
      updatedAt: context.at,
    }))
  return [...kept, ...addedUses, ...addedPayments]
}

// 年をまたぐ引き落とし（context.carried）を、年度の伝票に入れ直す。作り直すのは、前の年の分の金額が変わった引き落としの伝票だけ。
// この年の利用だけの伝票と、前の年の分の金額が同じ伝票は、今のカードの設定と口座が違っていても、そのまま残す
// （年度だけをバックアップに戻したあとは、次にカードの利用か設定を変えるまで、バックアップの内容のままにするため。保存形式.md 6章）。
// 金額が変わった、既にある伝票も、口座と摘要を保って金額だけを合わせる（口座は、カードの設定を変えたときに rebuildCardVouchers が合わせている）。
// 今のカードの設定の口座を使うのは、新しく作る伝票だけ
export function replaceCarriedCardPayments(year: YearFile, cards: readonly Card[], context: CardVoucherContext): PendingVoucher[] {
  const amountsOf = (payments: readonly CarriedCardPayment[]) => new Map(payments.map((payment) => [paymentKey(payment.cardId, payment.payDate), payment.amount]))
  const before = amountsOf(carriedCardPayments(year))
  const after = amountsOf(context.carried)
  const isChanged = (voucher: PendingVoucher): boolean => {
    if (voucher.kind !== 'cardPayment') return false
    const key = paymentKey(voucher.origin.cardId, voucher.origin.payDate)
    return before.get(key) !== after.get(key)
  }
  const rebuilt = rebuildCardVouchers(year, cards, context)
  const rebuiltById = new Map(rebuilt.map((voucher) => [voucher.id, voucher]))
  const existingIds = new Set(year.vouchers.map((voucher) => voucher.id))
  const kept = year.vouchers.flatMap((voucher): PendingVoucher[] => {
    if (!isChanged(voucher)) return [voucher]
    const updated = rebuiltById.get(voucher.id)
    if (updated === undefined) return []
    if (voucher.kind !== 'cardPayment' || updated.kind !== 'cardPayment') return [updated]
    return [withPaymentAmount(voucher, paymentAmountOf(updated), context.at)]
  })
  return [...kept, ...rebuilt.filter((voucher) => !existingIds.has(voucher.id) && isChanged(voucher))]
}

// 引き落としの伝票の金額（1行目の借方）
function paymentAmountOf(voucher: CardPaymentVoucher): number {
  return voucher.lines[0]?.debit?.amount ?? 0
}

// 年度にある、年をまたぐ引き落とし（前の年の利用を、この年に払う分）。引き落としの伝票の金額から、この年の利用の合計を引いて出す
// （前の年を読み直さずに済ませるため。年度のファイルの形も変えない）。変える前の年度から出して、作り直しに渡す
export function carriedCardPayments(year: YearFile): CarriedCardPayment[] {
  const ownTotals = new Map<string, number>()
  for (const use of year.cardUses) {
    if (!isConfirmedUse(use) || use.payDate === null) continue
    const key = paymentKey(use.cardId, use.payDate)
    ownTotals.set(key, (ownTotals.get(key) ?? 0) + use.amount)
  }
  return year.vouchers.flatMap((voucher): CarriedCardPayment[] => {
    if (voucher.kind !== 'cardPayment') return []
    const { cardId, payDate } = voucher.origin
    const amount = paymentAmountOf(voucher) - (ownTotals.get(paymentKey(cardId, payDate)) ?? 0)
    return amount > 0 ? [{ cardId, payDate, amount }] : []
  })
}

// 前の年の利用のうち、翌年に落ちる分（カードと引き落とし日ごとの合計）。翌年の帳簿の引き落としの伝票にする（保存形式.md 4.4）
export function cardPaymentsCarriedFrom(previous: YearFile | PendingYearFile): CarriedCardPayment[] {
  const totals = new Map<string, CarriedCardPayment>()
  for (const use of previous.cardUses) {
    if (!isConfirmedUse(use) || use.payDate === null || Number(use.payDate.slice(0, 4)) <= previous.year) continue
    const key = paymentKey(use.cardId, use.payDate)
    const total = totals.get(key)
    if (total === undefined) totals.set(key, { cardId: use.cardId, payDate: use.payDate, amount: use.amount })
    else total.amount += use.amount
  }
  return [...totals.values()]
}

// 翌年に落ちる引き落としの合計（カードと引き落とし日ごと）のどれかが、伝票の行の金額の範囲（保存形式.md 2章）を超えるか。
// 超えると、翌年の帳簿に引き落としの伝票を書けない（書くと、その帳簿を開けない）ので、その入力・設定の変更と翌年の作成を断る（保存形式.md 4.4）
export function hasNextYearPaymentOverLimit(year: YearFile | PendingYearFile): boolean {
  return cardPaymentsCarriedFrom(year).some((payment) => !isInRange(payment.amount, LINE_AMOUNT))
}

// カードの伝票の金額が、伝票の行の金額の範囲（保存形式.md 2章・4.3）に入っているか。
// 引き落としの合計は入力の検査を通らないので、作り直したあとに確かめる（範囲の外の行を書くと、次に帳簿を開いたときに読めない）
export function hasCardVoucherOverLimit(vouchers: readonly PendingVoucher[]): boolean {
  return vouchers.some(
    (voucher) =>
      (voucher.kind === 'cardUse' || voucher.kind === 'cardPayment') &&
      voucher.lines.some((line) => [line.debit, line.credit].some((entry) => entry !== null && entry.amount !== null && !isInRange(entry.amount, LINE_AMOUNT))),
  )
}
