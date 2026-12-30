// カードの設定を足す・変える・消すときの決まりと、変えたあとの2つのファイル（要件定義.md 5.3、保存形式.md 3.4・4.4）。
// カードは office.json に、未払金の補助科目は office.json と年度のファイルの両方に、利用と伝票は年度のファイルにあるので、
// 2つのファイルを受け取り、同じ変更を入れた2つのファイルを返す。決まりに合わない変更は、ファイルを作らずに理由を返す。渡された値は書き換えない。
import { toHalfWidth } from '../input'
import { DAY_OF_MONTH, isInRange } from '../io/ranges'
import type { BookCard, Card, CardUse, HolidayRule, OfficeFile, PayMonthOffset, PendingYearFile, YearFile } from '../model'
import { deleteRejection, editAccounts, nameRejection } from './accountEdit'
import type { AccountLists } from './accountEdit'
import { collectAccountUsage, showUsedAccounts } from './accountUsage'
import { payDateOf } from './cardPayDate'
import { carriedCardPayments, hasCardVoucherOverLimit, hasNextYearPaymentOverLimit, isBookCard, rebuildCardVouchers } from './cardVouchers'
import type { CarriedCardPayment } from './cardVouchers'
import { findRoleAccount, indexAccounts } from './names'
import type { LedgerFiles } from './unsavedChanges'

// 締め日の選択肢（31は月末。order の回答9）
export const CLOSING_DAY_OPTIONS: readonly number[] = [31, 5, 10, 15, 20, 25]

// 帳簿にある口座のカードの、締め日・支払日の設定
export type CardSchedule = Pick<BookCard, 'closingDay' | 'payMonthOffset' | 'payDay' | 'holidayRule'>

// 画面から受け取るカードの値。帳簿にない口座のカードは、締め日などを持たない
export type CardValues =
  | ({ name: string; payFrom: BookCard['payFrom'] } & { closingDay: number; payMonthOffset: PayMonthOffset; payDay: number; holidayRule: HolidayRule })
  | { name: string; payFrom: { type: 'private' } }

export type CardOperation = { type: 'add'; values: CardValues } | { type: 'update'; id: string; values: CardValues } | { type: 'delete'; id: string }

export type CardEditRejection =
  | 'emptyName'
  // 名前の先頭が式の記号（要件定義.md 5.8）
  | 'leadingFormulaSymbol'
  | 'nameTooLong'
  // 未払金の下の、ほかのカードが使っている補助科目・別の補助科目と、名前が重なる
  | 'duplicateSubAccountName'
  // 帳簿にない口座のカードがかかわる、カードの名前の重なり
  | 'duplicateCardName'
  // 支払日が1〜31の整数でない
  | 'invalidPayDay'
  // 当月払いで、支払日が締め日以前
  | 'payDayNotAfterClosing'
  // 利用のあるカードは、「帳簿にある口座」と「帳簿にない口座」を切り替えられない
  | 'payFromTypeFixed'
  // 仕訳で使っているカードは、削除できない
  | 'usedInVouchers'
  // 計算し直した引き落とし日が、年度より前になる利用がある
  | 'payDateBeforeYear'
  // 引き落としの合計（翌年に落ちる分を含む）が、伝票の行の金額の上限を超える
  | 'overLimit'

export type CardEditResult = { ok: true; office: OfficeFile; year: PendingYearFile } | { ok: false; reason: CardEditRejection }

export type CardEditContext = {
  // 今日（YYYY-MM-DD）。済んだ引き落とし（引き落とし日が今日以前）は変えない
  today: string
  // 新しい伝票と、訂正した伝票の日時
  at: string
  newVoucherId: () => string
  // 足すカード・補助科目の ID（既にある ID と重ならないもの）を作る
  newId: (kind: 'card' | 'subAccount') => string
}

function reject(reason: CardEditRejection): CardEditResult {
  return { ok: false, reason }
}

// 利用か伝票で使っているカードの ID。年をまたぐ引き落とし（利用は前の年にある）は、引き落としの伝票で見る
export function usedCardIds(year: YearFile | PendingYearFile): string[] {
  return [...year.cardUses.map((use) => use.cardId), ...year.vouchers.flatMap((voucher) => (voucher.kind === 'cardPayment' ? [voucher.origin.cardId] : []))]
}

// カードを使っている利用・伝票があるか
export function isCardUsed(year: YearFile | PendingYearFile, cardId: string): boolean {
  return usedCardIds(year).includes(cardId)
}

// 支払日の欄に入れた文字を、1〜31の整数として読む（全角の数字も読む）。読めなければ null
export function parsePayDayInput(input: string): number | null {
  const text = toHalfWidth(input, /[０-９]/g).trim()
  if (!/^\d{1,2}$/.test(text)) return null
  const day = Number(text)
  return isInRange(day, DAY_OF_MONTH) ? day : null
}

// 締め日・支払日の決まり（order の回答10）。当月払いは、支払日が締め日より後であること（31は月末）
export function cardScheduleRejection(schedule: CardSchedule): 'invalidPayDay' | 'payDayNotAfterClosing' | null {
  if (!Number.isInteger(schedule.closingDay) || !isInRange(schedule.closingDay, DAY_OF_MONTH)) throw new Error(`締め日が1〜31でない: ${schedule.closingDay}`)
  if (!Number.isInteger(schedule.payDay) || !isInRange(schedule.payDay, DAY_OF_MONTH)) return 'invalidPayDay'
  if (schedule.payMonthOffset === 0 && schedule.payDay <= schedule.closingDay) return 'payDayNotAfterClosing'
  return null
}

// カードの名前の決まり（要件定義.md 5.3・5.8）。others は、ほかのカード。
// 帳簿にない口座のカードがかかわる重なりは duplicateCardName、帳簿にある口座のカードどうしの重なりは duplicateSubAccountName
function cardNameRejection(values: CardValues, others: readonly Card[]): CardEditRejection | null {
  const basic = nameRejection(values.name, [])
  if (basic !== null && basic !== 'duplicateName') return basic
  const sameName = others.filter((card) => card.name === values.name)
  if (sameName.length === 0) return null
  return values.payFrom.type === 'private' || sameName.some((card) => !isBookCard(card)) ? 'duplicateCardName' : 'duplicateSubAccountName'
}

type Working = { office: OfficeFile; year: YearFile | PendingYearFile }

function listsOf(working: Working): AccountLists {
  return { office: working.office.accounts, year: working.year.accounts }
}

function withLists(working: Working, lists: AccountLists): Working {
  return { office: { ...working.office, accounts: [...lists.office] }, year: { ...working.year, accounts: [...lists.year] } }
}

type SubAccountResult = { ok: true; working: Working; subAccountId: string } | { ok: false; reason: CardEditRejection }

// 帳簿にある口座のカードが使う、未払金の補助科目を決める（order の回答7）。
// 同じ名前の補助科目があり、ほかのカードが使っていなければ、それを使う（開始残高と今ある仕訳は変えない）。無ければ、KANA を空にして作る
function claimUnpaidSubAccount(working: Working, name: string, otherCards: readonly Card[], context: CardEditContext): SubAccountResult {
  const unpaid = findRoleAccount(working.year, 'unpaid')
  const existing = unpaid.subAccounts.find((sub) => sub.name === name)
  if (existing !== undefined) {
    if (otherCards.some((card) => card.unpaidSubAccountId === existing.id)) return { ok: false, reason: 'duplicateSubAccountName' }
    return { ok: true, working, subAccountId: existing.id }
  }
  let subAccountId: string | null = null
  const result = editAccounts(listsOf(working), { type: 'addSubAccount', accountId: unpaid.id, name, kana: '', opening: 0 }, {
    usage: collectAccountUsage(working.office, working.year),
    newId: () => {
      subAccountId = context.newId('subAccount')
      return subAccountId
    },
  })
  if (!result.ok) return { ok: false, reason: accountRejectionOf(result.reason) }
  if (subAccountId === null) throw new Error('未払金の補助科目を足したのに、ID を作っていない')
  return { ok: true, working: withLists(working, result), subAccountId }
}

// 補助科目の変更を断られた理由を、カードの理由にする。カードの操作から起きない理由は、プログラムの誤り
function accountRejectionOf(reason: string): CardEditRejection {
  if (reason === 'emptyName' || reason === 'leadingFormulaSymbol' || reason === 'nameTooLong') return reason
  if (reason === 'duplicateName') return 'duplicateSubAccountName'
  throw new Error(`カードの補助科目の変更が、起きないはずの理由で断られた: ${reason}`)
}

// カードが使わなくなった未払金の補助科目を、開始残高が0円でほかの場所で使っていなければ消す。それ以外は残す（order の回答6）。
// working は、カードの設定からそのカードを外したあとの2つのファイル（そのカード自身は「使っている場所」に数えない）
function releaseUnpaidSubAccount(working: Working, subAccountId: string): Working {
  const unpaid = findRoleAccount(working.year, 'unpaid')
  const sub = unpaid.subAccounts.find((item) => item.id === subAccountId)
  if (sub === undefined || sub.opening !== 0) return working
  const usage = collectAccountUsage(working.office, working.year)
  if (deleteRejection(listsOf(working), subAccountId, usage) !== null) return working
  const result = editAccounts(listsOf(working), { type: 'delete', id: subAccountId }, { usage, newId: () => {
    throw new Error('補助科目の削除で、ID は作らない')
  } })
  if (!result.ok) throw new Error(`使っていない補助科目 ${subAccountId} を消せない: ${result.reason}`)
  return withLists(working, result)
}

function hasSameSchedule(a: CardSchedule, b: CardSchedule): boolean {
  return a.closingDay === b.closingDay && a.payMonthOffset === b.payMonthOffset && a.payDay === b.payDay && a.holidayRule === b.holidayRule
}

// 締め日・支払日を変えたときに、引き落とし日を計算し直す。計算し直すのは、手で修正していない行のうち、引き落とし日が今日より後の行だけ
// （引き落としが済んだ仕訳は変えない。要件定義.md 5.3、保存形式.md 4.4）。計算し直した日が今日以前になる行も、済んだ仕訳の金額が増えないよう、元の引き落とし日のままにする。
// 日付の無い入力途中の行は、引き落とし日も無いまま
function recalculatePayDates(cardUses: readonly CardUse[], card: BookCard, today: string): CardUse[] {
  return cardUses.map((use) => {
    if (use.cardId !== card.id || use.payDateEdited || use.date === null) return use
    const payDate = payDateOf(card, use.date)
    if (use.payDate !== null && (use.payDate <= today || payDate <= today)) return use
    return payDate === use.payDate ? use : { ...use, payDate }
  })
}

// カードの設定が、画面から受け取った値と同じか
function hasSameValues(card: Card, values: CardValues): boolean {
  if (card.name !== values.name) return false
  if (!isBookCard(card) || !isBookValues(values)) return !isBookCard(card) && !isBookValues(values)
  return card.payFrom.accountId === values.payFrom.accountId && card.payFrom.subAccountId === values.payFrom.subAccountId && hasSameSchedule(card, values)
}

function yearStartOf(year: { year: number }): string {
  return `${year.year}-01-01`
}

// カードの利用から伝票を作り直し、使った勘定科目・補助科目の「表示」を付けて、結果にする。
// carried は、変える前の年度から出した、年をまたぐ引き落とし
function finish(working: Working, carried: readonly CarriedCardPayment[], context: CardEditContext): CardEditResult {
  const yearStart = yearStartOf(working.year)
  if (working.year.cardUses.some((use) => !use.draft && use.payDate !== null && use.payDate < yearStart)) return reject('payDateBeforeYear')
  const vouchers = rebuildCardVouchers(working.year, working.office.cards, { today: context.today, at: context.at, newVoucherId: context.newVoucherId, carried })
  if (hasCardVoucherOverLimit(vouchers) || hasNextYearPaymentOverLimit(working.year)) return reject('overLimit')
  const year: PendingYearFile = { ...working.year, vouchers }
  const usage = collectAccountUsage(working.office, year)
  return {
    ok: true,
    office: { ...working.office, accounts: showUsedAccounts(working.office.accounts, usage) },
    year: { ...year, accounts: showUsedAccounts(year.accounts, usage) },
  }
}

// 値から、帳簿にある口座のカードを作る。引き落とし口座が年度の勘定科目に無ければ例外（画面は、出納帳のタブと同じ候補から選ばせる）
function bookCardOf(working: Working, id: string, unpaidSubAccountId: string, values: Extract<CardValues, { payFrom: { type: 'book' } }>): BookCard {
  const index = indexAccounts(working.year)
  if (values.payFrom.subAccountId === null) index.account(values.payFrom.accountId)
  else index.subAccount(values.payFrom.accountId, values.payFrom.subAccountId)
  return {
    id,
    name: values.name,
    unpaidSubAccountId,
    payFrom: { type: 'book', accountId: values.payFrom.accountId, subAccountId: values.payFrom.subAccountId },
    closingDay: values.closingDay,
    payMonthOffset: values.payMonthOffset,
    payDay: values.payDay,
    holidayRule: values.holidayRule,
  }
}

function privateCardOf(id: string, name: string): Card {
  return { id, name, unpaidSubAccountId: null, payFrom: { type: 'private' }, closingDay: null, payMonthOffset: null, payDay: null, holidayRule: null }
}

function isBookValues(values: CardValues): values is Extract<CardValues, { payFrom: { type: 'book' } }> {
  return values.payFrom.type === 'book'
}

// 値そのものの決まり（名前と、締め日・支払日）
function valuesRejection(values: CardValues, others: readonly Card[]): CardEditRejection | null {
  return cardNameRejection(values, others) ?? (isBookValues(values) ? cardScheduleRejection(values) : null)
}

function add(files: LedgerFiles, values: CardValues, context: CardEditContext): CardEditResult {
  const rejection = valuesRejection(values, files.office.cards)
  if (rejection !== null) return reject(rejection)
  const carried = carriedCardPayments(files.year)
  const id = context.newId('card')
  if (!isBookValues(values)) {
    return finish({ office: { ...files.office, cards: [...files.office.cards, privateCardOf(id, values.name)] }, year: files.year }, carried, context)
  }
  const claimed = claimUnpaidSubAccount(files, values.name, files.office.cards, context)
  if (!claimed.ok) return claimed
  const card = bookCardOf(claimed.working, id, claimed.subAccountId, values)
  return finish({ office: { ...claimed.working.office, cards: [...files.office.cards, card] }, year: claimed.working.year }, carried, context)
}

function update(files: LedgerFiles, id: string, values: CardValues, context: CardEditContext): CardEditResult {
  const current = files.office.cards.find((card) => card.id === id)
  if (current === undefined) throw new Error(`カード ${id} が、カードの設定にない`)
  const others = files.office.cards.filter((card) => card.id !== id)
  const rejection = valuesRejection(values, others)
  if (rejection !== null) return reject(rejection)
  if (current.payFrom.type !== values.payFrom.type && isCardUsed(files.year, id)) return reject('payFromTypeFixed')
  // 今の値と同じ値への変更では、どちらのファイルも変えない
  if (hasSameValues(current, values)) return { ok: true, office: files.office, year: files.year }
  const carried = carriedCardPayments(files.year)
  const replaceCard = (working: Working, card: Card): Working => ({ ...working, office: { ...working.office, cards: working.office.cards.map((item) => (item.id === id ? card : item)) } })

  if (!isBookValues(values)) {
    const replaced = replaceCard(files, privateCardOf(id, values.name))
    // 帳簿にある口座から切り替えたとき（利用は無い）は、未払金の補助科目を、削除のときと同じ決まりで消すか残す
    return finish(isBookCard(current) ? releaseUnpaidSubAccount(replaced, current.unpaidSubAccountId) : replaced, carried, context)
  }
  if (!isBookCard(current)) {
    const claimed = claimUnpaidSubAccount(files, values.name, others, context)
    if (!claimed.ok) return claimed
    return finish(replaceCard(claimed.working, bookCardOf(claimed.working, id, claimed.subAccountId, values)), carried, context)
  }
  // 名前を変えたら、未払金の補助科目の名前も変える。別の補助科目と同じ名前には変えられない（order の回答7）
  let working: Working = files
  const unpaid = findRoleAccount(files.year, 'unpaid')
  const subAccount = unpaid.subAccounts.find((sub) => sub.id === current.unpaidSubAccountId)
  if (subAccount === undefined) throw new Error(`カード ${id} の未払金の補助科目 ${current.unpaidSubAccountId} が、年度の補助科目の一覧にない`)
  if (subAccount.name !== values.name) {
    const renamed = editAccounts(listsOf(files), { type: 'rename', id: subAccount.id, name: values.name }, {
      usage: collectAccountUsage(files.office, files.year),
      newId: () => {
        throw new Error('補助科目の名前の変更で、ID は作らない')
      },
    })
    if (!renamed.ok) return reject(accountRejectionOf(renamed.reason))
    working = withLists(files, renamed)
  }
  const card = bookCardOf(working, id, current.unpaidSubAccountId, values)
  const cardUses = hasSameSchedule(current, card) ? working.year.cardUses : recalculatePayDates(working.year.cardUses, card, context.today)
  return finish(replaceCard({ ...working, year: { ...working.year, cardUses } }, card), carried, context)
}

function remove(files: LedgerFiles, id: string, context: CardEditContext): CardEditResult {
  const current = files.office.cards.find((card) => card.id === id)
  if (current === undefined) throw new Error(`カード ${id} が、カードの設定にない`)
  if (isCardUsed(files.year, id)) return reject('usedInVouchers')
  const carried = carriedCardPayments(files.year)
  const removed: Working = { office: { ...files.office, cards: files.office.cards.filter((card) => card.id !== id) }, year: files.year }
  return finish(isBookCard(current) ? releaseUnpaidSubAccount(removed, current.unpaidSubAccountId) : removed, carried, context)
}

// カードの設定を足す・変える・消す。カードの設定の変更は、すべてこの関数を通す
export function editCards(files: LedgerFiles, operation: CardOperation, context: CardEditContext): CardEditResult {
  switch (operation.type) {
    case 'add':
      return add(files, operation.values, context)
    case 'update':
      return update(files, operation.id, operation.values, context)
    case 'delete':
      return remove(files, operation.id, context)
  }
}

// カードの利用の一覧を置き換え、伝票を作り直した2つのファイル（カードの画面の行の保存と削除）。
// 使うようになった勘定科目・補助科目の「表示」が外れていれば、付ける
export function replaceCardUses(files: LedgerFiles, cardUses: readonly CardUse[], context: Omit<CardEditContext, 'newId'>): CardEditResult {
  const carried = carriedCardPayments(files.year)
  return finish({ office: files.office, year: { ...files.year, cardUses: [...cardUses] } }, carried, { ...context, newId: () => {
    throw new Error('カードの利用の保存で、カード・補助科目の ID は作らない')
  } })
}

// 勘定科目の画面で、カードの未払金の補助科目の名前を変えるとき（order の回答7）。同じ名前の、帳簿にない口座のカードがあれば断る
export function isCardSubAccountRenameAllowed(office: OfficeFile, subAccountId: string, name: string): boolean {
  const card = office.cards.find((item) => item.unpaidSubAccountId === subAccountId)
  return card === undefined || !office.cards.some((other) => other.id !== card.id && other.name === name)
}

// カードの名前を、未払金の補助科目の名前に合わせ、伝票を作り直した2つのファイル（勘定科目の画面で、カードの補助科目の名前を変えたあと）。
// 名前の合っているカードだけなら、渡した2つのファイルをそのまま返す
export function followCardSubAccountNames(files: LedgerFiles, context: Omit<CardEditContext, 'newId'>): CardEditResult {
  const unpaid = findRoleAccount(files.year, 'unpaid')
  const nameOf = new Map(unpaid.subAccounts.map((sub) => [sub.id, sub.name]))
  const cards = files.office.cards.map((card): Card => {
    const name = isBookCard(card) ? nameOf.get(card.unpaidSubAccountId) : undefined
    return name === undefined || name === card.name ? card : { ...card, name }
  })
  if (cards.every((card, index) => card === files.office.cards[index])) return { ok: true, office: files.office, year: files.year }
  return finish({ office: { ...files.office, cards }, year: files.year }, carriedCardPayments(files.year), { ...context, newId: () => {
    throw new Error('カードの名前の変更で、カード・補助科目の ID は作らない')
  } })
}
