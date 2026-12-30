import { describe, expect, it } from 'vitest'
import { buildTrialBalance, calculateBalances } from '@core/ledger'
import type { Balance, Period, TrialBalance, TrialBalanceRow } from '@core/ledger'
import { TOTALS } from '@core/model'
import type { TotalKey, YearFile } from '@core/model'
import { ACCOUNT } from './fixtures/sampleBook'
import { createDraftVoucher, createLedgerYear } from './fixtures/ledgerBook'
import { TRIAL_ACCOUNT, createTrialBalanceYear } from './fixtures/trialBalanceBook'

// order「合計残高試算表」、勘定科目の初期データ.md 3章（まとまりの合計）・6章（帳票の行）。
// 金額の期待値は tests/fixtures/trialBalanceBook.ts の伝票から手で計算したもの。
// 比率は、終了残高の列に対する割合（%）を小数点以下2桁に四捨五入した値。分母が0なら null（計画の決め方）。

const ALL: Period = { type: 'all' }
const CLOSING: Period = { type: 'closing' }
const month = (value: number): Period => ({ type: 'month', month: value })

const BLUE_INCOME_NAME = '青色申告控除前所得'
const WHITE_INCOME_NAME = '所得金額'

function build(year: YearFile, period: Period, isInactiveHidden = false): TrialBalance {
  return buildTrialBalance(year, { period, isInactiveHidden })
}

type AmountRow = Exclude<TrialBalanceRow, { type: 'heading' }>

// 比率を除いた4列。
function amountsOf(row: AmountRow): Balance {
  const { opening, debitTotal, creditTotal, ending } = row.amounts
  return { opening, debitTotal, creditTotal, ending }
}

function balance(opening: number, debitTotal: number, creditTotal: number, ending: number): Balance {
  return { opening, debitTotal, creditTotal, ending }
}

function accountRow(rows: readonly TrialBalanceRow[], accountId: string): Extract<TrialBalanceRow, { type: 'account' }> {
  const found = rows.filter((row) => row.type === 'account' && row.accountId === accountId)
  if (found.length !== 1) throw new Error(`科目 ${accountId} の行が ${found.length}件あります`)
  return found[0] as Extract<TrialBalanceRow, { type: 'account' }>
}

function totalRow(rows: readonly TrialBalanceRow[], key: TotalKey): Extract<TrialBalanceRow, { type: 'total' }> {
  const found = rows.filter((row) => row.type === 'total' && row.key === key)
  if (found.length !== 1) throw new Error(`集計先 ${key} の行が ${found.length}件あります`)
  return found[0] as Extract<TrialBalanceRow, { type: 'total' }>
}

// 計算行は6章の行の名前で探す（見出し「売上原価」と計算行「売上原価」は type で分ける）。
function formulaRow(rows: readonly TrialBalanceRow[], name: string): Extract<TrialBalanceRow, { type: 'formula' }> {
  const found = rows.filter((row) => row.type === 'formula' && row.name === name)
  if (found.length !== 1) throw new Error(`計算行 ${name} が ${found.length}件あります`)
  return found[0] as Extract<TrialBalanceRow, { type: 'formula' }>
}

// 行の種類と、行を見分ける値（科目は id、集計先の合計は key、見出しと計算行は名前）。
function labelOf(row: TrialBalanceRow): string {
  switch (row.type) {
    case 'heading':
      return `heading:${row.name}`
    case 'account':
      return `account:${row.accountId}`
    case 'total':
      return `total:${row.key}`
    case 'formula':
      return `formula:${row.name}`
  }
}

function accountLabels(year: YearFile, key: TotalKey): string[] {
  return year.accounts.filter((account) => account.total === key).map((account) => `account:${account.id}`)
}

function amountRows(rows: readonly TrialBalanceRow[]): AmountRow[] {
  return rows.filter((row): row is AmountRow => row.type !== 'heading')
}

function nonAccountRows(rows: readonly TrialBalanceRow[]): TrialBalanceRow[] {
  return rows.filter((row) => row.type !== 'account')
}

const MISC_EXPENSE_ID = 'k_098' // 雑費

// 売上 10,000 を足して収入金額合計を 500,000（元は 490,000）にし、雑費の終了残高を指定の額にした帳簿。
// 負の額は、経費の戻り（雑費を貸方に書く伝票）で作る。
function createRatioBoundaryYear(miscExpenseEnding: number): YearFile {
  const year = createTrialBalanceYear()
  const addedVoucher = (id: string, no: number, debitId: string, creditId: string, amount: number): YearFile['vouchers'][number] => ({
    ...structuredClone(year.vouchers[0]),
    id,
    no,
    lines: [
      {
        debit: { accountId: debitId, accountName: debitId, subAccountId: null, subAccountName: null, amount },
        credit: { accountId: creditId, accountName: creditId, subAccountId: null, subAccountName: null, amount },
        text: '比率の境目',
      },
    ],
  })
  const [debitId, creditId] = miscExpenseEnding > 0 ? [MISC_EXPENSE_ID, ACCOUNT.cash] : [ACCOUNT.cash, MISC_EXPENSE_ID]
  return {
    ...year,
    vouchers: [
      ...year.vouchers,
      addedVoucher('v_t13b3c4d5e6x', 13, ACCOUNT.cash, ACCOUNT.sales, 10000),
      addedVoucher('v_t14b3c4d5e6x', 14, debitId, creditId, Math.abs(miscExpenseEnding)),
    ],
  }
}

function withVisible(year: YearFile, hiddenIds: readonly string[]): YearFile {
  return {
    ...year,
    accounts: year.accounts.map((account) => (hiddenIds.includes(account.id) ? { ...account, visible: false } : account)),
  }
}

describe('架空の帳簿', () => {
  it('科目の ID は、想定した集計先と貸借の科目を指す', () => {
    const year = createTrialBalanceYear()
    const expected: Record<string, { total: TotalKey; side: 'debit' | 'credit' }> = {
      [TRIAL_ACCOUNT.pettyCash]: { total: 'cash', side: 'debit' },
      [TRIAL_ACCOUNT.merchandise]: { total: 'otherCurrent', side: 'debit' },
      [TRIAL_ACCOUNT.suspensePayment]: { total: 'otherCurrent', side: 'debit' },
      [TRIAL_ACCOUNT.doubtfulAllowance]: { total: 'otherCurrent', side: 'credit' },
      [TRIAL_ACCOUNT.salesDiscount]: { total: 'income', side: 'debit' },
      [TRIAL_ACCOUNT.openingMerchandise]: { total: 'openingStock', side: 'debit' },
      [TRIAL_ACCOUNT.openingProduct]: { total: 'openingStock', side: 'debit' },
      [TRIAL_ACCOUNT.purchase]: { total: 'purchase', side: 'debit' },
      [TRIAL_ACCOUNT.closingMerchandise]: { total: 'closingStock', side: 'credit' },
      [TRIAL_ACCOUNT.closingProduct]: { total: 'closingStock', side: 'credit' },
      [TRIAL_ACCOUNT.miscIncome]: { total: 'income', side: 'credit' },
      [TRIAL_ACCOUNT.allowanceReversal]: { total: 'reversal', side: 'credit' },
      [TRIAL_ACCOUNT.allowanceProvision]: { total: 'provision', side: 'debit' },
      [TRIAL_ACCOUNT.familyWages]: { total: 'provision', side: 'debit' },
    }
    for (const [id, want] of Object.entries(expected)) {
      const account = year.accounts.find((candidate) => candidate.id === id)
      expect(account && { total: account.total, side: account.side }, id).toEqual(want)
    }
  })
})

describe('行の並び（6章）', () => {
  it('貸借対照表は、現預金の科目・現預金合計から負債・純資産の部合計まで、表の順に全部出る', () => {
    const year = createTrialBalanceYear()
    const { balanceSheet } = build(year, ALL)
    expect(balanceSheet.map(labelOf)).toEqual([
      ...accountLabels(year, 'cash'),
      'total:cash',
      ...accountLabels(year, 'otherCurrent'),
      'total:otherCurrent',
      'formula:流動資産合計',
      ...accountLabels(year, 'tangible'),
      'total:tangible',
      ...accountLabels(year, 'intangible'),
      'total:intangible',
      ...accountLabels(year, 'investment'),
      'total:investment',
      'formula:固定資産合計',
      ...accountLabels(year, 'deferred'),
      'total:deferred',
      'formula:資産の部合計',
      ...accountLabels(year, 'currentLiab'),
      'total:currentLiab',
      ...accountLabels(year, 'fixedLiab'),
      'total:fixedLiab',
      ...accountLabels(year, 'allowance'),
      'total:allowance',
      'formula:負債の部合計',
      ...accountLabels(year, 'equity'),
      `formula:${BLUE_INCOME_NAME}`,
      'total:equity',
      'formula:負債・純資産の部合計',
    ])
  })

  it('損益計算書は、見出し「収入金額」から青色申告控除前所得まで、見出しを含めて表の順に全部出る', () => {
    const year = createTrialBalanceYear()
    const { incomeStatement } = build(year, ALL)
    expect(incomeStatement.map(labelOf)).toEqual([
      'heading:収入金額',
      ...accountLabels(year, 'income'),
      'total:income',
      'heading:売上原価',
      ...accountLabels(year, 'openingStock'),
      'total:openingStock',
      ...accountLabels(year, 'purchase'),
      'total:purchase',
      'formula:小計',
      ...accountLabels(year, 'closingStock'),
      'total:closingStock',
      'formula:売上原価',
      'formula:売上総損益',
      'heading:経費',
      ...accountLabels(year, 'expense'),
      'total:expense',
      'formula:差引金額',
      'heading:繰戻額等',
      ...accountLabels(year, 'reversal'),
      'total:reversal',
      'heading:繰入額等',
      ...accountLabels(year, 'provision'),
      'total:provision',
      `formula:${BLUE_INCOME_NAME}`,
    ])
  })

  it('科目は区分ではなく集計先で振り分け、年度の科目の一覧の順に並ぶ', () => {
    const year = createTrialBalanceYear()
    const { incomeStatement } = build(year, ALL)
    const idsBefore = (key: TotalKey): string[] => {
      const end = incomeStatement.indexOf(totalRow(incomeStatement, key))
      const ids: string[] = []
      for (let i = end - 1; i >= 0; i--) {
        const row = incomeStatement[i]
        if (row.type !== 'account') break
        ids.unshift(row.accountId)
      }
      return ids
    }
    // 期首・期末の棚卸高は区分が仕入関係でも、集計先の行の上に出る。専従者給与は区分がその他で、集計先は繰入額等。
    expect(idsBefore('openingStock')).toEqual([TRIAL_ACCOUNT.openingMerchandise, TRIAL_ACCOUNT.openingProduct])
    expect(idsBefore('closingStock')).toEqual([TRIAL_ACCOUNT.closingMerchandise, TRIAL_ACCOUNT.closingProduct])
    expect(idsBefore('reversal')).toEqual([TRIAL_ACCOUNT.allowanceReversal])
    expect(idsBefore('provision')).toEqual([TRIAL_ACCOUNT.allowanceProvision, TRIAL_ACCOUNT.familyWages])
    expect(idsBefore('purchase')).not.toContain(TRIAL_ACCOUNT.openingMerchandise)
  })

  it('集計先の合計の行は、TOTALS の全部の集計先について1行ずつ、TOTALS の名前で、その集計先が載る帳票に出る', () => {
    const year = createTrialBalanceYear()
    const result = build(year, ALL)
    for (const total of TOTALS) {
      const rows = total.statement === 'balanceSheet' ? result.balanceSheet : result.incomeStatement
      const others = total.statement === 'balanceSheet' ? result.incomeStatement : result.balanceSheet
      expect(totalRow(rows, total.key).name).toBe(total.name)
      expect(others.some((row) => row.type === 'total' && row.key === total.key)).toBe(false)
    }
  })

  it('科目の行は、科目の id と年度の科目の名前を持つ', () => {
    const year = createTrialBalanceYear()
    const { balanceSheet, incomeStatement } = build(year, ALL)
    const accountRows = [...balanceSheet, ...incomeStatement].filter((row) => row.type === 'account')
    expect(accountRows.map((row) => row.accountId).sort()).toEqual(year.accounts.map((account) => account.id).sort())
    for (const row of accountRows) {
      expect(row.name).toBe(year.accounts.find((account) => account.id === row.accountId)?.name)
    }
  })
})

describe('まとまりの合計（3章）', () => {
  it('その他の流動資産合計では、貸方の貸倒引当金を引き、借方合計・貸方合計はそのまま足す', () => {
    const { balanceSheet } = build(createTrialBalanceYear(), ALL)
    // 商品 30,000/40,000/30,000/40,000、仮払金 0/8,000/8,000/0、貸倒引当金 3,000/3,000/9,000/9,000
    expect(amountsOf(accountRow(balanceSheet, TRIAL_ACCOUNT.doubtfulAllowance))).toEqual(balance(3000, 3000, 9000, 9000))
    expect(amountsOf(totalRow(balanceSheet, 'otherCurrent'))).toEqual(balance(27000, 51000, 47000, 31000))
  })

  it('収入金額合計では、借方の売上値引を引き、借方合計・貸方合計はそのまま足す', () => {
    const { incomeStatement } = build(createTrialBalanceYear(), ALL)
    // 売上高 0/0/500,000/500,000、売上値引 0/20,000/0/20,000、雑収入 0/0/10,000/10,000
    expect(amountsOf(accountRow(incomeStatement, TRIAL_ACCOUNT.salesDiscount))).toEqual(balance(0, 20000, 0, 20000))
    expect(amountsOf(totalRow(incomeStatement, 'income'))).toEqual(balance(0, 20000, 510000, 490000))
  })

  it('貸借がまとまりと同じ科目だけの合計は、そのまま足す', () => {
    const { balanceSheet, incomeStatement } = build(createTrialBalanceYear(), ALL)
    // 現金 0/518,000/233,000/285,000、普通預金 1,250,000/0/60,000/1,190,000
    expect(amountsOf(totalRow(balanceSheet, 'cash'))).toEqual(balance(1250000, 518000, 293000, 1475000))
    expect(amountsOf(totalRow(incomeStatement, 'expense'))).toEqual(balance(0, 65000, 0, 65000))
  })
})

describe('計算行（6章の式）', () => {
  it('貸借対照表の計算行の開始残高・終了残高が、表の式のとおりになる', () => {
    const { balanceSheet } = build(createTrialBalanceYear(), ALL)
    const endpoints = (name: string): [number, number] => {
      const amounts = formulaRow(balanceSheet, name).amounts
      return [amounts.opening, amounts.ending]
    }
    expect(endpoints('流動資産合計')).toEqual([1277000, 1506000])
    expect(endpoints('固定資産合計')).toEqual([195000, 195000])
    expect(endpoints('資産の部合計')).toEqual([1472000, 1701000])
    expect(endpoints('負債の部合計')).toEqual([0, 0])
    expect(endpoints(BLUE_INCOME_NAME)).toEqual([0, 229000])
    // 純資産の部合計 = 元入金 1,472,000 + 青色申告控除前所得 229,000
    const equity = totalRow(balanceSheet, 'equity').amounts
    expect([equity.opening, equity.ending]).toEqual([1472000, 1701000])
    expect(endpoints('負債・純資産の部合計')).toEqual([1472000, 1701000])
  })

  it('損益計算書の小計・売上原価・売上総損益・差引金額・青色申告控除前所得が、表の式のとおりになる', () => {
    const { incomeStatement } = build(createTrialBalanceYear(), ALL)
    const ending = (name: string): number => formulaRow(incomeStatement, name).amounts.ending
    // 小計 = 期首商品棚卸高 30,000 + 当期商品仕入高 200,000
    expect(ending('小計')).toBe(230000)
    // 売上原価 = 小計 230,000 − 期末商品棚卸高 40,000
    expect(ending('売上原価')).toBe(190000)
    // 売上総損益 = 収入金額合計 490,000 − 売上原価 190,000
    expect(ending('売上総損益')).toBe(300000)
    // 差引金額 = 売上総損益 300,000 − 経費合計 65,000
    expect(ending('差引金額')).toBe(235000)
    // 青色申告控除前所得 = 差引金額 235,000 + 繰戻額等合計 3,000 − 繰入額等合計 9,000
    expect(ending(BLUE_INCOME_NAME)).toBe(229000)
  })

  it('計算行の借方合計・貸方合計は、式に入る行の借方合計・貸方合計をそのまま足す', () => {
    const { balanceSheet, incomeStatement } = build(createTrialBalanceYear(), ALL)
    expect(amountsOf(formulaRow(balanceSheet, '流動資産合計'))).toEqual(balance(1277000, 569000, 340000, 1506000))
    expect(amountsOf(formulaRow(incomeStatement, '売上原価'))).toEqual(balance(0, 230000, 40000, 190000))
    // 収入金額合計 20,000/510,000、売上原価 230,000/40,000、経費合計 65,000/0、繰戻額等合計 0/3,000、繰入額等合計 9,000/0
    expect(amountsOf(formulaRow(incomeStatement, BLUE_INCOME_NAME))).toEqual(balance(0, 324000, 553000, 229000))
  })

  it('貸借対照表の青色申告控除前所得は、損益計算書の同じ行の4列を写す', () => {
    for (const period of [ALL, month(2), CLOSING]) {
      const { balanceSheet, incomeStatement } = build(createTrialBalanceYear(), period)
      expect(amountsOf(formulaRow(balanceSheet, BLUE_INCOME_NAME))).toEqual(amountsOf(formulaRow(incomeStatement, BLUE_INCOME_NAME)))
    }
  })
})

describe('資産の部合計と負債・純資産の部合計', () => {
  const periods: Period[] = [ALL, month(1), month(2), month(12), CLOSING]
  const books: [string, () => YearFile][] = [
    ['試算表の見本の帳簿', createTrialBalanceYear],
    ['元帳の見本の帳簿', createLedgerYear],
  ]

  for (const [bookName, createYear] of books) {
    for (const period of periods) {
      it(`${bookName}・${JSON.stringify(period)}で、終了残高の列が等しい`, () => {
        const { balanceSheet } = build(createYear(), period)
        expect(formulaRow(balanceSheet, '資産の部合計').amounts.ending).toBe(
          formulaRow(balanceSheet, '負債・純資産の部合計').amounts.ending,
        )
      })
    }
  }
})

describe('期間', () => {
  const periods: Period[] = [ALL, month(1), month(2), month(3), month(12), CLOSING]

  for (const period of periods) {
    it(`${JSON.stringify(period)}で、科目の行の4列が calculateBalances の値と同じになる`, () => {
      const year = createLedgerYear()
      const { balanceSheet, incomeStatement } = build(year, period)
      const rows = [...balanceSheet, ...incomeStatement]
      for (const result of calculateBalances(year, period)) {
        expect(amountsOf(accountRow(rows, result.accountId)), result.accountId).toEqual(result.balance)
      }
    })
  }

  it('2月の損益計算書は、年度の開始からの累計で、開始残高に1月の分が入る', () => {
    const { incomeStatement } = build(createTrialBalanceYear(), month(2))
    expect(amountsOf(totalRow(incomeStatement, 'income'))).toEqual(balance(490000, 0, 0, 490000))
    expect(amountsOf(totalRow(incomeStatement, 'expense'))).toEqual(balance(0, 65000, 0, 65000))
    // 決算整理の伝票は2月に入らない: 490,000 − 仕入 200,000 − 経費 65,000
    expect(amountsOf(formulaRow(incomeStatement, BLUE_INCOME_NAME)).ending).toBe(225000)
  })

  it('決算整理の期間では、決算整理の伝票だけが借方合計・貸方合計に入る', () => {
    const { incomeStatement } = build(createTrialBalanceYear(), CLOSING)
    expect(amountsOf(totalRow(incomeStatement, 'openingStock'))).toEqual(balance(0, 30000, 0, 30000))
    expect(amountsOf(totalRow(incomeStatement, 'income'))).toEqual(balance(490000, 0, 0, 490000))
    expect(amountsOf(formulaRow(incomeStatement, BLUE_INCOME_NAME))).toEqual(balance(225000, 39000, 43000, 229000))
  })
})

describe('白色申告', () => {
  it('両方の表で行の名前が「所得金額」になり、金額は青色申告と同じ', () => {
    const blueYear = createTrialBalanceYear()
    const blue = build(blueYear, ALL)
    const white = build({ ...createTrialBalanceYear(), filing: 'white' }, ALL)
    const rename = (rows: readonly TrialBalanceRow[]): TrialBalanceRow[] =>
      rows.map((row) => (row.type === 'formula' && row.name === BLUE_INCOME_NAME ? { ...row, name: WHITE_INCOME_NAME } : row))

    expect(white.balanceSheet).toEqual(rename(blue.balanceSheet))
    expect(white.incomeStatement).toEqual(rename(blue.incomeStatement))
    expect(formulaRow(white.balanceSheet, WHITE_INCOME_NAME).amounts.ending).toBe(229000)
    expect(formulaRow(white.incomeStatement, WHITE_INCOME_NAME).amounts.ending).toBe(229000)
    for (const rows of [white.balanceSheet, white.incomeStatement]) {
      expect(rows.some((row) => row.name === BLUE_INCOME_NAME)).toBe(false)
    }
    expect(white.preTaxIncome).toEqual(blue.preTaxIncome)
  })
})

describe('比率', () => {
  it('貸借対照表は資産の部合計の終了残高を100とした割合', () => {
    const { balanceSheet } = build(createTrialBalanceYear(), ALL)
    expect(formulaRow(balanceSheet, '資産の部合計').amounts.ratio).toBe(100)
    // 1,475,000 / 1,701,000 = 86.713…%
    expect(totalRow(balanceSheet, 'cash').amounts.ratio).toBe(86.71)
    // 9,000 / 1,701,000 = 0.529…%（貸方の科目も、科目の貸借の側をプラスとした終了残高で割る）
    expect(accountRow(balanceSheet, TRIAL_ACCOUNT.doubtfulAllowance).amounts.ratio).toBe(0.53)
    // 229,000 / 1,701,000 = 13.462…%
    expect(formulaRow(balanceSheet, BLUE_INCOME_NAME).amounts.ratio).toBe(13.46)
    expect(formulaRow(balanceSheet, '負債・純資産の部合計').amounts.ratio).toBe(100)
    // 0 / 1,701,000 = 0%
    expect(formulaRow(balanceSheet, '負債の部合計').amounts.ratio).toBe(0)
  })

  it('損益計算書は収入金額合計の終了残高を100とした割合', () => {
    const { incomeStatement } = build(createTrialBalanceYear(), ALL)
    expect(totalRow(incomeStatement, 'income').amounts.ratio).toBe(100)
    // 20,000 / 490,000 = 4.081…%
    expect(accountRow(incomeStatement, TRIAL_ACCOUNT.salesDiscount).amounts.ratio).toBe(4.08)
    // 190,000 / 490,000 = 38.775…%
    expect(formulaRow(incomeStatement, '売上原価').amounts.ratio).toBe(38.78)
    // 229,000 / 490,000 = 46.734…%
    expect(formulaRow(incomeStatement, BLUE_INCOME_NAME).amounts.ratio).toBe(46.73)
  })

  const boundaries: [string, number, number][] = [
    // 2,825 / 500,000 = 0.565%。割合を先に小数にして丸めると 0.56 になる
    ['小数点以下3桁目が5ちょうどの比率は切り上げる', 2825, 0.57],
    // 2,824 / 500,000 = 0.5648%
    ['小数点以下3桁目が5に届かない比率は切り捨てる', 2824, 0.56],
    // −2,825 / 500,000 = −0.565%。負のまま Math.round すると −0.56 になる
    ['負の比率は、絶対値を四捨五入してから符号を付ける', -2825, -0.57],
  ]

  for (const [title, ending, ratio] of boundaries) {
    it(title, () => {
      const { incomeStatement } = build(createRatioBoundaryYear(ending), ALL)
      expect(totalRow(incomeStatement, 'income').amounts.ending).toBe(500000)
      expect(accountRow(incomeStatement, MISC_EXPENSE_ID).amounts.ending).toBe(ending)
      expect(accountRow(incomeStatement, MISC_EXPENSE_ID).amounts.ratio).toBe(ratio)
    })
  }

  it('分母が0のときは null', () => {
    const year = { ...createTrialBalanceYear(), vouchers: [] }
    const { balanceSheet, incomeStatement } = build(year, ALL)
    for (const row of amountRows(incomeStatement)) {
      expect(row.amounts.ratio, labelOf(row)).toBeNull()
    }
    // 貸借対照表の分母（資産の部合計 1,472,000）は0ではない
    expect(formulaRow(balanceSheet, '資産の部合計').amounts.ratio).toBe(100)
  })

  it('比率のほかの列は、どの行も整数', () => {
    for (const period of [ALL, month(2), CLOSING]) {
      const { balanceSheet, incomeStatement } = build(createLedgerYear(), period)
      for (const row of amountRows([...balanceSheet, ...incomeStatement])) {
        const { opening, debitTotal, creditTotal, ending } = row.amounts
        expect([opening, debitTotal, creditTotal, ending].every(Number.isInteger), labelOf(row)).toBe(true)
      }
    }
  })
})

describe('行を隠す', () => {
  it('隠さないときは、動きの無い科目も出る', () => {
    const { balanceSheet } = build(createTrialBalanceYear(), ALL)
    expect(amountsOf(accountRow(balanceSheet, TRIAL_ACCOUNT.pettyCash))).toEqual(balance(0, 0, 0, 0))
  })

  it('visible が偽の科目は出さず、合計の行・計算行・見出しは隠さないときと同じ', () => {
    const hiddenIds: readonly string[] = [TRIAL_ACCOUNT.doubtfulAllowance, TRIAL_ACCOUNT.salesDiscount, ACCOUNT.rent]
    for (const period of [ALL, month(2), CLOSING]) {
      const shown = build(createTrialBalanceYear(), period)
      const hidden = build(withVisible(createTrialBalanceYear(), hiddenIds), period)
      for (const key of ['balanceSheet', 'incomeStatement'] as const) {
        const ids = hidden[key].flatMap((row) => (row.type === 'account' ? [row.accountId] : []))
        for (const id of hiddenIds) expect(ids).not.toContain(id)
        expect(hidden[key].filter((row) => row.type === 'account')).toEqual(
          shown[key].filter((row) => row.type === 'account' && !hiddenIds.includes(row.accountId)),
        )
        expect(nonAccountRows(hidden[key])).toEqual(nonAccountRows(shown[key]))
      }
      expect(hidden.preTaxIncome).toEqual(shown.preTaxIncome)
    }
  })

  it('取引のない科目を隠すと、4列がどれも0の科目だけを出さず、合計の行・計算行・見出しは隠さないときと同じ', () => {
    for (const period of [ALL, month(3), CLOSING]) {
      const year = createTrialBalanceYear()
      const shown = build(year, period, false)
      const hidden = build(year, period, true)
      for (const key of ['balanceSheet', 'incomeStatement'] as const) {
        const isInactive = (row: TrialBalanceRow): boolean =>
          row.type === 'account' && Object.values(amountsOf(row)).every((value) => value === 0)
        expect(hidden[key].filter((row) => row.type === 'account')).toEqual(
          shown[key].filter((row) => row.type === 'account' && !isInactive(row)),
        )
        expect(nonAccountRows(hidden[key])).toEqual(nonAccountRows(shown[key]))
      }
      expect(hidden.preTaxIncome).toEqual(shown.preTaxIncome)
    }
  })

  it('取引のない科目を隠しても、終了残高が0でも借方・貸方の記入がある科目と、期間内に記入が無くても残高がある科目は出る', () => {
    const { balanceSheet } = build(createTrialBalanceYear(), ALL, true)
    // 仮払金: 0/8,000/8,000/0
    expect(amountsOf(accountRow(balanceSheet, TRIAL_ACCOUNT.suspensePayment))).toEqual(balance(0, 8000, 8000, 0))
    expect(balanceSheet.some((row) => row.type === 'account' && row.accountId === TRIAL_ACCOUNT.pettyCash)).toBe(false)

    const march = build(createTrialBalanceYear(), month(3), true)
    // 工具器具備品: 3月に記入は無いが、開始残高・終了残高は 195,000
    expect(amountsOf(accountRow(march.balanceSheet, ACCOUNT.equipment))).toEqual(balance(195000, 0, 0, 195000))
  })
})

describe('青色申告控除前所得の取り出し', () => {
  it('preTaxIncome は、損益計算書の青色申告控除前所得の行の4列と同じ', () => {
    for (const period of [ALL, month(2), CLOSING]) {
      const { incomeStatement, preTaxIncome } = build(createTrialBalanceYear(), period)
      expect(preTaxIncome).toEqual(amountsOf(formulaRow(incomeStatement, BLUE_INCOME_NAME)))
    }
    expect(build(createTrialBalanceYear(), ALL).preTaxIncome.ending).toBe(229000)
  })
})

describe('入力途中の伝票', () => {
  it('入力途中の伝票を足しても、試算表の結果は変わらない', () => {
    for (const period of [ALL, month(1), month(12), CLOSING]) {
      const year = createTrialBalanceYear()
      const withDrafts: YearFile = {
        ...createTrialBalanceYear(),
        vouchers: [
          ...createTrialBalanceYear().vouchers,
          createDraftVoucher('v_d1a2b3c4d5e6', 13, '2024-01-12', false),
          createDraftVoucher('v_d2a2b3c4d5e6', 14, '2024-12-31', false),
          createDraftVoucher('v_d3a2b3c4d5e6', 15, '2024-12-31', true),
          createDraftVoucher('v_d4a2b3c4d5e6', 30, null, false),
        ],
      }
      expect(build(withDrafts, period)).toEqual(build(year, period))
    }
  })
})

describe('引数', () => {
  it('年度のデータを書き換えない', () => {
    const year = createLedgerYear()
    const before = structuredClone(year)
    build(year, ALL, true)
    build(year, CLOSING, false)
    expect(year).toEqual(before)
  })
})
