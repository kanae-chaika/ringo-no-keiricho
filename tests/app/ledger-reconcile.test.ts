import { describe, expect, it, vi } from 'vitest'
import { parseOfficeFile, parseYearFile, serializeYearFile } from '@core/io'
import type { Account, OfficeFile, YearFile } from '@core/model'
import { asClosedYear } from '../fixtures/closedYear'
import type { LedgerStorage } from '../../src/storage/types'
import type { LedgerStore } from '../../src/stores/ledger'
import { withoutOpening } from '../fixtures/accountLists'
import { V1_ADDED_ACCOUNT, V1_YEAR, createVersion1Office, createVersion1Year, toFileText } from '../fixtures/version1Book'
import { ACCOUNT, TEST_YEAR, createTestStorage, setupStore } from './support'

// 年度のファイルと office.json の勘定科目が食い違った帳簿を、開くときに合わせる（保存形式.md 4.2）。
// 合わせたあとの中身の計算は core（tests/ledger-reconcile-accounts.test.ts）で確かめ、ここでは、開いた画面の値・保存する時期・履歴・取り消しを確かめる。

const OFFICE_NAME = '架空の事業所'
const OFFICE_FILE = 'office.json'
const YEAR_FILE = `${TEST_YEAR}.json`

// 2つのファイルに書いてある文字列
type Texts = { office: string; year: string }

function parsedOffice(text: string): OfficeFile {
  const result = parseOfficeFile(text)
  if (!result.ok) throw new Error(`office.json が検査に通らない: ${JSON.stringify(result.issues)}`)
  return result.value
}

function parsedYear(text: string): YearFile {
  const result = parseYearFile(text)
  if (!result.ok) throw new Error(`年度のファイルが検査に通らない: ${JSON.stringify(result.issues)}`)
  return result.value
}

async function readTexts(storage: LedgerStorage, folder: string): Promise<Texts> {
  return { office: await storage.readText(folder, OFFICE_FILE), year: await storage.readText(folder, YEAR_FILE) }
}

async function writeTexts(storage: LedgerStorage, folder: string, texts: Texts): Promise<void> {
  await storage.saveText(folder, OFFICE_FILE, texts.office, 'd_aaaaaaaaaaaa')
  await storage.saveText(folder, YEAR_FILE, texts.year, 'd_aaaaaaaaaaaa')
}

function openOffice(store: LedgerStore): OfficeFile {
  if (store.office.value === null) throw new Error('帳簿を開いていない')
  return store.office.value
}

function openYear(store: LedgerStore): YearFile {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
}

function accountId(store: LedgerStore, name: string): string {
  const found = openYear(store).accounts.find((account) => account.name === name)
  if (found === undefined) throw new Error(`勘定科目「${name}」がない`)
  return found.id
}

function subAccountId(store: LedgerStore, name: string): string {
  const found = openYear(store)
    .accounts.flatMap((account) => account.subAccounts)
    .find((sub) => sub.name === name)
  if (found === undefined) throw new Error(`補助科目「${name}」がない`)
  return found.id
}

type Change = (store: LedgerStore) => { ok: boolean }

const addAccount: Change = (store) =>
  store.changeAccounts({ type: 'addAccount', category: 'cash', name: '架空の電子マネー', kana: 'DENSHI', opening: 700, formLine: null })
const renameAccount: Change = (store) => store.changeAccounts({ type: 'rename', id: ACCOUNT.supplies, name: '架空の消耗品' })

function addBank(store: LedgerStore, name: string, kana: string, opening: number): { ok: boolean } {
  return store.changeAccounts({ type: 'addSubAccount', accountId: accountId(store, '普通預金'), name, kana, opening })
}

// 現金のタブで、相手科目を消耗品費にした、そろった支出の行を保存する（年度のファイルだけが変わる）
function saveCashExpense(store: LedgerStore, text: string): void {
  const tab = { accountId: ACCOUNT.cash, subAccountId: null, accountName: '現金', subAccountName: null }
  const input = { dateInput: '5/3', counterpartAccountId: ACCOUNT.supplies, subAccountId: null, text, incomeInput: '', expenseInput: '1280', businessPercentInput: null }
  if (store.saveCashbookRow({ voucherId: null, tab, input }) === null) throw new Error('伝票を保存できなかった')
}

// 摘要を1つ足す（office.json だけが変わる）
function addDescription(store: LedgerStore): void {
  store.applyChange('office', (file) => ({ ...file, descriptions: [...file.descriptions, { id: 't_aaaaaaaaaaa1', text: '架空の摘要', kana: 'TEKIYOU' }] }))
}

// 書き込みと、閉じる・終わる要求を受ける口を覚える保存先
function recordingStorage(inner: LedgerStorage) {
  const saves: { folder: string; path: string; text: string }[] = []
  const closeHandlers: (() => Promise<boolean>)[] = []
  const terminateHandlers: (() => Promise<void>)[] = []
  const storage: LedgerStorage = {
    ...inner,
    async saveText(folder, path, text, deviceId) {
      await inner.saveText(folder, path, text, deviceId)
      saves.push({ folder, path, text })
    },
    onCloseRequested(handler) {
      closeHandlers.push(handler)
      return () => {}
    },
    onTerminateRequested(handler) {
      terminateHandlers.push(handler)
      return () => {}
    },
  }
  return {
    storage,
    saves,
    // 帳簿のファイル（backups/ と locks/ の外）へ書いた順の名前。開いたときに取る自動のバックアップ（backups/ の中。保存形式.md 6章）と、
    // 開いている間の印（locks/ の中。7章）は、帳簿のファイルではないので数えない
    savedPaths: (folder: string) => saves.filter((save) => save.folder === folder && !save.path.startsWith('backups/') && !save.path.startsWith('locks/')).map((save) => save.path),
    requestClose: async () => {
      for (const handler of closeHandlers) await handler()
    },
    requestTerminate: async () => {
      for (const handler of terminateHandlers) await handler()
    },
  }
}

// 2つのファイルの勘定科目が同じ帳簿を作る。
//   現金 開始残高 35,000 / 普通預金 1,000（A銀行 800・B銀行 200）/ ネット銀行 500 / 伝票1件（消耗品費 1,280 を現金で）
async function setupLedger() {
  const { storage, store } = await setupStore()
  const created = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })
  if (!created.ok) throw new Error('帳簿を作れなかった')
  const { folder } = created
  const opened = await store.openLedger(folder)
  if (!opened.ok) throw new Error('作った帳簿を開けなかった')
  const prepared = [
    store.changeAccounts({ type: 'setOpening', id: ACCOUNT.cash, opening: 35000 }),
    addBank(store, 'A銀行', 'AGINKOU', 800),
    addBank(store, 'B銀行', 'BGINKOU', 200),
    // 補助科目を足しても勘定科目の開始残高は変わらないので、普通預金の開始残高は別に入れる（Issue 旧#27）
    store.changeAccounts({ type: 'setOpening', id: accountId(store, '普通預金'), opening: 1000 }),
    store.changeAccounts({ type: 'addAccount', category: 'cash', name: 'ネット銀行', kana: 'NETTOGINKOU', opening: 500, formLine: null }),
  ]
  if (prepared.some((result) => !result.ok)) throw new Error('勘定科目を用意できなかった')
  saveCashExpense(store, '架空の封筒')
  await store.flushSaves()
  const before = await readTexts(storage, folder)

  // before の帳簿に change を入れて保存したあとの、2つのファイル。保存先は before に戻す
  async function textsAfter(change: Change): Promise<Texts> {
    const reopened = await store.openLedger(folder)
    if (!reopened.ok) throw new Error(`開き直せなかった: ${JSON.stringify(reopened)}`)
    if (!change(store).ok) throw new Error('勘定科目の変更を断られた')
    await store.flushSaves()
    const after = await readTexts(storage, folder)
    await writeTexts(storage, folder, before)
    return after
  }

  return { storage, folder, before, textsAfter }
}

type Newer = 'office' | 'year'

// change を、片方のファイルだけに入れた帳簿（もう片方は、変える前のまま）
async function setupOneSided(newer: Newer, change: Change) {
  const ledger = await setupLedger()
  const after = await ledger.textsAfter(change)
  const texts: Texts = newer === 'office' ? { office: after.office, year: ledger.before.year } : { office: ledger.before.office, year: after.year }
  await writeTexts(ledger.storage, ledger.folder, texts)
  return { storage: ledger.storage, folder: ledger.folder, texts }
}

// アプリを起動し直したときと同じく、新しい store で開く。
async function openAgain(inner: LedgerStorage, folder: string) {
  const recorder = recordingStorage(inner)
  const { store } = await setupStore({ storage: recorder.storage })
  expect(await store.openLedger(folder)).toEqual({ ok: true })
  await store.flushSaves()
  return { ...recorder, store }
}

function expectReconciled(store: LedgerStore): void {
  expect(openYear(store).accounts.map(withoutOpening)).toEqual(openOffice(store).accounts)
}

// 勘定科目・補助科目の ID ごとの開始残高
function openingsOf(year: YearFile): Record<string, number> {
  return Object.fromEntries(year.accounts.flatMap((account) => [account, ...account.subAccounts]).map(({ id, opening }) => [id, opening]))
}

function officeNamesOf(office: OfficeFile): Record<string, string> {
  return Object.fromEntries(office.accounts.flatMap((account) => [account, ...account.subAccounts]).map(({ id, name }) => [id, name]))
}

function autoEntries(year: YearFile) {
  return year.history.filter((entry) => entry.cause === 'auto')
}

const NEWER: [string, Newer][] = [
  ['office.json', 'office'],
  ['年度のファイル', 'year'],
]

describe('片方のファイルだけが新しい帳簿を開く', () => {
  const changes: [string, Change][] = [
    ['勘定科目の追加', addAccount],
    ['勘定科目の名前の変更', renameAccount],
    ['勘定科目の削除', (store) => store.changeAccounts({ type: 'delete', id: accountId(store, 'ネット銀行') })],
    ['補助科目の追加', (store) => addBank(store, 'C銀行', 'CGINKOU', 300)],
    ['補助科目の名前の変更', (store) => store.changeAccounts({ type: 'rename', id: subAccountId(store, 'A銀行'), name: '架空のA銀行' })],
    ['補助科目の削除', (store) => store.changeAccounts({ type: 'delete', id: subAccountId(store, 'B銀行') })],
  ]
  const cases = NEWER.flatMap(([fileName, newer]) => changes.map(([label, change]) => [label, fileName, newer, change] as const))

  it.each(cases)('%sが%sだけにあっても、合わせた内容で開け、伝票と開始残高は変わらず、ファイルも変わらない', async (_label, _fileName, newer, change) => {
    const { storage, folder, texts } = await setupOneSided(newer, change)

    const { store, savedPaths } = await openAgain(storage, folder)

    const readOffice = parsedOffice(texts.office)
    const readYear = parsedYear(texts.year)
    expectReconciled(store)
    // office.json にあるものの名前は、office.json のまま
    expect(officeNamesOf(openOffice(store))).toMatchObject(officeNamesOf(readOffice))
    // 年度にしか無いものは残り、office.json にしか無いものは開始残高0円で入る
    const addedOpenings = Object.fromEntries(Object.keys(officeNamesOf(readOffice)).map((id) => [id, 0]))
    expect(openingsOf(openYear(store))).toEqual({ ...addedOpenings, ...openingsOf(readYear) })
    expect(openYear(store).vouchers).toEqual(readYear.vouchers)
    expect(savedPaths(folder)).toEqual([])
    expect(await readTexts(storage, folder)).toEqual(texts)
  })
})

describe('合わせずに、読んだ内容のまま開く帳簿', () => {
  it('合わせると別の ID で同じ名前が重なるときは、読んだ内容のまま開け、次の変更では変えたファイルだけを保存する', async () => {
    const { storage, folder, textsAfter } = await setupLedger()
    const { office } = await textsAfter((store) => store.changeAccounts({ type: 'rename', id: accountId(store, '小口現金'), name: '架空の電子マネー' }))
    const { year } = await textsAfter(addAccount)
    await writeTexts(storage, folder, { office, year })

    const { store, savedPaths } = await openAgain(storage, folder)

    expect(store.office.value).toEqual(parsedOffice(office))
    expect(store.year.value).toEqual(parsedYear(year))
    expect(savedPaths(folder)).toEqual([])

    saveCashExpense(store, '架空の付せん')
    await store.flushSaves()

    expect(store.saveError.value).toBeNull()
    expect(savedPaths(folder)).toEqual([YEAR_FILE])
  })

  it('年度だけにある勘定科目の移動は年度だけに保存し、取り消しとやり直しができる', async () => {
    const { storage, folder, textsAfter } = await setupLedger()
    const { office } = await textsAfter((store) => store.changeAccounts({ type: 'rename', id: accountId(store, '小口現金'), name: '架空の電子マネー' }))
    const { year } = await textsAfter(addAccount)
    await writeTexts(storage, folder, { office, year })
    const { store, savedPaths } = await openAgain(storage, folder)
    const original = parsedYear(year).accounts
    const id = accountId(store, '架空の電子マネー')
    expect(openOffice(store).accounts.some((account) => account.id === id)).toBe(false)
    expect(openYear(store).accounts).toEqual(original)
    expect(savedPaths(folder)).toEqual([])

    expect(store.changeAccounts({ type: 'move', accountId: null, id, targetId: ACCOUNT.cash, position: 'before' })).toEqual({ ok: true })
    await store.flushSaves()
    const movedIds = [id, ...original.filter((account) => account.id !== id).map((account) => account.id)]
    const saved = await readTexts(storage, folder)
    expect(parsedYear(saved.year).accounts.map((account) => account.id)).toEqual(movedIds)
    expect(saved.office).toBe(office)
    expect(savedPaths(folder)).toEqual([YEAR_FILE])

    await store.undo()
    await store.flushSaves()
    expect(openYear(store).accounts).toEqual(original)
    expect(store.canUndo.value).toBe(false)
    expect(parsedYear((await readTexts(storage, folder)).year).accounts).toEqual(original)

    await store.redo()
    await store.flushSaves()
    expect(savedPaths(folder)).toEqual([YEAR_FILE, YEAR_FILE, YEAR_FILE])
    const { store: reopened } = await openAgain(storage, folder)
    expect(openYear(reopened).accounts.map((account) => account.id)).toEqual(movedIds)
    expect((await readTexts(storage, folder)).office).toBe(office)
  })

  it.each([
    ['移動元', 'C銀行', 'B銀行', 'before'],
    ['移動先', 'B銀行', 'C銀行', 'after'],
  ] as const)('補助科目の%sが年度だけにあるときも、年度だけに並びを保存し、取り消しと再読込ができる', async (_label, source, target, position) => {
    const { storage, folder, textsAfter } = await setupLedger()
    const { office } = await textsAfter((store) => store.changeAccounts({ type: 'rename', id: subAccountId(store, 'A銀行'), name: 'C銀行' }))
    const { year } = await textsAfter((store) => addBank(store, 'C銀行', 'CGINKOU', 300))
    await writeTexts(storage, folder, { office, year })

    const { store, savedPaths } = await openAgain(storage, folder)
    const original = parsedYear(year).accounts
    const officeAccounts = parsedOffice(office).accounts
    expect(openOffice(store).accounts).toEqual(officeAccounts)
    expect(openYear(store).accounts).toEqual(original)
    expect(savedPaths(folder)).toEqual([])
    const parentId = accountId(store, '普通預金')
    const parent = original.find(({ id }) => id === parentId)
    if (parent === undefined) throw new Error('年度のファイルに普通預金がない')
    const [a, b, c] = parent.subAccounts
    expect(parent.subAccounts.map(({ name }) => name)).toEqual(['A銀行', 'B銀行', 'C銀行'])
    expect(officeNamesOf(openOffice(store))).not.toHaveProperty(c.id)
    const moved = original.map((account) => account.id === parentId ? { ...account, subAccounts: [a, c, b] } : account)

    expect(store.changeAccounts({
      type: 'move', accountId: parentId, id: subAccountId(store, source), targetId: subAccountId(store, target), position,
    })).toEqual({ ok: true })
    await store.flushSaves()
    const saved = await readTexts(storage, folder)
    expect(openYear(store).accounts).toEqual(moved)
    expect(parsedYear(saved.year).accounts).toEqual(moved)
    expect(saved.office).toBe(office)
    expect(savedPaths(folder)).toEqual([YEAR_FILE])

    await store.undo()
    await store.flushSaves()
    const undone = await readTexts(storage, folder)
    expect(openYear(store).accounts).toEqual(original)
    expect(parsedYear(undone.year).accounts).toEqual(original)
    expect(undone.office).toBe(office)
    expect(store.canUndo.value).toBe(false)

    await store.redo()
    await store.flushSaves()
    expect(savedPaths(folder)).toEqual([YEAR_FILE, YEAR_FILE, YEAR_FILE])
    const reopened = await openAgain(storage, folder)
    expect(openYear(reopened.store).accounts).toEqual(moved)
    expect(openOffice(reopened.store).accounts).toEqual(officeAccounts)
    expect(reopened.savedPaths(folder)).toEqual([])
    expect((await readTexts(storage, folder)).office).toBe(office)
  })

  it.each(NEWER)('確定済みの年度は、%sだけが新しくても、どちらのファイルの内容も合わせない', async (_fileName, newer) => {
    const { storage, folder, texts } = await setupOneSided(newer, addAccount)
    const closedYear = asClosedYear(parsedYear(texts.year), '2027-03-01T10:00:00+09:00')
    const closedText = serializeYearFile(closedYear)
    if (!closedText.ok) throw new Error('確定した年度のファイルを書き出せない')
    const closedTexts = { office: texts.office, year: closedText.value }
    await writeTexts(storage, folder, closedTexts)

    const { store } = await openAgain(storage, folder)

    expect(store.office.value).toEqual(parsedOffice(closedTexts.office))
    expect(store.year.value).toEqual(parsedYear(closedTexts.year))
    expect(await readTexts(storage, folder)).toEqual(closedTexts)
  })
})

describe('変更せずに離れる', () => {
  type Opened = Awaited<ReturnType<typeof openAgain>> & { folder: string }

  async function createAndOpenOther({ store }: Opened): Promise<string> {
    const created = await store.createLedger({ name: '架空の第二事業所', filing: 'blue', year: TEST_YEAR })
    if (!created.ok) throw new Error('別の帳簿を作れなかった')
    expect(await store.openLedger(created.folder)).toEqual({ ok: true })
    return created.folder
  }

  const leavings: [string, (opened: Opened) => Promise<unknown>][] = [
    ['ウインドウを閉じる', ({ store, requestClose }) => {
      store.onCloseRequested(() => {})
      return requestClose()
    }],
    ['アプリを終わる', ({ requestTerminate }) => requestTerminate()],
    ['別の帳簿に切り替える', createAndOpenOther],
    ['同じ帳簿を開き直す', ({ store, folder }) => store.openLedger(folder)],
    ['最近開いた帳簿の履歴を消す', ({ store }) => store.clearRecentBooks()],
  ]

  it.each(leavings)('合わせて開いたあと、変更せずに%sときは、どちらのファイルも書かない', async (_label, leave) => {
    const { storage, folder, texts } = await setupOneSided('office', renameAccount)
    const opened = await openAgain(storage, folder)
    expectReconciled(opened.store)

    await leave({ ...opened, folder })
    await opened.store.flushSaves()

    // 離れるときに取る、その日の自動のバックアップ（backups/ の中）は、帳簿のファイルではないので数えない
    expect(opened.savedPaths(folder)).toEqual([])
    expect(await readTexts(storage, folder)).toEqual(texts)
  })

  it('食い違いの無い別の帳簿に切り替えたあとの変更では、その帳簿の変えたファイルだけを保存する', async () => {
    const { storage, folder } = await setupOneSided('office', renameAccount)
    const opened = await openAgain(storage, folder)
    expectReconciled(opened.store)
    const otherFolder = await createAndOpenOther({ ...opened, folder })
    opened.saves.length = 0

    saveCashExpense(opened.store, '架空の付せん')
    await opened.store.flushSaves()

    expect(opened.saves.map((save) => [save.folder, save.path])).toEqual([[otherFolder, YEAR_FILE]])
  })
})

describe('合わせて開いたあとに、利用者が変更する', () => {
  const userChanges: [string, (store: LedgerStore) => void][] = [
    ['年度のファイルだけ', (store) => saveCashExpense(store, '架空の付せん')],
    ['office.json だけ', addDescription],
  ]
  const cases = NEWER.flatMap(([fileName, newer]) => userChanges.map(([label, change]) => [fileName, label, newer, change] as const))

  it.each(cases)('%sだけが新しい帳簿で%sを変えても、合わせた2つのファイルを保存し、もう一度開くと食い違いが無い', async (_fileName, _label, newer, change) => {
    const { storage, folder, texts } = await setupOneSided(newer, renameAccount)
    const { store, savedPaths } = await openAgain(storage, folder)

    change(store)
    await store.flushSaves()

    expect([...savedPaths(folder)].sort()).toEqual([YEAR_FILE, OFFICE_FILE])
    const saved = await readTexts(storage, folder)
    const office = parsedOffice(saved.office)
    const year = parsedYear(saved.year)
    expect(year.accounts.map(withoutOpening)).toEqual(office.accounts)
    expect(office.revision).toBe(parsedOffice(texts.office).revision + 1)
    expect(year.revision).toBe(parsedYear(texts.year).revision + 1)
    // 履歴は、年度のファイルの名前が office.json の名前に変わった1件だけが増える
    const nameIn = (accounts: readonly Account[]) => accounts.find((account) => account.id === ACCOUNT.supplies)?.name
    expect(year.history.slice(0, -1)).toEqual(parsedYear(texts.year).history)
    expect(year.history.at(-1)).toMatchObject({
      target: 'account',
      action: 'edit',
      cause: 'auto',
      batch: null,
      id: ACCOUNT.supplies,
      before: { name: nameIn(parsedYear(texts.year).accounts) },
      after: { name: nameIn(parsedOffice(texts.office).accounts) },
    })

    const reopened = await openAgain(storage, folder)

    expect(reopened.store.office.value).toEqual(office)
    expect(reopened.store.year.value).toEqual(year)
    expect(reopened.savedPaths(folder)).toEqual([])
    expect(await readTexts(storage, folder)).toEqual(saved)
  })

  it('合わせた内容を保存したあとの変更では、変えたファイルだけを保存する', async () => {
    const { storage, folder } = await setupOneSided('office', renameAccount)
    const { store, saves, savedPaths } = await openAgain(storage, folder)
    saveCashExpense(store, '架空の付せん')
    await store.flushSaves()
    expectReconciled(store)
    expect(autoEntries(openYear(store))).toHaveLength(1)
    saves.length = 0

    saveCashExpense(store, '架空のノート')
    await store.flushSaves()

    expect(savedPaths(folder)).toEqual([YEAR_FILE])
  })

  it('変更せずに何度か開き直してから変更しても、名前の変更の履歴は1件だけ入る', async () => {
    const { storage, folder } = await setupOneSided('office', renameAccount)
    const { store } = await openAgain(storage, folder)
    expect(await store.openLedger(folder)).toEqual({ ok: true })
    expect(await store.openLedger(folder)).toEqual({ ok: true })

    saveCashExpense(store, '架空の付せん')
    await store.flushSaves()

    const year = parsedYear((await readTexts(storage, folder)).year)
    expect(autoEntries(year)).toMatchObject([{ target: 'account', id: ACCOUNT.supplies, before: { name: '消耗品費' }, after: { name: '架空の消耗品' } }])
  })
})

describe('取り消し・やり直し', () => {
  it.each([
    ['年度のファイルの変更', (store: LedgerStore) => saveCashExpense(store, '架空の付せん')],
    ['office.json の変更', addDescription],
    ['勘定科目の変更', (store: LedgerStore) => void addAccount(store)],
  ])('開いた直後は取り消すものが無く、%sを取り消しても、やり直しても、合わせた内容と履歴は残る', async (_label, change) => {
    const { storage, folder } = await setupOneSided('office', renameAccount)
    const { store } = await openAgain(storage, folder)
    expect(store.canUndo.value).toBe(false)
    expect(store.canRedo.value).toBe(false)
    const reconciledOffice = openOffice(store).accounts
    const reconciledYear = openYear(store).accounts
    const vouchers = openYear(store).vouchers

    change(store)
    store.undo()
    await store.flushSaves()

    expect(store.canUndo.value).toBe(false)
    const undone = await readTexts(storage, folder)
    expect(parsedOffice(undone.office).accounts).toEqual(reconciledOffice)
    expect(parsedYear(undone.year).accounts).toEqual(reconciledYear)
    expect(parsedYear(undone.year).vouchers.map((voucher) => voucher.id)).toEqual(vouchers.map((voucher) => voucher.id))
    expect(autoEntries(parsedYear(undone.year))).toHaveLength(1)
    expect(reconciledYear.map((account) => account.name)).toContain('架空の消耗品')

    store.redo()
    await store.flushSaves()

    const redone = parsedYear((await readTexts(storage, folder)).year)
    expect(redone.accounts.map((account) => account.name)).toContain('架空の消耗品')
    expect(autoEntries(redone)).toHaveLength(1)
  })
})

describe('版の移行と食い違いが重なった帳簿', () => {
  const RENAMED = '架空の講習費'
  const ADDED_ID = 'a_aaaaaaaaaaa4'

  // office.json では「架空の研修費」の名前が変わり、勘定科目が1つ足されている
  function officeText(): string {
    const office = createVersion1Office()
    const accounts = (office.accounts as Record<string, unknown>[]).map((account) => (account.id === V1_ADDED_ACCOUNT.training ? { ...account, name: RENAMED } : account))
    const added = { id: ADDED_ID, name: '架空の会場費', kana: 'KAIJOU', category: 'sga', side: 'debit', total: 'expense', role: null, visible: true, subAccounts: [] }
    return toFileText({ ...office, accounts: [...accounts, added] })
  }

  // 移行した内容だけの、2つのファイル（合わせる前）
  const migratedOffice = parsedOffice(officeText())
  const migratedYearText = serializeYearFile(parsedYear(toFileText(createVersion1Year())))
  if (!migratedYearText.ok) throw new Error('版1の年度のファイルを版2で書き出せない')
  const migratedYear = parsedYear(migratedYearText.value)

  // 保存のたびに変わる項目を除いた中身
  function contentOf(file: OfficeFile | YearFile) {
    const { revision: _revision, savedAt: _savedAt, savedBy: _savedBy, ...content } = file
    return content
  }

  function expectMigratedOnly(texts: Texts): void {
    expect(contentOf(parsedOffice(texts.office))).toEqual(contentOf(migratedOffice))
    expect(contentOf(parsedYear(texts.year))).toEqual(contentOf(migratedYear))
  }

  // 合わせた内容が2つとも保存されていて、名前の変更の履歴は1件だけ
  function expectReconciledTexts(texts: Texts): void {
    const year = parsedYear(texts.year)
    expect(year.accounts.map(withoutOpening)).toEqual(parsedOffice(texts.office).accounts)
    expect(officeNamesOf(parsedOffice(texts.office))).toMatchObject({ [V1_ADDED_ACCOUNT.training]: RENAMED, [ADDED_ID]: '架空の会場費' })
    expect(autoEntries(year)).toMatchObject([{ target: 'account', id: V1_ADDED_ACCOUNT.training, before: { name: '架空の研修費' }, after: { name: RENAMED } }])
  }

  async function setupVersion1(office = officeText(), year = toFileText(createVersion1Year())) {
    expect(V1_YEAR).toBe(TEST_YEAR)
    const storage = createTestStorage()
    const folder = await storage.createYearFolder('架空の版1の帳簿')
    if (folder === null) throw new Error('年度のフォルダを作れなかった')
    await writeTexts(storage, folder, { office, year })
    return { storage, folder }
  }

  it('移行の保存では移行した内容だけを書き、画面には合わせた内容を出す。次の変更で、合わせた内容を書く', async () => {
    const { storage, folder } = await setupVersion1()

    const { store } = await openAgain(storage, folder)

    expectMigratedOnly(await readTexts(storage, folder))
    expectReconciled(store)
    expect(store.canUndo.value).toBe(false)

    saveCashExpense(store, '架空の付せん')
    await store.flushSaves()

    const saved = await readTexts(storage, folder)
    expectReconciledTexts(saved)
    expect(parsedOffice(saved.office).revision).toBe(migratedOffice.revision + 2)
    expect(parsedYear(saved.year).revision).toBe(migratedYear.revision + 2)
  })

  it('年度のファイルにだけある勘定科目は、画面には office.json の側にも出るが、移行の保存では office.json に書かず、次の変更で書く', async () => {
    const yearOnlyId = 'a_aaaaaaaaaaa5'
    const version1Year = createVersion1Year()
    const added = { id: yearOnlyId, name: '架空の資料費', kana: 'SHIRYOUHI', category: 'sga', side: 'debit', total: 'expense', role: null, visible: true, subAccounts: [], opening: 0 }
    const yearText = toFileText({ ...version1Year, accounts: [...(version1Year.accounts as Record<string, unknown>[]), added] })
    const { storage, folder } = await setupVersion1(officeText(), yearText)
    const savedOfficeIds = async () => parsedOffice(await storage.readText(folder, OFFICE_FILE)).accounts.map((account) => account.id)

    const { store, savedPaths } = await openAgain(storage, folder)

    expect(openOffice(store).accounts.map((account) => account.id)).toContain(yearOnlyId)
    expect(savedPaths(folder)).toContain(OFFICE_FILE)
    expect(await savedOfficeIds()).not.toContain(yearOnlyId)

    saveCashExpense(store, '架空の付せん')
    await store.flushSaves()

    expect(await savedOfficeIds()).toContain(yearOnlyId)
  })

  it('年度のファイルだけが版1なら、移行の保存では年度のファイルだけを、移行した内容で書く', async () => {
    const version2Office = toFileText(migratedOffice)
    const { storage, folder } = await setupVersion1(version2Office)

    const { store, savedPaths } = await openAgain(storage, folder)

    expectReconciled(store)
    const texts = await readTexts(storage, folder)
    expect(texts.office).toBe(version2Office)
    expectMigratedOnly(texts)
    expect(savedPaths(folder)).toEqual([YEAR_FILE])
  })

  it.each([OFFICE_FILE, YEAR_FILE])('移行の保存で%sを書けず、あとで保存し直すときも、移行した内容だけを書く', async (failedPath) => {
    const { storage: inner, folder } = await setupVersion1()
    let isRejecting = true
    const storage: LedgerStorage = {
      ...inner,
      async saveText(target, path, text, deviceId) {
        if (isRejecting && path === failedPath) throw new Error('書き込めない')
        await inner.saveText(target, path, text, deviceId)
      },
    }
    const { store, requestTerminate } = await openAgain(storage, folder)
    expect(store.saveError.value).not.toBeNull()

    isRejecting = false
    await requestTerminate()

    expect(store.saveError.value).toBeNull()
    expectReconciled(store)
    expectMigratedOnly(await readTexts(inner, folder))
    // 上の比較は、版1のままでも読み込むときに版2へ直って通るので、保存先の版を直に見る
    expect(JSON.parse(await inner.readText(folder, failedPath)).version).toBe(2)
  })

  it.each([OFFICE_FILE, YEAR_FILE])('移行の保存で%sを書いている間に変更すると、そのあとの保存で、合わせた2つのファイルと変更を書く', async (heldPath) => {
    const { storage: inner, folder } = await setupVersion1()
    let hasStarted = false
    let release = (): void => {}
    const released = new Promise<void>((resolve) => {
      release = resolve
    })
    const storage: LedgerStorage = {
      ...inner,
      async saveText(target, path, text, deviceId) {
        if (path === heldPath && !hasStarted) {
          hasStarted = true
          await released
        }
        await inner.saveText(target, path, text, deviceId)
      },
    }
    const { store } = await setupStore({ storage })
    expect(await store.openLedger(folder)).toEqual({ ok: true })
    await vi.waitFor(() => expect(hasStarted).toBe(true))

    saveCashExpense(store, '架空の付せん')
    release()
    await store.flushSaves()

    const saved = await readTexts(inner, folder)
    expectReconciledTexts(saved)
    expect(parsedYear(saved.year).vouchers.flatMap((voucher) => voucher.lines.map((line) => line.text))).toContain('架空の付せん')
    expect(store.office.value).toEqual(parsedOffice(saved.office))
    expect(openYear(store).accounts).toEqual(parsedYear(saved.year).accounts)
  })
})
