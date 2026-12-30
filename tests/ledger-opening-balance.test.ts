import { describe, expect, it } from 'vitest'
import { openingWithoutSubAccount, subAccountOpeningExcess, summarizeOpeningBalance } from '@core/ledger'
import { accountByName, createInputYear, editAccount, subAccount } from './fixtures/inputBook'

// 開始残高の合計と貸借の一致（要件定義.md 6章・5.8。合っていない間は、画面の上の赤い知らせで差額を出し続ける。Issue 旧#29）、
// docs/design/Kamoku.dc.html の「開始残高の合計」）。
// 勘定科目の貸借（side）で借方・貸方に分けて、勘定科目の opening を足す。勘定科目の opening は補助科目の分を含む（保存形式.md 4.2）。

describe('summarizeOpeningBalance', () => {
  it('新しい帳簿は、借方・貸方とも0で、貸借が合っている', () => {
    expect(summarizeOpeningBalance(createInputYear().accounts)).toEqual({ debit: 0, credit: 0, difference: 0, isBalanced: true })
  })

  it('借方の勘定科目だけに開始残高があると、合っていない。差額は借方の合計と貸方の合計の差', () => {
    const year = editAccount(createInputYear(), '現金', (account) => ({ ...account, opening: 35000 }))

    expect(summarizeOpeningBalance(year.accounts)).toEqual({ debit: 35000, credit: 0, difference: 35000, isBalanced: false })
  })

  it('貸方の勘定科目で同じ額を入れると合う', () => {
    const cashOnly = editAccount(createInputYear(), '現金', (account) => ({ ...account, opening: 35000 }))
    const year = editAccount(cashOnly, '元入金', (account) => ({ ...account, opening: 35000 }))

    expect(summarizeOpeningBalance(year.accounts)).toEqual({ debit: 35000, credit: 35000, difference: 0, isBalanced: true })
  })

  // 区分の貸借ではなく、勘定科目の貸借で分ける（貸倒引当金は資産の区分にあるが貸方）
  // 貸方の合計の方が多いときも、差額はマイナスにしない（差の絶対値）
  it('資産の区分にある貸方の勘定科目は、貸方に入る。貸方が多いときの差額も0以上', () => {
    const year = editAccount(createInputYear(), '貸倒引当金', (account) => ({ ...account, opening: 2000 }))

    expect(summarizeOpeningBalance(year.accounts)).toEqual({ debit: 0, credit: 2000, difference: 2000, isBalanced: false })
  })

  it('補助科目の開始残高を、勘定科目の開始残高に重ねて数えない', () => {
    const withBank = editAccount(createInputYear(), '普通預金', (account) => ({
      ...account,
      opening: 1250000,
      subAccounts: [
        { ...subAccount('s_aaaaaaaaaaa1', 'A銀行', 'AGINKOU'), opening: 800000 },
        { ...subAccount('s_aaaaaaaaaaa2', 'B銀行', 'BGINKOU'), opening: 450000 },
      ],
    }))
    const year = editAccount(withBank, '元入金', (account) => ({ ...account, opening: 1250000 }))

    expect(summarizeOpeningBalance(year.accounts)).toEqual({ debit: 1250000, credit: 1250000, difference: 0, isBalanced: true })
  })

  it('マイナスの開始残高（元入金など）も、その符号のまま足す', () => {
    const year = editAccount(createInputYear(), '元入金', (account) => ({ ...account, opening: -5000 }))

    expect(summarizeOpeningBalance(year.accounts)).toEqual({ debit: 0, credit: -5000, difference: 5000, isBalanced: false })
  })
})

// 勘定科目の開始残高のうち、補助科目に分けていない額（画面の「（補助科目なし）」の行に出す）
describe('openingWithoutSubAccount', () => {
  const SUBS = [
    { ...subAccount('s_aaaaaaaaaaa1', 'A銀行', 'AGINKOU'), opening: 800000 },
    { ...subAccount('s_aaaaaaaaaaa2', 'B銀行', 'BGINKOU'), opening: 450000 },
  ]

  function depositWith(opening: number, subAccounts: typeof SUBS) {
    return accountByName(
      editAccount(createInputYear(), '普通預金', (account) => ({ ...account, opening, subAccounts })),
      '普通預金',
    )
  }

  it('勘定科目の開始残高が補助科目の合計と同じなら0', () => {
    expect(openingWithoutSubAccount(depositWith(1250000, SUBS))).toBe(0)
  })

  it('勘定科目の開始残高から、補助科目の合計を引いた額を返す（補助科目の合計の方が多ければマイナス）', () => {
    expect(openingWithoutSubAccount(depositWith(1262000, SUBS))).toBe(12000)
    expect(openingWithoutSubAccount(depositWith(1000000, SUBS))).toBe(-250000)
  })

  it('補助科目のない勘定科目では、開始残高があっても0', () => {
    expect(openingWithoutSubAccount(depositWith(35000, []))).toBe(0)
  })
})

// 補助科目の開始残高の合計が、勘定科目の開始残高を超えた額（画面の勘定科目の行の下に、差額として出す。Issue 旧#27）
describe('subAccountOpeningExcess', () => {
  const SUBS = [
    { ...subAccount('s_aaaaaaaaaaa1', 'A銀行', 'AGINKOU'), opening: 70000 },
    { ...subAccount('s_aaaaaaaaaaa2', 'B銀行', 'BGINKOU'), opening: 50000 },
  ]

  function depositWith(opening: number, subAccounts: typeof SUBS) {
    return accountByName(
      editAccount(createInputYear(), '普通預金', (account) => ({ ...account, opening, subAccounts })),
      '普通預金',
    )
  }

  it('補助科目の合計が超えた額を、プラスの値で返す', () => {
    expect(subAccountOpeningExcess(depositWith(100000, SUBS))).toBe(20000)
  })

  it('補助科目の合計と同じか、勘定科目の開始残高の方が多ければ0', () => {
    expect(subAccountOpeningExcess(depositWith(120000, SUBS))).toBe(0)
    expect(subAccountOpeningExcess(depositWith(150000, SUBS))).toBe(0)
  })

  it('補助科目のない勘定科目では0', () => {
    expect(subAccountOpeningExcess(depositWith(100000, []))).toBe(0)
  })
})
