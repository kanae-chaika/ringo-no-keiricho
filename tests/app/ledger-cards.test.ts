import { describe, expect, it, vi } from 'vitest'
import { countDraftRows, emptyCardRowInput, targetBalance } from '@core/ledger'
import type { CardRowInput, CardValues } from '@core/ledger'
import type { BookCard, CardUse, Voucher, YearFile } from '@core/model'
import type { LedgerStore } from '../../src/stores/ledger'
import { asClosedYear } from '../fixtures/closedYear'
import { BOOK_CARD_ID } from '../fixtures/sampleBook'
import { setupStore } from './support'
import { setupSampleLedger } from './transferLedger'

// カードの設定とカードの利用を、store の入口（changeCards・saveCardUse・deleteCardUse）で確かめる（要件定義.md 5.2・5.3、保存形式.md 3.4・4.4、order の AC5・AC6・AC9）。
// 帳簿は架空のもの（2026年）。「今日」は store に渡す時計で止める。
// 暦: 2026-02-27 は金曜、2026-04-10 は金曜、2026-04-27 は月曜、2027-01-27 は水曜（どれも祝日ではない）。

const YEAR = 2026

async function setupBook(today = '2026-01-25') {
  const { storage, store } = await setupStore({ now: () => new Date(`${today}T09:30:00+09:00`) })
  const created = await store.createLedger({ name: '架空の事業所', filing: 'blue', year: YEAR })
  if (!created.ok) throw new Error('帳簿を作れなかった')
  const opened = await store.openLedger(created.folder)
  if (!opened.ok) throw new Error('帳簿を開けなかった')
  return { storage, store, folder: created.folder }
}

function yearOf(store: LedgerStore): YearFile {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
}

function accountId(store: LedgerStore, name: string): string {
  const account = yearOf(store).accounts.find((item) => item.name === name)
  if (account === undefined) throw new Error(`勘定科目「${name}」がない`)
  return account.id
}

function unpaidSubAccounts(store: LedgerStore) {
  return yearOf(store).accounts.find((account) => account.role === 'unpaid')?.subAccounts ?? []
}

// 帳簿にある口座（普通預金）から落ちるカードの値。月末締め・翌月27日払い・次の平日
function bookValues(store: LedgerStore, name = 'Aカード', patch: Partial<Extract<CardValues, { closingDay: number }>> = {}): CardValues {
  return { name, payFrom: { type: 'book', accountId: accountId(store, '普通預金'), subAccountId: null }, closingDay: 31, payMonthOffset: 1, payDay: 27, holidayRule: 'next', ...patch }
}

function addCard(store: LedgerStore, values: CardValues): string {
  const result = store.changeCards({ type: 'add', values })
  if (!result.ok || result.addedCardId === null) throw new Error(`カードを足せなかった: ${JSON.stringify(result)}`)
  return result.addedCardId
}

function rowInput(store: LedgerStore, dateInput: string, accountName: string, amountInput: string, patch: Partial<CardRowInput> = {}): CardRowInput {
  return { ...emptyCardRowInput(), dateInput, accountId: accountId(store, accountName), text: `${accountName}の利用`, amountInput, ...patch }
}

function saveUse(store: LedgerStore, cardId: string, input: CardRowInput): CardUse {
  const result = store.saveCardUse({ cardUseId: null, cardId, input })
  if (!result.ok || result.cardUse === null) throw new Error(`利用を保存できなかった: ${JSON.stringify(result)}`)
  return result.cardUse
}

const vouchersOfKind = (store: LedgerStore, kind: Voucher['kind']): Voucher[] => yearOf(store).vouchers.filter((voucher) => voucher.kind === kind)

function unpaidBalance(store: LedgerStore, card: BookCard): number {
  const unpaid = yearOf(store).accounts.find((account) => account.role === 'unpaid')
  if (unpaid === undefined) throw new Error('未払金がない')
  return targetBalance(yearOf(store), { accountId: unpaid.id, subAccountId: card.unpaidSubAccountId, period: { type: 'all' } }).ending
}

function bookCardOf(store: LedgerStore, cardId: string): BookCard {
  const card = store.office.value?.cards.find((item) => item.id === cardId)
  if (card === undefined || card.payFrom.type !== 'book') throw new Error('帳簿にある口座のカードがない')
  return card as BookCard
}

describe('カードを足す・名前を変える（未払金の補助科目）', () => {
  it('保存すると、未払金の下にカードの名前の補助科目ができ、1回の取り消しで両方戻る', async () => {
    const { store } = await setupBook()

    const cardId = addCard(store, bookValues(store))

    const sub = unpaidSubAccounts(store).find((item) => item.name === 'Aカード')
    expect(sub).toMatchObject({ kana: '', opening: 0, visible: true })
    expect(bookCardOf(store, cardId).unpaidSubAccountId).toBe(sub?.id)
    expect(store.office.value?.accounts.find((account) => account.role === 'unpaid')?.subAccounts.map((item) => item.name)).toContain('Aカード')

    await store.undo()
    expect(store.office.value?.cards).toEqual([])
    expect(unpaidSubAccounts(store).map((item) => item.name)).not.toContain('Aカード')
    expect(store.canUndo.value).toBe(false)
  })

  it('同じ名前の、ほかのカードが使っていない補助科目があれば、それを使う。開始残高は変えない', async () => {
    const { store } = await setupBook()
    const unpaidId = yearOf(store).accounts.find((account) => account.role === 'unpaid')?.id ?? ''
    expect(store.changeAccounts({ type: 'addSubAccount', accountId: unpaidId, name: 'Aカード', kana: 'ACARD', opening: 5000 })).toEqual({ ok: true })
    const existing = unpaidSubAccounts(store).find((item) => item.name === 'Aカード')

    const cardId = addCard(store, bookValues(store))

    expect(bookCardOf(store, cardId).unpaidSubAccountId).toBe(existing?.id)
    expect(unpaidSubAccounts(store).filter((item) => item.name === 'Aカード')).toEqual([existing])
  })

  it('名前で断る。ほかのカードと重なると「補助科目」か「カード」の重なり、空・長すぎ・先頭が式の記号も断る', async () => {
    const { store } = await setupBook()
    addCard(store, bookValues(store))
    const before = { office: store.office.value, year: store.year.value }

    expect(store.changeCards({ type: 'add', values: bookValues(store) })).toEqual({ ok: false, reason: 'duplicateSubAccountName' })
    expect(store.changeCards({ type: 'add', values: { name: 'Aカード', payFrom: { type: 'private' } } })).toEqual({ ok: false, reason: 'duplicateCardName' })
    expect(store.changeCards({ type: 'add', values: bookValues(store, '') })).toEqual({ ok: false, reason: 'emptyName' })
    expect(store.changeCards({ type: 'add', values: bookValues(store, 'あ'.repeat(31)) })).toEqual({ ok: false, reason: 'nameTooLong' })
    expect(store.changeCards({ type: 'add', values: bookValues(store, '=カード') })).toEqual({ ok: false, reason: 'leadingFormulaSymbol' })
    expect({ office: store.office.value, year: store.year.value }).toEqual(before)
  })

  // カードの設定の画面が、支払日を断っている間に、名前の理由を出すために使う（保存はしない）
  it('checkCardChange は、帳簿に入れずに調べる。断る理由か null を返し、帳簿も取り消しも変えない', async () => {
    const { store } = await setupBook()
    const cardId = addCard(store, bookValues(store))
    const unpaidId = yearOf(store).accounts.find((account) => account.role === 'unpaid')?.id ?? ''
    expect(store.changeAccounts({ type: 'addSubAccount', accountId: unpaidId, name: '家賃', kana: '', opening: 0 })).toEqual({ ok: true })
    const before = { office: store.office.value, year: store.year.value }

    // ほかのカードとの重なり
    expect(store.checkCardChange({ type: 'add', values: bookValues(store) })).toBe('duplicateSubAccountName')
    expect(store.checkCardChange({ type: 'add', values: { name: 'Aカード', payFrom: { type: 'private' } } })).toBe('duplicateCardName')
    // 名前を変えると、別の未払金の補助科目と重なる
    expect(store.checkCardChange({ type: 'update', id: cardId, values: bookValues(store, '家賃') })).toBe('duplicateSubAccountName')
    // 断らない変更（足す・変える）でも、帳簿に入れない
    expect(store.checkCardChange({ type: 'add', values: bookValues(store, 'Cカード') })).toBeNull()
    expect(store.checkCardChange({ type: 'add', values: bookValues(store, '家賃') })).toBeNull()
    expect(store.checkCardChange({ type: 'update', id: cardId, values: bookValues(store, 'Dカード', { payDay: 10 }) })).toBeNull()

    expect(store.office.value).toBe(before.office)
    expect(store.year.value).toBe(before.year)
    // 取り消しの積み上げは増えていない（1回の取り消しで、補助科目「家賃」を足す前に戻る）
    store.undo()
    expect(unpaidSubAccounts(store).map((item) => item.name)).not.toContain('家賃')
    expect(store.office.value?.cards.map((card) => card.name)).toEqual(['Aカード'])
  })

  it('支払日で断る。1〜31でない日と、当月払いで締め日以前の日', async () => {
    const { store } = await setupBook()

    expect(store.changeCards({ type: 'add', values: bookValues(store, 'Aカード', { payDay: 32 }) })).toEqual({ ok: false, reason: 'invalidPayDay' })
    expect(store.changeCards({ type: 'add', values: bookValues(store, 'Aカード', { closingDay: 15, payMonthOffset: 0, payDay: 15 }) })).toEqual({ ok: false, reason: 'payDayNotAfterClosing' })
    expect(store.changeCards({ type: 'add', values: bookValues(store, 'Aカード', { closingDay: 15, payMonthOffset: 0, payDay: 31 }) }).ok).toBe(true)
  })

  it('カードの名前を変えると補助科目の名前も変わり、勘定科目の画面で補助科目の名前を変えるとカードの名前も変わる', async () => {
    const { store } = await setupBook()
    const cardId = addCard(store, bookValues(store))
    const subId = bookCardOf(store, cardId).unpaidSubAccountId

    expect(store.changeCards({ type: 'update', id: cardId, values: bookValues(store, 'Cカード') }).ok).toBe(true)
    expect(unpaidSubAccounts(store).find((item) => item.id === subId)?.name).toBe('Cカード')

    expect(store.changeAccounts({ type: 'rename', id: subId, name: 'Dカード' })).toEqual({ ok: true })
    expect(bookCardOf(store, cardId).name).toBe('Dカード')
    // 1回の取り消しで、補助科目の名前とカードの名前が両方戻る
    store.undo()
    expect(bookCardOf(store, cardId).name).toBe('Cカード')
    expect(unpaidSubAccounts(store).find((item) => item.id === subId)?.name).toBe('Cカード')
  })

  it('どのカードも使っていない未払金の補助科目と同じ名前には変えられない（duplicateSubAccountName）。帳簿は変えない', async () => {
    const { store } = await setupBook()
    const cardId = addCard(store, bookValues(store))
    const unpaidId = yearOf(store).accounts.find((account) => account.role === 'unpaid')?.id ?? ''
    expect(store.changeAccounts({ type: 'addSubAccount', accountId: unpaidId, name: 'Cカード', kana: '', opening: 0 })).toEqual({ ok: true })
    const before = { office: store.office.value, year: store.year.value }

    expect(store.changeCards({ type: 'update', id: cardId, values: bookValues(store, 'Cカード') })).toEqual({ ok: false, reason: 'duplicateSubAccountName' })

    expect({ office: store.office.value, year: store.year.value }).toEqual(before)
  })

  it('補助科目の名前を、帳簿にない口座のカードと同じ名前には変えられない', async () => {
    const { store } = await setupBook()
    const cardId = addCard(store, bookValues(store))
    addCard(store, { name: 'Bカード', payFrom: { type: 'private' } })

    expect(store.changeAccounts({ type: 'rename', id: bookCardOf(store, cardId).unpaidSubAccountId, name: 'Bカード' })).toEqual({ ok: false, reason: 'duplicateName' })
  })
})

describe('利用と引き落としの仕訳', () => {
  it('利用を3行入れると、利用日の仕訳が3本と、引き落とし日（2/27）の仕訳が1本でき、合計が一致する', async () => {
    const { store } = await setupBook()
    const cardId = addCard(store, bookValues(store))

    saveUse(store, cardId, rowInput(store, '1/6', '消耗品費', '3980'))
    saveUse(store, cardId, rowInput(store, '1/14', '新聞図書費', '3520'))
    saveUse(store, cardId, rowInput(store, '1/20', '通信費', '1320'))

    expect(vouchersOfKind(store, 'cardUse').map((voucher) => [voucher.date, voucher.lines[0].debit?.amount, voucher.lines[0].credit?.subAccountName])).toEqual([
      ['2026-01-06', 3980, 'Aカード'],
      ['2026-01-14', 3520, 'Aカード'],
      ['2026-01-20', 1320, 'Aカード'],
    ])
    const payments = vouchersOfKind(store, 'cardPayment')
    expect(payments).toHaveLength(1)
    expect(payments[0]).toMatchObject({ date: '2026-02-27', draft: false, origin: { cardId, payDate: '2026-02-27' } })
    expect(payments[0].lines).toEqual([
      {
        debit: expect.objectContaining({ accountName: '未払金', subAccountName: 'Aカード', amount: 8820 }),
        credit: expect.objectContaining({ accountName: '普通預金', amount: 8820 }),
        text: 'Aカードの引き落とし',
      },
    ])
    // 利用の合計と引き落としの合計が同じなので、未払金 / Aカード は0に戻る
    expect(unpaidBalance(store, bookCardOf(store, cardId))).toBe(0)
  })

  it('利用の保存は、1回の取り消しで、利用と仕訳が両方戻る。利用を消すと、仕訳も消える', async () => {
    const { store } = await setupBook()
    const cardId = addCard(store, bookValues(store))
    const first = saveUse(store, cardId, rowInput(store, '1/6', '消耗品費', '3980'))
    const second = saveUse(store, cardId, rowInput(store, '1/14', '新聞図書費', '3520'))

    store.undo()
    expect(yearOf(store).cardUses.map((use) => use.id)).toEqual([first.id])
    expect(vouchersOfKind(store, 'cardUse')).toHaveLength(1)
    expect(vouchersOfKind(store, 'cardPayment')[0].lines[0].debit?.amount).toBe(3980)
    store.redo()
    expect(yearOf(store).cardUses.map((use) => use.id)).toEqual([first.id, second.id])

    store.deleteCardUse(first.id)
    store.deleteCardUse(second.id)
    expect(yearOf(store).cardUses).toEqual([])
    expect(yearOf(store).vouchers).toEqual([])
  })

  it('帳簿にない口座のカードは、利用日の「経費 ／ 事業主借」の1本だけで、引き落としの仕訳を作らない', async () => {
    const { store } = await setupBook()
    const cardId = addCard(store, { name: 'Bカード', payFrom: { type: 'private' } })

    const use = saveUse(store, cardId, rowInput(store, '1/6', '消耗品費', '880'))

    expect(use).toMatchObject({ payDate: null, payDateEdited: false, draft: false })
    expect(yearOf(store).vouchers.map((voucher) => [voucher.kind, voucher.lines[0].debit?.accountName, voucher.lines[0].credit?.accountName])).toEqual([['cardUse', '消耗品費', '事業主借']])
  })

  it('個別に按分した利用は、利用日の仕訳だけを経費と事業主貸に分け、未払金と引き落としは全額のまま。その経費は按分一括に登録できない', async () => {
    const { store } = await setupBook()
    const cardId = addCard(store, bookValues(store))

    saveUse(store, cardId, rowInput(store, '1/6', '通信費', '10000', { businessPercentInput: '85' }))

    const [useVoucher] = vouchersOfKind(store, 'cardUse')
    expect(useVoucher.businessPercent).toBe(85)
    expect(useVoucher.lines.map((line) => [line.debit?.accountName, line.debit?.amount, line.credit?.accountName ?? null, line.credit?.amount ?? null])).toEqual([
      ['通信費', 8500, '未払金', 10000],
      ['事業主貸', 1500, null, null],
    ])
    expect(vouchersOfKind(store, 'cardPayment')[0].lines[0].debit?.amount).toBe(10000)
    expect(store.changeAllocations({ type: 'add', accountId: accountId(store, '通信費'), subAccountId: null, businessPercent: 50 })).toEqual({ ok: false, reason: 'individuallyAllocated' })
  })

  it('金額の無い入力途中の利用でも、割合を入れた経費は個別に按分した経費に数え、按分一括に登録できない', async () => {
    const { store } = await setupBook()
    const cardId = addCard(store, bookValues(store))

    const use = saveUse(store, cardId, rowInput(store, '1/6', '通信費', '', { businessPercentInput: '85' }))

    // 伝票の無い入力途中の利用なので、利用の側で見る
    expect(use).toMatchObject({ draft: true, amount: null, businessPercent: 85 })
    expect(vouchersOfKind(store, 'cardUse')).toEqual([])
    expect(store.changeAllocations({ type: 'add', accountId: accountId(store, '通信費'), subAccountId: null, businessPercent: 50 })).toEqual({ ok: false, reason: 'individuallyAllocated' })
  })

  it('按分一括に登録した経費は、カードの行で個別に按分できない（割合を入れても、按分しない利用になる）', async () => {
    const { store } = await setupBook()
    const cardId = addCard(store, bookValues(store))
    expect(store.changeAllocations({ type: 'add', accountId: accountId(store, '通信費'), subAccountId: null, businessPercent: 50 })).toEqual({ ok: true })

    const use = saveUse(store, cardId, rowInput(store, '1/6', '通信費', '10000', { businessPercentInput: '85' }))

    expect(use.businessPercent).toBeNull()
    expect(vouchersOfKind(store, 'cardUse')[0].lines).toHaveLength(1)
  })
})

describe('引き落とし日を手で修正する', () => {
  it('12/20 の利用に 1/27 と入れると、翌年の 1/27 になる。この年度には引き落としの仕訳を作らない', async () => {
    const { store } = await setupBook('2026-12-21')
    const cardId = addCard(store, bookValues(store))

    const use = saveUse(store, cardId, rowInput(store, '12/20', '消耗品費', '6400', { payDateInput: '1/27' }))

    expect(use).toMatchObject({ payDate: '2027-01-27', payDateEdited: true, draft: false })
    expect(vouchersOfKind(store, 'cardUse')).toHaveLength(1)
    expect(vouchersOfKind(store, 'cardPayment')).toEqual([])
  })

  it('利用日から6か月を超える日（利用日より前の月日を含む）は、入力途中の行にして、仕訳を作らない', async () => {
    const { store } = await setupBook()
    const cardId = addCard(store, bookValues(store))

    const use = saveUse(store, cardId, rowInput(store, '3/20', '消耗品費', '6400', { payDateInput: '3/19' }))

    expect(use).toMatchObject({ payDate: null, payDateEdited: true, draft: true })
    expect(yearOf(store).vouchers).toEqual([])
  })

  it('手で入れた日を空に戻す（null にする）と、自動で計算した日に戻り、payDateEdited は偽になる', async () => {
    const { store } = await setupBook()
    const cardId = addCard(store, bookValues(store))
    const use = saveUse(store, cardId, rowInput(store, '1/6', '消耗品費', '3980', { payDateInput: '3/2' }))
    expect(use).toMatchObject({ payDate: '2026-03-02', payDateEdited: true })

    const result = store.saveCardUse({ cardUseId: use.id, cardId, input: rowInput(store, '1/6', '消耗品費', '3980') })

    expect(result).toMatchObject({ ok: true, cardUse: { id: use.id, payDate: '2026-02-27', payDateEdited: false } })
    expect(vouchersOfKind(store, 'cardPayment').map((voucher) => voucher.date)).toEqual(['2026-02-27'])
  })
})

describe('締め日・支払日・口座を変える', () => {
  it.each(['2026-03-10', '2026-02-27'])('月末締めに変えても、今日（%s）以前の引き落としに未来の利用を足さない', async (today) => {
    const { store } = await setupBook(today)
    const id = addCard(store, bookValues(store, 'Aカード', { closingDay: 15 }))
    saveUse(store, id, rowInput(store, '1/10', '消耗品費', '1000'))
    saveUse(store, id, rowInput(store, '1/20', '消耗品費', '2000'))
    saveUse(store, id, rowInput(store, '2/20', '消耗品費', '3000'))
    const dates = () => yearOf(store).cardUses.map((use) => use.payDate)
    expect(dates()).toEqual(['2026-02-27', '2026-03-27', '2026-04-27'])

    expect(store.changeCards({ type: 'update', id, values: bookValues(store) }).ok).toBe(true)

    expect(vouchersOfKind(store, 'cardPayment').map((v) => [v.date, v.lines[0].debit?.amount]).sort()).toEqual([
      ['2026-02-27', 1000],
      ['2026-03-27', 5000],
    ])
    expect(dates()).toEqual(['2026-02-27', '2026-03-27', '2026-03-27'])
  })

  it('済んだ引き落とし（今日以前）の仕訳は変えず、今日より後で手で修正していない行だけを計算し直す', async () => {
    const { store } = await setupBook('2026-03-10')
    const cardId = addCard(store, bookValues(store))
    saveUse(store, cardId, rowInput(store, '1/6', '消耗品費', '3980'))
    saveUse(store, cardId, rowInput(store, '3/1', '通信費', '1320'))
    const edited = saveUse(store, cardId, rowInput(store, '3/2', '新聞図書費', '500', { payDateInput: '5/1' }))
    const paidBefore = vouchersOfKind(store, 'cardPayment').find((voucher) => voucher.date === '2026-02-27')
    const usesBefore = vouchersOfKind(store, 'cardUse')

    const cashId = accountId(store, '現金')
    const result = store.changeCards({ type: 'update', id: cardId, values: bookValues(store, 'Aカード', { payFrom: { type: 'book', accountId: cashId, subAccountId: null }, payDay: 10 }) })

    expect(result.ok).toBe(true)
    const payments = vouchersOfKind(store, 'cardPayment')
    // 2/27 の伝票は、番号・日付・金額・口座とも、同じ伝票のまま
    expect(payments.find((voucher) => voucher.date === '2026-02-27')).toBe(paidBefore)
    // 3/1 の利用は 4/27 → 4/10 になり、口座は新しい口座。手で修正した 5/1 の行は日を変えず、口座だけ新しくなる
    expect(payments.map((voucher) => [voucher.date, voucher.lines[0].credit?.accountName, voucher.lines[0].debit?.amount]).sort()).toEqual([
      ['2026-02-27', '普通預金', 3980],
      ['2026-04-10', '現金', 1320],
      ['2026-05-01', '現金', 500],
    ])
    expect(yearOf(store).cardUses.map((use) => use.payDate)).toEqual(['2026-02-27', '2026-04-10', '2026-05-01'])
    expect(yearOf(store).cardUses.find((use) => use.id === edited.id)?.payDateEdited).toBe(true)
    // 利用日の仕訳は変わらない
    expect(vouchersOfKind(store, 'cardUse')).toEqual(usesBefore)
  })

  describe('設定を変えたあとに、済んだ引き落としの利用の行を直す（保存形式.md 4.4「入力したときの締め日・支払日から計算して保存する」）', () => {
    // 今日は 2026-03-10。1/6 の利用は 2/27 に引き落とし済み。そのあと、支払日を10日に、口座を現金に変える
    async function setupChanged() {
      const { store } = await setupBook('2026-03-10')
      const cardId = addCard(store, bookValues(store))
      const use = saveUse(store, cardId, rowInput(store, '1/6', '消耗品費', '3980'))
      const changed = store.changeCards({ type: 'update', id: cardId, values: bookValues(store, 'Aカード', { payFrom: { type: 'book', accountId: accountId(store, '現金'), subAccountId: null }, payDay: 10 }) })
      expect(changed.ok).toBe(true)
      const [paidBefore] = vouchersOfKind(store, 'cardPayment')
      expect(paidBefore).toMatchObject({ date: '2026-02-27', lines: [{ credit: { accountName: '普通預金' } }] })
      return { store, cardId, use, paidBefore }
    }

    it('摘要だけを直しても、引き落とし日は 2/27 のままで、引き落としの伝票（ID・番号・日付・口座）も変わらない', async () => {
      const { store, cardId, use, paidBefore } = await setupChanged()

      const result = store.saveCardUse({ cardUseId: use.id, cardId, input: rowInput(store, '1/6', '消耗品費', '3980', { text: 'インク（訂正）' }) })

      expect(result).toMatchObject({ ok: true, cardUse: { id: use.id, text: 'インク（訂正）', payDate: '2026-02-27', payDateEdited: false } })
      expect(vouchersOfKind(store, 'cardPayment')).toEqual([paidBefore])
    })

    it('金額と勘定科目を直しても、引き落とし日と、引き落としの伝票の ID・番号・日付・口座は変わらず、金額だけが変わる', async () => {
      const { store, cardId, use, paidBefore } = await setupChanged()

      const result = store.saveCardUse({ cardUseId: use.id, cardId, input: rowInput(store, '1/6', '通信費', '4000') })

      expect(result).toMatchObject({ ok: true, cardUse: { id: use.id, payDate: '2026-02-27' } })
      const payments = vouchersOfKind(store, 'cardPayment')
      expect(payments).toHaveLength(1)
      expect(payments[0]).toMatchObject({ id: paidBefore.id, no: paidBefore.no, date: '2026-02-27', lines: [{ debit: { amount: 4000 }, credit: { accountName: '普通預金', amount: 4000 } }] })
    })

    it('利用日を直した行は、今の設定で計算し直す（1/7 の利用は 2/10）', async () => {
      const { store, cardId, use } = await setupChanged()

      const result = store.saveCardUse({ cardUseId: use.id, cardId, input: rowInput(store, '1/7', '消耗品費', '3980') })

      expect(result).toMatchObject({ ok: true, cardUse: { id: use.id, payDate: '2026-02-10', payDateEdited: false } })
      expect(vouchersOfKind(store, 'cardPayment').map((voucher) => [voucher.date, voucher.lines[0].credit?.accountName])).toEqual([['2026-02-10', '現金']])
    })
  })

  it('利用のあるカードは、帳簿にある口座と帳簿にない口座を切り替えられない。利用が無ければ切り替えられ、使っていない補助科目は消える', async () => {
    const { store } = await setupBook()
    const cardId = addCard(store, bookValues(store))
    const use = saveUse(store, cardId, rowInput(store, '1/6', '消耗品費', '3980'))

    expect(store.changeCards({ type: 'update', id: cardId, values: { name: 'Aカード', payFrom: { type: 'private' } } })).toEqual({ ok: false, reason: 'payFromTypeFixed' })

    store.deleteCardUse(use.id)
    expect(store.changeCards({ type: 'update', id: cardId, values: { name: 'Aカード', payFrom: { type: 'private' } } }).ok).toBe(true)
    expect(store.office.value?.cards[0]).toMatchObject({ unpaidSubAccountId: null, payFrom: { type: 'private' }, closingDay: null })
    expect(unpaidSubAccounts(store).map((item) => item.name)).not.toContain('Aカード')
  })
})

describe('カードを削除する', () => {
  it('仕訳で使っているカードは削除できない', async () => {
    const { store } = await setupBook()
    const cardId = addCard(store, bookValues(store))
    saveUse(store, cardId, rowInput(store, '1/6', '消耗品費', '3980'))

    expect(store.changeCards({ type: 'delete', id: cardId })).toEqual({ ok: false, reason: 'usedInVouchers' })
    expect(store.office.value?.cards).toHaveLength(1)
  })

  it('入力途中の行だけがあるカードも削除できない（利用が残って、カードだけが消えないように）', async () => {
    const { store } = await setupBook()
    const cardId = addCard(store, bookValues(store))
    saveUse(store, cardId, { ...emptyCardRowInput(), dateInput: '1/6' })

    expect(store.changeCards({ type: 'delete', id: cardId })).toEqual({ ok: false, reason: 'usedInVouchers' })
  })

  it('使っていないカードを削除すると、開始残高が0円で使っていない補助科目も消え、1回の取り消しで両方戻る', async () => {
    const { store } = await setupBook()
    const cardId = addCard(store, bookValues(store))

    expect(store.changeCards({ type: 'delete', id: cardId })).toEqual({ ok: true, addedCardId: null })
    expect(store.office.value?.cards).toEqual([])
    expect(unpaidSubAccounts(store).map((item) => item.name)).not.toContain('Aカード')

    store.undo()
    expect(store.office.value?.cards.map((card) => card.id)).toEqual([cardId])
    expect(unpaidSubAccounts(store).map((item) => item.name)).toContain('Aカード')
  })

  it('開始残高が0円でない補助科目は、カードを削除しても残す', async () => {
    const { store } = await setupBook()
    const cardId = addCard(store, bookValues(store))
    expect(store.changeAccounts({ type: 'setOpening', id: bookCardOf(store, cardId).unpaidSubAccountId, opening: 1200 })).toEqual({ ok: true })

    expect(store.changeCards({ type: 'delete', id: cardId }).ok).toBe(true)
    expect(unpaidSubAccounts(store).find((item) => item.name === 'Aカード')?.opening).toBe(1200)
  })

  it('開始残高が0円でも、ほかの伝票で使っている補助科目は、カードを削除しても残す。伝票も変えない', async () => {
    const { store } = await setupBook()
    const unpaidId = accountId(store, '未払金')
    expect(store.changeAccounts({ type: 'addSubAccount', accountId: unpaidId, name: 'Aカード', kana: '', opening: 0 })).toEqual({ ok: true })
    const sub = unpaidSubAccounts(store).find((item) => item.name === 'Aカード')
    if (sub === undefined) throw new Error('補助科目を足せなかった')
    const entry = (id: string, subAccountId: string | null) => ({ accountId: id, subAccountId, amountInput: '1000', isAutoFilled: false, isSavedBlank: false })
    const transfer = store.saveTransferVoucher({
      voucherId: null,
      input: { dateInput: '1/10', isClosing: false, lines: [{ debit: entry(accountId(store, '消耗品費'), null), credit: entry(unpaidId, sub.id), text: '架空の振替', isSaved: false }] },
    })
    if (transfer === null) throw new Error('振替伝票を保存できなかった')
    const cardId = addCard(store, bookValues(store))
    expect(bookCardOf(store, cardId).unpaidSubAccountId).toBe(sub.id)

    expect(store.changeCards({ type: 'delete', id: cardId })).toEqual({ ok: true, addedCardId: null })

    expect(store.office.value?.cards).toEqual([])
    expect(unpaidSubAccounts(store).find((item) => item.id === sub.id)).toEqual(sub)
    expect(yearOf(store).vouchers.find((voucher) => voucher.id === transfer.id)).toEqual(transfer)
  })
})

describe('入力途中のカードの行', () => {
  it('そろっていない行は入力途中の利用として残り、仕訳を作らず、入力途中の行の件数に入る。年度は確定できない', async () => {
    const { store } = await setupBook()
    const cardId = addCard(store, bookValues(store))

    const draft = saveUse(store, cardId, { ...emptyCardRowInput(), dateInput: '1/6', text: '架空の書きかけ' })

    expect(draft).toMatchObject({ draft: true, date: '2026-01-06', accountId: null, amount: null })
    expect(yearOf(store).vouchers).toEqual([])
    expect(countDraftRows(yearOf(store))).toBe(1)
    expect(await store.closeYear()).toEqual({ ok: false, reason: 'drafts' })
    expect(yearOf(store).status).toBe('open')
  })

  it('入力途中の行の割合は 0・100 でも保存でき、開き直しても読める', async () => {
    const { store, folder } = await setupBook()
    const cardId = addCard(store, bookValues(store))
    const draft = saveUse(store, cardId, rowInput(store, '1/6', '通信費', '10000', { businessPercentInput: '100' }))
    expect(draft).toMatchObject({ draft: true, businessPercent: 100 })
    await store.flushSaves()

    const reopened = await store.openLedger(folder)

    expect(reopened.ok).toBe(true)
    expect(yearOf(store).cardUses).toEqual([draft])
  })

  it('入力途中の行を空にして保存すると、利用を消す', async () => {
    const { store } = await setupBook()
    const cardId = addCard(store, bookValues(store))
    const draft = saveUse(store, cardId, { ...emptyCardRowInput(), dateInput: '1/6' })

    expect(store.saveCardUse({ cardUseId: draft.id, cardId, input: emptyCardRowInput() })).toEqual({ ok: true, cardUse: null })
    expect(yearOf(store).cardUses).toEqual([])
  })

  // 出納帳と同じ扱い（要件定義.md 4章「番号のある行は、訂正の履歴があるので残す」、5.10）
  it.each<[string, Partial<CardRowInput>, string | null]>([
    ['全部の欄', {}, null],
    ['利用日のほかの欄', { dateInput: '1/6' }, '2026-01-06'],
  ])('帳簿に入っていた利用の%sを空にして保存すると、利用は入力途中の行として残り、仕訳だけが消える。1回の取り消しで戻る', async (_name, patch, date) => {
    const { store } = await setupBook()
    const cardId = addCard(store, bookValues(store))
    const kept = saveUse(store, cardId, rowInput(store, '1/14', '新聞図書費', '3520'))
    const cleared = saveUse(store, cardId, rowInput(store, '1/6', '消耗品費', '3980'))
    const before = yearOf(store)

    const result = store.saveCardUse({ cardUseId: cleared.id, cardId, input: { ...emptyCardRowInput(), ...patch } })

    expect(result).toMatchObject({ ok: true, cardUse: { id: cleared.id, draft: true, date, accountId: null, amount: null } })
    expect(yearOf(store).cardUses.map((use) => [use.id, use.draft])).toEqual([[kept.id, false], [cleared.id, true]])
    expect(countDraftRows(yearOf(store))).toBe(1)
    // 利用日の伝票は消え、引き落としは残った利用の分だけになる
    expect(vouchersOfKind(store, 'cardUse').map((voucher) => voucher.origin)).toEqual([{ cardUseId: kept.id }])
    expect(vouchersOfKind(store, 'cardPayment').map((voucher) => voucher.lines[0].debit?.amount)).toEqual([3520])

    store.undo()
    expect(yearOf(store).cardUses).toEqual(before.cardUses)
    expect(yearOf(store).vouchers).toEqual(before.vouchers)
  })
})

describe('確定した年度', () => {
  it('カードの設定・利用の保存・削除・取り消し・やり直しのどれも、帳簿を変えず、ファイルに書かない', async () => {
    const { storage, store } = await setupSampleLedger({ editYear: (year) => asClosedYear({ ...year, cardUses: year.cardUses.filter((use) => !use.draft) }, '2024-12-31T23:00:00+09:00') })
    const saveText = vi.spyOn(storage, 'saveText')
    const before = { office: store.office.value, year: store.year.value }
    const use = yearOf(store).cardUses[0]
    const input: CardRowInput = { ...emptyCardRowInput(), dateInput: '3/5', accountId: use.accountId, subAccountId: use.subAccountId, text: '架空の書き換え', amountInput: '9999' }

    expect(store.changeCards({ type: 'add', values: { name: 'Cカード', payFrom: { type: 'private' } } })).toEqual({ ok: false, reason: 'closedYear' })
    expect(store.changeCards({ type: 'delete', id: BOOK_CARD_ID })).toEqual({ ok: false, reason: 'closedYear' })
    expect(store.saveCardUse({ cardUseId: use.id, cardId: use.cardId, input })).toEqual({ ok: false, reason: 'closedYear' })
    expect(store.saveCardUse({ cardUseId: null, cardId: use.cardId, input })).toEqual({ ok: false, reason: 'closedYear' })
    store.deleteCardUse(use.id)
    store.undo()
    store.redo()
    await store.flushSaves()

    expect({ office: store.office.value, year: store.year.value }).toEqual(before)
    expect(saveText).not.toHaveBeenCalled()
  })
})
