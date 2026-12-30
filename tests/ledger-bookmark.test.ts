import { describe, expect, it } from 'vitest'
import { bookmarkInputRejection, buildBookmarkContent, defaultBookmarkName, findBookmarkInputProblem, findBookmarkProblem, isSameBookmarkContent, moveBookmark } from '@core/ledger'
import type { TransferLineInput } from '@core/ledger'
import type { Bookmark } from '@core/model'
import { accountByName, createInputYear } from './fixtures/inputBook'
import { ACCOUNT, SUB_ACCOUNT, createSampleOffice } from './fixtures/sampleBook'
import { blankLine, blankSide, line, side, voucherInput } from './fixtures/transferInput'

// ブックマークの名前の初めの値: 1行目の摘要。空なら借方科目の名前。どちらも無ければ空文字。

const YEAR = createInputYear()
const RENT = accountByName(YEAR, '地代家賃').id
const UTILITIES = accountByName(YEAR, '水道光熱費').id
const CASH = accountByName(YEAR, '現金').id

describe('ブックマークの名前の初めの値', () => {
  it.each<[string, TransferLineInput, string]>([
    ['摘要があれば摘要', line(side(RENT, '70000'), side(CASH, '70000'), '家賃'), '家賃'],
    ['摘要が空なら借方科目の名前', line(side(RENT, '70000'), side(CASH, '70000')), '地代家賃'],
    ['摘要も借方科目も無ければ空', line(blankSide(), side(CASH, '70000')), ''],
  ])('1行目に%s', (_label, first, expected) => {
    const second = line(side(UTILITIES, '100'), side(CASH, '100'), '2行目')

    expect(defaultBookmarkName(voucherInput('1/31', [first, second]), YEAR)).toBe(expected)
  })

  it('行が1つも無ければ空', () => {
    expect(defaultBookmarkName(voucherInput('1/31', []), YEAR)).toBe('')
  })
})

// 名前のほかに、入力をブックマークにできない、中身の形の理由（ブックマークの中身の組み立てに使う）。
describe('入力をブックマークにできない理由', () => {
  const OFFICE = createSampleOffice()
  const SUPPLIES = side(ACCOUNT.supplies, '1000')
  const CASH_SIDE = side(ACCOUNT.cash, '1000')

  it.each<[string, TransferLineInput[], ReturnType<typeof bookmarkInputRejection>]>([
    ['そろった行', [line(SUPPLIES, CASH_SIDE, '架空の文具')], null],
    ['金額が空の行（空の金額はブックマークにできる）', [line(side(ACCOUNT.supplies), side(ACCOUNT.cash))], null],
    ['摘要だけの行', [line(blankSide(), blankSide(), '架空の摘要')], null],
    ['行が無い', [], 'noLines'],
    ['空の行だけ', [blankLine(), blankLine()], 'noLines'],
    ['読めない金額', [line(side(ACCOUNT.supplies, '1a'), CASH_SIDE)], 'invalidAmount'],
    ['範囲の外の金額', [line(side(ACCOUNT.supplies, '0'), CASH_SIDE)], 'invalidAmount'],
    ['勘定科目を選んでいない金額', [line(side(null, '1000'), CASH_SIDE)], 'missingAccount'],
    ['事業所に無い勘定科目', [line(side('k_999', '1000'), CASH_SIDE)], 'unknownAccount'],
    ['事業所に無い補助科目', [line(side(ACCOUNT.ordinaryDeposit, '1000', 's_zzzzzzzzzzzz'), CASH_SIDE)], 'unknownAccount'],
    ['読めない金額と、勘定科目の無い金額の両方（金額を先に見る）', [line(side(null, '1a'), CASH_SIDE)], 'invalidAmount'],
  ])('%s', (_label, lines, expected) => {
    expect(bookmarkInputRejection(OFFICE, voucherInput('1/31', lines))).toBe(expected)
  })

  it('科目も金額も無いまま保存された側は、使っていない側として扱い、ブックマークにできる', () => {
    const savedBlank = { ...blankSide(), isSavedBlank: true }
    const input = voucherInput('1/31', [line(SUPPLIES, CASH_SIDE, '架空の文具'), line(savedBlank, blankSide())])

    expect(bookmarkInputRejection(OFFICE, input)).toBeNull()
    expect(buildBookmarkContent(OFFICE, '架空の定型', input)).toMatchObject({ ok: true, content: { lines: [{ text: '架空の文具' }] } })
    expect(bookmarkInputRejection(OFFICE, voucherInput('1/31', [line(savedBlank, blankSide())]))).toBe('noLines')
  })

  it('日付が空でも、ブックマークにできる', () => {
    expect(bookmarkInputRejection(OFFICE, voucherInput('', [line(SUPPLIES, CASH_SIDE)]))).toBeNull()
  })

  it('ブックマークの中身の組み立ては、名前が空なら名前の理由を、そうでなければ同じ理由を返す', () => {
    const unknown = voucherInput('1/31', [line(side(ACCOUNT.ordinaryDeposit, '1000', SUB_ACCOUNT.bankA), side('k_999', '1000'))])

    expect(buildBookmarkContent(OFFICE, ' ', unknown)).toEqual({ ok: false, reason: 'emptyName' })
    expect(buildBookmarkContent(OFFICE, '架空の定型', unknown)).toEqual({ ok: false, reason: 'unknownAccount' })
    expect(buildBookmarkContent(OFFICE, '架空の定型', voucherInput('1/31', []))).toEqual({ ok: false, reason: 'noLines' })
  })
})

// ブックマークの変更の画面で、保存できない理由を出す欄の位置（Issue 旧#32「欄の下に赤で理由を出す」）。
// 理由は中身の形の理由で、位置は、空の行も数えた入力の行の番号で返す。
describe('入力をブックマークにできない理由と、その欄の位置', () => {
  const OFFICE = createSampleOffice()
  const CASH_SIDE = side(ACCOUNT.cash, '1000')

  it.each<[string, TransferLineInput[], ReturnType<typeof findBookmarkInputProblem>]>([
    ['そろった行', [line(side(ACCOUNT.supplies, '1000'), CASH_SIDE, '架空の文具')], null],
    ['金額が空で、貸借が合わない行', [line(side(ACCOUNT.supplies, '1000'), side(ACCOUNT.cash))], null],
    ['行が無い', [], { reason: 'noLines' }],
    ['空の行だけ', [blankLine(), blankLine()], { reason: 'noLines' }],
    [
      '空の行のあとの、読めない貸方金額',
      [blankLine(), line(side(ACCOUNT.supplies, '1000'), side(ACCOUNT.cash, '1a'))],
      { reason: 'invalidAmount', position: { lineIndex: 1, side: 'credit' } },
    ],
    [
      '空の行のあとの、勘定科目を選んでいない借方金額',
      [blankLine(), line(side(null, '1000'), CASH_SIDE)],
      { reason: 'missingAccount', position: { lineIndex: 1, side: 'debit' } },
    ],
    [
      '事業所に無い勘定科目の貸方',
      [line(side(ACCOUNT.supplies, '1000'), side('k_999', '1000'))],
      { reason: 'unknownAccount', position: { lineIndex: 0, side: 'credit' } },
    ],
    [
      '事業所に無い補助科目の借方',
      [line(side(ACCOUNT.ordinaryDeposit, '1000', 's_zzzzzzzzzzzz'), CASH_SIDE)],
      { reason: 'unknownAccount', position: { lineIndex: 0, side: 'debit' } },
    ],
    [
      '勘定科目の無い金額の行のあとに、読めない金額の行（金額を先に見る）',
      [line(side(null, '1000'), CASH_SIDE), line(side(ACCOUNT.supplies, '1000'), side(ACCOUNT.cash, '1a'))],
      { reason: 'invalidAmount', position: { lineIndex: 1, side: 'credit' } },
    ],
  ])('%s', (_label, lines, expected) => {
    const input = voucherInput('', lines)

    expect(findBookmarkInputProblem(OFFICE, input)).toEqual(expected)
    // 理由だけを返す判定と、同じ判定
    expect(bookmarkInputRejection(OFFICE, input)).toBe(expected === null ? null : expected.reason)
  })
})

// ブックマークの追加と変更で共通の、行の中身をブックマークにできない理由。
// 中身の形の理由に、先頭が式の記号の摘要を足したもの（要件定義.md 4章「確定と間違い」・5.4）。記号の理由は、入れた記号を持つ。
describe('行の中身をブックマークにできない理由（追加と変更で共通）', () => {
  const OFFICE = createSampleOffice()
  const CASH_SIDE = side(ACCOUNT.cash, '1000')
  const SUPPLIES = side(ACCOUNT.supplies, '1000')

  it.each<[string, TransferLineInput[], ReturnType<typeof findBookmarkProblem>]>([
    ['そろった行', [line(SUPPLIES, CASH_SIDE, '架空の文具')], null],
    ['先頭が @ の摘要', [line(SUPPLIES, CASH_SIDE, '@架空の店名')], null],
    ['2文字目の - の摘要', [line(SUPPLIES, CASH_SIDE, '文-具')], null],
    ['2文字目より後の ＝ の摘要', [line(SUPPLIES, CASH_SIDE, '架空＝文具')], null],
    ['空の行のあとの、先頭が ＝ の摘要', [blankLine(), line(SUPPLIES, CASH_SIDE, '＝架空の文具')], { reason: 'leadingFormulaSymbol', lineIndex: 1, symbol: '＝' }],
    ['先頭が − の摘要だけの行', [line(blankSide(), blankSide(), '−架空の摘要')], { reason: 'leadingFormulaSymbol', lineIndex: 0, symbol: '−' }],
    [
      '記号の無い行のあとの、先頭が - の摘要',
      [line(SUPPLIES, CASH_SIDE, '架空の文具'), line(SUPPLIES, CASH_SIDE, '-架空の文具')],
      { reason: 'leadingFormulaSymbol', lineIndex: 1, symbol: '-' },
    ],
    [
      '読めない金額と、先頭が記号の摘要（中身の形の理由を先に見る）',
      [line(SUPPLIES, side(ACCOUNT.cash, '1a'), '-架空の文具')],
      { reason: 'invalidAmount', position: { lineIndex: 0, side: 'credit' } },
    ],
    ['行が無い', [], { reason: 'noLines' }],
  ])('%s', (_label, lines, expected) => {
    expect(findBookmarkProblem(OFFICE, voucherInput('', lines))).toEqual(expected)
  })

  it.each(['=', '+', '-', '＝', '＋', '－', '−'])('先頭が「%s」の摘要は、その記号を理由に持つ', (symbol) => {
    const input = voucherInput('', [line(SUPPLIES, CASH_SIDE, `${symbol}架空の文具`)])

    expect(findBookmarkProblem(OFFICE, input)).toEqual({ reason: 'leadingFormulaSymbol', lineIndex: 0, symbol })
  })

  // 変更の画面は、中身の組み立てが通ったあとで「中身がそのままか」を見る。記号の摘要のブックマークを、そのまま保存できるようにするため、
  // 中身の形だけの判定と組み立ては、記号では断らない。
  it('中身の形だけの判定と組み立ては、先頭が記号の摘要でも断らない', () => {
    const input = voucherInput('', [line(SUPPLIES, CASH_SIDE, '-架空の文具')])

    expect(findBookmarkInputProblem(OFFICE, input)).toBeNull()
    expect(bookmarkInputRejection(OFFICE, input)).toBeNull()
    expect(buildBookmarkContent(OFFICE, '架空の定型', input)).toMatchObject({ ok: true, content: { lines: [{ text: '-架空の文具' }] } })
  })
})

// 並べ替え（Issue 旧#32）。gapIndex は、元の並びの行と行の間の位置（0がいちばん上、件数がいちばん下）。
describe('ブックマークの並べ替え', () => {
  const bookmark = (id: string): Bookmark => ({ id, name: `架空の定型 ${id}`, lines: [{ debit: null, credit: null, text: id }] })
  const list = (): Bookmark[] => [bookmark('b_aaaaaaaaaaa1'), bookmark('b_aaaaaaaaaaa2'), bookmark('b_aaaaaaaaaaa3')]
  const [A, B, C] = list().map((item) => item.id)

  it.each<[string, string, number, string[]]>([
    ['いちばん上を、いちばん下へ', A, 3, [B, C, A]],
    ['いちばん上を、1つ下へ', A, 2, [B, A, C]],
    ['いちばん下を、いちばん上へ', C, 0, [C, A, B]],
    ['いちばん下を、1つ上へ', C, 1, [A, C, B]],
    ['真ん中を、いちばん上へ', B, 0, [B, A, C]],
    ['真ん中を、いちばん下へ', B, 3, [A, C, B]],
  ])('%s動かす', (_label, bookmarkId, gapIndex, expected) => {
    const moved = moveBookmark(list(), bookmarkId, gapIndex)

    expect(moved.map((item) => item.id)).toEqual(expected)
    // 中身は変えない
    expect([...moved].sort((left, right) => left.id.localeCompare(right.id))).toEqual(list())
  })

  it.each<[string, string, number]>([
    ['自分のすぐ上の位置', A, 0],
    ['自分のすぐ下の位置', A, 1],
    ['いちばん下の行の、すぐ下の位置', C, 3],
    ['一覧に無い ID', 'b_aaaaaaaaaaa9', 0],
    ['範囲より上の位置', B, -1],
    ['範囲より下の位置', B, 4],
  ])('%sへは動かさず、並びは変わらない', (_label, bookmarkId, gapIndex) => {
    expect(moveBookmark(list(), bookmarkId, gapIndex)).toEqual(list())
  })

  it('渡した一覧は書き換えない', () => {
    const bookmarks = list()

    moveBookmark(bookmarks, A, 3)

    expect(bookmarks).toEqual(list())
  })
})

// ブックマークの中身が同じか（同じ中身への変更では、帳簿を変えず、取り消しにも積まない。Issue 旧#32）。
describe('ブックマークの中身が同じか', () => {
  const content: Omit<Bookmark, 'id'> = {
    name: '架空の定型',
    lines: [
      { debit: { accountId: ACCOUNT.supplies, subAccountId: null, amount: 1000 }, credit: { accountId: ACCOUNT.ordinaryDeposit, subAccountId: SUB_ACCOUNT.bankA, amount: null }, text: '架空の文具' },
    ],
  }
  const [first] = content.lines

  it('名前と行が同じなら、ID が違っても同じ', () => {
    const bookmark: Bookmark = { id: 'b_aaaaaaaaaaa1', ...structuredClone(content) }

    expect(isSameBookmarkContent(content, bookmark)).toBe(true)
  })

  it.each<[string, Omit<Bookmark, 'id'>]>([
    ['名前', { ...content, name: '架空の定型2' }],
    ['摘要', { ...content, lines: [{ ...first, text: '架空の封筒' }] }],
    ['金額（空にした）', { ...content, lines: [{ ...first, debit: { accountId: ACCOUNT.supplies, subAccountId: null, amount: null } }] }],
    ['補助科目', { ...content, lines: [{ ...first, credit: { accountId: ACCOUNT.ordinaryDeposit, subAccountId: null, amount: null } }] }],
    ['勘定科目', { ...content, lines: [{ ...first, debit: { accountId: ACCOUNT.cash, subAccountId: null, amount: 1000 } }] }],
    ['使っている側（貸方を使わない）', { ...content, lines: [{ ...first, credit: null }] }],
    ['行の数', { ...content, lines: [first, first] }],
  ])('%sが違えば、違う', (_label, other) => {
    expect(isSameBookmarkContent(content, other)).toBe(false)
    expect(isSameBookmarkContent(other, content)).toBe(false)
  })
})
