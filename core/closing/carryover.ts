// 年度の繰越（要件定義.md 6章、保存形式.md 4.1・4.2）。ファイルには触らず、データを受け取ってデータを返す。
import { SAVE_FORMAT_VERSION, TOTALS, YEAR_FILE_FORMAT } from '../model'
import type { Card, OfficeFile, PendingVoucher, PendingYearFile, Statement, Voucher, YearAccount, YearFile } from '../model'
import { FIRST_REVISION, validateOfficeFile, validateYearFile } from '../io'
import {
  addMissingToOffice,
  buildTrialBalance,
  calculateBalances,
  cardPaymentsCarriedFrom,
  collectOpeningIds,
  countDraftVouchers,
  findRoleAccount,
  hasCardVoucherOverLimit,
  isBookCard,
  numberNewVouchers,
  proceduresForNextYear,
  replaceCarriedCardPayments,
  showUsedAccounts,
  voucherOnlyUsage,
} from '../ledger'
import type { AccountBalance, CarriedCardPayment, LedgerFiles } from '../ledger'
import { insertIntoCategory } from '../ledger/accountOrder'
import { carryOverAssets, rebuildDepreciationVouchers } from './depreciation'

const STATEMENT_BY_TOTAL: ReadonlyMap<string, Statement> = new Map(TOTALS.map((total) => [total.key, total.statement]))

// 翌年の開始残高（科目と、補助科目の ID ごと）
type CarriedOpening = { opening: number; subAccounts: ReadonlyMap<string, number> }

function isIncomeStatementAccount(account: YearAccount): boolean {
  const statement = STATEMENT_BY_TOTAL.get(account.total)
  if (statement === undefined) throw new Error(`科目 ${account.id} の集計先 ${account.total} が TOTALS にありません`)
  return statement === 'incomeStatement'
}

function endingOf(balances: ReadonlyMap<string, AccountBalance>, accountId: string): number {
  const balance = balances.get(accountId)
  if (balance === undefined) throw new Error(`科目 ${accountId} の残高がありません`)
  return balance.balance.ending
}

// 前の年の終了残高（全期間。決算整理を含む）から、翌年の開始残高を科目の ID ごとに作る。
// 入力途中の伝票は calculateBalances・buildTrialBalance が計算に入れない。
function carriedOpenings(previous: YearFile): Map<string, CarriedOpening> {
  const balances = new Map(calculateBalances(previous, { type: 'all' }).map((result) => [result.accountId, result]))
  // 青色申告控除前所得（白色申告では所得金額）
  const income = buildTrialBalance(previous, { period: { type: 'all' }, isInactiveHidden: false }).preTaxIncome.ending

  const ownerDraw = findRoleAccount(previous, 'ownerDraw')
  const ownerLoan = findRoleAccount(previous, 'ownerLoan')
  const capital = findRoleAccount(previous, 'capital')
  const capitalOpening =
    endingOf(balances, capital.id) + income + endingOf(balances, ownerLoan.id) - endingOf(balances, ownerDraw.id)

  const carried = new Map<string, CarriedOpening>()
  for (const account of previous.accounts) {
    const balance = balances.get(account.id)
    if (balance === undefined) throw new Error(`科目 ${account.id} の残高がありません`)
    // 損益の科目と事業主貸・事業主借は、補助科目も含めて0（科目の opening は補助科目の分を含むため）
    const isZero = isIncomeStatementAccount(account) || account.id === ownerDraw.id || account.id === ownerLoan.id
    const subAccounts = new Map(balance.subAccounts.map((sub) => [sub.subAccountId, isZero ? 0 : sub.balance.ending]))
    let opening = balance.balance.ending
    if (isZero) opening = 0
    else if (account.id === capital.id) opening = capitalOpening
    carried.set(account.id, { opening, subAccounts })
  }
  return carried
}

// 前の年には補助科目が無く、翌年に初めて補助科目を足した勘定科目で、開始残高の全部を入れた補助科目（要件定義.md 5.1「補助科目の無い行」）。
// 前の年の終了残高は補助科目に分かれていないので、合わせ直すときも、この補助科目に全部を入れる。1つに決まらなければ null
function openingHolderOf(account: YearAccount, found: CarriedOpening | undefined): string | null {
  if (found === undefined || found.subAccounts.size > 0) return null
  const holders = account.subAccounts.filter((sub) => sub.opening !== 0)
  return holders.length === 1 && holders[0].opening === account.opening ? holders[0].id : null
}

// 翌年の科目に開始残高を入れた写しを返す。前の年に無い科目・補助科目は0（開始残高の全部を入れた補助科目だけは、勘定科目と同じ額にする）。
function withOpenings(accounts: readonly YearAccount[], carried: ReadonlyMap<string, CarriedOpening>): YearAccount[] {
  return accounts.map((account) => {
    const found = carried.get(account.id)
    const holderId = openingHolderOf(account, found)
    return {
      ...account,
      opening: found?.opening ?? 0,
      subAccounts: account.subAccounts.map((sub) => ({ ...sub, opening: sub.id === holderId ? (found?.opening ?? 0) : (found?.subAccounts.get(sub.id) ?? 0) })),
    }
  })
}

// 年をまたぐ引き落とし（前の年の利用を、翌年に払う分）を翌年の帳簿に作るのに使うもの（保存形式.md 4.4）
export type CardCarry = {
  // 前の年の帳簿のカードの設定（前の年の office.json）
  cards: readonly Card[]
  // 今日（YYYY-MM-DD）。済んだ引き落とし（引き落とし日が今日以前）の口座と摘要は変えない
  today: string
  // 新しい伝票と、訂正した伝票の日時
  at: string
  // 新しい伝票の ID（既にある伝票・履歴に残る伝票と重ならないもの）を作る
  newVoucherId: () => string
}

// 翌年の伝票に、年をまたぐ引き落とし（carried）を入れる。前の年の分が変わらない伝票は、そのまま残す。
// 既にある伝票は、金額だけを変える。新しく作る伝票の口座は、翌年の帳簿のカードの設定（cards）を使う
function withCarriedCardPayments(next: YearFile, cards: readonly Card[], carried: readonly CarriedCardPayment[], carry: CardCarry): PendingVoucher[] {
  return replaceCarriedCardPayments(next, cards, { today: carry.today, at: carry.at, newVoucherId: carry.newVoucherId, carried })
}

type CarryOverInput = {
  previous: YearFile
  // 前の年の帳簿のカードの設定（翌年の office.json にも、同じ設定を写す）
  cards: readonly Card[]
  // 年をまたぐ引き落としの伝票と、減価償却の伝票の ID を作る
  newVoucherId: () => string
  // 翌年の年度のフォルダから見た、前の年の年度のファイルの相対パス（保存形式.md 4.1 の opening.from）
  from: string
  deviceId: string
  // 日時（"2026-12-10T09:30:00+09:00" の形）
  now: string
}

export type CarryOverResult = {
  year: YearFile
  // 前の年に残っている入力途中の伝票の件数（繰越の計算には入れていない）
  draftVoucherCount: number
}

// 翌年の作成で「表示」を付ける相手。0円でない開始残高が入った勘定科目・補助科目と、作った伝票が使うもの
function carriedUsage(year: Pick<YearFile, 'accounts' | 'vouchers'>): Parameters<typeof showUsedAccounts>[1] {
  return { ...voucherOnlyUsage(year.vouchers), openings: collectOpeningIds(year.accounts) }
}

// 前の年の年度から、翌年の年度を作る。科目の一覧は前の年の科目から作る。
// 翌年の開始残高は元の年度の帳簿に合わせる（保存形式.md 4.1）ので、修正版からは作らない。
// 前の年のカードの利用のうち、翌年に落ちる分は、翌年の帳簿の引き落としの伝票にする（保存形式.md 4.4）。
// 資産は、翌年の期首の帳簿価額を前の年の期末にして写し、写した資産の減価償却の伝票も作る（4.6）。伝票番号は1から付ける（引き落としの伝票、減価償却の伝票の順）。
// 0円でない開始残高が入った勘定科目・補助科目と、作った伝票が使うものの「表示」が外れていれば、付ける（要件定義.md 5.8）。翌年の office.json には、carryOverOffice が同じものに付ける。
export function carryOverYear(input: CarryOverInput): CarryOverResult {
  const { previous } = input
  if (previous.revisionOf !== null) throw new Error(`修正版の年度（${previous.revisionOf} の修正版）からは繰越さない`)
  const base: YearFile = {
    format: YEAR_FILE_FORMAT,
    version: SAVE_FORMAT_VERSION,
    revision: FIRST_REVISION,
    savedAt: input.now,
    savedBy: input.deviceId,
    officeId: previous.officeId,
    officeName: previous.officeName,
    year: previous.year + 1,
    revisionOf: null,
    filing: previous.filing,
    status: 'open',
    closedAt: null,
    opening: { mode: 'followPrevious', from: input.from, fromRevision: previous.revision },
    accounts: withOpenings(previous.accounts, carriedOpenings(previous)),
    vouchers: [],
    cardUses: [],
    allocations: previous.allocations.map((allocation) => ({ ...allocation })),
    assets: carryOverAssets(previous.assets, previous.year + 1),
    // 履歴は翌年に写さず、伝票番号は1から付け直す（保存形式.md 4.7）
    lastVoucherNo: 0,
    history: [],
  }
  const carry: CardCarry = { cards: input.cards, today: input.now.slice(0, 10), at: input.now, newVoucherId: input.newVoucherId }
  const withCardPayments = { ...base, vouchers: withCarriedCardPayments(base, input.cards, cardPaymentsCarriedFrom(previous), carry) }
  const numbered = numberNewVouchers(rebuildDepreciationVouchers(withCardPayments, { at: input.now, newVoucherId: input.newVoucherId }), base.lastVoucherNo, input.now)
  const year: YearFile = {
    ...base,
    accounts: showUsedAccounts(base.accounts, carriedUsage({ accounts: base.accounts, vouchers: numbered.vouchers })),
    vouchers: numbered.vouchers,
    lastVoucherNo: numbered.lastVoucherNo,
  }
  return { year, draftVoucherCount: countDraftVouchers(previous.vouchers) }
}

type CarryOverOfficeInput = {
  years: OfficeFile['years']
  office: OfficeFile
  // carryOverYear が作った翌年の年度
  year: YearFile
  deviceId: string
  now: string
}

// 翌年の年度のフォルダに置く office.json（保存形式.md 3章）。id と中身は写し、事務手続の書類は翌年に使うものだけにする（3.6）。
// 0円でない開始残高が入った勘定科目・補助科目と、作った伝票が使うものの「表示」が外れていれば、翌年の年度のファイルと同じに付ける（要件定義.md 5.8）。
// 新しいファイルなので、revision は初めの値にする。
export function carryOverOffice(input: CarryOverOfficeInput): OfficeFile {
  return {
    ...input.office,
    years: input.years,
    accounts: showUsedAccounts(input.office.accounts, carriedUsage(input.year)),
    revision: FIRST_REVISION,
    savedAt: input.now,
    savedBy: input.deviceId,
    procedures: proceduresForNextYear(input.office.procedures, input.year.year),
  }
}

type AccountAddition = { accounts: YearAccount[]; addedName: string }

// 前の年にあって翌年に無い、開始残高が0円でない勘定科目・補助科目を、同じ ID のまま翌年の一覧に足す。
// 1つ足すごとの一覧と、足したものの名前を、足した順に返す（足すと検査を通らないものを見分けるため）。開始残高は、あとで withOpenings が入れる。
function addCarriedAccounts(accounts: readonly YearAccount[], previous: YearFile, carried: ReadonlyMap<string, CarriedOpening>): AccountAddition[] {
  const steps: AccountAddition[] = []
  let current = [...accounts]
  for (const account of previous.accounts) {
    const openings = carried.get(account.id)
    if (openings === undefined) throw new Error(`科目 ${account.id} の残高がありません`)
    const carriedSubs = account.subAccounts.filter((sub) => (openings.subAccounts.get(sub.id) ?? 0) !== 0)
    const existing = current.find((item) => item.id === account.id)
    if (existing === undefined) {
      if (openings.opening === 0 && carriedSubs.length === 0) continue
      current = insertIntoCategory(current, { ...account, subAccounts: carriedSubs })
      steps.push({ accounts: current, addedName: account.name })
      continue
    }
    const existingSubIds = new Set(existing.subAccounts.map((sub) => sub.id))
    for (const sub of carriedSubs.filter((item) => !existingSubIds.has(item.id))) {
      current = current.map((item) => (item.id === account.id ? { ...item, subAccounts: [...item.subAccounts, sub] } : item))
      steps.push({ accounts: current, addedName: sub.name })
    }
  }
  return steps
}

// 前の年に合わせられない原因（1つも合わせない）。
//   accountName: 前の年の勘定科目・補助科目（name）を足すと、読み込みの検査を通らない（別の ID で同じ名前がある）
//   cardName: 前の年のカード（name）と同じ名前の、別のカードが翌年にある
//   cardSetting: 前の年のカード（name）を翌年の設定に足すと、読み込みの検査を通らない（未払金の下に、同じ名前の別の補助科目がある、など）
//   cardPayFromType: 前の年のカード（name）が、翌年では帳簿にない口座のカードになっている
//   cardAccount: 前の年のカード（name）の引き落とし口座が、翌年の勘定科目・補助科目に無い
//   cardPaymentOverLimit: 年をまたぐ引き落としを入れると、引き落としの合計が伝票の金額の上限を超える
export type OpeningConflict = { cause: 'accountName' | 'cardName' | 'cardSetting' | 'cardPayFromType' | 'cardAccount'; name: string } | { cause: 'cardPaymentOverLimit' }

// 合わせた2つのファイル。合わせられないときは、その原因。
// 年度のファイルの新しい伝票（年をまたぐ引き落とし）は、番号と記帳日をまだ持たない（開いている帳簿を置き換える所が入れる）
export type OpeningMatch = { ok: true; office: OfficeFile; year: PendingYearFile } | { ok: false; conflict: OpeningConflict }

type CardAddition = { ok: true; office: OfficeFile; accounts: readonly YearAccount[] } | { ok: false; conflict: OpeningConflict }

// 年をまたぐ引き落としのあるカードが翌年の設定に無ければ、前の年の設定のカードを、同じ ID のまま翌年に足す（order の回答4）。
// カードの未払金の補助科目が翌年に無ければ、同じ ID のまま足す。足すと検査を通らないとき・同じ名前のカードがあるときは、1つも合わせない
function addCarriedCards(office: OfficeFile, year: YearFile, accounts: readonly YearAccount[], previous: YearFile, carried: readonly CarriedCardPayment[], carry: CardCarry): CardAddition {
  let currentOffice = office
  let currentAccounts = accounts
  const carriedCardIds = new Set(carried.map((item) => item.cardId))
  for (const card of carry.cards) {
    if (!carriedCardIds.has(card.id) || !isBookCard(card)) continue
    const existing = currentOffice.cards.find((item) => item.id === card.id)
    if (existing !== undefined) {
      // 帳簿にない口座のカードには引き落としの仕訳を作れない。開始残高だけを合わせると、未払金が残ったままになる
      if (!isBookCard(existing)) return { ok: false, conflict: { cause: 'cardPayFromType', name: card.name } }
      continue
    }
    if (currentOffice.cards.some((item) => item.name === card.name)) return { ok: false, conflict: { cause: 'cardName', name: card.name } }
    const { accountId, subAccountId } = card.payFrom
    const payAccount = currentAccounts.find((account) => account.id === accountId)
    if (payAccount === undefined || (subAccountId !== null && !payAccount.subAccounts.some((sub) => sub.id === subAccountId))) {
      return { ok: false, conflict: { cause: 'cardAccount', name: card.name } }
    }
    const unpaid = findRoleAccount({ accounts: currentAccounts }, 'unpaid')
    if (!unpaid.subAccounts.some((sub) => sub.id === card.unpaidSubAccountId)) {
      const sub = findRoleAccount(previous, 'unpaid').subAccounts.find((item) => item.id === card.unpaidSubAccountId)
      if (sub === undefined) return { ok: false, conflict: { cause: 'cardSetting', name: card.name } }
      currentAccounts = currentAccounts.map((account) => (account.id === unpaid.id ? { ...account, subAccounts: [...account.subAccounts, { ...sub, opening: 0 }] } : account))
    }
    const steppedOffice: OfficeFile = { ...currentOffice, accounts: addMissingToOffice(currentOffice.accounts, currentAccounts), cards: [...currentOffice.cards, card] }
    const issues = [...validateOfficeFile(steppedOffice), ...validateYearFile({ ...year, accounts: currentAccounts })]
    if (issues.length > 0) return { ok: false, conflict: { cause: 'cardSetting', name: card.name } }
    currentOffice = steppedOffice
  }
  return { ok: true, office: currentOffice, accounts: currentAccounts }
}

// 翌年の開始残高を、前の年の今の終了残高に合わせ直す。
// 変えるのは科目・補助科目の opening と opening.fromRevision。前の年に無い科目・補助科目は0にする（openingHolderOf の補助科目だけは、勘定科目と同じ額にする）。
// 0円でない開始残高が入った科目・補助科目の「表示」が外れていれば、年度のファイルと office.json の両方で付ける（要件定義.md 5.8）。
// 終了残高が0円でない前の年の勘定科目・補助科目が翌年に無ければ、同じ ID のまま、年度のファイルと office.json の両方に足す（保存形式.md 4.2 と同じ扱い）。
// 別の ID で同じ名前があるなど、足すと検査を通らないときは、1つも合わせない。渡された値は書き換えない。
// 年をまたぐ引き落としの伝票も、同じときに作り直す（開始残高と引き落としは、両方合わせるか、両方そのままにする。order の回答4）。
// 中身が変わらない伝票は、渡された伝票をそのまま返す（伝票番号と履歴を変えない）
export function matchOpeningToPrevious(next: LedgerFiles, previous: YearFile, carry: CardCarry): OpeningMatch {
  const carried = carriedOpenings(previous)
  let accounts: readonly YearAccount[] = next.year.accounts
  let office = next.office
  for (const step of addCarriedAccounts(next.year.accounts, previous, carried)) {
    const steppedOffice = { ...next.office, accounts: addMissingToOffice(next.office.accounts, step.accounts) }
    const issues = [...validateOfficeFile(steppedOffice), ...validateYearFile({ ...next.year, accounts: step.accounts })]
    if (issues.length > 0) return { ok: false, conflict: { cause: 'accountName', name: step.addedName } }
    accounts = step.accounts
    office = steppedOffice
  }
  const carriedPayments = cardPaymentsCarriedFrom(previous)
  const withCards = addCarriedCards(office, next.year, accounts, previous, carriedPayments, carry)
  if (!withCards.ok) return withCards
  const matched: YearFile = { ...next.year, opening: { ...next.year.opening, fromRevision: previous.revision }, accounts: withOpenings(withCards.accounts, carried) }
  const vouchers = withCarriedCardPayments(matched, withCards.office.cards, carriedPayments, carry)
  if (hasCardVoucherOverLimit(vouchers)) return { ok: false, conflict: { cause: 'cardPaymentOverLimit' } }
  const openings = { openings: collectOpeningIds(matched.accounts) }
  const officeAccounts = showUsedAccounts(withCards.office.accounts, openings)
  return {
    ok: true,
    office: officeAccounts === withCards.office.accounts ? withCards.office : { ...withCards.office, accounts: officeAccounts },
    year: { ...matched, accounts: showUsedAccounts(matched.accounts, openings), vouchers },
  }
}
