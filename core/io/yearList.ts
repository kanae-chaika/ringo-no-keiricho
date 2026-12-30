import type { OfficeYear } from '../model'
import { relativeFolderFrom, resolveRelativeFolder } from './relativePath'

export function sameYears(a: readonly OfficeYear[], b: readonly OfficeYear[]): boolean {
  return a.length === b.length && a.every(({ year, folder }, i) => year === b[i].year && folder === b[i].folder)
}

export function withoutYear(years: readonly OfficeYear[], year: number): OfficeYear[] {
  return years.filter((row) => row.year !== year)
}

export function withYear(years: readonly OfficeYear[], year: number, folder: string): OfficeYear[] {
  const current = years.find((row) => row.year === year)
  return [...withoutYear(years, year), { ...current, year, folder }].sort((a, b) => a.year - b.year)
}

// 読めた場所だけを渡す。自分の一覧にしかない、見つからない年も残す。
export function mergeYears(years: readonly OfficeYear[], base: string, found: ReadonlyMap<number, string>): OfficeYear[] {
  const rows = new Map(years.map((row) => [row.year, row]))
  for (const [year, folder] of found) {
    rows.set(year, { ...rows.get(year), year, folder: relativeFolderFrom(base, folder) })
  }
  return [...rows.values()].sort((a, b) => a.year - b.year)
}

export function rebaseYears(years: readonly OfficeYear[], base: string, destination: string): OfficeYear[] {
  return years.map((row) => {
    const folder = resolveRelativeFolder(base, row.folder)
    // フォルダを動かした結果、根より上を指していても年度を忘れない。
    return folder === null ? row : { ...row, folder: relativeFolderFrom(destination, folder) }
  })
}
