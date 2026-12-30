// NSArchiver（typedstream）のバイト列を、型の文字と値の木にする。中身の意味（.tien の項目）は ringoTien.ts が調べる。
// 中身は信用しない。長さ・数の欄は、確保する前に残りのバイト数と比べる。入れ子の深さ・物の数・クラスの継承の段数に上限を置く。
// 失敗は例外にせず、理由の種類を付けた結果で返す。
//
// バイト列の細部は推定（記憶ベース。出典なし）。合わない値は、読まずに断る:
//   先頭: 0x04、長さ 11、"streamtyped"、版の整数 1000
//   整数: 1バイト（−110〜127）。0x81 のあとに2バイト、0x82 のあとに4バイト（どちらも下の桁が先）
//   小数: 0x83 のあとに8バイト（下の桁が先）。整数の値なら整数の形
//   0x84 は新しい物・クラス・文字列、0x85 は nil、0x86 は物の終わり。それ以外の 0x80〜0x91 は知らない印
//   参照: 整数の形で、番号 = 値 + 110
//   文字列（型の文字・クラスの名前）の表と、物の表は別。クラスも物の表に入る。物の番号は、クラスより先に取る
import { rejectImport } from './importResult'
import type { ImportProgress, ImportReadResult, ImportRejectionKind } from './importResult'

const TAG_INT16 = 0x81
const TAG_INT32 = 0x82
const TAG_DOUBLE = 0x83
const TAG_NEW = 0x84
const TAG_NIL = 0x85
const TAG_END_OF_OBJECT = 0x86
// 印に使うバイトの範囲（0x80〜0x91）。この範囲は1バイトの整数にならない
const FIRST_TAG = 0x80
const LAST_TAG = 0x91
// 参照の番号のずれ（番号 0 は値 −110）
const REFERENCE_OFFSET = 110

const STREAM_PREFIX = 0x04
const STREAM_NAME = 'streamtyped'
const STREAM_VERSION = 1000

// 入れ子の深さの上限（.tien の深さは十数段）
const MAX_DEPTH = 64
// 物（クラスを含む）の数の上限
const MAX_OBJECTS = 5_000_000
// 1つの物のクラスの継承の段数の上限（.tien のクラスは3段まで）。物ごと・クラスごとに継承の並びを持つので、段数を先に抑える
const MAX_CLASS_CHAIN = 16
// 進み具合を返す間隔（物の数）
const PROGRESS_INTERVAL = 2000

export type TsClass = { name: string; version: number }

// 物の中の1項目。型の文字ごとに値の形が決まる
export type TsField =
  // c: char、i: int、I: unsigned int、q: long long
  | { code: 'c' | 'i' | 'I' | 'q'; value: number }
  | { code: 'd'; value: number }
  // 長さの付いたバイト列（NSString の中身）
  | { code: '+'; value: Uint8Array }
  | { code: '@'; value: TsObject | null }

export type TsObject = {
  // 自分のクラスから、いちばん上のクラスまで
  classes: readonly TsClass[]
  fields: readonly TsField[]
}

// 読み取りの途中で見つけた、断る理由
class TsFailure {
  constructor(
    readonly kind: ImportRejectionKind,
    readonly message: string,
  ) {}
}

function fail(kind: ImportRejectionKind, message: string): never {
  throw new TsFailure(kind, message)
}

// 物の表の1つ。作っている途中の物・クラスは、参照できない
type TableEntry = { type: 'object'; object: TsObject } | { type: 'class'; chain: readonly TsClass[] } | { type: 'building' }

const STRING_DECODER = new TextDecoder('utf-8', { fatal: true })

class Reader {
  private position = 0
  private readonly strings: string[] = []
  private readonly table: TableEntry[] = []
  private sinceProgress = 0

  constructor(private readonly bytes: Uint8Array) {}

  get isAtEnd(): boolean {
    return this.position === this.bytes.length
  }

  progress(): ImportProgress {
    return { done: this.position, total: this.bytes.length }
  }

  private require(length: number): void {
    if (length > this.bytes.length - this.position) fail('truncated', `${this.position}バイト目から ${length}バイトを読もうとしたが、残りが足りない`)
  }

  private byte(): number {
    this.require(1)
    return this.bytes[this.position++]
  }

  private peek(): number {
    this.require(1)
    return this.bytes[this.position]
  }

  private take(length: number): Uint8Array {
    this.require(length)
    const taken = this.bytes.subarray(this.position, this.position + length)
    this.position += length
    return taken
  }

  // 整数の形（1バイト・2バイト・4バイト）。印のバイトは整数にならない
  private integerAfter(first: number): number {
    if (first === TAG_INT16) {
      const [low, high] = this.take(2)
      const value = low | (high << 8)
      return value >= 0x8000 ? value - 0x10000 : value
    }
    if (first === TAG_INT32) {
      const [b0, b1, b2, b3] = this.take(4)
      return (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >> 0
    }
    if (first === TAG_DOUBLE) fail('unknownFormat', `${this.position}バイト目: 整数の位置に、8バイトの形がある`)
    if (first >= FIRST_TAG && first <= LAST_TAG) fail('corrupt', `${this.position}バイト目: 整数の位置に、知らない印 0x${first.toString(16)} がある`)
    return first >= 0x80 ? first - 0x100 : first
  }

  integer(): number {
    return this.integerAfter(this.byte())
  }

  private double(): number {
    const first = this.byte()
    if (first !== TAG_DOUBLE) return this.integerAfter(first)
    const view = new DataView(this.take(8).slice().buffer)
    const value = view.getFloat64(0, true)
    if (!Number.isFinite(value)) fail('unknownFormat', '小数の値が、有限の数でない')
    return value
  }

  private length(): number {
    const value = this.integer()
    if (value < 0) fail('corrupt', `${this.position}バイト目: 長さが負の数`)
    return value
  }

  // 型の文字・クラスの名前（文字列の表に入る）
  private sharedString(): string {
    const first = this.byte()
    if (first === TAG_NEW) {
      const encoded = this.take(this.length())
      let text: string
      try {
        text = STRING_DECODER.decode(encoded)
      } catch {
        return fail('corrupt', '型の文字・クラスの名前を、文字として読めない')
      }
      this.strings.push(text)
      return text
    }
    if (first === TAG_NIL) fail('corrupt', `${this.position}バイト目: 型の文字・クラスの名前の位置が nil`)
    const index = this.integerAfter(first) + REFERENCE_OFFSET
    if (index < 0 || index >= this.strings.length) fail('corrupt', `${this.position}バイト目: 文字列の参照 ${index} が、文字列の表（${this.strings.length}件）の外`)
    return this.strings[index]
  }

  private addToTable(entry: TableEntry): number {
    if (this.table.length >= MAX_OBJECTS) fail('tooLarge', `物の数が上限（${MAX_OBJECTS}）を超える`)
    this.table.push(entry)
    return this.table.length - 1
  }

  private referenced(first: number): TableEntry {
    const index = this.integerAfter(first) + REFERENCE_OFFSET
    if (index < 0 || index >= this.table.length) fail('corrupt', `${this.position}バイト目: 物の参照 ${index} が、物の表（${this.table.length}件）の外`)
    const entry = this.table[index]
    if (entry.type === 'building') fail('unknownFormat', `${this.position}バイト目: 作っている途中の物 ${index} を指している`)
    return entry
  }

  // 自分のクラスから上のクラスまで。既に出たクラスは参照で、その先は参照先が持つ
  private classChain(): TsClass[] {
    const created: { index: number; value: TsClass }[] = []
    let rest: readonly TsClass[] = []
    for (;;) {
      const first = this.byte()
      if (first === TAG_NIL) break
      if (first === TAG_NEW) {
        if (created.length >= MAX_CLASS_CHAIN) fail('unknownFormat', `${this.position}バイト目: クラスの継承が上限（${MAX_CLASS_CHAIN}段）を超える`)
        const name = this.sharedString()
        const version = this.integer()
        created.push({ index: this.addToTable({ type: 'building' }), value: { name, version } })
        continue
      }
      const entry = this.referenced(first)
      if (entry.type !== 'class') fail('unknownFormat', `${this.position}バイト目: クラスの位置が、クラスでない物を指している`)
      if (created.length + entry.chain.length > MAX_CLASS_CHAIN) fail('unknownFormat', `${this.position}バイト目: クラスの継承が上限（${MAX_CLASS_CHAIN}段）を超える`)
      rest = entry.chain
      break
    }
    const chain = [...created.map((item) => item.value), ...rest]
    if (chain.length === 0) fail('unknownFormat', `${this.position}バイト目: 物にクラスが無い`)
    created.forEach((item, offset) => {
      this.table[item.index] = { type: 'class', chain: chain.slice(offset) }
    })
    return chain
  }

  *object(depth: number): Generator<ImportProgress, TsObject | null, void> {
    const first = this.byte()
    if (first === TAG_NIL) return null
    if (first !== TAG_NEW) {
      const entry = this.referenced(first)
      if (entry.type !== 'object') fail('unknownFormat', `${this.position}バイト目: 物の位置が、クラスを指している`)
      return entry.object
    }
    if (depth > MAX_DEPTH) fail('unknownFormat', `入れ子の深さが上限（${MAX_DEPTH}段）を超える`)
    if (++this.sinceProgress >= PROGRESS_INTERVAL) {
      this.sinceProgress = 0
      yield this.progress()
    }
    const index = this.addToTable({ type: 'building' })
    const classes = this.classChain()
    const fields: TsField[] = []
    while (this.peek() !== TAG_END_OF_OBJECT) {
      // 型の文字列1つ分の項目の数は、ファイルの中身で決まる。引数に並べると数の上限を超えるので、1つずつ足す
      for (const field of yield* this.fieldGroup(depth + 1)) fields.push(field)
    }
    this.position += 1
    const object: TsObject = { classes, fields }
    this.table[index] = { type: 'object', object }
    return object
  }

  // 型の文字列1つと、その値（型の文字列は、1文字ずつの値の並び）
  *fieldGroup(depth: number): Generator<ImportProgress, TsField[], void> {
    const codes = this.sharedString()
    if (codes.length === 0) fail('corrupt', `${this.position}バイト目: 型の文字列が空`)
    const fields: TsField[] = []
    for (const code of codes) {
      if (code === 'c' || code === 'i' || code === 'I' || code === 'q') fields.push({ code, value: this.typedInteger(code) })
      else if (code === 'd') fields.push({ code, value: this.double() })
      else if (code === '+') fields.push({ code, value: this.take(this.length()) })
      else if (code === '@') fields.push({ code, value: yield* this.object(depth) })
      else fail('unknownFormat', `${this.position}バイト目: 知らない型の文字「${code}」`)
    }
    return fields
  }

  // 型ごとの範囲に入る整数。unsigned int は、4バイトの形を符号なしとして読む
  private typedInteger(code: 'c' | 'i' | 'I' | 'q'): number {
    const value = this.integer()
    if (code === 'c' && (value < -0x80 || value > 0x7f)) fail('unknownFormat', `char の値 ${value} が、1バイトに入らない`)
    return code === 'I' ? value >>> 0 : value
  }

  header(): void {
    if (this.byte() !== STREAM_PREFIX) fail('unknownFormat', '先頭が typedstream の印でない')
    const nameLength = this.integer()
    if (nameLength !== STREAM_NAME.length) fail('unknownFormat', '先頭が typedstream の印でない')
    const name = this.take(nameLength)
    if (!name.every((byte, index) => byte === STREAM_NAME.charCodeAt(index))) fail('unknownFormat', '先頭が typedstream の印でない')
    const version = this.integer()
    if (version !== STREAM_VERSION) fail('unknownFormat', `typedstream の版 ${version} が ${STREAM_VERSION} でない`)
  }
}

// 先頭が typedstream の印（0x04、長さ 11、"streamtyped"）か
export function hasTypedstreamSignature(bytes: Uint8Array): boolean {
  if (bytes.length < STREAM_NAME.length + 2 || bytes[0] !== STREAM_PREFIX || bytes[1] !== STREAM_NAME.length) return false
  for (let index = 0; index < STREAM_NAME.length; index++) {
    if (bytes[index + 2] !== STREAM_NAME.charCodeAt(index)) return false
  }
  return true
}

// 物を1つだけ書いたアーカイブ（archivedDataWithRootObject: の形）を読み、その物を返す。
// 最後の物のあとに余りのバイトがあれば、壊れたファイルとして断る
export function* readTypedstreamSteps(bytes: Uint8Array): Generator<ImportProgress, ImportReadResult<TsObject>, void> {
  const reader = new Reader(bytes)
  try {
    reader.header()
    const fields = yield* reader.fieldGroup(1)
    const [root] = fields
    if (fields.length !== 1 || root.code !== '@' || root.value === null) return rejectImport('unknownFormat', '最初の値が、物1つでない')
    if (!reader.isAtEnd) return rejectImport('corrupt', '最後の物のあとに、余りのバイトがある')
    yield reader.progress()
    return { ok: true, value: root.value }
  } catch (error) {
    if (error instanceof TsFailure) return rejectImport(error.kind, error.message)
    throw error
  }
}
