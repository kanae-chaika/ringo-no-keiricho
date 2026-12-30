// どちらの実装を使うかを決める、ただ1つの場所。
// Tauri の中なら Tauri 用、それ以外（yarn dev をブラウザで開いたとき・テスト）はブラウザ用（見本の帳簿入り）。
import { createMemoryStorage } from './memoryStorage'
import { writeSampleBook } from './sampleBook'
import type { LedgerStorage } from './types'

// Tauri の API（core の isTauri）と同じ判定。ここで Tauri の API を import しないため、同じ条件を書く。
function isInsideTauri(): boolean {
  return Boolean((globalThis as { isTauri?: unknown }).isTauri)
}

export async function createStorage(): Promise<LedgerStorage> {
  if (isInsideTauri()) {
    const { createTauriStorage } = await import('./tauriStorage')
    return createTauriStorage()
  }
  const storage = createMemoryStorage()
  await writeSampleBook(storage)
  return storage
}
