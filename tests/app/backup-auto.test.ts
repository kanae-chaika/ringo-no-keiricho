import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAppSession } from '../../src/stores/appSession'
import { formatDateTime } from '../../src/stores/dateTime'
import type { LedgerStorage } from '../../src/storage/types'
import type { LedgerStore } from '../../src/stores/ledger'
import { backupDirOf, clearBackups, createBackupStorage, fileNamesIn, fileTextsIn, readBackup, readJson, seedBackup, seedText, stampOf } from './backups'
import { setupStore } from './support'
import { OFFICE_FILE, createFilledBook, openWith, saveCashIncome, setupWorkStore, textsOf, yearFileOf } from './yearsPage'

// Issue 旧#54 バックアップのうち、アプリが自分で取る分（保存形式.md 6章、order の「人の回答」1・2・5・6）。
// 既にあるバックアップを別の内容で上書きしないこと、自動の分を取る機会、自動の削除が残す分を消さないことを、
// store の入口（確定・解除・帳簿を開く・終了の要求・閉じる要求・最初の画面に戻る）と、保存先のファイルで確かめる。

const YEAR = 2026
const YEAR_FILE = yearFileOf(YEAR)
const YEAR_DIR = backupDirOf(YEAR_FILE)
const OFFICE_DIR = backupDirOf(OFFICE_FILE)

// この端末の暦での日時（保存形式の文字列）
function at(year: number, month: number, day: number, hour = 10): string {
  return formatDateTime(new Date(year, month - 1, day, hour, 0, 0))
}

const TODAY = new Date(YEAR, 11, 12, 9, 30, 0)
const YESTERDAY = new Date(YEAR, 11, 11, 18, 0, 0)

afterEach(() => {
  vi.restoreAllMocks()
})

// 架空の帳簿（2026年）を createdAt の時刻で作った保存先。書き込みの記録は空にしてある
async function setupBook(createdAt: Date = TODAY) {
  const target = createBackupStorage()
  const work = await setupWorkStore(target.inner, () => createdAt)
  const folder = await createFilledBook(work, { year: YEAR })
  await clearBackups(target.inner, folder)
  target.clearWrites()
  return { ...target, folder }
}

// アプリを起動したときの store（時計は now のまま進まない）
async function launch(target: { storage: LedgerStorage }, now: Date | (() => Date) = TODAY): Promise<LedgerStore> {
  const { store } = await setupStore({ storage: target.storage, now: typeof now === 'function' ? now : () => now })
  return store
}

// 帳簿を作ったのと同じ時刻のまま、帳簿を開いたところ。stamp は、その年の帳簿のファイルの savedAt から作る名前の初めの部分。
// 開いたときに取られた自動の分は消してある（閉じる・確定などの機会を1つずつ見るため。開いたときの分は「開いたとき」のテストで確かめる）
async function setupOpened() {
  const target = await setupBook()
  const store = await launch(target)
  await openWith(store, target.folder)
  await clearBackups(target.inner, target.folder)
  const stamp = stampOf((await readJson(target.storage, target.folder, YEAR_FILE)).savedAt as string)
  target.clearWrites()
  return { ...target, store, stamp }
}

function sorted(names: readonly string[]): string[] {
  return [...names].sort()
}

// 摘要を1つ足す（office.json だけが変わる）
function addDescription(store: LedgerStore): void {
  store.applyChange('office', (file) => ({ ...file, descriptions: [...file.descriptions, { id: 't_aaaaaaaaaaa1', text: '架空の摘要', kana: 'KAKUUNOTEKIYOU' }] }))
}

describe('既にあるバックアップを、別の内容で上書きしない', () => {
  it('同じ1秒に確定と解除が続いても、確定の直前の分が残り、解除の直前の分は番号を付けた名前でできる', async () => {
    const { storage, folder, store, stamp } = await setupOpened()

    expect(await store.closeYear()).toEqual({ ok: true })
    await store.flushSaves()
    const closeBackupText = await storage.readText(folder, `${YEAR_DIR}/${stamp}-auto.json`)
    expect(await store.reopenYear()).toEqual({ ok: true })
    await store.flushSaves()

    expect(sorted(await fileNamesIn(storage, folder, YEAR_DIR))).toEqual(sorted([`${stamp}-auto.json`, `${stamp}-auto-2.json`]))
    expect(await storage.readText(folder, `${YEAR_DIR}/${stamp}-auto.json`)).toBe(closeBackupText)
    const beforeClose = await readBackup(storage, folder, `${YEAR_DIR}/${stamp}-auto.json`)
    const beforeReopen = await readBackup(storage, folder, `${YEAR_DIR}/${stamp}-auto-2.json`)
    expect(beforeClose.backup).toMatchObject({ kind: 'auto', reason: 'close', keep: true })
    expect(beforeClose.original.status).toBe('open')
    expect(beforeReopen.backup).toMatchObject({ kind: 'auto', reason: 'reopen', keep: true })
    expect(beforeReopen.original.status).toBe('closed')
    expect(beforeReopen.original.revision).toBe((beforeClose.original.revision as number) + 1)
  })

  it('元の内容が同じでも keep が違えば、同じものとして扱わず、節目の分を番号を付けた名前で書く', async () => {
    const { storage, folder, store, stamp, requestTerminate } = await setupOpened()
    await requestTerminate()
    const dailyText = await storage.readText(folder, `${YEAR_DIR}/${stamp}-auto.json`)

    expect(await store.closeYear()).toEqual({ ok: true })

    expect(await storage.readText(folder, `${YEAR_DIR}/${stamp}-auto.json`)).toBe(dailyText)
    const daily = await readBackup(storage, folder, `${YEAR_DIR}/${stamp}-auto.json`)
    const beforeClose = await readBackup(storage, folder, `${YEAR_DIR}/${stamp}-auto-2.json`)
    expect(daily.backup).toMatchObject({ kind: 'auto', reason: null, keep: false })
    expect(beforeClose.backup).toMatchObject({ kind: 'auto', reason: 'close', keep: true })
    expect(beforeClose.original).toEqual(daily.original)
  })

  it('同じ1秒に「その日の自動 → 確定の直前 → 解除の直前」が続いても、3つとも残る', async () => {
    const { storage, folder, store, stamp, requestTerminate } = await setupOpened()

    await requestTerminate()
    expect(await store.closeYear()).toEqual({ ok: true })
    await store.flushSaves()
    expect(await store.reopenYear()).toEqual({ ok: true })
    await store.flushSaves()

    expect(sorted(await fileNamesIn(storage, folder, YEAR_DIR))).toEqual(sorted([`${stamp}-auto.json`, `${stamp}-auto-2.json`, `${stamp}-auto-3.json`]))
    const reasons: { reason: string | null; keep: boolean }[] = []
    for (const name of [`${stamp}-auto.json`, `${stamp}-auto-2.json`, `${stamp}-auto-3.json`]) {
      const { backup } = await readBackup(storage, folder, `${YEAR_DIR}/${name}`)
      reasons.push({ reason: backup.reason, keep: backup.keep })
    }
    expect(reasons).toEqual([
      { reason: null, keep: false },
      { reason: 'close', keep: true },
      { reason: 'reopen', keep: true },
    ])
  })

  it('同じ日の自動の分を置き換えても、同じ1秒に取った節目の分は消えない', async () => {
    const { storage, folder, store, stamp, requestTerminate } = await setupOpened()
    await requestTerminate()
    expect(await store.closeYear()).toEqual({ ok: true })
    await store.flushSaves()
    expect(await store.reopenYear()).toEqual({ ok: true })
    await store.flushSaves()
    const before = await fileTextsIn(storage, folder, YEAR_DIR)

    await requestTerminate()

    const after = await fileTextsIn(storage, folder, YEAR_DIR)
    expect(sorted(Object.keys(after))).toEqual(sorted([`${stamp}-auto-2.json`, `${stamp}-auto-3.json`, `${stamp}-auto-4.json`]))
    expect(after[`${stamp}-auto-2.json`]).toBe(before[`${stamp}-auto-2.json`])
    expect(after[`${stamp}-auto-3.json`]).toBe(before[`${stamp}-auto-3.json`])
    const latest = await readBackup(storage, folder, `${YEAR_DIR}/${stamp}-auto-4.json`)
    expect(latest.backup).toMatchObject({ kind: 'auto', reason: null, keep: false })
    expect(latest.original).toEqual(await readJson(storage, folder, YEAR_FILE))
  })

  it('年度が同秒の前の版に戻っても、新しい版の自動バックアップを残す', async () => {
    const { storage, inner, folder, stamp, requestTerminate } = await setupOpened()
    const year = await readJson(storage, folder, YEAR_FILE)
    const name = `${stamp}-auto.json`
    await seedBackup(inner, folder, YEAR_FILE, {
      name, savedAt: year.savedAt as string, edit: (original) => ({ ...original, revision: Number(year.revision) + 1 }),
    })
    const before = await fileTextsIn(storage, folder, YEAR_DIR)

    await requestTerminate()

    expect((await fileTextsIn(storage, folder, YEAR_DIR))[name]).toBe(before[name])
    expect((await readBackup(storage, folder, `${YEAR_DIR}/${stamp}-auto-2.json`)).original).toEqual(year)
  })

  it('番号は空いているいちばん小さいものを使い、中身が同じなら2回めは何も書かない', async () => {
    const { storage, inner, folder, stamp, requestTerminate, writesIn, clearWrites } = await setupOpened()
    const savedAt = (await readJson(storage, folder, YEAR_FILE)).savedAt as string
    await seedBackup(inner, folder, YEAR_FILE, { name: `${stamp}-auto.json`, savedAt, reason: 'close', keep: true, edit: (original) => ({ ...original, revision: 9001 }) })
    await seedBackup(inner, folder, YEAR_FILE, { name: `${stamp}-auto-3.json`, savedAt, reason: 'close', keep: true, edit: (original) => ({ ...original, revision: 9002 }) })
    const before = await fileTextsIn(storage, folder, YEAR_DIR)

    await requestTerminate()

    const after = await fileTextsIn(storage, folder, YEAR_DIR)
    expect(sorted(Object.keys(after))).toEqual(sorted([`${stamp}-auto.json`, `${stamp}-auto-2.json`, `${stamp}-auto-3.json`]))
    expect(after[`${stamp}-auto.json`]).toBe(before[`${stamp}-auto.json`])
    expect(after[`${stamp}-auto-3.json`]).toBe(before[`${stamp}-auto-3.json`])
    const taken = await readBackup(storage, folder, `${YEAR_DIR}/${stamp}-auto-2.json`)
    expect(taken.backup).toMatchObject({ kind: 'auto', reason: null, keep: false })
    expect(taken.original).toEqual(await readJson(storage, folder, YEAR_FILE))

    clearWrites()
    await requestTerminate()

    expect(writesIn(folder)).toEqual([])
    expect(await fileTextsIn(storage, folder, YEAR_DIR)).toEqual(after)
  })

  it('名前の形が違うファイルと、桁の多い番号のファイルがあっても、2の番号で書き、どのファイルも変えない', async () => {
    const { storage, inner, folder, stamp, requestTerminate } = await setupOpened()
    const savedAt = (await readJson(storage, folder, YEAR_FILE)).savedAt as string
    const milestone = { savedAt, reason: 'close', keep: true }
    await seedBackup(inner, folder, YEAR_FILE, { ...milestone, name: `${stamp}-auto.json`, edit: (original) => ({ ...original, revision: 9001 }) })
    await seedBackup(inner, folder, YEAR_FILE, { ...milestone, name: `${stamp}-auto-99999999999999999999.json`, edit: (original) => ({ ...original, revision: 9002 }) })
    const oddNames = [`${stamp}-auto 2.json`, `${stamp}-auto-1.json`, `${stamp}-auto-02.json`, `${stamp}-auto.json.tmp-d_x`]
    // 名前の形が違うファイルの中身は、自動の分（keep が偽）の形にしておく（中身だけを見て消さないことを確かめるため）
    for (const [index, name] of oddNames.entries()) {
      await seedBackup(inner, folder, YEAR_FILE, { name, savedAt, edit: (original) => ({ ...original, revision: 9100 + index }) })
    }
    const before = await fileTextsIn(storage, folder, YEAR_DIR)

    await requestTerminate()

    const after = await fileTextsIn(storage, folder, YEAR_DIR)
    expect(sorted(Object.keys(after))).toEqual(sorted([...Object.keys(before), `${stamp}-auto-2.json`]))
    for (const name of Object.keys(before)) expect(after[name], name).toBe(before[name])
    const taken = await readBackup(storage, folder, `${YEAR_DIR}/${stamp}-auto-2.json`)
    expect(taken.backup).toMatchObject({ kind: 'auto', reason: null, keep: false })
  })
})

describe('自動の分を取る', () => {
  it('アプリの終了の要求で、その年の帳簿のファイルのいまの内容を、kind が auto・keep が偽で写す', async () => {
    const { storage, folder, stamp, requestTerminate } = await setupOpened()
    const yearTexts = await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE])

    await requestTerminate()

    const taken = await readBackup(storage, folder, `${YEAR_DIR}/${stamp}-auto.json`)
    expect(taken.backup).toEqual({ kind: 'auto', reason: null, memo: null, keep: false, takenAt: formatDateTime(TODAY), voucherCount: 2 })
    expect(taken.original).toEqual(JSON.parse(yearTexts[YEAR_FILE]))
    expect(await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE])).toEqual(yearTexts)
  })

  it('内容が変わっていなければ、もう一度終了の要求が来ても、何も書かず、何も消さない', async () => {
    const { storage, folder, requestTerminate, writesIn, clearWrites } = await setupOpened()
    await requestTerminate()
    const yearBackups = await fileTextsIn(storage, folder, YEAR_DIR)
    const officeBackups = await fileTextsIn(storage, folder, OFFICE_DIR)
    clearWrites()

    await requestTerminate()

    expect(writesIn(folder)).toEqual([])
    expect(await fileTextsIn(storage, folder, YEAR_DIR)).toEqual(yearBackups)
    expect(await fileTextsIn(storage, folder, OFFICE_DIR)).toEqual(officeBackups)
  })

  it('office.json だけが変わったときは、office.json の分だけを取り、その年の帳簿のファイルの分は取らない', async () => {
    let now = TODAY
    const target = await setupBook()
    const store = await launch(target, () => now)
    await openWith(store, target.folder)
    await target.requestTerminate()
    const yearBackups = await fileTextsIn(target.storage, target.folder, YEAR_DIR)
    now = new Date(YEAR, 11, 12, 11, 0, 0)
    addDescription(store)
    await store.flushSaves()
    target.clearWrites()

    await target.requestTerminate()

    expect(target.writesIn(target.folder).filter((write) => write.includes(`${YEAR_DIR}/`))).toEqual([])
    expect(await fileTextsIn(target.storage, target.folder, YEAR_DIR)).toEqual(yearBackups)
    const office = await readJson(target.storage, target.folder, OFFICE_FILE)
    const taken = await readBackup(target.storage, target.folder, `${OFFICE_DIR}/${stampOf(office.savedAt as string)}-auto.json`)
    expect(taken.backup).toMatchObject({ kind: 'auto', reason: null, keep: false, voucherCount: null })
    expect(taken.original).toEqual(office)
  })

  it('ウインドウを閉じる要求でも写し、閉じてよいと答える', async () => {
    const { storage, folder, store, stamp, requestClose } = await setupOpened()
    store.onCloseRequested(() => {})

    expect(await requestClose()).toBe(true)

    const taken = await readBackup(storage, folder, `${YEAR_DIR}/${stamp}-auto.json`)
    expect(taken.backup).toMatchObject({ kind: 'auto', reason: null, keep: false })
  })

  it('ほかの帳簿に切り替えると、前の帳簿の分を、前の帳簿の年度のフォルダに写す', async () => {
    const target = createBackupStorage()
    const work = await setupWorkStore(target.inner, () => TODAY)
    const folder = await createFilledBook(work, { year: YEAR })
    const otherFolder = await createFilledBook(work, { year: YEAR, officeName: '架空の第二事業所' })
    const store = await launch(target)
    await openWith(store, folder)
    // 開いたときの分とは違う内容にしてから切り替える
    saveCashIncome(store, 700, '架空の追加の売上')
    await store.flushSaves()
    const yearText = await target.storage.readText(folder, YEAR_FILE)
    target.clearWrites()

    await openWith(store, otherFolder)

    await vi.waitFor(() => expect(target.writesIn(folder).filter((write) => write.startsWith(`save:${YEAR_DIR}/`))).toHaveLength(1))
    const name = target.writesIn(folder).filter((write) => write.startsWith(`save:${YEAR_DIR}/`))[0].slice(`save:${YEAR_DIR}/`.length)
    const taken = await readBackup(target.storage, folder, `${YEAR_DIR}/${name}`)
    expect(taken.backup).toMatchObject({ kind: 'auto', reason: null, keep: false })
    expect(taken.original).toEqual(JSON.parse(yearText))
    expect(await target.storage.readText(folder, YEAR_FILE)).toBe(yearText)
  })

  it('修正版を作って開くと、確定済みの元のその年の帳簿のファイルの分を写す', async () => {
    const { storage, folder, store } = await setupOpened()
    expect(await store.closeYear()).toEqual({ ok: true })
    await store.flushSaves()
    const closedText = await storage.readText(folder, YEAR_FILE)
    const created = await store.createRevision()
    if (!created.ok) throw new Error('修正版を作れなかった')

    expect((await store.openLedger(folder, created.fileName)).ok).toBe(true)

    await vi.waitFor(async () => {
      const backups: Awaited<ReturnType<typeof readBackup>>[] = []
      for (const name of await fileNamesIn(storage, folder, YEAR_DIR)) backups.push(await readBackup(storage, folder, `${YEAR_DIR}/${name}`))
      const daily = backups.filter(({ backup }) => backup.reason === null)
      expect(daily).toHaveLength(1)
      expect(daily[0].backup).toMatchObject({ kind: 'auto', keep: false })
      expect(daily[0].original).toEqual(JSON.parse(closedText))
    })
    expect(await storage.readText(folder, YEAR_FILE)).toBe(closedText)
  })

  it('最初の画面に戻ると、開いていた帳簿の分を写す', async () => {
    const { storage, folder, store, stamp } = await setupOpened()
    const session = createAppSession({ store, now: () => TODAY })

    session.showStart()

    await vi.waitFor(async () => expect(await fileNamesIn(storage, folder, YEAR_DIR)).toEqual([`${stamp}-auto.json`]))
    const taken = await readBackup(storage, folder, `${YEAR_DIR}/${stamp}-auto.json`)
    expect(taken.backup).toMatchObject({ kind: 'auto', reason: null, keep: false })
    expect(session.view.value).toBe('start')
  })

  it('作ったばかりの帳簿を同じ日に開いたときも、ディスクにある内容を写す。同じ内容が写されていれば、開き直しても書かない', async () => {
    const target = await setupBook()
    const texts = await textsOf(target.storage, target.folder, [YEAR_FILE, OFFICE_FILE])
    const stamp = stampOf(JSON.parse(texts[YEAR_FILE]).savedAt)

    await openWith(await launch(target), target.folder)

    expect(await fileNamesIn(target.storage, target.folder, YEAR_DIR)).toEqual([`${stamp}-auto.json`])
    const taken = await readBackup(target.storage, target.folder, `${YEAR_DIR}/${stamp}-auto.json`)
    expect(taken.backup).toMatchObject({ kind: 'auto', reason: null, keep: false, voucherCount: 2 })
    expect(taken.original).toEqual(JSON.parse(texts[YEAR_FILE]))
    expect(await fileNamesIn(target.storage, target.folder, OFFICE_DIR)).toHaveLength(1)
    expect(await textsOf(target.storage, target.folder, [YEAR_FILE, OFFICE_FILE])).toEqual(texts)

    target.clearWrites()
    const again = await launch(target)
    await openWith(again, target.folder)
    await again.flushSaves()

    // 書くのは、開いている間の印だけ（保存形式.md 7章）
    expect(target.writesIn(target.folder)).toEqual([`save:locks/${again.settings.value?.deviceId}.json`])
  })

  it('閉じる処理が走らなかった帳簿は、次に開いたとき、変更を保存する前に、前の日付の内容を写す', async () => {
    const target = await setupBook(YESTERDAY)
    const yearText = await target.storage.readText(target.folder, YEAR_FILE)
    const stamp = stampOf(JSON.parse(yearText).savedAt)
    const store = await launch(target, TODAY)

    await openWith(store, target.folder)
    await vi.waitFor(async () => expect(await fileNamesIn(target.storage, target.folder, YEAR_DIR)).toEqual([`${stamp}-auto.json`]))
    saveCashIncome(store, 700, '架空の翌日の売上')
    await store.flushSaves()

    const taken = await readBackup(target.storage, target.folder, `${YEAR_DIR}/${stamp}-auto.json`)
    expect(taken.backup).toMatchObject({ kind: 'auto', reason: null, keep: false, voucherCount: 2 })
    expect(taken.original).toEqual(JSON.parse(yearText))
    const writes = target.writesIn(target.folder)
    expect(writes.indexOf(`save:${YEAR_DIR}/${stamp}-auto.json`)).toBeLessThan(writes.indexOf(`save:${YEAR_FILE}`))
  })

  it('前の日付の内容が既に写されていれば、開いても、もう一度は写さない', async () => {
    const target = await setupBook(YESTERDAY)
    const first = await launch(target, TODAY)
    await openWith(first, target.folder)
    await vi.waitFor(async () => expect(await fileNamesIn(target.storage, target.folder, YEAR_DIR)).toHaveLength(1))
    const backups = await fileTextsIn(target.storage, target.folder, YEAR_DIR)
    target.clearWrites()

    const second = await launch(target, new Date(YEAR, 11, 13, 9, 0, 0))
    await openWith(second, target.folder)
    await second.flushSaves()

    // 書くのは、開いている間の印だけ（保存形式.md 7章）
    expect(target.writesIn(target.folder)).toEqual([`save:locks/${second.settings.value?.deviceId}.json`])
    expect(await fileTextsIn(target.storage, target.folder, YEAR_DIR)).toEqual(backups)
  })
})

describe('自動の分を書けないとき', () => {
  function rejectBackupWrites(target: Awaited<ReturnType<typeof setupBook>>): void {
    target.hooks.beforeSave = async (_folder, path) => {
      if (path.startsWith('backups/')) throw new Error(`書き込めない: ${path}`)
    }
  }

  it('終了の要求は失敗せず、閉じる要求には閉じてよいと答え、保存の失敗としては出さない', async () => {
    const target = await setupOpened()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rejectBackupWrites(target)
    target.store.onCloseRequested(() => {})
    const texts = await textsOf(target.storage, target.folder, [YEAR_FILE, OFFICE_FILE])

    await expect(target.requestTerminate()).resolves.toBeUndefined()
    expect(await target.requestClose()).toBe(true)

    expect(target.store.saveError.value).toBeNull()
    expect(await fileNamesIn(target.storage, target.folder, YEAR_DIR)).toEqual([])
    expect(await textsOf(target.storage, target.folder, [YEAR_FILE, OFFICE_FILE])).toEqual(texts)
  })

  it('終了のときに書けなかった分は、同じ日に開き直したときに取り直す', async () => {
    const target = await setupOpened()
    saveCashIncome(target.store, 700, '架空の追加の売上')
    await target.store.flushSaves()
    const yearText = await target.storage.readText(target.folder, YEAR_FILE)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    rejectBackupWrites(target)
    await target.requestTerminate()
    expect(errors).toHaveBeenCalled()
    expect(await fileNamesIn(target.storage, target.folder, YEAR_DIR)).toEqual([])
    target.hooks.beforeSave = null

    // 時計は同じ日のまま
    await openWith(await launch(target), target.folder)

    const names = await fileNamesIn(target.storage, target.folder, YEAR_DIR)
    expect(names).toEqual([`${stampOf(JSON.parse(yearText).savedAt)}-auto.json`])
    const taken = await readBackup(target.storage, target.folder, `${YEAR_DIR}/${names[0]}`)
    expect(taken.backup).toMatchObject({ kind: 'auto', reason: null, keep: false, voucherCount: 3 })
    expect(taken.original).toEqual(JSON.parse(yearText))
    expect(await fileNamesIn(target.storage, target.folder, OFFICE_DIR)).toHaveLength(1)
    expect(await target.storage.readText(target.folder, YEAR_FILE)).toBe(yearText)
  })

  it('ほかの帳簿への切り替えを止めない', async () => {
    const target = createBackupStorage()
    const work = await setupWorkStore(target.inner, () => TODAY)
    const folder = await createFilledBook(work, { year: YEAR })
    const otherFolder = await createFilledBook(work, { year: YEAR, officeName: '架空の第二事業所' })
    const store = await launch(target)
    await openWith(store, folder)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    target.hooks.beforeSave = async (_folder, path) => {
      if (path.startsWith('backups/')) throw new Error(`書き込めない: ${path}`)
    }

    expect(await store.openLedger(otherFolder)).toEqual({ ok: true })

    expect(store.folder.value).toBe(otherFolder)
    expect(store.saveError.value).toBeNull()
  })

  it('開くときに書けなくても帳簿は開け、理由を console.error に残す', async () => {
    const target = await setupBook(YESTERDAY)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    rejectBackupWrites(target)
    const store = await launch(target, TODAY)

    expect(await store.openLedger(target.folder)).toEqual({ ok: true })
    await vi.waitFor(() => expect(errors).toHaveBeenCalled())

    expect(store.year.value?.year).toBe(YEAR)
    expect(store.saveError.value).toBeNull()
  })

  it('書けなかったときは、前の自動の分を1つも消さない', async () => {
    const target = await setupBook(YESTERDAY)
    const store = await launch(target, TODAY)
    await openWith(store, target.folder)
    await vi.waitFor(async () => expect(await fileNamesIn(target.storage, target.folder, YEAR_DIR)).toHaveLength(1))
    // 30日より前の同じ月に2つ（書けていれば、古い方は消える）
    await seedBackup(target.inner, target.folder, YEAR_FILE, { savedAt: at(YEAR, 10, 3) })
    await seedBackup(target.inner, target.folder, YEAR_FILE, { savedAt: at(YEAR, 10, 20) })
    saveCashIncome(store, 700, '架空の売上')
    await store.flushSaves()
    const before = await fileTextsIn(target.storage, target.folder, YEAR_DIR)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rejectBackupWrites(target)
    target.clearWrites()

    await target.requestTerminate()

    // 終わるときに消す、開いている間の印（locks/ の中。保存形式.md 7章）は、バックアップではないので数えない
    expect(target.writesIn(target.folder).filter((write) => write.startsWith('removeFile:backups/'))).toEqual([])
    expect(await fileTextsIn(target.storage, target.folder, YEAR_DIR)).toEqual(before)
  })
})

describe('自動の分を取るのを待つ間に入った変更', () => {
  const TYPED = '待つ間の言葉'
  type Request = 'close' | 'terminate'
  // 行を離れていない入力（確定で帳簿に入る）か、離れて保存を待つ変更（帳簿に入っている）か
  type Input = 'typing' | 'applied'

  // 閉じる・終了の要求を送り、backups/ への書き込みを止めている間に変更を入れたところ。
  // 帳簿のファイルの書き込みは1回ずつ後回しにする（保存を待たずに許可を返すと、ディスクに無いまま返るように）。
  // rejectLedgerWrites を真にすると、変更を入れたあとの帳簿のファイルの書き込みを失敗させる
  async function requestWhileBackingUp(request: Request, input: Input, rejectLedgerWrites = false) {
    const target = await setupOpened()
    let typed: string | null = null
    const prepare = (): void => {
      if (typed === null) return
      const text = typed
      typed = null
      target.store.applyChange('office', (file) => ({ ...file, descriptions: [...file.descriptions, { id: 't_aaaaaaaaaaa2', text, kana: '' }] }))
    }
    if (request === 'close') target.store.onCloseRequested(prepare)
    else target.store.onTerminateRequested(prepare)
    let reached = (): void => {}
    const blocked = new Promise<void>((resolve) => {
      reached = resolve
    })
    let release = (): void => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let isLedgerRejected = false
    target.hooks.beforeSave = async (_folder, path) => {
      if (path.startsWith('backups/')) {
        reached()
        await gate
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 0))
      if (isLedgerRejected) throw new Error(`書き込めない: ${path}`)
    }
    const answer = request === 'close' ? target.requestClose() : target.requestTerminate()
    await blocked
    if (input === 'typing') typed = TYPED
    else target.store.applyChange('office', (file) => ({ ...file, descriptions: [...file.descriptions, { id: 't_aaaaaaaaaaa2', text: TYPED, kana: '' }] }))
    isLedgerRejected = rejectLedgerWrites
    release()
    return { ...target, answer }
  }

  async function savedDescriptions(target: Awaited<ReturnType<typeof setupOpened>>): Promise<string[]> {
    const office = await readJson(target.storage, target.folder, OFFICE_FILE)
    return (office.descriptions as { text: string }[]).map((description) => description.text)
  }

  // いちばん新しい office.json の自動の分の、元の内容
  async function latestOfficeBackup(target: Awaited<ReturnType<typeof setupOpened>>) {
    const names = (await fileNamesIn(target.storage, target.folder, OFFICE_DIR)).filter((name) => name.includes('-auto')).sort()
    return (await readBackup(target.storage, target.folder, `${OFFICE_DIR}/${names[names.length - 1]}`)).original
  }

  for (const input of ['typing', 'applied'] as const) {
    const label = input === 'typing' ? '行を離れていない入力' : '離れて保存を待つ変更'

    it(`閉じる要求: ${label}を保存し、写し直してから、閉じてよいと答える`, async () => {
      const target = await requestWhileBackingUp('close', input)

      const canClose = await target.answer

      expect(canClose).toBe(true)
      expect(await savedDescriptions(target)).toContain(TYPED)
      expect(await latestOfficeBackup(target)).toEqual(await readJson(target.storage, target.folder, OFFICE_FILE))
    })

    it(`終了の要求: ${label}を保存し、写し直してから終わる`, async () => {
      const target = await requestWhileBackingUp('terminate', input)

      await expect(target.answer).resolves.toBeUndefined()

      expect(await savedDescriptions(target)).toContain(TYPED)
      expect(await latestOfficeBackup(target)).toEqual(await readJson(target.storage, target.folder, OFFICE_FILE))
    })

    it(`閉じる要求: ${label}を保存できなければ、確認の窓を出し、「やめる」で閉じない`, async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const target = await requestWhileBackingUp('close', input, true)

      await vi.waitFor(() => expect(target.store.closeQuestion.value).not.toBeNull())
      expect(target.store.closeQuestion.value?.changes.map((change) => change.title + change.detail).join()).toContain(TYPED)
      target.store.closeQuestion.value?.answer(false)

      expect(await target.answer).toBe(false)
      expect(await savedDescriptions(target)).not.toContain(TYPED)
    })

    it(`終了の要求: ${label}を保存できなければ、終了を取りやめる`, async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const target = await requestWhileBackingUp('terminate', input, true)

      await expect(target.answer).rejects.toThrow('保存できていない変更があります')
      expect(await savedDescriptions(target)).not.toContain(TYPED)
    })
  }
})

describe('自動の削除', () => {
  // 今日（12月12日）の30日前の日は 11月12日
  it('残す決まりの分・節目の分・自分で保存した分・消してよい条件に合わないファイルを消さない', async () => {
    const target = await setupBook(TODAY)
    const { inner, folder } = target
    const seed = (options: Parameters<typeof seedBackup>[3]) => seedBackup(inner, folder, YEAR_FILE, options)
    const otherOfficeId = (original: Record<string, unknown>) => ({ ...original, officeId: `${String(original.officeId).slice(0, -1)}${String(original.officeId).endsWith('z') ? 'y' : 'z'}` })
    // 同じ事業所の、別の年のその年の帳簿のファイル（検査は通る）
    const otherYear = (original: Record<string, unknown>) => ({ ...original, year: YEAR - 1, vouchers: [], history: [], lastVoucherNo: 0 })
    const kept = [
      // 30日前の日そのもの（全部残す側）
      await seed({ savedAt: at(YEAR, 11, 12) }),
      // 30日より前の、11月でいちばん新しい自動の分
      await seed({ savedAt: at(YEAR, 11, 11) }),
      // 30日より前の、10月でいちばん新しい自動の分。同じ月の後ろに節目・読めないファイルがあっても、こちらが残る
      await seed({ savedAt: at(YEAR, 10, 20) }),
      await seed({ savedAt: at(YEAR, 10, 25), reason: 'close', keep: true }),
      await seed({ savedAt: at(YEAR, 10, 2), kind: 'manual' }),
      // 30日より前の、9月でいちばん新しい自動の分。同じ月の後ろに、事業所や年の違うファイルがあっても、こちらが残る
      await seed({ savedAt: at(YEAR, 9, 15) }),
      await seed({ savedAt: at(YEAR, 9, 20), edit: otherOfficeId }),
      await seed({ savedAt: at(YEAR, 9, 25), edit: otherYear }),
      // 今日より後の日付
      await seed({ savedAt: at(YEAR + 1, 1, 5) }),
      // 決まった名前の形でないファイル（中身は自動の分の形）
      await seed({ savedAt: at(YEAR, 10, 3, 9), name: `${stampOf(at(YEAR, 10, 3, 9))}-auto copy.json` }),
      // 30日より前の、8月でいちばん新しい自動の分と、名前は auto だが中身の kind が manual のファイル
      await seed({ savedAt: at(YEAR, 8, 10) }),
      await seed({ savedAt: at(YEAR, 8, 1), name: `${stampOf(at(YEAR, 8, 1))}-auto.json`, kind: 'manual', keep: false }),
    ]
    const unreadable = `${stampOf(at(YEAR, 10, 28))}-auto.json`
    await seedText(inner, folder, `${YEAR_DIR}/${unreadable}`, '{ "壊れた": ')
    const removed = [await seed({ savedAt: at(YEAR, 11, 5) }), await seed({ savedAt: at(YEAR, 10, 3) }), await seed({ savedAt: at(YEAR, 9, 5) })]
    const before = await fileTextsIn(target.storage, folder, YEAR_DIR)
    const store = await launch(target, new Date(YEAR, 11, 12, 15, 0, 0))
    await openWith(store, folder)
    saveCashIncome(store, 700, '架空の売上')
    await store.flushSaves()
    const taken = `${stampOf((await readJson(target.storage, folder, YEAR_FILE)).savedAt as string)}-auto.json`

    await target.requestTerminate()

    const after = await fileTextsIn(target.storage, folder, YEAR_DIR)
    expect(sorted(Object.keys(after))).toEqual(sorted([...kept, unreadable, taken]))
    for (const name of [...kept, unreadable]) expect(after[name], name).toBe(before[name])
    for (const name of removed) expect(Object.keys(after), name).not.toContain(name)
  })

  it('同じ日の前の自動の分は、新しい分を書き終えてから消す', async () => {
    let now = TODAY
    const target = await setupBook()
    const store = await launch(target, () => now)
    await openWith(store, target.folder)
    await target.requestTerminate()
    const [first] = await fileNamesIn(target.storage, target.folder, YEAR_DIR)
    now = new Date(YEAR, 11, 12, 11, 0, 0)
    saveCashIncome(store, 700, '架空の売上')
    await store.flushSaves()
    const second = `${stampOf((await readJson(target.storage, target.folder, YEAR_FILE)).savedAt as string)}-auto.json`
    target.clearWrites()

    await target.requestTerminate()

    expect(await fileNamesIn(target.storage, target.folder, YEAR_DIR)).toEqual([second])
    const writes = target.writesIn(target.folder)
    expect(writes).toContain(`save:${YEAR_DIR}/${second}`)
    expect(writes).toContain(`removeFile:${YEAR_DIR}/${first}`)
    expect(writes.indexOf(`save:${YEAR_DIR}/${second}`)).toBeLessThan(writes.indexOf(`removeFile:${YEAR_DIR}/${first}`))
  })

  it('消せなくても、終了の要求は失敗せず、新しい分も前の分も残る', async () => {
    let now = TODAY
    const target = await setupBook()
    const store = await launch(target, () => now)
    await openWith(store, target.folder)
    await target.requestTerminate()
    const [first] = await fileNamesIn(target.storage, target.folder, YEAR_DIR)
    now = new Date(YEAR, 11, 12, 11, 0, 0)
    saveCashIncome(store, 700, '架空の売上')
    await store.flushSaves()
    const second = `${stampOf((await readJson(target.storage, target.folder, YEAR_FILE)).savedAt as string)}-auto.json`
    vi.spyOn(console, 'error').mockImplementation(() => {})
    target.failures.isRemoveRejected = true

    await expect(target.requestTerminate()).resolves.toBeUndefined()

    expect(sorted(await fileNamesIn(target.storage, target.folder, YEAR_DIR))).toEqual(sorted([first, second]))
    expect(store.saveError.value).toBeNull()
  })
})
