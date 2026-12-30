import { describe, expect, it } from 'vitest'
import { MAX_IMPORT_BYTES, MAX_IMPORT_VOUCHERS, MAX_TEXT_LINES, readRingoText, readRingoTextSteps, runToEnd } from '@core/io'
import type { ImportReadResult, ImportRejection } from '@core/io'
import type { ImportedJournal } from '@core/model'
import { ringoTextBytes, textLine } from './fixtures/ringoText'
import type { TextLine } from './fixtures/ringoText'
import { encodeShiftJis } from './fixtures/shiftJis'

// RingoKeiriTien の書き出しテキスト（仕訳日記帳の書き出し）の読み取り（要件定義.md 7章、Issue 旧#59）。
// データは、どれも架空のもの。

function read(lines: readonly string[]): ImportReadResult<ImportedJournal> {
  return readRingoText(ringoTextBytes(lines))
}

function journalOf(result: ImportReadResult<ImportedJournal>): ImportedJournal {
  if (!result.ok) throw new Error(`断られた: ${result.rejection.kind}（${result.rejection.message}）`)
  return result.value
}

function rejectionOf(result: ImportReadResult<ImportedJournal>): ImportRejection {
  if (result.ok) throw new Error('断られるはずの入力を読んだ')
  return result.rejection
}

// 行が1つの振替伝票（消耗品費 / 現金）
function simpleLine(patch: Partial<TextLine> = {}): string {
  return textLine({ flag: '1111', date: '20250108', debit: { account: '消耗品費', amount: 1280 }, credit: { account: '現金', amount: 1280 }, text: '文房具', ...patch })
}

function repeatLine(line: string, count: number): Uint8Array {
  const one = encodeShiftJis(`${line}\r`)
  const bytes = new Uint8Array(one.length * count)
  for (let index = 0; index < count; index++) bytes.set(one, index * one.length)
  return bytes
}

describe('書き出しテキストの仕訳を読む', () => {
  it('区切りの文字と「"」を含む摘要を、1つの摘要として読む', () => {
    const line = '1111,,20250108,消耗品費,"","",unknown,1280,現金,"","",unknown,1280,"文房具,ノート"3冊",3,,,,,,,,,'

    const journal = journalOf(read([line]))

    expect(journal).toEqual({
      vouchers: [
        {
          sourceLine: 1,
          closing: false,
          date: '2025-01-08',
          lines: [
            {
              sourceLine: 1,
              debit: { accountName: '消耗品費', subAccountName: null, division: null, amount: 1280 },
              credit: { accountName: '現金', subAccountName: null, division: null, amount: 1280 },
              text: '文房具,ノート"3冊',
            },
          ],
        },
      ],
      openings: null,
      skipped: [],
    })
  })

  it('タブで区切ったテキストの、出納帳の行と、行が3つの振替伝票を読む。補助科目と事業部の名前も残す', () => {
    const lines: TextLine[] = [
      { flag: '1000', date: '20250115', debit: { account: '普通預金', sub: 'A銀行', amount: 220000 }, credit: { account: '売上高', division: '東店', amount: 220000 }, text: '1月分' },
      { flag: '1110', date: '20250210', debit: { account: '地代家賃', amount: 70000 }, credit: null, text: '家賃' },
      { flag: '1100', date: '20250210', debit: { account: '通信費', amount: 8000 }, credit: null, text: '電話' },
      { flag: '1101', date: '20250210', debit: null, credit: { account: '普通預金', sub: 'A銀行', amount: 78000 }, text: '' },
    ]

    const journal = journalOf(read(lines.map((line) => textLine(line, '\t'))))

    expect(journal.vouchers.map((voucher) => [voucher.sourceLine, voucher.date, voucher.lines.length])).toEqual([
      [1, '2025-01-15', 1],
      [2, '2025-02-10', 3],
    ])
    expect(journal.vouchers[0].lines[0]).toEqual({
      sourceLine: 1,
      debit: { accountName: '普通預金', subAccountName: 'A銀行', division: null, amount: 220000 },
      credit: { accountName: '売上高', subAccountName: null, division: '東店', amount: 220000 },
      text: '1月分',
    })
    expect(journal.vouchers[1].lines).toEqual([
      { sourceLine: 2, debit: { accountName: '地代家賃', subAccountName: null, division: null, amount: 70000 }, credit: null, text: '家賃' },
      { sourceLine: 3, debit: { accountName: '通信費', subAccountName: null, division: null, amount: 8000 }, credit: null, text: '電話' },
      { sourceLine: 4, debit: null, credit: { accountName: '普通預金', subAccountName: 'A銀行', division: null, amount: 78000 }, text: '' },
    ])
  })

  it('日付が 00000000 の行を、決算整理の伝票にする', () => {
    const journal = journalOf(read([simpleLine({ date: '00000000', debit: { account: '減価償却費', amount: 60000 }, credit: { account: '工具器具備品', amount: 60000 } })]))

    expect(journal.vouchers).toHaveLength(1)
    expect(journal.vouchers[0]).toMatchObject({ closing: true, date: null })
  })

  it('先頭が式の記号の摘要も、前後の空白も、そのまま読む（評価も除きもしない）', () => {
    const journal = journalOf(read([simpleLine({ text: '=SUM(A1)' }), simpleLine({ text: '－返金' }), simpleLine({ text: ' 前後の空白 ' })]))

    expect(journal.vouchers.map((voucher) => voucher.lines[0].text)).toEqual(['=SUM(A1)', '－返金', ' 前後の空白 '])
  })

  it('区切りごとに進み具合を返しながら読んでも、まとめて読んだときと同じ結果になる', () => {
    const bytes = repeatLine(simpleLine(), 2500)
    const progress: { done: number; total: number }[] = []
    const steps = readRingoTextSteps(bytes)
    let step = steps.next()
    while (!step.done) {
      progress.push(step.value)
      step = steps.next()
    }

    expect(step.value).toEqual(readRingoText(bytes))
    expect(runToEnd(readRingoTextSteps(bytes))).toEqual(readRingoText(bytes))
    expect(progress.length).toBeGreaterThan(0)
    expect(progress.every((item) => item.done >= 0 && item.done <= item.total)).toBe(true)
  })
})

// 行が2つ以上の振替伝票の行（2025-02-10）。amount が0の zeroLine は、借方も貸方も0円
function debitLine(flag: TextLine['flag'], amount: number): TextLine {
  return { flag, date: '20250210', debit: { account: '消耗品費', amount }, credit: null, text: '' }
}

function creditLine(flag: TextLine['flag'], amount: number): TextLine {
  return { flag, date: '20250210', debit: null, credit: { account: '現金', amount }, text: '' }
}

function zeroLine(flag: TextLine['flag']): TextLine {
  return { flag, date: '20250210', debit: { account: '通信費', amount: 0 }, credit: { account: '現金', amount: 0 }, text: '' }
}

describe('行が2つ以上の伝票の、借方も貸方も0円の行', () => {
  it.each<[string, ',' | '\t', TextLine[], number, number[]]>([
    ['先頭の行', ',', [zeroLine('1110'), debitLine('1100', 100), creditLine('1101', 100)], 1, [2, 3]],
    ['途中の行', '\t', [debitLine('1110', 100), zeroLine('1100'), creditLine('1101', 100)], 2, [1, 3]],
    ['最後の行', ',', [debitLine('1110', 100), creditLine('1100', 100), zeroLine('1101')], 3, [1, 2]],
  ])('%sを飛ばして数え、残った行を1つの伝票にする。伝票の行番号は元の先頭の行で、次の伝票も読む', (_label, separator, lines, skippedLine, keptLines) => {
    const next: TextLine = { flag: '1111', date: '20250211', debit: { account: '消耗品費', amount: 500 }, credit: { account: '現金', amount: 500 }, text: '' }

    const journal = journalOf(read([...lines, next].map((line) => textLine(line, separator))))

    expect(journal.vouchers.map((voucher) => [voucher.sourceLine, voucher.date, voucher.lines.map((line) => line.sourceLine)])).toEqual([
      [1, '2025-02-10', keptLines],
      [4, '2025-02-11', [4]],
    ])
    expect(journal.skipped).toEqual([{ sourceLine: skippedLine, reason: 'zeroAmounts' }])
  })

  it('全部の行が0円なら、伝票にせず、行ごとに数える', () => {
    const journal = journalOf(read([zeroLine('1110'), zeroLine('1100'), zeroLine('1101')].map((line) => textLine(line))))

    expect(journal.vouchers).toEqual([])
    expect(journal.skipped).toEqual([1, 2, 3].map((sourceLine) => ({ sourceLine, reason: 'zeroAmounts' })))
  })

  it('残った行の借方と貸方の合計が違う伝票は断る', () => {
    expect(rejectionOf(read([debitLine('1110', 100), zeroLine('1100'), creditLine('1101', 99)].map((line) => textLine(line)))).kind).toBe('unbalanced')
  })

  it.each<[string, TextLine[], number]>([
    ['片側だけが0円の行がある（伝票の合計は合っている）', [{ ...zeroLine('1110'), credit: { account: '現金', amount: 100 } }, debitLine('1101', 100)], 1],
    ['伝票が始まっていないのに、0円の途中の行がある', [zeroLine('1100')], 1],
    ['0円の行の日付が、1行目と違う', [debitLine('1110', 100), { ...zeroLine('1100'), date: '20250211' }, creditLine('1101', 100)], 2],
    ['0円の行で始まる伝票が、閉じないまま終わる', [zeroLine('1110'), zeroLine('1100')], 1],
  ])('%sときは、行番号を付けて断る', (_label, lines, line) => {
    expect(rejectionOf(read(lines.map((item) => textLine(item))))).toMatchObject({ kind: 'invalidLine', line })
  })
})

describe('読めない書き出しテキストを断る', () => {
  it('空のファイルは、仕訳が0件の帳簿として読まずに断る', () => {
    expect(rejectionOf(readRingoText(new Uint8Array())).kind).toBe('unknownFormat')
  })

  it.each([
    ['2行目の区切りが、1行目と違う', [simpleLine(), textLine({ flag: '1111', date: '20250109', debit: { account: '消耗品費', amount: 500 }, credit: { account: '現金', amount: 500 }, text: 'ペン' }, '\t')], 2],
    ['摘要を閉じる「"」が無い', ['1111,,20250108,消耗品費,"","",unknown,1280,現金,"","",unknown,1280,"文房具,3,,,,,,,,,'], 1],
    ['取引タイプより後ろに、空でない項目がある', ['1111,,20250108,消耗品費,"","",unknown,1280,現金,"","",unknown,1280,"文房具",3,x,,,,,,,,'], 1],
    ['伝票が始まっていないのに、途中の行がある', [textLine({ flag: '1100', date: '20250210', debit: { account: '通信費', amount: 8000 }, credit: null, text: '' })], 1],
    ['日付が7桁', [simpleLine({ date: '2025013' })], 1],
    ['実際に無い日付', [simpleLine(), simpleLine({ date: '20250230' })], 2],
    ['決まった値のどれでもない先頭の項目', ['9999,,20250108,消耗品費,"","",unknown,1280,現金,"","",unknown,1280,"文房具",3,,,,,,,,,'], 1],
    ['取引タイプが、識別フラグと合わない', ['1000,,20250108,消耗品費,"","",unknown,1280,現金,"","",unknown,1280,"文房具",3,,,,,,,,,'], 1],
  ])('%sときは、行番号を付けて断り、伝票を1件も返さない', (_label, lines, line) => {
    const result = read(lines)

    expect(rejectionOf(result)).toMatchObject({ kind: 'invalidLine', line })
    expect(result).not.toHaveProperty('value')
  })

  it('行が2つ以上の伝票が、閉じないままテキストが終わるときは断る', () => {
    const result = read([simpleLine(), textLine({ flag: '1110', date: '20250210', debit: { account: '地代家賃', amount: 70000 }, credit: null, text: '家賃' })])

    const rejection = rejectionOf(result)
    expect(rejection.kind).toBe('invalidLine')
    expect(rejection.line).toBe(2)
  })

  it('行の終わりが CR でなく LF のテキストは、行の形が合わないので断る', () => {
    expect(rejectionOf(readRingoText(encodeShiftJis(`${simpleLine()}\n`)))).toMatchObject({ kind: 'invalidLine', line: 1 })
  })

  it('小数の金額は、丸めずに断る', () => {
    expect(rejectionOf(read([simpleLine({ debit: { account: '消耗品費', amount: '1280.5' }, credit: { account: '現金', amount: '1280.5' } })]))).toMatchObject({ kind: 'decimalAmounts', line: 1 })
  })

  it('金額は、入力できる上限（99,999,999,999）までを読み、1円でも超えたら断る', () => {
    const atMax = read([simpleLine({ debit: { account: '土地', amount: 99_999_999_999 }, credit: { account: '元入金', amount: 99_999_999_999 } })])
    const overMax = read([simpleLine({ debit: { account: '土地', amount: 100_000_000_000 }, credit: { account: '元入金', amount: 100_000_000_000 } })])

    expect(journalOf(atMax).vouchers[0].lines[0].debit?.amount).toBe(99_999_999_999)
    expect(rejectionOf(overMax)).toMatchObject({ kind: 'outOfRange', line: 1 })
  })

  it('借方と貸方の合計が違う伝票は断る', () => {
    expect(rejectionOf(read([simpleLine({ credit: { account: '現金', amount: 1279 } })])).kind).toBe('unbalanced')
  })

  it('Shift_JIS として読めないバイト列は断る', () => {
    // 0x81 は2バイトの文字の1バイト目。その後ろに来られないバイト（0x20）を置く
    const bytes = Uint8Array.from([...ringoTextBytes([simpleLine()]), 0x81, 0x20, 0x0d])

    expect(rejectionOf(readRingoText(bytes)).kind).toBe('invalidEncoding')
  })

  it('バイト数が上限を超えるテキストは、読まずに断る', () => {
    expect(rejectionOf(readRingoText(new Uint8Array(MAX_IMPORT_BYTES + 1))).kind).toBe('tooLarge')
  })

  it('伝票の数は、上限までを読み、1件でも超えたら断る', () => {
    const atMax = readRingoText(repeatLine(simpleLine(), MAX_IMPORT_VOUCHERS))
    const overMax = readRingoText(repeatLine(simpleLine(), MAX_IMPORT_VOUCHERS + 1))

    expect(journalOf(atMax).vouchers).toHaveLength(MAX_IMPORT_VOUCHERS)
    expect(rejectionOf(overMax).kind).toBe('tooLarge')
  })

  it('行の数が上限を超えるテキストは断る', { timeout: 60_000 }, () => {
    // 伝票の数の上限に当たらないよう、1つの伝票の途中の行を並べる
    const middle = textLine({ flag: '1100', date: '20250210', debit: { account: 'A', amount: 1 }, credit: { account: 'B', amount: 1 }, text: '' })
    const first = encodeShiftJis(`${textLine({ flag: '1110', date: '20250210', debit: { account: 'A', amount: 1 }, credit: { account: 'B', amount: 1 }, text: '' })}\r`)
    const rest = repeatLine(middle, MAX_TEXT_LINES)
    const bytes = new Uint8Array(first.length + rest.length)
    bytes.set(first)
    bytes.set(rest, first.length)

    expect(bytes.length).toBeLessThanOrEqual(MAX_IMPORT_BYTES)
    expect(rejectionOf(readRingoText(bytes)).kind).toBe('tooLarge')
  })
})
