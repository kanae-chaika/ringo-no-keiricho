import { describe, expect, it } from 'vitest'
import type { AssetOperation } from '@core/closing'
import { buildTrialBalance } from '@core/ledger'
import type { Period } from '@core/ledger'
import type { YearFile } from '@core/model'
import { closeOpenYear, reopenClosedYear, resaveExpense } from './allocation'
import { ASSET_YEAR, ASSET_YEAR_FILE, addAsset, assetOf, cameraValues, depreciationSummary, depreciationVouchersOf, historyAfter, laptopValues, saveYearPoint, setupAssetBook, updateAsset } from './assets'
import type { AssetBook } from './assets'
import { setupStore } from './support'
import { setupSampleLedger } from './transferLedger'
import { ACCOUNT as SAMPLE_ACCOUNT } from '../fixtures/sampleBook'
import { OFFICE, OFFICE_FILE, openWith, openYearOf, readOfficeIn, readYearIn, textsOf, yearFileOf } from './yearsPage'

// Issue 旧#58 資産管理台帳を、store の入口（changeAssets）で確かめる（要件定義.md 5.7、保存形式.md 4.6・4.7、order の AC7〜AC9 と、人の回答で決まったこと）。
// 資産を追加・修正・削除したときの減価償却の伝票と履歴、入れられない値、確定した年度、「この時点に戻す」、翌年の作成、
// 前の年とのずれの知らせ、ほかの入口から伝票を変えられないことを見る。帳簿は架空のもの（2026年。今日は 2027-01-10）。
// 金額の元の式は、国税庁のタックスアンサー No.2106（https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2106.htm）。計算の境界は tests/closing-depreciation.test.ts で確かめる。

type Store = AssetBook['store']

// 帳簿が変わらず、ファイルにも書かず、取り消しにも積まないこと
async function expectRejected(book: AssetBook, operation: AssetOperation): Promise<void> {
  const { store } = book
  await store.flushSaves()
  book.clearWrites()
  const before = openYearOf(store)
  const couldUndo = store.canUndo.value

  expect(store.changeAssets(operation).ok).toBe(false)
  await store.flushSaves()

  expect(openYearOf(store)).toEqual(before)
  expect(book.bookWritesIn(book.folder)).toEqual([])
  expect(store.canUndo.value).toBe(couldUndo)
}

// 合計残高試算表の、その勘定科目の期間の終了残高
function endingIn(year: YearFile, accountId: string, period: Period): number {
  const balance = buildTrialBalance(year, { period, isInactiveHidden: false })
  const row = [...balance.balanceSheet, ...balance.incomeStatement].find((item) => item.type === 'account' && item.accountId === accountId)
  if (row === undefined || row.type !== 'account') throw new Error(`勘定科目 ${accountId} の行がない`)
  return row.amounts.ending
}

describe('資産を追加する', () => {
  it('資産がその年の帳簿のファイルに入り、今期の償却費・期末の帳簿価額・償却率が計算される', async () => {
    const book = await setupAssetBook()
    const { store } = book

    const asset = addAsset(store, cameraValues(book))

    expect(asset).toEqual({
      id: expect.stringMatching(/^e_[0-9a-z]{12}$/),
      name: 'デジタルカメラ',
      accountId: book.equipment,
      acquiredOn: '2026-05-20',
      cost: 360000,
      method: 'straightLine',
      assetType: 'camera',
      usefulLife: 5,
      rate: 0.2,
      businessPercent: 80,
      openingBookValue: 360000,
      depreciation: 48000,
      closingBookValue: 312000,
      disposedOn: null,
    })
  })

  it('追加した時に、12月31日の決算整理の伝票が1つ、次の番号で帳簿に入る。借方は減価償却費と事業主貸、貸方は資産の勘定科目', async () => {
    const book = await setupAssetBook()
    const { store, equipment, depreciation, ownerDraw } = book
    const lastVoucherNo = openYearOf(store).lastVoucherNo
    const historyLength = openYearOf(store).history.length

    const asset = addAsset(store, cameraValues(book))
    await store.flushSaves()

    const year = openYearOf(store)
    expect(depreciationSummary(year)).toEqual([
      {
        id: expect.any(String),
        no: lastVoucherNo + 1,
        origin: { assetId: asset.id },
        lines: [
          [
            [depreciation, 38400],
            [equipment, 48000],
          ],
          [[ownerDraw, 9600], null],
        ],
      },
    ])
    const [voucher] = depreciationVouchersOf(year)
    expect(voucher).toMatchObject({ date: `${ASSET_YEAR}-12-31`, closing: true, draft: false, businessPercent: null })
    expect(voucher.lines[0]).toMatchObject({ debit: { accountName: '減価償却費' }, credit: { accountName: '工具器具備品' }, text: 'デジタルカメラ' })
    // 新しい伝票は、訂正・削除の履歴には残らない
    expect(year.history).toHaveLength(historyLength)
    // 保存した帳簿は読み込みの検査を通り、同じ資産と伝票を持つ
    const onDisk = await readYearIn(book.storage, book.folder, ASSET_YEAR_FILE)
    expect(onDisk.assets).toEqual([asset])
    expect(depreciationSummary(onDisk)).toEqual(depreciationSummary(year))
  })

  it('事業割合が100の資産は、事業主貸の行を書かない', async () => {
    const book = await setupAssetBook()

    addAsset(book.store, cameraValues(book, { businessPercent: 100 }))

    expect(depreciationSummary(openYearOf(book.store))[0].lines).toEqual([
      [
        [book.depreciation, 48000],
        [book.equipment, 48000],
      ],
    ])
  })

  it('事業割合が0の資産は、0円の行を作らず、全額を事業主貸にする（借方と貸方の合計は合う）', async () => {
    const book = await setupAssetBook()

    addAsset(book.store, cameraValues(book, { businessPercent: 0 }))
    await book.store.flushSaves()

    const [voucher] = depreciationVouchersOf(await readYearIn(book.storage, book.folder, ASSET_YEAR_FILE))
    const entries = voucher.lines.flatMap((line) => [line.debit, line.credit]).filter((entry) => entry !== null)
    expect(entries.filter((entry) => entry.amount === 0)).toEqual([])
    expect(voucher.lines.flatMap((line) => (line.debit === null ? [] : [[line.debit.accountId, line.debit.amount]]))).toEqual([[book.ownerDraw, 48000]])
    expect(voucher.lines.flatMap((line) => (line.credit === null ? [] : [[line.credit.accountId, line.credit.amount]]))).toEqual([[book.equipment, 48000]])
  })

  it('取得日が年度より前の資産は、渡した期首の帳簿価額（手で修正した値）から償却する', async () => {
    const book = await setupAssetBook()

    // 取得日から計算した期首は 195,000。手で 100,000 に修正して追加する
    const asset = addAsset(book.store, laptopValues(book, { openingBookValue: 100000 }))

    expect([asset.openingBookValue, asset.depreciation, asset.closingBookValue]).toEqual([100000, 60000, 40000])
    // 経費に入る額 60,000 × 90% = 54,000、事業主貸 6,000
    expect(depreciationSummary(openYearOf(book.store))[0].lines).toEqual([
      [
        [book.depreciation, 54000],
        [book.equipment, 60000],
      ],
      [[book.ownerDraw, 6000], null],
    ])
  })

  it('取得日が年度の中の資産は、期首の帳簿価額を取得価額にする', async () => {
    const book = await setupAssetBook()

    const asset = addAsset(book.store, cameraValues(book, { openingBookValue: 1 }))

    expect([asset.openingBookValue, asset.depreciation, asset.closingBookValue]).toEqual([360000, 48000, 312000])
  })

  it('取得価額が10万円未満の資産も、そのまま入る', async () => {
    const book = await setupAssetBook()

    // 99,999 × 0.200 × 8 ÷ 12 = 13,333.2 → 切り上げて 13,334
    const asset = addAsset(book.store, cameraValues(book, { cost: 99999, openingBookValue: 99999, businessPercent: 100 }))

    expect([asset.depreciation, asset.closingBookValue]).toEqual([13334, 86665])
    expect(depreciationVouchersOf(openYearOf(book.store))).toHaveLength(1)
  })

  it('2つめの資産を追加すると、別の伝票が1つ増える。1つめの伝票は変わらない', async () => {
    const book = await setupAssetBook()
    const { store } = book
    const lastVoucherNo = openYearOf(store).lastVoucherNo
    const laptop = addAsset(store, laptopValues(book))
    const [first] = depreciationVouchersOf(openYearOf(store))

    const camera = addAsset(store, cameraValues(book, { name: 'カメラ' }))

    const vouchers = depreciationVouchersOf(openYearOf(store))
    expect(vouchers.map((voucher) => voucher.origin)).toEqual([{ assetId: laptop.id }, { assetId: camera.id }])
    expect(camera.id).not.toBe(laptop.id)
    expect(vouchers[0]).toEqual(first)
    expect(vouchers.map((voucher) => voucher.no)).toEqual([lastVoucherNo + 1, lastVoucherNo + 2])
  })

  it('新しい資産の ID は、帳簿に残る減価償却の伝票が指す ID と重ならない', async () => {
    // 見本の帳簿（2024年）の資産を空にし、減価償却の伝票（no 8）が e_aaaaaaaaaaaa を指して残っているところ
    const { store, forceNextId } = await setupSampleLedger({
      editYear: (year) => ({
        ...year,
        assets: [],
        vouchers: year.vouchers.map((voucher) => (voucher.kind === 'depreciation' ? { ...voucher, origin: { assetId: 'e_aaaaaaaaaaaa' } } : voucher)),
      }),
    })
    forceNextId('aaaaaaaaaaaa')

    const asset = addAsset(store, { name: 'カメラ', accountId: SAMPLE_ACCOUNT.equipment, acquiredOn: '2024-05-20', cost: 360000, assetType: 'camera', usefulLife: 5, businessPercent: 100, openingBookValue: 360000 })

    expect(asset.id).toMatch(/^e_[0-9a-z]{12}$/)
    expect(asset.id).not.toBe('e_aaaaaaaaaaaa')
    expect(depreciationVouchersOf(openYearOf(store)).filter((voucher) => voucher.kind === 'depreciation' && voucher.origin.assetId === asset.id)).toHaveLength(1)
  })

  it('年の途中でも、全期間と決算整理の帳票には1年分の償却費が出て、12月の帳票には出ない', async () => {
    const book = await setupAssetBook()

    addAsset(book.store, cameraValues(book))

    const year = openYearOf(book.store)
    expect(endingIn(year, book.depreciation, { type: 'all' })).toBe(38400)
    expect(endingIn(year, book.depreciation, { type: 'closing' })).toBe(38400)
    expect(endingIn(year, book.depreciation, { type: 'month', month: 12 })).toBe(0)
  })
})

describe('資産を修正・削除する', () => {
  it('追加 → 事業割合の修正 → 何も変えない保存 → 削除で、同じ伝票が変わり、変わらなければ履歴が増えず、削除で伝票が消える', async () => {
    const book = await setupAssetBook()
    const { store, equipment, depreciation, ownerDraw } = book
    const asset = addAsset(store, cameraValues(book))
    const [added] = depreciationSummary(openYearOf(store))
    const lastVoucherNo = openYearOf(store).lastVoucherNo
    let historyLength = openYearOf(store).history.length

    updateAsset(store, asset.id, cameraValues(book, { businessPercent: 50 }))

    // 同じ伝票（ID・番号）の金額だけが変わり、訂正が「自動」で履歴に1件残る
    expect(assetOf(openYearOf(store), asset.id)).toEqual({ ...asset, businessPercent: 50 })
    expect(depreciationSummary(openYearOf(store))).toEqual([
      {
        ...added,
        lines: [
          [
            [depreciation, 24000],
            [equipment, 48000],
          ],
          [[ownerDraw, 24000], null],
        ],
      },
    ])
    expect(historyAfter(openYearOf(store), historyLength)).toEqual([['voucher', 'edit', 'auto', added.id]])
    expect(openYearOf(store).lastVoucherNo).toBe(lastVoucherNo)
    historyLength = openYearOf(store).history.length
    const edited = depreciationVouchersOf(openYearOf(store))

    updateAsset(store, asset.id, cameraValues(book, { businessPercent: 50 }))

    // 中身が同じなら、伝票（番号・日時）も履歴も変わらない
    expect(depreciationVouchersOf(openYearOf(store))).toEqual(edited)
    expect(openYearOf(store).history).toHaveLength(historyLength)

    expect(store.changeAssets({ type: 'delete', id: asset.id })).toEqual({ ok: true })
    await store.flushSaves()

    // 資産も伝票も消え、削除が「自動」で履歴に1件残る。番号は使い回さない
    expect(openYearOf(store).assets).toEqual([])
    expect(depreciationVouchersOf(openYearOf(store))).toEqual([])
    expect(historyAfter(openYearOf(store), historyLength)).toEqual([['voucher', 'delete', 'auto', added.id]])
    expect(openYearOf(store).lastVoucherNo).toBe(lastVoucherNo)
    const onDisk = await readYearIn(book.storage, book.folder, ASSET_YEAR_FILE)
    expect(onDisk.assets).toEqual([])
    expect(depreciationVouchersOf(onDisk)).toEqual([])
    expect(onDisk.history).toEqual(openYearOf(store).history)
  })

  it('取得価額と耐用年数を修正すると、償却率・今期の償却費・期末の帳簿価額と、伝票の金額が変わる', async () => {
    const book = await setupAssetBook()
    const { store } = book
    const asset = addAsset(store, cameraValues(book, { businessPercent: 100 }))

    // 240,000 × 0.250（4年）× 8 ÷ 12 = 40,000
    updateAsset(store, asset.id, cameraValues(book, { businessPercent: 100, cost: 240000, openingBookValue: 240000, assetType: null, usefulLife: 4 }))

    expect(assetOf(openYearOf(store), asset.id)).toMatchObject({ cost: 240000, assetType: null, usefulLife: 4, rate: 0.25, openingBookValue: 240000, depreciation: 40000, closingBookValue: 200000 })
    expect(depreciationSummary(openYearOf(store))[0].lines).toEqual([
      [
        [book.depreciation, 40000],
        [book.equipment, 40000],
      ],
    ])
  })

  it('名前と勘定科目を修正すると、同じ伝票の摘要と貸方が変わる', async () => {
    const book = await setupAssetBook()
    const { store } = book
    const asset = addAsset(store, cameraValues(book))
    const [added] = depreciationSummary(openYearOf(store))

    updateAsset(store, asset.id, cameraValues(book, { name: '架空の社用車', accountId: book.vehicle }))

    const [voucher] = depreciationVouchersOf(openYearOf(store))
    expect([voucher.id, voucher.no]).toEqual([added.id, added.no])
    expect(voucher.lines[0]).toMatchObject({ credit: { accountId: book.vehicle, accountName: '車両運搬具', amount: 48000 }, text: '架空の社用車' })
  })

  it('1つの資産を修正・削除しても、ほかの資産と、その伝票は変わらない', async () => {
    const book = await setupAssetBook()
    const { store } = book
    const laptop = addAsset(store, laptopValues(book))
    const camera = addAsset(store, cameraValues(book))
    const [laptopVoucher] = depreciationVouchersOf(openYearOf(store))

    updateAsset(store, camera.id, cameraValues(book, { businessPercent: 100 }))
    expect(store.changeAssets({ type: 'delete', id: camera.id })).toEqual({ ok: true })

    expect(openYearOf(store).assets).toEqual([laptop])
    expect(depreciationVouchersOf(openYearOf(store))).toEqual([laptopVoucher])
  })

  it('何も変えない修正は、取り消しに積まない（次の取り消しで、追加が戻る）', async () => {
    const book = await setupAssetBook()
    const { store } = book
    const asset = addAsset(store, cameraValues(book))

    updateAsset(store, asset.id, cameraValues(book))
    store.undo()

    expect(openYearOf(store).assets).toEqual([])
    expect(depreciationVouchersOf(openYearOf(store))).toEqual([])
  })

  it('削除を取り消すと、資産と伝票が同じ ID・同じ番号で戻り、やり直すと両方が消える', async () => {
    const book = await setupAssetBook()
    const { store } = book
    const asset = addAsset(store, cameraValues(book))
    const summary = depreciationSummary(openYearOf(store))
    expect(store.changeAssets({ type: 'delete', id: asset.id })).toEqual({ ok: true })

    store.undo()

    expect(openYearOf(store).assets).toEqual([asset])
    expect(depreciationSummary(openYearOf(store))).toEqual(summary)

    store.redo()

    expect(openYearOf(store).assets).toEqual([])
    expect(depreciationVouchersOf(openYearOf(store))).toEqual([])
  })
})

describe('入れられない値', () => {
  it('取得日が2007年3月31日以前の資産は入らず、2007年4月1日の資産は入る', async () => {
    const book = await setupAssetBook()
    // 50年（償却率0.020）の建物。期首の帳簿価額は、1円から取得価額までの値
    const building = { name: '架空の倉庫', cost: 1000000, assetType: null, usefulLife: 50, openingBookValue: 620000 }

    await expectRejected(book, { type: 'add', ...cameraValues(book, { ...building, acquiredOn: '2007-03-31' }) })
    await expectRejected(book, { type: 'add', ...cameraValues(book, { ...building, acquiredOn: '1998-06-01' }) })

    const asset = addAsset(book.store, cameraValues(book, { ...building, acquiredOn: '2007-04-01' }))
    expect([asset.acquiredOn, asset.rate, asset.depreciation]).toEqual(['2007-04-01', 0.02, 20000])
  })

  it('取得日が年度より後の資産は入らない', async () => {
    const book = await setupAssetBook()

    await expectRejected(book, { type: 'add', ...cameraValues(book, { acquiredOn: '2027-01-01' }) })
  })

  it('取得日が年度より前の資産の期首の帳簿価額は、1円から取得価額まで。0円と、取得価額 + 1円は入らない', async () => {
    const book = await setupAssetBook()

    await expectRejected(book, { type: 'add', ...laptopValues(book, { openingBookValue: 0 }) })
    await expectRejected(book, { type: 'add', ...laptopValues(book, { openingBookValue: 240001 }) })

    const lowest = addAsset(book.store, laptopValues(book, { name: '架空のパソコン1', openingBookValue: 1 }))
    const highest = addAsset(book.store, laptopValues(book, { name: '架空のパソコン2', openingBookValue: 240000 }))
    expect([lowest.openingBookValue, lowest.depreciation, lowest.closingBookValue]).toEqual([1, 0, 1])
    expect([highest.openingBookValue, highest.depreciation, highest.closingBookValue]).toEqual([240000, 60000, 180000])
  })

  it('保存済みの資産の修正でも、範囲の外の期首の帳簿価額と、2007年3月31日以前の取得日は入らない', async () => {
    const book = await setupAssetBook()
    const asset = addAsset(book.store, laptopValues(book))

    await expectRejected(book, { type: 'update', id: asset.id, ...laptopValues(book, { openingBookValue: 0 }) })
    await expectRejected(book, { type: 'update', id: asset.id, ...laptopValues(book, { openingBookValue: 240001 }) })
    await expectRejected(book, { type: 'update', id: asset.id, ...laptopValues(book, { acquiredOn: '2007-03-31' }) })
  })

  it.each(['', '=カメラ', '+カメラ', '-カメラ', '＝カメラ', '＋カメラ', '－カメラ', '−カメラ'])('名前が「%s」の資産は入らない（空と、先頭が式の記号）', async (name) => {
    const book = await setupAssetBook()

    await expectRejected(book, { type: 'add', ...cameraValues(book, { name }) })
  })

  it.each(['@カメラ', 'カメラ-2', 'A=B'])('名前が「%s」の資産は入り、伝票の摘要がその名前になる（先頭の @ と、2文字目より後の記号は止めない）', async (name) => {
    const book = await setupAssetBook()

    const asset = addAsset(book.store, cameraValues(book, { name }))

    expect(asset.name).toBe(name)
    expect(depreciationVouchersOf(openYearOf(book.store)).map((voucher) => voucher.lines[0].text)).toEqual([name])
  })

  it('資産の勘定科目に選べない科目（減価償却累計額、固定資産・繰延資産でない科目）の資産は入らない', async () => {
    const book = await setupAssetBook()
    const year = openYearOf(book.store)
    const accumulated = year.accounts.find((account) => account.role === 'accumulatedDepreciation')
    if (accumulated === undefined) throw new Error('減価償却累計額が無い')

    await expectRejected(book, { type: 'add', ...cameraValues(book, { accountId: accumulated.id }) })
    await expectRejected(book, { type: 'add', ...cameraValues(book, { accountId: book.depreciation }) })
    await expectRejected(book, { type: 'add', ...cameraValues(book, { accountId: book.ownerDraw }) })
  })

  it.each([
    ['取得価額が0円', { cost: 0, openingBookValue: 0 }],
    ['取得価額が整数でない', { cost: 1000.5, openingBookValue: 1000.5 }],
    ['耐用年数が1年', { usefulLife: 1 }],
    ['耐用年数が51年', { usefulLife: 51 }],
    ['事業割合が −1', { businessPercent: -1 }],
    ['事業割合が101', { businessPercent: 101 }],
  ])('%s の資産は入らない', async (_label, patch) => {
    const book = await setupAssetBook()

    await expectRejected(book, { type: 'add', ...cameraValues(book, patch) })
  })

  it('耐用年数は2年から50年まで入る', async () => {
    const book = await setupAssetBook()

    const bicycle = addAsset(book.store, cameraValues(book, { name: '架空の自転車', assetType: 'bicycle', usefulLife: 2 }))
    const building = addAsset(book.store, cameraValues(book, { name: '架空の倉庫', assetType: null, usefulLife: 50 }))

    // 360,000 × 0.500 × 8 ÷ 12 = 120,000、360,000 × 0.020 × 8 ÷ 12 = 4,800
    expect([bicycle.rate, bicycle.depreciation]).toEqual([0.5, 120000])
    expect([building.rate, building.depreciation]).toEqual([0.02, 4800])
  })
})

describe('確定した年度', () => {
  async function closedBook() {
    const book = await setupAssetBook()
    const asset = addAsset(book.store, cameraValues(book))
    await closeOpenYear(book.store)
    return { book, asset }
  }

  it('追加・修正・削除のどれも、帳簿を変えずに closedYear を返す', async () => {
    const { book, asset } = await closedBook()
    const { store } = book
    book.clearWrites()
    const before = openYearOf(store)

    expect(store.changeAssets({ type: 'add', ...laptopValues(book) })).toEqual({ ok: false, reason: 'closedYear' })
    expect(store.changeAssets({ type: 'update', id: asset.id, ...cameraValues(book, { businessPercent: 50 }) })).toEqual({ ok: false, reason: 'closedYear' })
    expect(store.changeAssets({ type: 'delete', id: asset.id })).toEqual({ ok: false, reason: 'closedYear' })
    await store.flushSaves()

    expect(openYearOf(store)).toEqual(before)
    expect(book.bookWritesIn(book.folder)).toEqual([])
  })

  it('取り消し・やり直しでも、資産と伝票は変わらない', async () => {
    const book = await setupAssetBook()
    const { store } = book
    const asset = addAsset(store, cameraValues(book))
    updateAsset(store, asset.id, cameraValues(book, { businessPercent: 50 }))
    store.undo()
    await closeOpenYear(store)
    book.clearWrites()
    const before = openYearOf(store)

    store.undo()
    store.redo()
    await store.flushSaves()

    expect(openYearOf(store)).toEqual(before)
    expect(book.bookWritesIn(book.folder)).toEqual([])
  })

  it('確定と解除を繰り返しても、減価償却の伝票は1つのままで、ID・番号・中身も、伝票の履歴も変わらない', async () => {
    const book = await setupAssetBook()
    const { store } = book
    addAsset(store, cameraValues(book))
    const vouchers = depreciationVouchersOf(openYearOf(store))
    const lastVoucherNo = openYearOf(store).lastVoucherNo

    for (let count = 0; count < 3; count++) {
      await closeOpenYear(store)
      await reopenClosedYear(store)
    }

    const year = openYearOf(store)
    expect(depreciationVouchersOf(year)).toEqual(vouchers)
    expect(year.lastVoucherNo).toBe(lastVoucherNo)
    expect(year.history.filter((item) => item.target === 'voucher')).toEqual([])
    expect(depreciationVouchersOf(await readYearIn(book.storage, book.folder, ASSET_YEAR_FILE))).toEqual(vouchers)
  })
})

describe('「この時点に戻す」のあと', () => {
  it('資産を追加する前の時点に戻すと、資産と伝票の両方が無くなる。追加し直すと、伝票は1つだけ入る', async () => {
    const book = await setupAssetBook()
    const { store } = book
    const backup = await saveYearPoint(book)
    addAsset(store, cameraValues(book))
    const [first] = depreciationSummary(openYearOf(store))
    await store.flushSaves()

    expect(await store.restoreBackup('year', backup)).toEqual({ ok: true })
    await store.flushSaves()

    expect(openYearOf(store).assets).toEqual([])
    expect(depreciationVouchersOf(openYearOf(store))).toEqual([])

    const asset = addAsset(store, cameraValues(book))

    const after = depreciationSummary(openYearOf(store))
    expect(after.map((item) => item.origin)).toEqual([{ assetId: asset.id }])
    // 消えた伝票の ID と番号は、使い回さない
    expect(after[0].id).not.toBe(first.id)
    expect(after[0].no).not.toBe(first.no)
  })

  it('資産を修正する前の時点に戻すと、資産と伝票が、どちらもその時点の内容に戻る（伝票は1つのまま）', async () => {
    const book = await setupAssetBook()
    const { store } = book
    const asset = addAsset(store, cameraValues(book))
    const summary = depreciationSummary(openYearOf(store))
    const backup = await saveYearPoint(book)
    updateAsset(store, asset.id, cameraValues(book, { businessPercent: 50 }))
    await store.flushSaves()

    expect(await store.restoreBackup('year', backup)).toEqual({ ok: true })
    await store.flushSaves()

    expect(openYearOf(store).assets).toEqual([asset])
    expect(depreciationSummary(openYearOf(store))).toEqual(summary)
    const onDisk = await readYearIn(book.storage, book.folder, ASSET_YEAR_FILE)
    expect(onDisk.assets).toEqual([asset])
    expect(depreciationSummary(onDisk)).toEqual(summary)
  })
})

describe('ほかの画面の入口から、減価償却の伝票を変える', () => {
  it('出納帳の行として保存しても、削除しても、振替伝票として訂正・削除しても変わらない。複製はできる', async () => {
    const book = await setupAssetBook()
    const { store } = book
    addAsset(store, cameraValues(book))
    await store.flushSaves()
    book.clearWrites()
    const before = openYearOf(store)
    const [{ id }] = depreciationVouchersOf(before)

    const duplicated = store.duplicateTransferVoucher(id)
    if (duplicated === null) throw new Error('複製できなかった')
    expect(resaveExpense(store, id, book.supplies, 2000, '架空の書き換え')).toBeNull()
    store.deleteVoucher(id)
    expect(store.saveTransferVoucher({ voucherId: id, input: duplicated })).toBeNull()
    store.deleteTransferVoucher(id)
    await store.flushSaves()

    expect(openYearOf(store)).toEqual(before)
    expect(book.bookWritesIn(book.folder)).toEqual([])

    // 複製は、決算整理の新しい振替伝票になる（資産とはつながらない）
    expect(duplicated.isClosing).toBe(true)
    expect(store.saveTransferVoucher({ voucherId: null, input: duplicated })).toMatchObject({ kind: 'transfer', origin: null, closing: true, date: `${ASSET_YEAR}-12-31` })
    expect(depreciationVouchersOf(openYearOf(store))).toEqual(depreciationVouchersOf(before))
  })
})

// 2026年の帳簿（ノートパソコン。期首を 150,000 に手で修正してあり、今期の償却費 60,000・期末 90,000）と、そこから作った2027年の帳簿
async function setupTwoYears() {
  const book = await setupAssetBook()
  const { store } = book
  const asset = addAsset(store, laptopValues(book, { openingBookValue: 150000 }))
  await store.flushSaves()
  const next = await store.createNextYear()
  if (!next.ok) throw new Error(`翌年を作れなかった: ${JSON.stringify(next)}`)
  return { ...book, asset, nextFolder: next.folder }
}

const NEXT_YEAR_FILE = yearFileOf(ASSET_YEAR + 1)

// 前の年（2026年）を開いて資産を修正し、保存する
async function editPrevious(two: Awaited<ReturnType<typeof setupTwoYears>>, patch: Parameters<typeof laptopValues>[1]): Promise<void> {
  await openWith(two.store, two.folder)
  updateAsset(two.store, two.asset.id, laptopValues(two, { openingBookValue: 150000, ...patch }))
  await two.store.flushSaves()
}

function noticesOf(store: Store) {
  return store.openingBookValueNotices.value
}

describe('翌年の作成', () => {
  it('翌年に資産が写り、翌年の期首の帳簿価額は前の年の期末（手で修正した値から続く）。翌年の伝票も1つ入る', async () => {
    const two = await setupTwoYears()
    const { store, asset } = two

    await openWith(store, two.nextFolder)

    const year = openYearOf(store)
    expect(year.year).toBe(ASSET_YEAR + 1)
    expect(year.assets).toEqual([{ ...asset, openingBookValue: 90000, depreciation: 60000, closingBookValue: 30000 }])
    expect(depreciationSummary(year)).toEqual([
      {
        id: expect.any(String),
        no: 1,
        origin: { assetId: asset.id },
        lines: [
          [
            [two.depreciation, 54000],
            [two.equipment, 60000],
          ],
          [[two.ownerDraw, 6000], null],
        ],
      },
    ])
    expect(depreciationVouchersOf(year)[0]).toMatchObject({ date: `${ASSET_YEAR + 1}-12-31`, closing: true, draft: false })
    // 作った翌年のファイルは、読み込みの検査を通る
    expect((await readYearIn(two.storage, two.nextFolder, NEXT_YEAR_FILE)).assets).toEqual(year.assets)
  })

  it('翌年を作っても、前の年の資産と伝票は変わらない（二重にならない）', async () => {
    const book = await setupAssetBook()
    const { store } = book
    addAsset(store, laptopValues(book))
    await store.flushSaves()
    const before = await textsOf(book.storage, book.folder, [ASSET_YEAR_FILE])

    const next = await store.createNextYear()

    expect(next.ok).toBe(true)
    expect(await textsOf(book.storage, book.folder, [ASSET_YEAR_FILE])).toEqual(before)
    expect(depreciationVouchersOf(openYearOf(store))).toHaveLength(1)
  })

  it('翌年を開き直しても、資産も減価償却の伝票（番号・日時）も履歴も変わらない', async () => {
    const two = await setupTwoYears()
    const { store } = two
    await openWith(store, two.nextFolder)
    const before = openYearOf(store)

    await openWith(store, two.folder)
    await openWith(store, two.nextFolder)

    expect(openYearOf(store).assets).toEqual(before.assets)
    expect(depreciationVouchersOf(openYearOf(store))).toEqual(depreciationVouchersOf(before))
    expect(openYearOf(store).history).toEqual(before.history)
  })

  it('翌年を作ったあとに前の年の資産を修正しても、翌年の資産・伝票・ファイルは自動では変わらない', async () => {
    const two = await setupTwoYears()
    const { store } = two
    await openWith(store, two.nextFolder)
    const before = openYearOf(store)
    const text = await textsOf(two.storage, two.nextFolder, [NEXT_YEAR_FILE])

    // 取得価額を 200,000 に修正: 今期の償却費 50,000、期末 150,000 − 50,000 = 100,000
    await editPrevious(two, { cost: 200000 })
    await openWith(store, two.nextFolder)
    await store.flushSaves()

    expect(openYearOf(store).assets).toEqual(before.assets)
    expect(depreciationVouchersOf(openYearOf(store))).toEqual(depreciationVouchersOf(before))
    expect(await textsOf(two.storage, two.nextFolder, [NEXT_YEAR_FILE])).toEqual(text)
  })
})

// 翌年の作成で作った減価償却の伝票が使う勘定科目の「表示」（要件定義.md 5.8「外したあとに…アプリが使ったら、「表示」を自動で付ける」）。
// 2026-12 に取得した 20円・耐用年数2年（償却率0.500）の資産:
//   2026年の償却費は 20 × 0.500 × 1 ÷ 12 = 0.83… → 1円。事業割合50%なら、経費に入る額は 0.5 → 1円で、事業主貸は0円（伝票は事業主貸を使わない）
//   2027年の償却費は 20 × 0.500 = 10円。経費に入る額は5円で、事業主貸は5円（伝票が事業主貸を使う）
describe('翌年の作成で作った伝票が使う勘定科目の「表示」', () => {
  // 2026年の帳簿に上の資産を入れ、事業主貸と、使っていない経費の科目（消耗品費）の「表示」を外してから、翌年を作る。
  // 事業主貸の「表示」を外せるように、土台の帳簿の事業主貸の伝票（6/10 の生活費）は先に削除する
  async function setupHiddenOwnerDraw(businessPercent: number) {
    const book = await setupAssetBook()
    const { store } = book
    for (const voucher of openYearOf(store).vouchers) {
      if (voucher.lines.some((line) => line.debit?.accountId === book.ownerDraw)) store.deleteVoucher(voucher.id)
    }
    addAsset(store, cameraValues(book, { name: '架空の小物', acquiredOn: `${ASSET_YEAR}-12-01`, cost: 20, openingBookValue: 20, assetType: 'bicycle', usefulLife: 2, businessPercent }))
    expect(store.changeAccounts({ type: 'setVisible', id: book.ownerDraw, isVisible: false })).toEqual({ ok: true })
    expect(store.changeAccounts({ type: 'setVisible', id: book.supplies, isVisible: false })).toEqual({ ok: true })
    await store.flushSaves()
    const previousFiles = await textsOf(book.storage, book.folder, [ASSET_YEAR_FILE, OFFICE_FILE])
    const next = await store.createNextYear()
    if (!next.ok) throw new Error(`翌年を作れなかった: ${JSON.stringify(next)}`)
    return { ...book, previousFiles, nextFolder: next.folder }
  }

  const visibleOf = (accounts: readonly { id: string; visible: boolean }[], accountId: string): boolean | undefined => accounts.find((account) => account.id === accountId)?.visible

  // 合計残高試算表（全期間。表示しない科目の行は出さない）に、その勘定科目の行があるか
  function hasTrialBalanceRow(year: YearFile, accountId: string): boolean {
    const balance = buildTrialBalance(year, { period: { type: 'all' }, isInactiveHidden: false })
    return [...balance.balanceSheet, ...balance.incomeStatement].some((item) => item.type === 'account' && item.accountId === accountId)
  }

  it('翌年の伝票が事業主貸を使うと、翌年のその年の帳簿のファイルと office.json の両方で事業主貸が「表示」になり、開き直した翌年の試算表に行が出る。前の年の表示設定は変わらない', async () => {
    const two = await setupHiddenOwnerDraw(50)
    const { store } = two

    const nextYear = await readYearIn(two.storage, two.nextFolder, NEXT_YEAR_FILE)
    const nextOffice = await readOfficeIn(two.storage, two.nextFolder)
    expect(depreciationSummary(nextYear).map((item) => item.lines)).toEqual([
      [
        [
          [two.depreciation, 5],
          [two.equipment, 10],
        ],
        [[two.ownerDraw, 5], null],
      ],
    ])
    expect([visibleOf(nextYear.accounts, two.ownerDraw), visibleOf(nextOffice.accounts, two.ownerDraw)]).toEqual([true, true])
    // 伝票が使わない科目は、非表示のまま
    expect([visibleOf(nextYear.accounts, two.supplies), visibleOf(nextOffice.accounts, two.supplies)]).toEqual([false, false])

    await openWith(store, two.nextFolder)
    expect(endingIn(openYearOf(store), two.ownerDraw, { type: 'all' })).toBe(5)

    expect(await two.storage.readText(two.folder, ASSET_YEAR_FILE)).toBe(two.previousFiles[ASSET_YEAR_FILE])
    const previous = await readOfficeIn(two.storage, two.folder)
    expect(previous).toEqual({
      ...JSON.parse(two.previousFiles[OFFICE_FILE]),
      revision: previous.revision,
      savedAt: previous.savedAt,
      savedBy: previous.savedBy,
      years: [{ year: ASSET_YEAR, folder: '.' }, { year: ASSET_YEAR + 1, folder: `../${ASSET_YEAR + 1}_${OFFICE}.keiricho` }],
    })
  })

  it('事業割合が100で、翌年の伝票が事業主貸を使わなければ、事業主貸は非表示のままで、試算表に行が出ない', async () => {
    const two = await setupHiddenOwnerDraw(100)
    const { store } = two

    const nextYear = await readYearIn(two.storage, two.nextFolder, NEXT_YEAR_FILE)
    const nextOffice = await readOfficeIn(two.storage, two.nextFolder)
    expect(depreciationVouchersOf(nextYear)).toHaveLength(1)
    expect([visibleOf(nextYear.accounts, two.ownerDraw), visibleOf(nextOffice.accounts, two.ownerDraw)]).toEqual([false, false])

    await openWith(store, two.nextFolder)
    expect(hasTrialBalanceRow(openYearOf(store), two.ownerDraw)).toBe(false)
  })
})

describe('前の年の期末と、この年度の期首がずれたときの知らせ', () => {
  it('作ったばかりの翌年には、知らせが無い', async () => {
    const two = await setupTwoYears()

    await openWith(two.store, two.nextFolder)

    expect(noticesOf(two.store)).toEqual([])
  })

  it('前の年の資産を修正してから翌年を開くと、資産ごとに知らせが出る。期首の帳簿価額を前の年の期末に修正すると、消える', async () => {
    const two = await setupTwoYears()
    const { store, asset } = two
    await editPrevious(two, { cost: 200000 })

    await openWith(store, two.nextFolder)

    // 翌年の期首は 90,000 のまま。前の年の期末は 100,000 になった
    expect(noticesOf(store)).toEqual([{ assetId: asset.id, name: 'ノートパソコン', previousClosingBookValue: 100000 }])

    updateAsset(store, asset.id, laptopValues(two, { openingBookValue: 100000 }))

    expect(noticesOf(store)).toEqual([])
    expect(assetOf(openYearOf(store), asset.id)).toMatchObject({ openingBookValue: 100000, depreciation: 60000, closingBookValue: 40000 })
  })

  it('知らせの名前は、この年度の資産の名前。この年度で追加した資産（前の年に同じ ID が無い）には出ない', async () => {
    const two = await setupTwoYears()
    const { store, asset } = two
    await openWith(store, two.nextFolder)

    updateAsset(store, asset.id, laptopValues(two, { name: '架空の古いパソコン', openingBookValue: 80000 }))
    addAsset(store, cameraValues(two, { acquiredOn: '2027-02-01' }))

    expect(noticesOf(store)).toEqual([{ assetId: asset.id, name: '架空の古いパソコン', previousClosingBookValue: 90000 }])
  })

  it.each([
    ['見つからない', async (two: Awaited<ReturnType<typeof setupTwoYears>>) => two.inner.removeFile(two.folder, ASSET_YEAR_FILE)],
    ['壊れていて読めない', async (two: Awaited<ReturnType<typeof setupTwoYears>>) => two.inner.saveText(two.folder, ASSET_YEAR_FILE, '{ 壊れた中身', 'd_aaaaaaaaaaaa')],
  ])('前の年のファイルが%sときは、ずれていても知らせを出さず、資産も変えない', async (_label, breakPrevious) => {
    const two = await setupTwoYears()
    const { store, asset } = two
    await openWith(store, two.nextFolder)
    updateAsset(store, asset.id, laptopValues(two, { openingBookValue: 80000 }))
    await store.flushSaves()
    expect(noticesOf(store)).toHaveLength(1)
    const assets = openYearOf(store).assets
    await breakPrevious(two)

    // アプリを起動し直して、翌年を開く
    const { store: reopened } = await setupStore({ storage: two.storage, now: () => new Date('2027-01-11T09:30:00+09:00') })
    await openWith(reopened, two.nextFolder)

    expect(noticesOf(reopened)).toEqual([])
    expect(openYearOf(reopened).assets).toEqual(assets)
  })

  it('確定済みの年度では知らせを出さず、確定を解除すると、また出る', async () => {
    const two = await setupTwoYears()
    const { store, asset } = two
    await openWith(store, two.nextFolder)
    updateAsset(store, asset.id, laptopValues(two, { openingBookValue: 80000 }))
    const notices = noticesOf(store)
    expect(notices).toHaveLength(1)

    await closeOpenYear(store)
    expect(noticesOf(store)).toEqual([])

    // 確定済みのまま開き直しても、出ない
    await openWith(store, two.folder)
    await openWith(store, two.nextFolder)
    expect(noticesOf(store)).toEqual([])

    await reopenClosedYear(store)
    expect(noticesOf(store)).toEqual(notices)
    expect(assetOf(openYearOf(store), asset.id).openingBookValue).toBe(80000)
  })
})
