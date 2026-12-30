import { describe, expect, it, vi } from 'vitest'
import { FIRST_REVISION, parseOfficeFile, parseYearFile, serializeYearFile } from '@core/io'
import { listCashbookTabCandidates } from '@core/ledger'
import type { CashbookRowInput, CashbookTab } from '@core/ledger'
import type { PendingVoucher, PendingYearFile, Voucher, YearFile } from '@core/model'
import type { LedgerStorage } from '../../src/storage/types'
import { formatDateTime } from '../../src/stores/dateTime'
import { createLedgerStore } from '../../src/stores/ledger'
import { ACCOUNT, TEST_YEAR, cashIncomeVoucher, createTestStorage, newCashIncomeVoucher, sequenceRandom, setupStore, steppingClock } from './support'

// 取り消し・やり直し（order「4. 取り消し・やり直し」）と、出納帳の行の保存・削除（order「3. 確定と入力途中」「6. 確定済みの年度」）。
// 変更は applyChange の1か所を通り、履歴はそこで持つ。

const OFFICE_NAME = '架空の事業所'
const OTHER_OFFICE_NAME = '架空の第二事業所'

async function readYear(storage: LedgerStorage, folder: string): Promise<YearFile> {
  const result = parseYearFile(await storage.readText(folder, `${TEST_YEAR}.json`))
  if (!result.ok) throw new Error(`その年の帳簿のファイルが検査に通らない: ${JSON.stringify(result.issues)}`)
  return result.value
}

// 保存先のその年の帳簿のファイルを書き換える（開く前の用意）。core/io の検査と書き出しを通す。
async function editSavedYear(storage: LedgerStorage, folder: string, edit: (year: YearFile) => YearFile): Promise<void> {
  const text = serializeYearFile(edit(await readYear(storage, folder)))
  if (!text.ok) throw new Error(`その年の帳簿のファイルを書き出せない: ${JSON.stringify(text.issues)}`)
  await storage.saveText(folder, `${TEST_YEAR}.json`, text.value, 'd_aaaaaaaaaaaa')
}

type OpenOptions = {
  now?: () => Date
  // 開く前に、保存先のその年の帳簿のファイルに入れておく変更
  prepare?: (year: YearFile) => YearFile
}

// 新しい帳簿を作って開いたところまで進める。
async function setupOpenedLedger(options: OpenOptions = {}) {
  const { storage, store } = await setupStore({ now: options.now })
  const created = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })
  if (!created.ok) throw new Error('帳簿を作れなかった')
  if (options.prepare !== undefined) await editSavedYear(storage, created.folder, options.prepare)
  const opened = await store.openLedger(created.folder)
  if (!opened.ok) throw new Error('作った帳簿を開けなかった')
  return { storage, store, folder: created.folder }
}

const VOUCHER_ID = 'v_aaaaaaaaaaa1'

// 保存先のファイルに、帳簿に入った伝票を直に足す。lastVoucherNo も、その番号まで進める（保存形式.md 4.1）
function addVoucher(year: YearFile, voucher: Voucher): YearFile {
  const lastVoucherNo = voucher.no === null ? year.lastVoucherNo : Math.max(year.lastVoucherNo, voucher.no)
  return { ...year, lastVoucherNo, vouchers: [...year.vouchers, voucher] }
}

// 開いている帳簿に新しい伝票を足す（番号と記帳日は store が付ける）
function addNewVoucher(year: YearFile, voucher: PendingVoucher): PendingYearFile {
  return { ...year, vouchers: [...year.vouchers, voucher] }
}

// 伝票の日付を変える（編集の代わり）
function moveVoucher(year: YearFile, id: string, date: string): YearFile {
  return { ...year, vouchers: year.vouchers.map((voucher) => (voucher.id === id ? { ...voucher, date } : voucher)) }
}

function removeVoucher(year: YearFile, id: string): YearFile {
  return { ...year, vouchers: year.vouchers.filter((voucher) => voucher.id !== id) }
}

function datesOf(year: YearFile | null): (string | null)[] {
  if (year === null) throw new Error('帳簿を開いていない')
  return year.vouchers.map((voucher) => voucher.date)
}

describe('取り消し・やり直し', () => {
  it('行の追加を取り消すと元に戻り、やり直すと追加した状態になる。どちらも保存される', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    store.applyChange('year', (year) => addNewVoucher(year, newCashIncomeVoucher(VOUCHER_ID)))
    await store.flushSaves()
    // 帳簿に入った伝票（番号と記帳日が付いたもの）
    const voucher = store.year.value!.vouchers[0]
    expect(voucher).toMatchObject({ id: VOUCHER_ID, no: 1 })

    store.undo()
    await store.flushSaves()

    expect(store.year.value?.vouchers).toEqual([])
    expect((await readYear(storage, folder)).vouchers).toEqual([])

    store.redo()
    await store.flushSaves()

    expect(store.year.value?.vouchers).toEqual([voucher])
    expect((await readYear(storage, folder)).vouchers).toEqual([voucher])
  })

  it('行の編集を取り消すと編集の前に戻り、やり直すと編集のあとになる', async () => {
    const { storage, store, folder } = await setupOpenedLedger({ prepare: (year) => addVoucher(year, cashIncomeVoucher(VOUCHER_ID, 1)) })
    store.applyChange('year', (year) => moveVoucher(year, VOUCHER_ID, '2026-04-15'))
    await store.flushSaves()

    store.undo()
    await store.flushSaves()

    expect(datesOf(store.year.value)).toEqual(['2026-04-01'])
    expect(datesOf(await readYear(storage, folder))).toEqual(['2026-04-01'])

    store.redo()
    await store.flushSaves()

    expect(datesOf(store.year.value)).toEqual(['2026-04-15'])
    expect(datesOf(await readYear(storage, folder))).toEqual(['2026-04-15'])
  })

  it('行の削除を取り消すと行が戻り、やり直すと消える', async () => {
    const voucher = cashIncomeVoucher(VOUCHER_ID, 1)
    const { storage, store, folder } = await setupOpenedLedger({ prepare: (year) => addVoucher(year, voucher) })
    store.applyChange('year', (year) => removeVoucher(year, VOUCHER_ID))
    await store.flushSaves()

    store.undo()
    await store.flushSaves()

    expect(store.year.value?.vouchers).toEqual([voucher])
    expect((await readYear(storage, folder)).vouchers).toEqual([voucher])

    store.redo()
    await store.flushSaves()

    expect(store.year.value?.vouchers).toEqual([])
    expect((await readYear(storage, folder)).vouchers).toEqual([])
  })

  it('追加・編集・削除を3回続けて取り消せ、3回続けてやり直せる', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    store.applyChange('year', (year) => addNewVoucher(year, newCashIncomeVoucher(VOUCHER_ID)))
    store.applyChange('year', (year) => moveVoucher(year, VOUCHER_ID, '2026-04-15'))
    store.applyChange('year', (year) => removeVoucher(year, VOUCHER_ID))
    await store.flushSaves()

    store.undo()
    expect(datesOf(store.year.value)).toEqual(['2026-04-15'])
    store.undo()
    expect(datesOf(store.year.value)).toEqual(['2026-04-01'])
    store.undo()
    expect(datesOf(store.year.value)).toEqual([])
    await store.flushSaves()
    expect(datesOf(await readYear(storage, folder))).toEqual([])

    store.redo()
    expect(datesOf(store.year.value)).toEqual(['2026-04-01'])
    store.redo()
    expect(datesOf(store.year.value)).toEqual(['2026-04-15'])
    store.redo()
    expect(datesOf(store.year.value)).toEqual([])
    await store.flushSaves()
    expect(datesOf(await readYear(storage, folder))).toEqual([])
  })

  it('取り消した状態を保存するとき、revision は戻さずに増やし、最後に保存した時刻が変わる', async () => {
    const clock = steppingClock(new Date('2026-05-20T09:30:00+09:00'))
    const { storage, store, folder } = await setupOpenedLedger({ now: clock.now })
    store.applyChange('year', (year) => addNewVoucher(year, newCashIncomeVoucher(VOUCHER_ID)))
    await store.flushSaves()
    const savedAfterChange = store.lastSavedAt.value

    store.undo()
    await store.flushSaves()

    const saved = await readYear(storage, folder)
    expect(saved.revision).toBe(FIRST_REVISION + 2)
    expect(store.year.value).toEqual(saved)
    expect(store.lastSavedAt.value).toBe(saved.savedAt)
    expect(store.lastSavedAt.value).not.toBe(savedAfterChange)
  })

  it('取り消すもの・やり直すものがないときは、何も変えず、保存もしない', async () => {
    const { storage, store } = await setupOpenedLedger()
    const saveText = vi.spyOn(storage, 'saveText')
    const before = store.year.value

    expect(store.canUndo.value).toBe(false)
    expect(store.canRedo.value).toBe(false)
    store.undo()
    store.redo()
    await store.flushSaves()

    expect(store.year.value).toBe(before)
    expect(saveText).not.toHaveBeenCalled()
  })

  it('取り消せるか・やり直せるかが、変更と取り消しに合わせて変わる', async () => {
    const { store } = await setupOpenedLedger()

    store.applyChange('year', (year) => addNewVoucher(year, newCashIncomeVoucher(VOUCHER_ID)))
    expect(store.canUndo.value).toBe(true)
    expect(store.canRedo.value).toBe(false)

    store.undo()
    expect(store.canUndo.value).toBe(false)
    expect(store.canRedo.value).toBe(true)

    store.redo()
    expect(store.canUndo.value).toBe(true)
    expect(store.canRedo.value).toBe(false)
  })

  it('事業所のファイルへの変更も取り消せ、取り消した状態が保存される', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    store.applyChange('office', (office) => ({
      ...office,
      descriptions: [...office.descriptions, { id: 't_aaaaaaaaaaa1', text: '見本の摘要', kana: 'MIHON' }],
    }))
    await store.flushSaves()

    store.undo()
    await store.flushSaves()

    expect(store.office.value?.descriptions).toEqual([])
    const saved = parseOfficeFile(await storage.readText(folder, 'office.json'))
    if (!saved.ok) throw new Error('office.json が検査に通らない')
    expect(saved.value.descriptions).toEqual([])
  })

  it('取り消したあとに新しい変更を入れると、取り消した変更はやり直せない', async () => {
    const { store } = await setupOpenedLedger()
    store.applyChange('year', (year) => addNewVoucher(year, newCashIncomeVoucher(VOUCHER_ID)))
    store.undo()
    expect(store.canRedo.value).toBe(true)

    store.applyChange('year', (year) => addNewVoucher(year, newCashIncomeVoucher('v_aaaaaaaaaaa2')))
    store.redo()

    expect(store.canRedo.value).toBe(false)
    expect(store.year.value?.vouchers.map((voucher) => voucher.id)).toEqual(['v_aaaaaaaaaaa2'])
  })

  it('別の帳簿を開いたあとは、前の帳簿の変更を取り消さない（開いた帳簿も、前の帳簿のファイルも変わらない）', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    store.applyChange('year', (year) => addNewVoucher(year, newCashIncomeVoucher(VOUCHER_ID)))
    await store.flushSaves()
    const voucher = store.year.value!.vouchers[0]
    const other = await store.createLedger({ name: OTHER_OFFICE_NAME, filing: 'blue', year: TEST_YEAR })
    if (!other.ok) throw new Error('2つ目の帳簿を作れなかった')
    await store.openLedger(other.folder)
    const opened = store.year.value

    store.undo()
    await store.flushSaves()

    expect(store.year.value).toBe(opened)
    expect((await readYear(storage, other.folder)).vouchers).toEqual([])
    expect((await readYear(storage, folder)).vouchers).toEqual([voucher])
  })
})

// 何も入っていない行。テストに関係する欄だけ上書きする。
function rowInput(overrides: Partial<CashbookRowInput> = {}): CashbookRowInput {
  return { dateInput: '', counterpartAccountId: null, subAccountId: null, text: '', incomeInput: '', expenseInput: '', businessPercentInput: null, ...overrides }
}

// 消耗品費の支出 1,280（5月3日）
const EXPENSE_ROW = rowInput({ dateInput: '5/3', counterpartAccountId: ACCOUNT.supplies, text: '架空の封筒', expenseInput: '1280' })

function cashTab(year: YearFile | null): CashbookTab {
  if (year === null) throw new Error('帳簿を開いていない')
  const tab = listCashbookTabCandidates(year).find((item) => item.accountId === ACCOUNT.cash)
  if (tab === undefined) throw new Error('現金のタブがない')
  return tab
}

const cashEntry = (amount: number) => ({ accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount })
const suppliesEntry = (amount: number) => ({ accountId: ACCOUNT.supplies, accountName: '消耗品費', subAccountId: null, subAccountName: null, amount })

// ほかの kind（振替伝票）で入った、現金の行
const TRANSFER_VOUCHER: Voucher = {
  id: 'v_aaaaaaaaaaa9',
  no: 9,
  date: `${TEST_YEAR}-04-01`,
  closing: false,
  kind: 'transfer',
  draft: false,
  origin: null,
  lines: [{ debit: cashEntry(5000), credit: { accountId: ACCOUNT.sales, accountName: '売上高', subAccountId: null, subAccountName: null, amount: 5000 }, text: '振替の売上' }],
  createdAt: '2026-04-01T10:00:00+09:00',
  enteredAt: '2026-04-01T10:00:00+09:00',
  businessPercent: null,
  updatedAt: '2026-04-01T10:00:00+09:00',
}

describe('出納帳の行を保存する', () => {
  it('そろった新しい行は、draft が偽・kind が cashbook・行が1つの伝票として保存される', async () => {
    const clock = steppingClock(new Date('2026-05-20T09:30:00+09:00'))
    const { storage, store, folder } = await setupOpenedLedger({ now: clock.now })

    await store.saveCashbookRow({ voucherId: null, tab: cashTab(store.year.value), input: EXPENSE_ROW })
    await store.flushSaves()

    const saved = await readYear(storage, folder)
    expect(saved.vouchers).toHaveLength(1)
    expect(saved.vouchers[0]).toMatchObject({
      no: 1,
      date: '2026-05-03',
      closing: false,
      kind: 'cashbook',
      draft: false,
      origin: null,
      lines: [{ debit: suppliesEntry(1280), credit: cashEntry(1280), text: '架空の封筒' }],
    })
    expect(saved.vouchers[0].id).toMatch(/^v_[0-9a-z]{12}$/)
    expect(saved.vouchers[0].createdAt).toBe(saved.vouchers[0].updatedAt)
    expect(store.year.value).toEqual(saved)
    expect(store.lastSavedAt.value).toBe(saved.savedAt)
  })

  it('そろわない新しい行（相手科目なし）は、draft が真で保存される', async () => {
    const { storage, store, folder } = await setupOpenedLedger()

    await store.saveCashbookRow({
      voucherId: null,
      tab: cashTab(store.year.value),
      input: { ...EXPENSE_ROW, counterpartAccountId: null },
    })
    await store.flushSaves()

    const saved = await readYear(storage, folder)
    expect(saved.vouchers).toHaveLength(1)
    expect(saved.vouchers[0]).toMatchObject({ kind: 'cashbook', draft: true, date: '2026-05-03' })
    expect(saved.vouchers[0].lines).toHaveLength(1)
    expect(store.saveError.value).toBeNull()
  })

  it('何も入っていない新しい行は保存しない', async () => {
    const { storage, store } = await setupOpenedLedger()
    const saveText = vi.spyOn(storage, 'saveText')

    await store.saveCashbookRow({ voucherId: null, tab: cashTab(store.year.value), input: rowInput() })
    await store.flushSaves()

    expect(store.year.value?.vouchers).toEqual([])
    expect(saveText).not.toHaveBeenCalled()
    expect(store.canUndo.value).toBe(false)
  })

  it('乱数が既にある伝票の ID と同じ ID を作っても、新しい伝票の ID は重ならない', async () => {
    // ID の文字は 0-9a-z の36種類。10/36 より少し大きい値は「a」になるので、12回続くと v_aaaaaaaaaaaa になる。
    const EXISTING_ID = 'v_aaaaaaaaaaaa'
    const storage = createTestStorage()
    const fallback = sequenceRandom()
    let forced: number[] = []
    const random = () => forced.shift() ?? fallback()
    const store = createLedgerStore({ storage, now: () => new Date('2026-05-20T09:30:00+09:00'), random })
    await store.initialize()
    const created = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })
    if (!created.ok) throw new Error('帳簿を作れなかった')
    await editSavedYear(storage, created.folder, (year) => addVoucher(year, cashIncomeVoucher(EXISTING_ID, 1)))
    await store.openLedger(created.folder)
    forced = Array.from({ length: 12 }, () => 0.28)

    await store.saveCashbookRow({ voucherId: null, tab: cashTab(store.year.value), input: EXPENSE_ROW })
    await store.flushSaves()

    const saved = await readYear(storage, created.folder)
    const ids = saved.vouchers.map((voucher) => voucher.id)
    expect(ids).toHaveLength(2)
    expect(new Set(ids).size).toBe(2)
    expect(ids[0]).toBe(EXISTING_ID)
    expect(ids[1]).toMatch(/^v_[0-9a-z]{12}$/)
    // 元の伝票は書き換わらない
    expect(saved.vouchers[0]).toEqual(cashIncomeVoucher(EXISTING_ID, 1))
  })

  it('乱数が、取り消しの写しにだけ残る入力途中の伝票の ID と同じ ID を作っても、新しい伝票の ID は重ならない', async () => {
    const storage = createTestStorage()
    const fallback = sequenceRandom()
    let forced: number[] = []
    const random = () => forced.shift() ?? fallback()
    const store = createLedgerStore({ storage, now: () => new Date('2026-05-20T09:30:00+09:00'), random })
    await store.initialize()
    const created = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })
    if (!created.ok) throw new Error('帳簿を作れなかった')
    await store.openLedger(created.folder)
    const draftRow = { ...EXPENSE_ROW, counterpartAccountId: null }
    forced = Array.from({ length: 12 }, () => 0.28)
    const draft = store.saveCashbookRow({ voucherId: null, tab: cashTab(store.year.value), input: draftRow })
    if (draft === null) throw new Error('入力途中の行を保存できなかった')
    // 入力途中の伝票は履歴に残らないので、消したあとは取り消しの写しにだけある
    store.deleteVoucher(draft.id)
    forced = Array.from({ length: 12 }, () => 0.28)

    const added = store.saveCashbookRow({ voucherId: null, tab: cashTab(store.year.value), input: EXPENSE_ROW })
    await store.flushSaves()

    expect(draft.id).toBe('v_aaaaaaaaaaaa')
    expect(added?.id).not.toBe(draft.id)
  })

  // 履歴は ID で伝票を見分ける（保存形式.md 4.7）。消した伝票の ID を新しい伝票に使うと、消した伝票の番号と記帳日を引き継いでしまう
  describe('乱数が、消して履歴にだけ残る伝票の ID と同じ ID を作っても', () => {
    const DELETED_ID = 'v_aaaaaaaaaaaa'

    // 伝票 v_aaaaaaaaaaaa（no 1）を入れて消した帳簿（history に delete が1件、lastVoucherNo 1）。次の伝票の ID の乱数は v_aaaaaaaaaaaa になる
    async function setupDeleted() {
      const storage = createTestStorage()
      const fallback = sequenceRandom()
      let forced: number[] = []
      const random = () => forced.shift() ?? fallback()
      const store = createLedgerStore({ storage, now: () => new Date('2026-05-20T09:30:00+09:00'), random })
      await store.initialize()
      const created = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })
      if (!created.ok) throw new Error('帳簿を作れなかった')
      await editSavedYear(storage, created.folder, (year) => addVoucher(year, cashIncomeVoucher(DELETED_ID, 1)))
      await store.openLedger(created.folder)
      await store.deleteVoucher(DELETED_ID)
      await store.flushSaves()
      const deleted = await readYear(storage, created.folder)
      expect(deleted.history).toMatchObject([{ target: 'voucher', action: 'delete', id: DELETED_ID, no: 1 }])
      expect(deleted.lastVoucherNo).toBe(1)
      forced = Array.from({ length: 12 }, () => 0.28)
      return { storage, store, folder: created.folder }
    }

    it('[SCN-RA-001-P1] そろった行は別の ID になり、次の番号とその時点の記帳日が付き、履歴は増えない', async () => {
      const { storage, store, folder } = await setupDeleted()

      await store.saveCashbookRow({ voucherId: null, tab: cashTab(store.year.value), input: EXPENSE_ROW })
      await store.flushSaves()

      const saved = await readYear(storage, folder)
      expect(saved.vouchers).toHaveLength(1)
      expect(saved.vouchers[0].id).not.toBe(DELETED_ID)
      expect(saved.vouchers[0]).toMatchObject({ no: 2, enteredAt: formatDateTime(new Date('2026-05-20T09:30:00+09:00')), draft: false })
      expect(saved.history).toHaveLength(1)
      expect(saved.lastVoucherNo).toBe(2)
    })

    it('[SCN-RA-001-N1] 入力途中の行は別の ID になり、番号も記帳日も持たず、履歴は増えない', async () => {
      const { storage, store, folder } = await setupDeleted()

      await store.saveCashbookRow({ voucherId: null, tab: cashTab(store.year.value), input: { ...EXPENSE_ROW, counterpartAccountId: null } })
      await store.flushSaves()

      const saved = await readYear(storage, folder)
      expect(saved.vouchers).toHaveLength(1)
      expect(saved.vouchers[0].id).not.toBe(DELETED_ID)
      expect(saved.vouchers[0]).toMatchObject({ no: null, enteredAt: null, draft: true })
      expect(saved.history).toHaveLength(1)
    })
  })

  // 取り消しで戻せる写しにある伝票の ID を新しい伝票に使うと、写しを戻したときに、新しい伝票の番号と履歴を引き継いでしまう
  describe('乱数が、消して取り消しの写しにだけ残る伝票の ID と同じ ID を作っても', () => {
    const DRAFT_ID = 'v_aaaaaaaaaaaa'

    // 入力途中の行 A（v_aaaaaaaaaaaa）を入れて消した帳簿。A は帳簿に入っていないので履歴に無く、取り消しの写しにだけ残る。
    // 次の伝票の ID の乱数は v_aaaaaaaaaaaa になる
    async function setupDeletedDraft() {
      const storage = createTestStorage()
      const fallback = sequenceRandom()
      let forced: number[] = []
      const random = () => forced.shift() ?? fallback()
      const store = createLedgerStore({ storage, now: () => new Date('2026-05-20T09:30:00+09:00'), random })
      await store.initialize()
      const created = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })
      if (!created.ok) throw new Error('帳簿を作れなかった')
      await store.openLedger(created.folder)
      forced = Array.from({ length: 12 }, () => 0.28)
      const draft = await store.saveCashbookRow({ voucherId: null, tab: cashTab(store.year.value), input: { ...EXPENSE_ROW, counterpartAccountId: null } })
      expect(draft).toMatchObject({ id: DRAFT_ID, no: null, draft: true })
      await store.deleteVoucher(DRAFT_ID)
      await store.flushSaves()
      const deleted = await readYear(storage, created.folder)
      expect(deleted.vouchers).toEqual([])
      expect(deleted.history).toEqual([])
      forced = Array.from({ length: 12 }, () => 0.28)
      return { storage, store, folder: created.folder }
    }

    it('[SCN-RA-008-P1] そろった行は別の ID になり、番号は1になる', async () => {
      const { storage, store, folder } = await setupDeletedDraft()

      await store.saveCashbookRow({ voucherId: null, tab: cashTab(store.year.value), input: EXPENSE_ROW })
      await store.flushSaves()

      const saved = await readYear(storage, folder)
      expect(saved.vouchers).toHaveLength(1)
      expect(saved.vouchers[0].id).not.toBe(DRAFT_ID)
      expect(saved.vouchers[0]).toMatchObject({ no: 1, draft: false })
    })

    it('[SCN-RA-008-N1] 2回取り消して戻った入力途中の行は、番号も記帳日も持たず、履歴はそろった行の削除の1件だけ', async () => {
      const { storage, store, folder } = await setupDeletedDraft()
      await store.saveCashbookRow({ voucherId: null, tab: cashTab(store.year.value), input: EXPENSE_ROW })
      await store.flushSaves()
      const added = (await readYear(storage, folder)).vouchers[0]

      store.undo()
      store.undo()
      await store.flushSaves()

      const saved = await readYear(storage, folder)
      expect(saved.vouchers).toHaveLength(1)
      expect(saved.vouchers[0]).toMatchObject({ id: DRAFT_ID, no: null, enteredAt: null, draft: true })
      expect(saved.history).toHaveLength(1)
      expect(saved.history[0]).toMatchObject({ target: 'voucher', action: 'delete', id: added.id, no: 1 })
    })
  })

  it('既にある行を直すと、id・番号・作った日時はそのままで、中身と最後に変えた日時が変わる', async () => {
    const original = cashIncomeVoucher(VOUCHER_ID, 3)
    const { storage, store, folder } = await setupOpenedLedger({ prepare: (year) => addVoucher(year, original) })

    await store.saveCashbookRow({ voucherId: VOUCHER_ID, tab: cashTab(store.year.value), input: EXPENSE_ROW })
    await store.flushSaves()

    const saved = await readYear(storage, folder)
    expect(saved.vouchers).toHaveLength(1)
    expect(saved.vouchers[0]).toMatchObject({
      id: VOUCHER_ID,
      no: 3,
      createdAt: original.createdAt,
      updatedAt: formatDateTime(new Date('2026-12-12T09:30:00+09:00')),
      date: '2026-05-03',
      draft: false,
      lines: [{ debit: suppliesEntry(1280), credit: cashEntry(1280), text: '架空の封筒' }],
    })
  })

  it('既にある行を、中身を変えずに保存しても、保存せず、取り消しの履歴も増えない', async () => {
    const { storage, store } = await setupOpenedLedger({ prepare: (year) => addVoucher(year, cashIncomeVoucher(VOUCHER_ID, 1)) })
    const saveText = vi.spyOn(storage, 'saveText')
    const sameRow = rowInput({ dateInput: '4/1', counterpartAccountId: ACCOUNT.sales, text: '見本の売上', incomeInput: '5000' })

    await store.saveCashbookRow({ voucherId: VOUCHER_ID, tab: cashTab(store.year.value), input: sameRow })
    await store.flushSaves()

    expect(saveText).not.toHaveBeenCalled()
    expect(store.canUndo.value).toBe(false)
  })

  it('保存した行は、取り消すと消え、やり直すと戻る', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    await store.saveCashbookRow({ voucherId: null, tab: cashTab(store.year.value), input: EXPENSE_ROW })
    await store.flushSaves()
    const added = (await readYear(storage, folder)).vouchers

    store.undo()
    await store.flushSaves()
    expect((await readYear(storage, folder)).vouchers).toEqual([])

    store.redo()
    await store.flushSaves()
    expect((await readYear(storage, folder)).vouchers).toEqual(added)
  })

  it('ほかの kind の伝票（振替伝票）の行は、出納帳の行として書き換えない', async () => {
    const { storage, store, folder } = await setupOpenedLedger({ prepare: (year) => addVoucher(year, TRANSFER_VOUCHER) })
    const saveText = vi.spyOn(storage, 'saveText')

    await store.saveCashbookRow({ voucherId: TRANSFER_VOUCHER.id, tab: cashTab(store.year.value), input: EXPENSE_ROW })
    await store.flushSaves()

    expect(store.year.value?.vouchers).toEqual([TRANSFER_VOUCHER])
    expect((await readYear(storage, folder)).vouchers).toEqual([TRANSFER_VOUCHER])
    expect(saveText).not.toHaveBeenCalled()
  })
})

// 保存形式.md 4.3: 入力途中の伝票は日付が null でもよい。入れていない欄に、代わりの値を入れて保存しない。
describe('日付を入れずに離れた行', () => {
  it.each([
    ['空', ''],
    ['読めない（2/30）', '2/30'],
  ])('日付が%sの行は、保存したファイルで日付が null の入力途中の伝票になる', async (_label, dateInput) => {
    const { storage, store, folder } = await setupOpenedLedger()

    store.saveCashbookRow({ voucherId: null, tab: cashTab(store.year.value), input: { ...EXPENSE_ROW, dateInput } })
    await store.flushSaves()

    const saved = await readYear(storage, folder)
    expect(saved.vouchers).toHaveLength(1)
    expect(saved.vouchers[0]).toMatchObject({ kind: 'cashbook', draft: true, date: null })
    expect(store.saveError.value).toBeNull()
  })

  it('日付が null の行を、読める日付を入れて保存し直すと、日付が入って確定する', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    const tab = cashTab(store.year.value)
    const draft = store.saveCashbookRow({ voucherId: null, tab, input: { ...EXPENSE_ROW, dateInput: '' } })
    if (draft === null) throw new Error('保存できなかった')

    store.saveCashbookRow({ voucherId: draft.id, tab, input: EXPENSE_ROW })
    await store.flushSaves()

    expect((await readYear(storage, folder)).vouchers).toEqual([expect.objectContaining({ id: draft.id, draft: false, date: '2026-05-03' })])
  })

  it('確定を取り消すと、ファイルも日付が null の入力途中に戻り、やり直すと確定に戻る', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    const tab = cashTab(store.year.value)
    const draft = store.saveCashbookRow({ voucherId: null, tab, input: { ...EXPENSE_ROW, dateInput: '' } })
    if (draft === null) throw new Error('保存できなかった')
    store.saveCashbookRow({ voucherId: draft.id, tab, input: EXPENSE_ROW })
    await store.flushSaves()

    store.undo()
    await store.flushSaves()
    expect((await readYear(storage, folder)).vouchers).toEqual([expect.objectContaining({ id: draft.id, draft: true, date: null })])

    store.redo()
    await store.flushSaves()
    expect((await readYear(storage, folder)).vouchers).toEqual([expect.objectContaining({ id: draft.id, draft: false, date: '2026-05-03' })])
  })
})

describe('出納帳の行を削除する', () => {
  it('伝票が消えて保存され、取り消すと戻る', async () => {
    const voucher = cashIncomeVoucher(VOUCHER_ID, 1)
    const kept = cashIncomeVoucher('v_aaaaaaaaaaa2', 2)
    const { storage, store, folder } = await setupOpenedLedger({ prepare: (year) => ({ ...year, lastVoucherNo: 2, vouchers: [voucher, kept] }) })

    await store.deleteVoucher(VOUCHER_ID)
    await store.flushSaves()

    expect((await readYear(storage, folder)).vouchers).toEqual([kept])

    store.undo()
    await store.flushSaves()

    expect((await readYear(storage, folder)).vouchers).toEqual([voucher, kept])
  })

  it('ほかの kind の伝票（振替伝票）は削除しない', async () => {
    const { storage, store, folder } = await setupOpenedLedger({ prepare: (year) => addVoucher(year, TRANSFER_VOUCHER) })

    await store.deleteVoucher(TRANSFER_VOUCHER.id)
    await store.flushSaves()

    expect(store.year.value?.vouchers).toEqual([TRANSFER_VOUCHER])
    expect((await readYear(storage, folder)).vouchers).toEqual([TRANSFER_VOUCHER])
  })
})

describe('確定済みの年度', () => {
  const closedWithVoucher = (year: YearFile): YearFile => ({
    ...addVoucher(year, cashIncomeVoucher(VOUCHER_ID, 1)),
    status: 'closed',
    closedAt: '2026-12-10T09:30:00+09:00',
  })

  it('新しい行を保存しない', async () => {
    const { storage, store, folder } = await setupOpenedLedger({ prepare: closedWithVoucher })
    const textBefore = await storage.readText(folder, `${TEST_YEAR}.json`)

    await store.saveCashbookRow({ voucherId: null, tab: cashTab(store.year.value), input: EXPENSE_ROW })
    await store.flushSaves()

    expect(store.year.value?.vouchers).toEqual([cashIncomeVoucher(VOUCHER_ID, 1)])
    expect(await storage.readText(folder, `${TEST_YEAR}.json`)).toBe(textBefore)
  })

  it('既にある行を書き換えない', async () => {
    const { storage, store, folder } = await setupOpenedLedger({ prepare: closedWithVoucher })
    const textBefore = await storage.readText(folder, `${TEST_YEAR}.json`)

    await store.saveCashbookRow({ voucherId: VOUCHER_ID, tab: cashTab(store.year.value), input: EXPENSE_ROW })
    await store.flushSaves()

    expect(store.year.value?.vouchers).toEqual([cashIncomeVoucher(VOUCHER_ID, 1)])
    expect(await storage.readText(folder, `${TEST_YEAR}.json`)).toBe(textBefore)
  })

  it('行を削除しない', async () => {
    const { storage, store, folder } = await setupOpenedLedger({ prepare: closedWithVoucher })
    const textBefore = await storage.readText(folder, `${TEST_YEAR}.json`)

    await store.deleteVoucher(VOUCHER_ID)
    await store.flushSaves()

    expect(store.year.value?.vouchers).toEqual([cashIncomeVoucher(VOUCHER_ID, 1)])
    expect(await storage.readText(folder, `${TEST_YEAR}.json`)).toBe(textBefore)
  })
})
