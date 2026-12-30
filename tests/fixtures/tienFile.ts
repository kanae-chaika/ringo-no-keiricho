// 架空の .tien（RingoKeiriTien の帳簿ファイル）のバイト列を、テストの中で組み立てる。実際の帳簿ファイルは使わない。
// 中身は、テストごとに createTienSpec() で新しく作り、変えたい所だけを書き換えてから buildTienBytes() に渡す。
import { archiveRootObject, customObject, nsDate, nsMutableArray, nsMutableDictionary, nsMutableString, nsString } from './typedstreamWriter'
import type { TsField, TsObject } from './typedstreamWriter'

// 決算整理の仕訳の日付と、定型伝票の日付（どちらも決まった日付で表す）
export const TIEN_CLOSING_DATE = '1984-01-01'
export const TIEN_REGULAR_DATE = '1984-01-02'

// 「すべての事業部」の事業部コード（合計の入れ物）
export const TIEN_ALL_DIVISIONS = 99

// 償却率の表の名前（取得日が 2007年3月31日まで / 2007年4月1日から / 2012年4月1日から）
export const TIEN_RATE_TABLE = {
  until2007: 'GenkasyoukyakuShisan',
  from2007: 'GenkasyoukyakuShisan20070401',
  from2012: 'GenkasyoukyakuShisan20120401',
} as const

// 勘定科目の種類のビット
export const TIEN_TYPE = {
  profitAndLoss: 0,
  balanceSheet: 0x100,
  owner: 0x300,
  capital: 0x500,
} as const

// 外側の辞書のキー
export const TIEN_KEY = {
  office: 'RingoKeiri data of Kaisya for Ver. 0.7.11',
  legacyOffice: 'RingoKeiri data of Kaisya',
  rootCategory: 'RingoKeiri data of Root Kamoku Kubun',
  divisions: 'RingoKeiri data of Jigyoubu Array',
  descriptionGroups: 'RingoKeiri data of Tekiyou Group Array',
  entries: 'RingoKeiri data of Shiwake Array for Ver. 0.7.11',
  legacyEntries: 'RingoKeiri data of Shiwake Array',
  bookmarks: 'RingoKeiri data of Furikaedenpyou Bookmark Array',
  assets: 'RingoKeiri data of Genkasyoukyaku Shisan Array for Ver. 0.7.11',
  legacyAssets: 'RingoKeiri data of Genkasyoukyaku Shisan Array',
  changeReasons: 'RingoKeiri data of Hendou Reason Array',
  menuItems: 'RingoKeiri data of Sub Menu Item Array',
} as const

// [事業部コード, 金額]
export type TienOpeningSpec = readonly [number, number]

export type TienSubAccountSpec = {
  code: number
  name: string
  kana: string
  isActive: boolean
  openings: TienOpeningSpec[]
  // 親の勘定科目のコード。省くと、入っている勘定科目のコード
  parentCode?: number
}

export type TienAccountSpec = {
  code: number
  name: string
  kana: string
  isActive: boolean
  isDebit: boolean
  hasCashbook: boolean
  group: number
  type: number
  openings: TienOpeningSpec[]
  subAccounts: TienSubAccountSpec[]
}

export type TienCategorySpec = {
  name: string
  // 上の区分からの名前（「資産の部/流動資産」）
  longName: string
  children: TienCategorySpec[]
  accounts: TienAccountSpec[]
}

export type TienDivisionSpec = { code: number; name: string; kana: string; isActive: boolean }

export type TienDescriptionGroupSpec = {
  name: string
  isOthers: boolean
  descriptions: { text: string; kana: string; isActive: boolean }[]
}

// 仕訳の片側。無い側は null（コードは −1、金額は0で書く）
export type TienSideSpec = { account: number; sub: number; division: number; amount: number }

export type TienEntrySpec = {
  // "2025-01-08"、TIEN_CLOSING_DATE、TIEN_REGULAR_DATE。"2025-01-08T09:00:00Z" の形なら時刻も書く
  date: string
  no: number
  // 0 は振替伝票、1・2 は出納帳
  kind: 0 | 1 | 2
  debit: TienSideSpec | null
  credit: TienSideSpec | null
  text: string
  // 日付を、日付でなく文字列で書く（伝票番号が0以下の仕訳に、実物で見られる形）
  isTextDate?: boolean
  // 資本の変動の項目（借方の科目・金額・事業部、貸方の科目・金額・事業部）。無ければ、実物の初めの値
  capitalChange?: readonly [number, number, number, number, number, number]
}

export type TienAssetSpec = {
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
  // 償却方法（日本語の文字列）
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
  rateTable: string
}

export type TienSpec = {
  // legacy は、0.7.11 より前の版が保存した形（古いキーと古いクラス）
  layout: 'current' | 'legacy'
  office: {
    name: string
    isCorporation: boolean
    decimalPrecision: number
    // 月ごとの [名前, 最初の日, 最後の日]
    months: [string, string, string][]
    // 事業所の、読み取りが使わない配列の項目に入れる区分。categories の中の区分と同じ仕様のオブジェクトなら、区分の木からは参照になる
    unusedCategories: TienCategorySpec[]
  }
  categories: TienCategorySpec[]
  divisions: TienDivisionSpec[]
  descriptionGroups: TienDescriptionGroupSpec[]
  entries: TienEntrySpec[]
  bookmarks: { no: number; name: string }[]
  assets: TienAssetSpec[]
  // 外側の辞書から外すキー（TIEN_KEY の名前）
  omittedKeys: (keyof typeof TIEN_KEY)[]
  // 外側の辞書に足す、知らないキー
  extraKeys: string[]
}

const bool = (value: boolean): TsField => ({ type: 'c', value: value ? 1 : 0 })
const int = (value: number): TsField => ({ type: 'i', value })
const unsigned = (value: number): TsField => ({ type: 'I', value })
const long = (value: number): TsField => ({ type: 'q', value })
const double = (value: number): TsField => ({ type: 'd', value })
const object = (value: TsObject | null): TsField => ({ type: '@', value })
const text = (value: string): TsField => object(nsString(value))

function openingObjects(openings: readonly TienOpeningSpec[]): TsObject {
  return nsMutableArray(openings.map(([divisionCode, amount]) => customObject('StartBalance', 0, [int(divisionCode), long(amount)])))
}

function subAccountObject(sub: TienSubAccountSpec, accountCode: number): TsObject {
  return customObject('HojyoKamoku', 5, [
    int(sub.code),
    text(sub.name),
    text(sub.kana),
    object(openingObjects(sub.openings)),
    bool(sub.isActive),
    bool(false),
    bool(false),
    int(sub.parentCode ?? accountCode),
    int(-1),
  ])
}

function accountObject(account: TienAccountSpec): TsObject {
  return customObject('Kamoku', 10, [
    int(account.code),
    text(account.name),
    text(account.kana),
    object(openingObjects(account.openings)),
    int(-1),
    text(''),
    bool(account.isActive),
    bool(false),
    bool(account.isDebit),
    bool(account.hasCashbook),
    bool(false),
    bool(false),
    int(-1),
    bool(false),
    int(account.group),
    unsigned(account.type),
    object(nsMutableArray(account.subAccounts.map((sub) => subAccountObject(sub, account.code)))),
    int(account.subAccounts.filter((sub) => sub.isActive).length),
  ])
}

const ACCOUNT_LIST_NAME = 'Kamoku20060501'

// 仕様のオブジェクトごとに作った物。同じ仕様のオブジェクトを2回入れると、2回目は同じ物になる（書き出すと、1回目の物への参照になる）
type SpecObjects = Map<object, TsObject>

function objectOfSpec<T extends object>(objects: SpecObjects, spec: T, create: (spec: T) => TsObject): TsObject {
  const known = objects.get(spec)
  if (known !== undefined) return known
  const created = create(spec)
  objects.set(spec, created)
  return created
}

function categoryObject(category: TienCategorySpec, objects: SpecObjects): TsObject {
  return objectOfSpec(objects, category, () =>
    customObject('KamokuKubun', 1, [
      text(category.name),
      text(category.longName),
      object(nsMutableArray(category.children.map((child) => categoryObject(child, objects)))),
      object(nsMutableArray(category.accounts.map(accountObject))),
      // 元にした表の名前は、根の区分だけが持つ
      object(null),
    ]),
  )
}

// 同じ日付の物を使い回す日付（決算整理と定型伝票は、アプリの中で1つの物を全部の仕訳が指す）
type DateCache = Map<string, TsObject>

function sharedDate(cache: DateCache, date: string): TsObject {
  const known = cache.get(date)
  if (known !== undefined) return known
  const created = nsDate(date)
  cache.set(date, created)
  return created
}

function dateObject(cache: DateCache, date: string): TsObject {
  return date === TIEN_CLOSING_DATE || date === TIEN_REGULAR_DATE ? sharedDate(cache, date) : nsDate(date)
}

const NO_SIDE: TienSideSpec = { account: -1, sub: -1, division: -1, amount: 0 }

function entryObject(entry: TienEntrySpec, index: number, layout: TienSpec['layout'], dates: DateCache): TsObject {
  const debit = entry.debit ?? NO_SIDE
  const credit = entry.credit ?? NO_SIDE
  const common: TsField[] = [
    entry.isTextDate === true ? text(entry.date) : object(dateObject(dates, entry.date)),
    int(entry.no),
    int(debit.account),
    int(debit.account),
    int(debit.sub),
    int(debit.sub),
    long(debit.amount),
    int(debit.division),
    int(debit.division),
    int(credit.account),
    int(credit.account),
    int(credit.sub),
    int(credit.sub),
    long(credit.amount),
    int(credit.division),
    int(credit.division),
    // 摘要は、書き換えられる文字列のクラスで書く
    object(nsMutableString(entry.text)),
    text(''),
    int(entry.kind),
    int(index),
    bool(false),
  ]
  if (layout === 'legacy') return customObject('Shiwake', 2, common)
  const [debitAccount, debitAmount, debitDivision, creditAccount, creditAmount, creditDivision] = entry.capitalChange ?? [-1, 0, 0, -1, 0, 0]
  return customObject('Shiwake0_7_11', 1, [...common, int(debitAccount), long(debitAmount), int(debitDivision), int(creditAccount), long(creditAmount), int(creditDivision), bool(false)])
}

function assetObject(asset: TienAssetSpec): TsObject {
  return customObject('GenkasyoukyakuShisan0_7_11', 0, [
    text(asset.name),
    text(asset.managementCode),
    int(asset.quantity),
    int(asset.accountCode),
    int(asset.subAccountCode),
    int(asset.divisionCode),
    text(asset.note),
    object(nsDate(asset.acquiredOn)),
    text(asset.acquisitionType),
    object(asset.disposedOn === null ? null : nsDate(asset.disposedOn)),
    long(asset.cost),
    long(asset.openingAccumulated),
    text(asset.method),
    int(asset.usefulLife),
    double(asset.residualPercent),
    double(asset.limitPercent),
    double(asset.businessPercent),
    long(asset.ordinaryDepreciation),
    long(asset.increaseDepreciation),
    long(asset.extraDepreciation),
    long(asset.specialDepreciation),
    long(asset.revisedBaseBookValue),
    int(asset.roundingType),
    object(nsMutableArray(asset.decreases.map((decrease) => customObject('GenkasyoukyakuShisanDecrease0_7_11', 0, [object(nsDate(decrease.date)), long(decrease.amount)])))),
    text(asset.rateTable),
    int(0),
  ])
}

function officeObject(spec: TienSpec, objects: SpecObjects): TsObject {
  const { office } = spec
  const isLegacy = spec.layout === 'legacy'
  const months = office.months.map(([name, start, end]) => customObject(isLegacy ? 'Month' : 'Month0_7_11', 0, [text(name), object(nsDate(start)), object(nsDate(end))]))
  const termStart = office.months[0][1]
  const termEnd = office.months[office.months.length - 1][2]
  return customObject(isLegacy ? 'Kaisya' : 'Kaisya0_7_11', isLegacy ? 9 : 0, [
    text(office.name),
    bool(office.isCorporation),
    bool(false),
    bool(false),
    bool(false),
    bool(false),
    bool(false),
    bool(false),
    int(1),
    // 年度（個人のときだけ入る）
    object(office.isCorporation ? null : nsString(termStart.slice(0, 4))),
    int(office.decimalPrecision),
    int(Math.max(0, ...spec.entries.map((entry) => entry.no)) + 1),
    int(1),
    object(nsMutableArray(months)),
    text(''),
    object(null),
    object(null),
    text('決算報告書'),
    text('円'),
    bool(false),
    object(nsDate(termStart)),
    bool(false),
    object(nsDate(termEnd)),
    object(nsDate(termStart)),
    object(nsDate(termEnd)),
    bool(true),
    text(''),
    text(''),
    text(''),
    text(''),
    object(null),
    object(nsMutableArray(office.unusedCategories.map((item) => categoryObject(item, objects)))),
    text(''),
    object(null),
    bool(true),
    bool(true),
    bool(true),
  ])
}

export function buildTienBytes(spec: TienSpec): Uint8Array {
  const dates: DateCache = new Map()
  const objects: SpecObjects = new Map()
  const isLegacy = spec.layout === 'legacy'
  // 事業所の使わない配列の区分を、区分の木より先に作る（並べた順に作るので、深くつないだ区分でも、作るときに深く入れ子にならない）
  const office = officeObject(spec, objects)
  const root = customObject('KamokuKubun', 1, [
    text('勘定科目区分'),
    text(''),
    object(nsMutableArray(spec.categories.map((item) => categoryObject(item, objects)))),
    object(nsMutableArray([])),
    text(ACCOUNT_LIST_NAME),
  ])
  const contents: Partial<Record<keyof typeof TIEN_KEY, TsObject>> = {
    [isLegacy ? 'legacyOffice' : 'office']: office,
    rootCategory: root,
    divisions: nsMutableArray(spec.divisions.map((division) => customObject('Jigyoubu', 1, [int(division.code), text(division.name), text(division.kana), bool(division.isActive), bool(false)]))),
    descriptionGroups: nsMutableArray(
      spec.descriptionGroups.map((group) =>
        customObject('TekiyouGroup', 0, [
          text(group.name),
          object(nsMutableArray(group.descriptions.map((description) => customObject('Tekiyou', 1, [text(description.text), text(description.kana), bool(description.isActive), int(0)])))),
          bool(group.isOthers),
          int(0),
        ]),
      ),
    ),
    [isLegacy ? 'legacyEntries' : 'entries']: nsMutableArray(spec.entries.map((entry, index) => entryObject(entry, index, spec.layout, dates))),
    bookmarks: nsMutableArray(spec.bookmarks.map((bookmark) => customObject('Bookmark', 0, [int(bookmark.no), text(bookmark.name), bool(true)]))),
    // 古い形の資産の項目は資料に無いので、古い形では資産を空にする
    [isLegacy ? 'legacyAssets' : 'assets']: nsMutableArray(isLegacy ? [] : spec.assets.map((asset) => objectOfSpec(objects, asset, assetObject))),
    changeReasons: nsMutableArray([]),
    menuItems: nsMutableArray([]),
  }
  const pairs: [TsObject, TsObject][] = []
  for (const name of Object.keys(contents) as (keyof typeof TIEN_KEY)[]) {
    const value = contents[name]
    if (value === undefined || spec.omittedKeys.includes(name)) continue
    pairs.push([nsString(TIEN_KEY[name]), value])
  }
  for (const extra of spec.extraKeys) pairs.push([nsString(extra), nsMutableArray([])])
  return archiveRootObject(nsMutableDictionary(pairs))
}

// ---- 架空の帳簿（2025年、個人、事業部なし） ----

// 勘定科目のコード
export const TIEN_CODE = {
  cash: 101, // 現金
  deposit: 121, // 普通預金（補助科目: A銀行・B銀行）
  netBank: 131, // ネット銀行（使う人が足した。出納帳を持てる）
  dormant: 132, // 休止口座（「使用する」ではないが、開始残高がある）
  receivable: 166, // 売掛金
  crypto: 176, // 暗号資産（使う人が足した。出納帳を持てない）
  ownerDraw: 199, // 事業主貸
  vehicle: 215, // 車両運搬具
  equipment: 216, // 工具器具備品
  accumulated: 229, // 減価償却累計額
  unpaid: 314, // 未払金
  ownerLoan: 339, // 事業主借
  capital: 491, // 元入金
  reserve: 492, // 店主積立（使う人が足した。純資産の部）
  sales: 511, // 売上高
  communication: 724, // 通信費
  supplies: 728, // 消耗品費
  depreciation: 735, // 減価償却費
  rent: 737, // 地代家賃
  outsourcing: 742, // 外注工賃（使う人が足した。新しいアプリでは外注費に当てる名前）
  training: 743, // 研修費（使う人が足した）
  emptySlot: 744, // 名前の無い枠
  unused: 745, // 旧科目（「使用する」ではなく、仕訳も開始残高も無い）
  adjustment: 872, // 調整勘定（使う人が足した。その他）
} as const

// 補助科目のコード（普通預金）
export const TIEN_SUB_CODE = { bankA: 1, bankB: 2 } as const

type AccountPatch = Partial<Omit<TienAccountSpec, 'code' | 'name' | 'kana'>>

function account(code: number, name: string, kana: string, patch: AccountPatch = {}): TienAccountSpec {
  return { code, name, kana, isActive: true, isDebit: true, hasCashbook: false, group: 0, type: TIEN_TYPE.balanceSheet, openings: [], subAccounts: [], ...patch }
}

function category(name: string, longName: string, accounts: TienAccountSpec[], children: TienCategorySpec[] = []): TienCategorySpec {
  return { name, longName, children, accounts }
}

const total = (amount: number): TienOpeningSpec[] => [[TIEN_ALL_DIVISIONS, amount]]

// 開始残高（事業部コード99）: 借方 現金 50,000 + 普通預金 400,000（A銀行 300,000・B銀行 100,000）+ ネット銀行 20,000 + 休止口座 5,000 + 工具器具備品 180,000
//                           = 貸方 元入金 655,000
function sampleCategories(): TienCategorySpec[] {
  const expense: AccountPatch = { type: TIEN_TYPE.profitAndLoss, group: 15 }
  return [
    category('資産の部', '資産の部', [], [
      category('流動資産', '資産の部/流動資産', [
        account(TIEN_CODE.cash, '現金', 'GENKIN', { hasCashbook: true, group: 1, openings: total(50000) }),
        account(TIEN_CODE.deposit, '普通預金', 'HUTUUYOK', {
          hasCashbook: true,
          group: 1,
          openings: total(400000),
          subAccounts: [
            { code: TIEN_SUB_CODE.bankA, name: 'A銀行', kana: 'AGINKOU', isActive: true, openings: total(300000) },
            { code: TIEN_SUB_CODE.bankB, name: 'B銀行', kana: 'BGINKOU', isActive: true, openings: total(100000) },
          ],
        }),
        account(TIEN_CODE.netBank, 'ネット銀行', 'NETBANK', { hasCashbook: true, group: 1, openings: total(20000) }),
        account(TIEN_CODE.dormant, '休止口座', 'KYUUSHI', { hasCashbook: true, group: 1, isActive: false, openings: total(5000) }),
        account(TIEN_CODE.receivable, '売掛金', 'URIKAKE', { group: 2 }),
        account(TIEN_CODE.crypto, '暗号資産', 'ANGOU', { group: 2 }),
        account(TIEN_CODE.ownerDraw, '事業主貸', 'JIGYOUKA', { group: 2, type: TIEN_TYPE.owner }),
      ]),
      category('固定資産', '資産の部/固定資産', [], [
        category('有形固定資産', '資産の部/固定資産/有形固定資産', [
          account(TIEN_CODE.vehicle, '車両運搬具', 'SYARYOU'),
          account(TIEN_CODE.equipment, '工具器具備品', 'KOUGU', { openings: total(180000) }),
          account(TIEN_CODE.accumulated, '減価償却累計額', 'GENKARUI', { isDebit: false }),
        ]),
      ]),
    ]),
    category('負債の部', '負債の部', [], [
      category('流動負債', '負債の部/流動負債', [
        account(TIEN_CODE.unpaid, '未払金', 'MIHARAI', { isDebit: false }),
        account(TIEN_CODE.ownerLoan, '事業主借', 'JIGYOUKR', { isDebit: false, type: TIEN_TYPE.owner }),
      ]),
    ]),
    category('純資産の部', '純資産の部', [
      account(TIEN_CODE.capital, '元入金', 'MOTOIRE', { isDebit: false, type: TIEN_TYPE.capital, openings: total(655000) }),
      account(TIEN_CODE.reserve, '店主積立', 'TSUMITAT', { isDebit: false }),
    ]),
    category('売上関係', '売上関係', [account(TIEN_CODE.sales, '売上高', 'URIAGE', { isDebit: false, type: TIEN_TYPE.profitAndLoss, group: 3 })]),
    category('販売費及び一般管理費', '販売費及び一般管理費', [
      account(TIEN_CODE.communication, '通信費', 'TUUSHIN', expense),
      account(TIEN_CODE.supplies, '消耗品費', 'SYOUMOU', expense),
      account(TIEN_CODE.depreciation, '減価償却費', 'GENKASYO', expense),
      account(TIEN_CODE.rent, '地代家賃', 'YACHIN', expense),
      account(TIEN_CODE.outsourcing, '外注工賃', 'GAICYUU', expense),
      account(TIEN_CODE.training, '研修費', 'KENSYUU', expense),
      account(TIEN_CODE.emptySlot, '', '', { ...expense, isActive: false }),
      account(TIEN_CODE.unused, '旧科目', 'KYUU', { ...expense, isActive: false }),
    ]),
    category('その他', 'その他', [account(TIEN_CODE.adjustment, '調整勘定', 'CYOUSEI', { type: TIEN_TYPE.profitAndLoss, group: 7 })]),
  ]
}

export function tienSide(accountCode: number, amount: number, sub: number = -1, division: number = -1): TienSideSpec {
  return { account: accountCode, sub, division, amount }
}

// 仕訳の配列（上から1番目、2番目…）
//   1: 1/8   伝票1（出納帳）   消耗品費 1,280 / 現金
//   2: 1/15  伝票2（出納帳）   普通預金（A銀行）220,000 / 売上高
//   3〜5: 2/10 伝票3（振替伝票、3行） 地代家賃 70,000・通信費 8,000 / 普通預金（A銀行）78,000
//   6: 定型伝票（番号 −1）     地代家賃 70,000 / 普通預金（A銀行）
//   7: 3/3   伝票4（出納帳）   外注工賃 30,000 / ネット銀行
//   8: 4/1   伝票5（出納帳、入金も出金も空） 現金 0 / 売上高 0
//   9: 5/20  伝票6（出納帳）   研修費 12,000 / 現金
//   10〜11: 決算整理 伝票7（振替伝票、2行） 減価償却費 51,000・事業主貸 9,000 / 工具器具備品 60,000
//   12: 決算整理 伝票8（振替伝票、1行） 事業主貸 18,000 / 地代家賃
function sampleEntries(): TienEntrySpec[] {
  const { bankA } = TIEN_SUB_CODE
  return [
    { date: '2025-01-08', no: 1, kind: 1, debit: tienSide(TIEN_CODE.supplies, 1280), credit: tienSide(TIEN_CODE.cash, 1280), text: '文房具' },
    { date: '2025-01-15', no: 2, kind: 1, debit: tienSide(TIEN_CODE.deposit, 220000, bankA), credit: tienSide(TIEN_CODE.sales, 220000), text: '1月分' },
    { date: '2025-02-10', no: 3, kind: 0, debit: tienSide(TIEN_CODE.rent, 70000), credit: null, text: '家賃' },
    { date: '2025-02-10', no: 3, kind: 0, debit: tienSide(TIEN_CODE.communication, 8000), credit: null, text: '電話' },
    { date: '2025-02-10', no: 3, kind: 0, debit: null, credit: tienSide(TIEN_CODE.deposit, 78000, bankA), text: '' },
    { date: TIEN_REGULAR_DATE, no: -1, kind: 0, debit: tienSide(TIEN_CODE.rent, 70000), credit: tienSide(TIEN_CODE.deposit, 70000, bankA), text: '家賃' },
    { date: '2025-03-03', no: 4, kind: 1, debit: tienSide(TIEN_CODE.outsourcing, 30000), credit: tienSide(TIEN_CODE.netBank, 30000), text: '=SUM(A1)' },
    { date: '2025-04-01', no: 5, kind: 2, debit: tienSide(TIEN_CODE.cash, 0), credit: tienSide(TIEN_CODE.sales, 0), text: '' },
    { date: '2025-05-20', no: 6, kind: 1, debit: tienSide(TIEN_CODE.training, 12000), credit: tienSide(TIEN_CODE.cash, 12000), text: ' 講習 ' },
    { date: TIEN_CLOSING_DATE, no: 7, kind: 0, debit: tienSide(TIEN_CODE.depreciation, 51000), credit: tienSide(TIEN_CODE.equipment, 60000), text: 'ノートパソコン' },
    { date: TIEN_CLOSING_DATE, no: 7, kind: 0, debit: tienSide(TIEN_CODE.ownerDraw, 9000), credit: null, text: 'ノートパソコン' },
    { date: TIEN_CLOSING_DATE, no: 8, kind: 0, debit: tienSide(TIEN_CODE.ownerDraw, 18000), credit: tienSide(TIEN_CODE.rent, 18000), text: '家事分' },
  ]
}

// 定額法の資産。2025年の償却費は 取得価額 × 償却率 のまま（年度より前に取得した資産）
export function tienAsset(patch: Partial<TienAssetSpec> = {}): TienAssetSpec {
  return {
    name: 'ノートパソコン',
    managementCode: '',
    quantity: 1,
    accountCode: TIEN_CODE.equipment,
    subAccountCode: -1,
    divisionCode: -1,
    note: '',
    acquiredOn: '2023-04-10',
    acquisitionType: '新品',
    disposedOn: null,
    cost: 240000,
    openingAccumulated: 60000,
    method: '定額法',
    usefulLife: 4,
    residualPercent: 10,
    limitPercent: 5,
    businessPercent: 85,
    ordinaryDepreciation: 60000,
    increaseDepreciation: 0,
    extraDepreciation: 0,
    specialDepreciation: 0,
    revisedBaseBookValue: -1,
    roundingType: -1,
    decreases: [],
    rateTable: TIEN_RATE_TABLE.from2012,
    ...patch,
  }
}

const LAST_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

// 1月1日から12月31日までの月（うるう年でない年）
export function tienCalendarMonths(year: number): [string, string, string][] {
  return LAST_DAYS.map((lastDay, index) => {
    const month = String(index + 1).padStart(2, '0')
    return [`${index + 1}月`, `${year}-${month}-01`, `${year}-${month}-${lastDay}`]
  })
}

export function createTienSpec(): TienSpec {
  return {
    layout: 'current',
    office: { name: '架空商店', isCorporation: false, decimalPrecision: 0, months: tienCalendarMonths(2025), unusedCategories: [] },
    categories: sampleCategories(),
    divisions: [],
    descriptionGroups: [
      {
        name: 'その他',
        isOthers: true,
        descriptions: [
          { text: '1月分', kana: '1GATSU', isActive: true },
          { text: '家賃', kana: 'YACHIN', isActive: true },
        ],
      },
      {
        name: '消耗品費',
        isOthers: false,
        descriptions: [
          { text: '文房具', kana: 'BUNBOUGU', isActive: true },
          { text: '旧摘要', kana: 'KYUU', isActive: false },
        ],
      },
    ],
    entries: sampleEntries(),
    bookmarks: [{ no: -1, name: '家賃の支払い' }],
    assets: [tienAsset()],
    omittedKeys: [],
    extraKeys: [],
  }
}

// 勘定科目を、コードで探す（テストが開始残高などを書き換えるため）
export function findTienAccount(spec: TienSpec, code: number): TienAccountSpec {
  const search = (categories: readonly TienCategorySpec[]): TienAccountSpec | undefined => {
    for (const item of categories) {
      const found = item.accounts.find((candidate) => candidate.code === code) ?? search(item.children)
      if (found !== undefined) return found
    }
    return undefined
  }
  const found = search(spec.categories)
  if (found === undefined) throw new Error(`勘定科目コード ${code} が、架空の帳簿に無い`)
  return found
}

function removeAccounts(categories: TienCategorySpec[], codes: readonly number[]): void {
  for (const item of categories) {
    item.accounts = item.accounts.filter((account: TienAccountSpec) => !codes.includes(account.code))
    removeAccounts(item.children, codes)
  }
}

// 新しい帳簿にある勘定科目（と、表で当て先の決まる「外注工賃」）だけを使う .tien の中身。決まっていない名前が無く、止める理由も無い。
//   見本（createTienSpec）から、使う人が足した勘定科目（ネット銀行・休止口座・暗号資産・店主積立・研修費・調整勘定）を除く
//   開始残高: 現金 50,000 + 普通預金 400,000（A銀行 300,000・B銀行 100,000）+ 工具器具備品 180,000 = 元入金 630,000
//   資産: ノートパソコン（定額法。2025年の償却費 60,000 のうち、減価償却費 51,000・事業主貸 9,000。仕訳の10〜11番目と同じ金額）
export function importableTienSpec(): TienSpec {
  const spec = createTienSpec()
  removeAccounts(spec.categories, [TIEN_CODE.netBank, TIEN_CODE.dormant, TIEN_CODE.crypto, TIEN_CODE.reserve, TIEN_CODE.training, TIEN_CODE.adjustment])
  findTienAccount(spec, TIEN_CODE.capital).openings = [[99, 630000]]
  // 7番目: 外注工賃 30,000 / 現金（ネット銀行を使わない。摘要の先頭を式の記号にしない）
  spec.entries[6] = { ...spec.entries[6], credit: tienSide(TIEN_CODE.cash, 30000), text: '外注' }
  // 9番目: 消耗品費 12,000 / 現金（研修費を使わない。摘要の前後に空白を入れない）
  spec.entries[8] = { ...spec.entries[8], debit: tienSide(TIEN_CODE.supplies, 12000), text: '講習' }
  return spec
}

// 仕訳が無く、資産は期首の帳簿価額が1円（償却費0円なので、アプリも減価償却の伝票を作らない）の .tien の中身。取り込んでも、年度に伝票ができない
//   開始残高: 現金 50,000 + 普通預金 400,000 + 工具器具備品 1 = 元入金 450,001
export function assetOnlyTienSpec(): TienSpec {
  const spec = importableTienSpec()
  spec.entries = []
  spec.bookmarks = []
  spec.assets = [tienAsset({ openingAccumulated: 239999, ordinaryDepreciation: 0 })]
  findTienAccount(spec, TIEN_CODE.equipment).openings = [[99, 1]]
  findTienAccount(spec, TIEN_CODE.capital).openings = [[99, 450001]]
  return spec
}
