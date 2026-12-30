// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import type { LedgerStorage } from '../../src/storage/types'
import type { LedgerStore } from '../../src/stores/ledger'
import { click, clickableByName, hasClickable, mountApp, textOf } from './mountApp'
import { steppingClock } from './support'
import {
  OFFICE_FILE,
  OTHER_YEAR,
  alertTexts,
  clickAndSettle,
  closeYearFile,
  createFilledBook,
  createYearsStorage,
  deferred,
  expectSwitchedWithoutAlert,
  folderOf,
  hasFile,
  headerText,
  mainOf,
  mountBook,
  mountSwitchableYearsPage,
  mountYearsPage,
  openRow,
  openYearOf,
  openYearsPage,
  readYearIn,
  saveCashIncome,
  settle,
  setupWorkStore,
  textsOf,
  writeNextYearBook,
  writeSameOfficeBook,
  writeYearIn,
  yearFileOf,
  yearRow,
  yearRows,
} from './yearsPage'
import type { YearsStorage } from './yearsPage'

enableAutoUnmount(afterEach)

// Issue 旧#53 のうち、確定した年度の修正版と、年度の一覧（要件定義.md 6章、保存形式.md 1章・4.1・4.7・6章）。order の AC5 と、人の回答【1】【5】。
// 修正版は、同じ年度のフォルダの <年>-r<N>.json。元のその年の帳簿のファイルが変わらないことは、ファイルの文字列と、保存先への書き込みの記録で確かめる。

const YEAR = 2025
const FOLDER = folderOf(YEAR)
const ORIGINAL = yearFileOf(YEAR)
const R1 = `${YEAR}-r1.json`
const CLOSE = '確定する'
const REOPEN = '確定を解除'
const DUPLICATE = '複製して修正版を作る'
const NEXT_YEAR = `翌年（${YEAR + 1}年）を作成`
const MARK = '修正版'
const DEVICE_ID = 'd_aaaaaaaaaaaa'
const CLOSED_AT = '2026-01-08T10:00:00+09:00'

// 確定済みの2025年の帳簿を、保存先に用意する（まだ画面では開いていない）
async function prepareClosed(): Promise<YearsStorage> {
  const target = createYearsStorage()
  const work = await setupWorkStore(target.storage)
  await createFilledBook(work, { year: YEAR })
  await closeYearFile(target.inner, FOLDER, ORIGINAL, CLOSED_AT)
  return target
}

// 年度の画面を出す。出す直前の、元のその年の帳簿のファイルの文字列も返す
async function openClosed(target: YearsStorage) {
  const originalText = await target.storage.readText(FOLDER, ORIGINAL)
  const mounted = await mountYearsPage(target.storage, FOLDER)
  target.clearWrites()
  return { ...target, ...mounted, originalText }
}

type Opened = Awaited<ReturnType<typeof openClosed>>

// 「複製して修正版を作る」を押す。作った修正版を開くと出納帳が出る（要件定義.md 3章「開いた画面のタブ」）ので、メニューから年度の画面を出し直す
async function duplicate(opened: { wrapper: VueWrapper; store: LedgerStore }): Promise<void> {
  await clickAndSettle(opened.wrapper, opened.store, DUPLICATE)
  expect(textOf(mainOf(opened.wrapper).get('h1'))).toBe('出納帳')
  await openYearsPage(opened.wrapper)
}

// 確定済みの帳簿を開き、修正版を1つ作ったところまで進める
async function openRevision(): Promise<Opened> {
  const opened = await openClosed(await prepareClosed())
  await duplicate(opened)
  return opened
}

// 元のその年の帳簿のファイルと、そのバックアップの置き場所への、書き込み・削除
function writesToOriginal(opened: Opened): string[] {
  return opened.writesIn(FOLDER).filter((write) => write.endsWith(`:${ORIGINAL}`) || write.includes(`:backups/${YEAR}/`))
}

async function expectOriginalUntouched(opened: Opened): Promise<void> {
  expect(writesToOriginal(opened)).toEqual([])
  expect(await opened.storage.readText(FOLDER, ORIGINAL)).toBe(opened.originalText)
}

// 画面を閉じて、同じ保存先でアプリを起動し直す
async function restart(opened: { wrapper: VueWrapper; storage: LedgerStorage }) {
  opened.wrapper.unmount()
  const mounted = await mountApp(opened.storage, steppingClock(new Date('2026-01-11T09:30:00+09:00')).now)
  await flushPromises()
  return mounted
}

describe('確定した年度を複製して修正版を作る', () => {
  it('同じ年度のフォルダに <年>-r1.json を未確定で作り、履歴と伝票番号を写して、その修正版を開く', async () => {
    const opened = await openClosed(await prepareClosed())
    const original = await readYearIn(opened.storage, FOLDER, ORIGINAL)

    await duplicate(opened)

    const revision = await readYearIn(opened.storage, FOLDER, R1)
    expect(revision).toMatchObject({ status: 'open', closedAt: null, revisionOf: ORIGINAL, year: YEAR })
    expect(revision.history).toEqual(original.history)
    expect(revision.lastVoucherNo).toBe(original.lastVoucherNo)
    expect(revision.vouchers).toEqual(original.vouchers)
    expect(revision.accounts).toEqual(original.accounts)
    expect(revision.opening).toEqual(original.opening)
    // 開いているのは修正版
    expect(openYearOf(opened.store)).toMatchObject({ status: 'open', revisionOf: ORIGINAL })
    expect(opened.store.folder.value).toBe(FOLDER)
  })

  it('元のその年の帳簿のファイルは、確定したまま1バイトも変わらず、書き込みもしない', async () => {
    const opened = await openRevision()

    await expectOriginalUntouched(opened)
    expect((await readYearIn(opened.storage, FOLDER, ORIGINAL)).status).toBe('closed')
    expect(opened.writesIn(FOLDER)).toContain(`save:${R1}`)
  })

  it('1つめの修正版には、ヘッダーと年度の表に「修正版」の印を出す（元の帳簿を開いている間は、ヘッダーに出さない）', async () => {
    const opened = await openClosed(await prepareClosed())
    expect(headerText(opened.wrapper)).not.toContain(MARK)

    await duplicate(opened)

    expect(headerText(opened.wrapper)).toContain(MARK)
    expect(headerText(opened.wrapper)).not.toContain(`${MARK}1`)
    expect(yearRows(opened.wrapper).map((row) => row.label)).toEqual([`${YEAR}年${MARK}`, `${YEAR}年`])
  })

  it('番号は、その年の帳簿のファイルとバックアップのフォルダで使った番号の最大に1を足す。2つめからは、印に番号を付ける', async () => {
    const target = await prepareClosed()
    const original = await readYearIn(target.inner, FOLDER, ORIGINAL)
    await writeYearIn(target.inner, FOLDER, R1, { ...original, status: 'open', closedAt: null, revisionOf: ORIGINAL })
    // 2つめの修正版は、ファイルを消してあり、バックアップだけが残っている
    await target.inner.saveText(FOLDER, `backups/${YEAR}-r2/2026-01-02T100000-auto.json`, await target.inner.readText(FOLDER, R1), DEVICE_ID)
    const opened = await openClosed(target)
    const r1Text = await opened.storage.readText(FOLDER, R1)

    await duplicate(opened)

    expect(await hasFile(opened.storage, FOLDER, `${YEAR}-r3.json`)).toBe(true)
    expect(await hasFile(opened.storage, FOLDER, `${YEAR}-r2.json`)).toBe(false)
    expect(await opened.storage.readText(FOLDER, R1)).toBe(r1Text)
    expect(headerText(opened.wrapper)).toContain(`${MARK}3`)
    expect(yearRows(opened.wrapper).map((row) => row.label)).toEqual([`${YEAR}年${MARK}3`, `${YEAR}年${MARK}`, `${YEAR}年`])
    await expectOriginalUntouched(opened)
  })

  it('バックアップのフォルダだけに残っている番号も、使った番号に数える', async () => {
    const target = await prepareClosed()
    await target.inner.saveText(FOLDER, `backups/${YEAR}-r1/2026-01-02T100000-auto.json`, await target.inner.readText(FOLDER, ORIGINAL), DEVICE_ID)
    const opened = await openClosed(target)

    await duplicate(opened)

    expect(await hasFile(opened.storage, FOLDER, `${YEAR}-r2.json`)).toBe(true)
    expect(await hasFile(opened.storage, FOLDER, R1)).toBe(false)
  })

  it('小さい番号を使い回さず、別の年の修正版と、修正版の名前に似ているだけのファイル・フォルダは、番号に数えない', async () => {
    const target = await prepareClosed()
    const text = await target.inner.readText(FOLDER, ORIGINAL)
    // 1つめの修正版は、ファイルを消してあり、バックアップだけが残っている。ほかは、番号に数えない名前
    const others = [
      `backups/${YEAR}-r1/2026-01-02T100000-auto.json`,
      `${YEAR}-r5 2.json`,
      `${YEAR}-r7.json.tmp-${DEVICE_ID}`,
      '2024-r9.json',
      `${YEAR}-rx.json`,
      'backups/2024-r8/2026-01-02T100000-auto.json',
    ]
    for (const path of others) await target.inner.saveText(FOLDER, path, text, DEVICE_ID)
    const opened = await openClosed(target)
    const before = await textsOf(opened.storage, FOLDER, [OFFICE_FILE, ORIGINAL, ...others])

    await duplicate(opened)

    expect(await hasFile(opened.storage, FOLDER, `${YEAR}-r2.json`)).toBe(true)
    for (const no of [1, 6, 8, 10]) expect(await hasFile(opened.storage, FOLDER, `${YEAR}-r${no}.json`)).toBe(false)
    expect(openYearOf(opened.store).revisionOf).toBe(ORIGINAL)
    expect(await textsOf(opened.storage, FOLDER, [OFFICE_FILE, ORIGINAL, ...others])).toEqual(before)
  })

  it('修正版からさらに修正版を作っても、revisionOf は元のその年の帳簿のファイルの名前にする', async () => {
    const opened = await openRevision()
    await clickAndSettle(opened.wrapper, opened.store, CLOSE)
    const r1Text = await opened.storage.readText(FOLDER, R1)

    await duplicate(opened)

    const second = await readYearIn(opened.storage, FOLDER, `${YEAR}-r2.json`)
    expect(second).toMatchObject({ status: 'open', closedAt: null, revisionOf: ORIGINAL })
    expect(headerText(opened.wrapper)).toContain(`${MARK}2`)
    expect(await opened.storage.readText(FOLDER, R1)).toBe(r1Text)
    await expectOriginalUntouched(opened)
  })
})

describe('修正版を作れないとき・作るのをやめるとき', () => {
  it('修正版のファイルを書けなければ、赤い文で理由を出し、修正版を作らず、元の帳簿は確定済みのまま開いている', async () => {
    const opened = await openClosed(await prepareClosed())
    opened.hooks.beforeSave = async (folder, path) => {
      if (folder === FOLDER && path === R1) throw new Error('書き込めない')
    }

    await clickAndSettle(opened.wrapper, opened.store, DUPLICATE)

    expect(alertTexts(opened.wrapper)).toHaveLength(1)
    expect(await hasFile(opened.storage, FOLDER, R1)).toBe(false)
    expect(opened.store.openedYearFile.value).toBe(ORIGINAL)
    expect(openYearOf(opened.store)).toMatchObject({ status: 'closed', revisionOf: null })
    await expectOriginalUntouched(opened)
  })

  // 2025年の帳簿（未確定）と、切り替え先の帳簿を用意し、開く要求を受ける App で 2025年の年度の画面を出す
  async function mountSwitchable(options: { closed: boolean }) {
    const target = createYearsStorage()
    const work = await setupWorkStore(target.storage)
    await createFilledBook(work, { year: YEAR })
    if (options.closed) await closeYearFile(target.inner, FOLDER, ORIGINAL, CLOSED_AT)
    const mounted = await mountSwitchableYearsPage(target, work, FOLDER)
    return { target, mounted }
  }

  // 2025年の年度のフォルダに、修正版のファイル（<年>-r<N>.json）を書いていない
  function revisionWrites(target: YearsStorage): string[] {
    return target.writesIn(FOLDER).filter((write) => /-r\d+\.json$/.test(write))
  }

  it('確定の保存を待っている間に、開く要求で別の帳簿へ切り替わったら、元の年度のフォルダに修正版を書かず、赤い文も出さない', async () => {
    const { target, mounted } = await mountSwitchable({ closed: false })
    const read = deferred()
    const save = deferred()
    // 切り替え先を読んでいる間に「確定する」を押し、その保存を待たせる
    target.hooks.beforeRead = async (folder) => {
      if (folder === mounted.otherFolder) await read.promise
    }
    mounted.requestOpenOther()
    await flushPromises()
    target.hooks.beforeSave = async (folder, path) => {
      if (folder === FOLDER && path === ORIGINAL) await save.promise
    }
    await click(clickableByName(mainOf(mounted.wrapper), CLOSE))
    // 切り替え先を読み終え、切り替えの前の保存の待ちに入ってから、「複製して修正版を作る」を押す
    target.hooks.beforeRead = null
    read.release()
    await flushPromises()
    await click(clickableByName(mainOf(mounted.wrapper), DUPLICATE))
    target.hooks.beforeSave = null
    save.release()
    await vi.waitFor(() => expect(mounted.store.folder.value).toBe(mounted.otherFolder))
    await settle(mounted.store)

    expect(revisionWrites(target)).toEqual([])
    expect(await hasFile(target.storage, FOLDER, `${OTHER_YEAR}-r1.json`)).toBe(false)
    expect(await hasFile(target.storage, FOLDER, R1)).toBe(false)
    await expectSwitchedWithoutAlert(mounted)
  })

  it('年度のフォルダの中を見ている間に、開く要求で別の帳簿へ切り替わったら、修正版を書かず、赤い文も出さない', async () => {
    const { target, mounted } = await mountSwitchable({ closed: true })
    const list = deferred()
    target.hooks.beforeListDir = async (folder, path) => {
      if (folder === FOLDER && path === 'backups') await list.promise
    }

    await click(clickableByName(mainOf(mounted.wrapper), DUPLICATE))
    mounted.requestOpenOther()
    await vi.waitFor(() => expect(mounted.store.folder.value).toBe(mounted.otherFolder))
    target.hooks.beforeListDir = null
    list.release()
    await settle(mounted.store)

    expect(revisionWrites(target)).toEqual([])
    expect(await hasFile(target.storage, FOLDER, R1)).toBe(false)
    await expectSwitchedWithoutAlert(mounted)
  })
})

describe('修正版を開いている間', () => {
  it('入力・取り消し・やり直し・確定・確定の解除をしても、元のその年の帳簿のファイルは1バイトも変わらず、保存先は修正版のファイル', async () => {
    const opened = await openRevision()

    saveCashIncome(opened.store, 700, '修正版で足した売上', '8/1')
    await settle(opened.store)
    await expectOriginalUntouched(opened)
    expect((await readYearIn(opened.storage, FOLDER, R1)).vouchers).toHaveLength(3)

    opened.store.undo()
    await settle(opened.store)
    await expectOriginalUntouched(opened)
    expect((await readYearIn(opened.storage, FOLDER, R1)).vouchers).toHaveLength(2)

    opened.store.redo()
    await settle(opened.store)
    await expectOriginalUntouched(opened)

    await clickAndSettle(opened.wrapper, opened.store, CLOSE)
    await expectOriginalUntouched(opened)
    expect((await readYearIn(opened.storage, FOLDER, R1)).status).toBe('closed')

    await clickAndSettle(opened.wrapper, opened.store, REOPEN)
    await expectOriginalUntouched(opened)
    expect((await readYearIn(opened.storage, FOLDER, R1)).status).toBe('open')
    expect((await readYearIn(opened.storage, FOLDER, ORIGINAL)).vouchers).toHaveLength(2)
  })

  it('確定・解除の直前のバックアップは、修正版のバックアップの置き場所（backups/<年>-r1/）に書く', async () => {
    const opened = await openRevision()
    opened.clearWrites()

    await clickAndSettle(opened.wrapper, opened.store, CLOSE)
    await clickAndSettle(opened.wrapper, opened.store, REOPEN)

    const backups = opened.writesIn(FOLDER).filter((write) => write.startsWith('save:backups/') && !write.startsWith('save:backups/office/'))
    expect(backups).toHaveLength(2)
    // 同じ1秒に、開いたときの自動の分も取っているので、名前に番号が付くことがある
    for (const backup of backups) expect(backup).toMatch(new RegExp(`^save:backups/${YEAR}-r1/[^/]+-auto(-\\d+)?\\.json$`))
  })

  it('外で変わっていないかの読み直しでも、修正版のファイルを読む（元の帳簿の内容に戻らない）', async () => {
    const opened = await openRevision()
    saveCashIncome(opened.store, 700, '修正版で足した売上', '8/1')
    await settle(opened.store)

    await opened.session.openBook(FOLDER)
    await settle(opened.store)

    expect(openYearOf(opened.store).revisionOf).toBe(ORIGINAL)
    expect(openYearOf(opened.store).vouchers).toHaveLength(3)
    await expectOriginalUntouched(opened)
  })

  it('元の年度の名前で修正版の内容を開いても、翌年のフォルダを作る前に断る', async () => {
    const target = await prepareClosed()
    const year = await readYearIn(target.inner, FOLDER, ORIGINAL)
    await writeYearIn(target.inner, FOLDER, ORIGINAL, { ...year, status: 'open', closedAt: null, revisionOf: ORIGINAL })
    const { wrapper, store } = await mountYearsPage(target.storage, FOLDER)
    expect(openYearOf(store).revisionOf).toBe(ORIGINAL)
    const createFolder = vi.spyOn(target.storage, 'createYearFolder').mockResolvedValue(null)

    expect(await store.createNextYear()).toMatchObject({ ok: false })
    expect(createFolder).not.toHaveBeenCalled()
    expect(hasClickable(mainOf(wrapper), NEXT_YEAR)).toBe(false)
  })

  it('「翌年を作成」を出さない（元の帳簿を開いている間は出す）', async () => {
    const opened = await openClosed(await prepareClosed())
    expect(hasClickable(mainOf(opened.wrapper), NEXT_YEAR)).toBe(true)

    await duplicate(opened)

    expect(hasClickable(mainOf(opened.wrapper), NEXT_YEAR)).toBe(false)
  })
})

describe('修正版を開いたまま、アプリを起動し直す', () => {
  it('最後に開いていた修正版が開く', async () => {
    const opened = await openRevision()

    const again = await restart(opened)

    expect(openYearOf(again.store).revisionOf).toBe(ORIGINAL)
    expect(headerText(again.wrapper)).toContain(MARK)
    saveCashIncome(again.store, 700, '起動し直してから足した売上', '8/1')
    await settle(again.store)
    await expectOriginalUntouched(opened)
    expect((await readYearIn(opened.storage, FOLDER, R1)).vouchers).toHaveLength(3)
  })

  it('別の画面へ移ってから起動し直しても、修正版が開く', async () => {
    const opened = await openRevision()
    await click(clickableByName(opened.wrapper.get('nav'), '仕訳日記帳'))
    await settle(opened.store)

    const again = await restart(opened)

    expect(openYearOf(again.store).revisionOf).toBe(ORIGINAL)
    expect(headerText(again.wrapper)).toContain(MARK)
  })

  it('開いたファイルの名前が設定に無ければ、これまでどおり元のその年の帳簿のファイルを開く', async () => {
    const opened = await openRevision()
    // 見ていた画面だけを覚えている、これまでの形の設定（開いたその年の帳簿のファイルの名前の項目が無い）にする
    const settings = JSON.parse((await opened.storage.readSettings()) ?? '')
    await opened.storage.writeSettings(JSON.stringify({ ...settings, books: { [FOLDER]: { page: 'cashbook' } } }))

    const again = await restart(opened)

    expect(openYearOf(again.store)).toMatchObject({ revisionOf: null, status: 'closed' })
    expect(headerText(again.wrapper)).not.toContain(MARK)
  })
})

describe('年度の一覧', () => {
  it('同じ年度のフォルダの修正版と元の年度を出し、確定などのボタンは、開いている行にだけ出す', async () => {
    const opened = await openRevision()

    const rows = yearRows(opened.wrapper)
    expect(rows.map((row) => row.label)).toEqual([`${YEAR}年${MARK}`, `${YEAR}年`])
    expect(rows[0]).toMatchObject({ status: '未確定', voucherCount: '2', actions: [`${YEAR}年${MARK}を開く`, CLOSE] })
    expect(rows[1]).toMatchObject({ status: '確定済み', voucherCount: '2', actions: [`${YEAR}年を開く`] })
  })

  it('元の年度の行の「開く」で、元の帳簿が開き、ボタンの出る行が移る。どのファイルも書き換えない', async () => {
    const opened = await openRevision()
    const texts = await textsOf(opened.storage, FOLDER, [OFFICE_FILE, ORIGINAL, R1])
    opened.clearWrites()

    await openRow(opened.wrapper, `${YEAR}年`)
    await settle(opened.store)
    await openYearsPage(opened.wrapper)

    expect(openYearOf(opened.store)).toMatchObject({ revisionOf: null, status: 'closed' })
    expect(headerText(opened.wrapper)).not.toContain(MARK)
    expect(yearRow(opened.wrapper, `${YEAR}年`).actions).toEqual([`${YEAR}年を開く`, REOPEN, DUPLICATE])
    expect(yearRow(opened.wrapper, `${YEAR}年${MARK}`).actions).toEqual([`${YEAR}年${MARK}を開く`])
    // 切り替えるときに取る、修正版のその日の自動のバックアップ（backups/ の中）は数えない
    expect(opened.bookWritesIn(FOLDER)).toEqual([])
    expect(await textsOf(opened.storage, FOLDER, [OFFICE_FILE, ORIGINAL, R1])).toEqual(texts)
  })

  // 2025年（確定済みではない）→ 2026年（opening.from で 2025年を指す）。2026年の帳簿を開く
  async function openNextYear() {
    const target = createYearsStorage()
    const work = await setupWorkStore(target.storage)
    await createFilledBook(work, { year: YEAR })
    const nextFolder = await writeNextYearBook(target, FOLDER, YEAR)
    return { target, work, nextFolder }
  }

  it('opening.from でたどれる前の年を出し、行は年の新しい順に並べる。ほかの行は「開く」だけ', async () => {
    const { target, nextFolder } = await openNextYear()

    const mounted = await mountYearsPage(target.storage, nextFolder)

    const rows = yearRows(mounted.wrapper)
    expect(rows.map((row) => row.label)).toEqual([`${YEAR + 1}年`, `${YEAR}年`])
    expect(rows[1]).toMatchObject({ status: '未確定', voucherCount: '2', income: '5,000', actions: [`${YEAR}年を開く`] })
  })

  it('最近開いた帳簿のうち、同じ事業所のものだけを出す（別の事業所の帳簿は出さない）', async () => {
    const { target, work, nextFolder } = await openNextYear()
    const olderFolder = await writeSameOfficeBook(target, FOLDER, YEAR, 2024)
    const otherFolder = await createFilledBook(work, { year: 2023, officeName: '架空の第二事業所' })
    const mounted = await mountBook(target.storage, olderFolder)
    await mounted.session.openBook(otherFolder)
    await mounted.session.openBook(nextFolder)
    await flushPromises()

    await openYearsPage(mounted.wrapper)

    expect(yearRows(mounted.wrapper).map((row) => row.label)).toEqual([`${YEAR + 1}年`, `${YEAR}年`, '2024年'])
  })

  it('前の年の行の「開く」で、その年の帳簿が開く', async () => {
    const { target, nextFolder } = await openNextYear()
    const mounted = await mountYearsPage(target.storage, nextFolder)
    target.clearWrites()

    await openRow(mounted.wrapper, `${YEAR}年`)
    await settle(mounted.store)

    expect(mounted.store.folder.value).toBe(FOLDER)
    expect(openYearOf(mounted.store).year).toBe(YEAR)
    // 書くのは、開いている間の印だけ（開いた帳簿に書き、切り替える前の帳簿から消す。保存形式.md 7章）
    const lock = `locks/${mounted.store.settings.value?.deviceId}.json`
    expect(target.writesIn(FOLDER)).toEqual([`save:${lock}`])
    expect(target.writesIn(nextFolder)).toEqual([`removeFile:${lock}`])
  })

  it('読めないその年の帳簿のファイルがあっても画面は開け、その年度は行を出して、仕訳と所得金額を空にする。ファイルは変えない', async () => {
    const { target, nextFolder } = await openNextYear()
    const broken = '{ 壊れた中身'
    await target.inner.saveText(FOLDER, ORIGINAL, broken, DEVICE_ID)
    target.clearWrites()

    const mounted = await mountYearsPage(target.storage, nextFolder)

    const rows = yearRows(mounted.wrapper)
    expect(rows.map((row) => row.label)).toEqual([`${YEAR + 1}年`, `${YEAR}年`])
    expect(rows[1]).toMatchObject({ voucherCount: '', income: '' })
    expect(rows[0].actions).toEqual([`${YEAR + 1}年を開く`, CLOSE])
    expect(await target.storage.readText(FOLDER, ORIGINAL)).toBe(broken)
    expect(target.writesIn(FOLDER)).toEqual([])
  })

  it('読めない修正版のファイルがあっても画面は開け、その修正版は行を出して、仕訳と所得金額を空にする', async () => {
    const target = await prepareClosed()
    const broken = '{ 壊れた中身'
    await target.inner.saveText(FOLDER, R1, broken, DEVICE_ID)

    const opened = await openClosed(target)

    const rows = yearRows(opened.wrapper)
    expect(rows.map((row) => row.label)).toEqual([`${YEAR}年${MARK}`, `${YEAR}年`])
    expect(rows[0]).toMatchObject({ voucherCount: '', income: '' })
    expect(await opened.storage.readText(FOLDER, R1)).toBe(broken)
    expect(opened.writesIn(FOLDER)).toEqual([])
  })
})
