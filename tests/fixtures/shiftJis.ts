// 文字列を Shift_JIS のバイト列にする（書き出しテキストのテスト用）。
// 変換の表を自分では持たず、TextDecoder で全部のバイトの組を読んで、逆引きの表を作る。

const LEAD_BYTE_RANGES: readonly (readonly [number, number])[] = [
  [0x81, 0x9f],
  [0xe0, 0xfc],
]

let cachedTable: Map<string, readonly number[]> | null = null

function buildTable(): Map<string, readonly number[]> {
  const decoder = new TextDecoder('shift_jis', { fatal: true })
  const table = new Map<string, readonly number[]>()
  const add = (bytes: readonly number[]): void => {
    let text: string
    try {
      text = decoder.decode(Uint8Array.from(bytes))
    } catch {
      // 文字が割り当てられていないバイトの組
      return
    }
    // 同じ文字に2つのバイトの組があるときは、先に見つけたほう（小さいほう）を使う
    if (!table.has(text)) table.set(text, bytes)
  }
  for (let single = 0x00; single <= 0x7f; single++) add([single])
  // 半角カナ
  for (let single = 0xa1; single <= 0xdf; single++) add([single])
  for (const [from, to] of LEAD_BYTE_RANGES) {
    for (let lead = from; lead <= to; lead++) {
      for (let trail = 0x40; trail <= 0xfc; trail++) {
        if (trail !== 0x7f) add([lead, trail])
      }
    }
  }
  return table
}

export function encodeShiftJis(text: string): Uint8Array {
  cachedTable ??= buildTable()
  const bytes: number[] = []
  for (const char of text) {
    const encoded = cachedTable.get(char)
    if (encoded === undefined) throw new Error(`Shift_JIS に無い文字: ${char}`)
    bytes.push(...encoded)
  }
  return Uint8Array.from(bytes)
}
