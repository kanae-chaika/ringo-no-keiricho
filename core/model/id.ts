// ID の作り方（保存形式.md 2章）: 種類の頭文字 + `_` + ランダムな英数字12文字。
// 初めから入っている科目の ID（k_001 など）は連番で決まるので、ここでは作らない。

// 種類ごとの頭文字。保存形式.md の例から取ったもの。
export const ID_PREFIXES = {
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
  // 訂正・削除の履歴の batch（保存形式.md 4.7）。形は 2章の ID と同じ
  historyBatch: 'h',
} as const

export type IdKind = keyof typeof ID_PREFIXES

const ID_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz'
const ID_RANDOM_LENGTH = 12

// 0以上1未満の値を返す（Math.random と同じ約束）。
// core/ は Web 版でも使うので、Node とブラウザの両方にある globalThis.crypto を使う。
function randomWithCrypto(): number {
  return globalThis.crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32
}

// random はテストで決まった ID を作るときに渡す。
export function createId(kind: IdKind, random: () => number = randomWithCrypto): string {
  let suffix = ''
  for (let i = 0; i < ID_RANDOM_LENGTH; i++) {
    suffix += ID_CHARS[Math.floor(random() * ID_CHARS.length)]
  }
  return `${ID_PREFIXES[kind]}_${suffix}`
}
