import { readdirSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import * as model from '@core/model'

// core/ はあとで Web 版でも使うため、画面（Vue・Tauri・src/）に依存させない。
const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url))
const CORE_DIR = join(ROOT_DIR, 'core')
const SRC_DIR = join(ROOT_DIR, 'src')

const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.vue']

// import 文の形ごとに specifier を取り出す。複数行にまたがる import も `from` の後ろで拾える。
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

function isInsideDir(dir: string, target: string): boolean {
  const relativePath = relative(dir, target)
  return relativePath === '' || (!relativePath.startsWith('..') && !isAbsolute(relativePath))
}

function isForbiddenSpecifier(filePath: string, specifier: string): boolean {
  if (specifier === 'vue' || specifier.startsWith('vue/')) return true
  if (specifier.startsWith('@tauri-apps/')) return true
  if (specifier === 'src' || specifier.startsWith('src/')) return true
  // Vite は `/src/…` をリポジトリの直下からのパスとして解決する。
  if (specifier.startsWith('/src/')) return true
  if (specifier.startsWith('.')) {
    return isInsideDir(SRC_DIR, resolve(dirname(filePath), specifier))
  }
  return false
}

function findForbiddenImports(filePath: string, source: string): string[] {
  return extractSpecifiers(source).filter((specifier) => isForbiddenSpecifier(filePath, specifier))
}

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = join(dir, entry.name)
    if (entry.isDirectory()) return listSourceFiles(entryPath)
    return SOURCE_EXTENSIONS.some((extension) => entry.name.endsWith(extension)) ? [entryPath] : []
  })
}

describe('core/ が画面に依存しない', () => {
  it('core/ の全ファイルに、vue・@tauri-apps/・src/ の import が無い', () => {
    const files = listSourceFiles(CORE_DIR)
    const scannedPaths = files.map((file) => relative(ROOT_DIR, file))

    // たどり方を誤って0件のまま通るのを防ぐ。
    expect(scannedPaths).toEqual(
      expect.arrayContaining([
        join('core', 'model', 'index.ts'),
        join('core', 'ledger', 'index.ts'),
        join('core', 'closing', 'index.ts'),
        join('core', 'input', 'index.ts'),
        join('core', 'io', 'index.ts'),
      ]),
    )

    const violations = files.flatMap((file) =>
      findForbiddenImports(file, readFileSync(file, 'utf8')).map(
        (specifier) => `${relative(ROOT_DIR, file)}: ${specifier}`,
      ),
    )
    expect(violations).toEqual([])
  })
})

describe('findForbiddenImports', () => {
  const coreFile = join(CORE_DIR, 'ledger', 'balance.ts')

  it.each([
    ['vue', `import { ref } from 'vue'`],
    ['vue/…', `import { compile } from "vue/compiler-sfc"`],
    ['@tauri-apps/', `import { invoke } from '@tauri-apps/api/core'`],
    ['@tauri-apps/ のプラグイン', `import { open } from '@tauri-apps/plugin-dialog'`],
    ['import type', `import type { Ref } from 'vue'`],
    ['副作用だけの import', `import '@tauri-apps/api'`],
    ['export … from', `export { ref } from 'vue'`],
    ['export * from', `export * from '@tauri-apps/api/window'`],
    ['動的 import', `const api = await import('@tauri-apps/api/core')`],
    ['複数行の import', `import {\n  ref,\n  computed,\n} from 'vue'`],
    ['相対パスで src/ の中', `import App from '../../src/App.vue'`],
    ['相対パスで src/ の中（動的 import）', `const page = import('../../src/pages/Home.vue')`],
    ['src/ で始まる specifier', `import { useBook } from 'src/stores/book'`],
    ['/src/ で始まる specifier', `import App from '/src/App.vue'`],
  ])('%s を検出する', (_label, source) => {
    expect(findForbiddenImports(coreFile, source)).toHaveLength(1)
  })

  it('1つのファイルにある違反をすべて検出する', () => {
    const source = [
      `import { ref } from 'vue'`,
      `import { invoke } from '@tauri-apps/api/core'`,
      `import App from '../../src/App.vue'`,
    ].join('\n')

    expect(findForbiddenImports(coreFile, source)).toEqual([
      'vue',
      '@tauri-apps/api/core',
      '../../src/App.vue',
    ])
  })

  it.each([
    ['@core/…', `import { model } from '@core/model'`],
    ['core/ の中の相対パス', `import { journal } from '../model/journal'`],
    ['同じフォルダの相対パス', `import { sum } from './sum'`],
    ['名前が vue で始まる別のパッケージ', `import x from 'vuex'`],
    ['src-tauri/ の中', `import conf from '../../src-tauri/tauri.conf.json'`],
    ['名前が src で始まる別のフォルダ', `import x from '../../srcset/x'`],
    ['Node の標準モジュール', `import { readFileSync } from 'node:fs'`],
  ])('%s は検出しない', (_label, source) => {
    expect(findForbiddenImports(coreFile, source)).toEqual([])
  })
})

describe('@core の別名', () => {
  it('tests/ から @core/… で core を import できる', () => {
    expect(model).toBeTypeOf('object')
  })
})
