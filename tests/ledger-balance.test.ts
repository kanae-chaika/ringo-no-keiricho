import { describe, expect, it } from 'vitest'
import { calculateBalances } from '@core/ledger'
import type { AccountBalance, Balance, Period } from '@core/ledger'
import type { YearFile } from '@core/model'
import { ACCOUNT, SUB_ACCOUNT, createSampleYear } from './fixtures/sampleBook'
import { createDraftVoucher, createLedgerYear } from './fixtures/ledgerBook'

// order「2. 残高」、保存形式.md 4.2（opening、補助科目を付けていない分）。
// 期待値は tests/fixtures/ledgerBook.ts の伝票から手で計算したもの。

const ALL: Period = { type: 'all' }
const CLOSING: Period = { type: 'closing' }
const month = (value: number): Period => ({ type: 'month', month: value })

function balanceOf(year: YearFile, period: Period, accountId: string): AccountBalance {
  const found = calculateBalances(year, period).find((result) => result.accountId === accountId)
  if (found === undefined) throw new Error(`科目 ${accountId} の残高がありません`)
  return found
}

function subBalanceOf(result: AccountBalance, subAccountId: string): Balance {
  const found = result.subAccounts.find((sub) => sub.subAccountId === subAccountId)
  if (found === undefined) throw new Error(`補助科目 ${subAccountId} の残高がありません`)
  return found.balance
}

function balance(opening: number, debitTotal: number, creditTotal: number, ending: number): Balance {
  return { opening, debitTotal, creditTotal, ending }
}

describe('結果の形', () => {
  it('年度の科目の一覧の順で、動きの無い科目も含めて全科目を返す', () => {
    const year = createLedgerYear()
    const results = calculateBalances(year, ALL)
    expect(results.map((result) => result.accountId)).toEqual(year.accounts.map((account) => account.id))
  })

  it('補助科目は、科目の補助科目の一覧の順で返す', () => {
    const year = createLedgerYear()
    const result = balanceOf(year, ALL, ACCOUNT.ordinaryDeposit)
    expect(result.subAccounts.map((sub) => sub.subAccountId)).toEqual([SUB_ACCOUNT.bankA, SUB_ACCOUNT.bankB])
  })
})

describe('開始残高と終了残高', () => {
  it('全期間の開始残高は年度の開始残高で、終了残高は全部の伝票を入れた残高', () => {
    const year = createLedgerYear()
    expect(balanceOf(year, ALL, ACCOUNT.ordinaryDeposit).balance).toEqual(balance(1300000, 163000, 76820, 1386180))
  })

  it('2月の開始残高は、年度の開始残高 + 1月の増減になる', () => {
    const year = createLedgerYear()
    // 1月: 借方 33,000（補助科目なし）、貸方 5,500（A銀行）
    expect(balanceOf(year, month(2), ACCOUNT.ordinaryDeposit).balance).toEqual(balance(1327500, 0, 70000, 1257500))
  })

  it('月の開始残高に、その月の伝票を入れない', () => {
    const year = createLedgerYear()
    expect(balanceOf(year, month(1), ACCOUNT.ordinaryDeposit).balance).toEqual(balance(1300000, 33000, 5500, 1327500))
  })

  it('決算整理の期間の開始残高は、12月までの取引を全部入れた残高で、決算整理の伝票は期間内に入る', () => {
    const year = createLedgerYear()
    // 地代家賃: 2月に借方 70,000、決算整理で貸方 49,000
    expect(balanceOf(year, CLOSING, ACCOUNT.rent).balance).toEqual(balance(70000, 0, 49000, 21000))
    // 工具器具備品: 決算整理で貸方 60,000
    expect(balanceOf(year, CLOSING, ACCOUNT.equipment).balance).toEqual(balance(195000, 0, 60000, 135000))
    // 普通預金: 12月31日（決算整理ではない）の 20,000 も開始残高に入る
    expect(balanceOf(year, CLOSING, ACCOUNT.ordinaryDeposit).balance).toEqual(balance(1386180, 0, 0, 1386180))
  })

  it('12月の期間に、決算整理の伝票が入らない', () => {
    const year = createLedgerYear()
    expect(balanceOf(year, month(12), ACCOUNT.rent).balance).toEqual(balance(70000, 0, 0, 70000))
    expect(balanceOf(year, month(12), ACCOUNT.equipment).balance).toEqual(balance(195000, 0, 0, 195000))
    expect(balanceOf(year, month(12), ACCOUNT.ordinaryDeposit).balance).toEqual(balance(1366180, 20000, 0, 1386180))
  })
})

describe('増減の向きと、借方合計・貸方合計', () => {
  it('借方の科目（普通預金・現金）は、借方で増え、貸方で減る', () => {
    const year = createLedgerYear()
    expect(balanceOf(year, month(5), ACCOUNT.ordinaryDeposit).balance).toEqual(balance(1256180, 110000, 0, 1366180))
    expect(balanceOf(year, month(2), ACCOUNT.cash).balance).toEqual(balance(50000, 0, 4300, 45700))
  })

  it('貸方の科目（売上高・未払金）は、貸方で増え、借方で減る', () => {
    const year = createLedgerYear()
    // 売上高: 1月に貸方 33,000、2月に借方 1,000
    expect(balanceOf(year, month(2), ACCOUNT.sales).balance).toEqual(balance(33000, 1000, 0, 32000))
    expect(balanceOf(year, month(5), ACCOUNT.sales).balance).toEqual(balance(32000, 0, 110000, 142000))
    // 未払金: 3月に貸方 1,320、4月に借方 1,320
    expect(balanceOf(year, month(3), ACCOUNT.unpaid).balance).toEqual(balance(30800, 0, 1320, 32120))
    expect(balanceOf(year, month(4), ACCOUNT.unpaid).balance).toEqual(balance(32120, 1320, 0, 30800))
  })

  it('借方合計・貸方合計は、科目の貸借に関係なく、期間内の金額をそのまま足す', () => {
    const year = createLedgerYear()
    expect(balanceOf(year, ALL, ACCOUNT.sales).balance).toEqual(balance(0, 1000, 163000, 162000))
    expect(balanceOf(year, ALL, ACCOUNT.unpaid).balance).toEqual(balance(30000, 1320, 2120, 30800))
  })

  it('科目の貸借は、その年の帳簿のファイルの科目の side を使う', () => {
    const year = createLedgerYear()
    year.accounts = year.accounts.map((account) =>
      account.id === ACCOUNT.sales ? { ...account, side: 'debit' } : account,
    )
    expect(balanceOf(year, month(2), ACCOUNT.sales).balance).toEqual(balance(-33000, 1000, 0, -32000))
  })
})

describe('補助科目', () => {
  it('補助科目ごとに、開始残高・借方合計・貸方合計・終了残高を出す', () => {
    const year = createLedgerYear()
    const february = balanceOf(year, month(2), ACCOUNT.ordinaryDeposit)
    expect(subBalanceOf(february, SUB_ACCOUNT.bankA)).toEqual(balance(794500, 0, 70000, 724500))
    expect(subBalanceOf(february, SUB_ACCOUNT.bankB)).toEqual(balance(450000, 0, 0, 450000))

    const closing = balanceOf(year, CLOSING, ACCOUNT.ordinaryDeposit)
    expect(subBalanceOf(closing, SUB_ACCOUNT.bankA)).toEqual(balance(723180, 0, 0, 723180))
    expect(subBalanceOf(closing, SUB_ACCOUNT.bankB)).toEqual(balance(580000, 0, 0, 580000))

    const all = balanceOf(year, ALL, ACCOUNT.unpaid)
    expect(subBalanceOf(all, SUB_ACCOUNT.cardA)).toEqual(balance(10000, 1320, 1320, 10000))
  })

  it('補助科目を付けていない分は、科目 − 補助科目の合計で、4つの値すべてに出る', () => {
    const year = createLedgerYear()
    expect(balanceOf(year, ALL, ACCOUNT.ordinaryDeposit).unassigned).toEqual(balance(50000, 33000, 0, 83000))
    expect(balanceOf(year, month(2), ACCOUNT.ordinaryDeposit).unassigned).toEqual(balance(83000, 0, 0, 83000))
    expect(balanceOf(year, month(2), ACCOUNT.unpaid).unassigned).toEqual(balance(20000, 0, 800, 20800))
  })

  it('補助科目と付けていない分を足すと、科目の値に合う', () => {
    const year = createLedgerYear()
    for (const period of [ALL, CLOSING, month(1), month(2), month(5), month(12)]) {
      for (const result of calculateBalances(year, period)) {
        const keys = ['opening', 'debitTotal', 'creditTotal', 'ending'] as const
        for (const key of keys) {
          const sum = result.subAccounts.reduce((total, sub) => total + sub.balance[key], result.unassigned[key])
          expect(sum).toBe(result.balance[key])
        }
      }
    }
  })

  it('補助科目の無い科目は、補助科目の一覧が空で、付けていない分が科目の値と同じ', () => {
    const year = createLedgerYear()
    const result = balanceOf(year, month(2), ACCOUNT.sales)
    expect(result.subAccounts).toEqual([])
    expect(result.unassigned).toEqual(result.balance)
  })
})

describe('入力途中の伝票', () => {
  it('入力途中の伝票は、科目と金額がすべて入っていても、どの期間の残高にも入らない', () => {
    const base = createLedgerYear()
    const withDrafts = createLedgerYear()
    withDrafts.vouchers.push(createDraftVoucher('v_9k3m7x1c5v2n', 13, '2024-01-15', false))
    withDrafts.vouchers.push(createDraftVoucher('v_2n6m9x4c8v1k', 14, '2024-12-31', true))
    withDrafts.vouchers.push(createDraftVoucher('v_7d3x5c9v1n2k', 15, null, false))
    for (const period of [ALL, CLOSING, month(1), month(2), month(12)]) {
      expect(calculateBalances(withDrafts, period)).toEqual(calculateBalances(base, period))
    }
  })

  it('見本の帳簿の入力途中の伝票（金額だけ入った欄がある）は、残高に入らない', () => {
    const year = createSampleYear()
    const withoutDraft = createSampleYear()
    withoutDraft.vouchers = withoutDraft.vouchers.filter((voucher) => !voucher.draft)
    expect(calculateBalances(year, ALL)).toEqual(calculateBalances(withoutDraft, ALL))
  })
})

describe('ID での突き合わせ', () => {
  it('伝票に入っている科目・補助科目の名前を変えても、結果が変わらない', () => {
    const base = createLedgerYear()
    const renamed = createLedgerYear()
    for (const voucher of renamed.vouchers) {
      for (const line of voucher.lines) {
        for (const entry of [line.debit, line.credit]) {
          if (entry === null || entry.accountId === null) continue
          entry.accountName = '別の名前'
          if (entry.subAccountId !== null) entry.subAccountName = '別の補助科目'
        }
      }
    }
    for (const period of [ALL, CLOSING, month(2)]) {
      expect(calculateBalances(renamed, period)).toEqual(calculateBalances(base, period))
    }
  })

  it('一覧に無い科目の ID を持つ確定した伝票があると、エラーを投げる', () => {
    const year = createLedgerYear()
    const voucher = year.vouchers[0]
    if (voucher.draft || voucher.lines[0].debit === null) throw new Error('見本の伝票の形が変わっています')
    voucher.lines[0].debit.accountId = 'k_999'
    expect(() => calculateBalances(year, ALL)).toThrow()
  })
})

describe('整数と引数', () => {
  it('結果の金額はすべて整数', () => {
    const year = createLedgerYear()
    for (const period of [ALL, CLOSING, month(2)]) {
      for (const result of calculateBalances(year, period)) {
        const balances = [result.balance, result.unassigned, ...result.subAccounts.map((sub) => sub.balance)]
        for (const value of balances.flatMap((item) => Object.values(item))) {
          expect(Number.isInteger(value)).toBe(true)
        }
      }
    }
  })

  it('引数のその年の帳簿のファイルを書き換えない', () => {
    const year = createLedgerYear()
    calculateBalances(year, ALL)
    calculateBalances(year, CLOSING)
    expect(year).toEqual(createLedgerYear())
  })
})
