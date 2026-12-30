import { describe, expect, it } from 'vitest'
import { takenPlaceOf } from '@core/ledger'
import type { ViewPlace } from '@core/ledger'

// 同じ年度を出せるのは、いつもの画面のほかに1か所だけ（要件定義.md 3章「並べて表示と別ウインドウ」）。
// 全部のウインドウで出しているもの（places）から、その帳簿をもう出している場所を決める。帳簿は、年度のフォルダとファイルの名前で見分ける
// （修正版と元の帳簿は、同じフォルダの別のファイルなので、別の帳簿として数える）。

const FOLDER_2025 = '/memory/2025_架空の事業所.keiricho'
const FOLDER_2024 = '/memory/2024_架空の事業所.keiricho'
const ORIGINAL_2025 = { folder: FOLDER_2025, fileName: '2025.json' }
const REVISION_2025 = { folder: FOLDER_2025, fileName: '2025-r1.json' }
const ORIGINAL_2024 = { folder: FOLDER_2024, fileName: '2024.json' }

describe('takenPlaceOf', () => {
  it('どこにも出していない帳簿は null', () => {
    const places: ViewPlace[] = [{ kind: 'split', ...ORIGINAL_2024 }]

    expect(takenPlaceOf(places, ORIGINAL_2025)).toBeNull()
  })

  it('別ウインドウで出している帳簿は window、並べて表示している帳簿は split', () => {
    const places: ViewPlace[] = [
      { kind: 'window', ...ORIGINAL_2025 },
      { kind: 'split', ...ORIGINAL_2024 },
    ]

    expect(takenPlaceOf(places, ORIGINAL_2025)).toBe('window')
    expect(takenPlaceOf(places, ORIGINAL_2024)).toBe('split')
  })

  it('同じ帳簿を別ウインドウと並べて表示の両方で数えたときは、別ウインドウを先に見る', () => {
    const places: ViewPlace[] = [
      { kind: 'split', ...ORIGINAL_2025 },
      { kind: 'window', ...ORIGINAL_2025 },
    ]

    expect(takenPlaceOf(places, ORIGINAL_2025)).toBe('window')
  })

  it('元の帳簿を出していても、同じ年の修正版は出していないものとして数える', () => {
    const places: ViewPlace[] = [{ kind: 'window', ...ORIGINAL_2025 }]

    expect(takenPlaceOf(places, REVISION_2025)).toBeNull()
    expect(takenPlaceOf([{ kind: 'split', ...REVISION_2025 }], ORIGINAL_2025)).toBeNull()
  })

  it('ファイルの名前が同じでも、年度のフォルダが違えば別の帳簿', () => {
    const places: ViewPlace[] = [{ kind: 'window', folder: '/memory/写し/2025_架空の事業所.keiricho', fileName: '2025.json' }]

    expect(takenPlaceOf(places, ORIGINAL_2025)).toBeNull()
  })
})
