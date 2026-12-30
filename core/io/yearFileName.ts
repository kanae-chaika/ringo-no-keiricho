// 年度のファイルの名前（保存形式.md 1章）。元の年度は `<年>.json`、修正版は `<年>-r<N>.json`（N は1から）。
// 写し（`2025-r5 2.json`）や一時ファイル（`2025.json.tmp-…`）は、年度のファイルの名前として読まない。

const YEAR_FILE_NAME = /^(\d{4})(?:-r([1-9]\d*))?\.json$/
// バックアップの置き場所のフォルダの名前（backups/<年度のファイルの名前から .json を除いたもの>）のうち、修正版のもの
const REVISION_BACKUP_FOLDER = /^(\d{4})-r([1-9]\d*)$/

// revisionNo は修正版の番号。元の年度のファイルは null。桁の多い番号でも比べられるよう、BigInt で持つ
export type YearFileNameParts = { year: number; revisionNo: bigint | null }

export function yearFileName(year: number): string {
  return `${year}.json`
}

// 年度のファイルの名前でなければ null
export function parseYearFileName(fileName: string): YearFileNameParts | null {
  const match = YEAR_FILE_NAME.exec(fileName)
  if (match === null) return null
  return { year: Number(match[1]), revisionNo: match[2] === undefined ? null : BigInt(match[2]) }
}

// 次に作る修正版のファイルの名前。番号は、これまでに使った番号の最大に1を足す。
// 使った番号は、年度のフォルダの直下のファイルの名前と、backups/ の直下のフォルダの名前の両方から調べる
// （消した修正版の番号を使い回すと、前の修正版のバックアップと混ざるため）。
export function nextRevisionFileName(year: number, fileNames: readonly string[], backupFolderNames: readonly string[]): string {
  const usedInFiles = fileNames.map(parseYearFileName).filter((parts) => parts !== null && parts.year === year).map((parts) => parts?.revisionNo ?? null)
  const usedInBackups = backupFolderNames
    .map((name) => REVISION_BACKUP_FOLDER.exec(name))
    .filter((match) => match !== null && Number(match[1]) === year)
    .map((match) => (match === null ? null : BigInt(match[2])))
  const last = [...usedInFiles, ...usedInBackups].reduce<bigint>((max, no) => (no !== null && no > max ? no : max), 0n)
  return `${year}-r${last + 1n}.json`
}
