import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTauriStorage } from '../../src/storage/tauriStorage'

// Tauri 用の実装が、年度のフォルダの場所を付けて Rust のコマンド（src-tauri/src/lib.rs）を呼ぶことと、
// OS からの「帳簿を開く」要求のイベントを受けることを確かめる。
// Tauri の API は差し替える。Rust 側（窓を出す・読み書きの範囲を確かめる）は src-tauri/tests で確かめ、実際の窓と Finder の動きは、ここでは確かめない。
type TauriEvent = { event: string; id: number; payload: unknown }

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(async (_command: string, _args?: Record<string, unknown>): Promise<unknown> => undefined),
  listeners: [] as { event: string; listener: (event: TauriEvent) => void }[],
}))

vi.mock('@tauri-apps/api/core', () => ({ invoke: tauri.invoke }))
vi.mock('@tauri-apps/api/event', () => ({
  // 実際の listen と同じく、購読した名前のイベントだけを受ける
  listen: async (event: string, listener: (event: TauriEvent) => void) => {
    const entry = { event, listener }
    tauri.listeners.push(entry)
    return () => {
      const index = tauri.listeners.indexOf(entry)
      if (index !== -1) tauri.listeners.splice(index, 1)
    }
  },
}))
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ label: 'main', onCloseRequested: async () => () => {} }),
}))

beforeEach(() => {
  tauri.invoke.mockReset()
  tauri.invoke.mockImplementation(async () => undefined)
  tauri.listeners.length = 0
})

const FOLDER = '/架空/2026_架空の事業所.keiricho'
// Rust が送る、帳簿を開く要求のイベント（src-tauri/src/lib.rs）。中身は持たず、要求は take_opened_year_folders で取り出す
const YEAR_FOLDER_OPENED_EVENT = 'year-folder-opened'

// 待っている処理（Promise のつながり）を流す
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

// コマンドの返事を決める。決めていないコマンドは undefined を返す
function answer(answers: Record<string, unknown>): void {
  tauri.invoke.mockImplementation(async (command: string) => answers[command])
}

function sendYearFolderOpened(): void {
  for (const entry of tauri.listeners.filter((item) => item.event === YEAR_FOLDER_OPENED_EVENT)) {
    entry.listener({ event: YEAR_FOLDER_OPENED_EVENT, id: 1, payload: null })
  }
}

describe('Tauri 用の実装の、年度のフォルダの読み書き', () => {
  it('中のフォルダの一覧は、年度のフォルダの場所と、中のフォルダの相対パスを渡す', async () => {
    answer({ list_dir: [['2026', true], ['2026-r1', true]] })
    const storage = createTauriStorage()

    expect(await storage.listDir(FOLDER, 'backups')).toEqual([
      { name: '2026', isDirectory: true },
      { name: '2026-r1', isDirectory: true },
    ])

    expect(tauri.invoke.mock.calls).toEqual([['list_dir', { folder: FOLDER, path: 'backups' }]])
  })

  it('読む・一覧・保存・削除は、年度のフォルダの場所と、その中の相対パスを渡す', async () => {
    answer({ read_text: '中身', list_dir: [['office.json', false]] })
    const storage = createTauriStorage()

    expect(await storage.readText(FOLDER, 'office.json')).toBe('中身')
    expect(await storage.listDir(FOLDER)).toEqual([{ name: 'office.json', isDirectory: false }])
    await storage.saveText(FOLDER, '2026.json', '新しい中身', 'd_aaaaaaaaaaaa')
    await storage.removeFile(FOLDER, '2026.json')
    await storage.removeYearFolder(FOLDER)

    expect(tauri.invoke.mock.calls).toEqual([
      ['read_text', { folder: FOLDER, path: 'office.json' }],
      ['list_dir', { folder: FOLDER }],
      ['save_text', { folder: FOLDER, path: '2026.json', text: '新しい中身', deviceId: 'd_aaaaaaaaaaaa' }],
      ['remove_file', { folder: FOLDER, path: '2026.json' }],
      ['remove_year_folder', { folder: FOLDER }],
    ])
  })

  it('年度のフォルダがあるかを確かめる', async () => {
    answer({ year_folder_exists: false })
    const storage = createTauriStorage()

    expect(await storage.isYearFolderAvailable(FOLDER)).toBe(false)

    expect(tauri.invoke.mock.calls).toEqual([
      ['year_folder_exists', { folder: FOLDER }],
    ])
  })

  it('帳簿の場所の確認で読む許可が無ければ、理由をそのまま返す', async () => {
    const failure = `場所を確かめられません（${FOLDER}）: Permission denied (os error 13)`
    tauri.invoke.mockRejectedValueOnce(failure)
    const storage = createTauriStorage()

    await expect(storage.isYearFolderAvailable(FOLDER)).rejects.toBe(failure)
    expect(tauri.invoke.mock.calls).toEqual([['year_folder_exists', { folder: FOLDER }]])
  })

  it('Rust のコマンドが断ったら、失敗として返す', async () => {
    tauri.invoke.mockRejectedValue('帳簿の中を指していません: ../x.json')
    const storage = createTauriStorage()

    await expect(storage.readText(FOLDER, '../x.json')).rejects.toBeDefined()
    await expect(storage.saveText(FOLDER, '../x.json', '1', 'd_aaaaaaaaaaaa')).rejects.toBeDefined()
  })
})

describe('Tauri 用の実装の、保存の窓と開く窓', () => {
  it('保存の窓には名前の初めの値を渡し、Rust が作った年度のフォルダの場所を返す', async () => {
    answer({ create_year_folder: FOLDER })
    const storage = createTauriStorage()

    expect(await storage.createYearFolder('2026_架空の事業所')).toBe(FOLDER)

    expect(tauri.invoke.mock.calls).toEqual([['create_year_folder', { defaultName: '2026_架空の事業所' }]])
  })

  it('保存の窓で選ばなかったときは null を返す', async () => {
    answer({ create_year_folder: null })
    const storage = createTauriStorage()

    expect(await storage.createYearFolder('2026_架空の事業所')).toBeNull()
  })

  it('同じ名前の年度のフォルダがあって Rust が作らなかったときは、失敗として返す', async () => {
    tauri.invoke.mockRejectedValue('同じ名前の帳簿（架空.keiricho）が既にあるので、作りませんでした')
    const storage = createTauriStorage()

    await expect(storage.createYearFolder('2026_架空の事業所')).rejects.toBeDefined()
  })

  it('開く窓で選んだ年度のフォルダの場所を返す。選ばなかったときは null', async () => {
    const storage = createTauriStorage()

    answer({ pick_year_folder: FOLDER })
    expect(await storage.pickYearFolder()).toBe(FOLDER)
    answer({ pick_year_folder: null })
    expect(await storage.pickYearFolder()).toBeNull()

    expect(tauri.invoke.mock.calls.map(([command]) => command)).toEqual(['pick_year_folder', 'pick_year_folder'])
  })
})

describe('Tauri 用の実装の、OS からの帳簿を開く要求', () => {
  it('たまっている要求を、Rust から取り出して返す', async () => {
    answer({ take_opened_year_folders: [FOLDER] })
    const storage = createTauriStorage()

    expect(await storage.takeOpenRequests()).toEqual([FOLDER])

    expect(tauri.invoke.mock.calls.map(([command]) => command)).toEqual(['take_opened_year_folders'])
  })

  it('要求のイベントを受けると、handler を呼ぶ。受けるのをやめたあとは呼ばない', async () => {
    const storage = createTauriStorage()
    const handler = vi.fn()
    const stop = storage.onOpenRequested(handler)
    await flush()

    sendYearFolderOpened()
    await flush()
    expect(handler).toHaveBeenCalledTimes(1)

    stop()
    await flush()
    sendYearFolderOpened()
    await flush()
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('終了の要求のイベントでは、handler を呼ばない', async () => {
    const storage = createTauriStorage()
    const handler = vi.fn()
    storage.onOpenRequested(handler)
    await flush()

    for (const entry of tauri.listeners.filter((item) => item.event === 'terminate-requested')) {
      entry.listener({ event: 'terminate-requested', id: 1, payload: 1 })
    }
    await flush()

    expect(handler).not.toHaveBeenCalled()
  })
})
