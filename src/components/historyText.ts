// 訂正・削除の履歴の、変更前・変更後の欄の見出しと金額の文字（要件定義.md 5.10）。画面の一覧と、印刷・PDF の紙で使う。
import { HISTORY_NONE } from '@core/ledger'
import type { HistoryContentLine } from '@core/ledger'
import { formatAmount, formatMonthSlashDay } from './format'

// 左の見出し。日付の行は「1/15」（空にした日付は「（なし）」）、伝票の借方・貸方の行は「借方」「貸方」
export function historyHeadingText(heading: HistoryContentLine['heading']): string {
  if (heading === null) return ''
  if (heading.type === 'side') return heading.text
  return heading.date === null ? HISTORY_NONE : formatMonthSlashDay(heading.date)
}

// 金額。金額の欄を空にした行は「（なし）」
export function historyAmountText(value: number | null): string {
  return value === null ? HISTORY_NONE : formatAmount(value)
}

// 一覧に出す行が無いときの文。履歴が1件も無いときと、絞り込みに合う履歴が無いとき
export const HISTORY_EMPTY_TEXT = '訂正・削除の履歴はまだありません'
export const HISTORY_NO_MATCH_TEXT = '条件に合う履歴はありません'
