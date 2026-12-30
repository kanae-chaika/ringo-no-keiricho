import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ID_PREFIXES, createId } from '@core/model'
import type { IdKind } from '@core/model'

// 保存形式.md 2章「ID の作り方」: 種類の頭文字 + `_` + ランダムな英数字12文字。

const EXPECTED_PREFIXES: Record<IdKind, string> = {
  account: 'a',
  subAccount: 's',
  description: 't',
  bookmark: 'b',
  card: 'c',
  allocation: 'p',
  voucher: 'v',
  cardUse: 'u',
  asset: 'e',
  office: 'o',
  device: 'd',
  // 履歴の batch（保存形式.md 4.7）。形は 2章の ID と同じで、頭文字は h
  historyBatch: 'h',
}

const KINDS = Object.keys(EXPECTED_PREFIXES) as IdKind[]

describe('ID_PREFIXES', () => {
  it('種類ごとの頭文字が文書の例のとおり（12種類）', () => {
    expect(ID_PREFIXES).toEqual(EXPECTED_PREFIXES)
  })

  it('初めから入っている科目の k を含まない', () => {
    expect(Object.values(ID_PREFIXES)).not.toContain('k')
  })
})

describe('createId', () => {
  it.each(KINDS)('%s の ID が「頭文字 + _ + 半角の小文字と数字12文字」の形', (kind) => {
    const id = createId(kind)
    expect(id).toMatch(new RegExp(`^${EXPECTED_PREFIXES[kind]}_[a-z0-9]{12}$`))
  })

  it('乱数の関数を渡すと、決まった ID になる', () => {
    expect(createId('account', () => 0)).toBe('a_000000000000')
    expect(createId('voucher', () => 0.999999)).toBe('v_zzzzzzzzzzzz')
  })

  it('乱数の値から、0〜9・a〜z の順に文字を選ぶ', () => {
    // 36文字のうち i 番目の文字が選ばれる値（区間の真ん中）を順に返す。
    const indexes = [0, 9, 10, 11, 25, 35, 1, 2, 3, 34, 33, 12]
    let call = 0
    const random = () => (indexes[call++ % indexes.length] + 0.5) / 36
    expect(createId('subAccount', random)).toBe('s_09abpz123yxc')
    expect(call).toBe(12)
  })

  it('既定の乱数で続けて作っても重ならない', () => {
    const ids = Array.from({ length: 1000 }, () => createId('voucher'))
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(id).toMatch(/^v_[a-z0-9]{12}$/)
  })

  it('既定の乱数で、0〜9・a〜z 以外の文字が出ない（大文字・記号を使わない）', () => {
    const chars = new Set(
      Array.from({ length: 300 }, () => createId('card').slice(2)).join(''),
    )
    for (const char of chars) expect(char).toMatch(/^[a-z0-9]$/)
    // 数字だけ・英字だけに偏る誤りを、3600文字の中に両方が出ることで確かめる。
    expect([...chars].some((char) => /[0-9]/.test(char))).toBe(true)
    expect([...chars].some((char) => /[a-z]/.test(char))).toBe(true)
  })
})

describe('保存形式.md 4.7 の batch', () => {
  const FORMAT_DOC = readFileSync(new URL('../docs/requirements/保存形式.md', import.meta.url), 'utf8')
  const row = FORMAT_DOC.split('\n').find((line) => line.startsWith('| `batch` |'))

  it('表の行に、2章の ID と同じ形・頭文字 h・例が書いてある', () => {
    expect(row).toBeDefined()
    expect(row).toContain('同じ操作の分は同じ値')
    expect(row).toContain('形は 2章の ID と同じで、頭文字は `h`（例: `h_7f3k9q2m1x8c`）')
  })

  it('文書の例と createId(historyBatch) が同じ形（h_ + 英数字12文字）', () => {
    const example = row?.match(/例: `([^`]+)`/)?.[1]
    expect(example).toMatch(/^h_[0-9a-z]{12}$/)
    expect(createId('historyBatch')).toMatch(/^h_[0-9a-z]{12}$/)
  })
})
