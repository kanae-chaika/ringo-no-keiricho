import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// 色の値は src/styles の変数だけに書く。画面・部品・store のファイル（.vue・.ts）には色のコードを書かない。
const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url))
const SRC_DIR = join(ROOT_DIR, 'src')
const STYLES_DIR = join('src', 'styles')

const SOURCE_EXTENSIONS = ['.vue', '.ts']

// #RGB・#RGBA・#RRGGBB・#RRGGBBAA。前が `&`（&#8249; などの文字参照）や英数字のものと、後ろに英数字が続くもの（#app など）は色ではない。
const HEX_COLOR_PATTERN = /(?<![&\w])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g
// rgb( / rgba( / hsl( / hsla(
const COLOR_FUNCTION_PATTERN = /\b(?:rgb|hsl)a?\s*\(/gi

function findColorCodes(source: string): string[] {
  return [...Array.from(source.matchAll(HEX_COLOR_PATTERN), (match) => match[0]), ...Array.from(source.matchAll(COLOR_FUNCTION_PATTERN), (match) => match[0])]
}

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = join(dir, entry.name)
    if (entry.isDirectory()) return listSourceFiles(entryPath)
    return SOURCE_EXTENSIONS.some((extension) => entry.name.endsWith(extension)) ? [entryPath] : []
  })
}

describe('色のコードは src/styles にだけ書く', () => {
  it('src/styles の外の .vue・.ts に、色のコード（#xxx、rgb( など）がない', () => {
    const scannedPaths = listSourceFiles(SRC_DIR)
      .map((file) => relative(ROOT_DIR, file))
      .filter((path) => !path.startsWith(`${STYLES_DIR}${sep}`))

    // たどり方を誤って0件のまま通るのを防ぐ。枠・画面・部品・store のファイルが走査に入る。
    expect(scannedPaths).toEqual(
      expect.arrayContaining([join('src', 'App.vue'), join('src', 'main.ts'), join('src', 'stores', 'ledger.ts')]),
    )
    expect(scannedPaths.filter((path) => path.startsWith(join('src', 'pages') + sep) && path.endsWith('.vue')).length).toBeGreaterThanOrEqual(2)
    expect(scannedPaths.filter((path) => path.startsWith(join('src', 'components') + sep) && path.endsWith('.vue')).length).toBeGreaterThanOrEqual(1)

    const violations = scannedPaths.flatMap((path) =>
      findColorCodes(readFileSync(join(ROOT_DIR, path), 'utf8')).map((code) => `${path}: ${code}`),
    )
    expect(violations).toEqual([])
  })

  it('配色の変数は src/styles にある', () => {
    const styleSources = readdirSync(join(ROOT_DIR, STYLES_DIR))
      .filter((name) => name.endsWith('.css'))
      .map((name) => readFileSync(join(ROOT_DIR, STYLES_DIR, name), 'utf8'))

    // 色のコードを外に書かない決まりが、色をどこにも定義しないことで通るのを防ぐ。
    expect(styleSources.flatMap(findColorCodes).length).toBeGreaterThan(0)
  })
})

describe('findColorCodes', () => {
  it.each([
    ['6桁', `<path fill="#C2565F"/>`],
    ['3桁', `color: #fff;`],
    ['8桁（透明度つき）', `background: #1F232824;`],
    ['4桁（透明度つき）', `border-color: #0008`],
    ['小文字', `const apple = '#c2565f'`],
    ['rgb(', `color: rgb(31, 35, 40)`],
    ['rgba(', `box-shadow: 0 6px 18px rgba(31,35,40,.14)`],
    ['hsl(', `color: hsl(355 47% 55%)`],
    ['hsla(', `color: HSLA(355, 47%, 55%, 0.5)`],
  ])('%s を検出する', (_label, source) => {
    expect(findColorCodes(source)).toHaveLength(1)
  })

  it.each([
    ['数値の文字参照', `<button aria-label="戻る">&#8249;</button>`],
    ['16進の文字参照', `<span>&#x2318;F</span>`],
    ['マウント先の id', `createApp(App).mount('#app')`],
    ['id のセレクタ', `document.querySelector('#acct')`],
    ['CSS の変数', `color: var(--purple-600);`],
    ['色の名前を含む単語', `const label = 'rgba の説明ではない'`],
    ['伝票番号の表記', `const text = '#12345'`],
  ])('%s は検出しない', (_label, source) => {
    expect(findColorCodes(source)).toEqual([])
  })
})
