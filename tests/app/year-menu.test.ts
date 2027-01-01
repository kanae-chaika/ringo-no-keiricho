// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { lockFilePath, serializeLock } from '@core/io'
import { focusNewRow, isDraftRow, press, rowByColumn, rowContaining, typeAndTab, typeText } from './cashbookInput'
import { click, clickableByName, compact, hasClickable, textOf } from './mountApp'
import { bookChoice, CURRENT_BOOK, viewMenu, WINDOW_HEADING } from './splitView'
import {
  PAGE_NAME, alertTexts, closeYearFile, createFilledBook, createYearsStorage, deferred, folderOf, mainOf, mountBook, openYearsPage,
  openWith, readYearIn, setupWorkStore, writeNextYearBook, writeYearIn, yearFileOf,
} from './yearsPage'
import type { YearsStorage } from './yearsPage'
import { windowHub } from './windowHub'

enableAutoUnmount(afterEach)

const CURRENT = 2027
const PREVIOUS = 2026
const CURRENT_LABEL = '2027年'
const PREVIOUS_LABEL = '2026年'

async function setup({ withWindows = false, folderRoot }: { withWindows?: boolean; folderRoot?: string } = {}) {
  const target = createYearsStorage()
  if (folderRoot) {
    target.places.push(`${folderRoot}/2026_架空の事業所.keiricho`, `${folderRoot}/2027_架空の事業所.keiricho`)
  }
  const work = await setupWorkStore(target.inner)
  const previous = await createFilledBook(work, { year: PREVIOUS })
  await closeYearFile(target.inner, previous, yearFileOf(PREVIOUS), '2027-01-05T09:00:00+09:00')
  const current = await writeNextYearBook(target, previous, PREVIOUS)
  await openWith(work, current)
  const storage = withWindows ? windowHub(target.storage).storage : target.storage
  return { target, current, previous, storage, ...await mountBook(storage, current, '2027-05-05T09:30:00+09:00') }
}

async function addRevision(target: YearsStorage, folder: string, year: number, no: number) {
  const originalName = yearFileOf(year)
  const original = await readYearIn(target.inner, folder, originalName)
  const name = `${year}-r${no}.json`
  await writeYearIn(target.inner, folder, name, { ...original, status: 'open', closedAt: null, revisionOf: originalName })
  return name
}

function yearButton(wrapper: VueWrapper, label: string) {
  const buttons = wrapper.get('header').findAll('button').filter(
    (button) => button.element.closest('[role="menu"]') === null && compact(button.attributes('aria-label') ?? button.text()) === compact(label),
  )
  expect(buttons, `「${label}」の年度ボタン`).toHaveLength(1)
  return buttons[0]
}

function yearMenu(wrapper: VueWrapper) {
  return wrapper.get('header').get('[role="menu"]')
}

async function openMenu(wrapper: VueWrapper, label: string) {
  await click(yearButton(wrapper, label))
  return yearMenu(wrapper)
}

function labels(wrapper: VueWrapper) {
  return yearMenu(wrapper).findAll('button').map(textOf)
}

// 原因の分からない失敗を、画面に出すときの文（空白は textOf が除く）
function failureText(message: string): string {
  return `エラーの内容:${message}`
}
function settingsWriteFailureText(message: string): string {
  return `設定を書き込めません。${failureText(message)}`
}

it('年度を新しい順に表示し、開いている年度を選ぶと一覧だけ閉じる', async () => {
  const { wrapper, store } = await setup()
  await click(clickableByName(wrapper.get('nav'), '仕訳日記帳'))
  const opened = store.openedCount.value

  const menu = await openMenu(wrapper, CURRENT_LABEL)
  expect(labels(wrapper)).toEqual([CURRENT_LABEL, PREVIOUS_LABEL, PAGE_NAME])
  expect(menu.findAll('[aria-checked="true"]').map(textOf)).toEqual([CURRENT_LABEL])

  await click(clickableByName(menu, CURRENT_LABEL))

  expect(wrapper.get('header').find('[role="menu"]').exists()).toBe(false)
  expect(textOf(mainOf(wrapper).get('h1'))).toBe('仕訳日記帳')
  expect(store.openedCount.value).toBe(opened)
})

it('前の年の元の帳簿と修正版を別々に出し、選んだファイルを開く', async () => {
  const { wrapper, store, target, previous } = await setup()
  const firstRevision = await addRevision(target, previous, PREVIOUS, 1)
  const secondRevision = await addRevision(target, previous, PREVIOUS, 2)
  const menu = await openMenu(wrapper, CURRENT_LABEL)
  expect(labels(wrapper)).toEqual([CURRENT_LABEL, '2026年修正版2', '2026年修正版', PREVIOUS_LABEL, PAGE_NAME])

  await click(clickableByName(menu, '2026年 修正版2'))
  expect(store.folder.value).toBe(previous)
  expect(store.openedYearFile.value).toBe(secondRevision)
  const revisions = await openMenu(wrapper, '2026年 修正版2')
  expect(revisions.findAll('[aria-checked="true"]').map(textOf)).toEqual(['2026年修正版2'])

  await click(clickableByName(revisions, '2026年 修正版'))
  expect(store.openedYearFile.value).toBe(firstRevision)

  await click(clickableByName(await openMenu(wrapper, '2026年 修正版'), PREVIOUS_LABEL))
  expect(store.openedYearFile.value).toBe(yearFileOf(PREVIOUS))
  expect(yearButton(wrapper, PREVIOUS_LABEL).exists()).toBe(true)
  expect(rowContaining(wrapper, '架空の売上')).toBeDefined()
})

it('登録先に帳簿がない年度は理由を表示し、選べない', async () => {
  const { wrapper, store, target, previous } = await setup()
  const opened = store.openedCount.value
  await target.inner.removeFile(previous, yearFileOf(PREVIOUS))

  const menu = await openMenu(wrapper, CURRENT_LABEL)
  const missing = clickableByName(menu, '2026年：見つかりません')
  expect(missing.attributes('disabled')).toBeDefined()
  await click(missing)

  expect(store.openedCount.value).toBe(opened)
  expect(yearButton(wrapper, CURRENT_LABEL).exists()).toBe(true)
})

it('一覧を開き直すと読み直し、遅れて届いた前の一覧を表示しない', async () => {
  const { wrapper, target, current } = await setup()
  await openMenu(wrapper, CURRENT_LABEL)
  expect(labels(wrapper)).toEqual([CURRENT_LABEL, PREVIOUS_LABEL, PAGE_NAME])
  await click(yearButton(wrapper, CURRENT_LABEL))

  const gate = deferred()
  const listDir = target.storage.listDir
  const started = vi.fn()
  const read = vi.spyOn(target.storage, 'listDir').mockImplementation(async (folder, path) => {
    const entries = await listDir(folder, path)
    if (folder === current && !path && started.mock.calls.length === 0) {
      started()
      await gate.promise
    }
    return entries
  })

  try {
    await click(yearButton(wrapper, CURRENT_LABEL))
    expect(started).toHaveBeenCalledOnce()
    expect(textOf(yearMenu(wrapper).get('[role="status"]'))).toBe('読み取っています')
    expect(labels(wrapper)).toEqual([])
    await click(yearButton(wrapper, CURRENT_LABEL))
    await addRevision(target, current, CURRENT, 1)
    await openMenu(wrapper, CURRENT_LABEL)
    const fresh = ['2027年修正版', CURRENT_LABEL, PREVIOUS_LABEL, PAGE_NAME]
    expect(labels(wrapper)).toEqual(fresh)
    expect(yearMenu(wrapper).find('[role="status"]').exists()).toBe(false)

    gate.release()
    await flushPromises()
    expect(labels(wrapper)).toEqual(fresh)
  } finally {
    gate.release()
    read.mockRestore()
  }
})

it('年度一覧を読めない理由が出ても、左のメニューから年度の画面を開ける', async () => {
  const { wrapper, target, current } = await setup()
  const message = '年度のフォルダの中を読めません'
  target.hooks.beforeListDir = async (folder, path) => {
    if (folder === current && path === '') throw new Error(message)
  }

  try {
    await click(yearButton(wrapper, CURRENT_LABEL))
    expect(wrapper.findAll('[role="status"]').map(textOf)).toContain(failureText(message))
    expect(wrapper.get('header').find('[role="menu"]').exists()).toBe(false)
  } finally {
    target.hooks.beforeListDir = null
  }

  await click(clickableByName(wrapper.get('nav'), PAGE_NAME))
  expect(textOf(mainOf(wrapper).get('h1'))).toBe(PAGE_NAME)
})

it.each([false, true])('年度一覧の再取得は一覧自身の知らせだけを消す（別の知らせ: %s）', async replaced => {
  const { wrapper, book, target, current } = await setup()
  const message = 'フォルダの中を読めません'
  const notices = () => wrapper.findAll('[role="status"]').map(textOf)
  target.hooks.beforeListDir = async (folder, path) => {
    if (folder === current && path === '') throw new Error(message)
  }
  try {
    await click(yearButton(wrapper, CURRENT_LABEL))
    expect(notices()).toContain(failureText(message))
  } finally {
    target.hooks.beforeListDir = null
  }

  if (replaced) {
    const catalog = vi.spyOn(book, 'catalog').mockRejectedValueOnce(new Error(message))
    try {
      await click(clickableByName(wrapper.get('header'), '並べて表示'))
      expect(catalog).toHaveBeenCalledOnce()
      expect(wrapper.get('header').find('[role="menu"]').exists()).toBe(false)
      expect(notices()).toContain(failureText(message))
    } finally {
      catalog.mockRestore()
    }
  }
  await openMenu(wrapper, CURRENT_LABEL)
  expect(labels(wrapper)).toEqual([CURRENT_LABEL, PREVIOUS_LABEL, PAGE_NAME])
  expect(notices().filter(text => text === failureText(message))).toHaveLength(replaced ? 1 : 0)
})

it.each([
  { operation: '登録年度の列挙', file: '', log: '年度のフォルダを読めない', previousLabel: '2026年：見つかりません' },
  { operation: '登録年度の読取', file: '2026.json', log: '年度のファイルを読めない', previousLabel: PREVIOUS_LABEL },
  { operation: '登録年度の設定の読取', file: 'office.json', log: 'office.json を読めない', previousLabel: PREVIOUS_LABEL },
  { operation: '現在年度の修正版の読取', file: '2027-r1.json', log: '年度のファイルを読めない', previousLabel: PREVIOUS_LABEL },
  { operation: '別年度の修正版の読取', file: '2026-r1.json', log: '年度のファイルを読めない', previousLabel: PREVIOUS_LABEL },
])('$operationが失敗しても、年度一覧を保ち操作種別だけをログに出す', async ({ file, log, previousLabel }) => {
  const { wrapper, target, current, previous } = await setup({ folderRoot: '/memory/架空の利用者' })
  await addRevision(target, current, CURRENT, 1)
  await addRevision(target, previous, PREVIOUS, 1)
  const folder = file.startsWith('2027') ? current : previous
  const fail = async (dir: string, path: string) => {
    if (dir === folder && path === file) throw new Error(`読み取れません: ${dir}/${path}`)
  }
  if (file === '') target.hooks.beforeListDir = fail
  else target.hooks.beforeRead = fail
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    const menu = await openMenu(wrapper, CURRENT_LABEL)
    const previousRevision = file !== '' && file !== '2026-r1.json' ? ['2026年修正版'] : []
    expect(labels(wrapper)).toEqual(['2027年修正版', CURRENT_LABEL, ...previousRevision, previousLabel, PAGE_NAME])
    expect(clickableByName(menu, previousLabel).element).toHaveProperty('disabled', file === '')
    expect(errors.mock.calls).toEqual([[log]])
  } finally {
    errors.mockRestore()
    target.hooks.beforeListDir = null
    target.hooks.beforeRead = null
  }
})

it('開き直した一覧を表示した後に前の取得が失敗しても、一覧と知らせを変えない', async () => {
  const { wrapper, target, current } = await setup()
  const gate = deferred()
  const started = vi.fn()
  const message = '前の年度一覧を取得できません'
  target.hooks.beforeListDir = async (folder, path) => {
    if (folder !== current || path !== '' || started.mock.calls.length) return
    started()
    await gate.promise
    throw new Error(message)
  }

  try {
    await click(yearButton(wrapper, CURRENT_LABEL))
    expect(started).toHaveBeenCalledOnce()
    await click(yearButton(wrapper, CURRENT_LABEL))
    await addRevision(target, current, CURRENT, 1)
    await openMenu(wrapper, CURRENT_LABEL)
    const fresh = ['2027年修正版', CURRENT_LABEL, PREVIOUS_LABEL, PAGE_NAME]
    expect(labels(wrapper)).toEqual(fresh)

    gate.release()
    await flushPromises()
    expect(yearButton(wrapper, CURRENT_LABEL).attributes('aria-expanded')).toBe('true')
    expect(labels(wrapper)).toEqual(fresh)
    expect(wrapper.findAll('[role="status"]').map(textOf)).not.toContain(failureText(message))
  } finally {
    gate.release()
    target.hooks.beforeListDir = null
  }
})

it('選んだ帳簿を開いている間に再操作しても、一度だけ開く', async () => {
  const { wrapper, session, store, target, current, previous } = await setup()
  const menu = await openMenu(wrapper, CURRENT_LABEL)
  const gate = deferred()
  const reading = vi.fn()
  target.hooks.beforeRead = async (folder, path) => {
    if (folder === previous && path === yearFileOf(PREVIOUS)) {
      reading()
      await gate.promise
    }
  }
  const openBook = vi.spyOn(session, 'openBook')
  try {
    await click(clickableByName(menu, PREVIOUS_LABEL))
    expect(reading).toHaveBeenCalled()
    expect(store.folder.value).toBe(current)

    const header = wrapper.get('header')
    if (!header.find('[role="menu"]').exists()) await click(yearButton(wrapper, CURRENT_LABEL))
    const reopened = header.find('[role="menu"]')
    if (reopened.exists() && hasClickable(reopened, PREVIOUS_LABEL)) await click(clickableByName(reopened, PREVIOUS_LABEL))

    expect(openBook).toHaveBeenCalledExactlyOnceWith(previous, yearFileOf(PREVIOUS))
    gate.release()
    await flushPromises()
    expect(store.folder.value).toBe(previous)
    expect(yearButton(wrapper, PREVIOUS_LABEL).exists()).toBe(true)
  } finally {
    gate.release()
    target.hooks.beforeRead = null
    openBook.mockRestore()
  }
})

it('一覧を出したあとで選んだ修正版がなくなると、はじめの画面に理由が出る', async () => {
  const { wrapper, session, store, target, current, previous } = await setup()
  const fileName = await addRevision(target, previous, PREVIOUS, 1)
  const menu = await openMenu(wrapper, CURRENT_LABEL)
  await target.inner.removeFile(previous, fileName)

  await click(clickableByName(menu, '2026年 修正版'))

  expect(textOf(wrapper.get('h1'))).toBe('帳簿を選ぶ')
  expect(textOf(wrapper.get('[role="alert"]'))).toContain('その年の帳簿のファイルがありません')

  await session.openBook(current)
  await flushPromises()
  await click(clickableByName(await openMenu(wrapper, CURRENT_LABEL), PREVIOUS_LABEL))
  expect(store.folder.value).toBe(previous)
})

it('アクセス選択を取り消した後に年度表から開き直せる', async () => {
  const { wrapper, store, target, current, previous } = await setup()
  const time = '2027-05-05T10:30:00+09:00'
  const deviceId = 'd_bbbbbbbbbbbb'
  const path = lockFilePath(deviceId)
  await target.inner.saveText(previous, path, serializeLock({ deviceId, deviceName: null, openedAt: time, heartbeatAt: time }), deviceId)
  await click(clickableByName(wrapper.get('nav'), PAGE_NAME))
  await click(clickableByName(await openMenu(wrapper, CURRENT_LABEL), PREVIOUS_LABEL))
  const dialog = document.querySelector<HTMLDialogElement>('dialog[open][role="alertdialog"]')
  expect(dialog?.textContent ?? '').toContain('ほかのパソコンで開いています')
  dialog!.close()
  await flushPromises()
  expect(store.lockQuestion.value).toBeNull()
  expect(store.folder.value).toBe(current)
  expect(textOf(mainOf(wrapper).get('h1'))).toBe(PAGE_NAME)
  await target.inner.removeFile(previous, path)
  await click(clickableByName(mainOf(wrapper), '2026年を開く'))
  expect(store.folder.value).toBe(previous)
})

it('別ウインドウの終了に失敗したときは読込を始めず、その後に開き直せる', async () => {
  const { wrapper, store, storage, current, previous } = await setup({ withWindows: true })
  if (!storage.windows) throw new Error('別ウインドウのテスト環境がありません')
  const message = '別ウインドウを閉じられません'
  const closeOthers = vi.spyOn(storage.windows, 'closeOthers').mockRejectedValueOnce(new Error(message))
  const openLedger = vi.spyOn(store, 'openLedger')
  try {
    await click(clickableByName(await openMenu(wrapper, CURRENT_LABEL), PREVIOUS_LABEL))
    expect(closeOthers).toHaveBeenCalledOnce()
    expect(openLedger).not.toHaveBeenCalled()
    expect(store.folder.value).toBe(current)
    expect(wrapper.findAll('[role="status"]').map(textOf)).toContain(failureText(message))

    const reloaded = await openMenu(wrapper, CURRENT_LABEL)
    expect(wrapper.findAll('[role="status"]').map(textOf)).toContain(failureText(message))
    await click(clickableByName(reloaded, PREVIOUS_LABEL))
    expect(openLedger).toHaveBeenCalledOnce()
    expect(store.folder.value).toBe(previous)
  } finally {
    closeOthers.mockRestore()
    openLedger.mockRestore()
  }
})

it.each([
  ['ヘッダー', false],
  ['ヘッダー', true],
  ['年度表', false],
  ['年度表', true],
] as const)('%sからの切り替え中は一度だけ開く（別の入口の再操作: %s）', async (first, pressAgain) => {
  const { wrapper, session, store, target, current, previous } = await setup()
  await click(clickableByName(wrapper.get('nav'), PAGE_NAME))
  const fromTable = () => click(clickableByName(mainOf(wrapper), '2026年を開く'))
  const fromMenu = async () => {
    const toggle = yearButton(wrapper, CURRENT_LABEL)
    await click(toggle)
    const menu = wrapper.get('header').find('[role="menu"]')
    if (menu.exists()) await click(clickableByName(menu, PREVIOUS_LABEL))
  }
  const openBook = vi.spyOn(session, 'openBook')
  const openLedger = vi.spyOn(store, 'openLedger')
  const gate = deferred()
  const started = vi.fn()
  const fileName = yearFileOf(PREVIOUS)
  try {
    const initialMenu = first === 'ヘッダー' ? await openMenu(wrapper, CURRENT_LABEL) : null
    target.hooks.beforeRead = async (folder, path) => {
      if (folder !== previous || path !== fileName || started.mock.calls.length) return
      started()
      await gate.promise
    }
    if (initialMenu) await click(clickableByName(initialMenu, PREVIOUS_LABEL))
    else await fromTable()
    expect(started).toHaveBeenCalledOnce()
    expect(store.folder.value).toBe(current)
    if (pressAgain) {
      await (first === 'ヘッダー' ? fromTable() : fromMenu())
    }
    expect({
      openBook: openBook.mock.calls,
      openLedger: openLedger.mock.calls.map(([folder, name]) => [folder, name]),
    }).toEqual({ openBook: [[previous, fileName]], openLedger: [[previous, fileName]] })
    gate.release()
    await flushPromises()
    expect(store.folder.value).toBe(previous)
    await click(clickableByName(await openMenu(wrapper, PREVIOUS_LABEL), CURRENT_LABEL))
    expect(store.folder.value).toBe(current)
  } finally {
    gate.release()
    target.hooks.beforeRead = null
    openBook.mockRestore()
    openLedger.mockRestore()
  }
})

describe.each([
  ['修正版', { button: '複製して修正版を作る', from: PREVIOUS, createdLabel: '2026年 修正版', createdFile: '2026-r1.json' }],
  ['翌年', { button: '翌年（2028年）を作成', from: CURRENT, createdLabel: '2028年', createdFile: '2028.json' }],
] as const)('%sの作成と年度一覧の切り替え', (_, { button, from, createdLabel, createdFile }) => {
  it.each([false, true])('作成した帳簿だけを開く（年度一覧の再操作: %s）', async (pressAgain) => {
    const { wrapper, session, store, target, current, previous } = await setup()
    const source = from === PREVIOUS ? previous : current
    const createdFolder = from === PREVIOUS ? source : folderOf(2028)
    const otherLabel = from === PREVIOUS ? CURRENT_LABEL : PREVIOUS_LABEL
    if (from === PREVIOUS) await session.openBook(source)
    await openYearsPage(wrapper)

    const opened = store.openedCount.value
    const gate = deferred()
    const started = vi.fn()
    const openLedger = vi.spyOn(store, 'openLedger')
    target.hooks.beforeRead = async (folder, path) => {
      if (folder !== createdFolder || path !== createdFile || started.mock.calls.length > 0) return
      started()
      await gate.promise
    }
    try {
      await click(clickableByName(mainOf(wrapper), button))
      expect(started).toHaveBeenCalled()
      expect(store.openedCount.value).toBe(opened)
      expect(store.folder.value).toBe(source)
      if (pressAgain) {
        await click(yearButton(wrapper, `${from}年`))
        const menu = wrapper.get('header').find('[role="menu"]')
        if (menu.exists()) await click(clickableByName(menu, otherLabel))
      }
      expect(openLedger.mock.calls.map(([folder, file]) => [folder, file])).toEqual([
        [createdFolder, from === PREVIOUS ? createdFile : undefined],
      ])

      gate.release()
      await flushPromises()
      expect(store.openedCount.value).toBe(opened + 1)
      expect(store.folder.value).toBe(createdFolder)
      expect(store.openedYearFile.value).toBe(createdFile)
      expect(yearButton(wrapper, createdLabel).exists()).toBe(true)
      expect(textOf(mainOf(wrapper).get('h1'))).toBe('出納帳')
      await click(clickableByName(await openMenu(wrapper, createdLabel), otherLabel))
      expect(yearButton(wrapper, otherLabel).exists()).toBe(true)
    } finally {
      gate.release()
      await flushPromises()
      target.hooks.beforeRead = null
      openLedger.mockRestore()
    }
  })

  it.each([false, true])('一覧で選んだ帳簿だけを開く（作成の再操作: %s）', async (pressAgain) => {
    const { wrapper, session, store, target, current, previous } = await setup()
    const destination = from === PREVIOUS ? current : previous
    const to = from === PREVIOUS ? CURRENT : PREVIOUS
    if (from === PREVIOUS) await session.openBook(previous)
    await openYearsPage(wrapper)
    const menu = await openMenu(wrapper, `${from}年`)

    const opened = store.openedCount.value
    const gate = deferred()
    const started = vi.fn()
    const openLedger = vi.spyOn(store, 'openLedger')
    const folderChoices = target.defaultNames.length
    const writes = target.writes.length
    target.hooks.beforeRead = async (folder, path) => {
      if (folder !== destination || path !== yearFileOf(to)) return
      started()
      await gate.promise
    }
    try {
      await click(clickableByName(menu, `${to}年`))
      expect(started).toHaveBeenCalled()
      if (pressAgain) await click(clickableByName(mainOf(wrapper), button))
      expect(target.defaultNames).toHaveLength(folderChoices)
      expect(target.writes.slice(writes).some(write => write.path === createdFile)).toBe(false)
      expect(openLedger.mock.calls.map(([folder, file]) => [folder, file])).toEqual([[destination, yearFileOf(to)]])

      gate.release()
      await flushPromises()
      expect(store.openedCount.value).toBe(opened + 1)
      expect(store.folder.value).toBe(destination)
      expect(store.openedYearFile.value).toBe(yearFileOf(to))
      expect(yearButton(wrapper, `${to}年`).exists()).toBe(true)
      expect(textOf(mainOf(wrapper).get('h1'))).toBe('出納帳')
    } finally {
      gate.release()
      await flushPromises()
      target.hooks.beforeRead = null
      openLedger.mockRestore()
    }
  })

  it('作成に失敗して理由を出した後も、一覧から別年度を開ける', async () => {
    const { wrapper, session, store, target, current, previous } = await setup()
    const source = from === PREVIOUS ? previous : current
    const createdFolder = from === PREVIOUS ? source : folderOf(2028)
    const otherLabel = from === PREVIOUS ? CURRENT_LABEL : PREVIOUS_LABEL
    if (from === PREVIOUS) await session.openBook(source)
    await openYearsPage(wrapper)

    const opened = store.openedCount.value
    target.hooks.beforeSave = async (folder, path) => {
      if (folder === createdFolder && path === createdFile) throw new Error('書き込めない')
    }
    try {
      await click(clickableByName(mainOf(wrapper), button))
      expect(alertTexts(wrapper)).toHaveLength(1)
      expect(store.openedCount.value).toBe(opened)
      expect(store.folder.value).toBe(source)
      await click(clickableByName(await openMenu(wrapper, `${from}年`), otherLabel))
      expect(yearButton(wrapper, otherLabel).exists()).toBe(true)
    } finally {
      target.hooks.beforeSave = null
    }
  })
})

it('翌年の保存先選択を取り消した後も、一覧から別年度を開ける', async () => {
  const { wrapper, store, target, current, previous } = await setup()
  await openYearsPage(wrapper)
  const opened = store.openedCount.value
  const folderChoices = target.defaultNames.length
  target.places.push(null)

  await click(clickableByName(mainOf(wrapper), '翌年（2028年）を作成'))
  expect(target.defaultNames).toHaveLength(folderChoices + 1)
  expect(store.openedCount.value).toBe(opened)
  expect(store.folder.value).toBe(current)
  await click(clickableByName(await openMenu(wrapper, CURRENT_LABEL), PREVIOUS_LABEL))
  expect(store.folder.value).toBe(previous)
})

it('出納帳に行を足してすぐ別の年へ移り、元の年度に戻ると行が残っている', async () => {
  const { wrapper, store, target, current, previous } = await setup()
  const description = '架空の筆記具'
  const gate = deferred()
  const saving = vi.fn()
  target.hooks.beforeSave = async (folder, path) => {
    if (folder === current && path === yearFileOf(CURRENT)) {
      saving()
      await gate.promise
    }
  }

  try {
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('消耗品費')
    await typeAndTab(description)
    await typeText('1280')
    await press('Tab')
    expect(isDraftRow(rowContaining(wrapper, description))).toBe(false)

    const menu = await openMenu(wrapper, CURRENT_LABEL)
    await click(clickableByName(menu, PREVIOUS_LABEL))
    expect(saving).toHaveBeenCalled()
    expect(store.folder.value).toBe(current)
    gate.release()
    await flushPromises()
    expect(store.folder.value).toBe(previous)

    await click(clickableByName(await openMenu(wrapper, PREVIOUS_LABEL), CURRENT_LABEL))
    expect(store.folder.value).toBe(current)
    expect(rowByColumn(rowContaining(wrapper, description))).toMatchObject({ 日付: '5/3', 支出: '1,280' })
  } finally {
    gate.release()
    target.hooks.beforeSave = null
  }
})

it('一覧から開く途中で失敗すると、理由が出る', async () => {
  const { wrapper, storage } = await setup()
  const message = '設定を書き込めません'
  const menu = await openMenu(wrapper, CURRENT_LABEL)
  const writeSettings = vi.spyOn(storage, 'writeSettings').mockRejectedValue(new Error(message))
  try {
    await click(clickableByName(menu, PREVIOUS_LABEL))
    expect(writeSettings).toHaveBeenCalled()
    expect(wrapper.findAll('[role="status"]').map(textOf)).toContain(settingsWriteFailureText(message))
  } finally {
    writeSettings.mockRestore()
  }
})

it('年度の画面で確定している間は、年度のボタンを押せない', async () => {
  const { wrapper, store, target, current } = await setup()
  await openYearsPage(wrapper)
  const gate = deferred()
  const started = vi.fn()
  target.hooks.beforeSave = async (folder) => {
    if (folder !== current) return
    started()
    await gate.promise
  }
  try {
    await click(clickableByName(mainOf(wrapper), '確定する'))
    expect(started).toHaveBeenCalled()
    expect(yearButton(wrapper, CURRENT_LABEL).attributes('disabled')).toBeDefined()

    gate.release()
    await flushPromises()
    expect(store.year.value?.status).toBe('closed')
    expect(yearButton(wrapper, CURRENT_LABEL).attributes('disabled')).toBeUndefined()
  } finally {
    gate.release()
    target.hooks.beforeSave = null
  }
})

it('一覧から別の年を開いている間は、年度の画面で確定できない', async () => {
  const { wrapper, store, target, previous } = await setup()
  await openYearsPage(wrapper)
  const menu = await openMenu(wrapper, CURRENT_LABEL)
  const gate = deferred()
  const started = vi.fn()
  target.hooks.beforeRead = async (folder, path) => {
    if (folder !== previous || path !== yearFileOf(PREVIOUS)) return
    started()
    await gate.promise
  }
  try {
    await click(clickableByName(menu, PREVIOUS_LABEL))
    expect(started).toHaveBeenCalled()
    expect(clickableByName(mainOf(wrapper), '確定する').attributes('disabled')).toBeDefined()
    gate.release()
    await flushPromises()
    expect(store.folder.value).toBe(previous)
  } finally {
    gate.release()
    target.hooks.beforeRead = null
  }
})

it('別ウインドウを開けない知らせは、別の帳簿を開くと消える', async () => {
  const { wrapper, storage } = await setup({ withWindows: true })
  if (!storage.windows) throw new Error('別ウインドウのテスト環境がありません')
  const message = '表示先を作れません'
  const hasFailureNotice = () => wrapper.findAll('.frame > [role="status"]').some(notice => textOf(notice).includes(message))
  const openWindow = vi.spyOn(storage.windows, 'openWindow').mockRejectedValueOnce(new Error(message))
  try {
    await click(clickableByName(wrapper.get('header'), '別ウインドウで開く'))
    const menu = viewMenu(wrapper, WINDOW_HEADING)
    await click(bookChoice(menu, CURRENT_BOOK))
    await click(clickableByName(menu, '仕訳日記帳'))
    expect(hasFailureNotice()).toBe(true)
  } finally {
    openWindow.mockRestore()
  }

  await click(clickableByName(await openMenu(wrapper, CURRENT_LABEL), CURRENT_LABEL))
  expect(hasFailureNotice()).toBe(true)

  await click(clickableByName(await openMenu(wrapper, CURRENT_LABEL), PREVIOUS_LABEL))
  expect(yearButton(wrapper, PREVIOUS_LABEL).exists()).toBe(true)
  expect(hasFailureNotice()).toBe(false)
})

it('一覧を読めない知らせは、別の帳簿を開くと消える', async () => {
  const { wrapper, session, target, current, previous } = await setup()
  const message = 'フォルダの中を読めません'
  const notices = () => wrapper.findAll('[role="status"]').map(textOf)
  target.hooks.beforeListDir = async (folder, path) => {
    if (folder === current && path === '') throw new Error(message)
  }
  try {
    await click(yearButton(wrapper, CURRENT_LABEL))
    expect(notices()).toContain(failureText(message))
  } finally {
    target.hooks.beforeListDir = null
  }

  await session.openBook(previous)
  await flushPromises()
  expect(yearButton(wrapper, PREVIOUS_LABEL).exists()).toBe(true)
  expect(notices()).not.toContain(failureText(message))
})
