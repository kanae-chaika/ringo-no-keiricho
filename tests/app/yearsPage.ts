// 繰越・確定の画面のテスト（happy-dom）で使う、帳簿の用意と、画面の要素の探し方。
// store とセッションは本物を使い、保存先だけをメモリにする。帳簿は架空のもの。
// ファイルが変わらないことは、保存先に書いてある文字列と、保存先への書き込み・削除の記録で確かめる。
import { flushPromises } from '@vue/test-utils'
import { expect } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { carryOverYear } from '@core/closing'
import { parseOfficeFile, parseYearFile, serializeOfficeFile, serializeYearFile } from '@core/io'
import { createId } from '@core/model'
import type { Filing, OfficeFile, RoleKey, YearFile } from '@core/model'
import { createMemoryStorage } from '../../src/storage/memoryStorage'
import type { LedgerStorage } from '../../src/storage/types'
import type { LedgerStore } from '../../src/stores/ledger'
import { click, clickableByName, compact, mountApp, textOf, tableBodyOfHeading } from './mountApp'
import { ACCOUNT, setupStore, steppingClock, storageWithOpenRequests } from './support'

export const OFFICE = '架空の事業所'
export const PAGE_NAME = '繰越・確定'
export const OFFICE_FILE = 'office.json'
const DEVICE_ID = 'd_aaaaaaaaaaaa'
const BOOKS_DIR = '/memory'

// 年度のフォルダの場所（保存の窓で、名前の初めの値のまま BOOKS_DIR に置いたとき）
export function folderOf(year: number, officeName: string = OFFICE): string {
  return `${BOOKS_DIR}/${year}_${officeName}.keiricho`
}

export function yearFileOf(year: number): string {
  return `${year}.json`
}

// 保存先への書き込み・削除の1回
export type StorageWrite = { kind: 'save' | 'removeFile' | 'removeFolder'; folder: string; path: string }

// 窓の代わりを差し替えられ、書き込み・削除を覚える、メモリの保存先。
//   places: 保存の窓で次に選ぶ場所（空なら、名前の初めの値のまま BOOKS_DIR に置く。null は、選ばなかった）
//   picks: 開く窓で次に選ぶ場所（空なら、選ばなかった）
//   defaultNames: 保存の窓に出した、名前の初めの値
//   beforeSave: 書き込みの直前に呼ぶ（待たせる・失敗させるため）
//   beforeRead・beforeListDir・beforeCreateYearFolder: 読む・フォルダの中を見る・保存の窓を出す直前に呼ぶ（待たせるため）
//   beforePickYearFolder: 開く窓を出している間に呼ぶ（待たせるため）。選んだ場所が読み書きできるようになるのは、窓を閉じたとき（src-tauri/src/lib.rs の pick_year_folder と同じ順）
// 読み書きできる範囲は、Tauri 用（src-tauri/src/paths.rs の YearFolders）と同じ決まりにする。
// 読み書きできる範囲から外した年度のフォルダは、中身は残るが、開く窓で選び直すまで読み書きできない。
function isBackupPath(path: string): boolean {
  return path.startsWith('backups/')
}

// 帳簿を開いている間の印（locks/<端末の ID>.json。保存形式.md 7章）
function isLockPath(path: string): boolean {
  return path.startsWith('locks/')
}

// 帳簿のファイル（その年の帳簿のファイル・office.json など）か。アプリが取るバックアップと、開いている間の印は、帳簿のファイルではない
function isBookPath(path: string): boolean {
  return !isBackupPath(path) && !isLockPath(path)
}

export function createYearsStorage() {
  const places: (string | null)[] = []
  const picks: string[] = []
  const defaultNames: string[] = []
  const writes: StorageWrite[] = []
  type Hook = ((folder: string, path: string) => Promise<void>) | null
  type DialogHook = (() => Promise<void>) | null
  const hooks: { beforeSave: Hook; beforeRead: Hook; beforeListDir: Hook; beforeCreateYearFolder: DialogHook; beforePickYearFolder: DialogHook } = {
    beforeSave: null,
    beforeRead: null,
    beforeListDir: null,
    beforeCreateYearFolder: null,
    beforePickYearFolder: null,
  }
  // 読み書きできる範囲から外した年度のフォルダ
  const forgotten = new Set<string>()
  async function revokeAccess(folder: string): Promise<void> {
    forgotten.add(folder)
  }
  function granted(folder: string): string {
    if (forgotten.has(folder)) throw new Error(`窓で選んでいない年度のフォルダ: ${folder}`)
    return folder
  }
  const inner = createMemoryStorage({
    chooseNewYearFolder: async (defaultName) => {
      defaultNames.push(defaultName)
      if (places.length === 0) return `${BOOKS_DIR}/${defaultName}`
      return places.shift() ?? null
    },
    chooseYearFolder: async () => picks.shift() ?? null,
  })
  const storage: LedgerStorage = {
    ...inner,
    async pickYearFolder() {
      if (hooks.beforePickYearFolder !== null) await hooks.beforePickYearFolder()
      const picked = await inner.pickYearFolder()
      if (picked !== null) forgotten.delete(picked)
      return picked
    },
    async isYearFolderAvailable(folder) {
      return !forgotten.has(folder) && (await inner.isYearFolderAvailable(folder))
    },
    async saveText(folder, path, text, deviceId) {
      writes.push({ kind: 'save', folder, path })
      if (hooks.beforeSave !== null) await hooks.beforeSave(folder, path)
      await inner.saveText(granted(folder), path, text, deviceId)
    },
    async readText(folder, path) {
      if (hooks.beforeRead !== null) await hooks.beforeRead(folder, path)
      return inner.readText(granted(folder), path)
    },
    async listDir(folder, path) {
      if (hooks.beforeListDir !== null) await hooks.beforeListDir(folder, path ?? '')
      return inner.listDir(granted(folder), path)
    },
    async createYearFolder(defaultName) {
      if (hooks.beforeCreateYearFolder !== null) await hooks.beforeCreateYearFolder()
      return inner.createYearFolder(defaultName)
    },
    async removeFile(folder, path) {
      writes.push({ kind: 'removeFile', folder, path })
      await inner.removeFile(granted(folder), path)
    },
    async removeYearFolder(folder) {
      writes.push({ kind: 'removeFolder', folder, path: '' })
      await inner.removeYearFolder(granted(folder))
    },
  }
  return {
    storage,
    revokeAccess,
    // 用意のための、記録しない保存先
    inner,
    places,
    picks,
    defaultNames,
    writes,
    hooks,
    // その年度のフォルダへの書き込み・削除（年度のフォルダの中の相対パス）
    writesIn: (folder: string): string[] => writes.filter((write) => write.folder === folder).map((write) => `${write.kind}:${write.path}`),
    // 帳簿のファイル（その年の帳簿のファイル・office.json など、backups/ と locks/ の外）への書き込み・削除。
    // 帳簿を開いた・切り替えた・閉じたときにアプリが取る、その日の自動のバックアップ（backups/ の中。保存形式.md 6章）と、
    // 開いている間の印（locks/ の中。7章）は数えない
    bookWrites: (): StorageWrite[] => writes.filter((write) => isBookPath(write.path)),
    bookWritesIn: (folder: string): string[] => writes.filter((write) => write.folder === folder && isBookPath(write.path)).map((write) => `${write.kind}:${write.path}`),
    clearWrites: (): void => {
      writes.length = 0
    },
  }
}

export type YearsStorage = ReturnType<typeof createYearsStorage>

function parsedOffice(text: string): OfficeFile {
  const result = parseOfficeFile(text)
  if (!result.ok) throw new Error(`office.json が検査に通らない: ${JSON.stringify(result.issues)}`)
  return result.value
}

function parsedYear(text: string): YearFile {
  const result = parseYearFile(text)
  if (!result.ok) throw new Error(`その年の帳簿のファイルが検査に通らない: ${JSON.stringify(result.issues)}`)
  return result.value
}

export async function readOfficeIn(storage: LedgerStorage, folder: string): Promise<OfficeFile> {
  return parsedOffice(await storage.readText(folder, OFFICE_FILE))
}

export async function readYearIn(storage: LedgerStorage, folder: string, fileName: string): Promise<YearFile> {
  return parsedYear(await storage.readText(folder, fileName))
}

export async function hasFile(storage: LedgerStorage, folder: string, path: string): Promise<boolean> {
  try {
    await storage.readText(folder, path)
    return true
  } catch {
    return false
  }
}

// ファイルに書いてある文字列（名前ごと）。前後を比べて、1バイトも変わっていないことを確かめる
export async function textsOf(storage: LedgerStorage, folder: string, fileNames: readonly string[]): Promise<Record<string, string>> {
  const texts: Record<string, string> = {}
  for (const fileName of fileNames) texts[fileName] = await storage.readText(folder, fileName)
  return texts
}

export async function writeYearIn(storage: LedgerStorage, folder: string, fileName: string, year: YearFile): Promise<void> {
  const text = serializeYearFile(year)
  if (!text.ok) throw new Error(`その年の帳簿のファイルを書き出せない: ${JSON.stringify(text.issues)}`)
  await storage.saveText(folder, fileName, text.value, DEVICE_ID)
}

export function accountByRole(year: YearFile, role: RoleKey) {
  const found = year.accounts.filter((account) => account.role === role)
  if (found.length !== 1) throw new Error(`役割 ${role} の勘定科目が${found.length}個ある（1個のはず）`)
  return found[0]
}

export function accountByName(year: YearFile, name: string) {
  const found = year.accounts.filter((account) => account.name === name)
  if (found.length !== 1) throw new Error(`勘定科目「${name}」が${found.length}個ある（1個のはず）`)
  return found[0]
}

export function openingOf(year: YearFile, accountId: string): number {
  const found = year.accounts.find((account) => account.id === accountId)
  if (found === undefined) throw new Error(`勘定科目 ${accountId} がない`)
  return found.opening
}

export function openYearOf(store: LedgerStore): YearFile {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
}

export function openOfficeOf(store: LedgerStore): OfficeFile {
  if (store.office.value === null) throw new Error('帳簿を開いていない')
  return store.office.value
}

const CASH_TAB = { accountId: ACCOUNT.cash, subAccountId: null, accountName: '現金', subAccountName: null }

// 現金のタブで、そろった収入の行（相手は売上高）を保存する
export function saveCashIncome(store: LedgerStore, amount: number, text: string, dateInput = '5/3'): void {
  const input = { dateInput, counterpartAccountId: ACCOUNT.sales, subAccountId: null, text, incomeInput: String(amount), expenseInput: '', businessPercentInput: null }
  if (store.saveCashbookRow({ voucherId: null, tab: CASH_TAB, input }) === null) throw new Error('伝票を保存できなかった')
}

// 現金のタブで、そろった支出の行を保存する
export function saveCashExpense(store: LedgerStore, counterpartAccountId: string, amount: number, text: string): void {
  const input = { dateInput: '6/10', counterpartAccountId, subAccountId: null, text, incomeInput: '', expenseInput: String(amount), businessPercentInput: null }
  if (store.saveCashbookRow({ voucherId: null, tab: CASH_TAB, input }) === null) throw new Error('伝票を保存できなかった')
}

// 現金のタブで、そろわない行（相手科目なし）を保存する。入力途中の伝票になる
export function saveCashDraft(store: LedgerStore, text: string): void {
  const input = { dateInput: '7/1', counterpartAccountId: null, subAccountId: null, text, incomeInput: '', expenseInput: '1280', businessPercentInput: null }
  const saved = store.saveCashbookRow({ voucherId: null, tab: CASH_TAB, input })
  if (saved === null || !saved.draft) throw new Error('入力途中の伝票を保存できなかった')
}

// 同じ保存先を使う、用意のための store（アプリを別に起動して操作したときの代わり）。
export async function setupWorkStore(storage: LedgerStorage, now: () => Date = () => new Date('2025-12-20T09:30:00+09:00')): Promise<LedgerStore> {
  const { store } = await setupStore({ storage, now })
  return store
}

export async function openWith(store: LedgerStore, folder: string): Promise<void> {
  const opened = await store.openLedger(folder)
  if (!opened.ok) throw new Error(`帳簿を開けなかった: ${JSON.stringify(opened)}`)
}

export type BookOptions = { year: number; filing?: Filing; officeName?: string }

// 帳簿を作り、次の内容を入れて保存する（どれも架空）。年度のフォルダの場所を返す。
//   開始残高: 現金 35,000 / 元入金 35,000（貸借が合う）
//   5/3 現金 5,000 / 売上高（所得 5,000）
//   6/10 事業主貸 1,000 / 現金
// 終了残高: 現金 39,000、事業主貸 1,000、元入金 35,000。確定した伝票は2件。
// 翌年の開始残高（要件定義.md 6章）: 現金 39,000、事業主貸 0、元入金 35,000 + 5,000 + 0 − 1,000 = 39,000
export async function createFilledBook(store: LedgerStore, options: BookOptions): Promise<string> {
  const created = await store.createLedger({ name: options.officeName ?? OFFICE, filing: options.filing ?? 'blue', year: options.year })
  if (!created.ok) throw new Error(`帳簿を作れなかった: ${JSON.stringify(created)}`)
  await openWith(store, created.folder)
  const year = openYearOf(store)
  const prepared = [
    store.changeAccounts({ type: 'setOpening', id: ACCOUNT.cash, opening: 35000 }),
    store.changeAccounts({ type: 'setOpening', id: accountByRole(year, 'capital').id, opening: 35000 }),
  ]
  if (prepared.some((result) => !result.ok)) throw new Error('開始残高を入れられなかった')
  saveCashIncome(store, 5000, '架空の売上')
  saveCashExpense(store, accountByRole(year, 'ownerDraw').id, 1000, '架空の生活費')
  await store.flushSaves()
  if (store.saveError.value !== null) throw new Error(`帳簿を保存できなかった: ${store.saveError.value.message}`)
  return created.folder
}

// 翌年の年度のフォルダから見た、前の年のファイルの場所（保存形式.md 4.1）。2つの年度のフォルダが同じ場所に並んでいるとき
export function siblingFrom(previousFolder: string, previousYear: number): string {
  return `../${previousFolder.slice(previousFolder.lastIndexOf('/') + 1)}/${yearFileOf(previousYear)}`
}

export type NextYearOptions = {
  // 翌年のその年の帳簿のファイルの opening.from。渡さなければ、同じ場所に並べたときの相対パス
  from?: string
  // 翌年のその年の帳簿のファイルに入れておく変更
  edit?: (year: YearFile) => YearFile
}

// 前の年の今の内容から、翌年の年度のフォルダ（office.json と <翌年>.json）を、保存先に直に作る（画面の「翌年を作成」は通さない）。
// 置く場所は、保存先の保存の窓の代わりが決める。翌年の年度のフォルダの場所を返す。
export async function writeNextYearBook(target: YearsStorage, previousFolder: string, previousYear: number, options: NextYearOptions = {}): Promise<string> {
  const { inner } = target
  const previous = await readYearIn(inner, previousFolder, yearFileOf(previousYear))
  const office = await readOfficeIn(inner, previousFolder)
  const carried = carryOverYear({
    previous,
    cards: office.cards,
    newVoucherId: () => createId('voucher'),
    from: options.from ?? siblingFrom(previousFolder, previousYear),
    deviceId: DEVICE_ID,
    now: '2026-01-05T10:00:00+09:00',
  }).year
  const folder = await target.storage.createYearFolder(`${previousYear + 1}_${office.name}`)
  if (folder === null) throw new Error('翌年の年度のフォルダを作れなかった')
  await inner.saveText(folder, OFFICE_FILE, serializeOfficeFile({ ...office, years: [{ year: previousYear + 1, folder: '.' }] }), DEVICE_ID)
  await writeYearIn(inner, folder, yearFileOf(previousYear + 1), (options.edit ?? ((year) => year))(carried))
  return folder
}

// 同じ事業所の、別の年の年度のフォルダ（伝票なし）を、保存先に直に作る。office.json は fromFolder のものを写す。年度のフォルダの場所を返す。
export async function writeSameOfficeBook(target: YearsStorage, fromFolder: string, fromYear: number, year: number): Promise<string> {
  const { inner } = target
  const source = await readYearIn(inner, fromFolder, yearFileOf(fromYear))
  const office = await readOfficeIn(inner, fromFolder)
  const folder = await inner.createYearFolder(`${year}_${office.name}`)
  if (folder === null) throw new Error('年度のフォルダを作れなかった')
  await inner.saveText(folder, OFFICE_FILE, serializeOfficeFile({ ...office, years: [{ year, folder: '.' }] }), DEVICE_ID)
  await writeYearIn(inner, folder, yearFileOf(year), { ...source, year, vouchers: [], history: [], lastVoucherNo: 0 })
  return folder
}

// 保存先のその年の帳簿のファイルを確定済みにする（画面の「確定する」は通さない。履歴には残さない）
export async function closeYearFile(storage: LedgerStorage, folder: string, fileName: string, closedAt: string): Promise<void> {
  const year = await readYearIn(storage, folder, fileName)
  await writeYearIn(storage, folder, fileName, { ...year, status: 'closed', closedAt, revision: year.revision + 1 })
}

// 呼ぶたびに1分進む時計で App を出し、帳簿を開く。年度の画面はまだ出さない。
export async function mountBook(storage: LedgerStorage, folder: string, start = '2026-01-10T09:30:00+09:00') {
  const mounted = await mountApp(storage, steppingClock(new Date(start)).now)
  await mounted.session.openBook(folder)
  await flushPromises()
  return mounted
}

export function mainOf(wrapper: VueWrapper) {
  return wrapper.get('main')
}

// メニューから年度の画面を出す
export async function openYearsPage(wrapper: VueWrapper): Promise<void> {
  await click(clickableByName(wrapper.get('nav'), PAGE_NAME))
}

// 帳簿を開き、メニューから年度の画面を出したところまで進める
export async function mountYearsPage(storage: LedgerStorage, folder: string, start?: string) {
  const mounted = await mountBook(storage, folder, start)
  await openYearsPage(mounted.wrapper)
  return mounted
}

// 待っている保存と描き直しが終わるまで待つ
export async function settle(store: LedgerStore): Promise<void> {
  await flushPromises()
  await store.flushSaves()
  await flushPromises()
}

// 押して、保存と描き直しが終わるまで待つ
export async function clickAndSettle(wrapper: VueWrapper, store: LedgerStore, name: string): Promise<void> {
  await click(clickableByName(mainOf(wrapper), name))
  await settle(store)
}

const COLUMN_LABELS = ['年', '状態', '仕訳', '所得金額', 'できること']

// 年度の表の1行（docs/design/Nendo.dc.html の行。欄は、年度・状態・仕訳・所得金額・できること の5つ）
export type YearRow = {
  element: Element
  // 年度の欄の文字（「2025年」「2025年修正版」「2025年修正版2」）
  label: string
  status: string
  voucherCount: string
  income: string
  // できることの欄のボタンの名前（左から）
  actions: string[]
}

function isHeaderRow(element: Element): boolean {
  const cells = Array.from(element.children)
  return cells.length === COLUMN_LABELS.length && cells.every((cell, index) => compact(cell.textContent ?? '') === COLUMN_LABELS[index])
}

// 年度の表の行（上から順）。欄が5つあり、年度の欄が「<4桁の年>年」で始まるもの
export function yearRows(wrapper: VueWrapper): YearRow[] {
  const header = mainOf(wrapper)
    .findAll('*')
    .find((item) => isHeaderRow(item.element))
  if (header === undefined) throw new Error('年度の表の見出しの行（年・状態・仕訳・所得金額・できること）がない')
  const rows: YearRow[] = []
  for (const row of tableBodyOfHeading(header.element).querySelectorAll('.table-body > .r')) {
    const cells = Array.from(row.children).map((cell) => compact(cell.textContent ?? ''))
    if (cells.length !== COLUMN_LABELS.length || !/^\d{4}年/.test(cells[0])) continue
    const actions = Array.from(row.children[4].querySelectorAll('button')).map((button) => compact(button.getAttribute('aria-label') ?? button.textContent ?? ''))
    rows.push({ element: row, label: cells[0], status: cells[1], voucherCount: cells[2], income: cells[3], actions })
  }
  return rows
}

export function yearRow(wrapper: VueWrapper, label: string): YearRow {
  const found = yearRows(wrapper).filter((row) => row.label === compact(label))
  if (found.length !== 1) throw new Error(`年度の欄が「${label}」の行が${found.length}個ある（1個のはず）。あるもの: ${yearRows(wrapper).map((row) => row.label).join(' | ')}`)
  return found[0]
}

// 行の「開く」を押す
export async function openRow(wrapper: VueWrapper, label: string): Promise<void> {
  const buttons = Array.from(yearRow(wrapper, label).element.querySelectorAll('button')).filter((button) => compact(button.textContent ?? '') === '開く')
  if (buttons.length !== 1) throw new Error(`「${label}」の行に「開く」が${buttons.length}個ある（1個のはず）`)
  buttons[0].click()
  await flushPromises()
}

// ヘッダーに出ている文字（空白を除く）
export function headerText(wrapper: VueWrapper): string {
  return textOf(wrapper.get('header'))
}

// 画面の上の赤い知らせ（ErrorNotice の形。role="status"）のうち、その文で始まるもの
export function statusNotices(wrapper: VueWrapper, startsWith: string) {
  return mainOf(wrapper)
    .findAll('[role="status"]')
    .filter((item) => textOf(item).startsWith(compact(startsWith)))
}

// 画面に出ている、赤い文（role="alert"）
export function alertTexts(wrapper: VueWrapper): string[] {
  return mainOf(wrapper)
    .findAll('[role="alert"]')
    .map((item) => textOf(item))
    .filter((text) => text !== '')
}

// 関数が断り方として例外を投げても、止めずに続ける（帳簿が変わらないことだけを確かめるテストで使う）
export function attempt(action: () => unknown): void {
  try {
    action()
  } catch {
    // 断り方は問わない
  }
}

// 待たせた処理を、テストから進める
export function deferred() {
  let release = (): void => {}
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

// 同じ事業所ではない、もう1つの帳簿（2024年）。開く要求で切り替える先に使う
const OTHER_OFFICE = '架空の第二事業所'
export const OTHER_YEAR = 2024

// OS からの開く要求（Finder でのダブルクリックの代わり）を受ける App で、folder の帳簿の年度の画面を出す。
// requestOpenOther を呼ぶと、切り替え先の帳簿（OTHER_YEAR、OTHER_OFFICE）を開く要求が来る。
// 切り替えると、帳簿を開いたときと同じく出納帳を出す（要件定義.md 3章「開いた画面のタブ」）。年度の画面の部品は外れる
export async function mountSwitchableYearsPage(target: YearsStorage, work: LedgerStore, folder: string, start?: string) {
  const otherFolder = await createFilledBook(work, { year: OTHER_YEAR, officeName: OTHER_OFFICE })
  const requests = storageWithOpenRequests(target.storage)
  const mounted = await mountBook(requests.storage, otherFolder, start)
  await mounted.session.openBook(folder)
  await flushPromises()
  await openYearsPage(mounted.wrapper)
  return { ...mounted, otherFolder, requestOpenOther: () => requests.request(otherFolder) }
}

// 切り替え先の帳簿で出納帳が出て、赤い文が無いこと。メニューから年度の画面を出しても、赤い文が無いこと
export async function expectSwitchedWithoutAlert(mounted: { wrapper: VueWrapper; store: LedgerStore; otherFolder: string }): Promise<void> {
  expect(mounted.store.folder.value).toBe(mounted.otherFolder)
  expect(openYearOf(mounted.store).year).toBe(OTHER_YEAR)
  expect(textOf(mainOf(mounted.wrapper).get('h1'))).toBe('出納帳')
  expect(alertTexts(mounted.wrapper)).toEqual([])
  await openYearsPage(mounted.wrapper)
  expect(textOf(mainOf(mounted.wrapper).get('h1'))).toBe(compact(PAGE_NAME))
  expect(alertTexts(mounted.wrapper)).toEqual([])
}
