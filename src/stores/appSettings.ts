// アプリの設定（保存形式.md 8章）。年度のフォルダの外に持つ（読み書きは LedgerStorage の readSettings・writeSettings）。
import { DEFAULT_ZOOM_PERCENT, isZoomPercent } from '@core/input'
import { createId } from '@core/model'
import type { LedgerStorage } from '../storage/types'
import { SettingsIoError } from './errorText'

// 最近開いた帳簿の一覧の1件（はじめの画面の一覧の行）
export type RecentBook = {
  // 年度のフォルダの場所
  folder: string
  officeName: string
  year: number
  // 最後に開いた日時
  lastOpenedAt: string
}

// 帳簿ごとの、画面の状態（保存形式.md 5章: 帳簿には保存しない）
export type BookSettings = {
  // 見ていた画面
  page: string | null
  // 開いた年度のファイルの名前（修正版を開いたときだけ持つ。例: 2025-r1.json）。元の年度のファイルを開いたときと、項目が無い設定は null
  yearFile: string | null
}

export type AppSettings = {
  deviceId: string
  deviceName: string | null
  // 新しい順
  recentBooks: RecentBook[]
  // 最後に開いた帳簿の年度のフォルダの場所（起動したときに開く）
  lastBook: string | null
  // キーは年度のフォルダの場所
  books: Record<string, BookSettings>
  // 表示の大きさ（%）。帳簿ごとではなく、この端末で1つ
  zoomPercent: number
}

const DEVICE_ID_PATTERN = /^d_[0-9a-z]{12}$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function parseRecentBook(value: unknown): RecentBook | null {
  if (!isRecord(value)) return null
  const { folder, officeName, year, lastOpenedAt } = value
  if (typeof folder !== 'string' || typeof officeName !== 'string' || typeof lastOpenedAt !== 'string') return null
  if (typeof year !== 'number' || !Number.isInteger(year)) return null
  return { folder, officeName, year, lastOpenedAt }
}

function parseBookSettings(value: unknown): BookSettings {
  const record = isRecord(value) ? value : {}
  return { page: stringOrNull(record.page), yearFile: stringOrNull(record.yearFile) }
}

// 設定の文字列を読む。端末の ID が読めないとき（壊れた設定）は null。
// それ以外の項目は、形が合わなければ値なし（null・空。一覧は合わない行だけ除く）として読む。設定は帳簿ではないので、読めない項目で起動を止めない。
// 前の形の設定（帳簿を置く場所・事業所のフォルダで持っていたとき）の項目は読まない（変換しない）。
export function parseSettings(text: string): AppSettings | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(parsed) || typeof parsed.deviceId !== 'string' || !DEVICE_ID_PATTERN.test(parsed.deviceId)) return null
  const recentBooks = Array.isArray(parsed.recentBooks)
    ? parsed.recentBooks.map(parseRecentBook).filter((book) => book !== null)
    : []
  const books = isRecord(parsed.books)
    ? Object.fromEntries(Object.entries(parsed.books).map(([folder, value]) => [folder, parseBookSettings(value)]))
    : {}
  return {
    deviceId: parsed.deviceId,
    deviceName: stringOrNull(parsed.deviceName),
    recentBooks,
    lastBook: stringOrNull(parsed.lastBook),
    books,
    zoomPercent: isZoomPercent(parsed.zoomPercent) ? parsed.zoomPercent : DEFAULT_ZOOM_PERCENT,
  }
}

export function serializeSettings(settings: AppSettings): string {
  return `${JSON.stringify(settings, null, 2)}\n`
}

export async function writeAppSettings(storage: LedgerStorage, settings: AppSettings): Promise<void> {
  const text = serializeSettings(settings)
  try {
    await storage.writeSettings(text)
  } catch (error) {
    throw new SettingsIoError('write', error)
  }
}

// 設定を読む。初めて起動したとき（設定がない・端末の ID が読めない）は、端末の ID を作って保存する（保存形式.md 7章）。
export async function loadSettings(storage: LedgerStorage, random: () => number): Promise<AppSettings> {
  let text: string | null
  try {
    text = await storage.readSettings()
  } catch (error) {
    throw new SettingsIoError('read', error)
  }
  const settings = text === null ? null : parseSettings(text)
  if (settings !== null) return settings
  const created: AppSettings = {
    deviceId: createId('device', random),
    deviceName: null,
    recentBooks: [],
    lastBook: null,
    books: {},
    zoomPercent: DEFAULT_ZOOM_PERCENT,
  }
  await writeAppSettings(storage, created)
  return created
}
