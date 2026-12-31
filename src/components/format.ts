// 画面に出す数と日付の書式。
import { weekdayOfDate } from '@core/ledger'
import type { Period } from '@core/ledger'

const AMOUNT_FORMAT = new Intl.NumberFormat('ja-JP')

// 金額（カンマ区切り）
export function formatAmount(amount: number): string {
  return AMOUNT_FORMAT.format(amount)
}

// 保存形式の日付（YYYY-MM-DD）を M/D にする（表の日付）
export function formatMonthSlashDay(date: string): string {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`
}

const WEEKDAY_NAMES = ['日', '月', '火', '水', '木', '金', '土']

// 保存形式の日付（YYYY-MM-DD）を M/D（曜日）にする（カードの引き落とし日。翌年の日付にも年を付けない。要件定義.md 5.2）
export function formatMonthSlashDayWeekday(date: string): string {
  return `${formatMonthSlashDay(date)}（${WEEKDAY_NAMES[weekdayOfDate(date)]}）`
}

// 保存形式の日付（YYYY-MM-DD）を YYYY/M/D にする（資産の取得日。年度より前の日付もあるので、いつも年を付ける）
export function formatYearSlashMonthDay(date: string): string {
  return `${date.slice(0, 4)}/${formatMonthSlashDay(date)}`
}

// 保存形式の日付（YYYY-MM-DD）を、年度と同じ年なら M/D、違う年なら YYYY/M/D にする（仕訳日記帳の記帳日。要件定義.md 5.6）
export function formatDateInYear(date: string, year: number): string {
  return Number(date.slice(0, 4)) === year ? formatMonthSlashDay(date) : formatYearSlashMonthDay(date)
}

// 保存形式の日時を M月D日 HH:MM にする（はじめの画面の「最後に開いた日時」）
export function formatMonthDayTime(dateTime: string): string {
  return `${Number(dateTime.slice(5, 7))}月${Number(dateTime.slice(8, 10))}日 ${dateTime.slice(11, 16)}`
}

// 保存形式の日時を YYYY年M月D日 HH:MM にする（バックアップの「保存した日時」）
export function formatYearMonthDayTime(dateTime: string): string {
  return `${Number(dateTime.slice(0, 4))}年${formatMonthDayTime(dateTime)}`
}

// 保存形式の日時を HH:MM にする（「保存しました」の時刻）
export function formatHourMinute(dateTime: string): string {
  return dateTime.slice(11, 16)
}

// 出納帳のタブの名前（補助科目ごとのタブは「科目 / 補助科目」）
export function cashbookTabName(tab: { accountName: string; subAccountName: string | null }): string {
  return tab.subAccountName === null ? tab.accountName : `${tab.accountName} / ${tab.subAccountName}`
}

// 期間の名前（期間の選択と、振替伝票の枚数「1月の伝票 3 / 5」）
export function periodName(period: Period): string {
  switch (period.type) {
    case 'all':
      return '全期間'
    case 'month':
      return `${period.month}月`
    case 'range':
      return '期間を指定'
    case 'closing':
      return '決算整理'
  }
}
