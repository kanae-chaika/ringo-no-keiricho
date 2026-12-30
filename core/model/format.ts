// 帳簿のファイルの型（保存形式.md 2章〜4章）。
// 決まり（2章）
// - 金額は整数（円）。小数は使わない。
// - 日付は "2026-01-20"、日時は "2026-12-10T09:30:00+09:00" の形の文字列。
// - 値がないときは null。キーは省かないので、省略できるプロパティ（?）は使わない。
import type { CategoryKey, FormLineKey, RoleKey, Side, TotalKey } from './chart'

// 保存形式の版（2章）。
export const SAVE_FORMAT_VERSION = 2

export const OFFICE_FILE_FORMAT = 'ringo-no-keiricho/office'
export const YEAR_FILE_FORMAT = 'ringo-no-keiricho/year'

export type FileFormat = typeof OFFICE_FILE_FORMAT | typeof YEAR_FILE_FORMAT

// どのファイルにもある項目（2章）。
type FileHeader<F extends FileFormat> = {
  format: F
  // 古い版のファイルも読み込んで直すので、現在の版の値に限らない。
  version: number
  revision: number
  // 日時
  savedAt: string
  // 保存した端末の ID
  savedBy: string
}

// ---- 事業所のファイル（3章） ----

// 補助科目（3.1）
export type SubAccount = {
  id: string
  name: string
  kana: string
  visible: boolean
}

// 科目（3.1）
export type Account = {
  id: string
  name: string
  // 入力用の半角の英字と数字。なければ空文字。
  kana: string
  category: CategoryKey
  side: Side
  total: TotalKey
  role: RoleKey | null
  // 確定申告の欄（勘定科目の初期データ.md 8章）。貸借対照表の科目は null。
  formLine: FormLineKey | null
  visible: boolean
  subAccounts: SubAccount[]
}

// 摘要（3.2）
export type Description = {
  id: string
  text: string
  kana: string
}

// ブックマークの行の借方・貸方（3.3）。伝票の行と違い、科目の名前を持たない。
export type BookmarkEntry = {
  accountId: string
  subAccountId: string | null
  // 金額（整数、円）。ひな型なので null でもよい。
  amount: number | null
}

export type BookmarkLine = {
  debit: BookmarkEntry | null
  credit: BookmarkEntry | null
  text: string
}

// ブックマーク（3.3）。振替伝票のひな型。
export type Bookmark = {
  id: string
  name: string
  lines: BookmarkLine[]
}

// 支払日が土日祝のとき。次の平日 / 前の平日（3.4）。
export type HolidayRule = 'next' | 'prev'

// 支払日の月。当月 / 翌月 / 翌々月（3.4）。
export type PayMonthOffset = 0 | 1 | 2

// 帳簿にある口座から引き落とすカード（3.4）。
// 引き落とし口座の科目（accountId）は必須。補助科目のない口座なら subAccountId だけ null。
export type BookCard = {
  id: string
  name: string
  unpaidSubAccountId: string
  payFrom: { type: 'book'; accountId: string; subAccountId: string | null }
  // 締め日・支払日は1〜31。31は月末。
  closingDay: number
  payMonthOffset: PayMonthOffset
  payDay: number
  holidayRule: HolidayRule
}

// 帳簿にない口座から引き落とすカード（3.4）。締め日などは null。
export type PrivateCard = {
  id: string
  name: string
  unpaidSubAccountId: null
  payFrom: { type: 'private' }
  closingDay: null
  payMonthOffset: null
  payDay: null
  holidayRule: null
}

export type Card = BookCard | PrivateCard

// 按分の割合（3.5、4.5）。
export type Allocation = {
  id: string
  accountId: string
  // null なら、科目でまとめて1つの割合。
  subAccountId: string | null
  // 事業用の割合（0〜100の整数）
  businessPercent: number
}

// 事務手続の書類（3.6）。
export type Procedure = {
  // 適用する日
  from: string
  operator: string
  deadline: string
  location: string
  other: string
}

export type OfficeYear = { year: number; folder: string }

export type OfficeFile = FileHeader<typeof OFFICE_FILE_FORMAT> & {
  id: string
  name: string
  years: OfficeYear[]
  accounts: Account[]
  descriptions: Description[]
  bookmarks: Bookmark[]
  cards: Card[]
  allocations: Allocation[]
  // 配列の順は、適用する日の古い順
  procedures: Procedure[]
}

// ---- 年度のファイル（4章） ----

// 申告の種類（4.1）
export type Filing = 'blue' | 'white'

// 未確定 / 確定済み（4.1）
export type YearStatus = 'open' | 'closed'

// 開始残高の決まり方（4.1）
export type OpeningMode = 'manual' | 'followPrevious' | 'fixed'

export type YearSubAccount = SubAccount & {
  // 開始残高（整数、円）
  opening: number
}

// 年度の科目（4.2）。office.json の科目に開始残高が加わる。
export type YearAccount = Omit<Account, 'subAccounts'> & {
  // 開始残高（整数、円）。科目の貸借の側をプラスとし、補助科目の分を含む。損益の科目は0。
  opening: number
  subAccounts: YearSubAccount[]
}

// 確定した伝票の行の借方・貸方（4.3）。
// 名前は人がファイルを読むためのもの。読み込みでは ID を使う。
export type VoucherEntry = {
  accountId: string
  accountName: string
  subAccountId: string | null
  // subAccountId が null なら null。
  subAccountName: string | null
  // 金額（整数、円）。1以上。
  amount: number
}

// 入力途中の伝票の行の借方・貸方（4.3）。科目の ID・金額が null でもよい。
// 科目の ID が null の欄は、名前を書く科目が無いので accountName も null。
export type DraftVoucherEntry = Omit<VoucherEntry, 'accountId' | 'accountName' | 'amount'> &
  ({ accountId: string; accountName: string } | { accountId: null; accountName: null }) & {
    amount: number | null
  }

export type VoucherLine<E extends VoucherEntry | DraftVoucherEntry> = {
  debit: E | null
  credit: E | null
  text: string
}

// 取り込み元（保存形式.md 4.3）。ringo は RingoKeiriTien（.tien・書き出しテキスト）、yayoi は弥生会計の形の CSV（freee から弥生会計の形で書き出したものを含む）、
// moneyforward はマネーフォワードの形の CSV、csv は列を選んで読んだ CSV。
export type ImportSource = 'ringo' | 'yayoi' | 'moneyforward' | 'csv'

// kind ごとの origin の形（4.3 の表）。
export type VoucherOrigins = {
  cashbook: null
  transfer: null
  import: { source: ImportSource; line: number }
  cardUse: { cardUseId: string }
  cardPayment: { cardId: string; payDate: string }
  allocation: { allocationId: string }
  depreciation: { assetId: string }
}

export type VoucherKind = keyof VoucherOrigins

type VoucherBase = {
  id: string
  closing: boolean
  // 日時
  createdAt: string
  updatedAt: string
  // 個別の按分の事業用の割合（1〜99）。按分していなければ null
  businessPercent: number | null
}

// 伝票番号と記帳日（4.1・4.3）。帳簿に初めて入った時点で、開いている帳簿を置き換える所（commitYearChange）が入れる。
// 入っていなければ、どちらも null。帳簿に入っていた伝票が入力途中に戻っても、どちらも残る。
type EnteredNumbering = { no: number; enteredAt: string }
type PendingNumbering = { no: number | null; enteredAt: string | null }

// 日付は、入力途中の伝票では null でもよい（入れていない日付に、代わりの日付を入れて保存しない）。
// 確定した伝票の番号と記帳日の形は N で決める（保存した伝票は必ず持つ。置き換える前の伝票は、まだ持たないことがある）。
type VoucherLines<N> =
  | ({ draft: false; date: string; lines: VoucherLine<VoucherEntry>[] } & N)
  | ({ draft: true; date: string | null; lines: VoucherLine<DraftVoucherEntry>[] } & PendingNumbering)

type VoucherOf<N> = {
  [K in VoucherKind]: VoucherBase & { kind: K; origin: VoucherOrigins[K] } & VoucherLines<N>
}[VoucherKind]

// 伝票（4.3）。kind で origin の形が、draft で日付・行・番号・記帳日の null の可否が決まる。
export type Voucher = VoucherOf<EnteredNumbering>

// 開いている帳簿を置き換える前の伝票。確定した伝票でも、帳簿に初めて入るまでは番号と記帳日が null。
export type PendingVoucher = VoucherOf<PendingNumbering>

// カードの利用（4.4）。draft で、日付・科目の ID・金額の null の可否が決まる（伝票と同じ）。
// draft が真（入力途中）の行からは仕訳を作らない。
export type CardUse = {
  id: string
  cardId: string
  subAccountId: string | null
  text: string
  // 引き落とし日。帳簿にない口座のカードでは null。
  payDate: string | null
  payDateEdited: boolean
  // 個別の按分の事業用の割合（1〜99）。按分していなければ null
  businessPercent: number | null
} & (
  // 日付と金額（整数、円）
  | { draft: false; date: string; accountId: string; amount: number }
  | { draft: true; date: string | null; accountId: string | null; amount: number | null }
)

// 資産の種類（4.6 の表）。
export const ASSET_TYPES = ['computer', 'camera', 'copier', 'metalDesk', 'otherDesk', 'keiCar', 'passengerCar', 'bicycle'] as const

export type AssetType = (typeof ASSET_TYPES)[number]

// 償却方法（4.6）。今は定額法だけ。
export const DEPRECIATION_METHODS = ['straightLine'] as const

export type DepreciationMethod = (typeof DEPRECIATION_METHODS)[number]

// 資産（4.6）。
export type Asset = {
  id: string
  name: string
  accountId: string
  // 取得日
  acquiredOn: string
  // 取得価額（整数、円）
  cost: number
  // 償却方法
  method: DepreciationMethod
  // 資産の種類。一覧にないもの・中古は null
  assetType: AssetType | null
  // 耐用年数（2〜50年）。計算にはこの値を使う
  usefulLife: number
  // 償却率（耐用年数から決まる。0.25 など）
  rate: number
  // 事業割合（0〜100）
  businessPercent: number
  // 期首の帳簿価額・今年の償却費・期末の帳簿価額（整数、円）
  openingBookValue: number
  depreciation: number
  closingBookValue: number
  // 売った日・捨てた日
  disposedOn: string | null
}

export type YearFile = FileHeader<typeof YEAR_FILE_FORMAT> & {
  officeId: string
  officeName: string
  year: number
  // 修正版のとき、元のファイルの名前
  revisionOf: string | null
  filing: Filing
  status: YearStatus
  // 日時
  closedAt: string | null
  opening: { mode: OpeningMode; from: string | null; fromRevision: number | null }
  accounts: YearAccount[]
  vouchers: Voucher[]
  cardUses: CardUse[]
  allocations: Allocation[]
  assets: Asset[]
  // 最後に使った伝票番号。減らさない（4.1）
  lastVoucherNo: number
  history: HistoryEntry[]
}

// 開いている帳簿を置き換える前の年度のファイル。確定した伝票が、まだ番号と記帳日を持たないことがある。
export type PendingYearFile = Omit<YearFile, 'vouchers'> & { vouchers: PendingVoucher[] }

// ---- 訂正・削除の履歴（4.7） ----

// 方法（4.7 の cause の表）
export const HISTORY_CAUSES = ['input', 'undo', 'redo', 'auto', 'restoreBackup', 'import', 'conflict'] as const

export type HistoryCause = (typeof HISTORY_CAUSES)[number]

// 履歴の before・after に入る伝票の中身。lines の名前は、その時点のまま残す（保存のときに書き直さない）。
export type VoucherSnapshot = {
  date: string | null
  closing: boolean
  draft: boolean
  enteredAt: string | null
  businessPercent: number | null
  lines: VoucherLine<VoucherEntry | DraftVoucherEntry>[]
}

export type OpeningSnapshot = { name: string; opening: number }

export type AccountNameSnapshot = { name: string }

type HistoryCommon = {
  // 1から。飛ばさない
  seq: number
  // 日時
  at: string
  // 端末の ID
  by: string
  cause: HistoryCause
  // 1回の操作で2件以上変わったときに、まとめる印
  batch: string | null
}

// target と action の組み合わせごとの id・no・before・after の形（4.7 の表）。
export type HistoryEntry = HistoryCommon &
  (
    | { target: 'voucher'; action: 'edit'; id: string; no: number; before: VoucherSnapshot; after: VoucherSnapshot }
    | { target: 'voucher'; action: 'delete'; id: string; no: number; before: VoucherSnapshot; after: null }
    | { target: 'voucher'; action: 'restore'; id: string; no: number; before: null; after: VoucherSnapshot }
    | { target: 'opening'; action: 'edit'; id: string; no: null; before: OpeningSnapshot; after: OpeningSnapshot }
    | { target: 'account'; action: 'edit'; id: string; no: null; before: AccountNameSnapshot; after: AccountNameSnapshot }
    | { target: 'year'; action: 'close' | 'reopen'; id: null; no: null; before: null; after: null }
  )

export type HistoryTarget = HistoryEntry['target']

export type HistoryAction = HistoryEntry['action']
