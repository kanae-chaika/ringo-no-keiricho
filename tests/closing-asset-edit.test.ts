import { describe, expect, it } from 'vitest'
import { assetAmounts, assetValuesRejections, depreciationMonths, editAssets, isAssetAccount, rateOfUsefulLife, rebuildDepreciationVouchers, splitByBusinessPercent, straightLineRate, suggestedOpeningBookValue } from '@core/closing'
import type { AssetValues } from '@core/closing'
import type { Asset, Voucher, YearFile } from '@core/model'
import { ACCOUNT, createSampleYear } from './fixtures/sampleBook'

// 資産の値の検査と、入力欄が使う計算、減価償却の伝票の作り直し（要件定義.md 5.7、保存形式.md 4.6、Issue 旧#58）。
// store を通した動きは tests/app/ledger-assets.test.ts、金額の境界は tests/closing-depreciation.test.ts で確かめる。
// 確かめた国税庁の資料:
//   定額法の償却率の表（2〜50年）: https://www.nta.go.jp/taxes/shiraberu/shinkoku/tebiki/2025/pdf/037.pdf の5ページ
//   2007年3月31日以前に取得した資産は旧定額法: https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2100.htm

// 見本の帳簿（2024年）。資産はノートパソコン1つ（2023-04-10 取得、240,000円、4年、事業割合85%、期首 195,000・償却費 60,000・期末 135,000）
const YEAR = createSampleYear()
const ASSET_ID = 'e_7c3v9n5m1x2k'

// 年度の中（2024-05-20）に取得した、360,000円・5年・事業割合80%の資産
function values(patch: Partial<AssetValues> = {}): AssetValues {
  return { name: 'デジタルカメラ', accountId: ACCOUNT.equipment, acquiredOn: '2024-05-20', cost: 360000, assetType: 'camera', usefulLife: 5, businessPercent: 80, openingBookValue: 360000, ...patch }
}

function context() {
  let voucherCount = 0
  return { at: '2025-01-10T09:30:00+09:00', newVoucherId: () => `v_new${String(++voucherCount).padStart(9, '0')}`, newAssetId: () => 'e_newasset0001' }
}

function depreciationVouchers(year: Pick<YearFile, 'vouchers'> | { vouchers: readonly unknown[] }) {
  return (year.vouchers as Voucher[]).filter((voucher) => voucher.kind === 'depreciation')
}

describe('定額法の償却率（国税庁の表）', () => {
  it.each([
    [2, 0.5],
    [3, 0.334],
    [6, 0.167],
    [9, 0.112],
    [13, 0.077],
    [26, 0.039],
    [27, 0.038],
    [36, 0.028],
    [37, 0.028],
    [50, 0.02],
  ])('耐用年数 %i年は %f', (usefulLife, rate) => {
    expect(straightLineRate(usefulLife)).toBe(rate)
    expect(rateOfUsefulLife(usefulLife)).toBe(rate)
  })

  it('2年から50年までの、どの年数にも償却率があり、年数が長いほど大きくならない', () => {
    const rates = Array.from({ length: 49 }, (_, index) => straightLineRate(index + 2))

    expect(rates.every((rate, index) => rate > 0 && (index === 0 || rate <= rates[index - 1]))).toBe(true)
  })

  it('表にない年数（1年・51年・小数）は、償却率が無い', () => {
    expect(rateOfUsefulLife(1)).toBeNull()
    expect(rateOfUsefulLife(51)).toBeNull()
    expect(rateOfUsefulLife(4.5)).toBeNull()
    expect(rateOfUsefulLife(Number.NaN)).toBeNull()
    expect(() => straightLineRate(51)).toThrow()
  })
})

describe('その年度に償却する月数', () => {
  it('年度の中に取得した資産は、取得した月から12月まで。年度より前に取得した資産は12か月', () => {
    expect(depreciationMonths('2024-01-31', 2024)).toBe(12)
    expect(depreciationMonths('2024-05-20', 2024)).toBe(8)
    expect(depreciationMonths('2024-12-31', 2024)).toBe(1)
    expect(depreciationMonths('2023-12-31', 2024)).toBe(12)
  })

  it('年度より後の取得日は、プログラムの誤りとして例外', () => {
    expect(() => depreciationMonths('2025-01-01', 2024)).toThrow()
  })
})

describe('経費に入る額と事業主貸', () => {
  it('経費に入る額の1円未満を切り上げ、事業主貸は残り', () => {
    // 14,999 × 85% = 12,749.15
    expect(splitByBusinessPercent(14999, 85)).toEqual({ expense: 12750, ownerDraw: 2249 })
    expect(splitByBusinessPercent(60000, 100)).toEqual({ expense: 60000, ownerDraw: 0 })
    expect(splitByBusinessPercent(60000, 0)).toEqual({ expense: 0, ownerDraw: 60000 })
  })
})

describe('資産の値の検査', () => {
  it('決まりに合った値は、理由が無い', () => {
    expect(assetValuesRejections(values(), YEAR)).toEqual([])
  })

  it.each([
    ['名前が空', { name: '' }, 'emptyName'],
    ['名前が空白だけ', { name: '　 ' }, 'emptyName'],
    ['名前の先頭が式の記号', { name: '=カメラ' }, 'leadingFormulaSymbol'],
    ['一覧に無い勘定科目', { accountId: 'k_none' }, 'invalidAccount'],
    ['経費の勘定科目', { accountId: ACCOUNT.supplies }, 'invalidAccount'],
    ['実際にない取得日', { acquiredOn: '2024-02-30' }, 'invalidAcquiredOn'],
    ['空の取得日', { acquiredOn: '' }, 'invalidAcquiredOn'],
    ['2007年3月31日の取得日', { acquiredOn: '2007-03-31', openingBookValue: 1 }, 'acquiredTooEarly'],
    ['年度より後の取得日', { acquiredOn: '2025-01-01' }, 'acquiredAfterYear'],
    ['0円の取得価額', { cost: 0 }, 'invalidCost'],
    ['上限を超える取得価額', { cost: 100_000_000_000 }, 'invalidCost'],
    ['数でない取得価額', { cost: Number.NaN }, 'invalidCost'],
    ['1年の耐用年数', { usefulLife: 1 }, 'invalidUsefulLife'],
    ['51年の耐用年数', { usefulLife: 51 }, 'invalidUsefulLife'],
    ['−1の事業割合', { businessPercent: -1 }, 'invalidPercent'],
    ['101の事業割合', { businessPercent: 101 }, 'invalidPercent'],
    ['小数の事業割合', { businessPercent: 50.5 }, 'invalidPercent'],
  ] as const)('%sは、その理由だけを返す', (_label, patch, reason) => {
    expect(assetValuesRejections(values(patch), YEAR)).toEqual([reason])
  })

  it('決まりに合わない点が2つあれば、2つとも返す', () => {
    expect(assetValuesRejections(values({ name: '', usefulLife: 51 }), YEAR)).toEqual(['emptyName', 'invalidUsefulLife'])
  })

  it('期首の帳簿価額は、取得日が年度より前の資産でだけ調べる（1円から取得価額まで）', () => {
    const before = { acquiredOn: '2023-04-10', cost: 240000, usefulLife: 4 }

    expect(assetValuesRejections(values({ ...before, openingBookValue: 0 }), YEAR)).toEqual(['invalidOpeningBookValue'])
    expect(assetValuesRejections(values({ ...before, openingBookValue: 240001 }), YEAR)).toEqual(['invalidOpeningBookValue'])
    expect(assetValuesRejections(values({ ...before, openingBookValue: 1000.5 }), YEAR)).toEqual(['invalidOpeningBookValue'])
    expect(assetValuesRejections(values({ ...before, openingBookValue: 1 }), YEAR)).toEqual([])
    expect(assetValuesRejections(values({ ...before, openingBookValue: 240000 }), YEAR)).toEqual([])
    // 年度の中に取得した資産は、期首を取得価額にするので、渡された値を調べない
    expect(assetValuesRejections(values({ openingBookValue: 0 }), YEAR)).toEqual([])
  })

  it('2007年4月1日の取得日は通す', () => {
    expect(assetValuesRejections(values({ acquiredOn: '2007-04-01', usefulLife: 50, openingBookValue: 1 }), YEAR)).toEqual([])
  })

  it('資産の勘定科目に選べるのは、固定資産・繰延資産の勘定科目。減価償却累計額は選べない', () => {
    const selectable = YEAR.accounts.filter(isAssetAccount)

    expect(selectable.map((account) => account.name)).toEqual(expect.arrayContaining(['建物', '車両運搬具', '工具器具備品', '電話加入権', '敷金']))
    expect(selectable.some((account) => account.role === 'accumulatedDepreciation')).toBe(false)
    expect(selectable.every((account) => ['tangible', 'intangible', 'investment', 'deferred'].includes(account.category))).toBe(true)
  })
})

describe('入力欄が使う計算', () => {
  it('期首の帳簿価額の初めの値は、取得日・取得価額・耐用年数が決まりに合う間だけ出る', () => {
    // 2023年に 240,000 × 0.250 × 9 ÷ 12 = 45,000 を償却
    expect(suggestedOpeningBookValue({ acquiredOn: '2023-04-10', cost: 240000, usefulLife: 4 }, 2024)).toBe(195000)
    expect(suggestedOpeningBookValue({ acquiredOn: '2024-05-20', cost: 360000, usefulLife: 5 }, 2024)).toBe(360000)
    expect(suggestedOpeningBookValue({ acquiredOn: '', cost: 240000, usefulLife: 4 }, 2024)).toBeNull()
    expect(suggestedOpeningBookValue({ acquiredOn: '2007-03-31', cost: 240000, usefulLife: 4 }, 2024)).toBeNull()
    expect(suggestedOpeningBookValue({ acquiredOn: '2025-01-01', cost: 240000, usefulLife: 4 }, 2024)).toBeNull()
    expect(suggestedOpeningBookValue({ acquiredOn: '2023-04-10', cost: Number.NaN, usefulLife: 4 }, 2024)).toBeNull()
    expect(suggestedOpeningBookValue({ acquiredOn: '2023-04-10', cost: 240000, usefulLife: 51 }, 2024)).toBeNull()
  })

  it('「この内容だと」の金額は、保存したときの資産の金額と同じ。月数も返す', () => {
    // 360,000 × 0.200 × 8 ÷ 12 = 48,000、その80%は 38,400
    expect(assetAmounts(values(), YEAR)).toEqual({ depreciation: 48000, expense: 38400, ownerDraw: 9600, closingBookValue: 312000, months: 8 })
    // 年度より前に取得した資産は、入れた期首の帳簿価額から引く
    expect(assetAmounts(values({ acquiredOn: '2023-04-10', cost: 240000, usefulLife: 4, openingBookValue: 100000 }), YEAR)).toEqual({ depreciation: 60000, expense: 48000, ownerDraw: 12000, closingBookValue: 40000, months: 12 })
  })

  it('名前と勘定科目を断っていても金額は出て、金額に使う値を断っている間は出ない', () => {
    expect(assetAmounts(values({ name: '', accountId: 'k_none' }), YEAR)).not.toBeNull()
    expect(assetAmounts(values({ cost: 0 }), YEAR)).toBeNull()
    expect(assetAmounts(values({ usefulLife: 51 }), YEAR)).toBeNull()
    expect(assetAmounts(values({ businessPercent: 101 }), YEAR)).toBeNull()
    expect(assetAmounts(values({ acquiredOn: '2007-03-31' }), YEAR)).toBeNull()
    expect(assetAmounts(values({ acquiredOn: '2023-04-10', cost: 240000, openingBookValue: 0 }), YEAR)).toBeNull()
  })
})

describe('資産の追加・修正・削除（core）', () => {
  it('断られた変更は、年度を作らずに理由を返す', () => {
    expect(editAssets(YEAR, { type: 'add', ...values({ acquiredOn: '2007-03-31' }) }, context())).toEqual({ ok: false, reason: 'acquiredTooEarly' })
    expect(editAssets(YEAR, { type: 'update', id: ASSET_ID, ...values({ name: '' }) }, context())).toEqual({ ok: false, reason: 'emptyName' })
  })

  it('追加すると、資産と、その資産の伝票（番号と記帳日は、まだ無い）が1つ増える。渡された年度は書き換えない', () => {
    const before = structuredClone(YEAR)

    const result = editAssets(YEAR, { type: 'add', ...values() }, context())

    if (!result.ok) throw new Error(`断られた: ${result.reason}`)
    expect(result.year.assets.map((asset) => asset.id)).toEqual([ASSET_ID, 'e_newasset0001'])
    expect(result.year.assets[1]).toMatchObject({ method: 'straightLine', rate: 0.2, openingBookValue: 360000, depreciation: 48000, closingBookValue: 312000, disposedOn: null })
    const added = depreciationVouchers(result.year).filter((voucher) => voucher.kind === 'depreciation' && voucher.origin.assetId === 'e_newasset0001')
    expect(added).toHaveLength(1)
    expect(added[0]).toMatchObject({ no: null, enteredAt: null, date: '2024-12-31', closing: true, draft: false })
    expect(YEAR).toEqual(before)
  })

  it('今の値と同じ値への修正は、渡された年度をそのまま返す', () => {
    const [asset] = YEAR.assets
    const same: AssetValues = { name: asset.name, accountId: asset.accountId, acquiredOn: asset.acquiredOn, cost: asset.cost, assetType: asset.assetType, usefulLife: asset.usefulLife, businessPercent: asset.businessPercent, openingBookValue: asset.openingBookValue }

    const result = editAssets(YEAR, { type: 'update', id: ASSET_ID, ...same }, context())

    expect(result.ok && result.year).toBe(YEAR)
  })

  it('一覧に無い資産の修正・削除は、プログラムの誤りとして例外', () => {
    expect(() => editAssets(YEAR, { type: 'update', id: 'e_none', ...values() }, context())).toThrow()
    expect(() => editAssets(YEAR, { type: 'delete', id: 'e_none' }, context())).toThrow()
  })
})

describe('減価償却の伝票の作り直し', () => {
  const [SAMPLE_ASSET] = YEAR.assets
  const [SAMPLE_VOUCHER] = depreciationVouchers(YEAR)

  function withAssets(assets: Asset[], vouchers: Voucher[] = YEAR.vouchers): YearFile {
    return { ...YEAR, assets, vouchers }
  }

  it('資産の一覧に無い資産を指す伝票と、今期の償却費が0円の資産の伝票は消す。ほかの伝票は、そのまま残す', () => {
    const others = YEAR.vouchers.filter((voucher) => voucher.kind !== 'depreciation')

    expect(rebuildDepreciationVouchers(withAssets([]), context())).toEqual(others)
    expect(rebuildDepreciationVouchers(withAssets([{ ...SAMPLE_ASSET, openingBookValue: 1, depreciation: 0, closingBookValue: 1 }]), context())).toEqual(others)
  })

  it('同じ資産を指す伝票が2つあっても、残すのは1つだけ', () => {
    const duplicated: Voucher = { ...SAMPLE_VOUCHER, id: 'v_duplicated01', no: 99 }

    const rebuilt = rebuildDepreciationVouchers(withAssets([SAMPLE_ASSET], [...YEAR.vouchers, duplicated]), context())

    expect(depreciationVouchers({ vouchers: rebuilt }).map((voucher) => voucher.id)).toEqual([SAMPLE_VOUCHER.id])
  })

  it('中身が同じ伝票は、渡された伝票をそのまま返す（2回作り直しても変わらない）', () => {
    const once = rebuildDepreciationVouchers(YEAR, context())
    const twice = rebuildDepreciationVouchers({ ...YEAR, vouchers: once }, context())

    expect(twice).toEqual(once)
    twice.forEach((voucher, index) => expect(voucher).toBe(once[index]))
  })

  it('伝票の金額は、資産に保存してある今期の償却費と事業割合から作る（借方の合計と貸方が合う）', () => {
    // 見本の資産は事業割合85%: 経費 51,000、事業主貸 9,000
    const [voucher] = depreciationVouchers({ vouchers: rebuildDepreciationVouchers(YEAR, context()) })

    expect(voucher.id).toBe(SAMPLE_VOUCHER.id)
    expect(voucher.no).toBe(SAMPLE_VOUCHER.no)
    expect(voucher.lines.map((line) => [line.debit?.accountId, line.debit?.amount, line.credit?.accountId ?? null, line.credit?.amount ?? null])).toEqual([
      [ACCOUNT.depreciation, 51000, ACCOUNT.equipment, 60000],
      [ACCOUNT.ownerDraw, 9000, null, null],
    ])
  })
})
