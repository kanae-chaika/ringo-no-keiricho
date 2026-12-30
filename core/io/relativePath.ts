// 年度のフォルダから見た、別の年度のフォルダの中のファイルの相対パス（保存形式.md 4.1 の opening.from）。
// 場所は絶対パスで、区切りは `/` だけを使う。ファイルには触らない。

const SEPARATOR = '/'

// fromFolder（年度のフォルダ）から見た、toFolder の中の fileName の相対パス。例: `../2025_架空.keiricho/2025.json`
export function relativePathFrom(fromFolder: string, toFolder: string, fileName: string): string {
  const relative = relativeFolderFrom(fromFolder, toFolder)
  return relative === '.' ? fileName : [relative, fileName].join(SEPARATOR)
}

export function relativeFolderFrom(fromFolder: string, toFolder: string): string {
  if (fromFolder === toFolder) return '.'
  const from = fromFolder.split(SEPARATOR)
  const to = toFolder.split(SEPARATOR)
  let common = 0
  while (common < from.length && common < to.length && from[common] === to[common]) common += 1
  return [...from.slice(common).map(() => '..'), ...to.slice(common)].join(SEPARATOR)
}

// 年度のフォルダ（folder）から見た相対パスが指す、フォルダとファイルの名前。
// 相対パスの形でない・ファイルの名前で終わらない・根より上を指す・根の直下を指すときは null
export function resolveRelativePath(folder: string, relativePath: string): { folder: string; fileName: string } | null {
  const parts = relativePath.split(SEPARATOR)
  const fileName = parts.pop()
  if (!fileName || fileName === '..' || fileName === '.' || parts.includes('.')) return null
  const parent = resolveParts(folder, parts)
  return parent === null ? null : { folder: parent, fileName }
}

export function resolveRelativeFolder(folder: string, relative: string): string | null {
  return resolveParts(folder, relative.split(SEPARATOR).filter((part) => part !== '.'))
}

function resolveParts(folder: string, parts: string[]): string | null {
  const resolved = folder.split(SEPARATOR)
  for (const part of parts) {
    if (part === '') return null
    if (part !== '..') resolved.push(part)
    // 先頭の空の部分（根）は残す
    else if (resolved.length <= 1) return null
    else resolved.pop()
  }
  return resolved.length > 1 ? resolved.join(SEPARATOR) : null
}
