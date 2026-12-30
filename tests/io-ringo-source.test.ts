import { describe, expect, it } from 'vitest'
import { detectRingoFile } from '@core/io'
import { ringoTextBytes, textLine } from './fixtures/ringoText'
import { buildTienBytes, createTienSpec } from './fixtures/tienFile'

// 選んだファイルが、帳簿ファイル（.tien）か書き出しテキストかを、中身で見分ける（Issue 旧#59）。
// ファイルの名前は受け取らないので、拡張子が違っていても、同じ結果になる。

describe('RingoKeiriTien のファイルの種類を、中身で見分ける', () => {
  it('typedstream の印で始まるバイト列は、帳簿ファイル（.tien）', () => {
    expect(detectRingoFile(buildTienBytes(createTienSpec()))).toBe('tien')
  })

  it('書き出しテキストのバイト列は、書き出しテキスト', () => {
    const line = textLine({ flag: '1111', date: '20250108', debit: { account: '消耗品費', amount: 1280 }, credit: { account: '現金', amount: 1280 }, text: '文房具' })

    expect(detectRingoFile(ringoTextBytes([line]))).toBe('text')
  })

  it('typedstream の印で始まらないバイト列は、書き出しテキストとして扱う（読めるかどうかは、読み取りが確かめる）', () => {
    expect(detectRingoFile(new TextEncoder().encode('streamtyped'))).toBe('text')
    expect(detectRingoFile(new Uint8Array(0))).toBe('text')
  })
})
