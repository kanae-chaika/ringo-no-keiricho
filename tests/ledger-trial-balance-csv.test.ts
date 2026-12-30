import { describe, expect, it } from 'vitest'
import { buildFormLineCsvRows, buildFormLineStatement, buildTrialBalance, buildTrialBalanceCsvRows, formLineAccountsText, ratioText } from '@core/ledger'
import { createTrialBalanceYear } from './fixtures/trialBalanceBook'

// 合計残高試算表の CSV の行（order「人が決めたこと」Q7）。列・見出しの行・金額の形を確かめる。
// 画面と同じ行になることは、画面のテスト（tests/app/trial-balance-page.test.ts）で確かめる。
const OPTIONS = { period: { type: 'all' }, isInactiveHidden: true } as const

describe('ratioText', () => {
  it('小数点以下2桁で出し、分母が0（null）なら空', () => {
    expect([ratioText(102.04), ratioText(0), ratioText(-1.5), ratioText(null)]).toEqual(['102.04', '0.00', '-1.50', ''])
  })
})

describe('formLineAccountsText', () => {
  it('勘定科目の名前と金額を「、」でつなぐ。金額の書式は渡したもの', () => {
    const accounts = [
      { name: '給料手当', amount: 120000 },
      { name: '雑給', amount: -30000 },
    ]
    expect(formLineAccountsText(accounts, String)).toBe('給料手当 120000、雑給 -30000')
    expect(formLineAccountsText([], String)).toBe('')
  })
})

describe('buildTrialBalanceCsvRows', () => {
  it('列は 勘定科目・開始残高・借方合計・貸方合計・終了残高・比率（%）。見出しの行は金額の欄を空にし、金額はカンマ無し', () => {
    const rows = buildTrialBalanceCsvRows(buildTrialBalance(createTrialBalanceYear(), OPTIONS).incomeStatement)
    expect(rows[0]).toEqual(['勘定科目', '開始残高', '借方合計', '貸方合計', '終了残高', '比率（%）'])
    expect(rows[1]).toEqual(['収入金額', '', '', '', '', ''])
    expect(rows[2]).toEqual(['売上高', '0', '0', '500000', '500000', '102.04'])
  })
})

describe('buildFormLineCsvRows', () => {
  it('列は 番号・確定申告の欄・金額・中の勘定科目。見出しの行は番号と金額を空にする', () => {
    const rows = buildFormLineCsvRows(buildFormLineStatement(createTrialBalanceYear(), OPTIONS))
    expect(rows[0]).toEqual(['番号', '確定申告の欄', '金額', '中の勘定科目'])
    expect(rows[1]).toEqual(['①', '売上（収入）金額', '490000', '売上高 500000、売上値引 -20000、雑収入 10000'])
    expect(rows).toContainEqual(['', '経費', '', ''])
    expect(rows.at(-1)).toEqual(['㊸', '青色申告特別控除前の所得金額', '229000', ''])
  })

  it('白色申告の年度では、収支内訳書の番号で出し、⑳・㉑ は金額と中の勘定科目を空にする（0 にしない）', () => {
    const base = createTrialBalanceYear()
    const year = { ...base, filing: 'white' as const }
    const rows = buildFormLineCsvRows(buildFormLineStatement(year, OPTIONS))
    expect(rows[0]).toEqual(['番号', '確定申告の欄', '金額', '中の勘定科目'])
    expect(rows.slice(-3)).toEqual([
      ['⑲', '専従者控除前の所得金額', '229000', ''],
      ['⑳', '専従者控除', '', ''],
      ['㉑', '所得金額', '', ''],
    ])
  })
})
