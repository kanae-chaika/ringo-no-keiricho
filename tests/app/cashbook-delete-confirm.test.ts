// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import type { Voucher, YearFile } from '@core/model'
import type { LedgerStorage } from '../../src/storage/types'
import type { LedgerStore } from '../../src/stores/ledger'
import { V1_OFFICE_NAME, V1_VOUCHER, V1_YEAR, createVersion1Office, createVersion1Year, toFileText } from '../fixtures/version1Book'
import { clickRow, fieldIn, focusField, press, readSavedYear, rowContaining, settle, tableRows, typeText } from './cashbookInput'
import { LINE_TITLE, cancelDelete, confirmDelete, expectDeleteDialogForm, requireDeleteDialog } from './deleteConfirm'
import { editYearFile, mountApp, storageWithLedgers } from './mountApp'
import { openNoticeDialog } from './procedures'
import { ACCOUNT, TEST_YEAR, cashIncomeVoucher, createTestStorage, yearFolderOf } from './support'

enableAutoUnmount(afterEach)

// Issue 旧#30、要件定義.md 4章・5.10。出納帳で行を command + delete で消すときの確認の窓。
// 帳簿に入った行（訂正・削除の履歴に残る行）では窓を出し、入力途中の行では出さない。
// 窓の見出しは、行を消す操作なので「この行を削除しますか？」（docs/design/Main.dc.html に足す見本と同じ）。
const NOW = () => new Date('2026-05-20T09:30:00+09:00')
const OFFICE = '架空の事業所'
const OTHER_OFFICE = '架空の別の事業所'
const FOLDER = yearFolderOf(OFFICE, TEST_YEAR)
const OTHER_FOLDER = yearFolderOf(OTHER_OFFICE, TEST_YEAR)
const YEAR_FILE = `${TEST_YEAR}.json`

const ENTERED_ID = 'v_aaaaaaaaaab1'
const RETURNED_ID = 'v_aaaaaaaaaab2'
const NEVER_ENTERED_ID = 'v_aaaaaaaaaab3'

const historyOf = (year: YearFile): string[] => year.history.map((entry) => `${entry.action}/${entry.cause}`)

// 相手科目の無い、入力途中の現金の収入（4/2）。帳簿に入ったあと入力途中に戻った伝票は、番号と記帳日を持つ
function draftIncome(id: string, numbering: { no: number; enteredAt: string } | { no: null; enteredAt: null }, text: string): Voucher {
  return {
    id,
    ...numbering,
    date: `${TEST_YEAR}-04-02`,
    closing: false,
    kind: 'cashbook',
    draft: true,
    origin: null,
    lines: [
      {
        debit: { accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount: 5000 },
        credit: { accountId: null, accountName: null, subAccountId: null, subAccountName: null, amount: 5000 },
        text,
      },
    ],
    createdAt: '2026-04-02T10:00:00+09:00',
    businessPercent: null,
    updatedAt: '2026-04-02T10:00:00+09:00',
  }
}

// 帳簿に入った行（no 1。摘要は「見本の売上」）、帳簿に入ったあと入力途中に戻った行（no 2）、一度も帳簿に入っていない入力途中の行
function withRows(year: YearFile): YearFile {
  const returned = draftIncome(RETURNED_ID, { no: 2, enteredAt: '2026-04-02T10:00:00+09:00' }, '架空の戻った途中')
  const neverEntered = draftIncome(NEVER_ENTERED_ID, { no: null, enteredAt: null }, '架空の途中')
  return { ...year, lastVoucherNo: 2, vouchers: [cashIncomeVoucher(ENTERED_ID, 1), returned, neverEntered] }
}

async function mountCashbook() {
  const storage = await storageWithLedgers([
    { name: OFFICE, filing: 'blue', year: TEST_YEAR },
    { name: OTHER_OFFICE, filing: 'blue', year: TEST_YEAR },
  ])
  await editYearFile(storage, FOLDER, TEST_YEAR, withRows)
  const mounted = await mountApp(storage, NOW)
  await mounted.session.openBook(FOLDER)
  await flushPromises()
  return { ...mounted, storage }
}

// 摘要がその文字の行の、摘要の欄に入る
async function enterRow(wrapper: VueWrapper, text: string): Promise<void> {
  const index = tableRows(wrapper).indexOf(rowContaining(wrapper, text))
  await clickRow(tableRows(wrapper)[index])
  await focusField(fieldIn(tableRows(wrapper)[index], '摘要'))
}

// その年の帳簿のファイルの文字（保存を待ってから読む）
async function savedText(store: LedgerStore, storage: LedgerStorage, folder = FOLDER): Promise<string> {
  await settle(store)
  return storage.readText(folder, YEAR_FILE)
}

async function pressDelete(): Promise<void> {
  await press('Backspace', { metaKey: true })
}

describe('出納帳で帳簿に入った行を消すとき', () => {
  it('command + delete で窓が出る。窓は Issue の形で、フォーカスは窓の中にあり、伝票はまだ帳簿にある', async () => {
    const { wrapper, store, storage } = await mountCashbook()
    const before = await savedText(store, storage)
    await enterRow(wrapper, '見本の売上')

    await pressDelete()

    const dialog = requireDeleteDialog()
    expectDeleteDialogForm(dialog, LINE_TITLE)
    expect(dialog.contains(document.activeElement)).toBe(true)
    expect(await savedText(store, storage)).toBe(before)
    expect(store.year.value?.vouchers.some((voucher) => voucher.id === ENTERED_ID)).toBe(true)
  })

  it('「削除」で伝票が消え、履歴に削除が1件残る。command + Z で戻り、shift + command + Z でもう一度消える', async () => {
    const { wrapper, store, storage } = await mountCashbook()
    await enterRow(wrapper, '見本の売上')
    await pressDelete()

    await confirmDelete()
    await settle(store)

    expect(openNoticeDialog()).toBeNull()
    const deleted = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(deleted.vouchers.some((voucher) => voucher.id === ENTERED_ID)).toBe(false)
    expect(historyOf(deleted)).toEqual(['delete/input'])
    expect(tableRows(wrapper).some((row) => (row.textContent ?? '').includes('見本の売上'))).toBe(false)

    await press('z', { metaKey: true })
    await settle(store)
    const undone = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(undone.vouchers.find((voucher) => voucher.id === ENTERED_ID)).toMatchObject({ no: 1, draft: false })
    expect(historyOf(undone)).toEqual(['delete/input', 'restore/undo'])

    await press('Z', { metaKey: true, shiftKey: true })
    await settle(store)
    const redone = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(redone.vouchers.some((voucher) => voucher.id === ENTERED_ID)).toBe(false)
    expect(historyOf(redone)).toEqual(['delete/input', 'restore/undo', 'delete/redo'])
  })

  it('「やめる」で窓が閉じ、帳簿は変わらない。打ちかけの値は保存されずに行に残る', async () => {
    const { wrapper, store, storage } = await mountCashbook()
    const before = await savedText(store, storage)
    await enterRow(wrapper, '見本の売上')
    await typeText('架空の打ちかけ')
    await pressDelete()
    requireDeleteDialog()

    await cancelDelete()

    expect(openNoticeDialog()).toBeNull()
    expect(await savedText(store, storage)).toBe(before)
    expect(store.canUndo.value).toBe(false)
    expect(fieldIn(rowContaining(wrapper, '架空の打ちかけ'), '摘要').value).toBe('架空の打ちかけ')
  })

  // 取り消しのキーは画面ごとに受けているので、部品のテストとは別に、画面ごとに確かめる
  it('窓が出ている間に command + Z を押しても、取り消しは動かず、窓も出たまま', async () => {
    const { wrapper, store, storage } = await mountCashbook()
    // 取り消せる変更を1つ作っておく（入力途中の行を消す）
    store.deleteVoucher(NEVER_ENTERED_ID)
    const before = await savedText(store, storage)
    expect(store.canUndo.value).toBe(true)
    await enterRow(wrapper, '見本の売上')
    await pressDelete()
    requireDeleteDialog()

    await press('z', { metaKey: true })

    requireDeleteDialog()
    expect(await savedText(store, storage)).toBe(before)
    expect(store.canUndo.value).toBe(true)
  })

  it('帳簿に入ったあと入力途中に戻った行も、消すと履歴に残るので、窓を出す', async () => {
    const { wrapper, store, storage } = await mountCashbook()
    const before = await savedText(store, storage)
    await enterRow(wrapper, '架空の戻った途中')

    await pressDelete()

    expectDeleteDialogForm(requireDeleteDialog(), LINE_TITLE)
    expect(await savedText(store, storage)).toBe(before)
  })
})

describe('出納帳で窓を出さないとき', () => {
  it('一度も帳簿に入っていない入力途中の行は、窓を出さずにすぐ消え、履歴に残らない', async () => {
    const { wrapper, store, storage } = await mountCashbook()
    await enterRow(wrapper, '架空の途中')

    await pressDelete()
    await settle(store)

    expect(openNoticeDialog()).toBeNull()
    const saved = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(saved.vouchers.some((voucher) => voucher.id === NEVER_ENTERED_ID)).toBe(false)
    expect(saved.history).toEqual([])
  })
})

describe('窓を出したまま帳簿が変わったとき', () => {
  it('同じ帳簿を開き直すと、窓は消え、何も消えていない', async () => {
    const { wrapper, store, storage, session } = await mountCashbook()
    const before = await savedText(store, storage)
    await enterRow(wrapper, '見本の売上')
    await pressDelete()
    requireDeleteDialog()

    await session.openBook(FOLDER)
    await flushPromises()

    expect(openNoticeDialog()).toBeNull()
    expect(await savedText(store, storage)).toBe(before)
    expect(store.year.value?.vouchers.some((voucher) => voucher.id === ENTERED_ID)).toBe(true)
  })

  it('別の帳簿に切り替えると、窓は消え、前の帳簿から何も消えていない', async () => {
    const { wrapper, store, storage, session } = await mountCashbook()
    const before = await savedText(store, storage)
    await enterRow(wrapper, '見本の売上')
    await pressDelete()
    requireDeleteDialog()

    await session.openBook(OTHER_FOLDER)
    await flushPromises()

    expect(openNoticeDialog()).toBeNull()
    await settle(store)
    expect(await storage.readText(FOLDER, YEAR_FILE)).toBe(before)
  })
})

describe('前に作った帳簿（版1）を開いて消すとき', () => {
  async function mountVersion1Cashbook() {
    const storage = createTestStorage()
    const folder = await storage.createYearFolder(`${V1_YEAR}_${V1_OFFICE_NAME}`)
    if (folder === null) throw new Error('年度のフォルダを作れなかった')
    await storage.saveText(folder, 'office.json', toFileText(createVersion1Office()), 'd_bbbbbbbbbbbb')
    await storage.saveText(folder, `${V1_YEAR}.json`, toFileText(createVersion1Year()), 'd_bbbbbbbbbbbb')
    const mounted = await mountApp(storage, NOW)
    await mounted.session.openBook(folder)
    await flushPromises()
    await settle(mounted.store)
    return { ...mounted, storage, folder }
  }

  it('帳簿に入っていた行は窓を出し、「削除」で消えて履歴に残り、command + Z で戻る', async () => {
    const { wrapper, store, storage, folder } = await mountVersion1Cashbook()
    await enterRow(wrapper, '架空の封筒')
    await pressDelete()

    expectDeleteDialogForm(requireDeleteDialog(), LINE_TITLE)
    await confirmDelete()
    await settle(store)

    const deleted = await readSavedYear(storage, folder, V1_YEAR)
    expect(deleted.vouchers.some((voucher) => voucher.id === V1_VOUCHER.envelope)).toBe(false)
    expect(deleted.history).toMatchObject([{ target: 'voucher', action: 'delete', cause: 'input', id: V1_VOUCHER.envelope, no: 2 }])

    await press('z', { metaKey: true })
    await settle(store)
    const undone = await readSavedYear(storage, folder, V1_YEAR)
    expect(undone.vouchers.find((voucher) => voucher.id === V1_VOUCHER.envelope)).toMatchObject({ no: 2, draft: false })
    expect(historyOf(undone)).toEqual(['delete/input', 'restore/undo'])
  })

  it('入力途中だった行（開くと番号の無い入力途中の伝票になる）は、窓を出さずに消え、履歴に残らない', async () => {
    const { wrapper, store, storage, folder } = await mountVersion1Cashbook()
    await enterRow(wrapper, '架空の途中その一')

    await pressDelete()
    await settle(store)

    expect(openNoticeDialog()).toBeNull()
    const saved = await readSavedYear(storage, folder, V1_YEAR)
    expect(saved.vouchers.some((voucher) => voucher.id === V1_VOUCHER.draftWithDate)).toBe(false)
    expect(saved.history).toEqual([])
  })
})
