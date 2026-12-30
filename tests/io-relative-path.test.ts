import { describe, expect, it } from 'vitest'
import { relativePathFrom, resolveRelativePath } from '@core/io'

// 年度のフォルダから見た、前の年のその年の帳簿のファイルの相対パス（保存形式.md 4.1 の opening.from）。場所はどれも架空。

const NEXT = '/架空/帳簿/2026_架空の事業所.keiricho'
const PREVIOUS = '/架空/帳簿/2025_架空の事業所.keiricho'

describe('相対パスを作る', () => {
  it('同じ場所に並んだ年度のフォルダは、1つ上がってから入る', () => {
    expect(relativePathFrom(NEXT, PREVIOUS, '2025.json')).toBe('../2025_架空の事業所.keiricho/2025.json')
  })

  it('別の場所に置いた年度のフォルダは、分かれたところまで上がってから入る', () => {
    expect(relativePathFrom('/架空/新しい場所/深い/2026_架空の事業所.keiricho', PREVIOUS, '2025.json')).toBe('../../../帳簿/2025_架空の事業所.keiricho/2025.json')
  })

  it('同じ年度のフォルダの中のファイルは、名前だけ', () => {
    expect(relativePathFrom(PREVIOUS, PREVIOUS, '2025.json')).toBe('2025.json')
  })
})

describe('相対パスを解く', () => {
  it('作った相対パスを解くと、元のフォルダとファイルの名前に戻る', () => {
    const from = '/架空/新しい場所/深い/2026_架空の事業所.keiricho'
    expect(resolveRelativePath(from, relativePathFrom(from, PREVIOUS, '2025.json'))).toEqual({ folder: PREVIOUS, fileName: '2025.json' })
    expect(resolveRelativePath(NEXT, relativePathFrom(NEXT, PREVIOUS, '2025.json'))).toEqual({ folder: PREVIOUS, fileName: '2025.json' })
  })

  it('名前だけのときは、同じ年度のフォルダの中のファイル', () => {
    expect(resolveRelativePath(PREVIOUS, '2025.json')).toEqual({ folder: PREVIOUS, fileName: '2025.json' })
  })

  it.each(['/架空/帳簿/2025.json', '', '../2025_架空の事業所.keiricho/', '..//2025.json', './2025.json', '..', '../..'])('相対パスの形でない「%s」は解かない', (path) => {
    expect(resolveRelativePath(NEXT, path)).toBeNull()
  })

  it('根より上を指すときは解かない', () => {
    expect(resolveRelativePath('/架空', '../../2025.json')).toBeNull()
  })
})
