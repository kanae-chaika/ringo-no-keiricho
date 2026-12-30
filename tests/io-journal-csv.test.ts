import { describe, expect, it } from 'vitest'
import { CSV_COLUMN_KEYS, csvTableOf, hasRequiredCsvColumns, initialCsvColumns, isRequiredCsvColumn, readCsvColumns, readJournalCsv } from '@core/io'
import type { CsvColumns, CsvTable, ImportReadResult, JournalCsvFile } from '@core/io'
import { buildJournalCsvRows } from '@core/ledger'
import type { JournalEntry } from '@core/ledger'
import type { ImportedJournal, ImportedVoucher } from '@core/model'
import { MF_HEADER, csvText, mfCsv, mfFields, mfSingle, shiftJisBytes, utf8Bytes, yayoiCsv, yayoiFields, yayoiSingle } from './fixtures/journalCsv'
import type { MfRow, YayoiRow } from './fixtures/journalCsv'

// ほかの会計ソフトの仕訳の CSV を読む（旧#60、要件定義.md 7章）。帳簿には入れない。
// 形は中身で見分ける（拡張子は見ない）。弥生会計の形は yayoi、マネーフォワードの形は moneyforward、どちらでもないものは csv（列を選んで読む）。
// freee は、弥生会計の形で書き出したものを、弥生会計の形として読む（freee の説明のページは読めなかったので、推定）。
// 税区分・部門・取引先は取り込まない。開始残高は CSV に入っていない。読めない CSV は、読めた所までを返さずに断る。

function read(bytes: Uint8Array): ImportReadResult<JournalCsvFile> {
  return readJournalCsv(bytes)
}

function journalOf(bytes: Uint8Array, format: 'yayoi' | 'moneyforward'): ImportedJournal {
  const result = read(bytes)
  if (!result.ok) throw new Error(`断られた: ${result.rejection.message}`)
  if (result.value.format !== format) throw new Error(`${format} の形と見分けなかった: ${result.value.format}`)
  return result.value.journal
}

function tableOf(bytes: Uint8Array): CsvTable {
  const result = read(bytes)
  if (!result.ok) throw new Error(`断られた: ${result.rejection.message}`)
  if (result.value.format !== 'csv') throw new Error(`列を選んで読む CSV と見分けなかった: ${result.value.format}`)
  return csvTableOf(result.value.records, result.value.hasHeader)
}

function rejectionOf(bytes: Uint8Array) {
  const result = read(bytes)
  if (result.ok) throw new Error('断るはずの CSV を読んだ')
  expect(result).not.toHaveProperty('value')
  return result.rejection
}

// 伝票の、行ごとの [借方, 貸方]（勘定科目・補助科目・金額だけ。部門・税区分は帳簿に入れないので見ない）
function sidesOf(voucher: ImportedVoucher) {
  const side = (entry: ImportedVoucher['lines'][number]['debit']) => (entry === null ? null : { accountName: entry.accountName, subAccountName: entry.subAccountName, amount: entry.amount })
  return voucher.lines.map((line) => [side(line.debit), side(line.credit)])
}

// ---- 弥生会計の形 ----
// 形の出典: https://support.yayoi-kk.co.jp/subcontents.html?page_id=18545 （弥生会計 05以降の取り込み形式。25項目、区切りはカンマ）
// 見出しの行の有無・文字コード・引用符は、ページに記載が無い（推定: 見出しの行は無い。UTF-8 と Shift_JIS を読む）

function yayoi(rows: readonly YayoiRow[], lineEnd?: string): Uint8Array {
  return utf8Bytes(yayoiCsv(rows, lineEnd))
}

const MULTI_LINE: YayoiRow[] = [
  { flag: '2110', date: '2025/02/10', debit: { account: '地代家賃', amount: '70000' }, credit: null, text: '家賃' },
  { flag: '2100', date: '2025/02/10', debit: { account: '外注工賃', amount: '8000' }, credit: null, text: '作業' },
  { flag: '2101', date: '2025/02/10', debit: null, credit: { account: '普通預金', amount: '78000', sub: 'A銀行' } },
]

describe('弥生会計の形', () => {
  it('1行目が25項目で識別フラグの値なら弥生会計の形と見分け、2000・2111 は1行で1つの伝票、行番号は伝票の行', () => {
    const journal = journalOf(yayoi([{ ...yayoiSingle('2025/01/08', '消耗品費', '現金', 1280, '文房具'), flag: '2000' }, yayoiSingle('2025/01/15', '現金', '売上高', 220000, '1月分')]), 'yayoi')

    expect(journal.vouchers.map((voucher) => [voucher.sourceLine, voucher.date, voucher.closing, voucher.lines.map((line) => line.text)])).toEqual([
      [1, '2025-01-08', false, ['文房具']],
      [2, '2025-01-15', false, ['1月分']],
    ])
    expect(sidesOf(journal.vouchers[0])).toEqual([[{ accountName: '消耗品費', subAccountName: null, amount: 1280 }, { accountName: '現金', subAccountName: null, amount: 1280 }]])
    expect([journal.openings, journal.skipped]).toEqual([null, []])
  })

  it('2110 → 2100 → 2101 は1つの伝票になり、勘定科目が空白で金額0の側は無い側にする', () => {
    const journal = journalOf(yayoi([yayoiSingle('2025/01/08', '消耗品費', '現金', 1280), ...MULTI_LINE]), 'yayoi')

    expect(journal.vouchers).toHaveLength(2)
    const voucher = journal.vouchers[1]
    expect([voucher.sourceLine, voucher.lines.map((line) => line.sourceLine)]).toEqual([2, [2, 3, 4]])
    expect(sidesOf(voucher)).toEqual([
      [{ accountName: '地代家賃', subAccountName: null, amount: 70000 }, null],
      [{ accountName: '外注工賃', subAccountName: null, amount: 8000 }, null],
      [null, { accountName: '普通預金', subAccountName: 'A銀行', amount: 78000 }],
    ])
  })

  it('部門・税区分が違っても、勘定科目・補助科目・金額だけを読む', () => {
    const journal = journalOf(yayoi([{ flag: '2111', date: '2025/04/01', debit: { account: '消耗品費', amount: '1100', division: '東店', tax: '課対仕入10%' }, credit: { account: '現金', amount: '1100', division: '西店', tax: '対象外' } }]), 'yayoi')

    expect(sidesOf(journal.vouchers[0])).toEqual([[{ accountName: '消耗品費', subAccountName: null, amount: 1100 }, { accountName: '現金', subAccountName: null, amount: 1100 }]])
  })

  it.each(['20250108', '2025/01/08', '2025/1/8', 'R07/01/08', 'R07/1/8'])('取引日付「%s」は 2025-01-08 と読む（R は令和）', (date) => {
    const journal = journalOf(yayoi([yayoiSingle(date, '消耗品費', '現金', 1280)]), 'yayoi')

    expect(journal.vouchers[0].date).toBe('2025-01-08')
  })

  it.each(['H31/04/30', '2025/02/30', '2025-01-08', 'R07/13/01'])('取引日付「%s」は読めないので、行番号を付けて断る', (date) => {
    expect(rejectionOf(yayoi([yayoiSingle('2025/01/08', '消耗品費', '現金', 1280), yayoiSingle(date, '消耗品費', '現金', 100)])).line).toBe(2)
  })

  it('決算が「本決」の伝票は決算整理の伝票。2行目以降の日付と決算は、1行目のものを使う', () => {
    const journal = journalOf(
      yayoi([
        { flag: '2110', closing: '本決', date: '2025/12/31', debit: { account: '減価償却費', amount: '60000' }, credit: null },
        { flag: '2101', closing: '', date: '2025/12/30', debit: null, credit: { account: '工具器具備品', amount: '60000' } },
      ]),
      'yayoi',
    )

    expect(journal.vouchers.map((voucher) => [voucher.sourceLine, voucher.closing, voucher.date, voucher.lines.length])).toEqual([[1, true, '2025-12-31', 2]])
  })

  it('決算が「中決」の伝票は、アプリに中間決算が無いので、行番号を付けて断る', () => {
    expect(rejectionOf(yayoi([yayoiSingle('2025/01/08', '消耗品費', '現金', 1280), { ...yayoiSingle('2025/06/30', '減価償却費', '工具器具備品', 30000), closing: '中決' }]))).toMatchObject({ kind: 'unsupportedClosing', line: 2 })
  })

  it('1行の伝票で借方も貸方も0円の仕訳は、伝票にせず、飛ばした仕訳として返す', () => {
    const journal = journalOf(yayoi([yayoiSingle('2025/01/08', '消耗品費', '現金', 0), yayoiSingle('2025/01/09', '消耗品費', '現金', 500)]), 'yayoi')

    expect(journal.vouchers.map((voucher) => voucher.sourceLine)).toEqual([2])
    expect(journal.skipped).toEqual([{ sourceLine: 1, reason: 'zeroAmounts' }])
  })

  it('行が2つ以上の伝票の、借方も貸方も0円の行だけを飛ばして数え、残った行を1つの伝票にする', () => {
    const journal = journalOf(
      yayoi([
        { flag: '2110', date: '2025/02/10', debit: { account: '消耗品費', amount: '100' }, credit: null },
        { flag: '2100', date: '2025/02/10', debit: { account: '通信費', amount: '0' }, credit: { account: '現金', amount: '0' } },
        { flag: '2101', date: '2025/02/10', debit: null, credit: { account: '現金', amount: '100' } },
      ]),
      'yayoi',
    )

    expect(journal.vouchers.map((voucher) => [voucher.sourceLine, voucher.lines.map((line) => line.sourceLine)])).toEqual([[1, [1, 3]]])
    expect(sidesOf(journal.vouchers[0])).toEqual([
      [{ accountName: '消耗品費', subAccountName: null, amount: 100 }, null],
      [null, { accountName: '現金', subAccountName: null, amount: 100 }],
    ])
    expect(journal.skipped).toEqual([{ sourceLine: 2, reason: 'zeroAmounts' }])
  })

  it('行が2つ以上の伝票の全部の行が、借方も貸方も0円なら、伝票にせず、行ごとに数える', () => {
    const zero = { date: '2025/02/10', debit: { account: '通信費', amount: '0' }, credit: { account: '現金', amount: '0' } }
    const journal = journalOf(yayoi([{ ...zero, flag: '2110' }, { ...zero, flag: '2101' }, yayoiSingle('2025/02/11', '消耗品費', '現金', 500)]), 'yayoi')

    expect(journal.vouchers.map((voucher) => voucher.sourceLine)).toEqual([3])
    expect(journal.skipped).toEqual([1, 2].map((sourceLine) => ({ sourceLine, reason: 'zeroAmounts' })))
  })

  it('先頭の行が0円で飛ばされても、伝票の行番号・日付・決算は、元の伝票の先頭の行のもの', () => {
    const journal = journalOf(
      yayoi([
        { flag: '2110', closing: '本決', date: '2025/12/31', debit: { account: '通信費', amount: '0' }, credit: { account: '現金', amount: '0' } },
        { flag: '2101', closing: '', date: '2025/12/30', debit: { account: '減価償却費', amount: '60000' }, credit: { account: '工具器具備品', amount: '60000' } },
      ]),
      'yayoi',
    )

    expect(journal.vouchers.map((voucher) => [voucher.sourceLine, voucher.date, voucher.closing, voucher.lines.map((line) => line.sourceLine)])).toEqual([[1, '2025-12-31', true, [2]]])
    expect(journal.skipped).toEqual([{ sourceLine: 1, reason: 'zeroAmounts' }])
  })

  it('決算が空欄の伝票は、2行目以降の決算が「本決」でも、通常の伝票', () => {
    const journal = journalOf(yayoi([MULTI_LINE[0], { ...MULTI_LINE[1], closing: '本決' }, MULTI_LINE[2]]), 'yayoi')

    expect(journal.vouchers.map((voucher) => voucher.closing)).toEqual([false])
  })

  it.each<[string, number, YayoiRow[]]>([
    ['間の行', 2, [MULTI_LINE[0], { ...MULTI_LINE[1], closing: '中決' }, MULTI_LINE[2]]],
    ['最後の行', 3, [MULTI_LINE[0], MULTI_LINE[1], { ...MULTI_LINE[2], closing: '中決' }]],
    ['0円で飛ばす行', 2, [MULTI_LINE[0], { ...MULTI_LINE[1], closing: '中決', debit: { account: '外注工賃', amount: '0' }, credit: { account: '現金', amount: '0' } }, { ...MULTI_LINE[2], credit: { account: '普通預金', amount: '70000' } }]],
  ])('行が2つ以上の伝票の、%sの決算が「中決」なら、その行の番号を付けて断る', (_label, line, rows) => {
    expect(rejectionOf(yayoi(rows))).toMatchObject({ kind: 'unsupportedClosing', line })
  })

  it('摘要の中に改行があっても、次の伝票の行番号はファイルの行に合う', () => {
    const journal = journalOf(yayoi([yayoiSingle('2025/01/08', '消耗品費', '現金', 1280, '文房具\r\nペンとノート'), yayoiSingle('2025/01/09', '通信費', '現金', 8000, '電話')]), 'yayoi')

    expect(journal.vouchers.map((voucher) => [voucher.sourceLine, voucher.lines[0].text])).toEqual([
      [1, '文房具\r\nペンとノート'],
      [3, '電話'],
    ])
  })

  it('摘要・勘定科目・補助科目の名前は、前後の空白も先頭の式の記号もそのまま読む', () => {
    const journal = journalOf(yayoi([{ flag: '2111', date: '2025/01/08', debit: { account: '=架空科目', amount: '300', sub: '+架空補助' }, credit: { account: '現金', amount: '300' }, text: ' =SUM(A1) ' }]), 'yayoi')

    expect([sidesOf(journal.vouchers[0])[0][0], journal.vouchers[0].lines[0].text]).toEqual([{ accountName: '=架空科目', subAccountName: '+架空補助', amount: 300 }, ' =SUM(A1) '])
  })

  describe('合わない CSV は、読めた所までを返さずに断る', () => {
    const first = yayoiSingle('2025/01/08', '消耗品費', '現金', 1280)

    it('2行目が25項目でなければ、行番号2を付けて断る', () => {
      const text = csvText([yayoiFields(first), yayoiFields(first).slice(0, 24)])
      expect(rejectionOf(utf8Bytes(text)).line).toBe(2)
    })

    it('2行目の識別フラグが決まった5つの値でなければ、行番号2を付けて断る', () => {
      expect(rejectionOf(yayoi([first, { ...first, flag: '2001' }])).line).toBe(2)
    })

    it('2110 で始まった伝票が閉じないまま終わる・次の伝票が始まる CSV は断る', () => {
      expect(read(yayoi([first, MULTI_LINE[0], MULTI_LINE[1]])).ok).toBe(false)
      expect(rejectionOf(yayoi([MULTI_LINE[0], first])).line).toBe(2)
    })

    it('伝票が始まっていないのに 2100・2101 の行がある CSV は、その行の番号を付けて断る', () => {
      expect(rejectionOf(yayoi([first, MULTI_LINE[2]])).line).toBe(2)
    })

    it('借方の合計と貸方の合計が違う伝票は、断る', () => {
      expect(rejectionOf(yayoi([MULTI_LINE[0], MULTI_LINE[1], { ...MULTI_LINE[2], credit: { account: '普通預金', amount: '77999' } }])).kind).toBe('unbalanced')
    })

    it('借方も貸方も0円の行を飛ばした残りの、借方の合計と貸方の合計が違う伝票は、断る', () => {
      const zero = { ...MULTI_LINE[1], debit: { account: '外注工賃', amount: '0' }, credit: { account: '現金', amount: '0' } }
      expect(rejectionOf(yayoi([MULTI_LINE[0], zero, { ...MULTI_LINE[2], credit: { account: '普通預金', amount: '69999' } }])).kind).toBe('unbalanced')
    })

    it('借方と貸方の勘定科目がある行の、片側だけが0円なら、伝票の合計が合っていても、行番号を付けて断る', () => {
      expect(
        rejectionOf(
          yayoi([
            { flag: '2110', date: '2025/02/10', debit: { account: '消耗品費', amount: '0' }, credit: { account: '現金', amount: '100' } },
            { flag: '2101', date: '2025/02/10', debit: { account: '通信費', amount: '100' }, credit: null },
          ]),
        ),
      ).toMatchObject({ kind: 'invalidLine', line: 1 })
    })

    it('小数の金額は丸めずに、decimalAmounts で断る', () => {
      expect(rejectionOf(yayoi([first, { ...first, debit: { account: '消耗品費', amount: '100.5' }, credit: { account: '現金', amount: '100.5' } }])).kind).toBe('decimalAmounts')
    })

    it.each(['-100', '1,280', '１２８０', ''])('金額「%s」は整数の形でないので、行番号を付けて断る', (amount) => {
      expect(rejectionOf(yayoi([first, { ...first, debit: { account: '消耗品費', amount }, credit: { account: '現金', amount } }])).line).toBe(2)
    })

    it('勘定科目が空白なのに金額がある側・勘定科目があるのに金額が0の側は、行番号を付けて断る', () => {
      expect(rejectionOf(yayoi([first, { ...MULTI_LINE[0], debit: { account: '', amount: '70000' } }, MULTI_LINE[1], MULTI_LINE[2]])).line).toBe(2)
      expect(rejectionOf(yayoi([first, MULTI_LINE[0], { ...MULTI_LINE[1], debit: { account: '外注工賃', amount: '0' } }, MULTI_LINE[2]])).line).toBe(3)
    })
  })

  it('1行目が25項目でも、識別フラグの値でなければ弥生会計の形と見分けない', () => {
    const result = read(utf8Bytes(csvText([yayoiFields({ ...yayoiSingle('2025/01/08', '消耗品費', '現金', 1280), flag: '1111' })])))

    expect(result.ok && result.value.format).toBe('csv')
  })
})

// ---- 文字コード ----

describe('文字コード', () => {
  const text = yayoiCsv([yayoiSingle('2025/01/08', '消耗品費', '現金', 1280, '文房具（ペン）'), ...MULTI_LINE])

  it('同じ中身なら、UTF-8（BOM あり・なし）と Shift_JIS で同じ仕訳になる', () => {
    const expected = journalOf(utf8Bytes(text), 'yayoi')

    expect(journalOf(utf8Bytes(text, true), 'yayoi')).toEqual(expected)
    expect(journalOf(shiftJisBytes(text), 'yayoi')).toEqual(expected)
    expect(expected.vouchers[0].lines[0].text).toBe('文房具（ペン）')
  })

  it('Shift_JIS の、形の分からない CSV の見出しも、文字として読む', () => {
    const table = tableOf(shiftJisBytes('日付,勘定科目,金額\r\n2025/01/08,消耗品費,1280\r\n'))

    expect(table.columnNames).toEqual(['日付', '勘定科目', '金額'])
  })

  it('UTF-8 でも Shift_JIS でも読めないバイト列のある CSV は、化けた文字で読まずに断る', () => {
    const body = utf8Bytes(yayoiCsv([yayoiSingle('2025/01/08', '消耗品費', '現金', 1280, 'X')]))
    const at = body.indexOf(0x58)
    // 0x82 0xFF は、UTF-8 でも Shift_JIS でも文字にならない
    const broken = Uint8Array.from([...body.subarray(0, at), 0x82, 0xff, ...body.subarray(at + 1)])

    expect(read(broken).ok).toBe(false)
  })
})

// ---- マネーフォワードの形 ----
// 形の出典: https://biz.moneyforward.com/support/tax-return/guide/import-books/ib01.html （仕訳帳のインポート。27列、1行目は見出し）
// 文字コード・引用符・金額のカンマは、ページに記載が無い（推定: UTF-8 と Shift_JIS を読む。金額は半角の数字だけ）

function mf(rows: readonly MfRow[]): Uint8Array {
  return utf8Bytes(mfCsv(rows))
}

describe('マネーフォワードの形', () => {
  it('1行目が27列の決まった見出しならマネーフォワードの形と見分け、見出しは行番号1、伝票は2行目から', () => {
    const journal = journalOf(mf([mfSingle('1', '2025/01/08', '消耗品費', '現金', 1280, '文房具'), mfSingle('2', '2025/01/15', '現金', '売上高', 220000)]), 'moneyforward')

    expect(journal.vouchers.map((voucher) => [voucher.sourceLine, voucher.date, voucher.closing])).toEqual([
      [2, '2025-01-08', false],
      [3, '2025-01-15', false],
    ])
    expect([journal.openings, journal.skipped]).toEqual([null, []])
  })

  it('取引No と取引日が同じ行は1つの伝票にまとめ、勘定科目・金額が空欄の側は無い側にする', () => {
    const journal = journalOf(
      mf([
        { no: '5', date: '2025/02/10', debit: { account: '地代家賃', amount: '70000' }, credit: { account: '普通預金', amount: '78000', sub: 'A銀行' }, text: '家賃' },
        { no: '5', date: '2025/02/10', debit: { account: '外注工賃', amount: '8000' }, credit: null },
      ]),
      'moneyforward',
    )

    expect(journal.vouchers).toHaveLength(1)
    expect(sidesOf(journal.vouchers[0])).toEqual([
      [{ accountName: '地代家賃', subAccountName: null, amount: 70000 }, { accountName: '普通預金', subAccountName: 'A銀行', amount: 78000 }],
      [{ accountName: '外注工賃', subAccountName: null, amount: 8000 }, null],
    ])
  })

  it('1つの伝票にまとめた行のうち、借方も貸方も0円の行だけを飛ばして数える', () => {
    const journal = journalOf(
      mf([
        { no: '5', date: '2025/02/10', debit: { account: '地代家賃', amount: '70000' }, credit: null },
        mfSingle('5', '2025/02/10', '通信費', '現金', 0),
        { no: '5', date: '2025/02/10', debit: null, credit: { account: '普通預金', amount: '70000' } },
      ]),
      'moneyforward',
    )

    expect(journal.vouchers.map((voucher) => [voucher.sourceLine, voucher.lines.map((line) => line.sourceLine)])).toEqual([[2, [2, 4]]])
    expect(journal.skipped).toEqual([{ sourceLine: 3, reason: 'zeroAmounts' }])
  })

  it('取引No が同じでも取引日が違えば別の伝票。伝票は、初めて出た順に並ぶ', () => {
    const journal = journalOf(
      mf([
        { no: '1', date: '2025/03/01', debit: { account: '消耗品費', amount: '100' }, credit: null },
        mfSingle('1', '2025/03/02', '通信費', '現金', 200),
        { no: '1', date: '2025/03/01', debit: null, credit: { account: '現金', amount: '100' } },
      ]),
      'moneyforward',
    )

    expect(journal.vouchers.map((voucher) => [voucher.sourceLine, voucher.date, voucher.lines.map((line) => line.sourceLine)])).toEqual([
      [2, '2025-03-01', [2, 4]],
      [3, '2025-03-02', [3]],
    ])
  })

  it('決算整理仕訳の列に文字があれば、決算整理の伝票にする', () => {
    const journal = journalOf(mf([{ ...mfSingle('9', '2025/12/31', '減価償却費', '工具器具備品', 60000), closing: '決算整理仕訳' }, mfSingle('10', '2025/03/01', '消耗品費', '現金', 100)]), 'moneyforward')

    expect(journal.vouchers.map((voucher) => [voucher.closing, voucher.date])).toEqual([
      [true, '2025-12-31'],
      [false, '2025-03-01'],
    ])
  })

  it('税額は「0」か空欄なら読む', () => {
    const journal = journalOf(mf([{ no: '1', date: '2025/01/08', debit: { account: '消耗品費', amount: '1100', taxAmount: '' }, credit: { account: '現金', amount: '1100', taxAmount: '0' } }]), 'moneyforward')

    expect(sidesOf(journal.vouchers[0])).toEqual([[{ accountName: '消耗品費', subAccountName: null, amount: 1100 }, { accountName: '現金', subAccountName: null, amount: 1100 }]])
  })

  describe('合わない CSV は、読めた所までを返さずに断る', () => {
    it('1つの伝票の中で、決算整理仕訳の列に文字のある行と無い行がまざると断る', () => {
      expect(
        read(
          mf([
            { no: '9', date: '2025/12/31', debit: { account: '減価償却費', amount: '60000' }, credit: null, closing: '決算整理仕訳' },
            { no: '9', date: '2025/12/31', debit: null, credit: { account: '工具器具備品', amount: '60000' } },
          ]),
        ).ok,
      ).toBe(false)
    })

    it('税額が「0」でも空欄でもない行は、金額が税込か決められないので、行番号を付けて断る', () => {
      expect(rejectionOf(mf([mfSingle('1', '2025/01/08', '消耗品費', '現金', 1100), { no: '2', date: '2025/01/09', debit: { account: '消耗品費', amount: '1100', taxAmount: '100' }, credit: { account: '現金', amount: '1100' } }]))).toMatchObject({ kind: 'taxAmount', line: 3 })
    })

    it('借方の合計と貸方の合計が違う伝票は、断る', () => {
      expect(
        rejectionOf(
          mf([
            { no: '5', date: '2025/02/10', debit: { account: '地代家賃', amount: '70000' }, credit: null },
            { no: '5', date: '2025/02/10', debit: null, credit: { account: '普通預金', amount: '69999' } },
          ]),
        ).kind,
      ).toBe('unbalanced')
    })

    it.each(['2025-01-08', '20250108', '2025/02/30'])('取引日「%s」は yyyy/MM/dd の実際にある日付でないので、行番号を付けて断る', (date) => {
      expect(rejectionOf(mf([mfSingle('1', '2025/01/08', '消耗品費', '現金', 100), mfSingle('2', date, '消耗品費', '現金', 100)])).line).toBe(3)
    })

    it('2行目以降が27列でなければ、行番号を付けて断る', () => {
      const text = csvText([MF_HEADER, mfFields(mfSingle('1', '2025/01/08', '消耗品費', '現金', 100)), mfFields(mfSingle('2', '2025/01/09', '消耗品費', '現金', 100)).slice(0, 26)])
      expect(rejectionOf(utf8Bytes(text)).line).toBe(3)
    })
  })

  it('見出しが1つでも違えばマネーフォワードの形と見分けず、列を選んで読む CSV にする', () => {
    const header = MF_HEADER.map((name) => (name === '借方金額(円)' ? '借方金額' : name))
    const table = tableOf(utf8Bytes(csvText([header, mfFields(mfSingle('1', '2025/01/08', '消耗品費', '現金', 100))])))

    expect(table.columnNames).toEqual(header)
  })
})

// ---- 列を選んで読む CSV ----
// 列の名前から分かる項目は、初めから選んでおく。見出しの行が無い CSV は「1列目」「2列目」…から選ぶ（要件定義.md 7章、docs/design/Import.dc.html）

const NO_COLUMNS: CsvColumns = {
  voucherNo: null,
  date: null,
  debitAccount: null,
  debitSubAccount: null,
  debitAmount: null,
  creditAccount: null,
  creditSubAccount: null,
  creditAmount: null,
  text: null,
  closing: null,
}

function journalWith(table: CsvTable, columns: CsvColumns): ImportedJournal {
  const result = readCsvColumns(table, columns)
  if (!result.ok) throw new Error(`断られた: ${result.rejection.message}`)
  return result.value
}

// 日付・借方の勘定科目・借方の金額・貸方の勘定科目・貸方の金額・摘要の6列
const BASIC: CsvColumns = { ...NO_COLUMNS, date: 0, debitAccount: 1, debitAmount: 2, creditAccount: 3, creditAmount: 4, text: 5 }

function basicTable(rows: readonly (readonly string[])[]): CsvTable {
  return tableOf(utf8Bytes(csvText([['日', '借', '借の額', '貸', '貸の額', 'メモ'], ...rows])))
}

describe.each(['マネーフォワード', '列指定'])('%sの CSV で番号と日付が同じ行をまとめるとき', (format) => {
  function grouped(amounts: [number, number][]) {
    const date = '2025/02/10'
    if (format === 'マネーフォワード') {
      return read(mf(amounts.map(([debit, credit]) => ({ no: '7', date, debit: { account: '通信費', amount: String(debit) }, credit: { account: '現金', amount: String(credit) } }))))
    }
    const table = basicTable(amounts.map(([debit, credit]) => [date, '通信費', String(debit), '現金', String(credit), '7']))
    return readCsvColumns(table, { ...BASIC, text: null, voucherNo: 5 })
  }

  it('先頭と最後の0円の行を飛ばし、伝票は元の行番号を使う', () => {
    const expected = { vouchers: [{ sourceLine: 2, lines: [{ sourceLine: 3 }] }], skipped: [2, 4].map((sourceLine) => ({ sourceLine, reason: 'zeroAmounts' })) }
    expect(grouped([[0, 0], [100, 100], [0, 0]])).toMatchObject({
      ok: true,
      value: format === 'マネーフォワード' ? { journal: expected } : expected,
    })
  })

  it('全行が0円なら空の伝票を作らない', () => {
    const empty = { vouchers: [], skipped: [2, 3].map((sourceLine) => ({ sourceLine, reason: 'zeroAmounts' })) }
    expect(grouped([[0, 0], [0, 0]])).toMatchObject({ ok: true, value: format === 'マネーフォワード' ? { journal: empty } : empty })
  })

  it('0円の行を除いた貸借不一致と、片側だけ0円の行を断る', () => {
    expect(grouped([[0, 0], [100, 99]])).toMatchObject({ ok: false, rejection: { kind: 'unbalanced' } })
    expect(grouped([[0, 100], [100, 0]])).toMatchObject({ ok: false, rejection: { kind: 'invalidLine', line: 2 } })
  })
})

describe('列を選んで読む CSV', () => {
  it('見本の列の名前（伝票No.・取引日・借方勘定科目…決算整理仕訳）は、その項目に初めから選んでおく', () => {
    const table = tableOf(utf8Bytes(csvText([['伝票No.', '取引日', '借方勘定科目', '借方補助科目', '借方金額', '貸方勘定科目', '貸方補助科目', '貸方金額', '摘要', '決算整理仕訳', '税区分'], ['1', '2025/01/08', '消耗品費', '', '1280', '現金', '', '1280', '文房具', '', '対象外']])))

    expect(initialCsvColumns(table)).toEqual({
      voucherNo: 0,
      date: 1,
      debitAccount: 2,
      debitSubAccount: 3,
      debitAmount: 4,
      creditAccount: 5,
      creditSubAccount: 6,
      creditAmount: 7,
      text: 8,
      closing: 9,
    })
  })

  it('このアプリの仕訳日記帳の CSV の見出し（借方科目・貸方科目）も、勘定科目に初めから選んでおく', () => {
    const table = tableOf(utf8Bytes(csvText([['日付', '借方科目', '借方金額', '貸方科目', '貸方金額', '摘要'], ['2025/01/08', '消耗品費', '1280', '現金', '1280', '文房具']])))

    expect(initialCsvColumns(table)).toMatchObject({ date: 0, debitAccount: 1, debitAmount: 2, creditAccount: 3, creditAmount: 4, text: 5 })
  })

  it('列の名前から分からない項目と、見出しの行の無い CSV の項目は、選ばないでおく', () => {
    expect(initialCsvColumns(basicTable([['2025/01/08', '消耗品費', '1280', '現金', '1280', '文房具']]))).toEqual(NO_COLUMNS)
    expect(initialCsvColumns(tableOf(utf8Bytes('2025/01/08,消耗品費,1280,現金,1280\r\n')))).toEqual(NO_COLUMNS)
  })

  it('伝票番号の列を選ばなければ、1行を1つの伝票にする。行番号はファイルの行（見出しは1）', () => {
    const journal = journalWith(basicTable([['2025/01/08', '消耗品費', '1280', '現金', '1280', '文房具'], ['2025/01/08', '通信費', '8000', '現金', '8000', '電話']]), BASIC)

    expect(journal.vouchers.map((voucher) => [voucher.sourceLine, voucher.date, voucher.closing, voucher.lines.map((line) => line.text)])).toEqual([
      [2, '2025-01-08', false, ['文房具']],
      [3, '2025-01-08', false, ['電話']],
    ])
    expect(journal.openings).toBeNull()
  })

  it('伝票番号の列を選ぶと、伝票番号と日付が同じ行を1つの伝票にまとめる（初めて出た順）', () => {
    const table = tableOf(
      utf8Bytes(
        csvText([
          ['番号', '日', '借', '借の額', '貸', '貸の額'],
          ['7', '2025/02/10', '地代家賃', '70000', '', ''],
          ['8', '2025/02/10', '消耗品費', '500', '現金', '500'],
          ['7', '2025/02/10', '', '', '普通預金', '70000'],
          ['7', '2025/02/11', '通信費', '100', '現金', '100'],
        ]),
      ),
    )

    const journal = journalWith(table, { ...NO_COLUMNS, voucherNo: 0, date: 1, debitAccount: 2, debitAmount: 3, creditAccount: 4, creditAmount: 5 })

    expect(journal.vouchers.map((voucher) => [voucher.sourceLine, voucher.lines.map((line) => line.sourceLine)])).toEqual([
      [2, [2, 4]],
      [3, [3]],
      [5, [5]],
    ])
    expect(sidesOf(journal.vouchers[0])).toEqual([
      [{ accountName: '地代家賃', subAccountName: null, amount: 70000 }, null],
      [null, { accountName: '普通預金', subAccountName: null, amount: 70000 }],
    ])
  })

  it('伝票番号でまとめた行のうち、借方も貸方も0円の行だけを飛ばして数える', () => {
    const table = tableOf(
      utf8Bytes(
        csvText([
          ['番号', '日', '借', '借の額', '貸', '貸の額'],
          ['7', '2025/02/10', '地代家賃', '70000', '', ''],
          ['7', '2025/02/10', '通信費', '0', '現金', '0'],
          ['7', '2025/02/10', '', '', '普通預金', '70000'],
        ]),
      ),
    )

    const journal = journalWith(table, { ...NO_COLUMNS, voucherNo: 0, date: 1, debitAccount: 2, debitAmount: 3, creditAccount: 4, creditAmount: 5 })

    expect(journal.vouchers.map((voucher) => [voucher.sourceLine, voucher.lines.map((line) => line.sourceLine)])).toEqual([[2, [2, 4]]])
    expect(journal.skipped).toEqual([{ sourceLine: 3, reason: 'zeroAmounts' }])
  })

  it('補助科目の列を選ぶと補助科目を読み、決算整理の印の列に文字があれば決算整理の伝票にする', () => {
    const table = tableOf(utf8Bytes(csvText([['日', '借', '借補助', '借の額', '貸', '貸の額', '決算'], ['2025/12/31', '減価償却費', '', '60000', '工具器具備品', '60000', '決算'], ['2025/03/01', '普通預金', 'A銀行', '100', '現金', '100', '']])))

    const journal = journalWith(table, { ...NO_COLUMNS, date: 0, debitAccount: 1, debitSubAccount: 2, debitAmount: 3, creditAccount: 4, creditAmount: 5, closing: 6 })

    expect(journal.vouchers.map((voucher) => [voucher.closing, voucher.date])).toEqual([
      [true, '2025-12-31'],
      [false, '2025-03-01'],
    ])
    expect(sidesOf(journal.vouchers[1])[0][0]).toEqual({ accountName: '普通預金', subAccountName: 'A銀行', amount: 100 })
  })

  it('見出しの行の無い CSV は、1行目から伝票にする', () => {
    const journal = journalWith(tableOf(utf8Bytes('2025/01/08,消耗品費,1280,現金,1280,文房具\r\n')), BASIC)

    expect(journal.vouchers.map((voucher) => voucher.sourceLine)).toEqual([1])
  })

  it('見出しの行の無い CSV の1行目が、実際に無い日付とカンマ付きの金額でも、見出しの行として外さずに、1行目の行番号を付けて断る', () => {
    const table = tableOf(utf8Bytes(csvText([['2025/02/30', '消耗品費', '1,280', '現金', '1,280', '文房具'], ['2025/01/09', '通信費', '8000', '現金', '8000', '電話']])))

    const result = readCsvColumns(table, BASIC)

    if (result.ok) throw new Error('断るはずの CSV を読んだ')
    expect(result.rejection.kind).toBe('invalidLine')
    expect(result.rejection.line).toBe(1)
  })

  it('形の合わない1行目は、見出しの行が無いものとして読むと、後ろの行だけを読まずに、1行目の行番号を付けて断る', () => {
    const file = read(utf8Bytes(csvText([['', '消耗品費', '-100', '現金', '-100', '文房具'], ['2025/01/09', '通信費', '8000', '現金', '8000', '電話']])))
    if (!file.ok || file.value.format !== 'csv') throw new Error('列を選んで読む CSV と見分けなかった')

    const result = readCsvColumns(csvTableOf(file.value.records, false), BASIC)

    if (result.ok) throw new Error('断るはずの CSV を読んだ')
    expect(result.rejection.line).toBe(1)
  })

  it('摘要の中に改行があっても、次の伝票の行番号はファイルの行に合う', () => {
    const journal = journalWith(basicTable([['2025/01/08', '消耗品費', '1280', '現金', '1280', '文房具\nノート'], ['2025/01/09', '通信費', '8000', '現金', '8000', '電話']]), BASIC)

    expect(journal.vouchers.map((voucher) => voucher.sourceLine)).toEqual([2, 4])
  })

  it.each<keyof CsvColumns>(['date', 'debitAccount', 'debitAmount', 'creditAccount', 'creditAmount'])('%s の列が決まっていなければ、読まずに断る', (key) => {
    const result = readCsvColumns(basicTable([['2025/01/08', '消耗品費', '1280', '現金', '1280', '文房具']]), { ...BASIC, [key]: null })

    expect(result.ok).toBe(false)
  })

  it('読めない日付・借方と貸方の合計が違う行は、行番号を付けて断る', () => {
    const bad = (row: string[]) => {
      const result = readCsvColumns(basicTable([['2025/01/08', '消耗品費', '1280', '現金', '1280', ''], row]), BASIC)
      if (result.ok) throw new Error('断るはずの CSV を読んだ')
      return result.rejection.line
    }

    expect(bad(['2025/02/30', '消耗品費', '100', '現金', '100', ''])).toBe(3)
    expect(bad(['2025/01/09', '消耗品費', '100', '現金', '99', ''])).toBe(3)
  })
})

// ---- 実装のあとに足したテスト（読み取りの細かい決まり。どれも仮の決め方で、旧#60 の報告に一覧がある） ----

describe('列を選んで読む CSV の、細かい決まり', () => {
  it('必須の項目は、日付と、借方・貸方の勘定科目と金額の5つ。5つとも決まると読める', () => {
    expect(CSV_COLUMN_KEYS.filter(isRequiredCsvColumn)).toEqual(['date', 'debitAccount', 'debitAmount', 'creditAccount', 'creditAmount'])
    expect(hasRequiredCsvColumns(BASIC)).toBe(true)
    expect(hasRequiredCsvColumns({ ...BASIC, text: null })).toBe(true)
    expect(hasRequiredCsvColumns({ ...BASIC, creditAmount: null })).toBe(false)
  })

  it('金額は、3桁ごとのカンマがあっても読む。カンマの位置が違う金額・マイナスの金額は、行番号を付けて断る', () => {
    const journal = journalWith(basicTable([['2025/01/08', '消耗品費', '1,280', '現金', '1,280', '']]), BASIC)
    expect(sidesOf(journal.vouchers[0])[0][0]?.amount).toBe(1280)

    for (const amount of ['12,80', '-100']) {
      const result = readCsvColumns(basicTable([['2025/01/08', '消耗品費', amount, '現金', amount, '']]), BASIC)
      expect(result.ok ? null : result.rejection.line).toBe(2)
    }
  })

  it.each(['2025-01-08', '2025/1/8', '20250108'])('日付「%s」は 2025-01-08 と読む', (date) => {
    expect(journalWith(basicTable([[date, '消耗品費', '100', '現金', '100', '']]), BASIC).vouchers[0].date).toBe('2025-01-08')
  })

  it('伝票番号の列を選んでいても、伝票番号が空の行は、ほかの行とまとめずに1行を1つの伝票にする', () => {
    const table = tableOf(utf8Bytes(csvText([['番号', '日', '借', '借の額', '貸', '貸の額'], ['', '2025/02/10', '消耗品費', '500', '現金', '500'], ['', '2025/02/10', '通信費', '100', '現金', '100']])))

    const journal = journalWith(table, { ...NO_COLUMNS, voucherNo: 0, date: 1, debitAccount: 2, debitAmount: 3, creditAccount: 4, creditAmount: 5 })

    expect(journal.vouchers.map((voucher) => voucher.lines.map((line) => line.sourceLine))).toEqual([[2], [3]])
  })

  it.each(['0', 'FALSE', 'false', 'No', 'いいえ'])('決算整理の印の列の「%s」は、印が無いものとして読む', (mark) => {
    const table = tableOf(utf8Bytes(csvText([['日付', '借方科目', '借方金額', '貸方科目', '貸方金額', '決算整理仕訳'], ['2025/01/08', '消耗品費', '1280', '現金', '1280', mark]])))

    expect(journalWith(table, initialCsvColumns(table)).vouchers.map((voucher) => [voucher.date, voucher.closing])).toEqual([['2025-01-08', false]])
  })

  it('このアプリの仕訳日記帳の CSV は、初めに選ばれた列のままで、決算整理の印と伝票のまとまりを保って読める', () => {
    const side = (accountName: string, amount: number): JournalEntry => ({ accountId: `k_${accountName}`, accountName, subAccountId: null, subAccountName: null, amount })
    const base = { kind: 'transfer' as const, isCorrected: false, enteredDate: '2026-01-10' }
    const rows = buildJournalCsvRows({
      debitTotal: 61280,
      creditTotal: 61280,
      voucherCount: 2,
      rows: [
        { ...base, voucherId: 'v_1', no: 1, date: '2025-01-08', isClosing: false, lineNo: 1, debit: side('消耗品費', 1280), credit: side('現金', 1280), text: '文房具' },
        { ...base, voucherId: 'v_2', no: 2, date: '2025-12-31', isClosing: true, lineNo: 1, debit: side('減価償却費', 51000), credit: side('工具器具備品', 60000), text: '償却' },
        { ...base, voucherId: 'v_2', no: 2, date: '2025-12-31', isClosing: true, lineNo: 2, debit: side('事業主貸', 9000), credit: null, text: '私用分' },
      ],
    })
    const table = tableOf(utf8Bytes(csvText(rows)))

    expect(journalWith(table, initialCsvColumns(table)).vouchers.map((voucher) => [voucher.date, voucher.closing, voucher.lines.length])).toEqual([
      ['2025-01-08', false, 1],
      ['2025-12-31', true, 2],
    ])
  })

  it('1つの伝票の中で、1行目に無い決算整理の印が2行目以降にあると、行番号を付けて断る', () => {
    const table = tableOf(utf8Bytes(csvText([['番号', '日', '借', '借の額', '貸', '貸の額', '決算'], ['7', '2025/12/31', '減価償却費', '100', '', '', ''], ['7', '2025/12/31', '', '', '工具器具備品', '100', '決算']])))

    const result = readCsvColumns(table, { ...NO_COLUMNS, voucherNo: 0, date: 1, debitAccount: 2, debitAmount: 3, creditAccount: 4, creditAmount: 5, closing: 6 })

    expect(result.ok ? null : result.rejection.line).toBe(3)
  })

  it('選んだ列が CSV の列に無ければ、読まずに断る', () => {
    expect(readCsvColumns(basicTable([['2025/01/08', '消耗品費', '100', '現金', '100', '']]), { ...BASIC, text: 6 }).ok).toBe(false)
  })

  it('見出しの名前が空の列は「n列目」にする', () => {
    expect(tableOf(utf8Bytes('日,,額\r\n2025/01/08,消耗品費,100\r\n')).columnNames).toEqual(['日', '2列目', '額'])
  })
})

describe('形の見分けの前に断る CSV', () => {
  it('行が1つも無い CSV は断る', () => {
    expect(rejectionOf(new Uint8Array()).kind).toBe('unknownFormat')
  })

  it('行ごとの項目の数がそろわない、形の分からない CSV は、行番号を付けて断る', () => {
    expect(rejectionOf(utf8Bytes('日,借,額\r\n2025/01/08,消耗品費\r\n')).line).toBe(2)
  })

  it('マネーフォワードの形で、取引No が9桁以内の数字でない行は、行番号を付けて断る', () => {
    expect(rejectionOf(mf([mfSingle('1', '2025/01/08', '消耗品費', '現金', 100), mfSingle('A1', '2025/01/09', '消耗品費', '現金', 100)])).line).toBe(3)
    expect(rejectionOf(mf([mfSingle('1234567890', '2025/01/08', '消耗品費', '現金', 100)])).line).toBe(2)
  })

  it('上限を超える金額は outOfRange で断る', () => {
    expect(rejectionOf(yayoi([yayoiSingle('2025/01/08', '消耗品費', '現金', 100_000_000_000)])).kind).toBe('outOfRange')
  })
})
