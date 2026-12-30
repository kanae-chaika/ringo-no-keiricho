import { describe, expect, it } from 'vitest'
import { reopenYear } from '@core/closing'
import { parseOfficeFile, parseYearFile, serializeOfficeFile, serializeYearFile } from '@core/io'
import { listCashbookTabCandidates } from '@core/ledger'
import type { CashbookRowInput, CashbookTab } from '@core/ledger'
import type { YearFile } from '@core/model'
import { asClosedYear } from '../fixtures/closedYear'
import type { LedgerStorage } from '../../src/storage/types'
import { formatDateTime } from '../../src/stores/dateTime'
import type { LedgerStore } from '../../src/stores/ledger'
import {
  V1_CONFIRMED_VOUCHER_COUNT,
  V1_MAX_VOUCHER_NO,
  V1_OFFICE_BACKUP_PATH,
  V1_OFFICE_NAME,
  V1_VOUCHER,
  V1_YEAR,
  V1_YEAR_BACKUP_PATH,
  createVersion1Office,
  createVersion1Year,
  toFileText,
} from '../fixtures/version1Book'
import { ACCOUNT, TEST_YEAR, createTestStorage, setupStore } from './support'

// 保存形式.md 2章（版の扱い）・4.1（伝票番号）・4.3（記帳日）・4.7（訂正・削除の履歴）・6章（バックアップ）、要件定義.md 4章・5.10。
// 開いている帳簿を置き換える所（store）を通した変更が、その年の帳簿のファイルにどう残るかを、保存先のファイルで確かめる。

const OFFICE_NAME = '架空の事業所'

// 自分で進める時計。操作ごとの日時を決めて、記帳日と履歴の日時を確かめる。
function manualClock(start: string) {
  let current = new Date(start)
  return {
    now: () => current,
    set: (iso: string) => {
      current = new Date(iso)
    },
  }
}

const T0 = '2026-05-20T09:30:00+09:00'
const T1 = '2026-05-21T10:00:00+09:00'
const T2 = '2026-05-22T11:00:00+09:00'
const T3 = '2026-05-23T12:00:00+09:00'
const T4 = '2026-05-24T13:00:00+09:00'

// 保存形式の日時の文字列（この端末の時差つき）
const at = (iso: string): string => formatDateTime(new Date(iso))

async function readYear(storage: LedgerStorage, folder: string, year: number = TEST_YEAR): Promise<YearFile> {
  const result = parseYearFile(await storage.readText(folder, `${year}.json`))
  if (!result.ok) throw new Error(`その年の帳簿のファイルが検査に通らない: ${JSON.stringify(result.issues)}`)
  return result.value
}

// 新しい帳簿を作って開いたところまで進める。
async function setupOpenedLedger() {
  const clock = manualClock(T0)
  const { storage, store } = await setupStore({ now: clock.now })
  const created = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })
  if (!created.ok) throw new Error('帳簿を作れなかった')
  const opened = await store.openLedger(created.folder)
  if (!opened.ok) throw new Error('作った帳簿を開けなかった')
  const deviceId = store.settings.value?.deviceId
  if (deviceId === undefined) throw new Error('端末の ID がない')
  return { storage, store, folder: created.folder, clock, deviceId }
}

// 何も入っていない行。テストに関係する欄だけ上書きする。
function rowInput(overrides: Partial<CashbookRowInput> = {}): CashbookRowInput {
  return { dateInput: '', counterpartAccountId: null, subAccountId: null, text: '', incomeInput: '', expenseInput: '', businessPercentInput: null, ...overrides }
}

// そろった行（消耗品費の支出。5月3日）
function expenseRow(text: string, amount = 1280): CashbookRowInput {
  return rowInput({ dateInput: '5/3', counterpartAccountId: ACCOUNT.supplies, text, expenseInput: String(amount) })
}

// そろわない行（相手科目なし）
function incompleteRow(text: string): CashbookRowInput {
  return rowInput({ dateInput: '5/3', text, expenseInput: '1280' })
}

function cashTab(store: LedgerStore): CashbookTab {
  const year = store.year.value
  if (year === null) throw new Error('帳簿を開いていない')
  const tab = listCashbookTabCandidates(year).find((item) => item.accountId === ACCOUNT.cash)
  if (tab === undefined) throw new Error('現金のタブがない')
  return tab
}

// 出納帳の新しい行を保存し、保存が終わるまで待つ。
async function addRow(store: LedgerStore, input: CashbookRowInput): Promise<void> {
  store.saveCashbookRow({ voucherId: null, tab: cashTab(store), input })
  await store.flushSaves()
}

async function editRow(store: LedgerStore, voucherId: string, input: CashbookRowInput): Promise<void> {
  store.saveCashbookRow({ voucherId, tab: cashTab(store), input })
  await store.flushSaves()
}

// 開いている帳簿の伝票を、摘要で探す。
function voucherByText(year: YearFile | null, text: string) {
  const found = year?.vouchers.filter((voucher) => voucher.lines[0]?.text === text) ?? []
  if (found.length !== 1) throw new Error(`摘要が「${text}」の伝票が${found.length}個ある（1個のはず）`)
  return found[0]
}

function hasVoucherWithText(year: YearFile, text: string): boolean {
  return year.vouchers.some((voucher) => voucher.lines[0]?.text === text)
}

describe('出納帳の訂正・削除・取り消し・やり直しの履歴', () => {
  it('訂正・削除・取り消し・やり直しのたびに、その年の帳簿のファイルの履歴が1件ずつ増える', async () => {
    const { storage, store, folder, clock, deviceId } = await setupOpenedLedger()
    await addRow(store, expenseRow('架空の封筒'))
    const voucherId = voucherByText(store.year.value, '架空の封筒').id
    // 新しい伝票は履歴に書かない
    expect((await readYear(storage, folder)).history).toEqual([])

    clock.set(T1)
    await editRow(store, voucherId, expenseRow('架空の封筒', 900))
    const afterEdit = await readYear(storage, folder)
    expect(afterEdit.history).toHaveLength(1)
    expect(afterEdit.history[0]).toMatchObject({
      seq: 1,
      at: at(T1),
      by: deviceId,
      target: 'voucher',
      action: 'edit',
      cause: 'input',
      batch: null,
      id: voucherId,
      no: 1,
      before: { date: '2026-05-03', draft: false, lines: [{ debit: { amount: 1280 }, credit: { amount: 1280 }, text: '架空の封筒' }] },
      after: { date: '2026-05-03', draft: false, lines: [{ debit: { amount: 900 }, credit: { amount: 900 }, text: '架空の封筒' }] },
    })

    clock.set(T2)
    store.deleteVoucher(voucherId)
    await store.flushSaves()
    const afterDelete = await readYear(storage, folder)
    expect(afterDelete.history).toHaveLength(2)
    expect(afterDelete.history[1]).toMatchObject({ seq: 2, at: at(T2), by: deviceId, target: 'voucher', action: 'delete', cause: 'input', id: voucherId, no: 1, after: null })

    clock.set(T3)
    store.undo()
    await store.flushSaves()
    const afterUndo = await readYear(storage, folder)
    expect(afterUndo.history).toHaveLength(3)
    expect(afterUndo.history[2]).toMatchObject({ seq: 3, at: at(T3), by: deviceId, target: 'voucher', action: 'restore', cause: 'undo', id: voucherId, no: 1, before: null })
    expect(hasVoucherWithText(afterUndo, '架空の封筒')).toBe(true)

    clock.set(T4)
    store.redo()
    await store.flushSaves()
    const afterRedo = await readYear(storage, folder)
    expect(afterRedo.history).toHaveLength(4)
    expect(afterRedo.history[3]).toMatchObject({ seq: 4, at: at(T4), by: deviceId, target: 'voucher', action: 'delete', cause: 'redo', id: voucherId, no: 1, after: null })
    expect(afterRedo.history.map((entry) => entry.seq)).toEqual([1, 2, 3, 4])
    // 前に書いた履歴は、あとの操作で変わらない
    expect(afterRedo.history.slice(0, 3)).toEqual(afterUndo.history)
    // 開いている帳簿も、保存した内容と同じ履歴を持つ
    expect(store.year.value?.history).toEqual(afterRedo.history)
  })

  it('入れた行の取り消しは、履歴に削除として残り、やり直しは、消した伝票が戻ったこととして残る', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    await addRow(store, expenseRow('架空の封筒'))
    const voucherId = voucherByText(store.year.value, '架空の封筒').id

    store.undo()
    await store.flushSaves()
    const afterUndo = await readYear(storage, folder)
    expect(afterUndo.vouchers).toEqual([])
    expect(afterUndo.history).toHaveLength(1)
    expect(afterUndo.history[0]).toMatchObject({ seq: 1, target: 'voucher', action: 'delete', cause: 'undo', id: voucherId, no: 1, after: null })

    store.redo()
    await store.flushSaves()
    const afterRedo = await readYear(storage, folder)
    expect(afterRedo.history).toHaveLength(2)
    expect(afterRedo.history[1]).toMatchObject({ seq: 2, target: 'voucher', action: 'restore', cause: 'redo', id: voucherId, no: 1, before: null })
    expect(voucherByText(afterRedo, '架空の封筒').no).toBe(1)
  })

  it('取り消しても、履歴と lastVoucherNo は前の時点に巻き戻らない', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    await addRow(store, expenseRow('架空の封筒'))
    const voucherId = voucherByText(store.year.value, '架空の封筒').id
    await editRow(store, voucherId, expenseRow('架空の封筒', 900))
    const beforeUndo = await readYear(storage, folder)

    store.undo()
    store.undo()
    await store.flushSaves()

    const saved = await readYear(storage, folder)
    expect(saved.vouchers).toEqual([])
    expect(saved.lastVoucherNo).toBe(1)
    expect(saved.history).toHaveLength(3)
    expect(saved.history.slice(0, 1)).toEqual(beforeUndo.history)
    expect(saved.history.map((entry) => `${entry.action}/${entry.cause}`)).toEqual(['edit/input', 'edit/undo', 'delete/undo'])
  })
})

describe('記帳日', () => {
  it('帳簿に初めて入った日時が入り、あとの訂正・取り消し・やり直しで変わらない', async () => {
    const { storage, store, folder, clock } = await setupOpenedLedger()
    await addRow(store, expenseRow('架空の封筒'))
    const voucherId = voucherByText(store.year.value, '架空の封筒').id
    expect(voucherByText(await readYear(storage, folder), '架空の封筒').enteredAt).toBe(at(T0))

    clock.set(T1)
    await editRow(store, voucherId, expenseRow('架空の封筒', 900))
    const edited = voucherByText(await readYear(storage, folder), '架空の封筒')
    expect(edited.enteredAt).toBe(at(T0))
    expect(edited.updatedAt).toBe(at(T1))

    clock.set(T2)
    store.undo()
    await store.flushSaves()
    expect(voucherByText(await readYear(storage, folder), '架空の封筒').enteredAt).toBe(at(T0))

    clock.set(T3)
    store.redo()
    await store.flushSaves()
    expect(voucherByText(await readYear(storage, folder), '架空の封筒').enteredAt).toBe(at(T0))
  })

  it('入力途中で保存した時点では入らず、そろって帳簿に入った時点の日時が入る', async () => {
    const { storage, store, folder, clock } = await setupOpenedLedger()
    await addRow(store, incompleteRow('架空の途中'))
    const draft = voucherByText(await readYear(storage, folder), '架空の途中')
    expect(draft).toMatchObject({ draft: true, enteredAt: null, createdAt: at(T0) })

    clock.set(T1)
    await editRow(store, draft.id, expenseRow('架空の途中'))

    expect(voucherByText(await readYear(storage, folder), '架空の途中')).toMatchObject({ draft: false, enteredAt: at(T1), createdAt: at(T0) })
  })
})

describe('伝票番号', () => {
  it('消した伝票の番号は、次の伝票に使わない', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    await addRow(store, expenseRow('一つめ'))
    await addRow(store, expenseRow('二つめ'))
    await addRow(store, expenseRow('三つめ'))
    expect((await readYear(storage, folder)).lastVoucherNo).toBe(3)

    store.deleteVoucher(voucherByText(store.year.value, '三つめ').id)
    await store.flushSaves()
    await addRow(store, expenseRow('四つめ'))

    const saved = await readYear(storage, folder)
    expect(voucherByText(saved, '四つめ').no).toBe(4)
    expect(saved.lastVoucherNo).toBe(4)
    expect(saved.vouchers.map((voucher) => voucher.no)).toEqual([1, 2, 4])
  })

  it('取り消した伝票の番号も、次の伝票に使わない', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    for (const text of ['一つめ', '二つめ', '三つめ', '四つめ', '五つめ']) await addRow(store, expenseRow(text))
    expect(voucherByText(store.year.value, '五つめ').no).toBe(5)

    store.undo()
    await store.flushSaves()
    await addRow(store, expenseRow('別の行'))

    const saved = await readYear(storage, folder)
    expect(hasVoucherWithText(saved, '五つめ')).toBe(false)
    expect(voucherByText(saved, '別の行').no).toBe(6)
    expect(saved.lastVoucherNo).toBe(6)
  })

  it('入力途中の行は番号を使わず、そのあとのそろった行が次の番号になる', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    for (const text of ['一つめ', '二つめ', '三つめ', '四つめ']) await addRow(store, expenseRow(text))

    await addRow(store, incompleteRow('架空の途中'))
    await addRow(store, expenseRow('五つめ'))

    const saved = await readYear(storage, folder)
    expect(voucherByText(saved, '架空の途中')).toMatchObject({ draft: true, no: null })
    expect(voucherByText(saved, '五つめ').no).toBe(5)
    expect(saved.lastVoucherNo).toBe(5)
  })
})

describe('入力途中の行', () => {
  it('番号も記帳日も付かず、書き直しても消しても履歴に残らない', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    await addRow(store, incompleteRow('架空の途中'))
    const draft = voucherByText(await readYear(storage, folder), '架空の途中')
    expect(draft).toMatchObject({ draft: true, no: null, enteredAt: null })

    await editRow(store, draft.id, incompleteRow('書き直した途中'))
    const rewritten = await readYear(storage, folder)
    expect(voucherByText(rewritten, '書き直した途中')).toMatchObject({ id: draft.id, draft: true, no: null, enteredAt: null })
    expect(rewritten.history).toEqual([])

    store.deleteVoucher(draft.id)
    await store.flushSaves()
    const deleted = await readYear(storage, folder)
    expect(deleted.vouchers).toEqual([])
    expect(deleted.history).toEqual([])
    expect(deleted.lastVoucherNo).toBe(0)
  })

  it('帳簿に入っていた伝票が入力途中に戻ると、訂正として履歴に残り、番号と記帳日は残る', async () => {
    const { storage, store, folder, clock } = await setupOpenedLedger()
    await addRow(store, expenseRow('架空の封筒'))
    const voucherId = voucherByText(store.year.value, '架空の封筒').id

    clock.set(T1)
    await editRow(store, voucherId, incompleteRow('架空の封筒'))

    const saved = await readYear(storage, folder)
    expect(voucherByText(saved, '架空の封筒')).toMatchObject({ id: voucherId, draft: true, no: 1, enteredAt: at(T0) })
    expect(saved.history).toHaveLength(1)
    expect(saved.history[0]).toMatchObject({ target: 'voucher', action: 'edit', cause: 'input', id: voucherId, no: 1, before: { draft: false }, after: { draft: true, enteredAt: at(T0) } })
  })
})

describe('開始残高・名前・帳簿の確定と解除の履歴', () => {
  function editAccount(year: YearFile, accountId: string, edit: (account: YearFile['accounts'][number]) => YearFile['accounts'][number]): YearFile {
    return { ...year, accounts: year.accounts.map((account) => (account.id === accountId ? edit(account) : account)) }
  }

  it('開始残高を変えると、名前と開始残高の前と後が残る。取り消しも1件として残る', async () => {
    const { storage, store, folder, clock, deviceId } = await setupOpenedLedger()

    store.applyChange('year', (year) => editAccount(year, ACCOUNT.cash, (account) => ({ ...account, opening: 50000 })))
    await store.flushSaves()

    const saved = await readYear(storage, folder)
    expect(saved.history).toEqual([
      {
        seq: 1,
        at: at(T0),
        by: deviceId,
        target: 'opening',
        action: 'edit',
        cause: 'input',
        batch: null,
        id: ACCOUNT.cash,
        no: null,
        before: { name: '現金', opening: 0 },
        after: { name: '現金', opening: 50000 },
      },
    ])

    clock.set(T1)
    store.undo()
    await store.flushSaves()

    const undone = await readYear(storage, folder)
    expect(undone.history).toHaveLength(2)
    expect(undone.history[1]).toMatchObject({
      seq: 2,
      at: at(T1),
      target: 'opening',
      action: 'edit',
      cause: 'undo',
      id: ACCOUNT.cash,
      before: { name: '現金', opening: 50000 },
      after: { name: '現金', opening: 0 },
    })
  })

  it('勘定科目と補助科目の名前を変えると、名前の前と後が残る', async () => {
    const SUB_ID = 's_aaaaaaaaaaa1'
    const { storage, store, folder } = await setupOpenedLedger()
    store.applyChange('year', (year) =>
      editAccount(year, ACCOUNT.sales, (account) => ({ ...account, subAccounts: [{ id: SUB_ID, name: 'C社', kana: 'CSHA', visible: true, opening: 0 }] })),
    )
    await store.flushSaves()
    const historyBefore = (await readYear(storage, folder)).history

    store.applyChange('year', (year) => editAccount(year, ACCOUNT.supplies, (account) => ({ ...account, name: '架空の消耗品' })))
    store.applyChange('year', (year) =>
      editAccount(year, ACCOUNT.sales, (account) => ({ ...account, subAccounts: account.subAccounts.map((sub) => ({ ...sub, name: 'D社' })) })),
    )
    await store.flushSaves()

    const added = (await readYear(storage, folder)).history.slice(historyBefore.length)
    expect(added).toHaveLength(2)
    expect(added[0]).toMatchObject({ target: 'account', action: 'edit', cause: 'input', id: ACCOUNT.supplies, no: null, before: { name: '消耗品費' }, after: { name: '架空の消耗品' } })
    expect(added[1]).toMatchObject({ target: 'account', action: 'edit', cause: 'input', id: SUB_ID, no: null, before: { name: 'C社' }, after: { name: 'D社' } })
  })

  it('KANA・「表示」・並び順だけを変えても、履歴は増えない', async () => {
    const { storage, store, folder } = await setupOpenedLedger()

    store.applyChange('year', (year) => editAccount(year, ACCOUNT.supplies, (account) => ({ ...account, kana: 'SHOUMOU', visible: false })))
    store.applyChange('year', (year) => ({ ...year, accounts: [...year.accounts].reverse() }))
    await store.flushSaves()

    const saved = await readYear(storage, folder)
    expect(saved.accounts.find((account) => account.id === ACCOUNT.supplies)).toMatchObject({ kana: 'SHOUMOU', visible: false })
    expect(saved.history).toEqual([])
  })

  it('帳簿の確定と、確定の解除が、1件ずつ残る（id・no・before・after は null）', async () => {
    const { storage, store, folder, clock, deviceId } = await setupOpenedLedger()

    store.applyChange('year', (year) => {
      return asClosedYear(year, at(T0))
    })
    await store.flushSaves()
    clock.set(T1)
    store.applyChange('year', (year) => reopenYear(year))
    await store.flushSaves()

    const saved = await readYear(storage, folder)
    expect(saved.status).toBe('open')
    expect(saved.history).toEqual([
      { seq: 1, at: at(T0), by: deviceId, target: 'year', action: 'close', cause: 'input', batch: null, id: null, no: null, before: null, after: null },
      { seq: 2, at: at(T1), by: deviceId, target: 'year', action: 'reopen', cause: 'input', batch: null, id: null, no: null, before: null, after: null },
    ])
  })
})

// 履歴の before・after の行の名前は、その時点の科目の名前で書き、あとから書き直さない（保存形式.md 4.7）
describe('科目の名前を変えたあとの伝票の履歴', () => {
  const SUB_ID = 's_aaaaaaaaaaa1'

  function renameAccount(store: LedgerStore, accountId: string, name: string): void {
    store.applyChange('year', (year) => ({ ...year, accounts: year.accounts.map((account) => (account.id === accountId ? { ...account, name } : account)) }))
  }

  // 消耗品費の行を入れ、その行を一度直し（消耗品費の名前で履歴が1件残る）、消耗品費を「架空の消耗品」に変える
  async function setupRenamed() {
    const opened = await setupOpenedLedger()
    const { store } = opened
    await addRow(store, expenseRow('架空の文房具'))
    await editRow(store, voucherByText(store.year.value, '架空の文房具').id, expenseRow('架空の文房具', 1500))
    renameAccount(store, ACCOUNT.supplies, '架空の消耗品')
    await store.flushSaves()
    return opened
  }

  it('[SCN-RA-002] 名前を変えたあとに直すと、before の名前は変えたあとの名前になる', async () => {
    const { storage, store, folder } = await setupRenamed()

    await editRow(store, voucherByText(store.year.value, '架空の文房具').id, expenseRow('架空の文房具', 1800))

    const saved = await readYear(storage, folder)
    const last = saved.history[saved.history.length - 1]
    expect(last).toMatchObject({ target: 'voucher', action: 'edit' })
    if (last.target !== 'voucher' || last.before === null || last.after === null) throw new Error('伝票の訂正の履歴ではない')
    expect(last.before.lines[0].debit?.accountName).toBe('架空の消耗品')
    expect(last.after.lines[0].debit?.accountName).toBe('架空の消耗品')
  })

  it('[SCN-RA-002] 名前を変えたあとに消すと before が、取り消して戻すと after が、変えたあとの名前になる', async () => {
    const { storage, store, folder } = await setupRenamed()

    store.deleteVoucher(voucherByText(store.year.value, '架空の文房具').id)
    await store.flushSaves()
    const deleted = await readYear(storage, folder)
    const deleteEntry = deleted.history[deleted.history.length - 1]
    expect(deleteEntry).toMatchObject({ target: 'voucher', action: 'delete' })
    if (deleteEntry.target !== 'voucher' || deleteEntry.before === null) throw new Error('伝票の削除の履歴ではない')
    expect(deleteEntry.before.lines[0].debit?.accountName).toBe('架空の消耗品')

    store.undo()
    await store.flushSaves()
    const restored = await readYear(storage, folder)
    const restoreEntry = restored.history[restored.history.length - 1]
    expect(restoreEntry).toMatchObject({ target: 'voucher', action: 'restore' })
    if (restoreEntry.target !== 'voucher' || restoreEntry.after === null) throw new Error('伝票が戻った履歴ではない')
    expect(restoreEntry.after.lines[0].debit?.accountName).toBe('架空の消耗品')
  })

  it('[SCN-RA-002] 名前を変える前に書いた履歴の名前は、変えたあとも書き直さない', async () => {
    const { storage, store, folder } = await setupRenamed()

    store.deleteVoucher(voucherByText(store.year.value, '架空の文房具').id)
    await store.flushSaves()

    const saved = await readYear(storage, folder)
    const firstEdit = saved.history.find((entry) => entry.target === 'voucher' && entry.action === 'edit')
    if (firstEdit === undefined || firstEdit.target !== 'voucher' || firstEdit.before === null || firstEdit.after === null) {
      throw new Error('名前を変える前の訂正の履歴がない')
    }
    expect(firstEdit.before.lines[0].debit?.accountName).toBe('消耗品費')
    expect(firstEdit.after.lines[0].debit?.accountName).toBe('消耗品費')
  })

  it('[SCN-RA-002] 補助科目の名前を変えたあとに消すと、before の補助科目の名前は変えたあとの名前になる', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    store.applyChange('year', (year) => ({
      ...year,
      accounts: year.accounts.map((account) =>
        account.id === ACCOUNT.sales ? { ...account, subAccounts: [{ id: SUB_ID, name: 'C社', kana: 'CSHA', visible: true, opening: 0 }] } : account,
      ),
    }))
    await store.flushSaves()
    await addRow(store, rowInput({ dateInput: '5/3', counterpartAccountId: ACCOUNT.sales, subAccountId: SUB_ID, text: '架空の売上', incomeInput: '3000' }))
    store.applyChange('year', (year) => ({
      ...year,
      accounts: year.accounts.map((account) =>
        account.id === ACCOUNT.sales ? { ...account, subAccounts: account.subAccounts.map((sub) => ({ ...sub, name: 'D社' })) } : account,
      ),
    }))
    await store.flushSaves()

    store.deleteVoucher(voucherByText(store.year.value, '架空の売上').id)
    await store.flushSaves()

    const saved = await readYear(storage, folder)
    const last = saved.history[saved.history.length - 1]
    expect(last).toMatchObject({ target: 'voucher', action: 'delete' })
    if (last.target !== 'voucher' || last.before === null) throw new Error('伝票の削除の履歴ではない')
    expect(last.before.lines[0].credit?.subAccountId).toBe(SUB_ID)
    expect(last.before.lines[0].credit?.subAccountName).toBe('D社')
  })
})

describe('版1の帳簿を開く', () => {
  const V1_FOLDER_NAME = `${V1_YEAR}_${V1_OFFICE_NAME}`
  const YEAR_FILE = `${V1_YEAR}.json`
  const OPENED_AT = '2026-12-12T09:30:00+09:00'

  // 版1の事業所のファイルとその年の帳簿のファイルが入った年度のフォルダを、保存先に置く。
  async function storageWithVersion1Ledger(storage: LedgerStorage = createTestStorage()) {
    const folder = await storage.createYearFolder(V1_FOLDER_NAME)
    if (folder === null) throw new Error('年度のフォルダを作れなかった')
    const officeText = toFileText(createVersion1Office())
    const yearText = toFileText(createVersion1Year())
    await storage.saveText(folder, 'office.json', officeText, 'd_bbbbbbbbbbbb')
    await storage.saveText(folder, YEAR_FILE, yearText, 'd_bbbbbbbbbbbb')
    return { storage, folder, officeText, yearText }
  }

  async function openVersion1Ledger() {
    const prepared = await storageWithVersion1Ledger()
    const { store } = await setupStore({ storage: prepared.storage, now: () => new Date(OPENED_AT) })
    const opened = await store.openLedger(prepared.folder)
    await store.flushSaves()
    return { ...prepared, store, opened }
  }

  // 保存先への書き込みを、書いた順に覚える保存先。isRejected が真を返した書き込みは失敗させる。
  function recordingStorage(inner: LedgerStorage, isRejected: (path: string) => boolean = () => false) {
    const savedPaths: string[] = []
    const storage: LedgerStorage = {
      ...inner,
      async saveText(folder, path, text, deviceId) {
        if (isRejected(path)) throw new Error(`書き込めない: ${path}`)
        await inner.saveText(folder, path, text, deviceId)
        savedPaths.push(path)
      },
    }
    return { storage, savedPaths }
  }

  it('開くと、事業所のファイルとその年の帳簿のファイルが版2で保存され、core/io の検査を通る', async () => {
    const { storage, folder, store, opened } = await openVersion1Ledger()

    expect(opened).toEqual({ ok: true })
    expect(JSON.parse(await storage.readText(folder, 'office.json')).version).toBe(2)
    expect(JSON.parse(await storage.readText(folder, YEAR_FILE)).version).toBe(2)
    const office = parseOfficeFile(await storage.readText(folder, 'office.json'))
    if (!office.ok) throw new Error(`office.json が検査に通らない: ${JSON.stringify(office.issues)}`)
    expect(office.value.procedures).toEqual([])
    const saved = await readYear(storage, folder, V1_YEAR)
    expect(saved).toMatchObject({ version: 2, lastVoucherNo: V1_MAX_VOUCHER_NO, history: [] })
    expect(store.year.value).toEqual(saved)
  })

  it('年度の一覧のない版1の確定済みの帳簿を開くと、版2に直して保存するが、補った年度の一覧は次の変更まで書かない', async () => {
    const storage = createTestStorage()
    const folder = await storage.createYearFolder(V1_FOLDER_NAME)
    if (folder === null) throw new Error('年度のフォルダを作れなかった')
    const closedYear = { ...createVersion1Year(), status: 'closed', closedAt: '2026-12-01T09:00:00+09:00' }
    await storage.saveText(folder, 'office.json', toFileText(createVersion1Office()), 'd_bbbbbbbbbbbb')
    await storage.saveText(folder, YEAR_FILE, toFileText(closedYear), 'd_bbbbbbbbbbbb')
    const recorded = recordingStorage(storage)
    const { store } = await setupStore({ storage: recorded.storage, now: () => new Date(OPENED_AT) })

    expect(await store.openLedger(folder)).toEqual({ ok: true })
    await store.flushSaves()

    // 開いている間の印（locks/ の中。保存形式.md 7章）は、帳簿のファイルではないので数えない
    expect(recorded.savedPaths.filter((path) => !path.startsWith('backups/') && !path.startsWith('locks/'))).toEqual(['office.json', YEAR_FILE])
    const office = JSON.parse(await storage.readText(folder, 'office.json'))
    expect(office).toMatchObject({ version: 2, years: [] })
    const year = await readYear(storage, folder, V1_YEAR)
    expect(year).toMatchObject({ version: 2, status: 'closed', history: [] })
    const before = createVersion1Year() as { vouchers: { id: string; date: string | null; lines: unknown }[] }
    expect(year.vouchers.map(({ id, date, lines }) => ({ id, date, lines }))).toEqual(before.vouchers.map(({ id, date, lines }) => ({ id, date, lines })))
    expect(JSON.parse(await storage.readText(folder, V1_OFFICE_BACKUP_PATH))).toMatchObject(createVersion1Office())
    expect(store.office.value?.years).toEqual([{ year: V1_YEAR, folder: '.' }])

    // 次の変更（確定の解除）で、補った一覧を書く
    expect(await store.reopenYear()).toEqual({ ok: true })
    await store.flushSaves()
    expect(JSON.parse(await storage.readText(folder, 'office.json')).years).toEqual([{ year: V1_YEAR, folder: '.' }])
  })

  it('開いたあとも、伝票の日付・行と、勘定科目の開始残高は、版1のときと同じ', async () => {
    const before = createVersion1Year() as { vouchers: { id: string; date: string | null; lines: unknown }[]; accounts: { id: string; opening: number }[] }
    const { storage, folder } = await openVersion1Ledger()

    const saved = await readYear(storage, folder, V1_YEAR)

    const contentOf = (vouchers: readonly { id: string; date: string | null; lines: unknown }[]) =>
      [...vouchers].map(({ id, date, lines }) => ({ id, date, lines })).sort((a, b) => (a.id < b.id ? -1 : 1))
    expect(contentOf(saved.vouchers)).toEqual(contentOf(before.vouchers))
    expect(saved.accounts.map(({ id, opening }) => ({ id, opening }))).toEqual(before.accounts.map(({ id, opening }) => ({ id, opening })))
  })

  it('直す前の内容が、backup を足した形で backups/ に残る', async () => {
    const { storage, folder } = await openVersion1Ledger()

    const { backup: yearBackup, ...yearContent } = JSON.parse(await storage.readText(folder, V1_YEAR_BACKUP_PATH))
    const { backup: officeBackup, ...officeContent } = JSON.parse(await storage.readText(folder, V1_OFFICE_BACKUP_PATH))

    expect(yearContent).toEqual(createVersion1Year())
    expect(yearBackup).toEqual({ kind: 'auto', reason: 'migrate', memo: null, keep: true, takenAt: at(OPENED_AT), voucherCount: V1_CONFIRMED_VOUCHER_COUNT })
    expect(officeContent).toEqual(createVersion1Office())
    expect(officeBackup).toEqual({ kind: 'auto', reason: 'migrate', memo: null, keep: true, takenAt: at(OPENED_AT), voucherCount: null })
  })

  it('同じ名前で中身の違うバックアップが既にあるときは、上書きせず、番号を付けた名前で残す', async () => {
    const prepared = await storageWithVersion1Ledger()
    const existingText = '{ "架空の内容": "前に取ったバックアップ" }\n'
    await prepared.storage.saveText(prepared.folder, V1_YEAR_BACKUP_PATH, existingText, 'd_bbbbbbbbbbbb')
    const { store } = await setupStore({ storage: prepared.storage, now: () => new Date(OPENED_AT) })

    const opened = await store.openLedger(prepared.folder)
    await store.flushSaves()

    expect(opened).toEqual({ ok: true })
    expect(await prepared.storage.readText(prepared.folder, V1_YEAR_BACKUP_PATH)).toBe(existingText)
    const numberedPath = V1_YEAR_BACKUP_PATH.replace(/\.json$/, '-2.json')
    const { backup, ...content } = JSON.parse(await prepared.storage.readText(prepared.folder, numberedPath))
    expect(content).toEqual(createVersion1Year())
    expect(backup).toMatchObject({ kind: 'auto', reason: 'migrate', keep: true })
  })

  it('バックアップは、版2のファイルを書くより前に書く', async () => {
    const prepared = await storageWithVersion1Ledger()
    const { storage, savedPaths } = recordingStorage(prepared.storage)
    const { store } = await setupStore({ storage })

    await store.openLedger(prepared.folder)
    await store.flushSaves()

    // 書くバックアップは、直す前の内容の2つだけ（古い版から直したファイルは、開いたときの自動の分を取らない）
    expect(savedPaths.filter((path) => path.startsWith('backups/')).sort()).toEqual([V1_YEAR_BACKUP_PATH, V1_OFFICE_BACKUP_PATH].sort())
    expect(savedPaths.indexOf(V1_YEAR_BACKUP_PATH)).toBeLessThan(savedPaths.indexOf(YEAR_FILE))
    expect(savedPaths.indexOf(V1_OFFICE_BACKUP_PATH)).toBeLessThan(savedPaths.indexOf('office.json'))
  })

  it('バックアップを書けないときは、版1のファイルを書き換えない', async () => {
    const prepared = await storageWithVersion1Ledger()
    const { storage } = recordingStorage(prepared.storage, (path) => path.startsWith('backups/'))
    const { store } = await setupStore({ storage })

    const opened = await store.openLedger(prepared.folder)
    await store.flushSaves()

    expect(opened.ok).toBe(false)
    expect(store.office.value).toBeNull()
    expect(store.year.value).toBeNull()
    expect(await storage.readText(prepared.folder, 'office.json')).toBe(prepared.officeText)
    expect(await storage.readText(prepared.folder, YEAR_FILE)).toBe(prepared.yearText)
  })

  // 事業所のバックアップは書けて、年度のバックアップで失敗したとき
  it('[SCN-RA-007] その年の帳簿のファイルのバックアップだけを書けないときも、開かず、版1のファイルを書き換えない', async () => {
    const prepared = await storageWithVersion1Ledger()
    const { storage, savedPaths } = recordingStorage(prepared.storage, (path) => path === V1_YEAR_BACKUP_PATH)
    const { store } = await setupStore({ storage })

    const opened = await store.openLedger(prepared.folder)
    await store.flushSaves()

    expect(opened.ok).toBe(false)
    if (opened.ok || 'cancelled' in opened) throw new Error('開けてしまった')
    expect(opened.path).toContain(V1_YEAR_BACKUP_PATH)
    expect(store.office.value).toBeNull()
    expect(store.year.value).toBeNull()
    expect(await storage.readText(prepared.folder, 'office.json')).toBe(prepared.officeText)
    expect(await storage.readText(prepared.folder, YEAR_FILE)).toBe(prepared.yearText)
    expect(savedPaths).toEqual([V1_OFFICE_BACKUP_PATH])
  })

  it('別の帳簿を開いているときに、その年の帳簿のファイルのバックアップだけを書けなければ、開いている帳簿はそのままで、版1のファイルを書き換えない', async () => {
    const prepared = await storageWithVersion1Ledger()
    const { storage, savedPaths } = recordingStorage(prepared.storage, (path) => path === V1_YEAR_BACKUP_PATH)
    const { store } = await setupStore({ storage })
    const created = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })
    if (!created.ok) throw new Error('帳簿を作れなかった')
    expect(await store.openLedger(created.folder)).toEqual({ ok: true })
    await store.flushSaves()
    const openedOffice = store.office.value
    const openedYear = store.year.value
    // ここまでの書き込み（開いている帳簿を作ったときのもの）は数えない
    savedPaths.length = 0

    const opened = await store.openLedger(prepared.folder)
    await store.flushSaves()

    expect(opened.ok).toBe(false)
    if (opened.ok || 'cancelled' in opened) throw new Error('開けてしまった')
    expect(opened.path).toContain(V1_YEAR_BACKUP_PATH)
    expect(store.office.value).toEqual(openedOffice)
    expect(store.year.value).toEqual(openedYear)
    expect(store.office.value?.name).toBe(OFFICE_NAME)
    expect(await storage.readText(prepared.folder, 'office.json')).toBe(prepared.officeText)
    expect(await storage.readText(prepared.folder, YEAR_FILE)).toBe(prepared.yearText)
    expect(savedPaths).toEqual([V1_OFFICE_BACKUP_PATH])
  })

  it('直した帳簿に入れる新しい伝票の番号は、版1で使っていたいちばん大きい番号（入力途中の伝票の番号）の次になる', async () => {
    const { storage, folder, store } = await openVersion1Ledger()
    // 直したあと、番号のある伝票は no 1 と 2 だけ。入力途中だった伝票の番号（4 と 7）は null になっている。
    expect(store.year.value?.vouchers.find((voucher) => voucher.id === V1_VOUCHER.draftWithoutDate)?.no).toBeNull()

    await addRow(store, expenseRow('直したあとの行'))

    const saved = await readYear(storage, folder, V1_YEAR)
    expect(voucherByText(saved, '直したあとの行').no).toBe(V1_MAX_VOUCHER_NO + 1)
    expect(saved.lastVoucherNo).toBe(V1_MAX_VOUCHER_NO + 1)
  })

  // 書いたバックアップ（backups/ の中）の、節目の理由（reason）。開いたときに取る、その日の自動の分は null
  async function backupReasons(storage: LedgerStorage, folder: string, paths: readonly string[]): Promise<(string | null)[]> {
    const reasons: (string | null)[] = []
    for (const path of paths) reasons.push(JSON.parse(await storage.readText(folder, path)).backup.reason)
    return reasons
  }

  it('直した帳簿を開き直しても、直す前の内容のバックアップ（migrate）をもう一度は書かない', async () => {
    const first = await openVersion1Ledger()
    const { storage, savedPaths } = recordingStorage(first.storage)
    const { store } = await setupStore({ storage })

    const opened = await store.openLedger(first.folder)
    await store.flushSaves()

    expect(opened).toEqual({ ok: true })
    // 書くのは、直したあとの2つのファイルの、その日の自動の分だけ
    const written = savedPaths.filter((path) => path.startsWith('backups/'))
    expect(written).toHaveLength(2)
    expect(await backupReasons(storage, first.folder, written)).toEqual([null, null])
    // 開いている間の印（locks/ の中。保存形式.md 7章）は、帳簿のファイルではないので数えない
    expect(savedPaths.filter((path) => !path.startsWith('backups/') && !path.startsWith('locks/'))).toEqual([])
  })

  it('版2で作った帳簿を開いても、直す前の内容のバックアップ（migrate）を書かない', async () => {
    const { storage, folder } = await setupOpenedLedger()

    // locks は、開いている間の印のフォルダ（保存形式.md 7章）
    expect((await storage.listDir(folder)).map((entry) => entry.name)).toEqual([`${TEST_YEAR}.json`, 'backups', 'locks', 'office.json'])
    const written: string[] = []
    for (const dir of await storage.listDir(folder, 'backups')) {
      for (const entry of await storage.listDir(folder, `backups/${dir.name}`)) written.push(`backups/${dir.name}/${entry.name}`)
    }
    expect(written).toHaveLength(2)
    expect(await backupReasons(storage, folder, written)).toEqual([null, null])
  })

  // 片方のファイルだけが版1の帳簿（移行のあと、事業所と年度は別々に保存するので、片方だけ書けた帳簿ができる）。
  // 版2の側は、版1のファイルを読んで（版2に直して）書き出したもの。
  describe('片方のファイルだけが版1の帳簿', () => {
    function version2OfficeText(): string {
      const office = parseOfficeFile(toFileText(createVersion1Office()))
      if (!office.ok) throw new Error('版1の事業所のファイルが読めない')
      return serializeOfficeFile(office.value)
    }

    function version2YearText(): string {
      const year = parseYearFile(toFileText(createVersion1Year()))
      if (!year.ok) throw new Error('版1のその年の帳簿のファイルが読めない')
      const text = serializeYearFile(year.value)
      if (!text.ok) throw new Error('その年の帳簿のファイルを書き出せない')
      return text.value
    }

    async function openMixedLedger(texts: { office: string; year: string }) {
      const inner = createTestStorage()
      const folder = await inner.createYearFolder(V1_FOLDER_NAME)
      if (folder === null) throw new Error('年度のフォルダを作れなかった')
      await inner.saveText(folder, 'office.json', texts.office, 'd_bbbbbbbbbbbb')
      await inner.saveText(folder, YEAR_FILE, texts.year, 'd_bbbbbbbbbbbb')
      const { storage, savedPaths } = recordingStorage(inner)
      const { store } = await setupStore({ storage, now: () => new Date(OPENED_AT) })
      const opened = await store.openLedger(folder)
      await store.flushSaves()
      return { storage, folder, savedPaths, opened }
    }

    // 書いたバックアップのうち、直す前の内容を残す節目（migrate）のもの。
    // 版2のままのファイルは、開いたときにその日の自動の分（reason が null）が取られる。それは数えない
    async function migrationBackupPaths(storage: LedgerStorage, folder: string, savedPaths: readonly string[]): Promise<string[]> {
      const paths: string[] = []
      for (const path of savedPaths.filter((saved) => saved.startsWith('backups/'))) {
        if (JSON.parse(await storage.readText(folder, path)).backup.reason === 'migrate') paths.push(path)
      }
      return paths
    }

    it('事業所が版2・年度が版1なら、その年の帳簿のファイルだけが版2になり、直す前の年度の内容だけがバックアップに残る', async () => {
      const { storage, folder, savedPaths, opened } = await openMixedLedger({ office: version2OfficeText(), year: toFileText(createVersion1Year()) })

      expect(opened).toEqual({ ok: true })
      expect(JSON.parse(await storage.readText(folder, YEAR_FILE)).version).toBe(2)
      const { backup, ...yearContent } = JSON.parse(await storage.readText(folder, V1_YEAR_BACKUP_PATH))
      expect(yearContent).toEqual(createVersion1Year())
      expect(backup).toMatchObject({ kind: 'auto', reason: 'migrate' })
      expect(await migrationBackupPaths(storage, folder, savedPaths)).toEqual([V1_YEAR_BACKUP_PATH])
    })

    it('事業所が版1・年度が版2なら、事業所のファイルだけが版2になり、直す前の事業所の内容だけがバックアップに残る', async () => {
      const { storage, folder, savedPaths, opened } = await openMixedLedger({ office: toFileText(createVersion1Office()), year: version2YearText() })

      expect(opened).toEqual({ ok: true })
      expect(JSON.parse(await storage.readText(folder, 'office.json')).version).toBe(2)
      const { backup, ...officeContent } = JSON.parse(await storage.readText(folder, V1_OFFICE_BACKUP_PATH))
      expect(officeContent).toEqual(createVersion1Office())
      expect(backup).toMatchObject({ kind: 'auto', reason: 'migrate' })
      expect(await migrationBackupPaths(storage, folder, savedPaths)).toEqual([V1_OFFICE_BACKUP_PATH])
    })
  })
})
