import { shallowRef, watch } from 'vue'
import type { ZoomAction } from '@core/input'
import type { BookWindowBridge, WindowPlace } from '../storage/types'
import type { LedgerSnapshot, LedgerStore, SaveCurrentPointResult } from './ledger'
import { errorMessage } from './errorText'
import type { ViewBook } from './yearFiles'

export type Catalog = { current: ViewBook; others: ViewBook[] }
type PublishedLedger = { sequence: number; state: LedgerSnapshot }
type Requests = {
  catalog: [null, Catalog]
  snapshot: [null, PublishedLedger]
  save: [null, SaveCurrentPointResult | null]
  zoom: [ZoomAction, void]
  exports: [null, void]
}
type Request = { [K in keyof Requests]: { type: K; data: Requests[K][0]; id: number } }[keyof Requests]
type Message = Request | { type: 'reply'; id: number; data: unknown; error?: string }
  | { type: 'sync'; ledger: PublishedLedger } | { type: 'scale'; percent: number }
type Envelope = { from: string; to: string; message: Message }
const MAIN = 'main'

export async function connectLedger(bridge: BookWindowBridge, store: LedgerStore, catalog: () => Promise<Catalog>, waitForExports: () => Promise<void>, requestSaveCurrentPoint: () => Promise<SaveCurrentPointResult | null>) {
  const isMain = bridge.label === MAIN
  const places = shallowRef<WindowPlace[]>([])
  const waiting = new Map<number, { to: string; type: keyof Requests; finish: (value: unknown, error?: string) => void }>()
  let generation = 0
  async function refresh() {
    const token = ++generation
    const result = await bridge.listPlaces()
    if (generation === token) {
      places.value = result
      const labels = new Set(result.map(place => place.label))
      for (const waiter of waiting.values()) {
        if (waiter.type === 'exports' && !labels.has(waiter.to)) waiter.finish(undefined)
      }
    }
    return result
  }
  const stopPlaces = await bridge.onPlacesChanged(() => void refresh())
  try { await refresh() }
  catch (error) {
    stopPlaces()
    throw error
  }

  let nextId = 0
  function post(to: string, message: Message) {
    return bridge.post(JSON.stringify({ from: bridge.label, to, message }))
  }
  function ask<K extends keyof Requests>(to: string, type: K, data: Requests[K][0]): Promise<Requests[K][1]> {
    const id = ++nextId
    return new Promise((resolve, reject) => {
      const timer = type === 'snapshot' ? setTimeout(() => finish(null, 'ウインドウから返事がありません'), 5000) : undefined
      function finish(value: unknown, error?: string) {
        clearTimeout(timer)
        waiting.delete(id)
        if (error) reject(new Error(error))
        else resolve(value as Requests[K][1])
      }
      waiting.set(id, { to, type, finish })
      post(to, { type, data, id } as Request).catch(error => finish(null, errorMessage(error)))
    })
  }

  let receive: ((ledger: PublishedLedger) => void) | undefined
  let sequence = 0
  function publish(): PublishedLedger {
    return { sequence: ++sequence, state: store.snapshot() }
  }
  function isCurrent(place: WindowPlace) {
    return place.folder === store.folder.value && place.fileName === store.openedYearFile.value
  }
  async function answer(from: string, message: Request) {
    if (message.type === 'exports' && from === MAIN) return waitForExports()
    if (!isMain) throw new Error('元のウインドウに接続できません')
    switch (message.type) {
      case 'catalog': return catalog()
      case 'save': return requestSaveCurrentPoint()
      case 'zoom': return store.changeZoom(message.data)
      case 'snapshot': {
        const registered = await refresh()
        if (!registered.some(place => place.label === from && isCurrent(place))) throw new Error('帳簿が切り替わりました')
        return publish()
      }
      default: throw new Error('ウインドウの指定が正しくありません')
    }
  }
  const stopMessages = await bridge.onMessage(async text => {
    const { from, to, message }: Envelope = JSON.parse(text)
    if (to !== bridge.label && to !== '*') return
    switch (message.type) {
      case 'reply': {
        const waiter = waiting.get(message.id)
        if (waiter?.to === from) waiter.finish(message.data, message.error)
        return
      }
      case 'sync':
        if (from === MAIN) receive?.(message.ledger)
        return
      case 'scale':
        if (from === MAIN && !isMain) await store.followZoom(message.percent)
        return
    }
    try {
      const data = await answer(from, message)
      await post(from, { type: 'reply', id: message.id, data })
    } catch (error) {
      await post(from, { type: 'reply', id: message.id, data: null, error: errorMessage(error) })
    }
  }).catch(error => {
    stopPlaces()
    throw error
  })

  async function follow(target: LedgerStore) {
    let latest = 0
    // 最初の取得の返事より先に更新が届いたときは、届いた新しい内容を残す。
    const update = (ledger: PublishedLedger) => {
      if (ledger.sequence <= latest) return
      latest = ledger.sequence
      target.receiveSnapshot(ledger.state)
    }
    const stop = () => { if (receive === update) receive = undefined }
    receive = update
    try {
      update(await ask(MAIN, 'snapshot', null))
      return stop
    } catch (error) {
      stop()
      throw error
    }
  }

  async function waitForChildren() {
    const registered = await refresh()
    // 予約の公開から受信登録までに送ったイベントは子に届かない。
    if (registered.some(place => !place.isReady) || places.value.some(place => !place.isReady)) {
      await new Promise<void>((resolve, reject) => {
        const stop = watch(places, current => {
          if (current.some(place => !place.isReady)) return
          stop()
          resolve()
        })
        void refresh().catch(error => {
          stop()
          reject(error)
        })
      })
    }
    const labels = new Set(places.value.map(p => p.label).filter(label => label !== MAIN))
    await Promise.all([...labels].map(label => ask(label, 'exports', null)))
  }

  const stops = [stopMessages, stopPlaces]
  if (isMain) {
    stops.push(watch([store.year, store.office, store.saveError, store.lastSavedAt], () => {
      for (const place of places.value) {
        if (place.label !== MAIN && isCurrent(place)) void post(place.label, { type: 'sync', ledger: publish() })
      }
    }))
    stops.push(watch(store.zoomPercent, percent => void post('*', { type: 'scale', percent })))
  } else {
    store.link.zoom = action => ask(MAIN, 'zoom', action)
    store.link.save = () => ask(MAIN, 'save', null)
  }
  return {
    waitForChildren, places, refresh, follow,
    catalog: isMain ? catalog : () => ask(MAIN, 'catalog', null),
    dispose() { stops.forEach(stop => stop()) },
  }
}
