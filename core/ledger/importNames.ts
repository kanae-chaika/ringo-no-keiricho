// 取り込む勘定科目・補助科目の名前と、帳簿の勘定科目の突き合わせ（要件定義.md 7章）。
// core は、事実（同じ名前があるか、表の当て先、作れる区分）と、初めに選んでおく当て先の案を返すだけ。帳簿には入れない。
import { CATEGORIES } from '../model'
import type { CategoryKey, ImportedJournal, YearFile } from '../model'
import type { TienAccount, TienBook } from '../io/ringoTien'

// 取り込む名前の当て先。取り込む勘定科目の名前 → 帳簿の勘定科目の ID と、取り込む補助科目の名前 → 帳簿の補助科目の ID。
// 当て先の決まっていない名前は入れない
export type ImportResolution = {
  accounts: ReadonlyMap<string, { accountId: string; subAccounts: ReadonlyMap<string, string> }>
}

// 名前が違っても同じ意味のものの、初めから選んでおく当て先（7章の表）。取り込む名前 → 帳簿の勘定科目の名前
export const IMPORT_NAME_ALIASES: Readonly<Record<string, string>> = {
  外注工賃: '外注費',
  給料賃金: '給料手当',
  賞与: '賞与手当',
  荷造運賃: '荷造包装費',
  損害保険料: '保険料',
  利子割引料: '支払利息',
  貸倒金: '貸倒損失',
  '貸倒金（損失）': '貸倒損失',
  仕入高: '商品仕入高',
  '売上値引・返品': '売上値引',
  '仕入値引・返品': '仕入値引',
  附属設備: '付属設備',
  前払金: '前渡金',
  未収金: '未収入金',
  貸付金: '短期貸付金',
  差入保証金: '保証金',
  借入金: '短期借入金',
}

export type ImportedSubAccountMatch = {
  name: string
  // 当て先の勘定科目（同じ名前の勘定科目か、表の当て先）にある、同じ名前の補助科目。無ければ null
  subAccountId: string | null
  usageCount: number
}

export type ImportedNameMatch = {
  name: string
  // 同じ名前の勘定科目。無ければ null
  accountId: string | null
  // 同じ名前が無く、表にある名前の当て先。それ以外は null
  aliasAccountId: string | null
  // 伝票の行の借方・貸方で使う回数（開始残高は数えない）
  usageCount: number
  subAccounts: ImportedSubAccountMatch[]
}

type YearAccounts = Pick<YearFile, 'accounts'>

function accountIdByName(year: YearAccounts, name: string): string | null {
  return year.accounts.find((account) => account.name === name)?.id ?? null
}

// 表にある名前の当て先。帳簿に表の当て先の名前が無ければ null
function aliasAccountIdOf(year: YearAccounts, name: string): string | null {
  const target = Object.hasOwn(IMPORT_NAME_ALIASES, name) ? IMPORT_NAME_ALIASES[name] : undefined
  return target === undefined ? null : accountIdByName(year, target)
}

// 取り込む勘定科目の名前ごとに、帳簿との突き合わせの結果を返す（初めて出た順。伝票の行のあとに、開始残高にだけ出る名前）
export function matchImportedNames(journal: ImportedJournal, year: YearAccounts): ImportedNameMatch[] {
  const matches = new Map<string, ImportedNameMatch>()
  const add = (accountName: string, subAccountName: string | null, count: number): void => {
    let match = matches.get(accountName)
    if (match === undefined) {
      const accountId = accountIdByName(year, accountName)
      match = { name: accountName, accountId, aliasAccountId: accountId === null ? aliasAccountIdOf(year, accountName) : null, usageCount: 0, subAccounts: [] }
      matches.set(accountName, match)
    }
    match.usageCount += count
    if (subAccountName === null) return
    let sub = match.subAccounts.find((item) => item.name === subAccountName)
    if (sub === undefined) {
      const targetId = match.accountId ?? match.aliasAccountId
      const target = year.accounts.find((account) => account.id === targetId)
      sub = { name: subAccountName, subAccountId: target?.subAccounts.find((candidate) => candidate.name === subAccountName)?.id ?? null, usageCount: 0 }
      match.subAccounts.push(sub)
    }
    sub.usageCount += count
  }
  for (const voucher of journal.vouchers) {
    for (const line of voucher.lines) {
      for (const side of [line.debit, line.credit]) {
        if (side !== null) add(side.accountName, side.subAccountName, 1)
      }
    }
  }
  for (const opening of journal.openings ?? []) add(opening.accountName, opening.subAccountName, 0)
  return [...matches.values()]
}

// .tien の区分の名前の区切り（「資産の部/流動資産」）と、アプリの区分の名前の区切り
const TIEN_CATEGORY_SEPARATOR = '/'
const CATEGORY_SEPARATOR = '／'

// .tien の「流動資産」は、出納帳を持てる勘定科目なら現預金、ほかはその他の流動資産に分ける
const TIEN_CURRENT_ASSETS = '資産の部/流動資産'

export type TienCategoryProposal =
  | { ok: true; category: CategoryKey }
  // noCategory: 同じ区分が新しいアプリに無い。sideMismatch: 貸借が区分と違う。cannotAdd: 勘定科目を足せない区分（純資産の部・その他）
  | { ok: false; reason: 'noCategory' | 'sideMismatch' | 'cannotAdd' }

// .tien で使う人が足した勘定科目を、.tien と同じ区分に作れるか
export function proposeTienAccountCategory(account: TienAccount): TienCategoryProposal {
  const key: CategoryKey | undefined =
    account.categoryName === TIEN_CURRENT_ASSETS
      ? account.hasCashbook
        ? 'cash'
        : 'otherCurrent'
      : CATEGORIES.find((category) => category.name === account.categoryName.split(TIEN_CATEGORY_SEPARATOR).join(CATEGORY_SEPARATOR))?.key
  const category = CATEGORIES.find((item) => item.key === key)
  if (category === undefined) return { ok: false, reason: 'noCategory' }
  if (!category.canAddAccount) return { ok: false, reason: 'cannotAdd' }
  if ((account.isDebit ? 'debit' : 'credit') !== category.side) return { ok: false, reason: 'sideMismatch' }
  return { ok: true, category: category.key }
}

function usedAccountNames(journal: ImportedJournal): Set<string> {
  const names = new Set<string>()
  for (const voucher of journal.vouchers) {
    for (const line of voucher.lines) {
      if (line.debit !== null) names.add(line.debit.accountName)
      if (line.credit !== null) names.add(line.credit.accountName)
    }
  }
  return names
}

function hasOpening(account: TienAccount): boolean {
  return account.openings.some((opening) => opening.amount !== 0) || account.subAccounts.some((sub) => sub.openings.some((opening) => opening.amount !== 0))
}

// .tien から自動で作る候補の勘定科目（.tien の並びの順）。帳簿に同じ名前も表の当て先も無い名前で、
// 「使用する」のもの・仕訳のあるもの・開始残高のあるもの。名前の無い枠は返さない。作れるかどうかは proposeTienAccountCategory で調べる
export function tienAccountsToCreate(book: TienBook, year: YearAccounts): TienAccount[] {
  const used = usedAccountNames(book.journal)
  const seen = new Set<string>()
  return book.accounts.filter((account) => {
    if (account.name === '' || seen.has(account.name)) return false
    if (accountIdByName(year, account.name) !== null || aliasAccountIdOf(year, account.name) !== null) return false
    if (!account.isActive && !used.has(account.name) && !hasOpening(account)) return false
    seen.add(account.name)
    return true
  })
}

// 初めに選んでおく当て先（Issue 旧#59 の Q4）。使う人が変えられる
export type InitialAccountChoice = { type: 'existing'; accountId: string } | { type: 'create'; category: CategoryKey } | { type: 'undecided' }

// 次の順に決める: 同じ名前の勘定科目 → 表の当て先 → .tien の勘定科目で作れるなら、その区分に新しく作る → 決まっていない。
// tienAccount は、.tien のその名前の勘定科目（書き出しテキストでは null）
export function initialAccountChoice(match: ImportedNameMatch, tienAccount: TienAccount | null): InitialAccountChoice {
  if (match.accountId !== null) return { type: 'existing', accountId: match.accountId }
  if (match.aliasAccountId !== null) return { type: 'existing', accountId: match.aliasAccountId }
  if (tienAccount !== null && tienAccount.name !== '') {
    const proposal = proposeTienAccountCategory(tienAccount)
    if (proposal.ok) return { type: 'create', category: proposal.category }
  }
  return { type: 'undecided' }
}

// 「帳簿に無い勘定科目」の表の1行（Issue 旧#59 の Q4）
export type ImportNameRow = {
  // 取り込む名前
  name: string
  // .tien のその名前の勘定科目（書き出しテキストと、.tien に無い名前では null）
  tienAccount: TienAccount | null
  // 初めに選んでおく当て先
  initial: InitialAccountChoice
}

// 「帳簿に無い勘定科目」の表の行。帳簿に同じ名前の勘定科目が無い名前を、次の順に返す:
//   仕訳・開始残高で使う名前（初めて出た順）→ .tien で作る候補の勘定科目のうち、まだ出ていないもの（.tien の並びの順）
// book は、.tien を読んだ結果（書き出しテキストでは null）
export function importNameRows(journal: ImportedJournal, book: TienBook | null, year: YearAccounts): ImportNameRow[] {
  const tienByName = new Map<string, TienAccount>()
  for (const account of book?.accounts ?? []) {
    if (account.name !== '' && !tienByName.has(account.name)) tienByName.set(account.name, account)
  }
  const rows: ImportNameRow[] = []
  const seen = new Set<string>()
  for (const match of matchImportedNames(journal, year)) {
    if (match.accountId !== null) continue
    const tienAccount = tienByName.get(match.name) ?? null
    rows.push({ name: match.name, tienAccount, initial: initialAccountChoice(match, tienAccount) })
    seen.add(match.name)
  }
  for (const tienAccount of book === null ? [] : tienAccountsToCreate(book, year)) {
    if (seen.has(tienAccount.name)) continue
    const match: ImportedNameMatch = { name: tienAccount.name, accountId: null, aliasAccountId: null, usageCount: 0, subAccounts: [] }
    rows.push({ name: tienAccount.name, tienAccount, initial: initialAccountChoice(match, tienAccount) })
    seen.add(tienAccount.name)
  }
  return rows
}
