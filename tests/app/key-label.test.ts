import { describe, expect, it } from 'vitest'
import { keyLabel } from '../../src/components/keyboard'

// 画面のキーの札の名前（要件定義.md 8章）。読み替えは core（tests/input-key-label.test.ts）で確かめ、
// ここでは、今の版（Mac）の画面が、キーの名前をそのまま出すことを確かめる。

describe('Mac 版のキーの名前', () => {
  it('今の版（Mac）では、キーの名前をそのまま出す', () => {
    for (const label of ['⌘F', '⌘1', '⌘N', '⌘D', '⌃1', 'return', 'tab', 'esc', '↑', '↓', '⌘Z', '⌘⌫', '⌘−', '⌘＋', '⌘0']) {
      expect(keyLabel(label)).toBe(label)
    }
  })
})
