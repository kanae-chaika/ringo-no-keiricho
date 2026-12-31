// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { alertTexts, clickRow, fieldIn, focusField, focusNewRow, leaveTable, newRow, press, readSavedYear, rowByColumn, rowContaining, settle, tableRows, typeAndTab } from './cashbookInput'
import { mountApp, textOf } from './mountApp'
import { TEST_YEAR, createTestStorage, yearFolderOf } from './support'

enableAutoUnmount(afterEach)

// order「テスト」の「閉じて開き直す」: 新しい帳簿を作り、出納帳の画面から行を入れて保存し、同じ年度のフォルダから読み直すと同じ行が出る。
// 保存先はブラウザ用の実装（メモリ）。開き直すときは、store とセッションを作り直す。
const NOW = () => new Date('2026-05-20T09:30:00+09:00')
const OFFICE = '架空の事業所'
const FOLDER = yearFolderOf(OFFICE, TEST_YEAR)

const ENTERED_ROW = { 番号: '1', 日付: '5/3', 相手科目: '消耗品費', 補助科目: '', 摘要: '架空の筆記具', 収入: '', 支出: '1,280', 残高: '-1,280' }

describe('閉じて開き直す', () => {
  it('新しい帳簿の出納帳に入れた行が、同じ保存先から開き直しても同じ行として出る', async () => {
    const storage = createTestStorage()
    const first = await mountApp(storage, NOW)
    const created = await first.session.createAndOpen({ name: OFFICE, filing: 'blue', year: TEST_YEAR })
    if (!created.ok) throw new Error(`帳簿を作れなかった: ${JSON.stringify(created)}`)
    await flushPromises()
    expect(textOf(first.wrapper.get('main').get('h1'))).toBe('出納帳')

    await focusNewRow(first.wrapper)
    await typeAndTab('5/3')
    await typeAndTab('消耗')
    await typeAndTab('架空の筆記具')
    await typeAndTab('1280')
    await settle(first.store)

    expect(rowByColumn(rowContaining(first.wrapper, '架空の筆記具'))).toEqual(ENTERED_ROW)
    const saved = await readSavedYear(storage, created.folder, TEST_YEAR)
    expect(saved.vouchers).toHaveLength(1)
    expect(saved.vouchers[0]).toMatchObject({ kind: 'cashbook', draft: false })
    expect(saved.vouchers[0].lines).toHaveLength(1)
    first.wrapper.unmount()

    const second = await mountApp(storage, NOW)
    await second.session.openBook(FOLDER)
    await flushPromises()

    expect(textOf(second.wrapper.get('main').get('h1'))).toBe('出納帳')
    expect(rowByColumn(rowContaining(second.wrapper, '架空の筆記具'))).toEqual(ENTERED_ROW)
    expect(second.store.year.value?.vouchers).toEqual(saved.vouchers)
    // 開始残高の行、入れた行、新しい行
    expect(tableRows(second.wrapper)).toHaveLength(3)
  })

  it('入力途中の行（金額なし）も、開き直すと入力途中の行として出て、残高には入らない', async () => {
    const storage = createTestStorage()
    const first = await mountApp(storage, NOW)
    await first.session.createAndOpen({ name: OFFICE, filing: 'blue', year: TEST_YEAR })
    await flushPromises()
    await focusNewRow(first.wrapper)
    await typeAndTab('5/3')
    await typeAndTab('消耗')
    await typeAndTab('架空の途中の行')
    await press('Tab')
    await settle(first.store)
    first.wrapper.unmount()

    const second = await mountApp(storage, NOW)
    await second.session.openBook(FOLDER)
    await flushPromises()

    const row = rowContaining(second.wrapper, '架空の途中の行')
    expect(row.classList.contains('draft')).toBe(true)
    expect(rowByColumn(row)).toMatchObject({ 日付: '5/3', 相手科目: '消耗品費', 摘要: '架空の途中の行' })
    expect(second.store.year.value?.vouchers).toMatchObject([{ kind: 'cashbook', draft: true, date: '2026-05-03' }])
  })

  // 保存形式.md 4.3: 代わりの日付を保存しない。開き直しても、日付の欄は空で、欄の下に理由が出る。
  it('日付を入れずに離れた行は、日付を null で保存し、開き直しても日付の欄が空で、日付の理由が出る', async () => {
    const storage = createTestStorage()
    const first = await mountApp(storage, NOW)
    const created = await first.session.createAndOpen({ name: OFFICE, filing: 'blue', year: TEST_YEAR })
    if (!created.ok) throw new Error(`帳簿を作れなかった: ${JSON.stringify(created)}`)
    await flushPromises()
    await clickRow(newRow(first.wrapper))
    await focusField(fieldIn(newRow(first.wrapper), '相手科目'))
    await typeAndTab('消耗')
    await typeAndTab('架空の日付なし')
    await typeAndTab('1280')
    await leaveTable(first.wrapper)
    await settle(first.store)
    const saved = await readSavedYear(storage, created.folder, TEST_YEAR)
    expect(saved.vouchers).toMatchObject([{ kind: 'cashbook', draft: true, date: null }])
    first.wrapper.unmount()

    const second = await mountApp(storage, NOW)
    await second.session.openBook(FOLDER)
    await flushPromises()

    const row = rowContaining(second.wrapper, '架空の日付なし')
    expect(row.classList.contains('draft')).toBe(true)
    expect(rowByColumn(row)).toMatchObject({ 日付: '', 相手科目: '消耗品費', 摘要: '架空の日付なし', 支出: '1,280' })
    expect(alertTexts(second.wrapper)).toContain('日付を入れてください')
    expect(second.store.year.value?.vouchers).toMatchObject([{ kind: 'cashbook', draft: true, date: null }])
  })
})
