// 古い版のファイルを、現在の版（SAVE_FORMAT_VERSION）へ直す入口（保存形式.md 2章「版の扱い」）。
// 直す関数は、渡されたオブジェクトを書き換えずに新しいオブジェクトを返す（直す前の内容をバックアップに残すため）。
// キーは足すか値を変えるだけにして、アプリが知らないキーはそのまま残す（2章）。
// 形が壊れている所（配列でない、オブジェクトでない）は直さずに飛ばす。そのあとの検査で失敗として出る。
// 直すと消えてしまう元の版の値の決まりだけは、直す前にここで調べて、失敗として返す。
import { SAVE_FORMAT_VERSION, TOTALS, createInitialAccounts, defaultFormLine } from '../model'
import type { CategoryKey, FormLineKey, Statement } from '../model'
import { FieldReader, isJsonObject, itemPath } from './checks'
import type { JsonObject } from './checks'
import type { FileIssue, IoResult } from './issue'
import { VOUCHER_NO } from './ranges'

// 版 n のファイルを、版 n + 1 の形へ直す関数。version の書き換えも、この関数がする。
// 元の版の値が決まりを破っていて直せないときは、失敗を返す。
type Migration = (file: JsonObject) => IoResult<JsonObject>

const STATEMENT_BY_TOTAL: ReadonlyMap<unknown, Statement> = new Map(TOTALS.map((total) => [total.key, total.statement]))

// 雑収入の ID。新しい帳簿の雑収入と、営業外収益に追加した科目は「その他の収入」だが、版1の帳簿では、どちらも版1のころの欄（売上（収入）金額）にする。
// 前からある帳簿の科目の欄は、自動では変えないため（Issue 旧#64、保存形式.md 2章）。
const MISC_INCOME_ID = 'k_099'

// 初めから入っている科目の ID と確定申告の欄（勘定科目の初期データ.md 8章の表）。名前は変えられるので ID で引く。
const INITIAL_FORM_LINES: ReadonlyMap<string, FormLineKey | null> = new Map(
  createInitialAccounts().map((account) => [account.id, account.id === MISC_INCOME_ID ? 'sales' : account.formLine]),
)

// 配列の要素のうち、オブジェクトだけを edit で直す。配列でなければ、そのまま返す。
function mapObjects(value: unknown, edit: (item: JsonObject) => JsonObject): unknown {
  if (!Array.isArray(value)) return value
  return value.map((item) => (isJsonObject(item) ? edit(item) : item))
}

// 版1の科目の確定申告の欄（2章「版1のファイルを版2に直すとき」）。貸借対照表の科目は null。
// 初めから入っている科目は8章の表の値、追加した科目は区分ごとの初めの値。
function version1FormLine(account: JsonObject): FormLineKey | null {
  if (STATEMENT_BY_TOTAL.get(account.total) !== 'incomeStatement') return null
  const initial = typeof account.id === 'string' ? INITIAL_FORM_LINES.get(account.id) : undefined
  if (initial !== undefined) return initial
  if (account.category === 'nonOpIncome') return 'sales'
  return typeof account.category === 'string' ? defaultFormLine(account.category as CategoryKey) : null
}

function withFormLine(account: JsonObject): JsonObject {
  return { ...account, formLine: version1FormLine(account) }
}

function migrateOfficeToVersion2(file: JsonObject): IoResult<JsonObject> {
  return { ok: true, value: { ...file, version: 2, accounts: mapObjects(file.accounts, withFormLine), procedures: [] } }
}

// 版1のファイルにある伝票番号の最大。入力途中の伝票の番号も含める（元の番号を、ほかの伝票に使わないため）。
function maxVoucherNo(vouchers: unknown): number {
  if (!Array.isArray(vouchers)) return 0
  return vouchers.reduce<number>((max, voucher) => {
    const no = isJsonObject(voucher) ? voucher.no : undefined
    return typeof no === 'number' && no > max ? no : max
  }, 0)
}

// 版1の入力途中の伝票の番号を調べる（4.3: 版1の伝票番号は整数で1から、ほかの伝票と重ならない）。
// 直すと番号が null になり、そのあとの検査では元の値が正しかったかが分からないので、直す前に調べる。
function checkVersion1DraftNos(vouchers: unknown): FileIssue[] {
  const issues: FileIssue[] = []
  if (!Array.isArray(vouchers)) return issues
  const counts = new Map<number, number>()
  for (const voucher of vouchers) {
    const no = isJsonObject(voucher) ? voucher.no : undefined
    if (typeof no === 'number' && Number.isInteger(no)) counts.set(no, (counts.get(no) ?? 0) + 1)
  }
  vouchers.forEach((voucher, index) => {
    if (!isJsonObject(voucher) || voucher.draft !== true) return
    const reader = new FieldReader(issues, voucher, itemPath('vouchers', index))
    const no = reader.integer('no', VOUCHER_NO)
    if (no !== undefined && counts.get(no) !== 1) reader.addIssue('duplicateNo', 'no', `伝票番号 ${no} が重なっています`)
  })
  return issues
}

// 確定した伝票は、作った日時を記帳日にする。入力途中の伝票は、番号も記帳日も null。
function migrateVoucherToVersion2(voucher: JsonObject): JsonObject {
  const isDraft = voucher.draft === true
  return {
    ...voucher,
    ...(isDraft ? { no: null } : {}),
    enteredAt: isDraft ? null : voucher.createdAt,
    businessPercent: null,
  }
}

function migrateYearToVersion2(file: JsonObject): IoResult<JsonObject> {
  const issues = checkVersion1DraftNos(file.vouchers)
  if (issues.length > 0) return { ok: false, issues }
  return {
    ok: true,
    value: {
      ...file,
      version: 2,
      lastVoucherNo: maxVoucherNo(file.vouchers),
      history: [],
      accounts: mapObjects(file.accounts, withFormLine),
      vouchers: mapObjects(file.vouchers, migrateVoucherToVersion2),
      cardUses: mapObjects(file.cardUses, (cardUse) => ({ ...cardUse, businessPercent: null })),
      assets: mapObjects(file.assets, (asset) => ({ ...asset, assetType: null })),
    },
  }
}

// 版を足すときは、SAVE_FORMAT_VERSION を上げ、ここに「元の版: 1つ上の版へ直す関数」を1行足す。
export const OFFICE_MIGRATIONS: Readonly<Record<number, Migration>> = {
  1: migrateOfficeToVersion2,
}
export const YEAR_MIGRATIONS: Readonly<Record<number, Migration>> = {
  1: migrateYearToVersion2,
}

// version から現在の版まで、1つずつ順に直す。version は1以上・現在の版以下を確かめてから渡す。
// 途中の版で失敗したら、そこで止めて失敗を返す。
export function migrateToCurrent(file: JsonObject, version: number, migrations: Readonly<Record<number, Migration>>): IoResult<JsonObject> {
  let current = file
  for (let from = version; from < SAVE_FORMAT_VERSION; from++) {
    const migration = migrations[from]
    // 版を上げたのに直す関数を足し忘れたときだけ起きる（プログラムの誤り）
    if (migration === undefined) throw new Error(`版 ${from} を直す関数がない`)
    const result = migration(current)
    if (!result.ok) return result
    current = result.value
  }
  return { ok: true, value: current }
}
