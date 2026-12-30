import { expect, it, vi } from 'vitest'
import { createTauriStorage } from '../../src/storage/tauriStorage'

const api = vi.hoisted(() => ({
  invoke: vi.fn(),
  emit: vi.fn(),
  destroy: vi.fn(),
  listeners: new Map<string, (event: { payload: string }) => void>(),
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke: api.invoke }))
vi.mock('@tauri-apps/api/event', () => ({
  emit: api.emit,
  async listen(event: string, fn: (event: { payload: string }) => void) {
    api.listeners.set(event, fn)
    return () => api.listeners.delete(event)
  },
}))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: 'book-2', destroy: api.destroy }) }))

it('子は終了に返事せず、指定を受け取り、場所と通知をやりとりする', async () => {
  const bridge = createTauriStorage().windows!
  expect(api.listeners.has('terminate-requested')).toBe(false)
  api.invoke.mockResolvedValueOnce('request')
  expect(await bridge.takeRequest()).toBe('request')
  expect(api.invoke).toHaveBeenCalledWith('take_book_window_request')
  const key = JSON.stringify(['架空', '2025.json'])
  api.invoke.mockResolvedValueOnce(true)
  expect(await bridge.openWindow(key, 'state', true)).toBe(true)
  expect(api.invoke).toHaveBeenCalledWith('open_book_window', { key, request: 'state', isMoving: true })
  await bridge.completeTransfer(null)
  expect(api.invoke).toHaveBeenCalledWith('complete_book_transfer', { error: null })
  api.invoke.mockResolvedValueOnce(false)
  expect(await bridge.setPlaces(key)).toBe(false)
  expect(api.invoke).toHaveBeenCalledWith('set_book_window_places', { key })
  api.invoke.mockResolvedValueOnce([['book-2', key, true, false]])
  expect(await bridge.listPlaces()).toEqual([{ label: 'book-2', kind: 'window', folder: '架空', fileName: '2025.json', isReady: false }])
  api.invoke.mockResolvedValueOnce([['book-2', key, true, true]])
  expect(await bridge.listPlaces()).toEqual([{ label: 'book-2', kind: 'window', folder: '架空', fileName: '2025.json', isReady: true }])
  const receive = vi.fn()
  const stop = await bridge.onMessage(receive)
  await bridge.post('message')
  expect(api.emit).toHaveBeenCalledWith('book-message', 'message')
  api.listeners.get('book-message')!({ payload: 'reply' })
  expect(receive).toHaveBeenCalledWith('reply')
  stop()
  expect(api.listeners.has('book-message')).toBe(false)
  await bridge.closeSelf()
  expect(api.destroy).toHaveBeenCalledOnce()
})
