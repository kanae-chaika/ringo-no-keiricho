import { describe, expect, it } from 'vitest'
import { shortcutKeyLabel } from '@core/input'

// 画面に出すキーの名前（要件定義.md 8章）。Mac 版はそのまま、Windows 版は Windows の呼び方で出す。

describe('Mac 版のキーの名前', () => {
  it('どのキーも、そのまま出す', () => {
    const labels = ['return', '⌘F', '⌘1', '⌘N', '⌘D', '⌘Z', '⌘⌫', '⌘−', '⌘＋', '⌘0', '⌃1', 'tab', 'esc', '↑', '↓']
    expect(labels.map((label) => shortcutKeyLabel(label, 'mac'))).toEqual(labels)
  })
})

describe('Windows 版のキーの名前', () => {
  it('return は Enter にする', () => {
    expect(shortcutKeyLabel('return', 'windows')).toBe('Enter')
  })

  it('⌘ は Ctrl にし、後ろのキーをつなぐ', () => {
    expect(shortcutKeyLabel('⌘F', 'windows')).toBe('Ctrl+F')
    expect(shortcutKeyLabel('⌘1', 'windows')).toBe('Ctrl+1')
    expect(shortcutKeyLabel('⌘N', 'windows')).toBe('Ctrl+N')
    expect(shortcutKeyLabel('⌘D', 'windows')).toBe('Ctrl+D')
  })

  it('⌥ は Alt にする', () => {
    expect(shortcutKeyLabel('⌥F', 'windows')).toBe('Alt+F')
  })

  it('ブックマークの ⌃ + 数字は Ctrl + Shift + 数字にする', () => {
    expect(shortcutKeyLabel('⌃1', 'windows')).toBe('Ctrl+Shift+1')
    expect(shortcutKeyLabel('⌃9', 'windows')).toBe('Ctrl+Shift+9')
  })

  it('tab・esc・矢印は、そのまま出す', () => {
    expect(['tab', 'esc', '↑', '↓'].map((label) => shortcutKeyLabel(label, 'windows'))).toEqual(['tab', 'esc', '↑', '↓'])
  })

  it('⌘ の後ろのキーの記号は、読み替えない', () => {
    // ⌫ の Windows の呼び方は決まっていないので、そのまま出す。
    expect(shortcutKeyLabel('⌘⌫', 'windows')).toBe('Ctrl+⌫')
    expect(shortcutKeyLabel('⌘0', 'windows')).toBe('Ctrl+0')
  })
})
