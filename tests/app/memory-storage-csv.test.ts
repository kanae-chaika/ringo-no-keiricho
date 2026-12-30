// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryStorage } from '../../src/storage/memoryStorage'

// ブラウザ用の実装の、CSV の書き出し。窓の代わりを渡すと名前と中身を受け取れ、渡さなければダウンロードにする。
const BOM = '\uFEFF'
const NAME = '2027年_仕訳日記帳.csv'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('窓の代わりを渡したとき', () => {
  it('名前と、先頭に BOM を付けた中身を渡し、書けたら saved を返す', async () => {
    const saveCsvFile = vi.fn(async (_name: string, _text: string) => 'saved' as const)

    expect(await createMemoryStorage({ saveCsvFile }).saveCsv(NAME, '番号,日付\r\n')).toBe('saved')

    expect(saveCsvFile.mock.calls).toEqual([[NAME, `${BOM}番号,日付\r\n`]])
  })

  it('取りやめたときは、失敗にせず canceled を返す', async () => {
    const storage = createMemoryStorage({ saveCsvFile: async () => 'canceled' })

    expect(await storage.saveCsv(NAME, '番号,日付\r\n')).toBe('canceled')
  })

  it('書けなかったときは、失敗として返す', async () => {
    const storage = createMemoryStorage({
      saveCsvFile: async () => {
        throw new Error('書けない')
      },
    })

    await expect(storage.saveCsv(NAME, '番号,日付\r\n')).rejects.toThrow('書けない')
  })
})

describe('窓の代わりを渡さないとき（yarn dev）', () => {
  it('その名前と中身のファイルを1回ダウンロードし、saved を返す', async () => {
    const url = 'blob:csv'
    const blobs: Blob[] = []
    const revoked: string[] = []
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      blobs.push(blob as Blob)
      return url
    })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((target) => {
      revoked.push(target)
    })
    // 押したときの、リンクの中身と、解放の済んだ URL
    const downloads: { name: string; href: string; revokedBefore: string[] }[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push({ name: this.download, href: this.href, revokedBefore: [...revoked] })
    })

    expect(await createMemoryStorage().saveCsv(NAME, '番号,日付\r\n')).toBe('saved')

    expect(downloads).toEqual([{ name: NAME, href: url, revokedBefore: [] }])
    expect(blobs).toHaveLength(1)
    // Blob の text() は先頭の BOM を落とすので、バイト列で比べる
    expect(new Uint8Array(await blobs[0]!.arrayBuffer())).toEqual(new TextEncoder().encode(`${BOM}番号,日付\r\n`))
    await vi.waitFor(() => expect(revoked).toEqual([url]))
  })
})
