// NSArchiver（typedstream）のバイト列を、テストの中で組み立てる。実際の帳簿ファイルは使わない。
// バイト列の細部（印の値、整数の書き方、参照の番号の振り方）は推定で、出典は無い。
//   先頭: 04 0B "streamtyped" 81 E8 03（版 1000）
//   整数: −110〜127 は1バイト。81 のあとに2バイト、82 のあとに4バイト（どちらも下の桁が先）
//   小数: 整数の値なら整数の形。ほかは 83 のあとに8バイト
//   84 は新しい物・クラス・文字列、85 は nil、86 は物の終わり、92 からは参照（番号 = 値 + 110）
//   文字列（型の文字とクラスの名前）の表と、物の表は別。クラスも物の表に入る。物の番号は、クラスより先に取る

const TAG_INT16 = 0x81
const TAG_INT32 = 0x82
const TAG_DOUBLE = 0x83
const TAG_NEW = 0x84
const TAG_NIL = 0x85
const TAG_END_OF_OBJECT = 0x86
const FIRST_REFERENCE = -110

const SYSTEM_VERSION = 1000

export type TsIntegerType = 'c' | 'i' | 'I' | 'q'

// 物の中の1項目（型の文字と値）
export type TsField =
  | { type: TsIntegerType; value: number }
  | { type: 'd'; value: number }
  | { type: '@'; value: TsObject | null }
  // 長さの付いたバイト列（NSString の中身）
  | { type: '+'; value: Uint8Array }

// 物。classes は、自分のクラスから NSObject までの [名前, 版]
export type TsObject = { classes: readonly (readonly [string, number])[]; fields: readonly TsField[] }

export class TypedstreamWriter {
  private readonly bytes: number[] = []
  private readonly strings = new Map<string, number>()
  private readonly classNumbers = new Map<string, number>()
  private readonly objectNumbers = new Map<TsObject, number>()
  private objectCount = 0

  header(systemVersion: number = SYSTEM_VERSION): this {
    this.raw(0x04)
    this.integer(11)
    this.raw(...new TextEncoder().encode('streamtyped'))
    this.integer(systemVersion)
    return this
  }

  raw(...bytes: number[]): this {
    this.bytes.push(...bytes)
    return this
  }

  // 長いバイト列（引数に並べると、数の上限を超える長さ）
  private rawBytes(bytes: Uint8Array): this {
    for (const byte of bytes) this.bytes.push(byte)
    return this
  }

  integer(value: number): this {
    if (!Number.isInteger(value)) throw new Error(`整数でない値: ${value}`)
    if (value >= FIRST_REFERENCE && value <= 127) return this.raw(value & 0xff)
    const view = new DataView(new ArrayBuffer(4))
    if (value >= -0x8000 && value <= 0x7fff) {
      view.setInt16(0, value, true)
      return this.raw(TAG_INT16, view.getUint8(0), view.getUint8(1))
    }
    if (value >= -0x80000000 && value <= 0xffffffff) {
      view.setInt32(0, value | 0, true)
      return this.raw(TAG_INT32, view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3))
    }
    throw new Error(`4バイトに入らない整数は、書き方が分からないので組み立てない: ${value}`)
  }

  double(value: number): this {
    if (Number.isInteger(value) && value >= -0x80000000 && value <= 0x7fffffff) return this.integer(value)
    const view = new DataView(new ArrayBuffer(8))
    view.setFloat64(0, value, true)
    this.raw(TAG_DOUBLE)
    for (let index = 0; index < 8; index++) this.raw(view.getUint8(index))
    return this
  }

  // 型の文字・クラスの名前。2回目からは参照にする
  sharedString(text: string): this {
    const known = this.strings.get(text)
    if (known !== undefined) return this.integer(known + FIRST_REFERENCE)
    this.strings.set(text, this.strings.size)
    const encoded = new TextEncoder().encode(text)
    return this.raw(TAG_NEW).integer(encoded.length).raw(...encoded)
  }

  field(field: TsField): this {
    this.sharedString(field.type)
    if (field.type === '@') return this.object(field.value)
    if (field.type === 'd') return this.double(field.value)
    if (field.type === '+') return this.integer(field.value.length).rawBytes(field.value)
    return this.integer(field.value)
  }

  object(object: TsObject | null): this {
    if (object === null) return this.raw(TAG_NIL)
    const known = this.objectNumbers.get(object)
    if (known !== undefined) return this.integer(known + FIRST_REFERENCE)
    this.raw(TAG_NEW)
    this.objectNumbers.set(object, this.objectCount++)
    this.classChain(object.classes)
    for (const field of object.fields) this.field(field)
    return this.raw(TAG_END_OF_OBJECT)
  }

  private classChain(classes: readonly (readonly [string, number])[]): void {
    for (const [name, version] of classes) {
      const known = this.classNumbers.get(name)
      if (known !== undefined) {
        // 既に書いたクラスは参照にする。その先のクラスは、参照先が持つ
        this.integer(known + FIRST_REFERENCE)
        return
      }
      this.raw(TAG_NEW).sharedString(name).integer(version)
      this.classNumbers.set(name, this.objectCount++)
    }
    this.raw(TAG_NIL)
  }

  toBytes(): Uint8Array {
    return Uint8Array.from(this.bytes)
  }
}

const NS_OBJECT = ['NSObject', 0] as const

export function customObject(className: string, version: number, fields: readonly TsField[]): TsObject {
  return { classes: [[className, version], NS_OBJECT], fields }
}

export function nsString(text: string): TsObject {
  return { classes: [['NSString', 1], NS_OBJECT], fields: [{ type: '+', value: new TextEncoder().encode(text) }] }
}

export function nsMutableString(text: string): TsObject {
  return { classes: [['NSMutableString', 1], ['NSString', 1], NS_OBJECT], fields: [{ type: '+', value: new TextEncoder().encode(text) }] }
}

export function nsMutableArray(items: readonly (TsObject | null)[]): TsObject {
  return {
    classes: [['NSMutableArray', 0], ['NSArray', 0], NS_OBJECT],
    fields: [{ type: 'i', value: items.length }, ...items.map((value): TsField => ({ type: '@', value }))],
  }
}

export function nsMutableDictionary(pairs: readonly (readonly [TsObject, TsObject | null])[]): TsObject {
  return {
    classes: [['NSMutableDictionary', 0], ['NSDictionary', 0], NS_OBJECT],
    fields: [{ type: 'i', value: pairs.length }, ...pairs.flatMap(([key, value]): TsField[] => [{ type: '@', value: key }, { type: '@', value }])],
  }
}

// NSDate の基準の日（2001-01-01 00:00:00 UTC）
const NS_DATE_REFERENCE_MS = Date.UTC(2001, 0, 1)

// "2025-01-08"（UTC の0時）か、"2025-01-08T09:00:00Z" の形の日時
export function nsDate(date: string): TsObject {
  const ms = Date.parse(date.includes('T') ? date : `${date}T00:00:00Z`)
  if (Number.isNaN(ms)) throw new Error(`日付として読めない: ${date}`)
  return { classes: [['NSDate', 0], NS_OBJECT], fields: [{ type: 'd', value: (ms - NS_DATE_REFERENCE_MS) / 1000 }] }
}

// 物を1つ書き出したアーカイブ（NSArchiver の archivedDataWithRootObject: と同じ形）
export function archiveRootObject(root: TsObject): Uint8Array {
  return new TypedstreamWriter().header().field({ type: '@', value: root }).toBytes()
}
