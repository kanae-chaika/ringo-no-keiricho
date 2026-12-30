// 合計残高試算表の CSV の行（要件定義.md 5.6「CSV の書き出し」、order「人が決めたこと」Q7）。
// 画面で見ている表だけを、画面と同じ行の並びで書き出す。見出しの行も入れ、金額の欄は空にする。金額はカンマ無しの数字。
import type { FormLineAccount, FormLineStatement } from './formLineStatement'
import type { TrialBalanceRow } from './trialBalance'

const TRIAL_BALANCE_CSV_HEADER = ['勘定科目', '開始残高', '借方合計', '貸方合計', '終了残高', '比率（%）']
const FORM_LINE_CSV_HEADER = ['番号', '確定申告の欄', '金額', '中の勘定科目']

// 比率（%）の文字。小数点以下2桁で出し、分母が0（null）なら空。画面と CSV で同じものを使う
export function ratioText(ratio: number | null): string {
  return ratio === null ? '' : ratio.toFixed(2)
}

// 欄の中の勘定科目の文字（「給料手当 120,000、雑給 30,000」）。金額の書式は、画面と CSV で渡し分ける
export function formLineAccountsText(accounts: readonly FormLineAccount[], formatAmount: (amount: number) => string): string {
  return accounts.map((account) => `${account.name} ${formatAmount(account.amount)}`).join('、')
}

// 勘定科目ごとの表（貸借対照表・損益計算書）
export function buildTrialBalanceCsvRows(rows: readonly TrialBalanceRow[]): string[][] {
  return [
    TRIAL_BALANCE_CSV_HEADER,
    ...rows.map((row) => {
      if (row.type === 'heading') return [row.name, '', '', '', '', '']
      const { opening, debitTotal, creditTotal, ending, ratio } = row.amounts
      return [row.name, String(opening), String(debitTotal), String(creditTotal), String(ending), ratioText(ratio)]
    }),
  ]
}

// 確定申告の欄ごとの表
export function buildFormLineCsvRows(statement: FormLineStatement): string[][] {
  return [
    FORM_LINE_CSV_HEADER,
    ...statement.rows.map((row) => {
      switch (row.type) {
        case 'heading':
          return ['', row.name, '', '']
        case 'line':
          return [row.number, row.name, String(row.amount), formLineAccountsText(row.accounts, String)]
        case 'formula':
          return [row.number, row.name, String(row.amount), '']
        // 金額を持たない行は、金額を0にせず空にする
        case 'unfilled':
          return [row.number, row.name, '', '']
      }
    }),
  ]
}
