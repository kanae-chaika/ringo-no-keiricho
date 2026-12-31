import { describe, expect, it } from 'vitest'
import { isParagraphSplitAtLines, splitIntoPages, splitTextAtLineStarts } from '@core/ledger'

// 印刷・PDF のページ分け（order 1回目6）。
// 画面が測った、まとまり（伝票・期首・合計の行・履歴1件・書類の節）ごとの行の高さを受け取り、ページごとのまとまりと行の範囲を返す。
// 1つのまとまりの行はページをまたがせず、次のページへ送る。1ページに収まらないまとまりだけ、行と行の間で分ける。
// 返す範囲は { group: まとまりの番号, from: 始めの行, to: 終わりの行の次 }。

describe('splitIntoPages', () => {
  it('元帳は先頭ページを全部使い、繰越行を除いた高さに収まらない伝票だけを分ける', () => {
    expect(splitIntoPages(100, [[100], [40, 40], [30, 30, 30]], 20)).toEqual([
      [{ group: 0, from: 0, to: 1 }],
      [{ group: 1, from: 0, to: 2 }],
      [{ group: 2, from: 0, to: 2 }],
      [{ group: 2, from: 2, to: 3 }],
    ])
  })

  it('収まるまとまりは、同じページに続けて入れる', () => {
    expect(splitIntoPages(100, [[30, 30], [20]])).toEqual([[{ group: 0, from: 0, to: 2 }, { group: 1, from: 0, to: 1 }]])
  })

  it('収まらないまとまりは、次のページへ送る', () => {
    expect(splitIntoPages(100, [[30, 30], [30, 30]])).toEqual([[{ group: 0, from: 0, to: 2 }], [{ group: 1, from: 0, to: 2 }]])
  })

  it('次のまとまりの1行目だけを、前のページの空きに入れない', () => {
    expect(splitIntoPages(100, [[60], [30, 30]])).toEqual([[{ group: 0, from: 0, to: 1 }], [{ group: 1, from: 0, to: 2 }]])
  })

  it('本文の高さちょうどまでは、同じページに入れる', () => {
    expect(splitIntoPages(100, [[40, 10], [50]])).toEqual([[{ group: 0, from: 0, to: 2 }, { group: 1, from: 0, to: 1 }]])
    expect(splitIntoPages(100, [[40, 10], [51]])).toEqual([[{ group: 0, from: 0, to: 2 }], [{ group: 1, from: 0, to: 1 }]])
  })

  it('1ページに収まらないまとまりだけ、新しいページから始めて行と行の間で分ける', () => {
    expect(splitIntoPages(100, [[40, 40, 40]])).toEqual([[{ group: 0, from: 0, to: 2 }], [{ group: 0, from: 2, to: 3 }]])
    expect(splitIntoPages(100, [[10], [40, 40, 40]])).toEqual([
      [{ group: 0, from: 0, to: 1 }],
      [{ group: 1, from: 0, to: 2 }],
      [{ group: 1, from: 2, to: 3 }],
    ])
  })

  it('分けたまとまりの残りのあとは、空きに収まる次のまとまりを同じページに入れる', () => {
    expect(splitIntoPages(100, [[40, 40, 40], [50]])).toEqual([
      [{ group: 0, from: 0, to: 2 }],
      [
        { group: 0, from: 2, to: 3 },
        { group: 1, from: 0, to: 1 },
      ],
    ])
  })

  it('1行だけで本文の高さを超える行は、そのページに1行だけ置き、行の途中では切らない', () => {
    expect(splitIntoPages(100, [[150], [10]])).toEqual([[{ group: 0, from: 0, to: 1 }], [{ group: 1, from: 0, to: 1 }]])
    expect(splitIntoPages(100, [[30, 150, 30]])).toEqual([
      [{ group: 0, from: 0, to: 1 }],
      [{ group: 0, from: 1, to: 2 }],
      [{ group: 0, from: 2, to: 3 }],
    ])
  })

  it('どのまとまりも、全部の行がちょうど1回ずつ、元の順で出る', () => {
    const groups = [[20, 20, 20], [70], [35, 35, 35, 35], [5], [100], [60, 60]]

    const slices = splitIntoPages(100, groups).flat()

    const rows = slices.flatMap((slice) => Array.from({ length: slice.to - slice.from }, (_, index) => [slice.group, slice.from + index]))
    expect(rows).toEqual(groups.flatMap((heights, group) => heights.map((_, row) => [group, row])))
  })

  it('履歴1件（変更前・変更後の欄の行のまとまり）が1ページに収まらないときは、行と行の間で分け、全部の行を出す', () => {
    // 5行の振替伝票の訂正: 日付の行・借方5行・貸方5行で11行
    const entry = Array.from({ length: 11 }, () => 30)

    expect(splitIntoPages(100, [[30], entry, [30]])).toEqual([
      [{ group: 0, from: 0, to: 1 }],
      [{ group: 1, from: 0, to: 3 }],
      [{ group: 1, from: 3, to: 6 }],
      [{ group: 1, from: 6, to: 9 }],
      [
        { group: 1, from: 9, to: 11 },
        { group: 2, from: 0, to: 1 },
      ],
    ])
  })
})

// 本文より高い書類の段落を、折り返した行ごとに分ける（PRINT-01）。画面が測った各行の始まりの位置を受け取る。
describe('isParagraphSplitAtLines', () => {
  it('見出しと合わせて本文の高さを超える段落は、段落だけなら収まっても、行ごとに分ける', () => {
    expect(isParagraphSplitAtLines(100, 90, 30)).toBe(true)
  })

  it('見出しと合わせて本文の高さちょうどまでの段落は、分けない', () => {
    expect(isParagraphSplitAtLines(100, 70, 30)).toBe(false)
  })

  it('見出しのすぐ後ろでない段落は、段落だけで本文の高さを超えるときに分ける', () => {
    expect(isParagraphSplitAtLines(100, 120, 0)).toBe(true)
    expect(isParagraphSplitAtLines(100, 100, 0)).toBe(false)
  })
})

describe('splitTextAtLineStarts', () => {
  it('行の始まりの位置で分ける', () => {
    expect(splitTextAtLineStarts('あいうえおかきくけこ', [0, 4, 8])).toEqual(['あいうえ', 'おかきく', 'けこ'])
  })

  it('折り返していない文字は、1行のまま', () => {
    expect(splitTextAtLineStarts('あいう', [0])).toEqual(['あいう'])
    expect(splitTextAtLineStarts('', [0])).toEqual([''])
  })

  it('どの文字も1回ずつ、元の順で出る', () => {
    const text = '架空の事業所では、領収書を月ごとの封筒に入れ、7年間、事務所の棚で保存する。'

    expect(splitTextAtLineStarts(text, [0, 7, 19, 30]).join('')).toBe(text)
  })

  it.each([
    ['1行目が0から始まらない', [3, 6]],
    ['始まりが無い', []],
    ['小さい順でない', [0, 6, 3]],
    ['同じ位置が2つある', [0, 3, 3]],
    ['文字の終わりより後ろ', [0, 10]],
    ['整数でない', [0, 1.5]],
  ])('%sときは、エラーにする', (_label, starts) => {
    expect(() => splitTextAtLineStarts('あいうえおかきくけこ', starts)).toThrow()
  })
})
