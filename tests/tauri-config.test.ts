import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// Tauri の設定（src-tauri/tauri.conf.json）と、画面に許す API（src-tauri/capabilities/default.json）。
// 実際のウインドウの大きさと、倍率が変わることは実機で確かめる。
function readJson(path: string): unknown {
  return JSON.parse(readFileSync(fileURLToPath(new URL(`../src-tauri/${path}`, import.meta.url)), 'utf-8'))
}

type TauriConfig = { app: { windows: { width: number; height: number; zoomHotkeysEnabled?: boolean; dragDropEnabled?: boolean }[] } }
type Capability = { windows: string[]; permissions: (string | { identifier: string })[] }

describe('Tauri の設定', () => {
  it('最初のウインドウは 1380×884', () => {
    const config = readJson('tauri.conf.json') as TauriConfig

    expect(config.app.windows).toHaveLength(1)
    expect(config.app.windows[0]).toMatchObject({ width: 1380, height: 884 })
  })

  // 拡大のキーは画面が受ける（webview の既定のキーで別に倍率が変わると、設定の大きさとずれる）
  it('webview の既定の拡大のキーは使わない', () => {
    const config = readJson('tauri.conf.json') as TauriConfig

    expect(config.app.windows[0].zoomHotkeysEnabled ?? false).toBe(false)
  })

  // Tauri の既定（true）では、ファイルを落とす処理が先に受けて、画面の中のドラッグ（ブックマークの並べ替え）が届かない
  it('画面の中のドラッグを使えるよう、Tauri のドラッグの処理は使わない', () => {
    const config = readJson('tauri.conf.json') as TauriConfig

    expect(config.app.windows[0].dragDropEnabled).toBe(false)
  })

  it('画面から webview の倍率を変えられる（core:webview:allow-set-webview-zoom）', () => {
    const capability = readJson('capabilities/default.json') as Capability
    const identifiers = capability.permissions.map((item) => (typeof item === 'string' ? item : item.identifier))

    expect(identifiers).toContain('core:webview:allow-set-webview-zoom')
  })

  // 別ウインドウ（Issue 旧#61）は、アプリが開いたあとに作る（tauri.conf.json の windows には足さない）。ラベルは book-<番号>
  it('別ウインドウ（book-*）にも、最初のウインドウと同じ API を許す', () => {
    const capability = readJson('capabilities/default.json') as Capability

    expect(capability.windows).toEqual(expect.arrayContaining(['main', 'book-*']))
  })
})
