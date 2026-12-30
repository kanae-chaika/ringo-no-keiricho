import { describe, expect, it } from 'vitest'
import { buildTrialBalance, buildYearlyTrend } from '@core/ledger'
import type { TrialBalanceRow } from '@core/ledger'
import type { Voucher, YearFile } from '@core/model'
import { withLastVoucherNo } from './fixtures/lastVoucherNo'
import { createDraftVoucher } from './fixtures/ledgerBook'
import { ACCOUNT } from './fixtures/sampleBook'
import { TRIAL_ACCOUNT, createTrialBalanceYear } from './fixtures/trialBalanceBook'

// 年間推移試算表の計算（Issue 旧#52、要件定義.md 5.6、docs/design/SuiiBS.dc.html・Suii.dc.html）。
// 貸借対照表は、開始残高・各月の終わりの残高・決算整理後の残高。損益計算書は、各月の増減・決算整理の増減・1年の合計。
// まだ入力のない月（確定した、決算整理でない伝票がある最後の月より後）は null（画面では空欄）。
// 金額の期待値は tests/fixtures/trialBalanceBook.ts の伝票から手で計算したもの:
//   1月: 売上高 500,000、売上値引 20,000、雑収入 10,000、商品仕入高 200,000（どれも現金）
//   2月: 地代家賃 60,000（普通預金から）、消耗品費 5,000、仮払金の出し入れ 8,000
//   決算整理: 期首商品棚卸高 30,000、期末商品棚卸高 40,000、貸倒引当金繰入 9,000、貸倒引当金戻入 3,000

type YearlyTrend = ReturnType<typeof buildYearlyTrend>
type BalanceSheetRow = YearlyTrend['balanceSheet'][number]
type IncomeStatementRow = YearlyTrend['incomeStatement'][number]
type AmountRow<Row extends { type: string }> = Exclude<Row, { type: 'heading' }>

const BLUE_INCOME_NAME = '青色申告控除前所得'
const WHITE_INCOME_NAME = '所得金額'

// 1月から並べた金額の後ろを、12月まで null で埋める
function monthsOf(...filled: number[]): (number | null)[] {
  return [...filled, ...Array<null>(12 - filled.length).fill(null)]
}

// 名前がその行（見出しの行を除く）。同じ名前の行が2つある（勘定科目と合計の「期首商品棚卸高」など）ときは失敗させる
function amountRow<Row extends { type: string; name: string }>(rows: readonly Row[], name: string): AmountRow<Row> {
  const found = rows.filter((row) => row.type !== 'heading' && row.name === name)
  if (found.length !== 1) throw new Error(`「${name}」の行が${found.length}件あります`)
  return found[0] as AmountRow<Row>
}

function amountRows<Row extends { type: string }>(rows: readonly Row[]): AmountRow<Row>[] {
  return rows.filter((row): row is AmountRow<Row> => row.type !== 'heading')
}

// 行の種類と、行を見分ける値（勘定科目は id、集計先の合計は key、見出しと計算行は名前）。合計残高試算表の行と同じ形で比べる
function labelOf(row: TrialBalanceRow | BalanceSheetRow | IncomeStatementRow): string {
  switch (row.type) {
    case 'heading':
      return `heading:${row.name}`
    case 'account':
      return `account:${row.accountId}:${row.name}`
    case 'total':
      return `total:${row.key}:${row.name}`
    case 'formula':
      return `formula:${row.key}:${row.name}`
  }
}

// 合計残高試算表の画面の初めの状態（全期間・取引のない勘定科目を隠す）
function trialBalanceOf(year: YearFile) {
  return buildTrialBalance(year, { period: { type: 'all' }, isInactiveHidden: true })
}

function confirmedVoucher(id: string, no: number, date: string, debitId: string, creditId: string, amount: number): Voucher {
  return {
    id,
    no,
    date,
    closing: false,
    kind: 'transfer',
    draft: false,
    origin: null,
    lines: [
      {
        debit: { accountId: debitId, accountName: debitId, subAccountId: null, subAccountName: null, amount },
        credit: { accountId: creditId, accountName: creditId, subAccountId: null, subAccountName: null, amount },
        text: '年間推移試算表の見本',
      },
    ],
    createdAt: '2024-12-01T10:00:00+09:00',
    enteredAt: '2024-12-01T10:00:00+09:00',
    businessPercent: null,
    updatedAt: '2024-12-01T10:00:00+09:00',
  }
}

function withVouchers(year: YearFile, vouchers: Voucher[]): YearFile {
  return withLastVoucherNo({ ...year, vouchers: [...year.vouchers, ...vouchers] })
}

describe('貸借対照表', () => {
  it('勘定科目の行は、開始残高・各月の終わりの残高・決算整理後の残高', () => {
    const rows = buildYearlyTrend(createTrialBalanceYear()).balanceSheet

    expect(amountRow(rows, '現金').amounts).toEqual({ opening: 0, months: monthsOf(290000, 285000), closing: 285000 })
    expect(amountRow(rows, '普通預金').amounts).toEqual({ opening: 1250000, months: monthsOf(1250000, 1190000), closing: 1190000 })
    // 決算整理の列は、決算整理の増減（10,000）ではなく、決算整理後の残高
    expect(amountRow(rows, '商品').amounts).toEqual({ opening: 30000, months: monthsOf(30000, 30000), closing: 40000 })
    expect(amountRow(rows, '貸倒引当金').amounts).toEqual({ opening: 3000, months: monthsOf(3000, 3000), closing: 9000 })
  })

  it('合計の行と計算の行も、同じ列の意味で出す', () => {
    const rows = buildYearlyTrend(createTrialBalanceYear()).balanceSheet

    expect(amountRow(rows, '資産の部合計').amounts).toEqual({ opening: 1472000, months: monthsOf(1762000, 1697000), closing: 1701000 })
    expect(amountRow(rows, BLUE_INCOME_NAME).amounts).toEqual({ opening: 0, months: monthsOf(290000, 225000), closing: 229000 })
  })

  it('勘定科目の行は、元帳へたどる勘定科目の ID を持つ', () => {
    const rows = buildYearlyTrend(createTrialBalanceYear()).balanceSheet

    expect(amountRow(rows, '現金')).toMatchObject({ type: 'account', accountId: ACCOUNT.cash })
    expect(amountRow(rows, '商品')).toMatchObject({ type: 'account', accountId: TRIAL_ACCOUNT.merchandise })
  })
})

describe('損益計算書', () => {
  it('勘定科目の行は、各月の増減（年度の開始からの累計ではない）・決算整理の増減・1年の合計', () => {
    const rows = buildYearlyTrend(createTrialBalanceYear()).incomeStatement

    // 2月の売上高は、1月からの累計（500,000）ではなく、2月の増減（0）
    expect(amountRow(rows, '売上高').amounts).toEqual({ months: monthsOf(500000, 0), closing: 0, total: 500000 })
    expect(amountRow(rows, '地代家賃').amounts).toEqual({ months: monthsOf(0, 60000), closing: 0, total: 60000 })
    expect(amountRow(rows, '貸倒引当金繰入').amounts).toEqual({ months: monthsOf(0, 0), closing: 9000, total: 9000 })
  })

  it('合計の行と計算の行も、各月の増減・決算整理の増減・1年の合計', () => {
    const rows = buildYearlyTrend(createTrialBalanceYear()).incomeStatement

    expect(amountRow(rows, '収入金額合計').amounts).toEqual({ months: monthsOf(490000, 0), closing: 0, total: 490000 })
    // 1月 490,000 − 200,000、2月 −65,000、決算整理 −30,000 + 40,000 − 9,000 + 3,000
    expect(amountRow(rows, BLUE_INCOME_NAME).amounts).toEqual({ months: monthsOf(290000, -65000), closing: 4000, total: 229000 })
  })

  it('見出しの行は、名前だけを持つ', () => {
    const rows = buildYearlyTrend(createTrialBalanceYear()).incomeStatement

    expect(rows[0]).toEqual({ type: 'heading', name: '収入金額' })
  })
})

describe('合計残高試算表と一致する', () => {
  it('貸借対照表は、行の並びと、全部の行の開始残高・期末の残高が、全期間の合計残高試算表と同じ', () => {
    const year = createTrialBalanceYear()
    const expected = trialBalanceOf(year).balanceSheet

    const rows = buildYearlyTrend(year).balanceSheet

    expect(rows.map(labelOf)).toEqual(expected.map(labelOf))
    expect(amountRows(rows).map((row) => [row.name, row.amounts.opening, row.amounts.closing])).toEqual(
      amountRows(expected).map((row) => [row.name, row.amounts.opening, row.amounts.ending]),
    )
  })

  it('損益計算書は、行の並びと、全部の行の1年の合計が、全期間の合計残高試算表と同じ', () => {
    const year = createTrialBalanceYear()
    const expected = trialBalanceOf(year).incomeStatement

    const rows = buildYearlyTrend(year).incomeStatement

    expect(rows.map(labelOf)).toEqual(expected.map(labelOf))
    expect(amountRows(rows).map((row) => [row.name, row.amounts.total])).toEqual(amountRows(expected).map((row) => [row.name, row.amounts.ending]))
  })

  it('損益計算書のどの行も、各月と決算整理を足すと、1年の合計になる', () => {
    const rows = amountRows(buildYearlyTrend(createTrialBalanceYear()).incomeStatement)

    const sums = rows.map((row) => [row.name, row.amounts.months.reduce<number>((sum, value) => sum + (value ?? 0), 0) + row.amounts.closing])
    expect(sums).toEqual(rows.map((row) => [row.name, row.amounts.total]))
  })
})

describe('まだ入力のない月', () => {
  it('最後に入力のある月（2月）より後は、どの行も空。決算整理の伝票の日付（12月31日）は、月に数えない', () => {
    const trend = buildYearlyTrend(createTrialBalanceYear())

    for (const row of [...amountRows(trend.balanceSheet), ...amountRows(trend.incomeStatement)]) {
      expect(row.amounts.months.map((value) => value === null), `「${row.name}」の行`).toEqual([false, false, ...Array<boolean>(10).fill(true)])
    }
  })

  it('途中に伝票の無い月（3月）も、後の月（4月）に入力があれば金額を出す。入力途中の伝票の月（5月）は数えない', () => {
    const year = withVouchers(createTrialBalanceYear(), [
      confirmedVoucher('v_y4a2b3c4d5e6', 13, '2024-04-05', ACCOUNT.cash, ACCOUNT.sales, 1000),
      createDraftVoucher('v_ydraftaaaaaa', 99, '2024-05-10', false),
    ])

    const trend = buildYearlyTrend(year)

    expect(amountRow(trend.balanceSheet, '現金').amounts.months).toEqual(monthsOf(290000, 285000, 285000, 286000))
    expect(amountRow(trend.incomeStatement, '売上高').amounts.months).toEqual(monthsOf(500000, 0, 0, 1000))
    expect(amountRow(trend.incomeStatement, '地代家賃').amounts.months).toEqual(monthsOf(0, 60000, 0, 0))
  })

  it('決算整理でない確定した伝票が1つも無ければ、全部の月が空で、開始残高・決算整理・合計は出す', () => {
    const base = createTrialBalanceYear()
    const year = withLastVoucherNo({ ...base, vouchers: base.vouchers.filter((voucher) => voucher.closing) })

    const trend = buildYearlyTrend(year)

    expect(amountRow(trend.balanceSheet, '普通預金').amounts).toEqual({ opening: 1250000, months: monthsOf(), closing: 1250000 })
    expect(amountRow(trend.balanceSheet, '商品').amounts).toEqual({ opening: 30000, months: monthsOf(), closing: 40000 })
    expect(amountRow(trend.incomeStatement, '貸倒引当金繰入').amounts).toEqual({ months: monthsOf(), closing: 9000, total: 9000 })
  })
})

describe('入力途中の伝票', () => {
  it('金額にも、入力のある月にも入れない（3月の入力途中の伝票があっても、無いときと同じ結果）', () => {
    const base = createTrialBalanceYear()
    // 入力途中の伝票は、普通預金 / 売上高 7,000 と、未払金 / 現金 900
    const year = withVouchers(base, [createDraftVoucher('v_ydraftaaaaaa', 99, '2024-03-10', false)])

    expect(buildYearlyTrend(year)).toEqual(buildYearlyTrend(base))
  })
})

describe('白色申告の年度', () => {
  it('損益計算書の最後の行と、貸借対照表の行の名前は「所得金額」', () => {
    const trend = buildYearlyTrend({ ...createTrialBalanceYear(), filing: 'white' })

    expect(trend.incomeStatement.at(-1)).toMatchObject({ type: 'formula', name: WHITE_INCOME_NAME, amounts: { total: 229000 } })
    expect(amountRow(trend.balanceSheet, WHITE_INCOME_NAME).amounts.closing).toBe(229000)
    const names = [...trend.balanceSheet, ...trend.incomeStatement].map((row) => row.name)
    expect(names.filter((name) => name === BLUE_INCOME_NAME)).toEqual([])
  })
})

// 帳簿の科目の ID が、テストの想定どおりか（fixture の取り違えを先に見つける）
describe('架空の帳簿', () => {
  it('使う勘定科目がある', () => {
    const year = createTrialBalanceYear()
    expect(year.accounts.find((account) => account.id === ACCOUNT.cash)?.name).toBe('現金')
    expect(year.accounts.find((account) => account.id === TRIAL_ACCOUNT.merchandise)?.name).toBe('商品')
  })
})
