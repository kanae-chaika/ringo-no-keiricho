// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { clickRow, fieldIn, focusField, focusNewRow, leaveTable, newRow, press, readSavedYear, rowByColumn, rowContaining, settle, tableRows, typeAndTab, typeText } from './cashbookInput'
import { confirmDelete } from './deleteConfirm'
import { mountApp, storageWithLedgers } from './mountApp'
import { TEST_YEAR, yearFolderOf } from './support'

enableAutoUnmount(afterEach)

// 保存形式.md 4.1・4.7、要件定義.md 4章・5.10。出納帳の画面からキーで訂正・削除・取り消し・やり直しをしたときに、
// その年の帳簿のファイルの履歴と伝票番号がどう残るかを確かめる。履歴の項目の中身は tests/ledger-history.test.ts と
// tests/app/ledger-history.test.ts で確かめる。
const NOW = () => new Date('2026-05-20T09:30:00+09:00')
const OFFICE = '架空の事業所'
const FOLDER = yearFolderOf(OFFICE, TEST_YEAR)

// 伝票のない新しい帳簿を開き、出納帳（現金）を出す。
async function mountEmptyCashbook() {
  const storage = await storageWithLedgers([{ name: OFFICE, filing: 'blue', year: TEST_YEAR }])
  const mounted = await mountApp(storage, NOW)
  await mounted.session.openBook(FOLDER)
  await flushPromises()
  return { ...mounted, storage }
}

// 新しい行に、日付・相手科目（消耗品費）・摘要を入れ、支出の欄まで進む。まだ行を離れない。
async function typeRowWithoutAmount(wrapper: VueWrapper, text: string): Promise<void> {
  await focusNewRow(wrapper)
  await typeAndTab('5/3')
  await typeAndTab('消耗')
  await typeAndTab(text)
}

// 表にある行の、その名前の欄に入る。
async function enterField(wrapper: VueWrapper, text: string, name: '摘要' | '支出'): Promise<void> {
  const index = tableRows(wrapper).indexOf(rowContaining(wrapper, text))
  await clickRow(tableRows(wrapper)[index])
  await focusField(fieldIn(tableRows(wrapper)[index], name))
}

// 入力している行を離れる（新しい行の日付の欄に入る）。
async function leaveRow(wrapper: VueWrapper): Promise<void> {
  // いちばん下の入力途中の行を入力している間は、新しい行が出ていない
  if (newRow(wrapper).contains(document.activeElement)) await leaveTable(wrapper)
  await clickRow(newRow(wrapper))
  await focusField(fieldIn(newRow(wrapper), '日付'))
}

describe('出納帳の画面から入れた訂正・削除・取り消し・やり直し', () => {
  it('金額を直す・行を消す・command + Z・shift + command + Z のたびに、その年の帳簿のファイルの履歴が1件ずつ増える', async () => {
    const { wrapper, store, storage } = await mountEmptyCashbook()
    await typeRowWithoutAmount(wrapper, '架空の筆記具')
    await typeText('1280')
    await press('Tab')
    await settle(store)
    const added = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(added.vouchers).toHaveLength(1)
    expect(added.vouchers[0]).toMatchObject({ draft: false, no: 1 })
    // 新しい伝票は履歴に書かない
    expect(added.history).toEqual([])
    const voucherId = added.vouchers[0].id

    await enterField(wrapper, '架空の筆記具', '支出')
    await typeAndTab('900')
    await settle(store)
    const edited = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(edited.history.map((entry) => `${entry.action}/${entry.cause}`)).toEqual(['edit/input'])

    await enterField(wrapper, '架空の筆記具', '摘要')
    await press('Backspace', { metaKey: true })
    // 帳簿に入った行なので、確認の窓が出る（Issue 旧#30）
    await confirmDelete()
    await settle(store)
    const deleted = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(deleted.vouchers).toEqual([])
    expect(deleted.history.map((entry) => `${entry.action}/${entry.cause}`)).toEqual(['edit/input', 'delete/input'])

    await press('z', { metaKey: true })
    await settle(store)
    const undone = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(undone.vouchers.map((voucher) => voucher.id)).toEqual([voucherId])
    expect(undone.history.map((entry) => `${entry.action}/${entry.cause}`)).toEqual(['edit/input', 'delete/input', 'restore/undo'])

    await press('Z', { metaKey: true, shiftKey: true })
    await settle(store)
    const redone = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(redone.vouchers).toEqual([])
    expect(redone.history.map((entry) => `${entry.action}/${entry.cause}`)).toEqual(['edit/input', 'delete/input', 'restore/undo', 'delete/redo'])
    expect(redone.history.map((entry) => entry.seq)).toEqual([1, 2, 3, 4])
    expect(redone.history.every((entry) => entry.target === 'voucher' && entry.id === voucherId && entry.no === 1)).toBe(true)
  })

  it('金額を直しても、番号と記帳日は変わらない', async () => {
    const { wrapper, store, storage } = await mountEmptyCashbook()
    await typeRowWithoutAmount(wrapper, '架空の筆記具')
    await typeText('1280')
    await press('Tab')
    await settle(store)
    const added = (await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers[0]
    expect(typeof added.enteredAt).toBe('string')

    await enterField(wrapper, '架空の筆記具', '支出')
    await typeAndTab('900')
    await settle(store)

    const edited = (await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers[0]
    expect(edited.lines[0].debit?.amount).toBe(900)
    expect(edited).toMatchObject({ id: added.id, no: 1, enteredAt: added.enteredAt })
  })
})

describe('出納帳の画面の入力途中の行', () => {
  it('番号を出さず、書き直しても履歴に残らない。そろって行を離れると、番号が付いて表に出る', async () => {
    const { wrapper, store, storage } = await mountEmptyCashbook()
    await typeRowWithoutAmount(wrapper, '架空の途中')
    await leaveTable(wrapper)
    await settle(store)
    const draft = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(draft.vouchers).toHaveLength(1)
    expect(draft.vouchers[0]).toMatchObject({ draft: true, no: null, enteredAt: null })
    expect(draft.lastVoucherNo).toBe(0)
    expect(rowByColumn(rowContaining(wrapper, '架空の途中')).番号).not.toMatch(/\d/)

    await enterField(wrapper, '架空の途中', '摘要')
    await typeText('書き直した途中')
    await leaveRow(wrapper)
    await settle(store)
    const rewritten = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(rewritten.vouchers[0]).toMatchObject({ draft: true, no: null, lines: [{ text: '書き直した途中' }] })
    expect(rewritten.history).toEqual([])

    await enterField(wrapper, '書き直した途中', '支出')
    await typeAndTab('1280')
    await settle(store)
    const confirmed = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(confirmed.vouchers[0]).toMatchObject({ draft: false, no: 1 })
    expect(confirmed.lastVoucherNo).toBe(1)
    expect(confirmed.history).toEqual([])
    expect(rowByColumn(rowContaining(wrapper, '書き直した途中')).番号).toBe('1')
  })

  it('入力途中の行を command + delete で消しても、履歴に残らず、番号も使わない', async () => {
    const { wrapper, store, storage } = await mountEmptyCashbook()
    await typeRowWithoutAmount(wrapper, '架空の途中')
    await leaveTable(wrapper)
    await settle(store)
    expect((await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers).toHaveLength(1)

    await enterField(wrapper, '架空の途中', '摘要')
    await press('Backspace', { metaKey: true })
    await settle(store)

    const saved = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(saved.vouchers).toEqual([])
    expect(saved.history).toEqual([])
    expect(saved.lastVoucherNo).toBe(0)
  })
})
