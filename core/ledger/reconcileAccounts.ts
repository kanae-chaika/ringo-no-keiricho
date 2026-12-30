// 未確定の年度を開くときに、年度のファイルの勘定科目・補助科目を office.json に合わせる計算（保存形式.md 4.2）。
// 勘定科目の変更は2つのファイルに順に保存するので、間で止まると片方だけが新しくなる。どちらが新しいかは分からないので、
// 名前などは office.json の値にし、片方にしか無いものはどちらも残して、無い側へ同じ ID で足す。
// 渡された値は書き換えない。変わらない勘定科目・補助科目は、渡されたものをそのまま使う（食い違いの有無を、同じものかどうかで見分けるため）。
import { validateOfficeFile, validateYearFile } from '../io/validate'
import type { Account, OfficeFile, SubAccount, YearAccount, YearFile, YearSubAccount } from '../model'
import { insertIntoCategory } from './accountOrder'

export type ReconciledFiles = { office: OfficeFile; year: YearFile }

function isSameList<T>(before: readonly T[], after: readonly T[]): boolean {
  return before.length === after.length && before.every((item, index) => item === after[index])
}

function hasSameLabel(a: SubAccount, b: SubAccount): boolean {
  return a.name === b.name && a.kana === b.kana && a.visible === b.visible
}

function officeSubAccount(sub: YearSubAccount): SubAccount {
  const { opening: _opening, ...rest } = sub
  return rest
}

function officeAccount(account: YearAccount): Account {
  const { opening: _opening, ...rest } = account
  return { ...rest, subAccounts: account.subAccounts.map(officeSubAccount) }
}

// office.json の一覧に、年度のファイルにしか無いものを足す。補助科目は末尾、勘定科目は区分の最後に入れる。
export function addMissingToOffice(office: readonly Account[], year: readonly YearAccount[]): Account[] {
  const yearById = new Map(year.map((account) => [account.id, account]))
  const withSubAccounts = office.map((account) => {
    const subIds = new Set(account.subAccounts.map((sub) => sub.id))
    const missing = (yearById.get(account.id)?.subAccounts ?? []).filter((sub) => !subIds.has(sub.id))
    return missing.length === 0 ? account : { ...account, subAccounts: [...account.subAccounts, ...missing.map(officeSubAccount)] }
  })
  const officeIds = new Set(office.map((account) => account.id))
  return year
    .filter((account) => !officeIds.has(account.id))
    .reduce((accounts, account) => insertIntoCategory(accounts, officeAccount(account)), withSubAccounts)
}

function yearSubAccount(sub: SubAccount, existing: YearSubAccount | undefined): YearSubAccount {
  if (existing === undefined) return { ...sub, opening: 0 }
  return hasSameLabel(existing, sub) ? existing : { ...existing, name: sub.name, kana: sub.kana, visible: sub.visible }
}

function yearAccount(account: Account, existing: YearAccount | undefined): YearAccount {
  const existingSubs = new Map(existing?.subAccounts.map((sub) => [sub.id, sub]))
  const subAccounts = account.subAccounts.map((sub) => yearSubAccount(sub, existingSubs.get(sub.id)))
  if (existing === undefined) return { ...account, opening: 0, subAccounts }
  if (hasSameLabel(existing, account) && existing.formLine === account.formLine && isSameList(existing.subAccounts, subAccounts)) return existing
  return { ...existing, name: account.name, kana: account.kana, visible: account.visible, formLine: account.formLine, subAccounts }
}

// 合わせた2つのファイル。読んだ内容のまま開くとき（確定済みの年度、食い違いが無い、合わせると検査を通らない）は null。
// 名前の変更の履歴は、ここでは作らない（commitYearChange が作る）。
export function reconcileAccounts(office: OfficeFile, year: YearFile): ReconciledFiles | null {
  if (year.status === 'closed') return null
  const officeAccounts = addMissingToOffice(office.accounts, year.accounts)
  const yearById = new Map(year.accounts.map((account) => [account.id, account]))
  // 年度のファイルにしか無いものは officeAccounts に足してあるので、この一覧に全部入る
  const yearAccounts = officeAccounts.map((account) => yearAccount(account, yearById.get(account.id)))
  if (isSameList(office.accounts, officeAccounts) && isSameList(year.accounts, yearAccounts)) return null

  const reconciled: ReconciledFiles = { office: { ...office, accounts: officeAccounts }, year: { ...year, accounts: yearAccounts } }
  // 別の ID で同じ名前が重なるなど。名前を作ったり片方を消したりせず、帳簿は必ず開けるようにする
  const issues = [...validateOfficeFile(reconciled.office), ...validateYearFile(reconciled.year)]
  return issues.length === 0 ? reconciled : null
}
