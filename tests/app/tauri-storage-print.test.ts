import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTauriStorage } from '../../src/storage/tauriStorage'

// Tauri 用の実装が、PDF の保存と印刷を Rust のコマンド（src-tauri/src/lib.rs の save_pdf・print_page）に頼み、結果を区別して返すことを確かめる。
// Tauri の API は差し替える。書く先の決まりは src-tauri/tests/pdf_export.rs で確かめ、実際の窓と PDF は、ここでは確かめない。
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

const NAME = '2027年_仕訳日記帳.pdf'

describe('Tauri 用の実装の、PDF の保存', () => {
  it('初めの名前と用紙の向きだけを渡し、書けたら saved を返す', async () => {
    tauri.invoke.mockResolvedValue(true)

    expect(await createTauriStorage().savePdf(NAME, 'landscape')).toBe('saved')

    expect(tauri.invoke.mock.calls).toEqual([['save_pdf', { defaultName: NAME, orientation: 'landscape' }]])
  })

  it('窓で選ばなかったときは、失敗にせず canceled を返す', async () => {
    tauri.invoke.mockResolvedValue(false)

    expect(await createTauriStorage().savePdf(NAME, 'portrait')).toBe('canceled')
  })

  it('Rust が書けなかったときは、失敗として返す', async () => {
    tauri.invoke.mockRejectedValue('ファイルに書けない')

    await expect(createTauriStorage().savePdf(NAME, 'portrait')).rejects.toBeDefined()
  })
})

describe('Tauri 用の実装の、印刷', () => {
  it('用紙の向きだけを渡し、印刷したら printed を返す', async () => {
    tauri.invoke.mockResolvedValue(true)

    expect(await createTauriStorage().print('portrait')).toBe('printed')

    expect(tauri.invoke.mock.calls).toEqual([['print_page', { orientation: 'portrait' }]])
  })

  it('印刷の窓で取りやめたときは、失敗にせず canceled を返す', async () => {
    tauri.invoke.mockResolvedValue(false)

    expect(await createTauriStorage().print('landscape')).toBe('canceled')
  })

  it('印刷の窓を出せなかったときは、失敗として返す', async () => {
    tauri.invoke.mockRejectedValue('印刷できない')

    await expect(createTauriStorage().print('portrait')).rejects.toBeDefined()
  })
})
