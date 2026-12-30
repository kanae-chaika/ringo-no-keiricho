// tests/app/ の各テストで使う、store と保存先の用意。
// 時刻と乱数は決まった値にする（テストの結果を毎回同じにするため）。
import type { PendingVoucher, Voucher } from '@core/model'
import type { LedgerStorage } from '../../src/storage/types'
import { createMemoryStorage } from '../../src/storage/memoryStorage'
import { createLedgerStore } from '../../src/stores/ledger'

// 新しい帳簿を作るときの年度。見本の帳簿と同じ年。
export const TEST_YEAR = 2026

// 科目の ID（createInitialAccounts の並び順で決まる）
export const ACCOUNT = {
  cash: 'k_001', // 現金
  sales: 'k_062', // 売上高
  supplies: 'k_087', // 消耗品費
} as const

// 決まった並びの乱数。呼ぶたびに次の値を返すので、作る ID が毎回違う形になる。
export function sequenceRandom(): () => number {
  let count = 0
  return () => {
    count += 1
    return (count * 0.137) % 1
  }
}

// 呼ぶたびに1分進む時計。保存のたびに savedAt が変わることを確かめられる。
export function steppingClock(start: Date): { now: () => Date; last: () => Date } {
  let current = start.getTime() - 60_000
  return {
    now: () => {
      current += 60_000
      return new Date(current)
    },
    last: () => new Date(current),
  }
}

// テストで年度のフォルダを置く場所。保存の窓の代わり（chooseNewYearFolder）が、この中の名前を返す。
const TEST_BOOKS_DIR = '/memory'

// 保存の窓で名前を変えずに選んだときにできる、年度のフォルダの場所（名前の初めの値 `<年>_<事業所の名前>` に拡張子が付く）。
export function yearFolderOf(officeName: string, year: number): string {
  return `${TEST_BOOKS_DIR}/${year}_${officeName}.keiricho`
}

// 窓の代わりの関数（createMemoryStorage が受け取るもの）
type WindowSubstitutes = NonNullable<Parameters<typeof createMemoryStorage>[0]>

// ブラウザ用の保存先。保存の窓の代わりは、名前の初めの値のまま TEST_BOOKS_DIR に置く。
// 窓の代わりを差し替えるテストは、options で渡す。
export function createTestStorage(options: WindowSubstitutes = {}): LedgerStorage {
  return createMemoryStorage({
    chooseNewYearFolder: async (defaultName) => `${TEST_BOOKS_DIR}/${defaultName}`,
    ...options,
  })
}

export type TestStoreOptions = {
  storage?: LedgerStorage
  now?: () => Date
}

// store を作り、設定を読み込んだところまで進める。
export async function setupStore(options: TestStoreOptions = {}) {
  const storage = options.storage ?? createTestStorage()
  const store = createLedgerStore({
    storage,
    now: options.now ?? (() => new Date('2026-12-12T09:30:00+09:00')),
    random: sequenceRandom(),
  })
  await store.initialize()
  return { storage, store }
}

// OS からの「この帳簿を開く」要求（Finder でのダブルクリックなど）を受ける保存先。要求された年度のフォルダの場所をためておき、
// takeOpenRequests で取り出す（取り出すと空になる）。request を呼ぶことが、起動しているあいだに来た要求。
export function storageWithOpenRequests(inner: LedgerStorage) {
  const pending: string[] = []
  const handlers: (() => void)[] = []
  const storage: LedgerStorage = {
    ...inner,
    async takeOpenRequests() {
      return pending.splice(0, pending.length)
    },
    onOpenRequested(handler) {
      handlers.push(handler)
      return () => {
        const index = handlers.indexOf(handler)
        if (index !== -1) handlers.splice(index, 1)
      }
    },
  }
  // 要求をためて、受けている handler に知らせる
  function request(folder: string): void {
    pending.push(folder)
    for (const handler of handlers) handler()
  }
  return { storage, pending, request }
}

// 帳簿に入れる前の、出納帳の伝票（現金の収入）。番号と記帳日は、帳簿に入るとき（store の replaceFile）に付く。
export function newCashIncomeVoucher(id: string): PendingVoucher {
  return { ...cashIncomeVoucher(id, 1), no: null, enteredAt: null }
}

// 帳簿に入った出納帳の伝票（現金の収入）。科目の名前は科目の一覧と同じにする。
// 保存先のファイルに直に入れるときは、年度の lastVoucherNo を no 以上にする。
export function cashIncomeVoucher(id: string, no: number): Voucher {
  return {
    id,
    no,
    date: `${TEST_YEAR}-04-01`,
    closing: false,
    kind: 'cashbook',
    draft: false,
    origin: null,
    lines: [
      {
        debit: { accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount: 5000 },
        credit: { accountId: ACCOUNT.sales, accountName: '売上高', subAccountId: null, subAccountName: null, amount: 5000 },
        text: '見本の売上',
      },
    ],
    createdAt: '2026-04-01T10:00:00+09:00',
    enteredAt: '2026-04-01T10:00:00+09:00',
    businessPercent: null,
    updatedAt: '2026-04-01T10:00:00+09:00',
  }
}
