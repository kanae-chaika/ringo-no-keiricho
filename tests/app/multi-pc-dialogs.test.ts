// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LedgerStorage } from '../../src/storage/types'
import { serializeSettings } from '../../src/stores/appSettings'
import { formatDateTime } from '../../src/stores/dateTime'
import { createLedgerStore } from '../../src/stores/ledger'
import type { LedgerStore } from '../../src/stores/ledger'
import { dialogButtonNames, dialogTitle } from './deleteConfirm'
import { compact, mountApp, storageWithLedgers } from './mountApp'
import { clickInDialog, openNoticeDialog } from './procedures'
import { TEST_YEAR, newCashIncomeVoucher, yearFolderOf } from './support'
import { headerText } from './yearsPage'

enableAutoUnmount(afterEach)

// Issue 旧#62 2台のパソコンで同じ帳簿を開いたとき（保存形式.md 7章）の、画面に出す窓と知らせ。
// 窓の見出しとボタンの文言は、計画の「決まっていないこと」の案のもの。帳簿は架空のもの。
const NOW = new Date('2026-12-12T09:30:00+09:00')
const OFFICE = '架空の事業所'
const FOLDER = yearFolderOf(OFFICE, TEST_YEAR)
const OTHER_DEVICE = 'd_bbbbbbbbbbbb'

beforeEach(() => {
  // 1分ごとの印の書き直しを、テストの間に走らせない
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
})

afterEach(() => {
  vi.useRealTimers()
})

// ほかの端末の、新しい印を置く
async function writeOtherLock(storage: LedgerStorage): Promise<void> {
  const lock = { deviceId: OTHER_DEVICE, deviceName: null, openedAt: formatDateTime(NOW), heartbeatAt: formatDateTime(NOW) }
  await storage.saveText(FOLDER, `locks/${OTHER_DEVICE}.json`, `${JSON.stringify(lock)}\n`, OTHER_DEVICE)
}

function requireDialog(): HTMLElement {
  const dialog = openNoticeDialog()
  if (dialog === null) throw new Error('窓が出ていない')
  return dialog
}

// 同じ保存先を使う、ほかのパソコンのアプリ（端末の ID だけが違う）
async function launchOtherDevice(shared: LedgerStorage): Promise<LedgerStore> {
  let settingsText: string | null = serializeSettings({ deviceId: OTHER_DEVICE, deviceName: null, recentBooks: [], lastBook: null, books: {}, zoomPercent: 100 })
  const storage: LedgerStorage = {
    ...shared,
    async readSettings() {
      return settingsText
    },
    async writeSettings(text) {
      settingsText = text
    },
  }
  let count = 500
  const store = createLedgerStore({ storage, now: () => NOW, random: () => ((count += 1) * 0.137) % 1 })
  await store.initialize()
  return store
}

describe('ほかのパソコンで開いているときの窓', () => {
  it('見出しと、帳簿を変えないほうを前にした2つのボタンを出し、「閲覧のみで開く」で開くとヘッダーに札を出す', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE, filing: 'blue', year: TEST_YEAR }])
    await writeOtherLock(storage)
    const { wrapper, store, session } = await mountApp(storage, () => NOW)

    const opening = session.openBook(FOLDER)
    await flushPromises()

    const dialog = requireDialog()
    expect({ role: dialog.getAttribute('role'), title: dialogTitle(dialog), buttons: dialogButtonNames(dialog) }).toEqual({
      role: 'alertdialog',
      title: compact('ほかのパソコンで開いています'),
      buttons: ['閲覧のみで開く', 'このパソコンで入力する'],
    })
    await clickInDialog(dialog, '閲覧のみで開く')
    await opening
    await flushPromises()

    expect(openNoticeDialog()).toBeNull()
    expect(store.folder.value).toBe(FOLDER)
    expect(store.canEditLedger.value).toBe(false)
    expect(headerText(wrapper)).toContain('閲覧のみ')
  })

  it('「このパソコンで入力する」では、札を出さずに書ける帳簿として開く', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE, filing: 'blue', year: TEST_YEAR }])
    await writeOtherLock(storage)
    const { wrapper, store, session } = await mountApp(storage, () => NOW)

    const opening = session.openBook(FOLDER)
    await flushPromises()
    await clickInDialog(requireDialog(), 'このパソコンで入力する')
    await opening
    await flushPromises()

    expect(store.canEditLedger.value).toBe(true)
    expect(headerText(wrapper)).not.toContain('閲覧のみ')
  })

  it('帳簿の画面からほかの帳簿を開くときに窓を esc で閉じると、開かずに、前の帳簿の画面のまま', async () => {
    const OTHER_OFFICE = '架空の第二事業所'
    const otherFolder = yearFolderOf(OTHER_OFFICE, TEST_YEAR)
    const storage = await storageWithLedgers([
      { name: OFFICE, filing: 'blue', year: TEST_YEAR },
      { name: OTHER_OFFICE, filing: 'blue', year: TEST_YEAR },
    ])
    const lock = { deviceId: OTHER_DEVICE, deviceName: null, openedAt: formatDateTime(NOW), heartbeatAt: formatDateTime(NOW) }
    await storage.saveText(otherFolder, `locks/${OTHER_DEVICE}.json`, `${JSON.stringify(lock)}\n`, OTHER_DEVICE)
    const { store, session } = await mountApp(storage, () => NOW)
    await session.openBook(FOLDER)
    await flushPromises()

    const opening = session.openBook(otherFolder)
    await flushPromises()
    const dialog = requireDialog()
    expect(dialogTitle(dialog)).toBe(compact('ほかのパソコンで開いています'))
    ;(dialog as HTMLDialogElement).close()
    await opening
    await flushPromises()

    expect(openNoticeDialog()).toBeNull()
    expect(store.folder.value).toBe(FOLDER)
    expect(session.view.value).toBe('book')
    expect(session.startFailure.value).toBeNull()
  })

  it('閲覧のみで開いた帳簿の出納帳は、確定済みの年度と同じく、新しい行とキーの案内を出さない', async () => {
    const shownOf = (wrapper: VueWrapper) => ({
      hasKeys: wrapper.get('main').find('.keys').exists(),
      hasEntries: wrapper.get('main').findAll('.cell-input').length > 0,
    })
    // 比べるための、書ける帳簿として開いた出納帳
    const writable = await mountApp(await storageWithLedgers([{ name: OFFICE, filing: 'blue', year: TEST_YEAR }]), () => NOW)
    await writable.session.openBook(FOLDER)
    await flushPromises()
    const writableShown = shownOf(writable.wrapper)
    writable.wrapper.unmount()

    const storage = await storageWithLedgers([{ name: OFFICE, filing: 'blue', year: TEST_YEAR }])
    await writeOtherLock(storage)
    const { wrapper, session } = await mountApp(storage, () => NOW)
    const opening = session.openBook(FOLDER)
    await flushPromises()
    await clickInDialog(requireDialog(), '閲覧のみで開く')
    await opening
    await flushPromises()

    expect(writableShown).toEqual({ hasKeys: true, hasEntries: true })
    expect(shownOf(wrapper)).toEqual({ hasKeys: false, hasEntries: false })
  })
})

// 窓を esc で閉じる（ブラウザが窓を閉じたときの close。procedure-notice.test.ts と同じ）
async function pressEscape(dialog: HTMLElement): Promise<void> {
  ;(dialog as HTMLDialogElement).close()
  await flushPromises()
}

// 帳簿の画面で、ほかのパソコンが先にその年の帳簿のファイルを保存したあとに、この画面で変更して食い違わせる
async function mountConflict() {
  const storage = await storageWithLedgers([{ name: OFFICE, filing: 'blue', year: TEST_YEAR }])
  const mounted = await mountApp(storage, () => NOW)
  const { store, session } = mounted
  await session.openBook(FOLDER)
  await flushPromises()
  const other = await launchOtherDevice(storage)
  const otherOpening = other.openLedger(FOLDER)
  for (let count = 0; count < 2000 && other.lockQuestion.value === null; count++) await Promise.resolve()
  other.lockQuestion.value?.answer('write')
  expect(await otherOpening).toEqual({ ok: true })
  other.applyChange('year', (file) => ({ ...file, vouchers: [...file.vouchers, newCashIncomeVoucher('v_bbbbbbbbbbb1')] }))
  await other.flushSaves()

  store.applyChange('year', (file) => ({ ...file, vouchers: [...file.vouchers, newCashIncomeVoucher('v_aaaaaaaaaaa1')] }))
  await store.flushSaves()
  await flushPromises()
  return { storage, ...mounted }
}

function conflictCopiesIn(names: readonly string[]): string[] {
  return names.filter((name) => name.startsWith(`${TEST_YEAR}.conflict-`))
}

describe('ほかのパソコンと食い違ったときの窓', () => {
  it('保存の直前に食い違うと窓を出し、「保存されている内容を読み直す」で自分の変更を写しに残して窓を閉じる', async () => {
    const { storage, store } = await mountConflict()

    const dialog = requireDialog()
    expect({ title: dialogTitle(dialog), buttons: dialogButtonNames(dialog) }).toEqual({
      title: compact('ほかのパソコンの内容と食い違っています'),
      buttons: ['保存されている内容を読み直す', 'この内容で上書きする'],
    })
    await clickInDialog(dialog, '保存されている内容を読み直す')
    await store.flushSaves()
    await flushPromises()

    expect(openNoticeDialog()).toBeNull()
    expect(conflictCopiesIn((await storage.listDir(FOLDER)).map((entry) => entry.name))).toHaveLength(1)
    expect(store.year.value?.vouchers.map((voucher) => voucher.id)).toContain('v_bbbbbbbbbbb1')
  })

  it('窓を esc で閉じてから、はじめの画面に戻ると、はじめの画面に窓を出し、「この内容で上書きする」で自分の変更を保存する', async () => {
    const { storage, store, session } = await mountConflict()
    await pressEscape(requireDialog())
    expect(openNoticeDialog()).toBeNull()

    session.showStart()
    await store.flushSaves()
    await flushPromises()

    expect(session.view.value).toBe('start')
    const dialog = requireDialog()
    expect(dialogTitle(dialog)).toBe(compact('ほかのパソコンの内容と食い違っています'))
    // 入力の途中に出ても、打っていたキーでボタンを押さないよう、フォーカスは窓そのものに置く
    expect(document.activeElement).toBe(dialog)
    await clickInDialog(dialog, 'この内容で上書きする')
    await store.flushSaves()
    await flushPromises()

    expect(openNoticeDialog()).toBeNull()
    expect(store.hasSaveConflict.value).toBe(false)
    const saved = JSON.parse(await storage.readText(FOLDER, `${TEST_YEAR}.json`)) as { vouchers: { id: string }[] }
    expect(saved.vouchers.map((voucher) => voucher.id)).toContain('v_aaaaaaaaaaa1')
    const backupNames = (await storage.listDir(FOLDER, `backups/${TEST_YEAR}`)).map((entry) => entry.name)
    const reasons = await Promise.all(backupNames.map(async (name) => (JSON.parse(await storage.readText(FOLDER, `backups/${TEST_YEAR}/${name}`)) as { backup: { reason: string | null } }).backup.reason))
    expect(reasons).toContain('conflict')
  })

  it('はじめの画面でも窓を esc で閉じてから帳簿を開くと、また窓を出し、「保存されている内容を読み直す」で自分の変更を写しに残し、開くときの知らせに答えて帳簿の画面にする', async () => {
    const { storage, store, session } = await mountConflict()
    await pressEscape(requireDialog())
    session.showStart()
    await store.flushSaves()
    await flushPromises()
    await pressEscape(requireDialog())
    expect(openNoticeDialog()).toBeNull()

    const opening = session.openBook(FOLDER)
    await store.flushSaves()
    await flushPromises()

    const dialog = requireDialog()
    expect(dialogTitle(dialog)).toBe(compact('ほかのパソコンの内容と食い違っています'))
    const reloading = clickInDialog(dialog, '保存されている内容を読み直す')
    await opening
    await flushPromises()
    // はじめの画面に戻ったときに印を消したので、開き直すときは、ほかの端末の印を見て知らせる（そのまま書ける帳簿として開いたことにはしない）
    const lockDialog = requireDialog()
    expect(dialogTitle(lockDialog)).toBe(compact('ほかのパソコンで開いています'))
    await clickInDialog(lockDialog, 'このパソコンで入力する')
    await reloading
    await store.flushSaves()
    await flushPromises()

    expect(openNoticeDialog()).toBeNull()
    expect(conflictCopiesIn((await storage.listDir(FOLDER)).map((entry) => entry.name))).toHaveLength(1)
    expect(session.view.value).toBe('book')
    expect(store.year.value?.vouchers.map((voucher) => voucher.id)).toContain('v_bbbbbbbbbbb1')
  })
})

describe('決まった名前でない JSON の知らせ', () => {
  it('年度のフォルダにクラウドの写しがあると、開いたときに画面の上にそのファイルの名前を出す', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE, filing: 'blue', year: TEST_YEAR }])
    await storage.saveText(FOLDER, `${TEST_YEAR} 2.json`, await storage.readText(FOLDER, `${TEST_YEAR}.json`), OTHER_DEVICE)
    const { wrapper, session } = await mountApp(storage, () => NOW)

    await session.openBook(FOLDER)
    await flushPromises()

    const notices = wrapper.findAll('[role="status"]').map((item) => item.text())
    expect(notices.some((text) => text.includes(`${TEST_YEAR} 2.json`))).toBe(true)
  })
})
