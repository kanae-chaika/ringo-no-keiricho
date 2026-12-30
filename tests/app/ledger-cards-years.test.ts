import { describe, expect, it } from 'vitest'
import { MAX_AMOUNT, serializeOfficeFile } from '@core/io'
import { emptyCardRowInput, targetBalance } from '@core/ledger'
import type { CardRowInput, CardValues } from '@core/ledger'
import type { CardUse, Voucher, YearFile } from '@core/model'
import type { LedgerStorage } from '../../src/storage/types'
import type { LedgerStore } from '../../src/stores/ledger'
import { backupDirOf, createBackupStorage, fileNamesIn } from './backups'
import { createTestStorage, setupStore, steppingClock } from './support'
import { OFFICE_FILE, closeYearFile, readOfficeIn, readYearIn, writeYearIn, yearFileOf } from './yearsPage'

// カードの仕訳が、年をまたぐとき・確定と解除・「この時点に戻す」のあとも、二重にならず消えないこと（order の AC6・AC9、人の回答1・4）。
// 帳簿は架空のもの（2026年と、その翌年の2027年）。
// 暦: 2026-02-27 は金曜、2027-01-27 は水曜（どちらも祝日ではない）。

const YEAR = 2026

// 呼ぶたびに1分進む時計（保存のたびに savedAt が変わり、バックアップのファイルの名前が重ならない）。日付は変わらない
async function setupBook(storage: LedgerStorage, today: string) {
  const { store } = await setupStore({ storage, now: steppingClock(new Date(`${today}T09:30:00+09:00`)).now })
  const created = await store.createLedger({ name: '架空の事業所', filing: 'blue', year: YEAR })
  if (!created.ok) throw new Error('帳簿を作れなかった')
  await open(store, created.folder)
  return { store, folder: created.folder }
}

async function open(store: LedgerStore, folder: string): Promise<void> {
  const opened = await store.openLedger(folder)
  if (!opened.ok) throw new Error(`帳簿を開けなかった: ${JSON.stringify(opened)}`)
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

function addCard(store: LedgerStore, name: string): string {
  const values: CardValues = { name, payFrom: { type: 'book', accountId: accountId(store, '普通預金'), subAccountId: null }, closingDay: 31, payMonthOffset: 1, payDay: 27, holidayRule: 'next' }
  const result = store.changeCards({ type: 'add', values })
  if (!result.ok || result.addedCardId === null) throw new Error(`カードを足せなかった: ${JSON.stringify(result)}`)
  return result.addedCardId
}

function rowInput(store: LedgerStore, dateInput: string, amountInput: string, patch: Partial<CardRowInput> = {}): CardRowInput {
  return { ...emptyCardRowInput(), dateInput, accountId: accountId(store, '消耗品費'), text: '架空の利用', amountInput, ...patch }
}

function saveUse(store: LedgerStore, cardId: string, input: CardRowInput, cardUseId: string | null = null): CardUse {
  const result = store.saveCardUse({ cardUseId, cardId, input })
  if (!result.ok || result.cardUse === null) throw new Error(`利用を保存できなかった: ${JSON.stringify(result)}`)
  return result.cardUse
}

const vouchersOfKind = (store: LedgerStore, kind: Voucher['kind']): Voucher[] => yearOf(store).vouchers.filter((voucher) => voucher.kind === kind)
const kindCounts = (store: LedgerStore): [number, number] => [vouchersOfKind(store, 'cardUse').length, vouchersOfKind(store, 'cardPayment').length]

// 未払金 / カード の、年度の開始残高と終了残高
function unpaidBalance(store: LedgerStore, cardId: string): { opening: number; ending: number } {
  const unpaid = yearOf(store).accounts.find((account) => account.role === 'unpaid')
  const card = store.office.value?.cards.find((item) => item.id === cardId)
  if (unpaid === undefined || card === undefined || card.unpaidSubAccountId === null) throw new Error('未払金かカードがない')
  const { opening, ending } = targetBalance(yearOf(store), { accountId: unpaid.id, subAccountId: card.unpaidSubAccountId, period: { type: 'all' } })
  return { opening, ending }
}

// 12/20 に 6,400 円の利用（引き落としは翌年の 1/27）を入れた 2026年の帳簿と、そこから作った 2027年の帳簿
async function setupTwoYears(today = '2026-12-21') {
  const storage = createTestStorage()
  const { store, folder } = await setupBook(storage, today)
  const cardId = addCard(store, 'Aカード')
  const use = saveUse(store, cardId, rowInput(store, '12/20', '6400'))
  await store.flushSaves()
  const next = await store.createNextYear()
  if (!next.ok) throw new Error(`翌年を作れなかった: ${JSON.stringify(next)}`)
  return { storage, store, folder, nextFolder: next.folder, cardId, use }
}

describe('年をまたぐ引き落とし', () => {
  it('前年の利用が消えたら、同日の引き落としに当年の分だけ残す', async () => {
    const { store, folder, nextFolder, cardId, use } = await setupTwoYears()
    await open(store, nextFolder)
    saveUse(store, cardId, rowInput(store, '1/5', '1000', { payDateInput: '1/27' }))
    await store.flushSaves()
    expect(vouchersOfKind(store, 'cardPayment')[0].lines[0].debit?.amount).toBe(7400)

    await open(store, folder)
    store.deleteCardUse(use.id)
    await store.flushSaves()
    await open(store, nextFolder)

    expect(vouchersOfKind(store, 'cardPayment').map((v) => [v.date, v.lines[0].debit?.amount])).toEqual([['2027-01-27', 1000]])
    expect(unpaidBalance(store, cardId)).toEqual({ opening: 0, ending: 0 })
  })

  it('12/20 の利用（1/27 払い）は、その年には引き落としの仕訳を作らず、翌年を作ると、翌年に 1/27 の仕訳が1本できる', async () => {
    const { store, nextFolder, cardId, use } = await setupTwoYears()
    expect(use.payDate).toBe('2027-01-27')
    expect(kindCounts(store)).toEqual([1, 0])

    await open(store, nextFolder)

    expect(yearOf(store).year).toBe(2027)
    expect(yearOf(store).cardUses).toEqual([])
    const payments = vouchersOfKind(store, 'cardPayment')
    expect(payments).toHaveLength(1)
    expect(payments[0]).toMatchObject({ no: 1, date: '2027-01-27', draft: false, origin: { cardId, payDate: '2027-01-27' } })
    expect(payments[0].lines[0]).toMatchObject({ debit: { accountName: '未払金', subAccountName: 'Aカード', amount: 6400 }, credit: { accountName: '普通預金', amount: 6400 }, text: 'Aカードの引き落とし' })
    // 翌年の 未払金 / Aカード は、開始残高 6,400 が引き落としで0になる
    expect(unpaidBalance(store, cardId)).toEqual({ opening: 6400, ending: 0 })
  })

  it('翌年を開き直しても、中身が同じなら、伝票（番号・日時）と履歴と revision は変わらない', async () => {
    const { store, folder, nextFolder } = await setupTwoYears()
    await open(store, nextFolder)
    await store.flushSaves()
    const before = yearOf(store)

    await open(store, folder)
    await open(store, nextFolder)

    expect(yearOf(store).vouchers).toEqual(before.vouchers)
    expect(yearOf(store).history).toEqual(before.history)
    expect(yearOf(store).revision).toBe(before.revision)
  })

  it('前の年で利用の金額を変えてから翌年を開くと、同じ伝票（ID・番号）の金額が変わり、伝票は増えない', async () => {
    const { store, folder, nextFolder, cardId, use } = await setupTwoYears()
    await open(store, nextFolder)
    const [before] = vouchersOfKind(store, 'cardPayment')

    await open(store, folder)
    saveUse(store, cardId, rowInput(store, '12/20', '7000'), use.id)
    await store.flushSaves()
    await open(store, nextFolder)

    const payments = vouchersOfKind(store, 'cardPayment')
    expect(payments.map((voucher) => [voucher.id, voucher.no, voucher.lines[0].debit?.amount])).toEqual([[before.id, before.no, 7000]])
    expect(unpaidBalance(store, cardId)).toEqual({ opening: 7000, ending: 0 })
  })

  it('翌年の利用が同じ日に落ちるときは、前の年の分と1本にまとまる。翌年の利用を消すと、前の年の分だけに戻る', async () => {
    const { store, nextFolder, cardId } = await setupTwoYears()
    await open(store, nextFolder)

    const use = saveUse(store, cardId, rowInput(store, '1/5', '1000', { payDateInput: '1/27' }))

    expect(vouchersOfKind(store, 'cardPayment').map((voucher) => [voucher.date, voucher.lines[0].debit?.amount])).toEqual([['2027-01-27', 7400]])
    expect(unpaidBalance(store, cardId).ending).toBe(0)

    store.deleteCardUse(use.id)
    expect(vouchersOfKind(store, 'cardPayment').map((voucher) => [voucher.date, voucher.lines[0].debit?.amount])).toEqual([['2027-01-27', 6400]])
  })

  it('翌年を作ったあとに前の年で足したカードは、同じ ID で翌年の設定に足され、その引き落としの仕訳もできる', async () => {
    const { store, folder, nextFolder } = await setupTwoYears()
    await open(store, folder)
    const addedId = addCard(store, 'Cカード')
    saveUse(store, addedId, rowInput(store, '12/22', '2500'))
    await store.flushSaves()

    await open(store, nextFolder)

    expect(store.office.value?.cards.map((card) => [card.id, card.name])).toContainEqual([addedId, 'Cカード'])
    expect(vouchersOfKind(store, 'cardPayment').map((voucher) => [voucher.origin, voucher.lines[0].debit?.amount])).toContainEqual([{ cardId: addedId, payDate: '2027-01-27' }, 2500])
    expect(unpaidBalance(store, addedId)).toEqual({ opening: 2500, ending: 0 })
  })

  it('翌年にこの年の利用が無くても、年をまたぐ引き落としのあるカードは、帳簿にある口座と帳簿にない口座を切り替えられず、削除もできない', async () => {
    const { store, nextFolder, cardId } = await setupTwoYears()
    await open(store, nextFolder)
    expect(yearOf(store).cardUses).toEqual([])
    const before = { office: store.office.value, year: store.year.value }

    expect(store.changeCards({ type: 'update', id: cardId, values: { name: 'Aカード', payFrom: { type: 'private' } } })).toEqual({ ok: false, reason: 'payFromTypeFixed' })
    expect(store.changeCards({ type: 'delete', id: cardId })).toEqual({ ok: false, reason: 'usedInVouchers' })
    expect({ office: store.office.value, year: store.year.value }).toEqual(before)
  })

  it('翌年が確定済みのときは、前の年を変えても、翌年の開始残高も引き落としの仕訳も変えない', async () => {
    const { storage, store, folder, nextFolder, cardId, use } = await setupTwoYears()
    await open(store, nextFolder)
    await store.flushSaves()
    await open(store, folder)
    await closeYearFile(storage, nextFolder, yearFileOf(2027), '2027-12-31T23:00:00+09:00')
    saveUse(store, cardId, rowInput(store, '12/20', '7000'), use.id)
    await store.flushSaves()

    await open(store, nextFolder)

    expect(yearOf(store).status).toBe('closed')
    expect(vouchersOfKind(store, 'cardPayment').map((voucher) => voucher.lines[0].debit?.amount)).toEqual([6400])
    expect(unpaidBalance(store, cardId).opening).toBe(6400)
  })
})

// 翌年の引き落としを変えない場合と、fixed の年の窓の答え（人の回答4・5）。
// どれも、翌年を一度開いて 6,400 円の引き落としができたあとに、前の年の利用を 7,000 円に変えてから、翌年を開き直す。
describe('翌年の引き落としを合わせる・合わせない', () => {
  const NEXT_FILE = yearFileOf(YEAR + 1)
  const PREVIOUS_FILE = yearFileOf(YEAR)

  // 翌年を一度開いて保存し、前の年の利用を 7,000 円に変える。最後は前の年を開いたまま
  async function setupChangedPrevious(today?: string) {
    const two = await setupTwoYears(today)
    await open(two.store, two.nextFolder)
    await two.store.flushSaves()
    await open(two.store, two.folder)
    saveUse(two.store, two.cardId, rowInput(two.store, '12/20', '7000'), two.use.id)
    await two.store.flushSaves()
    return two
  }

  // 保存先の翌年のファイルを書き換える（画面は通さない）
  async function editNextYear(storage: LedgerStorage, nextFolder: string, edit: (year: YearFile) => YearFile): Promise<void> {
    const year = await readYearIn(storage, nextFolder, NEXT_FILE)
    await writeYearIn(storage, nextFolder, NEXT_FILE, { ...edit(year), revision: year.revision + 1 })
  }

  const paymentAmounts = (store: LedgerStore): (number | null | undefined)[] => vouchersOfKind(store, 'cardPayment').map((voucher) => voucher.lines[0].debit?.amount)

  it.each([
    ['その年の帳簿のファイル', PREVIOUS_FILE],
    ['office.json', 'office.json'],
  ])('前の年の%sが読めないときは、翌年の開始残高も引き落としの仕訳も変えない', async (_label, fileName) => {
    const { storage, store, folder, nextFolder, cardId } = await setupChangedPrevious()
    await storage.saveText(folder, fileName, '{ 壊れた中身', 'd_aaaaaaaaaaaa')

    await open(store, nextFolder)

    expect(paymentAmounts(store)).toEqual([6400])
    expect(unpaidBalance(store, cardId)).toEqual({ opening: 6400, ending: 0 })
  })

  it('前の年の帳簿が見つからないときは、翌年の開始残高も引き落としの仕訳も変えない', async () => {
    const { storage, store, nextFolder, cardId } = await setupChangedPrevious()
    const lost = `../無くなった場所/${YEAR}_架空の事業所.keiricho`
    await editNextYear(storage, nextFolder, (year) => ({ ...year, opening: { ...year.opening, from: `${lost}/${PREVIOUS_FILE}` } }))
    // 年度の一覧にある前の年の場所も、無くなった場所にする（一覧の場所で読めると、つながるため）
    const office = await readOfficeIn(storage, nextFolder)
    const years = office.years.map((row) => (row.folder === '.' ? row : { ...row, folder: lost }))
    await storage.saveText(nextFolder, OFFICE_FILE, serializeOfficeFile({ ...office, years }), office.savedBy)

    await open(store, nextFolder)

    expect(paymentAmounts(store)).toEqual([6400])
    expect(unpaidBalance(store, cardId)).toEqual({ opening: 6400, ending: 0 })
  })

  it('同じ名前の勘定科目が重なって開始残高を合わせられないときは、引き落としの仕訳も変えない', async () => {
    const { store, folder, nextFolder, cardId, use } = await setupTwoYears()
    // 翌年と前の年に、別の ID で同じ名前の勘定科目を足し、前の年の利用を 7,000 円に変える
    await open(store, nextFolder)
    expect(store.changeAccounts({ type: 'addAccount', category: 'cash', name: '架空の預金', kana: 'KAKUUNOYOKIN', opening: 0, formLine: null })).toEqual({ ok: true })
    await store.flushSaves()
    await open(store, folder)
    expect(store.changeAccounts({ type: 'addAccount', category: 'cash', name: '架空の預金', kana: 'KAKUUNOYOKIN', opening: 5000, formLine: null })).toEqual({ ok: true })
    saveUse(store, cardId, rowInput(store, '12/20', '7000'), use.id)
    await store.flushSaves()

    await open(store, nextFolder)

    expect(store.openingFollow.value).toEqual({ type: 'conflict', conflict: { cause: 'accountName', name: '架空の預金' } })
    expect(paymentAmounts(store)).toEqual([6400])
    expect(unpaidBalance(store, cardId)).toEqual({ opening: 6400, ending: 0 })
  })

  // カードが原因で合わせられないときは、原因ごとに分けて知らせる（要件定義.md 6章）。開始残高も引き落としも、1つも合わせない
  describe('カードが原因で合わせられないとき', () => {
    // 翌年を用意してから、前の年の 12/20 の利用を 7,000 円に変える（合わせられれば、翌年の引き落としは 7,000 円になる）
    async function changePrevious(two: Awaited<ReturnType<typeof setupTwoYears>>, change: (store: LedgerStore) => void): Promise<void> {
      await two.store.flushSaves()
      await open(two.store, two.folder)
      saveUse(two.store, two.cardId, rowInput(two.store, '12/20', '7000'), two.use.id)
      change(two.store)
      await two.store.flushSaves()
    }

    it('前の年で足したカードと同じ名前の、別のカードが翌年にあるときは、原因を cardName にして、開始残高も引き落としも変えない', async () => {
      const two = await setupTwoYears()
      const { store, nextFolder, cardId } = two
      await open(store, nextFolder)
      expect(store.changeCards({ type: 'add', values: { name: 'Cカード', payFrom: { type: 'private' } } }).ok).toBe(true)
      await changePrevious(two, (previous) => {
        saveUse(previous, addCard(previous, 'Cカード'), rowInput(previous, '12/22', '2500'))
      })

      await open(store, nextFolder)

      expect(store.openingFollow.value).toEqual({ type: 'conflict', conflict: { cause: 'cardName', name: 'Cカード' } })
      expect(store.office.value?.cards.map((card) => [card.name, card.payFrom.type])).toEqual([['Aカード', 'book'], ['Cカード', 'private']])
      expect(paymentAmounts(store)).toEqual([6400])
      expect(unpaidBalance(store, cardId)).toEqual({ opening: 6400, ending: 0 })
    })

    it('前の年で足したカードを翌年の設定に足せない（引き落とし口座が翌年に無い）ときは、原因を cardAccount にして、開始残高も引き落としも変えない', async () => {
      const two = await setupTwoYears()
      const { store, nextFolder, cardId } = two
      await open(store, nextFolder)
      await changePrevious(two, (previous) => {
        // 終了残高が0円の口座は、翌年に足されない
        expect(previous.changeAccounts({ type: 'addAccount', category: 'cash', name: '架空の口座', kana: 'KAKUUNOKOUZA', opening: 0, formLine: null })).toEqual({ ok: true })
        const values: CardValues = { name: 'Cカード', payFrom: { type: 'book', accountId: accountId(previous, '架空の口座'), subAccountId: null }, closingDay: 31, payMonthOffset: 1, payDay: 27, holidayRule: 'next' }
        const added = previous.changeCards({ type: 'add', values })
        if (!added.ok || added.addedCardId === null) throw new Error(`カードを足せなかった: ${JSON.stringify(added)}`)
        saveUse(previous, added.addedCardId, rowInput(previous, '12/22', '2500'))
      })

      await open(store, nextFolder)

      expect(store.openingFollow.value).toEqual({ type: 'conflict', conflict: { cause: 'cardAccount', name: 'Cカード' } })
      expect(store.office.value?.cards.map((card) => card.name)).toEqual(['Aカード'])
      expect(paymentAmounts(store)).toEqual([6400])
      expect(unpaidBalance(store, cardId)).toEqual({ opening: 6400, ending: 0 })
    })

    it('翌年で「帳簿にない口座」に変えたカードに、前の年の利用があるときは、原因を cardPayFromType にして、開始残高も引き落としも変えない', async () => {
      const { store, folder } = await setupBook(createTestStorage(), '2026-12-21')
      const cardId = addCard(store, 'Aカード')
      await store.flushSaves()
      const next = await store.createNextYear()
      if (!next.ok) throw new Error('翌年を作れなかった')
      await open(store, next.folder)
      expect(store.changeCards({ type: 'update', id: cardId, values: { name: 'Aカード', payFrom: { type: 'private' } } }).ok).toBe(true)
      await store.flushSaves()
      await open(store, folder)
      saveUse(store, cardId, rowInput(store, '12/20', '6400'))
      await store.flushSaves()

      await open(store, next.folder)

      expect(store.openingFollow.value).toEqual({ type: 'conflict', conflict: { cause: 'cardPayFromType', name: 'Aカード' } })
      expect(paymentAmounts(store)).toEqual([])
      expect(yearOf(store).accounts.find((account) => account.role === 'unpaid')?.opening).toBe(0)
    })

    it('翌年の利用と合わせた引き落としの合計が上限を超えるときは、原因を cardPaymentOverLimit にして、開始残高も引き落としも変えない', async () => {
      const two = await setupTwoYears()
      const { store, nextFolder, cardId } = two
      await open(store, nextFolder)
      // 翌年の 1/5 の利用を、前の年の分と同じ 1/27 に落とす
      saveUse(store, cardId, rowInput(store, '1/5', '1000', { payDateInput: '1/27' }))
      expect(paymentAmounts(store)).toEqual([7400])
      await changePrevious(two, (previous) => {
        saveUse(previous, two.cardId, rowInput(previous, '12/20', String(MAX_AMOUNT)), two.use.id)
      })

      await open(store, nextFolder)

      expect(store.openingFollow.value).toEqual({ type: 'conflict', conflict: { cause: 'cardPaymentOverLimit' } })
      expect(paymentAmounts(store)).toEqual([7400])
      expect(unpaidBalance(store, cardId)).toEqual({ opening: 6400, ending: 0 })
    })
  })

  describe('開始残高が固まっている（fixed）翌年で、前の年を確定し直したとき', () => {
    // 翌年を fixed にしてから、前の年を確定し直す（前の年の revision が進むので、開くと作り直すかを聞く）
    async function setupReclosed() {
      const changed = await setupChangedPrevious()
      await editNextYear(changed.storage, changed.nextFolder, (year) => ({ ...year, opening: { ...year.opening, mode: 'fixed' } }))
      expect(await changed.store.closeYear()).toEqual({ ok: true })
      await changed.store.flushSaves()
      await open(changed.store, changed.nextFolder)
      expect(changed.store.openingRebuildQuestion.value).toEqual({ previousYear: YEAR })
      return changed
    }

    it('答えるまでと「そのままにする」では、開始残高も引き落としの仕訳も変えない', async () => {
      const { store, cardId } = await setupReclosed()
      const [before] = vouchersOfKind(store, 'cardPayment')
      expect(paymentAmounts(store)).toEqual([6400])

      store.keepOpening()

      expect(vouchersOfKind(store, 'cardPayment')).toEqual([before])
      expect(unpaidBalance(store, cardId)).toEqual({ opening: 6400, ending: 0 })
    })

    it('「作り直す」では、開始残高と一緒に、同じ引き落としの伝票（ID・番号）の金額を前の年に合わせる', async () => {
      const { store, cardId } = await setupReclosed()
      const [before] = vouchersOfKind(store, 'cardPayment')

      store.rebuildOpening()

      expect(vouchersOfKind(store, 'cardPayment').map((voucher) => [voucher.id, voucher.no, voucher.lines[0].debit?.amount])).toEqual([[before.id, before.no, 7000]])
      expect(unpaidBalance(store, cardId)).toEqual({ opening: 7000, ending: 0 })
    })
  })

  it('翌年で引き落とし口座を変えても、済んだ引き落とし（今日以前）の口座は変えない', async () => {
    // 今日は 2027-02-01。翌年の 1/27 の引き落としは済んでいる
    const { store, nextFolder, cardId } = await setupTwoYears('2027-02-01')
    await open(store, nextFolder)
    const [before] = vouchersOfKind(store, 'cardPayment')
    expect(before.lines[0].credit?.accountName).toBe('普通預金')
    const values: CardValues = { name: 'Aカード', payFrom: { type: 'book', accountId: accountId(store, '当座預金'), subAccountId: null }, closingDay: 31, payMonthOffset: 1, payDay: 27, holidayRule: 'next' }

    expect(store.changeCards({ type: 'update', id: cardId, values }).ok).toBe(true)
    await store.flushSaves()
    await open(store, nextFolder)

    expect(vouchersOfKind(store, 'cardPayment')).toEqual([before])
  })
})

// 翌年に落ちる引き落としの合計も、伝票の行の金額の上限（99,999,999,999 円）を超えられない（保存形式.md 2章・4.4、order の6行）。
// 超えたまま翌年を作ると、翌年の帳簿に上限を超える引き落としの伝票が書かれ、その帳簿を開けない
describe('翌年に落ちる引き落としの合計の上限', () => {
  async function setupYear() {
    const storage = createTestStorage()
    const { store, folder } = await setupBook(storage, '2026-12-21')
    const cardId = addCard(store, 'Aカード')
    return { storage, store, folder, cardId }
  }

  const filesOf = (store: LedgerStore) => ({ office: store.office.value, year: store.year.value })

  it('合計がちょうど上限なら保存でき、1円でも超える利用は overLimit で断り、帳簿を変えない', async () => {
    const { store, cardId } = await setupYear()
    saveUse(store, cardId, rowInput(store, '12/20', String(MAX_AMOUNT - 1)))
    saveUse(store, cardId, rowInput(store, '12/21', '1'))
    const before = filesOf(store)

    const result = store.saveCardUse({ cardUseId: null, cardId, input: rowInput(store, '12/22', '1') })

    expect(result).toEqual({ ok: false, reason: 'overLimit' })
    expect(filesOf(store)).toEqual(before)
    expect(yearOf(store).cardUses.map((use) => use.payDate)).toEqual(['2027-01-27', '2027-01-27'])
  })

  it('締め日を変えて、別々だった翌年の引き落とし日が1つにまとまり、合計が上限を超えるときは、設定の変更を overLimit で断る', async () => {
    const { store } = await setupYear()
    const values = (closingDay: number): CardValues => ({ name: 'Bカード', payFrom: { type: 'book', accountId: accountId(store, '普通預金'), subAccountId: null }, closingDay, payMonthOffset: 1, payDay: 27, holidayRule: 'next' })
    const added = store.changeCards({ type: 'add', values: values(20) })
    if (!added.ok || added.addedCardId === null) throw new Error('カードを足せなかった')
    // 20日締め・翌月27日払い: 12/20 の利用は 2027-01-27、12/31 の利用は 2/27（土曜）の次の平日の 2027-03-01
    saveUse(store, added.addedCardId, rowInput(store, '12/20', '60000000000'))
    saveUse(store, added.addedCardId, rowInput(store, '12/31', '60000000000'))
    expect(yearOf(store).cardUses.map((use) => use.payDate)).toEqual(['2027-01-27', '2027-03-01'])
    const before = filesOf(store)

    const result = store.changeCards({ type: 'update', id: added.addedCardId, values: values(31) })

    expect(result).toEqual({ ok: false, reason: 'overLimit' })
    expect(filesOf(store)).toEqual(before)
  })

  it('前の年のファイルで、翌年に落ちる合計が上限を超えているときは、保存の窓を出さずに翌年の作成を断り、何も作らない', async () => {
    let chooseCount = 0
    const storage = createTestStorage({
      chooseNewYearFolder: async (defaultName) => {
        chooseCount += 1
        return `/memory/${defaultName}`
      },
    })
    const { store, folder } = await setupBook(storage, '2026-12-21')
    const cardId = addCard(store, 'Aカード')
    const use = saveUse(store, cardId, rowInput(store, '12/20', String(MAX_AMOUNT)))
    await store.flushSaves()
    // 画面からは作れない状態（上限ちょうどの利用に、同じ日に落ちる1円の利用を足す）を、ファイルに書いて作る
    const saved = await readYearIn(storage, folder, yearFileOf(YEAR))
    await writeYearIn(storage, folder, yearFileOf(YEAR), { ...saved, revision: saved.revision + 1, cardUses: [...saved.cardUses, { ...use, id: 'u_overlimit01', amount: 1 }] })
    await open(store, folder)
    expect(yearOf(store).cardUses).toHaveLength(2)
    // 帳簿を作ったときの窓は数えない
    chooseCount = 0

    const result = await store.createNextYear()

    expect(result).toEqual({ ok: false, cancelled: false, message: 'カードの引き落としの合計が上限を超えるので、翌年の帳簿を作れません' })
    expect(chooseCount).toBe(0)
  })
})

describe('確定と解除', () => {
  it('確定・解除・確定し直しのあとも、利用1件に利用日の仕訳が1本、カードと引き落とし日ごとに引き落としの仕訳が1本のまま', async () => {
    const { store } = await setupBook(createTestStorage(), '2026-12-21')
    const cardId = addCard(store, 'Aカード')
    saveUse(store, cardId, rowInput(store, '1/6', '3980'))
    saveUse(store, cardId, rowInput(store, '1/14', '3520'))
    const before = yearOf(store).vouchers

    expect(await store.closeYear()).toEqual({ ok: true })
    expect(kindCounts(store)).toEqual([2, 1])
    expect(await store.reopenYear()).toEqual({ ok: true })
    expect(await store.closeYear()).toEqual({ ok: true })
    expect(await store.reopenYear()).toEqual({ ok: true })

    expect(yearOf(store).vouchers).toEqual(before)
    saveUse(store, cardId, rowInput(store, '1/20', '1320'))
    expect(kindCounts(store)).toEqual([3, 1])
    expect(vouchersOfKind(store, 'cardPayment')[0].lines[0].debit?.amount).toBe(8820)
  })
})

describe('この時点に戻す', () => {
  const MISSING_CARD = 'この時点の帳簿で使っているカード「Aカード」が、今の設定にありません。先に「勘定科目などの設定」を戻してください。'

  // バックアップのファイルの名前（年度と設定のそれぞれで、いちばん新しいもの）
  async function latestBackups(storage: LedgerStorage, folder: string, year = YEAR) {
    const latest = async (fileName: string): Promise<string> => {
      const names = (await fileNamesIn(storage, folder, backupDirOf(fileName))).sort()
      const name = names.at(-1)
      if (name === undefined) throw new Error(`${fileName} のバックアップがない`)
      return name
    }
    return { year: await latest(yearFileOf(year)), office: await latest(OFFICE_FILE) }
  }

  it('前年に開始残高を合わせる年度だけを戻すと、次の利用編集まで当年の未来の引き落とし口座を保つ', async () => {
    const { storage } = createBackupStorage()
    const { store } = await setupBook(storage, '2027-01-10')
    const next = await store.createNextYear()
    if (!next.ok) throw new Error('翌年を作れなかった')
    await open(store, next.folder)
    expect(yearOf(store).opening.mode).toBe('followPrevious')
    const id = addCard(store, 'Aカード')
    const use = saveUse(store, id, rowInput(store, '1/6', '3980'))
    await store.flushSaves()
    expect(await store.saveCurrentPoint()).toEqual({ type: 'saved' })
    const backup = await latestBackups(storage, next.folder, YEAR + 1)
    const payment = (year: YearFile) => year.vouchers.filter((v) => v.kind === 'cardPayment').map((v) => [v.date, v.lines[0].credit?.accountId, v.lines[0].credit?.amount])
    const original = [['2027-03-01', accountId(store, '普通預金'), 3980]]
    expect(payment(yearOf(store))).toEqual(original)
    const cash = accountId(store, '現金')
    const values: CardValues = { name: 'Aカード', payFrom: { type: 'book', accountId: cash, subAccountId: null }, closingDay: 31, payMonthOffset: 1, payDay: 27, holidayRule: 'next' }
    expect(store.changeCards({ type: 'update', id, values }).ok).toBe(true)
    await store.flushSaves()
    expect(payment(yearOf(store))).toEqual([['2027-03-01', cash, 3980]])

    expect(await store.restoreBackup('year', backup.year)).toEqual({ ok: true })

    const disk = () => readYearIn(storage, next.folder, yearFileOf(YEAR + 1))
    expect(payment(await disk())).toEqual(original)
    expect.soft(payment(yearOf(store))).toEqual(original)
    saveUse(store, id, rowInput(store, '1/6', '4000'), use.id)
    await store.flushSaves()
    expect(payment(await disk())).toEqual([['2027-03-01', cash, 4000]])
  })

  it('年度だけを戻すと、年をまたぐ引き落としの口座も、次の編集まで保つ。あとで前の年の利用が変わっても、金額だけを合わせる', async () => {
    const { storage } = createBackupStorage()
    const { store, folder } = await setupBook(storage, '2026-12-21')
    const id = addCard(store, 'Aカード')
    const use = saveUse(store, id, rowInput(store, '12/20', '6400'))
    const next = await store.createNextYear()
    if (!next.ok) throw new Error('翌年を作れなかった')
    await open(store, next.folder)
    expect(await store.saveCurrentPoint()).toEqual({ type: 'saved' })
    const backup = await latestBackups(storage, next.folder, YEAR + 1)
    const payment = () => vouchersOfKind(store, 'cardPayment').map((v) => [v.date, v.lines[0].credit?.accountId, v.lines[0].credit?.amount])
    const original = [['2027-01-27', accountId(store, '普通預金'), 6400]]
    expect(payment()).toEqual(original)
    const cash = accountId(store, '現金')
    const values: CardValues = { name: 'Aカード', payFrom: { type: 'book', accountId: cash, subAccountId: null }, closingDay: 31, payMonthOffset: 1, payDay: 27, holidayRule: 'next' }
    expect(store.changeCards({ type: 'update', id, values }).ok).toBe(true)
    await store.flushSaves()
    expect(payment()).toEqual([['2027-01-27', cash, 6400]])

    expect(await store.restoreBackup('year', backup.year)).toEqual({ ok: true })
    expect(payment()).toEqual(original)

    // 前の年の利用が変わったら、口座は保ったまま、金額だけを合わせる
    await open(store, folder)
    saveUse(store, id, rowInput(store, '12/20', '7000'), use.id)
    await store.flushSaves()
    await open(store, next.folder)
    expect(payment()).toEqual([['2027-01-27', original[0][1], 7000]])
  })

  it('年度だけを戻すと、前年の分の金額が変わっていても、口座は次の編集まで保ち、金額だけを合わせる', async () => {
    const { storage } = createBackupStorage()
    const { store, folder } = await setupBook(storage, '2026-12-21')
    const id = addCard(store, 'Aカード')
    const use = saveUse(store, id, rowInput(store, '12/20', '6400'))
    const next = await store.createNextYear()
    if (!next.ok) throw new Error('翌年を作れなかった')
    await open(store, next.folder)
    const own = saveUse(store, id, rowInput(store, '1/5', '1000', { payDateInput: '1/27' }))
    await store.flushSaves()
    const deposit = accountId(store, '普通預金')
    const cash = accountId(store, '現金')
    const paymentsOf = (year: YearFile) => year.vouchers.filter((v) => v.kind === 'cardPayment').map((v) => [v.date, v.lines[0].credit?.accountId, v.lines[0].credit?.amount])
    expect(paymentsOf(yearOf(store))).toEqual([['2027-01-27', deposit, 7400]])
    expect(await store.saveCurrentPoint()).toEqual({ type: 'saved' })
    const backup = await latestBackups(storage, next.folder, YEAR + 1)
    await open(store, folder)
    saveUse(store, id, rowInput(store, '12/20', '7000'), use.id)
    await store.flushSaves()
    await open(store, next.folder)
    const values: CardValues = { name: 'Aカード', payFrom: { type: 'book', accountId: cash, subAccountId: null }, closingDay: 31, payMonthOffset: 1, payDay: 27, holidayRule: 'next' }
    expect(store.changeCards({ type: 'update', id, values }).ok).toBe(true)
    await store.flushSaves()
    expect(paymentsOf(yearOf(store))).toEqual([['2027-01-27', cash, 8000]])

    expect(await store.restoreBackup('year', backup.year)).toEqual({ ok: true })

    expect(paymentsOf(await readYearIn(storage, next.folder, yearFileOf(YEAR + 1)))).toEqual([['2027-01-27', deposit, 7400]])
    expect(paymentsOf(yearOf(store))).toEqual([['2027-01-27', deposit, 8000]])
    expect(unpaidBalance(store, id)).toEqual({ opening: 7000, ending: 0 })
    // 何も変えずに開き直しても、口座は変わらない
    await open(store, next.folder)
    expect(paymentsOf(yearOf(store))).toEqual([['2027-01-27', deposit, 8000]])

    // 次にカードの利用を変えたら、今の設定の口座にする
    saveUse(store, id, rowInput(store, '1/5', '1200', { payDateInput: '1/27' }), own.id)
    await store.flushSaves()
    expect(paymentsOf(await readYearIn(storage, next.folder, yearFileOf(YEAR + 1)))).toEqual([['2027-01-27', cash, 8200]])
  })

  it.each([
    ['残す', true],
    ['伝票が無ければ残さない', false],
  ])('別ファイルに利用が無く、年をまたぐ引き落としの伝票だけがあるカードも、設定を戻すときに%s', async (_, hasPayment) => {
    const { storage } = createBackupStorage()
    const { store } = await setupBook(storage, '2026-12-21')
    const id = addCard(store, 'Aカード')
    saveUse(store, id, rowInput(store, '12/20', '6400'))
    const next = await store.createNextYear()
    if (!next.ok) throw new Error('翌年を作れなかった')
    const yearFile = yearFileOf(YEAR + 1)
    const office = await readOfficeIn(storage, next.folder)
    const year = await readYearIn(storage, next.folder, yearFile)
    expect(year.cardUses).toEqual([])
    expect(year.vouchers.map((voucher) => voucher.kind)).toEqual(['cardPayment'])
    await writeYearIn(storage, next.folder, `${YEAR + 1}-r1.json`, { ...year, revisionOf: yearFile, vouchers: hasPayment ? year.vouchers : [] })
    // 開く年度は、カードを使わず、前の年にも合わせない。設定のバックアップは、カードが無い時点のもの
    await writeYearIn(storage, next.folder, yearFile, { ...year, vouchers: [], opening: { mode: 'manual', from: null, fromRevision: null } })
    await storage.saveText(next.folder, OFFICE_FILE, serializeOfficeFile({ ...office, cards: [] }), office.savedBy)
    await open(store, next.folder)
    expect(await store.saveCurrentPoint()).toEqual({ type: 'saved' })
    const backup = await latestBackups(storage, next.folder, YEAR + 1)
    await storage.saveText(next.folder, OFFICE_FILE, serializeOfficeFile(office), office.savedBy)
    await open(store, next.folder)
    expect(yearOf(store).vouchers).toEqual([])

    expect(await store.restoreBackup('office', backup.office)).toEqual({ ok: true })

    const disk = await readOfficeIn(storage, next.folder)
    expect(disk.cards.map((card) => [card.id, card.payFrom.type])).toEqual(hasPayment ? [[id, 'book']] : [])
  })

  it('別の修正版だけで使うカードと口座を設定に残し、未使用のカードは戻す時点に合わせる', async () => {
    const { storage } = createBackupStorage()
    const { store, folder } = await setupBook(storage, '2026-12-21')
    expect(await store.saveCurrentPoint()).toEqual({ type: 'saved' })
    const backup = await latestBackups(storage, folder)
    expect(await store.closeYear()).toEqual({ ok: true })
    const first = await store.createRevision()
    const second = await store.createRevision()
    if (!first.ok || !second.ok) throw new Error('修正版を作れなかった')
    expect((await store.openLedger(folder, first.fileName)).ok).toBe(true)
    expect(store.changeAccounts({ type: 'addAccount', category: 'cash', name: '架空の口座', kana: 'KAKUUNOKOUZA', opening: 0, formLine: null }).ok).toBe(true)
    const bank = accountId(store, '架空の口座')
    const values: CardValues = { name: 'Aカード', payFrom: { type: 'book', accountId: bank, subAccountId: null }, closingDay: 31, payMonthOffset: 1, payDay: 27, holidayRule: 'next' }
    const added = store.changeCards({ type: 'add', values })
    if (!added.ok || added.addedCardId === null) throw new Error('カードを足せなかった')
    saveUse(store, added.addedCardId, rowInput(store, '11/20', '6400'))
    addCard(store, '未使用')
    await store.flushSaves()
    expect((await store.openLedger(folder, second.fileName)).ok).toBe(true)
    const before = await storage.readText(folder, second.fileName)
    expect(yearOf(store).cardUses).toEqual([])

    expect(await store.restoreBackup('office', backup.office)).toEqual({ ok: true })

    const disk = await readOfficeIn(storage, folder)
    expect(disk.cards).toMatchObject([{ id: added.addedCardId, payFrom: values.payFrom }])
    expect(store.office.value?.cards).toEqual(disk.cards)
    expect(disk.accounts.find((a) => a.id === bank)?.name).toBe('架空の口座')
    expect(disk.accounts.find((a) => a.role === 'unpaid')?.subAccounts.map((s) => s.id)).toContain(disk.cards[0].unpaidSubAccountId)
    expect(await storage.readText(folder, second.fileName)).toBe(before)
  })

  it('元の年度だけで使うカードは、異なる種類への復元を防ぎ、同じ種類なら名前を戻す', async () => {
    const { storage } = createBackupStorage()
    const { store, folder } = await setupBook(storage, '2026-12-21')
    const a = addCard(store, 'Aカード')
    const b = addCard(store, 'Bカード')
    await store.flushSaves()
    expect(await store.saveCurrentPoint()).toEqual({ type: 'saved' })
    const backup = await latestBackups(storage, folder)
    expect(store.changeCards({ type: 'update', id: a, values: { name: 'Aカード', payFrom: { type: 'private' } } }).ok).toBe(true)
    const renamed: CardValues = { name: '変更後', payFrom: { type: 'book', accountId: accountId(store, '普通預金'), subAccountId: null }, closingDay: 31, payMonthOffset: 1, payDay: 27, holidayRule: 'next' }
    expect(store.changeCards({ type: 'update', id: b, values: renamed }).ok).toBe(true)
    const uses = [a, b].map((id) => saveUse(store, id, rowInput(store, '11/20', '6400')))
    expect(await store.closeYear()).toEqual({ ok: true })
    const revision = await store.createRevision()
    if (!revision.ok) throw new Error('修正版を作れなかった')
    expect((await store.openLedger(folder, revision.fileName)).ok).toBe(true)
    for (const use of uses) store.deleteCardUse(use.id)
    await store.flushSaves()

    expect(await store.restoreBackup('office', backup.office)).toEqual({ ok: true })

    const disk = await readOfficeIn(storage, folder)
    expect.soft(disk.cards.find((card) => card.id === a)?.payFrom.type).toBe('private')
    expect(disk.cards.find((card) => card.id === b)?.name).toBe('Bカード')
    expect(store.office.value?.cards).toEqual(disk.cards)
  })

  it('読めない修正版があれば理由を返し、設定を戻さない', async () => {
    const { storage } = createBackupStorage()
    const { store, folder } = await setupBook(storage, '2026-01-25')
    expect(await store.saveCurrentPoint()).toEqual({ type: 'saved' })
    const backup = await latestBackups(storage, folder)
    addCard(store, 'Aカード')
    await store.flushSaves()
    await storage.saveText(folder, '2026-r1.json', '{', yearOf(store).savedBy)
    const before = store.office.value
    const disk = await storage.readText(folder, OFFICE_FILE)

    expect.soft(await store.restoreBackup('office', backup.office)).toMatchObject({ ok: false, reason: 'failed', message: expect.stringMatching(/確認|読|確かめ/), isWriteFailure: false })
    await store.flushSaves()
    expect.soft(store.office.value).toEqual(before)
    expect(await storage.readText(folder, OFFICE_FILE)).toBe(disk)
  })

  it('「勘定科目などの設定」だけを戻すとき、年度が使っていて、戻す内容に無いカードは、今の設定のまま残す。仕訳は二重にならず、消えない', async () => {
    const { storage } = createBackupStorage()
    const { store, folder } = await setupBook(storage, '2026-01-25')
    // カードがまだ無い時点を保存する
    expect(await store.saveCurrentPoint()).toEqual({ type: 'saved' })
    const empty = await latestBackups(storage, folder)
    const cardId = addCard(store, 'Aカード')
    saveUse(store, cardId, rowInput(store, '1/6', '3980'))
    await store.flushSaves()
    const vouchersBefore = yearOf(store).vouchers

    expect(await store.restoreBackup('office', empty.office)).toEqual({ ok: true })

    expect(store.office.value?.cards.map((card) => [card.id, card.name])).toEqual([[cardId, 'Aカード']])
    expect(store.office.value?.accounts.find((account) => account.role === 'unpaid')?.subAccounts.map((sub) => sub.name)).toContain('Aカード')
    expect(yearOf(store).cardUses).toHaveLength(1)
    expect(yearOf(store).vouchers).toEqual(vouchersBefore)
    // 戻したあとに利用を足しても、引き落としの仕訳は1本のまま
    saveUse(store, cardId, rowInput(store, '1/14', '3520'))
    expect(kindCounts(store)).toEqual([2, 1])
    expect(vouchersOfKind(store, 'cardPayment')[0].lines[0].debit?.amount).toBe(7500)
  })

  it('「勘定科目などの設定」だけを戻すとき、年度が使っているカードを残せない（戻す内容に同じ名前の別のカードがある）ときは、「。」を付けない理由を出し、何も変えない', async () => {
    const { storage } = createBackupStorage()
    const { store, folder } = await setupBook(storage, '2026-01-25')
    const firstId = addCard(store, 'Aカード')
    expect(await store.saveCurrentPoint()).toEqual({ type: 'saved' })
    const withFirst = await latestBackups(storage, folder)
    // 同じ名前の別のカードに替えて、年度が使う
    expect(store.changeCards({ type: 'delete', id: firstId }).ok).toBe(true)
    const secondId = addCard(store, 'Aカード')
    saveUse(store, secondId, rowInput(store, '1/6', '3980'))
    await store.flushSaves()
    const before = { office: store.office.value, year: store.year.value }

    expect(await store.restoreBackup('office', withFirst.office)).toEqual({
      ok: false,
      reason: 'failed',
      message: '今の帳簿で使っているカード「Aカード」を残せないので、戻せません',
      isWriteFailure: false,
    })
    expect({ office: store.office.value, year: store.year.value }).toEqual(before)
  })

  it('カードの名前がその年の帳簿のファイルから分からない（帳簿にない口座のカード）ときは、名前を省いた理由を出し、何も変えない', async () => {
    const { storage } = createBackupStorage()
    const { store, folder } = await setupBook(storage, '2026-01-25')
    const added = store.changeCards({ type: 'add', values: { name: 'Bカード', payFrom: { type: 'private' } } })
    if (!added.ok || added.addedCardId === null) throw new Error('カードを足せなかった')
    const use = saveUse(store, added.addedCardId, rowInput(store, '1/6', '880'))
    await store.flushSaves()
    expect(await store.saveCurrentPoint()).toEqual({ type: 'saved' })
    const withCard = await latestBackups(storage, folder)
    store.deleteCardUse(use.id)
    expect(store.changeCards({ type: 'delete', id: added.addedCardId }).ok).toBe(true)
    await store.flushSaves()
    const before = { office: store.office.value, year: store.year.value }

    expect(await store.restoreBackup('year', withCard.year)).toEqual({
      ok: false,
      reason: 'failed',
      message: 'この時点の帳簿で使っているカードが、今の設定にありません。先に「勘定科目などの設定」を戻してください。',
      isWriteFailure: false,
    })
    expect({ office: store.office.value, year: store.year.value }).toEqual(before)
  })

  it('年度だけを戻すとき、戻す年度が使うカードが今の設定に無ければ、何も変えずに理由を出す。先に設定を戻せば、年度も戻せて、仕訳は二重にならない', async () => {
    const { storage } = createBackupStorage()
    const { store, folder } = await setupBook(storage, '2026-01-25')
    const cardId = addCard(store, 'Aカード')
    const use = saveUse(store, cardId, rowInput(store, '1/6', '3980'))
    await store.flushSaves()
    // カードと利用がある時点を保存する
    expect(await store.saveCurrentPoint()).toEqual({ type: 'saved' })
    const withCard = await latestBackups(storage, folder)
    const savedVouchers = yearOf(store).vouchers
    // そのあとで、利用とカードを消す
    store.deleteCardUse(use.id)
    expect(store.changeCards({ type: 'delete', id: cardId }).ok).toBe(true)
    await store.flushSaves()
    const before = { office: store.office.value, year: store.year.value }

    expect(await store.restoreBackup('year', withCard.year)).toEqual({ ok: false, reason: 'failed', message: MISSING_CARD, isWriteFailure: false })
    expect({ office: store.office.value, year: store.year.value }).toEqual(before)

    expect(await store.restoreBackup('office', withCard.office)).toEqual({ ok: true })
    expect(await store.restoreBackup('year', withCard.year)).toEqual({ ok: true })
    expect(store.office.value?.cards.map((card) => card.id)).toEqual([cardId])
    expect(yearOf(store).cardUses.map((item) => item.id)).toEqual([use.id])
    expect(kindCounts(store)).toEqual([1, 1])
    expect(yearOf(store).vouchers.map((voucher) => [voucher.kind, voucher.date, voucher.lines[0].debit?.amount])).toEqual(
      savedVouchers.map((voucher) => [voucher.kind, voucher.date, voucher.lines[0].debit?.amount]),
    )
  })

  describe('年度だけを戻すとき、戻す年度の利用・伝票が示す口座の種類が今の設定と違うカード', () => {
    const bookValues = (store: LedgerStore): CardValues => ({
      name: 'Aカード',
      payFrom: { type: 'book', accountId: accountId(store, '普通預金'), subAccountId: null },
      closingDay: 31,
      payMonthOffset: 1,
      payDay: 27,
      holidayRule: 'next',
    })
    const privateValues: CardValues = { name: 'Aカード', payFrom: { type: 'private' } }

    // 1/6 の利用がある時点を保存してから、利用を消して口座の種類を切り替える（今日は 3/10 なので、帳簿にある口座なら 2/27 の引き落としは済んでいる）。
    // そのまま年度を戻すと、次の保存でカードの伝票が今の設定で作り直されてしまう
    async function setupSwitched(initial: (store: LedgerStore) => CardValues, switched: (store: LedgerStore) => CardValues) {
      const { storage } = createBackupStorage()
      const { store, folder } = await setupBook(storage, '2026-03-10')
      const added = store.changeCards({ type: 'add', values: initial(store) })
      if (!added.ok || added.addedCardId === null) throw new Error('カードを足せなかった')
      const use = saveUse(store, added.addedCardId, rowInput(store, '1/6', '3980'))
      await store.flushSaves()
      expect(await store.saveCurrentPoint()).toEqual({ type: 'saved' })
      const backup = await latestBackups(storage, folder)
      store.deleteCardUse(use.id)
      expect(store.changeCards({ type: 'update', id: added.addedCardId, values: switched(store) }).ok).toBe(true)
      await store.flushSaves()
      return { storage, store, folder, backupName: backup.year, use }
    }

    // 戻さずに理由を出し、開いている帳簿も、書いたファイルも変わらない
    async function expectRefused(setup: Awaited<ReturnType<typeof setupSwitched>>): Promise<void> {
      const { storage, store, folder, backupName } = setup
      const before = { office: store.office.value, year: store.year.value }
      const files = async () => [await storage.readText(folder, yearFileOf(YEAR)), await storage.readText(folder, 'office.json')]
      const filesBefore = await files()

      expect(await store.restoreBackup('year', backupName)).toEqual({
        ok: false,
        reason: 'failed',
        message: 'この時点の帳簿で使っているカード「Aカード」の口座の種類が、今の設定と違うので、戻せません',
        isWriteFailure: false,
      })

      expect({ office: store.office.value, year: store.year.value }).toEqual(before)
      await store.flushSaves()
      expect(await files()).toEqual(filesBefore)
    }

    it('帳簿にある口座（済んだ引き落としあり）の年度を、帳簿にない口座に切り替えたあとは戻さない', async () => {
      const setup = await setupSwitched(bookValues, () => privateValues)
      const backupYear = await readYearIn(setup.storage, setup.folder, `${backupDirOf(yearFileOf(YEAR))}/${setup.backupName}`)
      // 戻す年度には、済んだ引き落としの伝票がある
      expect(backupYear.vouchers.filter((voucher) => voucher.kind === 'cardPayment').map((voucher) => voucher.date)).toEqual(['2026-02-27'])
      await expectRefused(setup)
    })

    it('帳簿にない口座（確定した利用に引き落とし日が無い）の年度を、帳簿にある口座に切り替えたあとは戻さない', async () => {
      const setup = await setupSwitched(() => privateValues, bookValues)
      const backupYear = await readYearIn(setup.storage, setup.folder, `${backupDirOf(yearFileOf(YEAR))}/${setup.backupName}`)
      expect(backupYear.cardUses.map((use) => [use.draft, use.payDate])).toEqual([[false, null]])
      await expectRefused(setup)
    })
  })
})

describe('修正版のある年度の、カードの設定', () => {
  it('元の年度で使っているカードは、修正版で利用を消しても、ほかのファイルで使っているカードとして分かる', async () => {
    const { store, folder } = await setupBook(createTestStorage(), '2026-12-21')
    const cardId = addCard(store, 'Aカード')
    const use = saveUse(store, cardId, rowInput(store, '11/20', '6400'))
    expect(await store.listCardIdsUsedInSiblings()).toEqual(new Set())
    expect(await store.closeYear()).toEqual({ ok: true })
    const revision = await store.createRevision()
    if (!revision.ok) throw new Error('修正版を作れなかった')
    const opened = await store.openLedger(folder, revision.fileName)
    expect(opened.ok).toBe(true)
    store.deleteCardUse(use.id)

    expect(await store.listCardIdsUsedInSiblings()).toEqual(new Set([cardId]))
  })
})
