// バックアップのファイルの置き場所と中身、名前の読み方、中身の検査、自動で消す分の選び方、戻す内容の組み立て（保存形式.md 6章「バックアップ」）。
// ファイルには触らない。
import type { OfficeFile, YearFile } from '../model'
import { isJsonObject, toReader } from './checks'
import type { JsonObject } from './checks'
import type { FileIssue } from './issue'
import { parseOfficeFile, parseYearFile } from './read'
import { toJsonText } from './write'

// バックアップを置く、年度のフォルダの下のフォルダ（保存形式.md 6章）。修正版の番号は、この下のフォルダの名前からも調べる
export const BACKUP_DIR = 'backups'
const JSON_EXTENSION = '.json'

// メモの長さの上限（要件定義.md 6章）
export const BACKUP_MEMO_MAX_LENGTH = 30

// 自動で消さずに全部残す日数。今日から数えて、この日数だけ前の日までを残す（6章）
const KEEP_ALL_DAYS = 30

// 自動 / 自分で保存
const BACKUP_KINDS = ['auto', 'manual'] as const
export type BackupKind = (typeof BACKUP_KINDS)[number]

// 節目の理由（6章の表）
const BACKUP_REASONS = ['close', 'reopen', 'import', 'migrate', 'restore', 'conflict'] as const
export type BackupReason = (typeof BACKUP_REASONS)[number]

// バックアップのファイルに足す backup（6章の表）
export type BackupInfo = {
  kind: BackupKind
  reason: BackupReason | null
  memo: string | null
  keep: boolean
  // 日時
  takenAt: string
  // 確定した伝票の数。office.json の分は null
  voucherCount: number | null
}

// 日時（"2026-12-08T14:02:00+09:00"）から、ファイルの名前に使う "2026-12-08T140200" を作る（6章の例の形）。
function fileStampOf(savedAt: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(savedAt)
  if (match === null) throw new Error(`日時の形でない: ${savedAt}`)
  return `${match[1]}T${match[2]}${match[3]}${match[4]}`
}

// 元のファイル（2026.json・office.json）のバックアップを置くフォルダ（年度のフォルダの中の相対パス）。
// `backups/<ファイルの名前から .json を除いたもの>`。例: 2026.json → backups/2026、office.json → backups/office
export function backupFolderPath(fileName: string): string {
  if (!fileName.endsWith(JSON_EXTENSION)) throw new Error(`帳簿のファイルの名前でない: ${fileName}`)
  return `${BACKUP_DIR}/${fileName.slice(0, -JSON_EXTENSION.length)}`
}

// バックアップのファイルの名前。`<savedAt>-<種類>.json`。同じ名前で中身の違うものが既にあるときは、`<savedAt>-<種類>-<番号>.json`（番号は2から。6章）。
// 写し（`…-auto 2.json`）や一時ファイル（`….json.tmp-…`）、番号が1・先頭が0のものは、バックアップの名前として読まない。
const BACKUP_FILE_NAME = /^(\d{4}-\d{2}-\d{2})T(\d{2})(\d{2})(\d{2})-(auto|manual)(?:-([2-9]|[1-9]\d+))?\.json$/

// stamp は名前の日時の部分（"2026-12-08T140200"）。localTime は、それを保存形式の日時から時差を除いた形（"2026-12-08T14:02:00"）にしたもの。
// no は番号。番号の無い名前は null。桁の多い番号でも比べられるよう、BigInt で持つ
export type BackupNameParts = { stamp: string; localTime: string; kind: BackupKind; no: bigint | null }

// バックアップのファイルの名前でなければ null
export function parseBackupFileName(name: string): BackupNameParts | null {
  const match = BACKUP_FILE_NAME.exec(name)
  if (match === null) return null
  const [, date, hour, minute, second, kind, no] = match
  return {
    stamp: `${date}T${hour}${minute}${second}`,
    localTime: `${date}T${hour}:${minute}:${second}`,
    kind: kind as BackupKind,
    no: no === undefined ? null : BigInt(no),
  }
}

export type BackupSource = {
  // 年度のフォルダの中の、元のファイルの名前（2026.json・office.json）
  fileName: string
  // 元の内容が保存された日時（元のファイルの savedAt）
  savedAt: string
  // 元のファイルの内容（読んだ JSON のまま）
  original: JsonObject
  backup: BackupInfo
}

// names のうち、source と同じ日時・同じ種類のバックアップの名前（番号の違うものを含む）。書く前に、中身を比べる相手
export function sameSlotBackupNames(names: readonly string[], source: Pick<BackupSource, 'savedAt' | 'backup'>): string[] {
  const stamp = fileStampOf(source.savedAt)
  return names.filter((name) => {
    const parts = parseBackupFileName(name)
    return parts !== null && parts.stamp === stamp && parts.kind === source.backup.kind
  })
}

// 既にあるファイルの中身が、これから書くバックアップと同じか。元の内容と、backup の kind・reason・keep が全部同じときだけ同じとする（takenAt・memo は見ない）。
// JSON として読めないファイルは、違うものとする
function isSameBackup(text: string, source: BackupSource): boolean {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return false
  }
  if (!isJsonObject(parsed)) return false
  const { backup, ...original } = parsed
  if (!isJsonObject(backup)) return false
  return (
    backup.kind === source.backup.kind &&
    backup.reason === source.backup.reason &&
    backup.keep === source.backup.keep &&
    toJsonText(original) === toJsonText(source.original)
  )
}

// これから書くバックアップのファイルの置き場所と中身。中身は、元のファイルの内容に backup を足したもの。元の内容は書き換えない。
// sameSlot は、同じ日時・同じ種類の、既にあるバックアップ（sameSlotBackupNames で選んだもの）の名前と中身。
// 中身が同じものが既にあれば、書かないので null。同じ名前で中身の違うものがあれば、空いているいちばん小さい番号（2から）を付ける（既にあるファイルを上書きしない）。
export function planBackupFile(source: BackupSource, sameSlot: readonly { name: string; text: string }[]): { name: string; path: string; text: string } | null {
  if (sameSlot.some((existing) => isSameBackup(existing.text, source))) return null
  const usedNames = new Set(sameSlot.map((existing) => existing.name))
  const base = `${fileStampOf(source.savedAt)}-${source.backup.kind}`
  let name = `${base}${JSON_EXTENSION}`
  for (let no = 2n; usedNames.has(name); no += 1n) name = `${base}-${no}${JSON_EXTENSION}`
  return { name, path: `${backupFolderPath(source.fileName)}/${name}`, text: toJsonText({ ...source.original, backup: source.backup }) }
}

// どの帳簿のファイルのバックアップか。年度のファイルは事業所の ID と年、office.json は事業所の ID で見分ける
export type BackupIdentity = { target: 'year'; officeId: string; year: number } | { target: 'office'; officeId: string }

// バックアップの中の、元のファイルの内容（検査を通り、古い版は変換したもの。backup は除いてある）
export type BackupContent = { target: 'year'; file: YearFile } | { target: 'office'; file: OfficeFile }

// バックアップのファイルの中身を調べた結果。一覧・戻す・自動の削除は、この結果を使う。
//   unreadable: 読めない（JSON でない・読み込みの検査を通らない・種類が違う・backup の項目の形が違う）
//   foreign: 読めるが、別の事業所か別の年のファイル
//   usable: 使える
export type ClassifiedBackup =
  | { type: 'unreadable' }
  | { type: 'foreign'; backup: BackupInfo }
  | { type: 'usable'; backup: BackupInfo; content: BackupContent }

function readBackupInfo(parsed: unknown): BackupInfo | null {
  const issues: FileIssue[] = []
  const info = toReader(issues, parsed, '')?.object('backup')
  if (info === undefined) return null
  const kind = info.oneOf('kind', BACKUP_KINDS)
  const reason = info.oneOfOrNull('reason', BACKUP_REASONS)
  const memo = info.stringOrNull('memo')
  const keep = info.boolean('keep')
  const takenAt = info.dateTime('takenAt')
  const voucherCount = info.integerOrNull('voucherCount', { min: 0 })
  if (kind === undefined || reason === undefined || memo === undefined || keep === undefined || takenAt === undefined || voucherCount === undefined) return null
  return { kind, reason, memo, keep, takenAt, voucherCount }
}

// 検査を通った値から、バックアップで足した backup を除く
function withoutBackup<T extends object>(file: T): T {
  const { backup: _backup, ...rest } = file as T & { backup?: unknown }
  return rest as T
}

function readBackupContent(text: string, target: BackupIdentity['target']): BackupContent | null {
  if (target === 'year') {
    const parsed = parseYearFile(text)
    return parsed.ok ? { target, file: withoutBackup(parsed.value) } : null
  }
  const parsed = parseOfficeFile(text)
  return parsed.ok ? { target, file: withoutBackup(parsed.value) } : null
}

function isOwnContent(content: BackupContent, identity: BackupIdentity): boolean {
  if (content.target === 'office') return content.file.id === identity.officeId
  return identity.target === 'year' && content.file.officeId === identity.officeId && content.file.year === identity.year
}

// バックアップのファイルの中身を調べる。identity は、バックアップを取った元の帳簿のファイル
export function classifyBackup(text: string, identity: BackupIdentity): ClassifiedBackup {
  const content = readBackupContent(text, identity.target)
  if (content === null) return { type: 'unreadable' }
  // 読み込みの検査を通ったので、JSON として読める
  const backup = readBackupInfo(JSON.parse(text))
  if (backup === null) return { type: 'unreadable' }
  return isOwnContent(content, identity) ? { type: 'usable', backup, content } : { type: 'foreign', backup }
}

// バックアップのフォルダにある、決まった名前の形のファイル1つと、中身を調べた結果
export type ListedBackup = { name: string; parts: BackupNameParts; content: ClassifiedBackup }

// 日付（YYYY-MM-DD）の、days 日前の日付
function daysBefore(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day - days)).toISOString().slice(0, 10)
}

type PruneCandidate = { name: string; savedAt: string; revision: number }

function isNewer(a: PruneCandidate, b: PruneCandidate): boolean {
  return a.savedAt === b.savedAt ? a.revision > b.revision : a.savedAt > b.savedAt
}

// 新しい自動の分（writtenName）を書いたあとに、消す自動の分の名前（6章）。today は今日の日付（YYYY-MM-DD）。
// 消してよいのは、使えるファイルで、名前の種類も中身の kind も auto、keep が偽のものだけ。書いたばかりの分は消さない。
//   - 書いた分と同じ日（内容を保存した日付）の、前の分。書いた分より後に保存した内容の分は残す
//     （年度のファイルが、クラウドの同期などで同じ日の古い内容に入れ替わったとき、新しい内容がバックアップにだけ残っているため）
//   - 今日から30日前の日より前の分のうち、その月でいちばん新しいもの以外
// 今日より後の日付のものと、30日前の日以降のものは消さない。日付は、内容を保存した日時（savedAt）の日付で見る
export function selectBackupsToPrune(listed: readonly ListedBackup[], today: string, writtenName: string): string[] {
  const candidates = listed.flatMap((item) => {
    if (item.content.type !== 'usable' || item.parts.kind !== 'auto' || item.content.backup.kind !== 'auto' || item.content.backup.keep) return []
    const { savedAt, revision } = item.content.content.file
    return [{ name: item.name, savedAt: savedAt.slice(0, 19), revision }]
  })
  const written = candidates.find((candidate) => candidate.name === writtenName)
  const keepAllFrom = daysBefore(today, KEEP_ALL_DAYS)
  // 30日より前の分の、月ごとのいちばん新しいもの
  const latestByMonth = new Map<string, PruneCandidate>()
  for (const candidate of candidates) {
    if (candidate.savedAt.slice(0, 10) >= keepAllFrom) continue
    const month = candidate.savedAt.slice(0, 7)
    const latest = latestByMonth.get(month)
    if (latest === undefined || isNewer(candidate, latest)) latestByMonth.set(month, candidate)
  }
  return candidates
    .filter((candidate) => {
      const date = candidate.savedAt.slice(0, 10)
      if (candidate.name === writtenName || date > today) return false
      if (written !== undefined && date === written.savedAt.slice(0, 10)) return !isNewer(candidate, written)
      return date < keepAllFrom && latestByMonth.get(date.slice(0, 7))?.name !== candidate.name
    })
    .map((candidate) => candidate.name)
}

// 一覧の並び。保存した日時（名前の日時）の新しい順。同じ日時は、写した日時（takenAt）の新しい順で、読めないものを後ろにする（6章）
export function compareListedBackups(a: ListedBackup, b: ListedBackup): number {
  if (a.parts.stamp !== b.parts.stamp) return a.parts.stamp < b.parts.stamp ? 1 : -1
  const takenA = a.content.type === 'unreadable' ? null : Date.parse(a.content.backup.takenAt)
  const takenB = b.content.type === 'unreadable' ? null : Date.parse(b.content.backup.takenAt)
  if (takenA !== null && takenB !== null && takenA !== takenB) return takenB - takenA
  if ((takenA === null) !== (takenB === null)) return takenA === null ? 1 : -1
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0
}

// バックアップのファイルの memo だけを変えた中身。ほかの項目は、読んだ JSON のまま残す（検査を通した値・版を変換した値を書かない）。
// 空のメモは null にする。backup を持つ JSON でなければ null
export function withBackupMemo(text: string, memo: string): string | null {
  if (memo.length > BACKUP_MEMO_MAX_LENGTH) throw new Error(`メモが${BACKUP_MEMO_MAX_LENGTH}文字より長い`)
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (!isJsonObject(parsed) || !isJsonObject(parsed.backup)) return null
  return toJsonText({ ...parsed, backup: { ...parsed.backup, memo: memo === '' ? null : memo } })
}

// バックアップの内容に戻すときに、開いている年度へ入れる内容。確定済みのときのバックアップでも、未確定にする。
// revision・savedAt・savedBy は巻き戻さず、修正版かどうか（revisionOf）も、今のファイルのものを残す。
// 訂正・削除の履歴は、帳簿を置き換える所（commitYearChange）が、今の値に足す。lastVoucherNo は、今の値とバックアップの値の大きい方にする（同じ所）
export function restoredYearFile(backup: YearFile, current: YearFile): YearFile {
  return { ...backup, status: 'open', closedAt: null, revision: current.revision, savedAt: current.savedAt, savedBy: current.savedBy, revisionOf: current.revisionOf }
}

// バックアップの内容に戻すときに、開いている office.json へ入れる内容。年度の一覧・revision・savedAt・savedBy は巻き戻さない
export function restoredOfficeFile(backup: OfficeFile, current: OfficeFile): OfficeFile {
  return { ...backup, years: current.years, revision: current.revision, savedAt: current.savedAt, savedBy: current.savedBy }
}
