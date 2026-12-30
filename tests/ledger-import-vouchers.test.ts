import { describe, expect, it } from 'vitest'
import { readRingoText, readTien, validateYearFile } from '@core/io'
import { buildImportVouchers, importOrigin, numberNewVouchers } from '@core/ledger'
import type { ImportSource, ImportedJournal, PendingVoucher, YearFile } from '@core/model'
import { IMPORT_AT, accountIdOf, createImportYear, importContext, importedEntry, importedJournal, importedLine, importedVoucher, resolveByName, simpleVoucher, subAccountIdOf } from './fixtures/importBook'
import { ringoTextBytes, textLine } from './fixtures/ringoText'
import { TIEN_CODE, TIEN_REGULAR_DATE, buildTienBytes, createTienSpec, tienSide } from './fixtures/tienFile'

// 取り込んだ仕訳から、帳簿の形の伝票を作る（Issue 旧#59 の人の回答 Q9・Q10、保存形式.md 4.3）。
//   origin は { source, line }。source は取り込み元（RingoKeiriTien は ringo、CSV は yayoi・moneyforward・csv。旧#60）。
//   line は、書き出しテキストと CSV ではファイルの行番号、.tien では仕訳の配列の何番目か（どれも伝票の1行目。1から）
//   元の伝票番号は使わない（番号と記帳日は、開いている帳簿を置き換える所が入れる）
//   事業部は使わない（事業部をまとめた金額で入れる）

function build(journal: ImportedJournal, year: YearFile = createImportYear(), aliases: Record<string, string> = {}, source: ImportSource = 'ringo') {
  return buildImportVouchers(journal, year, resolveByName(year, journal, aliases), importContext(source))
}

function vouchersOf(result: ReturnType<typeof buildImportVouchers>): PendingVoucher[] {
  if (!result.ok) throw new Error(`断られた: ${JSON.stringify(result.rejections)}`)
  return result.vouchers
}

describe('帳簿の形の伝票を作る', () => {
  it('.tien の元の伝票番号を使わず、仕訳の配列の何番目かを origin に持つ', () => {
    const spec = createTienSpec()
    spec.assets = []
    // 定型伝票が2件、伝票7（行が2つ）、伝票8（行が1つ）
    spec.entries = [
      { date: TIEN_REGULAR_DATE, no: -1, kind: 0, debit: tienSide(TIEN_CODE.rent, 70000), credit: tienSide(TIEN_CODE.cash, 70000), text: '' },
      { date: TIEN_REGULAR_DATE, no: -2, kind: 0, debit: tienSide(TIEN_CODE.supplies, 500), credit: tienSide(TIEN_CODE.cash, 500), text: '' },
      { date: '2025-02-10', no: 7, kind: 0, debit: tienSide(TIEN_CODE.rent, 70000), credit: null, text: '家賃' },
      { date: '2025-02-10', no: 7, kind: 0, debit: null, credit: tienSide(TIEN_CODE.cash, 70000), text: '' },
      { date: '2025-03-01', no: 8, kind: 1, debit: tienSide(TIEN_CODE.supplies, 1280), credit: tienSide(TIEN_CODE.cash, 1280), text: '文房具' },
    ]
    const read = readTien(buildTienBytes(spec))
    if (!read.ok) throw new Error(`断られた: ${read.rejection.kind}`)

    const vouchers = vouchersOf(build(read.value.journal))

    expect(vouchers.map((voucher) => [voucher.kind, voucher.draft, voucher.no, voucher.enteredAt, voucher.origin])).toEqual([
      ['import', false, null, null, { source: 'ringo', line: 3 }],
      ['import', false, null, null, { source: 'ringo', line: 5 }],
    ])
  })

  it.each<ImportSource>(['ringo', 'yayoi', 'moneyforward', 'csv'])('origin は、取り込み元（%s）と、取り込んだ伝票の行（sourceLine）から作る', (source) => {
    expect(importOrigin(source, simpleVoucher(42, '2025-01-08', '消耗品費', '現金', 1280))).toEqual({ source, line: 42 })
  })

  it.each<ImportSource>(['yayoi', 'moneyforward', 'csv'])('取り込み元が %s のときは、どの伝票の origin.source も ringo でなく、その取り込み元になる', (source) => {
    const journal = importedJournal([simpleVoucher(2, '2025-01-08', '消耗品費', '現金', 1280), simpleVoucher(5, '2025-02-01', '通信費', '現金', 8000)])

    const vouchers = vouchersOf(build(journal, createImportYear(), {}, source))

    expect(vouchers.map((voucher) => voucher.origin)).toEqual([
      { source, line: 2 },
      { source, line: 5 },
    ])
  })

  it('CSV の決算整理の伝票は、日付を持っていても、年度の12月31日の決算整理にして、最後に並べる', () => {
    const closing = { ...simpleVoucher(2, '2025-12-31', '減価償却費', '工具器具備品', 60000), closing: true }
    const journal = importedJournal([closing, simpleVoucher(3, '2025-03-01', '消耗品費', '現金', 100)])

    const vouchers = vouchersOf(build(journal, createImportYear(), {}, 'yayoi'))

    expect(vouchers.map((voucher) => [voucher.origin, voucher.date, voucher.closing])).toEqual([
      [{ source: 'yayoi', line: 3 }, '2025-03-01', false],
      [{ source: 'yayoi', line: 2 }, '2025-12-31', true],
    ])
  })

  it('CSV の決算整理の伝票の日付が年度の外なら、年度の外の日付として断る', () => {
    const closing = { ...simpleVoucher(4, '2024-12-31', '減価償却費', '工具器具備品', 60000), closing: true }

    const result = build(importedJournal([closing]), createImportYear(), {}, 'moneyforward')

    if (result.ok) throw new Error('断られるはずの仕訳から伝票を作った')
    expect(result.rejections).toEqual([{ kind: 'dateOutsideYear', line: 4 }])
  })

  it('行が2つ以上の伝票は、片側だけの行を持つ振替の形にする。名前は、当て先の勘定科目・補助科目の名前にする', () => {
    const year = createImportYear()
    const journal = importedJournal([
      importedVoucher('2025-02-10', [importedLine(1, importedEntry('地代家賃', 70000), null, '家賃'), importedLine(2, importedEntry('外注工賃', 8000), null, '=作業'), importedLine(3, null, importedEntry('普通預金', 78000, 'A銀行'))]),
    ])

    const vouchers = vouchersOf(build(journal, year, { 外注工賃: '外注費' }))

    expect(vouchers).toHaveLength(1)
    expect(vouchers[0]).toEqual({
      id: vouchers[0].id,
      kind: 'import',
      origin: { source: 'ringo', line: 1 },
      draft: false,
      closing: false,
      date: '2025-02-10',
      no: null,
      enteredAt: null,
      businessPercent: null,
      createdAt: IMPORT_AT,
      updatedAt: IMPORT_AT,
      lines: [
        { debit: { accountId: accountIdOf(year, '地代家賃'), accountName: '地代家賃', subAccountId: null, subAccountName: null, amount: 70000 }, credit: null, text: '家賃' },
        { debit: { accountId: accountIdOf(year, '外注費'), accountName: '外注費', subAccountId: null, subAccountName: null, amount: 8000 }, credit: null, text: '=作業' },
        { debit: null, credit: { accountId: accountIdOf(year, '普通預金'), accountName: '普通預金', subAccountId: subAccountIdOf(year, '普通預金', 'A銀行'), subAccountName: 'A銀行', amount: 78000 }, text: '' },
      ],
    })
  })

  it('決算整理の伝票は、12月31日の決算整理にする。伝票は日付の順に並べ、決算整理を最後にする', () => {
    const journal = importedJournal([simpleVoucher(1, null, '減価償却費', '工具器具備品', 60000), simpleVoucher(2, '2025-12-31', '消耗品費', '現金', 300), simpleVoucher(3, '2025-01-08', '消耗品費', '現金', 100)])

    const vouchers = vouchersOf(build(journal))

    expect(vouchers.map((voucher) => [voucher.origin, voucher.date, voucher.closing])).toEqual([
      [{ source: 'ringo', line: 3 }, '2025-01-08', false],
      [{ source: 'ringo', line: 2 }, '2025-12-31', false],
      [{ source: 'ringo', line: 1 }, '2025-12-31', true],
    ])
    expect(new Set(vouchers.map((voucher) => voucher.id)).size).toBe(3)
  })

  it('事業部は使わない。事業部が違っても、同じ勘定科目に入れる', () => {
    const year = createImportYear()
    const journal = importedJournal([
      importedVoucher('2025-04-01', [importedLine(1, importedEntry('消耗品費', 600, null, '東店'), null), importedLine(2, importedEntry('消耗品費', 400, null, '西店'), null), importedLine(3, null, importedEntry('現金', 1000, null, '東店'))]),
    ])

    const [voucher] = vouchersOf(build(journal, year))

    expect(voucher.lines.map((line) => line.debit ?? line.credit)).toEqual([
      { accountId: accountIdOf(year, '消耗品費'), accountName: '消耗品費', subAccountId: null, subAccountName: null, amount: 600 },
      { accountId: accountIdOf(year, '消耗品費'), accountName: '消耗品費', subAccountId: null, subAccountName: null, amount: 400 },
      { accountId: accountIdOf(year, '現金'), accountName: '現金', subAccountId: null, subAccountName: null, amount: 1000 },
    ])
  })

  it('書き出しテキストの減価償却の仕訳は、ほかの仕訳と同じに、そのまま伝票にする', () => {
    const lines = [
      textLine({ flag: '1000', date: '20250108', debit: { account: '消耗品費', amount: 1280 }, credit: { account: '現金', amount: 1280 }, text: '文房具' }),
      textLine({ flag: '1110', date: '00000000', debit: { account: '減価償却費', amount: 51000 }, credit: { account: '工具器具備品', amount: 60000 }, text: 'ノートパソコン' }),
      textLine({ flag: '1101', date: '00000000', debit: { account: '事業主貸', amount: 9000 }, credit: null, text: 'ノートパソコン' }),
    ]
    const read = readRingoText(ringoTextBytes(lines))
    if (!read.ok) throw new Error(`断られた: ${read.rejection.kind}`)

    const vouchers = vouchersOf(build(read.value))

    expect(vouchers.map((voucher) => [voucher.kind, voucher.origin, voucher.date, voucher.closing, voucher.lines.length])).toEqual([
      ['import', { source: 'ringo', line: 1 }, '2025-01-08', false, 1],
      ['import', { source: 'ringo', line: 2 }, '2025-12-31', true, 2],
    ])
  })

  it('作った伝票を入れた年度は、帳簿の検査を通る', () => {
    const year = createImportYear()
    const journal = importedJournal([
      simpleVoucher(1, '2025-01-08', '消耗品費', '現金', 1280),
      importedVoucher('2025-02-10', [importedLine(2, importedEntry('地代家賃', 70000), null), importedLine(3, null, importedEntry('普通預金', 70000, 'A銀行'))]),
      simpleVoucher(4, null, '減価償却費', '工具器具備品', 60000),
    ])

    const numbered = numberNewVouchers(vouchersOf(build(journal, year)), year.lastVoucherNo, IMPORT_AT)
    const imported: YearFile = { ...year, vouchers: numbered.vouchers, lastVoucherNo: numbered.lastVoucherNo }

    expect(numbered.vouchers.map((voucher) => voucher.no)).toEqual([1, 2, 3])
    expect(validateYearFile(JSON.parse(JSON.stringify(imported)))).toEqual([])
  })

  it('渡された仕訳と年度を書き換えない', () => {
    const year = createImportYear()
    const journal = importedJournal([simpleVoucher(1, '2025-01-08', '消耗品費', '現金', 1280)])
    const before = { year: structuredClone(year), journal: structuredClone(journal) }

    build(journal, year)

    expect({ year, journal }).toEqual(before)
  })
})

describe('伝票を作らない場合', () => {
  it('年度の外の日付と、当て先の決まっていない名前があれば、伝票を1件も返さず、全部を理由として返す', () => {
    const journal = importedJournal([simpleVoucher(1, '2025-01-08', '消耗品費', '現金', 100), simpleVoucher(2, '2024-12-31', '消耗品費', '現金', 200), simpleVoucher(3, '2025-02-01', '雑費X', '現金', 300)])

    const result = build(journal)

    if (result.ok) throw new Error('断られるはずの仕訳から伝票を作った')
    expect(result).not.toHaveProperty('vouchers')
    expect(result.rejections).toHaveLength(2)
    expect(result.rejections).toEqual(
      expect.arrayContaining([
        { kind: 'dateOutsideYear', line: 2 },
        { kind: 'unresolvedAccount', name: '雑費X' },
      ]),
    )
  })

  it('当て先の決まっていない補助科目も、理由として返す', () => {
    const journal = importedJournal([importedVoucher('2025-01-08', [importedLine(1, importedEntry('普通預金', 500, 'C銀行'), importedEntry('現金', 500))])])

    const result = build(journal)

    if (result.ok) throw new Error('断られるはずの仕訳から伝票を作った')
    expect(result.rejections).toEqual([{ kind: 'unresolvedSubAccount', accountName: '普通預金', name: 'C銀行' }])
  })
})
