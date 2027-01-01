// 書き出す CSV（要件定義.md 5.6）と、保存する PDF（5.9「印刷・PDF」）の、ファイル名の初めの値。
// PDF の名前は、CSV の名前の拡張子を .pdf にしたもの。事務手続の書類・使い方は、PDF だけ。
import type { Period } from '../ledger/period'
import type { Statement } from '../model'

// どの帳簿か。officeName は事業所の名前（空なら、ファイル名に入れない）
type Book = { officeName: string; year: number }

// 合計残高試算表の、書き出す表（損益計算書は並べ方も）。PDF だけ、両方の帳票をまとめた 'both' がある
export type TrialBalanceReport = 'balanceSheet' | 'incomeStatement' | 'incomeStatementByFormLine'

// 補助元帳。subAccountName は補助科目の名前で、補助科目を付けていない分は、画面と同じ「（補助科目なし）」
type SubsidiaryLedgerTarget = Book & { type: 'subsidiaryLedger'; period: Period; accountName: string; subAccountName: string }
type SubAccountBalancesTarget = Book & { type: 'subAccountBalances'; period: Period }

// 何を書き出すか。総勘定元帳の accountName は、すべての勘定科目のときは null
export type CsvFileTarget =
  | (Book & { type: 'journal'; period: Period })
  | (Book & { type: 'ledger'; period: Period; accountName: string | null })
  | SubsidiaryLedgerTarget
  | SubAccountBalancesTarget
  | (Book & { type: 'trialBalance'; period: Period; report: TrialBalanceReport })
  // 年間推移試算表。期間はいつも1年分なので持たない（名前は年だけになる）。statement は画面で見ている表
  | (Book & { type: 'yearlyTrend'; statement: Statement })
  | (Book & { type: 'history' })

// 何を PDF にするか。総勘定元帳は、いつも1つの勘定科目
export type PdfFileTarget =
  | (Book & { type: 'journal'; period: Period })
  | (Book & { type: 'ledger'; period: Period; accountName: string })
  | SubsidiaryLedgerTarget
  | SubAccountBalancesTarget
  | (Book & { type: 'trialBalance'; period: Period; report: TrialBalanceReport | 'both' })
  | (Book & { type: 'history' })
  | (Book & { type: 'yearlyTrend'; statement: Statement | 'both' })
  | (Book & { type: 'procedures' })
  | { type: 'usage' }

// macOS か Windows の、どちらかでファイル名に使えない文字（Windows は U+0000〜U+001F も使えない）
const UNUSABLE_CHARACTERS = /[<>:"/\\|?*\u0000-\u001F]/g

export function csvFileName(target: CsvFileTarget): string {
  return `${baseName(target)}.csv`
}

export function pdfFileName(target: PdfFileTarget): string {
  if (target.type === 'usage') return '林檎の経理帳_使い方.pdf'
  return `${baseName(target)}.pdf`
}

// 拡張子の前までの名前（<年と期間>_<事業所の名前>_<書き出すもの>）
function baseName(target: CsvFileTarget | Exclude<PdfFileTarget, { type: 'usage' }>): string {
  const parts = [yearAndPeriod(target.year, 'period' in target ? target.period : { type: 'all' }), target.officeName.trim(), ...contentParts(target)]
  return parts
    .filter((part) => part !== '')
    .map((part) => part.replace(UNUSABLE_CHARACTERS, '_'))
    .join('_')
}

function contentParts(target: CsvFileTarget | Exclude<PdfFileTarget, { type: 'usage' }>): string[] {
  switch (target.type) {
    case 'journal':
      return ['仕訳日記帳']
    case 'ledger':
      return target.accountName === null ? ['総勘定元帳'] : ['総勘定元帳', target.accountName]
    case 'subsidiaryLedger':
      return ['補助元帳', target.accountName, target.subAccountName]
    case 'subAccountBalances':
      return ['補助残高一覧表']
    case 'trialBalance':
      return ['合計残高試算表', ...TRIAL_BALANCE_REPORT_PARTS[target.report]]
    case 'yearlyTrend':
      return ['年間推移試算表', ...TRIAL_BALANCE_REPORT_PARTS[target.statement]]
    case 'history':
      return ['訂正・削除の履歴']
    case 'procedures':
      return ['事務手続の書類']
  }
}

// 「合計残高試算表」の後ろに付ける部分（order Q6・Q7）
const TRIAL_BALANCE_REPORT_PARTS: Readonly<Record<TrialBalanceReport | 'both', readonly string[]>> = {
  balanceSheet: ['貸借対照表'],
  incomeStatement: ['損益計算書'],
  incomeStatementByFormLine: ['損益計算書', '確定申告の欄ごと'],
  both: [],
}

// 全期間のときは、年だけにする
function yearAndPeriod(year: number, period: Period): string {
  switch (period.type) {
    case 'all':
      return `${year}年`
    case 'month':
      return `${year}年${period.month}月`
    case 'range':
      return `${year}年${period.from}月〜${period.to}月`
    case 'closing':
      return `${year}年決算整理`
  }
}
