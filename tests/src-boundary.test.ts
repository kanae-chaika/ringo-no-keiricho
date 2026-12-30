import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// Tauri の API は Tauri 用の実装の1ファイルだけが使う。ほかのファイル（画面・store・切り替え）は
// ファイルの読み書きのインターフェースを通すので、Tauri の外（ブラウザ）でも動く。
const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url))
const SRC_DIR = join(ROOT_DIR, 'src')
const TAURI_STORAGE_FILE = join('src', 'storage', 'tauriStorage.ts')

const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.vue']

// import 文の形ごとに specifier を取り出す（tests/core-boundary.test.ts と同じ形）。
const SPECIFIER_PATTERNS = [
  // import … from 'x' / import type … from 'x' / export … from 'x'
  /\bfrom\s*['"]([^'"]+)['"]/g,
  // import 'x'（副作用だけの import）
  /\bimport\s*['"]([^'"]+)['"]/g,
  // import('x')（動的 import）
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
]

function extractSpecifiers(source: string): string[] {
  return SPECIFIER_PATTERNS.flatMap((pattern) =>
    Array.from(source.matchAll(pattern), (match) => match[1]),
  )
}

function findTauriImports(source: string): string[] {
  return extractSpecifiers(source).filter((specifier) => specifier.startsWith('@tauri-apps/'))
}

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = join(dir, entry.name)
    if (entry.isDirectory()) return listSourceFiles(entryPath)
    return SOURCE_EXTENSIONS.some((extension) => entry.name.endsWith(extension)) ? [entryPath] : []
  })
}

describe('src/ で Tauri の API を使うのは Tauri 用の実装だけ', () => {
  it('src/ の中で @tauri-apps/ を import しているのは、Tauri 用の実装のファイルだけ', () => {
    const files = listSourceFiles(SRC_DIR)
    const scannedPaths = files.map((file) => relative(ROOT_DIR, file))

    // たどり方を誤って0件のまま通るのを防ぐ。Tauri 用の実装と、それ以外のファイルの両方が走査に入る。
    expect(scannedPaths).toEqual(
      expect.arrayContaining([
        TAURI_STORAGE_FILE,
        join('src', 'storage', 'index.ts'),
        join('src', 'main.ts'),
        join('src', 'App.vue'),
      ]),
    )

    const importsByFile = files
      .map((file) => ({ path: relative(ROOT_DIR, file), imports: findTauriImports(readFileSync(file, 'utf8')) }))
      .filter(({ imports }) => imports.length > 0)

    const violations = importsByFile
      .filter(({ path }) => path !== TAURI_STORAGE_FILE)
      .flatMap(({ path, imports }) => imports.map((specifier) => `${path}: ${specifier}`))
    expect(violations).toEqual([])

    // Tauri 用の実装は invoke（@tauri-apps/api）と dialog プラグインを使う。
    expect(importsByFile.map(({ path }) => path)).toEqual([TAURI_STORAGE_FILE])
  })
})

describe('findTauriImports', () => {
  it.each([
    ['@tauri-apps/api', `import { invoke } from '@tauri-apps/api/core'`],
    ['dialog プラグイン', `import { open } from '@tauri-apps/plugin-dialog'`],
    ['import type', `import type { InvokeArgs } from '@tauri-apps/api/core'`],
    ['副作用だけの import', `import '@tauri-apps/api'`],
    ['export … from', `export { invoke } from '@tauri-apps/api/core'`],
    ['動的 import', `const api = await import('@tauri-apps/api/core')`],
    ['複数行の import', `import {\n  invoke,\n  isTauri,\n} from '@tauri-apps/api/core'`],
  ])('%s を検出する', (_label, source) => {
    expect(findTauriImports(source)).toHaveLength(1)
  })

  it.each([
    ['vue', `import { ref } from 'vue'`],
    ['@core/…', `import { parseOfficeFile } from '@core/io'`],
    ['同じフォルダの相対パス（Tauri 用の実装を動的 import する切り替え）', `const tauri = await import('./tauriStorage')`],
    ['Tauri の CLI のパッケージ名を含む文字列だけ', `const name = 'tauri-apps'`],
  ])('%s は検出しない', (_label, source) => {
    expect(findTauriImports(source)).toEqual([])
  })
})
