import { describe, expect, it } from 'vitest'
import { allocationState, allocationTotalsOf, calculateAllocations, closeYear, reopenYear, shownAllocations, withCurrentAllocations } from '@core/closing'
import { MAX_AMOUNT, parseYearFile, serializeYearFile } from '@core/io'
import { buildTrialBalance, commitYearChange } from '@core/ledger'
import type { Allocation, Voucher, VoucherEntry, YearFile } from '@core/model'
import { ACCOUNT, SUB_ACCOUNT, createSampleYear } from './fixtures/sampleBook'

// Issue 旧#56 按分一括の計算と、確定したときに入る按分の伝票（要件定義.md 5.5、保存形式.md 3.5・4.5・4.7、order の「人の回答」7・14）。
// 税の決まり（事業用を四捨五入する。私用は事業主貸に振り替える）は要件定義のとおり。家事按分の1円未満の端数を定めた国税庁の資料は見つかっていない（order の回答15）。
//   https://www.nta.go.jp/taxes/shiraberu/shinkoku/kojin_jigyo/kichou03.pdf
//   https://www.nta.go.jp/law/joho-zeikaishaku/shotoku/shinkoku/0018005-115/0018005-115.pdf
// 帳簿は架空のもの。金額は手で計算した。

const AT = '2025-03-10T15:00:00+09:00'
const LATER = '2025-03-20T15:00:00+09:00'
const CREATED_AT = '2024-06-01T10:00:00+09:00'
const DEVICE_ID = 'd_7k2m9x4c1v6n'

const RENT_ROW: Allocation = { id: 'p_aaaaaaaaaaa1', accountId: ACCOUNT.rent, subAccountId: null, businessPercent: 30 }
const PHONE_ROW: Allocation = { id: 'p_aaaaaaaaaaa2', accountId: ACCOUNT.communication, subAccountId: SUB_ACCOUNT.phone, businessPercent: 50 }

function entry(accountId: string, subAccountId: string | null, amount: number): VoucherEntry {
  // 名前は読み込みに使わないので、ID をそのまま入れる。
  return { accountId, accountName: accountId, subAccountId, subAccountName: subAccountId, amount }
}

// 現金で払った経費の伝票（按分していない）
function expense(no: number, accountId: string, subAccountId: string | null, amount: number): Voucher {
  return {
    id: `v_expense0000${no}`,
    no,
    date: '2024-06-01',
    closing: false,
    kind: 'transfer',
    draft: false,
    origin: null,
    lines: [{ debit: entry(accountId, subAccountId, amount), credit: entry(ACCOUNT.cash, null, amount), text: '架空の経費' }],
    createdAt: CREATED_AT,
    enteredAt: CREATED_AT,
    businessPercent: null,
    updatedAt: CREATED_AT,
  }
}

// 個別に按分した出納帳の伝票（保存形式.md 4.3 の2行の形）。払った額 total のうち、business が経費、残りが事業主貸
function individual(no: number, accountId: string, subAccountId: string | null, total: number, business: number, businessPercent: number): Voucher {
  return {
    id: `v_individual0${no}`,
    no,
    date: '2024-07-01',
    closing: false,
    kind: 'cashbook',
    draft: false,
    origin: null,
    lines: [
      { debit: entry(accountId, subAccountId, business), credit: entry(ACCOUNT.cash, null, total), text: '架空の個別の按分' },
      { debit: entry(ACCOUNT.ownerDraw, null, total - business), credit: null, text: '架空の個別の按分' },
    ],
    createdAt: CREATED_AT,
    enteredAt: CREATED_AT,
    businessPercent,
    updatedAt: CREATED_AT,
  }
}

// 前に確定したときに入った按分の伝票
function allocationVoucher(id: string, no: number, allocation: Allocation, amount: number): Voucher {
  return {
    id,
    no,
    date: '2024-12-31',
    closing: true,
    kind: 'allocation',
    draft: false,
    origin: { allocationId: allocation.id },
    lines: [
      {
        debit: entry(ACCOUNT.ownerDraw, null, amount),
        credit: entry(allocation.accountId, allocation.subAccountId, amount),
        text: `家事按分（私用 ${100 - allocation.businessPercent}%）`,
      },
    ],
    createdAt: AT,
    enteredAt: AT,
    businessPercent: null,
    updatedAt: AT,
  }
}

// 見本の帳簿の勘定科目（通信費に補助科目「電話」がある）に、渡した伝票だけを入れた未確定の年度。割合の登録は無い。
function yearWith(vouchers: Voucher[], lastVoucherNo = Math.max(0, ...vouchers.map((voucher) => voucher.no ?? 0))): YearFile {
  return { ...createSampleYear(), vouchers, cardUses: [], allocations: [], assets: [], lastVoucherNo, history: [] }
}

function idSequence(...ids: string[]): () => string {
  const rest = [...ids]
  return () => {
    const id = rest.shift()
    if (id === undefined) throw new Error('伝票の ID を作りすぎた')
    return id
  }
}

// 按分一括の割合を、渡した行にした年度（未確定の年度の割合は、割合を変えるとき・帳簿を開くときに office.json と同じにしてある）
function withRows(year: YearFile, allocations: Allocation[]): YearFile {
  return { ...year, allocations }
}

// 年度の割合を渡した行にして確定し、開いている帳簿を置き換える所（commitYearChange）まで通す
function close(year: YearFile, allocations: Allocation[], at: string, newVoucherId: () => string): YearFile {
  const target = withRows(year, allocations)
  const closing = closeYear(target, { closedAt: at, newVoucherId })
  if (!closing.ok) throw new Error('確定できなかった')
  return commitYearChange(target, closing.year, { at, by: DEVICE_ID, cause: 'input', voucherEditUnit: 'voucher', newBatchId: () => 'h_aaaaaaaaaaa1' })
}

function reopen(closed: YearFile): YearFile {
  return commitYearChange(closed, reopenYear(closed), { at: LATER, by: DEVICE_ID, cause: 'input', voucherEditUnit: 'voucher', newBatchId: () => 'h_aaaaaaaaaaa2' })
}

function allocationVouchersOf(year: YearFile): Voucher[] {
  return year.vouchers.filter((voucher) => voucher.kind === 'allocation')
}

describe('1年の合計・事業用・私用の計算', () => {
  it.each([
    // 1,005 × 30% = 301.5 → 302
    [1005, 30, 302, 703],
    // 1,001 × 50% = 500.5 → 501
    [1001, 50, 501, 500],
    // 999 × 33% = 329.67 → 330
    [999, 33, 330, 669],
    // 1,004 × 30% = 301.2 → 301
    [1004, 30, 301, 703],
  ])('合計 %i 円を事業用 %i%で分けると、事業用は四捨五入した %i 円、私用は残りの %i 円になる', (total, businessPercent, business, privateAmount) => {
    const row = { ...RENT_ROW, businessPercent }
    const year = yearWith([expense(1, ACCOUNT.rent, null, total)])

    expect(calculateAllocations(withRows(year, [row]))).toEqual([{ allocation: row, total, business, private: privateAmount }])
  })

  it('勘定科目でまとめた行は補助科目の分も含め、補助科目の行はその補助科目の分だけを合計する', () => {
    const year = yearWith([expense(1, ACCOUNT.communication, SUB_ACCOUNT.phone, 4000), expense(2, ACCOUNT.communication, null, 1000)])
    const whole: Allocation = { ...PHONE_ROW, subAccountId: null }

    expect(calculateAllocations(withRows(year, [whole]))).toEqual([{ allocation: whole, total: 5000, business: 2500, private: 2500 }])
    expect(calculateAllocations(withRows(year, [PHONE_ROW]))).toEqual([{ allocation: PHONE_ROW, total: 4000, business: 2000, private: 2000 }])
  })

  it('個別に按分した伝票（businessPercent の入った伝票）の分は、1年の合計に入れない', () => {
    const year = yearWith([expense(1, ACCOUNT.rent, null, 20000), individual(2, ACCOUNT.rent, null, 10000, 8500, 85)])

    expect(calculateAllocations(withRows(year, [RENT_ROW]))).toEqual([{ allocation: RENT_ROW, total: 20000, business: 6000, private: 14000 }])
  })

  it('カードの利用で個別に按分した伝票の分も、1年の合計に入れない。按分していないカードの利用の分は入れる', () => {
    // カードの利用の伝票（保存形式.md 4.3・4.4）。貸方は 未払金 / Aカード
    const cardUse = (no: number, total: number, business: number, businessPercent: number | null): Voucher => {
      const lines =
        businessPercent === null
          ? [{ debit: entry(ACCOUNT.rent, null, total), credit: entry(ACCOUNT.unpaid, SUB_ACCOUNT.cardA, total), text: '架空のカードの利用' }]
          : [
              { debit: entry(ACCOUNT.rent, null, business), credit: entry(ACCOUNT.unpaid, SUB_ACCOUNT.cardA, total), text: '架空のカードの利用' },
              { debit: entry(ACCOUNT.ownerDraw, null, total - business), credit: null, text: '架空のカードの利用' },
            ]
      return { ...expense(no, ACCOUNT.rent, null, total), id: `v_carduse0000${no}`, kind: 'cardUse', origin: { cardUseId: `u_carduse0000${no}` }, lines, businessPercent } as Voucher
    }
    const year = yearWith([expense(1, ACCOUNT.rent, null, 20000), cardUse(2, 10000, 8500, 85), cardUse(3, 5000, 5000, null)])

    expect(calculateAllocations(withRows(year, [RENT_ROW]))).toEqual([{ allocation: RENT_ROW, total: 25000, business: 7500, private: 17500 }])
  })

  it('帳簿に残っている前の按分の伝票は、1年の合計を減らさない', () => {
    const year = yearWith([expense(1, ACCOUNT.rent, null, 20000), allocationVoucher('v_allocation01', 2, RENT_ROW, 7000)])

    expect(calculateAllocations(withRows(year, [RENT_ROW]))).toEqual([{ allocation: RENT_ROW, total: 20000, business: 6000, private: 14000 }])
  })
})

describe('確定したときに入る按分の伝票', () => {
  it('初めての確定で、割合1行につき1つ、次の番号の伝票が入る（12/31・決算整理・借方 事業主貸 / 貸方 経費）', () => {
    const year = yearWith([expense(12, ACCOUNT.rent, null, 840000)])

    const closed = close(year, [RENT_ROW], AT, idSequence('v_allocation01'))

    expect(closed.status).toBe('closed')
    expect(closed.closedAt).toBe(AT)
    expect(closed.lastVoucherNo).toBe(13)
    const created = allocationVouchersOf(closed)
    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({
      id: 'v_allocation01',
      no: 13,
      date: '2024-12-31',
      closing: true,
      draft: false,
      origin: { allocationId: RENT_ROW.id },
      businessPercent: null,
    })
    expect(created[0].lines).toHaveLength(1)
    expect(created[0].lines[0]).toMatchObject({
      debit: { accountId: ACCOUNT.ownerDraw, subAccountId: null, amount: 588000 },
      credit: { accountId: ACCOUNT.rent, subAccountId: null, amount: 588000 },
      text: '家事按分（私用 70%）',
    })
  })

  it('勘定科目でまとめた行の貸方は補助科目なし、補助科目の行の貸方はその補助科目になる', () => {
    const whole: Allocation = { id: 'p_aaaaaaaaaaa3', accountId: ACCOUNT.communication, subAccountId: null, businessPercent: 60 }
    const vouchers = [expense(1, ACCOUNT.communication, SUB_ACCOUNT.phone, 4000), expense(2, ACCOUNT.communication, null, 1000)]

    const byAccount = allocationVouchersOf(close(yearWith(vouchers), [whole], AT, idSequence('v_allocation01')))
    const bySubAccount = allocationVouchersOf(close(yearWith(vouchers), [PHONE_ROW], AT, idSequence('v_allocation01')))

    expect(byAccount.map((voucher) => voucher.lines[0].credit)).toMatchObject([{ accountId: ACCOUNT.communication, subAccountId: null, amount: 2000 }])
    expect(bySubAccount.map((voucher) => voucher.lines[0].credit)).toMatchObject([{ accountId: ACCOUNT.communication, subAccountId: SUB_ACCOUNT.phone, amount: 2000 }])
  })

  it('割合が2行あれば、行ごとに別の伝票が入る', () => {
    const year = yearWith([expense(1, ACCOUNT.rent, null, 10000), expense(2, ACCOUNT.communication, SUB_ACCOUNT.phone, 4000)])

    const created = allocationVouchersOf(close(year, [RENT_ROW, PHONE_ROW], AT, idSequence('v_allocation01', 'v_allocation02')))

    expect(created.map((voucher) => [voucher.origin, voucher.lines[0].credit?.amount])).toEqual([
      [{ allocationId: RENT_ROW.id }, 7000],
      [{ allocationId: PHONE_ROW.id }, 2000],
    ])
    expect(new Set(created.map((voucher) => voucher.id)).size).toBe(2)
  })

  it.each([
    ['事業用が100%', [expense(1, ACCOUNT.rent, null, 10000)], 100],
    ['1年の合計が0円', [expense(1, ACCOUNT.supplies, null, 10000)], 30],
  ])('私用が0円以下になる行（%s）からは、伝票を作らない', (_label, vouchers, businessPercent) => {
    const closed = close(yearWith(vouchers), [{ ...RENT_ROW, businessPercent }], AT, idSequence('v_allocation01'))

    expect(closed.status).toBe('closed')
    expect(allocationVouchersOf(closed)).toEqual([])
  })

  it('事業主貸は役割で探す（名前と ID を変えた帳簿でも、その勘定科目が借方に入る）', () => {
    const base = yearWith([expense(1, ACCOUNT.rent, null, 10000)])
    const year: YearFile = {
      ...base,
      accounts: base.accounts.map((account) => (account.id === ACCOUNT.ownerDraw ? { ...account, id: 'k_926', name: '店主への貸し' } : account)),
    }

    const created = allocationVouchersOf(close(year, [RENT_ROW], AT, idSequence('v_allocation01')))

    expect(created.map((voucher) => voucher.lines[0].debit)).toMatchObject([{ accountId: 'k_926', amount: 7000 }])
  })

  it('個別に按分した伝票と重なった状態から確定しても、個別に按分した分は一括で按分されない', () => {
    const year = yearWith([expense(1, ACCOUNT.rent, null, 20000), individual(2, ACCOUNT.rent, null, 10000, 8500, 85)])

    const created = allocationVouchersOf(close(year, [RENT_ROW], AT, idSequence('v_allocation01')))

    // 按分していない 20,000円の70%だけ。個別に按分した 10,000円（事業用 8,500）には触れない
    expect(created.map((voucher) => voucher.lines[0].credit?.amount)).toEqual([14000])
  })
})

describe('確定したときの「表示」（要件定義.md 5.8「アプリが使ったら「表示」を自動で付ける」）', () => {
  function hide(year: YearFile, accountIds: string[], subAccountIds: string[] = []): YearFile {
    return {
      ...year,
      accounts: year.accounts.map((account) => ({
        ...account,
        visible: accountIds.includes(account.id) ? false : account.visible,
        subAccounts: account.subAccounts.map((sub) => (subAccountIds.includes(sub.id) ? { ...sub, visible: false } : sub)),
      })),
    }
  }

  function visibleOf(year: YearFile, accountId: string): boolean | undefined {
    return year.accounts.find((account) => account.id === accountId)?.visible
  }

  it('「表示」を外した事業主貸と補助科目も、按分の伝票が使えば、確定した年度で「表示」が付く。使わない勘定科目は変わらない', () => {
    const year = hide(yearWith([expense(1, ACCOUNT.communication, SUB_ACCOUNT.phone, 4000)]), [ACCOUNT.ownerDraw, ACCOUNT.rent], [SUB_ACCOUNT.phone])

    const closed = close(year, [PHONE_ROW], AT, idSequence('v_allocation01'))

    expect(visibleOf(closed, ACCOUNT.ownerDraw)).toBe(true)
    const communication = closed.accounts.find((account) => account.id === ACCOUNT.communication)
    expect(communication?.subAccounts.find((sub) => sub.id === SUB_ACCOUNT.phone)?.visible).toBe(true)
    expect(visibleOf(closed, ACCOUNT.rent)).toBe(false)
  })

  it('按分の伝票ができない（私用が0円）ときは、「表示」を変えない', () => {
    const year = hide(yearWith([expense(1, ACCOUNT.rent, null, 10000)]), [ACCOUNT.ownerDraw])

    const closed = close(year, [{ ...RENT_ROW, businessPercent: 100 }], AT, idSequence())

    expect(visibleOf(closed, ACCOUNT.ownerDraw)).toBe(false)
  })
})

describe('按分の伝票の金額の上限（保存形式.md 2章。伝票の行の金額は 99,999,999,999円まで）', () => {
  // 事業用0%の地代家賃。私用 = 1年の合計
  const ZERO_ROW: Allocation = { ...RENT_ROW, businessPercent: 0 }

  it('私用がちょうど上限なら確定でき、確定した年度を保存して読み直せる', () => {
    const closed = close(yearWith([expense(1, ACCOUNT.rent, null, MAX_AMOUNT)]), [ZERO_ROW], AT, idSequence('v_allocation01'))

    expect(allocationVouchersOf(closed).map((voucher) => voucher.lines[0].credit?.amount)).toEqual([MAX_AMOUNT])
    const text = serializeYearFile(closed)
    if (!text.ok) throw new Error('保存できなかった')
    expect(parseYearFile(text.value).ok).toBe(true)
  })

  it('上限の経費を2件入れて私用が上限を超えると、確定せず allocationOverLimit を返す', () => {
    const year = withRows(yearWith([expense(1, ACCOUNT.rent, null, MAX_AMOUNT), expense(2, ACCOUNT.rent, null, 1)]), [ZERO_ROW])

    expect(closeYear(year, { closedAt: AT, newVoucherId: idSequence('v_allocation01') })).toEqual({ ok: false, reason: 'allocationOverLimit' })
  })

  it('確定し直しで、前の按分の伝票を上限を超える金額に訂正することになるときも、確定しない', () => {
    const reopened = reopen(close(yearWith([expense(1, ACCOUNT.rent, null, MAX_AMOUNT)]), [ZERO_ROW], AT, idSequence('v_allocation01')))
    const added: YearFile = { ...withRows(reopened, [ZERO_ROW]), vouchers: [...reopened.vouchers, expense(3, ACCOUNT.rent, null, 1)], lastVoucherNo: 3 }

    expect(closeYear(added, { closedAt: LATER, newVoucherId: idSequence() })).toEqual({ ok: false, reason: 'allocationOverLimit' })
  })
})

describe('確定を解除して、確定し直す', () => {
  // 地代家賃 840,000円を30%で確定し（伝票は13番、私用 588,000）、確定を解除した年度
  function reopenedYear(): YearFile {
    return reopen(close(yearWith([expense(12, ACCOUNT.rent, null, 840000)]), [RENT_ROW], AT, idSequence('v_allocation01')))
  }

  it('確定を解除しても、按分の伝票は前の金額のまま残る', () => {
    const reopened = reopenedYear()

    expect(reopened.status).toBe('open')
    expect(allocationVouchersOf(reopened).map((voucher) => [voucher.id, voucher.no, voucher.lines[0].credit?.amount])).toEqual([['v_allocation01', 13, 588000]])
  })

  it('経費が増えてから確定し直すと、同じ伝票の金額だけが訂正され、番号も伝票も増えない', () => {
    const reopened = reopenedYear()
    const before = allocationVouchersOf(reopened)[0]
    const added: YearFile = { ...reopened, vouchers: [...reopened.vouchers, expense(14, ACCOUNT.rent, null, 60000)], lastVoucherNo: 14 }

    const reclosed = close(added, [RENT_ROW], LATER, idSequence())

    expect(reclosed.lastVoucherNo).toBe(14)
    const after = allocationVouchersOf(reclosed)
    expect(after).toHaveLength(1)
    expect(after[0]).toMatchObject({ id: before.id, no: 13, enteredAt: before.enteredAt, createdAt: before.createdAt, origin: { allocationId: RENT_ROW.id } })
    // (840,000 + 60,000) × 70% = 630,000
    expect(after[0].lines[0]).toMatchObject({ debit: { accountId: ACCOUNT.ownerDraw, amount: 630000 }, credit: { accountId: ACCOUNT.rent, amount: 630000 } })
  })

  it('確定し直しで按分の伝票を訂正した履歴は方法が「自動」、帳簿の確定は「入力」で、1回の操作として同じ印でまとまる', () => {
    const reopened = reopenedYear()
    const added: YearFile = { ...reopened, vouchers: [...reopened.vouchers, expense(14, ACCOUNT.rent, null, 60000)], lastVoucherNo: 14 }

    const reclosed = close(added, [RENT_ROW], LATER, idSequence())

    const written = reclosed.history.slice(added.history.length)
    expect(written.map((item) => [item.target, item.action, item.cause, item.id])).toEqual([
      ['voucher', 'edit', 'auto', 'v_allocation01'],
      ['year', 'close', 'input', null],
    ])
    expect(written[0].batch).not.toBeNull()
    expect(written[1].batch).toBe(written[0].batch)
  })

  it('何も変えずに確定し直すと、按分の伝票は前のままで、伝票の履歴は増えない', () => {
    const reopened = reopenedYear()

    const reclosed = close(reopened, [RENT_ROW], LATER, idSequence())

    expect(allocationVouchersOf(reclosed)).toHaveLength(1)
    expect(allocationVouchersOf(reclosed)).toEqual(allocationVouchersOf(reopened))
    expect(reclosed.history.slice(reopened.history.length).map((item) => [item.target, item.action])).toEqual([['year', 'close']])
  })

  it.each([
    ['割合の行を消した', []],
    ['事業用を100%にして、私用が0円になった', [{ ...RENT_ROW, businessPercent: 100 }]],
  ])('%sあとに確定し直すと、前の按分の伝票が消え、履歴に「削除・自動」で残る', (_label, allocations) => {
    const reopened = reopenedYear()

    const reclosed = close(reopened, allocations, LATER, idSequence())

    expect(allocationVouchersOf(reclosed)).toEqual([])
    expect(reclosed.lastVoucherNo).toBe(13)
    expect(reclosed.history.slice(reopened.history.length).map((item) => [item.target, item.action, item.cause, item.id])).toEqual([
      ['voucher', 'delete', 'auto', 'v_allocation01'],
      ['year', 'close', 'input', null],
    ])
  })

  it('割合の行を消して別の行を足したあとに確定し直すと、消した行の伝票は消え、足した行の伝票が新しい番号で1つ入る', () => {
    const reopened = reopenedYear()
    const added: YearFile = { ...reopened, vouchers: [...reopened.vouchers, expense(14, ACCOUNT.communication, SUB_ACCOUNT.phone, 4000)], lastVoucherNo: 14 }

    const reclosed = close(added, [PHONE_ROW], LATER, idSequence('v_allocation02'))

    expect(allocationVouchersOf(reclosed).map((voucher) => [voucher.id, voucher.no, voucher.origin, voucher.lines[0].credit?.amount])).toEqual([
      ['v_allocation02', 15, { allocationId: PHONE_ROW.id }, 2000],
    ])
  })
})

describe('按分の状態', () => {
  it('登録が無く、按分の伝票も残っていない年度は none', () => {
    expect(allocationState(withRows(yearWith([expense(1, ACCOUNT.rent, null, 10000)]), []))).toBe('none')
  })

  it('登録があり、按分の伝票がまだ帳簿に入っていない未確定の年度は beforeClose', () => {
    expect(allocationState(withRows(yearWith([expense(1, ACCOUNT.rent, null, 10000)]), [RENT_ROW]))).toBe('beforeClose')
  })

  it('確定済みの年度は closed', () => {
    const closed = close(yearWith([expense(1, ACCOUNT.rent, null, 10000)]), [RENT_ROW], AT, idSequence('v_allocation01'))

    expect(allocationState(withRows(closed, [RENT_ROW]))).toBe('closed')
  })

  it.each([
    ['登録が残っている', [RENT_ROW]],
    // order の「人の回答」11: 登録をすべて消しても、前の按分の伝票が残っている間は、印と知らせを出す
    ['登録をすべて消した', []],
  ])('確定を解除して、前の按分の伝票が帳簿に残っている年度は reopened（%s）', (_label, allocations) => {
    const reopened = reopen(close(yearWith([expense(1, ACCOUNT.rent, null, 10000)]), [RENT_ROW], AT, idSequence('v_allocation01')))

    expect(allocationState(withRows(reopened, allocations))).toBe('reopened')
  })
})

describe('帳票に使う、今の時点の金額を入れた年度', () => {
  function endingOf(year: YearFile, accountId: string): number {
    const balance = buildTrialBalance(year, { period: { type: 'all' }, isInactiveHidden: false })
    const row = [...balance.balanceSheet, ...balance.incomeStatement].find((item) => item.type === 'account' && item.accountId === accountId)
    if (row === undefined || row.type !== 'account') throw new Error(`勘定科目 ${accountId} の行がない`)
    return row.amounts.ending
  }

  it('確定する前は、今の経費と割合から計算した私用の分が、経費から事業主貸へ移る', () => {
    const year = yearWith([expense(1, ACCOUNT.rent, null, 1005)])

    const statementYear = withCurrentAllocations(withRows(year, [RENT_ROW]))

    expect(endingOf(statementYear, ACCOUNT.rent)).toBe(302)
    expect(endingOf(statementYear, ACCOUNT.ownerDraw)).toBe(703)
  })

  it('確定を解除している間は、帳簿に残っている前の按分の伝票の金額を使わず、今の時点の金額だけを入れる', () => {
    const reopened = reopen(close(yearWith([expense(1, ACCOUNT.rent, null, 10000)]), [RENT_ROW], AT, idSequence('v_allocation01')))
    const added: YearFile = { ...reopened, vouchers: [...reopened.vouchers, expense(3, ACCOUNT.rent, null, 10000)], lastVoucherNo: 3 }

    const statementYear = withCurrentAllocations(withRows(added, [RENT_ROW]))

    // 20,000 × 30% = 6,000。前の伝票の 7,000 と今の 14,000 を両方数えると −1,000 になる
    expect(endingOf(statementYear, ACCOUNT.rent)).toBe(6000)
    expect(endingOf(statementYear, ACCOUNT.ownerDraw)).toBe(14000)
  })

  it('帳簿の年度は変えない（計算した伝票は、渡した年度に入らない）', () => {
    const year = withRows(yearWith([expense(1, ACCOUNT.rent, null, 1005)]), [RENT_ROW])

    withCurrentAllocations(year)

    expect(year).toEqual(withRows(yearWith([expense(1, ACCOUNT.rent, null, 1005)]), [RENT_ROW]))
  })
})

// Issue 旧#58 減価償却費を按分一括に登録したときの1年の合計（要件定義.md 5.5・5.7、保存形式.md 4.5。人の回答で決まったこと: 案A）。
// 事業割合100%未満の資産の減価償却費は、私用が0円でも、一括でもう一度按分しない。
// 事業割合が100の資産の伝票（事業主貸の行が無い）は、今までどおり1年の合計に入れる。
describe('減価償却の伝票と、按分一括の1年の合計', () => {
  const DEPRECIATION_ROW: Allocation = { id: 'p_aaaaaaaaaaa3', accountId: ACCOUNT.depreciation, subAccountId: null, businessPercent: 50 }

  // 減価償却の伝票（core/closing/depreciation.ts の形）。償却費 depreciation のうち、expense が減価償却費、残りが事業主貸。
  // 0円の行は作らず、貸方（資産の勘定科目）は1行目だけに書く
  function depreciationVoucher(no: number, assetId: string, depreciation: number, expense: number): Voucher {
    const ownerDraw = depreciation - expense
    const debits = [...(expense > 0 ? [entry(ACCOUNT.depreciation, null, expense)] : []), ...(ownerDraw > 0 ? [entry(ACCOUNT.ownerDraw, null, ownerDraw)] : [])]
    return {
      id: `v_depreciate0${no}`,
      no,
      date: '2024-12-31',
      closing: true,
      kind: 'depreciation',
      draft: false,
      origin: { assetId },
      lines: debits.map((debit, index) => ({ debit, credit: index === 0 ? entry(ACCOUNT.equipment, null, depreciation) : null, text: '架空の資産' })),
      createdAt: CREATED_AT,
      enteredAt: CREATED_AT,
      businessPercent: null,
      updatedAt: CREATED_AT,
    }
  }

  function asset(id: string, businessPercent: number, depreciation: number) {
    const base = createSampleYear().assets[0]
    return { ...base, id, businessPercent, depreciation, openingBookValue: depreciation + 1, closingBookValue: 1 }
  }

  const partial = asset('e_aaaaaaaaaaa1', 90, 60000)
  const full = asset('e_aaaaaaaaaaa2', 100, 48000)
  const PERCENT_90 = depreciationVoucher(1, partial.id, partial.depreciation, 54000)
  const PERCENT_100 = depreciationVoucher(2, full.id, full.depreciation, 48000)

  function depreciationYear(vouchers: Voucher[], assets = [partial, full]): YearFile {
    return { ...yearWith(vouchers), assets }
  }

  it('事業割合90%と100%の資産がある年度では、100%の資産の分だけを1年の合計に入れて按分する', () => {
    const year = withRows(depreciationYear([PERCENT_90, PERCENT_100]), [DEPRECIATION_ROW])

    // 48,000 × 50% = 24,000。90%の資産の 54,000 も数えると、合計が 102,000 になり、二重に按分してしまう
    expect(calculateAllocations(year)).toEqual([{ allocation: DEPRECIATION_ROW, total: 48000, business: 24000, private: 24000 }])
  })

  it('按分一括の画面の補助科目の候補に出す合計も、同じく100%の資産の分だけになる', () => {
    const year = withRows(depreciationYear([PERCENT_90, PERCENT_100]), [DEPRECIATION_ROW])

    expect(allocationTotalsOf(year)({ accountId: ACCOUNT.depreciation, subAccountId: null })).toBe(48000)
  })

  it('事業主貸の行がある減価償却の伝票は、減価償却費のほかの伝票と並んでも、その伝票の分だけを外す', () => {
    // 減価償却の伝票でない、減価償却費の伝票（按分していない）は、今までどおり入れる
    const year = withRows(depreciationYear([PERCENT_90, expense(3, ACCOUNT.depreciation, null, 10000)], [partial]), [DEPRECIATION_ROW])

    expect(calculateAllocations(year)).toEqual([{ allocation: DEPRECIATION_ROW, total: 10000, business: 5000, private: 5000 }])
  })

  it('事業割合が100未満でも、事業主貸が0円で事業主貸の行が無い伝票は、1年の合計から外す', () => {
    // 償却費1円 × 99% = 0.99 → 切り上げて1円が減価償却費、事業主貸は0円（行を作らない）
    const rounded = asset(partial.id, 99, 1)
    const year = withRows(depreciationYear([depreciationVoucher(1, rounded.id, 1, 1), PERCENT_100], [rounded, full]), [DEPRECIATION_ROW])

    expect(calculateAllocations(year)).toEqual([{ allocation: DEPRECIATION_ROW, total: 48000, business: 24000, private: 24000 }])
  })

  it('私用が0円の99%資産を候補・帳票・確定時に再按分せず、100%資産と通常の経費を数える', () => {
    const rounded = asset(partial.id, 99, 2)
    const vouchers = [depreciationVoucher(1, rounded.id, 2, 2), PERCENT_100, expense(3, ACCOUNT.depreciation, null, 10000)]
    const year = withRows(depreciationYear(vouchers, [rounded, full]), [DEPRECIATION_ROW])

    const statement = withCurrentAllocations(year)
    const closed = close(year, year.allocations, AT, idSequence('v_allocation01'))

    expect.soft(allocationTotalsOf(year)(DEPRECIATION_ROW)).toBe(58000)
    for (const target of [statement, closed]) {
      expect.soft(allocationVouchersOf(target).map((voucher) => voucher.lines[0].credit?.amount)).toEqual([29000])
    }
  })

  // 前の版は、私用が0円の99%資産も1年の合計に数えて確定した。どちらの計算でも私用が同じなら、帳簿からは見分けられない
  it.each([
    { entered: '私用580円の仕訳がある', hasOthers: true, privateAmount: 580, current: [58000, 57420, 580], counted: [58002, 57422, 580] },
    { entered: '私用が0円で仕訳がない', hasOthers: false, privateAmount: 0, current: [0, 0, 0], counted: [2, 2, 0] },
  ])('確定済みの年度で、どちらの計算でも私用が同じとき（$entered）は、今の計算の金額を出す', ({ hasOthers, privateAmount, current, counted }) => {
    const row: Allocation = { ...DEPRECIATION_ROW, businessPercent: 99 }
    const shown = (assetPercent: number): number[] => {
      const small = asset(partial.id, assetPercent, 2)
      const vouchers = [depreciationVoucher(1, small.id, 2, 2)]
      if (hasOthers) vouchers.push(PERCENT_100, expense(3, ACCOUNT.depreciation, null, 10000))
      if (privateAmount > 0) vouchers.push(allocationVoucher('v_allocation01', 4, row, privateAmount))
      const year: YearFile = { ...withRows(depreciationYear(vouchers, [small, full]), [row]), status: 'closed' }
      const [amount] = shownAllocations(year)
      return [amount.total, amount.business, amount.private]
    }

    expect(shown(99)).toEqual(current)
    expect(shown(100)).toEqual(counted)
  })

  it('事業主貸の名前と ID を変えた帳簿でも、事業割合90%の資産を外す', () => {
    const renamed = (voucher: Voucher): Voucher =>
      ({
        ...voucher,
        lines: voucher.lines.map((line) => (line.debit?.accountId === ACCOUNT.ownerDraw ? { ...line, debit: { ...line.debit, accountId: 'k_926', accountName: '店主への貸し' } } : line)),
      }) as Voucher
    const base = depreciationYear([renamed(PERCENT_90), PERCENT_100])
    const year: YearFile = {
      ...withRows(base, [DEPRECIATION_ROW]),
      accounts: base.accounts.map((account) => (account.id === ACCOUNT.ownerDraw ? { ...account, id: 'k_926', name: '店主への貸し' } : account)),
    }

    expect(calculateAllocations(year)).toEqual([{ allocation: DEPRECIATION_ROW, total: 48000, business: 24000, private: 24000 }])
  })

  it('確定したときの按分の伝票と、帳票に使う今の時点の金額も、100%の資産の分だけを按分した金額になる', () => {
    const year = depreciationYear([PERCENT_90, PERCENT_100])

    const closed = close(year, [DEPRECIATION_ROW], AT, idSequence('v_allocation01'))
    const statementYear = withCurrentAllocations(withRows(year, [DEPRECIATION_ROW]))

    expect(allocationVouchersOf(closed).map((voucher) => [voucher.lines[0].debit?.accountId, voucher.lines[0].credit?.accountId, voucher.lines[0].credit?.amount])).toEqual([
      [ACCOUNT.ownerDraw, ACCOUNT.depreciation, 24000],
    ])
    // 減価償却費の終了残高は 54,000 + 48,000 − 24,000 = 78,000
    const depreciationEnding = (target: YearFile) =>
      buildTrialBalance(target, { period: { type: 'all' }, isInactiveHidden: false }).incomeStatement.find((item) => item.type === 'account' && item.accountId === ACCOUNT.depreciation)
    expect(depreciationEnding(closed)).toMatchObject({ amounts: { ending: 78000 } })
    expect(depreciationEnding(statementYear)).toMatchObject({ amounts: { ending: 78000 } })
  })
})
