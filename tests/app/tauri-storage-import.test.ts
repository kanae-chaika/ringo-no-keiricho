import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTauriStorage } from '../../src/storage/tauriStorage'

// Tauri 用の実装が、取り込むファイルの読み取りを Rust のコマンド（src-tauri/src/lib.rs の pick_import_file）に頼み、
// 返ってきたバイト列（src-tauri/src/import_file.rs の encode_import_file の形）を、結果の形にすることを確かめる。
// Tauri の API は差し替える。読み取りは src-tauri/tests/import_file.rs で確かめ、実際の窓は、ここでは確かめない。
const tauri = vi.hoisted(() => ({
  invoke: vi.fn(async (_command: string, _args?: Record<string, unknown>): Promise<unknown> => undefined),
}))

vi.mock('@tauri-apps/api/core', () => ({ invoke: tauri.invoke }))
vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }))
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ onCloseRequested: async () => () => {} }),
}))

beforeEach(() => {
  tauri.invoke.mockReset()
})

function buffer(bytes: number[]): ArrayBuffer {
  return Uint8Array.from(bytes).buffer
}

// 読んだときのバイト列: [2] + 名前のバイト数（4バイト、リトルエンディアン）+ 名前 + 中身
function picked(name: string, content: number[], nameLength?: number): ArrayBuffer {
  const nameBytes = [...new TextEncoder().encode(name)]
  const length = nameLength ?? nameBytes.length
  return buffer([2, length & 0xff, (length >> 8) & 0xff, (length >> 16) & 0xff, (length >>> 24) & 0xff, ...nameBytes, ...content])
}

describe('Tauri 用の実装の、取り込むファイルの読み取り', () => {
  it('場所を渡さずにコマンドを呼び、名前と、変えていない中身を返す', async () => {
    tauri.invoke.mockResolvedValue(picked('架空の帳簿.tien', [0x04, 0x0b, 0x00, 0xff, 0x82, 0xa0]))

    const result = await createTauriStorage().pickImportFile()

    expect(tauri.invoke.mock.calls).toEqual([['pick_import_file']])
    expect(result.type).toBe('picked')
    if (result.type !== 'picked') return
    expect(result.name).toBe('架空の帳簿.tien')
    expect([...result.bytes]).toEqual([0x04, 0x0b, 0x00, 0xff, 0x82, 0xa0])
  })

  it('中身が空のファイルも、読んだものとして返す', async () => {
    tauri.invoke.mockResolvedValue(picked('empty.txt', []))

    const result = await createTauriStorage().pickImportFile()

    expect(result).toEqual({ type: 'picked', name: 'empty.txt', bytes: new Uint8Array() })
  })

  it('窓で選ばなかったときは、失敗にせず canceled を返す', async () => {
    tauri.invoke.mockResolvedValue(buffer([0]))

    expect(await createTauriStorage().pickImportFile()).toEqual({ type: 'canceled' })
  })

  it('上限を超えるファイルは tooLarge を返す', async () => {
    tauri.invoke.mockResolvedValue(buffer([1]))

    expect(await createTauriStorage().pickImportFile()).toEqual({ type: 'tooLarge' })
  })

  it.each<[string, unknown]>([
    ['バイト列でない', 'text'],
    ['空', buffer([])],
    ['知らない印', buffer([9])],
    ['印のあとに余りがある「選ばなかった」', buffer([0, 1])],
    ['名前のバイト数の欄が途中で切れている', buffer([2, 1, 0])],
    ['名前のバイト数が、残りより大きい', picked('a.txt', [], 100)],
    ['名前が UTF-8 として読めない', buffer([2, 2, 0, 0, 0, 0xff, 0xfe])],
  ])('形が合わない結果（%s）は、失敗として返す', async (_label, response) => {
    tauri.invoke.mockResolvedValue(response)

    await expect(createTauriStorage().pickImportFile()).rejects.toBeDefined()
  })

  it('Rust が読めなかったときは、失敗として返す', async () => {
    tauri.invoke.mockRejectedValue('ファイルを読めない')

    await expect(createTauriStorage().pickImportFile()).rejects.toBeDefined()
  })
})
