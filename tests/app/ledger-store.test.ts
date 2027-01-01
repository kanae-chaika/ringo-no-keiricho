import { describe, expect, it, vi } from 'vitest'
import { FIRST_REVISION, parseOfficeFile, parseYearFile, serializeYearFile } from '@core/io'
import type { PendingYearFile, YearFile } from '@core/model'
import { SAVE_FORMAT_VERSION } from '@core/model'
import { parseSettings } from '../../src/stores/appSettings'
import type { AppSettings } from '../../src/stores/appSettings'
import { formatDateTime } from '../../src/stores/dateTime'
import type { LedgerStorage } from '../../src/storage/types'
import { TEST_YEAR, cashIncomeVoucher, createTestStorage, newCashIncomeVoucher, setupStore, steppingClock, yearFolderOf } from './support'

const OFFICE_NAME = '架空の事業所'
const OTHER_OFFICE_NAME = '架空の第二事業所'
// 保存の窓で名前を変えずに選んだときの、年度のフォルダの場所
const FOLDER = yearFolderOf(OFFICE_NAME, TEST_YEAR)
const YEAR_FILE = `${TEST_YEAR}.json`

// 保存先のファイルを読み、core/io の検査に通す。folder は年度のフォルダの場所。
async function readOffice(storage: LedgerStorage, folder: string) {
  const result = parseOfficeFile(await storage.readText(folder, 'office.json'))
  if (!result.ok) throw new Error(`office.json が検査に通らない: ${JSON.stringify(result.issues)}`)
  return result.value
}

async function readYear(storage: LedgerStorage, folder: string, year: number) {
  const result = parseYearFile(await storage.readText(folder, `${year}.json`))
  if (!result.ok) throw new Error(`${year}.json が検査に通らない: ${JSON.stringify(result.issues)}`)
  return result.value
}

async function readSavedSettings(storage: LedgerStorage): Promise<AppSettings> {
  const text = await storage.readSettings()
  const settings = text === null ? null : parseSettings(text)
  if (settings === null) throw new Error('保存先の設定を読めない')
  return settings
}

// 新しい帳簿を作って開いたところまで進める。
async function setupOpenedLedger(now?: () => Date) {
  const { storage, store } = await setupStore({ now })
  const created = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })
  if (!created.ok) throw new Error('帳簿を作れなかった')
  const opened = await store.openLedger(created.folder)
  if (!opened.ok) throw new Error('作った帳簿を開けなかった')
  return { storage, store, folder: created.folder }
}

// 帳簿に新しい伝票を足す（番号と記帳日は store が付ける）
function addVoucher(year: YearFile, id: string): PendingYearFile {
  return { ...year, vouchers: [...year.vouchers, newCashIncomeVoucher(id)] }
}

// 年度のフォルダの中のファイル（backups/ などの、中のフォルダのファイルを含む）をすべて消し、フォルダも消す（使う人が Finder で消した・動かしたときの代わり）。
async function removeYearFolderWithFiles(storage: LedgerStorage, folder: string): Promise<void> {
  const removeIn = async (dir?: string): Promise<void> => {
    for (const entry of await storage.listDir(folder, dir)) {
      const path = dir === undefined ? entry.name : `${dir}/${entry.name}`
      if (entry.isDirectory) await removeIn(path)
      else await storage.removeFile(folder, path)
    }
  }
  await removeIn()
  await storage.removeYearFolder(folder)
}

describe('事業所の名前を変える', () => {
  it.each(['', ' \t　'])('名前が %j のときはどちらのファイルも変更しない', async (name) => {
    const { storage, store, folder } = await setupOpenedLedger()
    const before = await Promise.all([storage.readText(folder, 'office.json'), storage.readText(folder, YEAR_FILE)])

    expect(store.renameOffice(name)).toBe(false)
    await store.flushSaves()

    expect(store.officeDisplayName.value).toBe(OFFICE_NAME)
    expect(await Promise.all([storage.readText(folder, 'office.json'), storage.readText(folder, YEAR_FILE)])).toEqual(before)
  })

  it('確定済みの年度では名前を変えられない', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    expect(await store.closeYear()).toEqual({ ok: true })
    await store.flushSaves()
    const before = await Promise.all([storage.readText(folder, 'office.json'), storage.readText(folder, YEAR_FILE)])

    expect(store.renameOffice(OTHER_OFFICE_NAME)).toBe(false)
    await store.flushSaves()

    expect(store.officeDisplayName.value).toBe(OFFICE_NAME)
    expect(await Promise.all([storage.readText(folder, 'office.json'), storage.readText(folder, YEAR_FILE)])).toEqual(before)
  })

  it('同じ名前の保存はファイルを書き換えず、前の改名を一度で取り消せる', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    expect(store.renameOffice(OTHER_OFFICE_NAME)).toBe(true)
    await store.flushSaves()
    const before = await Promise.all([storage.readText(folder, 'office.json'), storage.readText(folder, YEAR_FILE)])

    expect(store.renameOffice(OTHER_OFFICE_NAME)).toBe(true)
    await store.flushSaves()
    expect(await Promise.all([storage.readText(folder, 'office.json'), storage.readText(folder, YEAR_FILE)])).toEqual(before)

    await store.undo()
    await store.flushSaves()
    expect((await readOffice(storage, folder)).name).toBe(OFFICE_NAME)
    expect((await readYear(storage, folder, TEST_YEAR)).officeName).toBe(OFFICE_NAME)
  })
})

describe('新しい帳簿を作る', () => {
  it('年度のフォルダの直下に office.json と <年>.json だけを保存し、どちらも core/io の検査を通る', async () => {
    const { storage, store } = await setupStore()

    const result = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })

    expect(result).toEqual({ ok: true, folder: FOLDER })
    expect(await storage.listDir(FOLDER)).toEqual([
      { name: YEAR_FILE, isDirectory: false },
      { name: 'office.json', isDirectory: false },
    ])

    const office = await readOffice(storage, FOLDER)
    const year = await readYear(storage, FOLDER, TEST_YEAR)
    expect(office.name).toBe(OFFICE_NAME)
    expect(year).toMatchObject({ officeId: office.id, officeName: OFFICE_NAME, year: TEST_YEAR, filing: 'blue', status: 'open' })
    // 作ることが最初の保存に当たる。createOfficeFile・createYearFile の revision のまま書く。
    expect(office.revision).toBe(FIRST_REVISION)
    expect(year.revision).toBe(FIRST_REVISION)
  })

  it('白色の申告で作ると、年度のファイルの申告の種類が白色になる', async () => {
    const { storage, store } = await setupStore()

    const result = await store.createLedger({ name: OFFICE_NAME, filing: 'white', year: TEST_YEAR })

    expect(result.ok).toBe(true)
    expect((await readYear(storage, FOLDER, TEST_YEAR)).filing).toBe('white')
  })

  it('保存の窓に出す名前の初めの値は「<年>_<事業所の名前>」で、選んだ名前に拡張子 .keiricho を付けた年度のフォルダを作る', async () => {
    const chooseNewYearFolder = vi.fn(async (defaultName: string): Promise<string | null> => `/memory/${defaultName}`)
    const { store } = await setupStore({ storage: createTestStorage({ chooseNewYearFolder }) })

    const result = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })

    expect(chooseNewYearFolder.mock.calls).toEqual([[`${TEST_YEAR}_${OFFICE_NAME}`]])
    expect(result).toEqual({ ok: true, folder: `/memory/${TEST_YEAR}_${OFFICE_NAME}.keiricho` })
  })

  it('保存の窓で、既に .keiricho が付いた名前を選んだときは、拡張子を重ねて付けない', async () => {
    const storage = createTestStorage({ chooseNewYearFolder: async () => '/memory/帳簿.keiricho' })
    const { store } = await setupStore({ storage })

    const result = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })

    expect(result).toEqual({ ok: true, folder: '/memory/帳簿.keiricho' })
    expect((await readOffice(storage, '/memory/帳簿.keiricho')).name).toBe(OFFICE_NAME)
  })

  it('保存の窓で選ばなかったときは、何も作らず、取りやめたことを返す', async () => {
    const storage = createTestStorage({ chooseNewYearFolder: async () => null })
    const { store } = await setupStore({ storage })
    const saveText = vi.spyOn(storage, 'saveText')

    const result = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })

    expect(result).toEqual({ ok: false, cancelled: true })
    expect(saveText).not.toHaveBeenCalled()
  })

  it('ほかの帳簿があっても、選んだ名前の年度のフォルダに作る', async () => {
    const { storage, store } = await setupStore()
    await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })

    const result = await store.createLedger({ name: OTHER_OFFICE_NAME, filing: 'blue', year: TEST_YEAR })

    const otherFolder = yearFolderOf(OTHER_OFFICE_NAME, TEST_YEAR)
    expect(result).toEqual({ ok: true, folder: otherFolder })
    expect((await readOffice(storage, otherFolder)).name).toBe(OTHER_OFFICE_NAME)
    expect((await readYear(storage, otherFolder, TEST_YEAR)).officeName).toBe(OTHER_OFFICE_NAME)
    expect((await readOffice(storage, FOLDER)).name).toBe(OFFICE_NAME)
  })

  it('同じ名前の年度のフォルダが既にあれば、作らずに理由を返し、既にあるファイルを変えない', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    store.applyChange('year', (year) => addVoucher(year, 'v_aaaaaaaaaaa1'))
    await store.flushSaves()
    const officeBefore = await storage.readText(folder, 'office.json')
    const yearBefore = await storage.readText(folder, YEAR_FILE)

    // 保存の窓の代わりは、同じ名前（名前の初めの値）をそのまま返す
    const result = await store.createLedger({ name: OFFICE_NAME, filing: 'white', year: TEST_YEAR })

    expect(result).toEqual({ ok: false, cancelled: false, message: expect.any(String) })
    if (result.ok || result.cancelled) return
    expect(result.message).not.toBe('')
    expect(await storage.readText(folder, 'office.json')).toBe(officeBefore)
    expect(await storage.readText(folder, YEAR_FILE)).toBe(yearBefore)
    expect((await readYear(storage, folder, TEST_YEAR)).vouchers.map((voucher) => voucher.id)).toEqual(['v_aaaaaaaaaaa1'])
  })
})

describe('事業所の名前', () => {
  it.each([
    ['空', ''],
    ['空白だけ', '  '],
  ])('%s の名前では作らず、保存の窓も出さない', async (_label, name) => {
    const chooseNewYearFolder = vi.fn(async (defaultName: string): Promise<string | null> => `/memory/${defaultName}`)
    const { store } = await setupStore({ storage: createTestStorage({ chooseNewYearFolder }) })

    const result = await store.createLedger({ name, filing: 'blue', year: TEST_YEAR })

    expect(result).toMatchObject({ ok: false, cancelled: false })
    expect(chooseNewYearFolder).not.toHaveBeenCalled()
  })
})

describe('新しい帳簿の年度', () => {
  it.each([26, 999, 10000])('4桁の数字でない年度（%s）では作らず、保存の窓も出さない', async (year) => {
    const chooseNewYearFolder = vi.fn(async (defaultName: string): Promise<string | null> => `/memory/${defaultName}`)
    const { store } = await setupStore({ storage: createTestStorage({ chooseNewYearFolder }) })

    const result = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year })

    expect(result).toMatchObject({ ok: false, cancelled: false })
    expect(chooseNewYearFolder).not.toHaveBeenCalled()
  })
})

describe('新しい帳簿の途中の失敗', () => {
  it('年度のフォルダを作ったあとに保存できなければ、失敗を値で返す', async () => {
    const { storage, store } = await setupStore()
    vi.spyOn(storage, 'saveText').mockRejectedValueOnce(new Error('書き込めない'))

    const result = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })

    expect(result).toMatchObject({ ok: false, cancelled: false })
  })

  it('年度のファイルを保存できなければ、作った年度のフォルダとファイルを片づけ、同じ名前で作り直せる', async () => {
    const { storage, store } = await setupStore()
    const original = storage.saveText.bind(storage)
    const saveText = vi.spyOn(storage, 'saveText').mockImplementation(async (folder, path, text, deviceId) => {
      if (path === YEAR_FILE) throw new Error('書き込めない')
      await original(folder, path, text, deviceId)
    })

    const result = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })

    expect(result).toMatchObject({ ok: false, cancelled: false })
    expect(await storage.isYearFolderAvailable(FOLDER)).toBe(false)

    saveText.mockRestore()
    const retried = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })
    expect(retried).toEqual({ ok: true, folder: FOLDER })
    expect((await readYear(storage, FOLDER, TEST_YEAR)).officeName).toBe(OFFICE_NAME)
  })
})

describe('年度のフォルダの中身で開く', () => {
  it('フォルダの名前が別の年・別の名前でも、中の事業所のファイルと年度のファイルで開く', async () => {
    const storage = createTestStorage({ chooseNewYearFolder: async () => '/memory/2025_別名' })
    const { store } = await setupStore({ storage })
    const created = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })
    expect(created).toEqual({ ok: true, folder: '/memory/2025_別名.keiricho' })

    const result = await store.openLedger('/memory/2025_別名.keiricho')

    expect(result).toEqual({ ok: true })
    expect(store.office.value?.name).toBe(OFFICE_NAME)
    expect(store.year.value?.year).toBe(TEST_YEAR)
    expect(await store.listRecentBooks()).toMatchObject([{ folder: '/memory/2025_別名.keiricho', officeName: OFFICE_NAME, year: TEST_YEAR }])
  })

  it('決まった名前でないファイル（写し・修正版・一時ファイル）しかなければ、年度のファイルがないとして開かない', async () => {
    const { storage, store } = await setupStore()
    const created = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })
    if (!created.ok) throw new Error('帳簿を作れなかった')
    const yearText = await storage.readText(created.folder, YEAR_FILE)
    const deviceId = store.settings.value!.deviceId
    for (const name of [`${TEST_YEAR} 2.json`, `${TEST_YEAR}-r1.json`, `${TEST_YEAR}.json.tmp-d_aaaaaaaaaaaa`]) {
      await storage.saveText(created.folder, name, yearText, deviceId)
    }
    await storage.removeFile(created.folder, YEAR_FILE)

    const result = await store.openLedger(created.folder)

    expect(result).toMatchObject({ ok: false, message: expect.any(String), issues: [] })
    expect(store.office.value).toBeNull()
    expect(store.year.value).toBeNull()
  })

  it('年度のファイルと同じ年度の修正版があっても、年度のファイルの中身で開く', async () => {
    const { storage, store } = await setupStore()
    const created = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })
    if (!created.ok) throw new Error('帳簿を作れなかった')
    const original = await readYear(storage, created.folder, TEST_YEAR)
    const revision = serializeYearFile({ ...original, lastVoucherNo: 1, vouchers: [cashIncomeVoucher('v_aaaaaaaaaaa1', 1)], revisionOf: YEAR_FILE })
    if (!revision.ok) throw new Error(`修正版を書き出せなかった: ${JSON.stringify(revision.issues)}`)
    await storage.saveText(created.folder, `${TEST_YEAR}-r1.json`, revision.value, store.settings.value!.deviceId)

    const result = await store.openLedger(created.folder)

    expect(result).toEqual({ ok: true })
    expect(store.year.value?.revisionOf).toBeNull()
    expect(store.year.value?.vouchers).toEqual(original.vouchers)
  })

  it('年度のファイルが2つある年度のフォルダは開かない', async () => {
    const { storage, store } = await setupStore()
    const created = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })
    if (!created.ok) throw new Error('帳簿を作れなかった')
    const nextYear = serializeYearFile({ ...(await readYear(storage, created.folder, TEST_YEAR)), year: TEST_YEAR + 1 })
    if (!nextYear.ok) throw new Error('翌年のファイルを書き出せなかった')
    await storage.saveText(created.folder, `${TEST_YEAR + 1}.json`, nextYear.value, store.settings.value!.deviceId)

    const result = await store.openLedger(created.folder)

    expect(result).toMatchObject({ ok: false, message: expect.any(String) })
    expect(store.office.value).toBeNull()
    expect(store.year.value).toBeNull()
    // 開けなかった帳簿は、最近開いた帳簿の一覧に入れない
    expect(await store.listRecentBooks()).toEqual([])
  })
})

describe('最近開いた帳簿の一覧', () => {
  // 帳簿を2つ作る（まだ開かない）。時計は、テストから進められる。
  async function setupTwoBooks() {
    const clock = { current: new Date('2026-12-12T09:30:00+09:00') }
    const { storage, store } = await setupStore({ now: () => clock.current })
    const a = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })
    const b = await store.createLedger({ name: OTHER_OFFICE_NAME, filing: 'white', year: TEST_YEAR + 1 })
    if (!a.ok || !b.ok) throw new Error('帳簿を作れなかった')
    return { storage, store, clock, a: a.folder, b: b.folder }
  }

  it('まだ帳簿を開いていなければ、空', async () => {
    const { store } = await setupStore()

    expect(await store.listRecentBooks()).toEqual([])
    expect(store.settings.value).toMatchObject({ recentBooks: [] })
  })

  it('開いた帳簿が、年度のフォルダの場所・事業所の名前・年度・最後に開いた日時とともに履歴に残る', async () => {
    const { storage, store, clock, b } = await setupTwoBooks()

    expect(await store.openLedger(b)).toEqual({ ok: true })

    const expected = { folder: b, officeName: OTHER_OFFICE_NAME, year: TEST_YEAR + 1, lastOpenedAt: formatDateTime(clock.current) }
    expect(await store.listRecentBooks()).toEqual([{ ...expected, isAvailable: true }])
    const saved = await readSavedSettings(storage)
    expect(saved.recentBooks).toEqual([expected])
  })

  it('開いた帳簿が一覧の先頭に来て、同じ帳簿の古い行は残さず、最後に開いた日時が開いた時刻になる', async () => {
    const { storage, store, clock, a, b } = await setupTwoBooks()
    await store.openLedger(a)
    clock.current = new Date('2026-12-13T10:00:00+09:00')
    await store.openLedger(b)
    expect((await store.listRecentBooks()).map((book) => book.folder)).toEqual([b, a])

    clock.current = new Date('2026-12-14T11:15:00+09:00')
    expect(await store.openLedger(a)).toEqual({ ok: true })

    const books = await store.listRecentBooks()
    expect(books.map((book) => [book.folder, book.lastOpenedAt])).toEqual([
      [a, formatDateTime(new Date('2026-12-14T11:15:00+09:00'))],
      [b, formatDateTime(new Date('2026-12-13T10:00:00+09:00'))],
    ])
    const saved = await readSavedSettings(storage)
    expect(saved.recentBooks.map((book) => book.folder)).toEqual([a, b])
  })

  it('場所に年度のフォルダが無くなった帳簿は、開けない帳簿として一覧に残る', async () => {
    const { storage, store, a, b } = await setupTwoBooks()
    await store.openLedger(a)
    await store.openLedger(b)
    await removeYearFolderWithFiles(storage, a)

    const books = await store.listRecentBooks()

    expect(books.map((book) => [book.folder, book.isAvailable])).toEqual([
      [b, true],
      [a, false],
    ])
  })

  // Issue 旧#72 の7。メニューバーの「履歴をクリア」で、最近開いた帳簿の一覧を全部空にする。帳簿のファイルは消さない
  it('一覧を全部消すと、開ける帳簿も、場所に年度のフォルダが無い帳簿も一覧から消える。年度のフォルダの中身は消さない', async () => {
    const { storage, store, a, b } = await setupTwoBooks()
    await store.openLedger(a)
    await store.openLedger(b)
    await removeYearFolderWithFiles(storage, a)
    expect((await store.listRecentBooks()).map((book) => book.folder)).toEqual([b, a])
    const yearFileBefore = await storage.readText(b, `${TEST_YEAR + 1}.json`)
    const removeFile = vi.spyOn(storage, 'removeFile')
    const removeYearFolder = vi.spyOn(storage, 'removeYearFolder')

    await store.clearRecentBooks()

    expect(await store.listRecentBooks()).toEqual([])
    expect(store.settings.value!.recentBooks).toEqual([])
    expect((await readSavedSettings(storage)).recentBooks).toEqual([])
    expect(removeFile).not.toHaveBeenCalled()
    expect(removeYearFolder).not.toHaveBeenCalled()
    expect(await storage.readText(b, `${TEST_YEAR + 1}.json`)).toBe(yearFileBefore)
  })

  it('一覧が空のときに全部消しても、失敗せず、空のまま', async () => {
    const { storage, store } = await setupStore()

    await store.clearRecentBooks()

    expect(await store.listRecentBooks()).toEqual([])
    expect((await readSavedSettings(storage)).recentBooks).toEqual([])
  })

  // 読み書きできる範囲から外すと、その年度のフォルダへ書けなくなる（Tauri 用の保存先）。開いている帳簿は、範囲から外さない
  it('帳簿を開いている間に全部消しても、開いている帳簿は読み書きできる範囲に残り、そのあとの変更を年度のファイルに保存できる', async () => {
    const { storage, store, a, b } = await setupTwoBooks()
    await store.openLedger(b)
    await store.openLedger(a)

    await store.clearRecentBooks()
    store.applyChange('year', (year) => addVoucher(year, 'v_aaaaaaaaaaa1'))
    await store.flushSaves()

    expect(store.saveError.value).toBeNull()
    expect(store.office.value?.name).toBe(OFFICE_NAME)
    expect((await readYear(storage, a, TEST_YEAR)).vouchers.map((voucher) => voucher.id)).toEqual(['v_aaaaaaaaaaa1'])
    expect((await readSavedSettings(storage)).recentBooks).toEqual([])
  })

  it('保存が待っている変更があるときに全部消しても、変更は年度のファイルに保存される', async () => {
    const { storage, store, a } = await setupTwoBooks()
    await store.openLedger(a)
    store.applyChange('year', (year) => addVoucher(year, 'v_aaaaaaaaaaa1'))

    await store.clearRecentBooks()
    await store.flushSaves()

    expect(store.saveError.value).toBeNull()
    expect((await readYear(storage, a, TEST_YEAR)).vouchers.map((voucher) => voucher.id)).toEqual(['v_aaaaaaaaaaa1'])
    expect((await readSavedSettings(storage)).recentBooks).toEqual([])
  })

  it('全部消したあとで帳簿を開くと、その帳簿がまた一覧に入る', async () => {
    const { store, a, b } = await setupTwoBooks()
    await store.openLedger(a)
    await store.openLedger(b)
    await store.clearRecentBooks()

    expect(await store.openLedger(a)).toEqual({ ok: true })

    expect((await store.listRecentBooks()).map((book) => [book.folder, book.isAvailable])).toEqual([[a, true]])
  })
})

describe('見ていた画面', () => {
  it('開いている帳簿の年度のフォルダの場所ごとに、設定に残る', async () => {
    const { storage, store, folder } = await setupOpenedLedger()

    await store.rememberPage('journal')

    expect(store.settings.value?.books).toEqual({ [folder]: { page: 'journal', yearFile: null } })
    expect((await readSavedSettings(storage)).books).toEqual({ [folder]: { page: 'journal', yearFile: null } })
  })
})

describe('自動で保存する', () => {
  it('年度のファイルだけを変えると、年度のファイルだけを保存し、revision が1増え savedAt・savedBy が入る', async () => {
    const clock = steppingClock(new Date('2026-12-12T09:30:00+09:00'))
    const { storage, store, folder } = await setupOpenedLedger(clock.now)
    const officeBefore = await storage.readText(folder, 'office.json')
    const saveText = vi.spyOn(storage, 'saveText')

    store.applyChange('year', (year) => addVoucher(year, 'v_aaaaaaaaaaa1'))
    await store.flushSaves()

    expect(saveText.mock.calls.map(([target, path]) => [target, path])).toEqual([[folder, `${TEST_YEAR}.json`]])
    const saved = await readYear(storage, folder, TEST_YEAR)
    const deviceId = store.settings.value!.deviceId
    expect(saved.revision).toBe(FIRST_REVISION + 1)
    expect(saved.savedBy).toBe(deviceId)
    // 日時は時差付きの形（保存形式.md 2章）で、保存した時刻を表す。
    expect(saved.savedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/)
    expect(Date.parse(saved.savedAt)).toBe(clock.last().getTime())
    // 保存の呼び出しに渡す端末の ID も、設定の端末の ID
    expect(saveText.mock.calls[0][3]).toBe(deviceId)
    // 事業所のファイルは変えていないので、書かない。
    expect(await storage.readText(folder, 'office.json')).toBe(officeBefore)
  })

  it('保存のたびに revision が1ずつ増え、savedAt が保存した時刻になる', async () => {
    const clock = steppingClock(new Date('2026-12-12T09:30:00+09:00'))
    const { storage, store, folder } = await setupOpenedLedger(clock.now)

    store.applyChange('year', (year) => addVoucher(year, 'v_aaaaaaaaaaa1'))
    await store.flushSaves()
    const first = await readYear(storage, folder, TEST_YEAR)
    store.applyChange('year', (year) => addVoucher(year, 'v_aaaaaaaaaaa2'))
    await store.flushSaves()
    const second = await readYear(storage, folder, TEST_YEAR)

    expect(first.revision).toBe(FIRST_REVISION + 1)
    expect(second.revision).toBe(FIRST_REVISION + 2)
    expect(Date.parse(second.savedAt)).toBe(clock.last().getTime())
    expect(Date.parse(second.savedAt)).toBeGreaterThan(Date.parse(first.savedAt))
  })

  it('事業所のファイルだけを変えると、事業所のファイルだけを保存する', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    const yearBefore = await storage.readText(folder, `${TEST_YEAR}.json`)
    const saveText = vi.spyOn(storage, 'saveText')

    store.applyChange('office', (office) => ({
      ...office,
      descriptions: [...office.descriptions, { id: 't_aaaaaaaaaaa1', text: '見本の摘要', kana: 'MIHON' }],
    }))
    await store.flushSaves()

    expect(saveText.mock.calls.map(([target, path]) => [target, path])).toEqual([[folder, 'office.json']])
    const office = await readOffice(storage, folder)
    expect(office.revision).toBe(FIRST_REVISION + 1)
    expect(office.savedBy).toBe(store.settings.value!.deviceId)
    expect(office.descriptions.map((item) => item.text)).toEqual(['見本の摘要'])
    expect(await storage.readText(folder, `${TEST_YEAR}.json`)).toBe(yearBefore)
  })

  it('変更がなければ、何も保存しない', async () => {
    const { storage, store } = await setupOpenedLedger()
    const saveText = vi.spyOn(storage, 'saveText')

    await store.flushSaves()

    expect(saveText).not.toHaveBeenCalled()
  })

  it('保存したあと、開いている帳簿の値と最後に保存した時刻が、保存した内容になる', async () => {
    const clock = steppingClock(new Date('2026-12-12T09:30:00+09:00'))
    const { storage, store, folder } = await setupOpenedLedger(clock.now)
    expect(store.lastSavedAt.value).toBeNull()

    store.applyChange('year', (year) => addVoucher(year, 'v_aaaaaaaaaaa1'))
    await store.flushSaves()

    const saved = await readYear(storage, folder, TEST_YEAR)
    expect(store.lastSavedAt.value).toBe(saved.savedAt)
    expect(store.year.value?.revision).toBe(saved.revision)
    expect(store.year.value?.vouchers.map((voucher) => voucher.id)).toEqual(['v_aaaaaaaaaaa1'])
  })
})

describe('読み直す', () => {
  it('伝票を1つ足して保存し、同じ保存先から別の store で開くと、同じ伝票がある', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    store.applyChange('year', (year) => addVoucher(year, 'v_aaaaaaaaaaa1'))
    await store.flushSaves()
    const saved = store.year.value?.vouchers
    expect(saved).toMatchObject([{ id: 'v_aaaaaaaaaaa1', no: 1 }])

    const { store: reopened } = await setupStore({ storage })
    const result = await reopened.openLedger(folder)

    expect(result.ok).toBe(true)
    expect(reopened.year.value?.vouchers).toEqual(saved)
    expect(reopened.year.value?.revision).toBe(FIRST_REVISION + 1)
  })
})

describe('開けないファイル', () => {
  // 帳簿を作り、指定したファイルを壊した中身に差し替える。
  async function setupBrokenLedger(target: 'office' | 'year', text: (valid: string) => string) {
    const { storage, store } = await setupStore()
    const created = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })
    if (!created.ok) throw new Error('帳簿を作れなかった')
    const file = target === 'office' ? 'office.json' : YEAR_FILE
    const valid = await storage.readText(created.folder, file)
    await storage.saveText(created.folder, file, text(valid), store.settings.value!.deviceId)
    return { store, folder: created.folder, file }
  }

  function withVersion(valid: string, version: number): string {
    return JSON.stringify({ ...JSON.parse(valid), version })
  }

  it.each([
    ['version が新しい事業所のファイル', 'office' as const, (valid: string) => withVersion(valid, SAVE_FORMAT_VERSION + 1), 'newerVersion'],
    ['JSON として壊れている事業所のファイル', 'office' as const, (valid: string) => valid.slice(0, valid.length / 2), 'invalidJson'],
    ['version が新しい年度のファイル', 'year' as const, (valid: string) => withVersion(valid, SAVE_FORMAT_VERSION + 1), 'newerVersion'],
    ['JSON として壊れている年度のファイル', 'year' as const, (valid: string) => valid.slice(0, valid.length / 2), 'invalidJson'],
    [
      '検査に通らない年度のファイル（同じ伝票番号が2つ）',
      'year' as const,
      (valid: string) => {
        const year = JSON.parse(valid)
        year.vouchers = [cashIncomeVoucher('v_aaaaaaaaaaa1', 1), cashIncomeVoucher('v_aaaaaaaaaaa2', 1)]
        year.lastVoucherNo = 1
        return JSON.stringify(year)
      },
      'duplicateNo',
    ],
  ])('%s は、理由（ファイルの名前を含む場所と issue の種類）を返して開かない', async (_label, target, edit, kind) => {
    const { store, folder, file } = await setupBrokenLedger(target, edit)

    const result = await store.openLedger(folder)

    expect(result.ok).toBe(false)
    if (result.ok || 'cancelled' in result) return
    expect(result.path).toContain(file)
    expect(result.issues.map((issue) => issue.kind)).toContain(kind)
    expect(store.office.value).toBeNull()
    expect(store.year.value).toBeNull()
  })

  it('開いている帳簿があるときに別の帳簿を開けなければ、開いている帳簿はそのまま', async () => {
    const { storage, store } = await setupStore()
    const brokenBook = await store.createLedger({ name: '壊れた事業所', filing: 'blue', year: TEST_YEAR })
    if (!brokenBook.ok) throw new Error('帳簿を作れなかった')
    await storage.saveText(brokenBook.folder, YEAR_FILE, '{', store.settings.value!.deviceId)
    const created = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })
    if (!created.ok) throw new Error('帳簿を作れなかった')
    expect((await store.openLedger(created.folder)).ok).toBe(true)
    const openedOffice = store.office.value
    const openedYear = store.year.value

    const result = await store.openLedger(brokenBook.folder)

    expect(result.ok).toBe(false)
    expect(store.office.value).toEqual(openedOffice)
    expect(store.year.value).toEqual(openedYear)
    expect(store.office.value?.name).toBe(OFFICE_NAME)
  })
})

describe('保存できない変更', () => {
  it('core/io で書き出せない年度のファイルは保存せず、保存先の中身はそのまま', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    const yearBefore = await storage.readText(folder, `${TEST_YEAR}.json`)
    // 科目の一覧にない科目の伝票は、serializeYearFile が書き出せない。
    const voucher = cashIncomeVoucher('v_aaaaaaaaaaa1', 1)
    const broken = {
      ...voucher,
      lines: [{ ...voucher.lines[0], debit: { ...voucher.lines[0].debit!, accountId: 'k_999' } }],
    } as YearFile['vouchers'][number]
    expect(serializeYearFile({ ...store.year.value!, lastVoucherNo: 1, vouchers: [broken] }).ok).toBe(false)

    // 帳簿には、番号と記帳日の無い新しい伝票として入れる
    store.applyChange('year', (year) => addVoucherRaw(year, { ...broken, no: null, enteredAt: null } as PendingYearFile['vouchers'][number]))
    await store.flushSaves()

    expect(await storage.readText(folder, `${TEST_YEAR}.json`)).toBe(yearBefore)
    expect(store.lastSavedAt.value).toBeNull()
  })
})

function addVoucherRaw(year: YearFile, voucher: PendingYearFile['vouchers'][number]): PendingYearFile {
  return { ...year, vouchers: [...year.vouchers, voucher] }
}

describe('続けて入れた変更', () => {
  it('保存を待たずに続けて入れた変更は、どちらも保存される', async () => {
    const { storage, store, folder } = await setupOpenedLedger()

    store.applyChange('year', (year) => addVoucher(year, 'v_aaaaaaaaaaa1'))
    store.applyChange('year', (year) => addVoucher(year, 'v_aaaaaaaaaaa2'))
    await store.flushSaves()

    const saved = await readYear(storage, folder, TEST_YEAR)
    expect(saved.vouchers.map((voucher) => voucher.id)).toEqual(['v_aaaaaaaaaaa1', 'v_aaaaaaaaaaa2'])
    expect(store.year.value).toEqual(saved)
  })

  it('保存している間に入った変更は、次の保存で書かれ、revision が続けて増える', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    const original = storage.saveText.bind(storage)
    vi.spyOn(storage, 'saveText').mockImplementationOnce(async (target, path, text, deviceId) => {
      // 1回目の保存の途中で、次の変更が入る
      store.applyChange('year', (year) => addVoucher(year, 'v_aaaaaaaaaaa2'))
      await original(target, path, text, deviceId)
    })

    store.applyChange('year', (year) => addVoucher(year, 'v_aaaaaaaaaaa1'))
    await store.flushSaves()

    const saved = await readYear(storage, folder, TEST_YEAR)
    expect(saved.vouchers.map((voucher) => voucher.id)).toEqual(['v_aaaaaaaaaaa1', 'v_aaaaaaaaaaa2'])
    expect(saved.revision).toBe(FIRST_REVISION + 2)
    expect(store.year.value).toEqual(saved)
  })

  it('帳簿を開いていないときの変更は断る', async () => {
    const { store } = await setupStore()

    expect(() => store.applyChange('year', (year) => year)).toThrow()
  })
})

describe('ブラウザ用の保存先', () => {
  // 保存の窓の代わりで、年度のフォルダを1つ作ったところまで進める。
  async function storageWithYearFolder() {
    const storage = createTestStorage()
    const folder = await storage.createYearFolder(`${TEST_YEAR}_${OFFICE_NAME}`)
    if (folder === null) throw new Error('年度のフォルダを作れなかった')
    return { storage, folder }
  }

  it('保存の窓の代わりで選んだ名前に .keiricho を付けて、空の年度のフォルダを作る', async () => {
    const { storage, folder } = await storageWithYearFolder()

    expect(folder).toBe(FOLDER)
    expect(await storage.isYearFolderAvailable(folder)).toBe(true)
    expect(await storage.listDir(folder)).toEqual([])
  })

  it('保存の窓の代わりで選ばなかったときは、null を返す', async () => {
    const storage = createTestStorage({ chooseNewYearFolder: async () => null })

    expect(await storage.createYearFolder(`${TEST_YEAR}_${OFFICE_NAME}`)).toBeNull()
  })

  it('同じ名前の年度のフォルダが既にあれば、作らずに失敗し、中のファイルはそのまま', async () => {
    const { storage, folder } = await storageWithYearFolder()
    await storage.saveText(folder, 'office.json', '既にある中身', 'd_aaaaaaaaaaaa')

    await expect(storage.createYearFolder(`${TEST_YEAR}_${OFFICE_NAME}`)).rejects.toThrow()
    // 拡張子を付けた名前を選んでも、同じ年度のフォルダ
    await expect(storage.createYearFolder(`${TEST_YEAR}_${OFFICE_NAME}.keiricho`)).rejects.toThrow()

    expect(await storage.listDir(folder)).toEqual([{ name: 'office.json', isDirectory: false }])
    expect(await storage.readText(folder, 'office.json')).toBe('既にある中身')
  })

  it('開く窓の代わりで選んだ年度のフォルダの場所を返す。選ばなかったときは null', async () => {
    const picked = createTestStorage({ chooseYearFolder: async () => FOLDER })
    const cancelled = createTestStorage({ chooseYearFolder: async () => null })

    expect(await picked.pickYearFolder()).toBe(FOLDER)
    expect(await cancelled.pickYearFolder()).toBeNull()
  })

  it('保存した中身を読み出せ、別の中身で保存し直すと新しい中身になる', async () => {
    const { storage, folder } = await storageWithYearFolder()

    await storage.saveText(folder, 'x.json', '1', 'd_aaaaaaaaaaaa')
    await storage.saveText(folder, 'x.json', '2', 'd_aaaaaaaaaaaa')

    expect(await storage.readText(folder, 'x.json')).toBe('2')
    // 差し替えのあとに一時ファイルが残らない。
    expect(await storage.listDir(folder)).toEqual([{ name: 'x.json', isDirectory: false }])
  })

  it('ないファイルを読むと失敗する', async () => {
    const { storage, folder } = await storageWithYearFolder()

    await expect(storage.readText(folder, 'office.json')).rejects.toThrow()
  })

  it.each(['../x.json', '/x.json', 'a/../x.json', 'a//x.json', './x.json', ''])('「%s」は年度のフォルダの外として、読み書きも削除も断る', async (path) => {
    const { storage, folder } = await storageWithYearFolder()
    await storage.saveText(folder, 'x.json', '1', 'd_aaaaaaaaaaaa')

    await expect(storage.saveText(folder, path, '2', 'd_aaaaaaaaaaaa')).rejects.toThrow()
    await expect(storage.readText(folder, path)).rejects.toThrow()
    await expect(storage.removeFile(folder, path)).rejects.toThrow()

    expect(await storage.readText(folder, 'x.json')).toBe('1')
  })

  // バックアップは、年度のフォルダの中のフォルダ（backups/<名前>/）に置く（保存形式.md 1章・6章）。
  it('年度のフォルダの中のフォルダにあるファイルを保存でき、読み出せる。直下の一覧には、中のフォルダがフォルダとして出る', async () => {
    const { storage, folder } = await storageWithYearFolder()
    await storage.saveText(folder, 'office.json', '1', 'd_aaaaaaaaaaaa')

    await storage.saveText(folder, 'backups/2026/2026-12-08T140200-auto.json', '2', 'd_aaaaaaaaaaaa')
    await storage.saveText(folder, 'backups/office/2026-12-08T140200-auto.json', '3', 'd_aaaaaaaaaaaa')

    expect(await storage.readText(folder, 'backups/2026/2026-12-08T140200-auto.json')).toBe('2')
    expect(await storage.readText(folder, 'backups/office/2026-12-08T140200-auto.json')).toBe('3')
    expect(await storage.listDir(folder)).toEqual([
      { name: 'backups', isDirectory: true },
      { name: 'office.json', isDirectory: false },
    ])
  })

  it.each(['backups/../../x.json', 'backups/../x.json', 'backups//x.json', 'backups/./x.json', 'backups\\x.json', 'backups/'])(
    '中のフォルダを指す形でも、「%s」は断る',
    async (path) => {
      const { storage, folder } = await storageWithYearFolder()
      await storage.saveText(folder, 'x.json', '1', 'd_aaaaaaaaaaaa')

      await expect(storage.saveText(folder, path, '2', 'd_aaaaaaaaaaaa')).rejects.toThrow()
      await expect(storage.readText(folder, path)).rejects.toThrow()

      expect(await storage.readText(folder, 'x.json')).toBe('1')
      expect(await storage.listDir(folder)).toEqual([{ name: 'x.json', isDirectory: false }])
    },
  )

  // 修正版の番号は、backups/ の下のフォルダの名前からも調べる（order の人の回答【5】）。
  it('中のフォルダの相対パスを渡すと、そのフォルダの直下の一覧を返す。渡さなければ、年度のフォルダの直下の一覧のまま', async () => {
    const { storage, folder } = await storageWithYearFolder()
    await storage.saveText(folder, 'office.json', '1', 'd_aaaaaaaaaaaa')
    await storage.saveText(folder, 'backups/2026/2026-12-08T140200-auto.json', '2', 'd_aaaaaaaaaaaa')
    await storage.saveText(folder, 'backups/2026-r2/2026-12-09T101500-auto.json', '3', 'd_aaaaaaaaaaaa')
    await storage.saveText(folder, 'backups/office/2026-12-08T140200-auto.json', '4', 'd_aaaaaaaaaaaa')

    expect(await storage.listDir(folder, 'backups')).toEqual([
      { name: '2026', isDirectory: true },
      { name: '2026-r2', isDirectory: true },
      { name: 'office', isDirectory: true },
    ])
    expect(await storage.listDir(folder, 'backups/2026')).toEqual([{ name: '2026-12-08T140200-auto.json', isDirectory: false }])
    expect(await storage.listDir(folder)).toEqual([
      { name: 'backups', isDirectory: true },
      { name: 'office.json', isDirectory: false },
    ])
  })

  it('無い中のフォルダの一覧は、空', async () => {
    const { storage, folder } = await storageWithYearFolder()
    await storage.saveText(folder, 'office.json', '1', 'd_aaaaaaaaaaaa')

    expect(await storage.listDir(folder, 'backups')).toEqual([])
  })

  it.each(['..', '../outside', 'backups/..', 'backups//2026', 'backups\\2026', '/memory'])('一覧でも、年度のフォルダの外を指す「%s」は断る', async (path) => {
    const { storage, folder } = await storageWithYearFolder()
    await storage.saveText(folder, 'backups/2026/2026-12-08T140200-auto.json', '1', 'd_aaaaaaaaaaaa')

    await expect(storage.listDir(folder, path)).rejects.toThrow()
  })

  it('中のフォルダにファイルがある年度のフォルダは消さない', async () => {
    const { storage, folder } = await storageWithYearFolder()
    await storage.saveText(folder, 'backups/2026/2026-12-08T140200-auto.json', '1', 'd_aaaaaaaaaaaa')

    await expect(storage.removeYearFolder(folder)).rejects.toThrow()

    expect(await storage.readText(folder, 'backups/2026/2026-12-08T140200-auto.json')).toBe('1')
  })

  it('窓の代わりで作っていない場所は、年度のフォルダとして読み書きできない', async () => {
    const { storage } = await storageWithYearFolder()
    const unknown = '/memory/選んでいない.keiricho'

    expect(await storage.isYearFolderAvailable(unknown)).toBe(false)
    await expect(storage.listDir(unknown)).rejects.toThrow()
    await expect(storage.readText(unknown, 'office.json')).rejects.toThrow()
    await expect(storage.saveText(unknown, 'office.json', '1', 'd_aaaaaaaaaaaa')).rejects.toThrow()
    await expect(storage.removeFile(unknown, 'office.json')).rejects.toThrow()
    await expect(storage.removeYearFolder(unknown)).rejects.toThrow()
    // 断った書き込みで、年度のフォルダができていない
    expect(await storage.isYearFolderAvailable(unknown)).toBe(false)
  })

  it('中のファイルと、空になった年度のフォルダを消せる。消したあとは、同じ名前で作り直せる', async () => {
    const { storage, folder } = await storageWithYearFolder()
    await storage.saveText(folder, 'x.json', '1', 'd_aaaaaaaaaaaa')

    await storage.removeFile(folder, 'x.json')
    await storage.removeYearFolder(folder)

    expect(await storage.isYearFolderAvailable(folder)).toBe(false)
    expect(await storage.createYearFolder(`${TEST_YEAR}_${OFFICE_NAME}`)).toBe(folder)
    expect(await storage.listDir(folder)).toEqual([])
  })

  it('中身のある年度のフォルダは消さない', async () => {
    const { storage, folder } = await storageWithYearFolder()
    await storage.saveText(folder, 'x.json', '1', 'd_aaaaaaaaaaaa')

    await expect(storage.removeYearFolder(folder)).rejects.toThrow()

    expect(await storage.readText(folder, 'x.json')).toBe('1')
  })
})

describe('保存できていない変更があるときの切り替え', () => {
  // 開いている帳簿のほかに、切り替え先の帳簿を作っておく。
  async function setupWithOther() {
    const opened = await setupOpenedLedger()
    const other = await opened.store.createLedger({ name: OTHER_OFFICE_NAME, filing: 'blue', year: TEST_YEAR })
    if (!other.ok) throw new Error('別の帳簿を作れなかった')
    return { ...opened, other: other.folder }
  }

  function brokenVoucher(): PendingYearFile['vouchers'][number] {
    // 科目の一覧にない科目の伝票は、serializeYearFile が書き出せない。
    const voucher = newCashIncomeVoucher('v_aaaaaaaaaaa1')
    return {
      ...voucher,
      lines: [{ ...voucher.lines[0], debit: { ...voucher.lines[0].debit!, accountId: 'k_999' } }],
    } as PendingYearFile['vouchers'][number]
  }

  it('書き込みに一度失敗しても、開くときに保存し直し、保存できれば切り替える', async () => {
    const { storage, store, folder, other } = await setupWithOther()
    vi.spyOn(storage, 'saveText').mockRejectedValueOnce(new Error('書き込めない'))
    store.applyChange('year', (year) => addVoucher(year, 'v_aaaaaaaaaaa1'))
    await store.flushSaves()
    expect(store.saveError.value?.path).toContain(`${TEST_YEAR}.json`)

    const result = await store.openLedger(other)

    expect(result.ok).toBe(true)
    expect(store.office.value?.name).toBe(OTHER_OFFICE_NAME)
    expect(store.saveError.value).toBeNull()
    // 失敗した変更は、切り替える前に前の帳簿へ書かれている
    expect((await readYear(storage, folder, TEST_YEAR)).vouchers.map((voucher) => voucher.id)).toEqual(['v_aaaaaaaaaaa1'])
  })

  it('保存し直しても書き込めなければ、別の帳簿へ切り替えず、変更と失敗の理由を残す。書き込めるようになれば切り替える', async () => {
    const { storage, store, folder, other } = await setupWithOther()
    const saveText = vi.spyOn(storage, 'saveText').mockRejectedValue(new Error('書き込めない'))

    store.applyChange('year', (year) => addVoucher(year, 'v_aaaaaaaaaaa1'))
    await store.flushSaves()
    const result = await store.openLedger(other)

    expect(result.ok).toBe(false)
    if (result.ok || 'cancelled' in result) return
    expect(result.path).toContain(`${TEST_YEAR}.json`)
    expect(store.office.value?.name).toBe(OFFICE_NAME)
    expect(store.year.value?.vouchers.map((voucher) => voucher.id)).toEqual(['v_aaaaaaaaaaa1'])
    expect(store.saveError.value?.path).toContain(`${TEST_YEAR}.json`)

    // 書き込めるようになったあとに開くと、残していた変更を書いてから切り替える
    saveText.mockRestore()
    expect((await store.openLedger(other)).ok).toBe(true)
    expect(store.office.value?.name).toBe(OTHER_OFFICE_NAME)
    expect((await readYear(storage, folder, TEST_YEAR)).vouchers.map((voucher) => voucher.id)).toEqual(['v_aaaaaaaaaaa1'])
  })

  it('書き出せない変更があると切り替えず、その変更を直して保存すれば切り替えられる', async () => {
    const { store, folder, other } = await setupWithOther()

    store.applyChange('year', (year) => addVoucherRaw(year, brokenVoucher()))
    await store.flushSaves()
    const result = await store.openLedger(other)

    expect(result.ok).toBe(false)
    if (result.ok || 'cancelled' in result) return
    expect(result.path).toContain(`${TEST_YEAR}.json`)
    expect(store.office.value?.name).toBe(OFFICE_NAME)

    store.applyChange('year', (year) => ({ ...year, vouchers: [] }))
    await store.flushSaves()
    expect(store.saveError.value).toBeNull()
    expect((await store.openLedger(other)).ok).toBe(true)
  })

  it('年度のファイルが書き出せず事業所のファイルが保存できても、年度の失敗の理由が残り、切り替えない', async () => {
    const { storage, store, folder, other } = await setupWithOther()

    store.applyChange('year', (year) => addVoucherRaw(year, brokenVoucher()))
    await store.flushSaves()
    // 年度の保存が失敗したあとで事業所を変える。次の保存では年度（失敗）、事業所（成功）の順に書く。
    store.applyChange('office', (office) => ({
      ...office,
      descriptions: [...office.descriptions, { id: 't_aaaaaaaaaaa1', text: '見本の摘要', kana: 'MIHON' }],
    }))
    await store.flushSaves()

    expect((await readOffice(storage, folder)).descriptions.map((item) => item.text)).toEqual(['見本の摘要'])
    expect(store.saveError.value?.path).toContain(`${TEST_YEAR}.json`)
    const result = await store.openLedger(other)
    expect(result.ok).toBe(false)
    expect(store.office.value?.name).toBe(OFFICE_NAME)
  })
})

// order「1. 出納帳のタブの決まりを変える」の 3。足したタブは、その帳簿を開いている間だけ覚え、保存しない。
// Issue 旧#72 の9。使っている口座が無い帳簿では、開いたときに「現金」と「普通預金」を、足したタブとして初めから入れる。
describe('出納帳に足したタブ', () => {
  const CASH = { accountId: 'k_001', subAccountId: null } // 現金
  const PETTY_CASH = { accountId: 'k_002', subAccountId: null } // 小口現金
  const CHECKING = { accountId: 'k_003', subAccountId: null } // 当座預金
  const DEPOSIT = { accountId: 'k_004', subAccountId: null } // 普通預金
  // 使っている口座が無い帳簿の、初めのタブ
  const INITIAL = [CASH, DEPOSIT]

  it('使っている口座が無い帳簿では、初めに「現金」と「普通預金」が入っている', async () => {
    const { store } = await setupOpenedLedger()

    expect(store.addedCashbookTabs.value).toEqual(INITIAL)
  })

  it('使っている口座がある帳簿を開いたときは、初めは何も足していない', async () => {
    const { store, folder } = await setupOpenedLedger()
    // 当座預金に開始残高を入れて（使っている口座にして）、開き直す
    store.applyChange('year', (year) => ({
      ...year,
      accounts: year.accounts.map((account) => (account.id === CHECKING.accountId ? { ...account, opening: 1000 } : account)),
    }))
    await store.flushSaves()

    const reopened = await store.openLedger(folder)

    expect(reopened.ok).toBe(true)
    expect(store.addedCashbookTabs.value).toEqual([])
  })

  it('足した順に覚え、同じタブを2回足しても1つだけ覚える', async () => {
    const { store } = await setupOpenedLedger()

    store.addCashbookTab(CHECKING)
    store.addCashbookTab(PETTY_CASH)
    store.addCashbookTab({ ...CHECKING })

    expect(store.addedCashbookTabs.value).toEqual([...INITIAL, CHECKING, PETTY_CASH])
  })

  // Issue 旧#72 の8
  it('足したタブを消すと、そのタブだけを忘れる。ファイルには書かない', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    const before = await storage.readText(folder, `${TEST_YEAR}.json`)
    store.addCashbookTab(CHECKING)
    store.addCashbookTab(PETTY_CASH)

    store.removeCashbookTab({ ...CHECKING })
    store.removeCashbookTab(DEPOSIT)
    await store.flushSaves()

    expect(store.addedCashbookTabs.value).toEqual([CASH, PETTY_CASH])
    expect(await storage.readText(folder, `${TEST_YEAR}.json`)).toBe(before)
  })

  it('足してもファイルには書かない', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    const before = await storage.readText(folder, `${TEST_YEAR}.json`)

    store.addCashbookTab(PETTY_CASH)
    await store.flushSaves()

    expect(await storage.readText(folder, `${TEST_YEAR}.json`)).toBe(before)
  })

  it('同じ帳簿を開き直すと、足したタブを忘れ、初めのタブに戻る', async () => {
    const { store, folder } = await setupOpenedLedger()
    store.addCashbookTab(PETTY_CASH)

    const reopened = await store.openLedger(folder)

    expect(reopened.ok).toBe(true)
    expect(store.addedCashbookTabs.value).toEqual(INITIAL)
  })

  it('別の帳簿を開くと、足したタブを忘れ、その帳簿の初めのタブになる', async () => {
    const { store } = await setupOpenedLedger()
    const other = await store.createLedger({ name: OTHER_OFFICE_NAME, filing: 'blue', year: TEST_YEAR })
    if (!other.ok) throw new Error('帳簿を作れなかった')
    store.addCashbookTab(PETTY_CASH)

    await store.openLedger(other.folder)

    expect(store.addedCashbookTabs.value).toEqual(INITIAL)
  })
})
