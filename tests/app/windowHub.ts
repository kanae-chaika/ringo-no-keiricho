import type { BookWindowBridge, LedgerStorage, WindowPlace } from '../../src/storage/types'
import { mountApp } from './mountApp'

export function windowHub(storage: LedgerStorage) {
  const places = new Map<string, WindowPlace>()
  const requests = new Map<string, string>()
  const transfers = new Map<string, { split: string | null; resolve: (isReady: boolean) => void; reject: (error: Error) => void }>()
  const changes = new Set<() => void>()
  const messages = new Set<(text: string) => void>()
  const closers = new Map<string, () => Promise<boolean>>()
  const children = new Map<string, Awaited<ReturnType<typeof mountApp>>>()
  let building: Promise<void> | null = null
  let next = 0
  let terminate: (() => Promise<void>) | undefined
  const notify = () => changes.forEach(fn => fn())

  function destroy(label: string) {
    transfers.get(label)?.reject(new Error('移動先が閉じられました'))
    transfers.delete(label)
    children.get(label)?.wrapper.unmount()
    children.delete(label)
    places.delete(label)
    places.delete(label + '-split')
    requests.delete(label)
    notify()
  }

  function forWindow(label: string): LedgerStorage {
    const split = label + '-split'
    function isTaken(key: string) {
      return [...places.values()].some(place => JSON.stringify([place.folder, place.fileName]) === key)
    }
    const windows: BookWindowBridge = {
      label,
      async openWindow(key, request, isMoving) {
        const [folder, fileName] = JSON.parse(key)
        if (isMoving) {
          const pane = places.get(split)
          if (pane?.folder !== folder || pane?.fileName !== fileName) return false
          if ([...transfers.values()].some(item => item.split === split)) return false
        } else if (isTaken(key)) return false
        const child = 'book-' + ++next
        places.set(child, { folder, fileName, kind: 'window', label: child, isReady: false })
        requests.set(child, request)
        if (building) {
          const build = building
          building = null
          try { await build }
          catch (error) {
            places.delete(child)
            requests.delete(child)
            notify()
            throw error
          }
        }
        notify()
        return new Promise<boolean>((resolve, reject) => transfers.set(child, { split: isMoving ? split : null, resolve, reject }))
      },
      async completeTransfer(error) {
        const pending = transfers.get(label)
        if (!pending) throw new Error('移動の指定がありません')
        transfers.delete(label)
        if (error !== null) {
          places.delete(label)
          pending.reject(new Error(error))
        } else {
          if (pending.split !== null) places.delete(pending.split)
          places.set(label, { ...places.get(label)!, isReady: true })
          pending.resolve(true)
        }
        notify()
      },
      async takeRequest() {
        const request = requests.get(label)
        requests.delete(label)
        return request ?? null
      },
      async setPlaces(key) {
        if (!key) places.delete(split)
        else {
          const [folder, fileName] = JSON.parse(key)
          if (isTaken(key) || places.has(split)) return false
          places.set(split, { folder, fileName, kind: 'split', label, isReady: true })
        }
        notify()
        return true
      },
      async listPlaces() { return [...places.values()] },
      async onPlacesChanged(fn) { changes.add(fn); return () => changes.delete(fn) },
      async post(text) { messages.forEach(fn => fn(text)) },
      async onMessage(fn) { messages.add(fn); return () => messages.delete(fn) },
      async closeOthers() { for (const child of [...places.values()]) if (child.kind === 'window') destroy(child.label) },
      async closeSelf() { destroy(label) },
    }
    return {
      ...storage, windows,
      onTerminateRequested(fn) {
        if (label !== 'main') throw new Error('終了の受付は元の窓だけ')
        terminate = fn
        return () => { terminate = undefined }
      },
      onCloseRequested(fn) {
        closers.set(label, fn)
        return () => closers.delete(label)
      },
    }
  }
  return {
    storage: forWindow('main'), children, destroy,
    buildNext(build: Promise<void>) { building = build },
    async terminate() {
      if (!terminate) throw new Error('終了処理がありません')
      await terminate()
    },
    async mountChild(prepare?: (bridge: BookWindowBridge) => void) {
      const label = 'book-' + next
      const childStorage = forWindow(label)
      prepare?.(childStorage.windows!)
      const child = await mountApp(childStorage, () => new Date('2026-01-10T09:30:00+09:00'))
      if (places.has(label)) children.set(label, child)
      else child.wrapper.unmount()
      return child
    },
    async close(label: string) {
      const handler = closers.get(label)
      if (!handler) throw new Error('閉じる処理がありません')
      if (!await handler()) return false
      destroy(label)
      return true
    },
  }
}
