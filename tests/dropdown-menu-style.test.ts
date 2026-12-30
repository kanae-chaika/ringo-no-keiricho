import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parse } from 'vue/compiler-sfc'
import { describe, expect, it } from 'vitest'

// Issue 旧#73「5 開く一覧と小窓」。DropdownMenu の項目の見た目（選んでいる・↑↓ で今いる・その両方）を、<style> の宣言で確かめる。
type Rule = { selector: string; declarations: Map<string, string> }

function read(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')
}

function parseRules(css: string): Rule[] {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '')
  return Array.from(withoutComments.matchAll(/([^{}]+)\{([^{}]*)\}/g), (match) => ({
    selector: match[1].trim().replace(/\s+/g, ' '),
    declarations: new Map(
      match[2]
        .split(';')
        .filter((text) => text.includes(':'))
        .map((text) => {
          const colon = text.indexOf(':')
          return [text.slice(0, colon).trim(), text.slice(colon + 1).trim().replace(/\s+/g, ' ')] as [string, string]
        }),
    ),
  }))
}

const dropdownCss = parse(read('../src/components/DropdownMenu.vue'), { filename: 'DropdownMenu.vue' })
  .descriptor.styles.map((style) => style.content)
  .join('\n')
const RULES = parseRules(dropdownCss)

// 状態ごとに、その状態に当たるルールを上書きの順（ファイルの上から下）に重ねた宣言を返す
// states: 'checked' | 'focus' | 'hover' | 'disabled' の組。.list :deep(.option...) のルールだけを見る
function styleOf(states: readonly ('checked' | 'focus' | 'hover' | 'disabled')[]): Map<string, string> {
  const result = new Map<string, string>()
  for (const rule of RULES) {
    const match = rule.selector.match(/^\.list :deep\(\.option([^)]*)\)$/)
    if (!match) continue
    const rest = match[1]
    const needsChecked = rest.includes("[aria-checked='true']")
    const needsFocus = rest.includes(':focus')
    const needsHover = rest.includes(':hover')
    const needsDisabled = rest.includes(':disabled')
    if (needsDisabled && !states.includes('disabled')) continue
    if (needsChecked && !states.includes('checked')) continue
    if (needsFocus && !states.includes('focus')) continue
    if (needsHover && !states.includes('hover')) continue
    for (const [prop, value] of rule.declarations) result.set(prop, value)
  }
  return result
}

describe('開く一覧の項目の見た目（旧#73 の5）', () => {
  it('出納帳の選んでいるタブと同じ色と枠の変数を使う（コードで確かめた値）', () => {
    const cashbook = parseRules(read('../src/styles/base.css')).find((rule) => rule.selector === ".button-tab:has(> [aria-selected='true'])")
    expect(cashbook?.declarations.get('background')).toBe('var(--purple-pale)')
    expect(cashbook?.declarations.get('border-color')).toBe('var(--purple-mid)')
    expect(cashbook?.declarations.get('color')).toBe('var(--purple-text)')
    expect(cashbook?.declarations.get('font-weight')).toBe('700')
  })

  it('選んでいる項目は、背景と文字は今のまま、1px の var(--purple-mid) の枠を持つ', () => {
    const style = styleOf(['checked'])
    expect(style.get('background')).toBe('var(--purple-pale)')
    expect(style.get('color')).toBe('var(--purple-text)')
    expect(style.get('font-weight')).toBe('700')
    const border = `${style.get('border') ?? ''} ${style.get('border-color') ?? ''}`
    expect(border).toContain('var(--purple-mid)')
    expect(style.get('border') ?? '').toContain('1px solid')
  })

  it('選んでいない項目の枠は透明の 1px で、選んでいる項目と同じ太さ（項目の大きさと文字の位置が変わらない）', () => {
    const plain = styleOf([])
    const checked = styleOf(['checked'])
    expect(plain.get('border')).toMatch(/^1px solid transparent$/)
    expect(checked.get('border')).toMatch(/^1px solid /)
    // 枠を足した分、余白を 1px 引く（元は padding: 5px 10px）
    expect(plain.get('padding')).toBe('4px 9px')
    expect(checked.get('padding') ?? plain.get('padding')).toBe('4px 9px')
  })

  it('↑↓ で今いる項目は、枠線を出さず（outline なし）、背景は --gray-hover（マウスを乗せたときと同じ）', () => {
    const focus = styleOf(['focus'])
    const hover = styleOf(['hover'])
    expect(focus.get('background')).toBe('var(--gray-hover)')
    expect(focus.get('background')).toBe(hover.get('background'))
    expect(focus.get('outline')).toMatch(/^(none|0)$/)
    // 2px の紫の枠（base.css の button:focus）を残さない
    expect(focus.get('outline-color')).toBeUndefined()
  })

  it('↑↓ で今いる項目の枠は、選んでいない項目と同じ透明の 1px のまま（色の付いた枠を出さない）', () => {
    const plain = styleOf([])
    const focus = styleOf(['focus'])
    expect(focus.get('border')).toBe('1px solid transparent')
    expect(focus.get('border-color')).toBeUndefined()
    // border-top-color などの個別の指定でも、枠を足さない
    const borderOf = (style: Map<string, string>) => [...style].filter(([prop]) => prop.startsWith('border'))
    expect(borderOf(focus)).toEqual(borderOf(plain))
  })

  it('選んでいる項目に今いるときは、選んでいる項目の見た目のまま（背景は --purple-pale、枠は --purple-mid）', () => {
    const both = styleOf(['checked', 'focus'])
    expect(both.get('background')).toBe('var(--purple-pale)')
    expect(both.get('color')).toBe('var(--purple-text)')
    expect(both.get('font-weight')).toBe('700')
    expect(`${both.get('border') ?? ''} ${both.get('border-color') ?? ''}`).toContain('var(--purple-mid)')
    expect(both.get('outline')).toMatch(/^(none|0)$/)
  })

  it('選んでいる項目にマウスを乗せても、選んでいる項目の見た目のまま', () => {
    const both = styleOf(['checked', 'hover'])
    expect(both.get('background')).toBe('var(--purple-pale)')
  })

  // 一覧の枠の色と角は、旧#73 の「決まったこと」の5で決まった（tests/field-frame-style.test.ts で確かめる）
  it('選べない項目はマウスを乗せても灰色で、背景を変えない', () => {
    const style = styleOf(['disabled', 'hover'])
    expect(style.get('color')).toBe('var(--gray-muted)')
    expect(style.get('background')).toBe('none')
  })

  it('項目の角の丸みは変えない', () => {
    expect(styleOf([]).get('border-radius')).toBe('6px')
  })

  it('DropdownMenu を使う部品・画面は、項目の見た目を上書きしない', () => {
    const users = [
      '../src/components/PanePages.vue',
      '../src/components/PeriodSelect.vue',
      '../src/components/AccountFilterSelect.vue',
      '../src/components/HistoryDateFilterSelect.vue',
      '../src/components/CashbookTabAdd.vue',
      '../src/pages/GeneralLedgerPage.vue',
    ]
    for (const path of users) {
      const css = parse(read(path), { filename: path }).descriptor.styles.map((style) => style.content).join('\n')
      const overrides = parseRules(css).filter((rule) => /\.option\b/.test(rule.selector))
      expect(overrides.map((rule) => `${path} ${rule.selector}`)).toEqual([])
    }
  })
})
