import { describe, expect, it } from 'vitest'
import {
  WITHOUT_SUB_ACCOUNT,
  canEditTransferVoucher,
  findChangedTransferVoucher,
  listDraftTransferVouchers,
  listTransferVouchers,
  previousTransferVoucherDate,
} from '@core/ledger'
import type { LedgerTarget, Period } from '@core/ledger'
import type { DraftVoucherEntry, Voucher, VoucherKind, YearFile } from '@core/model'
import { createDraftVoucher, createLedgerYear } from './fixtures/ledgerBook'
import { withLastVoucherNo } from './fixtures/lastVoucherNo'
import { ACCOUNT, SUB_ACCOUNT, createSampleYear } from './fixtures/sampleBook'

// 振替伝票の画面に出す伝票の一覧（前後の伝票と「3 / 5」に使う）と、直せる伝票かの判定。

// 7種類の kind がある帳簿（振替は no 2・3（入力途中）・10、取り込みは 6、決算整理の按分は 7、減価償却は 8）に、
// 決算整理ではない12月31日の振替伝票（13）と、日付のない入力途中の振替伝票（14）を足す
function createYear(): YearFile {
  const year = createLedgerYear()
  const transfer = year.vouchers.find((voucher) => voucher.no === 10)
  if (transfer === undefined) throw new Error('no 10 の振替伝票がない')
  const yearEnd: Voucher = { ...structuredClone(transfer), id: 'v_aaaaaaaaaa13', no: 13, date: '2024-12-31' } as Voucher
  return { ...year, lastVoucherNo: 14, vouchers: [createDraftVoucher('v_aaaaaaaaaa14', 14, null, false), yearEnd, ...year.vouchers] }
}

describe('振替伝票の画面に出す伝票の一覧', () => {
  it.each<[string, Period, number[]]>([
    ['全期間', { type: 'all' }, [10, 2, 6, 3, 13, 7, 8, 14]],
    ['2月', { type: 'month', month: 2 }, [10, 2, 14]],
    ['12月', { type: 'month', month: 12 }, [13, 14]],
    ['決算整理', { type: 'closing' }, [7, 8]],
  ])('%sでは、振替・取り込み・按分・減価償却の伝票だけが、入力途中も含めて並び順に並ぶ', (_label, period, nos) => {
    expect(listTransferVouchers(createYear(), period).map((voucher) => voucher.no)).toEqual(nos)
  })
})

// 出納帳の表に、入力途中の行として出す振替伝票の元（要件定義.md 5.1、Issue 旧#28）
describe('口座を使っている、入力途中の振替伝票の一覧', () => {
  const entry = (accountId: string, accountName: string, sub: { id: string; name: string } | null): DraftVoucherEntry => ({
    accountId,
    accountName,
    subAccountId: sub?.id ?? null,
    subAccountName: sub?.name ?? null,
    amount: 1000,
  })
  const BANK_A = entry(ACCOUNT.ordinaryDeposit, '普通預金', { id: SUB_ACCOUNT.bankA, name: 'A銀行' })
  const BANK_B = entry(ACCOUNT.ordinaryDeposit, '普通預金', { id: SUB_ACCOUNT.bankB, name: 'B銀行' })
  const BANK_ONLY = entry(ACCOUNT.ordinaryDeposit, '普通預金', null)
  const CASH = entry(ACCOUNT.cash, '現金', null)
  const SUPPLIES = entry(ACCOUNT.supplies, '消耗品費', null)

  type Line = { debit: DraftVoucherEntry | null; credit: DraftVoucherEntry | null }

  function draft(no: number, date: string | null, lines: Line[], kindFields: object = {}): Voucher {
    const base = createDraftVoucher(`v_aaaaaaaaaa${no}`, no, date, false)
    return { ...base, ...kindFields, lines: lines.map((line) => ({ ...line, text: '' })) } as Voucher
  }

  // 配列の並びは、伝票の並び順（日付の順、日付の無いものは最後）と変えてある
  function createYearWithDrafts(): YearFile {
    const onlyDebitA: Line[] = [{ debit: BANK_A, credit: null }]
    return withLastVoucherNo({
      ...createSampleYear(),
      vouchers: [
        draft(21, null, [{ debit: BANK_ONLY, credit: null }]),
        draft(22, '2024-08-01', onlyDebitA),
        draft(23, '2024-03-01', [{ debit: null, credit: BANK_A }], { kind: 'import', origin: { source: 'ringo', line: 20 } }),
        // 1枚の中で、同じ口座を借方と貸方の両方と、2行で使う
        draft(24, '2024-05-01', [{ debit: BANK_B, credit: BANK_B }, { debit: SUPPLIES, credit: BANK_B }]),
        // 口座を使うのが2行目だけ
        draft(25, '2024-02-01', [{ debit: SUPPLIES, credit: null }, { debit: null, credit: CASH }]),
        // ここから下は数えない
        draft(31, '2024-01-01', onlyDebitA, { kind: 'cashbook' }),
        draft(32, '2024-01-02', onlyDebitA, { kind: 'allocation', origin: { allocationId: 'p_1x7c3v9n5m2k' } }),
        draft(33, '2024-01-03', [{ debit: BANK_A, credit: CASH }], { draft: false }),
      ],
    })
  }

  it.each<[string, LedgerTarget, number[]]>([
    ['補助科目（A銀行）。借方だけ・貸方だけ、振替と取り込み', { accountId: ACCOUNT.ordinaryDeposit, subAccountId: SUB_ACCOUNT.bankA }, [23, 22]],
    ['別の補助科目（B銀行）。何回使っていても1件', { accountId: ACCOUNT.ordinaryDeposit, subAccountId: SUB_ACCOUNT.bankB }, [24]],
    ['（補助科目なし）。日付の無い伝票も入る', { accountId: ACCOUNT.ordinaryDeposit, subAccountId: WITHOUT_SUB_ACCOUNT }, [21]],
    ['勘定科目の全部。日付の無い伝票は最後', { accountId: ACCOUNT.ordinaryDeposit, subAccountId: null }, [23, 24, 22, 21]],
    ['別の勘定科目（現金）', { accountId: ACCOUNT.cash, subAccountId: null }, [25]],
    ['どの伝票も使っていない勘定科目', { accountId: ACCOUNT.unpaid, subAccountId: null }, []],
  ])('%s', (_label, target, nos) => {
    expect(listDraftTransferVouchers(createYearWithDrafts(), target).map((voucher) => voucher.no)).toEqual(nos)
  })
})

describe('振替伝票の画面で直せる伝票か', () => {
  const CAN_EDIT: Record<VoucherKind, boolean> = {
    transfer: true,
    import: true,
    cashbook: false,
    cardUse: false,
    cardPayment: false,
    allocation: false,
    depreciation: false,
  }

  function voucherOfKind(year: YearFile, kind: string): Voucher {
    const found = year.vouchers.find((voucher) => voucher.kind === kind)
    if (found === undefined) throw new Error(`kind が ${kind} の伝票がない`)
    return found
  }

  it.each(Object.entries(CAN_EDIT))('未確定の年度の %s の伝票: %s', (kind, canEdit) => {
    const year = createSampleYear()

    expect(canEditTransferVoucher(year, voucherOfKind(year, kind))).toBe(canEdit)
  })

  it.each(Object.keys(CAN_EDIT))('確定済みの年度では、%s の伝票を直せない', (kind) => {
    const year: YearFile = { ...createSampleYear(), status: 'closed', closedAt: '2025-03-01T10:00:00+09:00' }

    expect(canEditTransferVoucher(year, voucherOfKind(year, kind))).toBe(false)
  })
})

// 日付が空のまま tab を押したときに入る、前の伝票の日付。
describe('前の伝票の日付', () => {
  const list = (period: Period): Voucher[] => listTransferVouchers(createYear(), period)

  it('一覧の最後の伝票の日付を返す', () => {
    expect(previousTransferVoucherDate(list({ type: 'closing' }), null)).toBe('2024-12-31')
  })

  it('入力している伝票は除く', () => {
    const vouchers = list({ type: 'closing' })
    const last = vouchers.at(-1)
    if (last === undefined) throw new Error('決算整理の伝票がない')
    const onlyLast = [last]

    expect(previousTransferVoucherDate(vouchers, last.id)).toBe('2024-12-31')
    expect(previousTransferVoucherDate(onlyLast, last.id)).toBeNull()
  })

  it('最後の伝票に日付が無ければ null（その前の伝票の日付は使わない）', () => {
    // 全期間の最後は、日付のない入力途中の伝票（no 14）
    expect(previousTransferVoucherDate(list({ type: 'all' }), null)).toBeNull()
  })

  it('伝票が無ければ null', () => {
    expect(previousTransferVoucherDate([], null)).toBeNull()
  })
})

// 取り消し・やり直しの前後で、足されたか中身が変わった、振替伝票の画面に出す伝票。
describe('変わった伝票を探す', () => {
  function voucherOfKind(year: YearFile, kind: VoucherKind): Voucher {
    const found = year.vouchers.find((voucher) => voucher.kind === kind)
    if (found === undefined) throw new Error(`kind が ${kind} の伝票がない`)
    return found
  }

  function withText(voucher: Voucher, text: string): Voucher {
    return { ...voucher, lines: voucher.lines.map((line, index) => (index === 0 ? { ...line, text } : line)) } as Voucher
  }

  function replaceVoucher(year: YearFile, next: Voucher): YearFile {
    return { ...year, vouchers: year.vouchers.map((voucher) => (voucher.id === next.id ? next : voucher)) }
  }

  it('何も変わっていなければ null', () => {
    const year = createSampleYear()

    expect(findChangedTransferVoucher(year, createSampleYear())).toBeNull()
  })

  it.each<VoucherKind>(['transfer', 'import'])('中身が変わった %s の伝票を返す', (kind) => {
    const before = createSampleYear()
    const changed = withText(voucherOfKind(before, kind), '架空の訂正')

    expect(findChangedTransferVoucher(before, replaceVoucher(before, changed))).toBe(changed)
  })

  it('戻った（足された）伝票を返す', () => {
    const after = createSampleYear()
    const restored = voucherOfKind(after, 'import')
    const before = { ...after, vouchers: after.vouchers.filter((voucher) => voucher.id !== restored.id) }

    expect(findChangedTransferVoucher(before, after)).toBe(restored)
  })

  it('消えただけのときは null', () => {
    const before = createSampleYear()
    const removed = voucherOfKind(before, 'transfer')

    expect(findChangedTransferVoucher(before, { ...before, vouchers: before.vouchers.filter((voucher) => voucher.id !== removed.id) })).toBeNull()
  })

  it('出納帳の伝票（振替伝票の画面に出さない伝票）が変わっただけのときは null', () => {
    const before = createSampleYear()

    expect(findChangedTransferVoucher(before, replaceVoucher(before, withText(voucherOfKind(before, 'cashbook'), '架空の訂正')))).toBeNull()
  })

  it('更新の日時だけが違う伝票は、変わったとみなさない', () => {
    const before = createSampleYear()
    const touched = { ...voucherOfKind(before, 'transfer'), updatedAt: '2024-12-12T09:30:00+09:00' } as Voucher

    expect(findChangedTransferVoucher(before, replaceVoucher(before, touched))).toBeNull()
  })
})
