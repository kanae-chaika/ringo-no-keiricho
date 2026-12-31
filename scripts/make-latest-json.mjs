// アプリの更新用の latest.json を作る（docs/release.md）。.github/workflows/release.yml が使う。
// 作る前に、更新用のファイルの署名を、アプリに入れた公開鍵（tauri.conf.json の pubkey）で確かめる。
// 鍵の組が違うまま公開すると、使っている人のアプリが更新を断り、直した版も届けられないため。
// 使い方: node scripts/make-latest-json.mjs <更新用のファイル> <その .sig> <更新用のファイルの URL> <書く場所>
import { createHash, createPublicKey, verify } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const KEY_ID_LENGTH = 8
// ed25519 の公開鍵（32バイト）の前に付けると、DER の形になる
const ED25519_DER_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

// Tauri の公開鍵と .sig は、minisign の形（1行目が説明、2行目が中身）の文字を、さらに base64 にしたもの
function readMinisign(text, name) {
  const line = Buffer.from(text.trim(), 'base64').toString('utf-8').split('\n')[1]
  if (line === undefined) throw new Error(`${name}の形が合いません`)
  const bytes = Buffer.from(line, 'base64')
  return { algorithm: bytes.subarray(0, 2).toString(), keyId: bytes.subarray(2, 2 + KEY_ID_LENGTH), body: bytes.subarray(2 + KEY_ID_LENGTH) }
}

export function verifySignature(archive, signature, pubkey) {
  if (pubkey === '') throw new Error('src-tauri/tauri.conf.json の pubkey が空です')
  // アプリは空白や改行の混じった公開鍵を読めない。Node は読めてしまうので、ここで断る
  if (Buffer.from(pubkey, 'base64').toString('base64') !== pubkey) throw new Error('src-tauri/tauri.conf.json の pubkey に、余分な文字（空白・改行など）があります')
  const key = readMinisign(pubkey, '公開鍵')
  const signed = readMinisign(signature, '署名')
  if (!key.keyId.equals(signed.keyId)) throw new Error('署名した鍵と、src-tauri/tauri.conf.json の pubkey の組が違います')
  // ED は、ファイルの BLAKE2b のハッシュへの署名
  if (signed.algorithm !== 'ED') throw new Error(`署名の種類（${signed.algorithm}）を確かめられません`)
  const publicKey = createPublicKey({ key: Buffer.concat([ED25519_DER_PREFIX, key.body]), format: 'der', type: 'spki' })
  const hash = createHash('blake2b512').update(archive).digest()
  if (!verify(null, hash, publicKey, signed.body)) throw new Error('更新用のファイルの署名が正しくありません')
}

export function makeLatestJson({ archive, signature, pubkey, version, url }) {
  verifySignature(archive, signature, pubkey)
  return { version, platforms: { 'darwin-aarch64': { signature: signature.trim(), url } } }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [archivePath, signaturePath, url, outputPath] = process.argv.slice(2)
  if (outputPath === undefined) throw new Error('引数が足りません')
  const config = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf-8'))
  const latest = makeLatestJson({
    archive: readFileSync(archivePath),
    signature: readFileSync(signaturePath, 'utf-8'),
    pubkey: config.plugins.updater.pubkey,
    version: config.version,
    url,
  })
  writeFileSync(outputPath, `${JSON.stringify(latest, null, 2)}\n`)
}
