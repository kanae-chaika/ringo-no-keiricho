import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ZoomAction } from '@core/input'
import { createTauriStorage } from '../../src/storage/tauriStorage'

// Tauri 用の実装の、表示の大きさ（webview の倍率を変える・メニューバーの「表示」の項目を受ける）を確かめる。
// Tauri の API は差し替える。イベントは、受ける口（listen）のうち名前が一致したものにだけ送る。
// Rust 側（メニューの項目からイベントを送る）は src-tauri/tests/zoom_menu.rs で、実際のウインドウでの動きは実機で確かめる。
type ZoomEvent = { event: string; id: number; payload: unknown }

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(async (_command: string, _args?: Record<string, unknown>): Promise<unknown> => undefined),
  setZoom: vi.fn(async (_factor: number): Promise<void> => undefined),
  listeners: [] as { event: string; listener: (event: ZoomEvent) => void }[],
}))

vi.mock('@tauri-apps/api/core', () => ({ invoke: tauri.invoke }))
vi.mock('@tauri-apps/api/event', () => ({
  // 実際の listen と同じく、購読した名前のイベントだけを受ける
  listen: async (event: string, listener: (event: ZoomEvent) => void) => {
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
  getCurrentWebview: () => ({ setZoom: tauri.setZoom }),
}))

// Rust が送る、メニューの「表示」の項目を選んだイベント（src-tauri/src/zoom_menu.rs と同じ名前）
const ZOOM_REQUESTED_EVENT = 'zoom-requested'

function sendZoomRequest(payload: unknown): void {
  for (const entry of tauri.listeners.filter((item) => item.event === ZOOM_REQUESTED_EVENT)) {
    entry.listener({ event: ZOOM_REQUESTED_EVENT, id: 1, payload })
  }
}

function zoomReceivers(): number {
  return tauri.listeners.filter((entry) => entry.event === ZOOM_REQUESTED_EVENT).length
}

// 待っている処理（Promise のつながり）を流す
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  tauri.invoke.mockClear()
  tauri.setZoom.mockClear()
  tauri.listeners.length = 0
})

describe('Tauri 用の実装の、表示の大きさ', () => {
  it('setZoom は、今の webview の setZoom に倍率をそのまま渡す', async () => {
    const storage = createTauriStorage()

    await storage.setZoom(14 / 13)

    expect(tauri.setZoom).toHaveBeenCalledWith(14 / 13)
  })

  it('webview の setZoom が失敗したら、setZoom も失敗する', async () => {
    tauri.setZoom.mockRejectedValueOnce(new Error('許可が無い'))
    const storage = createTauriStorage()

    await expect(storage.setZoom(1)).rejects.toThrow('許可が無い')
  })

  it.each<ZoomAction>(['in', 'out', 'reset'])('メニューの「%s」のイベントを、そのまま handler に渡す', async (action) => {
    const storage = createTauriStorage()
    const handler = vi.fn()
    storage.onZoomRequested(handler)
    await flush()

    sendZoomRequest(action)

    expect(handler).toHaveBeenCalledWith(action)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['知らない文字', 'bigger'],
    ['数', 1],
    ['null', null],
  ])('payload が%sのイベントは、handler に渡さない', async (_label, payload) => {
    const storage = createTauriStorage()
    const handler = vi.fn()
    storage.onZoomRequested(handler)
    await flush()

    sendZoomRequest(payload)

    expect(handler).not.toHaveBeenCalled()
  })

  it('戻り値を呼ぶと、受けるのをやめる（受け始める前に呼んでも）', async () => {
    const storage = createTauriStorage()
    const handler = vi.fn()

    const stop = storage.onZoomRequested(handler)
    stop()
    await flush()

    sendZoomRequest('in')
    expect(zoomReceivers()).toBe(0)
    expect(handler).not.toHaveBeenCalled()
  })
})
