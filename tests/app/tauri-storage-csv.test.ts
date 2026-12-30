import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTauriStorage } from '../../src/storage/tauriStorage'

// Tauri 用の実装が、CSV の書き出しを Rust のコマンド（src-tauri/src/lib.rs の save_csv）に頼み、結果を区別して返すことを確かめる。
// Tauri の API は差し替える。書き込みは src-tauri/tests/csv_export.rs で確かめ、実際の窓は、ここでは確かめない。
const tauri = vi.hoisted(() => ({
  invoke: vi.fn(async (_command: string, _args?: Record<string, unknown>): Promise<unknown> => undefined),
}))

vi.mock('@tauri-apps/api/core', () => ({ invoke: tauri.invoke }))
vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }))
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ label: 'main', onCloseRequested: async () => () => {} }),
}))

beforeEach(() => {
  tauri.invoke.mockReset()
})

const BOM = '\uFEFF'
const NAME = '2027年_仕訳日記帳.csv'

describe('Tauri 用の実装の、CSV の書き出し', () => {
  it('初めの名前と、先頭に BOM を付けた中身だけを渡し、書けたら saved を返す', async () => {
    tauri.invoke.mockResolvedValue(true)

    expect(await createTauriStorage().saveCsv(NAME, '番号,日付\r\n')).toBe('saved')

    expect(tauri.invoke.mock.calls).toEqual([['save_csv', { defaultName: NAME, text: `${BOM}番号,日付\r\n` }]])
  })

  it('窓で選ばなかったときは、失敗にせず canceled を返す', async () => {
    tauri.invoke.mockResolvedValue(false)

    expect(await createTauriStorage().saveCsv(NAME, '番号,日付\r\n')).toBe('canceled')
  })

  it('Rust が書けなかったときは、失敗として返す', async () => {
    tauri.invoke.mockRejectedValue('ファイルに書けない')

    await expect(createTauriStorage().saveCsv(NAME, '番号,日付\r\n')).rejects.toBeDefined()
  })
})
