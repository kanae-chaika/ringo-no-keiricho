import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { serializeOfficeFile, serializeYearFile } from '@core/io'
import { isBookCard } from '@core/ledger'
import type { HistoryEntry, OfficeFile, YearFile } from '@core/model'
import type { LedgerStorage } from '../../src/storage/types'
import { serializeSettings } from '../../src/stores/appSettings'
import { createAppSession } from '../../src/stores/appSession'
import { formatDateTime } from '../../src/stores/dateTime'
import { createLedgerStore } from '../../src/stores/ledger'
import type { LedgerStore } from '../../src/stores/ledger'
import { BOOK_CARD_ID, createSampleOffice, createSampleYear } from '../fixtures/sampleBook'
import { backupDirOf, clearBackups, fileNamesIn, readBackup, readJson, stampOf } from './backups'
import { cashIncomeVoucher, newCashIncomeVoucher } from './support'
import { OFFICE_FILE, attempt, createYearsStorage, folderOf, readOfficeIn, readYearIn, writeYearIn, yearFileOf } from './yearsPage'
import type { YearsStorage } from './yearsPage'

// Issue 旧#62 2台のパソコンで同じ帳簿を開いたとき（保存形式.md 7章）。
// 2台のパソコンは、1つのメモリの保存先を共有し、アプリの設定（端末の ID）だけを端末ごとに分けた2つの store で表す。
// 1分ごとの書き直しは、偽の時計（vi.useFakeTimers）と、store に渡す時計を一緒に進めて確かめる。帳簿は架空のもの。

const YEAR = 2026
const OFFICE_NAME = '架空の事業所'
const OTHER_OFFICE_NAME = '架空の第二事業所'
const FOLDER = folderOf(YEAR, OFFICE_NAME)
const OTHER_FOLDER = folderOf(YEAR, OTHER_OFFICE_NAME)
const YEAR_FILE = yearFileOf(YEAR)
const DEVICE_A = 'd_aaaaaaaaaaaa'
const DEVICE_B = 'd_bbbbbbbbbbbb'
const START = new Date('2026-12-12T09:30:00+09:00')
const MINUTE = 60_000

// 開く前から帳簿にある伝票（2件。lastVoucherNo は2）
const BASE_VOUCHER_1 = 'v_base00000001'
const BASE_VOUCHER_2 = 'v_base00000002'
// それぞれの端末で足す伝票
const VOUCHER_A = 'v_aaaaaaaaaaa1'
const VOUCHER_B = 'v_bbbbbbbbbbb1'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

// store に渡す時計。偽の時計と一緒に進める
function createClock(start: Date = START) {
  let current = start
  return {
    now: () => current,
    set: (date: Date) => {
      current = date
    },
    // store の時計と偽の時計を ms だけ進め、そのあいだに来る1分ごとの書き直しを終える
    advance: async (ms: number) => {
      current = new Date(current.getTime() + ms)
      await vi.advanceTimersByTimeAsync(ms)
    },
  }
}

type Clock = ReturnType<typeof createClock>

// 待っている処理（メモリの保存先の読み書き）を進める。窓の答えを待つ処理は、条件が合うまで進めて止める
async function until(condition: () => boolean | Promise<boolean>): Promise<void> {
  for (let count = 0; count < 2000; count++) {
    if (await condition()) return
    await Promise.resolve()
  }
  throw new Error('条件が合わないまま、待つ処理が尽きた')
}

// 1台のパソコン。共有の保存先に、その端末のアプリの設定と、終了の要求・閉じる要求の口と、削除の失敗を足したもの
function deviceStorage(shared: LedgerStorage, deviceId: string) {
  let settingsText: string | null = serializeSettings({ deviceId, deviceName: null, recentBooks: [], lastBook: null, books: {}, zoomPercent: 100 })
  const terminateHandlers = new Set<() => Promise<void>>()
  const closeHandlers = new Set<() => Promise<boolean>>()
  const failures = { isRemoveRejected: false }
  const storage: LedgerStorage = {
    ...shared,
    async readSettings() {
      return settingsText
    },
    async writeSettings(text) {
      settingsText = text
    },
    async removeFile(folder, path) {
      if (failures.isRemoveRejected) throw new Error(`消せない: ${path}`)
      await shared.removeFile(folder, path)
    },
    onTerminateRequested(handler) {
      terminateHandlers.add(handler)
      return () => {
        terminateHandlers.delete(handler)
      }
    },
    onCloseRequested(handler) {
      closeHandlers.add(handler)
      return () => {
        closeHandlers.delete(handler)
      }
    },
  }
  async function requestTerminate(): Promise<void> {
    for (const handler of [...terminateHandlers]) await handler()
  }
  async function requestClose(): Promise<boolean> {
    if (closeHandlers.size !== 1) throw new Error(`閉じる要求を受ける handler が${closeHandlers.size}個ある（1個のはず）`)
    const [handler] = [...closeHandlers]
    return handler()
  }
  return { storage, failures, requestTerminate, requestClose }
}

// 決まった並びの乱数。端末ごとに始まりをずらす（2台で同じ ID を作らないため）
function randomFrom(start: number): () => number {
  let count = start
  return () => {
    count += 1
    return (count * 0.137) % 1
  }
}

// その端末でアプリを起動する
async function launch(target: YearsStorage, deviceId: string, clock: Clock) {
  const device = deviceStorage(target.storage, deviceId)
  const store = createLedgerStore({ storage: device.storage, now: clock.now, random: randomFrom(deviceId === DEVICE_A ? 0 : 500) })
  await store.initialize()
  return { store, ...device }
}

// 架空の帳簿を作る（開かない。開くと、作った端末の印が残るため）。伝票を2件入れておく
async function createBook(target: YearsStorage, clock: Clock, officeName: string = OFFICE_NAME): Promise<string> {
  const creator = createLedgerStore({ storage: deviceStorage(target.inner, 'd_cccccccccccc').storage, now: clock.now, random: randomFrom(900) })
  await creator.initialize()
  const created = await creator.createLedger({ name: officeName, filing: 'blue', year: YEAR })
  if (!created.ok) throw new Error(`帳簿を作れなかった: ${JSON.stringify(created)}`)
  const year = await readYearIn(target.inner, created.folder, YEAR_FILE)
  await writeYearIn(target.inner, created.folder, YEAR_FILE, {
    ...year,
    lastVoucherNo: 2,
    vouchers: [cashIncomeVoucher(BASE_VOUCHER_1, 1), cashIncomeVoucher(BASE_VOUCHER_2, 2)],
  })
  return created.folder
}

// 帳簿を開き始める。終わったか（isSettled）と、結果（result）を見られる
function startOpen(store: LedgerStore, folder: string) {
  const state: { isSettled: boolean } = { isSettled: false }
  const result = store.openLedger(folder).then((value) => {
    state.isSettled = true
    return value
  })
  return { result, isSettled: () => state.isSettled }
}

async function openDirectly(store: LedgerStore, folder: string): Promise<void> {
  const opening = startOpen(store, folder)
  await until(() => opening.isSettled() || store.lockQuestion.value !== null)
  if (store.lockQuestion.value !== null) throw new Error('ほかのパソコンで開いている知らせが出た（出ないはず）')
  const result = await opening.result
  if (!result.ok) throw new Error(`帳簿を開けなかった: ${JSON.stringify(result)}`)
}

// 「ほかのパソコンで開いている」の知らせが出るまで待ち、答える
async function openAnswering(store: LedgerStore, folder: string, answer: 'write' | 'readOnly' | 'cancel') {
  const opening = startOpen(store, folder)
  await until(() => opening.isSettled() || store.lockQuestion.value !== null)
  const question = store.lockQuestion.value
  if (question === null) throw new Error('ほかのパソコンで開いている知らせが出ない')
  question.answer(answer)
  return opening.result
}

// 印のファイルを読む。無ければ null。
// 1回の読み取りで決める（あるかを確かめてから読むと、その間に store が消したときに、読む方が失敗するため）
async function readLock(storage: LedgerStorage, folder: string, deviceId: string): Promise<Record<string, unknown> | null> {
  const path = `locks/${deviceId}.json`
  let text: string
  try {
    text = await storage.readText(folder, path)
  } catch {
    return null
  }
  return JSON.parse(text) as Record<string, unknown>
}

// ほかの端末の印を、直に置く
async function writeLock(storage: LedgerStorage, folder: string, deviceId: string, heartbeatAt: Date): Promise<void> {
  const lock = { deviceId, deviceName: null, openedAt: formatDateTime(new Date(heartbeatAt.getTime() - 10 * MINUTE)), heartbeatAt: formatDateTime(heartbeatAt) }
  await storage.saveText(folder, `locks/${deviceId}.json`, `${JSON.stringify(lock)}\n`, deviceId)
}

function addVoucher(store: LedgerStore, id: string): void {
  store.applyChange('year', (file) => ({ ...file, vouchers: [...file.vouchers, newCashIncomeVoucher(id)] }))
}

function removeVoucher(store: LedgerStore, id: string): void {
  store.applyChange('year', (file) => ({ ...file, vouchers: file.vouchers.filter((voucher) => voucher.id !== id) }))
}

function editVoucherText(store: LedgerStore, id: string, text: string): void {
  store.applyChange('year', (file) => ({
    ...file,
    vouchers: file.vouchers.map((voucher) => (voucher.id === id ? ({ ...voucher, lines: voucher.lines.map((line) => ({ ...line, text })) } as typeof voucher) : voucher)),
  }))
}

function addDescription(store: LedgerStore, id: string, text: string): void {
  store.applyChange('office', (file) => ({ ...file, descriptions: [...file.descriptions, { id, text, kana: 'KAKUU' }] }))
}

function voucherIdsOf(store: LedgerStore): string[] {
  const year = store.year.value
  if (year === null) throw new Error('帳簿を開いていない')
  return year.vouchers.map((voucher) => voucher.id)
}

function descriptionIdsOf(office: OfficeFile): string[] {
  return office.descriptions.map((description) => description.id)
}

async function saved(store: LedgerStore): Promise<void> {
  await store.flushSaves()
}

// 2台（A と B）が同じ帳簿を書ける帳簿として開いたところ。B が先に開き、A はあとから「このパソコンで入力する」を選ぶ
async function openOnBoth() {
  const target = createYearsStorage()
  const clock = createClock()
  await createBook(target, clock)
  const b = await launch(target, DEVICE_B, clock)
  await openDirectly(b.store, FOLDER)
  const a = await launch(target, DEVICE_A, clock)
  const opened = await openAnswering(a.store, FOLDER, 'write')
  if (!opened.ok) throw new Error(`A で帳簿を開けなかった: ${JSON.stringify(opened)}`)
  return { target, clock, a, b }
}

// その年の帳簿のファイルで食い違ったところ。B が先に伝票（VOUCHER_B）を保存し、A があとから伝票（VOUCHER_A）を足した
async function conflictOnYear() {
  const opened = await openOnBoth()
  const { target, a, b } = opened
  addVoucher(b.store, VOUCHER_B)
  await saved(b.store)
  const diskTextByB = await target.storage.readText(FOLDER, YEAR_FILE)
  addVoucher(a.store, VOUCHER_A)
  await saved(a.store)
  return { ...opened, diskTextByB }
}

// office.json で食い違ったところ。B が先に摘要を保存し、A があとから別の摘要を足した
const DESCRIPTION_A = 't_aaaaaaaaaaa1'
const DESCRIPTION_B = 't_bbbbbbbbbbb1'
async function conflictOnOffice() {
  const opened = await openOnBoth()
  const { target, a, b } = opened
  addDescription(b.store, DESCRIPTION_B, '架空の摘要B')
  await saved(b.store)
  const diskTextByB = await target.storage.readText(FOLDER, OFFICE_FILE)
  addDescription(a.store, DESCRIPTION_A, '架空の摘要A')
  await saved(a.store)
  return { ...opened, diskTextByB }
}

// 一覧から外せるほかの年度の行がある帳簿を、両方の端末で開き、B が先に office.json を保存したあとで、A が一覧から外す
async function conflictOnYearList() {
  const target = createYearsStorage()
  const clock = createClock()
  await createBook(target, clock)
  const office = await readOfficeIn(target.inner, FOLDER)
  await target.inner.saveText(FOLDER, OFFICE_FILE, serializeOfficeFile({ ...office, years: [{ year: YEAR - 1, folder: `../${YEAR - 1}_${OFFICE_NAME}.keiricho` }, ...office.years] }), DEVICE_A)
  const b = await launch(target, DEVICE_B, clock)
  await openDirectly(b.store, FOLDER)
  const a = await launch(target, DEVICE_A, clock)
  await openAnswering(a.store, FOLDER, 'write')
  expect(a.store.office.value?.years.some((row) => row.year === YEAR - 1)).toBe(true)
  addDescription(b.store, DESCRIPTION_B, '架空の摘要B')
  await saved(b.store)
  const diskTextByB = await target.storage.readText(FOLDER, OFFICE_FILE)
  const failure = await a.store.removeYearFromList(YEAR - 1)
  expect(failure).not.toBeNull()
  return { target, clock, a, b, diskTextByB }
}

function conflictCopyName(fileName: string, deviceId: string, at: Date): string {
  return `${fileName.slice(0, -'.json'.length)}.conflict-${deviceId}-${stampOf(formatDateTime(at))}.json`
}

// backups/<名前>/ にある、reason が conflict のバックアップ
async function conflictBackupsIn(storage: LedgerStorage, folder: string, fileName: string) {
  const dir = backupDirOf(fileName)
  const found = []
  for (const name of await fileNamesIn(storage, folder, dir)) {
    const backup = await readBackup(storage, folder, `${dir}/${name}`)
    if (backup.backup.reason === 'conflict') found.push(backup)
  }
  return found
}

function seqsOf(history: readonly HistoryEntry[]): number[] {
  return history.map((entry) => entry.seq)
}

describe('開いている間の印（locks/<端末の ID>.json）', () => {
  it('書ける帳簿として開くと、自分の端末の ID の印に4つのキーを書き、帳簿のファイルは変えない', async () => {
    const target = createYearsStorage()
    const clock = createClock()
    await createBook(target, clock)
    const before = { office: await target.storage.readText(FOLDER, OFFICE_FILE), year: await target.storage.readText(FOLDER, YEAR_FILE) }
    const a = await launch(target, DEVICE_A, clock)

    await openDirectly(a.store, FOLDER)
    await saved(a.store)

    expect(await readLock(target.storage, FOLDER, DEVICE_A)).toEqual({
      deviceId: DEVICE_A,
      deviceName: null,
      openedAt: formatDateTime(START),
      heartbeatAt: formatDateTime(START),
    })
    expect(await target.storage.readText(FOLDER, OFFICE_FILE)).toBe(before.office)
    expect(await target.storage.readText(FOLDER, YEAR_FILE)).toBe(before.year)
  })

  it('開いている間は1分ごとに heartbeatAt を書き直し、ほかの帳簿に切り替えたら前の帳簿の印を消して、もう書かない', async () => {
    const target = createYearsStorage()
    const clock = createClock()
    await createBook(target, clock)
    await createBook(target, clock, OTHER_OFFICE_NAME)
    const a = await launch(target, DEVICE_A, clock)
    await openDirectly(a.store, FOLDER)

    await clock.advance(MINUTE)
    expect(await readLock(target.storage, FOLDER, DEVICE_A)).toMatchObject({ openedAt: formatDateTime(START), heartbeatAt: formatDateTime(clock.now()) })

    await openDirectly(a.store, OTHER_FOLDER)
    expect(await readLock(target.storage, FOLDER, DEVICE_A)).toBeNull()
    const switchedAt = clock.now()

    await clock.advance(MINUTE)
    expect(await readLock(target.storage, FOLDER, DEVICE_A)).toBeNull()
    expect(await readLock(target.storage, OTHER_FOLDER, DEVICE_A)).toMatchObject({ openedAt: formatDateTime(switchedAt), heartbeatAt: formatDateTime(clock.now()) })
  })

  it('同じ帳簿を開き直しても印は消さず、1分ごとの書き直しも続ける', async () => {
    const target = createYearsStorage()
    const clock = createClock()
    await createBook(target, clock)
    const a = await launch(target, DEVICE_A, clock)
    await openDirectly(a.store, FOLDER)

    await openDirectly(a.store, FOLDER)
    expect(await readLock(target.storage, FOLDER, DEVICE_A)).not.toBeNull()

    await clock.advance(MINUTE)
    expect(await readLock(target.storage, FOLDER, DEVICE_A)).toMatchObject({ heartbeatAt: formatDateTime(clock.now()) })
  })

  it('はじめの画面に戻ると印を消し、そのあと1分たっても書かない', async () => {
    const target = createYearsStorage()
    const clock = createClock()
    await createBook(target, clock)
    const a = await launch(target, DEVICE_A, clock)
    await openDirectly(a.store, FOLDER)
    const session = createAppSession({ store: a.store, now: clock.now })

    session.showStart()
    await until(async () => (await readLock(target.storage, FOLDER, DEVICE_A)) === null)

    await clock.advance(MINUTE)
    expect(await readLock(target.storage, FOLDER, DEVICE_A)).toBeNull()
  })

  it('アプリの終了の要求で印を消す', async () => {
    const target = createYearsStorage()
    const clock = createClock()
    await createBook(target, clock)
    const a = await launch(target, DEVICE_A, clock)
    await openDirectly(a.store, FOLDER)

    await a.requestTerminate()

    expect(await readLock(target.storage, FOLDER, DEVICE_A)).toBeNull()
  })

  it('ウインドウを閉じる要求で印を消し、閉じてよいと答える', async () => {
    const target = createYearsStorage()
    const clock = createClock()
    await createBook(target, clock)
    const a = await launch(target, DEVICE_A, clock)
    await openDirectly(a.store, FOLDER)
    a.store.onCloseRequested(() => {})

    expect(await a.requestClose()).toBe(true)

    expect(await readLock(target.storage, FOLDER, DEVICE_A)).toBeNull()
  })

  it('印を消せなくても、終了の要求は失敗せず、閉じる要求には閉じてよいと答える', async () => {
    const target = createYearsStorage()
    const clock = createClock()
    await createBook(target, clock)
    const a = await launch(target, DEVICE_A, clock)
    await openDirectly(a.store, FOLDER)
    a.store.onCloseRequested(() => {})
    a.failures.isRemoveRejected = true
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(a.requestTerminate()).resolves.toBeUndefined()
    expect(await a.requestClose()).toBe(true)
  })
})

describe('開くときの「ほかのパソコンで開いている」の知らせ', () => {
  it('ほかの端末が開いていると、答えるまで開いている帳簿を替えず、「このパソコンで入力する」で書ける帳簿として開く', async () => {
    const target = createYearsStorage()
    const clock = createClock()
    await createBook(target, clock)
    await createBook(target, clock, OTHER_OFFICE_NAME)
    const b = await launch(target, DEVICE_B, clock)
    await openDirectly(b.store, FOLDER)
    const a = await launch(target, DEVICE_A, clock)
    await openDirectly(a.store, OTHER_FOLDER)

    const opening = startOpen(a.store, FOLDER)
    await until(() => opening.isSettled() || a.store.lockQuestion.value !== null)

    expect(a.store.lockQuestion.value).not.toBeNull()
    expect(a.store.folder.value).toBe(OTHER_FOLDER)
    a.store.lockQuestion.value?.answer('write')
    expect(await opening.result).toEqual({ ok: true })
    expect(a.store.lockQuestion.value).toBeNull()
    expect(a.store.folder.value).toBe(FOLDER)
    expect(a.store.isReadOnly.value).toBe(false)
    expect(a.store.canEditLedger.value).toBe(true)
    expect(await readLock(target.storage, FOLDER, DEVICE_A)).toMatchObject({ deviceId: DEVICE_A })
    expect(await readLock(target.storage, FOLDER, DEVICE_B)).toMatchObject({ deviceId: DEVICE_B })
    expect(await readLock(target.storage, OTHER_FOLDER, DEVICE_A)).toBeNull()
  })

  it('「閲覧のみで開く」では、年度のフォルダに何も書かず（印・バックアップも）、変更を受け付けず、終了でも書かない', async () => {
    const target = createYearsStorage()
    const clock = createClock()
    await createBook(target, clock)
    const b = await launch(target, DEVICE_B, clock)
    await openDirectly(b.store, FOLDER)
    // A が開くときに、その日の自動のバックアップを取る機会があるようにしておく
    await clearBackups(target.inner, FOLDER)
    const before = { office: await target.storage.readText(FOLDER, OFFICE_FILE), year: await target.storage.readText(FOLDER, YEAR_FILE) }
    const a = await launch(target, DEVICE_A, clock)
    target.clearWrites()

    expect(await openAnswering(a.store, FOLDER, 'readOnly')).toEqual({ ok: true })
    expect(a.store.isReadOnly.value).toBe(true)
    expect(a.store.canEditLedger.value).toBe(false)
    attempt(() => addVoucher(a.store, VOUCHER_A))
    attempt(() => addDescription(a.store, DESCRIPTION_A, '架空の摘要A'))
    await saved(a.store)
    await a.requestTerminate()

    expect(voucherIdsOf(a.store)).toEqual([BASE_VOUCHER_1, BASE_VOUCHER_2])
    expect(descriptionIdsOf(a.store.office.value as OfficeFile)).not.toContain(DESCRIPTION_A)
    expect(target.writesIn(FOLDER)).toEqual([])
    expect(await target.storage.readText(FOLDER, OFFICE_FILE)).toBe(before.office)
    expect(await target.storage.readText(FOLDER, YEAR_FILE)).toBe(before.year)
    expect(await readLock(target.storage, FOLDER, DEVICE_B)).toMatchObject({ deviceId: DEVICE_B })
  })

  it('閲覧のみで開いた帳簿では、「現在の時点を保存」と「一覧から外す」も断り、年度のフォルダに何も書かない', async () => {
    const target = createYearsStorage()
    const clock = createClock()
    await createBook(target, clock)
    // 一覧から外せる、ほかの年度の行を入れておく
    const office = await readOfficeIn(target.inner, FOLDER)
    await target.inner.saveText(FOLDER, OFFICE_FILE, serializeOfficeFile({ ...office, years: [{ year: YEAR - 1, folder: `../${YEAR - 1}_${OFFICE_NAME}.keiricho` }, ...office.years] }), DEVICE_A)
    await writeLock(target.inner, FOLDER, DEVICE_B, clock.now())
    const a = await launch(target, DEVICE_A, clock)
    expect(await openAnswering(a.store, FOLDER, 'readOnly')).toEqual({ ok: true })
    target.clearWrites()

    expect(await a.store.saveCurrentPoint()).toEqual({ type: 'failed', message: '閲覧のみで開いた帳簿は変えられません' })
    expect(await a.store.removeYearFromList(YEAR - 1)).toBe('閲覧のみで開いた帳簿は変えられません')
    await saved(a.store)

    expect(target.writesIn(FOLDER)).toEqual([])
    expect(a.store.office.value?.years.some((row) => row.year === YEAR - 1)).toBe(true)
  })

  it('閲覧のみで開いた帳簿では、1分たっても印を書かない', async () => {
    const target = createYearsStorage()
    const clock = createClock()
    await createBook(target, clock)
    // ほかの端末の印は直に置く（ほかの端末の store を動かすと、その書き直しが年度のフォルダへの書き込みに入るため）
    await writeLock(target.inner, FOLDER, DEVICE_B, clock.now())
    const a = await launch(target, DEVICE_A, clock)
    expect(await openAnswering(a.store, FOLDER, 'readOnly')).toEqual({ ok: true })
    target.clearWrites()

    await clock.advance(2 * MINUTE)

    expect(target.writesIn(FOLDER)).toEqual([])
    expect(await readLock(target.storage, FOLDER, DEVICE_A)).toBeNull()
  })

  it('答えずに閉じると開かず、前の帳簿を開いたまま、その印も残す', async () => {
    const target = createYearsStorage()
    const clock = createClock()
    await createBook(target, clock)
    await createBook(target, clock, OTHER_OFFICE_NAME)
    const b = await launch(target, DEVICE_B, clock)
    await openDirectly(b.store, FOLDER)
    const a = await launch(target, DEVICE_A, clock)
    await openDirectly(a.store, OTHER_FOLDER)

    expect(await openAnswering(a.store, FOLDER, 'cancel')).toEqual({ ok: false, cancelled: true })

    expect(a.store.folder.value).toBe(OTHER_FOLDER)
    expect(await readLock(target.storage, OTHER_FOLDER, DEVICE_A)).not.toBeNull()
    expect(await readLock(target.storage, FOLDER, DEVICE_A)).toBeNull()
  })

  it('heartbeatAt がちょうど5分前の印では知らせる', async () => {
    const target = createYearsStorage()
    const clock = createClock()
    await createBook(target, clock)
    await writeLock(target.inner, FOLDER, DEVICE_B, new Date(START.getTime() - 5 * MINUTE))
    const a = await launch(target, DEVICE_A, clock)

    expect(await openAnswering(a.store, FOLDER, 'write')).toEqual({ ok: true })
  })

  it('heartbeatAt が5分1秒前の印は無視して、知らせずに書ける帳簿として開く', async () => {
    const target = createYearsStorage()
    const clock = createClock()
    await createBook(target, clock)
    await writeLock(target.inner, FOLDER, DEVICE_B, new Date(START.getTime() - 5 * MINUTE - 1000))
    const a = await launch(target, DEVICE_A, clock)

    await openDirectly(a.store, FOLDER)

    expect(a.store.canEditLedger.value).toBe(true)
    expect(await readLock(target.storage, FOLDER, DEVICE_A)).not.toBeNull()
  })

  it('自分の端末の ID の新しい印（強制終了で残ったもの）では知らせない', async () => {
    const target = createYearsStorage()
    const clock = createClock()
    await createBook(target, clock)
    await writeLock(target.inner, FOLDER, DEVICE_A, START)
    const a = await launch(target, DEVICE_A, clock)

    await openDirectly(a.store, FOLDER)

    expect(a.store.canEditLedger.value).toBe(true)
  })
})

describe('保存の直前の revision の照合', () => {
  it('その年の帳簿のファイル: ほかの端末が先に保存していると、上書きせず、食い違いと保存の失敗を出す', async () => {
    const { target, a, diskTextByB } = await conflictOnYear()

    expect(await target.storage.readText(FOLDER, YEAR_FILE)).toBe(diskTextByB)
    expect(a.store.hasSaveConflict.value).toBe(true)
    expect(a.store.saveError.value).not.toBeNull()
    expect(voucherIdsOf(a.store)).toContain(VOUCHER_A)
  })

  it('office.json: ほかの端末が先に保存していると、上書きせず、食い違いを出す', async () => {
    const { target, a, diskTextByB } = await conflictOnOffice()

    expect(await target.storage.readText(FOLDER, OFFICE_FILE)).toBe(diskTextByB)
    expect(a.store.hasSaveConflict.value).toBe(true)
  })

  it('食い違いが残っている間は、もう一方のファイルの変更も書かない', async () => {
    const { target, a } = await conflictOnYear()
    const officeText = await target.storage.readText(FOLDER, OFFICE_FILE)

    addDescription(a.store, DESCRIPTION_A, '架空の摘要A')
    await saved(a.store)

    expect(await target.storage.readText(FOLDER, OFFICE_FILE)).toBe(officeText)
  })

  it('年度の一覧の保存も照合し、ほかの端末が先に office.json を保存していれば上書きせず、食い違いの窓を出す', async () => {
    const { target, a, diskTextByB } = await conflictOnYearList()

    expect(await target.storage.readText(FOLDER, OFFICE_FILE)).toBe(diskTextByB)
    expect(a.store.hasSaveConflict.value).toBe(true)
    expect(a.store.isConflictNoticeShown.value).toBe(true)
    // 一覧の変更は、開いている帳簿に残す（読み直すか上書きするかで、写しかファイルに残る）
    expect(a.store.office.value?.years.some((row) => row.year === YEAR - 1)).toBe(false)
  })

  it('revision が同じなら、そのまま保存する', async () => {
    const { target, a } = await openOnBoth()

    addVoucher(a.store, VOUCHER_A)
    await saved(a.store)

    expect((await readYearIn(target.storage, FOLDER, YEAR_FILE)).vouchers.map((voucher) => voucher.id)).toContain(VOUCHER_A)
    expect(a.store.hasSaveConflict.value).toBe(false)
    expect(a.store.saveError.value).toBeNull()
  })
})

describe('食い違ったとき: 保存されている内容を読み直す', () => {
  it('自分の変更を <名前>.conflict-<端末の ID>-<日時>.json に残してから、ディスクの内容を開き直す', async () => {
    const { target, clock, a, diskTextByB } = await conflictOnYear()
    const copyName = conflictCopyName(YEAR_FILE, DEVICE_A, clock.now())

    expect(await a.store.resolveConflictByReload()).toBeNull()

    const copy = (await readJson(target.storage, FOLDER, copyName)) as unknown as YearFile
    expect(copy.vouchers.map((voucher) => voucher.id)).toContain(VOUCHER_A)
    expect(voucherIdsOf(a.store)).toContain(VOUCHER_B)
    expect(voucherIdsOf(a.store)).not.toContain(VOUCHER_A)
    expect(a.store.hasSaveConflict.value).toBe(false)
    expect(a.store.saveError.value).toBeNull()
    expect(await target.storage.readText(FOLDER, YEAR_FILE)).toBe(diskTextByB)
  })

  it('読み直したあとの変更は、ディスクの内容の続きとして保存できる', async () => {
    const { target, a } = await conflictOnYear()
    await a.store.resolveConflictByReload()

    addVoucher(a.store, 'v_aaaaaaaaaaa2')
    await saved(a.store)

    const disk = await readYearIn(target.storage, FOLDER, YEAR_FILE)
    expect(disk.vouchers.map((voucher) => voucher.id)).toEqual(expect.arrayContaining([VOUCHER_B, 'v_aaaaaaaaaaa2']))
    expect(a.store.hasSaveConflict.value).toBe(false)
  })

  it('office.json の自分の変更も、office.conflict-<端末の ID>-<日時>.json に残す', async () => {
    const { target, clock, a } = await conflictOnOffice()
    const copyName = conflictCopyName(OFFICE_FILE, DEVICE_A, clock.now())

    expect(await a.store.resolveConflictByReload()).toBeNull()

    const copy = (await readJson(target.storage, FOLDER, copyName)) as unknown as OfficeFile
    expect(descriptionIdsOf(copy)).toContain(DESCRIPTION_A)
    expect(descriptionIdsOf(a.store.office.value as OfficeFile)).toContain(DESCRIPTION_B)
    expect(descriptionIdsOf(a.store.office.value as OfficeFile)).not.toContain(DESCRIPTION_A)
  })

  it('一覧から外したあとに食い違ったときも、一覧の変更を office.conflict-<端末の ID>-<日時>.json に残し、ディスクの内容を開き直す', async () => {
    const { target, clock, a } = await conflictOnYearList()
    const copyName = conflictCopyName(OFFICE_FILE, DEVICE_A, clock.now())

    expect(await a.store.resolveConflictByReload()).toBeNull()

    const copy = (await readJson(target.storage, FOLDER, copyName)) as unknown as OfficeFile
    expect(copy.years.some((row) => row.year === YEAR - 1)).toBe(false)
    const opened = a.store.office.value as OfficeFile
    expect(descriptionIdsOf(opened)).toContain(DESCRIPTION_B)
    expect(opened.years.some((row) => row.year === YEAR - 1)).toBe(true)
    expect(a.store.hasSaveConflict.value).toBe(false)
  })

  it('同じ名前の写しが既にあるときは、その中身を変えず、読み直さずに理由を返す', async () => {
    const { target, clock, a } = await conflictOnYear()
    const copyName = conflictCopyName(YEAR_FILE, DEVICE_A, clock.now())
    await target.inner.saveText(FOLDER, copyName, '{"架空":"前からある写し"}\n', DEVICE_A)

    const failure = await a.store.resolveConflictByReload()

    expect(failure).not.toBeNull()
    expect(await target.storage.readText(FOLDER, copyName)).toBe('{"架空":"前からある写し"}\n')
    expect(voucherIdsOf(a.store)).toContain(VOUCHER_A)
    expect(a.store.hasSaveConflict.value).toBe(true)
  })
})

describe('食い違ったとき: 自分の内容で上書きする', () => {
  it('ディスクの内容を節目のバックアップ（conflict）に残し、両方で同じ番号を付けた自分の伝票に新しい番号を付けて保存する', async () => {
    const { target, a, diskTextByB } = await conflictOnYear()
    const diskByB = JSON.parse(diskTextByB) as YearFile
    expect(diskByB.vouchers.find((voucher) => voucher.id === VOUCHER_B)?.no).toBe(3)
    expect(a.store.year.value?.vouchers.find((voucher) => voucher.id === VOUCHER_A)?.no).toBe(3)

    expect(await a.store.resolveConflictByOverwrite()).toBeNull()
    await saved(a.store)

    const backups = await conflictBackupsIn(target.storage, FOLDER, YEAR_FILE)
    expect(backups).toHaveLength(1)
    expect(backups[0].backup).toMatchObject({ kind: 'auto', reason: 'conflict', keep: true })
    expect(backups[0].original).toEqual(diskByB)
    const disk = await readYearIn(target.storage, FOLDER, YEAR_FILE)
    expect(disk.vouchers.map((voucher) => [voucher.id, voucher.no])).toEqual([
      [BASE_VOUCHER_1, 1],
      [BASE_VOUCHER_2, 2],
      [VOUCHER_A, 4],
    ])
    expect(disk.lastVoucherNo).toBe(4)
    expect(disk.revision).toBe(diskByB.revision + 1)
    expect(disk.savedBy).toBe(DEVICE_A)
    expect(a.store.hasSaveConflict.value).toBe(false)
    expect(a.store.saveError.value).toBeNull()
  })

  it('履歴はディスクの履歴の続きに足し、上書きで消えたほかの端末の伝票を cause が conflict の削除として書く', async () => {
    const { target, a, diskTextByB } = await conflictOnYear()
    const diskByB = JSON.parse(diskTextByB) as YearFile

    await a.store.resolveConflictByOverwrite()
    await saved(a.store)

    const { history } = await readYearIn(target.storage, FOLDER, YEAR_FILE)
    expect(seqsOf(history)).toEqual(history.map((_, index) => index + 1))
    expect(history.slice(0, diskByB.history.length)).toEqual(diskByB.history)
    const added = history.slice(diskByB.history.length)
    expect(added.length).toBeGreaterThan(0)
    expect(added.every((entry) => entry.cause === 'conflict')).toBe(true)
    expect(added).toContainEqual(expect.objectContaining({ target: 'voucher', action: 'delete', id: VOUCHER_B, no: 3, cause: 'conflict' }))
  })

  it('ほかの端末が足してから消した伝票の番号（ディスクの履歴にだけある番号）と同じ番号の自分の伝票にも、新しい番号を付ける', async () => {
    const { target, a, b } = await openOnBoth()
    addVoucher(b.store, VOUCHER_B)
    await saved(b.store)
    removeVoucher(b.store, VOUCHER_B)
    await saved(b.store)
    const diskByB = await readYearIn(target.storage, FOLDER, YEAR_FILE)
    expect(diskByB.vouchers.map((voucher) => voucher.id)).not.toContain(VOUCHER_B)
    expect(diskByB.history).toContainEqual(expect.objectContaining({ action: 'delete', id: VOUCHER_B, no: 3 }))
    addVoucher(a.store, VOUCHER_A)
    await saved(a.store)
    expect(a.store.hasSaveConflict.value).toBe(true)

    await a.store.resolveConflictByOverwrite()
    await saved(a.store)

    const disk = await readYearIn(target.storage, FOLDER, YEAR_FILE)
    expect(disk.vouchers.find((voucher) => voucher.id === VOUCHER_A)?.no).toBe(4)
    expect(disk.lastVoucherNo).toBe(4)
  })

  it('ディスクにも同じ ID である伝票の番号と、重ならない番号の自分の伝票は変えず、ほかの端末の訂正を cause が conflict の訂正として書く', async () => {
    const { target, a, b } = await openOnBoth()
    editVoucherText(b.store, BASE_VOUCHER_1, '架空の訂正')
    await saved(b.store)
    addVoucher(a.store, VOUCHER_A)
    await saved(a.store)
    expect(a.store.hasSaveConflict.value).toBe(true)

    await a.store.resolveConflictByOverwrite()
    await saved(a.store)

    const disk = await readYearIn(target.storage, FOLDER, YEAR_FILE)
    expect(disk.vouchers.map((voucher) => [voucher.id, voucher.no])).toEqual([
      [BASE_VOUCHER_1, 1],
      [BASE_VOUCHER_2, 2],
      [VOUCHER_A, 3],
    ])
    expect(disk.lastVoucherNo).toBe(3)
    expect(disk.vouchers[0].lines[0].text).toBe('見本の売上')
    expect(disk.history.at(-1)).toMatchObject({ target: 'voucher', action: 'edit', id: BASE_VOUCHER_1, cause: 'conflict' })
  })

  it('office.json でも、ディスクの内容をバックアップに残してから、自分の内容で上書きする', async () => {
    const { target, a, diskTextByB } = await conflictOnOffice()

    expect(await a.store.resolveConflictByOverwrite()).toBeNull()
    await saved(a.store)

    const backups = await conflictBackupsIn(target.storage, FOLDER, OFFICE_FILE)
    expect(backups).toHaveLength(1)
    expect(backups[0].original).toEqual(JSON.parse(diskTextByB))
    const disk = await readOfficeIn(target.storage, FOLDER)
    expect(descriptionIdsOf(disk)).toContain(DESCRIPTION_A)
    expect(disk.revision).toBe((JSON.parse(diskTextByB) as OfficeFile).revision + 1)
  })

  it('一覧から外したあとに食い違ったときも、ディスクの内容をバックアップに残してから、一覧の変更を office.json に書く', async () => {
    const { target, a, diskTextByB } = await conflictOnYearList()

    expect(await a.store.resolveConflictByOverwrite()).toBeNull()
    await saved(a.store)

    const backups = await conflictBackupsIn(target.storage, FOLDER, OFFICE_FILE)
    expect(backups).toHaveLength(1)
    expect(backups[0].original).toEqual(JSON.parse(diskTextByB))
    expect(descriptionIdsOf(backups[0].original as unknown as OfficeFile)).toContain(DESCRIPTION_B)
    const disk = await readOfficeIn(target.storage, FOLDER)
    expect(disk.years.some((row) => row.year === YEAR - 1)).toBe(false)
    expect(a.store.hasSaveConflict.value).toBe(false)
  })

  it('ほかの端末が年度を確定して保存していたら、上書きせず、バックアップも書かずに理由を返す', async () => {
    const opened = await openOnBoth()
    const { target, a, b } = opened
    expect(await b.store.closeYear()).toEqual({ ok: true })
    await saved(b.store)
    const diskTextByB = await target.storage.readText(FOLDER, YEAR_FILE)
    addVoucher(a.store, VOUCHER_A)
    await saved(a.store)
    expect(a.store.hasSaveConflict.value).toBe(true)

    const failure = await a.store.resolveConflictByOverwrite()

    expect(failure).toBe('ほかのパソコンで帳簿が確定されたので、上書きできません')
    expect(await target.storage.readText(FOLDER, YEAR_FILE)).toBe(diskTextByB)
    expect(await conflictBackupsIn(target.storage, FOLDER, YEAR_FILE)).toEqual([])
    expect(voucherIdsOf(a.store)).toContain(VOUCHER_A)
    expect(a.store.hasSaveConflict.value).toBe(true)
  })

  it('上書きしたあとの変更は、食い違いを出さずに保存できる', async () => {
    const { target, a } = await conflictOnYear()
    await a.store.resolveConflictByOverwrite()
    await saved(a.store)

    addVoucher(a.store, 'v_aaaaaaaaaaa2')
    await saved(a.store)

    expect((await readYearIn(target.storage, FOLDER, YEAR_FILE)).vouchers.map((voucher) => voucher.id)).toContain('v_aaaaaaaaaaa2')
    expect(a.store.hasSaveConflict.value).toBe(false)
  })
})

describe('食い違ったまま、知らせずに変更を捨てない', () => {
  it('アプリの終了の要求は失敗し（終了を取りやめ）、ディスクも開いている内容も変えない', async () => {
    const { target, a, diskTextByB } = await conflictOnYear()

    await expect(a.requestTerminate()).rejects.toThrow()

    expect(await target.storage.readText(FOLDER, YEAR_FILE)).toBe(diskTextByB)
    expect(voucherIdsOf(a.store)).toContain(VOUCHER_A)
  })

  it('ウインドウを閉じる要求では、保存せずに閉じるかを確かめ、「やめる」で閉じない', async () => {
    const { a } = await conflictOnYear()
    a.store.onCloseRequested(() => {})

    const closing = a.requestClose()
    await until(() => a.store.closeQuestion.value !== null)
    a.store.closeQuestion.value?.answer(false)

    expect(await closing).toBe(false)
    expect(voucherIdsOf(a.store)).toContain(VOUCHER_A)
  })

  it('ほかの帳簿には切り替えず、開いている帳簿と変更を残す', async () => {
    const { target, clock, a } = await conflictOnYear()
    await createBook(target, clock, OTHER_OFFICE_NAME)

    const result = await a.store.openLedger(OTHER_FOLDER)

    expect(result.ok).toBe(false)
    expect(a.store.folder.value).toBe(FOLDER)
    expect(voucherIdsOf(a.store)).toContain(VOUCHER_A)
  })
})

describe('年度のフォルダの、決まった名前でない JSON', () => {
  it('クラウドの写し（2026 2.json）があると、開いたときにその名前を知らせる', async () => {
    const target = createYearsStorage()
    const clock = createClock()
    await createBook(target, clock)
    await target.inner.saveText(FOLDER, `${YEAR} 2.json`, await target.inner.readText(FOLDER, YEAR_FILE), DEVICE_B)
    const a = await launch(target, DEVICE_A, clock)

    await openDirectly(a.store, FOLDER)

    expect(a.store.strayJsonFiles.value).toEqual([`${YEAR} 2.json`])
  })

  it('修正版・食い違ったときの写し・一時ファイル・locks/ と backups/ の中は知らせず、大文字の拡張子の写しは知らせる', async () => {
    const target = createYearsStorage()
    const clock = createClock()
    await createBook(target, clock)
    const yearText = await target.inner.readText(FOLDER, YEAR_FILE)
    await target.inner.saveText(FOLDER, `${YEAR}-r1.json`, yearText, DEVICE_B)
    await target.inner.saveText(FOLDER, `${YEAR}.conflict-${DEVICE_B}-2026-12-12T093000.json`, yearText, DEVICE_B)
    await target.inner.saveText(FOLDER, `${YEAR}.json.tmp-${DEVICE_B}`, yearText, DEVICE_B)
    await target.inner.saveText(FOLDER, 'OFFICE 2.JSON', await target.inner.readText(FOLDER, OFFICE_FILE), DEVICE_B)
    await writeLock(target.inner, FOLDER, DEVICE_B, new Date(START.getTime() - 60 * MINUTE))
    await target.inner.saveText(FOLDER, `backups/${YEAR}/x.json`, '{}\n', DEVICE_B)
    const a = await launch(target, DEVICE_A, clock)

    await openDirectly(a.store, FOLDER)

    expect(a.store.strayJsonFiles.value).toEqual(['OFFICE 2.JSON'])
  })

  it('決まった名前のファイルだけなら、何も知らせない', async () => {
    const target = createYearsStorage()
    const clock = createClock()
    await createBook(target, clock)
    const a = await launch(target, DEVICE_A, clock)

    await openDirectly(a.store, FOLDER)

    expect(a.store.strayJsonFiles.value).toEqual([])
  })
})

describe('今ある帳簿がそのまま開けて、金額が変わらない', () => {
  it('見本の帳簿（ほかの端末の古い印が残っているもの）を開くと、伝票と開始残高がファイルのとおりで、帳簿のファイルを変えない', async () => {
    const target = createYearsStorage()
    const clock = createClock()
    const folder = await target.inner.createYearFolder('架空の見本')
    if (folder === null) throw new Error('年度のフォルダを作れなかった')
    const office = createSampleOffice()
    const year = createSampleYear()
    const yearText = serializeYearFile(year)
    if (!yearText.ok) throw new Error('見本のその年の帳簿のファイルを書き出せない')
    const officeText = serializeOfficeFile(office)
    const yearFile = yearFileOf(year.year)
    await target.inner.saveText(folder, OFFICE_FILE, officeText, DEVICE_B)
    await target.inner.saveText(folder, yearFile, yearText.value, DEVICE_B)
    await writeLock(target.inner, folder, DEVICE_B, new Date(START.getTime() - 60 * MINUTE))
    const a = await launch(target, DEVICE_A, clock)

    await openDirectly(a.store, folder)
    await saved(a.store)

    expect(a.store.year.value?.vouchers).toEqual(year.vouchers)
    expect(a.store.year.value?.accounts.map((account) => [account.id, account.opening])).toEqual(year.accounts.map((account) => [account.id, account.opening]))
    expect(await target.storage.readText(folder, OFFICE_FILE)).toBe(officeText)
    expect(await target.storage.readText(folder, yearFile)).toBe(yearText.value)
  })
})

// Issue 旧#62 のレビューで見つかった、変更が知らせなしに消える・開いている印がずれる動き
describe('食い違いを見落とさない', () => {
  it('2台が同じ revision から保存して番号が同じになっても、保存した日時と端末の違いで食い違いにし、上書きしない', async () => {
    const { target, a, b } = await openOnBoth()
    // クラウドの同期が届く前に2台が保存した形: A の保存のあとで、同じ番号の B のファイルに置き換わる
    const before = await readYearIn(target.inner, FOLDER, YEAR_FILE)
    addVoucher(b.store, VOUCHER_B)
    await saved(b.store)
    const byB = await target.inner.readText(FOLDER, YEAR_FILE)
    await writeYearIn(target.inner, FOLDER, YEAR_FILE, before)
    addVoucher(a.store, VOUCHER_A)
    await saved(a.store)
    expect(a.store.hasSaveConflict.value).toBe(false)
    expect(a.store.year.value?.revision).toBe((JSON.parse(byB) as YearFile).revision)
    await target.inner.saveText(FOLDER, YEAR_FILE, byB, DEVICE_B)

    addVoucher(a.store, 'v_aaaaaaaaaaa2')
    await saved(a.store)

    expect(a.store.hasSaveConflict.value).toBe(true)
    expect(await target.storage.readText(FOLDER, YEAR_FILE)).toBe(byB)
  })

  it('「この時点に戻す」が食い違いで失敗したあとに足した伝票は、保存の失敗として残り、閉じるときにも別の帳簿へ切り替えるときにも消えない', async () => {
    const { target, clock, a, b } = await openOnBoth()
    await createBook(target, clock, OTHER_OFFICE_NAME)
    addVoucher(a.store, 'v_aaaaaaaaaaa2')
    await saved(a.store)
    expect(await a.store.saveCurrentPoint()).toEqual({ type: 'saved' })
    const backup = (await a.store.listBackups('year')).find((item) => item.name.endsWith('-manual.json'))
    if (backup === undefined) throw new Error('自分で保存したバックアップが無い')
    // A が保存した内容を、B が開き直してから保存する
    expect(await b.store.openLedger(FOLDER)).toMatchObject({ ok: true })
    addVoucher(b.store, VOUCHER_B)
    await saved(b.store)

    expect(await a.store.restoreBackup('year', backup.name)).toMatchObject({ ok: false, isWriteFailure: true })
    a.store.dismissConflictNotice()
    addVoucher(a.store, VOUCHER_A)
    await saved(a.store)
    a.store.dismissConflictNotice()

    expect(a.store.saveError.value).not.toBeNull()
    expect(await a.store.openLedger(OTHER_FOLDER)).toMatchObject({ ok: false })
    a.store.onCloseRequested(() => {})
    const closing = a.requestClose()
    await until(() => a.store.closeQuestion.value !== null)
    a.store.closeQuestion.value?.answer(false)
    expect(await closing).toBe(false)
    expect(voucherIdsOf(a.store)).toContain(VOUCHER_A)
  })

  it('2つのファイルを書くときに、片方だけほかの端末が先に保存していたら、どちらも書かない', async () => {
    const { target, a, b } = await openOnBoth()
    addDescription(b.store, DESCRIPTION_B, '架空の摘要B')
    await saved(b.store)
    const before = { office: await target.storage.readText(FOLDER, OFFICE_FILE), year: await target.storage.readText(FOLDER, YEAR_FILE) }

    addVoucher(a.store, VOUCHER_A)
    addDescription(a.store, DESCRIPTION_A, '架空の摘要A')
    await saved(a.store)

    expect(a.store.hasSaveConflict.value).toBe(true)
    expect(await target.storage.readText(FOLDER, OFFICE_FILE)).toBe(before.office)
    expect(await target.storage.readText(FOLDER, YEAR_FILE)).toBe(before.year)
  })

  it('ほかの端末が保存した内容が画面に無いときは、修正版を作らずに理由を返す', async () => {
    const { target, a, b } = await openOnBoth()
    expect(await a.store.closeYear()).toEqual({ ok: true })
    await saved(a.store)
    const closed = await readYearIn(target.inner, FOLDER, YEAR_FILE)
    await writeYearIn(target.inner, FOLDER, YEAR_FILE, { ...closed, revision: closed.revision + 1, savedBy: b.store.settings.value?.deviceId ?? '' })

    expect(await a.store.createRevision()).toEqual({
      ok: false,
      cancelled: false,
      message: 'ほかのパソコンで保存された内容と違うので、修正版を作っていません。帳簿を開き直してから、もう一度作ってください。',
    })
    expect((await target.storage.listDir(FOLDER)).map((entry) => entry.name)).not.toContain(`${YEAR}-r1.json`)
  })

  it.each([
    ['空になっている', '', '保存されているファイルの中身を確かめられないので、保存していません'],
    ['無くなっている', null, '保存されているファイルが見つからないので、保存していません'],
  ])('保存されているファイルが%sときは、書かずに、分かる理由を出す', async (_, text, message) => {
    const { target, a } = await openOnBoth()
    if (text === null) await target.inner.removeFile(FOLDER, YEAR_FILE)
    else await target.inner.saveText(FOLDER, YEAR_FILE, text, DEVICE_B)
    vi.spyOn(console, 'error').mockImplementation(() => {})

    addVoucher(a.store, VOUCHER_A)
    await saved(a.store)

    expect(a.store.saveError.value?.message).toBe(message)
    expect(voucherIdsOf(a.store)).toContain(VOUCHER_A)
  })
})

describe('食い違ったときの選び方の失敗とカード', () => {
  it('読み直しで開き直せないときは、理由を付けて窓をまた出し、変更も残す', async () => {
    const { target, a } = await conflictOnYear()
    await target.inner.saveText(FOLDER, yearFileOf(YEAR + 4), await target.inner.readText(FOLDER, YEAR_FILE), DEVICE_B)

    const failure = await a.store.resolveConflictByReload()

    expect(failure).toContain('その年の帳簿のファイルが2つ以上あります')
    expect(a.store.isConflictNoticeShown.value).toBe(true)
    expect(a.store.reloadFailure.value).toBe(failure)
    expect(voucherIdsOf(a.store)).toContain(VOUCHER_A)
    expect(a.store.saveError.value).not.toBeNull()
  })

  it('修正版の内容を確かめられない間は設定を上書きせず、食い違いを残す', async () => {
    const { target, a, diskTextByB } = await conflictOnOffice()
    const revision = '2026-r1.json'
    await target.inner.saveText(FOLDER, revision, '{}', DEVICE_B)
    const before = a.store.office.value

    expect.soft(await a.store.resolveConflictByOverwrite()).toEqual(expect.stringMatching(/確認|読|確かめ/))
    await saved(a.store)
    expect(a.store.hasSaveConflict.value).toBe(true)
    expect(a.store.office.value).toEqual(before)
    expect(await target.inner.readText(FOLDER, OFFICE_FILE)).toBe(diskTextByB)

    await target.inner.removeFile(FOLDER, revision)
    expect(await a.store.resolveConflictByOverwrite()).toBeNull()
    expect(a.store.hasSaveConflict.value).toBe(false)
    expect(descriptionIdsOf(await readOfficeIn(target.inner, FOLDER))).toContain(DESCRIPTION_A)
  })

  it.each(['元の年度', '修正版'])('設定を上書きしても、ほかの端末が足して%sにだけ利用を保存したカードは消さない', async (targetYear) => {
    const target = createYearsStorage()
    const clock = createClock()
    const folder = await target.inner.createYearFolder('架空の見本')
    if (folder === null) throw new Error('年度のフォルダを作れなかった')
    const office = createSampleOffice()
    const year = createSampleYear()
    const yearFile = yearFileOf(year.year)
    // 修正版のケースでは、A は口座の種類を切り替える前の設定を持っている。
    const cards = targetYear === '元の年度' ? [] : office.cards.filter((card) => card.closingDay === null).map((card) => ({ ...card, id: BOOK_CARD_ID, name: 'Aカード' }))
    await target.inner.saveText(folder, OFFICE_FILE, serializeOfficeFile({ ...office, cards }), DEVICE_B)
    await writeYearIn(target.inner, folder, yearFile, { ...year, cardUses: [], vouchers: year.vouchers.filter((voucher) => voucher.kind !== 'cardUse' && voucher.kind !== 'cardPayment') })
    const a = await launch(target, DEVICE_A, clock)
    await openDirectly(a.store, folder)
    // ほかの端末が、カードと利用を足して保存した
    await target.inner.saveText(folder, OFFICE_FILE, serializeOfficeFile({ ...office, revision: office.revision + 1, savedBy: DEVICE_B }), DEVICE_B)
    if (targetYear === '元の年度') {
      await writeYearIn(target.inner, folder, yearFile, { ...year, revision: year.revision + 1, savedBy: DEVICE_B })
    } else {
      await writeYearIn(target.inner, folder, `${year.year}-r1.json`, { ...year, revisionOf: yearFile, savedBy: DEVICE_B })
    }
    addDescription(a.store, DESCRIPTION_A, '架空の摘要A')
    await saved(a.store)
    expect(a.store.hasSaveConflict.value).toBe(true)

    await a.store.resolveConflictByOverwrite()
    await saved(a.store)

    const disk = await readOfficeIn(target.storage, folder)
    const usedCardIds = [...new Set(year.cardUses.map((use) => use.cardId))]
    expect(usedCardIds.length).toBeGreaterThan(0)
    expect.soft(disk.cards.map((card) => card.id)).toEqual(expect.arrayContaining(usedCardIds))
    expect(disk.cards.find((card) => card.id === BOOK_CARD_ID)?.payFrom.type).toBe('book')
    expect(descriptionIdsOf(disk)).toContain(DESCRIPTION_A)
  })

  it.each([
    ['すぐ書けた', false],
    ['1回書けなかった', true],
  ])('設定の上書きを%sあと、残した、修正版だけが使うカードを、開き直さずに変えて保存できる', async (_, isFailedOnce) => {
    const { target, a } = await conflictOnOffice()
    const office = await readOfficeIn(target.inner, FOLDER)
    const year = await readYearIn(target.inner, FOLDER, YEAR_FILE)
    const sample = createSampleOffice().cards.find(isBookCard)
    const unpaid = office.accounts.find((account) => account.role === 'unpaid')
    const payFrom = year.accounts.find((account) => account.subAccounts.length === 0 && account.total === 'cash')
    if (sample === undefined || unpaid === undefined || payFrom === undefined) throw new Error('見本の科目かカードがない')
    // ほかの端末が、修正版にだけカードと未払金の補助科目を足して、引き落としを入れた
    const sub = { id: 's_4k7m2n9q5r1t', name: 'Zカード', kana: '', visible: true }
    const card = { ...sample, id: 'c_4k7m2n9q5r1t', name: sub.name, unpaidSubAccountId: sub.id, payFrom: { type: 'book' as const, accountId: payFrom.id, subAccountId: null } }
    const use = { ...createSampleYear().cardUses[0], id: 'u_4k7m2n9q5r1t', cardId: card.id, date: `${YEAR}-02-10`, payDate: `${YEAR}-03-27`, accountId: payFrom.id, subAccountId: null, draft: true as const, businessPercent: null }
    await target.inner.saveText(FOLDER, OFFICE_FILE, serializeOfficeFile({ ...office, revision: office.revision + 1, cards: [...office.cards, card], accounts: office.accounts.map((item) => (item.id === unpaid.id ? { ...item, subAccounts: [...item.subAccounts, sub] } : item)) }), DEVICE_B)
    await writeYearIn(target.inner, FOLDER, `${YEAR}-r1.json`, {
      ...year,
      revisionOf: YEAR_FILE,
      cardUses: [...year.cardUses, use],
      accounts: year.accounts.map((item) => (item.id === unpaid.id ? { ...item, subAccounts: [...item.subAccounts, { ...sub, opening: 0 }] } : item)),
    })
    const yearText = await target.inner.readText(FOLDER, YEAR_FILE)

    const saveText = a.storage.saveText.bind(a.storage)
    let isFailing = isFailedOnce
    vi.spyOn(a.storage, 'saveText').mockImplementation(async (folder, path, text, deviceId) => {
      if (path === OFFICE_FILE && isFailing) throw new Error('書けない')
      await saveText(folder, path, text, deviceId)
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    a.store.onCloseRequested(() => {})
    // 閉じる要求を出して、消える変更として出す名前を読み、閉じるのをやめる
    const titlesOnClose = async (): Promise<string[]> => {
      const closing = a.requestClose()
      await until(() => a.store.closeQuestion.value !== null)
      const titles = a.store.closeQuestion.value?.changes.map((change) => change.title) ?? []
      a.store.closeQuestion.value?.answer(false)
      expect(await closing).toBe(false)
      return titles
    }
    if (isFailedOnce) {
      expect(await a.store.resolveConflictByOverwrite()).not.toBeNull()
      expect(a.store.saveError.value).not.toBeNull()
      // 書けないままでも、残したカードを調べられる
      expect(a.store.checkCardChange({ type: 'update', id: card.id, values: { name: '確認だけ', payFrom: card.payFrom, closingDay: 31, payMonthOffset: 1, payDay: 27, holidayRule: 'next' } })).toBeNull()
      // 消える変更は、足した摘要Aと、上書きで消す摘要Bだけ（アプリが合わせた補助科目は出さない）
      expect(await titlesOnClose()).toEqual(['架空の摘要A', '架空の摘要B'])
      isFailing = false
      expect(await a.store.saveCurrentPoint()).toEqual({ type: 'saved' })
    } else {
      expect(await a.store.resolveConflictByOverwrite()).toBeNull()
    }
    await saved(a.store)
    expect(a.store.saveError.value).toBeNull()
    // 開いているその年の帳簿のファイルは、次の変更まで書かない
    expect(await target.inner.readText(FOLDER, YEAR_FILE)).toBe(yearText)

    // 上書きで書けた変更は、次に書けなかったときの、消える変更に出さない
    isFailing = true
    addDescription(a.store, 'm_ccccccccccc1', '架空の摘要C')
    await saved(a.store)
    expect(await titlesOnClose()).toEqual(['架空の摘要C'])
    isFailing = false

    const values = { name: '変更後のカード', payFrom: card.payFrom, closingDay: 31, payMonthOffset: 1, payDay: 27, holidayRule: 'next' } as const
    expect(a.store.changeCards({ type: 'update', id: card.id, values }).ok).toBe(true)
    await saved(a.store)
    expect(a.store.saveError.value).toBeNull()
    expect((await readOfficeIn(target.inner, FOLDER)).cards.find((item) => item.id === card.id)?.name).toBe('変更後のカード')
    expect((await readYearIn(target.inner, FOLDER, YEAR_FILE)).accounts.flatMap((item) => item.subAccounts).find((item) => item.id === sub.id)?.name).toBe('変更後のカード')
  })
})

describe('開いている印が、いま開いている帳簿とずれない', () => {
  it('はじめの画面に戻ってバックアップが終わる前に別の帳簿を開いても、その帳簿の印は消えない', async () => {
    const target = createYearsStorage()
    const clock = createClock()
    await createBook(target, clock)
    await createBook(target, clock, OTHER_OFFICE_NAME)
    const a = await launch(target, DEVICE_A, clock)
    await openDirectly(a.store, FOLDER)
    addVoucher(a.store, VOUCHER_A)
    await saved(a.store)
    let resume: () => void = () => {}
    const paused = new Promise<void>((resolve) => {
      resume = resolve
    })
    target.hooks.beforeListDir = async (folder, path) => {
      if (folder === FOLDER && path.startsWith('backups')) await paused
    }

    const leaving = a.store.backUpOpenLedger()
    const opening = startOpen(a.store, OTHER_FOLDER)
    await until(async () => (await readLock(target.storage, OTHER_FOLDER, DEVICE_A)) !== null)
    resume()
    await leaving
    expect(await opening.result).toEqual({ ok: true })

    expect(await readLock(target.storage, OTHER_FOLDER, DEVICE_A)).not.toBeNull()
    expect(await readLock(target.storage, FOLDER, DEVICE_A)).toBeNull()
  })

  it('別の帳簿を開けずにはじめの画面に移ったら、前の帳簿の印を消す', async () => {
    const target = createYearsStorage()
    const clock = createClock()
    await createBook(target, clock)
    await createBook(target, clock, OTHER_OFFICE_NAME)
    await target.inner.saveText(OTHER_FOLDER, YEAR_FILE, '', DEVICE_B)
    const a = await launch(target, DEVICE_A, clock)
    const session = createAppSession({ store: a.store, now: clock.now })
    await session.openBook(FOLDER)

    await session.openBook(OTHER_FOLDER)

    expect(session.view.value).toBe('start')
    await until(async () => (await readLock(target.storage, FOLDER, DEVICE_A)) === null)
  })

  it('アプリの設定を書けなくても、開いた帳簿の印を書く', async () => {
    const target = createYearsStorage()
    const clock = createClock()
    await createBook(target, clock)
    const a = await launch(target, DEVICE_A, clock)
    a.storage.writeSettings = async () => {
      throw new Error('設定を書けない')
    }
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await a.store.openLedger(FOLDER).catch(() => undefined)

    expect(a.store.folder.value).toBe(FOLDER)
    expect(await readLock(target.storage, FOLDER, DEVICE_A)).not.toBeNull()
  })

  it('知らせに答える前に、別の帳簿を開く要求が来たら、前の要求はやめたことにして終える', async () => {
    const target = createYearsStorage()
    const clock = createClock()
    await createBook(target, clock)
    await createBook(target, clock, OTHER_OFFICE_NAME)
    await writeLock(target.inner, FOLDER, DEVICE_B, START)
    await writeLock(target.inner, OTHER_FOLDER, DEVICE_B, START)
    const a = await launch(target, DEVICE_A, clock)
    const first = startOpen(a.store, FOLDER)
    await until(() => a.store.lockQuestion.value !== null)
    const question = a.store.lockQuestion.value

    const second = startOpen(a.store, OTHER_FOLDER)
    await until(() => a.store.lockQuestion.value !== question && a.store.lockQuestion.value !== null)

    expect(await first.result).toMatchObject({ ok: false, cancelled: true })
    a.store.lockQuestion.value?.answer('cancel')
    expect(await second.result).toMatchObject({ ok: false, cancelled: true })
  })
})
