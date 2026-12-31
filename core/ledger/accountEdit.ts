// 勘定科目・補助科目を足す・変える・消すときの決まりと、変えたあとの一覧（勘定科目の初期データ.md 5章・7章・8章、保存形式.md 3.1・4.2）。
// 勘定科目は office.json と年度のファイルの両方にあるので、両方の一覧を受け取り、同じ変更を入れた両方の一覧を返す。
// 決まりに合わない変更は、一覧を作らずに理由を返す。渡された値は書き換えない。
import { isKanaInput, leadingFormulaSymbol } from '../input'
import { OPENING_AMOUNT, isInRange } from '../io/ranges'
import { CATEGORIES, MAX_ACCOUNT_NAME_LENGTH, isInitialAccount, statementOfTotal } from '../model'
import type { Account, CategoryKey, FormLineKey, RoleKey, SubAccount, YearAccount, YearSubAccount } from '../model'
import { insertIntoCategory, moveAccount } from './accountOrder'
import type { AccountMove } from './accountOrder'
import type { AccountUsage } from './accountUsage'

export type AccountOperation =
  // formLine は、損益の区分ではキー、貸借対照表の区分では null
  | { type: 'addAccount'; category: CategoryKey; name: string; kana: string; opening: number; formLine: FormLineKey | null }
  | { type: 'addSubAccount'; accountId: string; name: string; kana: string; opening: number }
  | ({ type: 'move' } & AccountMove)
  // id は、勘定科目の ID か補助科目の ID
  | { type: 'rename'; id: string; name: string }
  | { type: 'setKana'; id: string; kana: string }
  | { type: 'setVisible'; id: string; isVisible: boolean }
  | { type: 'setFormLine'; accountId: string; formLine: FormLineKey }
  | { type: 'setOpening'; id: string; opening: number }
  | { type: 'delete'; id: string }

export type AccountEditRejection =
  | 'emptyName'
  // 名前の先頭が式の記号（要件定義.md 5.8）
  | 'leadingFormulaSymbol'
  | 'nameTooLong'
  | 'duplicateName'
  | 'invalidKana'
  | 'invalidOpening'
  // 損益の勘定科目は開始残高を持たない
  | 'openingOnIncomeStatement'
  // 確定申告の欄は、損益の勘定科目だけが持つ
  | 'formLineMismatch'
  // 勘定科目を足せない区分（純資産の部・その他）
  | 'categoryNotAddable'
  // 元入金には補助科目を付けられない
  | 'subAccountNotAllowed'
  // 事業主貸・事業主借・元入金は名前を変えられない
  | 'fixedName'
  // 役割のある勘定科目は、削除できない
  | 'hasRole'
  // 開始残高がある勘定科目・補助科目は、「表示」を外せない
  | 'hasOpening'
  // 最初から入っている勘定科目は、削除できない（「表示」を外して隠す）
  | 'isInitial'
  | AccountUsedReason

// 勘定科目・補助科目を指している場所（伝票と、伝票のほかの場所ごと）
export type AccountUsedReason = 'usedInVouchers' | 'usedInBookmarks' | 'usedInCards' | 'usedInAllocations' | 'usedInAssets'

// 削除できない理由
export type AccountDeleteRejection = 'hasRole' | 'isInitial' | AccountUsedReason

export type AccountLists = { office: readonly Account[]; year: readonly YearAccount[] }

// 変えたあとの一覧。変わらなかった側は、渡された一覧をそのまま返す（開始残高は年度のファイルだけにある）。
export type AccountEditResult = ({ ok: true } & AccountLists) | { ok: false; reason: AccountEditRejection }

export type AccountEditContext = {
  usage: AccountUsage
  // 足す勘定科目・補助科目の ID（既にある ID と重ならないもの）を作る
  newId: (kind: 'account' | 'subAccount') => string
  // 足す名前が、データの取り込みで読み取った名前か。真なら、先頭の式の記号では断らない（要件定義.md 4章・5.8）。省くと偽（手で入れる名前）
  isImportedName?: boolean
}

const FIXED_NAME_ROLES: readonly RoleKey[] = ['ownerDraw', 'ownerLoan', 'capital']
const NO_SUB_ACCOUNT_ROLE: RoleKey = 'capital'

type Target = { account: YearAccount; sub: YearSubAccount | null }

function reject(reason: AccountEditRejection): AccountEditResult {
  return { ok: false, reason }
}

// 今の値と同じ値への変更。渡された一覧をそのまま返す（帳簿を置き換えず、取り消しの1回分にも積まないため）
function unchanged(lists: AccountLists): AccountEditResult {
  return { ok: true, office: lists.office, year: lists.year }
}

function findAccount(lists: AccountLists, accountId: string): YearAccount {
  const found = lists.year.find((account) => account.id === accountId)
  if (found === undefined) throw new Error(`勘定科目 ${accountId} が、年度の勘定科目の一覧にない`)
  return found
}

function findTarget(lists: AccountLists, id: string): Target {
  for (const account of lists.year) {
    if (account.id === id) return { account, sub: null }
    const sub = account.subAccounts.find((item) => item.id === id)
    if (sub !== undefined) return { account, sub }
  }
  throw new Error(`勘定科目・補助科目 ${id} が、年度の勘定科目の一覧にない`)
}

function hasOpening(account: YearAccount): boolean {
  return statementOfTotal(account.total) === 'balanceSheet'
}

// 名前が重なってはいけない範囲の、ほかの名前。office.json と年度のファイルの両方から集める
// （2つのファイルは別々に保存するので、片方だけ保存されると名前が食い違う。どちらのファイルにも、同じ名前を2つ作らないため）。
// exceptId は、名前を変える勘定科目・補助科目（足すときは null）。

// 勘定科目の名前は、帳簿全体で重ならない
function otherAccountNames(lists: AccountLists, exceptId: string | null): string[] {
  return [...lists.office, ...lists.year].filter((account) => account.id !== exceptId).map((account) => account.name)
}

// 補助科目の名前は、同じ勘定科目の中で重ならない
function otherSubAccountNames(lists: AccountLists, accountId: string, exceptId: string | null): string[] {
  return [...lists.office, ...lists.year]
    .filter((account) => account.id === accountId)
    .flatMap((account): readonly SubAccount[] => account.subAccounts)
    .filter((sub) => sub.id !== exceptId)
    .map((sub) => sub.name)
}

// 名前の決まり。usedNames は、名前が重なってはいけない範囲（勘定科目は帳簿全体、補助科目は同じ勘定科目の中）の、ほかの名前。
// カードの名前（core/ledger/cardEdit.ts）も、同じ決まりで見る（要件定義.md 5.3）。
// isImportedName は、データの取り込みで読み取った名前か（真なら、先頭の式の記号では断らない。要件定義.md 4章・5.8）。
export function nameRejection(name: string, usedNames: readonly string[], isImportedName = false): 'emptyName' | 'leadingFormulaSymbol' | 'nameTooLong' | 'duplicateName' | null {
  if (name.trim() === '') return 'emptyName'
  // CSV を Excel で開いたときに式として読まれないよう、手で入れる名前の先頭の式の記号を止める。帳簿にある名前は変えない（同じ名前の変更は rename が先に通す）
  if (!isImportedName && leadingFormulaSymbol(name) !== null) return 'leadingFormulaSymbol'
  // 絵文字なども1文字と数える（読み込みの検査 core/io/validateAccounts.ts と同じ）
  if ([...name].length > MAX_ACCOUNT_NAME_LENGTH) return 'nameTooLong'
  if (usedNames.includes(name)) return 'duplicateName'
  return null
}

// これから足す勘定科目・補助科目の名前を、帳簿を変えずに調べる（足す欄を離れたときの検査。足すときの決まりと同じ）。
// parentAccountId は、補助科目を足す先の勘定科目。勘定科目を足すときは null
export function newNameRejection(lists: AccountLists, parentAccountId: string | null, name: string): ReturnType<typeof nameRejection> {
  return nameRejection(name, parentAccountId === null ? otherAccountNames(lists, null) : otherSubAccountNames(lists, parentAccountId, null))
}

function kanaRejection(kana: string): AccountEditRejection | null {
  return isKanaInput(kana) ? null : 'invalidKana'
}

function openingRejection(opening: number, account: Pick<YearAccount, 'total'>): AccountEditRejection | null {
  if (!Number.isInteger(opening) || !isInRange(opening, OPENING_AMOUNT)) return 'invalidOpening'
  if (opening !== 0 && statementOfTotal(account.total) === 'incomeStatement') return 'openingOnIncomeStatement'
  return null
}

function firstRejection(...rejections: (AccountEditRejection | null)[]): AccountEditRejection | null {
  return rejections.find((rejection) => rejection !== null) ?? null
}

// 両方の一覧の、同じ ID の勘定科目を作り直す。
function mapAccount(
  lists: AccountLists,
  accountId: string,
  forOffice: (account: Account) => Account,
  forYear: (account: YearAccount) => YearAccount,
): Extract<AccountEditResult, { ok: true }> {
  return {
    ok: true,
    office: lists.office.map((account) => (account.id === accountId ? forOffice(account) : account)),
    year: lists.year.map((account) => (account.id === accountId ? forYear(account) : account)),
  }
}

// 勘定科目にも補助科目にもあり、office.json と年度のファイルで同じ値を持つ項目を、両方で変える。
function patchTarget(lists: AccountLists, target: Target, patch: Partial<Pick<SubAccount, 'name' | 'kana' | 'visible'>>): Extract<AccountEditResult, { ok: true }> {
  const { sub } = target
  if (sub === null) {
    return mapAccount(
      lists,
      target.account.id,
      (account) => ({ ...account, ...patch }),
      (account) => ({ ...account, ...patch }),
    )
  }
  const patchSubs = <S extends SubAccount>(subs: readonly S[]): S[] => subs.map((item) => (item.id === sub.id ? { ...item, ...patch } : item))
  return mapAccount(
    lists,
    target.account.id,
    (account) => ({ ...account, subAccounts: patchSubs(account.subAccounts) }),
    (account) => ({ ...account, subAccounts: patchSubs(account.subAccounts) }),
  )
}

// 0円でない開始残高が入った勘定科目・補助科目に「表示」を付ける（要件定義.md 5.8）。外れたままだと、その額が帳票の行に出ないまま合計に入る。
// 補助科目に入ったときは、その勘定科目にも付ける。もう付いていれば、渡された一覧をそのまま返す。
function showOpeningTarget(lists: AccountLists, target: Target, opening: number): AccountLists {
  const { account, sub } = target
  if (opening === 0 || (account.visible && (sub === null || sub.visible))) return lists
  const shown = patchTarget(lists, { account, sub: null }, { visible: true })
  return sub === null ? shown : patchTarget(shown, target, { visible: true })
}

function addAccount(lists: AccountLists, operation: Extract<AccountOperation, { type: 'addAccount' }>, context: AccountEditContext): AccountEditResult {
  const category = CATEGORIES.find((item) => item.key === operation.category)
  if (category === undefined) throw new Error(`区分 ${operation.category} が CATEGORIES にない`)
  if (!category.canAddAccount) return reject('categoryNotAddable')
  const isIncomeStatement = statementOfTotal(category.total) === 'incomeStatement'
  const rejection = firstRejection(
    nameRejection(operation.name, otherAccountNames(lists, null), context.isImportedName === true),
    kanaRejection(operation.kana),
    openingRejection(operation.opening, category),
    isIncomeStatement === (operation.formLine === null) ? 'formLineMismatch' : null,
  )
  if (rejection !== null) return reject(rejection)
  // 貸借と集計先は区分のもの。役割は、初めから入っている勘定科目にだけ付く（5章・7章）
  const account: Account = {
    id: context.newId('account'),
    name: operation.name,
    kana: operation.kana,
    category: category.key,
    side: category.side,
    total: category.total,
    role: null,
    formLine: operation.formLine,
    visible: true,
    subAccounts: [],
  }
  return {
    ok: true,
    office: insertIntoCategory(lists.office, account),
    year: insertIntoCategory(lists.year, { ...account, opening: operation.opening, subAccounts: [] }),
  }
}

// 補助科目を付けられる勘定科目か。元入金には付けられない（5章）。
export function canHaveSubAccounts(account: Pick<Account, 'role'>): boolean {
  return account.role !== NO_SUB_ACCOUNT_ROLE
}

function addSubAccount(lists: AccountLists, operation: Extract<AccountOperation, { type: 'addSubAccount' }>, context: AccountEditContext): AccountEditResult {
  const parent = findAccount(lists, operation.accountId)
  if (!canHaveSubAccounts(parent)) return reject('subAccountNotAllowed')
  const rejection = firstRejection(
    nameRejection(operation.name, otherSubAccountNames(lists, parent.id, null), context.isImportedName === true),
    kanaRejection(operation.kana),
    openingRejection(operation.opening, parent),
  )
  if (rejection !== null) return reject(rejection)
  const sub: SubAccount = { id: context.newId('subAccount'), name: operation.name, kana: operation.kana, visible: true }
  // 勘定科目の開始残高は変えない。動くのは補助科目に分けていない分だけ（保存形式.md 4.2）
  return mapAccount(
    showOpeningTarget(lists, { account: parent, sub: null }, operation.opening),
    parent.id,
    (account) => ({ ...account, subAccounts: [...account.subAccounts, sub] }),
    (account) => ({ ...account, subAccounts: [...account.subAccounts, { ...sub, opening: operation.opening }] }),
  )
}

// 名前を変えられる勘定科目か。事業主貸・事業主借・元入金は変えられない（5章）。
export function canRenameAccount(account: Pick<Account, 'role'>): boolean {
  return account.role === null || !FIXED_NAME_ROLES.includes(account.role)
}

function rename(lists: AccountLists, operation: Extract<AccountOperation, { type: 'rename' }>): AccountEditResult {
  const target = findTarget(lists, operation.id)
  const { account, sub } = target
  if (sub === null && !canRenameAccount(account)) return reject('fixedName')
  // 今と同じ名前は、名前の決まりを見る前に通す（帳簿にある名前は、今の決まりに合わなくても、変えずに確定できる）
  if ((sub ?? account).name === operation.name) return unchanged(lists)
  const usedNames = sub === null ? otherAccountNames(lists, account.id) : otherSubAccountNames(lists, account.id, sub.id)
  const rejection = nameRejection(operation.name, usedNames)
  if (rejection !== null) return reject(rejection)
  return patchTarget(lists, target, { name: operation.name })
}

function setKana(lists: AccountLists, operation: Extract<AccountOperation, { type: 'setKana' }>): AccountEditResult {
  const rejection = kanaRejection(operation.kana)
  if (rejection !== null) return reject(rejection)
  const target = findTarget(lists, operation.id)
  if ((target.sub ?? target.account).kana === operation.kana) return unchanged(lists)
  return patchTarget(lists, target, { kana: operation.kana })
}

// 指している場所と、削除できない理由。調べる順に並べる
const USED_REASONS: readonly (readonly [keyof AccountUsage, AccountUsedReason])[] = [
  ['vouchers', 'usedInVouchers'],
  ['bookmarks', 'usedInBookmarks'],
  ['cards', 'usedInCards'],
  ['allocations', 'usedInAllocations'],
  ['assets', 'usedInAssets'],
]

// その場所から指されているか。勘定科目は、補助科目のどれかが指されていても、指されているとする。
function isUsedIn(target: Target, ids: AccountUsage[keyof AccountUsage]): boolean {
  if (target.sub !== null) return ids.subAccounts.has(target.sub.id)
  return ids.accounts.has(target.account.id) || target.account.subAccounts.some((sub) => ids.subAccounts.has(sub.id))
}

// 使っている場所。使っていなければ null
function usedReasonOf(target: Target, usage: AccountUsage): AccountUsedReason | null {
  return USED_REASONS.find(([place]) => isUsedIn(target, usage[place]))?.[1] ?? null
}

// 「表示」を外せない理由
export type AccountHideRejection = AccountUsedReason | 'hasOpening'

// 「表示」を外せない理由（5章・7章）。外せるなら null。
// 使っているもの（仕訳と、帳簿のほかの場所）は外せない。役割のある勘定科目も、使っていなければ外せる。
// 開始残高があるものも外せない（外すと出納帳のタブに出なくなり、その額がどこにも見えないまま残高に入るため）。
export function hideRejection(lists: AccountLists, id: string, usage: AccountUsage): AccountHideRejection | null {
  const target = findTarget(lists, id)
  const usedReason = usedReasonOf(target, usage)
  if (usedReason !== null) return usedReason
  const openings = target.sub === null ? [target.account.opening, ...target.account.subAccounts.map((sub) => sub.opening)] : [target.sub.opening]
  return openings.some((opening) => opening !== 0) ? 'hasOpening' : null
}

function targetDeleteRejection(target: Target, usage: AccountUsage): AccountDeleteRejection | null {
  const usedReason = usedReasonOf(target, usage)
  if (usedReason !== null) return usedReason
  if (target.sub !== null) return null
  if (target.account.role !== null) return 'hasRole'
  return isInitialAccount(target.account.id) ? 'isInitial' : null
}

// 削除できない理由（5章・7章）。削除できるなら null。
// 仕訳で使っているものに加えて、帳簿のほかの場所から指されているものも削除できない（消すと、指している先が無くなるため）。
// 役割のある勘定科目と、最初から入っている勘定科目は、使っていなくても削除できない。使っているときは、使っている場所を理由にする。
export function deleteRejection(lists: AccountLists, id: string, usage: AccountUsage): AccountDeleteRejection | null {
  return targetDeleteRejection(findTarget(lists, id), usage)
}

function setVisible(lists: AccountLists, operation: Extract<AccountOperation, { type: 'setVisible' }>, context: AccountEditContext): AccountEditResult {
  if (!operation.isVisible) {
    const rejection = hideRejection(lists, operation.id, context.usage)
    if (rejection !== null) return reject(rejection)
  }
  return patchTarget(lists, findTarget(lists, operation.id), { visible: operation.isVisible })
}

function setFormLine(lists: AccountLists, operation: Extract<AccountOperation, { type: 'setFormLine' }>): AccountEditResult {
  const account = findAccount(lists, operation.accountId)
  if (hasOpening(account)) return reject('formLineMismatch')
  return mapAccount(
    lists,
    account.id,
    (item) => ({ ...item, formLine: operation.formLine }),
    (item) => ({ ...item, formLine: operation.formLine }),
  )
}

function setOpening(lists: AccountLists, operation: Extract<AccountOperation, { type: 'setOpening' }>): AccountEditResult {
  const { account, sub } = findTarget(lists, operation.id)
  const rejection = openingRejection(operation.opening, account)
  if (rejection !== null) return reject(rejection)
  if ((sub ?? account).opening === operation.opening) return unchanged(lists)
  const shown = showOpeningTarget(lists, { account, sub }, operation.opening)
  const year = shown.year.map((item) => {
    if (item.id !== account.id) return item
    if (sub === null) return { ...item, opening: operation.opening }
    // 補助科目の開始残高を変えても、勘定科目の開始残高は変えない。動くのは補助科目に分けていない分だけ（保存形式.md 4.2）
    return { ...item, subAccounts: item.subAccounts.map((other) => (other.id === sub.id ? { ...other, opening: operation.opening } : other)) }
  })
  return { ok: true, office: shown.office, year }
}

function deleteTarget(lists: AccountLists, operation: Extract<AccountOperation, { type: 'delete' }>, context: AccountEditContext): AccountEditResult {
  const target = findTarget(lists, operation.id)
  const { account, sub } = target
  const rejection = targetDeleteRejection(target, context.usage)
  if (rejection !== null) return reject(rejection)
  if (sub === null) {
    return { ok: true, office: lists.office.filter((item) => item.id !== account.id), year: lists.year.filter((item) => item.id !== account.id) }
  }
  const withoutSub = <S extends SubAccount>(subs: readonly S[]): S[] => subs.filter((item) => item.id !== sub.id)
  // 開始残高のある補助科目を消しても、勘定科目の開始残高は変えない（保存形式.md 4.2）
  return mapAccount(
    lists,
    account.id,
    (item) => ({ ...item, subAccounts: withoutSub(item.subAccounts) }),
    (item) => ({ ...item, subAccounts: withoutSub(item.subAccounts) }),
  )
}

export function editAccounts(lists: AccountLists, operation: AccountOperation, context: AccountEditContext): AccountEditResult {
  switch (operation.type) {
    case 'addAccount':
      return addAccount(lists, operation, context)
    case 'addSubAccount':
      return addSubAccount(lists, operation, context)
    case 'move': {
      const year = moveAccount(lists.year, operation)
      if (year === null || year === lists.year) return unchanged(lists)
      const office = moveAccount(lists.office, operation)
      // 合わせずに開いた帳簿では、事業所に無い科目を年度だけで移動できる。
      return { ok: true, office: office ?? lists.office, year }
    }
    case 'rename':
      return rename(lists, operation)
    case 'setKana':
      return setKana(lists, operation)
    case 'setVisible':
      return setVisible(lists, operation, context)
    case 'setFormLine':
      return setFormLine(lists, operation)
    case 'setOpening':
      return setOpening(lists, operation)
    case 'delete':
      return deleteTarget(lists, operation, context)
  }
}
