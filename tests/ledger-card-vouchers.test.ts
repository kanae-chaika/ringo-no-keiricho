import { describe, expect, it } from 'vitest'
import { rebuildCardVouchers } from '@core/ledger'
import type { BookCard, Card, CardUse, PendingVoucher, PrivateCard, Voucher, YearFile } from '@core/model'
import { accountByName, confirmedVoucher, createInputYear, editAccount, entry, subAccount, subAccountByName } from './fixtures/inputBook'

// カードの利用から作る仕訳（要件定義.md 5.2、保存形式.md 4.3・4.4、order の回答3・5・21）。
//   帳簿にある口座のカード: 利用1行につき「経費 ／ 未払金 / カードの名前」、カードと引き落とし日ごとに「未払金 / カードの名前 ／ 引き落とし口座」
//   帳簿にない口座のカード: 利用1行につき「経費 ／ 事業主借」の1本だけ
//   個別に按分した利用: 利用日の仕訳だけを、経費（事業用）と事業主貸（私用）に分ける。未払金・事業主借と引き落としは全額のまま
// 帳簿は架空のもの。

const AT = '2026-03-10T10:00:00+09:00'
const CARD_A = 'c_aaaaaaaaaaa1'
const CARD_B = 'c_aaaaaaaaaaa2'
const CARD_A_SUB = 's_aaaaaaaaaac1'

// 未払金に「Aカード」、普通預金に「A銀行」「B銀行」がある年度
function createYear(cardUses: CardUse[] = [], vouchers: Voucher[] = []): YearFile {
  const withCard = editAccount(createInputYear(), '未払金', (account) => ({ ...account, subAccounts: [subAccount(CARD_A_SUB, 'Aカード', '')] }))
  const withBanks = editAccount(withCard, '普通預金', (account) => ({
    ...account,
    subAccounts: [subAccount('s_aaaaaaaaaab1', 'A銀行', 'AGINKOU'), subAccount('s_aaaaaaaaaab2', 'B銀行', 'BGINKOU')],
  }))
  return { ...withBanks, cardUses, vouchers }
}

function bookCard(year: YearFile, bankName = 'A銀行'): BookCard {
  return {
    id: CARD_A,
    name: 'Aカード',
    unpaidSubAccountId: CARD_A_SUB,
    payFrom: { type: 'book', accountId: accountByName(year, '普通預金').id, subAccountId: subAccountByName(year, '普通預金', bankName).id },
    closingDay: 31,
    payMonthOffset: 1,
    payDay: 27,
    holidayRule: 'next',
  }
}

const PRIVATE_CARD: PrivateCard = {
  id: CARD_B,
  name: 'Bカード',
  unpaidSubAccountId: null,
  payFrom: { type: 'private' },
  closingDay: null,
  payMonthOffset: null,
  payDay: null,
  holidayRule: null,
}

type UseInput = { id: string; cardId?: string; date: string; accountName: string; amount: number; payDate: string | null; text?: string; businessPercent?: number | null }

function use(year: YearFile, input: UseInput): CardUse {
  return {
    id: input.id,
    cardId: input.cardId ?? CARD_A,
    subAccountId: null,
    text: input.text ?? `${input.accountName}の利用`,
    payDate: input.payDate,
    payDateEdited: false,
    businessPercent: input.businessPercent ?? null,
    draft: false,
    date: input.date,
    accountId: accountByName(year, input.accountName).id,
    amount: input.amount,
  }
}

// ID を順に出す。使った数も数える
function idSequence() {
  let count = 0
  return {
    next: () => `v_new${String(++count).padStart(9, '0')}`,
    get count() {
      return count
    },
  }
}

function rebuild(year: YearFile, cards: readonly Card[], today = '2026-03-10', ids = idSequence()): PendingVoucher[] {
  return rebuildCardVouchers(year, cards, { today, at: AT, newVoucherId: ids.next, carried: [] })
}

const usesOf = (vouchers: readonly PendingVoucher[]) => vouchers.filter((voucher) => voucher.kind === 'cardUse')
const paymentsOf = (vouchers: readonly PendingVoucher[]) => vouchers.filter((voucher) => voucher.kind === 'cardPayment')

// 帳簿に入った伝票にする（番号と記帳日は、開いている帳簿を置き換える所が入れる）
function entered(vouchers: readonly PendingVoucher[]): Voucher[] {
  return vouchers.map((voucher, index) => ({ ...voucher, no: voucher.no ?? index + 1, enteredAt: voucher.enteredAt ?? AT }) as Voucher)
}

// 1月の利用3件（合計 8,820 円）。どれも 2/27 に落ちる
function januaryUses(year: YearFile): CardUse[] {
  return [
    use(year, { id: 'u_aaaaaaaaaaa1', date: '2026-01-06', accountName: '消耗品費', amount: 3980, payDate: '2026-02-27' }),
    use(year, { id: 'u_aaaaaaaaaaa2', date: '2026-01-14', accountName: '通信費', amount: 3520, payDate: '2026-02-27' }),
    use(year, { id: 'u_aaaaaaaaaaa3', date: '2026-01-20', accountName: '通信費', amount: 1320, payDate: '2026-02-27' }),
  ]
}

describe('帳簿にある口座のカード', () => {
  it('利用1行につき利用日の仕訳が1つ、引き落とし日の仕訳が1つにまとまり、合計が一致する', () => {
    const base = createYear()
    const year = createYear(januaryUses(base))

    const vouchers = rebuild(year, [bookCard(year)])

    const uses = usesOf(vouchers)
    expect(uses.map((voucher) => [voucher.date, voucher.origin, voucher.lines[0].debit?.amount])).toEqual([
      ['2026-01-06', { cardUseId: 'u_aaaaaaaaaaa1' }, 3980],
      ['2026-01-14', { cardUseId: 'u_aaaaaaaaaaa2' }, 3520],
      ['2026-01-20', { cardUseId: 'u_aaaaaaaaaaa3' }, 1320],
    ])
    const payments = paymentsOf(vouchers)
    expect(payments).toHaveLength(1)
    expect(payments[0]).toMatchObject({ date: '2026-02-27', origin: { cardId: CARD_A, payDate: '2026-02-27' }, draft: false, closing: false, businessPercent: null })
    expect(payments[0].lines).toHaveLength(1)
    expect(payments[0].lines[0].debit?.amount).toBe(8820)
    expect(payments[0].lines[0].credit?.amount).toBe(8820)
  })

  it('利用日の仕訳は「経費 ／ 未払金 / カードの名前」、摘要は利用の摘要', () => {
    const base = createYear()
    const year = createYear([use(base, { id: 'u_aaaaaaaaaaa1', date: '2026-01-06', accountName: '消耗品費', amount: 3980, payDate: '2026-02-27', text: '架空の文具' })])

    const [voucher] = usesOf(rebuild(year, [bookCard(year)]))

    expect(voucher).toMatchObject({ kind: 'cardUse', draft: false, closing: false, businessPercent: null })
    expect(voucher.lines).toEqual([{ debit: entry(year, '消耗品費', 3980), credit: entry(year, '未払金', 3980, 'Aカード'), text: '架空の文具' }])
  })

  it('引き落とし日の仕訳は「未払金 / カードの名前 ／ 引き落とし口座」、摘要は「<カードの名前>の引き落とし」', () => {
    const year = createYear(januaryUses(createYear()))

    const [payment] = paymentsOf(rebuild(year, [bookCard(year)]))

    expect(payment.lines).toEqual([{ debit: entry(year, '未払金', 8820, 'Aカード'), credit: entry(year, '普通預金', 8820, 'A銀行'), text: 'Aカードの引き落とし' }])
  })

  it('引き落とし日が違う利用は、引き落とし日ごとに別の仕訳になる', () => {
    const base = createYear()
    const year = createYear([...januaryUses(base), use(base, { id: 'u_aaaaaaaaaaa4', date: '2026-02-03', accountName: '消耗品費', amount: 500, payDate: '2026-03-27' })])

    const payments = paymentsOf(rebuild(year, [bookCard(year)]))

    expect(payments.map((voucher) => [voucher.date, voucher.lines[0].debit?.amount])).toEqual([
      ['2026-02-27', 8820],
      ['2026-03-27', 500],
    ])
  })

  it('入力途中の利用からは仕訳を作らず、引き落としの合計にも入れない', () => {
    const base = createYear()
    const draft: CardUse = { ...use(base, { id: 'u_aaaaaaaaaaa9', date: '2026-01-25', accountName: '通信費', amount: 700, payDate: '2026-02-27' }), draft: true, accountId: null }
    const year = createYear([...januaryUses(base), draft])

    const vouchers = rebuild(year, [bookCard(year)])

    expect(usesOf(vouchers).map((voucher) => voucher.origin)).not.toContainEqual({ cardUseId: draft.id })
    expect(paymentsOf(vouchers)[0].lines[0].debit?.amount).toBe(8820)
  })
})

describe('帳簿にない口座のカード', () => {
  it('利用日の「経費 ／ 事業主借」の1本だけで、引き落としの仕訳は作らない', () => {
    const base = createYear()
    const year = createYear([use(base, { id: 'u_aaaaaaaaaab1', cardId: CARD_B, date: '2026-01-06', accountName: '消耗品費', amount: 880, payDate: null, text: 'インク' })])

    const vouchers = rebuild(year, [PRIVATE_CARD])

    expect(paymentsOf(vouchers)).toEqual([])
    expect(usesOf(vouchers).map((voucher) => voucher.lines)).toEqual([[{ debit: entry(year, '消耗品費', 880), credit: entry(year, '事業主借', 880), text: 'インク' }]])
  })
})

describe('カードでの個別の按分', () => {
  it('利用日の仕訳だけを経費と事業主貸に分け、未払金と引き落としは全額のまま', () => {
    const base = createYear()
    const year = createYear([use(base, { id: 'u_aaaaaaaaaaa1', date: '2026-01-06', accountName: '通信費', amount: 10000, payDate: '2026-02-27', businessPercent: 85, text: '架空の回線' })])

    const vouchers = rebuild(year, [bookCard(year)])

    const [voucher] = usesOf(vouchers)
    expect(voucher.businessPercent).toBe(85)
    expect(voucher.lines).toEqual([
      { debit: entry(year, '通信費', 8500), credit: entry(year, '未払金', 10000, 'Aカード'), text: '架空の回線' },
      { debit: entry(year, '事業主貸', 1500), credit: null, text: '架空の回線' },
    ])
    expect(paymentsOf(vouchers)[0].lines[0].debit?.amount).toBe(10000)
  })

  it('帳簿にない口座のカードでも、貸方の事業主借は全額のまま', () => {
    const base = createYear()
    const year = createYear([use(base, { id: 'u_aaaaaaaaaab1', cardId: CARD_B, date: '2026-01-06', accountName: '通信費', amount: 10000, payDate: null, businessPercent: 85, text: '架空の回線' })])

    const [voucher] = usesOf(rebuild(year, [PRIVATE_CARD]))

    expect(voucher.lines).toEqual([
      { debit: entry(year, '通信費', 8500), credit: entry(year, '事業主借', 10000), text: '架空の回線' },
      { debit: entry(year, '事業主貸', 1500), credit: null, text: '架空の回線' },
    ])
  })
})

describe('作り直し', () => {
  it('中身が変わらなければ、前の伝票をそのまま使い、新しい ID を作らない', () => {
    const year = createYear(januaryUses(createYear()))
    const first = entered(rebuild(year, [bookCard(year)]))
    const ids = idSequence()

    const again = rebuild({ ...year, vouchers: first }, [bookCard(year)], '2026-03-10', ids)

    expect(again).toEqual(first)
    expect(ids.count).toBe(0)
  })

  it('利用の金額を変えると、同じ伝票（ID・番号はそのまま）の金額だけが変わり、伝票は増えない', () => {
    const year = createYear(januaryUses(createYear()))
    const first = entered(rebuild(year, [bookCard(year)], '2026-02-01'))
    const changed = { ...year, vouchers: first, cardUses: year.cardUses.map((item) => (item.id === 'u_aaaaaaaaaaa3' ? { ...item, amount: 1500 } : item)) } as YearFile

    const again = rebuild(changed, [bookCard(year)], '2026-02-01')

    expect(again.map((voucher) => [voucher.id, voucher.no])).toEqual(first.map((voucher) => [voucher.id, voucher.no]))
    expect(paymentsOf(again)[0].lines[0].debit?.amount).toBe(9000)
  })

  it('利用を消すと、その利用日の仕訳が消え、引き落としの金額が減る', () => {
    const year = createYear(januaryUses(createYear()))
    const first = entered(rebuild(year, [bookCard(year)], '2026-02-01'))
    const removed: YearFile = { ...year, vouchers: first, cardUses: year.cardUses.filter((item) => item.id !== 'u_aaaaaaaaaaa2') }

    const again = rebuild(removed, [bookCard(year)], '2026-02-01')

    expect(usesOf(again).map((voucher) => voucher.origin)).toEqual([{ cardUseId: 'u_aaaaaaaaaaa1' }, { cardUseId: 'u_aaaaaaaaaaa3' }])
    expect(paymentsOf(again)[0].lines[0].debit?.amount).toBe(5300)
  })

  it('引き落とし口座を変えても、済んだ引き落とし（今日以前）の口座は変えず、これからの分だけ新しい口座にする', () => {
    const base = createYear()
    const uses = [...januaryUses(base), use(base, { id: 'u_aaaaaaaaaaa4', date: '2026-02-03', accountName: '消耗品費', amount: 500, payDate: '2026-03-27' })]
    const year = createYear(uses)
    const first = entered(rebuild(year, [bookCard(year, 'A銀行')], '2026-02-01'))

    // 今日は 3/10。2/27 の分は済み、3/27 の分はこれから
    const again = rebuild({ ...year, vouchers: first }, [bookCard(year, 'B銀行')], '2026-03-10')

    const before = paymentsOf(first)
    const after = paymentsOf(again)
    expect(after[0]).toEqual(before[0])
    expect(after[0].lines[0].credit).toEqual(entry(year, '普通預金', 8820, 'A銀行'))
    expect(after[1].id).toBe(before[1].id)
    expect(after[1].lines[0].credit).toEqual(entry(year, '普通預金', 500, 'B銀行'))
  })

  it('設定に無いカードの利用の伝票と、カードのほかの伝票は、そのまま残す', () => {
    const base = createYear()
    const cashbook = confirmedVoucher({ id: 'v_aaaaaaaaaaz1', no: 1, date: '2026-01-05' }, entry(base, '消耗品費', 100), entry(base, '現金', 100), '架空の現金払い')
    const year = createYear(januaryUses(base))
    const first = entered(rebuild(year, [bookCard(year)], '2026-02-01'))
    const withCashbook: YearFile = { ...year, vouchers: [cashbook, ...first] }

    // カードの設定が読めないなどで、Aカードが設定に無い
    const again = rebuild(withCashbook, [], '2026-02-01')

    expect(again).toEqual(withCashbook.vouchers)
  })
})
