// 2台のパソコンで同じ帳簿を開いたとき（保存形式.md 7章）の、開いている間の印・食い違ったときの写しの名前・決まった名前でない JSON の見分け方。
// ファイルには触らない。
import { isJsonObject } from './checks'
import { parseYearFileName } from './yearFileName'

// 開いている間の印を置く、年度のフォルダの下のフォルダ
export const LOCK_DIR = 'locks'

// 開いている間、印の heartbeatAt を書き直す間隔（ミリ秒。7章「1分ごと」）
export const LOCK_HEARTBEAT_MS = 60_000

// heartbeatAt がこれより前の印は、強制終了などで残ったものとして無視する（ミリ秒。7章「5分より前」）
const LOCK_STALE_MS = 5 * 60_000

const JSON_EXTENSION = '.json'
const OFFICE_FILE_NAME = 'office.json'

// 開いている間の印（7章の例の4つのキー）
export type BookLock = {
  deviceId: string
  deviceName: string | null
  // 開いた日時
  openedAt: string
  // 最後に書き直した日時
  heartbeatAt: string
}

// 端末の ID の印の、年度のフォルダの中の相対パス（locks/<端末の ID>.json）
export function lockFilePath(deviceId: string): string {
  return `${LOCK_DIR}/${deviceId}${JSON_EXTENSION}`
}

export function serializeLock(lock: BookLock): string {
  const { deviceId, deviceName, openedAt, heartbeatAt } = lock
  return `${JSON.stringify({ deviceId, deviceName, openedAt, heartbeatAt })}\n`
}

function isDateTime(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value))
}

// 印のファイルの中身を読む。JSON でない・キーが足りない・日時でない印は、読めない印として null にする
export function parseLock(text: string): BookLock | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (!isJsonObject(parsed)) return null
  const { deviceId, deviceName, openedAt, heartbeatAt } = parsed
  if (typeof deviceId !== 'string' || !(deviceName === null || typeof deviceName === 'string')) return null
  if (!isDateTime(openedAt) || !isDateTime(heartbeatAt)) return null
  return { deviceId, deviceName, openedAt, heartbeatAt }
}

// 開くときに「ほかのパソコンで開いている」と知らせる印。自分の端末の ID の印は、新しくても数えない（同じパソコンの別のウインドウを、ほかのパソコンと間違えないため）。
// heartbeatAt が5分以内か、今より後（時計のずれたパソコンのもの）の印だけを返す
export function findActiveOtherLocks(locks: readonly BookLock[], ownDeviceId: string, now: Date): BookLock[] {
  return locks.filter((lock) => lock.deviceId !== ownDeviceId && now.getTime() - Date.parse(lock.heartbeatAt) <= LOCK_STALE_MS)
}

// 日時（"2026-12-12T09:30:00+09:00"）から、名前に使う "2026-12-12T093000" を作る（バックアップの名前と同じ形。保存形式.md 6章）
function nameStampOf(at: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(at)
  if (match === null) throw new Error(`日時の形でない: ${at}`)
  return `${match[1]}T${match[2]}${match[3]}${match[4]}`
}

// 食い違ったときに自分の変更を残す写しの名前（7章）。`<ファイルの名前から .json を除いたもの>.conflict-<端末の ID>-<日時>.json`
export function conflictCopyFileName(fileName: string, deviceId: string, at: string): string {
  if (!fileName.endsWith(JSON_EXTENSION)) throw new Error(`帳簿のファイルの名前でない: ${fileName}`)
  return `${fileName.slice(0, -JSON_EXTENSION.length)}.conflict-${deviceId}-${nameStampOf(at)}${JSON_EXTENSION}`
}

// 食い違ったときの写しの名前の形。元は office.json か、年度のファイル
const CONFLICT_COPY_FILE_NAME = /^(.+)\.conflict-[A-Za-z0-9_]+-\d{4}-\d{2}-\d{2}T\d{6}\.json$/

function isConflictCopyFileName(name: string): boolean {
  const match = CONFLICT_COPY_FILE_NAME.exec(name)
  if (match === null) return false
  const original = `${match[1]}${JSON_EXTENSION}`
  return original === OFFICE_FILE_NAME || parseYearFileName(original) !== null
}

// 年度のフォルダの直下のファイルの名前（names）のうち、決まった名前でない JSON（クラウドが作った「2026 2.json」のような写し）。開くときに知らせる（7章）。
// 決まった名前は、office.json・年度のファイル（修正版を含む）・食い違ったときの写し。拡張子の .json は、大文字・小文字を問わない
export function findStrayJsonFiles(names: readonly string[]): string[] {
  return names.filter((name) => {
    if (!name.toLowerCase().endsWith(JSON_EXTENSION)) return false
    return name !== OFFICE_FILE_NAME && parseYearFileName(name) === null && !isConflictCopyFileName(name)
  })
}

// ファイルを最後に保存したときの印。ほかの端末が先に保存したかを、これで見分ける（7章）
export type SaveStamp = { revision: number; savedAt: string; savedBy: string }

// 保存の直前に読んだ、ディスクのファイルの保存の印（7章）。JSON でない・どれかの値の形が違うときは null
export function parseSaveStamp(text: string): SaveStamp | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (!isJsonObject(parsed)) return null
  const { revision, savedAt, savedBy } = parsed
  if (typeof revision !== 'number' || !Number.isInteger(revision) || typeof savedAt !== 'string' || typeof savedBy !== 'string') return null
  return { revision, savedAt, savedBy }
}

// 同じ保存か。2台が同じ revision から続けて保存すると番号は同じになるので、日時と端末も比べる
export function isSameSaveStamp(a: SaveStamp, b: SaveStamp): boolean {
  return a.revision === b.revision && a.savedAt === b.savedAt && a.savedBy === b.savedBy
}
