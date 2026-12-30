import { readdirSync, readFileSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'vue/compiler-sfc'
import { describe, expect, it } from 'vitest'

// Issue 旧#73「8 書き写しを防ぐテスト」と 旧#66。共通にした部品のスタイルを、画面や別の部品に書き写したら落とす。
// 写しは、クラスの名前ではなく宣言の組で探す（別の名前で書き直した写しも見逃さないため）。
const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url))
const SRC_DIR = join(ROOT_DIR, 'src')
const BASE_CSS = join('src', 'styles', 'base.css')

type Declaration = { prop: string; value: string }
type StyleRule = { file: string; selector: string; declarations: Declaration[] }

function listFiles(dir: string, extensions: readonly string[]): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = join(dir, entry.name)
    if (entry.isDirectory()) return listFiles(entryPath, extensions)
    return extensions.some((extension) => entry.name.endsWith(extension)) ? [entryPath] : []
  })
}

// .vue は <style> の中身だけ、.css はファイルの全部
function styleSourceOf(path: string): string {
  const source = readFileSync(path, 'utf8')
  if (!path.endsWith('.vue')) return source
  return parse(source, { filename: path }).descriptor.styles.map((style) => style.content).join('\n')
}

// コメントを除き、いちばん内側の { } ごとに1つのルールとして読む（@media の中のルールも1つずつ読む）
function parseRules(file: string, css: string): StyleRule[] {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '')
  return Array.from(withoutComments.matchAll(/([^{}]+)\{([^{}]*)\}/g), (match) => ({
    file,
    selector: match[1].trim().replace(/\s+/g, ' '),
    declarations: match[2]
      .split(';')
      .map((text) => text.trim())
      .filter((text) => text.includes(':'))
      .map((text) => {
        const colon = text.indexOf(':')
        return { prop: text.slice(0, colon).trim(), value: text.slice(colon + 1).trim().replace(/\s+/g, ' ') }
      }),
  }))
}

function readAllRules(): StyleRule[] {
  return listFiles(SRC_DIR, ['.vue', '.css']).flatMap((path) => parseRules(relative(ROOT_DIR, path), styleSourceOf(path)))
}

function hasDeclaration(rule: StyleRule, text: string): boolean {
  const colon = text.indexOf(':')
  const prop = text.slice(0, colon).trim()
  const value = text.slice(colon + 1).trim()
  return rule.declarations.some((declaration) => declaration.prop === prop && declaration.value === value)
}

function hasAll(rule: StyleRule, texts: readonly string[]): boolean {
  return texts.every((text) => hasDeclaration(rule, text))
}

function filesOf(rules: StyleRule[]): string[] {
  return Array.from(new Set(rules.map((rule) => rule.file))).sort()
}

// 書き写しを許す所。理由は Issue の項目で書く。今残っていないものが一覧にあっても落とす
type AllowedCopy = { file: string; selector: string; reason: string }

function keyOf(rule: { file: string; selector: string }): string {
  return `${rule.file} ${rule.selector}`
}

function copiesOutside(rules: StyleRule[], owner: string, allowed: readonly AllowedCopy[] = []): string[] {
  return rules.filter((rule) => rule.file !== owner && !allowed.some((item) => keyOf(item) === keyOf(rule))).map(keyOf)
}

// 一覧にあるのに、今は写しが無いもの（一覧の古い行）
function staleAllowed(rules: StyleRule[], allowed: readonly AllowedCopy[]): string[] {
  return allowed.filter((item) => !rules.some((rule) => keyOf(rule) === keyOf(item))).map(keyOf)
}

const RULES = readAllRules()

it('帳票の紫の罫線・最終行・白い見出しの規則を base.css で共通にする', () => {
  const highlights = RULES.filter((rule) => rule.selector.includes('report-highlight'))
  expect(highlights.map(keyOf)).toEqual([`${BASE_CSS} .book-row.report-highlight`])
  expect(hasDeclaration(highlights[0], 'border-bottom-color: var(--purple-mid)')).toBe(true)
  expect(RULES.some((rule) => keyOf(rule) === `${BASE_CSS} .report-table .sticky-table-body > .book-row:last-child` && hasDeclaration(rule, 'border-bottom: 0'))).toBe(true)
  expect(RULES.some((rule) => keyOf(rule) === `${BASE_CSS} .book-row.report-heading` && hasAll(rule, ['background: var(--gray-surface)', 'font-weight: 700']))).toBe(true)
})

it('申告の見出しは先頭2列にまたがり、元帳はスクロールする表の下の角を丸める', () => {
  const form = join('src', 'pages', 'TrialBalancePage.vue')
  const ledger = join('src', 'pages', 'GeneralLedgerPage.vue')
  const table = join('src', 'components', 'StickyTable.vue')
  expect(RULES.some((rule) => keyOf(rule) === `${form} .form-line-heading` && hasDeclaration(rule, 'grid-column: span 2'))).toBe(true)
  expect(RULES.some((rule) => keyOf(rule) === `${table} .sticky-table.in-card` && hasDeclaration(rule, 'border-radius: 0 0 var(--card-radius) var(--card-radius)'))).toBe(true)
  expect(RULES.some((rule) => keyOf(rule) === `${table} .sticky-table.in-card > .sticky-table-body` && hasDeclaration(rule, 'border-radius: inherit'))).toBe(true)
  expect(RULES.some((rule) => keyOf(rule) === `${ledger} .ledger` && hasDeclaration(rule, 'overflow: hidden'))).toBe(false)
})

describe('押すと別の画面へ移る行', () => {
  it('マウスを乗せたときの枠は、フォーカスの枠と同じで、base.css に1つだけある', () => {
    const rules = RULES.filter((rule) => rule.selector.includes('.open-row'))
    expect(filesOf(rules)).toEqual([BASE_CSS])
    const frame = ['outline: 2px solid var(--purple-text)', 'outline-offset: -2px']
    expect(rules.some((rule) => rule.selector.split(', ').includes('.open-row:hover') && hasAll(rule, frame))).toBe(true)
    expect(RULES.some((rule) => rule.file === BASE_CSS && rule.selector.split(', ').includes('[tabindex]:focus') && hasAll(rule, frame))).toBe(true)
  })

  it('帳票と仕訳の検索の、押せる行に付いている', () => {
    const files = listFiles(SRC_DIR, ['.vue']).filter((path) => /\bopen-row\b/.test(readFileSync(path, 'utf8')))
    expect(files.map((path) => basename(path)).sort()).toEqual([
      'JournalSearchPage.vue',
      'SubAccountBalancesPage.vue',
      'TrialBalancePage.vue',
      'VoucherGroup.vue',
      'YearlyTrendPage.vue',
    ])
  })
})

// 墨のボタン（旧#73 の3）
const PRIMARY_BUTTON = ['background: var(--ink)', 'border-color: var(--ink)', 'color: var(--gray-surface)', 'font-weight: 700']
// 赤い札（旧#73 の6）。ヘッダーの「保存できませんでした」と、書き出し・保存・印刷の失敗
const FAILURE_TAG = ['background: var(--red-pale)', 'color: var(--red-text)', 'border-radius: 6px', 'padding: 4px 10px', 'font-weight: 500']
// 表の外の入力欄（旧#73 の1。見本の .fi）。枠の太さ・色と、欄の大きさは tests/field-frame-style.test.ts で確かめる
const INPUT_OTHER = [
  'font: inherit',
  'padding: 6px 9px',
  'border: 1px solid var(--gray-control-border)',
  'border-radius: var(--field-radius)',
  'background: var(--gray-surface)',
  'color: var(--gray-text)',
  'box-sizing: border-box',
]
// 開く一覧の枠（旧#73 の5）。候補の一覧と、仕訳の検索の空の欄の一覧
const POPUP_FRAME = ['border: 1px solid var(--sky-mid)', 'border-radius: 8px', 'background: var(--gray-surface)']

describe('ルールの読み取り', () => {
  it('src/ の全部の .vue と base.css を読む（0件のまま通らないため）', () => {
    const files = filesOf(RULES)
    expect(files).toEqual(
      expect.arrayContaining([
        BASE_CSS,
        join('src', 'components', 'ExportFailure.vue'),
        join('src', 'components', 'AppHeader.vue'),
        join('src', 'pages', 'JournalPage.vue'),
        join('src', 'pages', 'YearsPage.vue'),
      ]),
    )
  })

  it('コメントを除き、宣言を読む。@media の中のルールも読む', () => {
    const rules = parseRules('x.css', '/* .a { color: red } */\n.b.c:enabled { color : var(--ink) ;padding:0 8px }\n@media (min-width: 1px) { .d { border: 0 } }')
    expect(rules.map((rule) => rule.selector)).toEqual(['.b.c:enabled', '.d'])
    expect(rules[0].declarations).toEqual([
      { prop: 'color', value: 'var(--ink)' },
      { prop: 'padding', value: '0 8px' },
    ])
  })

  it('宣言の組は、別のクラスの名前で書いても見つける', () => {
    const rules = parseRules('x.vue', '.go:enabled { font-weight: 700; color: var(--gray-surface); border-color: var(--ink); background: var(--ink) }')
    expect(rules.filter((rule) => hasAll(rule, PRIMARY_BUTTON))).toHaveLength(1)
  })
})

describe('墨のボタン（旧#73 の3）', () => {
  it('墨のボタンのスタイルは、base.css に1つだけある', () => {
    const found = RULES.filter((rule) => hasAll(rule, PRIMARY_BUTTON))
    expect(copiesOutside(found, BASE_CSS)).toEqual([])
    expect(found.map((rule) => rule.file)).toEqual([BASE_CSS])
    // 共通のボタンの hover（.b:hover）より優先させるため、:enabled を付ける
    expect(found[0].selector).toMatch(/\.primary:enabled/)
  })
})

describe('赤い札（旧#73 の6）', () => {
  const OWNER = join('src', 'components', 'ExportFailure.vue')

  it('赤い札のスタイルは、ExportFailure にだけある', () => {
    const found = RULES.filter((rule) => hasAll(rule, FAILURE_TAG))
    expect(copiesOutside(found, OWNER)).toEqual([])
    expect(found.map((rule) => rule.file)).toEqual([OWNER])
  })
})

describe('切り替えのボタン（旧#66）', () => {
  // 切り替えの形を決めるルール（つないだボタンの角と、選んでいるボタンの色）
  function isSwitchRule(rule: StyleRule): boolean {
    return /\.switch\b/.test(rule.selector) || hasDeclaration(rule, 'border-radius: 6px 0 0 6px') || hasDeclaration(rule, 'border-radius: 0 6px 6px 0')
  }

  function switchOwners(): string[] {
    return filesOf(RULES.filter(isSwitchRule))
  }

  it('切り替えのスタイルは、src/components の1つの部品にだけある', () => {
    const owners = switchOwners()
    expect(owners).toHaveLength(1)
    expect(owners[0].startsWith(join('src', 'components') + '/')).toBe(true)
  })
})

describe('帳票の選択肢（旧#66）', () => {
  it('貸借対照表・損益計算書の選択肢は、src/ の1つのファイルにだけある', () => {
    const files = listFiles(SRC_DIR, ['.vue', '.ts']).filter((path) => /value:\s*'balanceSheet'/.test(readFileSync(path, 'utf8')))
    const paths = files.map((path) => relative(ROOT_DIR, path))
    expect(paths).toHaveLength(1)
    expect(paths[0]).not.toMatch(/(TrialBalancePage|YearlyTrendPage|PrintPage)\.vue$/)
  })
})

describe('入力欄（旧#73 の1）の、宣言がまったく同じ写し', () => {
  it('表の外の入力欄（事務手続・補助科目の窓・資産管理台帳・カードの設定・印刷・はじめの画面）の形は base.css にだけある', () => {
    const found = RULES.filter((rule) => hasAll(rule, INPUT_OTHER))
    expect(copiesOutside(found, BASE_CSS)).toEqual([])
    expect(filesOf(found)).toEqual([BASE_CSS])
  })

  // 赤い枠を何で描くか（border・box-shadow）は問わず、.has-error のルールで --red-mid を使うものを探す
  it('断られた欄の赤い枠は base.css にだけある', () => {
    const found = RULES.filter(
      (rule) => /\.has-error\b/.test(rule.selector) && rule.declarations.some((declaration) => declaration.value.includes('var(--red-mid)')),
    )
    expect(copiesOutside(found, BASE_CSS)).toEqual([])
    expect(filesOf(found)).toEqual([BASE_CSS])
  })
})

describe('エラーの文（旧#73 の2）の、赤い文字の写し', () => {

  // 背景の無い、赤・500 の文（背景のある札・知らせは別の役割）
  function isRedText(rule: StyleRule): boolean {
    return hasAll(rule, ['color: var(--red-text)', 'font-weight: 500']) && !rule.declarations.some((declaration) => declaration.prop.startsWith('background'))
  }

  it('赤・500 の文の色と太さは、base.css にだけある', () => {
    const found = RULES.filter(isRedText)
    expect(copiesOutside(found, BASE_CSS)).toEqual([])
    expect(found.filter((rule) => rule.file === BASE_CSS)).toHaveLength(1)
  })

  // 太さを書かない赤い文字（ふつうの太さの理由の文）も写しとして見る。エラーの文ではない赤い文字だけを、理由を付けて許す
  const ALLOWED_RED: AllowedCopy[] = [
    { file: join('src', 'pages', 'AccountsPage.vue'), selector: '.mismatch-amount', reason: '旧#73 の2 に無い役割（貸借の差額の、赤の太字の金額）' },
    { file: join('src', 'pages', 'AccountsPage.vue'), selector: '.difference', reason: '旧#73 の2 に無い役割（貸借の差額の、赤の太字の金額）' },
    { file: join('src', 'pages', 'AssetsPage.vue'), selector: '.remove-button', reason: '旧#73 の1〜8 に無い役割（削除のボタンの赤い文字）' },
    { file: join('src', 'pages', 'CardSettingPage.vue'), selector: '.remove-button:enabled', reason: '旧#73 の1〜8 に無い役割（削除のボタンの赤い文字）' },
  ]

  it('背景の無い赤い文字は、base.css の .error-text と、理由の付いた一覧のものだけ（12px やふつうの太さの理由の文を残さない）', () => {
    const found = RULES.filter((rule) => hasDeclaration(rule, 'color: var(--red-text)') && !rule.declarations.some((declaration) => declaration.prop.startsWith('background')))
    expect(copiesOutside(found, BASE_CSS, ALLOWED_RED)).toEqual([])
    expect(staleAllowed(found, ALLOWED_RED)).toEqual([])
    for (const allowed of ALLOWED_RED) expect(allowed.reason).toMatch(/^旧#73/)
  })
})

describe('開く一覧（旧#73 の5）の、同じ枠の写し', () => {
  it('空色・8px の一覧の枠は、base.css にだけある', () => {
    const found = RULES.filter((rule) => hasAll(rule, POPUP_FRAME))
    expect(copiesOutside(found, BASE_CSS)).toEqual([])
    expect(filesOf(found)).toEqual([BASE_CSS])
  })
})

// 画面のファイル（src/pages/）のスタイルには、並べ方と幅だけを書く（CLAUDE.md「画面の部品」、Issue 旧#73 の8）。
// 欄・ボタンを指すルールに、枠・色・余白・文字の大きさを書いたら落とす。
// 欄・ボタンを指すルール: セレクタの最後の要素（:has() などの中は除く）が、button・input・select・textarea か .b か、
// template でそれらの要素に付けたクラスを持つもの。部品のタグに書いたクラスは、その部品のルートが欄・ボタンのとき（DateInput など）に、
// ルートの要素に付くので同じに見る。ルートが欄・ボタンでない部品に渡したクラスは見ない。
const FIELD_TAGS = ['button', 'input', 'select', 'textarea']
const FIELD_STYLE_PROP = /^(border|outline|background|padding)(-|$)|^color$|^font-size$/

// template の素の解析木（compiler-sfc の parse の結果）のうち、ここで読む所だけ
type TemplateProp = { type: number; name: string; value?: { content: string }; arg?: { content?: string }; exp?: { content?: string } }
type TemplateNode = { type: number; tag?: string; props?: TemplateProp[]; children?: TemplateNode[] }
const ELEMENT_NODE = 1
const ATTRIBUTE_PROP = 6
const DIRECTIVE_PROP = 7

function templateRootOf(file: string, source: string): TemplateNode | undefined {
  return parse(source, { filename: file }).descriptor.template?.ast as unknown as TemplateNode | undefined
}

// template の最上位の要素（v-if・v-else で分かれるものを含む）に、欄・ボタンのタグがある部品の名前。
// 名前を手で並べず、部品のソースから求める（部品が増えても漏れないため）
type ComponentSource = { name: string; source: string }

function fieldRootComponentsOf(components: readonly ComponentSource[]): Set<string> {
  const hasFieldRoot = ({ name, source }: ComponentSource): boolean =>
    (templateRootOf(`${name}.vue`, source)?.children ?? []).some((child) => child.type === ELEMENT_NODE && child.tag !== undefined && FIELD_TAGS.includes(child.tag))
  return new Set(components.filter(hasFieldRoot).map((component) => component.name))
}

// 欄・ボタンの要素と、ルートが欄・ボタンの部品に付けたクラス（class と :class の文字列・オブジェクトの名前）
function fieldClassesOf(node: TemplateNode | undefined, fieldRootComponents: Set<string>): Set<string> {
  const classes = new Set<string>()
  const walk = (current: TemplateNode): void => {
    if (current.type === ELEMENT_NODE && current.tag !== undefined && (FIELD_TAGS.includes(current.tag) || fieldRootComponents.has(current.tag))) {
      for (const prop of current.props ?? []) {
        if (prop.type === ATTRIBUTE_PROP && prop.name === 'class') prop.value?.content.split(/\s+/).filter(Boolean).forEach((name) => classes.add(name))
        if (prop.type === DIRECTIVE_PROP && prop.arg?.content === 'class') {
          for (const match of (prop.exp?.content ?? '').matchAll(/'([\w-]+)'|([\w-]+)\s*:/g)) classes.add(match[1] ?? match[2])
        }
      }
    }
    current.children?.forEach(walk)
  }
  if (node !== undefined) walk(node)
  return classes
}

type FieldStyle = { file: string; selector: string; props: string[] }

function isFieldSelector(selector: string, fieldClasses: Set<string>): boolean {
  const subject = (selector.split(/\s*[\s>+~]\s*/).pop() ?? '').replace(/:(has|not|where|is)\([^)]*\)/g, '')
  const tag = subject.match(/^[a-z]+/)?.[0]
  const classes = Array.from(subject.matchAll(/\.([\w-]+)/g), (match) => match[1])
  return (tag !== undefined && FIELD_TAGS.includes(tag)) || classes.some((name) => name === 'b' || fieldClasses.has(name))
}

function findFieldStyles(file: string, source: string, fieldRootComponents: Set<string>): FieldStyle[] {
  const { descriptor } = parse(source, { filename: file })
  const fieldClasses = fieldClassesOf(templateRootOf(file, source), fieldRootComponents)
  const rules = parseRules(file, descriptor.styles.map((style) => style.content).join('\n'))
  return rules.flatMap((rule) =>
    rule.selector
      .split(',')
      .map((selector) => selector.trim())
      .filter((selector) => isFieldSelector(selector, fieldClasses))
      .map((selector) => ({ file, selector, props: rule.declarations.map((declaration) => declaration.prop).filter((prop) => FIELD_STYLE_PROP.test(prop)) }))
      .filter((style) => style.props.length > 0),
  )
}

// 今残っている、画面の欄・ボタンのスタイル。理由は Issue 旧#73 の項目で書く。
// 入力欄は 旧#73 の「決まったこと」で形が2つに決まったので、例外（仕訳を検索の欄）のほかは残さない。1〜8 に無い役割は、別に部品を決めるまで残す
type AllowedFieldStyle = FieldStyle & { reason: string }
const REASON_SMALL_BUTTON = '旧#73 の1〜8 に無い役割（小さいボタンの余白と文字の大きさ）'
const REASON_REMOVE_BUTTON = '旧#73 の1〜8 に無い役割（削除のボタンの赤い文字）'
const REASON_TAB = '旧#73 の1〜8 に無い役割（選んでいるタブの紫）'
const REASON_ROW_ENTRY = '旧#73 の1〜8 に無い役割（行の入り口の、透明なボタン）'
const REASON_LIST_ITEM = '旧#73 の1〜8 に無い役割（一覧の項目のボタン）'
const REASON_START_CARD = '旧#73 の1〜8 に無い役割（はじめの画面の、帳簿のカードのボタン）'
const page = (name: string) => join('src', 'pages', name)
const ALLOWED_FIELD_STYLES: AllowedFieldStyle[] = [
  { file: page('AssetsPage.vue'), selector: '.edit', props: ['padding'], reason: REASON_SMALL_BUTTON },
  { file: page('AssetsPage.vue'), selector: '.remove-button', props: ['color'], reason: REASON_REMOVE_BUTTON },
  { file: page('CardPage.vue'), selector: '.tabs > .selected', props: ['background', 'border-color', 'color'], reason: REASON_TAB },
  { file: page('CardPage.vue'), selector: '.setting-button', props: ['font-size'], reason: REASON_SMALL_BUTTON },
  { file: page('CardPage.vue'), selector: '.row-entry', props: ['padding', 'border', 'background', 'color'], reason: REASON_ROW_ENTRY },
  {
    file: page('CardPage.vue'),
    selector: '.journal-row.selected',
    props: ['background'],
    reason: '仕訳の行（div）の、選んでいる色。同じ名前のクラス（selected）をタブのボタンにも付けるので当たる',
  },
  { file: page('CardSettingPage.vue'), selector: '.back', props: ['padding'], reason: REASON_SMALL_BUTTON },
  { file: page('CardSettingPage.vue'), selector: '.item', props: ['border-color', 'padding'], reason: REASON_LIST_ITEM },
  { file: page('CardSettingPage.vue'), selector: '.item.current', props: ['background', 'color'], reason: REASON_LIST_ITEM },
  { file: page('CardSettingPage.vue'), selector: '.remove-button:enabled', props: ['color'], reason: REASON_REMOVE_BUTTON },
  { file: page('CashbookPage.vue'), selector: '.row-entry', props: ['padding', 'border', 'background', 'color'], reason: REASON_ROW_ENTRY },
  { file: page('GeneralLedgerPage.vue'), selector: '.account', props: ['border-color'], reason: REASON_LIST_ITEM },
  { file: page('GeneralLedgerPage.vue'), selector: ".account[aria-current='true']", props: ['background', 'color'], reason: REASON_LIST_ITEM },
  { file: page('JournalSearchPage.vue'), selector: '.query', props: ['padding', 'border', 'border-radius'], reason: '旧#73 の1 の例外（仕訳を検索の欄は、空色の 2px の枠のまま。理由は要件定義）' },
  { file: page('PrintPage.vue'), selector: '.back', props: ['padding'], reason: REASON_SMALL_BUTTON },
  { file: page('PrintPage.vue'), selector: '.step', props: ['padding'], reason: REASON_SMALL_BUTTON },
  { file: page('ProceduresPage.vue'), selector: '.past', props: ['padding', 'border', 'border-radius', 'background', 'color'], reason: REASON_LIST_ITEM },
  { file: page('ProceduresPage.vue'), selector: '.past:hover:enabled', props: ['background'], reason: REASON_LIST_ITEM },
  { file: page('ProceduresPage.vue'), selector: ".past[aria-pressed='true']", props: ['background', 'color'], reason: REASON_LIST_ITEM },
  { file: page('ProceduresPage.vue'), selector: ".past[aria-pressed='true']:hover:enabled", props: ['background', 'color'], reason: REASON_LIST_ITEM },
  { file: page('ProceduresPage.vue'), selector: '.past:disabled', props: ['color'], reason: REASON_LIST_ITEM },
  { file: page('StartPage.vue'), selector: '.pf', props: ['padding', 'color'], reason: REASON_START_CARD },
  { file: page('StartPage.vue'), selector: '.pf:hover', props: ['border-color', 'background'], reason: REASON_START_CARD },
  { file: page('StartPage.vue'), selector: '.new', props: ['border-color', 'color'], reason: REASON_START_CARD },
  {
    file: page('StartPage.vue'),
    selector: '.guide-mark',
    props: ['padding', 'border', 'border-radius', 'background', 'color', 'font-size'],
    reason: '旧#73 の1〜8 に無い役割（開けない帳簿の直し方を開く、丸い「?」）',
  },
  { file: page('StartPage.vue'), selector: '.guide-mark:focus', props: ['outline-color', 'outline-offset'], reason: '旧#73 の1〜8 に無い役割（赤い行の中の「?」。フォーカスの枠を紫にしない）' },
  { file: page('TransferVoucherPage.vue'), selector: '.step', props: ['padding'], reason: REASON_SMALL_BUTTON },
  { file: page('TransferVoucherPage.vue'), selector: '.choose', props: ['padding', 'border-color'], reason: REASON_SMALL_BUTTON },
  { file: page('TransferVoucherPage.vue'), selector: '.small', props: ['padding', 'font-size'], reason: REASON_SMALL_BUTTON },
  { file: page('UsagePage.vue'), selector: '.toc-item', props: ['padding', 'border', 'border-radius', 'background', 'color'], reason: REASON_LIST_ITEM },
  { file: page('UsagePage.vue'), selector: '.toc-item:hover', props: ['background'], reason: REASON_LIST_ITEM },
  { file: page('UsagePage.vue'), selector: '.toc-item:focus', props: ['outline-color'], reason: REASON_LIST_ITEM },
  { file: page('UsagePage.vue'), selector: '.toc-item.on', props: ['background', 'color'], reason: REASON_LIST_ITEM },
]

describe('画面のファイルの、欄・ボタンのスタイル（旧#73 の8）', () => {
  const PAGES_DIR = join(SRC_DIR, 'pages')
  const FIELD_ROOT_COMPONENTS = fieldRootComponentsOf(
    listFiles(join(SRC_DIR, 'components'), ['.vue']).map((path) => ({ name: basename(path, '.vue'), source: readFileSync(path, 'utf8') })),
  )

  it('今残っているものは、理由の付いた一覧とぴったり同じ（増えても、無くなっても落とす）', () => {
    const files = listFiles(PAGES_DIR, ['.vue'])
    // 0件のまま通らないよう、画面のファイルを全部読む
    expect(files.length).toBeGreaterThanOrEqual(20)
    const found = files.flatMap((path) => findFieldStyles(relative(ROOT_DIR, path), readFileSync(path, 'utf8'), FIELD_ROOT_COMPONENTS))
    const describeStyle = (style: FieldStyle) => `${style.file} ${style.selector} { ${style.props.join(', ')} }`
    expect(found.map(describeStyle)).toEqual(ALLOWED_FIELD_STYLES.map(describeStyle))
    for (const allowed of ALLOWED_FIELD_STYLES) expect(allowed.reason, describeStyle(allowed)).toMatch(/^(旧#73|仕訳の行)/)
  })

  it.each([
    ['ボタン（.b）の余白', '<template><button class="b go">押す</button></template><style scoped>.go { padding: 0 4px }</style>', ['.go { padding }']],
    ['欄のタグの枠', '<template><div /></template><style scoped>.row input { border: 0 }</style>', ['.row input { border }']],
    [':class で付けたクラスの色', `<template><input :class="{ 'is-wide': true }" /></template><style scoped>.is-wide { color: red }</style>`, ['.is-wide { color }']],
    ['@media の中の文字の大きさ', '<template><select class="pick" /></template><style scoped>@media (min-width: 1px) { .pick { font-size: 12px } }</style>', ['.pick { font-size }']],
  ])('%s を見つける', (_label, source, expected) => {
    expect(findFieldStyles('x.vue', source, FIELD_ROOT_COMPONENTS).map((style) => `${style.selector} { ${style.props.join(', ')} }`)).toEqual(expected)
  })

  it.each([
    ['欄・ボタンの幅と並べ方', '<template><input class="name" /></template><style scoped>.name { width: 120px; margin-top: 4px; display: block }</style>'],
    ['欄・ボタンを包む要素の余白', '<template><div class="head"><button class="b">押す</button></div></template><style scoped>.head { padding: 8px }</style>'],
    [':has() の中だけに欄のクラスがあるルール', '<template><li class="row"><button class="open" /></li></template><style scoped>.row:has(.open:hover) { background: red }</style>'],
  ])('%s は見つけない', (_label, source) => {
    expect(findFieldStyles('x.vue', source, FIELD_ROOT_COMPONENTS)).toEqual([])
  })

  // 同じクラスの名前でも、渡す先の部品のルートが欄・ボタンかで分かれる
  const PAGE_PASSING_CLASS = '<template><FakePart class="when" /></template><style scoped>.when:focus { border-color: red }</style>'

  it('ルートが欄の部品に渡したクラスの枠の色を見つける', () => {
    const components = fieldRootComponentsOf([{ name: 'FakePart', source: '<template><input /></template>' }])
    expect(findFieldStyles('x.vue', PAGE_PASSING_CLASS, components)).toEqual([{ file: 'x.vue', selector: '.when:focus', props: ['border-color'] }])
  })

  it('ルートが欄でない部品に渡した同じクラスは見つけない', () => {
    const components = fieldRootComponentsOf([{ name: 'FakePart', source: '<template><div><input /></div></template>' }])
    expect(findFieldStyles('x.vue', PAGE_PASSING_CLASS, components)).toEqual([])
  })
})

// Issue 旧#73 の「仮に決めたこと」の2。欄の角の丸みは、base.css の変数 --field-radius の1か所で決める
describe('欄の角の丸み（旧#73 の「仮に決めたこと」の2）の、決める所', () => {
  it('--field-radius を書くのは base.css の1か所だけで、値は 6px', () => {
    const found = RULES.filter((rule) => rule.declarations.some((declaration) => declaration.prop === '--field-radius'))
    expect(found.map((rule) => `${rule.file} ${rule.selector}`)).toEqual([`${BASE_CSS} :root`])
    expect(found[0].declarations.filter((declaration) => declaration.prop === '--field-radius').map((declaration) => declaration.value)).toEqual(['6px'])
  })
})

// Issue 旧#73 の「仮に決めたこと」の3（案D）。placeholder の見た目は、base.css の2つのルールで決める。
// 何を入れるかを示す文字は斜体なし・薄い色。入る予定の値（前の行の値など）は、predicted-value を付けた欄で、薄い斜体
describe('placeholder の見た目（旧#73 の「仮に決めたこと」の3）', () => {
  const PREDICTED = 'predicted-value'
  const placeholderRules = RULES.filter((rule) => /::placeholder\b/.test(rule.selector))
  const ruleOf = (selector: string): StyleRule | undefined =>
    placeholderRules.find((rule) => rule.file === BASE_CSS && rule.selector.split(',').map((item) => item.trim()).includes(selector))

  it('::placeholder のルールは base.css にだけある（画面や部品に、色・斜体を書かない）', () => {
    expect(placeholderRules.length).toBeGreaterThan(0)
    expect(copiesOutside(placeholderRules, BASE_CSS)).toEqual([])
  })

  it('何を入れるかを示す文字（input・textarea の placeholder）は、斜体なしの --gray-predicted', () => {
    for (const selector of ['input::placeholder', 'textarea::placeholder']) {
      const rule = ruleOf(selector)
      expect(rule, selector).toBeDefined()
      expect(hasAll(rule as StyleRule, ['color: var(--gray-predicted)', 'font-style: normal']), selector).toBe(true)
    }
  })

  it('入る予定の値（.predicted-value の placeholder）は、斜体。斜体にするルールはこれだけ', () => {
    const rule = ruleOf(`.${PREDICTED}::placeholder`)
    expect(rule).toBeDefined()
    expect(hasDeclaration(rule as StyleRule, 'font-style: italic')).toBe(true)
    const italic = placeholderRules.filter((item) => hasDeclaration(item, 'font-style: italic')).map(keyOf)
    expect(italic).toEqual([keyOf(rule as StyleRule)])
  })

  // template で placeholder を付けた要素（静的な placeholder と :placeholder）。ファイル・文言・predicted-value の有無。
  // text は静的な placeholder の文言。:placeholder（値は実行時に決まる）は null
  type PlaceholderUse = { file: string; text: string | null; isPredicted: boolean }

  function placeholderUsesOf(file: string, source: string): PlaceholderUse[] {
    const uses: PlaceholderUse[] = []
    const walk = (node: TemplateNode): void => {
      if (node.type === ELEMENT_NODE) {
        const props = node.props ?? []
        const staticText = props.find((prop) => prop.type === ATTRIBUTE_PROP && prop.name === 'placeholder')?.value?.content
        const isBound = props.some((prop) => prop.type === DIRECTIVE_PROP && prop.name === 'bind' && prop.arg?.content === 'placeholder')
        if (staticText !== undefined || isBound) {
          const classes = fieldClassesOf({ ...node, children: [] }, new Set([node.tag ?? '']))
          uses.push({ file, text: staticText ?? null, isPredicted: classes.has(PREDICTED) })
        }
      }
      node.children?.forEach(walk)
    }
    const root = templateRootOf(file, source)
    if (root !== undefined) walk(root)
    return uses
  }

  const component = (name: string) => join('src', 'components', name)
  // grep で洗い出した、placeholder を使う所の全部。入る予定の値（isPredicted）は、前の行の値と開始残高の「0」
  const EXPECTED_USES: PlaceholderUse[] = [
    { file: page('AccountsPage.vue'), text: '補助科目を追加', isPredicted: false },
    { file: page('AccountsPage.vue'), text: 'KANA', isPredicted: false },
    { file: page('AccountsPage.vue'), text: '0', isPredicted: true },
    { file: page('AccountsPage.vue'), text: '補助科目を追加', isPredicted: false },
    { file: page('AccountsPage.vue'), text: 'KANA', isPredicted: false },
    { file: page('AccountsPage.vue'), text: '0', isPredicted: true },
    { file: page('AccountsPage.vue'), text: '勘定科目を追加', isPredicted: false },
    { file: page('AccountsPage.vue'), text: 'KANA', isPredicted: false },
    { file: page('AccountsPage.vue'), text: '0', isPredicted: true },
    { file: page('AccountsPage.vue'), text: '勘定科目を追加', isPredicted: false },
    { file: page('AccountsPage.vue'), text: 'KANA', isPredicted: false },
    { file: page('AccountsPage.vue'), text: '0', isPredicted: true },
    { file: component('CandidateAddForm.vue'), text: '名前', isPredicted: false },
    { file: component('CandidateAddForm.vue'), text: 'KANA（入力用）', isPredicted: false },
    { file: component('CandidateInput.vue'), text: null, isPredicted: true },
    { file: component('DateInput.vue'), text: null, isPredicted: true },
    { file: page('GeneralLedgerPage.vue'), text: '名称・KANA', isPredicted: false },
    { file: page('ProceduresPage.vue'), text: '例: 事務所のパソコン', isPredicted: false },
    { file: page('YearsPage.vue'), text: 'メモを書く', isPredicted: false },
  ]

  it('placeholder を使う所は、上の一覧とぴったり同じで、入る予定の値の欄にだけ predicted-value が付く', () => {
    const found = listFiles(SRC_DIR, ['.vue'])
      .sort()
      .flatMap((path) => placeholderUsesOf(relative(ROOT_DIR, path), readFileSync(path, 'utf8')))
    const sortKey = (use: PlaceholderUse) => use.file
    const sorted = (uses: PlaceholderUse[]) => [...uses].sort((a, b) => sortKey(a).localeCompare(sortKey(b)))
    expect(sorted(found)).toEqual(sorted(EXPECTED_USES))
  })
})
