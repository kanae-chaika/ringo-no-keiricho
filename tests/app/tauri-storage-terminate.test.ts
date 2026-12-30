import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTauriStorage } from '../../src/storage/tauriStorage'

// Tauri 用の実装が、終了の要求のイベントを受けてから Rust へ返事（reply_terminate）を送るまでを確かめる。
// Tauri の API は差し替える。イベントは、受ける口（listen）のうち名前が一致したものにだけ送り、返事は invoke の呼び出しで見る。
// Rust 側（イベントを送る・返事を受ける）と、実際のウインドウでの動きは、ここでは確かめない。
type TerminateEvent = { event: string; id: number; payload: number }

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(async (_command: string, _args?: Record<string, unknown>): Promise<unknown> => undefined),
  listeners: [] as { event: string; listener: (event: TerminateEvent) => void }[],
}))

vi.mock('@tauri-apps/api/core', () => ({ invoke: tauri.invoke }))
vi.mock('@tauri-apps/api/event', () => ({
  // 実際の listen と同じく、購読した名前のイベントだけを受ける
  listen: async (event: string, listener: (event: TerminateEvent) => void) => {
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
  tauri.invoke.mockClear()
  tauri.listeners.length = 0
  // 終了を取りやめる理由は console.error に出る。テストの出力には出さない
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

// Rust が送る、終了の要求のイベント（src-tauri/src/app_terminate.rs の TERMINATE_REQUESTED_EVENT）。payload は要求の番号
const TERMINATE_REQUESTED_EVENT = 'terminate-requested'

function sendTerminateRequest(requestId: number): void {
  const receivers = tauri.listeners.filter((entry) => entry.event === TERMINATE_REQUESTED_EVENT)
  if (receivers.length !== 1) throw new Error(`「${TERMINATE_REQUESTED_EVENT}」を受ける口が${receivers.length}個ある（1個のはず）`)
  receivers[0].listener({ event: TERMINATE_REQUESTED_EVENT, id: 1, payload: requestId })
}

// Rust へ送った返事（reply_terminate の引数）を、送った順に返す
function replies(): unknown[] {
  return tauri.invoke.mock.calls.filter(([command]) => command === 'reply_terminate').map(([, args]) => args)
}

// 待っている処理（Promise のつながり）を流す
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

describe('Tauri 用の実装の、終了の要求への返事', () => {
  it('handler が終わるまで返事を送らず、終わってから「終わってよい」を、要求の番号を付けて送る', async () => {
    const storage = createTauriStorage()
    let finish = (): void => {}
    storage.onTerminateRequested(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )

    sendTerminateRequest(7)
    await flush()
    expect(replies()).toEqual([])

    finish()
    await flush()
    expect(replies()).toEqual([{ requestId: 7, canTerminate: true }])
  })

  it('handler が失敗したら、「終わってはいけない」を送る', async () => {
    const storage = createTauriStorage()
    storage.onTerminateRequested(async () => {
      throw new Error('保存できていない変更がある')
    })

    sendTerminateRequest(3)
    await flush()

    expect(replies()).toEqual([{ requestId: 3, canTerminate: false }])
  })

  it('handler が1つも無ければ、すぐに「終わってよい」を送る', async () => {
    createTauriStorage()

    sendTerminateRequest(5)
    await flush()

    expect(replies()).toEqual([{ requestId: 5, canTerminate: true }])
  })

  it('受けるのをやめた handler は呼ばれず、「終わってよい」を送る', async () => {
    const storage = createTauriStorage()
    const handler = vi.fn(async () => {
      throw new Error('呼ばれないはず')
    })
    const stop = storage.onTerminateRequested(handler)
    stop()

    sendTerminateRequest(9)
    await flush()

    expect(handler).not.toHaveBeenCalled()
    expect(replies()).toEqual([{ requestId: 9, canTerminate: true }])
  })
})
