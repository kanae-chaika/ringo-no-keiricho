import { describe, expect, it } from 'vitest'
import { editDescriptions } from '@core/ledger'
import type { DescriptionOperation } from '@core/ledger'
import type { Description } from '@core/model'

// 摘要を足す・変える・消すときの決まりと、変えたあとの一覧（要件定義.md 4章「確定と間違い」・5.8、保存形式.md 3.2）。
// 摘要は office.json の descriptions だけにある。伝票の摘要は受け取らず、変えない。

const NEW_ID = 't_bbbbbbbbbbb1'

function registered(): Description[] {
  return [
    { id: 't_aaaaaaaaaaa1', text: '1月分', kana: '1GATSU' },
    { id: 't_aaaaaaaaaaa2', text: '架空の定期便', kana: 'TEIKIBIN' },
  ]
}

function edit(descriptions: readonly Description[], operation: DescriptionOperation) {
  return editDescriptions(descriptions, operation, { newId: () => NEW_ID })
}

function descriptionsOf(result: ReturnType<typeof edit>): readonly Description[] {
  if (!result.ok) throw new Error(`断られた: ${result.reason}`)
  return result.descriptions
}

const FORMULA_SYMBOLS = ['=', '+', '-', '＝', '＋', '－', '−']

describe('摘要を足す', () => {
  it('一覧の最後に、作った ID と、摘要・KANA を持つ1件が入る', () => {
    const result = edit(registered(), { type: 'add', text: '架空の文房具', kana: 'BUNBOGU' })

    expect(descriptionsOf(result)).toEqual([...registered(), { id: NEW_ID, text: '架空の文房具', kana: 'BUNBOGU' }])
  })

  it('KANA は空でも足せる', () => {
    const result = edit(registered(), { type: 'add', text: '架空の文房具', kana: '' })

    expect(descriptionsOf(result).at(-1)).toEqual({ id: NEW_ID, text: '架空の文房具', kana: '' })
  })

  it('渡された一覧は書き換えない', () => {
    const descriptions = registered()

    edit(descriptions, { type: 'add', text: '架空の文房具', kana: 'BUNBOGU' })

    expect(descriptions).toEqual(registered())
  })

  it('摘要が空なら、emptyText を返す', () => {
    expect(edit(registered(), { type: 'add', text: '', kana: 'KARA' })).toEqual({ ok: false, reason: 'emptyText' })
  })

  it.each(FORMULA_SYMBOLS)('先頭が「%s」の摘要は、leadingFormulaSymbol を返す', (symbol) => {
    expect(edit(registered(), { type: 'add', text: `${symbol}架空の返金`, kana: 'HENKIN' })).toEqual({ ok: false, reason: 'leadingFormulaSymbol' })
  })

  it('先頭の @ と、2文字目より後の記号は断らない', () => {
    const withAt = descriptionsOf(edit(registered(), { type: 'add', text: '@会費', kana: 'KAIHI' }))
    const withInnerSymbol = descriptionsOf(edit(registered(), { type: 'add', text: '会費-1月', kana: 'KAIHI1' }))

    expect(withAt.at(-1)?.text).toBe('@会費')
    expect(withInnerSymbol.at(-1)?.text).toBe('会費-1月')
  })

  it('同じ摘要が登録にあれば、duplicateText を返す', () => {
    expect(edit(registered(), { type: 'add', text: '1月分', kana: 'ICHIGATSU' })).toEqual({ ok: false, reason: 'duplicateText' })
  })

  it.each(['ぶんぼうぐ', 'BUN BOGU', 'ＢＵＮ'])('KANA が半角の英字と数字でない（%s）なら、invalidKana を返す', (kana) => {
    expect(edit(registered(), { type: 'add', text: '架空の文房具', kana })).toEqual({ ok: false, reason: 'invalidKana' })
  })

  it('摘要の文字数に上限はない', () => {
    const long = '架'.repeat(300)

    expect(descriptionsOf(edit(registered(), { type: 'add', text: long, kana: '' })).at(-1)?.text).toBe(long)
  })
})

describe('摘要の文字を変える', () => {
  it('その摘要の文字だけが変わり、ID と KANA は同じまま', () => {
    const result = edit(registered(), { type: 'setText', id: 't_aaaaaaaaaaa2', text: '架空の宅配便' })

    expect(descriptionsOf(result)).toEqual([
      { id: 't_aaaaaaaaaaa1', text: '1月分', kana: '1GATSU' },
      { id: 't_aaaaaaaaaaa2', text: '架空の宅配便', kana: 'TEIKIBIN' },
    ])
  })

  it('空にすると、emptyText を返す', () => {
    expect(edit(registered(), { type: 'setText', id: 't_aaaaaaaaaaa2', text: '' })).toEqual({ ok: false, reason: 'emptyText' })
  })

  it('ほかの登録と同じ文字にすると、duplicateText を返す', () => {
    expect(edit(registered(), { type: 'setText', id: 't_aaaaaaaaaaa2', text: '1月分' })).toEqual({ ok: false, reason: 'duplicateText' })
  })

  it('登録にある記号の摘要を、別の記号の摘要に変えると、leadingFormulaSymbol を返す', () => {
    const descriptions: Description[] = [{ id: 't_aaaaaaaaaaa3', text: '=架空の古い摘要', kana: 'FURUI' }]

    expect(edit(descriptions, { type: 'setText', id: 't_aaaaaaaaaaa3', text: '＋架空の新しい摘要' })).toEqual({ ok: false, reason: 'leadingFormulaSymbol' })
  })

  it('登録にある記号の摘要を、同じ文字のまま確定すると断らず、一覧は変わらない', () => {
    const descriptions: Description[] = [{ id: 't_aaaaaaaaaaa3', text: '=架空の古い摘要', kana: 'FURUI' }]

    expect(descriptionsOf(edit(descriptions, { type: 'setText', id: 't_aaaaaaaaaaa3', text: '=架空の古い摘要' }))).toEqual(descriptions)
  })
})

describe('摘要の KANA を変える', () => {
  it('その摘要の KANA だけが変わる', () => {
    const result = edit(registered(), { type: 'setKana', id: 't_aaaaaaaaaaa1', kana: 'ICHIGATSU' })

    expect(descriptionsOf(result)).toEqual([
      { id: 't_aaaaaaaaaaa1', text: '1月分', kana: 'ICHIGATSU' },
      { id: 't_aaaaaaaaaaa2', text: '架空の定期便', kana: 'TEIKIBIN' },
    ])
  })

  it('KANA を空にできる', () => {
    expect(descriptionsOf(edit(registered(), { type: 'setKana', id: 't_aaaaaaaaaaa1', kana: '' }))[0]).toEqual({ id: 't_aaaaaaaaaaa1', text: '1月分', kana: '' })
  })

  it('半角の英字と数字でなければ、invalidKana を返す', () => {
    expect(edit(registered(), { type: 'setKana', id: 't_aaaaaaaaaaa1', kana: 'いちがつ' })).toEqual({ ok: false, reason: 'invalidKana' })
  })
})

describe('摘要を消す', () => {
  it('その摘要だけが一覧から消える', () => {
    expect(descriptionsOf(edit(registered(), { type: 'delete', id: 't_aaaaaaaaaaa1' }))).toEqual([{ id: 't_aaaaaaaaaaa2', text: '架空の定期便', kana: 'TEIKIBIN' }])
  })
})
