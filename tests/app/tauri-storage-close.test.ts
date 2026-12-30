import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTauriStorage } from '../../src/storage/tauriStorage'

// Tauri 用の実装が、ウインドウを閉じる要求の handler の答えに合わせて、閉じるのを止める（preventDefault）かを確かめる。
// 本物の onCloseRequested は、handler が終わったときに preventDefault が呼ばれていなければ、ウインドウを破棄する。実際のウインドウでの動きは、ここでは確かめない。
type CloseEvent = { preventDefault: () => void }

const tauri = vi.hoisted(() => ({
  closeListeners: [] as ((event: { preventDefault: () => void }) => Promise<void>)[],
}))

vi.mock('@tauri-apps/api/core', () => ({ invoke: async () => undefined }))
vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }))
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    label: 'main',
    onCloseRequested: async (listener: (event: CloseEvent) => Promise<void>) => {
      tauri.closeListeners.push(listener)
      return () => {}
    },
  }),
}))

beforeEach(() => {
  tauri.closeListeners.length = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

// 閉じる要求を送り、ウインドウが閉じるかを返す
async function closes(handler: () => Promise<boolean>): Promise<boolean> {
  createTauriStorage().onCloseRequested(handler)
  const preventDefault = vi.fn()
  for (const listener of tauri.closeListeners) await listener({ preventDefault })
  return preventDefault.mock.calls.length === 0
}

describe('Tauri 用の実装の、ウインドウを閉じる要求', () => {
  it('handler が true を返したら閉じる', async () => {
    expect(await closes(async () => true)).toBe(true)
  })

  it('handler が false を返したら閉じない', async () => {
    expect(await closes(async () => false)).toBe(false)
  })

  it('handler が失敗したら閉じる（閉じられないウインドウにしない）', async () => {
    const failing = async (): Promise<boolean> => {
      throw new Error('思わぬ失敗')
    }
    expect(await closes(failing)).toBe(true)
  })
})
