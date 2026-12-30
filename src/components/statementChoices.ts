// 帳票（貸借対照表・損益計算書）の選択肢（Issue 旧#66）。
// 合計残高試算表・年間推移試算表の「表示する帳票」の切り替えと、印刷の画面の合計残高試算表の「出すもの」で使う。
import type { Statement } from '@core/model'
import type { TrialBalanceOptions } from '@core/ledger'
import type { TrialBalanceLayout } from '../stores/pageState'

export const STATEMENTS: readonly { value: Statement; label: string }[] = [
  { value: 'balanceSheet', label: '貸借対照表' },
  { value: 'incomeStatement', label: '損益計算書' },
]

export const INCOME_STATEMENT_LAYOUTS: readonly { value: TrialBalanceLayout; label: string }[] = [
  { value: 'account', label: '勘定科目ごと' },
  { value: 'formLine', label: '確定申告の欄ごと' },
]

export const FORM_LINE_OPTIONS = { period: { type: 'all' }, isInactiveHidden: true } as const satisfies TrialBalanceOptions
