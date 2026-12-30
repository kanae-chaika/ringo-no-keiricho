import { describe, expect, it } from 'vitest'
import {
  buildCardJournal,
  buildCardRows,
  cardExampleUseDate,
  cardRowPosition,
  cardScheduleRejection,
  closingDayText,
  listCardPayments,
  parsePayDayInput,
  payDayText,
  payMonthText,
  summarizeCard,
} from '@core/ledger'
import type { BookCard, Card, CardUse, Voucher, YearFile } from '@core/model'
import { ACCOUNT, BOOK_CARD_ID, PRIVATE_CARD_ID, SUB_ACCOUNT, createSampleOffice, createSampleYear } from './fixtures/sampleBook'

// カードの画面とカードの設定に出すもの（core/ledger/cardPage.ts、要件定義.md 5.2・5.3）。
// 見本の帳簿（2024年度）の Aカード（月末締め・翌月27日払い）には 3/5 の利用（1,320円。4/30 に引き落としの伝票あり）、
// Bカード（帳簿にない口座）には 7/15 の利用（880円）と、入力途中の行（8/2）がある。

const CREATED_AT = '2024-01-10T09:00:00+09:00'

function cardOf(id: string): Card {
  const card = createSampleOffice().cards.find((item) => item.id === id)
  if (card === undefined) throw new Error(`カード ${id} が見本に無い`)
  return card
}

function bookCard(): BookCard {
  const card = cardOf(BOOK_CARD_ID)
  if (card.payFrom.type !== 'book') throw new Error('Aカードが帳簿にある口座のカードでない')
  return card as BookCard
}

function useOf(id: string, date: string | null, amount: number | null, payDate: string | null, patch: Partial<CardUse> = {}): CardUse {
  return {
    id,
    cardId: BOOK_CARD_ID,
    date,
    accountId: ACCOUNT.supplies,
    subAccountId: null,
    text: id,
    amount,
    payDate,
    payDateEdited: false,
    draft: false,
    businessPercent: null,
    ...patch,
    // 入力途中の行（draft: true）は、日付・科目・金額が null でもよい
  } as CardUse
}

// 引き落としの伝票（未払金 / Aカード ／ 普通預金 / A銀行）
function paymentVoucher(id: string, no: number, payDate: string, amount: number): Voucher {
  return {
    id,
    no,
    date: payDate,
    closing: false,
    kind: 'cardPayment',
    draft: false,
    origin: { cardId: BOOK_CARD_ID, payDate },
    lines: [
      {
        debit: { accountId: ACCOUNT.unpaid, accountName: '未払金', subAccountId: SUB_ACCOUNT.cardA, subAccountName: 'Aカード', amount },
        credit: { accountId: ACCOUNT.ordinaryDeposit, accountName: '普通預金', subAccountId: SUB_ACCOUNT.bankA, subAccountName: 'A銀行', amount },
        text: 'Aカード',
      },
    ],
    createdAt: CREATED_AT,
    enteredAt: CREATED_AT,
    businessPercent: null,
    updatedAt: CREATED_AT,
  }
}

function withUses(year: YearFile, uses: CardUse[], vouchers: Voucher[] = []): YearFile {
  return { ...year, cardUses: [...year.cardUses, ...uses], vouchers: [...year.vouchers, ...vouchers] }
}

describe('buildCardRows（カードの表の行）', () => {
  it('そのカードの利用だけを、科目の名前と、利用日の伝票の番号を付けて出す', () => {
    const rows = buildCardRows(createSampleYear(), cardOf(BOOK_CARD_ID), { type: 'all' })

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      no: 4,
      isDraft: false,
      date: '2024-03-05',
      accountName: '通信費',
      subAccountName: '電話',
      text: 'サーバー代',
      amount: 1320,
      payDate: '2024-04-30',
    })
  })

  it('日付順に並べ、日付の無い入力途中の行は最後にする。月で絞っても、日付の無い行は出す', () => {
    const year = withUses(createSampleYear(), [
      useOf('u_nodate000001', null, null, null, { draft: true, accountId: null }),
      useOf('u_june00000001', '2024-06-10', 500, '2024-07-29'),
      useOf('u_feb000000001', '2024-02-01', 300, '2024-03-27'),
    ])

    expect(buildCardRows(year, cardOf(BOOK_CARD_ID), { type: 'all' }).map((row) => row.date)).toEqual(['2024-02-01', '2024-03-05', '2024-06-10', null])
    expect(buildCardRows(year, cardOf(BOOK_CARD_ID), { type: 'month', month: 6 }).map((row) => row.date)).toEqual(['2024-06-10', null])
  })

  it('帳簿にない口座のカードの行は、引き落とし日を持たない。入力途中の行は番号が無い', () => {
    const rows = buildCardRows(createSampleYear(), cardOf(PRIVATE_CARD_ID), { type: 'all' })

    expect(rows.map((row) => [row.date, row.isDraft, row.no, row.payDate, row.accountName])).toEqual([
      ['2024-07-15', false, null, null, '消耗品費'],
      ['2024-08-02', true, null, null, ''],
    ])
    expect(cardRowPosition(rows, rows[1])).toBe(2)
  })
})

describe('listCardPayments（引き落としの予定）', () => {
  it('直近の済み1件と、今日より後の予定をすべて出す。引き落とし日が今日なら済み', () => {
    const year = withUses(
      createSampleYear(),
      [useOf('u_june00000001', '2024-06-10', 500, '2024-07-29'), useOf('u_june00000002', '2024-06-20', 700, '2024-07-29'), useOf('u_nov000000001', '2024-11-05', 900, '2024-12-27')],
      [paymentVoucher('v_pay000000001', 20, '2024-07-29', 1200), paymentVoucher('v_pay000000002', 21, '2024-12-27', 900)],
    )

    expect(listCardPayments(year, bookCard(), '2024-07-29').map((payment) => [payment.payDate, payment.amount, payment.isPaid, payment.uses])).toEqual([
      ['2024-07-29', 1200, true, { closingMonth: 6, count: 2 }],
      ['2024-12-27', 900, false, { closingMonth: 11, count: 1 }],
    ])
    // 7/28 の時点では、4/30 が直近の済み。7/29 と 12/27 は予定
    expect(listCardPayments(year, bookCard(), '2024-07-28').map((payment) => [payment.payDate, payment.isPaid])).toEqual([
      ['2024-04-30', true],
      ['2024-07-29', false],
      ['2024-12-27', false],
    ])
  })

  it('翌年に落ちる分（伝票がこの年度に無い）は、利用の合計を金額にする。入力途中の行は入れない', () => {
    const year = withUses(createSampleYear(), [
      useOf('u_dec000000001', '2024-12-01', 2200, '2025-01-27'),
      useOf('u_dec000000002', '2024-12-10', 800, '2025-01-27'),
      useOf('u_dec000000003', '2024-12-11', null, null, { draft: true }),
    ])

    expect(listCardPayments(year, bookCard(), '2024-12-12').at(-1)).toEqual({
      payDate: '2025-01-27',
      amount: 3000,
      isPaid: false,
      uses: { closingMonth: 12, count: 2 },
      cardUseIds: ['u_dec000000001', 'u_dec000000002'],
    })
  })

  it('伝票の金額が利用の合計と違う（前の年の利用の分を含む）ときは、利用の月と件数を出さない', () => {
    const year = withUses(createSampleYear(), [useOf('u_jan000000001', '2024-01-05', 400, '2024-01-29')], [paymentVoucher('v_pay000000003', 20, '2024-01-29', 5400)])

    expect(listCardPayments(year, bookCard(), '2024-01-10')[0]).toEqual({ payDate: '2024-01-29', amount: 5400, isPaid: false, uses: null, cardUseIds: ['u_jan000000001'] })
  })
})

describe('summarizeCard（見出しの数字）', () => {
  const year = withUses(createSampleYear(), [useOf('u_nov000000001', '2024-11-05', 900, '2024-12-27')], [
    {
      ...paymentVoucher('v_use000000001', 20, '2024-11-05', 900),
      kind: 'cardUse',
      origin: { cardUseId: 'u_nov000000001' },
      lines: [
        {
          debit: { accountId: ACCOUNT.supplies, accountName: '消耗品費', subAccountId: null, subAccountName: null, amount: 900 },
          credit: { accountId: ACCOUNT.unpaid, accountName: '未払金', subAccountId: SUB_ACCOUNT.cardA, subAccountName: 'Aカード', amount: 900 },
          text: '',
        },
      ],
    } as Voucher,
    paymentVoucher('v_pay000000002', 21, '2024-12-27', 900),
  ])

  it('利用の合計は期間の分、未払いの残高は今日の時点、次の引き落としは今日より後で最初の予定', () => {
    expect(summarizeCard(year, cardOf(BOOK_CARD_ID), { type: 'all' }, '2024-12-12')).toEqual({
      usageMonth: null,
      usage: 2220,
      unpaid: 900,
      nextPayment: { payDate: '2024-12-27', amount: 900 },
    })
    expect(summarizeCard(year, cardOf(BOOK_CARD_ID), { type: 'month', month: 11 }, '2024-12-12')).toMatchObject({ usageMonth: 11, usage: 900 })
  })

  it('利用の前の日は未払いが0、引き落としの日には未払いが0に戻り、次の引き落としは無い', () => {
    expect(summarizeCard(year, cardOf(BOOK_CARD_ID), { type: 'all' }, '2024-11-04')).toMatchObject({ unpaid: 0, nextPayment: { payDate: '2024-12-27', amount: 900 } })
    expect(summarizeCard(year, cardOf(BOOK_CARD_ID), { type: 'all' }, '2024-12-27')).toMatchObject({ unpaid: 0, nextPayment: null })
  })

  it('今日が年度の外なら、未払いの残高は年度の終わりの時点', () => {
    const carried = withUses(createSampleYear(), [useOf('u_dec000000001', '2024-12-01', 2200, '2025-01-27')], [
      {
        ...paymentVoucher('v_use000000002', 20, '2024-12-01', 2200),
        kind: 'cardUse',
        origin: { cardUseId: 'u_dec000000001' },
        lines: [
          {
            debit: { accountId: ACCOUNT.supplies, accountName: '消耗品費', subAccountId: null, subAccountName: null, amount: 2200 },
            credit: { accountId: ACCOUNT.unpaid, accountName: '未払金', subAccountId: SUB_ACCOUNT.cardA, subAccountName: 'Aカード', amount: 2200 },
            text: '',
          },
        ],
      } as Voucher,
    ])

    expect(summarizeCard(carried, cardOf(BOOK_CARD_ID), { type: 'all' }, '2026-12-25')).toMatchObject({ unpaid: 2200, nextPayment: null })
  })

  it('帳簿にない口座のカードは、未払いの残高と次の引き落としを持たない。入力途中の行は利用の合計に入れない', () => {
    expect(summarizeCard(createSampleYear(), cardOf(PRIVATE_CARD_ID), { type: 'all' }, '2024-12-12')).toEqual({ usageMonth: null, usage: 880, unpaid: null, nextPayment: null })
  })
})

describe('buildCardJournal（自動で作る仕訳）', () => {
  it('表に出ている行の、利用日の仕訳と引き落としの仕訳を日付順に出す。摘要は引き落としの仕訳だけ', () => {
    const year = createSampleYear()
    const card = cardOf(BOOK_CARD_ID)

    expect(buildCardJournal(year, card, buildCardRows(year, card, { type: 'all' })).map((row) => [row.date, row.debit, row.credit, row.text, row.cardUseId, row.payDate])).toEqual([
      ['2024-03-05', { name: '通信費 / 電話', amount: 1320 }, { name: '未払金 / Aカード', amount: 1320 }, '', 'u_2x6c1v9n4k8m', null],
      ['2024-04-30', { name: '未払金 / Aカード', amount: 1320 }, { name: '普通預金 / A銀行', amount: 1320 }, 'Aカード', null, '2024-04-30'],
    ])
    // 表に行が無い月は、仕訳も出さない
    expect(buildCardJournal(year, card, buildCardRows(year, card, { type: 'month', month: 5 }))).toEqual([])
  })
})

describe('締め日・支払日の書き方', () => {
  it('締め日の31は「月末」、支払日は「翌月27日」、31は「翌月末」', () => {
    expect([closingDayText(31), closingDayText(5)]).toEqual(['月末', '5日'])
    expect([payMonthText(0), payMonthText(1), payMonthText(2)]).toEqual(['当月', '翌月', '翌々月'])
    expect([
      payDayText({ payMonthOffset: 0, payDay: 27 }),
      payDayText({ payMonthOffset: 1, payDay: 27 }),
      payDayText({ payMonthOffset: 2, payDay: 27 }),
      payDayText({ payMonthOffset: 0, payDay: 31 }),
      payDayText({ payMonthOffset: 1, payDay: 31 }),
      payDayText({ payMonthOffset: 2, payDay: 31 }),
    ]).toEqual(['当月27日', '翌月27日', '翌々月27日', '当月末', '翌月末', '翌々月末'])
  })

  it('設定の例の利用日は今日。今日が年度の外なら、その年度の1月20日', () => {
    expect(cardExampleUseDate({ year: 2024 }, '2024-12-12')).toBe('2024-12-12')
    expect(cardExampleUseDate({ year: 2024 }, '2026-12-25')).toBe('2024-01-20')
  })
})

describe('parsePayDayInput・cardScheduleRejection（支払日の欄）', () => {
  it.each([
    ['1', 1],
    ['27', 27],
    ['31', 31],
    ['２７', 27],
    [' 5 ', 5],
  ])('「%s」は %i 日', (input, day) => {
    expect(parsePayDayInput(input)).toBe(day)
  })

  it.each(['', '0', '32', '1.5', '-1', '100', '月末'])('「%s」は読めない', (input) => {
    expect(parsePayDayInput(input)).toBeNull()
  })

  it('当月払いは、支払日が締め日より後でなければ断る。翌月・翌々月払いは断らない', () => {
    const schedule = { closingDay: 15, payDay: 15, holidayRule: 'next' } as const

    expect(cardScheduleRejection({ ...schedule, payMonthOffset: 0 })).toBe('payDayNotAfterClosing')
    expect(cardScheduleRejection({ ...schedule, payMonthOffset: 0, payDay: 16 })).toBeNull()
    expect(cardScheduleRejection({ ...schedule, payMonthOffset: 0, closingDay: 31, payDay: 31 })).toBe('payDayNotAfterClosing')
    expect(cardScheduleRejection({ ...schedule, payMonthOffset: 1 })).toBeNull()
    expect(cardScheduleRejection({ ...schedule, payMonthOffset: 2, payDay: 1 })).toBeNull()
    expect(cardScheduleRejection({ ...schedule, payMonthOffset: 1, payDay: 32 })).toBe('invalidPayDay')
  })
})
