import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTauriStorage } from '../../src/storage/tauriStorage'

// Tauri 用の実装の、メニューバーの「ファイル」の「履歴をクリア」を受ける口を確かめる（Issue 旧#72 の7）。
// Tauri の API は差し替える。イベントは、受ける口（listen）のうち名前が一致したものにだけ送る。
// Rust 側（メニューの項目からイベントを送る）は src-tauri/tests/recent_books_menu.rs で、実際のメニューでの動きは実機で確かめる。
type MenuEvent = { event: string; id: number; payload: unknown }

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(async (_command: string, _args?: Record<string, unknown>): Promise<unknown> => undefined),
  listeners: [] as { event: string; listener: (event: MenuEvent) => void }[],
}))

vi.mock('@tauri-apps/api/core', () => ({ invoke: tauri.invoke }))
vi.mock('@tauri-apps/api/event', () => ({
  // 実際の listen と同じく、購読した名前のイベントだけを受ける
  listen: async (event: string, listener: (event: MenuEvent) => void) => {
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
vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({ setZoom: async () => undefined }),
}))

// Rust が送る、メニューの「履歴をクリア」を選んだイベント（src-tauri/src/recent_books_menu.rs と同じ名前）
const CLEAR_RECENT_BOOKS_REQUESTED_EVENT = 'clear-recent-books-requested'
// メニューバーの「表示」の項目のイベント（別の要求）
const ZOOM_REQUESTED_EVENT = 'zoom-requested'

function send(eventName: string, payload: unknown): void {
  for (const entry of tauri.listeners.filter((item) => item.event === eventName)) {
    entry.listener({ event: eventName, id: 1, payload })
  }
}

function clearReceivers(): number {
  return tauri.listeners.filter((entry) => entry.event === CLEAR_RECENT_BOOKS_REQUESTED_EVENT).length
}

// 待っている処理（Promise のつながり）を流す
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  tauri.invoke.mockClear()
  tauri.listeners.length = 0
})

describe('Tauri 用の実装の、「履歴をクリア」', () => {
  it('メニューの「履歴をクリア」のイベントを受けると、handler を1回呼ぶ', async () => {
    const storage = createTauriStorage()
    const handler = vi.fn()
    storage.onClearRecentBooksRequested(handler)
    await flush()

    send(CLEAR_RECENT_BOOKS_REQUESTED_EVENT, null)

    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('ほかのメニューの項目のイベントでは、handler を呼ばない', async () => {
    const storage = createTauriStorage()
    const handler = vi.fn()
    storage.onClearRecentBooksRequested(handler)
    await flush()

    send(ZOOM_REQUESTED_EVENT, 'reset')

    expect(handler).not.toHaveBeenCalled()
  })

  it('戻り値を呼ぶと、受けるのをやめる（受け始める前に呼んでも）', async () => {
    const storage = createTauriStorage()
    const handler = vi.fn()

    const stop = storage.onClearRecentBooksRequested(handler)
    stop()
    await flush()

    send(CLEAR_RECENT_BOOKS_REQUESTED_EVENT, null)
    expect(clearReceivers()).toBe(0)
    expect(handler).not.toHaveBeenCalled()
  })
})
