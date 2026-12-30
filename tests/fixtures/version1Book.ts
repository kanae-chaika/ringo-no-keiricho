// 版1の保存形式の帳簿（架空の事業所・架空の取引）。版1から版2への変換と、変換の直前のバックアップのテストに使う。
// 版1のファイルは今の型（版2）に合わないので、型を付けない JSON の値として作る。〔版2〕のキーは1つも持たない。
// テストが書き換えても他のテストに響かないよう、呼ぶたびに新しく作る。
import { createInitialAccounts } from '@core/model'

type JsonObject = Record<string, unknown>

export const V1_YEAR = 2026
export const V1_DEVICE_ID = 'd_bbbbbbbbbbbb'
export const V1_OFFICE_ID = 'o_aaaaaaaaaaa1'
export const V1_OFFICE_NAME = '架空の版1の事業所'

// 事業所のファイルとその年の帳簿のファイルを、最後に保存した日時。バックアップのファイルの名前になる（保存形式.md 6章）。
export const V1_OFFICE_SAVED_AT = '2026-03-30T12:00:00+09:00'
export const V1_YEAR_SAVED_AT = '2026-03-31T18:00:00+09:00'
export const V1_OFFICE_BACKUP_PATH = 'backups/office/2026-03-30T120000-auto.json'
export const V1_YEAR_BACKUP_PATH = 'backups/2026/2026-03-31T180000-auto.json'

// 初めから入っている勘定科目の ID（createInitialAccounts の並び順で決まる）
export const V1_ACCOUNT = {
  cash: 'k_001', // 現金
  equipment: 'k_032', // 工具器具備品
  capital: 'k_061', // 元入金
  sales: 'k_062', // 売上高
  communication: 'k_083', // 通信費
  supplies: 'k_087', // 消耗品費
} as const

// 追加した勘定科目の ID（販売費及び一般管理費・特別利益・現預金に1つずつ）
export const V1_ADDED_ACCOUNT = {
  training: 'a_aaaaaaaaaaa1',
  subsidy: 'a_aaaaaaaaaaa2',
  eMoney: 'a_aaaaaaaaaaa3',
} as const

export const V1_VOUCHER = {
  sale: 'v_aaaaaaaaaaa1', // no 1。確定
  envelope: 'v_aaaaaaaaaaa2', // no 2。確定
  draftWithDate: 'v_aaaaaaaaaaa4', // no 4。入力途中
  draftWithoutDate: 'v_aaaaaaaaaaa7', // no 7。入力途中
} as const

// 版1のファイルに入っていた、いちばん大きい伝票番号（入力途中の伝票の番号）
export const V1_MAX_VOUCHER_NO = 7
// 確定した伝票の数
export const V1_CONFIRMED_VOUCHER_COUNT = 2

const ADDED_ACCOUNTS: JsonObject[] = [
  { id: V1_ADDED_ACCOUNT.training, name: '架空の研修費', kana: 'KENSHUUHI', category: 'sga', side: 'debit', total: 'expense', role: null, visible: true, subAccounts: [] },
  { id: V1_ADDED_ACCOUNT.subsidy, name: '架空の補助金', kana: 'HOJOKIN', category: 'extraIncome', side: 'credit', total: 'income', role: null, visible: true, subAccounts: [] },
  { id: V1_ADDED_ACCOUNT.eMoney, name: '架空の電子マネー', kana: 'DENSHIMANE', category: 'cash', side: 'debit', total: 'cash', role: null, visible: true, subAccounts: [] },
]

// 「外注費」の ID。版1の帳簿を作ったあとで初めの勘定科目に足されたので、版1の帳簿には無い。
const OUTSOURCING_ID = 'k_112'

// 初めから入っている勘定科目と、追加した勘定科目。版1なので、確定申告の欄（formLine）を持たない。
function version1Accounts(): JsonObject[] {
  const initial = createInitialAccounts()
    .filter((account) => account.id !== OUTSOURCING_ID)
    .map((account) => {
      const copy: JsonObject = { ...account }
      delete copy.formLine
      return copy
    })
  return [...initial, ...ADDED_ACCOUNTS.map((account) => ({ ...account }))]
}

const OPENING: Record<string, number> = {
  [V1_ACCOUNT.cash]: 50000,
  [V1_ACCOUNT.capital]: 50000,
}

export function createVersion1Office(): JsonObject {
  return {
    format: 'ringo-no-keiricho/office',
    version: 1,
    revision: 4,
    savedAt: V1_OFFICE_SAVED_AT,
    savedBy: V1_DEVICE_ID,
    id: V1_OFFICE_ID,
    name: V1_OFFICE_NAME,
    accounts: version1Accounts(),
    descriptions: [],
    bookmarks: [],
    cards: [],
    allocations: [],
  }
}

function named(accountId: string, accountName: string, amount: number | null): JsonObject {
  return { accountId, accountName, subAccountId: null, subAccountName: null, amount }
}

const cash = (amount: number | null): JsonObject => named(V1_ACCOUNT.cash, '現金', amount)
const noAccount = (amount: number | null): JsonObject => ({ accountId: null, accountName: null, subAccountId: null, subAccountName: null, amount })

// 伝票はファイルの中の並び（no の順）。
//   no 1  1/10 収入 30,000（売上高）。作った日時と最後に変えた日時が違う
//   no 2  2/5  支出  1,200（消耗品費）
//   no 4  2/6  入力途中（相手科目なし、支出 500）
//   no 7  日付なしの入力途中（相手科目も金額もなし）。no 4 よりあとに作った
// 現金の残高は 50,000 + 30,000 − 1,200 = 78,800。
export function createVersion1Year(): JsonObject {
  return {
    format: 'ringo-no-keiricho/year',
    version: 1,
    revision: 21,
    savedAt: V1_YEAR_SAVED_AT,
    savedBy: V1_DEVICE_ID,
    officeId: V1_OFFICE_ID,
    officeName: V1_OFFICE_NAME,
    year: V1_YEAR,
    revisionOf: null,
    filing: 'blue',
    status: 'open',
    closedAt: null,
    opening: { mode: 'manual', from: null, fromRevision: null },
    accounts: version1Accounts().map((account) => ({ ...account, opening: OPENING[account.id as string] ?? 0 })),
    vouchers: [
      {
        id: V1_VOUCHER.sale,
        no: 1,
        date: '2026-01-10',
        closing: false,
        kind: 'cashbook',
        draft: false,
        origin: null,
        lines: [{ debit: cash(30000), credit: named(V1_ACCOUNT.sales, '売上高', 30000), text: '架空の売上' }],
        createdAt: '2026-01-11T09:00:00+09:00',
        updatedAt: '2026-01-12T08:00:00+09:00',
      },
      {
        id: V1_VOUCHER.envelope,
        no: 2,
        date: '2026-02-05',
        closing: false,
        kind: 'cashbook',
        draft: false,
        origin: null,
        lines: [{ debit: named(V1_ACCOUNT.supplies, '消耗品費', 1200), credit: cash(1200), text: '架空の封筒' }],
        createdAt: '2026-02-05T18:30:00+09:00',
        updatedAt: '2026-02-05T18:30:00+09:00',
      },
      {
        id: V1_VOUCHER.draftWithDate,
        no: 4,
        date: '2026-02-06',
        closing: false,
        kind: 'cashbook',
        draft: true,
        origin: null,
        lines: [{ debit: noAccount(500), credit: cash(500), text: '架空の途中その一' }],
        createdAt: '2026-02-06T10:00:00+09:00',
        updatedAt: '2026-02-06T10:00:00+09:00',
      },
      {
        id: V1_VOUCHER.draftWithoutDate,
        no: V1_MAX_VOUCHER_NO,
        date: null,
        closing: false,
        kind: 'cashbook',
        draft: true,
        origin: null,
        lines: [{ debit: noAccount(null), credit: cash(null), text: '架空の途中その二' }],
        createdAt: '2026-02-08T10:00:00+09:00',
        updatedAt: '2026-02-08T10:00:00+09:00',
      },
    ],
    cardUses: [
      {
        id: 'u_aaaaaaaaaaa1',
        cardId: 'c_aaaaaaaaaaa1',
        date: '2026-03-05',
        accountId: V1_ACCOUNT.communication,
        subAccountId: null,
        text: '架空のサーバー代',
        amount: 1320,
        payDate: null,
        payDateEdited: false,
        draft: false,
      },
    ],
    allocations: [],
    assets: [
      {
        id: 'e_aaaaaaaaaaa1',
        name: '架空のノートパソコン',
        accountId: V1_ACCOUNT.equipment,
        acquiredOn: '2025-04-10',
        cost: 240000,
        method: 'straightLine',
        usefulLife: 4,
        rate: 0.25,
        businessPercent: 85,
        openingBookValue: 195000,
        depreciation: 60000,
        closingBookValue: 135000,
        disposedOn: null,
      },
    ],
  }
}

// ファイルに書いてある文字列（保存形式.md 2章: 字下げは半角スペース2つ、最後に改行）
export function toFileText(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`
}
