// 読み込み（order「2. 読み込み」）。JSON → format → version → 版を直す → 項目の検査 の順に調べる。
import { OFFICE_FILE_FORMAT, SAVE_FORMAT_VERSION, YEAR_FILE_FORMAT } from '../model'
import type { FileFormat, OfficeFile, YearFile } from '../model'
import { toReader } from './checks'
import type { JsonObject } from './checks'
import { checkFormat } from './header'
import type { FileIssue } from './issue'
import { migrateToCurrent, OFFICE_MIGRATIONS, YEAR_MIGRATIONS } from './migrate'
import { validateOfficeFile, validateYearFile } from './validate'

type FileRules = {
  format: FileFormat
  migrations: Parameters<typeof migrateToCurrent>[2]
  validate: (value: unknown) => FileIssue[]
}

// 古い版から直したとき、直す前の版と、直す前の内容（読んだ JSON のまま）。直していなければ null。
// 直す前の内容は、開く側がバックアップに残す（保存形式.md 2章「直す前の内容をバックアップに残す」）。
export type MigratedFrom = { version: number; original: JsonObject }

// 読み込みの結果。成功のときだけ、古い版から直したかを持つ。
export type ParseResult<T> = { ok: true; value: T; migratedFrom: MigratedFrom | null } | { ok: false; issues: FileIssue[] }

function failure<T>(issues: FileIssue[]): ParseResult<T> {
  return { ok: false, issues }
}

// 項目の検査より前の失敗は、1件だけ返してそこで止める（形が分からないまま先を調べない）。
function parseFile(text: string, rules: FileRules): ParseResult<JsonObject> {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return failure([{ kind: 'invalidJson', path: '', message: 'JSON として読めません' }])
  }

  const issues: FileIssue[] = []
  const root = toReader(issues, parsed, '')
  if (root === undefined || !checkFormat(root, rules.format)) return failure(issues)

  const version = root.integer('version', { min: 1 })
  if (version === undefined) return failure(issues)
  if (version > SAVE_FORMAT_VERSION) {
    return failure([{ kind: 'newerVersion', path: 'version', message: `このアプリより新しい版（${version}）のファイルなので、新しいアプリが要ります` }])
  }

  // 元の版の値が決まりを破っていて直せないときは、項目の検査をせずに止める。
  const migrated = migrateToCurrent(root.value, version, rules.migrations)
  if (!migrated.ok) return failure(migrated.issues)
  const validationIssues = rules.validate(migrated.value)
  if (validationIssues.length > 0) return failure(validationIssues)
  const migratedFrom = version < SAVE_FORMAT_VERSION ? { version, original: root.value } : null
  return { ok: true, value: migrated.value, migratedFrom }
}

// 検査を通った値なので、型のとおりの形になっている。
export function parseOfficeFile(text: string): ParseResult<OfficeFile> {
  const result = parseFile(text, { format: OFFICE_FILE_FORMAT, migrations: OFFICE_MIGRATIONS, validate: validateOfficeFile })
  if (!result.ok) return result
  const office = result.value as unknown as OfficeFile
  return { ...result, value: Object.hasOwn(office, 'years') ? office : { ...office, years: [] } }
}

export function parseYearFile(text: string): ParseResult<YearFile> {
  const result = parseFile(text, { format: YEAR_FILE_FORMAT, migrations: YEAR_MIGRATIONS, validate: validateYearFile })
  return result.ok ? { ...result, value: result.value as unknown as YearFile } : result
}
