import { describe, expect, it } from 'vitest'
import { loadSettings, parseSettings, serializeSettings } from '../../src/stores/appSettings'
import type { AppSettings } from '../../src/stores/appSettings'
import { TEST_YEAR, createTestStorage, sequenceRandom, setupStore } from './support'

describe('アプリの設定', () => {
  it('初めて読み込むと端末の ID を作って保存し、2回目からは同じ ID を使う', async () => {
    const storage = createTestStorage()
    expect(await storage.readSettings()).toBeNull()

    const first = await loadSettings(storage, sequenceRandom())
    const second = await loadSettings(storage, sequenceRandom())

    expect(first.deviceId).toMatch(/^d_[0-9a-z]{12}$/)
    expect(first).toMatchObject({ recentBooks: [], lastBook: null, books: {}, zoomPercent: 100 })
    expect(await storage.readSettings()).not.toBeNull()
    expect(second.deviceId).toBe(first.deviceId)
  })

  it('最近開いた帳簿の一覧・最後に開いた帳簿・帳簿ごとの見ていた画面が、読み直しても残る', async () => {
    const { storage, store } = await setupStore()
    const created = await store.createLedger({ name: '架空の事業所', filing: 'blue', year: TEST_YEAR })
    if (!created.ok) throw new Error('帳簿を作れなかった')
    expect((await store.openLedger(created.folder)).ok).toBe(true)
    await store.rememberPage('cashbook')

    const settings = await loadSettings(storage, sequenceRandom())

    expect(settings.recentBooks).toEqual([{ folder: created.folder, officeName: '架空の事業所', year: TEST_YEAR, lastOpenedAt: expect.any(String) }])
    expect(settings.lastBook).toBe(created.folder)
    expect(settings.books).toEqual({ [created.folder]: { page: 'cashbook', yearFile: null } })
  })
})

describe('設定の文字列', () => {
  const FOLDER = '/架空/2026_架空の事業所.keiricho'
  const valid: AppSettings = {
    deviceId: 'd_aaaaaaaaaaaa',
    deviceName: 'ノートパソコン',
    recentBooks: [{ folder: FOLDER, officeName: '架空の事業所', year: 2026, lastOpenedAt: '2026-12-12T09:30:00+09:00' }],
    lastBook: FOLDER,
    books: { [FOLDER]: { page: 'cashbook', yearFile: null } },
    zoomPercent: 110,
  }

  it('書いた設定を読むと同じ値になる', () => {
    expect(parseSettings(serializeSettings(valid))).toEqual(valid)
  })

  it('開いたその年の帳簿のファイルの名前（修正版）は、書いた値のまま読む', () => {
    const withRevision: AppSettings = { ...valid, books: { [FOLDER]: { page: 'years', yearFile: '2026-r1.json' } } }

    expect(parseSettings(serializeSettings(withRevision))).toEqual(withRevision)
  })

  it.each([
    ['項目が無い', { page: 'cashbook' }],
    ['文字でない', { page: 'cashbook', yearFile: 3 }],
  ])('開いたその年の帳簿のファイルの名前が%s設定は、名前なし（元のその年の帳簿のファイルを開く）として読む', (_label, book) => {
    expect(parseSettings(JSON.stringify({ ...valid, books: { [FOLDER]: book } }))).toEqual(valid)
  })

  it('最近開いた帳簿の一覧は、書いた並びのまま読む', () => {
    const older = { folder: '/架空/2025_架空の事業所.keiricho', officeName: '架空の事業所', year: 2025, lastOpenedAt: '2026-01-05T08:00:00+09:00' }
    const settings: AppSettings = { ...valid, recentBooks: [valid.recentBooks[0], older] }

    expect(parseSettings(serializeSettings(settings))?.recentBooks).toEqual([valid.recentBooks[0], older])
  })

  it.each([
    ['JSON として壊れている', '{'],
    ['端末の ID がない', JSON.stringify({ ...valid, deviceId: undefined })],
    ['端末の ID の形が違う', JSON.stringify({ ...valid, deviceId: 'x' })],
  ])('%s設定は読めない（null）', (_label, text) => {
    expect(parseSettings(text)).toBeNull()
  })

  it('形の合わない項目は、無いものとして読む', () => {
    const text = JSON.stringify({
      ...valid,
      deviceName: 1,
      recentBooks: [{ folder: 1, officeName: '架空の事業所', year: 2026, lastOpenedAt: '2026-12-12T09:30:00+09:00' }, 'x', valid.recentBooks[0], { folder: FOLDER }],
      lastBook: 1,
      books: 'x',
      zoomPercent: 'x',
    })

    expect(parseSettings(text)).toEqual({
      deviceId: valid.deviceId,
      deviceName: null,
      recentBooks: [valid.recentBooks[0]],
      lastBook: null,
      books: {},
      zoomPercent: 100,
    })
  })

  it('表示の大きさが無い設定は、100%として読む', () => {
    const { zoomPercent: _zoomPercent, ...withoutZoom } = valid

    expect(parseSettings(JSON.stringify(withoutZoom))?.zoomPercent).toBe(100)
  })

  it.each([
    ['範囲より小さい', 70],
    ['範囲より大きい', 160],
    ['10の倍数でない', 105],
    ['整数でない', 100.5],
    ['文字', '110'],
    ['null', null],
  ])('表示の大きさが%s値の設定は、ほかの項目はそのまま、表示の大きさを100%として読む', (_label, zoomPercent) => {
    expect(parseSettings(JSON.stringify({ ...valid, zoomPercent }))).toEqual({ ...valid, zoomPercent: 100 })
  })

  // 帳簿を置く場所・事業所のフォルダで持っていたときの設定ファイル。変換はしない（読めない項目は無いものとして扱う）。
  const PREVIOUS_FORMAT = JSON.stringify({
    deviceId: 'd_aaaaaaaaaaaa',
    deviceName: 'ノートパソコン',
    ledgerRoot: '/x',
    lastOfficeFolder: '架空',
    offices: { 架空: { year: 2026, page: 'cashbook', lastOpenedAt: '2026-12-12T09:30:00+09:00' } },
  })

  it('前の形の設定を読んでも失敗せず、端末の ID と名前はそのまま、帳簿の記録は無いものとして読む', () => {
    expect(parseSettings(PREVIOUS_FORMAT)).toEqual({
      deviceId: 'd_aaaaaaaaaaaa',
      deviceName: 'ノートパソコン',
      recentBooks: [],
      lastBook: null,
      books: {},
      zoomPercent: 100,
    })
  })

  it('前の形の設定がある保存先でも、端末の ID を作り直さずに起動できる', async () => {
    const storage = createTestStorage()
    await storage.writeSettings(PREVIOUS_FORMAT)

    const { store } = await setupStore({ storage })

    expect(store.settings.value).toMatchObject({ deviceId: 'd_aaaaaaaaaaaa', recentBooks: [], lastBook: null, books: {} })
    expect(await store.listRecentBooks()).toEqual([])
  })

  it('書き出した設定に、前の形の項目を入れない', async () => {
    const storage = createTestStorage()
    await storage.writeSettings(PREVIOUS_FORMAT)
    const { store } = await setupStore({ storage })
    const created = await store.createLedger({ name: '架空の事業所', filing: 'blue', year: TEST_YEAR })
    if (!created.ok) throw new Error('帳簿を作れなかった')
    await store.openLedger(created.folder)

    const saved: unknown = JSON.parse((await storage.readSettings())!)

    expect(Object.keys(saved as Record<string, unknown>).sort()).toEqual(['books', 'deviceId', 'deviceName', 'lastBook', 'recentBooks', 'zoomPercent'])
  })

  it('壊れた設定を読み込むと、端末の ID を作り直して保存する', async () => {
    const storage = createTestStorage()
    await storage.writeSettings('{')

    const settings = await loadSettings(storage, sequenceRandom())

    expect(settings.deviceId).toMatch(/^d_[0-9a-z]{12}$/)
    expect(parseSettings((await storage.readSettings())!)?.deviceId).toBe(settings.deviceId)
  })
})
