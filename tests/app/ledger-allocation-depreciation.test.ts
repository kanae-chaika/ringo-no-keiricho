import { describe, expect, it } from 'vitest'
import type { YearFile } from '@core/model'
import { allocationSummary, closeOpenYear, endingOf, registerAllocation, reopenClosedYear } from './allocation'
import { addAsset, cameraValues, laptopValues, saveYearPoint, setupAssetBook, updateAsset } from './assets'
import type { AssetBook } from './assets'
import { openYearOf } from './yearsPage'

// Issue 旧#58 減価償却費を按分一括に登録したときに、二重に按分しないことを、store の入口で確かめる
// （要件定義.md 5.5・5.7、保存形式.md 4.5。人の回答で決まったこと: 案A）。
// 資産の事業割合で事業主貸に分けた減価償却の伝票は、按分一括の1年の合計に入れない。事業割合が100の資産の伝票は入れる。
// 試算表の今の時点の金額と、確定したときに入る按分の伝票が、同じ金額になることを見る。帳簿は架空のもの（2026年）。
//
// 用意する資産（tests/app/assets.ts）:
//   ノートパソコン（事業割合90%）: 償却費 60,000 のうち、減価償却費 54,000・事業主貸 6,000
//   デジタルカメラ（事業割合100%にする）: 償却費 48,000 が、すべて減価償却費
// 減価償却費を事業用50%で登録すると、1年の合計は 48,000、私用は 24,000。確定後の減価償却費は 54,000 + 48,000 − 24,000 = 78,000

const BUSINESS_PERCENT = 50

function statementYearOf(book: AssetBook): YearFile {
  const year = book.store.statementYear.value
  if (year === null) throw new Error('帳簿を開いていない')
  return year
}

// 90%と100%の資産を追加し、減価償却費を按分一括に登録した帳簿
async function setupMixedBook() {
  const book = await setupAssetBook()
  const laptop = addAsset(book.store, laptopValues(book))
  const camera = addAsset(book.store, cameraValues(book, { businessPercent: 100 }))
  const row = registerAllocation(book.store, book.depreciation, null, BUSINESS_PERCENT)
  return { ...book, laptop, camera, row }
}

describe('事業割合90%と100%の資産がある年度で、減価償却費を按分一括に登録する', () => {
  it('試算表の今の時点の金額は、100%の資産の分だけを按分した金額になる', async () => {
    const book = await setupMixedBook()
    const ownerDrawBefore = endingOf(openYearOf(book.store), book.ownerDraw)

    const statementYear = statementYearOf(book)

    expect(endingOf(statementYear, book.depreciation)).toBe(78000)
    expect(endingOf(statementYear, book.ownerDraw)).toBe(ownerDrawBefore + 24000)
  })

  it('確定すると、私用 24,000 の按分の伝票が1つ入り、減価償却費は 78,000 になる', async () => {
    const book = await setupMixedBook()

    await closeOpenYear(book.store)

    const year = openYearOf(book.store)
    expect(allocationSummary(year)).toEqual([
      { id: expect.any(String), no: expect.any(Number), origin: { allocationId: book.row.id }, lineCount: 1, debit: [book.ownerDraw, null, 24000], credit: [book.depreciation, null, 24000] },
    ])
    expect(endingOf(year, book.depreciation)).toBe(78000)
  })

  it('確定・解除・確定し直しをしても、按分の伝票は同じ1つで、私用は 24,000 のまま', async () => {
    const book = await setupMixedBook()
    await closeOpenYear(book.store)
    const [first] = allocationSummary(openYearOf(book.store))

    await reopenClosedYear(book.store)
    expect(endingOf(statementYearOf(book), book.depreciation)).toBe(78000)
    await closeOpenYear(book.store)

    const year = openYearOf(book.store)
    expect(allocationSummary(year)).toEqual([first])
    expect(first.credit).toEqual([book.depreciation, null, 24000])
    expect(endingOf(year, book.depreciation)).toBe(78000)
  })

  it('確定の前の時点に「この時点に戻す」で戻してから確定しても、按分の伝票は1つで、私用は 24,000', async () => {
    const book = await setupMixedBook()
    const backup = await saveYearPoint(book)
    await closeOpenYear(book.store)
    await reopenClosedYear(book.store)

    expect(await book.store.restoreBackup('year', backup)).toEqual({ ok: true })
    await book.store.flushSaves()
    await closeOpenYear(book.store)

    const year = openYearOf(book.store)
    expect(allocationSummary(year).map((item) => [item.origin, item.credit])).toEqual([[{ allocationId: book.row.id }, [book.depreciation, null, 24000]]])
    expect(endingOf(year, book.depreciation)).toBe(78000)
  })
})

describe('資産の事業割合を、あとから100未満に変える', () => {
  it('2つとも100%で確定したあと、解除して1つを90%に変えると、今の時点の金額も確定し直した伝票も、二重に按分しない', async () => {
    const book = await setupAssetBook()
    const laptop = addAsset(book.store, laptopValues(book, { businessPercent: 100 }))
    addAsset(book.store, cameraValues(book, { businessPercent: 100 }))
    const row = registerAllocation(book.store, book.depreciation, null, BUSINESS_PERCENT)
    await closeOpenYear(book.store)
    // 2つとも100%: 1年の合計は 60,000 + 48,000 = 108,000、私用は 54,000
    const [first] = allocationSummary(openYearOf(book.store))
    expect(first).toMatchObject({ origin: { allocationId: row.id }, credit: [book.depreciation, null, 54000] })
    await reopenClosedYear(book.store)

    updateAsset(book.store, laptop.id, laptopValues(book, { businessPercent: 90 }))

    expect(endingOf(statementYearOf(book), book.depreciation)).toBe(78000)
    await closeOpenYear(book.store)
    const year = openYearOf(book.store)
    // 同じ伝票（ID・番号はそのまま）が、24,000 に訂正される
    expect(allocationSummary(year)).toEqual([{ ...first, credit: [book.depreciation, null, 24000], debit: [book.ownerDraw, null, 24000] }])
    expect(endingOf(year, book.depreciation)).toBe(78000)
  })
})
