import { describe, expect, it, vi } from 'vitest'
import type { VoucherKind } from '@core/model'
import type { LedgerStorage } from '../../src/storage/types'
import { parseSettings, serializeSettings } from '../../src/stores/appSettings'
import type { AppSettings } from '../../src/stores/appSettings'
import { createAppSession } from '../../src/stores/appSession'
import { createLedgerStore } from '../../src/stores/ledger'
import type { PageId } from '../../src/stores/pages'
import { pageIdOf } from './pages'
import { TEST_YEAR, createTestStorage, sequenceRandom, setupStore, storageWithOpenRequests, yearFolderOf } from './support'

// order「5. アプリの設定」: 最後に開いた帳簿と、帳簿ごとの見ていた画面を、
// 開いたとき・画面を移ったときに更新し、最後に開いた帳簿は起動時に使う（保存形式.md 8章）。
// 帳簿を開いたときは、見ていた画面ではなく、出納帳を出す（要件定義.md 3章「開いた画面のタブ」）。
const NOW = () => new Date('2026-12-12T09:30:00+09:00')
const OFFICE_A = '架空の事業所'
const OFFICE_B = '架空の第二事業所'
const FOLDER_A = yearFolderOf(OFFICE_A, TEST_YEAR)
const FOLDER_B = yearFolderOf(OFFICE_B, TEST_YEAR)
const YEAR_FILE = `${TEST_YEAR}.json`

const CASHBOOK = pageIdOf('出納帳')
const DESCRIPTIONS = pageIdOf('摘要')
const JOURNAL = pageIdOf('仕訳日記帳')
const TRANSFER = pageIdOf('振替伝票')
const CARD = pageIdOf('カード')

// 同じ保存先で、アプリを起動し直したときと同じ形の store とセッションを作る。
function launch(storage: LedgerStorage) {
  const store = createLedgerStore({ storage, now: NOW, random: sequenceRandom() })
  const session = createAppSession({ store, now: NOW })
  return { store, session }
}

// 帳簿を作った保存先。まだどの帳簿も開いていない（最近開いた帳簿の一覧も、最後に開いた帳簿も無い）。
async function setupStorage(names: string[], storage: LedgerStorage = createTestStorage()) {
  const { store } = await setupStore({ storage })
  for (const name of names) {
    const created = await store.createLedger({ name, filing: 'blue', year: TEST_YEAR })
    if (!created.ok) throw new Error(`帳簿を作れなかった: ${JSON.stringify(created)}`)
  }
  return storage
}

async function readSavedSettings(storage: LedgerStorage): Promise<AppSettings> {
  const text = await storage.readSettings()
  const settings = text === null ? null : parseSettings(text)
  if (settings === null) throw new Error('保存先の設定を読めない')
  return settings
}

async function editSavedSettings(storage: LedgerStorage, edit: (settings: AppSettings) => AppSettings): Promise<void> {
  await storage.writeSettings(serializeSettings(edit(await readSavedSettings(storage))))
}

// 年度のフォルダの中のファイルをすべて消し、フォルダも消す（使う人が Finder で消した・動かしたときの代わり）。
async function removeYearFolderWithFiles(storage: LedgerStorage, folder: string): Promise<void> {
  // backups/ などの、中のフォルダのファイルも消す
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

describe('起動', () => {
  it('起動する前は、はじめの画面も帳簿も出さない', async () => {
    const { session } = launch(await setupStorage([OFFICE_A]))

    expect(session.view.value).toBe('loading')
  })

  it('最後に開いた帳簿がなければ、はじめの画面を出す', async () => {
    const { store, session } = launch(await setupStorage([OFFICE_A]))

    await session.start()

    expect(session.view.value).toBe('start')
    expect(session.startFailure.value).toBeNull()
    expect(store.office.value).toBeNull()
  })

  it('最後に開いた帳簿があれば、その帳簿を開き、見ていた画面があっても出納帳を出す', async () => {
    const storage = await setupStorage([OFFICE_A, OFFICE_B])
    const first = launch(storage)
    await first.session.start()
    await first.session.openBook(FOLDER_A)
    await first.session.openBook(FOLDER_B)
    first.session.navigate(DESCRIPTIONS)
    await vi.waitFor(async () => expect((await readSavedSettings(storage)).books[FOLDER_B]?.page).toBe(DESCRIPTIONS))

    const second = launch(storage)
    await second.session.start()

    expect(second.session.view.value).toBe('book')
    expect(second.store.office.value?.name).toBe(OFFICE_B)
    expect(second.store.year.value?.year).toBe(TEST_YEAR)
    expect(second.session.history.current.value).toBe(CASHBOOK)
    // 起動し直したあとは、前の起動の移動へは戻れない
    expect(second.session.history.canGoBack.value).toBe(false)
  })

  it.each([
    ['知らない名前の', 'noSuchPage'],
    ['無い', null],
  ])('設定の見ていた画面が%sとき、出納帳で開く', async (_label, page) => {
    const storage = await setupStorage([OFFICE_A])
    const first = launch(storage)
    await first.session.start()
    await first.session.openBook(FOLDER_A)
    await editSavedSettings(storage, (settings) => ({ ...settings, books: { [FOLDER_A]: { page, yearFile: null } } }))
    const { session } = launch(storage)

    await session.start()

    expect(session.view.value).toBe('book')
    expect(session.history.current.value).toBe(CASHBOOK)
  })

  it('最後に開いた帳簿のファイルを開けなければ、はじめの画面を出し、理由を持つ', async () => {
    const storage = await setupStorage([OFFICE_A])
    const first = launch(storage)
    await first.session.start()
    await first.session.openBook(FOLDER_A)
    await storage.saveText(FOLDER_A, YEAR_FILE, '{', first.store.settings.value!.deviceId)

    const second = launch(storage)
    await second.session.start()

    expect(second.session.view.value).toBe('start')
    expect(second.session.startFailure.value).toMatchObject({ message: expect.any(String) })
    expect(second.session.startFailure.value!.path).toContain(YEAR_FILE)
    expect(second.session.startFailure.value!.issues.map((issue) => issue.kind)).toContain('invalidJson')
    expect(second.store.office.value).toBeNull()
  })

  it('最後に開いた帳簿の年度のフォルダが無くなっていれば、はじめの画面を出し、理由を持つ', async () => {
    const storage = await setupStorage([OFFICE_A])
    const first = launch(storage)
    await first.session.start()
    await first.session.openBook(FOLDER_A)
    await removeYearFolderWithFiles(storage, FOLDER_A)

    const second = launch(storage)
    await second.session.start()

    expect(second.session.view.value).toBe('start')
    expect(second.session.startFailure.value).toMatchObject({ ok: false, message: expect.any(String) })
    expect(second.session.launchError.value).toBeNull()
    expect(second.store.office.value).toBeNull()
  })
})

describe('帳簿を開く', () => {
  it('開くと帳簿の画面になり、最後に開いた帳簿が設定に残る', async () => {
    const storage = await setupStorage([OFFICE_A])
    const { store, session } = launch(storage)
    await session.start()

    await session.openBook(FOLDER_A)

    expect(session.view.value).toBe('book')
    expect(session.startFailure.value).toBeNull()
    expect(store.office.value?.name).toBe(OFFICE_A)
    expect(session.history.current.value).toBe(CASHBOOK)
    const saved = await readSavedSettings(storage)
    expect(saved.lastBook).toBe(FOLDER_A)
    expect(saved.recentBooks).toMatchObject([{ folder: FOLDER_A, officeName: OFFICE_A, year: TEST_YEAR }])
  })

  it('開けない帳簿は開かず、はじめの画面のまま、store が返す理由を持つ', async () => {
    const storage = await setupStorage([OFFICE_A])
    const { store, session } = launch(storage)
    await session.start()
    await storage.saveText(FOLDER_A, YEAR_FILE, '{', store.settings.value!.deviceId)

    await session.openBook(FOLDER_A)

    expect(session.view.value).toBe('start')
    expect(session.startFailure.value!.path).toContain(YEAR_FILE)
    expect(session.startFailure.value!.issues.map((issue) => issue.kind)).toContain('invalidJson')
    expect(store.office.value).toBeNull()
  })

  it('帳簿を開いているときに、はじめの画面へ戻れる', async () => {
    const { session } = launch(await setupStorage([OFFICE_A]))
    await session.start()
    await session.openBook(FOLDER_A)

    session.showStart()

    expect(session.view.value).toBe('start')
  })

  it('別の帳簿を開くと出納帳になり、前の帳簿の移動へは戻れない。ほかの画面を見ていた帳簿を開き直しても出納帳になる', async () => {
    const storage = await setupStorage([OFFICE_A, OFFICE_B])
    const { store, session } = launch(storage)
    await session.start()
    await session.openBook(FOLDER_A)
    session.navigate(DESCRIPTIONS)
    await vi.waitFor(() => expect(store.settings.value?.books[FOLDER_A]?.page).toBe(DESCRIPTIONS))
    session.showStart()

    await session.openBook(FOLDER_B)

    expect(store.office.value?.name).toBe(OFFICE_B)
    expect(session.history.current.value).toBe(CASHBOOK)
    expect(session.history.canGoBack.value).toBe(false)

    session.showStart()
    await session.openBook(FOLDER_A)

    expect(session.history.current.value).toBe(CASHBOOK)
    expect(session.history.canGoBack.value).toBe(false)
  })
})

describe('はじめの画面から、開いていた帳簿に戻る', () => {
  it('家のボタンで来る前の画面・タブ・絞り込み・「戻る」の行き先が、そのまま戻る', async () => {
    const { store, session } = launch(await setupStorage([OFFICE_A]))
    await session.start()
    expect(session.leftBook.value).toBeNull()
    await session.openBook(FOLDER_A)
    session.navigate(DESCRIPTIONS)
    session.navigate(JOURNAL)
    session.pageState.journal.period.value = { type: 'month', month: 4 }
    session.search.query.value = 'りんご'
    session.showStart()
    expect(session.leftBook.value).toMatchObject({ officeName: OFFICE_A, year: TEST_YEAR })

    await session.returnToBook()

    expect(session.view.value).toBe('book')
    expect(store.office.value?.name).toBe(OFFICE_A)
    expect(session.history.current.value).toBe(JOURNAL)
    expect(session.tabs.pages.value).toEqual([CASHBOOK, DESCRIPTIONS, JOURNAL])
    expect(session.pageState.journal.period.value).toEqual({ type: 'month', month: 4 })
    expect(session.search.query.value).toBe('りんご')
    session.goBack()
    expect(session.history.current.value).toBe(DESCRIPTIONS)
    // 帳簿を開いたら、戻る先は消える
    expect(session.leftBook.value).toBeNull()
  })

  it('振替伝票の画面が外れるときに書いた、出していた伝票も戻る', async () => {
    const { session } = launch(await setupStorage([OFFICE_A]))
    await session.start()
    await session.openBook(FOLDER_A)
    session.navigate(TRANSFER)
    session.showStart()
    // 画面が外れるのは、はじめの画面に替わったあと
    session.pageState.transfer.voucherId.value = 'v_shown'

    await session.returnToBook()

    expect(session.pageState.transfer.voucherId.value).toBe('v_shown')
    expect(session.isEnteredFromTab.value).toBe(true)
  })

  it('「訂正済」で付いた番号の絞り込みは、戻ったあとも、メニューから開き直すと消える', async () => {
    const { session } = launch(await setupStorage([OFFICE_A]))
    await session.start()
    await session.openBook(FOLDER_A)
    session.showVoucherHistory(5)
    session.pageState.history.noText.value = '5'
    session.showStart()

    await session.returnToBook()

    expect(session.pageState.history.noText.value).toBe('5')
    session.navigate(JOURNAL)
    session.navigate(pageIdOf('訂正・削除の履歴'))
    expect(session.pageState.history.noText.value).toBe('')
  })

  it('一覧から開くと、同じ帳簿でも出納帳から始まり、戻る先は消える', async () => {
    const { session } = launch(await setupStorage([OFFICE_A]))
    await session.start()
    await session.openBook(FOLDER_A)
    session.navigate(JOURNAL)
    session.showStart()

    await session.openBook(FOLDER_A)

    expect(session.history.current.value).toBe(CASHBOOK)
    expect(session.tabs.pages.value).toEqual([CASHBOOK])
    expect(session.leftBook.value).toBeNull()
  })

  it('続けて2回押しても、1回だけ開く', async () => {
    const { store, session } = launch(await setupStorage([OFFICE_A]))
    await session.start()
    await session.openBook(FOLDER_A)
    session.showStart()
    const before = store.openedCount.value

    await Promise.all([session.returnToBook(), session.returnToBook()])

    expect(store.openedCount.value).toBe(before + 1)
  })

  it('フォルダが無くなっていれば、はじめの画面で理由を出す', async () => {
    const storage = await setupStorage([OFFICE_A])
    const { session } = launch(storage)
    await session.start()
    await session.openBook(FOLDER_A)
    session.showStart()
    // 閉じたときのバックアップが終わり、開いている間の印が消えるのを待つ
    await vi.waitFor(async () => expect(await storage.listDir(FOLDER_A, 'locks')).toHaveLength(0))
    await removeYearFolderWithFiles(storage, FOLDER_A)

    await session.returnToBook()

    expect(session.view.value).toBe('start')
    expect(session.startFailure.value).not.toBeNull()
  })
})

describe('開く窓で帳簿を選んで開く', () => {
  it('選んだ年度のフォルダの帳簿を開く', async () => {
    const storage = await setupStorage([OFFICE_A, OFFICE_B], createTestStorage({ chooseYearFolder: async () => FOLDER_B }))
    const { store, session } = launch(storage)
    await session.start()

    await session.chooseAndOpen()

    expect(session.view.value).toBe('book')
    expect(store.office.value?.name).toBe(OFFICE_B)
    expect((await readSavedSettings(storage)).lastBook).toBe(FOLDER_B)
  })

  it('選ばなかったときは、何も変わらない', async () => {
    const storage = await setupStorage([OFFICE_A], createTestStorage({ chooseYearFolder: async () => null }))
    const { store, session } = launch(storage)
    await session.start()

    await session.chooseAndOpen()

    expect(session.view.value).toBe('start')
    expect(session.startFailure.value).toBeNull()
    expect(store.office.value).toBeNull()
    expect((await readSavedSettings(storage)).recentBooks).toEqual([])
  })

  it('帳簿を開いているときに選ばなかったら、開いている帳簿のまま', async () => {
    const storage = await setupStorage([OFFICE_A], createTestStorage({ chooseYearFolder: async () => null }))
    const { store, session } = launch(storage)
    await session.start()
    await session.openBook(FOLDER_A)

    await session.chooseAndOpen()

    expect(session.view.value).toBe('book')
    expect(store.office.value?.name).toBe(OFFICE_A)
  })
})

describe('新しい帳簿を作って開く', () => {
  it('作った帳簿を開き、出納帳を出す', async () => {
    const storage = await setupStorage([])
    const { store, session } = launch(storage)
    await session.start()

    const created = await session.createAndOpen({ name: OFFICE_A, filing: 'white', year: TEST_YEAR })

    expect(created).toEqual({ ok: true, folder: FOLDER_A })
    expect(session.view.value).toBe('book')
    expect(store.office.value?.name).toBe(OFFICE_A)
    expect(store.year.value).toMatchObject({ year: TEST_YEAR, filing: 'white' })
    expect(session.history.current.value).toBe(CASHBOOK)
    expect((await readSavedSettings(storage)).lastBook).toBe(FOLDER_A)
  })

  it('同じ名前の年度のフォルダがあって作れないときは、開かず、はじめの画面のまま', async () => {
    const { store, session } = launch(await setupStorage([OFFICE_A]))
    await session.start()

    const created = await session.createAndOpen({ name: OFFICE_A, filing: 'blue', year: TEST_YEAR })

    expect(created).toMatchObject({ ok: false, cancelled: false })
    expect(session.view.value).toBe('start')
    expect(store.office.value).toBeNull()
  })

  it('保存の窓で選ばなかったときは、開かず、はじめの画面のまま、取りやめたことを返す', async () => {
    const storage = createTestStorage({ chooseNewYearFolder: async () => null })
    const { store, session } = launch(storage)
    await session.start()

    const created = await session.createAndOpen({ name: OFFICE_A, filing: 'blue', year: TEST_YEAR })

    expect(created).toEqual({ ok: false, cancelled: true })
    expect(session.view.value).toBe('start')
    expect(session.startFailure.value).toBeNull()
    expect(store.office.value).toBeNull()
  })
})

// Finder でのダブルクリックなど、OS からの「この帳簿を開く」要求。保存先（Tauri 用の実装）が、要求された年度のフォルダの場所をためておき、
// takeOpenRequests で取り出す（取り出すと空になる）。起動しているあいだに来た要求は、onOpenRequested の handler で知らせる。
describe('OS からの、帳簿を開く要求', () => {
  it('起動する前に来ていた要求があれば、最後に開いた帳簿ではなく、要求された帳簿を開く', async () => {
    const inner = await setupStorage([OFFICE_A, OFFICE_B])
    const first = launch(inner)
    await first.session.start()
    await first.session.openBook(FOLDER_A)
    const { storage, pending } = storageWithOpenRequests(inner)
    pending.push(FOLDER_B)
    const { store, session } = launch(storage)

    await session.start()

    expect(session.view.value).toBe('book')
    expect(store.office.value?.name).toBe(OFFICE_B)
    expect((await readSavedSettings(storage)).lastBook).toBe(FOLDER_B)
  })

  it('要求が無ければ、最後に開いた帳簿を開く', async () => {
    const inner = await setupStorage([OFFICE_A, OFFICE_B])
    const first = launch(inner)
    await first.session.start()
    await first.session.openBook(FOLDER_A)
    const { storage } = storageWithOpenRequests(inner)
    const { store, session } = launch(storage)

    await session.start()

    expect(store.office.value?.name).toBe(OFFICE_A)
  })

  it('はじめの画面を出しているあいだに要求が来ると、その帳簿を開く', async () => {
    const { storage, request } = storageWithOpenRequests(await setupStorage([OFFICE_A]))
    const { store, session } = launch(storage)
    await session.start()
    expect(session.view.value).toBe('start')

    request(FOLDER_A)

    await vi.waitFor(() => expect(session.view.value).toBe('book'))
    expect(store.office.value?.name).toBe(OFFICE_A)
  })

  it('帳簿を開いているあいだに要求が来ると、要求された帳簿に切り替える', async () => {
    const { storage, request } = storageWithOpenRequests(await setupStorage([OFFICE_A, OFFICE_B]))
    const { store, session } = launch(storage)
    await session.start()
    await session.openBook(FOLDER_A)

    request(FOLDER_B)

    await vi.waitFor(() => expect(store.office.value?.name).toBe(OFFICE_B))
    expect(session.view.value).toBe('book')
    expect((await readSavedSettings(storage)).lastBook).toBe(FOLDER_B)
  })

  it('PDF の保存・印刷をしている間に来た要求は、終わってから開く（失敗で終わったときも）', async () => {
    const { storage, request } = storageWithOpenRequests(await setupStorage([OFFICE_A, OFFICE_B]))
    const { store, session } = launch(storage)
    await session.start()
    await session.openBook(FOLDER_A)
    let fail = (): void => {}
    const exported = session.runExport(
      () =>
        new Promise<void>((_, reject) => {
          fail = () => reject(new Error('架空の書き込みの失敗'))
        }),
    )

    request(FOLDER_B)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(store.office.value?.name).toBe(OFFICE_A)

    fail()
    await expect(exported).rejects.toThrow('架空の書き込みの失敗')
    await vi.waitFor(() => expect(store.office.value?.name).toBe(OFFICE_B))
  })

  it('要求された帳簿を開けなければ、はじめの画面を出し、理由を持つ', async () => {
    const inner = await setupStorage([OFFICE_A])
    await inner.saveText(FOLDER_A, YEAR_FILE, '{', 'd_aaaaaaaaaaaa')
    const { storage, pending } = storageWithOpenRequests(inner)
    pending.push(FOLDER_A)
    const { store, session } = launch(storage)

    await session.start()

    expect(session.view.value).toBe('start')
    expect(session.startFailure.value!.path).toContain(YEAR_FILE)
    expect(store.office.value).toBeNull()
  })
})

describe('見ていた画面を設定に残す', () => {
  it('画面を移ると、開いている帳簿の見ていた画面が、設定と保存先の両方で変わる', async () => {
    const storage = await setupStorage([OFFICE_A, OFFICE_B])
    const { store, session } = launch(storage)
    await session.start()
    await session.openBook(FOLDER_A)

    session.navigate(DESCRIPTIONS)

    expect(session.history.current.value).toBe(DESCRIPTIONS)
    await vi.waitFor(async () => expect((await readSavedSettings(storage)).books[FOLDER_A]?.page).toBe(DESCRIPTIONS))
    expect(store.settings.value?.books[FOLDER_A]?.page).toBe(DESCRIPTIONS)
    // 開いたときに入れた、最近開いた帳簿の記録は消さない
    expect(store.settings.value).toMatchObject({ lastBook: FOLDER_A, recentBooks: [{ folder: FOLDER_A, lastOpenedAt: expect.any(String) }] })
    // 開いていない帳簿の記録は作らない
    expect((await readSavedSettings(storage)).books[FOLDER_B]).toBeUndefined()
  })

  it('「戻る」「進む」で移った画面も残す', async () => {
    const storage = await setupStorage([OFFICE_A])
    const { session } = launch(storage)
    await session.start()
    await session.openBook(FOLDER_A)
    session.navigate(DESCRIPTIONS)
    session.navigate(JOURNAL)

    session.goBack()

    expect(session.history.current.value).toBe(DESCRIPTIONS)
    await vi.waitFor(async () => expect((await readSavedSettings(storage)).books[FOLDER_A]?.page).toBe(DESCRIPTIONS))

    session.goForward()

    expect(session.history.current.value).toBe(JOURNAL)
    await vi.waitFor(async () => expect((await readSavedSettings(storage)).books[FOLDER_A]?.page).toBe(JOURNAL))
  })
})

// 伝票を入力した画面で開く移動。開いた画面が、指定を1回だけ取り出す。
describe('伝票を指定して、入力した画面へ移る', () => {
  const VOUCHER_ID = 'v_aaaaaaaaaaa1'

  async function openSession() {
    const storage = await setupStorage([OFFICE_A, OFFICE_B])
    const { session } = launch(storage)
    await session.start()
    await session.openBook(FOLDER_A)
    return { session, storage }
  }

  async function requestVoucher(kind: VoucherKind) {
    const { session } = await openSession()
    session.navigate(JOURNAL)
    session.showVoucher({ voucherId: VOUCHER_ID, kind })
    return session
  }

  it.each<[VoucherKind, PageId]>([
    ['cashbook', CASHBOOK],
    ['transfer', TRANSFER],
    ['import', TRANSFER],
    ['allocation', TRANSFER],
    ['depreciation', TRANSFER],
    // カードの利用と引き落としは、カードの画面（order の回答22）
    ['cardUse', CARD],
    ['cardPayment', CARD],
  ])('kind が %s の伝票は、%s の画面へ移り、指定は1回だけ取り出せる', async (kind, page) => {
    const session = await requestVoucher(kind)

    expect(session.history.current.value).toBe(page)
    expect(session.takeRequestedVoucherId()).toBe(VOUCHER_ID)
    expect(session.takeRequestedVoucherId()).toBeNull()
  })

  it('移った画面を、見ていた画面として残し、「戻る」で元の画面へ戻れる', async () => {
    const { session, storage } = await openSession()
    session.navigate(JOURNAL)

    session.showVoucher({ voucherId: VOUCHER_ID, kind: 'transfer' })

    await vi.waitFor(async () => expect((await readSavedSettings(storage)).books[FOLDER_A]?.page).toBe(TRANSFER))
    session.goBack()
    expect(session.history.current.value).toBe(JOURNAL)
  })

  it('移り先の画面にいるときは、移動の履歴を足さずに、指定を渡す', async () => {
    const { session } = await openSession()
    expect(session.history.current.value).toBe(CASHBOOK)

    session.showVoucher({ voucherId: VOUCHER_ID, kind: 'cashbook' })

    expect(session.history.current.value).toBe(CASHBOOK)
    expect(session.history.canGoBack.value).toBe(false)
    expect(session.takeRequestedVoucherId()).toBe(VOUCHER_ID)
  })

  describe.each<[VoucherKind]>([['cashbook'], ['transfer']])('取り出す前（kind が %s）', (kind) => {
    it.each<[string, (session: Awaited<ReturnType<typeof requestVoucher>>) => void | Promise<void>]>([
      ['ほかの画面へ移る', (session) => session.navigate(DESCRIPTIONS)],
      ['「戻る」', (session) => session.goBack()],
      ['はじめの画面へ戻る', (session) => session.showStart()],
      ['別の帳簿を開く', (session) => session.openBook(FOLDER_B)],
      ['同じ帳簿を開き直す', (session) => session.openBook(FOLDER_A)],
    ])('%sと、指定は残らない', async (_label, move) => {
      const session = await requestVoucher(kind)

      await move(session)

      expect(session.takeRequestedVoucherId()).toBeNull()
    })
  })
})

// 番号で絞り込んだ状態で、訂正・削除の履歴の画面を開く口（order「作るもの」）。伝票の指定と同じ仕組みで、指定は1回だけ使う。
describe('番号を指定して、訂正・削除の履歴の画面へ移る', () => {
  const HISTORY = pageIdOf('訂正・削除の履歴')
  const VOUCHER_ID = 'v_aaaaaaaaaaa1'

  async function requestHistory(no: number) {
    const storage = await setupStorage([OFFICE_A, OFFICE_B])
    const { session } = launch(storage)
    await session.start()
    await session.openBook(FOLDER_A)
    session.navigate(JOURNAL)
    session.showVoucherHistory(no)
    return { session, storage }
  }

  it('履歴の画面へ移り、番号は1回だけ取り出せる', async () => {
    const { session } = await requestHistory(8)

    expect(session.history.current.value).toBe(HISTORY)
    expect(session.takeRequestedHistoryNo()).toBe(8)
    expect(session.takeRequestedHistoryNo()).toBeNull()
  })

  it('移った画面を、見ていた画面として残し、「戻る」で元の画面へ戻れる', async () => {
    const { session, storage } = await requestHistory(8)

    await vi.waitFor(async () => expect((await readSavedSettings(storage)).books[FOLDER_A]?.page).toBe(HISTORY))
    session.goBack()
    expect(session.history.current.value).toBe(JOURNAL)
  })

  it('番号の指定は、伝票の指定としては取り出せず、取り出そうとしても消えない', async () => {
    const { session } = await requestHistory(8)

    expect(session.takeRequestedVoucherId()).toBeNull()
    expect(session.takeRequestedHistoryNo()).toBe(8)
  })

  it('取り出す前に伝票を指定すると、番号の指定は残らず、伝票の指定だけを取り出せる', async () => {
    const { session } = await requestHistory(8)

    session.showVoucher({ voucherId: VOUCHER_ID, kind: 'cashbook' })

    expect(session.takeRequestedHistoryNo()).toBeNull()
    expect(session.takeRequestedVoucherId()).toBe(VOUCHER_ID)
  })

  it.each<[string, (session: Awaited<ReturnType<typeof requestHistory>>['session']) => void | Promise<void>]>([
    ['ほかの画面へ移る', (session) => session.navigate(DESCRIPTIONS)],
    ['「戻る」', (session) => session.goBack()],
    ['はじめの画面へ戻る', (session) => session.showStart()],
    ['別の帳簿を開く', (session) => session.openBook(FOLDER_B)],
    ['同じ帳簿を開き直す', (session) => session.openBook(FOLDER_A)],
  ])('取り出す前に%sと、指定は残らない', async (_label, move) => {
    const { session } = await requestHistory(8)

    await move(session)

    expect(session.takeRequestedHistoryNo()).toBeNull()
  })

  it('取り出す前に「進む」と、指定は残らない', async () => {
    const { session } = await requestHistory(8)
    expect(session.takeRequestedHistoryNo()).toBe(8)
    session.navigate(DESCRIPTIONS)
    session.goBack()
    // 履歴の画面にいるまま指定すると、移動の履歴は変わらず、「進む」で摘要の画面へ移れる
    session.showVoucherHistory(3)
    expect(session.history.current.value).toBe(HISTORY)

    session.goForward()

    expect(session.history.current.value).toBe(DESCRIPTIONS)
    expect(session.takeRequestedHistoryNo()).toBeNull()
  })
})
