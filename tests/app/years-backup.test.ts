// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { formatDateTime } from '../../src/stores/dateTime'
import type { LedgerStore } from '../../src/stores/ledger'
import { backupDirOf, clearBackups, createBackupStorage, fileNamesIn, fileTextsIn, readBackup, readJson, seedBackup, seedText, stampOf } from './backups'
import type { SeedBackup } from './backups'
import { dialogButtonNames, dialogTitle, focusedButtonName } from './deleteConfirm'
import { click, clickableByName, compact, hasClickable, textOf } from './mountApp'
import { clickInDialog, openNoticeDialog } from './procedures'
import { ACCOUNT } from './support'
import { windowHub } from './windowHub'
import {
  OFFICE_FILE,
  alertTexts,
  clickAndSettle,
  yearRow,
  createFilledBook,
  deferred,
  mainOf,
  mountYearsPage,
  openOfficeOf,
  openWith,
  openYearOf,
  openYearsPage,
  saveCashIncome,
  settle,
  setupWorkStore,
  textsOf,
  writeNextYearBook,
  yearFileOf,
} from './yearsPage'

enableAutoUnmount(afterEach)

// Issue 旧#54 繰越・確定の画面のバックアップの欄と、command + S（要件定義.md 6章、保存形式.md 6章、docs/design/Nendo.dc.html、order の「人の回答」）。
// 画面のボタンとキーを押し、開いている帳簿と、保存先のファイルの中身で確かめる。帳簿は架空のもの。

const YEAR = 2025
const YEAR_FILE = yearFileOf(YEAR)
const YEAR_DIR = backupDirOf(YEAR_FILE)
const OFFICE_DIR = backupDirOf(OFFICE_FILE)
const SAVE_NOW = '現在の時点を保存'
const DELETE = '削除'
const RESTORE = 'この時点に戻す'
const SETTINGS_OPTION = '勘定科目などの設定'
const COLUMNS = ['保存した日時', '種類', 'メモ', '仕訳の合計', '']
const YEAR_BACKUP_ABOUT = `${YEAR}年の帳簿を、保存した時点に戻せます。ほかの年は変わりません。`
const SETTINGS_BACKUP_ABOUT = '勘定科目などの設定を、保存した時点に戻せます。伝票は変わりません。'
const CLOSED_BACKUP_GUIDANCE = '確定済みの帳簿は、確定を解除してから戻せます。'
const MEMO_GUIDANCE = 'メモは「現在の時点を保存」で保存した行に書けます。'

let scrollIntoView: MockInstance<Element['scrollIntoView']>

beforeEach(() => {
  scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
})
afterEach(() => {
  scrollIntoView.mockRestore()
  vi.restoreAllMocks()
})

type Target = ReturnType<typeof createBackupStorage>

// この端末の暦で、同じ日の朝
const CREATED_AT = new Date(2026, 0, 10, 9, 0, 0)
const OPENED_AT = new Date(2026, 0, 10, 9, 30, 0)

// 架空の帳簿（2025年。確定した伝票は2件）を作った保存先で、年度の画面を出す。prepare は、画面を出す前に行う用意。
// 帳簿を用意する間に取られたバックアップは消してある。帳簿を開いたときに取られた、その日の自動の分は残っている
async function setupWithOpenBackups(prepare?: (context: { target: Target; work: LedgerStore; folder: string }) => Promise<void>) {
  const target = createBackupStorage()
  const work = await setupWorkStore(target.inner, () => CREATED_AT)
  const folder = await createFilledBook(work, { year: YEAR })
  await clearBackups(target.inner, folder)
  if (prepare !== undefined) await prepare({ target, work, folder })
  target.clearWrites()
  const mounted = await mountYearsPage(target.storage, folder, formatDateTime(OPENED_AT))
  await settle(mounted.store)
  return { ...target, ...mounted, folder }
}

// setupWithOpenBackups のあと、帳簿を開いたときに取られた自動の分を消したところ
// （一覧とボタンを1つずつ見るため。開いたときの分が一覧に出ることは、「バックアップの欄」のテストで確かめる）
async function setup(prepare?: Parameters<typeof setupWithOpenBackups>[0]) {
  const context = await setupWithOpenBackups(prepare)
  const takenAtOpen = context.writesIn(context.folder).filter((write) => write.startsWith('save:backups/'))
  for (const write of takenAtOpen) {
    const [, dir, name] = write.slice('save:'.length).split('/')
    const failure = await context.store.deleteBackup(`backups/${dir}` === OFFICE_DIR ? 'office' : 'year', name)
    if (failure !== null) throw new Error(`開いたときの自動の分を消せなかった: ${failure}`)
  }
  await settle(context.store)
  context.clearWrites()
  return context
}

// 保存形式の日時を、一覧と窓に出す形（「2026年12月8日 14:02」）にする
function dateTimeLabel(savedAt: string): string {
  return `${Number(savedAt.slice(0, 4))}年${Number(savedAt.slice(5, 7))}月${Number(savedAt.slice(8, 10))}日 ${savedAt.slice(11, 16)}`
}

// バックアップの一覧の1行（docs/design/Nendo.dc.html の行。欄は、保存した日時・種類・メモ・仕訳の合計・ボタン の5つ）
type BackupRow = {
  element: Element
  dateTime: string
  kind: string
  // メモの欄に出ている文字（入力欄の中身は含まない）
  memoText: string
  memoInput: HTMLInputElement | null
  voucherCount: string
  // ボタンに出ている文字（左から）
  buttons: string[]
}

function cellTexts(element: Element): string[] {
  return Array.from(element.children).map((cell) => compact(cell.textContent ?? ''))
}

function hasBackupHeader(wrapper: VueWrapper): boolean {
  return mainOf(wrapper)
    .findAll('*')
    .some((item) => item.element.children.length === COLUMNS.length && cellTexts(item.element).every((text, index) => text === COLUMNS[index]))
}

// 一覧の行（上から順）。欄が5つあり、初めの欄が「<年>年<月>月<日>日 <時>:<分>」のもの
function backupRows(wrapper: VueWrapper): BackupRow[] {
  return mainOf(wrapper)
    .findAll('*')
    .filter((item) => item.element.children.length === COLUMNS.length && /^\d{4}年\d{1,2}月\d{1,2}日\d{2}:\d{2}$/.test(cellTexts(item.element)[0]))
    .map((item) => {
      const cells = cellTexts(item.element)
      return {
        element: item.element,
        dateTime: cells[0],
        kind: cells[1],
        memoText: cells[2],
        memoInput: item.element.children[2].querySelector('input'),
        voucherCount: cells[3],
        buttons: Array.from(item.element.querySelectorAll('button')).map((button) => compact(button.textContent ?? '')),
      }
    })
}

// 保存した日時がその savedAt の行。1つでなければ失敗させる
function rowAt(wrapper: VueWrapper, savedAt: string): BackupRow {
  const found = backupRows(wrapper).filter((row) => row.kind !== '現在の帳簿' && row.dateTime === compact(dateTimeLabel(savedAt)))
  if (found.length !== 1) throw new Error(`保存した日時が ${dateTimeLabel(savedAt)} の行が${found.length}個ある（1個のはず）`)
  return found[0]
}

function rowButton(row: BackupRow, name: string): HTMLButtonElement {
  const found = Array.from(row.element.querySelectorAll('button')).filter((button) => compact(button.textContent ?? '') === compact(name))
  if (found.length !== 1) throw new Error(`行に「${name}」のボタンが${found.length}個ある（1個のはず）`)
  return found[0]
}

async function pressRowButton(row: BackupRow, name: string): Promise<void> {
  rowButton(row, name).click()
  await flushPromises()
}

// 「現在の時点を保存」のボタン（キーの札が前に付く）
function saveNowButton(wrapper: VueWrapper) {
  const found = mainOf(wrapper)
    .findAll('button')
    .filter((item) => textOf(item).endsWith(compact(SAVE_NOW)))
  if (found.length !== 1) throw new Error(`「${SAVE_NOW}」のボタンが${found.length}個ある（1個のはず）`)
  return found[0]
}

async function saveNow(wrapper: VueWrapper, store: LedgerStore): Promise<void> {
  await click(saveNowButton(wrapper))
  await settle(store)
}

async function pressCommandS(store: LedgerStore): Promise<KeyboardEvent> {
  const event = new KeyboardEvent('keydown', { key: 's', metaKey: true, bubbles: true, cancelable: true })
  window.dispatchEvent(event)
  await settle(store)
  return event
}

function backupSelect(wrapper: VueWrapper) {
  return mainOf(wrapper).get<HTMLSelectElement>('select[aria-label="バックアップを見る年"]')
}

function backupAboutText(wrapper: VueWrapper): string {
  return textOf(mainOf(wrapper).get('.backup-about'))
}

// 選択で「勘定科目などの設定」を選ぶ
async function selectSettings(wrapper: VueWrapper, store: LedgerStore): Promise<void> {
  const select = backupSelect(wrapper)
  const option = Array.from(select.element.options).find((item) => compact(item.textContent ?? '') === compact(SETTINGS_OPTION))
  if (option === undefined) throw new Error(`選択に「${SETTINGS_OPTION}」が無い`)
  await select.setValue(option.value)
  await settle(store)
}

// ヘッダーの、保存の知らせ（role="status"）に出ている文字
function headerNotice(wrapper: VueWrapper): string {
  return wrapper
    .get('header')
    .findAll('[role="status"]')
    .map((item) => textOf(item))
    .join('')
}

// ヘッダーの「保存できませんでした」の札に、マウスを乗せると出る理由（title）。札が1つだけ出ていることも確かめる
function headerFailureTitle(wrapper: VueWrapper): string | undefined {
  const tags = wrapper
    .get('header')
    .findAll('[role="status"] [title]')
    .filter((item) => compact(item.text()) === compact('保存できませんでした'))
  expect(tags).toHaveLength(1)
  return tags[0].attributes('title')
}

function requireDialog(): HTMLElement {
  const dialog = openNoticeDialog()
  if (dialog === null) throw new Error('確認の窓が出ていない')
  return dialog
}

// 行の「この時点に戻す」を押し、窓の「この時点に戻す」を押す
async function restoreRow(wrapper: VueWrapper, store: LedgerStore, savedAt: string): Promise<void> {
  await pressRowButton(rowAt(wrapper, savedAt), RESTORE)
  await clickInDialog(requireDialog(), RESTORE)
  await settle(store)
}

// バックアップのフォルダにある、節目の理由が reason のバックアップ
async function backupsWithReason(target: Target, folder: string, dir: string, reason: string) {
  const found = []
  for (const name of await fileNamesIn(target.storage, folder, dir)) {
    const read = await readBackup(target.storage, folder, `${dir}/${name}`)
    if (read.backup.reason === reason) found.push({ name, ...read })
  }
  return found
}

// 「現在の時点を保存」で取った、その年の帳簿のファイルのバックアップの savedAt（1つだけのとき）
async function onlyManualSavedAt(target: Target, folder: string, dir: string): Promise<string> {
  const names = (await fileNamesIn(target.storage, folder, dir)).filter((name) => name.endsWith('-manual.json'))
  if (names.length !== 1) throw new Error(`自分で保存したバックアップが${names.length}個ある（1個のはず）`)
  return (await readBackup(target.storage, folder, `${dir}/${names[0]}`)).original.savedAt as string
}

// 摘要を1つ足す（office.json だけが変わる）
function addDescription(store: LedgerStore): void {
  store.applyChange('office', (file) => ({ ...file, descriptions: [...file.descriptions, { id: 't_aaaaaaaaaaa1', text: '架空の摘要', kana: 'KAKUUNOTEKIYOU' }] }))
}

describe('バックアップの欄', () => {
  it('勘定科目などの設定の一覧を読めないときは、年度の画面に読む許可の案内を出す', async () => {
    const { wrapper, store, hooks } = await setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    hooks.beforeListDir = async (_folder, path) => {
      if (path === OFFICE_DIR) throw new Error('Permission denied (os error 13)')
    }

    await selectSettings(wrapper, store)

    expect(alertTexts(wrapper)).toContain(compact('ファイルを開く許可がありません。ファイルのアクセス権を確かめてください。'))
  })

  it('見出し・選択・「現在の時点を保存」・説明文・一覧の見出しが出て、いちばん上は「現在の帳簿」の行', async () => {
    const { wrapper, store, storage, folder } = await setup()

    const main = mainOf(wrapper)
    expect(main.findAll('*').some((item) => textOf(item) === 'バックアップ')).toBe(true)
    expect(Array.from(backupSelect(wrapper).element.options).map((option) => compact(option.textContent ?? ''))).toEqual([`${YEAR}年`, SETTINGS_OPTION])
    expect(saveNowButton(wrapper).attributes('disabled')).toBeUndefined()
    expect(hasBackupHeader(wrapper)).toBe(true)
    const savedAt = (await readJson(storage, folder, YEAR_FILE)).savedAt as string
    const rows = backupRows(wrapper)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ dateTime: compact(dateTimeLabel(savedAt)), kind: '現在の帳簿', memoText: '', memoInput: null, voucherCount: '2件', buttons: [] })

    const yearAbout = backupAboutText(wrapper)
    await selectSettings(wrapper, store)

    expect(backupRows(wrapper).map((row) => row.kind)).toEqual(['現在の帳簿'])
    expect([yearAbout, backupAboutText(wrapper)]).toEqual([`${YEAR_BACKUP_ABOUT}${MEMO_GUIDANCE}`, `${SETTINGS_BACKUP_ABOUT}${MEMO_GUIDANCE}`])
  })

  it('開いたばかりの帳簿には、開いたときに取った「自動」の行が、年度にも「勘定科目などの設定」にも1つある', async () => {
    const { wrapper, store, storage, folder } = await setupWithOpenBackups()
    const savedAt = (await readJson(storage, folder, YEAR_FILE)).savedAt as string

    expect(backupRows(wrapper).map((row) => ({ dateTime: row.dateTime, kind: row.kind, count: row.voucherCount }))).toEqual([
      { dateTime: compact(dateTimeLabel(savedAt)), kind: '現在の帳簿', count: '2件' },
      { dateTime: compact(dateTimeLabel(savedAt)), kind: '自動', count: '2件' },
    ])
    expect((await readBackup(storage, folder, `${YEAR_DIR}/${stampOf(savedAt)}-auto.json`)).backup).toMatchObject({ kind: 'auto', reason: null, keep: false })

    await selectSettings(wrapper, store)

    expect(backupRows(wrapper).map((row) => row.kind)).toEqual(['現在の帳簿', '自動'])
  })

  it('一覧は新しい順で、同じ時刻は写した日時の新しい順。札・節目の文言・仕訳の合計が出て、名前の形が違うファイルは出ない', async () => {
    const stamp = '2025-11-20T100000'
    const savedAt = '2025-11-20T10:00:00+09:00'
    const { wrapper } = await setup(async ({ target, folder }) => {
      const seed = (options: SeedBackup) => seedBackup(target.inner, folder, YEAR_FILE, options)
      await seed({ savedAt: '2025-11-01T09:00:00+09:00' })
      await seed({ savedAt: '2025-11-02T09:00:00+09:00', reason: 'migrate', keep: true })
      await seed({ savedAt: '2025-11-03T09:00:00+09:00', reason: 'import', keep: true })
      await seed({ savedAt: '2025-11-04T09:00:00+09:00', reason: 'conflict', keep: true })
      await seed({ savedAt: '2025-11-05T09:00:00+09:00', reason: 'restore', keep: true })
      await seed({ savedAt: '2025-11-06T09:00:00+09:00', kind: 'manual', memo: '申告前' })
      // 同じ時刻の2つ。番号の無い方を、あとで写したものにする
      await seed({ savedAt, name: `${stamp}-auto.json`, reason: 'reopen', keep: true, takenAt: '2025-11-20T10:00:09+09:00', edit: (original) => ({ ...original, revision: 9001 }) })
      await seed({ savedAt, name: `${stamp}-auto-2.json`, reason: 'close', keep: true, takenAt: '2025-11-20T10:00:05+09:00' })
      for (const name of [`${stamp}-auto 2.json`, `${stamp}-auto-1.json`, `${stamp}-auto-02.json`, `${stamp}-auto.json.tmp-d_x`]) await seed({ savedAt, name })
    })

    const rows = backupRows(wrapper).slice(1)

    for (const row of rows) expect(row.buttons, row.dateTime).toEqual([DELETE, RESTORE])
    for (const row of rows.filter((row) => row.kind === '自動')) expect(row.memoInput, row.dateTime).toBeNull()
    expect(rows.map((row) => ({ dateTime: row.dateTime, kind: row.kind, memo: row.memoInput === null ? row.memoText : row.memoInput.value, count: row.voucherCount }))).toEqual([
      { dateTime: compact(dateTimeLabel(savedAt)), kind: '自動', memo: '確定の解除の直前', count: '2件' },
      { dateTime: compact(dateTimeLabel(savedAt)), kind: '自動', memo: '確定の直前', count: '2件' },
      { dateTime: '2025年11月6日09:00', kind: '自分で保存', memo: '申告前', count: '2件' },
      { dateTime: '2025年11月5日09:00', kind: '自動', memo: compact('バックアップに戻す直前'), count: '2件' },
      { dateTime: '2025年11月4日09:00', kind: '自動', memo: compact('ほかのパソコンと食い違ったときの内容'), count: '2件' },
      { dateTime: '2025年11月3日09:00', kind: '自動', memo: compact('データの取り込みの直前'), count: '2件' },
      { dateTime: '2025年11月2日09:00', kind: '自動', memo: compact('保存形式の変換の直前'), count: '2件' },
      { dateTime: '2025年11月1日09:00', kind: '自動', memo: '—', count: '2件' },
    ])
    const styledMemos = rows.map((row) => row.element.querySelector('.backup-memo > span.m')?.textContent)
    expect(styledMemos).toContain('確定の直前')
    expect(styledMemos).toContain('—')
  })

  it('メモの欄は、自分で保存した行にだけある（30文字まで）', async () => {
    const { wrapper } = await setup(async ({ target, folder }) => {
      await seedBackup(target.inner, folder, YEAR_FILE, { savedAt: '2025-11-01T09:00:00+09:00' })
      await seedBackup(target.inner, folder, YEAR_FILE, { savedAt: '2025-11-06T09:00:00+09:00', kind: 'manual' })
    })

    const manual = rowAt(wrapper, '2025-11-06T09:00:00+09:00')
    // どの行のメモかが分かるよう、読み上げ名に日時を入れる
    expect(manual.memoInput?.getAttribute('aria-label')).toBe(`${dateTimeLabel('2025-11-06T09:00:00+09:00')} のバックアップのメモ`)
    expect(manual.memoInput?.getAttribute('maxlength')).toBe('30')
    expect(manual.memoInput?.getAttribute('placeholder')).toBe('メモを書く')
    expect(rowAt(wrapper, '2025-11-01T09:00:00+09:00').memoInput).toBeNull()
  })

  it('日時が同じ行は、読み上げ名に上からの順を足して区別し、日時が重ならない行には足さない', async () => {
    const stamp = '2025-11-20T100000'
    const savedAt = '2025-11-20T10:00:00+09:00'
    const single = '2025-11-06T09:00:00+09:00'
    const { wrapper } = await setup(async ({ target, folder }) => {
      await seedBackup(target.inner, folder, YEAR_FILE, { savedAt, name: `${stamp}-manual.json`, kind: 'manual', takenAt: '2025-11-20T10:00:09+09:00' })
      await seedBackup(target.inner, folder, YEAR_FILE, { savedAt, name: `${stamp}-manual-2.json`, kind: 'manual', takenAt: '2025-11-20T10:00:05+09:00' })
      await seedBackup(target.inner, folder, YEAR_FILE, { savedAt: single, kind: 'manual' })
    })

    const rows = backupRows(wrapper).slice(1)
    const labelsOf = (pick: (row: BackupRow) => Element | null | undefined) => rows.map((row) => pick(row)?.getAttribute('aria-label'))
    const memoLabels = labelsOf((row) => row.memoInput)
    const deleteLabels = labelsOf((row) => rowButton(row, DELETE))
    const restoreLabels = labelsOf((row) => rowButton(row, RESTORE))

    const same = dateTimeLabel(savedAt)
    expect(memoLabels).toEqual([`${same}（1番め） のバックアップのメモ`, `${same}（2番め） のバックアップのメモ`, `${dateTimeLabel(single)} のバックアップのメモ`])
    expect(deleteLabels).toEqual([`${same}（1番め） のバックアップを削除`, `${same}（2番め） のバックアップを削除`, `${dateTimeLabel(single)} のバックアップを削除`])
    expect(restoreLabels).toEqual([`${same}（1番め） の時点に戻す`, `${same}（2番め） の時点に戻す`, `${dateTimeLabel(single)} の時点に戻す`])
    // 画面に見える日時は変えない
    expect(rows.map((row) => row.dateTime)).toEqual([compact(same), compact(same), compact(dateTimeLabel(single))])
  })

  it('読めないバックアップの行は、日時と種類を名前から出し、メモと仕訳の合計は空で、「削除」だけを出す', async () => {
    const { wrapper } = await setup(async ({ target, folder }) => {
      await seedText(target.inner, folder, `${YEAR_DIR}/2025-11-07T093000-manual.json`, '{ "壊れた": ')
      await seedText(target.inner, folder, `${YEAR_DIR}/2025-11-08T093000-auto.json`, '{ "壊れた": ')
    })

    const rows = backupRows(wrapper).slice(1)

    expect(rows).toMatchObject([
      { dateTime: '2025年11月8日09:30', kind: '自動', memoText: '', memoInput: null, voucherCount: '', buttons: [DELETE] },
      { dateTime: '2025年11月7日09:30', kind: '自分で保存', memoText: '', memoInput: null, voucherCount: '', buttons: [DELETE] },
    ])
  })

  it('「勘定科目などの設定」を選ぶと、説明文と一覧が office.json のものに変わり、仕訳の合計は空', async () => {
    const { wrapper, store, storage, folder } = await setup(async ({ target, folder }) => {
      await seedBackup(target.inner, folder, OFFICE_FILE, { savedAt: '2025-11-06T09:00:00+09:00', kind: 'manual' })
      await seedBackup(target.inner, folder, YEAR_FILE, { savedAt: '2025-11-01T09:00:00+09:00' })
    })

    await selectSettings(wrapper, store)

    const savedAt = (await readJson(storage, folder, OFFICE_FILE)).savedAt as string
    expect(backupRows(wrapper).map((row) => ({ dateTime: row.dateTime, kind: row.kind, count: row.voucherCount }))).toEqual([
      { dateTime: compact(dateTimeLabel(savedAt)), kind: '現在の帳簿', count: '' },
      { dateTime: '2025年11月6日09:00', kind: '自分で保存', count: '' },
    ])
    expect(backupAboutText(wrapper)).toBe(`${SETTINGS_BACKUP_ABOUT}${MEMO_GUIDANCE}`)
  })
})

describe('現在の時点を保存', () => {
  it('ボタンを押すと、その年の帳簿のファイルと office.json のいまの内容が「自分で保存」で残り、一覧に行が増え、ヘッダーに知らせが出る', async () => {
    const target = await setup()
    const { wrapper, store, storage, folder } = target
    const texts = await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE])
    expect(backupRows(wrapper).map((row) => row.kind)).toEqual(['現在の帳簿'])
    const yearAboutBeforeSave = backupAboutText(wrapper)

    await saveNow(wrapper, store)

    const yearNames = await fileNamesIn(storage, folder, YEAR_DIR)
    const officeNames = await fileNamesIn(storage, folder, OFFICE_DIR)
    expect(yearNames).toEqual([`${stampOf(JSON.parse(texts[YEAR_FILE]).savedAt)}-manual.json`])
    expect(officeNames).toEqual([`${stampOf(JSON.parse(texts[OFFICE_FILE]).savedAt)}-manual.json`])
    const year = await readBackup(storage, folder, `${YEAR_DIR}/${yearNames[0]}`)
    const office = await readBackup(storage, folder, `${OFFICE_DIR}/${officeNames[0]}`)
    expect(year.backup).toMatchObject({ kind: 'manual', reason: null, memo: null, keep: true, voucherCount: 2 })
    expect(year.original).toEqual(JSON.parse(texts[YEAR_FILE]))
    expect(office.backup).toMatchObject({ kind: 'manual', reason: null, memo: null, keep: true, voucherCount: null })
    expect(office.original).toEqual(JSON.parse(texts[OFFICE_FILE]))
    expect(await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE])).toEqual(texts)
    expect(backupRows(wrapper).map((row) => row.kind)).toEqual(['現在の帳簿', '自分で保存'])
    expect(headerNotice(wrapper)).toContain(compact('現在の時点を保存しました'))

    const yearAboutAfterSave = backupAboutText(wrapper)
    await selectSettings(wrapper, store)

    expect(backupRows(wrapper).map((row) => row.kind)).toEqual(['現在の帳簿', '自分で保存'])
    expect([yearAboutBeforeSave, yearAboutAfterSave, backupAboutText(wrapper)]).toEqual([
      `${YEAR_BACKUP_ABOUT}${MEMO_GUIDANCE}`,
      `${YEAR_BACKUP_ABOUT}${MEMO_GUIDANCE}`,
      `${SETTINGS_BACKUP_ABOUT}${MEMO_GUIDANCE}`,
    ])
  })

  it('前に保存してから変わっていなければ、何も書かず、「前に保存してから変わっていません」を出す', async () => {
    const { wrapper, store, folder, writesIn, clearWrites } = await setup()
    await saveNow(wrapper, store)
    clearWrites()

    await saveNow(wrapper, store)

    expect(writesIn(folder)).toEqual([])
    expect(headerNotice(wrapper)).toContain(compact('前に保存してから変わっていません'))
    expect(backupRows(wrapper).map((row) => row.kind)).toEqual(['現在の帳簿', '自分で保存'])
  })

  it('片方のファイルだけが変わったときは、変わった方だけを写し、「現在の時点を保存しました」を出す', async () => {
    const { wrapper, store, storage, folder } = await setup()
    await saveNow(wrapper, store)
    const officeBackups = await fileTextsIn(storage, folder, OFFICE_DIR)
    saveCashIncome(store, 700, '架空の追加の売上')
    await settle(store)

    await saveNow(wrapper, store)

    expect(await fileNamesIn(storage, folder, YEAR_DIR)).toHaveLength(2)
    expect(await fileTextsIn(storage, folder, OFFICE_DIR)).toEqual(officeBackups)
    expect(headerNotice(wrapper)).toContain(compact('現在の時点を保存しました'))
    expect(backupRows(wrapper).map((row) => ({ kind: row.kind, count: row.voucherCount }))).toEqual([
      { kind: '現在の帳簿', count: '3件' },
      { kind: '自分で保存', count: '3件' },
      { kind: '自分で保存', count: '2件' },
    ])
  })

  it('command + S は、年度の画面のほかの画面でも効き、既定の動きを止める', async () => {
    const { wrapper, store, storage, folder } = await setup()
    await click(clickableByName(wrapper.get('nav'), '仕訳日記帳'))

    const event = await pressCommandS(store)

    expect(event.defaultPrevented).toBe(true)
    expect(await fileNamesIn(storage, folder, YEAR_DIR)).toHaveLength(1)
    expect((await readBackup(storage, folder, `${YEAR_DIR}/${(await fileNamesIn(storage, folder, YEAR_DIR))[0]}`)).backup).toMatchObject({ kind: 'manual', keep: true })
    expect(headerNotice(wrapper)).toContain(compact('現在の時点を保存しました'))
  })

  it('年度の画面で command + S を押すと、一覧に行が増える', async () => {
    const { wrapper, store } = await setup()

    await pressCommandS(store)

    expect(backupRows(wrapper).map((row) => row.kind)).toEqual(['現在の帳簿', '自分で保存'])
  })

  it('帳簿の保存に失敗しているときは写さず、「保存できませんでした」のままにする', async () => {
    const target = await setup()
    const { wrapper, store, storage, folder } = target
    vi.spyOn(console, 'error').mockImplementation(() => {})
    target.hooks.beforeSave = async (_folder, path) => {
      if (path === YEAR_FILE) throw new Error(`一時ファイルを作れません（${folder}/${path}.tmp-d_aaaaaaaaaaaa）: 書き込めない`)
    }
    saveCashIncome(store, 700, '架空の追加の売上')
    await settle(store)
    expect(headerNotice(wrapper)).toContain(compact('保存できませんでした'))

    await pressCommandS(store)

    expect(await fileNamesIn(storage, folder, YEAR_DIR)).toEqual([])
    expect(await fileNamesIn(storage, folder, OFFICE_DIR)).toEqual([])
    expect(headerNotice(wrapper)).toContain(compact('保存できませんでした'))
    expect(headerNotice(wrapper)).not.toContain(compact('現在の時点を保存しました'))
    // 帳簿の保存の失敗の理由と保存先を、現在の時点の保存の失敗より先に出す
    const title = headerFailureTitle(wrapper)
    expect(title).toContain('書き込めない')
    const destination = `${folder}/${YEAR_FILE}`
    expect(title).toContain(`保存先: ${destination}`)
    expect(title?.split(destination)).toHaveLength(2)
  })

  it('バックアップを書けなかったときは、「保存できませんでした」を出し、帳簿のファイルは変わらない', async () => {
    const target = await setup()
    const { wrapper, store, storage, folder } = target
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const texts = await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE])
    target.hooks.beforeSave = async (_folder, path) => {
      if (path.startsWith('backups/')) throw new Error('Permission denied (os error 13)')
    }

    await pressCommandS(store)

    expect(headerNotice(wrapper)).toContain(compact('保存できませんでした'))
    // 帳簿の保存は失敗していないので、現在の時点の保存の失敗の理由を出す（保存先の行は付かない）
    const title = headerFailureTitle(wrapper)
    expect(title).toContain('帳簿に書き込む許可がありません。帳簿のアクセス権とロックを確かめてください。')
    expect(title).not.toMatch(/Permission denied|os error/)
    expect(title).not.toContain('保存先: ')
    expect(await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE])).toEqual(texts)
  })
})

describe('メモ', () => {
  it('自分で保存した行のメモを書くと、そのファイルの memo だけが変わり、名前とほかの中身は変わらない', async () => {
    const { wrapper, store, storage, folder } = await setup(async ({ target, folder }) => {
      await seedBackup(target.inner, folder, YEAR_FILE, { savedAt: '2025-11-01T09:00:00+09:00' })
      await seedBackup(target.inner, folder, YEAR_FILE, { savedAt: '2025-11-06T09:00:00+09:00', kind: 'manual' })
    })
    const name = '2025-11-06T090000-manual.json'
    const before = await fileTextsIn(storage, folder, YEAR_DIR)
    const texts = await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE])
    const input = rowAt(wrapper, '2025-11-06T09:00:00+09:00').memoInput
    if (input === null) throw new Error('メモの欄が無い')

    input.focus()
    input.value = '申告前'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.blur()
    await settle(store)

    const after = await fileTextsIn(storage, folder, YEAR_DIR)
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort())
    const beforeJson = JSON.parse(before[name])
    expect(JSON.parse(after[name])).toEqual({ ...beforeJson, backup: { ...beforeJson.backup, memo: '申告前' } })
    for (const other of Object.keys(before).filter((key) => key !== name)) expect(after[other], other).toBe(before[other])
    expect(await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE])).toEqual(texts)
  })

  async function setupTwoManual(hasWindows = false) {
    const context = await setup(async ({ target, folder }) => {
      if (hasWindows) target.storage.windows = windowHub(target.storage).storage.windows
      await seedBackup(target.inner, folder, YEAR_FILE, { savedAt: '2025-11-05T09:00:00+09:00', kind: 'manual' })
      await seedBackup(target.inner, folder, YEAR_FILE, { savedAt: '2025-11-06T09:00:00+09:00', kind: 'manual' })
    })
    const memoAt = (savedAt: string): HTMLInputElement => {
      const input = rowAt(context.wrapper, savedAt).memoInput
      if (input === null) throw new Error('メモの欄が無い')
      return input
    }
    const typeMemo = (input: HTMLInputElement, text: string): void => {
      input.focus()
      input.value = text
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    const savedMemoOf = async (name: string): Promise<unknown> => JSON.parse((await fileTextsIn(context.storage, context.folder, YEAR_DIR))[name]).backup.memo
    return { ...context, first: memoAt('2025-11-06T09:00:00+09:00'), second: memoAt('2025-11-05T09:00:00+09:00'), typeMemo, savedMemoOf }
  }

  it.each([
    { request: '閉じる', firstWrite: '成功', firstMemo: '終了直前のメモ' },
    { request: '終了', firstWrite: '成功', firstMemo: '終了直前のメモ' },
    { request: '閉じる', firstWrite: '失敗', firstMemo: null },
    { request: '終了', firstWrite: '失敗', firstMemo: null },
  ])('「$request」の要求は、自動バックアップ中に入力したメモの保存が「$firstWrite」でも、あとから入力した別の行のメモを書き終えるまで待つ', async ({ request, firstWrite, firstMemo }) => {
    if (firstWrite === '失敗') vi.spyOn(console, 'error').mockImplementation(() => {})
    const { hooks, requestClose, requestTerminate, first, second, typeMemo, savedMemoOf } = await setupTwoManual()
    const autoStarted = deferred()
    const auto = deferred()
    const memoStarted = deferred()
    const memo = deferred()
    const secondStarted = deferred()
    const secondMemo = deferred()
    const secondName = '2025-11-05T090000-manual.json'
    const name = '2025-11-06T090000-manual.json'
    hooks.beforeSave = async (_folder, path) => {
      if (path === `${YEAR_DIR}/${name}`) {
        memoStarted.release()
        await memo.promise
        if (firstWrite === '失敗') throw new Error('書き込めない')
      } else if (path === `${YEAR_DIR}/${secondName}`) {
        secondStarted.release()
        await secondMemo.promise
      } else if (path.startsWith('backups/')) {
        autoStarted.release()
        await auto.promise
      }
    }

    let isFinished = false
    const answer = (request === '閉じる' ? requestClose() : requestTerminate()).finally(() => { isFinished = true })
    await autoStarted.promise
    typeMemo(first, '終了直前のメモ')
    auto.release()
    await memoStarted.promise
    await flushPromises()
    const isFinishedBeforeSave = isFinished
    typeMemo(second, '待機中の追加メモ')
    second.blur()
    memo.release()
    await secondStarted.promise
    await flushPromises()
    const isFinishedBeforeSecondSave = isFinished
    secondMemo.release()

    expect(await answer).toBe(request === '閉じる' ? true : undefined)
    expect([isFinishedBeforeSave, isFinishedBeforeSecondSave]).toEqual([false, false])
    expect(await savedMemoOf(name)).toBe(firstMemo)
    expect(await savedMemoOf(secondName)).toBe('待機中の追加メモ')
  })

  it.each([
    { request: '閉じる', added: '追記', memo: '確認済', writeCount: 2 },
    { request: '終了', added: '追記', memo: '確認済', writeCount: 2 },
    { request: '閉じる', added: '追記なし', memo: '確認', writeCount: 1 },
    { request: '終了', added: '追記なし', memo: '確認', writeCount: 1 },
  ])('「$request」の要求は、メモを書いている間に欄を離れずに打った分も書き終えるまで待ち、変わっていないメモは書き直さない（$added）', async ({ request, added, memo, writeCount }) => {
    const { hooks, requestClose, requestTerminate, first, typeMemo, savedMemoOf } = await setupTwoManual()
    const name = '2025-11-06T090000-manual.json'
    const autoStarted = deferred()
    const auto = deferred()
    const started = deferred()
    const writes = [deferred(), deferred()]
    let startedCount = 0
    hooks.beforeSave = async (_folder, path) => {
      if (path === `${YEAR_DIR}/${name}`) {
        const write = writes[startedCount]
        startedCount += 1
        started.release()
        await write.promise
      } else if (path.startsWith('backups/')) {
        autoStarted.release()
        await auto.promise
      }
    }

    let isFinished = false
    const answer = (request === '閉じる' ? requestClose() : requestTerminate()).finally(() => { isFinished = true })
    // 画面の最後の確定で書き始めるように、自動のバックアップを書いている間に打つ
    await autoStarted.promise
    typeMemo(first, '確認')
    auto.release()
    await started.promise
    await flushPromises()
    if (added === '追記') typeMemo(first, memo)
    expect(document.activeElement).toBe(first)
    writes[0].release()
    await flushPromises()
    const isFinishedAfterFirstWrite = isFinished
    writes[1].release()

    expect(await answer).toBe(request === '閉じる' ? true : undefined)
    expect(isFinishedAfterFirstWrite).toBe(added === '追記なし')
    expect(await savedMemoOf(name)).toBe(memo)
    expect(startedCount).toBe(writeCount)
  })

  // メモを書き終えたあと、答えを返すまでに待つ処理。どちらの間も、画面は入力を受け付ける
  it.each(
    (['閉じる', '終了'] as const).flatMap((request) =>
      (['別ウインドウを閉じている', '印を消している'] as const).flatMap((step) => [
        { request, step, added: '追記', memo: '確認済', writeCount: 2 },
        { request, step, added: '追記なし', memo: '確認', writeCount: 1 },
      ]),
    ),
  )('「$request」の要求は、「$step」間に欄を離れずに打った分も書き終えるまで待つ（$added）', async ({ request, step, added, memo, writeCount }) => {
    const { hooks, storage, folder, requestClose, requestTerminate, first, typeMemo, savedMemoOf } = await setupTwoManual(true)
    const name = '2025-11-06T090000-manual.json'
    const stepStarted = deferred()
    const stepEnd = deferred()
    if (step === '別ウインドウを閉じている') {
      const windows = storage.windows
      if (windows === undefined) throw new Error('別ウインドウを扱う口が無い')
      const closeOthers = windows.closeOthers
      windows.closeOthers = async () => {
        stepStarted.release()
        await stepEnd.promise
        await closeOthers()
      }
    } else {
      const removeFile = storage.removeFile
      storage.removeFile = async (target, path) => {
        if (path.startsWith('locks/')) {
          stepStarted.release()
          await stepEnd.promise
        }
        await removeFile(target, path)
      }
    }
    const secondWrite = deferred()
    let startedCount = 0
    hooks.beforeSave = async (_folder, path) => {
      if (path !== `${YEAR_DIR}/${name}`) return
      startedCount += 1
      if (startedCount === 2) await secondWrite.promise
    }

    typeMemo(first, '確認')
    let isFinished = false
    const answer = (request === '閉じる' ? requestClose() : requestTerminate()).finally(() => { isFinished = true })
    await stepStarted.promise
    await flushPromises()
    expect(await savedMemoOf(name)).toBe('確認')
    if (added === '追記') typeMemo(first, memo)
    expect(document.activeElement).toBe(first)
    stepEnd.release()
    await flushPromises()
    const isFinishedAfterStep = isFinished
    secondWrite.release()

    expect(await answer).toBe(request === '閉じる' ? true : undefined)
    expect(isFinishedAfterStep).toBe(added === '追記なし')
    expect(await savedMemoOf(name)).toBe(memo)
    expect(startedCount).toBe(writeCount)
    expect(await storage.listDir(folder, 'locks')).toEqual([])
  })

  it('続けて2つの行にメモを書くと、前の行の保存で一覧を読み直しても打った文字が消えず、どちらも保存される', async () => {
    const { store, first, second, typeMemo, savedMemoOf } = await setupTwoManual()

    typeMemo(first, '架空のメモ1')
    first.blur()
    typeMemo(second, '架空のメモ2')
    await settle(store)
    expect(second.value).toBe('架空のメモ2')
    second.blur()
    await settle(store)

    expect([first.value, second.value]).toEqual(['架空のメモ1', '架空のメモ2'])
    expect(await savedMemoOf('2025-11-06T090000-manual.json')).toBe('架空のメモ1')
    expect(await savedMemoOf('2025-11-05T090000-manual.json')).toBe('架空のメモ2')
  })

  it('前の行の保存が終わる前に次の行の欄を離れても、どちらのメモも保存される', async () => {
    const { store, first, second, typeMemo, savedMemoOf } = await setupTwoManual()

    typeMemo(first, '架空のメモ1')
    first.blur()
    typeMemo(second, '架空のメモ2')
    second.blur()
    await settle(store)

    expect(await savedMemoOf('2025-11-06T090000-manual.json')).toBe('架空のメモ1')
    expect(await savedMemoOf('2025-11-05T090000-manual.json')).toBe('架空のメモ2')
  })

  it('メモを打っている途中に「現在の時点を保存」で一覧が変わっても、打った文字が消えない', async () => {
    const { wrapper, store, first, typeMemo } = await setupTwoManual()
    const count = backupRows(wrapper).length

    typeMemo(first, '打っている途中')
    await saveNow(wrapper, store)

    expect(backupRows(wrapper).length).toBeGreaterThan(count)
    expect(first.isConnected).toBe(true)
    expect(first.value).toBe('打っている途中')
  })

  it('欄を離れずに、キーの「戻る」で画面を移っても、メモが保存される', async () => {
    const { store, session, first, typeMemo, savedMemoOf } = await setupTwoManual()

    typeMemo(first, '架空のメモ')
    session.navigate('cashbook')
    await settle(store)

    expect(await savedMemoOf('2025-11-06T090000-manual.json')).toBe('架空のメモ')
  })

  it('メモを変えずに欄を離れたときは、何も書かない', async () => {
    const { wrapper, store, folder, writesIn } = await setup(async ({ target, folder }) => {
      await seedBackup(target.inner, folder, YEAR_FILE, { savedAt: '2025-11-06T09:00:00+09:00', kind: 'manual', memo: '申告前' })
    })
    const input = rowAt(wrapper, '2025-11-06T09:00:00+09:00').memoInput
    if (input === null) throw new Error('メモの欄が無い')

    input.focus()
    input.blur()
    await settle(store)

    expect(writesIn(folder)).toEqual([])
  })
})

describe('バックアップの削除', () => {
  const AUTO_AT = '2025-11-01T09:00:00+09:00'
  const MANUAL_AT = '2025-11-06T09:00:00+09:00'

  async function setupTwo() {
    return setup(async ({ target, folder }) => {
      await seedBackup(target.inner, folder, YEAR_FILE, { savedAt: AUTO_AT })
      await seedBackup(target.inner, folder, YEAR_FILE, { savedAt: MANUAL_AT, kind: 'manual' })
    })
  }

  it('「削除」を押すと確認の窓が出て、初めのフォーカスは「やめる」', async () => {
    const { wrapper } = await setupTwo()

    await pressRowButton(rowAt(wrapper, AUTO_AT), DELETE)

    const dialog = requireDialog()
    expect(dialogTitle(dialog)).toBe(compact('このバックアップを削除しますか？'))
    expect(compact(dialog.textContent ?? '')).toContain(compact(`${dateTimeLabel(AUTO_AT)} のバックアップを削除します。帳簿は変わりません。`))
    expect(compact(dialog.textContent ?? '')).not.toContain(compact('訂正・削除の履歴に残ります'))
    expect(dialogButtonNames(dialog)).toEqual(['やめる', DELETE])
    expect(focusedButtonName()).toBe('やめる')
  })

  it('「やめる」を押すと、何も消さない', async () => {
    const { wrapper, store, folder, writesIn } = await setupTwo()
    await pressRowButton(rowAt(wrapper, AUTO_AT), DELETE)

    await clickInDialog(requireDialog(), 'やめる')
    await settle(store)

    expect(openNoticeDialog()).toBeNull()
    expect(writesIn(folder)).toEqual([])
    expect(backupRows(wrapper)).toHaveLength(3)
  })

  it('窓の「削除」を押すと、そのバックアップだけが消え、帳簿のファイルは変わらない', async () => {
    const { wrapper, store, storage, folder } = await setupTwo()
    const before = await fileTextsIn(storage, folder, YEAR_DIR)
    const texts = await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE])
    await pressRowButton(rowAt(wrapper, AUTO_AT), DELETE)

    await clickInDialog(requireDialog(), DELETE)
    await settle(store)

    const after = await fileTextsIn(storage, folder, YEAR_DIR)
    expect(Object.keys(after)).toEqual(['2025-11-06T090000-manual.json'])
    expect(after['2025-11-06T090000-manual.json']).toBe(before['2025-11-06T090000-manual.json'])
    expect(await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE])).toEqual(texts)
    expect(backupRows(wrapper).map((row) => row.kind)).toEqual(['現在の帳簿', '自分で保存'])
  })
})

describe('この時点に戻す（年度）', () => {
  // 「現在の時点を保存」で写してから、伝票を1つ足し、現金の開始残高を変えたところ
  async function setupChanged(prepare?: Parameters<typeof setup>[0]) {
    const context = await setup(prepare)
    const { wrapper, store } = context
    await saveNow(wrapper, store)
    const savedAt = await onlyManualSavedAt(context, context.folder, YEAR_DIR)
    saveCashIncome(store, 700, '架空の追加の売上')
    if (!store.changeAccounts({ type: 'setOpening', id: ACCOUNT.cash, opening: 36000 }).ok) throw new Error('開始残高を変えられなかった')
    await settle(store)
    context.clearWrites()
    return { ...context, savedAt }
  }

  it('確認の窓に、年度・日時・残るものが出て、初めのフォーカスは「やめる」', async () => {
    const { wrapper, savedAt } = await setupChanged()

    await pressRowButton(rowAt(wrapper, savedAt), RESTORE)

    const dialog = requireDialog()
    expect(dialogTitle(dialog)).toBe(compact('この時点に戻しますか？'))
    expect(compact(dialog.textContent ?? '')).toContain(
      compact(`${YEAR}年の帳簿を、${dateTimeLabel(savedAt)} の内容に戻します。戻す直前の内容は、バックアップに残ります。訂正・削除の履歴と伝票番号は、今のまま残ります。`),
    )
    expect(dialogButtonNames(dialog)).toEqual(['やめる', RESTORE])
    expect(focusedButtonName()).toBe('やめる')
  })

  it('戻し終えたら、ほかの年度の読み直しを待たずに窓を閉じる', async () => {
    const { wrapper, store, savedAt } = await setupChanged()
    await pressRowButton(rowAt(wrapper, savedAt), RESTORE)
    let finishListing = (): void => {}
    const listing = vi.spyOn(store, 'listOtherYearRows').mockImplementation(() => new Promise((resolve) => (finishListing = () => resolve([]))))

    await clickInDialog(requireDialog(), RESTORE)
    await vi.waitFor(() => expect(listing).toHaveBeenCalled())
    await flushPromises()

    expect(openNoticeDialog()).toBeNull()
    finishListing()
    await settle(store)
    listing.mockRestore()
  })

  it('窓を出している間は、command + S・command + F・「戻る」「進む」のキーが効かない', async () => {
    const { wrapper, store, storage, folder, writesIn, savedAt } = await setupChanged()
    // 「戻る」を押せるよう、ほかの画面から年度の画面へ来たところにする
    await click(clickableByName(wrapper.get('nav'), '仕訳日記帳'))
    await wrapper.get('header').get('button[aria-label="戻る"]').trigger('click')
    await settle(store)
    const title = textOf(mainOf(wrapper).get('h1'))
    const stepButton = (name: string) => wrapper.get('header').get<HTMLButtonElement>(`button[aria-label="${name}"]`).element
    expect(stepButton('進む').disabled).toBe(false)
    const backups = await fileNamesIn(storage, folder, YEAR_DIR)
    await pressRowButton(rowAt(wrapper, savedAt), RESTORE)
    const focused = requireDialog().contains(document.activeElement) ? (document.activeElement as HTMLElement) : null
    expect(focused).not.toBeNull()

    for (const key of ['s', 'f', ']', '[']) {
      focused?.dispatchEvent(new KeyboardEvent('keydown', { key, metaKey: true, bubbles: true, cancelable: true }))
      await settle(store)
    }

    expect(openNoticeDialog()).not.toBeNull()
    expect(textOf(mainOf(wrapper).get('h1'))).toBe(title)
    expect(stepButton('進む').disabled).toBe(false)
    expect(await fileNamesIn(storage, folder, YEAR_DIR)).toEqual(backups)
    expect(writesIn(folder)).toEqual([])
  })

  it('「やめる」を押すと、帳簿もファイルも変わらない', async () => {
    const { wrapper, store, folder, writesIn, savedAt } = await setupChanged()
    const before = openYearOf(store)
    await pressRowButton(rowAt(wrapper, savedAt), RESTORE)

    await clickInDialog(requireDialog(), 'やめる')
    await settle(store)

    expect(openYearOf(store)).toBe(before)
    expect(writesIn(folder)).toEqual([])
  })

  it('年度を戻すと、前の年の場所が同じでも一覧の件数と所得を読み直す', async () => {
    const target = createBackupStorage()
    const work = await setupWorkStore(target.inner)
    const previous = await createFilledBook(work, { year: YEAR - 1 })
    const folder = await writeNextYearBook(target, previous, YEAR - 1)
    const { wrapper, store } = await mountYearsPage(target.storage, folder)
    saveCashIncome(store, 500, '復元時に残す売上')
    await settle(store)
    await saveNow(wrapper, store)
    const savedAt = await onlyManualSavedAt(target, folder, YEAR_DIR)
    saveCashIncome(store, 1000, '復元で取り消す売上')
    await settle(store)
    saveCashIncome(work, 2000, '前の年の追加売上')
    await work.flushSaves()
    expect(yearRow(wrapper, '2024年')).toMatchObject({ voucherCount: '2', income: '5,000' })

    await restoreRow(wrapper, store, savedAt)

    expect(alertTexts(wrapper)).toEqual([])
    expect(openYearOf(store).vouchers).toHaveLength(1)
    expect(yearRow(wrapper, '2024年')).toMatchObject({ voucherCount: '3', income: '7,000' })
  })

  it('戻すと、開いている帳簿の伝票と勘定科目がその時点と一致し、保存して開き直しても同じ', async () => {
    const { wrapper, store, storage, inner, folder, savedAt } = await setupChanged()
    const manualName = `${stampOf(savedAt)}-manual.json`
    const saved = (await readBackup(storage, folder, `${YEAR_DIR}/${manualName}`)).original

    await restoreRow(wrapper, store, savedAt)

    expect(alertTexts(wrapper)).toEqual([])
    expect(openYearOf(store).vouchers).toEqual(saved.vouchers)
    expect(openYearOf(store).accounts).toEqual(saved.accounts)
    const reopened = await setupWorkStore(inner, () => OPENED_AT)
    await openWith(reopened, folder)
    expect(openYearOf(reopened).vouchers).toEqual(saved.vouchers)
    expect(openYearOf(reopened).accounts).toEqual(saved.accounts)
    expect(backupRows(wrapper)[0]).toMatchObject({ kind: '現在の帳簿', voucherCount: '2件' })
  })

  it('戻しても、訂正・削除の履歴は続きに増え、伝票番号と revision は巻き戻らない', async () => {
    const { wrapper, store, storage, folder, savedAt } = await setupChanged()
    const before = openYearOf(store)

    await restoreRow(wrapper, store, savedAt)

    const after = openYearOf(store)
    expect(after.history.slice(0, before.history.length)).toEqual(before.history)
    const added = after.history.slice(before.history.length)
    // 足した伝票の削除と、開始残高の変更の2つ以上
    expect(added.length).toBeGreaterThanOrEqual(2)
    expect(new Set(added.map((entry) => entry.cause))).toEqual(new Set(['restoreBackup']))
    expect(added[0].batch).not.toBeNull()
    expect(new Set(added.map((entry) => entry.batch)).size).toBe(1)
    expect(after.lastVoucherNo).toBe(before.lastVoucherNo)
    const onDisk = await readJson(storage, folder, YEAR_FILE)
    expect(onDisk.revision as number).toBeGreaterThan(before.revision)
    expect(onDisk.lastVoucherNo).toBe(before.lastVoucherNo)
    expect((onDisk.history as unknown[]).length).toBe(after.history.length)
  })

  it('戻す直前の内容が、節目のバックアップ（restore）に残り、取り消し・やり直しはできなくなる', async () => {
    const context = await setupChanged()
    const { wrapper, store, storage, folder, savedAt } = context
    const beforeText = await storage.readText(folder, YEAR_FILE)
    expect(store.canUndo.value).toBe(true)

    await restoreRow(wrapper, store, savedAt)

    const milestones = await backupsWithReason(context, folder, YEAR_DIR, 'restore')
    expect(milestones).toHaveLength(1)
    expect(milestones[0].backup).toMatchObject({ kind: 'auto', keep: true, voucherCount: 3 })
    expect(milestones[0].original).toEqual(JSON.parse(beforeText))
    expect(store.canUndo.value).toBe(false)
    expect(store.canRedo.value).toBe(false)
    const writes = context.writesIn(folder)
    expect(writes.indexOf(`save:${YEAR_DIR}/${milestones[0].name}`)).toBeLessThan(writes.indexOf(`save:${YEAR_FILE}`))
  })

  it('年度を戻しても、office.json と、ほかの年度のフォルダは変わらない', async () => {
    let nextFolder = ''
    const context = await setupChanged(async ({ target, folder }) => {
      nextFolder = await writeNextYearBook(target, folder, YEAR)
    })
    const { wrapper, store, storage, folder, savedAt } = context
    const officeText = await storage.readText(folder, OFFICE_FILE)
    const nextTexts = await textsOf(storage, nextFolder, [yearFileOf(YEAR + 1), OFFICE_FILE])

    await restoreRow(wrapper, store, savedAt)

    expect(await storage.readText(folder, OFFICE_FILE)).toBe(officeText)
    expect(context.writesIn(folder).filter((write) => write === `save:${OFFICE_FILE}` || write.startsWith(`save:${OFFICE_DIR}/`))).toEqual([])
    expect(context.writesIn(nextFolder)).toEqual([])
    expect(await textsOf(storage, nextFolder, [yearFileOf(YEAR + 1), OFFICE_FILE])).toEqual(nextTexts)
  })

  it('確定済みのときのバックアップに戻しても、未確定のままで、「確定」の履歴は足さない', async () => {
    const context = await setup(async ({ work }) => {
      // 確定して解除する（「確定の解除の直前」の分は、確定済みの内容）
      if (!(await work.closeYear()).ok) throw new Error('確定できなかった')
      await work.flushSaves()
      if (!(await work.reopenYear()).ok) throw new Error('確定を解除できなかった')
      await work.flushSaves()
    })
    const { wrapper, store, folder } = context
    const [closedBackup] = await backupsWithReason(context, folder, YEAR_DIR, 'reopen')
    expect(closedBackup.original.status).toBe('closed')
    saveCashIncome(store, 700, '架空の追加の売上')
    await settle(store)
    const before = openYearOf(store)
    const row = backupRows(wrapper).find((item) => item.memoText === compact('確定の解除の直前'))
    if (row === undefined) throw new Error('「確定の解除の直前」の行が無い')

    await pressRowButton(row, RESTORE)
    await clickInDialog(requireDialog(), RESTORE)
    await settle(store)

    const after = openYearOf(store)
    expect(after.status).toBe('open')
    expect(after.closedAt).toBeNull()
    expect(after.vouchers.map((voucher) => voucher.id)).toEqual((closedBackup.original.vouchers as { id: string }[]).map((voucher) => voucher.id))
    const added = after.history.slice(before.history.length)
    expect(added.length).toBeGreaterThan(0)
    expect(added.filter((entry) => entry.target === 'year')).toEqual([])
  })
})

describe('この時点に戻す（年度）と、開いたときに補った年度の一覧', () => {
  const SEEDED_AT = '2025-11-06T09:00:00+09:00'

  it('最近開いた帳簿から翌年を補ったまま年度を戻すと、office.json を書かず、次の伝票の変更で一覧を書き、履歴を消して開き直しても翌年を忘れない', async () => {
    let nextFolder = ''
    const context = await setup(async ({ target, work, folder }) => {
      nextFolder = await writeNextYearBook(target, folder, YEAR)
      // 翌年を最近開いた帳簿に入れる（年度の一覧と opening.from からは、翌年をたどれない）
      await openWith(work, nextFolder)
      await seedBackup(target.inner, folder, YEAR_FILE, { savedAt: SEEDED_AT, kind: 'manual' })
    })
    const { wrapper, store, session, storage, folder } = context
    const next = `${YEAR + 1}年`
    expect(yearRow(wrapper, next).actions).toContain(`${next}を開く`)
    const officeText = await storage.readText(folder, OFFICE_FILE)
    expect(JSON.parse(officeText).years).toEqual([{ year: YEAR, folder: '.' }])

    await restoreRow(wrapper, store, SEEDED_AT)

    expect(alertTexts(wrapper)).toEqual([])
    expect(context.writesIn(folder)).toContain(`save:${YEAR_FILE}`)
    expect(context.writesIn(folder)).not.toContain(`save:${OFFICE_FILE}`)
    expect(await storage.readText(folder, OFFICE_FILE)).toBe(officeText)
    expect(yearRow(wrapper, next).actions).toContain(`${next}を開く`)

    saveCashIncome(store, 700, '架空の追加の売上')
    await settle(store)
    expect((await readJson(storage, folder, OFFICE_FILE)).years).toEqual(expect.arrayContaining([expect.objectContaining({ year: YEAR + 1 })]))

    await store.clearRecentBooks()
    await session.openBook(folder)
    await settle(store)
    await openYearsPage(wrapper)
    await settle(store)
    expect(yearRow(wrapper, next).actions).toContain(`${next}を開く`)
    expect(hasClickable(mainOf(wrapper), `翌年（${YEAR + 1}年）を作成`)).toBe(false)
  })

  it('翌年を補ったまま年度を戻して書けなかったときも、元に戻し、次の伝票の変更で補った一覧を書く', async () => {
    let nextFolder = ''
    const context = await setup(async ({ target, work, folder }) => {
      nextFolder = await writeNextYearBook(target, folder, YEAR)
      await openWith(work, nextFolder)
      await seedBackup(target.inner, folder, YEAR_FILE, { savedAt: SEEDED_AT, kind: 'manual' })
    })
    const { wrapper, store, session, storage, folder } = context
    const next = `${YEAR + 1}年`
    const before = openYearOf(store)
    const texts = await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE])
    vi.spyOn(console, 'error').mockImplementation(() => {})
    context.hooks.beforeSave = async (_folder, path) => {
      if (path === YEAR_FILE) throw new Error('書き込めない')
    }

    await restoreRow(wrapper, store, SEEDED_AT)

    expect(alertTexts(wrapper)).not.toEqual([])
    expect(openYearOf(store)).toBe(before)
    expect(await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE])).toEqual(texts)
    expect(yearRow(wrapper, next).actions).toContain(`${next}を開く`)
    context.hooks.beforeSave = null

    saveCashIncome(store, 700, '架空の追加の売上')
    await settle(store)
    expect((await readJson(storage, folder, OFFICE_FILE)).years).toEqual(expect.arrayContaining([expect.objectContaining({ year: YEAR + 1 })]))

    await store.clearRecentBooks()
    await session.openBook(folder)
    await settle(store)
    await openYearsPage(wrapper)
    await settle(store)
    expect(yearRow(wrapper, next).actions).toContain(`${next}を開く`)
    expect(hasClickable(mainOf(wrapper), `翌年（${YEAR + 1}年）を作成`)).toBe(false)
  })
})

describe('この時点に戻す（勘定科目などの設定）', () => {
  it('一覧から外した翌年が読める場所にあっても、設定を戻したあとに一覧へ足し直さない', async () => {
    const target = createBackupStorage()
    const work = await setupWorkStore(target.inner)
    const folder = await createFilledBook(work, { year: 2026 })
    const { wrapper, store, session } = await mountYearsPage(target.storage, folder)
    // 帳簿を作ったときの office.json と保存した日時を分ける
    expect(store.changeAccounts({ type: 'rename', id: ACCOUNT.cash, name: '手元現金' }).ok).toBe(true)
    await settle(store)
    await saveNow(wrapper, store)
    const savedAt = await onlyManualSavedAt(target, folder, OFFICE_DIR)
    addDescription(store)
    await settle(store)
    await clickAndSettle(wrapper, store, '翌年（2027年）を作成')
    expect(openYearOf(store).year).toBe(2027)
    await session.openBook(folder)
    await settle(store)
    await openYearsPage(wrapper)
    await settle(store)
    // 翌年を一覧から外す（翌年のフォルダは、最近開いた帳簿にあり、読めるまま）
    expect(await store.removeYearFromList(2027)).toBeNull()
    await settle(store)
    const years = (await readJson(target.storage, folder, OFFICE_FILE)).years
    expect(years).toEqual([{ year: 2026, folder: '.' }])
    expect(hasClickable(mainOf(wrapper), '翌年（2027年）を作成')).toBe(true)
    await selectSettings(wrapper, store)

    await restoreRow(wrapper, store, savedAt)

    expect(alertTexts(wrapper)).toEqual([])
    expect(openOfficeOf(store).descriptions).toEqual([])
    expect(openOfficeOf(store).years).toEqual(years)
    expect((await readJson(target.storage, folder, OFFICE_FILE)).years).toEqual(years)
    expect(() => yearRow(wrapper, '2027年')).toThrow()
    expect(hasClickable(mainOf(wrapper), '翌年（2027年）を作成')).toBe(true)
  })

  it('確認方法8 設定を戻しても、翌年を忘れない', async () => {
    const target = createBackupStorage()
    const work = await setupWorkStore(target.inner)
    const folder = await createFilledBook(work, { year: 2026 })
    const { wrapper, store, session } = await mountYearsPage(target.storage, folder)
    expect(store.changeAccounts({ type: 'rename', id: ACCOUNT.cash, name: '手元現金' }).ok).toBe(true)
    await settle(store)
    await saveNow(wrapper, store)
    const savedAt = await onlyManualSavedAt(target, folder, OFFICE_DIR)
    addDescription(store)
    await settle(store)
    await clickAndSettle(wrapper, store, '翌年（2027年）を作成')
    expect(openYearOf(store).year).toBe(2027)
    await session.openBook(folder)
    await settle(store)
    await openYearsPage(wrapper)
    await settle(store)
    await selectSettings(wrapper, store)

    await restoreRow(wrapper, store, savedAt)

    expect(openOfficeOf(store).descriptions).toEqual([])
    expect(await readJson(target.storage, folder, OFFICE_FILE)).toMatchObject({ years: expect.arrayContaining([expect.objectContaining({ year: 2027 })]) })
    expect(yearRow(wrapper, '2027年').actions).toContain('2027年を開く')
    expect(hasClickable(mainOf(wrapper), '翌年（2027年）を作成')).toBe(false)
  })

  it('office.json だけがその時点に戻り、その年の帳簿のファイルは変わらない', async () => {
    const context = await setup()
    const { wrapper, store, storage, folder } = context
    await saveNow(wrapper, store)
    const savedAt = await onlyManualSavedAt(context, folder, OFFICE_DIR)
    const saved = (await readBackup(storage, folder, `${OFFICE_DIR}/${stampOf(savedAt)}-manual.json`)).original
    addDescription(store)
    await settle(store)
    const beforeOfficeText = await storage.readText(folder, OFFICE_FILE)
    const yearText = await storage.readText(folder, YEAR_FILE)
    await selectSettings(wrapper, store)
    context.clearWrites()

    await pressRowButton(rowAt(wrapper, savedAt), RESTORE)
    const dialog = requireDialog()
    expect(compact(dialog.textContent ?? '')).toContain(
      compact(`勘定科目などの設定を、${dateTimeLabel(savedAt)} の内容に戻します。戻す直前の内容は、バックアップに残ります。伝票は変わりません。`),
    )
    await clickInDialog(dialog, RESTORE)
    await settle(store)

    expect(store.office.value?.descriptions).toEqual(saved.descriptions)
    const onDisk = await readJson(storage, folder, OFFICE_FILE)
    expect(onDisk.descriptions).toEqual(saved.descriptions)
    expect(onDisk.revision as number).toBeGreaterThan(JSON.parse(beforeOfficeText).revision)
    expect(await storage.readText(folder, YEAR_FILE)).toBe(yearText)
    const milestones = await backupsWithReason(context, folder, OFFICE_DIR, 'restore')
    expect(milestones).toHaveLength(1)
    expect(milestones[0].backup).toMatchObject({ kind: 'auto', keep: true, voucherCount: null })
    expect(milestones[0].original).toEqual(JSON.parse(beforeOfficeText))
    expect(context.writesIn(folder).filter((write) => write.startsWith(`save:${YEAR_DIR}/`))).toEqual([])
  })
})

describe('戻せないとき', () => {
  // 伝票を1つ足した（確定した伝票が3件の）帳簿
  async function addVoucher(store: LedgerStore): Promise<void> {
    saveCashIncome(store, 700, '架空の追加の売上')
    await settle(store)
  }

  it('事業所や年の違うファイル・読めないファイルは戻せず、帳簿もバックアップも変わらない', async () => {
    const OTHER_OFFICE_AT = '2025-11-02T09:00:00+09:00'
    const OTHER_YEAR_AT = '2025-11-03T09:00:00+09:00'
    const context = await setup(async ({ target, folder }) => {
      await seedBackup(target.inner, folder, YEAR_FILE, {
        savedAt: OTHER_OFFICE_AT,
        kind: 'manual',
        edit: (original) => ({ ...original, officeId: `${String(original.officeId).slice(0, -1)}${String(original.officeId).endsWith('z') ? 'y' : 'z'}` }),
      })
      await seedBackup(target.inner, folder, YEAR_FILE, { savedAt: OTHER_YEAR_AT, kind: 'manual', edit: (original) => ({ ...original, year: YEAR - 1, vouchers: [], history: [], lastVoucherNo: 0 }) })
      await seedText(target.inner, folder, `${YEAR_DIR}/2025-11-04T090000-manual.json`, '{ "壊れた": ')
    })
    const { wrapper, store, storage, folder } = context
    await addVoucher(store)
    const before = openYearOf(store)
    const texts = await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE])
    const backups = await fileTextsIn(storage, folder, YEAR_DIR)
    vi.spyOn(console, 'error').mockImplementation(() => {})

    for (const savedAt of [OTHER_OFFICE_AT, OTHER_YEAR_AT]) {
      const row = rowAt(wrapper, savedAt)
      // 行に「この時点に戻す」を出していて押せるなら、押して、窓が出れば進める（断り方は問わない）
      if (!row.buttons.includes(RESTORE) || rowButton(row, RESTORE).disabled) continue
      await pressRowButton(row, RESTORE)
      const dialog = openNoticeDialog()
      if (dialog !== null) await clickInDialog(dialog, RESTORE)
      await settle(store)
    }

    expect(openYearOf(store).vouchers).toEqual(before.vouchers)
    expect(openYearOf(store).history).toEqual(before.history)
    expect(await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE])).toEqual(texts)
    expect(await fileTextsIn(storage, folder, YEAR_DIR)).toEqual(backups)
  })

  it('確定済みの年度では、解除の案内の後ろにメモの案内が出る。「この時点に戻す」は押せず、「削除」と「現在の時点を保存」は押せる', async () => {
    const MANUAL_AT = '2025-11-06T09:00:00+09:00'
    const context = await setup(async ({ target, work, folder }) => {
      await seedBackup(target.inner, folder, YEAR_FILE, { savedAt: MANUAL_AT, kind: 'manual' })
      if (!(await work.closeYear()).ok) throw new Error('確定できなかった')
      await work.flushSaves()
    })
    const { wrapper, store, storage, folder } = context
    const texts = await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE])

    const row = rowAt(wrapper, MANUAL_AT)
    expect(rowButton(row, RESTORE).disabled).toBe(true)
    expect(rowButton(row, DELETE).disabled).toBe(false)
    expect(saveNowButton(wrapper).attributes('disabled')).toBeUndefined()

    await pressRowButton(row, RESTORE)
    await settle(store)

    expect(openNoticeDialog()).toBeNull()
    expect(openYearOf(store).status).toBe('closed')
    expect(await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE])).toEqual(texts)
    expect(backupAboutText(wrapper)).toBe(`${YEAR_BACKUP_ABOUT}${CLOSED_BACKUP_GUIDANCE}${MEMO_GUIDANCE}`)
  })

  it('確定済みの年度では、「勘定科目などの設定」も戻せない', async () => {
    const MANUAL_AT = '2025-11-06T09:00:00+09:00'
    const context = await setup(async ({ target, work, folder }) => {
      await seedBackup(target.inner, folder, OFFICE_FILE, { savedAt: MANUAL_AT, kind: 'manual' })
      if (!(await work.closeYear()).ok) throw new Error('確定できなかった')
      await work.flushSaves()
    })
    const { wrapper, store } = context

    await selectSettings(wrapper, store)

    expect(rowButton(rowAt(wrapper, MANUAL_AT), RESTORE).disabled).toBe(true)
    expect(backupAboutText(wrapper)).toBe(`${SETTINGS_BACKUP_ABOUT}${CLOSED_BACKUP_GUIDANCE}${MEMO_GUIDANCE}`)
  })

  it('戻す直前のバックアップを書けないときは、理由を出し、帳簿も、その年の帳簿のファイルも、office.json も変えない', async () => {
    const context = await setup()
    const { wrapper, store, storage, folder } = context
    await saveNow(wrapper, store)
    const savedAt = await onlyManualSavedAt(context, folder, YEAR_DIR)
    await addVoucher(store)
    const before = openYearOf(store)
    const texts = await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE])
    vi.spyOn(console, 'error').mockImplementation(() => {})
    context.hooks.beforeSave = async (_folder, path) => {
      if (path.startsWith('backups/')) throw new Error('書き込めない')
    }

    await restoreRow(wrapper, store, savedAt)

    expect(alertTexts(wrapper)).not.toEqual([])
    expect(openYearOf(store).vouchers).toEqual(before.vouchers)
    expect(openYearOf(store).history).toEqual(before.history)
    expect(await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE])).toEqual(texts)
  })

  it('差し替えた内容を保存できないときも、理由を出し、開いている帳簿も、その年の帳簿のファイルと office.json も元のままで、帳簿は開ける。ヘッダーに「保存できませんでした」が出る', async () => {
    const context = await setup()
    const { wrapper, store, storage, inner, folder } = context
    await saveNow(wrapper, store)
    const savedAt = await onlyManualSavedAt(context, folder, YEAR_DIR)
    await addVoucher(store)
    const before = openYearOf(store)
    const texts = await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE])
    vi.spyOn(console, 'error').mockImplementation(() => {})
    context.hooks.beforeSave = async (_folder, path) => {
      if (path === YEAR_FILE) throw new Error('書き込めない')
    }

    await restoreRow(wrapper, store, savedAt)

    expect(alertTexts(wrapper)).not.toEqual([])
    expect(headerNotice(wrapper)).toContain(compact('保存できませんでした'))
    expect(openYearOf(store)).toBe(before)
    expect(store.saveError.value).toBeNull()
    expect(await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE])).toEqual(texts)
    const reopened = await setupWorkStore(inner, () => OPENED_AT)
    await openWith(reopened, folder)
    expect(openYearOf(reopened).vouchers).toHaveLength(3)
  })
})

// 窓の「この時点に戻す」を押してから、戻す操作が終わるまで（order の「人の回答」5a78fd51、保存形式.md 6章）。
// 戻した内容の書き込みを止めて、その間の窓と、キー・後ろの画面の操作・メニューバーからの操作（session の入口）を確かめる
describe.each([
  { label: '年度', file: YEAR_FILE, dir: YEAR_DIR, isSettings: false },
  { label: '勘定科目などの設定', file: OFFICE_FILE, dir: OFFICE_DIR, isSettings: true },
])('戻している間（$label）', ({ file, dir, isSettings }) => {
  // 「現在の時点を保存」で写してから、選んだファイルを変え、行の「この時点に戻す」で窓を出したところ。
  // 窓の「この時点に戻す」を押すと、戻した内容の書き込み（file への、次の1回）で止まる。finish で進める（'fail' なら、その書き込みが失敗する）
  async function setupDialog() {
    const context = await setup()
    const { wrapper, store, storage, folder } = context
    await saveNow(wrapper, store)
    const savedAt = await onlyManualSavedAt(context, folder, dir)
    if (isSettings) addDescription(store)
    else saveCashIncome(store, 700, '架空の追加の売上')
    await settle(store)
    if (isSettings) await selectSettings(wrapper, store)
    const before = { year: openYearOf(store), office: openOfficeOf(store), texts: await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE]) }
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const reached = deferred()
    const hold = deferred()
    let outcome: 'pass' | 'fail' | null = null
    context.hooks.beforeSave = async (_folder, path) => {
      if (outcome !== null || path !== file) return
      reached.release()
      await hold.promise
      if (outcome === 'fail') throw new Error('書き込めない')
    }
    await pressRowButton(rowAt(wrapper, savedAt), RESTORE)
    context.clearWrites()
    async function finish(result: 'pass' | 'fail'): Promise<void> {
      outcome = result
      hold.release()
      await settle(store)
    }
    return { ...context, savedAt, before, reached: reached.promise, finish }
  }

  // 窓の「この時点に戻す」を押し、書き込みで止まったところ
  async function setupWaiting() {
    const context = await setupDialog()
    await clickInDialog(requireDialog(), RESTORE)
    await context.reached
    await flushPromises()
    return context
  }

  function dialogButtons(): HTMLButtonElement[] {
    return Array.from(requireDialog().querySelectorAll('button'))
  }

  function pressKey(target: EventTarget, init: KeyboardEventInit): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
    target.dispatchEvent(event)
    return event
  }

  it('窓は出たままで、2つのボタンは押せず、フォーカスは窓の中にある', async () => {
    const { finish } = await setupWaiting()

    const dialog = requireDialog()
    expect(dialogButtonNames(dialog)).toEqual(['やめる', RESTORE])
    expect(dialogButtons().map((button) => button.disabled)).toEqual([true, true])
    expect(dialog.contains(document.activeElement)).toBe(true)
    expect(document.activeElement?.matches(':disabled')).toBe(false)

    await finish('pass')
  })

  it('esc・return・tab・command + Z・command + S・窓のボタンでは、窓も、開いている帳簿も、ファイルも変わらない', async () => {
    const { store, storage, folder, before, writesIn, finish } = await setupWaiting()
    const waiting = { year: openYearOf(store), office: openOfficeOf(store), backups: [await fileNamesIn(storage, folder, YEAR_DIR), await fileNamesIn(storage, folder, OFFICE_DIR)] }
    const dialog = requireDialog() as HTMLDialogElement

    const keys: KeyboardEventInit[] = [{ key: 'Escape' }, { key: 'Enter' }, { key: 'z', metaKey: true }, { key: 'z', metaKey: true, shiftKey: true }, { key: 's', metaKey: true }]
    for (const init of keys) {
      pressKey(document.activeElement ?? document.body, init)
      // フォーカスが窓の外（body）へ落ちたときに、window へ届くキー
      pressKey(window, init)
      await flushPromises()
    }
    const escape = pressKey(dialog, { key: 'Escape' })
    const cancel = new Event('cancel', { cancelable: true })
    dialog.dispatchEvent(cancel)
    const tab = pressKey(document.activeElement ?? document.body, { key: 'Tab' })
    for (const button of dialogButtons()) button.click()
    // ブラウザが、止めても窓を閉じたとき
    dialog.close()
    await flushPromises()

    expect([escape.defaultPrevented, cancel.defaultPrevented, tab.defaultPrevented]).toEqual([true, true, true])
    expect(openNoticeDialog()).toBe(dialog)
    expect(dialogButtons().map((button) => button.disabled)).toEqual([true, true])
    expect(dialog.contains(document.activeElement)).toBe(true)
    expect(document.activeElement?.matches(':disabled')).toBe(false)
    expect(openYearOf(store)).toBe(waiting.year)
    expect(openOfficeOf(store)).toBe(waiting.office)
    expect([await fileNamesIn(storage, folder, YEAR_DIR), await fileNamesIn(storage, folder, OFFICE_DIR)]).toEqual(waiting.backups)
    expect(await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE])).toEqual(before.texts)
    // 止めてある書き込みのほかに、書き込みも削除も始まっていない
    expect(writesIn(folder).filter((write) => write !== `save:${file}`)).toEqual([expect.stringMatching(/^save:backups\/.*-auto(-\d+)?\.json$/)])

    await finish('pass')
  })

  it('後ろの画面の欄・ボタン・メニューと、画面の移動・最初の画面・「現在の時点を保存」の入口では、何も変わらない', async () => {
    const { wrapper, store, session, storage, folder, savedAt, before, finish } = await setupWaiting()
    const waiting = { year: openYearOf(store), office: openOfficeOf(store), backups: [await fileTextsIn(storage, folder, YEAR_DIR), await fileTextsIn(storage, folder, OFFICE_DIR)] }
    const title = textOf(mainOf(wrapper).get('h1'))

    const memo = rowAt(wrapper, savedAt).memoInput
    if (memo === null) throw new Error('自分で保存した行に、メモの欄が無い')
    memo.value = '架空のメモ'
    memo.dispatchEvent(new Event('input', { bubbles: true }))
    memo.dispatchEvent(new FocusEvent('blur'))
    await click(saveNowButton(wrapper))
    await click(clickableByName(wrapper.get('nav'), '仕訳日記帳'))
    await wrapper.get('header').get('button[aria-label="はじめの画面"]').trigger('click')
    session.navigate('cashbook')
    session.openSearch()
    session.goBack()
    session.goForward()
    session.selectTab('cashbook')
    session.closeTab('years')
    session.showStart()
    await session.saveCurrentPoint()
    await flushPromises()

    expect(session.view.value).toBe('book')
    expect(session.history.current.value).toBe('years')
    expect(textOf(mainOf(wrapper).get('h1'))).toBe(title)
    expect(openNoticeDialog()).not.toBeNull()
    expect(openYearOf(store)).toBe(waiting.year)
    expect(openOfficeOf(store)).toBe(waiting.office)
    expect([await fileTextsIn(storage, folder, YEAR_DIR), await fileTextsIn(storage, folder, OFFICE_DIR)]).toEqual(waiting.backups)
    expect(await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE])).toEqual(before.texts)

    await finish('pass')
  })

  it('書き込みが失敗したら、窓が閉じて理由が出る。開いている帳簿もファイルも戻す前と同じで、あとの保存でも戻した内容は書かれず、続けて入力と保存ができる', async () => {
    const { wrapper, store, storage, folder, before, finish } = await setupWaiting()

    await finish('fail')

    expect(openNoticeDialog()).toBeNull()
    expect(alertTexts(wrapper)).not.toEqual([])
    expect(headerNotice(wrapper)).toContain(compact('保存できませんでした'))
    expect(store.isRestoringBackup.value).toBe(false)
    expect(openYearOf(store)).toBe(before.year)
    expect(openOfficeOf(store)).toBe(before.office)
    expect(store.saveError.value).toBeNull()
    expect(await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE])).toEqual(before.texts)

    // 失敗のあとの入力は、戻す前の内容に足して保存される（戻した内容は書かれない）
    saveCashIncome(store, 900, '架空の失敗のあとの売上')
    await settle(store)
    expect(store.saveError.value).toBeNull()
    const yearOnDisk = await readJson(storage, folder, YEAR_FILE)
    expect((yearOnDisk.vouchers as unknown[]).slice(0, before.year.vouchers.length)).toEqual(JSON.parse(before.texts[YEAR_FILE]).vouchers)
    expect(yearOnDisk.vouchers).toHaveLength(before.year.vouchers.length + 1)
    expect((await readJson(storage, folder, OFFICE_FILE)).descriptions).toEqual(JSON.parse(before.texts[OFFICE_FILE]).descriptions)
  })

  it('戻せたら、窓が閉じ、もう一度出した窓のボタンは押せて、画面の移動と「現在の時点を保存」も動く', async () => {
    const { wrapper, store, session, storage, folder, savedAt, finish } = await setupWaiting()

    await finish('pass')

    expect(openNoticeDialog()).toBeNull()
    expect(alertTexts(wrapper)).toEqual([])
    expect(store.isRestoringBackup.value).toBe(false)
    const restored = (await readBackup(storage, folder, `${dir}/${stampOf(savedAt)}-manual.json`)).original
    if (isSettings) expect((await readJson(storage, folder, OFFICE_FILE)).descriptions).toEqual(restored.descriptions)
    else expect((await readJson(storage, folder, YEAR_FILE)).vouchers).toEqual(restored.vouchers)
    await pressRowButton(rowAt(wrapper, savedAt), RESTORE)
    expect(dialogButtons().map((button) => button.disabled)).toEqual([false, false])
    await clickInDialog(requireDialog(), 'やめる')
    expect(openNoticeDialog()).toBeNull()
    await saveNow(wrapper, store)
    expect(headerNotice(wrapper)).toContain(compact('現在の時点を保存しました'))
    session.navigate('cashbook')
    expect(session.history.current.value).toBe('cashbook')
  })

  it('戻す操作が例外で止まっても、窓が閉じて理由が出て、止めが解ける', async () => {
    const { wrapper, store, session, storage, folder, before } = await setupDialog()
    const stop = store.onBeforeLedgerOpen(() => {
      throw new Error('架空の失敗')
    })

    await clickInDialog(requireDialog(), RESTORE)
    await settle(store)
    stop()

    expect(openNoticeDialog()).toBeNull()
    expect(alertTexts(wrapper)).not.toEqual([])
    expect(store.isRestoringBackup.value).toBe(false)
    expect(openYearOf(store)).toBe(before.year)
    expect(openOfficeOf(store)).toBe(before.office)
    expect(await textsOf(storage, folder, [YEAR_FILE, OFFICE_FILE])).toEqual(before.texts)
    session.navigate('cashbook')
    expect(session.history.current.value).toBe('cashbook')
  })
})
