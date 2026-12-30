import { describe, expect, it } from 'vitest'
import { parseOfficeFile, parseYearFile, serializeOfficeFile, serializeYearFile } from '@core/io'
import { cashbookRowInputFromVoucher, listCashbookTabCandidates } from '@core/ledger'
import type { CashbookTab } from '@core/ledger'
import type { Voucher, YearFile } from '@core/model'
import type { LedgerStorage } from '../../src/storage/types'
import type { LedgerStore } from '../../src/stores/ledger'
import { V1_ACCOUNT, V1_ADDED_ACCOUNT, V1_VOUCHER, V1_YEAR, createVersion1Office, createVersion1Year, toFileText } from '../fixtures/version1Book'
import { TEST_YEAR, createTestStorage, setupStore } from './support'

// 先頭が式の記号の摘要・名前がある帳簿（Issue 旧#35）。
// 帳簿にある摘要と名前は変えず、帳簿もそのまま開ける。開いても入力途中に戻らず、取り消し・やり直しでも同じ。
// 読み込みと取り込みでは止めない。その行を次に修正するときに、入力途中になる。

type JsonObject = Record<string, unknown>

const SALE_TEXT = '-架空の売上'
const ENVELOPE_TEXT = '＝架空の封筒'
const TRAINING_NAME = '+架空の研修費'

// 版1の帳簿の、確定した伝票2つの摘要と、追加した勘定科目1つの名前を、先頭が記号のものにする
function withSymbols(file: JsonObject): JsonObject {
  const accounts = (file.accounts as JsonObject[]).map((account) => (account.id === V1_ADDED_ACCOUNT.training ? { ...account, name: TRAINING_NAME } : account))
  if (file.vouchers === undefined) return { ...file, accounts }
  const texts: Record<string, string> = { [V1_VOUCHER.sale]: SALE_TEXT, [V1_VOUCHER.envelope]: ENVELOPE_TEXT }
  const vouchers = (file.vouchers as JsonObject[]).map((voucher) => {
    const text = texts[voucher.id as string]
    if (text === undefined) return voucher
    return { ...voucher, lines: (voucher.lines as JsonObject[]).map((line) => ({ ...line, text })) }
  })
  return { ...file, accounts, vouchers }
}

function version1Texts() {
  return { office: toFileText(withSymbols(createVersion1Office())), year: toFileText(withSymbols(createVersion1Year())) }
}

// 版1の2つのファイルを読んで、今の版で書き出したもの
function version2Texts() {
  const texts = version1Texts()
  const office = parseOfficeFile(texts.office)
  const year = parseYearFile(texts.year)
  if (!office.ok || !year.ok) throw new Error('記号のある版1の帳簿が読み込みの検査に通らない')
  const yearText = serializeYearFile(year.value)
  if (!yearText.ok) throw new Error('その年の帳簿のファイルを書き出せない')
  return { office: serializeOfficeFile(office.value), year: yearText.value }
}

async function openWith(texts: { office: string; year: string }) {
  expect(V1_YEAR).toBe(TEST_YEAR)
  const storage = createTestStorage()
  const folder = await storage.createYearFolder('架空の記号のある帳簿')
  if (folder === null) throw new Error('年度のフォルダを作れなかった')
  await storage.saveText(folder, 'office.json', texts.office, 'd_aaaaaaaaaaaa')
  await storage.saveText(folder, `${TEST_YEAR}.json`, texts.year, 'd_aaaaaaaaaaaa')
  const { store } = await setupStore({ storage })
  expect(await store.openLedger(folder)).toEqual({ ok: true })
  await store.flushSaves()
  return { storage, store, folder }
}

async function readYear(storage: LedgerStorage, folder: string): Promise<YearFile> {
  const result = parseYearFile(await storage.readText(folder, `${TEST_YEAR}.json`))
  if (!result.ok) throw new Error(`その年の帳簿のファイルが検査に通らない: ${JSON.stringify(result.issues)}`)
  return result.value
}

function openYear(store: LedgerStore): YearFile {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
}

function voucherOf(year: YearFile, id: string): Voucher {
  const found = year.vouchers.find((voucher) => voucher.id === id)
  if (found === undefined) throw new Error(`伝票 ${id} がない`)
  return found
}

function cashTab(year: YearFile): CashbookTab {
  const tab = listCashbookTabCandidates(year).find((item) => item.accountId === V1_ACCOUNT.cash)
  if (tab === undefined) throw new Error('現金のタブがない')
  return tab
}

const SOURCES = [
  ['版1', version1Texts],
  ['版2', version2Texts],
] as const

describe('記号のある帳簿を開く', () => {
  it.each(SOURCES)('%sの帳簿を開いても、摘要と名前は変わらず、確定した伝票は確定したまま', async (_label, textsOf) => {
    const { storage, store, folder } = await openWith(textsOf())

    for (const year of [openYear(store), await readYear(storage, folder)]) {
      expect(voucherOf(year, V1_VOUCHER.sale)).toMatchObject({ no: 1, draft: false, date: '2026-01-10', lines: [{ text: SALE_TEXT }] })
      expect(voucherOf(year, V1_VOUCHER.envelope)).toMatchObject({ no: 2, draft: false, date: '2026-02-05', lines: [{ text: ENVELOPE_TEXT }] })
      expect(year.accounts.find((account) => account.id === V1_ADDED_ACCOUNT.training)?.name).toBe(TRAINING_NAME)
      expect(year.history).toEqual([])
    }
    expect(store.office.value?.accounts.find((account) => account.id === V1_ADDED_ACCOUNT.training)?.name).toBe(TRAINING_NAME)
    expect(store.canUndo.value).toBe(false)
  })
})

describe('記号のある帳簿の、取り消し・やり直し', () => {
  it('別の行を足して、取り消し・やり直しをしても、記号の摘要の伝票は同じ中身で、確定したまま', async () => {
    const { store } = await openWith(version2Texts())
    const before = voucherOf(openYear(store), V1_VOUCHER.sale)
    const year = openYear(store)

    store.saveCashbookRow({
      voucherId: null,
      tab: cashTab(year),
      input: { dateInput: '3/3', counterpartAccountId: V1_ACCOUNT.supplies, subAccountId: null, text: '架空の切手', incomeInput: '', expenseInput: '840', businessPercentInput: null },
    })
    expect(voucherOf(openYear(store), V1_VOUCHER.sale)).toEqual(before)

    store.undo()
    expect(voucherOf(openYear(store), V1_VOUCHER.sale)).toEqual(before)

    store.redo()
    expect(voucherOf(openYear(store), V1_VOUCHER.sale)).toEqual(before)
    expect(openYear(store).vouchers.some((voucher) => voucher.lines[0]?.text === '架空の切手')).toBe(true)
  })

  it('記号の摘要の行の金額を直すと、入力途中になる。取り消すと元の確定した伝票に戻り、やり直すとまた入力途中になる', async () => {
    const { storage, store, folder } = await openWith(version2Texts())
    const year = openYear(store)
    const before = voucherOf(year, V1_VOUCHER.sale)
    const input = cashbookRowInputFromVoucher(before, cashTab(year), year)
    if (input === null) throw new Error('行の入力に戻せない')

    store.saveCashbookRow({ voucherId: before.id, tab: cashTab(year), input: { ...input, incomeInput: '31000' } })
    expect(voucherOf(openYear(store), V1_VOUCHER.sale)).toMatchObject({ draft: true, lines: [{ text: SALE_TEXT }] })

    store.undo()
    await store.flushSaves()
    expect(voucherOf(openYear(store), V1_VOUCHER.sale)).toEqual(before)
    expect(voucherOf(await readYear(storage, folder), V1_VOUCHER.sale)).toEqual(before)

    store.redo()
    expect(voucherOf(openYear(store), V1_VOUCHER.sale)).toMatchObject({ draft: true, lines: [{ text: SALE_TEXT }] })
  })

  it('記号の摘要の行の日付と金額を、同じ値のまま違う書き方で打ち直しても、確定したままで、履歴も残らない', async () => {
    const { store } = await openWith(version2Texts())
    const before = openYear(store)
    const sale = voucherOf(before, V1_VOUCHER.sale)
    const input = cashbookRowInputFromVoucher(sale, cashTab(before), before)
    if (input === null) throw new Error('行の入力に戻せない')

    store.saveCashbookRow({ voucherId: sale.id, tab: cashTab(before), input: { ...input, dateInput: '0110', incomeInput: '30,000' } })

    expect(openYear(store)).toEqual(before)
    expect(store.canUndo.value).toBe(false)
  })

  it('記号の名前の勘定科目の、KANA を変えて取り消しても、やり直しても、名前は変わらない', async () => {
    const { store } = await openWith(version2Texts())
    const yearAccount = () => openYear(store).accounts.find((account) => account.id === V1_ADDED_ACCOUNT.training)
    const officeAccountName = () => store.office.value?.accounts.find((account) => account.id === V1_ADDED_ACCOUNT.training)?.name

    expect(store.changeAccounts({ type: 'setKana', id: V1_ADDED_ACCOUNT.training, kana: 'KAKUU' }).ok).toBe(true)

    store.undo()
    expect(yearAccount()).toMatchObject({ name: TRAINING_NAME, kana: 'KENSHUUHI' })
    expect(officeAccountName()).toBe(TRAINING_NAME)

    store.redo()
    expect(yearAccount()).toMatchObject({ name: TRAINING_NAME, kana: 'KAKUU' })
    expect(officeAccountName()).toBe(TRAINING_NAME)
  })
})
