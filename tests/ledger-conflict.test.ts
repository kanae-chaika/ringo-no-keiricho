import { describe, expect, it } from 'vitest'
import { overwriteYearOnConflict } from '@core/ledger'
import type { HistoryEntry, YearFile } from '@core/model'
import { createInputYear } from './fixtures/inputBook'

// 保存形式.md 7章〔版2〕: ほかのパソコンと食い違って、自分の内容で上書きするとき、
// 両方の端末で同じ番号を付けていた伝票は、自分の側に新しい番号を付ける。番号は、ディスクの伝票と履歴の両方と比べる。
// 帳簿は架空のもの。

const AT = '2026-03-02T10:15:00+09:00'
const DEVICE_A = 'd_aaaaaaaaaaaa'
const DEVICE_B = 'd_bbbbbbbbbbbb'
const ENTERED_AT = '2026-01-21T10:02:11+09:00'
const CREATED_AT = '2026-01-21T10:00:00+09:00'

type TestEntry = { accountId: string | null; accountName: string | null; subAccountId: null; subAccountName: null; amount: number | null }
type TestVoucher = {
  id: string
  no: number | null
  date: string | null
  closing: boolean
  kind: 'cashbook'
  draft: boolean
  origin: null
  lines: { debit: TestEntry; credit: TestEntry; text: string }[]
  createdAt: string
  updatedAt: string
  enteredAt: string | null
  businessPercent: number | null
}

const cash = (amount: number | null): TestEntry => ({ accountId: 'k_001', accountName: '現金', subAccountId: null, subAccountName: null, amount })
const sales = (amount: number): TestEntry => ({ accountId: 'k_062', accountName: '売上高', subAccountId: null, subAccountName: null, amount })
const noAccount = (amount: number | null): TestEntry => ({ accountId: null, accountName: null, subAccountId: null, subAccountName: null, amount })

// 帳簿に入っている、確定した伝票（現金の収入）
function entered(id: string, no: number, text: string): TestVoucher {
  return {
    id,
    no,
    date: '2026-01-20',
    closing: false,
    kind: 'cashbook',
    draft: false,
    origin: null,
    lines: [{ debit: cash(1000), credit: sales(1000), text }],
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    enteredAt: ENTERED_AT,
    businessPercent: null,
  }
}

// 一度も帳簿に入っていない、入力途中の伝票（相手科目なし）
function draft(id: string, text: string): TestVoucher {
  return { ...entered(id, 0, text), no: null, enteredAt: null, draft: true, lines: [{ debit: cash(null), credit: noAccount(null), text }] }
}

// 伝票を消した履歴の1件
function deletion(seq: number, voucher: TestVoucher): HistoryEntry {
  const { date, closing, draft: isDraft, enteredAt, businessPercent, lines } = voucher
  return {
    seq,
    at: '2026-02-01T09:00:00+09:00',
    by: DEVICE_B,
    target: 'voucher',
    action: 'delete',
    cause: 'input',
    batch: null,
    id: voucher.id,
    no: voucher.no,
    before: { date, closing, draft: isDraft, enteredAt, businessPercent, lines },
    after: null,
  } as HistoryEntry
}

function yearWith(vouchers: readonly TestVoucher[], lastVoucherNo: number, history: HistoryEntry[] = []): YearFile {
  return { ...createInputYear(), vouchers, lastVoucherNo, history } as unknown as YearFile
}

function overwrite(disk: YearFile, own: YearFile): YearFile {
  return overwriteYearOnConflict(disk, own, { at: AT, by: DEVICE_A, cause: 'conflict', voucherEditUnit: 'voucher', newBatchId: () => 'h_aaaaaaaaaaa1' })
}

function noOf(year: YearFile, id: string): number | null {
  const found = year.vouchers.find((voucher) => voucher.id === id)
  if (found === undefined) throw new Error(`伝票 ${id} がない`)
  return found.no
}

// 番号ごとの、その番号を使う伝票の ID（伝票と、履歴の伝票の分）
function usersOfNo(year: YearFile, no: number): string[] {
  const fromVouchers = year.vouchers.filter((voucher) => voucher.no === no).map((voucher) => `voucher:${voucher.id}`)
  const fromHistory = year.history.filter((entry) => entry.target === 'voucher' && entry.no === no).map((entry) => `history:${entry.id}`)
  return [...new Set([...fromVouchers, ...fromHistory])]
}

const BASE = 'v_base00000001'
const V_W = 'v_wwwwwwwwwww1'
const V_X = 'v_xxxxxxxxxxx1'
const V_Y = 'v_yyyyyyyyyyy1'
const V_C = 'v_ccccccccccc1'
const V_D = 'v_ddddddddddd1'

describe('上書きするときの伝票番号', () => {
  it('ディスクでほかの伝票が使う番号は、ディスクにも同じ ID がある伝票でも付け直す（開いたとき入力途中だった伝票）', () => {
    // 開いたとき: base が1番、X は入力途中。ディスク（B）: Y を2番で足した。自分（A）: X を確定して2番
    const disk = yearWith([entered(BASE, 1, '元'), draft(V_X, 'エックス'), entered(V_Y, 2, 'ワイ')], 2)
    const own = yearWith([entered(BASE, 1, '元'), entered(V_X, 2, 'エックス')], 2)

    const result = overwrite(disk, own)

    expect(noOf(result, V_X)).toBe(3)
    expect(result.lastVoucherNo).toBe(3)
    expect(usersOfNo(result, 2)).toEqual([`history:${V_Y}`])
  })

  it('ディスクで確定した伝票の番号を、自分の側で入力途中のまま引き継いでも、ほかの伝票の番号と重ならず、例外にならない', () => {
    // 開いたとき: W と X は入力途中。ディスク（B）: W を確定して2番。自分（A）: X を確定して2番、W は入力途中のまま
    const disk = yearWith([entered(BASE, 1, '元'), entered(V_W, 2, 'ダブリュー'), draft(V_X, 'エックス')], 2)
    const own = yearWith([entered(BASE, 1, '元'), draft(V_W, 'ダブリュー'), entered(V_X, 2, 'エックス')], 2)

    const result = overwrite(disk, own)

    expect(result.vouchers.find((voucher) => voucher.id === V_W)).toMatchObject({ no: 2, draft: true })
    expect(noOf(result, V_X)).toBe(3)
    expect(result.lastVoucherNo).toBe(3)
  })

  it('ディスクでも同じ ID だけが使う番号は、変えない', () => {
    const disk = yearWith([entered(BASE, 1, '元'), entered(V_C, 5, 'シー')], 5)
    const own = yearWith([entered(BASE, 1, '元'), entered(V_C, 5, 'シー')], 5)

    const result = overwrite(disk, own)

    expect(noOf(result, V_C)).toBe(5)
    expect(result.lastVoucherNo).toBe(5)
  })

  it('ディスクの履歴にある同じ ID の番号は、変えない', () => {
    // ディスク（B）: D（4番）を消した。自分（A）: D を4番のまま持っている
    const removed = entered(V_D, 4, 'ディー')
    const disk = yearWith([entered(BASE, 1, '元')], 4, [deletion(1, removed)])
    const own = yearWith([entered(BASE, 1, '元'), removed], 4)

    const result = overwrite(disk, own)

    expect(noOf(result, V_D)).toBe(4)
    expect(result.lastVoucherNo).toBe(4)
  })
})
