// 「データの取り込み」の画面のテストで使う、取り込み先の帳簿・開く窓の代わり・取り込むファイルの作り手・画面の要素の探し方。
// 取り込むファイルは、tests/fixtures の作り方（buildTienBytes・ringoTextBytes）でテストの中で作る。実際の帳簿ファイルは使わない。
import { flushPromises } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { vi } from 'vitest'
import { parseOfficeFile, parseYearFile } from '@core/io'
import type { OfficeFile, YearFile } from '@core/model'
import type { LedgerStorage } from '../../src/storage/types'
import type { LedgerStore } from '../../src/stores/ledger'
import { utf8Bytes, yayoiCsv, yayoiSingle } from '../fixtures/journalCsv'
import { ringoTextBytes, textLine } from '../fixtures/ringoText'
import type { TextLine } from '../fixtures/ringoText'
import { click, clickableByName, compact, mountApp, storageWithLedgers, textOf } from './mountApp'
import { yearFolderOf } from './support'

// 取り込み先の年度（.tien の見本の会計期間と同じ年）と、取り込む日時
export const IMPORT_YEAR = 2025
export const IMPORT_NOW = () => new Date('2026-01-10T09:30:00+09:00')
export const IMPORT_OFFICE = '架空の取り込み事業所'
export const IMPORT_FOLDER = yearFolderOf(IMPORT_OFFICE, IMPORT_YEAR)
export const YEAR_PATH = `${IMPORT_YEAR}.json`
export const OFFICE_PATH = 'office.json'

export const PAGE_NAME = 'データの取り込み'
export const PICK_FILE = 'ファイルを選ぶ'
export const IMPORT_BUTTON = `${IMPORT_YEAR}年として取り込む`
export const UNDO_IMPORT = '取り込みを取り消す'
export const IMPORTED = '取り込みました。'
// 「確かめた結果」の欄の、止める理由・確認のある行に出る札
export const CHECK_TAG = '確認'

// 「中身を確かめる」の表の見出し（docs/design/Import.dc.html）
export const CHECK_COLUMNS = ['読み取ったもの', '件数', '確かめた結果'] as const
// 「帳簿に無い勘定科目」の表の見出し（Issue 旧#59 の Q4）
export const NAME_COLUMNS = ['取り込む名前', 'どうするか', '区分', 'KANA（入力用）', '確定申告の欄（任意）'] as const
// 試算表の差の表の見出し（Q5）
export const DIFF_COLUMNS = ['勘定科目', '読み取った仕訳', '取り込んだあと', '差額'] as const
// 登録しない資産の一覧の見出し（Q8）
export const SKIPPED_ASSET_COLUMNS = ['資産の名前', '登録しない理由'] as const

// 取り込み元のボタン（docs/design/Import.dc.html）
export const RINGO_SOURCE = 'RingoKeiriTien'
export const CSV_SOURCE = 'ほかの会計ソフト（仕訳の CSV）'
export const BANK_SOURCE = '銀行・カードの明細（CSV）'
// 「列を選ぶ」の表の見出しと、帳簿の項目の行（docs/design/Import.dc.html。プルダウンの名前は「<項目>の列」）
export const COLUMN_COLUMNS = ['帳簿の項目', 'CSV の列', '1件目の値'] as const
export const COLUMN_ITEMS = ['伝票番号', '日付', '借方の勘定科目', '借方の補助科目', '借方の金額', '貸方の勘定科目', '貸方の補助科目', '貸方の金額', '摘要', '決算整理の印'] as const
// 「列を選ぶ」の段階から「中身を確かめる」へ進むボタン。言葉は決まっていない（仮。旧#60 の報告の「決まっていない文言」）
export const TO_CHECK = '中身を確かめる'

// 開く窓の代わりが返すもの（LedgerStorage の pickImportFile の戻り値）。
//   picked: 選んだファイルの名前と中身。canceled: 選ばなかった。tooLarge: 上限（64MiB）を超えるので読まなかった
export type ImportFilePick = { type: 'picked'; name: string; bytes: Uint8Array } | { type: 'canceled' } | { type: 'tooLarge' }

// 開く窓の代わりを足した保存先。next に入れたものを、次に窓を出したときに返す（入れていなければ、選ばなかったことにする）。
// picks は、窓を出した回数を数えるため
export function withImportFile(inner: LedgerStorage) {
  const state: { next: ImportFilePick | null; picks: number } = { next: null, picks: 0 }
  const storage = {
    ...inner,
    async pickImportFile(): Promise<ImportFilePick> {
      state.picks += 1
      const picked = state.next ?? { type: 'canceled' as const }
      state.next = null
      return picked
    },
  } as LedgerStorage
  return { storage, state }
}

// 取り込み先の帳簿（2025年、青色、伝票なし、開始残高は全部0円）を作った保存先を出し、開いて「データの取り込み」の画面へ移る。
// prepare は、開く前に保存先の帳簿を書き換える（伝票を入れる・確定するなど）
export async function mountImportPage(prepare?: (storage: LedgerStorage) => Promise<void>) {
  const created = await storageWithLedgers([{ name: IMPORT_OFFICE, filing: 'blue', year: IMPORT_YEAR }])
  if (prepare !== undefined) await prepare(created)
  const { storage, state } = withImportFile(created)
  const mounted = await mountApp(storage, IMPORT_NOW)
  await mounted.session.openBook(IMPORT_FOLDER)
  await flushPromises()
  await click(clickableByName(mounted.wrapper.get('nav'), PAGE_NAME))
  return { ...mounted, storage, files: state }
}

export function mainOf(wrapper: VueWrapper) {
  return wrapper.get('main')
}

// 文字（空白を除く）が条件を満たすまで待つ。読み取りは区切りごとに進むので、決まった回数ではなく状態で待つ
export async function waitForText(wrapper: VueWrapper, isReady: (text: string) => boolean): Promise<void> {
  await vi.waitFor(
    async () => {
      await flushPromises()
      if (!isReady(textOf(mainOf(wrapper)))) throw new Error(`画面がまだ変わらない: ${textOf(mainOf(wrapper))}`)
    },
    { timeout: 5000, interval: 5 },
  )
}

// 「ファイルを選ぶ」を押して、読み取りが終わる（中身を確かめる表か、「列を選ぶ」の表か、断る文が出る）まで待つ
export async function pickFile(wrapper: VueWrapper, files: { next: ImportFilePick | null }, name: string, bytes: Uint8Array): Promise<void> {
  files.next = { type: 'picked', name, bytes }
  await click(clickableByName(mainOf(wrapper), PICK_FILE))
  await waitForText(wrapper, (text) => [CHECK_COLUMNS, COLUMN_COLUMNS].some((labels) => text.includes(compact(labels.join('')))) || text.includes('このファイルは取り込めません。'))
}

// 取り込み元の「ほかの会計ソフト（仕訳の CSV）」を押す
export async function chooseCsvSource(wrapper: VueWrapper): Promise<void> {
  await click(clickableByName(mainOf(wrapper), CSV_SOURCE))
}

// 「列を選ぶ」の表の、帳簿の項目（item）の行の [CSV の列のプルダウン, 1件目の値]
export function columnRow(wrapper: VueWrapper, item: string): { select: HTMLSelectElement; value: string } {
  const row = rowByFirstCell(wrapper, COLUMN_COLUMNS, item)
  const select = row.querySelector(`select[aria-label="${item}の列"]`)
  if (!(select instanceof HTMLSelectElement)) throw new Error(`「${item}」の行に、「${item}の列」のプルダウンが無い`)
  return { select, value: cellTexts(row)[2] }
}

// 段階の並び（済んだ印・番号を除いた名前）
export function stepLabels(wrapper: VueWrapper): string[] {
  return mainOf(wrapper)
    .findAll('li')
    .map((item) => textOf(item).replace(/^[✓\d]+/, ''))
    .filter((text) => ['ファイルを選ぶ', '列を選ぶ', '中身を確かめる', '取り込む'].includes(text))
}

// 押したあと、保存先の読み書き（メモリなので時計を待たない）と、保存の列が終わるまで進める
export async function settle(store: LedgerStore): Promise<void> {
  for (let count = 0; count < 3; count++) {
    await flushPromises()
    await store.flushSaves()
  }
  await flushPromises()
}

// 「2025年として取り込む」を押し、取り込みと保存が終わるまで進める
export async function pressImport(wrapper: VueWrapper, store: LedgerStore): Promise<void> {
  await click(clickableByName(mainOf(wrapper), IMPORT_BUTTON))
  await settle(store)
}

export function isDisabled(target: DOMWrapper<Element>): boolean {
  return target.attributes('disabled') !== undefined
}

export function isImportDisabled(wrapper: VueWrapper): boolean {
  return isDisabled(clickableByName(mainOf(wrapper), IMPORT_BUTTON))
}

// 見出しの行（子の要素の文字が labels と同じ行）に続く、表の行の要素
export function rowsAfterHeader(wrapper: VueWrapper, labels: readonly string[]): Element[] {
  const header = mainOf(wrapper)
    .findAll('*')
    .find((item) => {
      const cells = Array.from(item.element.children)
      return cells.length === labels.length && cells.every((cell, index) => compact(cell.textContent ?? '') === compact(labels[index]))
    })
  if (header === undefined) throw new Error(`見出しの行（${labels.join('・')}）がない`)
  const rows: Element[] = []
  for (let row = header.element.nextElementSibling; row !== null; row = row.nextElementSibling) rows.push(row)
  return rows
}

export function hasHeader(wrapper: VueWrapper, labels: readonly string[]): boolean {
  try {
    rowsAfterHeader(wrapper, labels)
    return true
  } catch {
    return false
  }
}

// 表の行の文字（空白を除く）
export function rowText(row: Element): string {
  return compact(row.textContent ?? '')
}

export function cellTexts(row: Element): string[] {
  return Array.from(row.children).map((cell) => compact(cell.textContent ?? ''))
}

// 表の行のうち、1つ目の欄の文字がちょうど name の行。1つでなければ失敗させる
export function rowByFirstCell(wrapper: VueWrapper, labels: readonly string[], name: string): Element {
  const found = rowsAfterHeader(wrapper, labels).filter((row) => cellTexts(row)[0] === compact(name))
  if (found.length !== 1) throw new Error(`「${name}」の行が${found.length}個ある（1個のはず）`)
  return found[0]
}

// 「中身を確かめる」の表の、読み取ったもの（name）の行の [件数, 確かめた結果]
export function checkRow(wrapper: VueWrapper, name: string): { count: string; result: string } {
  const cells = cellTexts(rowByFirstCell(wrapper, CHECK_COLUMNS, name))
  return { count: cells[1], result: cells[2] }
}

export function checkRowNames(wrapper: VueWrapper): string[] {
  return rowsAfterHeader(wrapper, CHECK_COLUMNS).map((row) => cellTexts(row)[0])
}

// 「帳簿に無い勘定科目」の表の、取り込む名前（name）の行の「どうするか」のプルダウン
export function choiceOf(wrapper: VueWrapper, name: string): HTMLSelectElement {
  const select = rowByFirstCell(wrapper, NAME_COLUMNS, name).querySelector('select')
  if (select === null) throw new Error(`「${name}」の行に、どうするかのプルダウンが無い`)
  return select
}

// 選ばれている選択肢の文字
export function selectedOptionText(select: HTMLSelectElement): string {
  return compact(select.selectedOptions[0]?.textContent ?? '')
}

// プルダウンで、文字が text の選択肢を選ぶ
export async function chooseOption(select: HTMLSelectElement, text: string): Promise<void> {
  const option = Array.from(select.options).find((item) => compact(item.textContent ?? '') === compact(text))
  if (option === undefined) throw new Error(`「${text}」の選択肢が無い。あるもの: ${Array.from(select.options).map((item) => item.textContent).join(' | ')}`)
  select.value = option.value
  select.dispatchEvent(new Event('change', { bubbles: true }))
  await flushPromises()
}

// ⌘Z（isRedo なら ⇧⌘Z）。target は、キーを押した所（入力の欄で押したときは、その欄から window へ上がる）
export async function pressUndoKey(isRedo = false, target: EventTarget = window): Promise<void> {
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, shiftKey: isRedo, bubbles: true, cancelable: true }))
  await flushPromises()
}

// ---- 保存先のファイル ----

export async function diskTexts(storage: LedgerStorage): Promise<{ office: string; year: string }> {
  return { office: await storage.readText(IMPORT_FOLDER, OFFICE_PATH), year: await storage.readText(IMPORT_FOLDER, YEAR_PATH) }
}

export async function diskYear(storage: LedgerStorage): Promise<YearFile> {
  const parsed = parseYearFile(await storage.readText(IMPORT_FOLDER, YEAR_PATH))
  if (!parsed.ok) throw new Error(`その年の帳簿のファイルが検査に通らない: ${JSON.stringify(parsed.issues)}`)
  return parsed.value
}

export async function diskOffice(storage: LedgerStorage): Promise<OfficeFile> {
  const parsed = parseOfficeFile(await storage.readText(IMPORT_FOLDER, OFFICE_PATH))
  if (!parsed.ok) throw new Error(`office.json が検査に通らない: ${JSON.stringify(parsed.issues)}`)
  return parsed.value
}

// path が当たる最初の書き込みを、release を呼ぶまで待たせる（待っている間に、帳簿を変えるため）
export function holdFirstWrite(storage: LedgerStorage, isHeld: (path: string) => boolean, after: () => Promise<void> = async () => {}) {
  const inner = storage.saveText.bind(storage)
  const state = { isReached: false, release: () => {} }
  const gate = new Promise<void>((resolve) => {
    state.release = resolve
  })
  storage.saveText = async (folder, path, text, deviceId) => {
    if (!state.isReached && folder === IMPORT_FOLDER && isHeld(path)) {
      state.isReached = true
      await gate
      await after()
    }
    return inner(folder, path, text, deviceId)
  }
  return state
}

// backups/<dir>/ にあるバックアップのうち、節目の理由が reason のものの、元の内容（original）。
// バックアップのファイルは、元のファイルの内容に backup を足した形（保存形式.md 6章、core/io/backup.ts の planBackupFile）なので、backup を除いたものが元の内容
export async function backupsWithReason(storage: LedgerStorage, dir: string, reason: string): Promise<{ original: Record<string, unknown> }[]> {
  const found: { original: Record<string, unknown> }[] = []
  for (const entry of await storage.listDir(IMPORT_FOLDER, `backups/${dir}`)) {
    if (entry.isDirectory) continue
    const { backup, ...original } = JSON.parse(await storage.readText(IMPORT_FOLDER, `backups/${dir}/${entry.name}`)) as { backup?: { reason?: unknown } } & Record<string, unknown>
    if (backup?.reason === reason) found.push({ original })
  }
  return found
}

// ---- 取り込むファイル ----

// 止める理由の無い .tien の中身（core のテストと同じもの）
export { importableTienSpec } from '../fixtures/tienFile'

// 書き出しテキストの行が1つの振替伝票。日付は YYYYMMDD
export function textVoucher(date: string, debit: string, credit: string, amount: number, text = ''): string {
  const line: TextLine = { flag: '1111', date, debit: { account: debit, amount }, credit: { account: credit, amount }, text }
  return textLine(line)
}

// 弥生会計の形の CSV（UTF-8）。仕訳が3件で、勘定科目は、どれも新しい帳簿にある名前
export function threeVoucherYayoiCsv(): Uint8Array {
  return utf8Bytes(
    yayoiCsv([
      yayoiSingle('2025/01/08', '消耗品費', '現金', 1280, '文房具'),
      yayoiSingle('2025/01/15', '現金', '売上高', 220000, '1月分'),
      yayoiSingle('2025/02/10', '通信費', '現金', 8000, '電話'),
    ]),
  )
}

// 仕訳が3件の書き出しテキスト（勘定科目は、どれも新しい帳簿にある名前。日付の順に並べる）
export function threeVoucherText(): Uint8Array {
  return ringoTextBytes([
    textVoucher('20250108', '消耗品費', '現金', 1280, '文房具'),
    textVoucher('20250115', '現金', '売上高', 220000, '1月分'),
    textVoucher('20250210', '通信費', '現金', 8000, '電話'),
  ])
}
