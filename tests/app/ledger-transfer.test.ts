import { describe, expect, it, vi } from 'vitest'
import { buildAccountLedger, buildCashbook, buildJournal, buildTrialBalance, calculateBalances, listTransferVouchers, transferInputFromVoucher } from '@core/ledger'
import type { Period, TransferVoucherInput } from '@core/ledger'
import type { Voucher, VoucherKind, YearFile } from '@core/model'
import { formatDateTime } from '../../src/stores/dateTime'
import type { LedgerStore } from '../../src/stores/ledger'
import { ACCOUNT, SUB_ACCOUNT } from '../fixtures/sampleBook'
import { blankLine, blankSide, closingInput, line, savedLine, side, voucherInput } from '../fixtures/transferInput'
import { closeSampleYear, readYear, setupSampleLedger } from './transferLedger'

// 振替伝票の保存・訂正・削除・複製（保存形式.md 4.1・4.3・4.7、要件定義.md 5.4・5.10）。

const ALL: Period = { type: 'all' }

const T0 = '2024-12-12T09:30:00+09:00'
const T1 = '2024-12-13T10:00:00+09:00'
const T2 = '2024-12-14T11:00:00+09:00'

// 保存形式の日時の文字列（この端末の時差つき）
const at = (iso: string): string => formatDateTime(new Date(iso))

// 借方 8,000・12,000、貸方 20,000 の合った伝票
function balancedInput(text = '架空の振替'): TransferVoucherInput {
  return voucherInput('7/31', [
    line(side(ACCOUNT.communication, '8000', SUB_ACCOUNT.phone), side(ACCOUNT.ordinaryDeposit, '20000', SUB_ACCOUNT.bankA), text),
    line(side(ACCOUNT.utilities, '12000'), blankSide(), ''),
  ])
}

// 借方の2行目が足りず、貸借が合わない伝票
function unbalancedInput(text = '架空の振替'): TransferVoucherInput {
  const input = balancedInput(text)
  return { ...input, lines: [input.lines[0]] }
}

// 伝票が無く、番号を3まで使った帳簿
const withoutVouchers = (year: YearFile): YearFile => ({ ...year, vouchers: [], lastVoucherNo: 3 })

function openYear(store: LedgerStore): YearFile {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
}

function voucherOfKind(store: LedgerStore, kind: VoucherKind): Voucher {
  const found = openYear(store).vouchers.find((voucher) => voucher.kind === kind)
  if (found === undefined) throw new Error(`kind が ${kind} の伝票がない`)
  return found
}

function saved(voucher: Voucher | null): Voucher {
  if (voucher === null) throw new Error('伝票を保存できなかった')
  return voucher
}

// 確定した伝票だけが入る、5つの計算の結果
function calculationsOf(year: YearFile) {
  const deposit = { accountId: ACCOUNT.ordinaryDeposit, subAccountId: SUB_ACCOUNT.bankA, period: ALL }
  return {
    balances: calculateBalances(year, ALL),
    ledger: buildAccountLedger(year, deposit),
    trialBalance: buildTrialBalance(year, { period: ALL, isInactiveHidden: false }),
    journal: buildJournal(year, { period: ALL, accountId: null, order: 'date' }),
    cashbook: buildCashbook(year, deposit),
  }
}

describe('振替伝票を保存する', () => {
  it('合った新しい伝票は、次の番号と記帳日が付いた振替伝票として保存される', async () => {
    const { storage, store, folder } = await setupSampleLedger({ editYear: withoutVouchers })

    const voucher = saved(store.saveTransferVoucher({ voucherId: null, input: balancedInput() }))
    await store.flushSaves()

    const file = await readYear(storage, folder)
    expect(file.vouchers).toEqual([voucher])
    expect(file.lastVoucherNo).toBe(4)
    expect(voucher).toMatchObject({ no: 4, enteredAt: at(T0), kind: 'transfer', origin: null, draft: false, date: '2024-07-31', businessPercent: null })
    expect(voucher.lines).toHaveLength(2)
    expect(file.history).toEqual([])
  })

  it('貸借が合うまでは番号も記帳日も付かず、どの計算にも入らない。合うと付いて、計算に入る', async () => {
    const { storage, store, folder, setNow } = await setupSampleLedger()
    const before = calculationsOf(openYear(store))

    const draft = saved(store.saveTransferVoucher({ voucherId: null, input: unbalancedInput() }))
    await store.flushSaves()

    expect(draft).toMatchObject({ kind: 'transfer', draft: true, no: null, enteredAt: null })
    const draftFile = await readYear(storage, folder)
    expect(draftFile.lastVoucherNo).toBe(8)
    expect(calculationsOf(draftFile)).toEqual(before)

    setNow(T1)
    const confirmed = saved(store.saveTransferVoucher({ voucherId: draft.id, input: balancedInput() }))
    await store.flushSaves()

    expect(confirmed).toMatchObject({ id: draft.id, draft: false, no: 9, enteredAt: at(T1), createdAt: at(T0) })
    const after = calculationsOf(await readYear(storage, folder))
    expect(after.journal.rows.filter((row) => row.voucherId === draft.id)).toHaveLength(2)
    expect(after.journal.debitTotal).toBe(before.journal.debitTotal + 20000)
    expect(after.cashbook.rows.filter((row) => row.voucherId === draft.id)).toMatchObject([{ expense: 20000 }])
  })

  it('新しい伝票は1回の取り消しで消え、やり直すと同じ伝票が戻る', async () => {
    const { storage, store, folder } = await setupSampleLedger({ editYear: withoutVouchers })
    const voucher = store.saveTransferVoucher({ voucherId: null, input: balancedInput() })

    store.undo()
    await store.flushSaves()
    expect((await readYear(storage, folder)).vouchers).toEqual([])
    expect(store.canUndo.value).toBe(false)

    store.redo()
    await store.flushSaves()
    expect((await readYear(storage, folder)).vouchers).toEqual([voucher])
  })

  it('消した伝票の ID と番号を、新しい伝票に使い回さない', async () => {
    const { storage, store, folder, forceNextId } = await setupSampleLedger({ editYear: withoutVouchers })
    forceNextId('aaaaaaaaaaaa')
    const deleted = saved(store.saveTransferVoucher({ voucherId: null, input: balancedInput('消す伝票') }))
    expect(deleted).toMatchObject({ id: 'v_aaaaaaaaaaaa', no: 4 })
    store.deleteTransferVoucher(deleted.id)
    forceNextId('aaaaaaaaaaaa')

    const voucher = saved(store.saveTransferVoucher({ voucherId: null, input: balancedInput() }))
    await store.flushSaves()

    expect(voucher.id).not.toBe(deleted.id)
    expect(voucher.no).toBe(5)
    expect((await readYear(storage, folder)).lastVoucherNo).toBe(5)
  })

  it('中身を変えずに保存しても、保存せず、取り消しの履歴も増えない', async () => {
    const { storage, store } = await setupSampleLedger()
    const saveText = vi.spyOn(storage, 'saveText')
    const existing = voucherOfKind(store, 'transfer')

    const result = store.saveTransferVoucher({ voucherId: existing.id, input: transferInputFromVoucher(existing) })
    await store.flushSaves()

    expect(result).toEqual(existing)
    expect(saveText).not.toHaveBeenCalled()
    expect(store.canUndo.value).toBe(false)
  })

  it.each([
    ['合った', balancedInput(), false],
    ['入力途中の', unbalancedInput(), true],
  ])('%s決算整理の伝票は、入れた日付によらず12月31日で保存される', async (_label, input, isDraft) => {
    const { storage, store, folder } = await setupSampleLedger({ editYear: withoutVouchers })

    store.saveTransferVoucher({ voucherId: null, input: closingInput('5/3', input.lines) })
    await store.flushSaves()

    expect((await readYear(storage, folder)).vouchers).toEqual([expect.objectContaining({ closing: true, date: '2024-12-31', draft: isDraft })])
  })
})

describe('入力途中の伝票を、何も変えずに保存し直す', () => {
  it('科目が無く金額も読めない行のある伝票は、入力に戻してそのまま保存しても、入力途中のままで、伝票も履歴も変わらない', async () => {
    const { storage, store, folder } = await setupSampleLedger()
    const input = voucherInput('7/31', [line(side(ACCOUNT.supplies, '1000'), side(ACCOUNT.cash, '1000'), '架空の文具'), line(side(null, '1a'), blankSide())])
    const first = saved(store.saveTransferVoucher({ voucherId: null, input }))
    await store.flushSaves()
    const before = await readYear(storage, folder)
    expect(first).toMatchObject({ draft: true, no: null })

    const again = store.saveTransferVoucher({ voucherId: first.id, input: transferInputFromVoucher(first) })
    await store.flushSaves()

    // 中身が同じなら、既にある伝票をそのまま返す
    expect(again).toEqual(first)
    const after = await readYear(storage, folder)
    expect(after.vouchers).toEqual(before.vouchers)
    expect(after.history).toEqual(before.history)
    expect(calculationsOf(after)).toEqual(calculationsOf(before))
  })
})

describe('何も入れていない新しい伝票', () => {
  it.each([
    ['何も入っていない', voucherInput('', [blankLine()])],
    ['決算整理の印だけの', closingInput('', [blankLine()])],
  ])('%s伝票は保存せず、画面に出す伝票の一覧も増えない', async (_label, input) => {
    const { storage, store } = await setupSampleLedger()
    const saveText = vi.spyOn(storage, 'saveText')
    const before = listTransferVouchers(openYear(store), ALL)

    const result = store.saveTransferVoucher({ voucherId: null, input })
    await store.flushSaves()

    expect(result).toBeNull()
    expect(listTransferVouchers(openYear(store), ALL)).toEqual(before)
    expect(saveText).not.toHaveBeenCalled()
    expect(store.canUndo.value).toBe(false)
  })

  it('日付だけを入れた伝票は、入力途中で保存し、一覧に入れる', async () => {
    const { storage, store, folder } = await setupSampleLedger({ editYear: withoutVouchers })

    const voucher = store.saveTransferVoucher({ voucherId: null, input: voucherInput('7/31', [blankLine()]) })
    await store.flushSaves()

    expect(voucher).toMatchObject({ draft: true, date: '2024-07-31', lines: [] })
    expect(listTransferVouchers(await readYear(storage, folder), ALL)).toEqual([voucher])
  })
})

describe('振替伝票の訂正と削除の履歴', () => {
  it('訂正・削除・取り消し・やり直しが、履歴に1件ずつ残る', async () => {
    const { storage, store, folder } = await setupSampleLedger()
    const original = voucherOfKind(store, 'transfer')

    const edited = saved(store.saveTransferVoucher({ voucherId: original.id, input: balancedInput('直した振替') }))
    store.deleteTransferVoucher(original.id)
    store.undo()
    store.redo()
    await store.flushSaves()

    expect(edited).toMatchObject({ id: original.id, kind: 'transfer', no: original.no, enteredAt: original.enteredAt, createdAt: original.createdAt })
    const file = await readYear(storage, folder)
    expect(file.vouchers.some((voucher) => voucher.id === original.id)).toBe(false)
    expect(file.history).toMatchObject([
      { seq: 1, action: 'edit', cause: 'input', id: original.id, no: 2, batch: null, before: { date: '2024-02-29' }, after: { date: '2024-07-31' } },
      { seq: 2, action: 'delete', cause: 'input', id: original.id, no: 2, batch: null },
      { seq: 3, action: 'restore', cause: 'undo', id: original.id, no: 2, batch: null },
      { seq: 4, action: 'delete', cause: 'redo', id: original.id, no: 2, batch: null },
    ])
  })

  it('帳簿に入った伝票を入力途中に戻すと、番号と記帳日は残り、訂正として履歴に1件残る', async () => {
    const { storage, store, folder, setNow } = await setupSampleLedger({ editYear: withoutVouchers })
    const voucher = saved(store.saveTransferVoucher({ voucherId: null, input: balancedInput() }))

    setNow(T2)
    store.saveTransferVoucher({ voucherId: voucher.id, input: unbalancedInput() })
    await store.flushSaves()

    const file = await readYear(storage, folder)
    expect(file.vouchers).toMatchObject([{ id: voucher.id, draft: true, no: 4, enteredAt: at(T0) }])
    expect(file.history).toMatchObject([{ action: 'edit', cause: 'input', id: voucher.id, no: 4, before: { draft: false }, after: { draft: true } }])
  })

  it('帳簿に入った伝票の中身をすべて消して保存すると、伝票は消えず、番号を持つ入力途中になる', async () => {
    const { storage, store, folder } = await setupSampleLedger({ editYear: withoutVouchers })
    const voucher = saved(store.saveTransferVoucher({ voucherId: null, input: balancedInput() }))

    store.saveTransferVoucher({ voucherId: voucher.id, input: voucherInput('', [blankLine()]) })
    await store.flushSaves()

    const file = await readYear(storage, folder)
    expect(file.vouchers).toMatchObject([{ id: voucher.id, draft: true, no: 4, date: null, lines: [] }])
    expect(file.history).toMatchObject([{ action: 'edit', id: voucher.id, no: 4 }])
  })

  it('一度も帳簿に入っていない入力途中の伝票は、書き直しても消しても履歴に残らず、番号も使わない', async () => {
    const { storage, store, folder } = await setupSampleLedger({ editYear: withoutVouchers })
    const draft = saved(store.saveTransferVoucher({ voucherId: null, input: unbalancedInput() }))
    store.saveTransferVoucher({ voucherId: draft.id, input: unbalancedInput('書き直した途中') })
    expect(openYear(store).vouchers).toMatchObject([{ id: draft.id, draft: true, no: null, lines: [{ text: '書き直した途中' }] }])

    store.deleteTransferVoucher(draft.id)
    await store.flushSaves()

    expect(await readYear(storage, folder)).toMatchObject({ vouchers: [], history: [], lastVoucherNo: 3 })
  })
})

// 番号の無い入力途中の伝票は、全部の欄か、日付のほかの欄を全部空にして離れたら残さない（出納帳の行と同じ決まり。Issue 旧#72 の4）。
describe('一度も帳簿に入っていない入力途中の伝票を空にする', () => {
  const blankInput = (): TransferVoucherInput => voucherInput('', [blankLine()])
  const dateOnlyInput = (dateInput: string): TransferVoucherInput => voucherInput(dateInput, [blankLine()])

  it('全部の欄を空にして保存すると、伝票が消える。1回の取り消しで戻る', async () => {
    const { storage, store, folder } = await setupSampleLedger({ editYear: withoutVouchers })
    const draft = saved(store.saveTransferVoucher({ voucherId: null, input: unbalancedInput() }))

    const result = store.saveTransferVoucher({ voucherId: draft.id, input: blankInput() })
    await store.flushSaves()

    expect(result).toBeNull()
    expect(await readYear(storage, folder)).toMatchObject({ vouchers: [], history: [], lastVoucherNo: 3 })

    store.undo()
    await store.flushSaves()

    expect((await readYear(storage, folder)).vouchers).toEqual([draft])
  })

  it('日付のほかの欄を全部空にして保存すると、伝票が消える', async () => {
    const { storage, store, folder } = await setupSampleLedger({ editYear: withoutVouchers })
    const draft = saved(store.saveTransferVoucher({ voucherId: null, input: unbalancedInput() }))

    const result = store.saveTransferVoucher({ voucherId: draft.id, input: dateOnlyInput('7/31') })
    await store.flushSaves()

    expect(result).toBeNull()
    expect((await readYear(storage, folder)).vouchers).toEqual([])
  })

  it('もともと日付だけの伝票は、日付を変えただけなら残す', async () => {
    const { storage, store, folder } = await setupSampleLedger({ editYear: withoutVouchers })
    const draft = saved(store.saveTransferVoucher({ voucherId: null, input: dateOnlyInput('7/31') }))

    store.saveTransferVoucher({ voucherId: draft.id, input: dateOnlyInput('8/1') })
    await store.flushSaves()

    expect((await readYear(storage, folder)).vouchers).toMatchObject([{ id: draft.id, draft: true, no: null, date: '2024-08-01', lines: [] }])
  })

  it('もともと日付だけの伝票でも、日付も消して保存すると、伝票が消える', async () => {
    const { storage, store, folder } = await setupSampleLedger({ editYear: withoutVouchers })
    const draft = saved(store.saveTransferVoucher({ voucherId: null, input: dateOnlyInput('7/31') }))

    store.saveTransferVoucher({ voucherId: draft.id, input: blankInput() })
    await store.flushSaves()

    expect((await readYear(storage, folder)).vouchers).toEqual([])
  })

  it('候補から選んでいない文字が残っている間は、全部の欄が空でも消さない', async () => {
    const { storage, store, folder } = await setupSampleLedger({ editYear: withoutVouchers })
    const draft = saved(store.saveTransferVoucher({ voucherId: null, input: unbalancedInput() }))

    store.saveTransferVoucher({ voucherId: draft.id, input: blankInput(), hasUnchosenText: true })
    await store.flushSaves()

    expect((await readYear(storage, folder)).vouchers).toMatchObject([{ id: draft.id, draft: true, no: null, date: null, lines: [] }])
  })

  it('欄が残っている入力途中の伝票は、書き直しても消えない', async () => {
    const { storage, store, folder } = await setupSampleLedger({ editYear: withoutVouchers })
    const draft = saved(store.saveTransferVoucher({ voucherId: null, input: unbalancedInput() }))

    // 日付を消し、行は残す
    store.saveTransferVoucher({ voucherId: draft.id, input: { ...unbalancedInput(), dateInput: '' } })
    await store.flushSaves()

    expect((await readYear(storage, folder)).vouchers).toMatchObject([{ id: draft.id, draft: true, no: null, date: null, lines: [{ text: '架空の振替' }] }])
  })
})

describe('直せる伝票と直せない伝票', () => {
  it('取り込みの伝票は、直しても kind と origin が変わらない', async () => {
    const { storage, store, folder } = await setupSampleLedger()
    const original = voucherOfKind(store, 'import')

    store.saveTransferVoucher({ voucherId: original.id, input: balancedInput('直した取り込み') })
    await store.flushSaves()

    const edited = (await readYear(storage, folder)).vouchers.find((voucher) => voucher.id === original.id)
    expect(edited).toMatchObject({ kind: 'import', origin: original.origin, no: original.no, date: '2024-07-31', lines: [{ text: '直した取り込み' }, {}] })
  })

  it('取り込みの伝票は削除できる', async () => {
    const { storage, store, folder } = await setupSampleLedger()
    const { id } = voucherOfKind(store, 'import')

    store.deleteTransferVoucher(id)
    await store.flushSaves()

    expect((await readYear(storage, folder)).vouchers.map((voucher) => voucher.no)).toEqual([1, 2, 3, 4, 5, 7, 8])
  })

  it.each<VoucherKind>(['cashbook', 'cardUse', 'cardPayment', 'allocation', 'depreciation'])('%s の伝票は、訂正も削除もしない', async (kind) => {
    const { storage, store } = await setupSampleLedger()
    const saveText = vi.spyOn(storage, 'saveText')
    const before = openYear(store)
    const { id } = voucherOfKind(store, kind)

    expect(store.saveTransferVoucher({ voucherId: id, input: balancedInput() })).toBeNull()
    store.deleteTransferVoucher(id)
    await store.flushSaves()

    expect(openYear(store)).toEqual(before)
    expect(saveText).not.toHaveBeenCalled()
    expect(store.canUndo.value).toBe(false)
  })

  it('確定済みの年度では、保存・訂正・削除・複製のどれもしない', async () => {
    const { storage, store } = await setupSampleLedger({ editYear: closeSampleYear })
    const saveText = vi.spyOn(storage, 'saveText')
    const before = openYear(store)
    const { id } = voucherOfKind(store, 'transfer')

    expect(store.saveTransferVoucher({ voucherId: null, input: balancedInput() })).toBeNull()
    expect(store.saveTransferVoucher({ voucherId: id, input: balancedInput() })).toBeNull()
    store.deleteTransferVoucher(id)
    expect(store.duplicateTransferVoucher(id)).toBeNull()
    await store.flushSaves()

    expect(openYear(store)).toEqual(before)
    expect(saveText).not.toHaveBeenCalled()
  })
})

describe('振替伝票を複製する', () => {
  it('複製しただけでは帳簿を変えず、保存すると新しい振替伝票になる（取り込みの伝票から）', async () => {
    const { storage, store, folder } = await setupSampleLedger()
    const before = openYear(store)
    const original = voucherOfKind(store, 'import')

    const input = store.duplicateTransferVoucher(original.id)

    // 行は保存してある伝票から読んだ行になるが、複製は番号の無い新しい伝票なので、行を消しても履歴には残らない
    expect(input).toEqual(
      voucherInput('5/10', [savedLine(side(ACCOUNT.ordinaryDeposit, '110000', SUB_ACCOUNT.bankB), side(ACCOUNT.sales, '110000'), '見本商店')]),
    )
    expect(openYear(store)).toEqual(before)
    expect(store.canUndo.value).toBe(false)

    if (input === null) throw new Error('複製できなかった')
    const copy = saved(store.saveTransferVoucher({ voucherId: null, input }))
    await store.flushSaves()

    expect(copy).toMatchObject({ kind: 'transfer', origin: null, no: 9, date: original.date, lines: original.lines })
    expect(copy.id).not.toBe(original.id)
    expect((await readYear(storage, folder)).vouchers).toEqual([...before.vouchers, copy])
  })

  it.each<VoucherKind>(['allocation', 'depreciation'])('決算整理の %s の伝票から複製すると、決算整理の振替伝票になる', async (kind) => {
    const { store } = await setupSampleLedger()

    const input = store.duplicateTransferVoucher(voucherOfKind(store, kind).id)

    if (input === null) throw new Error('複製できなかった')
    expect(input.isClosing).toBe(true)
    expect(store.saveTransferVoucher({ voucherId: null, input })).toMatchObject({ kind: 'transfer', origin: null, closing: true, date: '2024-12-31' })
  })

  it.each<VoucherKind>(['cashbook', 'cardUse', 'cardPayment'])('振替伝票の画面に出さない %s の伝票は複製しない', async (kind) => {
    const { store } = await setupSampleLedger()

    expect(store.duplicateTransferVoucher(voucherOfKind(store, kind).id)).toBeNull()
  })
})
