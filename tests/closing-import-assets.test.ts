import { describe, expect, it } from 'vitest'
import { editAssets, splitImportedAssets } from '@core/closing'
import { readTien, validateYearFile } from '@core/io'
import type { TienBook } from '@core/io'
import { buildImportVouchers, numberNewVouchers } from '@core/ledger'
import type { ImportResolution } from '@core/ledger'
import type { PendingVoucher, YearFile } from '@core/model'
import { IMPORT_AT, accountByName, accountIdOf, createImportYear, importContext, resolveByName, simpleVoucher } from './fixtures/importBook'
import { TIEN_CLOSING_DATE, TIEN_CODE, TIEN_RATE_TABLE, buildTienBytes, createTienSpec, findTienAccount, tienAsset, tienSide } from './fixtures/tienFile'
import type { TienAssetSpec, TienEntrySpec, TienSpec, TienSubAccountSpec } from './fixtures/tienFile'

// .tien の資産の台帳を、「登録する資産」と「登録しない資産」に分ける（Issue 旧#59 の人の回答 Q8）。
//   登録する資産: アプリに登録でき、.tien の減価償却の仕訳が、アプリの計算（core/closing/depreciation.ts）と、
//                 減価償却費・事業主貸・資産の勘定科目のそれぞれの金額で一致するもの。.tien のその仕訳は取り込まず、アプリが作る伝票に置き換える
//   登録しない資産: それ以外。理由の種類を返し、.tien の減価償却の仕訳は、そのまま取り込む側に残す
//   1つの資産について、アプリの伝票と .tien の仕訳の両方が入ることは、どの場合にも無い
// .tien は、テストの中で組み立てた架空のもの。取り込み先は 2025年の年度。

// ノートパソコン: 工具器具備品、2023-04-10 取得、240,000円、4年、事業専用割合85%、期首までの償却 60,000
//   2025年の償却費 = 240,000 × 0.250 = 60,000（経費 51,000、事業主貸 9,000）。期首の帳簿価額 = 180,000
const LAPTOP = tienAsset()

// 軽自動車: 車両運搬具、2024-07-01 取得、1,200,000円、4年、事業専用割合100%、期首までの償却 150,000
//   2025年の償却費 = 1,200,000 × 0.250 = 300,000（経費 300,000、事業主貸 0）
const CAR = tienAsset({ name: '軽自動車', accountCode: TIEN_CODE.vehicle, acquiredOn: '2024-07-01', cost: 1200000, businessPercent: 100, openingAccumulated: 150000, ordinaryDepreciation: 300000 })

// カメラ: 工具器具備品、2025-05-20 取得、360,000円、5年、事業専用割合80%
//   2025年の償却費 = 360,000 × 0.200 × 8 ÷ 12 = 48,000（経費 38,400、事業主貸 9,600）
const CAMERA = tienAsset({ name: 'カメラ', acquiredOn: '2025-05-20', cost: 360000, usefulLife: 5, businessPercent: 80, openingAccumulated: 0, ordinaryDepreciation: 48000 })

// 仕訳の配列の1番目に置く、減価償却でない仕訳
const ORDINARY: TienEntrySpec = { date: '2025-01-08', no: 1, kind: 1, debit: tienSide(TIEN_CODE.supplies, 1280), credit: tienSide(TIEN_CODE.cash, 1280), text: '文房具' }

// 決算整理の減価償却の仕訳。事業主貸が0円なら1行、そうでなければ2行
function depreciationEntries(no: number, accountCode: number, expense: number, ownerDraw: number, text: string): TienEntrySpec[] {
  const first: TienEntrySpec = { date: TIEN_CLOSING_DATE, no, kind: 0, debit: tienSide(TIEN_CODE.depreciation, expense), credit: tienSide(accountCode, expense + ownerDraw), text }
  if (ownerDraw === 0) return [first]
  return [first, { date: TIEN_CLOSING_DATE, no, kind: 0, debit: tienSide(TIEN_CODE.ownerDraw, ownerDraw), credit: null, text }]
}

const LAPTOP_ENTRIES = depreciationEntries(2, TIEN_CODE.equipment, 51000, 9000, 'ノートパソコン')

type Prepared = { book: TienBook; year: YearFile; resolution: ImportResolution; split: ReturnType<typeof splitImportedAssets> }

function prepare(assets: TienAssetSpec[], entries: TienEntrySpec[], change: (spec: TienSpec) => void = () => {}): Prepared {
  const spec = createTienSpec()
  spec.assets = assets
  spec.entries = entries
  change(spec)
  const read = readTien(buildTienBytes(spec))
  if (!read.ok) throw new Error(`断られた: ${read.rejection.kind}（${read.rejection.message}）`)
  const book = read.value
  const year = createImportYear()
  const resolution = resolveByName(year, book.journal)
  return { book, year, resolution, split: splitImportedAssets(book, book.journal, year, resolution) }
}

function remainingLines(prepared: Prepared): number[] {
  return prepared.split.journal.vouchers.map((voucher) => voucher.sourceLine)
}

function notRegistered(prepared: Prepared): [string, string][] {
  return prepared.split.notRegistered.map((item) => [item.source.name, item.reason])
}

describe('登録する資産', () => {
  it('3つの金額がアプリの計算と一致する資産は登録し、その仕訳を、取り込む仕訳から外す', () => {
    const prepared = prepare([LAPTOP], [ORDINARY, ...LAPTOP_ENTRIES])

    expect(prepared.split.registered).toHaveLength(1)
    expect(prepared.split.registered[0].source.name).toBe('ノートパソコン')
    expect(prepared.split.registered[0].sourceVoucherLine).toBe(2)
    expect(prepared.split.registered[0].values).toEqual({
      name: 'ノートパソコン',
      accountId: accountIdOf(prepared.year, '工具器具備品'),
      acquiredOn: '2023-04-10',
      cost: 240000,
      assetType: null,
      usefulLife: 4,
      businessPercent: 85,
      openingBookValue: 180000,
    })
    expect(prepared.split.notRegistered).toEqual([])
    expect(remainingLines(prepared)).toEqual([1])
    expect(prepared.split.isAllMatched).toBe(true)
  })

  it('登録する資産の値は、そのままアプリの資産の追加に渡せて、同じ金額の伝票になる', () => {
    const prepared = prepare([LAPTOP], [ORDINARY, ...LAPTOP_ENTRIES])

    const result = editAssets(prepared.year, { type: 'add', ...prepared.split.registered[0].values }, { ...importContext(), newAssetId: () => 'e_laptop000001' })

    if (!result.ok) throw new Error(`断られた: ${result.reason}`)
    expect(result.year.assets[0]).toMatchObject({ openingBookValue: 180000, depreciation: 60000, closingBookValue: 120000 })
    expect(result.year.vouchers).toHaveLength(1)
    expect(result.year.vouchers[0].lines.map((line) => [line.debit?.accountName, line.debit?.amount, line.credit?.accountName ?? null, line.credit?.amount ?? null])).toEqual([
      ['減価償却費', 51000, '工具器具備品', 60000],
      ['事業主貸', 9000, null, null],
    ])
  })

  it('同じ勘定科目に資産が2つあっても、金額で仕訳との組が1つに決まれば、どちらも登録する（1つの仕訳を2つの資産に使わない）', () => {
    const prepared = prepare([LAPTOP, CAMERA], [ORDINARY, ...LAPTOP_ENTRIES, ...depreciationEntries(3, TIEN_CODE.equipment, 38400, 9600, 'カメラ')])

    expect(prepared.split.registered.map((item) => [item.source.name, item.sourceVoucherLine])).toEqual([
      ['ノートパソコン', 2],
      ['カメラ', 4],
    ])
    expect(remainingLines(prepared)).toEqual([1])
    expect(prepared.split.isAllMatched).toBe(true)
  })

  it('別の勘定科目に同じ金額の資産があっても、勘定科目ごとに組が1つに決まれば、全部登録する', () => {
    const sameAmountCar = tienAsset({ name: '軽トラック', accountCode: TIEN_CODE.vehicle })
    const prepared = prepare(
      [LAPTOP, CAMERA, sameAmountCar],
      [ORDINARY, ...LAPTOP_ENTRIES, ...depreciationEntries(3, TIEN_CODE.equipment, 38400, 9600, 'カメラ'), ...depreciationEntries(4, TIEN_CODE.vehicle, 51000, 9000, '軽トラック')],
    )

    expect(notRegistered(prepared)).toEqual([])
    expect(prepared.split.registered.map((item) => [item.source.name, item.sourceVoucherLine])).toEqual([
      ['ノートパソコン', 2],
      ['カメラ', 4],
      ['軽トラック', 6],
    ])
    expect(remainingLines(prepared)).toEqual([1])
  })

  // 償却済みの資産は、台帳で先にあっても後にあっても同じ
  const DEPRECIATED = { ...LAPTOP, name: '古いパソコン', openingAccumulated: 239999, ordinaryDepreciation: 0 }

  it.each([
    ['先', [DEPRECIATED, LAPTOP]],
    ['後', [LAPTOP, DEPRECIATED]],
  ])('償却済みの資産が、同じ勘定科目の償却中の資産より%sにあっても、仕訳が償却中の資産と組になれば、どちらも登録する', (_, assets) => {
    const prepared = prepare(assets, [ORDINARY, ...LAPTOP_ENTRIES])

    expect(prepared.split.registered.map((item) => [item.source.name, item.sourceVoucherLine])).toEqual(assets.map((asset) => [asset.name, asset === LAPTOP ? 2 : null]))
    expect(remainingLines(prepared)).toEqual([1])
  })

  it('償却済みの資産は、同じ勘定科目に、どの資産とも組にならない仕訳が残れば登録しない', () => {
    const prepared = prepare([LAPTOP, DEPRECIATED], [ORDINARY, ...LAPTOP_ENTRIES, ...depreciationEntries(3, TIEN_CODE.equipment, 100, 0, '古いパソコン')])

    expect(prepared.split.registered.map((item) => item.source.name)).toEqual(['ノートパソコン'])
    expect(notRegistered(prepared)).toEqual([['古いパソコン', 'noUniqueVoucher']])
    expect(remainingLines(prepared)).toEqual([1, 4])
  })

  it('アプリの償却費が0円で、.tien にも仕訳が無い資産は登録する（アプリも伝票を作らない）', () => {
    // 期首の帳簿価額が1円
    const prepared = prepare([{ ...LAPTOP, openingAccumulated: 239999, ordinaryDepreciation: 0 }], [ORDINARY])

    expect(prepared.split.registered.map((item) => [item.source.name, item.sourceVoucherLine, item.values.openingBookValue])).toEqual([['ノートパソコン', null, 1]])
    expect(remainingLines(prepared)).toEqual([1])
    expect(prepared.split.isAllMatched).toBe(true)
  })
})

describe('登録しない資産（理由の種類を返し、.tien の仕訳を残す）', () => {
  it('償却費の合計が合っても、減価償却費と事業主貸の内訳が違えば、金額が一致しないものとして登録しない', () => {
    const prepared = prepare([LAPTOP], [ORDINARY, ...depreciationEntries(2, TIEN_CODE.equipment, 60000, 0, 'ノートパソコン')])

    expect(prepared.split.registered).toEqual([])
    expect(notRegistered(prepared)).toEqual([['ノートパソコン', 'amountMismatch']])
    expect(remainingLines(prepared)).toEqual([1, 2])
    expect(prepared.split.isAllMatched).toBe(false)
  })

  it('減価償却費と事業主貸の金額が合っても、資産の勘定科目の金額が違えば、登録しない', () => {
    // 減価償却費 51,000・事業主貸 9,000 は合うが、貸方が、別の資産の勘定科目との2行に分かれている
    const entries: TienEntrySpec[] = [
      ORDINARY,
      { date: TIEN_CLOSING_DATE, no: 2, kind: 0, debit: tienSide(TIEN_CODE.depreciation, 51000), credit: tienSide(TIEN_CODE.equipment, 59000), text: '' },
      { date: TIEN_CLOSING_DATE, no: 2, kind: 0, debit: tienSide(TIEN_CODE.ownerDraw, 9000), credit: tienSide(TIEN_CODE.vehicle, 1000), text: '' },
    ]

    const prepared = prepare([LAPTOP], entries)

    expect(prepared.split.registered).toEqual([])
    expect(prepared.split.notRegistered).toHaveLength(1)
    expect(remainingLines(prepared)).toEqual([1, 2])
    expect(prepared.split.isAllMatched).toBe(false)
  })

  it('同じ勘定科目・同じ金額の資産が2つあり、仕訳との組を1つに決められなければ、どちらも登録しない', () => {
    const second = { ...LAPTOP, name: 'ノートパソコン（2台目）' }
    const prepared = prepare([LAPTOP, second], [ORDINARY, ...depreciationEntries(2, TIEN_CODE.equipment, 102000, 18000, 'ノートパソコン2台')])

    expect(prepared.split.registered).toEqual([])
    expect(notRegistered(prepared)).toEqual([
      ['ノートパソコン', 'noUniqueVoucher'],
      ['ノートパソコン（2台目）', 'noUniqueVoucher'],
    ])
    expect(remainingLines(prepared)).toEqual([1, 2])
    expect(prepared.split.isAllMatched).toBe(false)
  })

  describe('補助科目の付いた減価償却の仕訳（アプリの伝票は、補助科目なしで作る）', () => {
    const BRANCH = 1
    const branch = (): TienSubAccountSpec => ({ code: BRANCH, name: '本店', kana: 'HONTEN', isActive: true, openings: [] })

    // 工具器具備品と減価償却費に、補助科目「本店」を足す
    function withBranches(spec: TienSpec): void {
      findTienAccount(spec, TIEN_CODE.equipment).subAccounts = [branch()]
      findTienAccount(spec, TIEN_CODE.depreciation).subAccounts = [branch()]
    }

    // 金額はノートパソコンの計算と同じで、借方の減価償却費か、貸方の工具器具備品に補助科目が付いた仕訳
    function entriesWithBranch(no: number, side: 'debit' | 'credit'): TienEntrySpec[] {
      return [
        {
          date: TIEN_CLOSING_DATE,
          no,
          kind: 0,
          debit: tienSide(TIEN_CODE.depreciation, 51000, side === 'debit' ? BRANCH : -1),
          credit: tienSide(TIEN_CODE.equipment, 60000, side === 'credit' ? BRANCH : -1),
          text: 'ノートパソコン',
        },
        { date: TIEN_CLOSING_DATE, no, kind: 0, debit: tienSide(TIEN_CODE.ownerDraw, 9000), credit: null, text: 'ノートパソコン' },
      ]
    }

    it.each([
      ['貸方（工具器具備品）', 'credit'],
      ['借方（減価償却費）', 'debit'],
    ] as const)('金額が合っても、%sに補助科目が付いていれば、登録せず、仕訳を残す', (_label, side) => {
      const prepared = prepare([LAPTOP], [ORDINARY, ...entriesWithBranch(2, side)], withBranches)

      expect(prepared.split.registered).toEqual([])
      expect(notRegistered(prepared)).toEqual([['ノートパソコン', 'amountMismatch']])
      expect(remainingLines(prepared)).toEqual([1, 2])
      expect(prepared.split.isAllMatched).toBe(false)
    })

    it('同じ金額で、補助科目の付いた仕訳と付かない仕訳が1つずつあれば、1対1で決められないものとして、どちらの仕訳も残す', () => {
      const prepared = prepare([LAPTOP], [ORDINARY, ...LAPTOP_ENTRIES, ...entriesWithBranch(3, 'credit')], withBranches)

      expect(prepared.split.registered).toEqual([])
      expect(notRegistered(prepared)).toEqual([['ノートパソコン', 'noUniqueVoucher']])
      expect(remainingLines(prepared)).toEqual([1, 2, 4])
    })
  })

  it('.tien に減価償却の仕訳が無い資産は、登録しない', () => {
    const prepared = prepare([LAPTOP], [ORDINARY])

    expect(notRegistered(prepared)).toEqual([['ノートパソコン', 'noUniqueVoucher']])
    expect(remainingLines(prepared)).toEqual([1])
  })

  it.each<[string, Partial<TienAssetSpec>, string]>([
    ['定額法以外', { method: '定率法' }, 'notStraightLine'],
    ['2007年3月31日以前の取得', { acquiredOn: '2007-03-31', rateTable: TIEN_RATE_TABLE.until2007 }, 'acquiredTooEarly'],
    ['耐用年数が2〜50年の外', { usefulLife: 51 }, 'usefulLifeOutOfRange'],
    ['減少の履歴がある', { decreases: [{ date: '2025-06-30', amount: 40000 }] }, 'hasDecrease'],
    ['除却日がある（アプリに登録できない）', { disposedOn: '2025-09-30' }, 'notRegistrable'],
  ])('%sの資産は、金額の合う仕訳があっても登録せず、仕訳を残す', (_label, patch, reason) => {
    const prepared = prepare([{ ...LAPTOP, ...patch }], [ORDINARY, ...LAPTOP_ENTRIES])

    expect(prepared.split.registered).toEqual([])
    expect(notRegistered(prepared)).toEqual([['ノートパソコン', reason]])
    expect(remainingLines(prepared)).toEqual([1, 2])
    expect(prepared.split.isAllMatched).toBe(false)
  })

  it('2007年4月1日に取得した資産は、取得日では断らない', () => {
    // 期首の帳簿価額が1円なので、償却費は0円
    const prepared = prepare([{ ...LAPTOP, acquiredOn: '2007-04-01', rateTable: TIEN_RATE_TABLE.from2007, openingAccumulated: 239999, ordinaryDepreciation: 0 }], [ORDINARY])

    expect(prepared.split.notRegistered).toEqual([])
    expect(prepared.split.registered).toHaveLength(1)
  })

  it('減価償却累計額を使う帳簿では、金額の合う仕訳があっても、どの資産も登録しない', () => {
    const accumulated: TienEntrySpec = { date: TIEN_CLOSING_DATE, no: 3, kind: 0, debit: tienSide(TIEN_CODE.depreciation, 1000), credit: tienSide(TIEN_CODE.accumulated, 1000), text: '' }
    const prepared = prepare([LAPTOP], [ORDINARY, ...LAPTOP_ENTRIES, accumulated])

    expect(prepared.split.registered).toEqual([])
    expect(notRegistered(prepared)).toEqual([['ノートパソコン', 'accumulatedDepreciation']])
    expect(remainingLines(prepared)).toEqual([1, 2, 4])
    expect(prepared.split.isAllMatched).toBe(false)
  })
})

describe('資産の多い帳簿', () => {
  it('同じ勘定科目の資産が10万件あっても、止まらずに分ける（仕訳が無いので、全部を登録しない）', () => {
    const prepared = prepare([LAPTOP], [ORDINARY])
    const [template] = prepared.book.assets
    const assets = Array.from({ length: 100_000 }, (_, index) => ({ ...template, name: `資産${index + 1}` }))

    const split = splitImportedAssets({ assets, accounts: prepared.book.accounts }, prepared.book.journal, prepared.year, prepared.resolution)

    expect(split.registered).toEqual([])
    expect(split.notRegistered).toHaveLength(assets.length)
    expect([...new Set(split.notRegistered.map((item) => item.reason))]).toEqual(['noUniqueVoucher'])
  })

  describe('年度の勘定科目も多い場合', () => {
    const COUNT = 50_000

    // 使わない勘定科目を5万件足し、資産の当て先の勘定科目（工具器具備品）を最後に置く
    function withManyAccounts(year: YearFile): YearFile {
      const equipment = accountByName(year, '工具器具備品')
      const template = accountByName(year, '消耗品費')
      const extra = Array.from({ length: COUNT }, (_, index) => ({ ...template, id: `a_extra${String(index).padStart(7, '0')}`, name: `予備${index + 1}` }))
      return { ...year, accounts: [...year.accounts.filter((account) => account !== equipment), ...extra, equipment] }
    }

    it('資産が5万件あっても止まらず、分けた結果は、勘定科目を足さないときと同じ', () => {
      const prepared = prepare([LAPTOP], [ORDINARY])
      const [template] = prepared.book.assets
      const book = { assets: Array.from({ length: COUNT }, (_, index) => ({ ...template, name: `資産${index + 1}` })), accounts: prepared.book.accounts }
      const expected = splitImportedAssets(book, prepared.book.journal, prepared.year, prepared.resolution)

      const split = splitImportedAssets(book, prepared.book.journal, withManyAccounts(prepared.year), prepared.resolution)

      expect(split).toEqual(expected)
      // 登録の検査を通り、金額の計算まで進んだ資産（仕訳が無いので登録しない）
      expect([...new Set(split.notRegistered.map((item) => item.reason))]).toEqual(['noUniqueVoucher'])
      expect(split.notRegistered).toHaveLength(COUNT)
    })

    it('伝票が5万件あっても止まらず、組と残る仕訳は、勘定科目を足さないときと同じ', () => {
      const prepared = prepare([LAPTOP], [ORDINARY, ...LAPTOP_ENTRIES])
      const others = Array.from({ length: COUNT }, (_, index) => simpleVoucher(100 + index, '2025-06-01', '消耗品費', '現金', 100))
      const journal = { ...prepared.book.journal, vouchers: [...prepared.book.journal.vouchers, ...others] }
      const expected = splitImportedAssets(prepared.book, journal, prepared.year, prepared.resolution)

      const split = splitImportedAssets(prepared.book, journal, withManyAccounts(prepared.year), prepared.resolution)

      expect(split).toEqual(expected)
      expect(split.registered.map((item) => [item.source.name, item.sourceVoucherLine])).toEqual([['ノートパソコン', 2]])
      expect(split.journal.vouchers).toHaveLength(COUNT + 1)
    })
  })
})

describe('1つの資産に、アプリの伝票と .tien の仕訳の両方が入らない', () => {
  const CAR_ENTRIES = depreciationEntries(3, TIEN_CODE.vehicle, 300000, 0, '軽自動車')

  // 登録する資産をアプリに登録し、残りの仕訳から伝票を作った結果の、全部の伝票
  function importAll(prepared: Prepared): { year: YearFile; assetIdByName: Map<string, string> } {
    let assetCount = 0
    const context = { ...importContext(), newAssetId: () => `e_asset${String(++assetCount).padStart(7, '0')}` }
    let year = prepared.year
    const number = (vouchers: readonly PendingVoucher[]): void => {
      const numbered = numberNewVouchers(vouchers, year.lastVoucherNo, IMPORT_AT)
      year = { ...year, vouchers: numbered.vouchers, lastVoucherNo: numbered.lastVoucherNo }
    }
    for (const item of prepared.split.registered) {
      const result = editAssets(year, { type: 'add', ...item.values }, context)
      if (!result.ok) throw new Error(`登録する資産を、アプリが断った: ${result.reason}`)
      year = { ...year, assets: result.year.assets }
      number(result.year.vouchers)
    }
    const built = buildImportVouchers(prepared.split.journal, year, prepared.resolution, context)
    if (!built.ok) throw new Error(`伝票を作れない: ${JSON.stringify(built.rejections)}`)
    number([...year.vouchers, ...built.vouchers])
    return { year, assetIdByName: new Map(year.assets.map((asset) => [asset.name, asset.id])) }
  }

  // その資産の、アプリの減価償却の伝票の数と、.tien の減価償却の仕訳（仕訳の配列の line 番目から始まる伝票）から作った伝票の数
  function counts(imported: ReturnType<typeof importAll>, assetName: string, line: number): { app: number; tien: number } {
    const assetId = imported.assetIdByName.get(assetName)
    return {
      app: imported.year.vouchers.filter((voucher) => voucher.kind === 'depreciation' && voucher.origin.assetId === assetId).length,
      tien: imported.year.vouchers.filter((voucher) => voucher.kind === 'import' && voucher.origin.line === line).length,
    }
  }

  it('全部の資産が、登録する資産になる場合', () => {
    const prepared = prepare([LAPTOP, CAR], [ORDINARY, ...LAPTOP_ENTRIES, ...CAR_ENTRIES])

    const imported = importAll(prepared)

    expect(prepared.split.isAllMatched).toBe(true)
    expect(counts(imported, 'ノートパソコン', 2)).toEqual({ app: 1, tien: 0 })
    expect(counts(imported, '軽自動車', 4)).toEqual({ app: 1, tien: 0 })
    expect(imported.year.vouchers).toHaveLength(3)
  })

  it('全部の資産が、登録しない資産になる場合', () => {
    const prepared = prepare([{ ...LAPTOP, method: '定率法' }, CAR], [ORDINARY, ...LAPTOP_ENTRIES, ...depreciationEntries(3, TIEN_CODE.vehicle, 299999, 0, '軽自動車')])

    const imported = importAll(prepared)

    expect(prepared.split.isAllMatched).toBe(false)
    expect(notRegistered(prepared)).toEqual([
      ['ノートパソコン', 'notStraightLine'],
      ['軽自動車', 'amountMismatch'],
    ])
    expect(imported.year.assets).toEqual([])
    expect(counts(imported, 'ノートパソコン', 2)).toEqual({ app: 0, tien: 1 })
    expect(counts(imported, '軽自動車', 4)).toEqual({ app: 0, tien: 1 })
    expect(imported.year.vouchers).toHaveLength(3)
  })

  it('登録する資産と、登録しない資産が混ざった場合', () => {
    const prepared = prepare([LAPTOP, { ...CAR, method: '定率法' }], [ORDINARY, ...LAPTOP_ENTRIES, ...CAR_ENTRIES])

    const imported = importAll(prepared)

    expect(prepared.split.isAllMatched).toBe(false)
    expect(prepared.split.registered.map((item) => item.source.name)).toEqual(['ノートパソコン'])
    expect(notRegistered(prepared)).toEqual([['軽自動車', 'notStraightLine']])
    expect(remainingLines(prepared)).toEqual([1, 4])
    expect(counts(imported, 'ノートパソコン', 2)).toEqual({ app: 1, tien: 0 })
    expect(counts(imported, '軽自動車', 4)).toEqual({ app: 0, tien: 1 })
    expect(imported.year.vouchers).toHaveLength(3)
    expect(validateYearFile(JSON.parse(JSON.stringify(imported.year)))).toEqual([])
  })

  it('渡された帳簿の中身と年度を書き換えない', () => {
    const prepared = prepare([LAPTOP], [ORDINARY, ...LAPTOP_ENTRIES])
    const before = { book: structuredClone(prepared.book), year: structuredClone(prepared.year) }

    splitImportedAssets(prepared.book, prepared.book.journal, prepared.year, prepared.resolution)

    expect({ book: prepared.book, year: prepared.year }).toEqual(before)
  })
})
