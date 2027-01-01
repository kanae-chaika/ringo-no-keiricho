// 印刷・PDF の紙（要件定義.md 5.9「印刷・PDF」）。ページの分け方と、紙の期間の行を持つ。
// 行の高さは画面が測って渡す（摘要の折り返しで行の高さが変わるため）。ここでは高さの数だけを使う。
import { daysInMonth } from '../model'
import type { HistoryDateFilter } from './historyRows'
import { readHistoryNoInput } from './historyView'
import type { HistoryCondition } from './historyView'
import type { Period } from './period'
import { formatProcedureDate } from './procedures'

// 1ページに入れる、まとまりの行の範囲。group はまとまりの番号、from は始めの行、to は終わりの行の次
export type PrintPageSlice = { group: number; from: number; to: number }

// まとまり（伝票・期首・合計の行・履歴1件・書類の節）ごとの行の高さを、本文の高さ bodyHeight のページに分ける。
// 1つのまとまりの行はページをまたがせず、次のページへ送る。1ページに収まらないまとまりだけ、新しいページから始めて行と行の間で分ける。
// 1行だけで本文の高さを超える行は、そのページに1行だけ置く（行の途中では切らない）。行の無いまとまりは飛ばす。
// 履歴1件は変更前・変更後の欄の行ごと、1ページに収まらない書類の段落（isParagraphSplitAtLines）は折り返した行ごと（splitTextAtLineStarts）に、画面が行を分けて渡す。
export function splitIntoPages(bodyHeight: number, groups: readonly (readonly number[])[], carryHeight = 0): PrintPageSlice[][] {
  const pages: PrintPageSlice[][] = [[]]
  let capacity = bodyHeight
  let used = 0
  const newPage = (): void => {
    pages.push([])
    capacity = bodyHeight - carryHeight
    used = 0
  }
  const current = (): PrintPageSlice[] => pages[pages.length - 1]

  groups.forEach((heights, group) => {
    if (heights.length === 0) return
    const total = heights.reduce((sum, height) => sum + height, 0)
    if (used > 0 && used + total > capacity) newPage()
    if (total <= capacity) {
      current().push({ group, from: 0, to: heights.length })
      used += total
      return
    }
    let from = 0
    heights.forEach((height, row) => {
      if (used > 0 && used + height > capacity) {
        if (row > from) current().push({ group, from, to: row })
        from = row
        newPage()
      }
      used += height
    })
    current().push({ group, from, to: heights.length })
  })
  return pages
}

// 書類の段落を、折り返した行ごとに分けるか。headingHeight は、節の見出しのすぐ後ろの段落なら見出しの高さ、ほかは0。
// 見出しと合わせて本文の高さを超える段落を分ける（分けないと、見出しだけのページができる）。段落だけで本文の高さを超えるときも分ける。
export function isParagraphSplitAtLines(bodyHeight: number, paragraphHeight: number, headingHeight: number): boolean {
  return headingHeight + paragraphHeight > bodyHeight
}

// 折り返して何行かになった文字を、行ごとに分ける。lineStarts は各行の始まりの位置（文字の先頭からの数。1行目の0から、小さい順）。
// 返した行をつなぐと、元の文字になる（どの文字も1回ずつ、元の順）。
export function splitTextAtLineStarts(text: string, lineStarts: readonly number[]): string[] {
  if (lineStarts[0] !== 0) throw new Error(`1行目の始まりが0でない: ${lineStarts.join(',')}`)
  lineStarts.forEach((start, index) => {
    const isInOrder = index === 0 || (start > lineStarts[index - 1] && start < text.length)
    if (!Number.isInteger(start) || !isInOrder) throw new Error(`行の始まりの位置が正しくない: ${lineStarts.join(',')}`)
  })
  return lineStarts.map((start, index) => text.slice(start, lineStarts[index + 1] ?? text.length))
}

// 仕訳日記帳・総勘定元帳の紙の期間の行。全期間は「2026年1月1日 〜 2026年12月31日」、月はその月の1日から月末まで、
// 決算整理は「2026年 決算整理」。勘定科目で絞ったとき（仕訳日記帳）は、後ろに「　勘定科目：現金」を付ける。
export function printPeriodLine(year: number, period: Period, accountName: string | null): string {
  const account = accountName === null ? '' : `　勘定科目：${accountName}`
  return `${periodText(year, period)}${account}`
}

function periodText(year: number, period: Period): string {
  switch (period.type) {
    case 'all':
      return `${year}年1月1日 〜 ${year}年12月31日`
    case 'range':
    case 'month': {
      const [from, to] = period.type === 'month' ? [period.month, period.month] : [period.from, period.to]
      return `${year}年${from}月1日 〜 ${year}年${to}月${daysInMonth(year, to)}日`
    }
    case 'closing':
      return `${year}年 決算整理`
  }
}

// 訂正・削除の履歴の紙の期間の行。絞り込みが無ければ年度だけ（「2026年」）。
// あれば画面の条件を全角の空白で区切って並べる（「操作した日：2026年1月　取引の日付：すべて　番号：15」）。
// 日付の条件は、画面の一覧に効いている条件（historyDateFilterOf の結果）を渡す。番号は欄の文字のまま渡し、画面の絞り込みと同じく読む。
// 数字として読めない番号は、どの番号にも合わない絞り込みなので、入れた文字（前後の空白を除く）をそのまま出す。
export function historyPrintPeriodLine(request: { year: number } & HistoryCondition): string {
  const no = readHistoryNoInput(request.noText)
  if (request.operatedDate.type === 'all' && request.voucherDate.type === 'all' && no.type === 'none') return `${request.year}年`
  const parts = [`操作した日：${historyDateText(request.operatedDate)}`, `取引の日付：${historyDateText(request.voucherDate)}`]
  if (no.type === 'no') parts.push(`番号：${no.no}`)
  if (no.type === 'unreadable') parts.push(`番号：${request.noText.trim()}`)
  return parts.join('　')
}

function historyDateText(filter: HistoryDateFilter): string {
  switch (filter.type) {
    case 'all':
      return 'すべて'
    case 'month':
      return `${filter.year}年${filter.month}月`
    case 'range':
      return `${formatProcedureDate(filter.from)} 〜 ${formatProcedureDate(filter.to)}`
  }
}
