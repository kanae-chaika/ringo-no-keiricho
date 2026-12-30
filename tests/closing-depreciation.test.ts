import { describe, expect, it } from 'vitest'
import { calculateDepreciation, initialOpeningBookValue, openingBookValueGaps } from '@core/closing'
import type { Asset } from '@core/model'

// 減価償却費の計算（要件定義.md 5.7、保存形式.md 4.6、order の AC7 と、人の回答で決まったこと1・6）。
// 確かめた国税庁の資料:
//   定額法の式・計算例・月割り: https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2106.htm （タックスアンサー No.2106）
//   その月を1か月と数えること・1円まで償却すること・償却率の表: https://www.nta.go.jp/taxes/shiraberu/shinkoku/tebiki/2025/pdf/037.pdf
//   償却費の1円未満を切り上げること: https://www.keisan.nta.go.jp/r7yokuaru/aoiroshinkoku/hitsuyokeihi/genkashokyakuhi/hasushori.html
// 経費に入る額（今期の償却費 × 事業割合）の1円未満を切り上げ、事業主貸を残りにすることは、人の回答で決まったこと（国税庁の資料では確かめられていない）。

type Values = Parameters<typeof calculateDepreciation>[0]

// 事業割合100%で、期首の帳簿価額が取得価額の資産（年度の中に取得したもの）
function acquiredInYear(acquiredOn: string, cost: number, usefulLife: number): Values {
  return { acquiredOn, cost, usefulLife, businessPercent: 100, openingBookValue: cost }
}

describe('定額法（国税庁 No.2106 の計算例: 取得価額100万円・耐用年数10年・償却率0.100）', () => {
  // 2020年1月に取得したとして、年ごとに、期首の帳簿価額を前の年の期末にして計算する
  function yearlyDepreciation(years: number): { depreciation: number; closingBookValue: number }[] {
    const results: { depreciation: number; closingBookValue: number }[] = []
    let openingBookValue = 1000000
    for (let index = 0; index < years; index++) {
      const result = calculateDepreciation({ acquiredOn: '2020-01-10', cost: 1000000, usefulLife: 10, businessPercent: 100, openingBookValue }, 2020 + index)
      results.push({ depreciation: result.depreciation, closingBookValue: result.closingBookValue })
      openingBookValue = result.closingBookValue
    }
    return results
  }

  it('1年目から9年目は100,000円、10年目は99,999円（期首の帳簿価額 − 1円）で、1円が残る', () => {
    const results = yearlyDepreciation(10)

    expect(results.map((result) => result.depreciation)).toEqual([100000, 100000, 100000, 100000, 100000, 100000, 100000, 100000, 100000, 99999])
    expect(results.map((result) => result.closingBookValue)).toEqual([900000, 800000, 700000, 600000, 500000, 400000, 300000, 200000, 100000, 1])
  })

  it('償却が済んだあとの年（11年目）は0円で、1円のまま', () => {
    expect(yearlyDepreciation(11)[10]).toEqual({ depreciation: 0, closingBookValue: 1 })
  })
})

describe('年の途中に取得した資産の月割り（取得した月を1か月と数える）', () => {
  it.each([
    // 360,000 × 0.200 × 月数 ÷ 12
    ['1月', '2026-01-31', 72000],
    ['5月（5月から12月の8か月）', '2026-05-20', 48000],
    ['12月（1か月）', '2026-12-31', 6000],
  ])('%sに取得した360,000円・5年の資産', (_label, acquiredOn, depreciation) => {
    const result = calculateDepreciation(acquiredInYear(acquiredOn, 360000, 5), 2026)

    expect(result.depreciation).toBe(depreciation)
    expect(result.closingBookValue).toBe(360000 - depreciation)
  })

  it('取得日が年度より前の資産は、取得した月に関わらず12か月分', () => {
    const result = calculateDepreciation({ acquiredOn: '2025-12-20', cost: 360000, usefulLife: 5, businessPercent: 100, openingBookValue: 354000 }, 2026)

    expect(result.depreciation).toBe(72000)
    expect(result.closingBookValue).toBe(282000)
  })
})

describe('今期の償却費の1円未満は切り上げ', () => {
  it.each([
    // 100,001 × 0.334 = 33,400.334
    ['割り切れない償却率', '2026-01-10', 100001, 3, 33401],
    // 100,000 × 0.143 × 2 ÷ 12 = 2,383.33…（四捨五入なら 2,383）
    ['割り切れない月割り', '2026-11-05', 100000, 7, 2384],
    // 192,000 × 0.334 = 64,128 ちょうど（192000 * 0.334 を浮動小数で計算して切り上げると、64,129 になる）
    ['ちょうど割り切れる金額', '2026-01-10', 192000, 3, 64128],
  ])('%s', (_label, acquiredOn, cost, usefulLife, depreciation) => {
    expect(calculateDepreciation(acquiredInYear(acquiredOn, cost, usefulLife), 2026).depreciation).toBe(depreciation)
  })
})

describe('期首の帳簿価額を手で修正した資産', () => {
  // 2023-04-10 取得、240,000円、4年（0.250）。取得日から計算した2026年の期首は 75,000
  const base = { acquiredOn: '2023-04-10', cost: 240000, usefulLife: 4, businessPercent: 100 }

  it('今期の償却費は 取得価額 × 償却率 のままで、期末は修正した期首から引く', () => {
    expect(calculateDepreciation({ ...base, openingBookValue: 100000 }, 2026)).toMatchObject({ depreciation: 60000, closingBookValue: 40000 })
  })

  it('期首が 取得価額 × 償却率 以下なら、期首 − 1円 で止める', () => {
    expect(calculateDepreciation({ ...base, openingBookValue: 60000 }, 2026)).toMatchObject({ depreciation: 59999, closingBookValue: 1 })
    expect(calculateDepreciation({ ...base, openingBookValue: 1 }, 2026)).toMatchObject({ depreciation: 0, closingBookValue: 1 })
  })
})

describe('事業割合のある資産の、経費に入る額と事業主貸', () => {
  // 期首を償却費 + 1円にして、今期の償却費をその金額にする（1,000,000円・10年の資産の最後の年）
  function amountsOf(depreciation: number, businessPercent: number) {
    const result = calculateDepreciation({ acquiredOn: '2015-01-10', cost: 1000000, usefulLife: 10, businessPercent, openingBookValue: depreciation + 1 }, 2026)
    expect(result.depreciation).toBe(depreciation)
    return [result.expense, result.ownerDraw]
  }

  it.each([
    // 60,000 × 85% = 51,000
    [60000, 85, 51000, 9000],
    // 10,001 × 85% = 8,500.85
    [10001, 85, 8501, 1500],
    // 10,001 × 30% = 3,000.3（四捨五入なら 3,000）
    [10001, 30, 3001, 7000],
    // 1,400 × 55% = 770 ちょうど（1400 * (55 / 100) を浮動小数で計算して切り上げると、771 になる）
    [1400, 55, 770, 630],
    [60000, 100, 60000, 0],
    [60000, 0, 0, 60000],
  ])('償却費 %i円・事業割合 %i%% → 経費 %i円、事業主貸 %i円（経費は切り上げ、事業主貸は残り）', (depreciation, businessPercent, expense, ownerDraw) => {
    expect(amountsOf(depreciation, businessPercent)).toEqual([expense, ownerDraw])
  })
})

describe('期首の帳簿価額の初めの値（取得日・取得価額・耐用年数から、定額法で年ごとに計算する）', () => {
  it.each([
    // 2023年: 240,000 × 0.250 × 9 ÷ 12 = 45,000。そのあとは毎年 60,000
    [2024, 195000],
    [2025, 135000],
    [2026, 75000],
    [2027, 15000],
    // 2027年は 15,000 − 1 = 14,999 を償却して、1円が残る
    [2028, 1],
    [2029, 1],
  ])('2023-04-10 取得・240,000円・4年の資産の、%i年の期首', (year, expected) => {
    expect(initialOpeningBookValue({ acquiredOn: '2023-04-10', cost: 240000, usefulLife: 4 }, year)).toBe(expected)
  })

  it('国税庁の計算例の資産は、10年目の期首が100,000円、11年目の期首が1円', () => {
    const values = { acquiredOn: '2020-01-10', cost: 1000000, usefulLife: 10 }

    expect(initialOpeningBookValue(values, 2029)).toBe(100000)
    expect(initialOpeningBookValue(values, 2030)).toBe(1)
  })

  it('取得日が年度の中の資産は、取得価額', () => {
    expect(initialOpeningBookValue({ acquiredOn: '2026-05-20', cost: 360000, usefulLife: 5 }, 2026)).toBe(360000)
  })
})

describe('前の年の期末と、この年度の期首がずれた資産', () => {
  function asset(id: string, name: string, openingBookValue: number, closingBookValue: number): Asset {
    return {
      id,
      name,
      accountId: 'k_032',
      acquiredOn: '2023-04-10',
      cost: 240000,
      method: 'straightLine',
      assetType: 'computer',
      usefulLife: 4,
      rate: 0.25,
      businessPercent: 85,
      openingBookValue,
      depreciation: openingBookValue - closingBookValue,
      closingBookValue,
      disposedOn: null,
    }
  }
  const PC = 'e_aaaaaaaaaaaa'
  const CAMERA = 'e_bbbbbbbbbbbb'
  const DESK = 'e_cccccccccccc'

  it('同じ ID の資産で、前の年の期末とこの年度の期首が違うものを、この年度の名前と前の年の期末の金額で返す', () => {
    const previous = [asset(PC, '前の名前のパソコン', 195000, 135000)]
    const current = [asset(PC, 'ノートパソコン', 140000, 80000)]

    expect(openingBookValueGaps(current, previous)).toEqual([{ assetId: PC, name: 'ノートパソコン', previousClosingBookValue: 135000 }])
  })

  it('同じなら返さない', () => {
    expect(openingBookValueGaps([asset(PC, 'ノートパソコン', 135000, 75000)], [asset(PC, 'ノートパソコン', 195000, 135000)])).toEqual([])
  })

  it('前の年に同じ ID が無い資産と、この年度に無い前の年の資産は返さない', () => {
    const previous = [asset(CAMERA, '架空のカメラ', 200000, 140000)]
    const current = [asset(PC, 'ノートパソコン', 240000, 180000)]

    expect(openingBookValueGaps(current, previous)).toEqual([])
  })

  it('ずれた資産が2つなら、この年度の資産の並びの順に2つ返す', () => {
    const previous = [asset(PC, 'ノートパソコン', 195000, 135000), asset(CAMERA, '架空のカメラ', 200000, 140000), asset(DESK, '架空の机', 100000, 90000)]
    const current = [asset(DESK, '架空の机', 80000, 70000), asset(CAMERA, '架空のカメラ', 140000, 80000), asset(PC, 'ノートパソコン', 130000, 70000)]

    expect(openingBookValueGaps(current, previous)).toEqual([
      { assetId: DESK, name: '架空の机', previousClosingBookValue: 90000 },
      { assetId: PC, name: 'ノートパソコン', previousClosingBookValue: 135000 },
    ])
  })
})
