import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parse } from 'vue/compiler-sfc'
import { describe, expect, it } from 'vitest'

// Issue 旧#73「決まったこと」の1（入力欄の枠）・2（エラーの文の大きさと太さ）・5（開く一覧と小窓の枠）。
// base.css と部品・画面の <style> から、要素に当たる宣言を詳細度と順で重ね、状態ごとの枠の見え方と、枠＋余白の幅を求める。
// 枠を何で描くか（border・box-shadow・outline）は決めず、欄の外の端から内へ 1px ずつの色で比べる。

type State = 'focus' | 'hover' | 'disabled'
type Target = { tag: string; classes: string[]; attrs?: Record<string, string>; states?: State[] }
type Declaration = { prop: string; value: string; isImportant: boolean }
type Rule = { selector: string; declarations: Declaration[]; isScoped: boolean; order: number }
type Specificity = [number, number, number]

function read(path: string): string {
  return readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), 'utf8')
}

// ---- CSS を読む ----

function parseCss(css: string, isScoped: boolean, startOrder: number): Rule[] {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '')
  return Array.from(withoutComments.matchAll(/([^{}]+)\{([^{}]*)\}/g)).flatMap((match, index) =>
    splitTopLevel(match[1].trim().replace(/\s+/g, ' '), ',').map((selector) => ({
      selector: selector.trim(),
      isScoped,
      order: startOrder + index,
      declarations: match[2]
        .split(';')
        .map((text) => text.trim())
        .filter((text) => text.includes(':'))
        .map((text) => {
          const colon = text.indexOf(':')
          const raw = text.slice(colon + 1).trim().replace(/\s+/g, ' ')
          return { prop: text.slice(0, colon).trim(), value: raw.replace(/\s*!important$/, ''), isImportant: /!important$/.test(raw) }
        }),
    })),
  )
}

function stylesOf(file: string): Rule[] {
  if (file.endsWith('.css')) return parseCss(read(file), false, 0)
  return parse(read(file), { filename: file }).descriptor.styles.flatMap((style, index) => parseCss(style.content, style.scoped === true, (index + 1) * 100000))
}

// 括弧・角括弧・引用符の外で区切る
function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = []
  let depth = 0
  let quote: string | null = null
  let current = ''
  for (const char of text) {
    if (quote !== null) {
      if (char === quote) quote = null
    } else if (char === "'" || char === '"') quote = char
    else if (char === '(' || char === '[') depth += 1
    else if (char === ')' || char === ']') depth -= 1
    else if (depth === 0 && char === separator) {
      parts.push(current)
      current = ''
      continue
    }
    current += char
  }
  parts.push(current)
  return parts
}

// ---- セレクタが要素に当たるか ----

type Token =
  | { kind: 'tag'; name: string }
  | { kind: 'universal' }
  | { kind: 'class'; name: string }
  | { kind: 'id'; name: string }
  | { kind: 'attr'; name: string; op?: string; value?: string }
  | { kind: 'pseudo'; name: string; arg?: string }
  | { kind: 'pseudo-element'; name: string }

function readParenthesized(text: string, start: number): { arg: string; end: number } {
  let depth = 0
  for (let index = start; index < text.length; index += 1) {
    if (text[index] === '(') depth += 1
    if (text[index] === ')') {
      depth -= 1
      if (depth === 0) return { arg: text.slice(start + 1, index), end: index + 1 }
    }
  }
  throw new Error(`括弧が閉じていない: ${text}`)
}

// 組み合わせ（空白・>・+・~）のある複合セレクタは null（このテストの要素は、親との組み合わせを持たない）
function tokenize(compound: string): Token[] | null {
  const tokens: Token[] = []
  let index = 0
  const text = compound.trim()
  while (index < text.length) {
    const rest = text.slice(index)
    let match: RegExpMatchArray | null
    if (/^[\s>+~]/.test(rest)) return null
    if (rest.startsWith('*')) {
      tokens.push({ kind: 'universal' })
      index += 1
    } else if ((match = rest.match(/^[a-zA-Z][\w-]*/))) {
      tokens.push({ kind: 'tag', name: match[0].toLowerCase() })
      index += match[0].length
    } else if ((match = rest.match(/^\.([\w-]+)/))) {
      tokens.push({ kind: 'class', name: match[1] })
      index += match[0].length
    } else if ((match = rest.match(/^#([\w-]+)/))) {
      tokens.push({ kind: 'id', name: match[1] })
      index += match[0].length
    } else if (rest.startsWith('[')) {
      const end = rest.indexOf(']')
      const body = rest.slice(1, end)
      const attr = body.match(/^\s*([\w-]+)\s*(?:([~|^$*]?=)\s*(['"]?)(.*?)\3)?\s*$/)
      if (!attr) throw new Error(`読めない属性セレクタ: ${rest}`)
      tokens.push({ kind: 'attr', name: attr[1], op: attr[2], value: attr[4] })
      index += end + 1
    } else if ((match = rest.match(/^::([\w-]+)/))) {
      tokens.push({ kind: 'pseudo-element', name: match[1] })
      index += match[0].length
      if (text[index] === '(') index = readParenthesized(text, index).end
    } else if ((match = rest.match(/^:([\w-]+)/))) {
      index += match[0].length
      if (text[index] === '(') {
        const { arg, end } = readParenthesized(text, index)
        tokens.push({ kind: 'pseudo', name: match[1], arg })
        index = end
      } else tokens.push({ kind: 'pseudo', name: match[1] })
    } else throw new Error(`読めないセレクタ: ${compound}`)
  }
  return tokens
}

const FORM_TAGS = ['input', 'select', 'textarea', 'button']

function matchesList(list: string, target: Target): boolean {
  return splitTopLevel(list, ',').some((selector) => matches(selector, target))
}

function matches(selector: string, target: Target): boolean {
  const tokens = tokenize(selector)
  if (tokens === null) return false
  const states = target.states ?? []
  return tokens.every((token) => {
    switch (token.kind) {
      case 'universal':
        return true
      case 'tag':
        return token.name === target.tag
      case 'class':
        return target.classes.includes(token.name)
      case 'id':
        return false
      case 'attr': {
        const value = target.attrs?.[token.name]
        if (value === undefined) return false
        if (token.op === undefined) return true
        if (token.op === '=') return value === token.value
        if (token.op === '~=') return value.split(/\s+/).includes(token.value ?? '')
        return false
      }
      case 'pseudo-element':
        // ::placeholder などは、要素そのものの枠には当たらない
        return false
      case 'pseudo':
        switch (token.name) {
          case 'focus':
          case 'focus-visible':
          case 'focus-within':
            return states.includes('focus')
          case 'hover':
            return states.includes('hover')
          case 'disabled':
            return states.includes('disabled')
          case 'enabled':
            return FORM_TAGS.includes(target.tag) && !states.includes('disabled')
          case 'not':
            return !matchesList(token.arg ?? '', target)
          case 'is':
          case 'where':
          case 'slotted':
          case 'deep':
          case 'global':
            return matchesList(token.arg ?? '', target)
          default:
            // :has()・:placeholder-shown・:first-child など、このテストの要素の状態に無いもの
            return false
        }
    }
  })
}

function specificityOf(selector: string): Specificity {
  const tokens = tokenize(selector) ?? []
  const result: Specificity = [0, 0, 0]
  const add = (other: Specificity) => other.forEach((value, index) => (result[index] += value))
  const maxOf = (list: string): Specificity =>
    splitTopLevel(list, ',')
      .map((item) => specificityOf(item))
      .reduce((max, item) => (compare(item, max) > 0 ? item : max), [0, 0, 0] as Specificity)
  for (const token of tokens) {
    if (token.kind === 'id') result[0] += 1
    else if (token.kind === 'class' || token.kind === 'attr') result[1] += 1
    else if (token.kind === 'tag' || token.kind === 'pseudo-element') result[2] += 1
    else if (token.kind === 'pseudo') {
      if (token.name === 'where') continue
      if (['is', 'not', 'has', 'slotted', 'deep', 'global'].includes(token.name)) add(maxOf(token.arg ?? ''))
      else result[1] += 1
    }
  }
  return result
}

function compare(a: Specificity, b: Specificity): number {
  for (let index = 0; index < 3; index += 1) if (a[index] !== b[index]) return a[index] - b[index]
  return 0
}

// ---- 一括指定を個別の指定に開く ----

const SIDES = ['top', 'right', 'bottom', 'left'] as const
const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'] as const
const BORDER_STYLES = ['none', 'hidden', 'solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'inset', 'outset']

function words(value: string): string[] {
  return splitTopLevel(value, ' ').filter(Boolean)
}

function isWidth(word: string): boolean {
  return /^-?(\d*\.)?\d+(px)?$/.test(word) || ['thin', 'medium', 'thick'].includes(word)
}

function fourValues(value: string): string[] {
  const [a, b = a, c = a, d = b] = words(value)
  return [a, b, c, d]
}

function borderParts(value: string): { width: string; style: string; color: string } {
  const parts = { width: 'medium', style: 'none', color: 'currentcolor' }
  for (const word of words(value)) {
    if (isWidth(word)) parts.width = word
    else if (BORDER_STYLES.includes(word)) parts.style = word
    else parts.color = word
  }
  return parts
}

function expand(prop: string, value: string): [string, string][] {
  if (prop === 'border') return SIDES.flatMap((side) => expand(`border-${side}`, value))
  const side = prop.match(/^border-(top|right|bottom|left)$/)
  if (side) {
    const parts = borderParts(value)
    return [
      [`${prop}-width`, parts.width],
      [`${prop}-style`, parts.style],
      [`${prop}-color`, parts.color],
    ]
  }
  const sideless = prop.match(/^border-(width|style|color)$/)
  if (sideless) return fourValues(value).map((item, index) => [`border-${SIDES[index]}-${sideless[1]}`, item])
  if (prop === 'border-radius') return fourValues(value.split('/')[0].trim()).map((item, index) => [`border-${CORNERS[index]}-radius`, item])
  if (prop === 'padding') return fourValues(value).map((item, index) => [`padding-${SIDES[index]}`, item])
  if (prop === 'outline') {
    const parts = borderParts(value)
    return [
      ['outline-width', parts.width],
      ['outline-style', parts.style],
      ['outline-color', parts.color],
    ]
  }
  if (prop === 'font') return value === 'inherit' ? [['font-size', 'inherit'], ['font-weight', 'inherit']] : []
  return [[prop, value]]
}

type Computed = Map<string, string>

// 要素に当たる宣言を、!important・詳細度・順で重ねる。scoped の <style> は、Vue が最後に属性セレクタを足すので、詳細度を1つ上げる
function computedStyleOf(target: Target, rules: readonly Rule[]): Computed {
  type Winner = { value: string; isImportant: boolean; specificity: Specificity; order: number }
  const winners = new Map<string, Winner>()
  for (const rule of rules) {
    if (!matches(rule.selector, target)) continue
    const specificity = specificityOf(rule.selector)
    if (rule.isScoped) specificity[1] += 1
    for (const declaration of rule.declarations) {
      for (const [prop, value] of expand(declaration.prop, declaration.value)) {
        const current = winners.get(prop)
        const candidate: Winner = { value, isImportant: declaration.isImportant, specificity, order: rule.order }
        const isStronger =
          current === undefined ||
          (candidate.isImportant !== current.isImportant
            ? candidate.isImportant
            : compare(candidate.specificity, current.specificity) > 0 || (compare(candidate.specificity, current.specificity) === 0 && candidate.order >= current.order))
        if (isStronger) winners.set(prop, candidate)
      }
    }
  }
  return new Map(Array.from(winners, ([prop, winner]) => [prop, winner.value]))
}

function px(value: string | undefined): number {
  if (value === undefined) return 0
  if (value === 'thin') return 1
  if (value === 'medium') return 3
  if (value === 'thick') return 5
  const match = value.match(/^(-?(?:\d*\.)?\d+)(px)?$/)
  if (!match) throw new Error(`px で読めない値: ${value}`)
  return Number(match[1])
}

// ---- 枠の見え方 ----

type Pixel = { at: number; color: string }

function colorOf(style: Computed, value: string | undefined): string {
  if (value === undefined || value === 'currentcolor') return style.get('color') ?? 'currentcolor'
  return value
}

function borderWidthOf(style: Computed, side: (typeof SIDES)[number]): number {
  const borderStyle = style.get(`border-${side}-style`) ?? 'none'
  return borderStyle === 'none' || borderStyle === 'hidden' ? 0 : px(style.get(`border-${side}-width`))
}

// 欄の外の端を 0 として、内へ 1px ずつ（負の数は欄の外）の色。上の辺と左の辺で見る
function framePixels(style: Computed, side: 'top' | 'left'): Pixel[] {
  const painted = new Map<number, string>()
  const paint = (from: number, to: number, color: string) => {
    if (color === 'transparent') return
    for (let at = from; at < to; at += 1) painted.set(at, color)
  }
  const borderWidth = borderWidthOf(style, side)
  // 内側の影（box-shadow の inset）は、枠の内側に、リストの後ろのものから描く
  const shadows = splitTopLevel(style.get('box-shadow') ?? 'none', ',')
    .map((item) => item.trim())
    .filter((item) => item !== 'none' && item !== '')
  for (const shadow of [...shadows].reverse()) {
    const parts = words(shadow)
    const isInset = parts.includes('inset')
    const lengths = parts.filter((word) => word !== 'inset' && isWidth(word)).map(px)
    const color = parts.filter((word) => word !== 'inset' && !isWidth(word)).join(' ')
    const [x = 0, y = 0, blur = 0, spread = 0] = lengths
    if (x !== 0 || y !== 0 || blur !== 0) throw new Error(`ずらし・ぼかしのある影は読まない: ${shadow}`)
    if (isInset) paint(borderWidth, borderWidth + spread, colorOf(style, color || undefined))
    else paint(-spread, 0, colorOf(style, color || undefined))
  }
  paint(0, borderWidth, colorOf(style, style.get(`border-${side}-color`)))
  const outlineStyle = style.get('outline-style') ?? 'none'
  if (outlineStyle !== 'none') {
    const width = px(style.get('outline-width') ?? 'medium')
    const offset = px(style.get('outline-offset') ?? '0')
    paint(-offset - width, -offset, colorOf(style, style.get('outline-color')))
  }
  return Array.from(painted, ([at, color]) => ({ at, color })).sort((a, b) => a.at - b.at)
}

function ring(width: number, color: string): Pixel[] {
  return Array.from({ length: width }, (_, at) => ({ at, color }))
}

// 文字の位置を決める、欄の外の端から中身までの幅（枠＋余白）
function insetOf(style: Computed): { top: number; left: number } {
  return {
    top: borderWidthOf(style, 'top') + px(style.get('padding-top')),
    left: borderWidthOf(style, 'left') + px(style.get('padding-left')),
  }
}

const BASE_RULES = stylesOf('src/styles/base.css')

function rulesWith(file: string): Rule[] {
  return [...BASE_RULES, ...stylesOf(file)]
}

const GRAY = 'var(--gray-control-border)'
const BLUE = 'var(--sky-dark)'
const RED = 'var(--red-mid)'
const ERROR_ATTRS = { 'aria-invalid': 'true' }

function withState(target: Target, state: 'plain' | 'focus' | 'error' | 'focus-error'): Target {
  const hasError = state === 'error' || state === 'focus-error'
  return {
    ...target,
    classes: hasError ? [...target.classes, 'has-error'] : target.classes,
    attrs: hasError ? { ...target.attrs, ...ERROR_ATTRS } : target.attrs,
    states: state === 'focus' || state === 'focus-error' ? ['focus'] : [],
  }
}

describe('このテストの CSS の読み取り', () => {
  it('詳細度と順で重ね、scoped の <style> は詳細度を1つ上げる', () => {
    const rules = [...parseCss('.a { padding: 1px } .a:focus { padding: 2px }', false, 0), ...parseCss('.a { padding: 3px }', true, 10)]
    expect(computedStyleOf({ tag: 'input', classes: ['a'] }, rules).get('padding-top')).toBe('3px')
    expect(computedStyleOf({ tag: 'input', classes: ['a'], states: ['focus'] }, rules.slice(0, 2)).get('padding-top')).toBe('2px')
  })

  it('枠・内側の影・内側に引いた outline を、外の端から内への色にする', () => {
    const rules = parseCss('.x { border: 1px solid gray; box-shadow: inset 0 0 0 1px red } .x:focus { outline: 2px solid blue; outline-offset: -2px }', false, 0)
    expect(framePixels(computedStyleOf({ tag: 'input', classes: ['x'] }, rules), 'top')).toEqual([
      { at: 0, color: 'gray' },
      { at: 1, color: 'red' },
    ])
    expect(framePixels(computedStyleOf({ tag: 'input', classes: ['x'], states: ['focus'] }, rules), 'top')).toEqual(ring(2, 'blue'))
  })

  it('外側の影と outline は、欄の外（負の位置）に出る', () => {
    const rules = parseCss('.x { border: 1px solid gray; box-shadow: 0 0 0 1px red }', false, 0)
    expect(framePixels(computedStyleOf({ tag: 'input', classes: ['x'] }, rules), 'top')).toEqual([
      { at: -1, color: 'red' },
      { at: 0, color: 'gray' },
    ])
  })
})

// 表の中の欄: 出納帳・振替伝票・カード・按分一括・補助科目を足す窓と、勘定科目・補助科目・摘要の一覧の行の欄。
// それ以外の欄: ブックマークの名前・事務手続の書類・カードの設定・資産管理台帳・印刷・はじめの画面など（.fi）
type Shape = { label: string; target: Target; inset: { top: number; left: number } }
// 今の .cell-input は枠 2px＋余白 3px 6px、.fi は枠 1px＋余白 6px 9px。枠の太さが変わっても、この幅（文字の位置）を変えない
const TABLE_INSET = { top: 5, left: 8 }
const OTHER_INSET = { top: 7, left: 10 }
const SHAPES: Shape[] = [
  { label: '表の中の欄（.cell-input）', target: { tag: 'input', classes: ['cell-input'] }, inset: TABLE_INSET },
  { label: '勘定科目・摘要の一覧の行の欄（.list-field）', target: { tag: 'input', classes: ['list-field'] }, inset: TABLE_INSET },
  { label: '勘定科目の一覧の行のプルダウン（.list-field）', target: { tag: 'select', classes: ['list-field'] }, inset: TABLE_INSET },
  { label: '表の外の欄（.fi）', target: { tag: 'input', classes: ['fi'] }, inset: OTHER_INSET },
  { label: '表の外のプルダウン（.fi）', target: { tag: 'select', classes: ['fi'] }, inset: OTHER_INSET },
  { label: '表の外の複数行の欄（事務手続の「その他」の textarea.fi）', target: { tag: 'textarea', classes: ['fi'] }, inset: OTHER_INSET },
  { label: '表の外に置いた日付の欄（.cell-input と .fi の両方）', target: { tag: 'input', classes: ['cell-input', 'fi'] }, inset: OTHER_INSET },
]

describe('入力欄の枠（旧#73 の1）', () => {
  describe.each(SHAPES)('$label', ({ target, inset }) => {
    const styleIn = (state: Parameters<typeof withState>[1]) => computedStyleOf(withState(target, state), BASE_RULES)

    it('ふだんは灰色の 1px', () => {
      expect(framePixels(styleIn('plain'), 'top')).toEqual(ring(1, GRAY))
      expect(framePixels(styleIn('plain'), 'left')).toEqual(ring(1, GRAY))
    })

    it('入力中は --sky-dark の 2px（欄の内側に描き、外へはみ出さない）', () => {
      expect(framePixels(styleIn('focus'), 'top')).toEqual(ring(2, BLUE))
      expect(framePixels(styleIn('focus'), 'left')).toEqual(ring(2, BLUE))
    })

    it('エラーは --red-mid の 2px（欄の内側に描き、外へはみ出さない）', () => {
      expect(framePixels(styleIn('error'), 'top')).toEqual(ring(2, RED))
      expect(framePixels(styleIn('error'), 'left')).toEqual(ring(2, RED))
    })

    it('エラーの欄に入っているときは、今と同じく入力中の青い枠を上に出す', () => {
      expect(framePixels(styleIn('focus-error'), 'top')).toEqual(ring(2, BLUE))
    })

    it('エラーの欄に入っているときは、青い枠の下に赤を描かない（角や縁に赤がにじまないように）', () => {
      const style = styleIn('focus-error')
      expect([...style.values()].filter((value) => value.includes(RED))).toEqual([])
    })

    it('枠＋余白の幅は、どの状態でも同じで、今の欄と同じ（欄の大きさと文字の位置が動かない）', () => {
      for (const state of ['plain', 'focus', 'error', 'focus-error'] as const) expect(insetOf(styleIn(state)), state).toEqual(inset)
    })
  })

  it('表の中の欄と表の外の欄の違いは、中の余白と高さだけ（枠の太さと色は同じ）', () => {
    for (const state of ['plain', 'focus', 'error'] as const) {
      const table = framePixels(computedStyleOf(withState({ tag: 'input', classes: ['cell-input'] }, state), BASE_RULES), 'top')
      const other = framePixels(computedStyleOf(withState({ tag: 'input', classes: ['fi'] }, state), BASE_RULES), 'top')
      expect(table, state).toEqual(other)
    }
  })
})

// Issue 旧#73 の「仮に決めたこと」の2。欄の角の丸みは、表の中の欄も表の外の欄も 6px で、base.css の変数 --field-radius の1か所で決める
const FIELD_RADIUS = 'var(--field-radius)'

// base.css の :root に書いた変数の値
function rootVariableOf(name: string): string[] {
  return BASE_RULES.filter((rule) => rule.selector === ':root').flatMap((rule) => rule.declarations.filter((declaration) => declaration.prop === name).map((declaration) => declaration.value))
}

function radiiOf(style: Computed): (string | undefined)[] {
  return CORNERS.map((corner) => style.get(`border-${corner}-radius`))
}

describe('欄の角の丸み（旧#73 の「仮に決めたこと」の2）', () => {
  it('base.css の :root に、--field-radius を 6px で1つだけ書く', () => {
    expect(rootVariableOf('--field-radius')).toEqual(['6px'])
  })

  describe.each(SHAPES)('$label', ({ target }) => {
    it.each(['plain', 'focus', 'error', 'focus-error'] as const)('%s のとき、4つの角を --field-radius で丸める', (state) => {
      expect(radiiOf(computedStyleOf(withState(target, state), BASE_RULES))).toEqual(CORNERS.map(() => FIELD_RADIUS))
    })
  })

  it('カードの引き落とし日（.pay-date）も、--field-radius で丸める（理由の有無で変わらない）', () => {
    const rules = rulesWith('src/components/CardRowEditor.vue')
    for (const classes of [['pay-date'], ['pay-date', 'has-error']]) {
      expect(radiiOf(computedStyleOf({ tag: 'button', classes }, rules)), classes.join('.')).toEqual(CORNERS.map(() => FIELD_RADIUS))
    }
  })

  it('仕訳を検索の欄（.query）も、--field-radius で丸める', () => {
    const style = computedStyleOf({ tag: 'input', classes: ['query'] }, rulesWith('src/pages/JournalSearchPage.vue'))
    expect(radiiOf(style)).toEqual(CORNERS.map(() => FIELD_RADIUS))
  })
})

describe('部品・画面が、表の中の欄の形で描く箱（旧#73 の1）', () => {
  it('振替伝票の空の行の、行に入るボタン（.line-entry.cell-input）は、表の中の欄と同じ枠と幅', () => {
    const style = computedStyleOf({ tag: 'button', classes: ['line-entry', 'cell-input', 'field-box'] }, rulesWith('src/components/TransferVoucherTable.vue'))
    expect(framePixels(style, 'top')).toEqual(ring(1, GRAY))
    expect(insetOf(style)).toEqual(TABLE_INSET)
  })

  it('振替伝票の空の行の、欄の箱（span.cell-input.field-box）は、表の中の欄と同じ枠と幅', () => {
    const style = computedStyleOf({ tag: 'span', classes: ['cell-input', 'field-box'] }, rulesWith('src/components/TransferVoucherTable.vue'))
    expect(framePixels(style, 'top')).toEqual(ring(1, GRAY))
    expect(insetOf(style)).toEqual(TABLE_INSET)
  })

  it.each([['src/pages/CashbookPage.vue'], ['src/pages/CardPage.vue']])('%s の、理由の出る欄の箱は、エラーの 2px の赤い枠で、幅は表の中の欄と同じ', (file) => {
    const style = computedStyleOf({ tag: 'span', classes: ['cell-input', 'has-error', 'field-box'] }, rulesWith(file))
    expect(framePixels(style, 'top')).toEqual(ring(2, RED))
    expect(insetOf(style)).toEqual(TABLE_INSET)
  })

  describe('カードの引き落とし日（押すと欄になるボタン .pay-date）', () => {
    const rules = rulesWith('src/components/CardRowEditor.vue')

    it('ふだんは枠を見せない（表の薄い文字のまま）', () => {
      expect(framePixels(computedStyleOf({ tag: 'button', classes: ['pay-date'] }, rules), 'top')).toEqual([])
    })

    it('理由が出ているときは、ほかの欄と同じ --red-mid の 2px の枠', () => {
      expect(framePixels(computedStyleOf({ tag: 'button', classes: ['pay-date', 'has-error'] }, rules), 'top')).toEqual(ring(2, RED))
    })

    it('枠＋余白の幅は、理由の有無で変わらず、表の中の欄と同じ', () => {
      expect(insetOf(computedStyleOf({ tag: 'button', classes: ['pay-date'] }, rules))).toEqual(TABLE_INSET)
      expect(insetOf(computedStyleOf({ tag: 'button', classes: ['pay-date', 'has-error'] }, rules))).toEqual(TABLE_INSET)
    })
  })
})

describe('仕訳を検索の欄（旧#73 の1 の例外）', () => {
  it('空色の 2px の枠のまま（ふだんも）', () => {
    const style = computedStyleOf({ tag: 'input', classes: ['query'] }, rulesWith('src/pages/JournalSearchPage.vue'))
    expect(framePixels(style, 'top')).toEqual(ring(2, BLUE))
  })
})

describe('エラーの文（旧#73 の2）', () => {
  it('赤い理由の文（.error-text）は、13px・500・--red-text', () => {
    const style = computedStyleOf({ tag: 'p', classes: ['error-text'] }, BASE_RULES)
    expect(style.get('font-size')).toBe('13px')
    expect(style.get('font-weight')).toBe('500')
    expect(style.get('color')).toBe('var(--red-text)')
  })
})

// ---- 開く一覧と小窓（旧#73 の5） ----

type TemplateProp = { type: number; name: string; value?: { content: string }; arg?: { content?: string }; exp?: { content?: string } }
type TemplateNode = { type: number; tag?: string; props?: TemplateProp[]; children?: TemplateNode[] }
const ELEMENT_NODE = 1
const ATTRIBUTE_PROP = 6
const DIRECTIVE_PROP = 7

// template の中で、attrs の属性（静的な値）をすべて持つ要素の、タグとクラス（class と :class の文字列・オブジェクトの名前）
function templateTargets(file: string, attrs: Record<string, string>): Target[] {
  const root = parse(read(file), { filename: file }).descriptor.template?.ast as unknown as TemplateNode | undefined
  const found: Target[] = []
  const walk = (node: TemplateNode) => {
    if (node.type === ELEMENT_NODE && node.tag !== undefined) {
      const props = node.props ?? []
      const staticOf = (name: string) => props.find((prop) => prop.type === ATTRIBUTE_PROP && prop.name === name)?.value?.content
      if (Object.entries(attrs).every(([name, value]) => (name === 'class' ? (staticOf('class') ?? '').split(/\s+/).includes(value) : staticOf(name) === value))) {
        const classes = (staticOf('class') ?? '').split(/\s+/).filter(Boolean)
        for (const prop of props) {
          if (prop.type === DIRECTIVE_PROP && prop.arg?.content === 'class') {
            for (const match of (prop.exp?.content ?? '').matchAll(/'([\w-]+)'|([\w-]+)\s*:/g)) classes.push(match[1] ?? match[2])
          }
        }
        found.push({ tag: node.tag, classes })
      }
    }
    node.children?.forEach(walk)
  }
  if (root !== undefined) walk(root)
  return found
}

const POPUPS: [string, string, Record<string, string>][] = [
  ['押すと開く一覧（DropdownMenu）', 'src/components/DropdownMenu.vue', { role: 'menu' }],
  ['表示の大きさの窓（ZoomControl）', 'src/components/ZoomControl.vue', { role: 'group', 'aria-label': '表示の大きさ' }],
  ['科目などの候補の一覧と、補助科目を足す窓（CandidateInput）', 'src/components/CandidateInput.vue', { class: 'popup' }],
  ['仕訳を検索の、空の欄の一覧', 'src/pages/JournalSearchPage.vue', { role: 'listbox', 'aria-label': '空の欄を探す' }],
]

describe('開く一覧と小窓の枠（旧#73 の5）', () => {
  it.each(POPUPS)('%s は、--sky-mid の 1px の枠で、角の丸みは 8px', (_label, file, attrs) => {
    const targets = templateTargets(file, attrs)
    expect(targets.length).toBeGreaterThan(0)
    const rules = rulesWith(file)
    for (const target of targets) {
      const style = computedStyleOf(target, rules)
      for (const side of SIDES) {
        expect(style.get(`border-${side}-style`), `${target.classes.join('.')} ${side}`).toBe('solid')
        expect(px(style.get(`border-${side}-width`)), `${target.classes.join('.')} ${side}`).toBe(1)
        expect(colorOf(style, style.get(`border-${side}-color`)), `${target.classes.join('.')} ${side}`).toBe('var(--sky-mid)')
      }
      for (const corner of CORNERS) expect(style.get(`border-${corner}-radius`), `${target.classes.join('.')} ${corner}`).toBe('8px')
    }
  })
})
