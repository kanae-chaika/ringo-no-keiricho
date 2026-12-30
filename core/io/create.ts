// 新しい帳簿の値を作る（order「4. 新しい帳簿を作る」）。
// 今の日時や乱数は、関数の中で取らずに引数で受け取る（テストで決まった値にできるように）。
import { OFFICE_FILE_FORMAT, SAVE_FORMAT_VERSION, YEAR_FILE_FORMAT, createId, createInitialAccounts } from '../model'
import type { Filing, OfficeFile, YearAccount, YearFile } from '../model'

// revision の最初の値は文書に無いので、order 72行の指示どおり1にする。
// 繰越で作る翌年の年度も、新しいファイルなので同じ値にする。
export const FIRST_REVISION = 1

type NewOfficeInput = {
  year: number
  name: string
  deviceId: string
  // 日時（"2026-12-10T09:30:00+09:00" の形）
  now: string
  // 事業所の ID を作るときの乱数（0以上1未満）
  random: () => number
}

export function createOfficeFile(input: NewOfficeInput): OfficeFile {
  return {
    format: OFFICE_FILE_FORMAT,
    version: SAVE_FORMAT_VERSION,
    revision: FIRST_REVISION,
    savedAt: input.now,
    savedBy: input.deviceId,
    id: createId('office', input.random),
    name: input.name,
    years: [{ year: input.year, folder: '.' }],
    accounts: createInitialAccounts(),
    descriptions: [],
    bookmarks: [],
    cards: [],
    allocations: [],
    procedures: [],
  }
}

type NewYearInput = {
  office: OfficeFile
  year: number
  filing: Filing
  deviceId: string
  // 日時（"2026-12-10T09:30:00+09:00" の形）
  now: string
}

// 前の年のファイルが無い帳簿の年度（opening.mode が manual）を作る。
// 前の年から作る形（followPrevious）は繰越のタスクで作る。
export function createYearFile(input: NewYearInput): YearFile {
  const { office } = input
  const accounts: YearAccount[] = office.accounts.map(({ subAccounts, ...account }) => ({
    ...account,
    opening: 0,
    subAccounts: subAccounts.map((sub) => ({ ...sub, opening: 0 })),
  }))
  return {
    format: YEAR_FILE_FORMAT,
    version: SAVE_FORMAT_VERSION,
    revision: FIRST_REVISION,
    savedAt: input.now,
    savedBy: input.deviceId,
    officeId: office.id,
    officeName: office.name,
    year: input.year,
    revisionOf: null,
    filing: input.filing,
    status: 'open',
    closedAt: null,
    opening: { mode: 'manual', from: null, fromRevision: null },
    accounts,
    vouchers: [],
    cardUses: [],
    // 未確定の年度の按分の割合は office.json に合わせる（保存形式.md 4.5）
    allocations: office.allocations.map((allocation) => ({ ...allocation })),
    assets: [],
    lastVoucherNo: 0,
    history: [],
  }
}
