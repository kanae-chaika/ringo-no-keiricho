import { describe, expect, it, vi } from 'vitest'
import { serializeOfficeFile } from '@core/io'
import type { TransferVoucherInput } from '@core/ledger'
import type { Bookmark } from '@core/model'
import type { LedgerStore } from '../../src/stores/ledger'
import { ACCOUNT, SAMPLE_YEAR, SUB_ACCOUNT, createSampleOffice } from '../fixtures/sampleBook'
import { blankLine, blankSide, line, side, voucherInput } from '../fixtures/transferInput'
import { V1_ACCOUNT, V1_OFFICE_NAME, V1_YEAR, createVersion1Office, createVersion1Year, toFileText } from '../fixtures/version1Book'
import { readSavedYear } from './cashbookInput'
import { createTestStorage, setupStore } from './support'
import { closeSampleYear, readOffice, readYear, setupSampleLedger } from './transferLedger'

// ブックマークの追加・ひな型・削除（保存形式.md 3.3、要件定義.md 5.4）。

const SAMPLE_BOOKMARK = createSampleOffice().bookmarks[0]

// 借方が地代家賃（金額は空）、貸方が普通預金 / A銀行の 70,000円
function rentInput(): TransferVoucherInput {
  return voucherInput('1/31', [line(side(ACCOUNT.rent), side(ACCOUNT.ordinaryDeposit, '70,000', SUB_ACCOUNT.bankA), '架空の家賃'), blankLine()])
}

function bookmarksOf(store: LedgerStore): Bookmark[] {
  if (store.office.value === null) throw new Error('帳簿を開いていない')
  return store.office.value.bookmarks
}

describe('ブックマークを追加する', () => {
  it('勘定科目の名前・日付・空の行を持たず、空の金額は null のまま、一覧の最後に入る', async () => {
    const { storage, store, folder } = await setupSampleLedger()

    const result = store.addBookmark({ name: '架空の家賃', input: rentInput() })
    await store.flushSaves()

    if (!result.ok) throw new Error(`追加できなかった: ${result.reason}`)
    expect(result.id).toMatch(/^b_[0-9a-z]{12}$/)
    expect((await readOffice(storage, folder)).bookmarks).toEqual([
      SAMPLE_BOOKMARK,
      {
        id: result.id,
        name: '架空の家賃',
        lines: [
          {
            debit: { accountId: ACCOUNT.rent, subAccountId: null, amount: null },
            credit: { accountId: ACCOUNT.ordinaryDeposit, subAccountId: SUB_ACCOUNT.bankA, amount: 70000 },
            text: '架空の家賃',
          },
        ],
      },
    ])
  })

  it('使っていない側は null になる', async () => {
    const { store } = await setupSampleLedger()

    store.addBookmark({ name: '借方だけ', input: voucherInput('', [line(side(ACCOUNT.rent, '100'), blankSide())]) })

    expect(bookmarksOf(store).at(-1)?.lines).toEqual([{ debit: { accountId: ACCOUNT.rent, subAccountId: null, amount: 100 }, credit: null, text: '' }])
  })

  it('摘要だけの行は、借方と貸方が null の行として入り、ファイルを読み直せる', async () => {
    const { storage, store, folder } = await setupSampleLedger()

    store.addBookmark({ name: '摘要だけ', input: voucherInput('', [line(blankSide(), blankSide(), '摘要')]) })
    await store.flushSaves()

    expect((await readOffice(storage, folder)).bookmarks.at(-1)?.lines).toEqual([{ debit: null, credit: null, text: '摘要' }])
  })

  it('1回の取り消しで消え、やり直すと戻る', async () => {
    const { storage, store, folder } = await setupSampleLedger()
    store.addBookmark({ name: '架空の家賃', input: rentInput() })
    const added = bookmarksOf(store)

    store.undo()
    await store.flushSaves()
    expect((await readOffice(storage, folder)).bookmarks).toEqual([SAMPLE_BOOKMARK])
    expect(store.canUndo.value).toBe(false)

    store.redo()
    await store.flushSaves()
    expect((await readOffice(storage, folder)).bookmarks).toEqual(added)
  })

  it('乱数が今あるブックマークと同じ ID を作っても、ID は重ならず、元のブックマークは変わらない', async () => {
    const existing: Bookmark = { ...SAMPLE_BOOKMARK, id: 'b_aaaaaaaaaaa1' }
    const { store, forceNextId } = await setupSampleLedger({ editOffice: (office) => ({ ...office, bookmarks: [existing] }) })
    forceNextId('aaaaaaaaaaa1')

    const result = store.addBookmark({ name: '架空の家賃', input: rentInput() })

    expect(result).toEqual({ ok: true, id: expect.not.stringMatching(/^b_aaaaaaaaaaa1$/) })
    expect(bookmarksOf(store)).toHaveLength(2)
    expect(bookmarksOf(store)[0]).toEqual(existing)
  })

  it.each<[string, string, string, TransferVoucherInput]>([
    ['名前が空', 'emptyName', '', rentInput()],
    ['名前が空白だけ', 'emptyName', ' 　', rentInput()],
    ['日付のほかに何も入っていない', 'noLines', '名前', voucherInput('1/31', [blankLine()])],
    ['読めない金額がある', 'invalidAmount', '名前', voucherInput('', [line(side(ACCOUNT.rent, '1a'), blankSide())])],
    ['科目の無い側に金額がある', 'missingAccount', '名前', voucherInput('', [line(side(ACCOUNT.rent, '100'), side(null, '100'))])],
    ['office.json に無い勘定科目を指す', 'unknownAccount', '名前', voucherInput('', [line(side('k_999', '100'), blankSide())])],
    [
      'office.json に無い補助科目を指す',
      'unknownAccount',
      '名前',
      voucherInput('', [line(side(ACCOUNT.ordinaryDeposit, '100', 's_aaaaaaaaaaa9'), blankSide())]),
    ],
  ])('%sときは、理由（%s）を返して追加しない', async (_label, reason, name, input) => {
    const { storage, store } = await setupSampleLedger()
    const saveText = vi.spyOn(storage, 'saveText')

    expect(store.addBookmark({ name, input })).toEqual({ ok: false, reason })
    await store.flushSaves()

    expect(bookmarksOf(store)).toEqual([SAMPLE_BOOKMARK])
    expect(saveText).not.toHaveBeenCalled()
    expect(store.canUndo.value).toBe(false)
  })
})

describe('ブックマークから作る伝票のひな型', () => {
  it.each([true, false])('日付は空、決算整理かどうかは渡した値（%s）で、null の金額は空になる。帳簿は変えない', async (isClosing) => {
    const { store } = await setupSampleLedger()

    const input = store.createTransferInputFromBookmark({ bookmarkId: SAMPLE_BOOKMARK.id, isClosing })

    expect(input).toEqual({
      dateInput: '',
      isClosing,
      lines: [
        line(side(ACCOUNT.rent, '70000'), side(ACCOUNT.ordinaryDeposit, '70000', SUB_ACCOUNT.bankA), '家賃'),
        line(side(ACCOUNT.utilities), side(ACCOUNT.ordinaryDeposit, '', SUB_ACCOUNT.bankA), '電気代'),
      ],
    })
    expect(store.canUndo.value).toBe(false)
  })

  it('その年の帳簿のファイルに無い勘定科目の側は、勘定科目を選んでいない状態にする', async () => {
    const { store } = await setupSampleLedger()
    store.applyChange('year', (year) => ({ ...year, accounts: year.accounts.filter((account) => account.id !== ACCOUNT.utilities) }))

    const input = store.createTransferInputFromBookmark({ bookmarkId: SAMPLE_BOOKMARK.id, isClosing: false })

    expect(input?.lines[1]).toMatchObject({
      debit: { accountId: null, subAccountId: null },
      credit: { accountId: ACCOUNT.ordinaryDeposit, subAccountId: SUB_ACCOUNT.bankA },
      text: '電気代',
    })
  })

  it('その年の帳簿のファイルに無い補助科目の側も、勘定科目を選んでいない状態にする', async () => {
    const { store } = await setupSampleLedger()
    store.applyChange('year', (year) => ({
      ...year,
      accounts: year.accounts.map((account) => (account.id === ACCOUNT.ordinaryDeposit ? { ...account, subAccounts: [] } : account)),
    }))

    const input = store.createTransferInputFromBookmark({ bookmarkId: SAMPLE_BOOKMARK.id, isClosing: false })

    expect(input?.lines[0]).toEqual(line(side(ACCOUNT.rent, '70000'), side(null, '70000'), '家賃'))
  })

  it('無いブックマークからは作らない', async () => {
    const { store } = await setupSampleLedger()

    expect(store.createTransferInputFromBookmark({ bookmarkId: 'b_aaaaaaaaaaa9', isClosing: false })).toBeNull()
  })
})

describe('ブックマークを削除する', () => {
  it('選んだものだけが消え、1回の取り消しで元の並びに戻り、やり直すと消える', async () => {
    const other: Bookmark = { ...SAMPLE_BOOKMARK, id: 'b_aaaaaaaaaaa1', name: '残すもの' }
    const { storage, store, folder } = await setupSampleLedger({ editOffice: (office) => ({ ...office, bookmarks: [SAMPLE_BOOKMARK, other] }) })

    store.deleteBookmark(SAMPLE_BOOKMARK.id)
    await store.flushSaves()
    expect((await readOffice(storage, folder)).bookmarks).toEqual([other])

    store.undo()
    await store.flushSaves()
    expect((await readOffice(storage, folder)).bookmarks).toEqual([SAMPLE_BOOKMARK, other])
    expect(store.canUndo.value).toBe(false)

    store.redo()
    expect(bookmarksOf(store)).toEqual([other])
  })
})

// 変更と並べ替えのテストで使う、3件の一覧（見本のブックマークの前後に、架空のものを1件ずつ）
const FIRST: Bookmark = {
  id: 'b_aaaaaaaaaaa1',
  name: '架空の電気代',
  lines: [{ debit: { accountId: ACCOUNT.utilities, subAccountId: null, amount: 3000 }, credit: { accountId: ACCOUNT.cash, subAccountId: null, amount: 3000 }, text: '架空の電気代' }],
}
const LAST: Bookmark = {
  id: 'b_aaaaaaaaaaa3',
  name: '架空の売上の入金',
  lines: [{ debit: { accountId: ACCOUNT.cash, subAccountId: null, amount: null }, credit: { accountId: ACCOUNT.sales, subAccountId: null, amount: null }, text: '架空の売上' }],
}
const setupThreeBookmarks = () => setupSampleLedger({ editOffice: (office) => ({ ...office, bookmarks: [FIRST, SAMPLE_BOOKMARK, LAST] }) })

// rentInput() から作ったブックマークの行
const RENT_LINES: Bookmark['lines'] = [
  {
    debit: { accountId: ACCOUNT.rent, subAccountId: null, amount: null },
    credit: { accountId: ACCOUNT.ordinaryDeposit, subAccountId: SUB_ACCOUNT.bankA, amount: 70000 },
    text: '架空の家賃',
  },
]

describe('ブックマークの中身を変更する', () => {
  it('同じ ID のまま、名前と行だけが変わり、一覧の位置とほかのブックマークは変わらない。ファイルを読み直せる', async () => {
    const { storage, store, folder } = await setupThreeBookmarks()

    const result = store.updateBookmark({ bookmarkId: SAMPLE_BOOKMARK.id, name: '架空の家賃', input: rentInput() })
    await store.flushSaves()

    expect(result).toEqual({ ok: true })
    expect((await readOffice(storage, folder)).bookmarks).toEqual([FIRST, { id: SAMPLE_BOOKMARK.id, name: '架空の家賃', lines: RENT_LINES }, LAST])
  })

  it('金額が空でも、貸借が合っていなくても保存できる', async () => {
    const { store } = await setupThreeBookmarks()

    const result = store.updateBookmark({
      bookmarkId: FIRST.id,
      name: FIRST.name,
      input: voucherInput('', [line(side(ACCOUNT.utilities, '1000'), side(ACCOUNT.cash), '架空の電気代'), blankLine()]),
    })

    expect(result).toEqual({ ok: true })
    expect(bookmarksOf(store)[0].lines).toEqual([
      { debit: { accountId: ACCOUNT.utilities, subAccountId: null, amount: 1000 }, credit: { accountId: ACCOUNT.cash, subAccountId: null, amount: null }, text: '架空の電気代' },
    ])
  })

  it('ブックマークから作って保存した伝票と、その年の帳簿のファイルは変わらない', async () => {
    const { storage, store, folder } = await setupThreeBookmarks()
    const fromBookmark = store.createTransferInputFromBookmark({ bookmarkId: SAMPLE_BOOKMARK.id, isClosing: false })
    if (fromBookmark === null) throw new Error('ブックマークから伝票を作れなかった')
    const voucher = store.saveTransferVoucher({ voucherId: null, input: { ...fromBookmark, dateInput: '1/31' } })
    if (voucher === null) throw new Error('伝票を保存できなかった')
    await store.flushSaves()
    const yearBefore = await readYear(storage, folder)
    const saveText = vi.spyOn(storage, 'saveText')

    store.updateBookmark({ bookmarkId: SAMPLE_BOOKMARK.id, name: '架空の家賃', input: rentInput() })
    await store.flushSaves()

    expect((await readOffice(storage, folder)).bookmarks[1].lines).toEqual(RENT_LINES)
    // 伝票・訂正と削除の履歴・revision を含めて、その年の帳簿のファイルは書き換えない
    expect(await readYear(storage, folder)).toEqual(yearBefore)
    expect(saveText.mock.calls.map(([, path]) => path)).not.toContain(`${SAMPLE_YEAR}.json`)
    expect(yearBefore.vouchers.find((item) => item.id === voucher.id)?.lines[0].text).toBe('家賃')
  })

  it('1回の取り消しで元の中身に戻り、やり直すと変えた中身になる', async () => {
    const { storage, store, folder } = await setupThreeBookmarks()
    store.updateBookmark({ bookmarkId: SAMPLE_BOOKMARK.id, name: '架空の家賃', input: rentInput() })
    const changed = bookmarksOf(store)

    store.undo()
    await store.flushSaves()
    expect((await readOffice(storage, folder)).bookmarks).toEqual([FIRST, SAMPLE_BOOKMARK, LAST])
    expect(store.canUndo.value).toBe(false)

    store.redo()
    await store.flushSaves()
    expect((await readOffice(storage, folder)).bookmarks).toEqual(changed)
  })

  it('中身が今と同じなら、帳簿を変えず、取り消しの1回分も積まない', async () => {
    const { storage, store } = await setupThreeBookmarks()
    const same = store.createTransferInputFromBookmark({ bookmarkId: SAMPLE_BOOKMARK.id, isClosing: false })
    if (same === null) throw new Error('ブックマークから入力を作れなかった')
    const saveText = vi.spyOn(storage, 'saveText')

    const result = store.updateBookmark({ bookmarkId: SAMPLE_BOOKMARK.id, name: SAMPLE_BOOKMARK.name, input: same })
    await store.flushSaves()

    expect(result).toEqual({ ok: true })
    expect(bookmarksOf(store)).toEqual([FIRST, SAMPLE_BOOKMARK, LAST])
    expect(saveText).not.toHaveBeenCalled()
    expect(store.canUndo.value).toBe(false)
  })

  // 追加と同じ判定
  it.each<[string, string, string, TransferVoucherInput]>([
    ['名前が空', 'emptyName', '', rentInput()],
    ['名前が空白だけ', 'emptyName', ' 　', rentInput()],
    ['行が無い', 'noLines', '名前', voucherInput('', [blankLine()])],
    ['読めない金額がある', 'invalidAmount', '名前', voucherInput('', [line(side(ACCOUNT.rent, '1a'), blankSide())])],
    ['科目の無い側に金額がある', 'missingAccount', '名前', voucherInput('', [line(side(ACCOUNT.rent, '100'), side(null, '100'))])],
    ['office.json に無い勘定科目を指す', 'unknownAccount', '名前', voucherInput('', [line(side('k_999', '100'), blankSide())])],
  ])('%sときは、理由（%s）を返して変更しない', async (_label, reason, name, input) => {
    const { storage, store } = await setupThreeBookmarks()
    const saveText = vi.spyOn(storage, 'saveText')

    expect(store.updateBookmark({ bookmarkId: SAMPLE_BOOKMARK.id, name, input })).toEqual({ ok: false, reason })
    await store.flushSaves()

    expect(bookmarksOf(store)).toEqual([FIRST, SAMPLE_BOOKMARK, LAST])
    expect(saveText).not.toHaveBeenCalled()
    expect(store.canUndo.value).toBe(false)
  })

  it('無いブックマークは変更せず、ブックマークを足しもしない', async () => {
    const { storage, store } = await setupThreeBookmarks()
    const saveText = vi.spyOn(storage, 'saveText')

    const result = store.updateBookmark({ bookmarkId: 'b_aaaaaaaaaaa9', name: '架空の家賃', input: rentInput() })
    await store.flushSaves()

    expect(result.ok).toBe(false)
    expect(bookmarksOf(store)).toEqual([FIRST, SAMPLE_BOOKMARK, LAST])
    expect(saveText).not.toHaveBeenCalled()
    expect(store.canUndo.value).toBe(false)
  })
})

// 借方が地代家賃（金額は空）、貸方が普通預金 / A銀行の 70,000円で、摘要が text の1行
function inputWithText(text: string): TransferVoucherInput {
  return voucherInput('', [line(side(ACCOUNT.rent), side(ACCOUNT.ordinaryDeposit, '70,000', SUB_ACCOUNT.bankA), text), blankLine()])
}

// 変更の画面の摘要は、振替伝票の表と同じく、先頭が式の記号なら保存できない（要件定義.md 4章「確定と間違い」・5.4）。
describe('ブックマークの変更で、先頭が式の記号の摘要', () => {

  it.each([
    ['=', '=40/10'],
    ['+', '+架空の家賃'],
    ['-', '-架空の家賃'],
    ['＝', '＝架空の家賃'],
    ['＋', '＋架空の家賃'],
    ['－', '－架空の家賃'],
    ['−', '−架空の家賃'],
  ])('先頭が「%s」の摘要は断り、帳簿を変えず、取り消しにも積まない', async (_symbol, text) => {
    const { storage, store } = await setupThreeBookmarks()
    const saveText = vi.spyOn(storage, 'saveText')

    const result = store.updateBookmark({ bookmarkId: SAMPLE_BOOKMARK.id, name: '架空の家賃', input: inputWithText(text) })
    await store.flushSaves()

    expect(result.ok).toBe(false)
    expect(bookmarksOf(store)).toEqual([FIRST, SAMPLE_BOOKMARK, LAST])
    expect(saveText).not.toHaveBeenCalled()
    expect(store.canUndo.value).toBe(false)
  })

  it.each([
    ['先頭の @', '@架空の店名'],
    ['2文字目の -', '家-賃'],
    ['2文字目より後の ＝', '架空＝家賃'],
  ])('%sの摘要は保存できる', async (_label, text) => {
    const { store } = await setupThreeBookmarks()

    const result = store.updateBookmark({ bookmarkId: SAMPLE_BOOKMARK.id, name: '架空の家賃', input: inputWithText(text) })

    expect(result).toEqual({ ok: true })
    expect(bookmarksOf(store)[1].lines[0].text).toBe(text)
  })

  it('帳簿にある記号の摘要のブックマークを、中身を変えずに保存すると、帳簿を変えずに ok を返す', async () => {
    const symbolBookmark: Bookmark = { ...LAST, lines: [{ ...LAST.lines[0], text: '-架空の売上' }] }
    const { storage, store } = await setupSampleLedger({ editOffice: (office) => ({ ...office, bookmarks: [FIRST, SAMPLE_BOOKMARK, symbolBookmark] }) })
    const same = store.createTransferInputFromBookmark({ bookmarkId: symbolBookmark.id, isClosing: false })
    if (same === null) throw new Error('ブックマークから入力を作れなかった')
    const saveText = vi.spyOn(storage, 'saveText')

    const result = store.updateBookmark({ bookmarkId: symbolBookmark.id, name: symbolBookmark.name, input: same })
    await store.flushSaves()

    expect(result).toEqual({ ok: true })
    expect(bookmarksOf(store)).toEqual([FIRST, SAMPLE_BOOKMARK, symbolBookmark])
    expect(saveText).not.toHaveBeenCalled()
    expect(store.canUndo.value).toBe(false)
  })

  it('帳簿にある記号の摘要のブックマークで、ほかの欄だけを変えても、記号の摘要が残るなら断る', async () => {
    const symbolBookmark: Bookmark = { ...LAST, lines: [{ ...LAST.lines[0], text: '-架空の売上' }] }
    const { store } = await setupSampleLedger({ editOffice: (office) => ({ ...office, bookmarks: [FIRST, SAMPLE_BOOKMARK, symbolBookmark] }) })

    const result = store.updateBookmark({
      bookmarkId: symbolBookmark.id,
      name: symbolBookmark.name,
      input: voucherInput('', [line(side(ACCOUNT.cash, '500'), side(ACCOUNT.sales, '500'), '-架空の売上'), blankLine()]),
    })

    expect(result.ok).toBe(false)
    expect(bookmarksOf(store)).toEqual([FIRST, SAMPLE_BOOKMARK, symbolBookmark])
  })

})

// 追加でも、変更と同じく、先頭が式の記号の摘要がある伝票は追加しない（要件定義.md 4章「確定と間違い」・5.4）。
describe('ブックマークを追加するときの、先頭が式の記号の摘要', () => {
  it.each([
    ['=', '=40/10'],
    ['+', '+架空の家賃'],
    ['-', '-架空の家賃'],
    ['＝', '＝架空の家賃'],
    ['＋', '＋架空の家賃'],
    ['－', '－架空の家賃'],
    ['−', '−架空の家賃'],
  ])('先頭が「%s」の摘要は断り、帳簿を変えず、取り消しにも積まない', async (_symbol, text) => {
    const { storage, store } = await setupSampleLedger()
    const saveText = vi.spyOn(storage, 'saveText')

    const result = store.addBookmark({ name: '架空の家賃', input: inputWithText(text) })
    await store.flushSaves()

    expect(result).toEqual({ ok: false, reason: 'leadingFormulaSymbol' })
    expect(bookmarksOf(store)).toEqual([SAMPLE_BOOKMARK])
    expect(saveText).not.toHaveBeenCalled()
    expect(store.canUndo.value).toBe(false)
  })

  it('記号の無い行のあとの行の摘要が、先頭が記号でも断る', async () => {
    const { store } = await setupSampleLedger()
    const input = voucherInput('', [
      line(side(ACCOUNT.rent), side(ACCOUNT.ordinaryDeposit, '70,000', SUB_ACCOUNT.bankA), '架空の家賃'),
      line(side(ACCOUNT.utilities, '3000'), side(ACCOUNT.cash, '3000'), '－架空の電気代'),
    ])

    expect(store.addBookmark({ name: '架空の家賃', input })).toEqual({ ok: false, reason: 'leadingFormulaSymbol' })
    expect(bookmarksOf(store)).toEqual([SAMPLE_BOOKMARK])
  })

  it('名前が空なら、記号より先に名前の理由を返す', async () => {
    const { store } = await setupSampleLedger()

    expect(store.addBookmark({ name: ' ', input: inputWithText('-架空の家賃') })).toEqual({ ok: false, reason: 'emptyName' })
  })

  it('中身の形の理由を、記号より先に返す', async () => {
    const { store } = await setupSampleLedger()
    const input = voucherInput('', [line(side(ACCOUNT.rent, '1a'), side(ACCOUNT.cash, '1000'), '-架空の家賃')])

    expect(store.addBookmark({ name: '架空の家賃', input })).toEqual({ ok: false, reason: 'invalidAmount' })
  })

  it.each([
    ['先頭の @', '@架空の店名'],
    ['2文字目の -', '家-賃'],
    ['2文字目より後の ＝', '架空＝家賃'],
  ])('%sの摘要は追加でき、摘要がそのまま入る', async (_label, text) => {
    const { store } = await setupSampleLedger()

    const result = store.addBookmark({ name: '架空の家賃', input: inputWithText(text) })

    expect(result.ok).toBe(true)
    expect(bookmarksOf(store)).toHaveLength(2)
    expect(bookmarksOf(store).at(-1)?.lines[0].text).toBe(text)
  })
})

// すでに保存してある、先頭が記号の摘要のブックマークは、そのまま残す（要件定義.md 5.4）。
describe('先頭が式の記号の摘要のブックマークがある帳簿', () => {
  const symbolBookmarks: Bookmark[] = [
    { ...FIRST, lines: [{ ...FIRST.lines[0], text: '-架空の電気代' }] },
    { ...LAST, lines: [{ ...LAST.lines[0], text: '＝架空の売上' }] },
    { id: 'b_aaaaaaaaaaa4', name: '架空の摘要だけ', lines: [{ debit: null, credit: null, text: '−架空の摘要' }] },
  ]

  it('開いても、ブックマークの中身もファイルも変わらない', async () => {
    const { storage, store, folder } = await setupSampleLedger({ editOffice: (office) => ({ ...office, bookmarks: symbolBookmarks }) })

    await store.flushSaves()

    expect(bookmarksOf(store)).toEqual(symbolBookmarks)
    // 開く前に入れたファイルの文字のまま
    expect(await storage.readText(folder, 'office.json')).toBe(serializeOfficeFile({ ...createSampleOffice(), bookmarks: symbolBookmarks }))
    expect(store.canUndo.value).toBe(false)
  })

  it('選んで作る伝票の入力の摘要は、記号のまま入る', async () => {
    const { store } = await setupSampleLedger({ editOffice: (office) => ({ ...office, bookmarks: symbolBookmarks }) })

    const texts = symbolBookmarks.map((bookmark) => store.createTransferInputFromBookmark({ bookmarkId: bookmark.id, isClosing: false })?.lines[0].text)

    expect(texts).toEqual(['-架空の電気代', '＝架空の売上', '−架空の摘要'])
  })
})

describe('ブックマークを並べ替える', () => {
  it('一覧の順だけが変わり、ファイルの配列も同じ順になる。その年の帳簿のファイルは変わらない', async () => {
    const { storage, store, folder } = await setupThreeBookmarks()
    const yearBefore = await readYear(storage, folder)

    const isMoved = store.moveBookmark({ bookmarkId: FIRST.id, gapIndex: 3 })
    await store.flushSaves()

    expect(isMoved).toBe(true)
    expect((await readOffice(storage, folder)).bookmarks).toEqual([SAMPLE_BOOKMARK, LAST, FIRST])
    expect((await readYear(storage, folder)).vouchers).toEqual(yearBefore.vouchers)
  })

  it('1回の取り消しで元の並びに戻り、やり直すと並べ替えた並びになる', async () => {
    const { storage, store, folder } = await setupThreeBookmarks()
    store.moveBookmark({ bookmarkId: LAST.id, gapIndex: 0 })

    store.undo()
    await store.flushSaves()
    expect((await readOffice(storage, folder)).bookmarks).toEqual([FIRST, SAMPLE_BOOKMARK, LAST])
    expect(store.canUndo.value).toBe(false)

    store.redo()
    await store.flushSaves()
    expect((await readOffice(storage, folder)).bookmarks).toEqual([LAST, FIRST, SAMPLE_BOOKMARK])
  })

  it.each<[string, string, number]>([
    ['いちばん上を、さらに上へ', FIRST.id, 0],
    ['いちばん下を、さらに下へ', LAST.id, 3],
    ['無いブックマークを', 'b_aaaaaaaaaaa9', 0],
  ])('%s動かそうとしても、帳簿を変えず、取り消しの1回分も積まない', async (_label, bookmarkId, gapIndex) => {
    const { storage, store } = await setupThreeBookmarks()
    const saveText = vi.spyOn(storage, 'saveText')

    expect(store.moveBookmark({ bookmarkId, gapIndex })).toBe(false)
    await store.flushSaves()

    expect(bookmarksOf(store)).toEqual([FIRST, SAMPLE_BOOKMARK, LAST])
    expect(saveText).not.toHaveBeenCalled()
    expect(store.canUndo.value).toBe(false)
  })
})

describe('変更と並べ替えのあとで、帳簿を開き直す', () => {
  it('変えた中身と並びが残っている', async () => {
    const { storage, store, folder } = await setupThreeBookmarks()
    store.updateBookmark({ bookmarkId: SAMPLE_BOOKMARK.id, name: '架空の家賃', input: rentInput() })
    store.moveBookmark({ bookmarkId: SAMPLE_BOOKMARK.id, gapIndex: 0 })
    await store.flushSaves()

    const reopened = await setupStore({ storage, now: () => new Date('2024-12-13T09:30:00+09:00') })
    expect((await reopened.store.openLedger(folder)).ok).toBe(true)

    expect(bookmarksOf(reopened.store)).toEqual([{ id: SAMPLE_BOOKMARK.id, name: '架空の家賃', lines: RENT_LINES }, FIRST, LAST])
  })

  it('前に作った帳簿（版1）のブックマークも変更・並べ替えでき、開き直しても残る。勘定科目と伝票は変わらない', async () => {
    const phone = {
      id: 'b_aaaaaaaaaaa1',
      name: '架空の通信費',
      lines: [
        { debit: { accountId: V1_ACCOUNT.communication, subAccountId: null, amount: 3000 }, credit: { accountId: V1_ACCOUNT.cash, subAccountId: null, amount: 3000 }, text: '架空の電話代' },
      ],
    }
    const envelope = {
      id: 'b_aaaaaaaaaaa2',
      name: '架空の封筒',
      lines: [
        { debit: { accountId: V1_ACCOUNT.supplies, subAccountId: null, amount: null }, credit: { accountId: V1_ACCOUNT.cash, subAccountId: null, amount: null }, text: '架空の封筒' },
      ],
    }
    const storage = createTestStorage()
    const folder = await storage.createYearFolder(`${V1_YEAR}_${V1_OFFICE_NAME}`)
    if (folder === null) throw new Error('年度のフォルダを作れなかった')
    await storage.saveText(folder, 'office.json', toFileText({ ...createVersion1Office(), bookmarks: [phone, envelope] }), 'd_bbbbbbbbbbbb')
    await storage.saveText(folder, `${V1_YEAR}.json`, toFileText(createVersion1Year()), 'd_bbbbbbbbbbbb')
    const { store } = await setupStore({ storage })
    expect((await store.openLedger(folder)).ok).toBe(true)
    await store.flushSaves()
    expect(bookmarksOf(store)).toEqual([phone, envelope])
    const officeBefore = await readOffice(storage, folder)
    const yearBefore = await readSavedYear(storage, folder, V1_YEAR)

    const result = store.updateBookmark({
      bookmarkId: envelope.id,
      name: '架空の文具',
      input: voucherInput('', [line(side(V1_ACCOUNT.supplies, '1200'), side(V1_ACCOUNT.cash, '1200'), '架空の文具')]),
    })
    const isMoved = store.moveBookmark({ bookmarkId: envelope.id, gapIndex: 0 })
    await store.flushSaves()
    const reopened = await setupStore({ storage })
    expect((await reopened.store.openLedger(folder)).ok).toBe(true)
    await reopened.store.flushSaves()

    expect({ result, isMoved }).toEqual({ result: { ok: true }, isMoved: true })
    const changed = {
      id: envelope.id,
      name: '架空の文具',
      lines: [
        { debit: { accountId: V1_ACCOUNT.supplies, subAccountId: null, amount: 1200 }, credit: { accountId: V1_ACCOUNT.cash, subAccountId: null, amount: 1200 }, text: '架空の文具' },
      ],
    }
    const officeAfter = await readOffice(storage, folder)
    expect(officeAfter.bookmarks).toEqual([changed, phone])
    expect(bookmarksOf(reopened.store)).toEqual([changed, phone])
    expect(officeAfter.accounts).toEqual(officeBefore.accounts)
    const yearAfter = await readSavedYear(storage, folder, V1_YEAR)
    expect(yearAfter.vouchers).toEqual(yearBefore.vouchers)
    expect(yearAfter.history).toEqual(yearBefore.history)
    expect(yearAfter.accounts).toEqual(yearBefore.accounts)
  })
})

describe('確定済みの年度', () => {
  it('ブックマークの変更も並べ替えもしない', async () => {
    const { storage, store } = await setupSampleLedger({
      editYear: closeSampleYear,
      editOffice: (office) => ({ ...office, bookmarks: [FIRST, SAMPLE_BOOKMARK, LAST] }),
    })
    const saveText = vi.spyOn(storage, 'saveText')

    expect(store.updateBookmark({ bookmarkId: SAMPLE_BOOKMARK.id, name: '架空の家賃', input: rentInput() })).toEqual({ ok: false, reason: 'closedYear' })
    expect(store.moveBookmark({ bookmarkId: FIRST.id, gapIndex: 3 })).toBe(false)
    await store.flushSaves()

    expect(bookmarksOf(store)).toEqual([FIRST, SAMPLE_BOOKMARK, LAST])
    expect(saveText).not.toHaveBeenCalled()
  })

  it('ブックマークの追加も削除もしない', async () => {
    const { storage, store } = await setupSampleLedger({ editYear: closeSampleYear })
    const saveText = vi.spyOn(storage, 'saveText')

    expect(store.addBookmark({ name: '架空の家賃', input: rentInput() })).toEqual({ ok: false, reason: 'closedYear' })
    store.deleteBookmark(SAMPLE_BOOKMARK.id)
    await store.flushSaves()

    expect(bookmarksOf(store)).toEqual([SAMPLE_BOOKMARK])
    expect(saveText).not.toHaveBeenCalled()
  })
})
