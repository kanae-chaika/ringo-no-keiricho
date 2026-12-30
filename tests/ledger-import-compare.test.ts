import { describe, expect, it } from 'vitest'
import { editAssets, splitImportedAssets } from '@core/closing'
import { readRingoText, readTien } from '@core/io'
import { buildImportVouchers, compareImportedTrialBalance, numberNewVouchers, planImportOpenings } from '@core/ledger'
import type { ImportResolution } from '@core/ledger'
import type { ImportedJournal, PendingVoucher, YearFile } from '@core/model'
import { IMPORT_AT, accountIdOf, createImportYear, importContext, importedJournal, resolveByName, simpleVoucher, vouchersTotaling } from './fixtures/importBook'
import { ringoTextBytes, textLine } from './fixtures/ringoText'
import { TIEN_CODE, buildTienBytes, createTienSpec, tienSide } from './fixtures/tienFile'

// 取り込んだあとの試算表を、元の帳簿と比べる（要件定義.md 7章、Issue 旧#59）。
//   元の側: 取り込んだ仕訳と開始残高を、当て先の勘定科目ごとに足したもの
//   取り込んだあとの側: 今ある試算表の計算（calculateBalances）
// 開始残高の入っていない取り込み元（書き出しテキスト）では、開始残高を比べない。

// 架空の .tien の、使う人が足した勘定科目の当て先（取り込み先の年度に、同じ名前の勘定科目は無い）
const ALIASES = { ネット銀行: '当座預金', 休止口座: '小口現金', 外注工賃: '外注費', 研修費: '雑費' }

function numbered(year: YearFile, vouchers: readonly PendingVoucher[]): YearFile {
  const result = numberNewVouchers(vouchers, year.lastVoucherNo, IMPORT_AT)
  return { ...year, vouchers: result.vouchers, lastVoucherNo: result.lastVoucherNo }
}

// 架空の .tien を読み、開始残高を入れ、登録する資産を登録し、残りの仕訳から伝票を作った年度
function importTien(): { journal: ImportedJournal; year: YearFile; resolution: ImportResolution } {
  const read = readTien(buildTienBytes(createTienSpec()))
  if (!read.ok) throw new Error(`断られた: ${read.rejection.kind}（${read.rejection.message}）`)
  const book = read.value
  const empty = createImportYear()
  const resolution = resolveByName(empty, book.journal, ALIASES)

  const openings = planImportOpenings(empty, book.journal.openings, resolution)
  if (openings.type !== 'set') throw new Error(`開始残高を入れられない: ${openings.type}`)
  let year: YearFile = {
    ...empty,
    accounts: empty.accounts.map((account) => ({
      ...account,
      opening: openings.openings.find((item) => item.accountId === account.id && item.subAccountId === null)?.opening ?? 0,
      subAccounts: account.subAccounts.map((sub) => ({ ...sub, opening: openings.openings.find((item) => item.accountId === account.id && item.subAccountId === sub.id)?.opening ?? 0 })),
    })),
  }

  const context = { ...importContext(), newAssetId: () => 'e_laptop000001' }
  const split = splitImportedAssets(book, book.journal, year, resolution)
  for (const item of split.registered) {
    const edited = editAssets(year, { type: 'add', ...item.values }, context)
    if (!edited.ok) throw new Error(`登録する資産を、アプリが断った: ${edited.reason}`)
    year = numbered({ ...year, assets: edited.year.assets }, edited.year.vouchers)
  }
  const built = buildImportVouchers(split.journal, year, resolution, context)
  if (!built.ok) throw new Error(`伝票を作れない: ${JSON.stringify(built.rejections)}`)
  // 元の側には、資産の仕訳を外す前の仕訳を渡す（アプリの伝票に置き換えた結果も、試算表で確かめるため）
  return { journal: book.journal, year: numbered(year, [...year.vouchers, ...built.vouchers]), resolution }
}

function rowOf(result: ReturnType<typeof compareImportedTrialBalance>, accountId: string) {
  const found = result.accounts.find((row) => row.accountId === accountId)
  if (found === undefined) throw new Error(`勘定科目 ${accountId} の行が無い`)
  return found
}

describe('.tien を取り込んだあとの試算表を、元の帳簿と比べる', () => {
  it('全部の勘定科目と総計が、元の帳簿と一致する（資産の仕訳をアプリの伝票に置き換えたあとも）', () => {
    const { journal, year, resolution } = importTien()

    const result = compareImportedTrialBalance(journal, year, resolution)

    expect(year.assets).toHaveLength(1)
    expect(result.accounts.filter((row) => !row.isMatched)).toEqual([])
    expect(result.isMatched).toBe(true)
    // 借方・貸方の合計は 419,280（tests/fixtures/tienFile.ts の仕訳）
    expect(result.total.source).toMatchObject({ debitTotal: 419280, creditTotal: 419280 })
    expect(result.total.imported).toMatchObject({ debitTotal: 419280, creditTotal: 419280 })
  })

  it('勘定科目ごとに、元の側と取り込んだあとの側の、開始残高・借方合計・貸方合計・終了残高を返す', () => {
    const { journal, year, resolution } = importTien()

    const result = compareImportedTrialBalance(journal, year, resolution)

    // 現金: 開始 50,000、貸方 1,280 + 12,000
    const cash = { opening: 50000, debitTotal: 0, creditTotal: 13280, ending: 36720 }
    expect(rowOf(result, accountIdOf(year, '現金'))).toEqual({ accountId: accountIdOf(year, '現金'), source: cash, imported: cash, isMatched: true })
    // 当座預金（ネット銀行の当て先）: 開始 20,000、貸方 30,000
    expect(rowOf(result, accountIdOf(year, '当座預金')).source).toEqual({ opening: 20000, debitTotal: 0, creditTotal: 30000, ending: -10000 })
    // 工具器具備品: 開始 180,000、貸方 60,000（アプリの減価償却の伝票）
    expect(rowOf(result, accountIdOf(year, '工具器具備品')).imported).toEqual({ opening: 180000, debitTotal: 0, creditTotal: 60000, ending: 120000 })
  })

  it('取り込んだあとの伝票の金額が1円違えば、その伝票の勘定科目だけが一致しない', () => {
    const { journal, year, resolution } = importTien()
    const changed: YearFile = {
      ...year,
      vouchers: year.vouchers.map((voucher) => {
        if (voucher.draft || voucher.kind !== 'import' || voucher.origin.line !== 1) return voucher
        // 1/8 消耗品費 1,280 / 現金 を、1,281円にする
        return { ...voucher, lines: voucher.lines.map((line) => ({ ...line, debit: line.debit && { ...line.debit, amount: 1281 }, credit: line.credit && { ...line.credit, amount: 1281 } })) }
      }),
    }

    const result = compareImportedTrialBalance(journal, changed, resolution)

    expect(result.isMatched).toBe(false)
    expect(result.accounts.filter((row) => !row.isMatched).map((row) => row.accountId).sort()).toEqual([accountIdOf(year, '現金'), accountIdOf(year, '消耗品費')].sort())
    expect(rowOf(result, accountIdOf(year, '消耗品費'))).toMatchObject({ source: { debitTotal: 1280 }, imported: { debitTotal: 1281 } })
  })

  it('開始残高が1円違えば、その勘定科目が一致しない', () => {
    const { journal, year, resolution } = importTien()
    const changed: YearFile = { ...year, accounts: year.accounts.map((account) => (account.name === '現金' ? { ...account, opening: 50001 } : account)) }

    const result = compareImportedTrialBalance(journal, changed, resolution)

    expect(result.isMatched).toBe(false)
    expect(result.accounts.filter((row) => !row.isMatched).map((row) => row.accountId)).toEqual([accountIdOf(year, '現金')])
  })

  it('元の帳簿の金額が違うとき（.tien の仕訳が1円多い）も、一致しない', () => {
    const { year, resolution } = importTien()
    const spec = createTienSpec()
    spec.entries[0] = { ...spec.entries[0], debit: tienSide(TIEN_CODE.supplies, 1281), credit: tienSide(TIEN_CODE.cash, 1281) }
    const read = readTien(buildTienBytes(spec))
    if (!read.ok) throw new Error(`断られた: ${read.rejection.kind}`)

    const result = compareImportedTrialBalance(read.value.journal, year, resolution)

    expect(result.isMatched).toBe(false)
    expect(rowOf(result, accountIdOf(year, '消耗品費'))).toMatchObject({ source: { debitTotal: 1281 }, imported: { debitTotal: 1280 }, isMatched: false })
  })
})

describe('書き出しテキストを取り込んだあとの試算表を、元の帳簿と比べる', () => {
  function importText(): { journal: ImportedJournal; year: YearFile; resolution: ImportResolution } {
    const lines = [
      textLine({ flag: '1000', date: '20250108', debit: { account: '消耗品費', amount: 1280 }, credit: { account: '現金', amount: 1280 }, text: '文房具' }),
      textLine({ flag: '1111', date: '00000000', debit: { account: '減価償却費', amount: 60000 }, credit: { account: '工具器具備品', amount: 60000 }, text: '' }),
    ]
    const read = readRingoText(ringoTextBytes(lines))
    if (!read.ok) throw new Error(`断られた: ${read.rejection.kind}`)
    // 開始残高は、手で入れてある（書き出しテキストには入っていない）
    const empty = createImportYear()
    const amounts: Record<string, number> = { 現金: 50000, 工具器具備品: 180000, 元入金: 230000 }
    const base: YearFile = { ...empty, accounts: empty.accounts.map((account) => ({ ...account, opening: amounts[account.name] ?? 0 })) }
    const resolution = resolveByName(base, read.value)
    const built = buildImportVouchers(read.value, base, resolution, importContext())
    if (!built.ok) throw new Error(`伝票を作れない: ${JSON.stringify(built.rejections)}`)
    return { journal: read.value, year: numbered(base, built.vouchers), resolution }
  }

  it('.tien と同じ計算で比べる。開始残高は比べないので、年度に開始残高があっても一致する', () => {
    const { journal, year, resolution } = importText()

    const result = compareImportedTrialBalance(journal, year, resolution)

    expect(result.isMatched).toBe(true)
    expect(result.accounts.filter((row) => !row.isMatched)).toEqual([])
    expect(rowOf(result, accountIdOf(year, '現金'))).toMatchObject({ source: { debitTotal: 0, creditTotal: 1280 }, imported: { debitTotal: 0, creditTotal: 1280 } })
    expect(result.total.source).toMatchObject({ debitTotal: 61280, creditTotal: 61280 })
  })

  it('当て先の決まっていない名前があれば、その名前を返し、一致しない（その金額は元の側の総計に入る）', () => {
    const { journal, year } = importText()
    const resolution = resolveByName(year, journal)
    const withUnknown: ImportedJournal = { ...journal, vouchers: [...journal.vouchers, { sourceLine: 3, closing: false, date: '2025-02-01', lines: [{ sourceLine: 3, debit: { accountName: '雑費X', subAccountName: null, division: null, amount: 100 }, credit: { accountName: '現金', subAccountName: null, division: null, amount: 100 }, text: '' }] }] }

    const result = compareImportedTrialBalance(withUnknown, year, resolution)

    expect(result.isMatched).toBe(false)
    expect(result.unresolved).toEqual([{ kind: 'unresolvedAccount', name: '雑費X' }])
    expect(result.total.source).toMatchObject({ debitTotal: 61380, creditTotal: 61380 })
  })

  it('取り込んだあとの伝票が1件足りなければ、一致しない', () => {
    const { journal, year, resolution } = importText()

    const result = compareImportedTrialBalance(journal, { ...year, vouchers: year.vouchers.slice(0, 1) }, resolution)

    expect(result.isMatched).toBe(false)
    expect(result.accounts.filter((row) => !row.isMatched).map((row) => row.accountId).sort()).toEqual([accountIdOf(year, '工具器具備品'), accountIdOf(year, '減価償却費')].sort())
  })
})

// 1行の金額は上限までに収まっていても、伝票をまたいだ合計は、正しく計算できる範囲（Number.MAX_SAFE_INTEGER）を超えることがある
describe('伝票をまたいだ合計が、計算できる範囲を超えるとき', () => {
  const ONE_PAIR = [['消耗品費', '現金']] as const

  function compare(journal: ImportedJournal, imported: ImportedJournal, empty = createImportYear()) {
    const resolution = resolveByName(empty, journal)
    const built = buildImportVouchers(imported, empty, resolution, importContext())
    if (!built.ok) throw new Error(`伝票を作れない: ${JSON.stringify(built.rejections)}`)
    return compareImportedTrialBalance(journal, numbered(empty, built.vouchers), resolution)
  }

  it.each([
    { opening: 4, expenseFirst: true, outOfRange: false },
    { opening: 4, expenseFirst: false, outOfRange: true },
    { opening: 2, expenseFirst: false, outOfRange: false },
  ])('取り込み先の途中残高を検査する（開始 $opening 円、支出先行 $expenseFirst）', ({ opening, expenseFirst, outOfRange }) => {
    const year = createImportYear()
    const base = { ...year, accounts: year.accounts.map((account) => (account.name === '現金' || account.name === '元入金' ? { ...account, opening } : account)) }
    const sales = vouchersTotaling(Number.MAX_SAFE_INTEGER - 2, [['現金', '売上高']])
    const expense = simpleVoucher(90_073, '2025-01-08', '消耗品費', '現金', 2)
    const journal = importedJournal(expenseFirst ? [expense, ...sales] : [...sales, expense])

    const result = compare(journal, journal, base)

    const cash = rowOf(result, accountIdOf(base, '現金')).imported
    expect(cash.opening).toBe(opening)
    expect(Number.isSafeInteger(cash.ending)).toBe(true)
    expect(result.total.imported).toEqual({ debitTotal: Number.MAX_SAFE_INTEGER, creditTotal: Number.MAX_SAFE_INTEGER })
    expect({ isOutOfRange: result.isOutOfRange, isMatched: result.isMatched }).toEqual({ isOutOfRange: outOfRange, isMatched: !outOfRange })
    if (!outOfRange) expect(cash.ending).toBe(Number.MAX_SAFE_INTEGER - (4 - opening))
  })

  it('合計がちょうど上限なら、今までどおり比べて一致する', () => {
    const journal = importedJournal(vouchersTotaling(Number.MAX_SAFE_INTEGER, ONE_PAIR))

    const result = compare(journal, journal)

    expect(result.total.source).toEqual({ debitTotal: Number.MAX_SAFE_INTEGER, creditTotal: Number.MAX_SAFE_INTEGER })
    expect(result.isMatched).toBe(true)
  })

  it('合計が上限を1円でも超えたら、同じ仕訳どうしでも一致としない', () => {
    const journal = importedJournal(vouchersTotaling(Number.MAX_SAFE_INTEGER, ONE_PAIR, 1))

    expect(compare(journal, journal).isMatched).toBe(false)
  })

  it('取り込んだあとの総計だけが範囲を超えても、通常の差額を返さない', () => {
    const pairs = [['消耗品費', '現金'], ['通信費', '普通預金']] as const
    const journal = importedJournal(vouchersTotaling(Number.MAX_SAFE_INTEGER, pairs))
    const imported = importedJournal(vouchersTotaling(Number.MAX_SAFE_INTEGER, pairs, 1))

    const result = compare(journal, imported)

    expect(result.isOutOfRange).toBe(true)
    expect(result.isMatched).toBe(false)
  })

  it('取り込んだあとの金額が1円違うのに、丸められて合計が同じ値になるときも、一致としない', () => {
    const journal = importedJournal(vouchersTotaling(Number.MAX_SAFE_INTEGER, ONE_PAIR, 1))
    const oneYenMore = importedJournal(vouchersTotaling(Number.MAX_SAFE_INTEGER, ONE_PAIR, 2))

    expect(compare(journal, oneYenMore).isMatched).toBe(false)
  })

  it('勘定科目ごとの合計は範囲の中でも、総計が範囲を超えたら、一致としない', () => {
    const journal = importedJournal(vouchersTotaling(Number.MAX_SAFE_INTEGER, [['消耗品費', '現金'], ['通信費', '普通預金']], 1))

    const result = compare(journal, journal)

    expect(result.accounts.every((row) => Number.isSafeInteger(row.source.debitTotal) && Number.isSafeInteger(row.source.creditTotal))).toBe(true)
    expect(result.isMatched).toBe(false)
  })
})
