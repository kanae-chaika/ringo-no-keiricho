// 帳簿の表（BookTable）の列の幅の計算。仕訳日記帳・総勘定元帳で、表の行の最小幅を同じ規則で出す。
import type { BookColumn } from './BookTable.vue'

// 列の幅の、いちばん狭い幅（'44px' は 44、'minmax(96px,125px)' は 96）
function columnMinWidth(width: string): number {
  const matched = /^(?:minmax\()?(\d+)px/.exec(width)
  if (matched === null) throw new Error(`列の幅「${width}」から、いちばん狭い幅を読めない`)
  return Number(matched[1])
}

// 表の行の最小幅（列の最小幅の合計、px）。ウインドウが狭いときは、行をこの幅より縮めず、表の中だけを横にスクロールさせる（要件定義.md 3、見本の min-width）
export function bookTableMinWidth(columns: readonly BookColumn[]): number {
  return columns.reduce((total, column) => total + columnMinWidth(column.width), 0)
}
