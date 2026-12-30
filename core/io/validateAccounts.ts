// 科目と補助科目の検査（保存形式.md 3.1・4.2、勘定科目の初期データ.md 7章）。
import { CATEGORIES, FORM_LINES, MAX_ACCOUNT_NAME_LENGTH, ROLE_KEYS, TOTALS } from '../model'
import type { Side, Statement } from '../model'
import { createAccountIndex } from './accountIndex'
import type { AccountIndex } from './accountIndex'
import type { FieldReader } from './checks'

const CATEGORY_KEYS = CATEGORIES.map((category) => category.key)
const TOTAL_KEYS = TOTALS.map((total) => total.key)
const STATEMENT_BY_TOTAL: ReadonlyMap<string, Statement> = new Map(TOTALS.map((total) => [total.key, total.statement]))
const SIDES = ['debit', 'credit'] as const satisfies readonly Side[]

// 名前の決まり。usedNames は、名前が重なってはいけない範囲（科目はファイル全体、補助科目は同じ科目の中）。
function checkName(reader: FieldReader, usedNames: Set<string>): string | undefined {
  const name = reader.string('name')
  if (name === undefined) return undefined
  // 絵文字なども1文字と数える
  if ([...name].length > MAX_ACCOUNT_NAME_LENGTH) reader.addIssue('nameTooLong', 'name', `名前が${MAX_ACCOUNT_NAME_LENGTH}文字を超えています`)
  // 長さと重なりは別々の決まりなので、長すぎる名前でも重なりを調べる
  if (usedNames.has(name)) reader.addIssue('duplicateName', 'name', `名前「${name}」が重なっています`)
  usedNames.add(name)
  return name
}

// 開始残高（4.2）。損益の科目は 0。貸借対照表の科目だけが残高を持つ。
// isIncomeStatement は、集計先が壊れていて分からないときは false（0 かどうかは調べない）。
function checkOpening(reader: FieldReader, isIncomeStatement: boolean): void {
  const opening = reader.integer('opening')
  if (isIncomeStatement && opening !== undefined && opening !== 0) {
    reader.addIssue('nonZeroOpening', 'opening', '損益の科目の開始残高は0です')
  }
}

// 確定申告の欄（3.1、勘定科目の初期データ.md 8章）。貸借対照表の科目は null、損益の科目は欄のキーのどれか。
// 集計先が壊れていて分からないときは、キーか null かだけを調べる。
function checkFormLine(reader: FieldReader, statement: Statement | undefined): void {
  if (statement === 'balanceSheet') reader.nullValue('formLine', '貸借対照表の科目は確定申告の欄を持ちません')
  else if (statement === 'incomeStatement') reader.oneOf('formLine', FORM_LINES)
  else reader.oneOfOrNull('formLine', FORM_LINES)
}

function checkId(reader: FieldReader, usedIds: Set<string>): string | undefined {
  const id = reader.string('id')
  if (id === undefined) return undefined
  if (usedIds.has(id)) reader.addIssue('duplicateId', 'id', `ID（${id}）が重なっています`)
  usedIds.add(id)
  return id
}

// 科目の一覧を調べ、つながりの検査に使う索引を返す。
// 一覧が壊れていて ID と名前を全部は読めないときは undefined を返す。そのときは、
// 一覧に無いと誤って言わないよう、つながりは調べない。
// hasOpening は年度のファイル（4.2）のとき true。科目と補助科目に開始残高がある。
export function validateAccounts(root: FieldReader, hasOpening: boolean): AccountIndex | undefined {
  const accountIds = new Set<string>()
  // 補助科目の ID はファイル全体で重ならない（カードが補助科目の ID だけで指すため）
  const subAccountIds = new Set<string>()
  const accountNames = new Set<string>()
  const named: { id: string; name: string; role: string | null; subAccounts: { id: string; name: string }[] }[] = []
  let isComplete = true

  const accounts = root.objectArray('accounts')
  if (accounts === undefined) return undefined
  for (const account of accounts) {
    if (account === undefined) {
      isComplete = false
      continue
    }
    const id = checkId(account, accountIds)
    const name = checkName(account, accountNames)
    account.string('kana')
    account.oneOf('category', CATEGORY_KEYS)
    account.oneOf('side', SIDES)
    const total = account.oneOf('total', TOTAL_KEYS)
    const role = account.oneOfOrNull('role', ROLE_KEYS)
    const statement = total === undefined ? undefined : STATEMENT_BY_TOTAL.get(total)
    checkFormLine(account, statement)
    account.boolean('visible')
    const isIncomeStatement = statement === 'incomeStatement'
    if (hasOpening) checkOpening(account, isIncomeStatement)

    const subAccountNames = new Set<string>()
    const namedSubAccounts: { id: string; name: string }[] = []
    const subAccounts = account.objectArray('subAccounts')
    if (subAccounts === undefined) isComplete = false
    for (const sub of subAccounts ?? []) {
      if (sub === undefined) {
        isComplete = false
        continue
      }
      const subId = checkId(sub, subAccountIds)
      const subName = checkName(sub, subAccountNames)
      sub.string('kana')
      sub.boolean('visible')
      if (hasOpening) checkOpening(sub, isIncomeStatement)
      if (subId !== undefined && subName !== undefined) {
        namedSubAccounts.push({ id: subId, name: subName })
      } else {
        isComplete = false
      }
    }

    // role が壊れているときは、未払金の科目かどうかが分からないので、索引を作らない。
    if (id !== undefined && name !== undefined && role !== undefined) {
      named.push({ id, name, role, subAccounts: namedSubAccounts })
    } else {
      isComplete = false
    }
  }

  return isComplete ? createAccountIndex(named) : undefined
}
