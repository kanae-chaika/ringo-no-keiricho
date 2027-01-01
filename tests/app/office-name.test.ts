// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import type { LedgerStorage } from '../../src/storage/types'
import { parseSettings } from '../../src/stores/appSettings'
import { seedBackup } from './backups'
import { press } from './cashbookInput'
import { click, clickableByName, editYearFile, mountApp, storageWithLedgers } from './mountApp'
import { openPrint, paperPreview, printHeader, printReceiver, savePdf, withPrintReceiver } from './printPage'
import { TEST_YEAR, yearFolderOf } from './support'
import { openPage } from './transferPage'
import { OFFICE_FILE, readOfficeIn, readYearIn, yearFileOf } from './yearsPage'

enableAutoUnmount(afterEach)
afterEach(() => vi.restoreAllMocks())

const ORIGINAL_NAME = '架空の事業所'
const NEW_NAME = '青空商店'
const BACKUP_NAME = '架空のバックアップ時の名前'
const SETTING = '事業所の名前'
const JOURNAL = '仕訳日記帳'
const FOLDER = yearFolderOf(ORIGINAL_NAME, TEST_YEAR)
const YEAR_FILE = yearFileOf(TEST_YEAR)
const REVISION_FILE = `${TEST_YEAR}-r1.json`
const NOW = () => new Date('2026-12-12T09:30:00+09:00')

async function makeStorage(otherYear = false): Promise<LedgerStorage> {
  const book = { name: ORIGINAL_NAME, filing: 'blue' as const, year: TEST_YEAR }
  return storageWithLedgers(otherYear ? [book, { ...book, year: TEST_YEAR - 1 }] : [book])
}

async function mountOpened(storage: LedgerStorage, fileName = YEAR_FILE) {
  const app = await mountApp(storage, NOW)
  await app.session.openBook(FOLDER, fileName)
  await flushPromises()
  expect(app.store.openedYearFile.value).toBe(fileName)
  return app
}

function headerName(wrapper: VueWrapper): string {
  return wrapper.get('header .office').text()
}

function paperName(wrapper: VueWrapper): string {
  return paperPreview(wrapper).get('.sheet .report + .push').text()
}

function nameField(wrapper: VueWrapper) {
  const inputs = wrapper.get('main').findAll<HTMLInputElement>('input:not([type="hidden"])')
  expect(inputs).toHaveLength(1)
  return inputs[0]
}

function saveButton(wrapper: VueWrapper): HTMLButtonElement {
  const button = clickableByName(wrapper.get('main'), '保存').element
  if (!(button instanceof HTMLButtonElement)) throw new Error('保存ボタンがありません')
  return button
}

async function submitName(wrapper: VueWrapper, name: string): Promise<void> {
  await nameField(wrapper).setValue(name)
  saveButton(wrapper).click()
  await flushPromises()
}

async function printJournal(wrapper: VueWrapper): Promise<void> {
  await openPage(wrapper, JOURNAL)
  await openPrint(wrapper, '印刷・PDF')
}

async function savedNames(storage: LedgerStorage, fileName = YEAR_FILE): Promise<string[]> {
  return [(await readOfficeIn(storage, FOLDER)).name, (await readYearIn(storage, FOLDER, fileName)).officeName]
}

async function savedSettings(storage: LedgerStorage) {
  const text = await storage.readSettings()
  const settings = text === null ? null : parseSettings(text)
  if (settings === null) throw new Error('アプリの保存済み設定を読み込めません')
  return settings
}

async function recentBooks(storage: LedgerStorage) {
  return (await savedSettings(storage)).recentBooks
}

it('設定で名前を変えると、同じアプリのヘッダーと仕訳日記帳の紙・CSV・PDF の名前に反映する', async () => {
  const receiver = printReceiver()
  const saveCsv = vi.fn<LedgerStorage['saveCsv']>().mockResolvedValue('saved')
  const storage = { ...withPrintReceiver(await makeStorage(), receiver), saveCsv }
  const { wrapper } = await mountOpened(storage)
  expect(headerName(wrapper)).toBe(ORIGINAL_NAME)

  await openPage(wrapper, SETTING)
  expect(nameField(wrapper).element.value).toBe(ORIGINAL_NAME)
  await submitName(wrapper, NEW_NAME)

  expect(headerName(wrapper)).toBe(NEW_NAME)
  await openPage(wrapper, JOURNAL)
  await click(clickableByName(wrapper.get('main'), '書き出し（CSV）'))
  expect(saveCsv.mock.calls.map(([name]) => name)).toEqual([`${TEST_YEAR}年_${NEW_NAME}_${JOURNAL}.csv`])

  await openPrint(wrapper, '印刷・PDF')
  expect(paperName(wrapper)).toBe(NEW_NAME)
  expect(wrapper.get('[data-print-pages] .sheet .report + .push').text()).toBe(NEW_NAME)
  await savePdf(wrapper)
  expect(receiver.pdfCalls.map(({ name }) => name)).toEqual([`${TEST_YEAR}年_${NEW_NAME}_${JOURNAL}.pdf`])
})

it('名前が空のときは保存を断る理由を入力欄に出す', async () => {
  const storage = await makeStorage()
  const { wrapper, store } = await mountOpened(storage)
  const filesBefore = await Promise.all([storage.readText(FOLDER, OFFICE_FILE), storage.readText(FOLDER, YEAR_FILE)])

  await openPage(wrapper, SETTING)
  await submitName(wrapper, '')
  await store.flushSaves()

  expect(wrapper.get('main [role="alert"]').text()).toBe('名前を入れてください')
  expect(headerName(wrapper)).toBe(ORIGINAL_NAME)
  expect(await Promise.all([storage.readText(FOLDER, OFFICE_FILE), storage.readText(FOLDER, YEAR_FILE)])).toEqual(filesBefore)
})

it('名前を両ファイルに保存し、アプリを開き直しても同じフォルダで新しい名前を表示する', async () => {
  const storage = await makeStorage(true)
  const otherFolder = yearFolderOf(ORIGINAL_NAME, TEST_YEAR - 1)
  const otherFiles = [OFFICE_FILE, yearFileOf(TEST_YEAR - 1)]
  const otherBefore = await Promise.all(otherFiles.map((path) => storage.readText(otherFolder, path)))
  const { wrapper, store } = await mountOpened(storage)

  await openPage(wrapper, SETTING)
  const paddedName = ` ${NEW_NAME}　`
  await submitName(wrapper, paddedName)
  await store.flushSaves()

  expect(await savedNames(storage)).toEqual([paddedName, paddedName])
  expect(await Promise.all(otherFiles.map((path) => storage.readText(otherFolder, path)))).toEqual(otherBefore)
  expect(await storage.isYearFolderAvailable(yearFolderOf(NEW_NAME, TEST_YEAR))).toBe(false)

  wrapper.unmount()
  const reopened = await mountOpened(storage)
  expect(headerName(reopened.wrapper)).toBe(NEW_NAME)
})

it('一度の取り消しで両ファイルと最近開いた帳簿の名前を戻し、やり直しで再び変更する', async () => {
  const storage = await makeStorage(true)
  await editYearFile(storage, FOLDER, TEST_YEAR, (year) => ({ ...year, officeName: BACKUP_NAME }))
  const { wrapper, store } = await mountOpened(storage)
  const before = await recentBooks(storage)
  const renamed = before.map((entry) => entry.folder === FOLDER ? { ...entry, officeName: NEW_NAME } : entry)

  await openPage(wrapper, SETTING)
  await submitName(wrapper, NEW_NAME)
  await store.flushSaves()
  await flushPromises()
  expect(await recentBooks(storage)).toEqual(renamed)
  expect(headerName(wrapper)).toBe(NEW_NAME)

  expect((await press('z', { metaKey: true })).defaultPrevented).toBe(true)
  await store.flushSaves()
  await flushPromises()
  expect(await savedNames(storage)).toEqual([ORIGINAL_NAME, BACKUP_NAME])
  expect(headerName(wrapper)).toBe(ORIGINAL_NAME)
  expect(nameField(wrapper).element.value).toBe(ORIGINAL_NAME)
  expect(await recentBooks(storage)).toEqual(before)

  expect((await press('z', { metaKey: true, shiftKey: true })).defaultPrevented).toBe(true)
  await store.flushSaves()
  await flushPromises()
  expect(await savedNames(storage)).toEqual([NEW_NAME, NEW_NAME])
  expect(headerName(wrapper)).toBe(NEW_NAME)
  expect(await recentBooks(storage)).toEqual(renamed)
})

it('設定ファイルの保存に失敗すると古い履歴名を保ち、再試行で両ファイルと履歴名を保存する', async () => {
  const inner = await makeStorage()
  let failOfficeWrite = false
  const storage: LedgerStorage = {
    ...inner,
    async saveText(folder, path, value, deviceId) {
      if (failOfficeWrite && folder === FOLDER && path === OFFICE_FILE) throw new Error('架空の書き込み失敗')
      await inner.saveText(folder, path, value, deviceId)
    },
  }
  const { wrapper, store, session } = await mountOpened(storage)
  const before = await recentBooks(storage)
  vi.spyOn(console, 'error').mockImplementation(() => {})

  failOfficeWrite = true
  await openPage(wrapper, SETTING)
  await submitName(wrapper, NEW_NAME)
  await store.flushSaves()
  await flushPromises()

  expect(store.saveError.value?.path).toContain(OFFICE_FILE)
  expect((await readOfficeIn(storage, FOLDER)).name).toBe(ORIGINAL_NAME)
  expect(await recentBooks(storage)).toEqual(before)

  failOfficeWrite = false
  expect(await session.requestSaveCurrentPoint()).toEqual({ type: 'saved' })
  expect(store.saveError.value).toBeNull()
  await flushPromises()
  expect(await savedNames(storage)).toEqual([NEW_NAME, NEW_NAME])
  expect(await recentBooks(storage)).toEqual(before.map((entry) => ({ ...entry, officeName: NEW_NAME })))
})

it('同じフォルダの修正版で名前を変えても、確定済みの元年度のファイルと表示名を保つ', async () => {
  const storage = await makeStorage()
  await editYearFile(storage, FOLDER, TEST_YEAR, (year) => ({
    ...year, officeName: BACKUP_NAME, status: 'closed', closedAt: '2027-03-01T10:00:00+09:00',
  }))
  const originalText = await storage.readText(FOLDER, YEAR_FILE)
  const { wrapper, store, session } = await mountOpened(storage)
  expect(await store.createRevision()).toEqual({ ok: true, fileName: REVISION_FILE })
  expect((await readYearIn(storage, FOLDER, REVISION_FILE)).officeName).toBe(ORIGINAL_NAME)
  await session.openBook(FOLDER, REVISION_FILE)

  await openPage(wrapper, SETTING)
  await submitName(wrapper, NEW_NAME)
  await store.flushSaves()
  await flushPromises()
  expect(await savedNames(storage, REVISION_FILE)).toEqual([NEW_NAME, NEW_NAME])
  expect((await savedSettings(storage)).books[FOLDER]?.yearFile).toBe(REVISION_FILE)

  await session.openBook(FOLDER, YEAR_FILE)
  expect(headerName(wrapper)).toBe(BACKUP_NAME)
  await openPage(wrapper, SETTING)
  expect(nameField(wrapper).element.value).toBe(BACKUP_NAME)
  expect(saveButton(wrapper).disabled).toBe(true)
  await printJournal(wrapper)
  expect(paperName(wrapper)).toBe(BACKUP_NAME)
  expect(await storage.readText(FOLDER, YEAR_FILE)).toBe(originalText)
  expect(await savedNames(storage, REVISION_FILE)).toEqual([NEW_NAME, NEW_NAME])
})

it('共有設定と名前が違う未確定年度を確定すると、確定直前に表示していた名前を残す', async () => {
  const storage = await makeStorage()
  await editYearFile(storage, FOLDER, TEST_YEAR, (year) => ({ ...year, officeName: BACKUP_NAME }))
  const { wrapper, store } = await mountOpened(storage)
  expect(headerName(wrapper)).toBe(ORIGINAL_NAME)

  expect(await store.closeYear()).toEqual({ ok: true })
  await store.flushSaves()

  expect((await readYearIn(storage, FOLDER, YEAR_FILE)).status).toBe('closed')
  expect(await savedNames(storage)).toEqual([ORIGINAL_NAME, ORIGINAL_NAME])
  expect(headerName(wrapper)).toBe(ORIGINAL_NAME)
})

it.each([
  { target: 'year', path: YEAR_FILE, other: OFFICE_FILE, field: 'officeName', expected: ORIGINAL_NAME },
  { target: 'office', path: OFFICE_FILE, other: YEAR_FILE, field: 'name', expected: BACKUP_NAME },
] as const)('$path だけを復元しても、同じ画面のヘッダーと仕訳日記帳の紙は設定の名前を表示する', async ({ target, path, other, field, expected }) => {
  const storage = await makeStorage()
  const backup = await seedBackup(storage, FOLDER, path, {
    savedAt: '2026-11-01T09:00:00+09:00',
    edit: (file) => ({ ...file, [field]: BACKUP_NAME }),
  })
  const { wrapper, store } = await mountOpened(storage)
  const otherBefore = await storage.readText(FOLDER, other)
  expect(headerName(wrapper)).toBe(ORIGINAL_NAME)
  await printJournal(wrapper)
  expect(paperName(wrapper)).toBe(ORIGINAL_NAME)

  expect(await store.restoreBackup(target, backup)).toEqual({ ok: true })
  await store.flushSaves()
  await flushPromises()

  expect(await storage.readText(FOLDER, other)).toBe(otherBefore)
  expect(await savedNames(storage)).toEqual(target === 'office' ? [BACKUP_NAME, ORIGINAL_NAME] : [ORIGINAL_NAME, BACKUP_NAME])
  expect((await recentBooks(storage)).find((book) => book.folder === FOLDER)?.officeName).toBe(expected)
  expect(paperName(wrapper)).toBe(expected)
  await click(clickableByName(printHeader(wrapper), '仕訳日記帳へ戻る'))
  expect(headerName(wrapper)).toBe(expected)
})
