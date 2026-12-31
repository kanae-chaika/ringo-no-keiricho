// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppUpdateError } from '../../src/storage/types'
import type { AppUpdater, LedgerStorage } from '../../src/storage/types'
import { dialogButtonNames, dialogTitle as titleOf } from './deleteConfirm'
import { clickableByName, click, hasClickable, mountApp, storageWithLedgers } from './mountApp'
import { clickInDialog as clickIn } from './procedures'
import { TEST_YEAR, yearFolderOf } from './support'

enableAutoUnmount(afterEach)
afterEach(() => { vi.restoreAllMocks() })

const NOW = () => new Date('2026-06-30T09:30:00+09:00')
const OFFICE = '架空の事業所'
const FOLDER = yearFolderOf(OFFICE, TEST_YEAR)
const BUTTON = '新しいバージョンがあります'
const TEXT = '架空の摘要'

// 更新の口と保存を、呼んだ順に calls に残す
async function mountWithUpdater(overrides: Partial<AppUpdater> = {}) {
  const inner = await storageWithLedgers([{ name: OFFICE, filing: 'blue', year: TEST_YEAR }])
  const calls: string[] = []
  const state = { canSave: true, requestCheck: () => {} }
  const updater: AppUpdater = {
    check: async () => ({ currentVersion: '0.1.0', newVersion: '0.2.0' }),
    download: async () => { calls.push('download') },
    cancelDownload: async () => { calls.push('cancel') },
    install: async () => { calls.push('install') },
    restart: async () => { calls.push('restart') },
    onCheckRequested: (handler) => { state.requestCheck = handler; return () => {} },
    ...overrides,
  }
  const storage: LedgerStorage = {
    ...inner,
    updater,
    async saveText(folder, path, text, deviceId) {
      if (!state.canSave) throw new Error('書けません (os error 28)')
      if (path === 'office.json' && text.includes(TEXT)) calls.push('save')
      if (path.startsWith('backups/')) calls.push('backup')
      await inner.saveText(folder, path, text, deviceId)
    },
  }
  const mounted = await mountApp(storage, NOW)
  return { ...mounted, calls, state }
}

function requireDialog(): HTMLElement {
  const dialog = document.querySelector('dialog')
  if (dialog === null) throw new Error('窓が出ていない')
  return dialog
}
const dialogTitle = () => titleOf(requireDialog())
const clickInDialog = (name: string) => clickIn(requireDialog(), name)

type Mounted = Awaited<ReturnType<typeof mountWithUpdater>>

async function openBook({ session, calls }: Mounted) {
  await session.openBook(FOLDER)
  await flushPromises()
  calls.length = 0
}

function addDescription({ store }: Mounted) {
  store.applyChange('office', (file) => ({ ...file, descriptions: [...file.descriptions, { id: 't_aaaaaaaaaaa1', text: TEXT, kana: 'TEKIYOU' }] }))
}

describe('アプリの更新', () => {
  it('「更新」を押すまで何もせず、押したら、落とす → 保存 → バックアップ → 入れ替え → 開き直す の順に進む', async () => {
    const mounted = await mountWithUpdater()
    await openBook(mounted)
    addDescription(mounted)

    await click(clickableByName(mounted.wrapper, BUTTON))
    expect(dialogTitle()).toBe('新しいバージョン（0.2.0）に更新しますか？')
    expect(mounted.calls).not.toContain('download')

    await clickInDialog('更新')
    await vi.waitFor(() => expect(mounted.calls).toContain('restart'))
    const order = ['save', 'backup', 'install', 'restart'].map((name) => mounted.calls.indexOf(name))
    expect(order).not.toContain(-1)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(mounted.calls.indexOf('download')).toBeLessThan(mounted.calls.indexOf('install'))
  })

  it('保存できない変更が残るときは、入れ替えない。更新のボタンも出さない', async () => {
    const mounted = await mountWithUpdater()
    await openBook(mounted)
    await click(clickableByName(mounted.wrapper, BUTTON))
    mounted.state.canSave = false
    addDescription(mounted)

    await clickInDialog('更新')
    await vi.waitFor(() => expect(dialogTitle()).toBe('更新できませんでした'))
    expect(document.body.textContent).toContain('保存できていない変更があるので、更新しませんでした。')
    expect(mounted.calls).not.toContain('install')
    expect(hasClickable(mounted.wrapper, BUTTON)).toBe(false)
  })

  it('入れ替えに失敗したら、開き直さず、帳簿をそのまま使える', async () => {
    const mounted = await mountWithUpdater({ install: async () => { throw new AppUpdateError('notInstalled', 'read only') } })
    await openBook(mounted)
    await click(clickableByName(mounted.wrapper, BUTTON))

    await clickInDialog('更新')
    await vi.waitFor(() => expect(dialogTitle()).toBe('更新できませんでした'))
    expect(document.body.textContent).toContain('アプリを「アプリケーション」フォルダに移して')
    expect(mounted.calls).not.toContain('restart')
    expect(mounted.store.canEditLedger.value).toBe(true)
  })

  it('前のアプリを元の場所に戻せなかったら、アプリの場所を出し、やり直しは出さない', async () => {
    const mounted = await mountWithUpdater({ install: async () => { throw new AppUpdateError('notRestored', '/架空/前のアプリ.app') } })
    await click(clickableByName(mounted.wrapper, BUTTON))

    await clickInDialog('更新')
    await vi.waitFor(() => expect(dialogTitle()).toBe('更新できませんでした'))
    expect(requireDialog().textContent).toContain('/架空/前のアプリ.app')
    expect(requireDialog().textContent).not.toContain('今のバージョンのまま使えます')
    expect(dialogButtonNames(requireDialog())).toEqual(['閉じる'])
  })

  it('落としている間はフォーカスを窓に置く。途中でやめたら、ダウンロードを止め、落とし終えても入れ替えない', async () => {
    let finish = () => {}
    const mounted = await mountWithUpdater({ download: () => new Promise<void>((resolve) => { finish = resolve }) })
    await click(clickableByName(mounted.wrapper, BUTTON))
    await clickInDialog('更新')
    expect(document.activeElement).toBe(requireDialog())
    await clickInDialog('やめる')
    finish()
    await flushPromises()

    expect(document.querySelector('dialog')).toBeNull()
    expect(mounted.calls).toEqual(['cancel'])
  })

  it('起動したときの確認に失敗しても、何も出さない。メニューから確かめたときは、理由を出す', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const mounted = await mountWithUpdater({ check: async () => { throw new AppUpdateError('network', 'offline') } })
    expect(document.querySelector('dialog')).toBeNull()
    expect(hasClickable(mounted.wrapper, BUTTON)).toBe(false)

    mounted.state.requestCheck()
    await flushPromises()
    expect(dialogTitle()).toBe('新しいバージョンを確かめられませんでした')
  })

  it('最新のときにメニューから確かめると、今のバージョンを出す', async () => {
    const mounted = await mountWithUpdater({ check: async () => ({ currentVersion: '0.1.0', newVersion: null }) })
    mounted.state.requestCheck()
    await flushPromises()

    expect(dialogTitle()).toBe('最新のバージョンです')
    expect(document.querySelector('dialog')?.textContent).toContain('0.1.0')
  })
})
