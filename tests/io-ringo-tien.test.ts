import { describe, expect, it } from 'vitest'
import { MAX_IMPORT_BYTES, readTien, readTienSteps, runToEnd } from '@core/io'
import type { ImportReadResult, ImportRejection, TienBook } from '@core/io'
import type { ImportedOpening } from '@core/model'
import { TIEN_ALL_DIVISIONS, TIEN_CODE, TIEN_KEY, TIEN_RATE_TABLE, TIEN_REGULAR_DATE, TIEN_SUB_CODE, buildTienBytes, createTienSpec, findTienAccount, tienAsset, tienSide } from './fixtures/tienFile'
import type { TienCategorySpec, TienSpec } from './fixtures/tienFile'
import { TypedstreamWriter, archiveRootObject, nsMutableArray, nsMutableDictionary, nsString } from './fixtures/typedstreamWriter'

// RingoKeiriTien の帳簿ファイル（.tien）の読み取り（要件定義.md 7章、Issue 旧#59）。
// .tien のバイト列は、テストの中で組み立てた架空のもの（tests/fixtures/tienFile.ts）。実際の帳簿ファイルは使わない。
// バイト列の細部の読み方は推定なので、値が合わないファイルは、読まずに断ることを確かめる。

function bookOf(result: ImportReadResult<TienBook>): TienBook {
  if (!result.ok) throw new Error(`断られた: ${result.rejection.kind}（${result.rejection.message}）`)
  return result.value
}

function rejectionOf(result: ImportReadResult<TienBook>): ImportRejection {
  if (result.ok) throw new Error('断られるはずの入力を読んだ')
  return result.rejection
}

function readSpec(change: (spec: TienSpec) => void = () => {}): ImportReadResult<TienBook> {
  const spec = createTienSpec()
  change(spec)
  return readTien(buildTienBytes(spec))
}

function accountOf(book: TienBook, name: string): TienBook['accounts'][number] {
  const found = book.accounts.find((account) => account.name === name)
  if (found === undefined) throw new Error(`勘定科目「${name}」を読み取っていない`)
  return found
}

const noSub = { subAccountName: null, division: null }

describe('.tien の仕訳を読む', () => {
  const journal = bookOf(readSpec()).journal

  it('伝票の件数・行の数・日付が、元のデータと同じ。伝票と行は、仕訳の配列の何番目か（1から）を持つ', () => {
    expect(journal.vouchers.map((voucher) => [voucher.sourceLine, voucher.date, voucher.closing, voucher.lines.map((line) => line.sourceLine)])).toEqual([
      [1, '2025-01-08', false, [1]],
      [2, '2025-01-15', false, [2]],
      [3, '2025-02-10', false, [3, 4, 5]],
      [7, '2025-03-03', false, [7]],
      [9, '2025-05-20', false, [9]],
      [10, null, true, [10, 11]],
      [12, null, true, [12]],
    ])
  })

  it('出納帳の仕訳は、行が1つの伝票になる。補助科目は名前で持つ', () => {
    expect(journal.vouchers[1].lines).toEqual([
      { sourceLine: 2, debit: { accountName: '普通預金', subAccountName: 'A銀行', division: null, amount: 220000 }, credit: { accountName: '売上高', ...noSub, amount: 220000 }, text: '1月分' },
    ])
  })

  it('行が2つ以上の伝票は、同じ伝票番号の仕訳をまとめる。片側が無い行は、その側を持たない（0円の行にしない）', () => {
    expect(journal.vouchers[2].lines).toEqual([
      { sourceLine: 3, debit: { accountName: '地代家賃', ...noSub, amount: 70000 }, credit: null, text: '家賃' },
      { sourceLine: 4, debit: { accountName: '通信費', ...noSub, amount: 8000 }, credit: null, text: '電話' },
      { sourceLine: 5, debit: null, credit: { accountName: '普通預金', subAccountName: 'A銀行', division: null, amount: 78000 }, text: '' },
    ])
  })

  it('決算整理の仕訳は、日付を持たない決算整理の伝票になる（12月の伝票にしない）', () => {
    expect(journal.vouchers[5]).toEqual({
      sourceLine: 10,
      closing: true,
      date: null,
      lines: [
        { sourceLine: 10, debit: { accountName: '減価償却費', ...noSub, amount: 51000 }, credit: { accountName: '工具器具備品', ...noSub, amount: 60000 }, text: 'ノートパソコン' },
        { sourceLine: 11, debit: { accountName: '事業主貸', ...noSub, amount: 9000 }, credit: null, text: 'ノートパソコン' },
      ],
    })
  })

  it('金額の合計が、元のデータと同じ', () => {
    const sides = journal.vouchers.flatMap((voucher) => voucher.lines)
    const sum = (amounts: (number | undefined)[]): number => amounts.reduce<number>((total, amount) => total + (amount ?? 0), 0)

    // 1,280 + 220,000 + 78,000 + 30,000 + 12,000 + 60,000 + 18,000
    expect(sum(sides.map((line) => line.debit?.amount))).toBe(419280)
    expect(sum(sides.map((line) => line.credit?.amount))).toBe(419280)
  })

  it('伝票番号が0以下の仕訳（定型伝票）と、借方も貸方も0円の仕訳は、伝票にせず、飛ばしたものとして返す', () => {
    expect(journal.skipped).toEqual([
      { sourceLine: 6, reason: 'nonPositiveNo' },
      { sourceLine: 8, reason: 'zeroAmounts' },
    ])
  })

  it('飛ばす仕訳の日付が文字列でも、断らずに飛ばす', () => {
    const { journal: read } = bookOf(readSpec((spec) => (spec.entries[5] = { ...spec.entries[5], date: '', isTextDate: true, no: 0 })))

    expect(read).toEqual(journal)
  })

  it('資本の変動の項目の事業部は、0 でも −1 でも、初めの値として読む', () => {
    const { journal: read } = bookOf(readSpec((spec) => (spec.entries[0].capitalChange = [-1, 0, -1, -1, 0, -1])))

    expect(read).toEqual(journal)
  })

  it('先頭が式の記号の摘要も、前後の空白も、そのまま読む', () => {
    expect(journal.vouchers[3].lines[0].text).toBe('=SUM(A1)')
    expect(journal.vouchers[4].lines[0].text).toBe(' 講習 ')
  })

  it('区切りごとに進み具合を返しながら読んでも、まとめて読んだときと同じ結果になる', () => {
    const bytes = buildTienBytes(createTienSpec())

    expect(runToEnd(readTienSteps(bytes))).toEqual(readTien(bytes))
  })
})

describe('.tien の開始残高・勘定科目・補助科目・摘要の登録・資産の台帳を読む', () => {
  const book = bookOf(readSpec())

  it('事業所の名前・個人か法人か・会計期間を読む', () => {
    expect(book.office).toMatchObject({ name: '架空商店', isCorporation: false, decimalPrecision: 0, periodStart: '2025-01-01', periodEnd: '2025-12-31' })
  })

  it('開始残高は、勘定科目と補助科目のそれぞれで、元のデータと同じ金額', () => {
    const openings = (book.journal.openings ?? []).filter((opening) => opening.amount !== 0)
    const expected: ImportedOpening[] = [
      { accountName: '現金', subAccountName: null, side: 'debit', amount: 50000 },
      { accountName: '普通預金', subAccountName: null, side: 'debit', amount: 400000 },
      { accountName: '普通預金', subAccountName: 'A銀行', side: 'debit', amount: 300000 },
      { accountName: '普通預金', subAccountName: 'B銀行', side: 'debit', amount: 100000 },
      { accountName: 'ネット銀行', subAccountName: null, side: 'debit', amount: 20000 },
      { accountName: '休止口座', subAccountName: null, side: 'debit', amount: 5000 },
      { accountName: '工具器具備品', subAccountName: null, side: 'debit', amount: 180000 },
      { accountName: '元入金', subAccountName: null, side: 'credit', amount: 655000 },
    ]

    expect(openings).toHaveLength(expected.length)
    expect(openings).toEqual(expect.arrayContaining(expected))
  })

  it('勘定科目は、名前の無い枠も含めて全部を、元の値（コード・区分の名前・貸借・出納帳・使用・グループ・種類・開始残高）のまま返す', () => {
    expect(book.accounts).toHaveLength(24)
    expect(accountOf(book, 'ネット銀行')).toMatchObject({ code: TIEN_CODE.netBank, kana: 'NETBANK', categoryName: '資産の部/流動資産', isDebit: true, hasCashbook: true, isActive: true, group: 1, type: 0x100, openings: [{ divisionCode: TIEN_ALL_DIVISIONS, amount: 20000 }] })
    expect(accountOf(book, '減価償却累計額')).toMatchObject({ code: TIEN_CODE.accumulated, categoryName: '資産の部/固定資産/有形固定資産', isDebit: false, hasCashbook: false })
    expect(accountOf(book, '休止口座')).toMatchObject({ isActive: false })
    expect(accountOf(book, '元入金')).toMatchObject({ categoryName: '純資産の部', isDebit: false, type: 0x500 })
    expect(accountOf(book, '')).toMatchObject({ code: TIEN_CODE.emptySlot, isActive: false })
  })

  it('補助科目は、勘定科目の下に、コード・名前・KANA・使用・開始残高を持つ', () => {
    expect(accountOf(book, '普通預金').subAccounts).toEqual([
      { code: TIEN_SUB_CODE.bankA, name: 'A銀行', kana: 'AGINKOU', isActive: true, openings: [{ divisionCode: TIEN_ALL_DIVISIONS, amount: 300000 }] },
      { code: TIEN_SUB_CODE.bankB, name: 'B銀行', kana: 'BGINKOU', isActive: true, openings: [{ divisionCode: TIEN_ALL_DIVISIONS, amount: 100000 }] },
    ])
    expect(accountOf(book, '現金').subAccounts).toEqual([])
  })

  it('摘要の登録は、グループごとに、摘要・KANA・使用を持つ', () => {
    expect(book.descriptionGroups).toEqual([
      {
        name: 'その他',
        descriptions: [
          { text: '1月分', kana: '1GATSU', isActive: true },
          { text: '家賃', kana: 'YACHIN', isActive: true },
        ],
      },
      {
        name: '消耗品費',
        descriptions: [
          { text: '文房具', kana: 'BUNBOUGU', isActive: true },
          { text: '旧摘要', kana: 'KYUU', isActive: false },
        ],
      },
    ])
  })

  it('資産の台帳は、元の値のまま返す（アプリの資産の形に直さない）', () => {
    expect(book.assets).toHaveLength(1)
    expect(book.assets[0]).toMatchObject({
      name: 'ノートパソコン',
      accountCode: TIEN_CODE.equipment,
      acquiredOn: '2023-04-10',
      disposedOn: null,
      cost: 240000,
      openingAccumulated: 60000,
      method: '定額法',
      usefulLife: 4,
      businessPercent: 85,
      ordinaryDepreciation: 60000,
      increaseDepreciation: 0,
      extraDepreciation: 0,
      specialDepreciation: 0,
      decreases: [],
      rateTable: TIEN_RATE_TABLE.from2012,
    })
  })

  it('資産の、整数でない事業専用割合・除却日・減少の履歴も、そのまま読む', () => {
    const read = bookOf(
      readSpec((spec) => {
        spec.assets[0] = { ...spec.assets[0], businessPercent: 85.5, disposedOn: '2025-09-30', decreases: [{ date: '2025-06-30', amount: 40000 }] }
      }),
    )

    expect(read.assets[0]).toMatchObject({ businessPercent: 85.5, disposedOn: '2025-09-30', decreases: [{ date: '2025-06-30', amount: 40000 }] })
  })
})

describe('事業部を使っている .tien', () => {
  function withDivisions(spec: TienSpec): void {
    spec.divisions = [
      { code: 1, name: '東店', kana: 'HIGASHI', isActive: true },
      { code: 2, name: '西店', kana: 'NISHI', isActive: true },
    ]
    findTienAccount(spec, TIEN_CODE.cash).openings = [
      [1, 30000],
      [2, 20000],
      [TIEN_ALL_DIVISIONS, 50000],
    ]
    spec.entries[0] = { ...spec.entries[0], debit: tienSide(TIEN_CODE.supplies, 1280, -1, 1), credit: tienSide(TIEN_CODE.cash, 1280, -1, 2) }
  }

  it('事業部は読むだけで、開始残高は、事業部をまとめた金額（すべての事業部の値）にする', () => {
    const book = bookOf(readSpec(withDivisions))

    expect(book.divisions).toEqual([
      { code: 1, name: '東店', kana: 'HIGASHI', isActive: true },
      { code: 2, name: '西店', kana: 'NISHI', isActive: true },
    ])
    expect(book.journal.openings).toContainEqual({ accountName: '現金', subAccountName: null, side: 'debit', amount: 50000 })
    expect((book.journal.openings ?? []).filter((opening) => opening.accountName === '現金')).toHaveLength(1)
    expect(book.journal.vouchers[0].lines[0]).toMatchObject({ debit: { accountName: '消耗品費', division: '東店', amount: 1280 }, credit: { accountName: '現金', division: '西店', amount: 1280 } })
  })

  it('事業部ごとの開始残高の合計が、すべての事業部の値と違うときは断る', () => {
    const result = readSpec((spec) => {
      withDivisions(spec)
      findTienAccount(spec, TIEN_CODE.cash).openings = [
        [1, 30000],
        [2, 19999],
        [TIEN_ALL_DIVISIONS, 50000],
      ]
    })

    expect(rejectionOf(result).kind).toBe('unknownFormat')
  })
})

describe('読めない .tien を断る（理由の種類を返す）', () => {
  const valid = buildTienBytes(createTienSpec())

  function replaceAscii(bytes: Uint8Array, from: string, to: string): Uint8Array {
    const source = new TextEncoder().encode(from)
    const replacement = new TextEncoder().encode(to)
    if (source.length !== replacement.length) throw new Error('長さの違う文字列には置き換えられない')
    const start = bytes.findIndex((_, index) => source.every((byte, offset) => bytes[index + offset] === byte))
    if (start < 0) throw new Error(`${from} が、バイト列に無い`)
    const replaced = Uint8Array.from(bytes)
    replaced.set(replacement, start)
    return replaced
  }

  it('途中で切れたファイルは、どこで切れていても断る', () => {
    const headerLength = new TypedstreamWriter().header().toBytes().length
    const kinds = new Set<string>()
    for (let length = headerLength; length < valid.length; length++) {
      const result = readTien(valid.subarray(0, length))
      kinds.add(result.ok ? `読めた（${length}バイト）` : result.rejection.kind)
    }

    expect([...kinds]).toEqual(['truncated'])
  })

  it('長さの欄が残りのバイト数より大きいときは、読む前に断る', () => {
    // 文字列の長さが 0x7FFFFFFF で、残りは10バイト
    const bytes = new TypedstreamWriter().header().sharedString('@').raw(0x84, 0x84, 0x84, 0x82, 0xff, 0xff, 0xff, 0x7f).raw(1, 2, 3, 4, 5, 6, 7, 8, 9, 10).toBytes()

    expect(rejectionOf(readTien(bytes)).kind).toBe('truncated')
  })

  it.each([
    ['値の位置に、知らない印がある', new TypedstreamWriter().header().sharedString('@').raw(0x87).toBytes()],
    ['物の参照の番号が、物の表の数より大きい', new TypedstreamWriter().header().sharedString('@').integer(5 - 110).toBytes()],
    ['文字列の参照の番号が、文字列の表の数より大きい', new TypedstreamWriter().header().integer(7 - 110).toBytes()],
    ['最後の物のあとに、余りのバイトがある', Uint8Array.from([...valid, 0x00])],
  ])('壊れたファイル: %s', (_label, bytes) => {
    expect(rejectionOf(readTien(bytes)).kind).toBe('corrupt')
  })

  it('どのバイトが壊れていても、例外を投げずに結果を返す', () => {
    const thrown: number[] = []
    for (let index = 0; index < valid.length; index += 7) {
      const broken = Uint8Array.from(valid)
      broken[index] = broken[index] === 0xff ? 0x00 : 0xff
      try {
        readTien(broken)
      } catch {
        thrown.push(index)
      }
    }

    expect(thrown).toEqual([])
  })

  it('深く入れ子になったファイルでも、止まらずに断る', () => {
    // 要素が1つの配列を、10,000段に入れ子にする（物の番号0が最初の配列、1〜3がそのクラス）
    const writer = new TypedstreamWriter().header()
    writer.sharedString('@').raw(0x84, 0x84).sharedString('NSMutableArray').integer(0).raw(0x84).sharedString('NSArray').integer(0).raw(0x84).sharedString('NSObject').integer(0).raw(0x85)
    writer.sharedString('i').integer(1)
    for (let depth = 0; depth < 10_000; depth++) writer.sharedString('@').raw(0x84).integer(1 - 110).sharedString('i').integer(1)

    expect(rejectionOf(readTien(writer.toBytes())).kind).toBe('unknownFormat')
  })

  it.each([
    ['先頭が typedstream の印でない', new TextEncoder().encode('{"format":"ringo-no-keiricho/year"}')],
    ['typedstream の版が 1000 でない', new TypedstreamWriter().header(999).sharedString('@').raw(0x85).toBytes()],
    // クラスの名前（摘要のグループ）を、知らない名前に書き換える。外側の辞書のキーには、この並びの文字は無い
    ['知らないクラスの物がある', replaceAscii(valid, 'TekiyouGroup', 'TekiyouGroux')],
  ])('知らない形: %s', (_label, bytes) => {
    expect(rejectionOf(readTien(bytes)).kind).toBe('unknownFormat')
  })

  it.each<[string, (spec: TienSpec) => void]>([
    ['要るキー（事業部の配列）が無い', (spec) => spec.omittedKeys.push('divisions')],
    ['知らないキーがある', (spec) => spec.extraKeys.push('RingoKeiri data of Unknown Array')],
    ['同じ伝票番号の仕訳の日付が違う', (spec) => (spec.entries[3].date = '2025-02-11')],
    ['出納帳の伝票番号に、仕訳が2件ある', (spec) => (spec.entries[1] = { ...spec.entries[1], date: spec.entries[0].date, no: spec.entries[0].no })],
    ['勘定科目の無い側に、金額がある', (spec) => (spec.entries[2].credit = tienSide(-1, 5))],
    ['借方も貸方も、勘定科目が無い', (spec) => (spec.entries[0] = { ...spec.entries[0], debit: null, credit: null })],
    ['金額がマイナス', (spec) => (spec.entries[0] = { ...spec.entries[0], debit: tienSide(TIEN_CODE.supplies, -1280), credit: tienSide(TIEN_CODE.cash, -1280) })],
    ['勘定科目のコードが、諸口（999）', (spec) => (spec.entries[2].credit = tienSide(999, 70000))],
    ['伝票にする仕訳の日付が、文字列', (spec) => (spec.entries[0].isTextDate = true)],
    ['資本の変動の項目に、科目がある', (spec) => (spec.entries[0].capitalChange = [TIEN_CODE.cash, 0, 0, -1, 0, 0])],
    ['資本の変動の項目に、金額がある', (spec) => (spec.entries[0].capitalChange = [-1, 0, 0, -1, 1000, 0])],
    ['資本の変動の項目に、事業部がある', (spec) => (spec.entries[0].capitalChange = [-1, 0, 1, -1, 0, 0])],
    ['日付の時刻が、0時でない', (spec) => (spec.entries[0].date = '2025-01-08T09:00:00Z')],
    ['定型伝票の日付なのに、伝票番号が正', (spec) => (spec.entries[5] = { ...spec.entries[5], date: TIEN_REGULAR_DATE, no: 9 })],
    ['補助科目の親のコードが、入っている勘定科目と違う', (spec) => (findTienAccount(spec, TIEN_CODE.deposit).subAccounts[0].parentCode = TIEN_CODE.cash)],
    ['補助科目のコードが、0〜99の外', (spec) => (findTienAccount(spec, TIEN_CODE.deposit).subAccounts[1].code = 100)],
    ['同じ勘定科目に、同じコードの補助科目が2つある', (spec) => (findTienAccount(spec, TIEN_CODE.deposit).subAccounts[1].code = TIEN_SUB_CODE.bankA)],
  ])('知らない形: %s', (_label, change) => {
    expect(rejectionOf(readSpec(change)).kind).toBe('unknownFormat')
  })

  it('0.7.11 より前の版が保存した形（古いキー）は、変換せずに断る', () => {
    expect(rejectionOf(readSpec((spec) => (spec.layout = 'legacy'))).kind).toBe('olderVersion')
  })

  it.each([1, 2])('小数を使う帳簿（小数点以下 %i桁）は、丸めずに断る', (decimalPrecision) => {
    expect(rejectionOf(readSpec((spec) => (spec.office.decimalPrecision = decimalPrecision))).kind).toBe('decimalAmounts')
  })

  it.each<[string, (spec: TienSpec) => void]>([
    ['伝票の借方と貸方の合計が違う', (spec) => (spec.entries[4].credit = tienSide(TIEN_CODE.deposit, 77999, TIEN_SUB_CODE.bankA))],
    ['開始残高の借方と貸方の合計が違う', (spec) => (findTienAccount(spec, TIEN_CODE.cash).openings = [[TIEN_ALL_DIVISIONS, 50001]])],
  ])('貸借が合わない: %s', (_label, change) => {
    expect(rejectionOf(readSpec(change)).kind).toBe('unbalanced')
  })

  it('会計期間の外の日付の仕訳があるときは断る', () => {
    expect(rejectionOf(readSpec((spec) => (spec.entries[0].date = '2024-12-31'))).kind).toBe('outOfRange')
  })

  it('バイト数が上限を超えるファイルは、読まずに断る', () => {
    expect(rejectionOf(readTien(new Uint8Array(MAX_IMPORT_BYTES + 1))).kind).toBe('tooLarge')
  })

  it('断るときは、読めた所までの中身を返さない', () => {
    const result = readSpec((spec) => (spec.entries[11] = { ...spec.entries[11], credit: tienSide(TIEN_CODE.rent, 17999) }))

    expect(result.ok).toBe(false)
    expect(result).not.toHaveProperty('value')
  })
})

describe('小さいファイルで読む量を増やす細工を断る', () => {
  function joinBytes(parts: readonly Uint8Array[]): Uint8Array {
    const joined = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
    let offset = 0
    for (const part of parts) {
      joined.set(part, offset)
      offset += part.length
    }
    return joined
  }

  function emptyCategory(): TienCategorySpec {
    return { name: '空の区分', longName: '空の区分', children: [], accounts: [] }
  }

  it('型の文字列が15万文字の物があっても、例外を投げずに断る', () => {
    const fieldCount = 150_000
    // 物1つ（クラスは NSObject だけ）。型の文字列は「i」が15万文字で、値は 1 が15万個
    const head = new TypedstreamWriter().header().sharedString('@').raw(0x84, 0x84).sharedString('NSObject').integer(0).raw(0x85, 0x84).integer(fieldCount).toBytes()
    const bytes = joinBytes([head, new Uint8Array(fieldCount).fill('i'.charCodeAt(0)), new Uint8Array(fieldCount).fill(1), Uint8Array.of(0x86)])

    expect(rejectionOf(readTien(bytes)).kind).toBe('unknownFormat')
  })

  it('クラスの継承が10万段の物は断る', () => {
    const levels = 100_000
    // 1段目でクラスの名前「A」を書く。2段目からは、新しいクラス（0x84）・名前「A」への参照（文字列の表の1番 = 0x93）・版 0 の3バイト
    const head = new TypedstreamWriter().header().sharedString('@').raw(0x84, 0x84).sharedString('A').integer(0).toBytes()
    const rest = new Uint8Array((levels - 1) * 3)
    for (let index = 0; index < rest.length; index += 3) rest.set([0x84, 0x93, 0x00], index)
    // 継承の終わり（nil）と、物の終わりまで書く
    const bytes = joinBytes([head, rest, Uint8Array.of(0x85, 0x86)])

    expect(rejectionOf(readTien(bytes)).kind).toBe('unknownFormat')
  })

  it('同じ区分を2回指すファイルは断る', () => {
    const shared = emptyCategory()

    const result = readSpec((spec) => spec.categories.push(shared, shared))

    expect(rejectionOf(result).kind).toBe('unknownFormat')
  })

  it('同じ区分を2回ずつ指す入れ子が25段あっても、止まらずに断る', () => {
    let nested = emptyCategory()
    for (let level = 0; level < 25; level++) nested = { ...emptyCategory(), children: [nested, nested] }

    const result = readSpec((spec) => spec.categories.push(nested))

    expect(rejectionOf(result).kind).toBe('unknownFormat')
  })

  describe('参照でつないだ区分の木（区分は、事業所の使わない配列に浅く並べる）', () => {
    // 並べた区分のそれぞれの子を、1つ前の区分への参照にし、根の区分の子の最後に、最後の区分への参照を足す（根から levels 段）
    function chainCategories(spec: TienSpec, levels: number): void {
      const chain: TienCategorySpec[] = []
      for (let level = 2; level <= levels; level++) chain.push({ ...emptyCategory(), children: chain.slice(-1) })
      spec.office.unusedCategories = chain
      spec.categories.push(chain[chain.length - 1])
    }

    it('32段までは読む', () => {
      const book = bookOf(readSpec((spec) => chainCategories(spec, 32)))

      expect(book.accounts).toHaveLength(bookOf(readSpec()).accounts.length)
    })

    it('33段になると断る', () => {
      expect(rejectionOf(readSpec((spec) => chainCategories(spec, 33))).kind).toBe('unknownFormat')
    })

    it('10万段あっても、例外を投げずに断る', () => {
      expect(rejectionOf(readSpec((spec) => chainCategories(spec, 100_000))).kind).toBe('unknownFormat')
    })
  })

  it('全部の項目が同じ値でも、別々の資産2件は読む', () => {
    const book = bookOf(readSpec((spec) => (spec.assets = [tienAsset(), tienAsset()])))

    expect(book.assets).toHaveLength(2)
    expect(book.assets[1]).toEqual(book.assets[0])
  })

  it('同じ資産を2回指すファイルは断る', () => {
    const shared = tienAsset()

    const result = readSpec((spec) => (spec.assets = [shared, shared]))

    expect(rejectionOf(result).kind).toBe('unknownFormat')
  })

  describe('同じ文字列を何度も指すファイル', () => {
    const LARGE_BYTES = 65_536
    const REQUIRED_KEYS = [TIEN_KEY.office, TIEN_KEY.rootCategory, TIEN_KEY.descriptionGroups, TIEN_KEY.entries, TIEN_KEY.bookmarks]

    // 事業部の配列が、65,536バイトの文字列1つを references 回指す。ほかのキーの値は空の配列。
    // 文字列を指す所の延べのバイト数は、キーの文字列と詰め物の文字列を合わせて 65,536バイト + references × 65,536バイト
    function sharedStringBytes(references: number): Uint8Array {
      const keyBytes = [...REQUIRED_KEYS, TIEN_KEY.divisions].reduce((total, key) => total + new TextEncoder().encode(key).length, 0)
      const padding = nsString('a'.repeat(LARGE_BYTES - keyBytes))
      const large = nsString('a'.repeat(LARGE_BYTES))
      const divisions = nsMutableArray([padding, ...Array.from({ length: references }, () => large)])
      return archiveRootObject(nsMutableDictionary([...REQUIRED_KEYS.map((key) => [nsString(key), nsMutableArray([])] as const), [nsString(TIEN_KEY.divisions), divisions]]))
    }

    it('延べのバイト数が上限ちょうどなら、量では断らない（事業所の形が違うので断る）', () => {
      const references = MAX_IMPORT_BYTES / LARGE_BYTES - 1

      expect(rejectionOf(readTien(sharedStringBytes(references))).kind).toBe('unknownFormat')
    })

    it('延べのバイト数が上限を超えたら、ファイルが小さくても断る', () => {
      const references = MAX_IMPORT_BYTES / LARGE_BYTES

      expect(rejectionOf(readTien(sharedStringBytes(references))).kind).toBe('tooLarge')
    })
  })
})
