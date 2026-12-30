import { describe, expect, it } from 'vitest'
import { parseOfficeFile, parseYearFile, serializeOfficeFile, serializeYearFile } from '@core/io'
import { openingWithoutSubAccount } from '@core/ledger'
import type { CashbookRowInput } from '@core/ledger'
import type { Account, OfficeFile, Voucher, YearAccount, YearFile } from '@core/model'
import { asClosedYear } from '../fixtures/closedYear'
import type { LedgerStorage } from '../../src/storage/types'
import { createLedgerStore } from '../../src/stores/ledger'
import type { LedgerStore } from '../../src/stores/ledger'
import { withoutOpening } from '../fixtures/accountLists'
import { V1_YEAR, createVersion1Office, createVersion1Year, toFileText } from '../fixtures/version1Book'
import { ACCOUNT, TEST_YEAR, createTestStorage, sequenceRandom, setupStore } from './support'

// Issue 旧#9（勘定科目・補助科目と開始残高）の store の操作。勘定科目は office.json とその年の帳簿のファイルの両方にある（保存形式.md 3.1・4.2）。
// 勘定科目の変更は store の changeAccounts の1か所を通り、両方のファイルを replaceFile で置き換えて、取り消しの1回分として積む。
// 決まり（勘定科目の初期データ.md 5章・7章）の計算は core にあり、ここでは store を通した結果（開いている帳簿・保存先のファイル・履歴）を確かめる。

const OFFICE_NAME = '架空の事業所'
const NOW = () => new Date('2026-05-20T09:30:00+09:00')

// 前に戻せる乱数。mark で今の位置を覚え、rewind でそこへ戻すと、同じ並びの値をもう一度返す（ID の重なりを起こすため）。
function rewindableRandom() {
  const base = sequenceRandom()
  const values: number[] = []
  let position = 0
  let marked = 0
  return {
    random: () => {
      if (position === values.length) values.push(base())
      const value = values[position]
      position += 1
      return value
    },
    mark: () => {
      marked = position
    },
    rewind: () => {
      position = marked
    },
  }
}

// 新しい帳簿を作って開いたところまで進める。
async function setupOpenedLedger() {
  const storage = createTestStorage()
  const randomSource = rewindableRandom()
  const store = createLedgerStore({ storage, now: NOW, random: randomSource.random })
  await store.initialize()
  const created = await store.createLedger({ name: OFFICE_NAME, filing: 'blue', year: TEST_YEAR })
  if (!created.ok) throw new Error('帳簿を作れなかった')
  const opened = await store.openLedger(created.folder)
  if (!opened.ok) throw new Error('作った帳簿を開けなかった')
  return { storage, store, folder: created.folder, randomSource }
}

function openOffice(store: LedgerStore): OfficeFile {
  const office = store.office.value
  if (office === null) throw new Error('帳簿を開いていない')
  return office
}

function openYear(store: LedgerStore): YearFile {
  const year = store.year.value
  if (year === null) throw new Error('帳簿を開いていない')
  return year
}

function officeAccountByName(office: OfficeFile, name: string): Account {
  const found = office.accounts.filter((account) => account.name === name)
  if (found.length !== 1) throw new Error(`office.json に「${name}」が${found.length}個ある（1個のはず）`)
  return found[0]
}

function yearAccountByName(year: YearFile, name: string): YearAccount {
  const found = year.accounts.filter((account) => account.name === name)
  if (found.length !== 1) throw new Error(`その年の帳簿のファイルに「${name}」が${found.length}個ある（1個のはず）`)
  return found[0]
}

function idOf(store: LedgerStore, name: string): string {
  return yearAccountByName(openYear(store), name).id
}

async function readOffice(storage: LedgerStorage, folder: string): Promise<OfficeFile> {
  const result = parseOfficeFile(await storage.readText(folder, 'office.json'))
  if (!result.ok) throw new Error(`office.json が検査に通らない: ${JSON.stringify(result.issues)}`)
  return result.value
}

async function readYear(storage: LedgerStorage, folder: string): Promise<YearFile> {
  const result = parseYearFile(await storage.readText(folder, `${TEST_YEAR}.json`))
  if (!result.ok) throw new Error(`その年の帳簿のファイルが検査に通らない: ${JSON.stringify(result.issues)}`)
  return result.value
}

// 現預金の区分に、勘定科目「ネット銀行」を足す
function addNetBank(store: LedgerStore, opening: number) {
  return store.changeAccounts({ type: 'addAccount', category: 'cash', name: 'ネット銀行', kana: 'NETTOGINKOU', opening, formLine: null })
}

// 普通預金に補助科目「A銀行」を足す
function addBankA(store: LedgerStore, opening: number) {
  return store.changeAccounts({ type: 'addSubAccount', accountId: idOf(store, '普通預金'), name: 'A銀行', kana: 'AGINKOU', opening })
}

// 普通預金の開始残高を変える
function setDepositOpening(store: LedgerStore, opening: number): void {
  if (!store.changeAccounts({ type: 'setOpening', id: idOf(store, '普通預金'), opening }).ok) throw new Error('普通預金の開始残高を変えられなかった')
}

function rowInput(overrides: Partial<CashbookRowInput> = {}): CashbookRowInput {
  return { dateInput: '', counterpartAccountId: null, subAccountId: null, text: '', incomeInput: '', expenseInput: '', businessPercentInput: null, ...overrides }
}

// 現金のタブで、相手科目を消耗品費にした、そろった支出の行を保存する（確定した伝票になる）
function saveCashExpense(store: LedgerStore, text: string): void {
  const tab = { accountId: ACCOUNT.cash, subAccountId: null, accountName: '現金', subAccountName: null }
  const saved = store.saveCashbookRow({ voucherId: null, tab, input: rowInput({ dateInput: '5/3', counterpartAccountId: ACCOUNT.supplies, text, expenseInput: '1280' }) })
  if (saved === null) throw new Error('伝票を保存できなかった')
}

// 帳簿に入っていない、入力途中の伝票（借方だけに勘定科目が入っている）
function draftVoucherUsing(account: YearAccount, subAccountId: string | null): Voucher {
  const sub = subAccountId === null ? null : account.subAccounts.find((item) => item.id === subAccountId)
  return {
    id: 'v_aaaaaaaaaaa1',
    no: null,
    date: `${TEST_YEAR}-05-03`,
    closing: false,
    kind: 'cashbook',
    draft: true,
    origin: null,
    lines: [
      {
        debit: { accountId: account.id, accountName: account.name, subAccountId, subAccountName: sub?.name ?? null, amount: null },
        credit: { accountId: null, accountName: null, subAccountId: null, subAccountName: null, amount: null },
        text: '入力途中の見本',
      },
    ],
    createdAt: '2026-05-03T10:00:00+09:00',
    updatedAt: '2026-05-03T10:00:00+09:00',
    enteredAt: null,
    businessPercent: null,
  }
}

function addDraftVoucher(store: LedgerStore, account: YearAccount, subAccountId: string | null = null): void {
  store.applyChange('year', (file) => ({ ...file, vouchers: [...file.vouchers, draftVoucherUsing(account, subAccountId)] }))
}

describe('勘定科目・補助科目の追加', () => {
  it('勘定科目を足すと、a_ で始まる同じ ID の勘定科目が office.json とその年の帳簿のファイルの両方に入り、保存される', async () => {
    const { storage, store, folder } = await setupOpenedLedger()

    expect(addNetBank(store, 35000)).toEqual({ ok: true })
    await store.flushSaves()

    const inOffice = officeAccountByName(openOffice(store), 'ネット銀行')
    const inYear = yearAccountByName(openYear(store), 'ネット銀行')
    expect(inOffice.id).toMatch(/^a_[0-9a-z]{12}$/)
    expect(inOffice).toEqual({
      id: inOffice.id,
      name: 'ネット銀行',
      kana: 'NETTOGINKOU',
      category: 'cash',
      side: 'debit',
      total: 'cash',
      role: null,
      formLine: null,
      visible: true,
      subAccounts: [],
    })
    expect(inYear).toEqual({ ...inOffice, opening: 35000, subAccounts: [] })
    expect(officeAccountByName(await readOffice(storage, folder), 'ネット銀行')).toEqual(inOffice)
    expect(yearAccountByName(await readYear(storage, folder), 'ネット銀行')).toEqual(inYear)
  })

  it('足した勘定科目は、区分の最後（現預金ならその他の預金の次）に入る。office.json とその年の帳簿のファイルで同じ並び', async () => {
    const { store } = await setupOpenedLedger()

    addNetBank(store, 0)

    const officeNames = openOffice(store).accounts.map((account) => account.name)
    const yearNames = openYear(store).accounts.map((account) => account.name)
    expect(officeNames.indexOf('ネット銀行')).toBe(officeNames.indexOf('その他の預金') + 1)
    expect(yearNames).toEqual(officeNames)
  })

  it('損益の区分に足した勘定科目は、渡した確定申告の欄を持ち、開始残高は0', async () => {
    const { store } = await setupOpenedLedger()

    const result = store.changeAccounts({ type: 'addAccount', category: 'sga', name: '撮影費', kana: 'SATSUEI', opening: 0, formLine: 'blank' })

    expect(result).toEqual({ ok: true })
    const inYear = yearAccountByName(openYear(store), '撮影費')
    expect(inYear).toMatchObject({ category: 'sga', side: 'debit', total: 'expense', formLine: 'blank', opening: 0 })
    expect(withoutOpening(inYear)).toEqual(officeAccountByName(openOffice(store), '撮影費'))
  })

  it('乱数が既にある勘定科目の ID と同じ文字を返しても、重ならない ID を付ける', async () => {
    const { store, randomSource } = await setupOpenedLedger()
    randomSource.mark()
    addNetBank(store, 0)
    const firstId = idOf(store, 'ネット銀行')

    // 1つ目と同じ並びの乱数から始める（そのままだと1つ目と同じ ID になる）
    randomSource.rewind()
    store.changeAccounts({ type: 'addAccount', category: 'cash', name: '架空の第二銀行', kana: 'KAKUUDAINI', opening: 0, formLine: null })

    const secondId = idOf(store, '架空の第二銀行')
    expect(secondId).not.toBe(firstId)
    const ids = openYear(store).accounts.flatMap((account) => [account.id, ...account.subAccounts.map((sub) => sub.id)])
    expect(new Set(ids).size).toBe(ids.length)
    expect(openOffice(store).accounts.map((account) => account.id)).toEqual(openYear(store).accounts.map((account) => account.id))
  })

  it('補助科目を足すと、s_ で始まる同じ ID の補助科目が両方のファイルに入り、保存される。勘定科目の開始残高は変わらない', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    setDepositOpening(store, 100000)

    expect(addBankA(store, 70000)).toEqual({ ok: true })
    await store.flushSaves()

    const deposit = yearAccountByName(openYear(store), '普通預金')
    expect(deposit.subAccounts).toEqual([{ id: expect.stringMatching(/^s_[0-9a-z]{12}$/), name: 'A銀行', kana: 'AGINKOU', visible: true, opening: 70000 }])
    expect(deposit.opening).toBe(100000)
    expect(withoutOpening(deposit)).toEqual(officeAccountByName(openOffice(store), '普通預金'))
    expect(yearAccountByName(await readYear(storage, folder), '普通預金')).toMatchObject({ opening: 100000, subAccounts: [{ opening: 70000 }] })
  })

  it('補助科目の合計が勘定科目の開始残高を超える補助科目も足せて、そのまま保存される。勘定科目の開始残高は変わらない', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    setDepositOpening(store, 100000)
    addBankA(store, 70000)

    expect(store.changeAccounts({ type: 'addSubAccount', accountId: idOf(store, '普通預金'), name: 'B銀行', kana: 'BGINKOU', opening: 50000 })).toEqual({ ok: true })
    await store.flushSaves()

    expect(yearAccountByName(await readYear(storage, folder), '普通預金')).toMatchObject({
      opening: 100000,
      subAccounts: [
        { name: 'A銀行', opening: 70000 },
        { name: 'B銀行', opening: 50000 },
      ],
    })
  })

  it('補助科目の開始残高を変えても、勘定科目の開始残高は変わらない', async () => {
    const { store } = await setupOpenedLedger()
    setDepositOpening(store, 100000)
    addBankA(store, 70000)
    const subId = yearAccountByName(openYear(store), '普通預金').subAccounts[0].id

    expect(store.changeAccounts({ type: 'setOpening', id: subId, opening: 90000 })).toEqual({ ok: true })

    expect(yearAccountByName(openYear(store), '普通預金')).toMatchObject({ opening: 100000, subAccounts: [{ id: subId, opening: 90000 }] })
  })

  it.each([
    ['名前が既にある勘定科目と同じ', { type: 'addAccount', category: 'cash', name: '現金', kana: 'GENKIN2', opening: 0, formLine: null }],
    ['名前が空', { type: 'addAccount', category: 'cash', name: '', kana: 'KARA', opening: 0, formLine: null }],
    ['名前が31文字', { type: 'addAccount', category: 'cash', name: 'あ'.repeat(31), kana: 'A', opening: 0, formLine: null }],
    ['KANA が半角の英字と数字でない', { type: 'addAccount', category: 'cash', name: 'ネット銀行', kana: 'ねっと', opening: 0, formLine: null }],
    ['損益の区分に、開始残高のある勘定科目', { type: 'addAccount', category: 'sga', name: '撮影費', kana: 'SATSUEI', opening: 1000, formLine: 'blank' }],
  ] as const)('%s勘定科目の追加は断り、どちらのファイルも変えない', async (_label, operation) => {
    const { store } = await setupOpenedLedger()
    const office = openOffice(store)
    const year = openYear(store)

    const result = store.changeAccounts(operation)

    expect(result.ok).toBe(false)
    expect(store.office.value).toBe(office)
    expect(store.year.value).toBe(year)
    expect(store.canUndo.value).toBe(false)
  })

  it('30文字の名前は受け付ける（絵文字も1文字と数える）', async () => {
    const { store } = await setupOpenedLedger()
    const name = `${'あ'.repeat(29)}🍎`

    expect(store.changeAccounts({ type: 'addAccount', category: 'cash', name, kana: 'A', opening: 0, formLine: null })).toEqual({ ok: true })
  })

  it('元入金には補助科目を足せない。同じ勘定科目の中で名前が重なる補助科目も足せない', async () => {
    const { store } = await setupOpenedLedger()
    addBankA(store, 0)
    const year = openYear(store)

    expect(store.changeAccounts({ type: 'addSubAccount', accountId: idOf(store, '元入金'), name: '架空の出資', kana: 'KAKUU', opening: 0 }).ok).toBe(false)
    expect(addBankA(store, 0).ok).toBe(false)
    expect(store.year.value).toBe(year)
  })

  it('確定済みの年度では、勘定科目を足せない', async () => {
    const { store } = await setupOpenedLedger()
    store.applyChange('year', (file) => {
      return asClosedYear(file, '2026-05-20T09:30:00+09:00')
    })
    const office = openOffice(store)

    expect(addNetBank(store, 0).ok).toBe(false)
    expect(store.office.value).toBe(office)
  })
})

describe('名前・KANA・表示・確定申告の欄', () => {
  it('名前と KANA を変えると、両方のファイルの勘定科目が変わる', async () => {
    const { store } = await setupOpenedLedger()
    const id = idOf(store, '消耗品費')

    expect(store.changeAccounts({ type: 'rename', id, name: '架空の消耗品' })).toEqual({ ok: true })
    expect(store.changeAccounts({ type: 'setKana', id, kana: 'KAKUUSHOUMOU' })).toEqual({ ok: true })

    const inYear = yearAccountByName(openYear(store), '架空の消耗品')
    expect(inYear).toMatchObject({ id, kana: 'KAKUUSHOUMOU' })
    expect(withoutOpening(inYear)).toEqual(officeAccountByName(openOffice(store), '架空の消耗品'))
  })

  it('事業主貸・事業主借・元入金の名前は変えられない', async () => {
    const { store } = await setupOpenedLedger()

    for (const name of ['事業主貸', '事業主借', '元入金']) {
      expect(store.changeAccounts({ type: 'rename', id: idOf(store, name), name: `架空の${name}` }).ok, name).toBe(false)
    }
    expect(store.canUndo.value).toBe(false)
  })

  it('仕訳で使っていない勘定科目の「表示」を外すと、両方のファイルで visible が偽になる', async () => {
    const { store } = await setupOpenedLedger()
    const id = idOf(store, '定期積立')

    expect(store.changeAccounts({ type: 'setVisible', id, isVisible: false })).toEqual({ ok: true })

    expect(yearAccountByName(openYear(store), '定期積立').visible).toBe(false)
    expect(officeAccountByName(openOffice(store), '定期積立').visible).toBe(false)
  })

  it('仕訳で使っている勘定科目の「表示」は外せない。役割のある勘定科目も、使っていなければ外せる', async () => {
    const { store } = await setupOpenedLedger()
    saveCashExpense(store, '架空の封筒')
    const year = openYear(store)

    expect(store.changeAccounts({ type: 'setVisible', id: ACCOUNT.supplies, isVisible: false }).ok).toBe(false)
    expect(store.year.value).toBe(year)
    expect(store.changeAccounts({ type: 'setVisible', id: idOf(store, '事業主貸'), isVisible: false }).ok).toBe(true)
  })

  it('「表示」を外した勘定科目・補助科目を使うと、両方のファイルで自動で「表示」が付き、1回の取り消しで一緒に戻る', async () => {
    const { store } = await setupOpenedLedger()
    const unpaid = idOf(store, '未払金')
    expect(store.changeAccounts({ type: 'addSubAccount', accountId: unpaid, name: '架空のカード', kana: '', opening: 0 }).ok).toBe(true)
    const sub = officeAccountByName(openOffice(store), '未払金').subAccounts[0].id
    expect(store.changeAccounts({ type: 'setVisible', id: sub, isVisible: false }).ok).toBe(true)
    expect(store.changeAccounts({ type: 'setVisible', id: unpaid, isVisible: false }).ok).toBe(true)
    const visibles = () =>
      [openOffice(store).accounts, openYear(store).accounts].map((accounts) => {
        const account = accounts.find((item) => item.id === unpaid)
        return [account?.visible, account?.subAccounts[0].visible]
      })
    expect(visibles()).toEqual([[false, false], [false, false]])

    // カードを登録すると、カードの未払金の補助科目として使われる
    store.applyChange('office', (file) => ({
      ...file,
      cards: [
        {
          id: 'cd_0000000001',
          name: '架空のカード',
          unpaidSubAccountId: sub,
          payFrom: { type: 'book', accountId: idOf(store, '普通預金'), subAccountId: null },
          closingDay: 15,
          payMonthOffset: 1,
          payDay: 10,
          holidayRule: 'next',
        },
      ],
    }))
    expect(visibles()).toEqual([[true, true], [true, true]])

    await store.undo()
    expect(openOffice(store).cards).toEqual([])
    expect(visibles()).toEqual([[false, false], [false, false]])
    store.redo()
    expect(visibles()).toEqual([[true, true], [true, true]])
  })

  it('損益の勘定科目の確定申告の欄を変えると、両方のファイルで変わる', async () => {
    const { store } = await setupOpenedLedger()
    const id = idOf(store, '新聞図書費')

    expect(store.changeAccounts({ type: 'setFormLine', accountId: id, formLine: 'supplies' })).toEqual({ ok: true })

    expect(yearAccountByName(openYear(store), '新聞図書費').formLine).toBe('supplies')
    expect(officeAccountByName(openOffice(store), '新聞図書費').formLine).toBe('supplies')
  })
})

// 片方のファイルだけ保存された帳簿は、開くときに office.json に合わせる（tests/app/ledger-reconcile.test.ts）。
// 合わせると別の ID で同じ名前が重なるときは、読んだ内容のまま開くので、開いたあとも名前が食い違っている。
describe('合わせられずに、office.json とその年の帳簿のファイルで名前が食い違ったまま開いた帳簿', () => {
  // office.json では「小口現金」が「架空の口座」に変わり、その年の帳簿のファイルでは「現金」が「手元現金」に変わって、別の ID の「架空の口座」が足されている
  async function setupWithDifferentNames() {
    const { storage, store, folder } = await setupOpenedLedger()
    const pettyCashId = idOf(store, '小口現金')
    store.changeAccounts({ type: 'rename', id: pettyCashId, name: '架空の口座' })
    await store.flushSaves()
    const officeText = await storage.readText(folder, 'office.json')
    store.undo()
    store.changeAccounts({ type: 'rename', id: ACCOUNT.cash, name: '手元現金' })
    store.changeAccounts({ type: 'addAccount', category: 'cash', name: '架空の口座', kana: 'KOUZA', opening: 0, formLine: null })
    await store.flushSaves()
    await storage.saveText(folder, 'office.json', officeText, 'd_aaaaaaaaaaaa')
    const opened = await store.openLedger(folder)
    if (!opened.ok) throw new Error(`開き直せなかった: ${JSON.stringify(opened)}`)
    expect(officeAccountByName(openOffice(store), '現金').id).toBe(ACCOUNT.cash)
    expect(yearAccountByName(openYear(store), '手元現金').id).toBe(ACCOUNT.cash)
    return { storage, store, folder }
  }

  it('office.json にだけ残っている名前での追加・改名は断り、どちらのファイルも変えない', async () => {
    const { store } = await setupWithDifferentNames()
    const office = openOffice(store)
    const year = openYear(store)

    expect(store.changeAccounts({ type: 'addAccount', category: 'cash', name: '現金', kana: 'GENKIN2', opening: 0, formLine: null })).toEqual({ ok: false, reason: 'duplicateName' })
    expect(store.changeAccounts({ type: 'rename', id: idOf(store, '小口現金'), name: '現金' })).toEqual({ ok: false, reason: 'duplicateName' })

    expect(store.office.value).toBe(office)
    expect(store.year.value).toBe(year)
  })

  it('受け付けた追加・改名のあとに保存した両方のファイルは、読み込みの検査を通る', async () => {
    const { storage, store, folder } = await setupWithDifferentNames()

    expect(store.changeAccounts({ type: 'addAccount', category: 'cash', name: 'ネット銀行', kana: 'NETTOGINKOU', opening: 0, formLine: null })).toEqual({ ok: true })
    expect(store.changeAccounts({ type: 'rename', id: idOf(store, '小口現金'), name: '架空の小口' })).toEqual({ ok: true })
    await store.flushSaves()

    expect(store.saveError.value).toBeNull()
    expect((await readOffice(storage, folder)).accounts.map((account) => account.name)).toEqual(expect.arrayContaining(['現金', 'ネット銀行', '架空の小口']))
    expect((await readYear(storage, folder)).accounts.map((account) => account.name)).toEqual(expect.arrayContaining(['手元現金', 'ネット銀行', '架空の小口']))
    const reopened = await store.openLedger(folder)
    expect(reopened).toEqual({ ok: true })
  })
})

describe('削除（仕訳で使っている勘定科目・補助科目は削除できない）', () => {
  it('仕訳で使っていない勘定科目は、両方のファイルから消える', async () => {
    const { store } = await setupOpenedLedger()
    addNetBank(store, 0)

    expect(store.changeAccounts({ type: 'delete', id: idOf(store, 'ネット銀行') })).toEqual({ ok: true })

    expect(openYear(store).accounts.some((account) => account.name === 'ネット銀行')).toBe(false)
    expect(openOffice(store).accounts.some((account) => account.name === 'ネット銀行')).toBe(false)
  })

  it('確定した伝票で使っている勘定科目は削除できず、どちらのファイルも変えない', async () => {
    const { store } = await setupOpenedLedger()
    saveCashExpense(store, '架空の封筒')
    const office = openOffice(store)
    const year = openYear(store)

    expect(store.changeAccounts({ type: 'delete', id: ACCOUNT.supplies }).ok).toBe(false)

    expect(store.office.value).toBe(office)
    expect(store.year.value).toBe(year)
  })

  it('入力途中の伝票だけで使っている勘定科目も削除できない', async () => {
    const { store } = await setupOpenedLedger()
    addNetBank(store, 0)
    addDraftVoucher(store, yearAccountByName(openYear(store), 'ネット銀行'))
    const year = openYear(store)

    expect(store.changeAccounts({ type: 'delete', id: idOf(store, 'ネット銀行') }).ok).toBe(false)
    expect(store.year.value).toBe(year)
  })

  it('伝票で使っている補助科目は削除できない。使っていない補助科目は消える', async () => {
    const { store } = await setupOpenedLedger()
    addBankA(store, 0)
    store.changeAccounts({ type: 'addSubAccount', accountId: idOf(store, '普通預金'), name: 'B銀行', kana: 'BGINKOU', opening: 0 })
    const deposit = yearAccountByName(openYear(store), '普通預金')
    const [bankA, bankB] = deposit.subAccounts
    addDraftVoucher(store, deposit, bankA.id)

    expect(store.changeAccounts({ type: 'delete', id: bankA.id }).ok).toBe(false)
    expect(store.changeAccounts({ type: 'delete', id: bankB.id })).toEqual({ ok: true })

    expect(yearAccountByName(openYear(store), '普通預金').subAccounts.map((sub) => sub.name)).toEqual(['A銀行'])
    expect(officeAccountByName(openOffice(store), '普通預金').subAccounts.map((sub) => sub.name)).toEqual(['A銀行'])
  })

  it('役割のある勘定科目は、使っていなくても削除できない', async () => {
    const { store } = await setupOpenedLedger()

    expect(store.changeAccounts({ type: 'delete', id: idOf(store, '事業主貸') }).ok).toBe(false)
  })
})

describe('開始残高と名前の変更の履歴', () => {
  it('名前を変えると account、開始残高を変えると opening の履歴が、cause input で1件ずつ残る', async () => {
    const { store } = await setupOpenedLedger()
    const id = idOf(store, '現金')

    store.changeAccounts({ type: 'setOpening', id, opening: 35000 })
    store.changeAccounts({ type: 'rename', id: idOf(store, '消耗品費'), name: '架空の消耗品' })

    expect(openYear(store).history).toMatchObject([
      { seq: 1, target: 'opening', action: 'edit', cause: 'input', id, before: { name: '現金', opening: 0 }, after: { name: '現金', opening: 35000 } },
      { seq: 2, target: 'account', action: 'edit', cause: 'input', id: ACCOUNT.supplies, before: { name: '消耗品費' }, after: { name: '架空の消耗品' } },
    ])
  })

  it('名前・KANA・開始残高を今と同じ値にしても、帳簿は変わらず、取り消しの1回分も積まれない', async () => {
    const { store } = await setupOpenedLedger()
    const id = idOf(store, '現金')
    const office = openOffice(store)
    const year = openYear(store)

    expect(store.changeAccounts({ type: 'rename', id, name: '現金' })).toEqual({ ok: true })
    expect(store.changeAccounts({ type: 'setKana', id, kana: 'GENKIN' })).toEqual({ ok: true })
    expect(store.changeAccounts({ type: 'setOpening', id, opening: 0 })).toEqual({ ok: true })

    expect(store.office.value).toBe(office)
    expect(store.year.value).toBe(year)
    expect(store.canUndo.value).toBe(false)
  })

  it('KANA と「表示」だけの変更は、履歴に残らない', async () => {
    const { store } = await setupOpenedLedger()

    store.changeAccounts({ type: 'setKana', id: idOf(store, '定期積立'), kana: 'TEIKI' })
    store.changeAccounts({ type: 'setVisible', id: idOf(store, '定期積立'), isVisible: false })

    expect(openYear(store).history).toEqual([])
  })

  it('開始残高のある勘定科目を足す・取り消す・やり直すと、その ID の opening の履歴が1件ずつ残る', async () => {
    const { store } = await setupOpenedLedger()

    addNetBank(store, 35000)
    const id = idOf(store, 'ネット銀行')
    store.undo()
    store.redo()

    const ofBank = openYear(store).history.filter((entry) => entry.id === id)
    expect(ofBank).toMatchObject([
      { target: 'opening', cause: 'input', before: { name: 'ネット銀行', opening: 0 }, after: { name: 'ネット銀行', opening: 35000 } },
      { target: 'opening', cause: 'undo', before: { name: 'ネット銀行', opening: 35000 }, after: { name: 'ネット銀行', opening: 0 } },
      { target: 'opening', cause: 'redo', before: { name: 'ネット銀行', opening: 0 }, after: { name: 'ネット銀行', opening: 35000 } },
    ])
  })

  it('開始残高のある勘定科目・補助科目を消すと、その ID の opening の履歴が1件残る', async () => {
    const { store } = await setupOpenedLedger()
    addNetBank(store, 35000)
    addBankA(store, 800)
    const bankId = idOf(store, 'ネット銀行')
    const subId = yearAccountByName(openYear(store), '普通預金').subAccounts[0].id

    store.changeAccounts({ type: 'delete', id: bankId })
    store.changeAccounts({ type: 'delete', id: subId })

    const history = openYear(store).history
    expect(history.filter((entry) => entry.id === bankId).at(-1)).toMatchObject({ target: 'opening', before: { opening: 35000 }, after: { opening: 0 } })
    expect(history.filter((entry) => entry.id === subId)).toHaveLength(2)
    expect(history.filter((entry) => entry.id === subId).at(-1)).toMatchObject({ target: 'opening', before: { name: 'A銀行', opening: 800 }, after: { name: 'A銀行', opening: 0 } })
  })
  it('開始残高のある勘定科目を消してから取り消しで戻すと、その ID の opening の履歴が、0円から元の額への1件だけ増える', async () => {
    const { store } = await setupOpenedLedger()
    addNetBank(store, 35000)
    const id = idOf(store, 'ネット銀行')
    store.changeAccounts({ type: 'delete', id })
    const beforeUndo = openYear(store).history.filter((entry) => entry.id === id)
    expect(beforeUndo).toHaveLength(2)

    store.undo()

    const afterUndo = openYear(store).history.filter((entry) => entry.id === id)
    expect(afterUndo.slice(0, 2)).toEqual(beforeUndo)
    expect(afterUndo.slice(2)).toMatchObject([
      { target: 'opening', action: 'edit', cause: 'undo', before: { name: 'ネット銀行', opening: 0 }, after: { name: 'ネット銀行', opening: 35000 } },
    ])
    expect(yearAccountByName(openYear(store), 'ネット銀行')).toMatchObject({ id, opening: 35000 })
  })

  it('開始残高のある補助科目を消してから取り消しで戻すと、その ID の opening の履歴が、0円から元の額への1件だけ増える', async () => {
    const { store } = await setupOpenedLedger()
    addBankA(store, 800)
    const id = yearAccountByName(openYear(store), '普通預金').subAccounts[0].id
    store.changeAccounts({ type: 'delete', id })
    const beforeUndo = openYear(store).history.filter((entry) => entry.id === id)
    expect(beforeUndo).toHaveLength(2)

    store.undo()

    const afterUndo = openYear(store).history.filter((entry) => entry.id === id)
    expect(afterUndo.slice(0, 2)).toEqual(beforeUndo)
    expect(afterUndo.slice(2)).toMatchObject([{ target: 'opening', action: 'edit', cause: 'undo', before: { name: 'A銀行', opening: 0 }, after: { name: 'A銀行', opening: 800 } }])
    // 補助科目の開始残高を足し・消しても勘定科目の開始残高は動かないので、普通預金は0のまま（Issue 旧#27）
    expect(yearAccountByName(openYear(store), '普通預金')).toMatchObject({ opening: 0, subAccounts: [{ id, opening: 800 }] })
  })
})

describe('取り消し・やり直し（勘定科目の変更は、両方のファイルで1回分）', () => {
  it('勘定科目を足したあと、取り消し1回で両方のファイルから消え、やり直し1回で両方に戻る', async () => {
    const { storage, store, folder } = await setupOpenedLedger()
    addNetBank(store, 35000)
    const id = idOf(store, 'ネット銀行')

    store.undo()
    await store.flushSaves()

    expect(openOffice(store).accounts.some((account) => account.id === id)).toBe(false)
    expect(openYear(store).accounts.some((account) => account.id === id)).toBe(false)
    expect(store.canUndo.value).toBe(false)
    expect((await readOffice(storage, folder)).accounts.some((account) => account.id === id)).toBe(false)
    expect((await readYear(storage, folder)).accounts.some((account) => account.id === id)).toBe(false)

    store.redo()
    await store.flushSaves()

    expect(officeAccountByName(openOffice(store), 'ネット銀行').id).toBe(id)
    expect(yearAccountByName(openYear(store), 'ネット銀行')).toMatchObject({ id, opening: 35000 })
    expect(officeAccountByName(await readOffice(storage, folder), 'ネット銀行').id).toBe(id)
    expect(yearAccountByName(await readYear(storage, folder), 'ネット銀行').id).toBe(id)
  })

  it('出納帳の行の保存と勘定科目の変更は、別々の1回分として、新しい順に取り消せる', async () => {
    const { store } = await setupOpenedLedger()
    saveCashExpense(store, '架空の封筒')
    store.changeAccounts({ type: 'rename', id: idOf(store, '定期積立'), name: '架空の積立' })

    store.undo()
    expect(yearAccountByName(openYear(store), '定期積立')).toBeDefined()
    expect(officeAccountByName(openOffice(store), '定期積立')).toBeDefined()
    expect(openYear(store).vouchers.map((voucher) => voucher.lines[0]?.text)).toEqual(['架空の封筒'])

    store.undo()
    expect(openYear(store).vouchers).toEqual([])
    expect(store.canUndo.value).toBe(false)
  })
})

// Issue 旧#82
describe('「表示」を外した勘定科目に開始残高を入れたとき', () => {
  it('両方のファイルで「表示」が付き、1回の取り消しで、開始残高と「表示」が両方戻る', async () => {
    const { store } = await setupOpenedLedger()
    const id = idOf(store, '定期預金')
    expect(store.changeAccounts({ type: 'setVisible', id, isVisible: false }).ok).toBe(true)
    const stateOf = () => {
      const account = store.year.value?.accounts.find((item) => item.id === id)
      return { office: openOffice(store).accounts.find((item) => item.id === id)?.visible, year: account?.visible, opening: account?.opening }
    }
    expect(stateOf()).toEqual({ office: false, year: false, opening: 0 })

    expect(store.changeAccounts({ type: 'setOpening', id, opening: 1000 }).ok).toBe(true)
    expect(stateOf()).toEqual({ office: true, year: true, opening: 1000 })

    store.undo()
    expect(stateOf()).toEqual({ office: false, year: false, opening: 0 })
  })
})

describe('開始残高の貸借（画面の上の知らせの条件）', () => {
  it('同じ帳簿の上で、合っている → 合わなくなる（差額が出る）→ 合う → 取り消しで合わなくなる、と追いかける', async () => {
    const { store } = await setupOpenedLedger()
    expect(store.openingBalance.value).toEqual({ debit: 0, credit: 0, difference: 0, isBalanced: true })

    store.changeAccounts({ type: 'setOpening', id: idOf(store, '現金'), opening: 35000 })
    expect(store.openingBalance.value).toEqual({ debit: 35000, credit: 0, difference: 35000, isBalanced: false })

    store.changeAccounts({ type: 'setOpening', id: idOf(store, '元入金'), opening: 35000 })
    expect(store.openingBalance.value).toEqual({ debit: 35000, credit: 35000, difference: 0, isBalanced: true })

    store.undo()
    expect(store.openingBalance.value).toMatchObject({ difference: 35000, isBalanced: false })
  })

  it('損益の勘定科目の開始残高は変えられない', async () => {
    const { store } = await setupOpenedLedger()

    expect(store.changeAccounts({ type: 'setOpening', id: ACCOUNT.supplies, opening: 1000 }).ok).toBe(false)
  })
})

// 補助科目の開始残高を足す・変える・消しても、勘定科目の開始残高は変わらない（Issue 旧#27、保存形式.md 4.2）。
// 訂正・削除の履歴と取り消し・やり直しは、帳簿を置き換える前と後の差から作るので、store を通した結果で確かめる。
describe('補助科目の開始残高の変更と、勘定科目の開始残高の履歴・取り消し', () => {
  type SubOperation = 'add' | 'change' | 'delete'

  // 普通預金の開始残高を 100,000 にし、操作の前の状態まで進める（変える・消すときは、A銀行を 70,000 で足しておく）
  async function setupDeposit(operation: SubOperation) {
    const opened = await setupOpenedLedger()
    setDepositOpening(opened.store, 100000)
    if (operation !== 'add') addBankA(opened.store, 70000)
    return opened
  }

  function runOperation(store: LedgerStore, operation: SubOperation): void {
    const subId = () => yearAccountByName(openYear(store), '普通預金').subAccounts[0].id
    const result =
      operation === 'add'
        ? addBankA(store, 70000)
        : operation === 'change'
          ? store.changeAccounts({ type: 'setOpening', id: subId(), opening: 90000 })
          : store.changeAccounts({ type: 'delete', id: subId() })
    if (!result.ok) throw new Error(`補助科目の${operation}が断られた`)
  }

  // 普通預金の開始残高と、補助科目ごとの開始残高
  function depositOpenings(store: LedgerStore) {
    const deposit = yearAccountByName(openYear(store), '普通預金')
    return { opening: deposit.opening, subAccounts: deposit.subAccounts.map((sub) => ({ name: sub.name, opening: sub.opening })) }
  }

  const CASES: readonly (readonly [string, SubOperation, number, number])[] = [
    ['開始残高のある補助科目を足した', 'add', 0, 70000],
    ['補助科目の開始残高を変えた', 'change', 70000, 90000],
    ['開始残高のある補助科目を消した', 'delete', 70000, 0],
  ]

  it.each(CASES)('%sとき、履歴には補助科目の opening の行だけが1件残り、勘定科目の行は残らない', async (_label, operation, before, after) => {
    const { store } = await setupDeposit(operation)
    const depositId = idOf(store, '普通預金')
    const count = openYear(store).history.length

    runOperation(store, operation)

    const added = openYear(store).history.slice(count)
    expect(added.filter((entry) => entry.id === depositId)).toEqual([])
    expect(added).toMatchObject([{ target: 'opening', action: 'edit', cause: 'input', before: { name: 'A銀行', opening: before }, after: { name: 'A銀行', opening: after } }])
  })

  it.each(CASES)('%sあと、取り消すと操作の前の開始残高に、やり直すと操作の後の開始残高に戻る。勘定科目は通して変わらない', async (_label, operation, before, after) => {
    const { store, storage, folder } = await setupDeposit(operation)
    const depositId = idOf(store, '普通預金')
    const beforeOperation = depositOpenings(store)
    const depositHistory = openYear(store).history.filter((entry) => entry.id === depositId)

    runOperation(store, operation)
    const afterOperation = depositOpenings(store)
    expect(afterOperation).toEqual({ opening: 100000, subAccounts: operation === 'delete' ? [] : [{ name: 'A銀行', opening: after }] })

    store.undo()
    await store.flushSaves()
    expect(depositOpenings(store)).toEqual(beforeOperation)
    expect(beforeOperation).toEqual({ opening: 100000, subAccounts: operation === 'add' ? [] : [{ name: 'A銀行', opening: before }] })
    expect(yearAccountByName(await readYear(storage, folder), '普通預金').opening).toBe(100000)

    store.redo()
    await store.flushSaves()
    expect(depositOpenings(store)).toEqual(afterOperation)
    expect(yearAccountByName(await readYear(storage, folder), '普通預金').opening).toBe(100000)

    // 取り消し・やり直しでも、勘定科目の開始残高の履歴は増えない
    expect(openYear(store).history.filter((entry) => entry.id === depositId)).toEqual(depositHistory)
  })
})

// Issue 旧#27 の前に作った帳簿（保存形式の版1・版2）は、勘定科目の opening に補助科目の分を含めて保存してある（保存形式.md 4.2）。
// 開いても、勘定科目・補助科目の開始残高は保存した値のまま。補助科目に分けていない分は、同じ式（勘定科目 − 補助科目の合計）で出る。
describe('Issue 旧#27 の前に作った、補助科目に開始残高のある帳簿を開く', () => {
  // 普通預金: 1,262,000 = A銀行 800,000 + B銀行 450,000 + 補助科目に分けていない 12,000
  // 定期預金: 100,000 に対して C銀行 120,000（補助科目の合計の方が 20,000 多い）
  const OPENINGS: Record<string, { opening: number; subAccounts: { id: string; name: string; kana: string; opening: number }[] }> = {
    普通預金: {
      opening: 1262000,
      subAccounts: [
        { id: 's_aaaaaaaaaaa1', name: 'A銀行', kana: 'AGINKOU', opening: 800000 },
        { id: 's_aaaaaaaaaaa2', name: 'B銀行', kana: 'BGINKOU', opening: 450000 },
      ],
    },
    定期預金: { opening: 100000, subAccounts: [{ id: 's_aaaaaaaaaaa3', name: 'C銀行', kana: 'CGINKOU', opening: 120000 }] },
  }

  type JsonObject = Record<string, unknown>

  // 版1の帳簿の勘定科目に、補助科目と開始残高を入れる（office.json の側は開始残高を持たない）
  function withSubAccounts(file: JsonObject, hasOpening: boolean): JsonObject {
    const accounts = (file.accounts as JsonObject[]).map((account) => {
      const entry = OPENINGS[account.name as string]
      if (entry === undefined) return account
      const subAccounts = entry.subAccounts.map(({ opening, ...sub }) => (hasOpening ? { ...sub, visible: true, opening } : { ...sub, visible: true }))
      return hasOpening ? { ...account, opening: entry.opening, subAccounts } : { ...account, subAccounts }
    })
    return { ...file, accounts }
  }

  function version1Texts() {
    return { office: toFileText(withSubAccounts(createVersion1Office(), false)), year: toFileText(withSubAccounts(createVersion1Year(), true)) }
  }

  // 版1の2つのファイルを読んで、今の版で書き出したもの
  function version2Texts() {
    const texts = version1Texts()
    const office = parseOfficeFile(texts.office)
    const year = parseYearFile(texts.year)
    if (!office.ok || !year.ok) throw new Error('版1の帳簿が読み込みの検査に通らない')
    const yearText = serializeYearFile(year.value)
    if (!yearText.ok) throw new Error('その年の帳簿のファイルを書き出せない')
    return { office: serializeOfficeFile(office.value), year: yearText.value }
  }

  async function openWith(texts: { office: string; year: string }) {
    expect(V1_YEAR).toBe(TEST_YEAR)
    const storage = createTestStorage()
    const folder = await storage.createYearFolder('架空の補助科目のある帳簿')
    if (folder === null) throw new Error('年度のフォルダを作れなかった')
    await storage.saveText(folder, 'office.json', texts.office, 'd_aaaaaaaaaaaa')
    await storage.saveText(folder, `${TEST_YEAR}.json`, texts.year, 'd_aaaaaaaaaaaa')
    const { store } = await setupStore({ storage })
    expect(await store.openLedger(folder)).toEqual({ ok: true })
    await store.flushSaves()
    return { storage, store, folder }
  }

  it.each([
    ['版1', version1Texts],
    ['版2', version2Texts],
  ] as const)('%sの帳簿を開いても、勘定科目・補助科目の開始残高は保存した値のまま', async (_label, textsOf) => {
    const { storage, store, folder } = await openWith(textsOf())

    for (const [name, expected] of Object.entries(OPENINGS)) {
      const account = yearAccountByName(openYear(store), name)
      expect(account.opening).toBe(expected.opening)
      expect(account.subAccounts.map((sub) => ({ id: sub.id, opening: sub.opening }))).toEqual(expected.subAccounts.map((sub) => ({ id: sub.id, opening: sub.opening })))
      // 開いたあとに保存したファイルでも同じ
      expect(yearAccountByName(await readYear(storage, folder), name).opening).toBe(expected.opening)
    }
    expect(openingWithoutSubAccount(yearAccountByName(openYear(store), '普通預金'))).toBe(12000)
    expect(openingWithoutSubAccount(yearAccountByName(openYear(store), '定期預金'))).toBe(-20000)
  })
})
