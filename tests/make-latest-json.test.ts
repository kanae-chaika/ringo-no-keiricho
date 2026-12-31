import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { describe, expect, it } from 'vitest'
// @ts-expect-error 型の無いスクリプト（release.yml が node で動かす）
import { makeLatestJson } from '../scripts/make-latest-json.mjs'

// Tauri の公開鍵・署名と同じ形（minisign の文字を base64 にしたもの）を、使い捨ての鍵で作る
function createKey(id: string) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const wrap = (algorithm: string, body: Buffer) => {
    const line = Buffer.concat([Buffer.from(algorithm), Buffer.from(id), body]).toString('base64')
    return Buffer.from(`untrusted comment: test\n${line}\n`).toString('base64')
  }
  return {
    pubkey: wrap('Ed', publicKey.export({ format: 'der', type: 'spki' }).subarray(-32)),
    sign: (file: Buffer) => wrap('ED', sign(null, createHash('blake2b512').update(file).digest(), privateKey)),
  }
}

const archive = Buffer.from('app')
const base = { archive, version: '0.2.0', url: 'https://example.com/app.tar.gz' }

describe('latest.json を作る', () => {
  it('アプリの公開鍵で確かめた署名を入れる', () => {
    const key = createKey('aaaaaaaa')
    const signature = key.sign(archive)

    expect(makeLatestJson({ ...base, signature: `${signature}\n`, pubkey: key.pubkey })).toEqual({
      version: '0.2.0',
      platforms: { 'darwin-aarch64': { signature, url: base.url } },
    })
  })

  it('公開鍵が空・公開鍵に余分な空白がある・鍵の組が違う・中身が違うときは作らない', () => {
    const key = createKey('aaaaaaaa')
    const signature = key.sign(archive)

    expect(() => makeLatestJson({ ...base, signature, pubkey: '' })).toThrow('pubkey が空です')
    expect(() => makeLatestJson({ ...base, signature, pubkey: `${key.pubkey}\n` })).toThrow('余分な文字')
    expect(() => makeLatestJson({ ...base, signature, pubkey: createKey('bbbbbbbb').pubkey })).toThrow('組が違います')
    expect(() => makeLatestJson({ ...base, archive: Buffer.from('other'), signature, pubkey: key.pubkey })).toThrow('署名が正しくありません')
  })
})
