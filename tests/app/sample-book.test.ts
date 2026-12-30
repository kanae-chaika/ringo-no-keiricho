import { describe, expect, it } from 'vitest'
import { parseOfficeFile, parseYearFile } from '@core/io'
import type { Voucher } from '@core/model'
import { createStorage } from '../../src/storage'
import { ACCOUNT, TEST_YEAR, setupStore } from './support'

// Tauri の外（このテストは node で動く）では、ブラウザ用の保存先が選ばれ、見本の帳簿が初めから入っている。
// 見本の帳簿の場所は、最近開いた帳簿の一覧から知る（はじめの画面と同じ）。
async function openSampleFiles() {
  const storage = await createStorage()
  const { store } = await setupStore({ storage })
  const books = await store.listRecentBooks()
  expect(books).toHaveLength(1)
  const folder = books[0].folder
  return {
    store,
    book: books[0],
    entries: await storage.listDir(folder),
    officeText: await storage.readText(folder, 'office.json'),
    yearText: await storage.readText(folder, `${TEST_YEAR}.json`),
  }
}

function cashSide(voucher: Voucher): 'debit' | 'credit' | null {
  const line = voucher.lines[0]
  if (line.debit?.accountId === ACCOUNT.cash) return 'debit'
  if (line.credit?.accountId === ACCOUNT.cash) return 'credit'
  return null
}

describe('ブラウザ用の見本の帳簿', () => {
  it('最近開いた帳簿の一覧に、見本の帳簿（2026年）が1つだけあり、開ける。最後に開いた帳簿は無い', async () => {
    const { store, book } = await openSampleFiles()

    expect(book).toMatchObject({ officeName: '見本の青果店', year: TEST_YEAR, lastOpenedAt: expect.any(String), isAvailable: true })
    expect(book.folder.endsWith('.keiricho')).toBe(true)
    // 起動しただけでは開かず、はじめの画面に出す
    expect(store.settings.value?.lastBook).toBeNull()
  })

  it('年度のフォルダの直下に、事業所のファイルとその年の帳簿のファイルだけがある', async () => {
    const { entries } = await openSampleFiles()

    expect(entries).toEqual([
      { name: `${TEST_YEAR}.json`, isDirectory: false },
      { name: 'office.json', isDirectory: false },
    ])
  })

  it('事業所のファイルとその年の帳簿のファイルが core/io の検査を通り、一覧の事業所の名前・年度と同じ', async () => {
    const { book, officeText, yearText } = await openSampleFiles()

    const office = parseOfficeFile(officeText)
    const year = parseYearFile(yearText)

    expect(office).toMatchObject({ ok: true })
    expect(year).toMatchObject({ ok: true })
    if (!office.ok || !year.ok) return
    expect(year.value.officeId).toBe(office.value.id)
    expect(year.value.year).toBe(book.year)
    expect(office.value.name).toBe(book.officeName)
  })

  it('出納帳の伝票が数件あり、どれも行が1つで現金の科目を使い、収入と支出の両方がある', async () => {
    const { yearText } = await openSampleFiles()
    const year = parseYearFile(yearText)
    if (!year.ok) throw new Error('その年の帳簿のファイルが検査に通らない')

    const cashbook = year.value.vouchers.filter((voucher) => voucher.kind === 'cashbook')

    expect(cashbook.length).toBeGreaterThanOrEqual(2)
    expect(cashbook.map((voucher) => voucher.lines.length)).toEqual(cashbook.map(() => 1))
    const sides = cashbook.map(cashSide)
    expect(sides).not.toContain(null)
    // 現金が借方なら収入、貸方なら支出
    expect(sides).toContain('debit')
    expect(sides).toContain('credit')
  })
})
