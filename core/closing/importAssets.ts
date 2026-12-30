// .tien の資産の台帳を、「登録する資産」と「登録しない資産」に分ける（Issue 旧#59 の人の回答 Q8）。帳簿には入れない。渡された値は書き換えない。
//   登録する資産: アプリに登録でき、.tien の減価償却の仕訳が、アプリの計算（calculateDepreciation）と、
//                 減価償却費・事業主貸・資産の勘定科目のそれぞれの金額で一致するもの。.tien のその仕訳は取り込む仕訳から外す
//                 （アプリが作る減価償却の伝票に置き換える）
//   登録しない資産: それ以外。理由の種類を返し、.tien の減価償却の仕訳は、ふつうの仕訳と同じに取り込む側に残す
//   1つの資産について、アプリの伝票と .tien の仕訳の両方が入ることは無い（外すのは、登録する資産と組にした仕訳だけ。1つの仕訳を2つの資産の組にしない）
// 取り込めない資産があっても、取り込み全体は止めない。
//
// 資産と仕訳の組の作り方（RingoKeiriTien は減価償却の仕訳を自動で作らないので、どの仕訳がどの資産のものかは、ファイルに無い）:
//   候補の仕訳: 借方が減価償却費か事業主貸の行、貸方が資産の勘定科目の行だけでできた伝票
//   資産の勘定科目ごとに、資産と候補の伝票を突き合わせる。資産と候補が1つずつなら、その2つを組にする。
//   2つ以上なら、3つの金額がアプリの計算と合う候補が1つだけで、その候補にほかの資産の金額が合わないときだけ組にする。
//   組にできなければ、1対1で決められないものとして登録しない。
//   補助科目の付いた行のある候補とは、金額が合っても組にしない
//   （アプリの伝票は補助科目なしで作るので、置き換えると、補助科目ごとの金額が元と変わる）。
// 資産・勘定科目・伝票の数は、取り込むファイルの中身で決まる。資産ごとに全部を走査しないよう、先に索引を作る。
import type { TienAccount, TienAsset, TienBook } from '../io/ringoTien'
import { findRoleAccount } from '../ledger'
import type { ImportResolution } from '../ledger/importNames'
import type { ImportedJournal, ImportedVoucher, YearAccount, YearFile } from '../model'
import { assetAmounts, assetValuesRejections, isAssetAccount } from './assetEdit'
import type { AssetEditRejection, AssetValues } from './assetEdit'
import { FIRST_ACQUIRED_ON } from './depreciation'
import { USEFUL_LIFE, isInRange } from '../io/ranges'

// 登録しない理由の種類
export type ImportedAssetSkipReason =
  // 償却方法が定額法でない
  | 'notStraightLine'
  // 2007年3月31日以前の取得（旧定額法の償却率表を使う資産を含む）
  | 'acquiredTooEarly'
  // 耐用年数が2〜50年の外
  | 'usefulLifeOutOfRange'
  // 減少の履歴がある
  | 'hasDecrease'
  // 帳簿が減価償却累計額を使う（開始残高か仕訳がある）
  | 'accumulatedDepreciation'
  // アプリに登録できない（details に理由）
  | 'notRegistrable'
  // 減価償却の仕訳が無いか、どの仕訳がこの資産のものか1対1で決められない
  | 'noUniqueVoucher'
  // 資産と候補の仕訳が1つずつで、その仕訳の減価償却費・事業主貸・資産の勘定科目のどれかの金額が、アプリの計算と違う。
  // 金額は合うが、補助科目の付いた行がある場合を含む
  | 'amountMismatch'

// アプリに登録できない理由（アプリの登録の検査の理由と、アプリの資産に無い値）
export type NotRegistrableDetail =
  | AssetEditRejection
  // 資産の勘定科目の当て先が決まっていない
  | 'unresolvedAccount'
  // 除却日がある
  | 'disposed'
  // 事業専用割合が整数でない
  | 'fractionalBusinessPercent'
  // 増加・割増・特別償却額がある
  | 'additionalDepreciation'

export type RegisteredImportedAsset = {
  source: TienAsset
  // アプリの資産の追加（editAssets の add）に、そのまま渡せる値
  values: AssetValues
  // 組にした .tien の減価償却の仕訳の伝票（sourceLine）。アプリの償却費が0円で、仕訳も無い資産は null
  sourceVoucherLine: number | null
}

export type NotRegisteredImportedAsset = {
  source: TienAsset
  reason: ImportedAssetSkipReason
  // reason が notRegistrable のときの理由（ほかでは空）
  details: NotRegistrableDetail[]
}

export type ImportedAssetSplit = {
  // .tien の資産の台帳の順
  registered: RegisteredImportedAsset[]
  notRegistered: NotRegisteredImportedAsset[]
  // 登録する資産と組にした仕訳だけを外した仕訳
  journal: ImportedJournal
  // 全部の資産が登録する資産になったか（画面の「減価償却費が元の帳簿と一致」に使う）
  isAllMatched: boolean
}

const STRAIGHT_LINE = '定額法'

// 2007年3月31日以前に取得した資産の償却率表の名前
const RATE_TABLE_BEFORE_2007 = 'GenkasyoukyakuShisan'

// 候補の伝票の金額
type Candidate = {
  voucher: ImportedVoucher
  expense: number
  ownerDraw: number
  // 資産の勘定科目ごとの、貸方の金額
  credits: Map<string, number>
  // 補助科目の付いた行があるか
  hasSubAccount: boolean
}

type Amounts = { depreciation: number; expense: number; ownerDraw: number }

type Assessed = {
  asset: TienAsset
  accountId: string | null
  values: AssetValues
  outcome: { type: 'skip'; reason: ImportedAssetSkipReason; details: NotRegistrableDetail[] } | { type: 'eligible'; accountId: string; amounts: Amounts }
}

function accountIdOf(resolution: ImportResolution, name: string): string | null {
  return resolution.accounts.get(name)?.accountId ?? null
}

// 帳簿が減価償却累計額を使うか（減価償却累計額の役割の勘定科目に当てた名前に、開始残高か仕訳がある）
function usesAccumulatedDepreciation(journal: ImportedJournal, year: YearFile, resolution: ImportResolution): boolean {
  const accumulated = new Set(year.accounts.filter((account) => account.role === 'accumulatedDepreciation').map((account) => account.id))
  const isAccumulated = (name: string): boolean => accumulated.has(accountIdOf(resolution, name) ?? '')
  const hasEntry = journal.vouchers.some((voucher) => voucher.lines.some((line) => [line.debit, line.credit].some((side) => side !== null && isAccumulated(side.accountName))))
  return hasEntry || (journal.openings ?? []).some((opening) => opening.amount !== 0 && isAccumulated(opening.accountName))
}

// 候補の伝票（借方が減価償却費か事業主貸、貸方が資産の勘定科目の行だけでできた伝票）
function candidateOf(voucher: ImportedVoucher, yearAccountById: ReadonlyMap<string, YearAccount>, resolution: ImportResolution, roles: { depreciation: string; ownerDraw: string }): Candidate | null {
  const candidate: Candidate = { voucher, expense: 0, ownerDraw: 0, credits: new Map(), hasSubAccount: false }
  for (const line of voucher.lines) {
    if ([line.debit, line.credit].some((side) => side !== null && side.subAccountName !== null)) candidate.hasSubAccount = true
    if (line.debit !== null) {
      const accountId = accountIdOf(resolution, line.debit.accountName)
      if (accountId === roles.depreciation) candidate.expense += line.debit.amount
      else if (accountId === roles.ownerDraw) candidate.ownerDraw += line.debit.amount
      else return null
    }
    if (line.credit !== null) {
      const account = yearAccountById.get(accountIdOf(resolution, line.credit.accountName) ?? '')
      if (account === undefined || !isAssetAccount(account)) return null
      candidate.credits.set(account.id, (candidate.credits.get(account.id) ?? 0) + line.credit.amount)
    }
  }
  return candidate.credits.size > 0 && candidate.expense + candidate.ownerDraw > 0 ? candidate : null
}

// 3つの金額（資産の勘定科目・減価償却費・事業主貸）を、索引の鍵にする
function amountsKey(amounts: Amounts): string {
  return `${amounts.depreciation}/${amounts.expense}/${amounts.ownerDraw}`
}

// 資産の勘定科目と3つの金額を、索引の鍵にする
function accountAmountsKey(accountId: string, amounts: Amounts): string {
  return `${amountsKey(amounts)}/${accountId}`
}

function appendTo<K, V>(index: Map<K, V[]>, key: K, value: V): void {
  const values = index.get(key)
  if (values === undefined) index.set(key, [value])
  else values.push(value)
}

function countUp<K>(counts: Map<K, number>, key: K): void {
  counts.set(key, (counts.get(key) ?? 0) + 1)
}

// 候補の伝票の索引
type CandidateIndex = {
  // 貸方にその資産の勘定科目がある候補
  byAccount: ReadonlyMap<string, readonly Candidate[]>
  // 貸方がその資産の勘定科目だけで、3つの金額が同じ候補（鍵は accountAmountsKey）
  byAccountAmounts: ReadonlyMap<string, readonly Candidate[]>
}

function indexCandidates(candidates: readonly Candidate[]): CandidateIndex {
  const byAccount = new Map<string, Candidate[]>()
  const byAccountAmounts = new Map<string, Candidate[]>()
  for (const candidate of candidates) {
    for (const accountId of candidate.credits.keys()) appendTo(byAccount, accountId, candidate)
    if (candidate.credits.size !== 1) continue
    const [[accountId, depreciation]] = candidate.credits
    appendTo(byAccountAmounts, accountAmountsKey(accountId, { depreciation, expense: candidate.expense, ownerDraw: candidate.ownerDraw }), candidate)
  }
  return { byAccount, byAccountAmounts }
}

function valuesOf(asset: TienAsset, accountId: string | null): AssetValues {
  return {
    name: asset.name,
    accountId: accountId ?? '',
    acquiredOn: asset.acquiredOn,
    cost: asset.cost,
    assetType: null,
    usefulLife: asset.usefulLife,
    businessPercent: asset.businessPercent,
    openingBookValue: asset.cost - asset.openingAccumulated,
  }
}

// 資産の登録の検査と金額の計算に渡す年度。この2つは、勘定科目の一覧を、資産の勘定科目を探すのにだけ使う
type AssetYear = Pick<YearFile, 'year' | 'accounts'>

// 仕訳との組を見る前に決まる、登録しない理由
function reasonBeforeVouchers(asset: TienAsset, accountId: string | null, year: AssetYear, isAccumulatedUsed: boolean): { reason: ImportedAssetSkipReason; details: NotRegistrableDetail[] } | null {
  if (asset.method !== STRAIGHT_LINE) return { reason: asset.rateTable === RATE_TABLE_BEFORE_2007 ? 'acquiredTooEarly' : 'notStraightLine', details: [] }
  if (asset.acquiredOn < FIRST_ACQUIRED_ON || asset.rateTable === RATE_TABLE_BEFORE_2007) return { reason: 'acquiredTooEarly', details: [] }
  if (!Number.isInteger(asset.usefulLife) || !isInRange(asset.usefulLife, USEFUL_LIFE)) return { reason: 'usefulLifeOutOfRange', details: [] }
  if (asset.decreases.length > 0) return { reason: 'hasDecrease', details: [] }
  if (isAccumulatedUsed) return { reason: 'accumulatedDepreciation', details: [] }
  const details: NotRegistrableDetail[] = []
  if (accountId === null) details.push('unresolvedAccount')
  if (asset.disposedOn !== null) details.push('disposed')
  if (!Number.isInteger(asset.businessPercent)) details.push('fractionalBusinessPercent')
  if (asset.increaseDepreciation !== 0 || asset.extraDepreciation !== 0 || asset.specialDepreciation !== 0) details.push('additionalDepreciation')
  details.push(...assetValuesRejections(valuesOf(asset, accountId), year))
  return details.length > 0 ? { reason: 'notRegistrable', details } : null
}

export function splitImportedAssets(book: Pick<TienBook, 'assets' | 'accounts'>, journal: ImportedJournal, year: YearFile, resolution: ImportResolution): ImportedAssetSplit {
  const roles = { depreciation: findRoleAccount(year, 'depreciation').id, ownerDraw: findRoleAccount(year, 'ownerDraw').id }
  const isAccumulatedUsed = usesAccumulatedDepreciation(journal, year, resolution)
  // 年度の勘定科目の数は、呼ぶ側が渡す年度で決まる（.tien から作った勘定科目も入る）。資産ごと・伝票ごとに全部を走査しないよう、ID から引けるようにする。
  // 同じ ID の勘定科目が2つあれば、先のもの
  const yearAccountById = new Map<string, YearAccount>()
  for (const account of year.accounts) {
    if (!yearAccountById.has(account.id)) yearAccountById.set(account.id, account)
  }
  const candidates = indexCandidates(journal.vouchers.map((voucher) => candidateOf(voucher, yearAccountById, resolution, roles)).filter((candidate): candidate is Candidate => candidate !== null))
  // 同じコードの勘定科目が2つあれば、先のもの
  const tienAccountByCode = new Map<number, TienAccount>()
  for (const account of book.accounts) {
    if (!tienAccountByCode.has(account.code)) tienAccountByCode.set(account.code, account)
  }

  // 資産ごとの当て先の勘定科目と、仕訳との組を見る前の判定（登録しない理由か、アプリの計算の金額）
  const assessed = book.assets.map((asset): Assessed => {
    const tienAccount = tienAccountByCode.get(asset.accountCode)
    const accountId = tienAccount === undefined ? null : accountIdOf(resolution, tienAccount.name)
    const values = valuesOf(asset, accountId)
    const assetAccount = yearAccountById.get(values.accountId)
    const assetYear: AssetYear = { year: year.year, accounts: assetAccount === undefined ? [] : [assetAccount] }
    const skip = reasonBeforeVouchers(asset, accountId, assetYear, isAccumulatedUsed)
    if (skip !== null) return { asset, accountId, values, outcome: { type: 'skip', ...skip } }
    const amounts = assetAmounts(values, assetYear)
    if (amounts === null || accountId === null) throw new Error(`資産「${asset.name}」が、登録の検査を通ったのに、償却費か勘定科目が決まらない`)
    return { asset, accountId, values, outcome: { type: 'eligible', accountId, amounts } }
  })
  // 当て先の勘定科目ごとの資産の数と、勘定科目と3つの金額ごとの登録できる資産の数
  const assetCountByAccount = new Map<string, number>()
  const eligibleCountByAccountAmounts = new Map<string, number>()
  for (const item of assessed) {
    if (item.accountId !== null) countUp(assetCountByAccount, item.accountId)
    if (item.outcome.type === 'eligible') countUp(eligibleCountByAccountAmounts, accountAmountsKey(item.outcome.accountId, item.outcome.amounts))
  }

  // 償却費が0円でない資産の、仕訳との組（決められなければ、登録しない理由）
  const pairs = new Map<Assessed, { paired: Candidate } | { reason: ImportedAssetSkipReason }>()
  const pairedCountByAccount = new Map<string, number>()
  for (const item of assessed) {
    if (item.outcome.type === 'skip' || item.outcome.amounts.depreciation === 0) continue
    const { accountId, amounts } = item.outcome
    const inAccount = candidates.byAccount.get(accountId) ?? []
    // 3つの金額がアプリの計算と合う候補
    const matched = candidates.byAccountAmounts.get(accountAmountsKey(accountId, amounts)) ?? []
    const isReplaceable = matched.length === 1 && !matched[0].hasSubAccount
    // 金額の合う候補が1つだけで、同じ勘定科目の、ほかの登録できる資産の計算と合わないときだけ組にする
    if (isReplaceable && eligibleCountByAccountAmounts.get(accountAmountsKey(accountId, amounts)) === 1) {
      pairs.set(item, { paired: matched[0] })
      countUp(pairedCountByAccount, accountId)
    } else {
      pairs.set(item, { reason: assetCountByAccount.get(accountId) === 1 && inAccount.length === 1 ? 'amountMismatch' : 'noUniqueVoucher' })
    }
  }

  const registered: RegisteredImportedAsset[] = []
  const notRegistered: NotRegisteredImportedAsset[] = []
  for (const item of assessed) {
    if (item.outcome.type === 'skip') {
      notRegistered.push({ source: item.asset, reason: item.outcome.reason, details: item.outcome.details })
      continue
    }
    const pair = pairs.get(item)
    if (pair === undefined) {
      // 償却費が0円の資産は、アプリも伝票を作らない。同じ勘定科目に、ほかの資産と組にならなかった候補が無いときだけ登録する（伝票なし）
      const { accountId } = item.outcome
      const candidateCount = candidates.byAccount.get(accountId)?.length ?? 0
      if (candidateCount > (pairedCountByAccount.get(accountId) ?? 0)) {
        notRegistered.push({ source: item.asset, reason: assetCountByAccount.get(accountId) === 1 && candidateCount === 1 ? 'amountMismatch' : 'noUniqueVoucher', details: [] })
      } else {
        registered.push({ source: item.asset, values: item.values, sourceVoucherLine: null })
      }
    } else if ('reason' in pair) {
      notRegistered.push({ source: item.asset, reason: pair.reason, details: [] })
    } else {
      registered.push({ source: item.asset, values: item.values, sourceVoucherLine: pair.paired.voucher.sourceLine })
    }
  }

  const removed = new Set(registered.flatMap((item) => (item.sourceVoucherLine === null ? [] : [item.sourceVoucherLine])))
  return {
    registered,
    notRegistered,
    journal: { ...journal, vouchers: journal.vouchers.filter((voucher) => !removed.has(voucher.sourceLine)) },
    isAllMatched: notRegistered.length === 0,
  }
}
