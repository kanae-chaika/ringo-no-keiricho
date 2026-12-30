import { describe, expect, it } from 'vitest'
import type { Voucher } from '@core/model'
import { ALLOCATION_YEAR, ALLOCATION_YEAR_FILE, addSubAccount, allocationSummary, closeOpenYear, payExpense, registerAllocation, resaveExpense, setupAllocationBook } from './allocation'
import { ACCOUNT, setupStore } from './support'
import { openOfficeOf, openWith, openYearOf, readYearIn } from './yearsPage'

// Issue 旧#56 出納帳の個別の按分を、store の入口（saveCashbookRow）で確かめる
// （要件定義.md 5.1「個別の按分」・5.5「一括と個別の使い分け」、保存形式.md 4.3、order の AC3 と「人の回答」12〜14）。
// 税の決まり（事業用を四捨五入する。私用は事業主貸に入れる）は要件定義のとおり。家事按分の1円未満の端数を定めた国税庁の資料は見つかっていない（order の回答15）。
//   https://www.nta.go.jp/taxes/shiraberu/shinkoku/kojin_jigyo/kichou03.pdf
//   https://www.nta.go.jp/law/joho-zeikaishaku/shotoku/shinkoku/0018005-115/0018005-115.pdf
// 帳簿は架空のもの。金額は手で計算した。

// 通信費に補助科目「電話」「WEB」を足した帳簿
async function setupWithSubAccounts() {
  const context = await setupAllocationBook()
  const phone = addSubAccount(context.store, context.communication, '電話', 'DENWA')
  const web = addSubAccount(context.store, context.communication, 'WEB', 'WEB')
  return { ...context, phone, web }
}

// 伝票の行の、借方・貸方の勘定科目・補助科目・金額
function linesOf(voucher: Voucher) {
  return voucher.lines.map((line) => ({
    debit: line.debit === null ? null : [line.debit.accountId, line.debit.subAccountId, line.debit.amount],
    credit: line.credit === null ? null : [line.credit.accountId, line.credit.subAccountId, line.credit.amount],
    text: line.text,
  }))
}

function sumOf(voucher: Voucher, side: 'debit' | 'credit'): number {
  return voucher.lines.reduce((sum, line) => sum + (line[side]?.amount ?? 0), 0)
}

describe('個別に按分した伝票の形', () => {
  it('現金で払った通信費（電話）10,000円を事業用 85%で按分すると、1行目が「通信費 8,500 / 現金 10,000」、2行目が「事業主貸 1,500 / なし」の伝票になる', async () => {
    const context = await setupWithSubAccounts()
    const { store, communication, phone, ownerDraw } = context

    const saved = payExpense(store, communication, 10000, '1月分', { subAccountId: phone, businessPercentInput: '85', dateInput: '1/20' })
    await store.flushSaves()

    expect(saved).toMatchObject({ kind: 'cashbook', draft: false, date: `${ALLOCATION_YEAR}-01-20`, businessPercent: 85, origin: null })
    expect(linesOf(saved)).toEqual([
      { debit: [communication, phone, 8500], credit: [ACCOUNT.cash, null, 10000], text: '1月分' },
      { debit: [ownerDraw, null, 1500], credit: null, text: '1月分' },
    ])
    expect(saved.lines[0].debit).toMatchObject({ accountName: '通信費', subAccountName: '電話' })
    expect(saved.lines[1].debit).toMatchObject({ accountName: '事業主貸', subAccountName: null })
    // 保存した帳簿は読み込みの検査を通り、開き直しても同じ伝票がある
    const onDisk = await readYearIn(context.storage, context.folder, ALLOCATION_YEAR_FILE)
    expect(onDisk.vouchers.find((voucher) => voucher.id === saved.id)).toEqual(saved)
    const { store: reopened } = await setupStore({ storage: context.storage })
    await openWith(reopened, context.folder)
    expect(openYearOf(reopened).vouchers.find((voucher) => voucher.id === saved.id)).toEqual(saved)
  })

  it.each([
    // 1,005 × 30% = 301.5 → 302
    [1005, '30', 302, 703],
    // 999 × 33% = 329.67 → 330
    [999, '33', 330, 669],
    // 1,004 × 30% = 301.2 → 301
    [1004, '30', 301, 703],
    // 3 × 50% = 1.5 → 2
    [3, '50', 2, 1],
  ])('%i 円を事業用 %s%で按分すると、事業用は四捨五入した %i 円、私用は残りの %i 円で、合計が払った金額と一致する', async (total, businessPercentInput, business, privateAmount) => {
    const { store, supplies, ownerDraw } = await setupAllocationBook()

    const saved = payExpense(store, supplies, total, '架空の文具', { businessPercentInput })

    expect(linesOf(saved)).toEqual([
      { debit: [supplies, null, business], credit: [ACCOUNT.cash, null, total], text: '架空の文具' },
      { debit: [ownerDraw, null, privateAmount], credit: null, text: '架空の文具' },
    ])
    expect(sumOf(saved, 'debit')).toBe(total)
    expect(sumOf(saved, 'credit')).toBe(total)
  })

  it('私用が0円になるとき（10円を事業用 99%）は、私用の側を入れず、行が1つで割合だけが残る', async () => {
    const context = await setupAllocationBook()
    const { store, supplies } = context

    const saved = payExpense(store, supplies, 10, '架空の切手', { businessPercentInput: '99' })
    await store.flushSaves()

    expect(saved).toMatchObject({ draft: false, businessPercent: 99 })
    expect(linesOf(saved)).toEqual([{ debit: [supplies, null, 10], credit: [ACCOUNT.cash, null, 10], text: '架空の切手' }])
    expect((await readYearIn(context.storage, context.folder, ALLOCATION_YEAR_FILE)).vouchers.find((voucher) => voucher.id === saved.id)).toEqual(saved)
  })

  it('事業用が0円になるとき（1円を事業用 30%）は断り、確定した伝票にしない（事業主貸だけの仕訳は帳簿に入らない）', async () => {
    const { store, supplies, ownerDraw } = await setupAllocationBook()
    const confirmedBefore = openYearOf(store).vouchers.filter((voucher) => !voucher.draft)

    const saved = payExpense(store, supplies, 1, '架空の端数', { businessPercentInput: '30' })

    expect(saved.draft).toBe(true)
    expect(saved.lines.flatMap((line) => [line.debit?.accountId, line.credit?.accountId])).not.toContain(ownerDraw)
    expect(openYearOf(store).vouchers.filter((voucher) => !voucher.draft)).toEqual(confirmedBefore)
  })

  it('事業用が0円になるので断った行は、入力途中の伝票に割合が残り、摘要だけを修正しても按分なしの確定した伝票にならない', async () => {
    const { store, supplies } = await setupAllocationBook()
    const saved = payExpense(store, supplies, 1, '架空の端数', { businessPercentInput: '30' })

    expect(saved).toMatchObject({ draft: true, businessPercent: 30 })
    const resaved = resaveExpense(store, saved.id, supplies, 1, '架空の端数（修正）', { businessPercentInput: '30' })

    expect(resaved).toMatchObject({ draft: true, businessPercent: 30 })
    // 割合の入った入力途中の伝票も、個別に按分した伝票として、一括の登録を断る（金額の読めない入力途中の伝票と同じ）
    expect(store.changeAllocations({ type: 'add', accountId: supplies, subAccountId: null, businessPercent: 50 })).toEqual({ ok: false, reason: 'individuallyAllocated' })
  })

  it.each(['0', '100', 'abc'])('1から99の数字でない割合「%s」の行は、確定した伝票にしない', async (businessPercentInput) => {
    const { store, supplies } = await setupAllocationBook()

    expect(payExpense(store, supplies, 10000, '架空の文具', { businessPercentInput }).draft).toBe(true)
  })

  it('割合を空のまま離れた行と、割合の欄を開かなかった行は、按分しない伝票（行が1つ、支出の全額が経費）になる', async () => {
    const { store, supplies } = await setupAllocationBook()

    const left = payExpense(store, supplies, 10000, '空のまま離れた', { businessPercentInput: '' })
    const closed = payExpense(store, supplies, 10000, '開かなかった', { businessPercentInput: null })

    for (const voucher of [left, closed]) {
      expect(voucher).toMatchObject({ draft: false, businessPercent: null })
      expect(linesOf(voucher)).toEqual([{ debit: [supplies, null, 10000], credit: [ACCOUNT.cash, null, 10000], text: voucher.lines[0].text }])
    }
  })
})

describe('按分した行をあとから修正する', () => {
  it('割合を変えると、同じ伝票の2行が訂正され、訂正の履歴が1件残る', async () => {
    const { store, supplies, ownerDraw } = await setupAllocationBook()
    const saved = payExpense(store, supplies, 10000, '架空の文具', { businessPercentInput: '85' })
    const historyLength = openYearOf(store).history.length

    const edited = resaveExpense(store, saved.id, supplies, 10000, '架空の文具', { businessPercentInput: '50' })

    expect(edited).toMatchObject({ id: saved.id, no: saved.no, enteredAt: saved.enteredAt, businessPercent: 50, draft: false })
    expect(linesOf(edited as Voucher)).toEqual([
      { debit: [supplies, null, 5000], credit: [ACCOUNT.cash, null, 10000], text: '架空の文具' },
      { debit: [ownerDraw, null, 5000], credit: null, text: '架空の文具' },
    ])
    const written = openYearOf(store).history.slice(historyLength)
    expect(written.map((item) => [item.target, item.action, item.cause, item.id])).toEqual([['voucher', 'edit', 'input', saved.id]])
    expect(written[0]).toMatchObject({ before: { businessPercent: 85 }, after: { businessPercent: 50 } })
  })

  it('金額を変えると、同じ割合で事業用と私用が計算し直される', async () => {
    const { store, supplies, ownerDraw } = await setupAllocationBook()
    const saved = payExpense(store, supplies, 10000, '架空の文具', { businessPercentInput: '85' })

    const edited = resaveExpense(store, saved.id, supplies, 2001, '架空の文具', { businessPercentInput: '85' })

    // 2,001 × 85% = 1,700.85 → 1,701
    expect(linesOf(edited as Voucher)).toEqual([
      { debit: [supplies, null, 1701], credit: [ACCOUNT.cash, null, 2001], text: '架空の文具' },
      { debit: [ownerDraw, null, 300], credit: null, text: '架空の文具' },
    ])
  })

  it('按分をやめると、行が1つで支出の全額が経費の伝票に戻る', async () => {
    const { store, supplies } = await setupAllocationBook()
    const saved = payExpense(store, supplies, 10000, '架空の文具', { businessPercentInput: '85' })

    const edited = resaveExpense(store, saved.id, supplies, 10000, '架空の文具', { businessPercentInput: null })

    expect(edited).toMatchObject({ id: saved.id, businessPercent: null, draft: false })
    expect(linesOf(edited as Voucher)).toEqual([{ debit: [supplies, null, 10000], credit: [ACCOUNT.cash, null, 10000], text: '架空の文具' }])
  })

  it('何も変えずに保存し直しても、伝票も履歴も変わらない', async () => {
    const { store, supplies } = await setupAllocationBook()
    const saved = payExpense(store, supplies, 10000, '架空の文具', { businessPercentInput: '85' })
    const year = openYearOf(store)

    expect(resaveExpense(store, saved.id, supplies, 10000, '架空の文具', { businessPercentInput: '85' })).toEqual(saved)

    expect(openYearOf(store)).toEqual(year)
  })

  it('取り消すと按分する前の帳簿に戻り、やり直すと按分した伝票に戻る', async () => {
    const { store, supplies } = await setupAllocationBook()
    const plain = payExpense(store, supplies, 10000, '架空の文具')
    const allocated = resaveExpense(store, plain.id, supplies, 10000, '架空の文具', { businessPercentInput: '85' }) as Voucher

    store.undo()
    expect(linesOf(openYearOf(store).vouchers.find((voucher) => voucher.id === plain.id) as Voucher)).toEqual(linesOf(plain))

    store.redo()
    const redone = openYearOf(store).vouchers.find((voucher) => voucher.id === plain.id) as Voucher
    expect(redone.businessPercent).toBe(85)
    expect(linesOf(redone)).toEqual(linesOf(allocated))
  })
})

describe('一括と個別は、勘定科目・補助科目ごとに片方だけ', () => {
  it('勘定科目でまとめて一括に登録すると、その勘定科目は、どの補助科目でも個別に按分されない（支出の全額が経費になる）', async () => {
    const { store, communication, phone, web } = await setupWithSubAccounts()
    registerAllocation(store, communication, null, 50)

    for (const subAccountId of [phone, web]) {
      const saved = payExpense(store, communication, 10000, '架空の通信費', { subAccountId, businessPercentInput: '85' })

      expect(saved).toMatchObject({ draft: false, businessPercent: null })
      expect(linesOf(saved)).toEqual([{ debit: [communication, subAccountId, 10000], credit: [ACCOUNT.cash, null, 10000], text: '架空の通信費' }])
    }
  })

  it('補助科目を1つ一括に登録すると、その補助科目は個別に按分されず、ほかの補助科目は個別に按分できる', async () => {
    const { store, communication, phone, web, ownerDraw } = await setupWithSubAccounts()
    registerAllocation(store, communication, phone, 50)

    const registered = payExpense(store, communication, 10000, '架空の電話代', { subAccountId: phone, businessPercentInput: '85' })
    const other = payExpense(store, communication, 10000, '架空の回線代', { subAccountId: web, businessPercentInput: '85' })

    expect(registered.businessPercent).toBeNull()
    expect(linesOf(registered)).toEqual([{ debit: [communication, phone, 10000], credit: [ACCOUNT.cash, null, 10000], text: '架空の電話代' }])
    expect(other.businessPercent).toBe(85)
    expect(linesOf(other)).toEqual([
      { debit: [communication, web, 8500], credit: [ACCOUNT.cash, null, 10000], text: '架空の回線代' },
      { debit: [ownerDraw, null, 1500], credit: null, text: '架空の回線代' },
    ])
  })

  it('補助科目を1つ個別に按分すると、その補助科目と、勘定科目でまとめた行は一括に登録できず、ほかの補助科目は登録できる', async () => {
    const { store, communication, phone, web } = await setupWithSubAccounts()
    payExpense(store, communication, 10000, '架空の電話代', { subAccountId: phone, businessPercentInput: '85' })

    expect(store.changeAllocations({ type: 'add', accountId: communication, subAccountId: phone, businessPercent: 50 })).toEqual({ ok: false, reason: 'individuallyAllocated' })
    expect(store.changeAllocations({ type: 'add', accountId: communication, subAccountId: null, businessPercent: 50 })).toEqual({ ok: false, reason: 'individuallyAllocated' })
    expect(openOfficeOf(store).allocations).toEqual([])

    expect(store.changeAllocations({ type: 'add', accountId: communication, subAccountId: web, businessPercent: 50 })).toEqual({ ok: true })
  })

  it('補助科目のない勘定科目を個別に按分すると、その勘定科目は一括に登録できず、ほかの勘定科目は登録できる', async () => {
    const { store, supplies, rent } = await setupAllocationBook()
    payExpense(store, supplies, 10000, '架空の文具', { businessPercentInput: '85' })

    expect(store.changeAllocations({ type: 'add', accountId: supplies, subAccountId: null, businessPercent: 50 })).toEqual({ ok: false, reason: 'individuallyAllocated' })
    expect(openOfficeOf(store).allocations).toEqual([])

    expect(store.changeAllocations({ type: 'add', accountId: rent, subAccountId: null, businessPercent: 50 })).toEqual({ ok: true })
  })

  it('登録してある行を、個別に按分済みの勘定科目へ変えることもできず、前の値が残る', async () => {
    const { store, supplies, rent } = await setupAllocationBook()
    payExpense(store, supplies, 10000, '架空の文具', { businessPercentInput: '85' })
    const row = registerAllocation(store, rent, null, 30)

    expect(store.changeAllocations({ type: 'update', id: row.id, accountId: supplies, subAccountId: null, businessPercent: 30 })).toEqual({ ok: false, reason: 'individuallyAllocated' })

    expect(openOfficeOf(store).allocations).toEqual([row])
  })

  it('個別の按分をやめた（割合の入った伝票が無くなった）勘定科目は、一括に登録できる', async () => {
    const { store, supplies } = await setupAllocationBook()
    const saved = payExpense(store, supplies, 10000, '架空の文具', { businessPercentInput: '85' })
    resaveExpense(store, saved.id, supplies, 10000, '架空の文具', { businessPercentInput: null })

    expect(store.changeAllocations({ type: 'add', accountId: supplies, subAccountId: null, businessPercent: 50 })).toEqual({ ok: true })
  })

  it('個別に按分した経費と、一括に登録した別の経費がある年を確定すると、一括の伝票は登録した経費の分だけで、個別の伝票は変わらない', async () => {
    const { store, supplies, rent, ownerDraw } = await setupAllocationBook()
    const individual = payExpense(store, supplies, 10000, '架空の文具', { businessPercentInput: '85' })
    payExpense(store, rent, 20000, '架空の家賃')
    const row = registerAllocation(store, rent, null, 30)

    await closeOpenYear(store)

    const year = openYearOf(store)
    expect(allocationSummary(year).map((item) => [item.origin, item.debit, item.credit])).toEqual([[{ allocationId: row.id }, [ownerDraw, null, 14000], [rent, null, 14000]]])
    expect(year.vouchers.find((voucher) => voucher.id === individual.id)).toEqual(individual)
  })
})
