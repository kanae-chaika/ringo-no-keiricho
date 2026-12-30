import { expect, it } from 'vitest'
import { mergeYears, rebaseYears, resolveRelativeFolder, withYear } from '@core/io'

it('一覧にだけある年度を残し、読み取れた移動先と自分の場所を年度ごとにまとめる', () => {
  const saved = [
    { year: 2025, folder: '../過去' },
    { year: 2026, folder: '../移動前', extra: '未知の項目' },
  ]
  const found = new Map([[2027, '/帳簿/今年'], [2026, '/別の場所/前年']])
  expect(mergeYears(saved, '/帳簿/今年', found)).toEqual([
    { year: 2025, folder: '../過去' },
    { year: 2026, folder: '../../別の場所/前年', extra: '未知の項目' },
    { year: 2027, folder: '.' },
  ])
})

it('別の場所に繰り越しても、一覧が指す年度のフォルダは変わらない', () => {
  const saved = [{ year: 2026, folder: '../以前/前年' }, { year: 2027, folder: '.' }]
  const destination = '/別の場所/新しい帳簿/翌年'
  const years = withYear(rebaseYears(saved, '/帳簿/今年', destination), 2028, '.')
  expect(years.map((row) => resolveRelativeFolder(destination, row.folder))).toEqual(['/帳簿/以前/前年', '/帳簿/今年', destination])
})
