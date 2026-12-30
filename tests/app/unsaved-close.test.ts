// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LedgerStorage } from '../../src/storage/types'
import type { LedgerStore } from '../../src/stores/ledger'
import { dialogButtonNames, dialogTitle } from './deleteConfirm'
import { click, clickableByName, compact, mountApp, storageWithLedgers } from './mountApp'
import { clickInDialog, openNoticeDialog } from './procedures'
import { TEST_YEAR, yearFolderOf } from './support'

enableAutoUnmount(afterEach)

// 保存に失敗した変更が残っているときの、ウインドウの閉じ方（Issue 旧#41）。command + Q も、ウインドウを閉じる要求になる（src-tauri/src/quit_menu.rs）。
const NOW = () => new Date('2026-06-30T09:30:00+09:00')
const OFFICE = '架空の事業所'
const FOLDER = yearFolderOf(OFFICE, TEST_YEAR)
const TEXT = '架空の摘要'

afterEach(() => {
  vi.restoreAllMocks()
})

// 帳簿を開き、閉じる要求を送れるようにする
async function mountOpened() {
  const inner = await storageWithLedgers([{ name: OFFICE, filing: 'blue', year: TEST_YEAR }])
  const handlers = new Set<() => Promise<boolean>>()
  const storage: LedgerStorage = {
    ...inner,
    onCloseRequested(handler) {
      handlers.add(handler)
      return () => {
        handlers.delete(handler)
      }
    },
  }
  const mounted = await mountApp(storage, NOW)
  await mounted.session.openBook(FOLDER)
  await flushPromises()

  // 閉じる要求を送る。canClose は、答えが出るまで undefined
  async function requestClose() {
    if (handlers.size !== 1) throw new Error(`閉じる要求を受ける handler が${handlers.size}個ある（1個のはず）`)
    const state: { canClose: boolean | undefined } = { canClose: undefined }
    for (const handler of handlers) {
      void handler().then((canClose) => {
        state.canClose = canClose
      })
    }
    await flushPromises()
    return state
  }
  const hasSaved = async (): Promise<boolean> => (await storage.readText(FOLDER, 'office.json')).includes(TEXT)
  return { ...mounted, storage, requestClose, hasSaved }
}

// 摘要を1つ足す（office.json だけが変わる）
async function addDescription(store: LedgerStore): Promise<void> {
  store.applyChange('office', (file) => ({ ...file, descriptions: [...file.descriptions, { id: 't_aaaaaaaaaaa1', text: TEXT, kana: 'TEKIYOU' }] }))
  await store.flushSaves()
}

function requireDialog(): HTMLElement {
  const dialog = openNoticeDialog()
  if (dialog === null) throw new Error('確認の窓が出ていない')
  return dialog
}

// 保存できないままの変更を残して、閉じる要求を送ったところ
async function mountWithQuestion() {
  const mounted = await mountOpened()
  const saveText = vi.spyOn(mounted.storage, 'saveText').mockRejectedValue(new Error('書き込めない'))
  await addDescription(mounted.store)
  const request = await mounted.requestClose()
  return { ...mounted, saveText, request }
}

describe('保存に失敗した変更が残っているときに、ウインドウを閉じる', () => {
  it('閉じる前に保存し直し、保存できれば、窓を出さずに閉じる', async () => {
    const { store, storage, requestClose, hasSaved } = await mountOpened()
    vi.spyOn(storage, 'saveText').mockRejectedValueOnce(new Error('書き込めない'))
    await addDescription(store)
    expect(await hasSaved()).toBe(false)

    const request = await requestClose()

    expect(request.canClose).toBe(true)
    expect(openNoticeDialog()).toBeNull()
    expect(await hasSaved()).toBe(true)
  })

  it('保存できなければ、閉じずに確認の窓を出し、ファイルと理由を見せ、フォーカスを「やめる」に置く', async () => {
    const { store, request } = await mountWithQuestion()

    expect(request.canClose).toBeUndefined()
    const dialog = requireDialog()
    expect(dialogTitle(dialog)).toBe('保存できていない変更が1件あります')
    expect(dialogButtonNames(dialog)).toEqual(['やめる', '保存せずに閉じる'])
    const text = compact(dialog.textContent ?? '')
    expect(text).toContain('保存せずに閉じると、この変更は消えます。')
    expect(text).toContain(compact(`追加摘要${TEXT}`))
    expect(text).toContain(compact(store.saveError.value?.path ?? '（失敗が無い）'))
    expect(text).toContain('書き込めない')
    expect(compact(document.activeElement?.textContent ?? '')).toBe('やめる')
  })

  it('「やめる」を押すと、閉じずに変更を残し、保存できるようになってから閉じると保存される', async () => {
    const { store, saveText, request, requestClose, hasSaved } = await mountWithQuestion()

    await clickInDialog(requireDialog(), 'やめる')

    expect(request.canClose).toBe(false)
    expect(openNoticeDialog()).toBeNull()
    expect(store.office.value?.descriptions.some((item) => item.text === TEXT)).toBe(true)

    saveText.mockRestore()
    expect((await requestClose()).canClose).toBe(true)
    expect(await hasSaved()).toBe(true)
  })

  it('esc で窓を閉じると、「やめる」と同じ', async () => {
    const { request } = await mountWithQuestion()
    const dialog = requireDialog()
    if (!(dialog instanceof HTMLDialogElement)) throw new Error('窓が <dialog> でない')

    // esc を押すと、ブラウザが窓を閉じる
    dialog.close()
    await flushPromises()

    expect(request.canClose).toBe(false)
    expect(openNoticeDialog()).toBeNull()
  })

  it('「保存せずに閉じる」を押すと閉じる', async () => {
    const { request, hasSaved } = await mountWithQuestion()

    await clickInDialog(requireDialog(), '保存せずに閉じる')

    expect(request.canClose).toBe(true)
    expect(await hasSaved()).toBe(false)
  })

  it('窓を出している間にもう一度閉じようとしても、閉じず、窓は1つのまま', async () => {
    const { request, requestClose } = await mountWithQuestion()

    expect((await requestClose()).canClose).toBe(false)

    expect(request.canClose).toBeUndefined()
    requireDialog()
    await clickInDialog(requireDialog(), '保存せずに閉じる')
    expect(request.canClose).toBe(true)
  })

  it('保存できない変更を取り消して、消えるものが無くなっていれば、窓を出さずに閉じる', async () => {
    const { store, storage, requestClose } = await mountOpened()
    vi.spyOn(storage, 'saveText').mockRejectedValue(new Error('書き込めない'))
    await addDescription(store)
    store.undo()

    expect((await requestClose()).canClose).toBe(true)
    expect(openNoticeDialog()).toBeNull()
  })

  it('前に保存できた変更は並べず、保存できなかった変更だけを並べる', async () => {
    const { store, storage, requestClose } = await mountOpened()
    await addDescription(store)
    vi.spyOn(storage, 'saveText').mockRejectedValue(new Error('書き込めない'))
    store.applyChange('office', (file) => ({ ...file, descriptions: [...file.descriptions, { id: 't_aaaaaaaaaaa2', text: '別の言葉', kana: '' }] }))

    await requestClose()

    const items = [...requireDialog().querySelectorAll('li')].map((item) => compact(item.textContent ?? ''))
    expect(items).toEqual(['追加摘要別の言葉'])
  })

  // 保存を待っている間に、画面に値を入れたところ。確定は、画面が持つ値を帳簿へ入れる
  async function closeWhileTyping(finish: 'resolve' | 'reject') {
    const mounted = await mountOpened()
    const { store, storage, requestClose } = mounted
    let typed: string | null = null
    store.onCloseRequested(() => {
      if (typed === null) return
      const text = typed
      typed = null
      store.applyChange('office', (file) => ({ ...file, descriptions: [...file.descriptions, { id: 't_aaaaaaaaaaa3', text, kana: '' }] }))
    })
    const original = storage.saveText.bind(storage)
    let release = (): void => {}
    const waiting = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.spyOn(storage, 'saveText').mockImplementation(async (...args) => {
      await waiting
      if (finish === 'reject') throw new Error('書き込めない')
      await original(...args)
    })
    store.applyChange('office', (file) => ({ ...file, descriptions: [...file.descriptions, { id: 't_aaaaaaaaaaa1', text: TEXT, kana: '' }] }))
    const request = await requestClose()
    typed = '待つ間の言葉'
    release()
    await flushPromises()
    return { ...mounted, request }
  }

  it('保存を待つ間に入れた値も、保存できなければ一覧に出す', async () => {
    await closeWhileTyping('reject')

    const items = [...requireDialog().querySelectorAll('li')].map((item) => compact(item.textContent ?? ''))
    expect(items).toEqual([compact(`追加摘要${TEXT}`), '追加摘要待つ間の言葉'])
  })

  it('保存を待つ間に入れた値も、保存してから閉じる', async () => {
    const { request, storage } = await closeWhileTyping('resolve')

    expect(request.canClose).toBe(true)
    expect(await storage.readText(FOLDER, 'office.json')).toContain('待つ間の言葉')
  })

  it('はじめの画面へ戻っていても、確認の窓を出す', async () => {
    const { wrapper, store, storage, requestClose } = await mountOpened()
    vi.spyOn(storage, 'saveText').mockRejectedValue(new Error('書き込めない'))
    await addDescription(store)
    await click(clickableByName(wrapper, 'はじめの画面'))
    expect(wrapper.find('header').exists()).toBe(false)

    const request = await requestClose()

    expect(request.canClose).toBeUndefined()
    expect(dialogTitle(requireDialog())).toBe('保存できていない変更が1件あります')
  })
})
