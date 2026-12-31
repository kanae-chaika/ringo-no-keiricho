import { AppUpdateError, UNREGISTERED_BOOK } from '../storage/types'

// Tauri のコマンドの失敗は文字列で届く。
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

const OS_ERROR_CODE = /\(os error (\d+)\)$/
const IO_LOCATION = /^([^（\n]+)（(.+)）(?=: |$)/
const ABSOLUTE_LOCATION = /^(?:\/|[A-Za-z]:[\\/]|\\\\)/
const DETAILS = 'エラーの内容: '
// 年度のフォルダに、年度のファイルが無いときの理由
export const YEAR_FILE_MISSING = 'その年の帳簿のファイルがありません'
// 並べて表示・別ウインドウで開いた帳簿の年が、一覧の年と違うときの理由
export const YEAR_MISMATCH = '年が一致しません'

export class SettingsIoError extends Error {
  constructor(readonly operation: 'read' | 'write', cause: unknown) {
    super(errorMessage(cause), { cause })
  }
}

type Cause = 'permission' | 'missing' | 'disk' | 'space' | 'readOnly'
const CAUSES = new Map<number, Cause>([
  [1, 'permission'], [13, 'permission'],
  [2, 'missing'],
  [5, 'disk'], [6, 'disk'], [19, 'disk'], [60, 'disk'],
  [28, 'space'], [69, 'space'],
  [30, 'readOnly'],
])

const DISK_FULL = '保存先のディスクの空き容量が足りません。いらないファイルを消して空きを増やすと、保存できます。'
const DISK_UNREACHABLE = '保存先のディスクを読み書きできません。外付けのディスクやネットワークの場所のときは、つなぎ直してください。'
const READ_ONLY = '保存先のディスクが、読み出し専用になっています。書き込めるようにすると、保存できます。'

const SAVE_REASONS: Record<Cause, string> = {
  permission: '帳簿に書き込む許可がありません。帳簿のアクセス権とロックを確かめてください。',
  missing: '帳簿が、元の場所に見つかりません。移動したり名前を変えたりした場合は元に戻してください。外付けのディスクにあるときは、つなぎ直してください。',
  disk: DISK_UNREACHABLE,
  space: DISK_FULL,
  readOnly: READ_ONLY,
}
const OPEN_UNKNOWN = `帳簿を開けません。${DETAILS}`
const SAVE_UNKNOWN = `原因が分かりませんでした。${DETAILS}`
const OPEN_PERMISSION = '帳簿を開く許可がありません。帳簿のアクセス権を確かめてください。'
// Mac の「プライバシーとセキュリティ」の設定で止められたとき（os error 1）。アクセス権（os error 13）とは直し方が違うので、文を分ける
const OPEN_BLOCKED = 'Mac の設定で、帳簿を開く許可がありません。「システム設定」の「プライバシーとセキュリティ」を確かめてください。'
const BLOCKED_CODE = 1
const OPEN_REASONS: Record<Cause, string> = {
  permission: OPEN_PERMISSION,
  missing: '帳簿が見つかりません。移動したり名前を変えたりした場合は「帳簿を選ぶ」から選び直してください。',
  disk: '帳簿のあるディスクを読めません。外付けのディスクやネットワークの場所のときは、つなぎ直してください。',
  space: DISK_FULL,
  readOnly: READ_ONLY,
}
const EXPORT_REASONS: Record<Cause, string> = {
  permission: 'ファイルに書き込む許可がありません。ファイルのアクセス権とロックを確かめてください。',
  missing: '保存先が、元の場所に見つかりません。移動したり名前を変えたりした場合は元に戻してください。外付けのディスクにあるときは、つなぎ直してください。',
  disk: DISK_UNREACHABLE,
  space: DISK_FULL,
  readOnly: READ_ONLY,
}
const READ_REASONS: Record<Cause, string> = {
  permission: 'ファイルを開く許可がありません。ファイルのアクセス権を確かめてください。',
  missing: 'ファイルが見つかりません。移動したり名前を変えたりした場合は選び直してください。',
  disk: 'ファイルのあるディスクを読めません。外付けのディスクやネットワークの場所のときは、つなぎ直してください。',
  space: DISK_FULL,
  readOnly: READ_ONLY,
}
const BOOK_FILE_READ_REASONS: Record<Cause, string> = { ...OPEN_REASONS, missing: READ_REASONS.missing }
const SETTINGS_READ_REASONS: Record<Cause, string> = {
  ...READ_REASONS,
  permission: '設定を読む許可がありません。設定ファイルのアクセス権を確かめてください。',
  missing: '設定ファイルが見つかりません。設定ファイルの場所を確かめてください。',
  disk: '設定のあるディスクを読めません。外付けのディスクやネットワークの場所のときは、つなぎ直してください。',
}
const SETTINGS_WRITE_REASONS: Record<Cause, string> = {
  ...EXPORT_REASONS,
  permission: '設定を書き込む許可がありません。設定ファイルのアクセス権を確かめてください。',
  missing: '設定の保存先が見つかりません。設定ファイルの場所を確かめてください。',
}
const SETTINGS_READ_UNKNOWN = `設定を読めません。${DETAILS}`
const SETTINGS_WRITE_UNKNOWN = `設定を書き込めません。${DETAILS}`
const PRINT_REASONS: Record<Cause, string> = {
  permission: '印刷する許可がありません。プリンターのアクセス権を確かめてください。',
  missing: 'プリンターが見つかりません。プリンターの設定を確かめてください。',
  disk: 'プリンターに接続できません。プリンターやネットワークの接続を確かめてください。',
  space: DISK_FULL,
  readOnly: READ_ONLY,
}

// これらは操作側が理由を確定して返す拒否。番号付きの入出力エラーは先に分類する。
const EXPECTED_REFUSALS = [
  '同じ名前のファイルが既にあるので、書き出しませんでした',
  '帳簿の中には書き出せません',
  UNREGISTERED_BOOK,
  '帳簿が選んだときと違います',
  '帳簿の場所がフォルダではありません',
  'ファイルの名前がありません',
  'ファイルではありません',
  'ファイルの名前が長すぎます',
  '帳簿の指定がありません',
  '画面の指定が正しくありません',
  YEAR_MISMATCH,
  '帳簿が切り替わりました',
  'ウインドウの指定が正しくありません',
  '元のウインドウに接続できません',
  'ウインドウから返事がありません',
  '別ウインドウを開けません',
  '帳簿を開いていません',
  '表示先を確保できません',
  '移動先を確保できません',
  '開く途中でウインドウが閉じられました',
  '開けないファイル',
  YEAR_FILE_MISSING,
  'その年の帳簿のファイルが2つ以上あります',
  '印刷の結果を受け取れません',
  '印刷する画面がありません',
  '帳簿の場所に使えない文字があります',
  '帳簿の場所に改行があります',
  '帳簿の中を指していません',
  '帳簿の中のファイルを指していません',
  '帳簿の中が空ではありません',
  '帳簿の外を指しています',
]

function matchesRefusal(text: string, reason: string): boolean {
  return text === reason || text.startsWith(`${reason}: `)
}

export function isBookUnregistered(message: string): boolean {
  return matchesRefusal(message, UNREGISTERED_BOOK)
}

function isExpectedRefusal(text: string): boolean {
  if (text.startsWith('同じ名前の帳簿（') && text.endsWith('）が既にあるので、作りませんでした')) return true
  return EXPECTED_REFUSALS.some((reason) => matchesRefusal(text, reason))
}

function classifyError(error: unknown) {
  const text = errorMessage(error)
  // 未登録の理由に付いたフォルダ名の末尾は、OS のエラー番号として扱わない。
  const code = isBookUnregistered(text) ? undefined : OS_ERROR_CODE.exec(text)?.[1]
  return { text, cause: code === undefined ? undefined : CAUSES.get(Number(code)), hasCode: code !== undefined }
}

function describeFailure(error: unknown, reasons: Record<Cause, string>, unknownPrefix: string, displayedPath?: string): string {
  if (error instanceof SettingsIoError) {
    const reading = error.operation === 'read'
    return describeFailure(error.cause, reading ? SETTINGS_READ_REASONS : SETTINGS_WRITE_REASONS,
      reading ? SETTINGS_READ_UNKNOWN : SETTINGS_WRITE_UNKNOWN, displayedPath)
  }
  const { text, cause, hasCode } = classifyError(error)
  if (cause !== undefined) {
    const location = IO_LOCATION.exec(text)?.[2]
    const reason = reasons[cause]
    return displayedPath === undefined && location !== undefined && ABSOLUTE_LOCATION.test(location)
      ? `${reason} 場所: ${location}`
      : reason
  }

  const detail = displayedPath === undefined ? text : withoutErrorPaths(text, [displayedPath])
  if (!hasCode && isExpectedRefusal(text)) return detail
  return unknownPrefix + detail
}


// 上部の通知が別に表示する場所や、一覧行に出さない帳簿内の場所を取り除く。
export function withoutErrorPaths(message: string, paths: readonly string[], hideLocation = false): string {
  const location = IO_LOCATION.exec(message)?.[2]
  let detail = message
  if (location !== undefined) {
    const alreadyShown = paths.some((path) => path === location
      || location.startsWith(`${path}.tmp-`)
      || path.startsWith(`${location}/`)
      || (!ABSOLUTE_LOCATION.test(location) && path.endsWith(`/${location}`)))
    if (hideLocation || alreadyShown) detail = detail.replace(`（${location}）`, '')
  }
  for (const path of paths) {
    if (path === '') continue
    detail = detail.replaceAll(`（${path}）`, '')
    const suffix = `: ${path}`
    if (detail.endsWith(suffix)) detail = detail.slice(0, -suffix.length)
  }
  return detail
}

function openReasonsFor(error: unknown, reasons: Record<Cause, string>): Record<Cause, string> {
  const isBlocked = Number(OS_ERROR_CODE.exec(errorMessage(error))?.[1]) === BLOCKED_CODE
  return isBlocked ? { ...reasons, permission: OPEN_BLOCKED } : reasons
}

export function describeOpenFailure(error: unknown, displayedPath?: string): string {
  return describeFailure(error, openReasonsFor(error, OPEN_REASONS), OPEN_UNKNOWN, displayedPath)
}

export function describeBookFileReadFailure(error: unknown, displayedPath: string): string {
  return describeFailure(error, openReasonsFor(error, BOOK_FILE_READ_REASONS), OPEN_UNKNOWN, displayedPath)
}

// 最近開いた帳簿の一覧の行に出す、短い文と直し方の手順。文だけでは直し方が分からない理由（許可が無い）だけにある。ほかの理由は null
export type OpenFailureGuide = { message: string; steps: readonly string[] }
const OPEN_FAILURE_GUIDES = new Map<string, OpenFailureGuide>([
  [OPEN_PERMISSION, {
    message: '帳簿を開く許可がありません。',
    steps: [
      'Finder で帳簿を選び、「ファイル」の「情報を見る」を開く。',
      '「共有とアクセス権」で、自分を「読み/書き」にする。',
      'この画面に戻り、「もう一度試す」を押す。',
    ],
  }],
  [OPEN_BLOCKED, {
    message: 'Mac の設定で、帳簿を開く許可がありません。',
    steps: [
      '「システム設定」の「プライバシーとセキュリティ」を開く。',
      '「ファイルとフォルダ」で、「林檎の経理帳」に、帳簿のある場所を許可する。',
      '「林檎の経理帳」を終了して、開き直す。',
    ],
  }],
])
export function openFailureGuide(message: string): OpenFailureGuide | null {
  return OPEN_FAILURE_GUIDES.get(message) ?? null
}

// 年度のフォルダはあるのに、中のファイルだけが無いときの理由か
export function isBookFileMissing(message: string): boolean {
  return message === BOOK_FILE_READ_REASONS.missing || message === YEAR_FILE_MISSING
}

export function describeSaveFailure(error: unknown, displayedPath?: string): string {
  const { text, cause } = classifyError(error)
  if (cause !== undefined) return SAVE_REASONS[cause]
  const detail = displayedPath === undefined ? text : withoutErrorPaths(text, [displayedPath])
  return isBookUnregistered(text) ? detail : SAVE_UNKNOWN + detail
}

export function describeOutputFailure(error: unknown, kind: 'csv' | 'pdf' | 'print'): string {
  return describeFailure(error, kind === 'print' ? PRINT_REASONS : EXPORT_REASONS, DETAILS)
}

export function describeReadFailure(error: unknown): string {
  return describeFailure(error, READ_REASONS, DETAILS)
}

export function describeOperationFailure(error: unknown): string {
  return describeFailure(error, SAVE_REASONS, DETAILS)
}

// 子ウインドウから届く帳簿の理由には、開く処理が表示用に変換したものもある。
export function describeWindowFailure(error: unknown): string {
  const text = errorMessage(error)
  if (error instanceof SettingsIoError) return describeOperationFailure(error)
  const prefixes = [OPEN_UNKNOWN, DETAILS, SAVE_UNKNOWN, SETTINGS_READ_UNKNOWN, SETTINGS_WRITE_UNKNOWN, '保存できていない変更があります: ']
  const reasons = [OPEN_REASONS, BOOK_FILE_READ_REASONS, SETTINGS_READ_REASONS, SETTINGS_WRITE_REASONS]
  if (prefixes.some((prefix) => text.startsWith(prefix))
    || reasons.some((group) => Object.values(group).some((reason) => text === reason || text.startsWith(`${reason} 場所: `)))) return text
  return describeOperationFailure(error)
}

// アプリの更新（確かめる・落とす・入れ替える）ができなかった理由。続けてほかの文を出すので、1文でも句点を付ける
export function describeUpdateFailure(error: unknown): string {
  const detail = errorMessage(error)
  switch (error instanceof AppUpdateError ? error.kind : 'other') {
    case 'network': return 'インターネットにつながっているかを確かめて、もう一度試してください。'
    case 'notInstalled': return 'アプリを「アプリケーション」フォルダに移して、開き直してから、もう一度試してください。'
    case 'permission': return 'アプリを入れ替える許可がありません。Mac の管理者のアカウントで、もう一度試してください。'
    case 'notRestored': return `アプリが元の場所にありません。次の場所にあるので、「アプリケーション」フォルダに戻してください: ${detail}`
    default: return `${DETAILS}${detail}`
  }
}
