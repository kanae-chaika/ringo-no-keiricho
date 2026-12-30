import { describe, expect, it } from 'vitest'
import { MAX_AMOUNT } from '@core/io'
import { buildTrialBalance } from '@core/ledger'
import type { YearFile } from '@core/model'
import { summarizeYear } from '../../src/stores/yearFiles'
import {
  ALLOCATION_YEAR,
  ALLOCATION_YEAR_FILE,
  addSubAccount,
  allocationSummary,
  allocationVouchersOf,
  closeOpenYear,
  endingOf,
  payExpense,
  registerAllocation,
  reopenClosedYear,
  resaveExpense,
  setupAllocationBook,
} from './allocation'
import { readJson, stampOf } from './backups'
import { ACCOUNT, setupStore } from './support'
import { OFFICE_FILE, openOfficeOf, openWith, openYearOf, readOfficeIn, readYearIn, yearFileOf } from './yearsPage'

// Issue 旧#56 按分一括を、store の入口で確かめる（要件定義.md 5.5、保存形式.md 3.5・4.5・4.7、order の AC2・AC9 と「人の回答」1〜7・11・14）。
// 確定・解除・確定し直し、「この時点に戻す」・翌年の作成・修正版のあとで、按分の伝票が二重にならず消えないこと、
// 割合の登録の決まり、確定した年度で変えられないこと、自動の伝票をほかの入口で変えられないことを見る。帳簿は架空のもの。

type Store = Awaited<ReturnType<typeof setupAllocationBook>>['store']

function statementYearOf(store: Store): YearFile {
  const year = store.statementYear.value
  if (year === null) throw new Error('帳簿を開いていない')
  return year
}

// 「現在の時点を保存」でその年の帳簿のファイルを写し、写したバックアップの名前を返す
async function saveYearPoint(context: Awaited<ReturnType<typeof setupAllocationBook>>): Promise<string> {
  await context.store.flushSaves()
  expect(await context.store.saveCurrentPoint()).toEqual({ type: 'saved' })
  return `${stampOf((await readJson(context.storage, context.folder, ALLOCATION_YEAR_FILE)).savedAt as string)}-manual.json`
}

describe('確定・解除・確定し直し', () => {
  it('確定すると、割合1行につき1つ、次の番号の按分の伝票が帳簿に入り、そのときの割合がその年の帳簿のファイルに残る', async () => {
    const context = await setupAllocationBook()
    const { store, rent, ownerDraw } = context
    payExpense(store, rent, 840000, '架空の家賃')
    const row = registerAllocation(store, rent, null, 30)
    const lastVoucherNo = openYearOf(store).lastVoucherNo

    await closeOpenYear(store)

    const year = openYearOf(store)
    expect(year.status).toBe('closed')
    expect(allocationSummary(year)).toEqual([
      { id: expect.any(String), no: lastVoucherNo + 1, origin: { allocationId: row.id }, lineCount: 1, debit: [ownerDraw, null, 588000], credit: [rent, null, 588000] },
    ])
    expect(allocationVouchersOf(year)[0]).toMatchObject({ date: `${ALLOCATION_YEAR}-12-31`, closing: true, draft: false, businessPercent: null })
    expect(allocationVouchersOf(year)[0].lines[0].text).toBe('家事按分（私用 70%）')
    expect(year.allocations).toEqual([row])
    // 保存した帳簿は読み込みの検査を通り、同じ伝票を持つ
    const onDisk = await readYearIn(context.storage, context.folder, ALLOCATION_YEAR_FILE)
    expect(allocationSummary(onDisk)).toEqual(allocationSummary(year))
    expect(onDisk.allocations).toEqual([row])
  })

  it('確定を解除しても伝票は残り、経費を足して確定し直すと、同じ伝票の金額だけが訂正される（番号も伝票も増えない）', async () => {
    const { store, rent, ownerDraw } = await setupAllocationBook()
    payExpense(store, rent, 840000, '架空の家賃')
    const row = registerAllocation(store, rent, null, 30)
    await closeOpenYear(store)
    const [first] = allocationSummary(openYearOf(store))

    await reopenClosedYear(store)

    expect(openYearOf(store).status).toBe('open')
    expect(allocationSummary(openYearOf(store))).toEqual([first])

    payExpense(store, rent, 60000, '架空の更新料')
    const lastVoucherNo = openYearOf(store).lastVoucherNo
    const historyLength = openYearOf(store).history.length
    await closeOpenYear(store)

    const year = openYearOf(store)
    expect(allocationSummary(year)).toEqual([
      { id: first.id, no: first.no, origin: { allocationId: row.id }, lineCount: 1, debit: [ownerDraw, null, 630000], credit: [rent, null, 630000] },
    ])
    expect(year.lastVoucherNo).toBe(lastVoucherNo)
    // 履歴: 按分の伝票の訂正は「自動」、帳簿の確定は「入力」。1回の操作として同じ印でまとまる
    const written = year.history.slice(historyLength)
    expect(written.map((item) => [item.target, item.action, item.cause, item.id])).toEqual([
      ['voucher', 'edit', 'auto', first.id],
      ['year', 'close', 'input', null],
    ])
    expect(written[0].batch).not.toBeNull()
    expect(written[1].batch).toBe(written[0].batch)
  })

  it('何も変えずに解除と確定を繰り返しても、按分の伝票は1つのままで、中身も伝票の履歴も変わらない', async () => {
    const { store, rent } = await setupAllocationBook()
    payExpense(store, rent, 840000, '架空の家賃')
    registerAllocation(store, rent, null, 30)
    await closeOpenYear(store)
    const first = allocationVouchersOf(openYearOf(store))
    const lastVoucherNo = openYearOf(store).lastVoucherNo

    for (let count = 0; count < 3; count++) {
      await reopenClosedYear(store)
      await closeOpenYear(store)
    }

    const year = openYearOf(store)
    expect(allocationVouchersOf(year)).toEqual(first)
    expect(year.lastVoucherNo).toBe(lastVoucherNo)
    expect(year.history.filter((item) => item.target === 'voucher')).toEqual([])
  })

  it('解除している間に割合の行を消して確定し直すと、前の按分の伝票が消える', async () => {
    const { store, rent } = await setupAllocationBook()
    payExpense(store, rent, 840000, '架空の家賃')
    const row = registerAllocation(store, rent, null, 30)
    await closeOpenYear(store)
    const [first] = allocationSummary(openYearOf(store))
    await reopenClosedYear(store)

    expect(store.changeAllocations({ type: 'delete', id: row.id })).toEqual({ ok: true })
    // 消しただけでは、帳簿の伝票は変わらない
    expect(allocationSummary(openYearOf(store))).toEqual([first])
    await closeOpenYear(store)

    const year = openYearOf(store)
    expect(allocationVouchersOf(year)).toEqual([])
    expect(year.allocations).toEqual([])
    expect(year.history.filter((item) => item.target === 'voucher').map((item) => [item.action, item.cause, item.id])).toEqual([['delete', 'auto', first.id]])
  })

  it('解除している間に割合を100%にして確定し直すと、私用が0円になるので、前の按分の伝票が消える', async () => {
    const { store, rent } = await setupAllocationBook()
    payExpense(store, rent, 840000, '架空の家賃')
    const row = registerAllocation(store, rent, null, 30)
    await closeOpenYear(store)
    await reopenClosedYear(store)

    expect(store.changeAllocations({ type: 'update', id: row.id, accountId: rent, subAccountId: null, businessPercent: 100 })).toEqual({ ok: true })
    await closeOpenYear(store)

    expect(allocationVouchersOf(openYearOf(store))).toEqual([])
  })

  it('入力途中の行が残っている年は確定できず、按分の伝票も入らない', async () => {
    const { store, rent } = await setupAllocationBook()
    payExpense(store, rent, 840000, '架空の家賃')
    registerAllocation(store, rent, null, 30)
    payExpense(store, rent, 1000, '日付の無い行', { dateInput: '' })
    await store.flushSaves()

    expect(await store.closeYear()).toMatchObject({ ok: false, reason: 'drafts' })

    expect(openYearOf(store).status).toBe('open')
    expect(allocationVouchersOf(openYearOf(store))).toEqual([])
  })
  it('按分の私用が伝票の行の金額の上限を超える年は確定できず、その年の帳簿のファイルも変わらない（保存形式.md 2章）', async () => {
    const context = await setupAllocationBook()
    const { store, rent } = context
    payExpense(store, rent, MAX_AMOUNT, '架空の家賃')
    payExpense(store, rent, 1, '架空の家賃の残り')
    registerAllocation(store, rent, null, 0)
    await store.flushSaves()
    const before = await readJson(context.storage, context.folder, ALLOCATION_YEAR_FILE)

    expect(await store.closeYear()).toEqual({ ok: false, reason: 'allocationOverLimit' })
    await store.flushSaves()

    expect(openYearOf(store).status).toBe('open')
    expect(allocationVouchersOf(openYearOf(store))).toEqual([])
    expect(await readJson(context.storage, context.folder, ALLOCATION_YEAR_FILE)).toEqual(before)
  })
})

describe('「この時点に戻す」・翌年の作成・修正版のあと', () => {
  it('確定の前の時点に戻して按分の伝票が消えたあとに確定すると、伝票は1つだけ入り、消えた伝票の ID は使い回さない', async () => {
    const context = await setupAllocationBook()
    const { store, rent } = context
    payExpense(store, rent, 840000, '架空の家賃')
    const row = registerAllocation(store, rent, null, 30)
    const backup = await saveYearPoint(context)
    await closeOpenYear(store)
    const [first] = allocationSummary(openYearOf(store))
    await reopenClosedYear(store)

    expect(await store.restoreBackup('year', backup)).toEqual({ ok: true })
    await store.flushSaves()
    expect(allocationVouchersOf(openYearOf(store))).toEqual([])
    await closeOpenYear(store)

    const after = allocationSummary(openYearOf(store))
    expect(after).toHaveLength(1)
    expect(after[0]).toMatchObject({ origin: { allocationId: row.id }, credit: [rent, null, 588000] })
    expect(after[0].id).not.toBe(first.id)
    expect(after[0].no).not.toBe(first.no)
  })

  it('割合を登録する前の時点にその年の帳簿のファイルを戻しても、その年の帳簿のファイルの割合は office.json に合い、確定で伝票が1つ入る', async () => {
    const context = await setupAllocationBook()
    const { store, rent } = context
    payExpense(store, rent, 840000, '架空の家賃')
    const backup = await saveYearPoint(context)
    const row = registerAllocation(store, rent, null, 30)
    await store.flushSaves()

    expect(await store.restoreBackup('year', backup)).toEqual({ ok: true })
    await store.flushSaves()

    expect(openOfficeOf(store).allocations).toEqual([row])
    expect(openYearOf(store).allocations).toEqual([row])
    await closeOpenYear(store)
    expect(allocationSummary(openYearOf(store)).map((item) => [item.origin, item.credit])).toEqual([[{ allocationId: row.id }, [rent, null, 588000]]])
  })

  it('確定を解除している間（前の伝票が残っている）の時点に戻してから確定しても、伝票は同じ1つのまま', async () => {
    const context = await setupAllocationBook()
    const { store, rent } = context
    payExpense(store, rent, 840000, '架空の家賃')
    registerAllocation(store, rent, null, 30)
    await closeOpenYear(store)
    await reopenClosedYear(store)
    const [first] = allocationSummary(openYearOf(store))
    const backup = await saveYearPoint(context)
    payExpense(store, rent, 60000, '架空の更新料')
    await store.flushSaves()

    expect(await store.restoreBackup('year', backup)).toEqual({ ok: true })
    await store.flushSaves()
    await closeOpenYear(store)

    expect(allocationSummary(openYearOf(store))).toEqual([first])
  })

  // 通信費（電話）10,000円を事業用 85%で個別に按分した時点を保存し、按分をやめて通信費を勘定科目でまとめて一括に登録してから、その時点に戻す。
  // 一括（office.json の割合）と個別（戻した伝票）が重なった状態になる（order の回答14）
  async function overlappedBook() {
    const context = await setupAllocationBook()
    const { store, communication } = context
    const phone = addSubAccount(store, communication, '電話', 'DENWA')
    const web = addSubAccount(store, communication, 'WEB', 'WEB')
    const individual = payExpense(store, communication, 10000, '架空の電話代', { subAccountId: phone, businessPercentInput: '85' })
    const backup = await saveYearPoint(context)
    resaveExpense(store, individual.id, communication, 10000, '架空の電話代', { subAccountId: phone, businessPercentInput: null })
    const row = registerAllocation(store, communication, null, 50)
    await store.flushSaves()
    expect(await store.restoreBackup('year', backup)).toEqual({ ok: true })
    await store.flushSaves()
    return { ...context, phone, web, individual, row }
  }

  function linesOfVoucher(store: Store, voucherId: string) {
    const voucher = openYearOf(store).vouchers.find((item) => item.id === voucherId)
    if (voucher === undefined) throw new Error(`伝票 ${voucherId} が無い`)
    return {
      businessPercent: voucher.businessPercent,
      lines: voucher.lines.map((line) => [line.debit?.accountId ?? null, line.debit?.amount ?? null, line.credit?.amount ?? null]),
    }
  }

  it('戻して一括と個別が重なった伝票は、摘要だけを修正しても按分が外れず、確定し直しても事業用 8,500円・私用 1,500円のまま', async () => {
    const { store, communication, phone, individual, row, ownerDraw } = await overlappedBook()
    expect(openYearOf(store).allocations).toEqual([row])
    const allocated = { businessPercent: 85, lines: [[communication, 8500, 10000], [ownerDraw, 1500, null]] }
    expect(linesOfVoucher(store, individual.id)).toEqual(allocated)

    // 行を開くと、割合の欄に 85 が戻る。摘要だけを修正して離れる
    expect(resaveExpense(store, individual.id, communication, 10000, '架空の電話代（修正）', { subAccountId: phone, businessPercentInput: '85' })).not.toBeNull()

    expect(linesOfVoucher(store, individual.id)).toEqual(allocated)
    await closeOpenYear(store)
    expect(linesOfVoucher(store, individual.id)).toEqual(allocated)
    // 一括の1年の合計から、個別に按分した伝票の分を除くので、一括の伝票は作らない（通信費の残りの経費は無い）
    expect(allocationVouchersOf(openYearOf(store))).toEqual([])
  })

  it('重なった伝票でも、経費を一括に登録した別の補助科目に変えると、按分をやめて全額が経費の1行になる（新しく按分するのと同じに断る）', async () => {
    const { store, communication, web, individual } = await overlappedBook()

    resaveExpense(store, individual.id, communication, 10000, '架空の電話代', { subAccountId: web, businessPercentInput: '85' })

    expect(linesOfVoucher(store, individual.id)).toEqual({ businessPercent: null, lines: [[communication, 10000, 10000]] })
  })

  it('一括に登録した経費の新しい行は、割合を入れても按分しない', async () => {
    const { store, communication, phone } = await overlappedBook()

    const saved = payExpense(store, communication, 10000, '架空の電話代', { subAccountId: phone, businessPercentInput: '85' })

    expect(linesOfVoucher(store, saved.id)).toEqual({ businessPercent: null, lines: [[communication, 10000, 10000]] })
  })

  it('翌年を作成すると、翌年には割合だけが引き継がれ、按分の伝票は写らない。前の年の伝票は1つのまま', async () => {
    const context = await setupAllocationBook()
    const { store, rent } = context
    payExpense(store, rent, 840000, '架空の家賃')
    const row = registerAllocation(store, rent, null, 30)
    await closeOpenYear(store)
    const closed = allocationSummary(openYearOf(store))

    const created = await store.createNextYear()
    if (!created.ok) throw new Error(`翌年を作れなかった: ${JSON.stringify(created)}`)
    await store.flushSaves()

    const next = await readYearIn(context.storage, created.folder, yearFileOf(ALLOCATION_YEAR + 1))
    expect(next.vouchers).toEqual([])
    expect(next.allocations).toEqual([row])
    expect((await readOfficeIn(context.storage, created.folder)).allocations).toEqual([row])
    expect(allocationSummary(await readYearIn(context.storage, context.folder, ALLOCATION_YEAR_FILE))).toEqual(closed)
  })

  it('修正版には按分の伝票がそのまま写り、修正版で経費を足して確定しても、同じ伝票が訂正されるだけで増えない', async () => {
    const context = await setupAllocationBook()
    const { store, rent, ownerDraw } = context
    payExpense(store, rent, 840000, '架空の家賃')
    const row = registerAllocation(store, rent, null, 30)
    await closeOpenYear(store)
    const [first] = allocationSummary(openYearOf(store))

    const created = await store.createRevision()
    if (!created.ok) throw new Error(`修正版を作れなかった: ${JSON.stringify(created)}`)
    const opened = await store.openLedger(context.folder, created.fileName)
    if (!opened.ok) throw new Error(`修正版を開けなかった: ${JSON.stringify(opened)}`)

    expect(openYearOf(store).status).toBe('open')
    expect(allocationSummary(openYearOf(store))).toEqual([first])
    expect(store.allocationState.value).toBe('reopened')

    payExpense(store, rent, 60000, '架空の更新料')
    await closeOpenYear(store)

    expect(allocationSummary(openYearOf(store))).toEqual([
      { id: first.id, no: first.no, origin: { allocationId: row.id }, lineCount: 1, debit: [ownerDraw, null, 630000], credit: [rent, null, 630000] },
    ])
    // 元のその年の帳簿のファイルは変わらない
    expect(allocationSummary(await readYearIn(context.storage, context.folder, ALLOCATION_YEAR_FILE))).toEqual([first])
  })
})

describe('割合の登録の決まり', () => {
  it('登録すると、office.json とその年の帳簿のファイルの両方に入り、取り消し1回で両方から消える', async () => {
    const context = await setupAllocationBook()
    const { store, rent } = context

    expect(store.changeAllocations({ type: 'add', accountId: rent, subAccountId: null, businessPercent: 30 })).toEqual({ ok: true })
    await store.flushSaves()

    const expected = [{ id: expect.stringMatching(/^p_/), accountId: rent, subAccountId: null, businessPercent: 30 }]
    expect(openOfficeOf(store).allocations).toEqual(expected)
    expect(openYearOf(store).allocations).toEqual(openOfficeOf(store).allocations)
    expect((await readOfficeIn(context.storage, context.folder)).allocations).toEqual(expected)
    expect((await readYearIn(context.storage, context.folder, ALLOCATION_YEAR_FILE)).allocations).toEqual(expected)

    store.undo()

    expect(openOfficeOf(store).allocations).toEqual([])
    expect(openYearOf(store).allocations).toEqual([])
  })

  it.each([0, 100])('事業用の割合 %i%は登録できる', async (businessPercent) => {
    const { store, rent } = await setupAllocationBook()

    expect(store.changeAllocations({ type: 'add', accountId: rent, subAccountId: null, businessPercent })).toEqual({ ok: true })
  })

  it.each([-1, 101, 30.5])('0から100の整数でない割合（%d）は断り、登録は変わらない', async (businessPercent) => {
    const { store, rent } = await setupAllocationBook()

    expect(store.changeAllocations({ type: 'add', accountId: rent, subAccountId: null, businessPercent })).toMatchObject({ ok: false })

    expect(openOfficeOf(store).allocations).toEqual([])
    expect(openYearOf(store).allocations).toEqual([])
  })

  it.each([
    ['売上高', ACCOUNT.sales],
    ['現金', ACCOUNT.cash],
  ])('経費でない勘定科目（%s）は断る', async (_name, accountId) => {
    const { store } = await setupAllocationBook()

    expect(store.changeAllocations({ type: 'add', accountId, subAccountId: null, businessPercent: 30 })).toMatchObject({ ok: false })

    expect(openOfficeOf(store).allocations).toEqual([])
  })

  it('同じ勘定科目・補助科目の二重の登録と、勘定科目でまとめた行と補助科目の行の重なりは断り、別の補助科目は登録できる', async () => {
    const { store, rent, communication } = await setupAllocationBook()
    const phone = addSubAccount(store, communication, '電話', 'DENWA')
    const web = addSubAccount(store, communication, 'WEB', 'WEB')
    registerAllocation(store, rent, null, 30)
    registerAllocation(store, communication, phone, 50)
    const registered = openOfficeOf(store).allocations

    // 同じ勘定科目
    expect(store.changeAllocations({ type: 'add', accountId: rent, subAccountId: null, businessPercent: 40 })).toEqual({ ok: false, reason: 'duplicate' })
    // 同じ補助科目
    expect(store.changeAllocations({ type: 'add', accountId: communication, subAccountId: phone, businessPercent: 40 })).toEqual({ ok: false, reason: 'duplicate' })
    // 補助科目の行があるのに、勘定科目でまとめた行
    expect(store.changeAllocations({ type: 'add', accountId: communication, subAccountId: null, businessPercent: 40 })).toEqual({ ok: false, reason: 'duplicate' })
    expect(openOfficeOf(store).allocations).toEqual(registered)

    expect(store.changeAllocations({ type: 'add', accountId: communication, subAccountId: web, businessPercent: 40 })).toEqual({ ok: true })
  })

  it('勘定科目でまとめた行があるときは、その勘定科目の補助科目の行を断る', async () => {
    const { store, communication } = await setupAllocationBook()
    const phone = addSubAccount(store, communication, '電話', 'DENWA')
    registerAllocation(store, communication, null, 50)

    expect(store.changeAllocations({ type: 'add', accountId: communication, subAccountId: phone, businessPercent: 40 })).toEqual({ ok: false, reason: 'duplicate' })
  })

  it('自分の行を修正するときは、自分自身とは比べない（同じ勘定科目のまま割合を変えられる）', async () => {
    const { store, rent } = await setupAllocationBook()
    const row = registerAllocation(store, rent, null, 30)

    expect(store.changeAllocations({ type: 'update', id: row.id, accountId: rent, subAccountId: null, businessPercent: 45 })).toEqual({ ok: true })

    expect(openOfficeOf(store).allocations).toEqual([{ ...row, businessPercent: 45 }])
    expect(openYearOf(store).allocations).toEqual([{ ...row, businessPercent: 45 }])
  })

  it('登録した行を、間違いのある形やほかの行と重なる形に変えようとしても、前の値が残る', async () => {
    const { store, rent, supplies } = await setupAllocationBook()
    const rentRow = registerAllocation(store, rent, null, 30)
    const suppliesRow = registerAllocation(store, supplies, null, 80)

    expect(store.changeAllocations({ type: 'update', id: rentRow.id, accountId: rent, subAccountId: null, businessPercent: 101 })).toMatchObject({ ok: false })
    expect(store.changeAllocations({ type: 'update', id: rentRow.id, accountId: ACCOUNT.sales, subAccountId: null, businessPercent: 30 })).toMatchObject({ ok: false })
    expect(store.changeAllocations({ type: 'update', id: rentRow.id, accountId: supplies, subAccountId: null, businessPercent: 30 })).toEqual({ ok: false, reason: 'duplicate' })

    expect(openOfficeOf(store).allocations).toEqual([rentRow, suppliesRow])
    expect(openYearOf(store).allocations).toEqual([rentRow, suppliesRow])
  })

  it('行を消すと、office.json とその年の帳簿のファイルの両方から消える', async () => {
    const { store, rent, supplies } = await setupAllocationBook()
    const rentRow = registerAllocation(store, rent, null, 30)
    const suppliesRow = registerAllocation(store, supplies, null, 80)

    expect(store.changeAllocations({ type: 'delete', id: rentRow.id })).toEqual({ ok: true })

    expect(openOfficeOf(store).allocations).toEqual([suppliesRow])
    expect(openYearOf(store).allocations).toEqual([suppliesRow])
  })

  it('未確定の帳簿を開き直すと、その年の帳簿のファイルの割合が office.json に合う', async () => {
    const context = await setupAllocationBook()
    const { store, rent } = context
    const row = registerAllocation(store, rent, null, 30)
    await store.flushSaves()
    // ほかのパソコンで割合を変えた office.json だけが届いた
    const office = await readJson(context.storage, context.folder, OFFICE_FILE)
    const changed = [{ ...row, businessPercent: 60 }]
    await context.inner.saveText(context.folder, OFFICE_FILE, `${JSON.stringify({ ...office, allocations: changed }, null, 2)}\n`, 'd_aaaaaaaaaaaa')

    const { store: reopened } = await setupStore({ storage: context.storage })
    await openWith(reopened, context.folder)

    expect(openYearOf(reopened).allocations).toEqual(changed)
  })
})

describe('確定した年度', () => {
  it('割合の登録・変更・削除は closedYear で断られ、帳簿は変わらない', async () => {
    const { store, rent, supplies } = await setupAllocationBook()
    payExpense(store, rent, 840000, '架空の家賃')
    const row = registerAllocation(store, rent, null, 30)
    await closeOpenYear(store)
    const year = openYearOf(store)
    const office = openOfficeOf(store)

    expect(store.changeAllocations({ type: 'add', accountId: supplies, subAccountId: null, businessPercent: 50 })).toEqual({ ok: false, reason: 'closedYear' })
    expect(store.changeAllocations({ type: 'update', id: row.id, accountId: rent, subAccountId: null, businessPercent: 50 })).toEqual({ ok: false, reason: 'closedYear' })
    expect(store.changeAllocations({ type: 'delete', id: row.id })).toEqual({ ok: false, reason: 'closedYear' })

    expect(openYearOf(store)).toEqual(year)
    expect(openOfficeOf(store)).toEqual(office)
  })

  it('出納帳の個別の按分、取り消し・やり直しのどれからも、帳簿は変わらない', async () => {
    const { store, rent, supplies } = await setupAllocationBook()
    payExpense(store, rent, 840000, '架空の家賃')
    const plain = payExpense(store, supplies, 10000, '架空の文具')
    registerAllocation(store, rent, null, 30)
    await closeOpenYear(store)
    const year = openYearOf(store)
    const office = openOfficeOf(store)

    expect(payExpenseOrNull(store, supplies)).toBeNull()
    expect(resaveExpense(store, plain.id, supplies, 10000, '架空の文具', { businessPercentInput: '85' })).toBeNull()
    store.undo()
    store.redo()

    expect(openYearOf(store)).toEqual(year)
    expect(openOfficeOf(store)).toEqual(office)
  })
})

// 確定済みの年度で、按分した新しい行を保存しようとする
function payExpenseOrNull(store: Store, accountId: string) {
  return store.saveCashbookRow({
    voucherId: null,
    tab: { accountId: ACCOUNT.cash, subAccountId: null, accountName: '現金', subAccountName: null },
    input: { dateInput: '6/10', counterpartAccountId: accountId, subAccountId: null, text: '確定したあとの行', incomeInput: '', expenseInput: '5000', businessPercentInput: '85' },
  })
}

describe('自動で作った按分の伝票を、ほかの入口から変える', () => {
  // 確定して解除した（按分の伝票が帳簿に残っている、未確定の）年度
  async function setupReopened() {
    const context = await setupAllocationBook()
    const { store, rent } = context
    payExpense(store, rent, 840000, '架空の家賃')
    registerAllocation(store, rent, null, 30)
    await closeOpenYear(store)
    await reopenClosedYear(store)
    const [voucher] = allocationVouchersOf(openYearOf(store))
    return { ...context, voucher }
  }

  it('振替伝票の保存・削除、出納帳の行の保存・削除のどれでも、按分の伝票は変わらない', async () => {
    const { store, rent, voucher } = await setupReopened()
    const year = openYearOf(store)
    const duplicated = store.duplicateTransferVoucher(voucher.id)
    if (duplicated === null) throw new Error('按分の伝票を複製できなかった')

    expect(store.saveTransferVoucher({ voucherId: voucher.id, input: { ...duplicated, isClosing: false, dateInput: '6/1' } })).toBeNull()
    store.deleteTransferVoucher(voucher.id)
    expect(resaveExpense(store, voucher.id, rent, 1, '書き換え')).toBeNull()
    store.deleteVoucher(voucher.id)

    expect(openYearOf(store)).toEqual(year)
  })

  it('按分の伝票は複製でき、複製を保存すると、元の伝票は変わらずに、別の振替伝票が1つ増える', async () => {
    const { store, voucher } = await setupReopened()
    const duplicated = store.duplicateTransferVoucher(voucher.id)
    if (duplicated === null) throw new Error('按分の伝票を複製できなかった')

    const saved = store.saveTransferVoucher({ voucherId: null, input: duplicated })

    expect(saved).toMatchObject({ kind: 'transfer', origin: null })
    expect(saved?.id).not.toBe(voucher.id)
    expect(allocationVouchersOf(openYearOf(store))).toEqual([voucher])
  })
})

describe('帳票に使う金額と、按分の状態', () => {
  it('登録・確定・解除・登録の削除をまたいで、同じ帳簿の状態と、帳票に使う金額が、その時点のものに変わる', async () => {
    const { store, rent, ownerDraw } = await setupAllocationBook()
    payExpense(store, rent, 10000, '架空の家賃')
    // 用意した帳簿には、事業主貸 1,000 円の支出が1件ある
    expect(store.allocationState.value).toBe('none')
    expect(endingOf(statementYearOf(store), rent)).toBe(10000)

    const row = registerAllocation(store, rent, null, 30)
    expect(store.allocationState.value).toBe('beforeClose')
    expect(endingOf(statementYearOf(store), rent)).toBe(3000)
    expect(endingOf(statementYearOf(store), ownerDraw)).toBe(8000)
    // 帳簿（仕訳日記帳・元帳が使う年度）には、まだ入っていない
    expect(endingOf(openYearOf(store), rent)).toBe(10000)
    expect(allocationVouchersOf(openYearOf(store))).toEqual([])

    payExpense(store, rent, 10000, '架空の更新料')
    expect(endingOf(statementYearOf(store), rent)).toBe(6000)

    await closeOpenYear(store)
    expect(store.allocationState.value).toBe('closed')
    expect(endingOf(statementYearOf(store), rent)).toBe(6000)
    expect(endingOf(openYearOf(store), rent)).toBe(6000)

    await reopenClosedYear(store)
    payExpense(store, rent, 10000, '架空の修繕費')
    expect(store.allocationState.value).toBe('reopened')
    // 30,000 × 30% = 9,000。帳簿に残っている前の伝票（14,000）は使わない
    expect(endingOf(statementYearOf(store), rent)).toBe(9000)
    expect(endingOf(statementYearOf(store), ownerDraw)).toBe(22000)
    // 帳簿のままの年度には、前に確定したときの金額が残っている
    expect(endingOf(openYearOf(store), rent)).toBe(16000)

    expect(store.changeAllocations({ type: 'delete', id: row.id })).toEqual({ ok: true })
    // 登録をすべて消しても、前の按分の伝票が残っている間は、解除している間の扱いのまま
    expect(store.allocationState.value).toBe('reopened')
    expect(endingOf(statementYearOf(store), rent)).toBe(30000)
  })
})

describe('確定している間に、修正版で割合を変えたとき', () => {
  it('元の帳簿の確定を解除すると、割合を office.json に合わせ、確定し直しても、行を足しても、新しい割合を使う', async () => {
    const { store, folder, rent, communication } = await setupAllocationBook()
    payExpense(store, rent, 600000, '架空の家賃')
    payExpense(store, communication, 1000, '架空の通信費')
    const { id } = registerAllocation(store, rent, null, 50)
    await closeOpenYear(store)
    const original = store.openedYearFile.value
    const revision = await store.createRevision()
    if (!revision.ok || original === null) throw new Error('修正版を作れなかった')
    await store.openLedger(folder, revision.fileName)
    expect(store.changeAllocations({ type: 'update', id, accountId: rent, subAccountId: null, businessPercent: 30 })).toEqual({ ok: true })
    await store.flushSaves()
    await store.openLedger(folder, original)

    await reopenClosedYear(store)

    expect(openYearOf(store).allocations.map((item) => item.businessPercent)).toEqual([30])
    registerAllocation(store, communication, null, 80)
    expect(openOfficeOf(store).allocations.map((item) => item.businessPercent)).toEqual([30, 80])
    await closeOpenYear(store)
    expect(allocationVouchersOf(openYearOf(store)).map((voucher) => voucher.lines[0].debit?.amount)).toEqual([420000, 200])
  })
})

describe('今の時点の金額を使う所', () => {
  it('年度の表の所得は、確定する前も、確定を解除している間も、合計残高試算表と同じ', async () => {
    const { store, rent } = await setupAllocationBook()
    payExpense(store, rent, 600000, '架空の家賃')
    const { id } = registerAllocation(store, rent, null, 50)
    const incomeOf = (year: YearFile): number => buildTrialBalance(year, { period: { type: 'all' }, isInactiveHidden: false }).preTaxIncome.ending
    const before = summarizeYear(openYearOf(store)).income
    expect(before).toBe(incomeOf(statementYearOf(store)))
    expect(before).toBe(incomeOf(openYearOf(store)) + 300000)

    await closeOpenYear(store)
    expect(summarizeYear(openYearOf(store)).income).toBe(before)

    await reopenClosedYear(store)
    expect(store.changeAllocations({ type: 'update', id, accountId: rent, subAccountId: null, businessPercent: 40 })).toEqual({ ok: true })
    expect(summarizeYear(openYearOf(store)).income).toBe(before + 60000)
  })

  it('「表示」を外した事業主貸も、按分で使う間は、帳票に使う年度で「表示」になる', async () => {
    const { store, rent, ownerDraw } = await setupAllocationBook()
    for (const voucher of openYearOf(store).vouchers) {
      if (voucher.lines.some((line) => line.debit?.accountId === ownerDraw || line.credit?.accountId === ownerDraw)) store.deleteVoucher(voucher.id)
    }
    expect(store.changeAccounts({ type: 'setVisible', id: ownerDraw, isVisible: false })).toEqual({ ok: true })
    payExpense(store, rent, 600000, '架空の家賃')
    registerAllocation(store, rent, null, 50)

    expect(statementYearOf(store).accounts.find((account) => account.id === ownerDraw)?.visible).toBe(true)
    // 帳簿の「表示」は変えない
    expect(openYearOf(store).accounts.find((account) => account.id === ownerDraw)?.visible).toBe(false)
  })
})
