// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LedgerStorage } from '../../src/storage/types'
import { parseSettings, serializeSettings } from '../../src/stores/appSettings'
import type { AppSettings } from '../../src/stores/appSettings'
import {
  click,
  clickableByName,
  compact,
  hasClickable,
  mountApp,
  recentBookOpenButton,
  recentBookRow,
  recentBookTexts,
  storageWithLedgers,
  textOf,
} from './mountApp'
import { TEST_YEAR, createTestStorage, setupStore, yearFolderOf } from './support'

enableAutoUnmount(afterEach)

// order「4. はじめの画面」。要件定義.md の画面の表の「はじめの画面」の行と、保存形式.md 8章（最近開いた帳簿の一覧）。
const NOW = () => new Date('2026-12-12T09:30:00+09:00')
const OFFICE_A = '架空の事業所'
const OFFICE_B = '架空の第二事業所'
const FOLDER_A = yearFolderOf(OFFICE_A, TEST_YEAR)
const FOLDER_B = yearFolderOf(OFFICE_B, TEST_YEAR)
const YEAR_FILE = `${TEST_YEAR}.json`
const CREATE = '＋ 新しい帳簿を作る'
const CHOOSE = '帳簿を選ぶ'
const IMPORT = 'ほかのソフトの帳簿を取り込む'
const RESTORE = 'バックアップから戻す'

// ラベルの文字がちょうど一致する入力欄。label の for、または label の中の入力欄で探す。
function inputByLabel(wrapper: VueWrapper, label: string): DOMWrapper<Element> {
  const labels = wrapper.findAll('label').filter((item) => textOf(item) === compact(label))
  if (labels.length !== 1) throw new Error(`「${label}」というラベルが${labels.length}個ある（1個のはず）`)
  const id = labels[0].attributes('for')
  const input = id === undefined ? labels[0].find('input') : wrapper.find(`[id="${id}"]`)
  if (!input.exists()) throw new Error(`「${label}」の入力欄がない`)
  return input
}

// 帳簿を作る窓
function createDialog(wrapper: VueWrapper) {
  return wrapper.get('dialog[open]')
}

async function fillCreateForm(wrapper: VueWrapper, input: { name: string; filing: '青色申告' | '白色申告'; year: string }): Promise<void> {
  await inputByLabel(wrapper, '事業所の名前').setValue(input.name)
  await inputByLabel(wrapper, input.filing).setValue(true)
  await inputByLabel(wrapper, '年').setValue(input.year)
}

async function readSavedSettings(storage: LedgerStorage): Promise<AppSettings> {
  const text = await storage.readSettings()
  const settings = text === null ? null : parseSettings(text)
  if (settings === null) throw new Error('保存先の設定を読めない')
  return settings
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

// 消えた年度のフォルダを、元の場所に戻す（使う人が Finder で元の場所へ戻したときの代わり）。同じ名前・同じ年度の帳簿を、同じ場所に作り直す。
// 作るだけでは、最近開いた帳簿の一覧に入らない（一覧に入るのは、開いたとき）。
async function putYearFolderBack(storage: LedgerStorage, officeName: string): Promise<void> {
  const { store } = await setupStore({ storage })
  const created = await store.createLedger({ name: officeName, filing: 'blue', year: TEST_YEAR })
  if (!created.ok) throw new Error(`年度のフォルダを戻せなかった: ${JSON.stringify(created)}`)
  if (created.folder !== yearFolderOf(officeName, TEST_YEAR)) throw new Error(`年度のフォルダが元の場所に戻っていない: ${created.folder}`)
}

const MISSING_ROW = '帳簿が見つかりません。移動したり名前を変えたりした場合は選び直してください。'
const OPEN_PERMISSION = '帳簿を開く許可がありません。帳簿のアクセス権を確かめてください。'
// 一覧の行では、直し方を「?」の中に出すので、文を短くする
const ROW_PERMISSION = '帳簿を開く許可がありません。'
const RETRY = 'もう一度試す'
const RESELECT = '選び直す'
const REMOVE = '一覧から外す'
const UNREGISTERED_BOOK = 'この帳簿を選んだ記録がありません。'
const SETTINGS_WRITE_PERMISSION = '設定を書き込む許可がありません。設定ファイルのアクセス権を確かめてください。'

function historyAction(row: DOMWrapper<Element>, action: string) {
  const button = row.findAll('button').find((item) => item.text() === action)
  if (button === undefined) throw new Error(`「${action}」のボタンがない`)
  return button
}

async function createAlternateBook(storage: LedgerStorage, folderName = '別の場所の帳簿'): Promise<string> {
  const { store } = await setupStore({ storage: {
    ...storage,
    createYearFolder: () => storage.createYearFolder(folderName),
  } })
  const result = await store.createLedger({ name: OFFICE_A, filing: 'blue', year: TEST_YEAR })
  if (!result.ok) throw new Error('別の場所に帳簿を作れなかった')
  return result.folder
}

async function rememberAlternateBook(storage: LedgerStorage): Promise<string> {
  const alternate = await createAlternateBook(storage)
  const settings = await readSavedSettings(storage)
  const original = settings.recentBooks.find((book) => book.folder === FOLDER_A)
  if (original === undefined) throw new Error('元の帳簿が履歴にない')
  await storage.writeSettings(serializeSettings({
    ...settings,
    recentBooks: [...settings.recentBooks, { ...original, folder: alternate, lastOpenedAt: '2026-01-03T08:00:00+09:00' }],
  }))
  return alternate
}

function withUnregisteredBook(inner: LedgerStorage, unregisteredFolder: string): LedgerStorage {
  let registered = false
  function checkRegistration(folder: string): void {
    if (folder === unregisteredFolder && !registered) throw `${UNREGISTERED_BOOK}: ${folder}`
  }
  return {
    ...inner,
    async isYearFolderAvailable(folder) {
      checkRegistration(folder)
      return inner.isYearFolderAvailable(folder)
    },
    async listDir(folder, path) {
      checkRegistration(folder)
      return inner.listDir(folder, path)
    },
    async readText(folder, path) {
      checkRegistration(folder)
      return inner.readText(folder, path)
    },
    async pickYearFolder() {
      registered = true
      return unregisteredFolder
    },
  }
}

// メニューバーの「履歴をクリア」を選んだこと（保存先の onClearRecentBooksRequested）を、テストから送れる保存先
function withClearRequests(inner: LedgerStorage) {
  const handlers: (() => void)[] = []
  const storage: LedgerStorage = {
    ...inner,
    onClearRecentBooksRequested(handler: () => void) {
      handlers.push(handler)
      return () => {
        const index = handlers.indexOf(handler)
        if (index !== -1) handlers.splice(index, 1)
      }
    },
  }
  async function request(): Promise<void> {
    if (handlers.length !== 1) throw new Error(`「履歴をクリア」の要求を受ける口が${handlers.length}個ある（1個のはず）`)
    handlers[0]()
    await flushPromises()
  }
  return { storage, request }
}

// a が b より前にあるか（画面の並び）
function isBefore(a: DOMWrapper<Element>, b: DOMWrapper<Element>): boolean {
  return (a.element.compareDocumentPosition(b.element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
}

describe('同じ事業所の名前で帳簿を作るときの注意', () => {
  const noticeSelector = '.yellow-notice'
  const singleYearNotice = `「${OFFICE_A}」の帳簿（2025年）がすでにあります。続きの年を作るときは、その帳簿の「繰越・確定」から作ってください。`

  async function enterName(wrapper: VueWrapper, name: string) {
    const field = inputByLabel(wrapper, '事業所の名前')
    const input = field.element as HTMLInputElement
    input.focus()
    await field.setValue(name)
    return { field, input }
  }

  async function leaveName(input: HTMLInputElement): Promise<void> {
    input.blur()
    await flushPromises()
  }

  it.each([
    [CREATE, '作る', '出納帳'],
    [IMPORT, '作って進む', 'データの取り込み'],
  ])('「%s」では名前欄を離れると注意を出し、そのまま帳簿を作って進める', async (entry, submit, destination) => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: 2025 }])
    const createYearFolder = vi.spyOn(storage, 'createYearFolder')
    const { wrapper, store } = await mountApp(storage, NOW)
    await click(clickableByName(wrapper, entry))
    await inputByLabel(wrapper, '白色申告').setValue(true)
    await inputByLabel(wrapper, '年').setValue('2026')
    const dialog = createDialog(wrapper)
    const { field, input } = await enterName(wrapper, OFFICE_A)
    expect(dialog.find(noticeSelector).exists()).toBe(false)

    await leaveName(input)

    const notice = dialog.find(noticeSelector)
    expect(notice.exists()).toBe(true)
    expect(notice.text()).toBe(singleYearNotice)
    const nameFieldGroup = input.parentElement
    expect(
      input.nextElementSibling === notice.element || nameFieldGroup?.nextElementSibling === notice.element,
    ).toBe(true)
    expect(notice.classes()).not.toContain('error-text')
    expect(field.classes()).not.toContain('has-error')
    expect(field.attributes('aria-invalid')).not.toBe('true')
    const noticeId = notice.attributes('id')
    expect(noticeId).toBeTruthy()
    expect(field.attributes('aria-describedby')).toBe(noticeId)
    const button = clickableByName(dialog, submit)
    expect(button.attributes('disabled')).toBeUndefined()

    await click(button)

    expect(createYearFolder.mock.calls).toEqual([[`2026_${OFFICE_A}`]])
    const folder = yearFolderOf(OFFICE_A, 2026)
    expect(store.folder.value).toBe(folder)
    expect(store.year.value).toMatchObject({ year: 2026, filing: 'white' })
    expect(await storage.listDir(folder)).toEqual(expect.arrayContaining([
      { name: 'office.json', isDirectory: false },
      { name: '2026.json', isDirectory: false },
    ]))
    expect(textOf(wrapper.get('main').get('h1'))).toBe(destination)
    expect(wrapper.find('dialog[open]').exists()).toBe(false)
  })

  // 押している途中に注意が入ると、ボタンが動いて click が起きない。位置のずれは happy-dom では起きないので、注意が入らないことで確かめる
  it.each([
    [CREATE, '作る'],
    [IMPORT, '作って進む'],
  ])('「%s」で同じ名前を入れた直後に「%s」を押すと、離すまで注意を出さず、1回で保存の窓を出す', async (entry, submit) => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: 2025 }])
    const createYearFolder = vi.spyOn(storage, 'createYearFolder').mockResolvedValue(null)
    const { wrapper } = await mountApp(storage, NOW)
    await click(clickableByName(wrapper, entry))
    const dialog = createDialog(wrapper)
    const { input } = await enterName(wrapper, OFFICE_A)
    const button = clickableByName(dialog, submit)

    button.element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    await leaveName(input)

    expect(dialog.find(noticeSelector).exists()).toBe(false)

    button.element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }))
    await click(button)

    expect(createYearFolder.mock.calls).toEqual([[`2026_${OFFICE_A}`]])
    await vi.waitFor(() => expect(dialog.find(noticeSelector).exists()).toBe(true))
  })

  it('利用できる同名の帳簿の年度だけを、古い順に重複なく出す', async () => {
    const storage = await storageWithLedgers([
      { name: OFFICE_A, filing: 'blue', year: 2025 },
      { name: OFFICE_A, filing: 'blue', year: 2026 },
      { name: OFFICE_A, filing: 'blue', year: 2024 },
      { name: OFFICE_B, filing: 'blue', year: 2023 },
    ])
    const { store } = await setupStore({ storage: {
      ...storage,
      createYearFolder: () => storage.createYearFolder('別の場所の2026年の帳簿'),
    } })
    const duplicate = await store.createLedger({ name: OFFICE_A, filing: 'blue', year: 2026 })
    if (!duplicate.ok) throw new Error('別の場所に帳簿を作れなかった')
    const opened = await store.openLedger(duplicate.folder)
    if (!opened.ok) throw new Error('別の場所の帳簿を開けなかった')
    await removeYearFolderWithFiles(storage, yearFolderOf(OFFICE_A, 2024))
    const { wrapper } = await mountApp(storage, NOW)
    const sameYear = wrapper.findAll('.recent button.card-content').filter((button) =>
      button.get('.pf-name').text() === OFFICE_A && textOf(button).includes('2026年'))
    expect(sameYear).toHaveLength(2)
    await click(clickableByName(wrapper, CREATE))
    const { input } = await enterName(wrapper, OFFICE_A)

    await leaveName(input)

    const notice = createDialog(wrapper).find(noticeSelector)
    expect(notice.exists()).toBe(true)
    expect(notice.text()).toBe(`「${OFFICE_A}」の帳簿（2025年・2026年）がすでにあります。続きの年を作るときは、その帳簿の「繰越・確定」から作ってください。`)
  })

  it('入力名と履歴の名前を、前後の空白を除いて比べる', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: 2025 }])
    const settings = await readSavedSettings(storage)
    await storage.writeSettings(serializeSettings({
      ...settings,
      recentBooks: settings.recentBooks.map((book) => ({ ...book, officeName: `　${book.officeName} ` })),
    }))
    const { wrapper } = await mountApp(storage, NOW)
    await click(clickableByName(wrapper, CREATE))
    const { input } = await enterName(wrapper, ` ${OFFICE_A}　`)

    await leaveName(input)

    const notice = createDialog(wrapper).find(noticeSelector)
    expect(notice.exists()).toBe(true)
    expect(notice.text()).toBe(singleYearNotice)
  })

  it('同名の履歴があっても、帳簿が元の場所に見つからなければ注意を出さない', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    await removeYearFolderWithFiles(storage, FOLDER_A)
    expect((await readSavedSettings(storage)).recentBooks.map((book) => book.folder)).toEqual([FOLDER_A])
    const { wrapper } = await mountApp(storage, NOW)
    await click(clickableByName(wrapper, CREATE))
    const { input } = await enterName(wrapper, OFFICE_A)

    await leaveName(input)

    expect(createDialog(wrapper).find(noticeSelector).exists()).toBe(false)
  })

  it('同名の帳簿があっても、一度も開いていなければ注意を出さない', async () => {
    const { storage, store } = await setupStore()
    const created = await store.createLedger({ name: OFFICE_A, filing: 'blue', year: TEST_YEAR })
    expect(created).toMatchObject({ ok: true, folder: FOLDER_A })
    expect((await readSavedSettings(storage)).recentBooks).toEqual([])
    const { wrapper } = await mountApp(storage, NOW)
    await click(clickableByName(wrapper, CREATE))
    const { input } = await enterName(wrapper, OFFICE_A)

    await leaveName(input)

    expect(createDialog(wrapper).find(noticeSelector).exists()).toBe(false)
  })

  it.each([CREATE, IMPORT])('「%s」で打ち直すと注意と説明の参照が消え、欄を離れるたびに現在の名前で判定する', async (entry) => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: 2025 }])
    const { wrapper } = await mountApp(storage, NOW)
    await click(clickableByName(wrapper, entry))
    const dialog = createDialog(wrapper)
    const { field, input } = await enterName(wrapper, OFFICE_A)
    await leaveName(input)
    expect(dialog.find(noticeSelector).exists()).toBe(true)

    await enterName(wrapper, `${OFFICE_A} `)

    expect(dialog.find(noticeSelector).exists()).toBe(false)
    expect(field.attributes('aria-describedby')).toBeUndefined()
    await leaveName(input)
    const notice = dialog.find(noticeSelector)
    expect(notice.exists()).toBe(true)
    expect(notice.text()).toBe(singleYearNotice)
    expect(field.attributes('aria-describedby')).toBe(notice.attributes('id'))

    await enterName(wrapper, `${OFFICE_A}別館`)
    await leaveName(input)

    expect(createDialog(wrapper).element).toBe(dialog.element)
    expect(dialog.find(noticeSelector).exists()).toBe(false)
    expect(field.attributes('aria-describedby')).toBeUndefined()
  })

  it.each([CREATE, IMPORT])('「%s」の窓を開いたまま履歴をクリアすると、一覧と名前欄の注意が消える', async (entry) => {
    const { storage, request } = withClearRequests(
      await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }]),
    )
    const { wrapper } = await mountApp(storage, NOW)
    expect(recentBookTexts(wrapper)).toHaveLength(1)
    await click(clickableByName(wrapper, entry))
    const dialog = createDialog(wrapper)
    const { field, input } = await enterName(wrapper, OFFICE_A)
    await leaveName(input)
    expect(dialog.find(noticeSelector).exists()).toBe(true)

    await request()

    expect(createDialog(wrapper).element).toBe(dialog.element)
    expect(input.value).toBe(OFFICE_A)
    expect(recentBookTexts(wrapper)).toEqual([])
    expect(dialog.find(noticeSelector).exists()).toBe(false)
    expect(field.attributes('aria-describedby')).toBeUndefined()
  })

  it('履歴をクリアする前に始まった確認が遅れて終わっても、一覧と注意は戻らない', async () => {
    const inner = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    let finishAvailability!: (available: boolean) => void
    const pendingAvailability = new Promise<boolean>((resolve) => { finishAvailability = resolve })
    const isYearFolderAvailable = vi.spyOn(inner, 'isYearFolderAvailable').mockReturnValueOnce(pendingAvailability)
    const { storage, request } = withClearRequests(inner)
    const { wrapper } = await mountApp(storage, NOW)
    expect(isYearFolderAvailable).toHaveBeenCalledWith(FOLDER_A)
    await click(clickableByName(wrapper, CREATE))
    const dialog = createDialog(wrapper)
    const { field, input } = await enterName(wrapper, OFFICE_A)
    await leaveName(input)
    await request()
    expect((await readSavedSettings(storage)).recentBooks).toEqual([])
    expect(recentBookTexts(wrapper)).toEqual([])
    expect(dialog.find(noticeSelector).exists()).toBe(false)

    finishAvailability(true)
    await flushPromises()

    expect(createDialog(wrapper).element).toBe(dialog.element)
    expect(recentBookTexts(wrapper)).toEqual([])
    expect(dialog.find(noticeSelector).exists()).toBe(false)
    expect(field.attributes('aria-describedby')).toBeUndefined()
  })

  it('許可が無くて開けない帳簿も数えて、注意を出す', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: 2025 }])
    const isYearFolderAvailable = vi.fn().mockRejectedValue('場所を確かめられません（/架空）: Permission denied (os error 13)')
    const { wrapper } = await mountApp({ ...storage, isYearFolderAvailable }, NOW)
    await click(clickableByName(wrapper, CREATE))
    const { input } = await enterName(wrapper, OFFICE_A)

    await leaveName(input)

    expect(createDialog(wrapper).get(noticeSelector).text()).toBe(singleYearNotice)
  })

  it('名前欄を離れず送信して年度の理由が出ても、同名の注意は欄を離れるまで出さない', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: 2025 }])
    const { wrapper } = await mountApp(storage, NOW)
    await click(clickableByName(wrapper, CREATE))
    await inputByLabel(wrapper, '年').setValue('')
    const dialog = createDialog(wrapper)
    const { field, input } = await enterName(wrapper, OFFICE_A)

    await dialog.get('form').trigger('submit')

    expect(document.activeElement).toBe(input)
    expect(dialog.get('[role="alert"]').text()).toBe('年は4桁の数字で入れてください')
    expect(dialog.find(noticeSelector).exists()).toBe(false)
    expect(field.attributes('aria-describedby')).toBeUndefined()

    await leaveName(input)

    expect(dialog.get(noticeSelector).text()).toBe(singleYearNotice)
  })
})

describe('はじめの画面', () => {
  it('見出しと、「新しい帳簿を作る」「帳簿を選ぶ」のボタンを出し、その下に最近開いた帳簿の一覧を出す', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])

    const { wrapper } = await mountApp(storage, NOW)

    expect(textOf(wrapper.get('h1'))).toBe('帳簿を選ぶ')
    const create = clickableByName(wrapper, CREATE)
    const choose = clickableByName(wrapper, CHOOSE)
    expect(create.attributes('disabled')).toBeUndefined()
    expect(choose.attributes('disabled')).toBeUndefined()
    const row = recentBookRow(wrapper, OFFICE_A, TEST_YEAR)
    expect(isBefore(create, row)).toBe(true)
    expect(isBefore(choose, row)).toBe(true)
  })

  it('最近開いた帳簿が無いときも、2つのボタンを出す', async () => {
    const { wrapper } = await mountApp(await storageWithLedgers([]), NOW)

    expect(hasClickable(wrapper, CREATE)).toBe(true)
    expect(hasClickable(wrapper, CHOOSE)).toBe(true)
    expect(recentBookTexts(wrapper)).toEqual([])
  })
})

describe('開いていた帳簿に戻るボタン', () => {
  const BACK = `${OFFICE_A}（${TEST_YEAR}年）に戻る`
  const hasBack = (wrapper: VueWrapper) => wrapper.findAll('button').some((button) => textOf(button) === compact(BACK))

  it('起動したときは出さず、家のボタンで来ると題の上に出す。押すと帳簿に戻る', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    const { wrapper } = await mountApp(storage, NOW)
    expect(hasBack(wrapper)).toBe(false)
    await click(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR))
    await click(clickableByName(wrapper.get('header'), 'はじめの画面'))

    const back = clickableByName(wrapper, BACK)
    expect(isBefore(back, wrapper.find('h1'))).toBe(true)
    await click(back)

    expect(wrapper.find('header').exists()).toBe(true)
  })

  it('command + [ でも戻る。戻る先が無いときは何もしない', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    const { wrapper } = await mountApp(storage, NOW)
    const press = async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '[', metaKey: true }))
      await flushPromises()
    }
    await press()
    expect(wrapper.find('header').exists()).toBe(false)
    await click(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR))
    await click(clickableByName(wrapper.get('header'), 'はじめの画面'))

    await press()

    await vi.waitFor(() => expect(wrapper.find('header').exists()).toBe(true))
  })

  it('帳簿を作る窓を出している間は、command + [ で戻らない', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    const { wrapper } = await mountApp(storage, NOW)
    await click(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR))
    await click(clickableByName(wrapper.get('header'), 'はじめの画面'))
    await click(clickableByName(wrapper, '＋ 新しい帳簿を作る'))

    window.dispatchEvent(new KeyboardEvent('keydown', { key: '[', metaKey: true }))
    // 戻るなら、この間に帳簿が開く
    await new Promise((resolve) => setTimeout(resolve, 100))
    await flushPromises()

    expect(wrapper.find('dialog').exists()).toBe(true)
    expect(wrapper.find('header').exists()).toBe(false)
  })

  it('一覧にある帳簿を開けないときは、理由をその行に出し、画面の上には出さない', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    const listDir = vi.fn(storage.listDir)
    const { wrapper } = await mountApp({ ...storage, listDir }, NOW)
    await click(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR))
    await click(clickableByName(wrapper.get('header'), 'はじめの画面'))
    listDir.mockRejectedValue(`場所を確かめられない（${FOLDER_A}）: Permission denied (os error 13)`)

    await click(clickableByName(wrapper, BACK))

    expect(recentBookRow(wrapper, OFFICE_A, TEST_YEAR).get('[role="alert"]').text()).toBe(ROW_PERMISSION)
    expect(wrapper.find('.start .failure').exists()).toBe(false)
    expect(wrapper.find('header').exists()).toBe(false)
  })

  it('一覧から消した帳簿を開く途中で設定に書けないときは、画面の上に理由と場所を1回ずつ出す', async () => {
    const inner = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    const writeSettings = vi.fn(inner.writeSettings)
    const { storage, request } = withClearRequests({ ...inner, writeSettings })
    const { wrapper } = await mountApp(storage, NOW)
    await click(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR))
    await click(clickableByName(wrapper.get('header'), 'はじめの画面'))
    await request()
    expect(recentBookTexts(wrapper)).toEqual([])
    writeSettings.mockRejectedValue('Permission denied (os error 13)')

    await click(clickableByName(wrapper, BACK))

    const alerts = wrapper.findAll('[role="alert"]')
    expect(alerts).toHaveLength(1)
    expect(alerts[0].text().split(SETTINGS_WRITE_PERMISSION)).toHaveLength(2)
    expect(alerts[0].text().split(FOLDER_A)).toHaveLength(2)
    expect(wrapper.find('header').exists()).toBe(false)
  })
})

describe('ほかのソフトの帳簿を取り込む', () => {
  it('帳簿を作る窓を開き、作った帳簿でデータの取り込みを出す', async () => {
    const { wrapper, store } = await mountApp(createTestStorage(), NOW)

    await click(clickableByName(wrapper, IMPORT))
    expect(wrapper.findAll('form')).toHaveLength(1)
    await fillCreateForm(wrapper, { name: OFFICE_A, filing: '白色申告', year: String(TEST_YEAR) })
    await click(clickableByName(wrapper, '作って進む'))

    expect(store.folder.value).toBe(FOLDER_A)
    expect(textOf(wrapper.get('main').get('h1'))).toBe('データの取り込み')
  })

  it('窓に、見出しと、先に帳簿を作ることの説明を出す', async () => {
    const { wrapper } = await mountApp(createTestStorage(), NOW)

    await click(clickableByName(wrapper, IMPORT))

    const text = textOf(createDialog(wrapper))
    expect(text).toContain(compact(IMPORT))
    expect(text).toContain('はじめに、取り込み先の帳簿を作ります。作ると、ファイルを選ぶ画面に進みます。')
  })

  it('「やめる」のあと「新しい帳簿を作る」から作ると、出納帳を出す', async () => {
    const { wrapper } = await mountApp(createTestStorage(), NOW)

    await click(clickableByName(wrapper, IMPORT))
    await click(clickableByName(wrapper, 'やめる'))
    await click(clickableByName(wrapper, CREATE))
    await fillCreateForm(wrapper, { name: OFFICE_A, filing: '白色申告', year: String(TEST_YEAR) })
    await click(clickableByName(wrapper, '作る'))

    expect(textOf(wrapper.get('main').get('h1'))).toBe('出納帳')
  })

  it('作った帳簿を開けなければ、はじめの画面で理由を出す', async () => {
    const storage = createTestStorage()
    const readText = storage.readText
    vi.spyOn(storage, 'readText').mockImplementation(async (folder, path) =>
      folder === FOLDER_B && path === YEAR_FILE ? '{' : readText(folder, path),
    )
    const { wrapper, session } = await mountApp(storage, NOW)
    await click(clickableByName(wrapper, IMPORT))
    await fillCreateForm(wrapper, { name: OFFICE_B, filing: '白色申告', year: String(TEST_YEAR) })
    await click(clickableByName(wrapper, '作って進む'))

    expect(textOf(wrapper.get('h1'))).toBe('帳簿を選ぶ')
    // 理由が窓に隠れないよう、窓は閉じる
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(textOf(wrapper.get('[role="alert"]'))).toContain(YEAR_FILE)
    expect(session.history.current.value).toBe('cashbook')
  })
})

describe('バックアップから戻す', () => {
  it('選んだ帳簿を開き、年度の画面でバックアップの一覧を出す', async () => {
    const storage = {
      ...await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }]),
      pickYearFolder: async () => FOLDER_A,
    }
    const { wrapper, store } = await mountApp(storage, NOW)

    await click(clickableByName(wrapper, RESTORE))

    expect(store.folder.value).toBe(FOLDER_A)
    const main = wrapper.get('main')
    expect(textOf(main.get('h1'))).toBe('繰越・確定')
    expect(main.findAll('button').some((button) =>
      textOf(button) === 'この時点に戻す' && button.attributes('disabled') === undefined,
    )).toBe(true)
  })

  it.each([
    ['選ばなかった', null],
    ['開けなかった', FOLDER_B],
  ])('年度のフォルダを%sときは、はじめの画面のまま', async (_label, picked) => {
    const pickYearFolder = vi.fn(async () => picked)
    const storage = {
      ...await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }]),
      pickYearFolder,
    }
    const { wrapper, store, session } = await mountApp(storage, NOW)
    await click(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR))
    await click(clickableByName(wrapper.get('nav'), '摘要'))
    await click(clickableByName(wrapper.get('header'), 'はじめの画面'))

    await click(clickableByName(wrapper, RESTORE))

    expect(pickYearFolder).toHaveBeenCalledTimes(1)
    expect(textOf(wrapper.get('h1'))).toBe('帳簿を選ぶ')
    expect(store.folder.value).toBe(FOLDER_A)
    expect(session.history.current.value).toBe('descriptions')
    const alerts = wrapper.findAll('[role="alert"]')
    if (picked === null) {
      expect(alerts).toHaveLength(0)
    } else {
      expect(alerts).toHaveLength(1)
      expect(textOf(alerts[0])).toContain(compact(picked))
    }
  })
})

describe('最近開いた帳簿の一覧', () => {
  it('帳簿ごとに、事業所の名前・年度・最後に開いた日時を、新しい順に出す', async () => {
    const folderB = yearFolderOf(OFFICE_B, TEST_YEAR + 1)
    const storage = await storageWithLedgers([
      { name: OFFICE_A, filing: 'blue', year: TEST_YEAR },
      { name: OFFICE_B, filing: 'white', year: TEST_YEAR + 1 },
    ])
    const settings = await readSavedSettings(storage)
    await storage.writeSettings(
      serializeSettings({
        ...settings,
        recentBooks: [
          { folder: folderB, officeName: OFFICE_B, year: TEST_YEAR + 1, lastOpenedAt: '2026-12-11T21:40:00+09:00' },
          { folder: FOLDER_A, officeName: OFFICE_A, year: TEST_YEAR, lastOpenedAt: '2026-12-10T08:05:00+09:00' },
        ],
      }),
    )

    const { wrapper } = await mountApp(storage, NOW)

    const rows = recentBookTexts(wrapper)
    expect(rows).toHaveLength(2)
    for (const part of [OFFICE_B, `${TEST_YEAR + 1}年`, '12月11日', '21:40']) expect(rows[0]).toContain(compact(part))
    for (const part of [OFFICE_A, `${TEST_YEAR}年`, '12月10日', '08:05']) expect(rows[1]).toContain(compact(part))
  })

  it('旧設定で起動し直すとはじめの画面が出て、履歴の先頭からその帳簿の出納帳を開ける', async () => {
    const storage = await storageWithLedgers([
      { name: OFFICE_A, filing: 'blue', year: TEST_YEAR },
      { name: OFFICE_B, filing: 'blue', year: TEST_YEAR },
    ])
    const first = await mountApp(storage, NOW)
    await first.session.openBook(FOLDER_A)
    first.wrapper.unmount()

    const settingsBeforeRestart = await readSavedSettings(storage)
    const savedBooks = {
      ...settingsBeforeRestart.books,
      [FOLDER_A]: { page: 'descriptions', yearFile: null },
      [FOLDER_B]: { page: 'years', yearFile: `${TEST_YEAR}-r1.json` },
    }
    const legacySettings = {
      ...settingsBeforeRestart,
      lastBook: FOLDER_A,
      deviceName: '架空の端末',
      books: savedBooks,
      zoomPercent: 110,
    }
    await storage.writeSettings(JSON.stringify(legacySettings))

    const { wrapper, store, session } = await mountApp(storage, NOW)

    expect(wrapper.get('h1').text()).toBe(CHOOSE)
    expect(store.folder.value).toBeNull()
    expect(store.settings.value).toMatchObject({
      deviceId: legacySettings.deviceId,
      deviceName: legacySettings.deviceName,
      recentBooks: legacySettings.recentBooks,
      books: savedBooks,
      zoomPercent: legacySettings.zoomPercent,
    })
    const rows = wrapper.findAll('.recent > li')
    expect(rows.map((row) => row.get('.pf-name').text())).toEqual([OFFICE_A, OFFICE_B])
    expect(rows[0].get('.pf-opened').text()).toContain('最後に開いた日時：')

    await click(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR))

    expect(store.folder.value).toBe(FOLDER_A)
    expect(textOf(wrapper.get('header'))).toContain(compact(OFFICE_A))
    expect(textOf(wrapper.get('main').get('h1'))).toBe('出納帳')
    expect(session.history.canGoBack.value).toBe(false)
  })

  it('同じ事業所の名前の帳簿が2つあっても、選んだ年度の帳簿を開く', async () => {
    const storage = await storageWithLedgers([
      { name: OFFICE_A, filing: 'blue', year: TEST_YEAR },
      { name: OFFICE_A, filing: 'blue', year: TEST_YEAR + 1 },
    ])
    const { wrapper, store } = await mountApp(storage, NOW)

    await click(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR))

    expect(store.year.value?.year).toBe(TEST_YEAR)
    expect(hasClickable(wrapper.get('header'), `${TEST_YEAR}年`)).toBe(true)
  })

  it('開いたあとで、はじめの画面へ戻ると、開いた帳簿が一覧の先頭に来る', async () => {
    // 作った順に古い。B のほうが新しい
    const storage = await storageWithLedgers([
      { name: OFFICE_A, filing: 'blue', year: TEST_YEAR },
      { name: OFFICE_B, filing: 'blue', year: TEST_YEAR },
    ])
    const { wrapper } = await mountApp(storage, NOW)
    expect(recentBookTexts(wrapper).map((text) => text.startsWith(compact(OFFICE_B)))).toEqual([true, false])

    await click(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR))
    await click(clickableByName(wrapper.get('header'), 'はじめの画面'))

    expect(recentBookTexts(wrapper).map((text) => text.startsWith(compact(OFFICE_A)))).toEqual([true, false])
  })

  // Issue 旧#72 の7。フォルダが見つからない帳簿は、一覧に出さない。記録は残し、フォルダが元の場所に戻ればまた出す
  it('元の場所に無い帳簿は、初めから理由と2つの操作を出す', async () => {
    const storage = await storageWithLedgers([
      { name: OFFICE_A, filing: 'blue', year: TEST_YEAR },
      { name: OFFICE_B, filing: 'blue', year: TEST_YEAR },
    ])
    await removeYearFolderWithFiles(storage, FOLDER_A)

    const listDir = vi.fn(storage.listDir)
    const { wrapper } = await mountApp({ ...storage, listDir }, NOW)

    const row = recentBookRow(wrapper, OFFICE_A, TEST_YEAR)
    expect(row.classes()).toContain('card-error')
    expect(row.get('.error-text').text()).toBe(MISSING_ROW)
    expect(textOf(row)).not.toContain(compact(FOLDER_A))
    expect(wrapper.find('.start .failure').exists()).toBe(false)
    expect(row.findAll('button:not([disabled]), a[href]').map(textOf)).toEqual([RESELECT, REMOVE])
    listDir.mockClear()
    await click(row)
    expect(listDir).not.toHaveBeenCalled()
    expect(recentBookOpenButton(wrapper, OFFICE_B, TEST_YEAR).attributes('disabled')).toBeUndefined()
    expect((await readSavedSettings(storage)).recentBooks.map((book) => book.folder)).toEqual([FOLDER_B, FOLDER_A])
  })

  it('フォルダが元の場所に戻ると、はじめの画面を開き直したときに、その帳簿がまた一覧に出て、開ける', async () => {
    const storage = await storageWithLedgers([
      { name: OFFICE_A, filing: 'blue', year: TEST_YEAR },
      { name: OFFICE_B, filing: 'blue', year: TEST_YEAR },
    ])
    await removeYearFolderWithFiles(storage, FOLDER_A)
    const first = await mountApp(storage, NOW)
    expect(textOf(recentBookRow(first.wrapper, OFFICE_A, TEST_YEAR))).toContain(MISSING_ROW)
    first.wrapper.unmount()

    await putYearFolderBack(storage, OFFICE_A)
    const { wrapper, store } = await mountApp(storage, NOW)

    // 一覧の順は、最後に開いた順のまま（B のほうが新しい）
    expect(recentBookTexts(wrapper).map((text) => text.startsWith(compact(OFFICE_A)))).toEqual([false, true])

    await click(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR))

    expect(store.office.value?.name).toBe(OFFICE_A)
  })

  it('一覧を出したあとで帳簿が元の場所に無くなると、同じ行に理由を出す', async () => {
    const storage = await storageWithLedgers([
      { name: OFFICE_A, filing: 'blue', year: TEST_YEAR },
      { name: OFFICE_B, filing: 'blue', year: TEST_YEAR },
    ])
    const { wrapper, store, session } = await mountApp(storage, NOW)
    expect(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR).attributes('disabled')).toBeUndefined()
    await removeYearFolderWithFiles(storage, FOLDER_A)

    await click(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR))
    await flushPromises()

    expect(session.view.value).toBe('start')
    expect(store.office.value).toBeNull()
    const row = recentBookRow(wrapper, OFFICE_A, TEST_YEAR)
    expect(row.get('.error-text').text()).toBe(MISSING_ROW)
    expect(wrapper.find('.start .failure').exists()).toBe(false)
    expect(recentBookOpenButton(wrapper, OFFICE_B, TEST_YEAR).attributes('disabled')).toBeUndefined()
  })

  it.each([true, false])('読む許可が無い理由を行に出し、再試行できる（初回の確認で失敗: %s）', async (failsOnLoad) => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    const failure = `場所を確かめられない（${FOLDER_A}）: Permission denied (os error 13)`
    const isYearFolderAvailable = vi.fn(storage.isYearFolderAvailable)
    if (failsOnLoad) isYearFolderAvailable.mockRejectedValue(failure)
    const listDir = vi.fn(storage.listDir)
    const { wrapper, store } = await mountApp({ ...storage, isYearFolderAvailable, listDir }, NOW)

    const row = recentBookRow(wrapper, OFFICE_A, TEST_YEAR)
    if (failsOnLoad) {
      expect(row.get('[role="alert"]').text()).toBe(ROW_PERMISSION)
    } else {
      expect(row.find('.error-text').exists()).toBe(false)
    }

    listDir.mockRejectedValue(failure)
    await click(failsOnLoad ? historyAction(row, RETRY) : recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR))

    expect(listDir).toHaveBeenCalledWith(FOLDER_A)
    expect(row.classes()).toContain('card-error')
    expect(row.get('[role="alert"]').text()).toBe(ROW_PERMISSION)
    expect(row.findAll('.card-actions button').map(textOf)).toEqual([RETRY])
    expect(textOf(row)).not.toContain(compact(FOLDER_A))
    expect(wrapper.find('.start .failure').exists()).toBe(false)

    isYearFolderAvailable.mockImplementation(storage.isYearFolderAvailable)
    listDir.mockImplementation(storage.listDir)
    await click(historyAction(row, RETRY))
    expect(store.folder.value).toBe(FOLDER_A)
  })

  it.each([false, true])('同名・同年の開ける帳簿を優先する（表示後に不在になる場合: %s）', async (disappearsAfterMount) => {
    const otherYear = TEST_YEAR - 1
    const storage = await storageWithLedgers([
      { name: OFFICE_A, filing: 'blue', year: TEST_YEAR },
      { name: OFFICE_A, filing: 'blue', year: otherYear },
    ])
    const otherFolder = yearFolderOf(OFFICE_A, otherYear)
    const alternate = await createAlternateBook(storage)
    const settings = await readSavedSettings(storage)
    const original = settings.recentBooks.find((book) => book.folder === FOLDER_A)
    if (original === undefined) throw new Error('元の帳簿が履歴にない')
    await storage.writeSettings(serializeSettings({
      ...settings,
      recentBooks: [
        original,
        { ...original, folder: alternate, lastOpenedAt: '2026-01-03T08:00:00+09:00' },
        ...settings.recentBooks.filter((book) => book.folder !== FOLDER_A),
      ],
    }))
    await removeYearFolderWithFiles(storage, otherFolder)
    if (!disappearsAfterMount) await removeYearFolderWithFiles(storage, FOLDER_A)
    let alternateReachable = !disappearsAfterMount
    const { wrapper, store } = await mountApp({
      ...storage,
      isYearFolderAvailable: async (folder) =>
        (folder !== alternate || alternateReachable) && await storage.isYearFolderAvailable(folder),
    }, NOW)
    const sameYearRows = () => wrapper.findAll('.recent > li').filter((row) => textOf(row).includes(`${TEST_YEAR}年`))

    if (disappearsAfterMount) {
      expect(sameYearRows()).toHaveLength(1)
      const open = recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR)
      await removeYearFolderWithFiles(storage, FOLDER_A)
      alternateReachable = true
      await click(open)
    }

    expect(sameYearRows()).toHaveLength(1)
    expect(textOf(recentBookRow(wrapper, OFFICE_A, otherYear))).toContain(MISSING_ROW)
    expect(wrapper.find('.start .failure').exists()).toBe(false)
    await click(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR))
    expect(store.folder.value).toBe(alternate)
  })

  it.each([
    ['壊れた事業所ファイル', 'office.json', false, false],
    ['有効な修正版', null, true, true],
    ['壊れた修正版', `${TEST_YEAR}-r1.json`, true, false],
    ['修正版がない場合の有効な元年度', null, false, true],
    ['修正版がない場合の壊れた元年度', YEAR_FILE, false, false],
  ] as const)('同名・同年の候補の内容で不在行の表示を決める（%s）', async (_case, invalidFile, hasRevision, opens) => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    const alternate = await rememberAlternateBook(storage)
    const revision = `${TEST_YEAR}-r1.json`
    const settings = await readSavedSettings(storage)
    await storage.writeSettings(serializeSettings({ ...settings, books: { ...settings.books, [alternate]: { yearFile: revision, page: null } } }))
    if (hasRevision) await storage.saveText(alternate, revision, await storage.readText(alternate, YEAR_FILE), 'd_aaaaaaaaaaaa')
    if (invalidFile !== null) await storage.saveText(alternate, invalidFile, '{', 'd_aaaaaaaaaaaa')
    await removeYearFolderWithFiles(storage, FOLDER_A)
    const writeSettings = vi.fn(storage.writeSettings)
    const saveText = vi.fn(storage.saveText)

    const { wrapper, store } = await mountApp({ ...storage, writeSettings, saveText }, NOW)

    expect(writeSettings).not.toHaveBeenCalled()
    expect(saveText).not.toHaveBeenCalled()
    expect(store.folder.value).toBeNull()
    const missing = wrapper.findAll('.recent > li').find((row) => textOf(row).includes(compact(MISSING_ROW)))
    if (opens) {
      expect(missing).toBeUndefined()
      await click(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR))
      expect(store.openedYearFile.value).toBe(hasRevision ? revision : YEAR_FILE)
    } else {
      expect(missing?.findAll('button').map(textOf)).toEqual([RESELECT, REMOVE])
      expect(wrapper.findAll('.recent > li.card-error')).toHaveLength(2)
    }
  })

  it.each([false, true])('同名・同年の帳簿を開けないときは再取得で候補を検査する（候補が壊れている: %s）', async (brokenAlternate) => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    const alternate = await rememberAlternateBook(storage)
    const { wrapper, session } = await mountApp(storage, NOW)
    const originalRow = wrapper.findAll('.recent > li').find((row) => !textOf(row).includes('1月3日'))!
    const valid = JSON.parse(await storage.readText(FOLDER_A, YEAR_FILE))
    await storage.saveText(FOLDER_A, YEAR_FILE, JSON.stringify({ ...valid, year: '不正な年度', officeId: null }), 'd_aaaaaaaaaaaa')
    if (brokenAlternate) await storage.saveText(alternate, YEAR_FILE, '{', 'd_aaaaaaaaaaaa')

    await click(originalRow.find('button'))

    expect(wrapper.findAll('.recent > li')).toHaveLength(brokenAlternate ? 2 : 1)
    if (brokenAlternate) {
      const failure = session.startFailure.value
      if (failure === null) throw new Error('開けなかった理由がない')
      expect(originalRow.get('.card-details').text()).toContain(failure.message)
      expect(originalRow.findAll('.issues li').map(textOf)).toEqual(failure.issues.map((issue) => compact(issue.path + issue.message)))
      expect(wrapper.findAll('.recent > li.card-error')).toHaveLength(2)
      expect(wrapper.find('.start .failure').exists()).toBe(false)
    } else {
      expect(wrapper.findAll('.recent > li.card-error')).toHaveLength(0)
      // 開ける写しの行だけになるので、元の帳簿を開けない理由と場所は、画面の上に出す
      const alerts = wrapper.findAll('.start .failure')
      expect(alerts).toHaveLength(1)
      expect(alerts[0].get('.failure-path').text()).toContain(FOLDER_A)
      expect(alerts[0].text()).toContain('開けないファイル')
      expect(alerts[0].findAll('.issues li').length).toBeGreaterThan(1)
    }
  })

  it('同名・同年の開ける帳簿があっても、許可が無い帳簿の理由と場所を画面の上に1回ずつ出す', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    await rememberAlternateBook(storage)
    const { wrapper } = await mountApp({
      ...storage,
      isYearFolderAvailable: async (folder) => {
        if (folder === FOLDER_A) throw `場所を確かめられません（${FOLDER_A}）: Permission denied (os error 13)`
        return storage.isYearFolderAvailable(folder)
      },
    }, NOW)

    expect(wrapper.findAll('.recent > li')).toHaveLength(1)
    const alerts = wrapper.findAll('.start .failure')
    expect(alerts).toHaveLength(1)
    expect(alerts[0].text().split(FOLDER_A)).toHaveLength(2)
    expect(alerts[0].text()).toContain(OPEN_PERMISSION)
  })

  it('同名・同年の開ける帳簿があるとき、選んだ記録がない帳簿は画面の上から選び直せる', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    const alternate = await rememberAlternateBook(storage)
    const { wrapper, store } = await mountApp(withUnregisteredBook(storage, FOLDER_A), NOW)

    expect(wrapper.findAll('.recent > li')).toHaveLength(1)
    expect(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR).exists()).toBe(true)
    const alerts = wrapper.findAll('.start .failure')
    expect(alerts).toHaveLength(1)
    expect(alerts[0].get('.failure-path').text()).toBe(FOLDER_A)
    expect(alerts[0].text()).toContain(`${UNREGISTERED_BOOK}「帳簿を選ぶ」を押して、同じ帳簿を選んでください。`)
    expect(alerts[0].text()).not.toContain(`「${RESELECT}」`)

    await click(clickableByName(wrapper, CHOOSE))

    expect(store.folder.value).toBe(FOLDER_A)
    expect((await readSavedSettings(storage)).recentBooks.map((book) => book.folder)).toEqual([FOLDER_A, alternate])
  })

  it('名前の前後の空白だけが違う同じ年の帳簿は、同じ名前として扱い、見つからない行を出さない', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    const alternate = await rememberAlternateBook(storage)
    const settings = await readSavedSettings(storage)
    const recentBooks = settings.recentBooks.map((book) => book.folder === alternate ? { ...book, officeName: `${OFFICE_A} ` } : book)
    await storage.writeSettings(serializeSettings({ ...settings, recentBooks }))
    await removeYearFolderWithFiles(storage, FOLDER_A)

    const { wrapper } = await mountApp(storage, NOW)

    expect(wrapper.findAll('.recent > li')).toHaveLength(1)
    expect(wrapper.find('.recent > li.card-error').exists()).toBe(false)
    expect(wrapper.find('.start .failure').exists()).toBe(false)
  })

  it.each([
    [13, ROW_PERMISSION, '共有とアクセス権'],
    [1, 'Mac の設定で、帳簿を開く許可がありません。', 'プライバシーとセキュリティ'],
  ] as const)('許可が無い行の「?」で、原因に合う直し方を開け閉めできる（番号 %i）', async (code, reason, word) => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    const { wrapper } = await mountApp({
      ...storage,
      isYearFolderAvailable: async () => { throw `場所を確かめられません（${FOLDER_A}）: 拒否 (os error ${code})` },
    }, NOW)
    const row = recentBookRow(wrapper, OFFICE_A, TEST_YEAR)
    expect(row.get('[role="alert"]').text()).toBe(reason)
    const mark = row.find('.guide-mark')
    expect(mark.attributes('aria-label')).toContain('直し方')
    expect(mark.attributes('aria-expanded')).toBe('false')
    expect(row.find('.guide').exists()).toBe(false)

    await click(mark)
    expect(mark.attributes('aria-expanded')).toBe('true')
    expect(row.findAll('.guide li')).toHaveLength(3)
    expect(row.get('.guide').text()).toContain(word)

    await click(mark)
    expect(row.find('.guide').exists()).toBe(false)
  })

  it.each([
    ['ディスクを読めない', 5, 'disk', [RETRY]],
    ['事業所のファイルが無い', 2, 'office.json', [RETRY, RESELECT]],
    ['年度のファイルが無い', 2, YEAR_FILE, [RETRY, RESELECT]],
  ] as const)('ほかの理由で開けない行は押せず、操作はボタンで行い、「?」を出さない（%s）', async (_case, code, target, actions) => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    if (target === YEAR_FILE) await storage.removeFile(FOLDER_A, YEAR_FILE)
    const { wrapper } = await mountApp({
      ...storage,
      readText: async (folder, path) => {
        if (target === 'disk' || path === target) throw `読めません（${folder}/${path}）: 失敗 (os error ${code})`
        return storage.readText(folder, path)
      },
    }, NOW)
    await click(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR))

    const row = recentBookRow(wrapper, OFFICE_A, TEST_YEAR)
    expect(row.get('.card-content').element.tagName).toBe('DIV')
    expect(row.findAll('button').map(textOf)).toEqual(actions)
  })

  it.each([
    ['同じ帳簿', OFFICE_A, `${TEST_YEAR}-r1.json`],
    ['別の事業所の帳簿', OFFICE_B, YEAR_FILE],
  ] as const)('動かした帳簿を選び直すと、同じ帳簿のときだけ、使っていた修正版を引き継いで開く（%s）', async (_case, rememberedName, opened) => {
    const revision = `${TEST_YEAR}-r1.json`
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    const moved = await createAlternateBook(storage)
    await storage.saveText(moved, revision, await storage.readText(moved, YEAR_FILE), 'd_aaaaaaaaaaaa')
    const settings = await readSavedSettings(storage)
    await storage.writeSettings(serializeSettings({
      ...settings,
      recentBooks: settings.recentBooks.map((book) => ({ ...book, officeName: rememberedName })),
      books: { [FOLDER_A]: { page: null, yearFile: revision } },
    }))
    await removeYearFolderWithFiles(storage, FOLDER_A)
    const { wrapper, store } = await mountApp({ ...storage, pickYearFolder: async () => moved }, NOW)

    await click(historyAction(recentBookRow(wrapper, rememberedName, TEST_YEAR), RESELECT))

    expect(store.folder.value).toBe(moved)
    expect(store.openedYearFile.value).toBe(opened)
    expect((await readSavedSettings(storage)).books[moved]?.yearFile ?? null).toBe(opened === revision ? revision : null)
  })

  it('選んだ記録がない行から同じ帳簿を選び直すと、履歴と画面・修正版の記録を保って開ける', async () => {
    const revision = `${TEST_YEAR}-r1.json`
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    await storage.saveText(FOLDER_A, revision, await storage.readText(FOLDER_A, YEAR_FILE), 'd_aaaaaaaaaaaa')
    const settings = await readSavedSettings(storage)
    const rememberedBook = { page: 'journal', yearFile: revision } as const
    await storage.writeSettings(serializeSettings({ ...settings, books: { ...settings.books, [FOLDER_A]: rememberedBook } }))
    const { wrapper, session, store } = await mountApp(withUnregisteredBook(storage, FOLDER_A), NOW)

    const row = recentBookRow(wrapper, OFFICE_A, TEST_YEAR)
    expect(row.get('[role="alert"]').text()).toBe(`${UNREGISTERED_BOOK}「選び直す」を押して、同じ帳簿を選んでください。`)
    expect(row.findAll('button').map(textOf)).toEqual([RESELECT])

    await click(historyAction(row, RESELECT))

    expect(session.view.value).toBe('book')
    expect(store.folder.value).toBe(FOLDER_A)
    expect(store.openedYearFile.value).toBe(revision)
    const saved = await readSavedSettings(storage)
    expect(saved.recentBooks).toEqual([expect.objectContaining({ folder: FOLDER_A, officeName: OFFICE_A, year: TEST_YEAR })])
    expect(saved.books[FOLDER_A]).toEqual(rememberedBook)

    await click(clickableByName(wrapper, 'はじめの画面'))

    expect(recentBookRow(wrapper, OFFICE_A, TEST_YEAR).find('[role="alert"]').exists()).toBe(false)
    await click(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR))
    expect(session.view.value).toBe('book')
    expect(store.openedYearFile.value).toBe(revision)
  })

  it('選んだ記録がない行から別の帳簿を選んでも、元の行の履歴と記録が残る', async () => {
    const revision = `${TEST_YEAR}-r1.json`
    const storage = await storageWithLedgers([
      { name: OFFICE_A, filing: 'blue', year: TEST_YEAR },
      { name: OFFICE_B, filing: 'blue', year: TEST_YEAR },
    ])
    await storage.saveText(FOLDER_A, revision, await storage.readText(FOLDER_A, YEAR_FILE), 'd_aaaaaaaaaaaa')
    const settings = await readSavedSettings(storage)
    const rememberedBook = { page: 'journal', yearFile: revision } as const
    await storage.writeSettings(serializeSettings({ ...settings, books: { ...settings.books, [FOLDER_A]: rememberedBook } }))
    const { wrapper, session, store } = await mountApp({
      ...withUnregisteredBook(storage, FOLDER_A),
      pickYearFolder: async () => FOLDER_B,
    }, NOW)

    await click(historyAction(recentBookRow(wrapper, OFFICE_A, TEST_YEAR), RESELECT))

    expect(session.view.value).toBe('book')
    expect(store.folder.value).toBe(FOLDER_B)
    const saved = await readSavedSettings(storage)
    expect(saved.recentBooks.map((book) => book.folder)).toEqual([FOLDER_B, FOLDER_A])
    expect(saved.books[FOLDER_A]).toEqual(rememberedBook)

    await click(clickableByName(wrapper, 'はじめの画面'))

    const row = recentBookRow(wrapper, OFFICE_A, TEST_YEAR)
    expect(row.get('[role="alert"]').text()).toBe(`${UNREGISTERED_BOOK}「選び直す」を押して、同じ帳簿を選んでください。`)
    expect(row.findAll('button').map(textOf)).toEqual([RESELECT])
  })

  it.each(['検査失敗', '読込拒否'])('以前に開けなかった同名・同年の候補を再取得で確かめ、回復した行だけを出す（%s）', async (cause) => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    const alternate = await rememberAlternateBook(storage)
    const valid = await storage.readText(alternate, YEAR_FILE)
    const invalid = JSON.stringify({ ...JSON.parse(valid), year: '不正な年度', officeId: null })
    await storage.saveText(FOLDER_A, YEAR_FILE, invalid, 'd_aaaaaaaaaaaa')
    let denied = cause === '読込拒否'
    if (!denied) await storage.saveText(alternate, YEAR_FILE, invalid, 'd_aaaaaaaaaaaa')
    const { wrapper, session, store } = await mountApp({
      ...storage,
      listDir: async (folder, ...args) => {
        if (folder === alternate && denied) throw new Error('Permission denied (os error 13)')
        return storage.listDir(folder, ...args)
      },
    }, NOW)
    const [originalRow, alternateRow] = wrapper.findAll('.recent > li')
    await click(alternateRow.find('button'))
    const failure = session.startFailure.value
    if (failure?.bookFolder !== alternate) throw new Error('別の場所の帳簿の失敗がない')

    await click(originalRow.find('button'))
    expect(wrapper.findAll('.recent > li.card-error')).toHaveLength(2)
    expect(alternateRow.get('.card-details').text()).toContain(denied ? ROW_PERMISSION : failure.message)
    expect(alternateRow.findAll('.issues li').map(textOf)).toEqual(failure.issues.map((issue) => compact(issue.path + issue.message)))
    expect(originalRow.findAll('.issues li').length).toBeGreaterThan(1)

    if (denied) denied = false
    else await storage.saveText(alternate, YEAR_FILE, valid, 'd_aaaaaaaaaaaa')
    await click(originalRow.find('button'))
    const rows = wrapper.findAll('.recent > li')
    expect(rows).toHaveLength(1)
    expect(textOf(rows[0])).toContain('1月3日')
    expect(rows[0].classes()).not.toContain('card-error')
    expect(rows[0].find('.card-details').exists()).toBe(false)
    expect(store.folder.value).toBeNull()
  })

  it('同名・同年の不在行の操作を日時で区別し、指定した履歴だけを変更できる', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    const alternate = await rememberAlternateBook(storage)
    const replacement = await createAlternateBook(storage, '選び直した帳簿')
    await removeYearFolderWithFiles(storage, FOLDER_A)
    await removeYearFolderWithFiles(storage, alternate)
    const { wrapper } = await mountApp({ ...storage, pickYearFolder: async () => replacement }, NOW)
    const oldRow = wrapper.findAll('.recent > li').find((row) => textOf(row).includes('1月3日'))!
    const otherRow = wrapper.findAll('.recent > li').find((row) => row.element !== oldRow.element)!
    const oldName = `${OFFICE_A}、${TEST_YEAR}年、1月3日 08:00`
    const otherName = historyAction(otherRow, REMOVE).attributes('aria-label')
    if (otherName === undefined) throw new Error('一覧から外すボタンの名前がない')
    expect(otherName).toContain(`${OFFICE_A}、${TEST_YEAR}年、`)
    expect(otherName).not.toContain('1月3日 08:00')
    expect(clickableByName(wrapper, `${RESELECT}（${oldName}）`).text()).toBe(RESELECT)
    const reselectOther = historyAction(otherRow, RESELECT)
    expect(reselectOther.attributes('aria-label')).toBe(otherName.replace(REMOVE, RESELECT))

    await click(clickableByName(wrapper, `${REMOVE}（${oldName}）`))
    expect((await readSavedSettings(storage)).recentBooks.map((book) => book.folder)).toEqual([FOLDER_A])
    await click(reselectOther)
    expect((await readSavedSettings(storage)).recentBooks.map((book) => book.folder)).toEqual([replacement])
  })

  it.each(['開ける', '取り消す', '開けない'] as const)('選び直しの結果に応じて元の履歴を更新する（%s）', async (outcome) => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    const alternate = await createAlternateBook(storage)
    await removeYearFolderWithFiles(storage, FOLDER_A)
    if (outcome === '開けない') await storage.saveText(alternate, YEAR_FILE, '{', 'd_aaaaaaaaaaaa')
    const pickYearFolder = vi.fn(async () => outcome === '取り消す' ? null : alternate)
    const { wrapper, session, store } = await mountApp({ ...storage, pickYearFolder }, NOW)

    await click(historyAction(recentBookRow(wrapper, OFFICE_A, TEST_YEAR), RESELECT))

    expect(pickYearFolder).toHaveBeenCalledOnce()
    if (outcome === '開ける') {
      expect(store.folder.value).toBe(alternate)
      expect((await readSavedSettings(storage)).recentBooks.map((book) => book.folder)).toEqual([alternate])
      session.showStart()
      await flushPromises()
      expect(recentBookTexts(wrapper)).toHaveLength(1)
      expect(textOf(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR))).toContain(OFFICE_A)
    } else {
      expect(store.folder.value).toBeNull()
      expect((await readSavedSettings(storage)).recentBooks.map((book) => book.folder)).toEqual([FOLDER_A])
      expect(textOf(recentBookRow(wrapper, OFFICE_A, TEST_YEAR))).toContain(MISSING_ROW)
    }
  })

  it('一覧から外すと、選んだ記録だけが消え、帳簿のファイルは残る', async () => {
    const storage = await storageWithLedgers([
      { name: OFFICE_A, filing: 'blue', year: TEST_YEAR },
      { name: OFFICE_B, filing: 'blue', year: TEST_YEAR },
    ])
    const before = await readSavedSettings(storage)
    const office = await storage.readText(FOLDER_A, 'office.json')
    const year = await storage.readText(FOLDER_A, YEAR_FILE)
    const removeFile = vi.fn(storage.removeFile)
    const removeYearFolder = vi.fn(storage.removeYearFolder)
    const { wrapper } = await mountApp({
      ...storage,
      isYearFolderAvailable: async (folder) => folder !== FOLDER_A && await storage.isYearFolderAvailable(folder),
      async listDir(folder, path) {
        if (folder === FOLDER_A) throw new Error('No such file or directory (os error 2)')
        return storage.listDir(folder, path)
      },
      removeFile,
      removeYearFolder,
    }, NOW)

    await click(historyAction(recentBookRow(wrapper, OFFICE_A, TEST_YEAR), REMOVE))

    expect(recentBookTexts(wrapper)).toEqual([textOf(recentBookRow(wrapper, OFFICE_B, TEST_YEAR))])
    expect(await readSavedSettings(storage)).toEqual({
      ...before, recentBooks: before.recentBooks.filter((book) => book.folder !== FOLDER_A),
    })
    expect(removeFile).not.toHaveBeenCalled()
    expect(removeYearFolder).not.toHaveBeenCalled()
    expect(await storage.readText(FOLDER_A, 'office.json')).toBe(office)
    expect(await storage.readText(FOLDER_A, YEAR_FILE)).toBe(year)
  })

  it.each(['失敗が続く', '回復した'] as const)('不在の帳簿を一覧から外しても、同名・同年の検査に通らない帳簿の理由と詳細を今の状態で出す（%s）', async (outcome) => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    const alternate = await rememberAlternateBook(storage)
    const valid = await storage.readText(alternate, YEAR_FILE)
    await storage.saveText(alternate, YEAR_FILE, JSON.stringify({ ...JSON.parse(valid), year: '不正な年度', officeId: null }), 'd_aaaaaaaaaaaa')
    const office = await storage.readText(FOLDER_A, 'office.json')
    const year = await storage.readText(FOLDER_A, YEAR_FILE)
    const removeFile = vi.fn(storage.removeFile)
    const removeYearFolder = vi.fn(storage.removeYearFolder)
    const { wrapper } = await mountApp({
      ...storage,
      isYearFolderAvailable: async (folder) => folder !== FOLDER_A && await storage.isYearFolderAvailable(folder),
      async listDir(folder, path) {
        if (folder === FOLDER_A) throw new Error('No such file or directory (os error 2)')
        return storage.listDir(folder, path)
      },
      removeFile,
      removeYearFolder,
    }, NOW)
    const rows = () => wrapper.findAll('.recent > li')
    expect(wrapper.findAll('.recent > li.card-error')).toHaveLength(2)
    const missingRow = rows().find((row) => !textOf(row).includes('1月3日'))!
    const invalidRow = rows().find((row) => textOf(row).includes('1月3日'))!
    expect(missingRow.get('.error-text').text()).toBe(MISSING_ROW)
    expect(missingRow.findAll('button').map(textOf)).toEqual([RESELECT, REMOVE])
    const details = invalidRow.get('.card-details').text()
    const issues = invalidRow.findAll('.issues li').map(textOf)
    expect(issues.join(' ')).toMatch(/officeId.*year|year.*officeId/)

    if (outcome === '回復した') await storage.saveText(alternate, YEAR_FILE, valid, 'd_aaaaaaaaaaaa')
    await click(historyAction(missingRow, REMOVE))

    expect(rows()).toHaveLength(1)
    const [row] = rows()
    expect(textOf(row)).toContain('1月3日')
    if (outcome === '失敗が続く') {
      expect(row.classes()).toContain('card-error')
      expect(row.get('.card-details').text()).toBe(details)
      expect(row.findAll('.issues li').map(textOf)).toEqual(issues)
      expect(textOf(row)).not.toContain(compact(alternate))
    } else {
      expect(row.classes()).not.toContain('card-error')
      expect(row.find('.card-details').exists()).toBe(false)
    }
    const buttons = row.findAll('button')
    expect(buttons).toHaveLength(1)
    expect(buttons[0].attributes('disabled')).toBeUndefined()
    expect(row.findAll('.card-actions button').map(textOf)).toEqual(outcome === '失敗が続く' ? [RETRY] : [])
    expect(wrapper.find('.start .failure').exists()).toBe(false)
    expect((await readSavedSettings(storage)).recentBooks.map((book) => book.folder)).toEqual([alternate])
    expect(await storage.readText(FOLDER_A, 'office.json')).toBe(office)
    expect(await storage.readText(FOLDER_A, YEAR_FILE)).toBe(year)
    expect(removeFile).not.toHaveBeenCalled()
    expect(removeYearFolder).not.toHaveBeenCalled()
  })

  it('履歴を外すための設定を保存できないときは、理由を上に出して履歴を残す', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    const before = await readSavedSettings(storage)
    const writeSettings = vi.fn(storage.writeSettings).mockRejectedValueOnce('Permission denied (os error 13)')
    const office = await storage.readText(FOLDER_A, 'office.json')
    const { wrapper } = await mountApp({ ...storage, writeSettings, isYearFolderAvailable: async () => false }, NOW)
    const row = recentBookRow(wrapper, OFFICE_A, TEST_YEAR)

    await click(historyAction(row, REMOVE))

    expect(wrapper.get('.start .failure').text()).toBe(`一覧から外せません: ${SETTINGS_WRITE_PERMISSION}`)
    expect(row.get('.error-text').text()).toBe(MISSING_ROW)
    expect(await readSavedSettings(storage)).toEqual(before)
    expect(await storage.readText(FOLDER_A, 'office.json')).toBe(office)

    // もう一度押して外せたら、前の失敗の理由は残さない
    await click(historyAction(recentBookRow(wrapper, OFFICE_A, TEST_YEAR), REMOVE))

    expect(recentBookTexts(wrapper)).toEqual([])
    expect(wrapper.find('.start .failure').exists()).toBe(false)
  })

  it('一覧の行にあるボタンは、その帳簿を開くボタンだけ', async () => {
    const storage = await storageWithLedgers([
      { name: OFFICE_A, filing: 'blue', year: TEST_YEAR },
      { name: OFFICE_B, filing: 'blue', year: TEST_YEAR },
    ])

    const { wrapper } = await mountApp(storage, NOW)

    for (const name of [OFFICE_A, OFFICE_B]) {
      const row = recentBookRow(wrapper, name, TEST_YEAR)
      expect(row.findAll('button').map((button) => button.element)).toEqual([recentBookOpenButton(wrapper, name, TEST_YEAR).element])
    }
  })
})

// Issue 旧#72 の7。メニューバーの「ファイル」の「履歴をクリア」。最近開いた帳簿の一覧を全部空にする。帳簿のファイルは消さない。
// メニューの項目から画面へ届くまで（Rust と Tauri 用の保存先）は、src-tauri/tests/recent_books_menu.rs と tauri-storage-recent-books.test.ts で確かめる
describe('メニューバーの「履歴をクリア」', () => {
  it('はじめの画面を出したまま受けると、出ていた一覧が空になり、設定の一覧も空になる。年度のフォルダのファイルは消さず、書き換えない', async () => {
    const { storage, request } = withClearRequests(
      await storageWithLedgers([
        { name: OFFICE_A, filing: 'blue', year: TEST_YEAR },
        { name: OFFICE_B, filing: 'blue', year: TEST_YEAR },
      ]),
    )
    const yearFileBefore = await storage.readText(FOLDER_A, YEAR_FILE)
    const { wrapper, session } = await mountApp(storage, NOW)
    expect(recentBookTexts(wrapper)).toHaveLength(2)
    const removeFile = vi.spyOn(storage, 'removeFile')
    const removeYearFolder = vi.spyOn(storage, 'removeYearFolder')
    const saveText = vi.spyOn(storage, 'saveText')

    await request()

    expect(session.view.value).toBe('start')
    expect(recentBookTexts(wrapper)).toEqual([])
    expect(wrapper.findAll('[role="alert"]')).toEqual([])
    expect((await readSavedSettings(storage)).recentBooks).toEqual([])
    expect(removeFile).not.toHaveBeenCalled()
    expect(removeYearFolder).not.toHaveBeenCalled()
    expect(saveText).not.toHaveBeenCalled()
    expect(await storage.readText(FOLDER_A, YEAR_FILE)).toBe(yearFileBefore)
    expect(await storage.isYearFolderAvailable(FOLDER_B)).toBe(true)
  })

  it('フォルダが見つからない帳簿の記録も消す。フォルダが元の場所に戻っても、一覧に出ない', async () => {
    const { storage, request } = withClearRequests(
      await storageWithLedgers([
        { name: OFFICE_A, filing: 'blue', year: TEST_YEAR },
        { name: OFFICE_B, filing: 'blue', year: TEST_YEAR },
      ]),
    )
    await removeYearFolderWithFiles(storage, FOLDER_A)
    const first = await mountApp(storage, NOW)
    expect(textOf(recentBookRow(first.wrapper, OFFICE_A, TEST_YEAR))).toContain(MISSING_ROW)

    await request()

    expect((await readSavedSettings(storage)).recentBooks).toEqual([])
    first.wrapper.unmount()
    await putYearFolderBack(storage, OFFICE_A)
    const { wrapper } = await mountApp(storage, NOW)
    expect(recentBookTexts(wrapper)).toEqual([])
  })

  it('一覧を空にしたあとも、「帳簿を選ぶ」から同じ帳簿を開け、開いた帳簿がまた一覧に出る', async () => {
    const inner = createTestStorage({ chooseYearFolder: async () => FOLDER_A })
    const prepared = await setupStore({ storage: inner })
    const created = await prepared.store.createLedger({ name: OFFICE_A, filing: 'blue', year: TEST_YEAR })
    if (!created.ok) throw new Error('帳簿を作れなかった')
    const opened = await prepared.store.openLedger(created.folder)
    if (!opened.ok) throw new Error('作った帳簿を開けなかった')
    const { storage, request } = withClearRequests(inner)
    const { wrapper, store } = await mountApp(storage, NOW)
    expect(recentBookTexts(wrapper)).toHaveLength(1)
    await request()
    expect(recentBookTexts(wrapper)).toEqual([])

    await click(clickableByName(wrapper, CHOOSE))

    expect(store.office.value?.name).toBe(OFFICE_A)
    expect(textOf(wrapper.get('main').get('h1'))).toBe('出納帳')

    await click(clickableByName(wrapper.get('header'), 'はじめの画面'))

    expect(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR).attributes('disabled')).toBeUndefined()
  })

  it('帳簿を開いている間に受けても、帳簿の画面のまま。はじめの画面へ戻ると、一覧は空', async () => {
    const { storage, request } = withClearRequests(
      await storageWithLedgers([
        { name: OFFICE_A, filing: 'blue', year: TEST_YEAR },
        { name: OFFICE_B, filing: 'blue', year: TEST_YEAR },
      ]),
    )
    const { wrapper, store, session } = await mountApp(storage, NOW)
    await click(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR))

    await request()

    expect(session.view.value).toBe('book')
    expect(store.office.value?.name).toBe(OFFICE_A)
    expect(store.saveError.value).toBeNull()

    await click(clickableByName(wrapper.get('header'), 'はじめの画面'))

    expect(recentBookTexts(wrapper)).toEqual([])
    expect((await readSavedSettings(storage)).recentBooks).toEqual([])
  })
})

describe('帳簿を選ぶ', () => {
  // 帳簿を1つ作ってあるが、まだ開いていない（一覧に無い）保存先。開く窓の代わりは、picked の値を返す。
  async function storageWithUnopenedBook(picked: string | null) {
    const storage = createTestStorage({ chooseYearFolder: async () => picked })
    const { store } = await setupStore({ storage })
    const created = await store.createLedger({ name: OFFICE_A, filing: 'blue', year: TEST_YEAR })
    if (!created.ok) throw new Error('帳簿を作れなかった')
    return storage
  }

  it('開く窓で年度のフォルダを選ぶと、その帳簿を開き、次からは最近開いた帳簿の一覧に出る', async () => {
    const storage = await storageWithUnopenedBook(FOLDER_A)
    const { wrapper, store } = await mountApp(storage, NOW)
    expect(recentBookTexts(wrapper)).toEqual([])

    await click(clickableByName(wrapper, CHOOSE))

    expect(store.office.value?.name).toBe(OFFICE_A)
    expect(textOf(wrapper.get('header'))).toContain(compact(OFFICE_A))
    expect(textOf(wrapper.get('main').get('h1'))).toBe('出納帳')

    await click(clickableByName(wrapper.get('header'), 'はじめの画面'))

    expect(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR).attributes('disabled')).toBeUndefined()
  })

  it('一覧にない帳簿を選んだあとに登録を確かめられないときは、画面の上に理由と場所を出す', async () => {
    const storage = await storageWithUnopenedBook(FOLDER_A)
    let isRegistered = false
    const pickYearFolder = vi.fn(storage.pickYearFolder).mockImplementationOnce(async () => FOLDER_A)
      .mockImplementation(async () => {
        isRegistered = true
        return FOLDER_A
      })
    const { wrapper, session, store } = await mountApp({
      ...storage,
      pickYearFolder,
      async listDir(folder, path) {
        if (folder === FOLDER_A && !isRegistered) throw `${UNREGISTERED_BOOK}: ${folder}`
        return storage.listDir(folder, path)
      },
    }, NOW)

    await click(clickableByName(wrapper, CHOOSE))

    expect(session.view.value).toBe('start')
    expect(recentBookTexts(wrapper)).toEqual([])
    const alert = wrapper.get('.start [role="alert"].failure')
    expect(alert.get('.failure-path').text()).toBe(FOLDER_A)
    expect(alert.text()).toContain(`${UNREGISTERED_BOOK}「帳簿を選ぶ」を押して、同じ帳簿を選んでください。`)

    await click(clickableByName(wrapper, CHOOSE))

    expect(store.folder.value).toBe(FOLDER_A)
    expect((await readSavedSettings(storage)).recentBooks.map((book) => book.folder)).toEqual([FOLDER_A])
  })

  it('開く窓で選ばなかったときは、何も変わらない', async () => {
    const storage = await storageWithUnopenedBook(null)
    const { wrapper, store, session } = await mountApp(storage, NOW)

    await click(clickableByName(wrapper, CHOOSE))

    expect(session.view.value).toBe('start')
    expect(store.office.value).toBeNull()
    expect(wrapper.findAll('[role="alert"]')).toEqual([])
    expect(recentBookTexts(wrapper)).toEqual([])
  })
})

describe('開けない帳簿', () => {
  it('別の帳簿を開けなかったあとも検査の詳細を保持し、再試行した行だけを更新する', async () => {
    const storage = await storageWithLedgers([
      { name: OFFICE_A, filing: 'blue', year: TEST_YEAR },
      { name: OFFICE_B, filing: 'blue', year: TEST_YEAR },
    ])
    const readText = vi.fn(storage.readText)
    const { wrapper } = await mountApp({ ...storage, readText }, NOW)
    const valid = JSON.parse(await storage.readText(FOLDER_A, YEAR_FILE))
    await storage.saveText(FOLDER_A, YEAR_FILE, JSON.stringify({ ...valid, year: '不正な年度', officeId: null }), 'd_aaaaaaaaaaaa')
    await storage.saveText(FOLDER_B, 'office.json', '{', 'd_aaaaaaaaaaaa')
    const rowA = recentBookRow(wrapper, OFFICE_A, TEST_YEAR)
    const rowB = recentBookRow(wrapper, OFFICE_B, TEST_YEAR)

    await click(rowA.find('button'))
    const detailsA = rowA.get('.card-details').text()
    await click(rowB.find('button'))
    const detailsB = rowB.get('.card-details').text()
    expect(rowA.get('.card-details').text()).toBe(detailsA)
    expect(rowA.findAll('.issues li').map(textOf).join(' ')).toMatch(/officeId.*year|year.*officeId/)
    expect(detailsB).toContain('JSON として読めません')
    expect(detailsA).not.toContain(FOLDER_A)
    expect(detailsB).not.toContain(FOLDER_B)
    expect(wrapper.find('.start .failure').exists()).toBe(false)

    readText.mockImplementation(async (folder, path) => {
      if (folder === FOLDER_A && path === 'office.json') throw new Error('Permission denied (os error 13)')
      return storage.readText(folder, path)
    })
    await click(rowA.find('button'))
    expect(rowA.get('[role="alert"]').text()).toBe(ROW_PERMISSION)
    expect(rowA.find('.issues').exists()).toBe(false)
    expect(rowB.get('.card-details').text()).toBe(detailsB)
  })

  it('検査に通らない帳簿の行に、理由と検査の詳細をすべて出す', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    const valid = await storage.readText(FOLDER_A, YEAR_FILE)
    const { wrapper, store, session } = await mountApp(storage, NOW)
    // 一覧を出したあとで、年度のファイルが壊れた
    const invalid = { ...JSON.parse(valid), year: '不正な年度', officeId: null }
    await storage.saveText(FOLDER_A, YEAR_FILE, JSON.stringify(invalid), 'd_aaaaaaaaaaaa')

    await click(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR))

    expect(store.office.value).toBeNull()
    expect(textOf(wrapper.get('h1'))).toBe('帳簿を選ぶ')
    expect(wrapper.find('nav').exists()).toBe(false)
    const failure = session.startFailure.value
    if (failure === null) throw new Error('開けなかった理由がない')
    expect(failure.path).toContain(YEAR_FILE)
    const row = recentBookRow(wrapper, OFFICE_A, TEST_YEAR)
    expect(failure.issues.map((issue) => issue.path)).toEqual(expect.arrayContaining(['officeId', 'year']))
    expect(textOf(row)).not.toContain(compact(failure.path))
    expect(textOf(row)).toContain(compact(failure.message))
    expect(row.findAll('li').map(textOf)).toEqual(failure.issues.map((issue) => compact(issue.path + issue.message)))
    expect(wrapper.find('.start .failure').exists()).toBe(false)
  })
})

describe('新しい帳簿を作る', () => {
  // 保存の窓の代わりは、名前の初めの値のまま選ぶ。渡された名前の初めの値を、chooseNewYearFolder の呼び出しで見られる。
  async function openCreateForm(inputs: Parameters<typeof storageWithLedgers>[0] = [], entrance = CREATE) {
    const chooseNewYearFolder = vi.fn(async (defaultName: string): Promise<string | null> => `/memory/${defaultName}`)
    const storage = createTestStorage({ chooseNewYearFolder })
    const { store: setup } = await setupStore({ storage })
    for (const input of inputs) {
      const created = await setup.createLedger(input)
      if (!created.ok) throw new Error('帳簿を作れなかった')
    }
    chooseNewYearFolder.mockClear()
    const mounted = await mountApp(storage, NOW)
    await click(clickableByName(mounted.wrapper, entrance))
    return { ...mounted, storage, chooseNewYearFolder }
  }

  function formAlerts(wrapper: VueWrapper): string[] {
    return wrapper
      .get('form')
      .findAll('[role="alert"]')
      .map((item) => textOf(item))
  }

  it('年度の欄には、初めに今年が入っている', async () => {
    const { wrapper } = await openCreateForm()

    expect((inputByLabel(wrapper, '年').element as HTMLInputElement).value).toBe('2026')
  })

  it('事業所の名前・申告の種類・年度を入れて作ると、保存の窓に「<年>_<事業所の名前>」を出し、選んだ年度のフォルダに作って開く', async () => {
    const { wrapper, store, storage, chooseNewYearFolder } = await openCreateForm()
    await fillCreateForm(wrapper, { name: OFFICE_A, filing: '白色申告', year: '2027' })

    await click(clickableByName(wrapper, '作る'))

    expect(chooseNewYearFolder.mock.calls).toEqual([[`2027_${OFFICE_A}`]])
    expect(store.office.value?.name).toBe(OFFICE_A)
    expect(store.year.value).toMatchObject({ year: 2027, filing: 'white', status: 'open' })
    expect(textOf(wrapper.get('header'))).toContain(compact(OFFICE_A))
    expect(hasClickable(wrapper.get('header'), '2027年')).toBe(true)
    expect(textOf(wrapper.get('main').get('h1'))).toBe('出納帳')
    // backups は、開いたときに取る、その日の自動のバックアップのフォルダ（保存形式.md 6章）。locks は、開いている間の印のフォルダ（7章）
    expect(await storage.listDir(yearFolderOf(OFFICE_A, 2027))).toEqual([
      { name: '2027.json', isDirectory: false },
      { name: 'backups', isDirectory: true },
      { name: 'locks', isDirectory: true },
      { name: 'office.json', isDirectory: false },
    ])
  })

  it('青色申告を選んで作ると、青色の帳簿になる', async () => {
    const { wrapper, store } = await openCreateForm()
    await fillCreateForm(wrapper, { name: OFFICE_A, filing: '青色申告', year: '2026' })

    await click(clickableByName(wrapper, '作る'))

    expect(store.year.value).toMatchObject({ year: 2026, filing: 'blue' })
  })

  it('同じ名前の年度のフォルダがあって作れないときは、開かず、理由を出し、既にある帳簿を変えない', async () => {
    const { wrapper, store, storage } = await openCreateForm([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    const yearBefore = await storage.readText(FOLDER_A, YEAR_FILE)
    await fillCreateForm(wrapper, { name: OFFICE_A, filing: '白色申告', year: String(TEST_YEAR) })

    await click(clickableByName(wrapper, '作る'))

    expect(store.office.value).toBeNull()
    expect(textOf(wrapper.get('h1'))).toBe('帳簿を選ぶ')
    const alerts = formAlerts(wrapper)
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toMatch(/同じ名前の帳簿（.+）が既にあるので、作りませんでした/)
    // 元の帳簿は上書きしない
    expect(await storage.readText(FOLDER_A, YEAR_FILE)).toBe(yearBefore)
    expect(await storage.listDir(FOLDER_A)).toEqual([
      { name: YEAR_FILE, isDirectory: false },
      { name: 'office.json', isDirectory: false },
    ])
  })

  it('作れなかったあとに名前を消して「作る」を押すと、名前の欄の理由だけを出し、前に作れなかったときの理由は出さない', async () => {
    const { wrapper, store, chooseNewYearFolder } = await openCreateForm([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    await fillCreateForm(wrapper, { name: OFFICE_A, filing: '白色申告', year: String(TEST_YEAR) })
    await click(clickableByName(wrapper, '作る'))
    expect(formAlerts(wrapper)).toHaveLength(1)
    const callsBefore = chooseNewYearFolder.mock.calls.length

    await inputByLabel(wrapper, '事業所の名前').setValue('')
    await click(clickableByName(wrapper, '作る'))

    expect(formAlerts(wrapper)).toEqual(['名前を入れてください'])
    expect(chooseNewYearFolder.mock.calls).toHaveLength(callsBefore)
    expect(store.office.value).toBeNull()
  })

  it('保存の窓で選ばなかったときは、作らず、開かず、失敗の理由も出さない', async () => {
    const { wrapper, store, session, storage, chooseNewYearFolder } = await openCreateForm()
    chooseNewYearFolder.mockResolvedValueOnce(null)
    const saveText = vi.spyOn(storage, 'saveText')
    await fillCreateForm(wrapper, { name: OFFICE_A, filing: '青色申告', year: '2026' })

    await click(clickableByName(wrapper, '作る'))

    expect(chooseNewYearFolder).toHaveBeenCalledTimes(1)
    expect(saveText).not.toHaveBeenCalled()
    expect(session.view.value).toBe('start')
    expect(store.office.value).toBeNull()
    expect(wrapper.findAll('[role="alert"]')).toEqual([])
  })

  it.each([
    ['空', ''],
    ['整数ではない数', '2026.5'],
  ])('年度が%sのときは作らない', async (_label, year) => {
    const { wrapper, store, chooseNewYearFolder } = await openCreateForm()
    await fillCreateForm(wrapper, { name: OFFICE_A, filing: '青色申告', year })

    await click(clickableByName(wrapper, '作る'))

    expect(chooseNewYearFolder).not.toHaveBeenCalled()
    expect(store.office.value).toBeNull()
    expect(textOf(wrapper.get('h1'))).toBe('帳簿を選ぶ')
  })

  // Issue 旧#73 の2「出すとき」と、保存のボタンの4画面の決まり（要件定義.md 3章）。年度の間違いは、打っている途中には何も出さず、
  // 欄を離れたときは赤い枠だけにし、理由の文は「作る」を押したときに出す。間違いの年度でも「作る」を押せ、押しても作らない
  it.each([
    ['2桁', '26'],
    ['5桁', '10000'],
    ['0で始まる4桁', '0026'],
  ])('年度が4桁の数字でない（%s）ときは、打っている間は何も出さず、欄を離れると赤い枠だけにし、「作る」を押すと理由を出して作らない', async (_label, year) => {
    const { wrapper, store, chooseNewYearFolder } = await openCreateForm()
    await fillCreateForm(wrapper, { name: OFFICE_A, filing: '青色申告', year: '2026' })
    const yearField = inputByLabel(wrapper, '年')
    const element = yearField.element as HTMLInputElement

    element.focus()
    await yearField.setValue(year)
    expect(formAlerts(wrapper)).toEqual([])
    expect(yearField.classes()).not.toContain('has-error')
    expect(clickableByName(wrapper, '作る').attributes('disabled')).toBeUndefined()

    element.blur()
    await flushPromises()
    expect(formAlerts(wrapper)).toEqual([])
    expect(yearField.classes()).toContain('has-error')
    expect(yearField.attributes('aria-invalid')).toBe('true')
    expect(yearField.attributes('aria-describedby')).toBeUndefined()
    expect(clickableByName(wrapper, '作る').attributes('disabled')).toBeUndefined()

    await click(clickableByName(wrapper, '作る'))

    const alerts = wrapper.get('form').findAll('[role="alert"]')
    expect(alerts.map((item) => textOf(item))).toEqual(['年は4桁の数字で入れてください'])
    expect(yearField.classes()).toContain('has-error')
    expect(yearField.attributes('aria-describedby')).toBe(alerts[0].attributes('id'))
    expect(chooseNewYearFolder).not.toHaveBeenCalled()
    expect(store.office.value).toBeNull()
    expect(textOf(wrapper.get('h1'))).toBe('帳簿を選ぶ')
  })

  it('押して出た年度の理由は、同じ欄でまた打ち始めると消え、離れても赤い枠だけで、もう一度押すとまた出る。4桁の数字にすると枠も消える', async () => {
    const { wrapper } = await openCreateForm()
    await fillCreateForm(wrapper, { name: OFFICE_A, filing: '青色申告', year: '2026' })
    const yearField = inputByLabel(wrapper, '年')
    const element = yearField.element as HTMLInputElement
    element.focus()
    await yearField.setValue('26')
    element.blur()
    await flushPromises()
    await click(clickableByName(wrapper, '作る'))
    expect(formAlerts(wrapper)).toEqual(['年は4桁の数字で入れてください'])

    element.focus()
    await yearField.setValue('202')
    expect(formAlerts(wrapper)).toEqual([])
    expect(yearField.classes()).not.toContain('has-error')
    element.blur()
    await flushPromises()
    expect(formAlerts(wrapper)).toEqual([])
    expect(yearField.classes()).toContain('has-error')

    await click(clickableByName(wrapper, '作る'))
    expect(formAlerts(wrapper)).toEqual(['年は4桁の数字で入れてください'])

    element.focus()
    await yearField.setValue('2026')
    element.blur()
    await flushPromises()
    expect(formAlerts(wrapper)).toEqual([])
    expect(yearField.classes()).not.toContain('has-error')
  })

  it('間違いの年度と空の名前のまま「作る」を押すと、両方の欄の下に理由を出し、作らない', async () => {
    const { wrapper, store, chooseNewYearFolder } = await openCreateForm()
    await fillCreateForm(wrapper, { name: '', filing: '青色申告', year: '26' })

    await click(clickableByName(wrapper, '作る'))

    expect(formAlerts(wrapper)).toEqual(['名前を入れてください', '年は4桁の数字で入れてください'])
    expect(inputByLabel(wrapper, '事業所の名前').classes()).toContain('has-error')
    expect(inputByLabel(wrapper, '年').classes()).toContain('has-error')
    expect(chooseNewYearFolder).not.toHaveBeenCalled()
    expect(store.office.value).toBeNull()
  })

  // Issue 旧#73 の「仮に決めたこと」の1（案A）。足りない欄があっても「作る」を押せる。押したときに理由を出し、作らない（資産管理台帳と同じ動き）
  it('年度を空にしたとき（足りない欄）は、理由をまだ出さず、「作る」を押せる。欄を離れても出さない', async () => {
    const { wrapper } = await openCreateForm()
    const yearField = inputByLabel(wrapper, '年')
    const element = yearField.element as HTMLInputElement

    element.focus()
    await yearField.setValue('')
    expect(formAlerts(wrapper)).toEqual([])
    expect(clickableByName(wrapper, '作る').attributes('disabled')).toBeUndefined()

    element.blur()
    await flushPromises()
    expect(formAlerts(wrapper)).toEqual([])
    expect(yearField.classes()).not.toContain('has-error')
  })

  it('年度が空のまま「作る」を押すと、年度の欄の下に理由を出して赤い枠にし、作らない', async () => {
    const { wrapper, store, chooseNewYearFolder } = await openCreateForm()
    await fillCreateForm(wrapper, { name: OFFICE_A, filing: '青色申告', year: '' })
    const yearField = inputByLabel(wrapper, '年')

    await click(clickableByName(wrapper, '作る'))

    expect(formAlerts(wrapper)).toEqual(['年は4桁の数字で入れてください'])
    expect(yearField.classes()).toContain('has-error')
    expect(yearField.attributes('aria-invalid')).toBe('true')
    expect(chooseNewYearFolder).not.toHaveBeenCalled()
    expect(store.office.value).toBeNull()
    expect(textOf(wrapper.get('h1'))).toBe('帳簿を選ぶ')
  })

  it('空のまま押して出た理由は、4桁の数字を入れると消え、そのまま作れる', async () => {
    const { wrapper, store } = await openCreateForm()
    await fillCreateForm(wrapper, { name: OFFICE_A, filing: '青色申告', year: '' })
    await click(clickableByName(wrapper, '作る'))
    expect(formAlerts(wrapper)).toEqual(['年は4桁の数字で入れてください'])

    await inputByLabel(wrapper, '年').setValue('2026')
    expect(formAlerts(wrapper)).toEqual([])
    await click(clickableByName(wrapper, '作る'))

    expect(store.year.value?.year).toBe(2026)
  })

  it('空のまま押して理由を出したあと、「やめる」で閉じて開き直すと、理由を出さない', async () => {
    const { wrapper } = await openCreateForm()
    await fillCreateForm(wrapper, { name: OFFICE_A, filing: '青色申告', year: '' })
    await click(clickableByName(wrapper, '作る'))
    expect(formAlerts(wrapper)).toEqual(['年は4桁の数字で入れてください'])

    await click(clickableByName(wrapper, 'やめる'))
    await click(clickableByName(wrapper, CREATE))
    await inputByLabel(wrapper, '年').setValue('')

    expect(formAlerts(wrapper)).toEqual([])
  })

  it.each([[CREATE, '作る'], [IMPORT, '作って進む']])(
    '事業所の名前が空のまま送信すると、名前の欄の下に理由を出して赤い枠にし、作らない（%s）',
    async (entrance, submit) => {
      const { wrapper, store, chooseNewYearFolder } = await openCreateForm([], entrance)
      const nameField = inputByLabel(wrapper, '事業所の名前')
      expect(formAlerts(wrapper)).toEqual([])

      await click(clickableByName(wrapper, submit))

      const alerts = wrapper.get('form').findAll('[role="alert"]')
      expect(alerts.map((item) => textOf(item))).toEqual(['名前を入れてください'])
      expect(nameField.classes()).toContain('has-error')
      expect(nameField.attributes('aria-invalid')).toBe('true')
      expect(nameField.attributes('aria-describedby')).toBe(alerts[0].attributes('id'))
      expect(nameField.element.closest('.name-field')?.contains(alerts[0].element)).toBe(true)
      // 理由は、名前の欄の直後（申告の種類の前）に出す
      expect(isBefore(nameField, alerts[0])).toBe(true)
      expect(isBefore(alerts[0], wrapper.get('form').find('[role="radiogroup"]'))).toBe(true)
      expect(chooseNewYearFolder).not.toHaveBeenCalled()
      expect(store.office.value).toBeNull()
      expect(textOf(wrapper.get('h1'))).toBe('帳簿を選ぶ')
    },
  )

  it('事業所の名前と年度の両方が空のまま「作る」を押すと、両方の欄の下に理由を出し、作らない', async () => {
    const { wrapper, store, chooseNewYearFolder } = await openCreateForm()
    await inputByLabel(wrapper, '年').setValue('')

    await click(clickableByName(wrapper, '作る'))

    expect(formAlerts(wrapper)).toEqual(['名前を入れてください', '年は4桁の数字で入れてください'])
    expect(chooseNewYearFolder).not.toHaveBeenCalled()
    expect(store.office.value).toBeNull()
  })

  it('名前が空のまま押して理由を出したあと、「やめる」で閉じて開き直すと、理由を出さない', async () => {
    const { wrapper } = await openCreateForm()
    await click(clickableByName(wrapper, '作る'))
    expect(formAlerts(wrapper)).toEqual(['名前を入れてください'])

    await click(clickableByName(wrapper, 'やめる'))
    await click(clickableByName(wrapper, CREATE))

    expect(formAlerts(wrapper)).toEqual([])
    expect(inputByLabel(wrapper, '事業所の名前').classes()).not.toContain('has-error')
  })

  it.each(['2026', '２０２６'])('年度が4桁の数字（%s）なら、理由を出さない', async (year) => {
    const { wrapper } = await openCreateForm()
    await fillCreateForm(wrapper, { name: OFFICE_A, filing: '青色申告', year: '26' })
    await inputByLabel(wrapper, '年').setValue(year)

    expect(formAlerts(wrapper)).toEqual([])
    expect(clickableByName(wrapper, '作る').attributes('disabled')).toBeUndefined()
  })

  it('全角の数字の年度でも、その年度の帳簿を作る', async () => {
    const { wrapper, store } = await openCreateForm()
    await fillCreateForm(wrapper, { name: OFFICE_A, filing: '青色申告', year: '２０２６' })
    await click(clickableByName(wrapper, '作る'))

    expect(store.year.value?.year).toBe(2026)
  })

  // Issue 旧#73 の3。左が「やめる」、右が実行
  it('窓に見出しを出し、下のボタンは、左から「やめる」「作る」', async () => {
    const { wrapper } = await openCreateForm()

    const dialog = createDialog(wrapper)
    expect(dialog.attributes('role')).toBe('dialog')
    expect(textOf(dialog)).toContain('新しい帳簿を作る')
    expect(textOf(dialog)).not.toContain('はじめに、')
    expect(dialog.findAll('button').map((button) => textOf(button))).toEqual(['やめる', '作る'])
  })

  it('開くと事業所の名前の欄から始まり、tab で、選んでいる申告の種類・年度・ボタンの順に移って、初めに戻る。欄に入ると文字を全部選ぶ', async () => {
    const { wrapper } = await openCreateForm()
    const dialog = createDialog(wrapper)
    const name = inputByLabel(wrapper, '事業所の名前').element
    const year = inputByLabel(wrapper, '年').element as HTMLInputElement
    const stops = [name, inputByLabel(wrapper, '青色申告').element, year, clickableByName(wrapper, 'やめる').element, clickableByName(wrapper, '作る').element, name]
    expect(document.activeElement).toBe(stops[0])

    for (const stop of stops.slice(1)) {
      await dialog.trigger('keydown', { key: 'Tab' })
      expect(document.activeElement).toBe(stop)
      if (stop === year) expect([year.selectionStart, year.selectionEnd]).toEqual([0, 4])
    }
  })

  it('日本語の変換中の tab と esc では、欄を移らず、窓も閉じない', async () => {
    const { wrapper } = await openCreateForm()
    const name = inputByLabel(wrapper, '事業所の名前').element
    const press = (key: string) => {
      const event = new KeyboardEvent('keydown', { key, isComposing: true, bubbles: true, cancelable: true })
      name.dispatchEvent(event)
      return event
    }

    expect(press('Tab').defaultPrevented).toBe(false)
    expect(document.activeElement).toBe(name)
    // 既定の動作（窓を閉じる）を止める
    expect(press('Escape').defaultPrevented).toBe(true)
    expect(wrapper.find('dialog[open]').exists()).toBe(true)
  })

  it('保存の窓を出している間は、esc で閉じず、ボタンを押せない。選ばなければ、入れた内容のまま続けられる', async () => {
    const { wrapper, chooseNewYearFolder } = await openCreateForm()
    let answer = (_folder: string | null): void => {}
    chooseNewYearFolder.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    await fillCreateForm(wrapper, { name: OFFICE_A, filing: '青色申告', year: '2026' })
    await click(clickableByName(wrapper, '作る'))

    ;(createDialog(wrapper).element as HTMLDialogElement).close()
    await flushPromises()
    expect(createDialog(wrapper).findAll('button').map((button) => button.attributes('disabled'))).toEqual(['', ''])

    expect(chooseNewYearFolder).toHaveBeenCalledTimes(1)
    answer(null)
    await flushPromises()
    expect(createDialog(wrapper).findAll('button').map((button) => button.attributes('disabled'))).toEqual([undefined, undefined])
    expect((inputByLabel(wrapper, '事業所の名前').element as HTMLInputElement).value).toBe(OFFICE_A)
    ;(createDialog(wrapper).element as HTMLDialogElement).close()
    await flushPromises()
    expect(wrapper.find('dialog').exists()).toBe(false)
  })

  it('「やめる」を押すと、作らずに窓を閉じ、開き直すと初めの内容に戻る', async () => {
    const { wrapper, chooseNewYearFolder } = await openCreateForm()
    await fillCreateForm(wrapper, { name: OFFICE_A, filing: '青色申告', year: '2026' })

    await click(clickableByName(wrapper, 'やめる'))

    expect(hasClickable(wrapper, '作る')).toBe(false)
    expect(hasClickable(wrapper, CREATE)).toBe(true)
    expect(chooseNewYearFolder).not.toHaveBeenCalled()
    await click(clickableByName(wrapper, CREATE))
    expect((inputByLabel(wrapper, '事業所の名前').element as HTMLInputElement).value).toBe('')
  })
})

describe('はじめの画面で受ける失敗', () => {
  function alertTexts(wrapper: VueWrapper): string[] {
    return wrapper.findAll('[role="alert"]').map((item) => textOf(item))
  }

  it.each([
    ['Permission denied (os error 13)', OPEN_PERMISSION],
    ['No such file or directory (os error 2)', '帳簿が見つかりません。移動したり名前を変えたりした場合は「帳簿を選ぶ」から選び直してください。'],
    ['Input/output error (os error 5)', '帳簿のあるディスクを読めません。外付けのディスクやネットワークの場所のときは、つなぎ直してください。'],
    ['場所を確かめられません（/架空/(os error 13)/見本.keiricho）', '帳簿を開けません。エラーの内容: 場所を確かめられません（/架空/(os error 13)/見本.keiricho）'],
    ['架空の読み取りの失敗', '帳簿を開けません。エラーの内容: 架空の読み取りの失敗'],
  ])('一覧外の帳簿を開けないとき、画面上部に場所と理由を出す（%s）', async (failure, reason) => {
    const storage = createTestStorage()
    const folder = '/架空/一覧外.keiricho'
    const raw = failure.startsWith('Permission denied') ? `場所を確かめられない（${folder}）: ${failure}` : failure
    const listDir = vi.fn<LedgerStorage['listDir']>().mockRejectedValue(raw)
    const { wrapper } = await mountApp({
      ...storage,
      listDir,
      isYearFolderAvailable: async () => true,
      pickYearFolder: async () => folder,
    }, NOW)

    await click(clickableByName(wrapper, CHOOSE))

    const [alert, ...otherAlerts] = alertTexts(wrapper)
    expect(otherAlerts).toEqual([])
    expect(alert).toContain(compact(reason))
    expect(alert?.split(folder)).toHaveLength(2)
    if (!reason.includes('エラーの内容')) expect(alert).not.toMatch(/oserror|Permissiondenied|Nosuchfile|Input\/outputerror/i)
  })

  const settingsWriteFailure = '架空の設定の書き込みの失敗'

  it('設定に書けないときに一覧の行を押すと、理由を出してはじめの画面にとどまる', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }])
    const writeSettings = vi.fn().mockRejectedValue('Permission denied (os error 13)')
    const { wrapper, session } = await mountApp({ ...storage, writeSettings }, NOW)

    await click(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR))

    expect(writeSettings).toHaveBeenCalledOnce()
    expect(session.view.value).toBe('start')
    const reason = recentBookRow(wrapper, OFFICE_A, TEST_YEAR).get('.error-text')
    expect(reason.text()).toBe(SETTINGS_WRITE_PERMISSION)
    expect(wrapper.find('.start .failure').exists()).toBe(false)
  })

  it('設定に書けないときに「作る」を押すと、理由を出してはじめの画面にとどまる。名前を空にして「作る」を押すと、欄の理由だけになる', async () => {
    const storage = await storageWithLedgers([])
    const writeSettings = vi.fn().mockRejectedValue(new Error(settingsWriteFailure))
    const { wrapper, session } = await mountApp({ ...storage, writeSettings }, NOW)
    await click(clickableByName(wrapper, CREATE))
    await fillCreateForm(wrapper, { name: OFFICE_A, filing: '青色申告', year: String(TEST_YEAR) })

    await click(clickableByName(wrapper, '作る'))

    expect(writeSettings).toHaveBeenCalledOnce()
    expect(session.view.value).toBe('start')
    expect(alertTexts(wrapper)).toEqual([compact(`設定を書き込めません。エラーの内容: ${settingsWriteFailure}`)])

    await inputByLabel(wrapper, '事業所の名前').setValue('')
    await click(clickableByName(wrapper, '作る'))
    expect(textOf(wrapper)).not.toContain(settingsWriteFailure)
  })

  it.each([CHOOSE, RESTORE])('開けなかったあと「%s」でキャンセルしても履歴の行の理由は残る', async (button) => {
    const pickYearFolder = vi.fn(async (): Promise<string | null> => FOLDER_A)
    const storage = { ...await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }]), pickYearFolder }
    const { wrapper } = await mountApp(storage, NOW)
    await storage.saveText(FOLDER_A, YEAR_FILE, '{', 'd_aaaaaaaaaaaa')

    await click(clickableByName(wrapper, CHOOSE))
    const failure = alertTexts(wrapper)
    expect(failure).toHaveLength(1)
    expect(failure[0]).toContain(compact('JSON として読めません'))
    expect(failure[0]).not.toContain(compact(FOLDER_A))

    pickYearFolder.mockResolvedValueOnce(null)
    await click(clickableByName(wrapper, button))
    expect(alertTexts(wrapper)).toEqual(failure)

    await click(clickableByName(wrapper, CHOOSE))
    expect(alertTexts(wrapper)).toEqual(failure)
  })

  it('開く処理が例外で失敗した理由も、次に帳簿を選ぶときに消える', async () => {
    const pickYearFolder = vi.fn(async (): Promise<string | null> => null)
    pickYearFolder.mockRejectedValueOnce(new Error('架空の選択の失敗'))
    const { wrapper } = await mountApp({ ...createTestStorage(), pickYearFolder }, NOW)

    await click(clickableByName(wrapper, CHOOSE))
    expect(alertTexts(wrapper)).toEqual([compact('帳簿を開けません。エラーの内容: 架空の選択の失敗')])

    await click(clickableByName(wrapper, CHOOSE))
    expect(alertTexts(wrapper)).toEqual([])
  })

  it('開く処理が例外で失敗した理由は、一覧の行から開けなかったときに、新しい理由に替わる', async () => {
    const pickYearFolder = vi.fn(async (): Promise<string | null> => null)
    pickYearFolder.mockRejectedValueOnce(new Error('架空の選択の失敗'))
    const storage = { ...await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: TEST_YEAR }]), pickYearFolder }
    const { wrapper } = await mountApp(storage, NOW)
    await click(clickableByName(wrapper, CHOOSE))
    await storage.saveText(FOLDER_A, YEAR_FILE, '{', 'd_aaaaaaaaaaaa')

    await click(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR))

    const row = recentBookRow(wrapper, OFFICE_A, TEST_YEAR)
    expect(textOf(row)).toContain(compact('JSON として読めません'))
    expect(textOf(row)).not.toContain('架空の選択の失敗')
    expect(textOf(row)).not.toContain(compact(FOLDER_A))
    expect(wrapper.find('.start .failure').exists()).toBe(false)
  })

  it('開けなかった理由は、「作る」を押すと、保存の窓で選ばなくても消える', async () => {
    const pickYearFolder = vi.fn(async (): Promise<string | null> => null)
    pickYearFolder.mockRejectedValueOnce(new Error('架空の選択の失敗'))
    const { wrapper } = await mountApp({ ...createTestStorage({ chooseNewYearFolder: async () => null }), pickYearFolder }, NOW)
    await click(clickableByName(wrapper, CHOOSE))
    await click(clickableByName(wrapper, CREATE))
    await fillCreateForm(wrapper, { name: OFFICE_A, filing: '青色申告', year: String(TEST_YEAR) })
    expect(alertTexts(wrapper)).toHaveLength(1)

    await click(clickableByName(wrapper, '作る'))

    expect(alertTexts(wrapper)).toEqual([])
  })

  it('一覧を読めなかった理由は、帳簿を選ぶ操作では残り、一覧を読めたら消える', async () => {
    const inner = { ...createTestStorage(), pickYearFolder: async () => null }
    const { storage, request } = withClearRequests(inner)
    const { wrapper, store } = await mountApp(storage, NOW)
    vi.spyOn(store, 'listRecentBooks').mockRejectedValueOnce(new Error('架空の一覧の失敗'))
    const failure = compact('最近開いた帳簿の一覧を読めません: エラーの内容: 架空の一覧の失敗')

    await request()
    expect(alertTexts(wrapper)).toEqual([failure])

    await click(clickableByName(wrapper, CHOOSE))
    expect(alertTexts(wrapper)).toEqual([failure])

    await request()
    expect(alertTexts(wrapper)).toEqual([])
  })

  it('起動できないときは、はじめの画面を出し、理由を出す', async () => {
    const inner = await storageWithLedgers([])
    const storage: LedgerStorage = {
      ...inner,
      async readSettings() {
        throw new Error('Permission denied (os error 13)')
      },
    }

    const { wrapper, session } = await mountApp(storage, NOW)

    expect(session.view.value).toBe('start')
    expect(textOf(wrapper.get('h1'))).toBe('帳簿を選ぶ')
    expect(alertTexts(wrapper)).toContain(compact('起動できません: 設定を読む許可がありません。設定ファイルのアクセス権を確かめてください。'))
  })

  it('初めて起動して設定を作れなければ、設定を書き込むための案内を出す', async () => {
    const writeSettings = vi.fn().mockRejectedValue('Permission denied (os error 13)')
    const { wrapper } = await mountApp({ ...createTestStorage(), readSettings: async () => null, writeSettings }, NOW)

    expect(writeSettings).toHaveBeenCalledOnce()
    expect(alertTexts(wrapper)).toContain(compact(`起動できません: ${SETTINGS_WRITE_PERMISSION}`))
  })
})

it('「新しい帳簿を作る」を押すと、事業所の名前の欄から入力が始まる', async () => {
  const { wrapper } = await mountApp(createTestStorage(), NOW)

  await click(clickableByName(wrapper, CREATE))
  await flushPromises()

  expect(document.activeElement).toBe(inputByLabel(wrapper, '事業所の名前').element)
})
