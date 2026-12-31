// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { compact, click, clickableByName, hasClickable, textOf } from './mountApp'
import { payExpense, registerAllocation } from './allocation'
import { clickInDialog, openNoticeDialog } from './procedures'
import { printPaper, printReceiver, savePdf, withPrintReceiver } from './printPage'
import { accountByName, deferred, mountBook, readYearIn, saveCashIncome, settle, setupWorkStore, openWith, openRow, openYearsPage } from './yearsPage'
import { storageWithOpenRequests } from './support'
import { choosePeriod, filledLines, pageButton, periodText, slipCount } from './transferPage'
import { bookChoice, CURRENT_BOOK, OTHER_BOOK, openInPane, openSplit, panes, periodButton, periodReason, prepareYears,
  rightPane, screenTabNames, splitButton, SPLIT_HEADING, viewMenu, WINDOW_HEADING, folderSnapshot } from './splitView'
import { clickRow, focusNewRow, rowContaining, typeText } from './cashbookInput'
import { side, line, voucherInput } from '../fixtures/transferInput'
import type { LedgerStore } from '../../src/stores/ledger'
import { windowHub } from './windowHub'
import { setupSampleLedger } from './transferLedger'

enableAutoUnmount(afterEach)
const previous = '2025年（前の年）'
const earlier = '2024年（2年前）'
const openButton = '別ウインドウで開く'

async function setup(receiver?: ReturnType<typeof printReceiver>) {
  const { target, folders } = await prepareYears({ hasRevision: true, hasBeforePrevious: true })
  const requests = storageWithOpenRequests(receiver ? withPrintReceiver(target.storage, receiver) : target.storage)
  const hub = windowHub(requests.storage)
  const main = await mountBook(hub.storage, folders.current)
  await settle(main.store)
  return { target, folders, hub, main, requests }
}

async function menu(wrapper: VueWrapper, isSplit: boolean) {
  await click(isSplit ? splitButton(wrapper) : clickableByName(wrapper.get('header'), openButton))
  return viewMenu(wrapper, isSplit ? SPLIT_HEADING : WINDOW_HEADING)
}

async function openCurrent(wrapper: VueWrapper, page = '出納帳') {
  const list = await menu(wrapper, false)
  await click(bookChoice(list, CURRENT_BOOK))
  await click(clickableByName(list, page))
}

it('前年度と前々年度を同時に表示し、どちらの窓の一覧でも場所を知らせる。閉じると選び直せる', async () => {
  const { main, hub } = await setup()
  const list = await menu(main.wrapper, false)
  await click(bookChoice(list, OTHER_BOOK))
  await click(periodButton(list, previous))
  await click(clickableByName(list, '出納帳'))
  const child = await hub.mountChild()
  expect(child.wrapper.get('nav').isVisible()).toBe(true)
  const childHeader = child.wrapper.get('header')
  expect(textOf(childHeader)).toContain('閲覧のみ')
  expect(childHeader.findAll('span').some((span) => textOf(span) === '2025年')).toBe(true)
  expect(hasClickable(childHeader, '2025年')).toBe(false)
  expect(childHeader.findAll('[aria-expanded]').some((item) => textOf(item) === '2025年')).toBe(false)
  expect(child.store.canEditLedger.value).toBe(false)
  await openSplit(main.wrapper, '出納帳', earlier)
  expect(textOf(rightPane(main.wrapper))).toContain('2024年')
  for (const [wrapper, isSplit] of [[child.wrapper, true], [main.wrapper, false]] as const) {
    const choices = await menu(wrapper, isSplit)
    await click(bookChoice(choices, OTHER_BOOK))
    expect(periodReason(periodButton(choices, previous))).toBe('別ウインドウで開いています')
    expect(periodReason(periodButton(choices, earlier))).toBe('並べて表示しています')
    for (const name of [previous, earlier]) expect(periodButton(choices, name).attributes('disabled')).toBeDefined()
    expect(periodButton(choices, previous + '修正版').attributes('disabled')).toBeUndefined()
  }
  await hub.close('book-1')
  await flushPromises()
  expect(periodButton(viewMenu(main.wrapper, WINDOW_HEADING), previous).attributes('disabled')).toBeUndefined()
})

it('別ウインドウを開いてもほかの端末の知らせは出ず、最後に閉じるまで印が残る', async () => {
  const { main, hub, target, folders } = await setup()
  const locks = () => target.inner.listDir(folders.current, 'locks')
  const before = await locks()
  expect(before).toHaveLength(1)
  await openCurrent(main.wrapper)
  const child = await hub.mountChild()
  expect(child.store.lockQuestion.value).toBeNull()
  expect(main.store.lockQuestion.value).toBeNull()
  expect(bookChoice(await menu(main.wrapper, true), CURRENT_BOOK).attributes('disabled')).toBeDefined()
  expect(await hub.close('book-1')).toBe(true)
  expect(await locks()).toEqual(before)
  expect(await hub.close('main')).toBe(true)
  expect(await locks()).toEqual([])
})

it('右を移すとタブの順番、期間、検索の言葉、戻る進むの行き先を引き継ぐ', async () => {
  const { main, hub } = await setup()
  await openSplit(main.wrapper, '出納帳')
  const right = rightPane(main.wrapper)
  await openInPane(right, '仕訳日記帳')
  await click(clickableByName(right, '期間：全期間'))
  await click(clickableByName(right, '3月'))
  await click(clickableByName(right, '⌘F 仕訳を検索'))
  await right.get('main input').setValue('文房具')
  await click(clickableByName(right, '戻る'))
  await click(clickableByName(right, openButton))
  expect(panes(main.wrapper)).toHaveLength(2)
  const child = await hub.mountChild()
  expect(panes(main.wrapper)).toHaveLength(0)
  expect(screenTabNames(child.wrapper)).toEqual(['出納帳', '仕訳日記帳', '仕訳を検索'])
  expect(child.session.history.current.value).toBe('journal')
  expect(child.session.pageState.journal.period.value).toEqual({ type: 'month', month: 3 })
  await click(clickableByName(child.wrapper.get('header'), '進む'))
  expect(child.session.search.query.value).toBe('文房具')
  expect(child.session.history.canGoBack.value).toBe(true)
})

it('右のカードの設定で選んだカードを別ウインドウへ引き継ぐ', async () => {
  const { storage, folder } = await setupSampleLedger()
  const hub = windowHub(storage)
  const { wrapper } = await mountBook(hub.storage, folder)
  await openSplit(wrapper, 'カード')
  const right = rightPane(wrapper)
  await click(clickableByName(right, 'カードの設定'))
  await click(clickableByName(right.get('nav[aria-label="カードの一覧"]'), '⌘2 Bカード 個人の口座'))
  await click(clickableByName(right, openButton))

  const child = await hub.mountChild()
  expect(child.wrapper.get('main form').attributes('aria-label')).toBe('Bカードの設定')
})

it('開いている年度の別ウインドウに元の変更がすぐ出て、変更のキーは効かず、⌘S で開いている年度を保存する', async () => {
  const { main, hub, target, folders } = await setup()
  await openCurrent(main.wrapper)
  // happy-dom では2つの App が同じ window を使う。
  const listeners = vi.spyOn(window, 'addEventListener')
  const child = await hub.mountChild()
  const keys = listeners.mock.calls.filter(([name]) => name === 'keydown').map(([, fn]) => fn)
  listeners.mockRestore()
  const key = async (pressed: string, shiftKey = false) => {
    const event = new KeyboardEvent('keydown', { key: pressed, metaKey: true, shiftKey, cancelable: true })
    for (const listener of keys) if (typeof listener === 'function') listener.call(window, event)
    await flushPromises()
  }
  expect(child.wrapper.get('.pane').classes()).toContain('old')
  expect(textOf(child.wrapper.get('header'))).toContain('閲覧のみ')
  expect(child.store.canEditLedger.value).toBe(false)

  const save = deferred()
  target.hooks.beforeSave = async (_, path) => { if (path === '2026.json') await save.promise }
  try {
    saveCashIncome(main.store, 100, '架空の売上')
    saveCashIncome(main.store, 200, '架空のやり直し')
    main.store.undo()
    await flushPromises()
    expect(textOf(child.wrapper.get('main'))).toContain('架空の売上')
    expect(textOf(child.wrapper.get('main'))).not.toContain('架空のやり直し')
    expect(await readYearIn(target.inner, folders.current, '2026.json')).not.toEqual(main.store.year.value)
  } finally {
    save.release()
    target.hooks.beforeSave = null
  }
  await settle(main.store)
  const before = await folderSnapshot(target.inner, folders.current)
  await clickRow(rowContaining(child.wrapper, '架空の売上'))
  expect(child.wrapper.get('main').findAll('input:enabled')).toHaveLength(0)
  for (const [pressed, shiftKey] of [['Backspace', false], ['z', false], ['z', true]] as const) await key(pressed, shiftKey)
  await settle(main.store)
  expect(child.store.year.value).toEqual(main.store.year.value)
  expect(await folderSnapshot(target.inner, folders.current)).toEqual(before)

  const reply = deferred()
  const bridge = hub.storage.windows!
  const post = bridge.post
  const replies = vi.spyOn(bridge, 'post').mockImplementation(async text => {
    if (JSON.parse(text).message.type === 'reply') await reply.promise
    await post(text)
  })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    await key('s')
    await menu(child.wrapper, true)
    await vi.advanceTimersByTimeAsync(5001)
    expect(child.session.savePointNotice.value).toBeNull()
    expect(child.book.failure.value).toBe('')

    reply.release()
    await settle(main.store)
    expect(child.session.savePointNotice.value?.type).toBe('saved')
    expect(bookChoice(viewMenu(child.wrapper, SPLIT_HEADING), OTHER_BOOK).attributes('disabled')).toBeUndefined()
    expect(target.writesIn(folders.current).some(write => write.startsWith('save:backups/'))).toBe(true)
  } finally {
    reply.release()
    vi.useRealTimers()
    replies.mockRestore()
  }
})

it.each(['右側', '別ウインドウ'])('開いている年度の%sは伝票の訂正・削除・追加ができず、元の訂正を反映する', async place => {
  const { main, hub, target, folders } = await setup()
  const { store } = main
  const voucher = store.saveTransferVoucher({ voucherId: null, input: slipInput(store, '5/3', '架空の文具') })!
  await settle(store)
  let page
  if (place === '右側') {
    await openSplit(main.wrapper, '振替伝票')
    page = rightPane(main.wrapper).get('main')
  } else {
    await openCurrent(main.wrapper, '振替伝票')
    page = (await hub.mountChild()).wrapper.get('main')
  }
  await click(clickableByName(page, '前の伝票'))
  expect(textOf(page)).toContain('架空の文具')
  expect(textOf(page.get('.count'))).toBe('全期間の伝票1/1')
  const row = page.findAll('.book-row').find(item => textOf(item).includes('架空の文具'))!
  await clickRow(row.element)
  expect(page.findAll('input:enabled')).toHaveLength(0)
  const before = await folderSnapshot(target.inner, folders.current)
  for (const name of ['⌘N 新規伝票', '⌘D 複製', '削除']) {
    const button = clickableByName(page, name)
    expect(button.attributes('disabled')).toBeDefined()
    await click(button)
  }
  expect(await folderSnapshot(target.inner, folders.current)).toEqual(before)

  store.saveTransferVoucher({ voucherId: voucher.id, input: slipInput(store, '5/3', '架空の筆記具') })
  await flushPromises()
  expect(textOf(page)).toContain('架空の筆記具')
  expect(textOf(page.get('.count'))).toBe('全期間の伝票1/1')
})

it('閲覧のみの振替伝票は、元で日付を別の月に変えると期間と位置も更新する', async () => {
  const { main, hub } = await setup()
  const { store } = main
  const voucher = store.saveTransferVoucher({ voucherId: null, input: slipInput(store, '4/3', '架空の文具') })
  if (voucher === null) throw new Error('振替伝票を保存できなかった')
  await settle(store)
  await openCurrent(main.wrapper, '振替伝票')
  const { wrapper } = await hub.mountChild()
  await choosePeriod(wrapper, '4月')
  await click(pageButton(wrapper, '前の伝票'))
  expect(periodText(wrapper)).toBe('期間：4月')
  expect(slipCount(wrapper)).toBe('4月の伝票1/1')
  expect(wrapper.get('main .date-field').text()).toBe('4/3')
  expect(filledLines(wrapper)[0][6]).toBe('架空の文具')

  store.saveTransferVoucher({ voucherId: voucher.id, input: slipInput(store, '5/3', '架空の文具') })
  await flushPromises()

  expect(wrapper.get('main .date-field').text()).toBe('5/3')
  expect(filledLines(wrapper)[0][6]).toBe('架空の文具')
  expect({ period: periodText(wrapper), position: slipCount(wrapper) }).toEqual({
    period: '期間：5月',
    position: '5月の伝票1/1',
  })
})

const BOOK_FILE_MISSING = 'ファイルが見つかりません。移動したり名前を変えたりした場合は選び直してください。'
const BOOK_FILE_FAILURES = [
  ['No such file or directory (os error 2)', BOOK_FILE_MISSING],
  ['読込失敗', '帳簿を開けません。エラーの内容: 読込失敗'],
] as const

it.each(BOOK_FILE_FAILURES)('並べて表示の帳簿読込エラーを1回だけ変換する（%s）', async (error, reason) => {
  const { main, target } = await setup()
  const list = await menu(main.wrapper, true)
  await click(bookChoice(list, OTHER_BOOK))
  await click(periodButton(list, previous))
  target.hooks.beforeRead = async (_, path) => {
    if (path === 'office.json') throw new Error(error)
  }

  await click(clickableByName(list, '仕訳日記帳'))

  expect(main.book.failure.value).toBe(reason)
  expect(textOf(main.wrapper)).toContain(compact(reason))
})

const WINDOW_READ_FAILURES = ['通常', '移動'].flatMap((mode) =>
  BOOK_FILE_FAILURES.map(([error, reason]) => ({ mode, error, reason })),
)

it.each(WINDOW_READ_FAILURES)('$mode で別ウインドウの読込に失敗すると元に理由が出て、再試行できる（$error）', async ({ mode, error, reason }) => {
  const { main, hub, target } = await setup()
  const isMoving = mode === '移動'
  if (isMoving) await openSplit(main.wrapper, '仕訳日記帳', previous)
  const open = async () => {
    if (isMoving) await click(clickableByName(rightPane(main.wrapper), openButton))
    else {
      const list = await menu(main.wrapper, false)
      await click(bookChoice(list, OTHER_BOOK))
      await click(periodButton(list, previous))
      await click(clickableByName(list, '仕訳日記帳'))
    }
  }
  await open()
  target.hooks.beforeRead = async (_, path) => {
    if (path === 'office.json') throw new Error(error)
  }
  await expect(hub.mountChild()).rejects.toThrow()
  await flushPromises()
  expect(textOf(main.wrapper)).toContain(compact(`別ウインドウで開けませんでした。再度お試しください（${reason}）`))
  if (isMoving) expect(screenTabNames(rightPane(main.wrapper))).toEqual(['仕訳日記帳'])
  expect((await hub.storage.windows!.listPlaces()).map(p => p.kind)).toEqual(isMoving ? ['split'] : [])
  target.hooks.beforeRead = null
  await open()
  const child = await hub.mountChild()
  expect(child.session.history.current.value).toBe('journal')
  expect(panes(main.wrapper)).toHaveLength(0)
})

for (const kind of ['PDF保存', '印刷']) {
  it.each([['右', '成功'], ['子', '取消'], ['子の右', '失敗']])('%sの' + kind + 'は%sまでFinderの要求を待つ', async (place, result) => {
    const gate = deferred()
    async function output<T extends 'saved' | 'printed'>(value: T): Promise<T | 'canceled'> {
      await gate.promise
      if (result === '失敗') throw new Error('出力失敗')
      return result === '取消' ? 'canceled' : value
    }
    const receiver = printReceiver({ savePdf: () => output('saved'), print: () => output('printed') })
    const { main, hub, requests, folders } = await setup(receiver)
    if (place.startsWith('子')) await openCurrent(main.wrapper)
    const app = place.startsWith('子') ? await hub.mountChild() : main
    if (place.endsWith('右')) await openSplit(app.wrapper, '仕訳日記帳', earlier)
    else await click(clickableByName(app.wrapper.get('nav'), '仕訳日記帳'))
    const page = place.endsWith('右') ? rightPane(app.wrapper) : app.wrapper
    await click(clickableByName(page.get('main'), '印刷・PDF'))
    await (kind === 'PDF保存' ? savePdf : printPaper)(app.wrapper)
    expect(receiver.pdfCalls.length + receiver.printCalls.length).toBe(1)
    requests.request(folders.previous)
    await flushPromises()
    expect(main.store.folder.value).toBe(folders.current)
    expect(app.wrapper.find('header').exists()).toBe(true)
    expect(hub.children.size).toBe(place === '右' ? 0 : 1)
    gate.release()
    await settle(main.store)
    expect(main.store.folder.value).toBe(folders.previous)
    expect(hub.children.size).toBe(0)
    expect(main.book.right.value).toBeNull()
  })
}

it.each(['年度の切り替え', 'はじめの画面', '元のウインドウを閉じる', 'アプリの終了', '出力中の子が消える'])(
  '%sでも子の出力を待ってから閉じる', async action => {
    const gate = deferred()
    const receiver = printReceiver({ savePdf: async () => { await gate.promise; return 'saved' } })
    const { main, hub, folders, target } = await setup(receiver)
    await openCurrent(main.wrapper, '仕訳日記帳')
    const child = await hub.mountChild()
    await click(clickableByName(child.wrapper.get('main'), '印刷・PDF'))
    await savePdf(child.wrapper)
    expect(receiver.pdfCalls).toHaveLength(1)

    let operation: Promise<unknown> | undefined
    if (action === '年度の切り替え') {
      await openYearsPage(main.wrapper)
      await openRow(main.wrapper, '2025年')
    } else if (action === 'はじめの画面') await click(clickableByName(main.wrapper.get('header'), 'はじめの画面'))
    else if (action === 'アプリの終了') operation = hub.terminate()
    else operation = hub.close('main')
    try {
      await flushPromises()
      expect(main.store.folder.value).toBe(folders.current)
      expect(main.session.view.value).toBe('book')
      expect(hub.children.size).toBe(1)
      if (action === '元のウインドウを閉じる') {
        await focusNewRow(main.wrapper)
        await typeText('5/3')
      }
      if (action === '出力中の子が消える') hub.destroy('book-1')
      else gate.release()
      await operation
      await vi.waitFor(() => expect(hub.children.size).toBe(0))
      if (action === 'はじめの画面') expect(main.session.view.value).toBe('start')
      if (action === '年度の切り替え') await vi.waitFor(() => expect(main.store.folder.value).toBe(folders.previous))
      if (action === '元のウインドウを閉じる') {
        const saved = await readYearIn(target.inner, folders.current, '2026.json')
        expect(saved.vouchers).toContainEqual(expect.objectContaining({ draft: true, date: '2026-05-03' }))
      }
    } finally {
      gate.release()
    }
  },
)

it('元の入力を保存できなければ確認を待ち、元を閉じるときに別ウインドウも閉じる', async () => {
  const { main, hub, target } = await setup()
  await openCurrent(main.wrapper)
  await hub.mountChild()
  await focusNewRow(main.wrapper)
  await typeText('5/3')
  target.hooks.beforeSave = async (_, path) => { if (path === '2026.json') throw new Error('保存失敗') }
  const closing = hub.close('main')
  await vi.waitFor(() => expect(main.store.closeQuestion.value).not.toBeNull())
  expect(hub.children.size).toBe(1)
  main.store.closeQuestion.value!.answer(false)
  expect(await closing).toBe(false)
  expect(hub.children.size).toBe(1)
  target.hooks.beforeSave = null
  expect(await hub.close('main')).toBe(true)
  expect(hub.children.size).toBe(0)
})

it('アプリの終了時も別ウインドウを閉じて開いている年度の印を消す', async () => {
  const { main, hub, target, folders } = await setup()
  await openCurrent(main.wrapper)
  await hub.mountChild()
  await hub.terminate()
  expect(hub.children.size).toBe(0)
  expect(await target.inner.listDir(folders.current, 'locks')).toEqual([])
})

it.each(['閉じる', '終了'])('「%s」の要求は、別ウインドウを閉じられなければ取りやめ、開いている年度の印を残す', async request => {
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { hub, target, folders } = await setup()
  const locks = await target.inner.listDir(folders.current, 'locks')
  expect(locks).toHaveLength(1)
  hub.storage.windows!.closeOthers = async () => { throw new Error('閉じられない') }
  if (request === '閉じる') expect(await hub.close('main')).toBe(false)
  else await expect(hub.terminate()).rejects.toThrow()
  expect(await target.inner.listDir(folders.current, 'locks')).toEqual(locks)
  consoleError.mockRestore()
})

it('年度を切り替える前に左右の表示と別ウインドウを閉じる', async () => {
  const { main, hub, target, folders } = await setup()
  await openCurrent(main.wrapper)
  await hub.mountChild()
  await openSplit(main.wrapper, '出納帳', earlier)
  const reads: number[] = []
  target.hooks.beforeRead = async folder => {
    if (folder === folders.previous) reads.push(hub.children.size + panes(main.wrapper).length)
  }
  await main.session.openBook(folders.previous)
  expect(main.store.year.value?.year).toBe(2025)
  expect(reads.length).toBeGreaterThan(0)
  expect(new Set(reads)).toEqual(new Set([0]))
})

it('別の年の別ウインドウで保存を頼んでも開いている年度だけに書く', async () => {
  const { main, hub, target, folders } = await setup()
  const before = await folderSnapshot(target.inner, folders.previous)
  await openSplit(main.wrapper, '出納帳', previous)
  await click(clickableByName(rightPane(main.wrapper), openButton))
  // happy-dom では2つの App が同じ window を使うので、子が登録したキーだけを呼ぶ。
  const listeners = vi.spyOn(window, 'addEventListener')
  const child = await hub.mountChild()
  const keys = listeners.mock.calls.filter(([name]) => name === 'keydown').map(([, fn]) => fn)
  listeners.mockRestore()
  saveCashIncome(main.store, 100, '架空の保存')
  await settle(main.store)
  target.clearWrites()
  for (const key of ['z', 's']) {
    const event = new KeyboardEvent('keydown', { key, metaKey: true, cancelable: true })
    for (const listener of keys) if (typeof listener === 'function') listener.call(window, event)
    await settle(main.store)
  }
  expect(child.session.savePointNotice.value?.type).toBe('saved')
  expect(textOf(main.wrapper.get('main'))).toContain('架空の保存')
  expect(target.writesIn(folders.current).some(write => write.startsWith('save:backups/'))).toBe(true)
  await hub.close('book-1')
  await hub.close('main')
  expect(target.writesIn(folders.previous)).toEqual([])
  expect(await folderSnapshot(target.inner, folders.previous)).toEqual(before)
})

it('元の帳簿をバックアップに戻す間は、別ウインドウの⌘Sでも保存しない', async () => {
  const { main, hub, target, folders } = await setup()
  await openCurrent(main.wrapper)
  const listeners = vi.spyOn(window, 'addEventListener')
  const child = await hub.mountChild()
  const keys = listeners.mock.calls.filter(([name]) => name === 'keydown').map(([, fn]) => fn)
  listeners.mockRestore()
  await main.store.saveCurrentPoint()
  saveCashIncome(main.store, 100, '架空の売上')
  await settle(main.store)
  await click(clickableByName(main.wrapper.get('nav'), '繰越・確定'))
  const backup = main.wrapper.findAll('.backup-item').find(row => textOf(row).includes('自分で保存'))!
  const restore = 'この時点に戻す'
  await backup.get('button[aria-label$="の時点に戻す"]').trigger('click')

  const gate = deferred()
  target.hooks.beforeRead = async (_, path) => {
    if (!path.startsWith('backups/2026/') || !path.includes('-manual')) return
    target.hooks.beforeRead = null
    await gate.promise
  }
  target.clearWrites()
  try {
    await clickInDialog(openNoticeDialog()!, restore)
    expect(main.store.isRestoringBackup.value).toBe(true)

    const event = new KeyboardEvent('keydown', { key: 's', metaKey: true, cancelable: true })
    for (const listener of keys) if (typeof listener === 'function') listener.call(window, event)
    await flushPromises()
    expect(child.session.savePointNotice.value).toBeNull()
    expect(target.writesIn(folders.current).filter(write => write.includes('-manual'))).toEqual([])
  } finally {
    gate.release()
    target.hooks.beforeRead = null
    await settle(main.store)
  }
})

it('別の年の窓の右に開いている年度を並べた場合も、元の更新が届き、閉じれば開いている年度を選び直せる', async () => {
  const { main, hub, folders, target } = await setup()
  const choices = await menu(main.wrapper, false)
  await click(bookChoice(choices, OTHER_BOOK))
  await click(periodButton(choices, previous))
  await click(clickableByName(choices, '出納帳'))
  const child = await hub.mountChild()
  await openSplit(child.wrapper, '出納帳')
  saveCashIncome(main.store, 200, '架空の更新')
  await settle(main.store)
  expect(textOf(rightPane(child.wrapper))).toContain('架空の更新')
  await click(clickableByName(rightPane(child.wrapper), '閉じる'))
  expect(bookChoice(await menu(main.wrapper, false), CURRENT_BOOK).attributes('disabled')).toBeUndefined()
  expect(target.writesIn(folders.previous)).toEqual([])
})

it('移動先を作れなければ右のタブを残し、もう一度移せる', async () => {
  const { main, hub } = await setup()
  await openSplit(main.wrapper, '仕訳日記帳')
  vi.spyOn(hub.storage.windows!, 'openWindow').mockRejectedValueOnce(new Error('作成失敗'))
  await click(clickableByName(rightPane(main.wrapper), openButton))
  expect(screenTabNames(rightPane(main.wrapper))).toEqual(['仕訳日記帳'])
  await click(clickableByName(rightPane(main.wrapper), openButton))
  const child = await hub.mountChild()
  expect(screenTabNames(child.wrapper)).toEqual(['仕訳日記帳'])
  expect(panes(main.wrapper)).toHaveLength(0)
})

it('別ウインドウで倍率を変えると、元の設定と両方の表示に反映する', async () => {
  const { main, hub } = await setup()
  await openCurrent(main.wrapper)
  const child = await hub.mountChild()
  const old = child.store.zoomPercent.value
  await child.store.changeZoom('in')
  expect(main.store.zoomPercent.value).toBeGreaterThan(old)
  expect(child.store.zoomPercent.value).toBe(main.store.zoomPercent.value)
  expect(main.store.settings.value?.zoomPercent).toBe(child.store.zoomPercent.value)
})

it.each(['復元', '同期'])('移動先の%s失敗で右と予約が残り再試行できる', async stage => {
  const { main, hub } = await setup()
  await openSplit(main.wrapper, '仕訳日記帳')
  const pane = main.book.right.value!
  const move = () => click(clickableByName(rightPane(main.wrapper), openButton))
  await move()
  await expect(hub.mountChild(bridge => {
    if (stage === '復元') {
      const take = bridge.takeRequest
      bridge.takeRequest = async () => {
        const request = JSON.parse((await take())!)
        request.state.pages = ['unknown']
        return JSON.stringify(request)
      }
    } else bridge.post = async () => { throw new Error('同期失敗') }
  })).rejects.toThrow()
  await flushPromises()
  expect(main.book.right.value).toBe(pane)
  expect(main.book.failure.value).toBeTruthy()
  expect((await hub.storage.windows!.listPlaces()).map(item => item.kind)).toEqual(['split'])
  await move()
  expect((await hub.mountChild()).session.history.current.value).toBe('journal')
  expect(main.book.right.value).toBeNull()
})

it.each(['並べて表示', '別ウインドウ'])('%sの一覧取得後に選択中の帳簿に入り、矢印で移れる', async mode => {
  const { main } = await setup()
  const gate = deferred()
  const catalog = main.book.catalog
  vi.spyOn(main.book, 'catalog').mockImplementationOnce(async () => { await gate.promise; return catalog() })
  const isSplit = mode === '並べて表示'
  const list = await menu(main.wrapper, isSplit)
  gate.release()
  await flushPromises()
  expect(document.activeElement).toBe(bookChoice(list, CURRENT_BOOK).element)
  await bookChoice(list, CURRENT_BOOK).trigger('keydown', { key: 'ArrowDown' })
  expect(document.activeElement).toBe(bookChoice(list, OTHER_BOOK).element)
})

it.each(['閉じる', '別のボタン'])('年度取得中に%sへ移れば完了してもフォーカスを戻さない', async action => {
  const { main } = await setup()
  const gate = deferred()
  const catalog = main.book.catalog
  vi.spyOn(main.book, 'catalog').mockImplementationOnce(async () => { await gate.promise; return catalog() })
  await menu(main.wrapper, true)
  if (action === '閉じる') await click(splitButton(main.wrapper))
  const button = clickableByName(main.wrapper.get('header'), openButton).element as HTMLElement
  button.focus()
  gate.release()
  await flushPromises()
  expect(document.activeElement).toBe(button)
})

it.each([
  ['右', '未確定'], ['子', '未確定'], ['右', '確定解除'], ['子', '確定解除'],
])('%sの%sの出力確認では年度へ進まず、取消と出力ができる', async (place, status) => {
  const receiver = printReceiver()
  const { main, hub, folders } = await setup(receiver)
  const rent = accountByName(main.store.year.value!, '地代家賃').id
  payExpense(main.store, rent, 10000, '架空の家賃')
  registerAllocation(main.store, rent, null, 30)
  if (status === '確定解除') {
    expect((await main.store.closeYear()).ok).toBe(true)
    expect((await main.store.reopenYear()).ok).toBe(true)
  }
  await settle(main.store)
  if (place === '子') await openCurrent(main.wrapper)
  const app = place === '子' ? await hub.mountChild() : main
  if (place === '右') await openSplit(app.wrapper, '合計残高試算表')
  else await click(clickableByName(app.wrapper.get('nav'), '合計残高試算表'))
  const pane = app.book.right.value ?? app.book.left
  pane.session.navigate('years')
  await pane.session.openBook(folders.previous)
  expect(pane.store.folder.value).toBe(folders.current)
  expect(pane.session.history.current.value).toBe('trialBalance')
  const page = place === '右' ? rightPane(app.wrapper) : app.wrapper
  await click(clickableByName(page.get('main'), '印刷・PDF'))
  for (const name of ['やめる', 'このまま出力']) {
    await savePdf(app.wrapper)
    const dialog = openNoticeDialog()!
    expect([...dialog.querySelectorAll('button')].map(item => item.textContent?.trim())).toEqual(['やめる', 'このまま出力'])
    await clickInDialog(dialog, name)
  }
  expect(receiver.pdfCalls).toHaveLength(1)
})

function slipInput(store: LedgerStore, date: string, text: string) {
  const year = store.year.value!
  return voucherInput(date, [line(side(accountByName(year, '消耗品費').id, '100'), side(accountByName(year, '現金').id, '100'), text)])
}

it.each(['通常', '移動'])('%sの予約中に届いたFinder要求を起動後に処理する', async mode => {
  const { main, hub, folders, requests } = await setup()
  if (mode === '通常') await openCurrent(main.wrapper)
  else {
    await openSplit(main.wrapper, '仕訳日記帳')
    await click(clickableByName(rightPane(main.wrapper), openButton))
  }
  const send = vi.spyOn(hub.storage.windows!, 'post')
  requests.request(folders.previous)
  await flushPromises()
  expect(main.store.folder.value).toBe(folders.current)
  const early = send.mock.calls.filter(([text]) => JSON.parse(text).message.type === 'exports')
  await hub.mountChild()
  await settle(main.store)
  expect(early).toHaveLength(0)
  expect(main.store.folder.value).toBe(folders.previous)
  expect(hub.children.size).toBe(0)
})

it.each(['前', '次', '新規', '再試行'])('別の年の右で振替伝票を移動直前に切り替える %s', async action => {
  const { main, hub, target, folders } = await setup()
  const folder = folders.beforePrevious!
  const work = await setupWorkStore(target.inner)
  await openWith(work, folder)
  for (const text of ['架空A', '架空B']) work.saveTransferVoucher({ voucherId: null, input: slipInput(work, '5/3', text) })
  await settle(work)
  await work.backUpOpenLedger()
  const before = await folderSnapshot(target.inner, folder)
  await openSplit(main.wrapper, '振替伝票', earlier)
  const pane = rightPane(main.wrapper)
  const press = async (name: string) => click(clickableByName(pane, name))
  await press('前の伝票')
  await press('前の伝票')
  if (action === '次') await press('次の伝票')
  if (action === '新規') {
    await press('期間：全期間')
    await press('5月')
  }
  const expected = action === '次' ? '架空B' : '架空A'
  if (action !== '新規') expect(textOf(pane)).toContain(expected)
  if (action === '再試行') {
    await press(openButton)
    target.hooks.beforeRead = async () => { throw new Error('読込失敗') }
    await expect(hub.mountChild()).rejects.toThrow()
    target.hooks.beforeRead = null
    await flushPromises()
    expect(textOf(pane)).toContain(expected)
  }
  await press(openButton)
  const child = await hub.mountChild()
  expect(screenTabNames(child.wrapper)).toEqual(['振替伝票'])
  expect(periodText(child.wrapper)).toBe(action === '新規' ? '期間：5月' : '期間：全期間')
  expect(slipCount(child.wrapper)).toContain(action === '新規' ? '新規/2' : action === '次' ? '2/2' : '1/2')
  if (action !== '新規') expect(filledLines(child.wrapper)[0][6]).toBe(expected)
  expect(await folderSnapshot(target.inner, folder)).toEqual(before)
})

for (const mode of ['通常', '移動']) {
  it.each(['読込失敗', '破棄', '登録後'])('%sのFinder要求を処理する（' + mode + '）', async stage => {
    const { main, hub, requests, folders } = await setup()
    if (mode === '通常') await openCurrent(main.wrapper)
    else {
      await openSplit(main.wrapper, '出納帳')
      await click(clickableByName(rightPane(main.wrapper), openButton))
    }
    if (stage === '登録後') await hub.mountChild()
    requests.request(folders.beforePrevious!)
    requests.request(folders.previous)
    await flushPromises()
    if (stage === '読込失敗') {
      const target = main.store.folder.value
      await expect(hub.mountChild(bridge => {
        const take = bridge.takeRequest
        bridge.takeRequest = async () => {
          const request = JSON.parse((await take())!)
          request.book.folder = target + '/存在しない帳簿'
          return JSON.stringify(request)
        }
      })).rejects.toThrow()
    } else if (stage === '破棄') hub.destroy('book-1')
    await settle(main.store)
    expect(main.store.folder.value).toBe(folders.previous)
    expect(await hub.storage.windows!.listPlaces()).toHaveLength(0)
  })
}

it('生成に失敗した子だけを解放し、元の右側から再試行できる', async () => {
  const { main, hub } = await setup()
  await openSplit(main.wrapper, '仕訳日記帳')
  const right = main.book.right.value
  const gate = deferred()
  hub.buildNext(gate.promise.then(() => { throw new Error('生成失敗') }))
  const move = () => click(clickableByName(rightPane(main.wrapper), openButton))
  await move()
  const list = hub.storage.windows!.listPlaces
  expect((await list()).map(place => place.kind)).toEqual(['split', 'window'])
  gate.release()
  await flushPromises()
  expect(main.book.failure.value).toContain('生成失敗')
  expect(main.book.right.value).toBe(right)
  expect((await list()).map(place => place.kind)).toEqual(['split'])
  await move()
  const child = await hub.mountChild()
  expect(screenTabNames(child.wrapper)).toEqual(['仕訳日記帳'])
  expect(main.book.right.value).toBeNull()
})
