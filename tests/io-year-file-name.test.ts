import { describe, expect, it } from 'vitest'
import { nextRevisionFileName, parseYearFileName, yearFileName } from '@core/io'

// その年の帳簿のファイルの名前（保存形式.md 1章）。元の年度は <年>.json、修正版は <年>-r<N>.json。

describe('その年の帳簿のファイルの名前を作る', () => {
  it('元のその年の帳簿のファイルは <年>.json', () => {
    expect(yearFileName(2025)).toBe('2025.json')
  })
})

describe('その年の帳簿のファイルの名前を読む', () => {
  it('元のその年の帳簿のファイルは、修正版の番号が無い', () => {
    expect(parseYearFileName('2025.json')).toEqual({ year: 2025, revisionNo: null })
  })

  it('修正版は、番号を読む', () => {
    expect(parseYearFileName('2025-r1.json')).toEqual({ year: 2025, revisionNo: 1n })
    expect(parseYearFileName('2025-r12.json')).toEqual({ year: 2025, revisionNo: 12n })
  })

  it('桁の多い番号も、丸めずに読む', () => {
    expect(parseYearFileName('2025-r9007199254740993.json')).toEqual({ year: 2025, revisionNo: 9007199254740993n })
  })

  it.each(['office.json', '2025-r0.json', '2025-r01.json', '2025-r.json', '2025-r1 2.json', '2025.json.tmp-abc', '025.json', '20255.json', '2025-R1.json', '2025.JSON', '2025'])(
    '%s は、その年の帳簿のファイルの名前として読まない',
    (name) => {
      expect(parseYearFileName(name)).toBeNull()
    },
  )
})

describe('次に作る修正版のファイルの名前', () => {
  it('修正版がまだ無ければ、1番', () => {
    expect(nextRevisionFileName(2025, ['office.json', '2025.json'], [])).toBe('2025-r1.json')
  })

  it('使った番号の最大に1を足す（空いている小さい番号は使わない）', () => {
    expect(nextRevisionFileName(2025, ['2025.json', '2025-r1.json', '2025-r4.json'], [])).toBe('2025-r5.json')
  })

  it('バックアップのフォルダだけに残っている番号も、使った番号に数える', () => {
    expect(nextRevisionFileName(2025, ['2025.json', '2025-r1.json'], ['2025', '2025-r1', '2025-r3', 'office'])).toBe('2025-r4.json')
  })

  it('別の年の修正版と、その年の帳簿のファイルでない名前は数えない', () => {
    expect(nextRevisionFileName(2025, ['2025.json', '2024-r7.json', '2025-r9 2.json', '2025-r8.json.tmp-abc'], ['2024-r6', '2025-r5.json'])).toBe('2025-r1.json')
  })

  it('桁の多い番号でも、1を足した名前になる', () => {
    expect(nextRevisionFileName(2025, ['2025-r9007199254740993.json'], [])).toBe('2025-r9007199254740994.json')
  })
})
