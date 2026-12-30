// RingoKeiriTien の帳簿ファイル（.tien）を読む（要件定義.md 7章、Issue 旧#59）。
// typedstream の木（typedstream.ts）から、事業所・勘定科目・補助科目・事業部・摘要の登録・資産の台帳と、
// 帳簿の形にする前の仕訳（ImportedJournal）を作る。元の値（コード・区分の名前・事業部など）は、そのまま残す。
// 帳簿には入れない。読めないファイルは、読めた所までを返さずに、理由の種類を1つ返して断る。
//
// 推定・未確認の所に頼る読み方は、値が合わなければ止める:
//   0.7.11 の事業所か仕訳のキーが無く、古いキーがある → olderVersion（変換しない）
//   1〜6番のキーが無い・知らないキーがある・知らないクラスがある・クラスの版や項目の型の並びが違う → unknownFormat
//   小数を使う帳簿（decimalPrecision が0でない） → decimalAmounts
//   日付が UTC の0時でない・定型伝票の日付で伝票番号が正 → unknownFormat。会計期間の外 → outOfRange
//   同じ伝票番号の仕訳の日付・種類が違う・出納帳の伝票番号に仕訳が2件以上 → unknownFormat
//   片側の科目が −1 で金額が0でない・両側が −1・科目が諸口（999）・片側だけ0円・負の金額 → unknownFormat
//   資本の変動の項目が初めの値（科目 −1・金額 0・事業部 −1 か 0）でない → unknownFormat
//   事業部99（すべての事業部）でない開始残高の合計が、99の値と違う・99が無い → unknownFormat
//   伝票・開始残高の借方と貸方の合計が違う → unbalanced
//   補助科目の親のコードが違う・コードが0〜99の外・重なる → unknownFormat
//   伝票番号が0以下の仕訳（定型伝票など） → 読まずに skipped
//   独自のクラスの物（区分・勘定科目・仕訳・資産など）を、2か所から指している → unknownFormat（文字列・日付・配列は、何度指していてもよい）
//   文字列を指す所ごとのバイト数の合計が、ファイルの大きさの上限を超える → tooLarge
//   区分の木が、根から32段を超える → unknownFormat
import { MAX_AMOUNT, OPENING_AMOUNT, isInRange } from './ranges'
import { MAX_IMPORT_BYTES, MAX_IMPORT_VOUCHERS, rejectImport, runToEnd } from './importResult'
import type { ImportReadResult, ImportRejectionKind, ImportSteps } from './importResult'
import { readTypedstreamSteps } from './typedstream'
import type { TsField, TsObject } from './typedstream'
import type { ImportedEntry, ImportedJournal, ImportedLine, ImportedOpening, ImportedVoucher, SkippedSource } from '../model'

// ---- 読み取った結果の形 ----

export type TienOffice = {
  name: string
  isCorporation: boolean
  // 金額の小数点以下の桁数。0 のファイルだけを読む
  decimalPrecision: number
  // 会計期間（最初の月の最初の日〜最後の月の最後の日）
  periodStart: string
  periodEnd: string
}

// 開始残高（事業部ごと）。事業部コード99は、すべての事業部の合計
export type TienOpeningValue = { divisionCode: number; amount: number }

export type TienSubAccount = {
  code: number
  name: string
  kana: string
  isActive: boolean
  openings: TienOpeningValue[]
}

export type TienAccount = {
  code: number
  name: string
  kana: string
  // 区分の、根からの名前（「資産の部/流動資産」）
  categoryName: string
  isDebit: boolean
  // 出納帳を持てる勘定科目か
  hasCashbook: boolean
  // 「使用する」か
  isActive: boolean
  // 集計のグループと、種類のビット（元の値のまま）
  group: number
  type: number
  openings: TienOpeningValue[]
  subAccounts: TienSubAccount[]
}

export type TienDivision = { code: number; name: string; kana: string; isActive: boolean }

export type TienDescription = { text: string; kana: string; isActive: boolean }

export type TienDescriptionGroup = { name: string; descriptions: TienDescription[] }

// 資産の台帳の1件（元の値のまま。アプリの資産の形には直さない）
export type TienAsset = {
  name: string
  managementCode: string
  quantity: number
  accountCode: number
  subAccountCode: number
  divisionCode: number
  note: string
  acquiredOn: string
  acquisitionType: string
  disposedOn: string | null
  cost: number
  // 期首までの償却額の合計
  openingAccumulated: number
  // 償却方法（日本語の文字列のまま）
  method: string
  usefulLife: number
  residualPercent: number
  limitPercent: number
  // 事業専用割合（小数もありうる）
  businessPercent: number
  ordinaryDepreciation: number
  increaseDepreciation: number
  extraDepreciation: number
  specialDepreciation: number
  revisedBaseBookValue: number
  roundingType: number
  decreases: { date: string; amount: number }[]
  // 償却率の表の名前
  rateTable: string
}

export type TienBook = {
  office: TienOffice
  accounts: TienAccount[]
  divisions: TienDivision[]
  descriptionGroups: TienDescriptionGroup[]
  assets: TienAsset[]
  journal: ImportedJournal
}

// ---- 決まった値 ----

// 外側の辞書のキー。1〜6番は必ずある。7〜9番は、無ければ空の配列
const KEYS = {
  office: 'RingoKeiri data of Kaisya for Ver. 0.7.11',
  rootCategory: 'RingoKeiri data of Root Kamoku Kubun',
  divisions: 'RingoKeiri data of Jigyoubu Array',
  descriptionGroups: 'RingoKeiri data of Tekiyou Group Array',
  entries: 'RingoKeiri data of Shiwake Array for Ver. 0.7.11',
  bookmarks: 'RingoKeiri data of Furikaedenpyou Bookmark Array',
  assets: 'RingoKeiri data of Genkasyoukyaku Shisan Array for Ver. 0.7.11',
  changeReasons: 'RingoKeiri data of Hendou Reason Array',
  menuItems: 'RingoKeiri data of Sub Menu Item Array',
} as const

const REQUIRED_KEYS: readonly (keyof typeof KEYS)[] = ['office', 'rootCategory', 'divisions', 'descriptionGroups', 'entries', 'bookmarks']

// 0.7.11 より前の版が使ったキー（事業所・仕訳・資産）
const LEGACY_KEYS: readonly string[] = ['RingoKeiri data of Kaisya', 'RingoKeiri data of Shiwake Array', 'RingoKeiri data of Genkasyoukyaku Shisan Array']

// 読み方の分かっているクラス。ほかのクラスがあれば、知らない形として断る
const KNOWN_CLASSES: ReadonlySet<string> = new Set([
  'NSObject',
  'NSString',
  'NSMutableString',
  'NSArray',
  'NSMutableArray',
  'NSDictionary',
  'NSMutableDictionary',
  'NSDate',
  'Kaisya0_7_11',
  'Month0_7_11',
  'Shiwake0_7_11',
  'KamokuKubun',
  'Kamoku',
  'HojyoKamoku',
  'StartBalance',
  'Jigyoubu',
  'TekiyouGroup',
  'Tekiyou',
  'Bookmark',
  'GenkasyoukyakuShisan0_7_11',
  'GenkasyoukyakuShisanDecrease0_7_11',
  'HendouReason',
  'SubMenuItemOfDenpyouAndCyouhyouMenuItem',
  'DenpyouAndCyouhyou',
])

// クラスの版と、項目の型の並び（1文字が1項目）。版が null のクラスは、資料に版が無いので型の並びだけを確かめる
type ClassLayout = { name: string; version: number | null; codes: string }

const LAYOUT = {
  // 事業所: 名前、法人か、真偽6つ、期、年度、小数点以下の桁数、次の伝票番号2つ、月の配列、文字列5つ、
  //         真偽と日付の組2つ、報告書の期間の日付2つ、真偽、文字列5つ、配列、文字列2つ、真偽3つ
  office: { name: 'Kaisya0_7_11', version: 0, codes: '@ccccccci@iii@@@@@@c@c@@@c@@@@@@@@ccc' },
  // 月: 名前、最初の日、最後の日
  month: { name: 'Month0_7_11', version: 0, codes: '@@@' },
  // 仕訳: 日付、伝票番号、借方（科目・相手・補助・相手・金額・事業部・相手）、貸方（同じ）、摘要、変動事由、種類、配列の位置、真偽、
  //       資本の変動（借方の科目・金額・事業部、貸方の科目・金額・事業部）、真偽
  entry: { name: 'Shiwake0_7_11', version: 1, codes: '@iiiiiqiiiiiiqii@@iiciqiiqic' },
  // 区分: 名前、根からの名前、子の区分、勘定科目、元にした表の名前（nil のことがある）
  category: { name: 'KamokuKubun', version: 1, codes: '@@@@@' },
  // 勘定科目: コード、名前、KANA、開始残高、合算の代表、合算の名前、使用、仕訳で使用、借方科目か、出納帳を持てるか、真偽2つ、
  //           ショートカット、画面の選択、グループ、種類、補助科目、使用中の補助科目の数
  account: { name: 'Kamoku', version: 10, codes: 'i@@@i@cccccciciI@i' },
  // 補助科目: コード、名前、KANA、開始残高、使用、仕訳で使用、画面の選択、親のコード、ショートカット
  subAccount: { name: 'HojyoKamoku', version: 5, codes: 'i@@@cccii' },
  // 開始残高: 事業部コード、金額
  opening: { name: 'StartBalance', version: 0, codes: 'iq' },
  // 事業部: コード、名前、KANA、使用、仕訳で使用
  division: { name: 'Jigyoubu', version: 1, codes: 'i@@cc' },
  // 摘要のグループ: 名前、摘要、「その他」か、画面の位置
  descriptionGroup: { name: 'TekiyouGroup', version: 0, codes: '@@ci' },
  // 摘要: 文字列、KANA、使用、画面の位置
  description: { name: 'Tekiyou', version: 1, codes: '@@ci' },
  // 資産: 名前、管理コード、数量、科目・補助科目・事業部のコード、備考、取得日、取得方法、除却日、取得価額、期首償却額累計、
  //       償却方法、耐用年数、残存割合、償却限度割合、事業専用割合、普通・増加・割増・特別償却額、改定の帳簿価額、丸め方、
  //       減少履歴、償却率の表の名前、並び順
  asset: { name: 'GenkasyoukyakuShisan0_7_11', version: null, codes: '@@iiii@@@@qq@idddqqqqqi@@i' },
  // 資産の減少: 日付、金額
  decrease: { name: 'GenkasyoukyakuShisanDecrease0_7_11', version: null, codes: '@q' },
  // ブックマーク（取り込まない。形だけを確かめる）: 伝票番号、名前、真偽
  bookmark: { name: 'Bookmark', version: 0, codes: 'i@c' },
  // 変動事由（取り込まない）
  changeReason: { name: 'HendouReason', version: 0, codes: '@' },
  // メニューの項目（取り込まない）
  menuItem: { name: 'SubMenuItemOfDenpyouAndCyouhyouMenuItem', version: null, codes: '@@@I@' },
} as const satisfies Record<string, ClassLayout>

// 決算整理の仕訳の日付と、定型伝票の日付
const CLOSING_DATE = '1984-01-01'
const REGULAR_DATE = '1984-01-02'

// すべての事業部（合計の入れ物）の事業部コード
const ALL_DIVISIONS = 99

// 未設定のコード
const NO_CODE = -1

// 諸口の科目コード
const MISCELLANEOUS_CODE = 999

// 区分の木の深さの上限（根の区分が1段目。RingoKeiriTien の区分の木は4段まで）
const MAX_CATEGORY_DEPTH = 32

// 補助科目コードの範囲
const SUB_ACCOUNT_CODE = { min: 0, max: 99 }

// 仕訳の種類（0: 振替伝票、1・2: 出納帳）
const TRANSFER_KIND = 0
const ENTRY_KINDS: ReadonlySet<number> = new Set([0, 1, 2])

// NSDate の基準の日（2001-01-01 00:00:00 UTC）と、1日の秒数
const NS_DATE_REFERENCE_MS = Date.UTC(2001, 0, 1)
const SECONDS_PER_DAY = 86_400

// ---- 中身を調べる小さな関数 ----

class TienFailure {
  constructor(
    readonly kind: ImportRejectionKind,
    readonly message: string,
  ) {}
}

function fail(kind: ImportRejectionKind, message: string): never {
  throw new TienFailure(kind, message)
}

function classNames(object: TsObject): string[] {
  return object.classes.map((item) => item.name)
}

function hasClassNames(object: TsObject, names: readonly string[]): boolean {
  const actual = classNames(object)
  return actual.length === names.length && actual.every((name, index) => name === names[index])
}

// 読み終えた独自のクラスの物。参照で同じ物を何度も指すファイルは、小さくても読む量が増えるので、2回目で断る
type ReadObjects = Set<TsObject>

// クラスの版と型の並びを確かめて、項目を返す
function fieldsOf(object: TsObject | null, layout: ClassLayout, label: string, readObjects: ReadObjects): readonly TsField[] {
  if (object === null) fail('unknownFormat', `${label}が nil`)
  if (readObjects.has(object)) fail('unknownFormat', `${label}が、ほかの所と同じ物を指している`)
  readObjects.add(object)
  if (!hasClassNames(object, [layout.name, 'NSObject'])) fail('unknownFormat', `${label}のクラスが ${layout.name} でない（${classNames(object).join(' < ')}）`)
  const version = object.classes[0].version
  if (layout.version !== null && version !== layout.version) fail('unknownFormat', `${label}（${layout.name}）の版 ${version} が ${layout.version} でない`)
  const codes = object.fields.map((field) => field.code).join('')
  if (codes !== layout.codes) fail('unknownFormat', `${label}（${layout.name}）の項目の型の並び「${codes}」が「${layout.codes}」でない`)
  return object.fields
}

function integerAt(fields: readonly TsField[], index: number): number {
  const field = fields[index]
  if (field.code !== 'c' && field.code !== 'i' && field.code !== 'I' && field.code !== 'q') throw new Error(`項目 ${index} が整数でない（型の並びを確かめたあとに呼ぶ）`)
  return field.value
}

function doubleAt(fields: readonly TsField[], index: number): number {
  const field = fields[index]
  if (field.code !== 'd') throw new Error(`項目 ${index} が小数でない（型の並びを確かめたあとに呼ぶ）`)
  return field.value
}

function objectAt(fields: readonly TsField[], index: number): TsObject | null {
  const field = fields[index]
  if (field.code !== '@') throw new Error(`項目 ${index} が物でない（型の並びを確かめたあとに呼ぶ）`)
  return field.value
}

function booleanAt(fields: readonly TsField[], index: number, label: string): boolean {
  const value = integerAt(fields, index)
  if (value !== 0 && value !== 1) fail('unknownFormat', `${label}の真偽の値が ${value}`)
  return value === 1
}

const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true })

// NSString・NSMutableString の中身。前後の空白も、そのまま返す
function stringOf(object: TsObject | null, label: string): string {
  if (object === null) fail('unknownFormat', `${label}が nil`)
  if (!hasClassNames(object, ['NSString', 'NSObject']) && !hasClassNames(object, ['NSMutableString', 'NSString', 'NSObject'])) fail('unknownFormat', `${label}が文字列でない`)
  const [content] = object.fields
  if (object.fields.length !== 1 || content.code !== '+') fail('unknownFormat', `${label}の文字列の中身の形が違う`)
  try {
    return UTF8_DECODER.decode(content.value)
  } catch {
    return fail('corrupt', `${label}を、文字として読めない`)
  }
}

function stringAt(fields: readonly TsField[], index: number, label: string): string {
  return stringOf(objectAt(fields, index), label)
}

// 値を使わない文字列の項目（nil でもよい）
function checkOptionalString(fields: readonly TsField[], index: number, label: string): void {
  const object = objectAt(fields, index)
  if (object !== null) stringOf(object, label)
}

function itemsOf(object: TsObject | null, label: string): TsObject[] {
  if (object === null) fail('unknownFormat', `${label}が nil`)
  if (!hasClassNames(object, ['NSArray', 'NSObject']) && !hasClassNames(object, ['NSMutableArray', 'NSArray', 'NSObject'])) fail('unknownFormat', `${label}が配列でない`)
  const [count, ...items] = object.fields
  if (count === undefined || count.code !== 'i' || count.value !== items.length) fail('unknownFormat', `${label}の要素の数が合わない`)
  return items.map((item, index) => {
    if (item.code !== '@' || item.value === null) fail('unknownFormat', `${label}の ${index + 1}番目が物でない`)
    return item.value
  })
}

function itemsAt(fields: readonly TsField[], index: number, label: string): TsObject[] {
  return itemsOf(objectAt(fields, index), label)
}

function entriesOfDictionary(object: TsObject): [string, TsObject][] {
  if (!hasClassNames(object, ['NSDictionary', 'NSObject']) && !hasClassNames(object, ['NSMutableDictionary', 'NSDictionary', 'NSObject'])) fail('unknownFormat', 'いちばん外側が辞書でない')
  const [count, ...items] = object.fields
  if (count === undefined || count.code !== 'i' || count.value * 2 !== items.length) fail('unknownFormat', '外側の辞書の要素の数が合わない')
  const pairs: [string, TsObject][] = []
  for (let index = 0; index < items.length; index += 2) {
    const key = items[index]
    const value = items[index + 1]
    if (key.code !== '@' || value.code !== '@' || value.value === null) fail('unknownFormat', '外側の辞書のキーか値が物でない')
    pairs.push([stringOf(key.value, '外側の辞書のキー'), value.value])
  }
  return pairs
}

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0')
}

// NSDate を "2025-01-08" の形にする。UTC の0時でない日付は、読み方が合わないので断る
function dateOf(object: TsObject | null, label: string): string {
  if (object === null) fail('unknownFormat', `${label}が nil`)
  if (!hasClassNames(object, ['NSDate', 'NSObject'])) fail('unknownFormat', `${label}が日付（NSDate）でない`)
  const [seconds] = object.fields
  if (object.fields.length !== 1 || seconds.code !== 'd') fail('unknownFormat', `${label}の日付の中身の形が違う`)
  if (!Number.isInteger(seconds.value / SECONDS_PER_DAY)) fail('unknownFormat', `${label}の日時が、UTC の0時でない`)
  const date = new Date(NS_DATE_REFERENCE_MS + seconds.value * 1000)
  const year = date.getUTCFullYear()
  if (Number.isNaN(date.getTime()) || year < 1 || year > 9999) fail('unknownFormat', `${label}の日付が、読める範囲の外`)
  return `${pad(year, 4)}-${pad(date.getUTCMonth() + 1, 2)}-${pad(date.getUTCDate(), 2)}`
}

function dateAt(fields: readonly TsField[], index: number, label: string): string {
  return dateOf(objectAt(fields, index), label)
}

// 木の全部の物（同じ物を何度も指していても、1回だけ返す）
function* objectsIn(root: TsObject): Generator<TsObject, void, void> {
  const seen = new Set<TsObject>()
  const stack: TsObject[] = [root]
  while (stack.length > 0) {
    const object = stack.pop() as TsObject
    if (seen.has(object)) continue
    seen.add(object)
    yield object
    for (const field of object.fields) {
      if (field.code === '@' && field.value !== null) stack.push(field.value)
    }
  }
}

// 文字列の形の物（長さの付いたバイト列が1つ）のバイト数。ほかの形の物は0
function stringBytesOf(object: TsObject): number {
  const [content] = object.fields
  return object.fields.length === 1 && content.code === '+' ? content.value.length : 0
}

// 文字列は、指している所ごとに読む。同じ文字列を何度も指すファイルは、小さくても読む量が増えるので、
// 指している所ごとのバイト数の合計を、どの文字列を読むよりも先に確かめる
function checkStringVolume(root: TsObject): void {
  let total = 0
  for (const object of objectsIn(root)) {
    for (const field of object.fields) {
      if (field.code !== '@' || field.value === null) continue
      total += stringBytesOf(field.value)
      if (total > MAX_IMPORT_BYTES) fail('tooLarge', `文字列を指す所ごとのバイト数の合計が、上限（${MAX_IMPORT_BYTES}バイト）を超える`)
    }
  }
}

// 知らないクラスの物が無いか
function checkKnownClasses(root: TsObject): void {
  for (const object of objectsIn(root)) {
    const unknown = object.classes.find((item) => !KNOWN_CLASSES.has(item.name))
    if (unknown !== undefined) fail('unknownFormat', `知らないクラス ${unknown.name} の物がある`)
  }
}

// ---- 各部分の読み取り ----

function readOffice(object: TsObject, readObjects: ReadObjects): TienOffice {
  const fields = fieldsOf(object, LAYOUT.office, '事業所', readObjects)
  const decimalPrecision = integerAt(fields, 10)
  // 小数を使う帳簿は、金額を丸めずに断る（金額の読み方が変わるので、ほかの所より先に調べる）
  if (decimalPrecision !== 0) fail('decimalAmounts', `金額の小数点以下の桁数が ${decimalPrecision}桁の帳簿`)
  const months = itemsAt(fields, 13, '会計期間の月').map((month, index) => {
    const monthFields = fieldsOf(month, LAYOUT.month, `会計期間の ${index + 1}番目の月`, readObjects)
    stringAt(monthFields, 0, '月の名前')
    return { start: dateAt(monthFields, 1, '月の最初の日'), end: dateAt(monthFields, 2, '月の最後の日') }
  })
  if (months.length === 0) fail('unknownFormat', '会計期間の月が無い')
  const periodStart = months[0].start
  const periodEnd = months[months.length - 1].end
  if (periodStart > periodEnd) fail('unknownFormat', '会計期間の最初の日が、最後の日より後')
  return { name: stringAt(fields, 0, '事業所の名前'), isCorporation: booleanAt(fields, 1, '法人か'), decimalPrecision, periodStart, periodEnd }
}

function readOpenings(object: TsObject | null, label: string, readObjects: ReadObjects): TienOpeningValue[] {
  const openings = itemsOf(object, `${label}の開始残高`).map((item) => {
    const fields = fieldsOf(item, LAYOUT.opening, `${label}の開始残高`, readObjects)
    return { divisionCode: integerAt(fields, 0), amount: integerAt(fields, 1) }
  })
  if (new Set(openings.map((opening) => opening.divisionCode)).size !== openings.length) fail('unknownFormat', `${label}の開始残高に、同じ事業部が2つある`)
  for (const opening of openings) {
    if (!isInRange(opening.amount, OPENING_AMOUNT)) fail('outOfRange', `${label}の開始残高 ${opening.amount} が、入力できる範囲の外`)
  }
  const parts = openings.filter((opening) => opening.divisionCode !== ALL_DIVISIONS)
  if (parts.length > 0) {
    const all = openings.find((opening) => opening.divisionCode === ALL_DIVISIONS)
    const sum = parts.reduce((total, opening) => total + opening.amount, 0)
    if (all === undefined || all.amount !== sum) fail('unknownFormat', `${label}の、事業部ごとの開始残高の合計が、すべての事業部の値と合わない`)
  }
  return openings
}

// すべての事業部の開始残高（事業部をまとめた金額）
function totalOpening(openings: readonly TienOpeningValue[]): number {
  return openings.find((opening) => opening.divisionCode === ALL_DIVISIONS)?.amount ?? 0
}

function readSubAccount(object: TsObject, account: { code: number; name: string }, readObjects: ReadObjects): TienSubAccount {
  const fields = fieldsOf(object, LAYOUT.subAccount, `勘定科目「${account.name}」の補助科目`, readObjects)
  const code = integerAt(fields, 0)
  const name = stringAt(fields, 1, '補助科目の名前')
  const label = `補助科目「${account.name}／${name}」`
  if (!isInRange(code, SUB_ACCOUNT_CODE)) fail('unknownFormat', `${label}のコード ${code} が、0〜99の外`)
  if (integerAt(fields, 7) !== account.code) fail('unknownFormat', `${label}の親のコードが、入っている勘定科目と違う`)
  booleanAt(fields, 5, label)
  booleanAt(fields, 6, label)
  return { code, name, kana: stringAt(fields, 2, `${label}の KANA`), isActive: booleanAt(fields, 4, label), openings: readOpenings(objectAt(fields, 3), label, readObjects) }
}

function readAccount(object: TsObject, categoryName: string, readObjects: ReadObjects): TienAccount {
  const fields = fieldsOf(object, LAYOUT.account, `区分「${categoryName}」の勘定科目`, readObjects)
  const code = integerAt(fields, 0)
  const name = stringAt(fields, 1, '勘定科目の名前')
  const label = `勘定科目「${name}」（${code}）`
  if (code < 0 || code === MISCELLANEOUS_CODE) fail('unknownFormat', `${label}のコードが、勘定科目に使えない値`)
  checkOptionalString(fields, 5, `${label}の合算の名前`)
  for (const index of [7, 10, 11, 13]) booleanAt(fields, index, label)
  const subAccounts = itemsAt(fields, 16, `${label}の補助科目`).map((sub) => readSubAccount(sub, { code, name }, readObjects))
  if (new Set(subAccounts.map((sub) => sub.code)).size !== subAccounts.length) fail('unknownFormat', `${label}に、同じコードの補助科目が2つある`)
  return {
    code,
    name,
    kana: stringAt(fields, 2, `${label}の KANA`),
    categoryName,
    isDebit: booleanAt(fields, 8, label),
    hasCashbook: booleanAt(fields, 9, label),
    isActive: booleanAt(fields, 6, label),
    group: integerAt(fields, 14),
    type: integerAt(fields, 15),
    openings: readOpenings(objectAt(fields, 3), label, readObjects),
    subAccounts,
  }
}

// 区分の木をたどって、勘定科目を区分の順に並べる。
// 子の区分が、ほかの所に書いた区分への参照なら、typedstream の入れ子の深さの上限では木の深さが抑えられないので、ここで深さを確かめる
function readCategory(object: TsObject, accounts: TienAccount[], depth: number, readObjects: ReadObjects): void {
  if (depth > MAX_CATEGORY_DEPTH) fail('unknownFormat', `勘定科目の区分の木が、上限（${MAX_CATEGORY_DEPTH}段）より深い`)
  const fields = fieldsOf(object, LAYOUT.category, '勘定科目の区分', readObjects)
  stringAt(fields, 0, '区分の名前')
  const longName = stringAt(fields, 1, '区分の根からの名前')
  checkOptionalString(fields, 4, '区分の元にした表の名前')
  for (const account of itemsAt(fields, 3, `区分「${longName}」の勘定科目`)) accounts.push(readAccount(account, longName, readObjects))
  for (const child of itemsAt(fields, 2, `区分「${longName}」の子の区分`)) readCategory(child, accounts, depth + 1, readObjects)
}

function readDivision(object: TsObject, readObjects: ReadObjects): TienDivision {
  const fields = fieldsOf(object, LAYOUT.division, '事業部', readObjects)
  booleanAt(fields, 4, '事業部')
  return { code: integerAt(fields, 0), name: stringAt(fields, 1, '事業部の名前'), kana: stringAt(fields, 2, '事業部の KANA'), isActive: booleanAt(fields, 3, '事業部') }
}

function readDescriptionGroup(object: TsObject, readObjects: ReadObjects): TienDescriptionGroup {
  const fields = fieldsOf(object, LAYOUT.descriptionGroup, '摘要のグループ', readObjects)
  booleanAt(fields, 2, '摘要のグループ')
  const descriptions = itemsAt(fields, 1, '摘要の登録').map((item) => {
    const itemFields = fieldsOf(item, LAYOUT.description, '摘要', readObjects)
    return { text: stringAt(itemFields, 0, '摘要'), kana: stringAt(itemFields, 1, '摘要の KANA'), isActive: booleanAt(itemFields, 2, '摘要') }
  })
  return { name: stringAt(fields, 0, '摘要のグループの名前'), descriptions }
}

function readAsset(object: TsObject, index: number, readObjects: ReadObjects): TienAsset {
  const label = `資産の台帳の ${index + 1}番目`
  const fields = fieldsOf(object, LAYOUT.asset, label, readObjects)
  const disposed = objectAt(fields, 9)
  const decreases = itemsAt(fields, 23, `${label}の減少履歴`).map((item) => {
    const decreaseFields = fieldsOf(item, LAYOUT.decrease, `${label}の減少履歴`, readObjects)
    return { date: dateAt(decreaseFields, 0, `${label}の減少日`), amount: integerAt(decreaseFields, 1) }
  })
  return {
    name: stringAt(fields, 0, `${label}の名前`),
    managementCode: stringAt(fields, 1, `${label}の管理コード`),
    quantity: integerAt(fields, 2),
    accountCode: integerAt(fields, 3),
    subAccountCode: integerAt(fields, 4),
    divisionCode: integerAt(fields, 5),
    note: stringAt(fields, 6, `${label}の備考`),
    acquiredOn: dateAt(fields, 7, `${label}の取得日`),
    acquisitionType: stringAt(fields, 8, `${label}の取得方法`),
    disposedOn: disposed === null ? null : dateOf(disposed, `${label}の除却日`),
    cost: integerAt(fields, 10),
    openingAccumulated: integerAt(fields, 11),
    method: stringAt(fields, 12, `${label}の償却方法`),
    usefulLife: integerAt(fields, 13),
    residualPercent: doubleAt(fields, 14),
    limitPercent: doubleAt(fields, 15),
    businessPercent: doubleAt(fields, 16),
    ordinaryDepreciation: integerAt(fields, 17),
    increaseDepreciation: integerAt(fields, 18),
    extraDepreciation: integerAt(fields, 19),
    specialDepreciation: integerAt(fields, 20),
    revisedBaseBookValue: integerAt(fields, 21),
    roundingType: integerAt(fields, 22),
    decreases,
    rateTable: stringAt(fields, 24, `${label}の償却率の表の名前`),
  }
}

// 取り込まないもの（ブックマーク・変動事由・メニューの項目）の形だけを確かめる
function checkUnusedItems(items: readonly TsObject[], layout: ClassLayout, label: string, readObjects: ReadObjects): void {
  for (const item of items) {
    const fields = fieldsOf(item, layout, label, readObjects)
    fields.forEach((field, index) => {
      if (field.code === '@' && field.value !== null && classNames(field.value)[0] !== 'DenpyouAndCyouhyou') stringAt(fields, index, label)
    })
  }
}

// ---- 仕訳 ----

type BookIndex = {
  accountByCode: ReadonlyMap<number, TienAccount>
  divisionByCode: ReadonlyMap<number, TienDivision>
  period: { start: string; end: string }
}

// 仕訳の片側。科目が −1 の側は null（金額は0でなければ断る）
type EntrySide = { entry: ImportedEntry; accountCode: number; subAccountCode: number } | null

function readSide(fields: readonly TsField[], offset: number, index: BookIndex, label: string): EntrySide {
  const accountCode = integerAt(fields, offset)
  const subAccountCode = integerAt(fields, offset + 2)
  const amount = integerAt(fields, offset + 4)
  const divisionCode = integerAt(fields, offset + 5)
  if (accountCode === NO_CODE) {
    if (amount !== 0 || subAccountCode !== NO_CODE || divisionCode !== NO_CODE) fail('unknownFormat', `${label}: 勘定科目の無い側に、金額・補助科目・事業部がある`)
    return null
  }
  if (accountCode === MISCELLANEOUS_CODE) fail('unknownFormat', `${label}: 勘定科目が諸口（999）`)
  if (amount < 0) fail('unknownFormat', `${label}: 金額が負の数`)
  if (amount > MAX_AMOUNT) fail('outOfRange', `${label}: 金額 ${amount} が、入力できる上限（${MAX_AMOUNT}）を超える`)
  const account = index.accountByCode.get(accountCode)
  if (account === undefined) fail('unknownFormat', `${label}: 勘定科目のコード ${accountCode} が、勘定科目の一覧に無い`)
  let subAccountName: string | null = null
  if (subAccountCode !== NO_CODE) {
    const sub = account.subAccounts.find((candidate) => candidate.code === subAccountCode)
    if (sub === undefined) fail('unknownFormat', `${label}: 補助科目のコード ${subAccountCode} が、勘定科目「${account.name}」に無い`)
    subAccountName = sub.name
  }
  let division: string | null = null
  if (divisionCode !== NO_CODE) {
    const found = index.divisionByCode.get(divisionCode)
    if (found === undefined) fail('unknownFormat', `${label}: 事業部のコード ${divisionCode} が、事業部の一覧に無い`)
    division = found.name
  }
  return { entry: { accountName: account.name, subAccountName, division, amount }, accountCode, subAccountCode }
}

// 作っている途中の伝票（同じ伝票番号の仕訳をまとめる）
type VoucherDraft = { voucher: ImportedVoucher; kind: number }

type JournalRead = { journal: Omit<ImportedJournal, 'openings'>; usedAccounts: { accountCode: number; subAccountCode: number }[] }

function readEntries(entries: readonly TsObject[], index: BookIndex, readObjects: ReadObjects): JournalRead {
  const drafts = new Map<number, VoucherDraft>()
  const skipped: SkippedSource[] = []
  const usedAccounts: { accountCode: number; subAccountCode: number }[] = []
  entries.forEach((object, position) => {
    const sourceLine = position + 1
    const label = `仕訳の ${sourceLine}番目`
    const fields = fieldsOf(object, LAYOUT.entry, label, readObjects)
    const no = integerAt(fields, 1)
    const kind = integerAt(fields, 18)
    const text = stringAt(fields, 16, `${label}の摘要`)
    checkOptionalString(fields, 17, `${label}の変動事由`)
    booleanAt(fields, 20, label)
    booleanAt(fields, 27, label)
    if (!ENTRY_KINDS.has(kind)) fail('unknownFormat', `${label}: 仕訳の種類 ${kind} が、知らない値`)
    // 借方と貸方の、科目・金額・事業部。事業部の初めの値は、ファイルによって −1 か 0
    const isCapitalChangeUnset = [21, 24].every((start) => {
      const divisionCode = integerAt(fields, start + 2)
      return integerAt(fields, start) === NO_CODE && integerAt(fields, start + 1) === 0 && (divisionCode === NO_CODE || divisionCode === 0)
    })
    if (!isCapitalChangeUnset) fail('unknownFormat', `${label}: 資本の変動の項目が、初めの値でない`)
    // 伝票番号が0以下の仕訳（定型伝票など）は、読まずに飛ばす（RingoKeiriTien の集計も飛ばす）
    if (no <= 0) {
      skipped.push({ sourceLine, reason: 'nonPositiveNo' })
      return
    }
    // 飛ばす仕訳の日付は、日付でなく文字列のことがあるので、飛ばしたあとに読む
    const date = dateAt(fields, 0, `${label}の日付`)
    if (date === REGULAR_DATE) fail('unknownFormat', `${label}: 定型伝票の日付なのに、伝票番号が正`)
    const isClosing = date === CLOSING_DATE
    if (!isClosing && (date < index.period.start || date > index.period.end)) fail('outOfRange', `${label}: 日付 ${date} が、会計期間（${index.period.start}〜${index.period.end}）の外`)
    const debit = readSide(fields, 2, index, `${label}の借方`)
    const credit = readSide(fields, 9, index, `${label}の貸方`)
    if (debit === null && credit === null) fail('unknownFormat', `${label}: 借方も貸方も、勘定科目が無い`)
    const draft = drafts.get(no)
    if (draft === undefined) {
      drafts.set(no, { voucher: { sourceLine, closing: isClosing, date: isClosing ? null : date, lines: [] }, kind })
    } else {
      if (draft.voucher.closing !== isClosing || (draft.voucher.date ?? CLOSING_DATE) !== date) fail('unknownFormat', `${label}: 同じ伝票番号 ${no} の仕訳と、日付が違う`)
      if (draft.kind !== TRANSFER_KIND || kind !== TRANSFER_KIND) fail('unknownFormat', `${label}: 出納帳の伝票番号 ${no} に、仕訳が2件以上ある`)
    }
    const amounts = [debit, credit].flatMap((side) => (side === null ? [] : [side.entry.amount]))
    if (amounts.every((amount) => amount === 0) && amounts.length === 2) {
      skipped.push({ sourceLine, reason: 'zeroAmounts' })
      return
    }
    if (amounts.some((amount) => amount === 0)) fail('unknownFormat', `${label}: 片側だけ0円`)
    for (const side of [debit, credit]) {
      if (side !== null) usedAccounts.push({ accountCode: side.accountCode, subAccountCode: side.subAccountCode })
    }
    const line: ImportedLine = { sourceLine, debit: debit?.entry ?? null, credit: credit?.entry ?? null, text }
    ;(drafts.get(no) as VoucherDraft).voucher.lines.push(line)
  })
  const vouchers = [...drafts.values()].map((draft) => draft.voucher).filter((voucher) => voucher.lines.length > 0)
  if (vouchers.length > MAX_IMPORT_VOUCHERS) fail('tooLarge', `伝票の数が上限（${MAX_IMPORT_VOUCHERS}件）を超える`)
  for (const voucher of vouchers) {
    const debitTotal = safeSum(voucher.lines.map((line) => line.debit?.amount ?? 0))
    const creditTotal = safeSum(voucher.lines.map((line) => line.credit?.amount ?? 0))
    if (debitTotal !== creditTotal) fail('unbalanced', `仕訳の ${voucher.sourceLine}番目から始まる伝票の、借方の合計 ${debitTotal} と貸方の合計 ${creditTotal} が違う`)
  }
  return { journal: { vouchers, skipped }, usedAccounts }
}

// 整数の合計。安全に表せる範囲を超えたら、範囲の外として断る
function safeSum(amounts: readonly number[]): number {
  let total = 0
  for (const amount of amounts) {
    total += amount
    if (!Number.isSafeInteger(total)) fail('outOfRange', '金額の合計が、計算できる範囲を超える')
  }
  return total
}

// 開始残高（事業部をまとめた金額）。0円のものは入れない。借方と貸方の合計が違えば断る
function readJournalOpenings(accounts: readonly TienAccount[]): ImportedOpening[] {
  const signed = safeSum(accounts.map((account) => (account.isDebit ? totalOpening(account.openings) : -totalOpening(account.openings))))
  if (signed !== 0) fail('unbalanced', `開始残高の借方と貸方の合計が、${Math.abs(signed)}円違う`)
  return accounts.flatMap((account) => {
    const side = account.isDebit ? ('debit' as const) : ('credit' as const)
    const rows: ImportedOpening[] = []
    const amount = totalOpening(account.openings)
    if (amount !== 0) rows.push({ accountName: account.name, subAccountName: null, side, amount })
    for (const sub of account.subAccounts) {
      const subAmount = totalOpening(sub.openings)
      if (subAmount !== 0) rows.push({ accountName: account.name, subAccountName: sub.name, side, amount: subAmount })
    }
    return rows
  })
}

// 仕訳・開始残高で使う勘定科目・補助科目は、名前で突き合わせるので、名前が空のもの・同じ名前がほかにあるものは断る
function checkUsedNames(accounts: readonly TienAccount[], used: readonly { accountCode: number; subAccountCode: number }[]): void {
  const accountCountByName = new Map<string, number>()
  for (const account of accounts) accountCountByName.set(account.name, (accountCountByName.get(account.name) ?? 0) + 1)
  const accountByCode = new Map(accounts.map((account) => [account.code, account]))
  for (const { accountCode, subAccountCode } of used) {
    const account = accountByCode.get(accountCode) as TienAccount
    if (account.name === '') fail('unknownFormat', `名前の無い勘定科目（${accountCode}）に、仕訳か開始残高がある`)
    if ((accountCountByName.get(account.name) ?? 0) > 1) fail('unknownFormat', `仕訳か開始残高のある勘定科目「${account.name}」と同じ名前の勘定科目が、ほかにもある`)
    if (subAccountCode === NO_CODE) continue
    const sub = account.subAccounts.find((candidate) => candidate.code === subAccountCode) as TienSubAccount
    if (sub.name === '' || account.subAccounts.filter((candidate) => candidate.name === sub.name).length > 1) {
      fail('unknownFormat', `勘定科目「${account.name}」の、仕訳か開始残高のある補助科目の名前が、空か、ほかの補助科目と同じ`)
    }
  }
}

function openingUsages(accounts: readonly TienAccount[]): { accountCode: number; subAccountCode: number }[] {
  return accounts.flatMap((account) => [
    ...(totalOpening(account.openings) !== 0 ? [{ accountCode: account.code, subAccountCode: NO_CODE }] : []),
    ...account.subAccounts.filter((sub) => totalOpening(sub.openings) !== 0).map((sub) => ({ accountCode: account.code, subAccountCode: sub.code })),
  ])
}

// ---- 外側 ----

function readBook(root: TsObject): TienBook {
  checkStringVolume(root)
  const pairs = entriesOfDictionary(root)
  const keys = pairs.map(([key]) => key)
  if (new Set(keys).size !== keys.length) fail('unknownFormat', '外側の辞書に、同じキーが2つある')
  const hasCurrentKeys = keys.includes(KEYS.office) && keys.includes(KEYS.entries)
  if (!hasCurrentKeys && keys.some((key) => LEGACY_KEYS.includes(key))) fail('olderVersion', '0.7.11 より前の版が保存した帳簿ファイル')
  const knownKeys: readonly string[] = Object.values(KEYS)
  const unknownKey = keys.find((key) => !knownKeys.includes(key))
  if (unknownKey !== undefined) fail('unknownFormat', `外側の辞書に、知らないキー「${unknownKey}」がある`)
  const missing = REQUIRED_KEYS.find((name) => !keys.includes(KEYS[name]))
  if (missing !== undefined) fail('unknownFormat', `外側の辞書に、キー「${KEYS[missing]}」が無い`)
  checkKnownClasses(root)
  const valueOf = (name: keyof typeof KEYS): TsObject | null => pairs.find(([key]) => key === KEYS[name])?.[1] ?? null
  const arrayOf = (name: keyof typeof KEYS, label: string): TsObject[] => {
    const value = valueOf(name)
    return value === null ? [] : itemsOf(value, label)
  }

  const readObjects: ReadObjects = new Set()
  const office = readOffice(valueOf('office') as TsObject, readObjects)
  const accounts: TienAccount[] = []
  readCategory(valueOf('rootCategory') as TsObject, accounts, 1, readObjects)
  if (new Set(accounts.map((account) => account.code)).size !== accounts.length) fail('unknownFormat', '同じコードの勘定科目が2つある')
  const divisions = arrayOf('divisions', '事業部の配列').map((item) => readDivision(item, readObjects))
  if (new Set(divisions.map((division) => division.code)).size !== divisions.length) fail('unknownFormat', '同じコードの事業部が2つある')
  const descriptionGroups = arrayOf('descriptionGroups', '摘要のグループの配列').map((item) => readDescriptionGroup(item, readObjects))
  const assets = arrayOf('assets', '資産の台帳').map((item, position) => readAsset(item, position, readObjects))
  checkUnusedItems(arrayOf('bookmarks', 'ブックマークの配列'), LAYOUT.bookmark, 'ブックマーク', readObjects)
  checkUnusedItems(arrayOf('changeReasons', '変動事由の配列'), LAYOUT.changeReason, '変動事由', readObjects)
  checkUnusedItems(arrayOf('menuItems', 'メニューの項目の配列'), LAYOUT.menuItem, 'メニューの項目', readObjects)

  const index: BookIndex = {
    accountByCode: new Map(accounts.map((account) => [account.code, account])),
    divisionByCode: new Map(divisions.map((division) => [division.code, division])),
    period: { start: office.periodStart, end: office.periodEnd },
  }
  const read = readEntries(arrayOf('entries', '仕訳の配列'), index, readObjects)
  const openings = readJournalOpenings(accounts)
  checkUsedNames(accounts, [...read.usedAccounts, ...openingUsages(accounts)])
  return { office, accounts, divisions, descriptionGroups, assets, journal: { vouchers: read.journal.vouchers, openings, skipped: read.journal.skipped } }
}

// 区切りごとに進み具合を返しながら、.tien を読む
export function* readTienSteps(bytes: Uint8Array): ImportSteps<TienBook> {
  if (bytes.length > MAX_IMPORT_BYTES) return rejectImport('tooLarge', `ファイルの大きさが、上限（${MAX_IMPORT_BYTES}バイト）を超える`)
  const tree = yield* readTypedstreamSteps(bytes)
  if (!tree.ok) return tree
  try {
    return { ok: true, value: readBook(tree.value) }
  } catch (error) {
    if (error instanceof TienFailure) return rejectImport(error.kind, error.message)
    throw error
  }
}

export function readTien(bytes: Uint8Array): ImportReadResult<TienBook> {
  return runToEnd(readTienSteps(bytes))
}
