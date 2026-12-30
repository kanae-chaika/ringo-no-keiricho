// 資産管理台帳（Issue 旧#58）のテストで使う、帳簿の用意と store の操作。
// store は本物を使い、保存先だけをメモリにする。帳簿は架空のもの。
import { expect } from 'vitest'
import type { AssetOperation } from '@core/closing'
import type { Asset, Voucher, YearFile } from '@core/model'
import type { LedgerStore } from '../../src/stores/ledger'
import { ALLOCATION_YEAR, ALLOCATION_YEAR_FILE, setupAllocationBook } from './allocation'
import { readJson, stampOf } from './backups'
import { accountByName, accountByRole, openYearOf } from './yearsPage'

// 帳簿の年度（2026年）と、そのその年の帳簿のファイルの名前
export const ASSET_YEAR = ALLOCATION_YEAR
export const ASSET_YEAR_FILE = ALLOCATION_YEAR_FILE

// 入力欄の8項目と、期首の帳簿価額（追加と修正で同じ）
export type AssetValues = Omit<Extract<AssetOperation, { type: 'add' }>, 'type'>

// 架空の帳簿（2026年。確定した伝票は2件で、資産は無い。tests/app/allocation.ts の setupAllocationBook）を開いたところ。
// 今日は 2027-01-10 で、時計は呼ぶたびに1分進む。
export async function setupAssetBook() {
  const context = await setupAllocationBook()
  const year = openYearOf(context.store)
  return {
    ...context,
    equipment: accountByName(year, '工具器具備品').id,
    vehicle: accountByName(year, '車両運搬具').id,
    depreciation: accountByRole(year, 'depreciation').id,
  }
}

export type AssetBook = Awaited<ReturnType<typeof setupAssetBook>>

// 年度の中（2026-05-20）に取得した、360,000円・カメラ（5年、償却率0.200）・事業割合80%の資産（docs/design/InputStates.dc.html の13）。
// 今期の償却費は 360,000 × 0.200 × 8 ÷ 12 = 48,000、経費に入る額は 38,400、事業主貸は 9,600、期末は 312,000
export function cameraValues(book: Pick<AssetBook, 'equipment'>, patch: Partial<AssetValues> = {}): AssetValues {
  return { name: 'デジタルカメラ', accountId: book.equipment, acquiredOn: '2026-05-20', cost: 360000, assetType: 'camera', usefulLife: 5, businessPercent: 80, openingBookValue: 360000, ...patch }
}

// 年度より前（2025-04-10）に取得した、240,000円・パソコン（4年、償却率0.250）・事業割合90%の資産。
// 期首の帳簿価額は、取得日から計算した値（240,000 − 240,000 × 0.250 × 9 ÷ 12 = 195,000）。
// 今期の償却費は 60,000、経費に入る額は 54,000、事業主貸は 6,000、期末は 135,000
export function laptopValues(book: Pick<AssetBook, 'equipment'>, patch: Partial<AssetValues> = {}): AssetValues {
  return { name: 'ノートパソコン', accountId: book.equipment, acquiredOn: '2025-04-10', cost: 240000, assetType: 'computer', usefulLife: 4, businessPercent: 90, openingBookValue: 195000, ...patch }
}

// 資産を追加する。追加した資産を返す
export function addAsset(store: LedgerStore, values: AssetValues): Asset {
  expect(store.changeAssets({ type: 'add', ...values })).toEqual({ ok: true })
  const added = openYearOf(store).assets.at(-1)
  if (added === undefined) throw new Error('資産を追加できなかった')
  return added
}

export function updateAsset(store: LedgerStore, id: string, values: AssetValues): void {
  expect(store.changeAssets({ type: 'update', id, ...values })).toEqual({ ok: true })
}

export function assetOf(year: YearFile, id: string): Asset {
  const found = year.assets.find((asset) => asset.id === id)
  if (found === undefined) throw new Error(`資産 ${id} が無い`)
  return found
}

export function depreciationVouchersOf(year: YearFile): Voucher[] {
  return year.vouchers.filter((voucher) => voucher.kind === 'depreciation')
}

// 減価償却の伝票の、見分けに使う中身（ID・番号・資産の ID・行ごとの借方と貸方の [勘定科目, 金額]。その側が無ければ null）
export function depreciationSummary(year: YearFile) {
  return depreciationVouchersOf(year).map((voucher) => ({
    id: voucher.id,
    no: voucher.no,
    origin: voucher.origin,
    lines: voucher.lines.map((line) => [line.debit && [line.debit.accountId, line.debit.amount], line.credit && [line.credit.accountId, line.credit.amount]]),
  }))
}

// 帳簿に足された履歴（from 件目より後）の、[対象, 操作, 方法, ID]
export function historyAfter(year: YearFile, from: number) {
  return year.history.slice(from).map((item) => [item.target, item.action, item.cause, item.id])
}

// 「現在の時点を保存」でその年の帳簿のファイルを写し、写したバックアップの名前を返す
export async function saveYearPoint(book: Pick<AssetBook, 'store' | 'storage' | 'folder'>): Promise<string> {
  await book.store.flushSaves()
  expect(await book.store.saveCurrentPoint()).toEqual({ type: 'saved' })
  return `${stampOf((await readJson(book.storage, book.folder, ASSET_YEAR_FILE)).savedAt as string)}-manual.json`
}
