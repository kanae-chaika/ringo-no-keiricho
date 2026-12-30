import { describe, expect, it } from 'vitest'
import { parseSearchQuery, removeSearchToken, searchJournal } from '@core/ledger'
import type { EmptyField, Period, SearchCondition, SearchRow } from '@core/ledger'
import type { DraftVoucherEntry, Voucher, VoucherEntry, VoucherLine, YearFile } from '@core/model'
import { ACCOUNT, SUB_ACCOUNT } from './fixtures/sampleBook'
import { createDraftVoucher, createLedgerYear } from './fixtures/ledgerBook'

// 仕訳の検索（order「人が決めたこと」「判断の基準」「確認」、要件定義.md 5.9「空の欄を探す」）。
// 帳簿は tests/fixtures/ledgerBook.ts（2024年）。伝票の並び（日付順）と、検索に使う行:
//   no1  1/20 出納帳  通信費/電話 5,500 / 普通預金/A銀行 5,500「1月分」
//   no9  1/25 出納帳  普通預金 33,000 / 売上高 33,000「見本の入金」
//   no10 2/10 振替    消耗品費 800 / 未払金 800「見本の文房具」
//   no11 2/10 出納帳  売上高 1,000 / 現金 1,000「見本の返金」
//   no2  2/29 振替    1行目 地代家賃 70,000 / 普通預金/A銀行 70,000「家賃」
//                     2行目 消耗品費 3,300 / （貸方なし）「文房具」
//                     3行目 （借方なし）/ 現金 3,300 （摘要なし）
//   no4  3/5  カード  通信費/電話 1,320 / 未払金/Aカード 1,320「サーバー代」
//   no5  4/30 カード  未払金/Aカード 1,320 / 普通預金/A銀行 1,320「Aカード」
//   no6  5/10 取り込み 普通預金/B銀行 110,000 / 売上高 110,000「見本商店」
//   no3  6/1  入力途中 （借方の科目なし）2,200 / 現金（金額なし）「入力途中の見本」
//   no12 12/31 出納帳 普通預金/B銀行 20,000 / 売上高 20,000「見本の年末の売上」
//   no7  12/31 決算整理・按分 事業主貸 49,000 / 地代家賃 49,000「家賃の家事分」
//   no8  12/31 決算整理・減価償却 減価償却費 60,000 / 工具器具備品 60,000「ノートパソコン」
// 判定は行の単位（1つの行で全部の条件に合う行を出す）。件数は出した行の数、合計は入力途中ではない行の金額。

const ALL: Period = { type: 'all' }

function parse(query: string, year: YearFile = createLedgerYear()): SearchCondition[] {
  return parseSearchQuery(query, year)
}

type SearchOptions = { emptyFields?: EmptyField[]; period?: Period }

function search(year: YearFile, query: string, options: SearchOptions = {}) {
  return searchJournal(year, { conditions: parseSearchQuery(query, year), emptyFields: options.emptyFields ?? [], period: options.period ?? ALL })
}

// 行を「番号:摘要」で表す（どの伝票のどの行かが分かるように）
function rowKeys(year: YearFile, rows: SearchRow[]): string[] {
  return rows.map((row) => `${year.vouchers.find((voucher) => voucher.id === row.voucherId)?.no ?? '?'}:${row.text}`)
}

function keysOf(year: YearFile, query: string, options: SearchOptions = {}): string[] {
  return rowKeys(year, search(year, query, options).rows)
}

function entry(accountId: string, accountName: string, amount: number): VoucherEntry {
  return { accountId, accountName, subAccountId: null, subAccountName: null, amount }
}

// テストの中だけで足す、確定した振替伝票（架空）
function extraVoucher(id: string, no: number, date: string, lines: Voucher['lines']): Voucher {
  return {
    id,
    no,
    date,
    closing: false,
    kind: 'transfer',
    draft: false,
    origin: null,
    lines,
    createdAt: '2024-12-01T10:00:00+09:00',
    enteredAt: '2024-12-01T10:00:00+09:00',
    businessPercent: null,
    updatedAt: '2024-12-01T10:00:00+09:00',
  } as Voucher
}

function withVouchers(...vouchers: Voucher[]): YearFile {
  const year = createLedgerYear()
  return { ...year, vouchers: [...year.vouchers, ...vouchers], lastVoucherNo: Math.max(year.lastVoucherNo, ...vouchers.map((voucher) => voucher.no ?? 0)) }
}

describe('言葉の読み取り', () => {
  it('「/」を含む語は日付、数字だけの語は金額として読む（全角の数字も読む）', () => {
    expect(parse('１/３１ 8,000')).toMatchObject([
      { type: 'date', from: '2024-01-31', to: '2024-01-31', tokenIndex: 0 },
      { type: 'amount', min: 8000, max: 8000, tokenIndex: 1 },
    ])
  })

  it('区切りの無い数字は、日付の入力の形（131 → 1/31）でも日付にせず、金額として読む', () => {
    const conditions = parse('131')
    expect(conditions).toMatchObject([{ type: 'amount', min: 131, max: 131 }])
    expect(conditions.some((condition) => condition.type === 'date')).toBe(false)
  })

  it('「N月」は、その月の1日から末日までの日付として読む（全角の数字も読む。閏年の2月は29日まで）', () => {
    expect(parse('1月')).toMatchObject([{ type: 'date', from: '2024-01-01', to: '2024-01-31' }])
    expect(parse('２月')).toMatchObject([{ type: 'date', from: '2024-02-01', to: '2024-02-29' }])
  })

  it('13月や存在しない日付（2/30）は、日付にせず言葉として読む', () => {
    expect(parse('13月')).toMatchObject([{ type: 'word', text: '13月' }])
    expect(parse('2/30')).toMatchObject([{ type: 'word', text: '2/30' }])
  })

  it('範囲の印は 〜（波ダッシュ）・～（全角チルダ）・~・-・ー（長音）・－（全角）・−（U+2212）のどれでも同じ範囲になる', () => {
    for (const mark of ['〜', '～', '~', '-', 'ー', '－', '−']) {
      expect(parse(`5000${mark}10000 1/1${mark}1/31`)).toMatchObject([
        { type: 'amount', min: 5000, max: 10000 },
        { type: 'date', from: '2024-01-01', to: '2024-01-31' },
      ])
    }
  })

  it('片側だけの範囲は、無い側を null にする', () => {
    expect(parse('1/1〜 〜1/31 5000〜 〜10000')).toMatchObject([
      { type: 'date', from: '2024-01-01', to: null },
      { type: 'date', from: null, to: '2024-01-31' },
      { type: 'amount', min: 5000, max: null },
      { type: 'amount', min: null, max: 10000 },
    ])
  })

  it('範囲の端の「N月」は、始まりの側なら1日、終わりの側なら末日として読む', () => {
    expect(parse('1月〜2月')).toMatchObject([{ type: 'date', from: '2024-01-01', to: '2024-02-29' }])
  })

  it('範囲の印が2つある語・両側の種類が違う語・印だけの語は、言葉として読む', () => {
    expect(parse('2026-01-31 1/1〜5000 〜')).toMatchObject([
      { type: 'word', text: '2026-01-31' },
      { type: 'word', text: '1/1〜5000' },
      { type: 'word', text: '〜' },
    ])
  })

  it('長音や全角の「－」を含んでいても、範囲として読めない語は言葉として読む', () => {
    for (const text of ['コーヒー', 'データ', 'サーバー代', 'Ａ－１', 'ー']) {
      expect(parse(text)).toMatchObject([{ type: 'word', text }])
    }
  })

  it('0だけの語も金額として読む（全角の０も読む）', () => {
    expect(parse('0 ０')).toEqual([
      { type: 'amount', tokenIndex: 0, min: 0, max: 0, isRange: false },
      { type: 'amount', tokenIndex: 1, min: 0, max: 0, isRange: false },
    ])
  })

  it('数字だけではない語（0円）は、金額にせず言葉として読む', () => {
    expect(parse('0円')).toEqual([{ type: 'word', tokenIndex: 0, text: '0円' }])
  })

  it('「番号N」は番号として読む（全角の数字も読む）', () => {
    expect(parse('番号15 番号１５')).toMatchObject([
      { type: 'voucherNo', no: 15 },
      { type: 'voucherNo', no: 15 },
    ])
  })

  it('勘定科目の名前と全部が一致すれば、勘定科目の条件になる', () => {
    expect(parse('通信費')).toMatchObject([
      { type: 'account', field: 'account', name: '通信費', targets: [{ accountId: ACCOUNT.communication, subAccountId: null }] },
    ])
  })

  it('勘定科目の KANA が、7章のつづりの違い（TU・SI）と長音の違いを含めて全部一致すれば、勘定科目の条件になる', () => {
    // 通信費の KANA は TSUUSHINHI
    expect(parse('tusinhi')).toMatchObject([{ type: 'account', field: 'account', name: '通信費', targets: [{ accountId: ACCOUNT.communication, subAccountId: null }] }])
  })

  it('勘定科目の KANA と、ひらがな・カタカナで全部が一致しても、勘定科目の条件になる', () => {
    // 通信費の KANA は TSUUSHINHI
    const expected = [{ type: 'account', field: 'account', name: '通信費', targets: [{ accountId: ACCOUNT.communication, subAccountId: null }] }]
    expect(parse('つうしんひ')).toMatchObject(expected)
    expect(parse('ツウシンヒ')).toMatchObject(expected)
  })

  it('補助科目の名前と全部が一致すれば、補助科目の条件になり、その勘定科目と補助科目を対象にする', () => {
    expect(parse('A銀行')).toMatchObject([
      { type: 'account', field: 'subAccount', name: 'A銀行', targets: [{ accountId: ACCOUNT.ordinaryDeposit, subAccountId: SUB_ACCOUNT.bankA }] },
    ])
  })

  it('表示していない補助科目も、名前が全部一致すれば補助科目の条件になる', () => {
    const year = createLedgerYear()
    year.accounts = year.accounts.map((account) =>
      account.id === ACCOUNT.communication ? { ...account, subAccounts: account.subAccounts.map((sub) => ({ ...sub, visible: false })) } : account,
    )
    expect(parse('電話', year)).toMatchObject([
      { type: 'account', field: 'subAccount', targets: [{ accountId: ACCOUNT.communication, subAccountId: SUB_ACCOUNT.phone }] },
    ])
  })

  it('名前の一部だけ（通信）や、KANA の途中まで（tsuushin）なら、科目の条件にせず言葉として読む', () => {
    expect(parse('通信 tsuushin')).toMatchObject([
      { type: 'word', text: '通信' },
      { type: 'word', text: 'tsuushin' },
    ])
  })

  it('語は半角と全角の空白で区切り、空の語は捨てる。tokenIndex は区切った語の位置', () => {
    expect(parse('  通信費　 1/20\u3000\u3000番号1 ')).toMatchObject([
      { type: 'account', tokenIndex: 0 },
      { type: 'date', tokenIndex: 1 },
      { type: 'voucherNo', tokenIndex: 2 },
    ])
    expect(parse(' 　 ')).toEqual([])
  })
})

describe('条件で絞り込む', () => {
  it('日付だけで探せる', () => {
    const year = createLedgerYear()
    expect(keysOf(year, '1/20')).toEqual(['1:1月分'])
    expect(keysOf(year, '2/10')).toEqual(['10:見本の文房具', '11:見本の返金'])
  })

  it('金額だけで探せる（借方か貸方のどちらかの金額が合えば合う）', () => {
    const year = createLedgerYear()
    expect(keysOf(year, '5500')).toEqual(['1:1月分'])
    expect(keysOf(year, '5,500')).toEqual(['1:1月分'])
    // 3,300 は no2 の2行目（借方だけ）と3行目（貸方だけ）
    expect(keysOf(year, '3300')).toEqual(['2:文房具', '2:'])
  })

  it('番号で探せる（その伝票の行をすべて出す）', () => {
    const year = createLedgerYear()
    expect(keysOf(year, '番号2')).toEqual(['2:家賃', '2:文房具', '2:'])
  })

  it('勘定科目の条件は、補助科目にかかわらず、借方か貸方にその勘定科目がある行を日付順に出す', () => {
    const year = createLedgerYear()
    expect(keysOf(year, '普通預金')).toEqual(['1:1月分', '9:見本の入金', '2:家賃', '5:Aカード', '6:見本商店', '12:見本の年末の売上'])
  })

  it('補助科目の条件は、勘定科目と補助科目の両方が一致する行だけを出す（補助科目の無い普通預金・B銀行は出さない）', () => {
    const year = createLedgerYear()
    expect(keysOf(year, 'A銀行')).toEqual(['1:1月分', '2:家賃', '5:Aカード'])
  })

  it('科目の名前の一部（通信）では、その科目の行に加えて、摘要に同じ言葉を含む行も出す', () => {
    const year = withVouchers(extraVoucher('v_aaaaaaaaaas1', 13, '2024-03-20', [{ debit: entry(ACCOUNT.supplies, '消耗品費', 4400), credit: entry(ACCOUNT.cash, '現金', 4400), text: '通信回線の工事' }]))
    expect(keysOf(year, '通信')).toEqual(['1:1月分', '4:サーバー代', '13:通信回線の工事'])
    // 名前が全部一致すれば科目の条件なので、摘要だけに含む行は出さない
    expect(keysOf(year, '通信費')).toEqual(['1:1月分', '4:サーバー代'])
  })

  it('言葉は、補助科目の KANA にも含めば合う（つづりの違いを同じものとして扱う）', () => {
    const year = createLedgerYear()
    // 電話の KANA は DENWA。「denw」は全部一致ではないので言葉
    expect(parse('denw', year)).toMatchObject([{ type: 'word' }])
    expect(keysOf(year, 'denw')).toEqual(['1:1月分', '4:サーバー代'])
  })

  it('言葉は、ひらがなで打っても、勘定科目・補助科目の KANA に含めば合う', () => {
    const year = createLedgerYear()
    // 電話の KANA は DENWA。「でん」はその途中までで、全部一致ではないので言葉
    expect(parse('でん', year)).toMatchObject([{ type: 'word', text: 'でん' }])
    expect(keysOf(year, 'でん')).toEqual(['1:1月分', '4:サーバー代'])
    // 通信費の KANA は TSUUSHINHI。「つうしん」はその途中まで
    expect(parse('つうしん', year)).toMatchObject([{ type: 'word', text: 'つうしん' }])
    expect(keysOf(year, 'つうしん')).toEqual(['1:1月分', '4:サーバー代'])
  })

  it('言葉は、摘要の全角の英数字を半角にそろえて比べる', () => {
    const year = withVouchers(extraVoucher('v_aaaaaaaaaas2', 13, '2024-03-20', [{ debit: entry(ACCOUNT.supplies, '消耗品費', 4400), credit: entry(ACCOUNT.cash, '現金', 4400), text: 'ＵＳＢケーブル' }]))
    expect(keysOf(year, 'USB')).toEqual(['13:ＵＳＢケーブル'])
    expect(keysOf(year, 'ＵＳＢ')).toEqual(['13:ＵＳＢケーブル'])
  })

  it('日付と金額と言葉を組み合わせると、全部に合う行だけを出す', () => {
    const year = createLedgerYear()
    expect(keysOf(year, '通信費 1320')).toEqual(['4:サーバー代'])
    expect(keysOf(year, '3/5 1320 サーバー')).toEqual(['4:サーバー代'])
    expect(keysOf(year, '3/5 5500 サーバー')).toEqual([])
    // 日付だけ・言葉だけを変えても、合わない
    expect(keysOf(year, '3/6 1320 サーバー')).toEqual([])
    expect(keysOf(year, '3/5 1320 家賃')).toEqual([])
  })

  it('科目の名前と全部が一致すると、摘要に科目の名前の全部を含む別の科目の行は出さない', () => {
    const year = withVouchers(extraVoucher('v_aaaaaaaaaas4', 13, '2024-03-20', [{ debit: entry(ACCOUNT.supplies, '消耗品費', 4400), credit: entry(ACCOUNT.cash, '現金', 4400), text: '通信費の立替' }]))
    expect(keysOf(year, '通信費')).toEqual(['1:1月分', '4:サーバー代'])
    // 全部が一致しない語は言葉なので、摘要に含む行を出す
    expect(keysOf(year, '通信費の')).toEqual(['13:通信費の立替'])
  })

  it('言葉は、勘定科目の KANA の途中にも、つづりの違い（SI）を同じものとして含めば合う', () => {
    const year = createLedgerYear()
    // 通信費の KANA は TSUUSHINHI。「sinh」はその途中の SHINH と同じ
    expect(parse('sinh', year)).toMatchObject([{ type: 'word', text: 'sinh' }])
    expect(keysOf(year, 'sinh')).toEqual(['1:1月分', '4:サーバー代'])
  })

  it('名前か KANA が全部一致する勘定科目が2つ以上あれば、どの科目の行も出す', () => {
    const year = createLedgerYear()
    // 架空の KANA を、通信費と消耗品費の両方に付ける
    year.accounts = year.accounts.map((account) =>
      account.id === ACCOUNT.communication || account.id === ACCOUNT.supplies ? { ...account, kana: 'KAKUUKAMOKU' } : account,
    )
    expect(parse('kakuukamoku', year)).toMatchObject([
      {
        type: 'account',
        field: 'account',
        targets: [
          { accountId: expect.any(String), subAccountId: null },
          { accountId: expect.any(String), subAccountId: null },
        ],
      },
    ])
    expect(keysOf(year, 'kakuukamoku')).toEqual(['1:1月分', '10:見本の文房具', '2:文房具', '4:サーバー代'])
  })

  it('1つの伝票の別々の行に合う条件の組み合わせは、出さない（判定は行の単位）', () => {
    const year = createLedgerYear()
    // no2 の地代家賃は1行目（70,000）、3,300 は2行目と3行目
    expect(keysOf(year, '地代家賃 3300')).toEqual([])
    expect(keysOf(year, '消耗品費 3300')).toEqual(['2:文房具'])
  })

  it('期間で絞る（月・決算整理）', () => {
    const year = createLedgerYear()
    expect(keysOf(year, '消耗品費', { period: { type: 'month', month: 2 } })).toEqual(['10:見本の文房具', '2:文房具'])
    expect(keysOf(year, '地代家賃', { period: { type: 'closing' } })).toEqual(['7:家賃の家事分'])
    // 12/31 の決算整理ではない伝票は、12月に入り、決算整理には入らない
    expect(keysOf(year, '12/31', { period: { type: 'month', month: 12 } })).toEqual(['12:見本の年末の売上'])
  })
})

describe('範囲（両側・片側・境目）', () => {
  it('日付の範囲は、両端の日を含む', () => {
    const year = createLedgerYear()
    expect(keysOf(year, '1/20〜1/25')).toEqual(['1:1月分', '9:見本の入金'])
    expect(keysOf(year, '1/21〜1/24')).toEqual([])
  })

  it('日付の片側の範囲は、その日から後・その日まで（その日を含む）', () => {
    const year = createLedgerYear()
    expect(keysOf(year, '〜1/25')).toEqual(['1:1月分', '9:見本の入金'])
    expect(keysOf(year, '12/31〜')).toEqual(['12:見本の年末の売上', '7:家賃の家事分', '8:ノートパソコン'])
  })

  it('金額の範囲は、両端の金額を含む', () => {
    const year = createLedgerYear()
    expect(keysOf(year, '20000〜33000')).toEqual(['9:見本の入金', '12:見本の年末の売上'])
    expect(keysOf(year, '20001〜32999')).toEqual([])
  })

  it('金額の片側の範囲', () => {
    const year = createLedgerYear()
    expect(keysOf(year, '〜1000')).toEqual(['10:見本の文房具', '11:見本の返金'])
    expect(keysOf(year, '70000〜')).toEqual(['2:家賃', '6:見本商店'])
  })

  it('0から始まる金額の範囲は、片側の範囲と同じ行を出す', () => {
    const year = createLedgerYear()
    expect(parse('0〜1000', year)).toMatchObject([{ type: 'amount', min: 0, max: 1000, isRange: true }])
    expect(keysOf(year, '0〜1000')).toEqual(['10:見本の文房具', '11:見本の返金'])
    // いちばん小さい金額は 800
    expect(keysOf(year, '1〜799')).toEqual([])
  })

  it('範囲の印が違っても、結果は同じ', () => {
    const year = createLedgerYear()
    for (const mark of ['〜', '～', '~', '-', 'ー', '－', '−']) {
      expect(keysOf(year, `1/20${mark}1/25`)).toEqual(['1:1月分', '9:見本の入金'])
      expect(keysOf(year, `20000${mark}33000`)).toEqual(['9:見本の入金', '12:見本の年末の売上'])
    }
  })

  it('始まりが終わりより後の範囲には、合う行が無い', () => {
    const year = createLedgerYear()
    expect(keysOf(year, '1/25〜1/20')).toEqual([])
    expect(keysOf(year, '33000〜20000')).toEqual([])
  })
})

describe('空の欄を探す', () => {
  // 日付の無い入力途中の伝票（2行。どちらも科目・金額・摘要は入っている）
  const NO_DATE_DRAFT_ID = 'v_aaaaaaaaaad1'

  it('摘要を選ぶと、摘要が空の行だけを出す', () => {
    const year = createLedgerYear()
    expect(keysOf(year, '', { emptyFields: ['text'] })).toEqual(['2:'])
  })

  it('勘定科目を選ぶと、借方か貸方の側が無い行と、科目の無い行（入力途中を含む）を出す', () => {
    const year = createLedgerYear()
    expect(keysOf(year, '', { emptyFields: ['account'] })).toEqual(['2:文房具', '2:', '3:入力途中の見本'])
  })

  it('金額を選ぶと、ある側の金額が空の行を出す（側が無いだけの行は出さない）', () => {
    const year = createLedgerYear()
    expect(keysOf(year, '', { emptyFields: ['amount'] })).toEqual(['3:入力途中の見本'])
  })

  it('補助科目を選ぶと、補助科目の無い勘定科目の行も出す（両側に補助科目のある行は出さない）', () => {
    const year = createLedgerYear()
    const keys = keysOf(year, '', { emptyFields: ['subAccount'] })
    expect(keys).toContain('6:見本商店')
    expect(keys).toContain('9:見本の入金')
    expect(keys).not.toContain('1:1月分')
    expect(keys).not.toContain('4:サーバー代')
    expect(keys).not.toContain('5:Aカード')
  })

  it('日付を選ぶと、日付の無い（入力途中の）伝票の行を出す', () => {
    const year = withVouchers(createDraftVoucher(NO_DATE_DRAFT_ID, 13, null, false))
    const rows = search(year, '', { emptyFields: ['date'] }).rows
    expect(rows.map((row) => row.voucherId)).toEqual([NO_DATE_DRAFT_ID, NO_DATE_DRAFT_ID])
    expect(rows.every((row) => row.date === null && row.isDraft)).toBe(true)
  })

  it('欄を2つ以上選ぶと、どれも空の行だけを出す', () => {
    const year = createLedgerYear()
    // 勘定科目が空の行は no2 の2行目・3行目と no3。金額も空なのは no3 だけ
    expect(keysOf(year, '', { emptyFields: ['account', 'amount'] })).toEqual(['3:入力途中の見本'])
    expect(keysOf(year, '', { emptyFields: ['account', 'text'] })).toEqual(['2:'])
  })

  it('言葉や金額の条件と組み合わせられる', () => {
    const year = createLedgerYear()
    expect(keysOf(year, '文房具', { emptyFields: ['account'] })).toEqual(['2:文房具'])
    expect(keysOf(year, '2200', { emptyFields: ['account'] })).toEqual(['3:入力途中の見本'])
  })
})

describe('入力途中の仕訳', () => {
  it('「空の欄を探す」を使っていなければ、条件に合っても出さない', () => {
    const year = createLedgerYear()
    expect(keysOf(year, '入力途中の見本')).toEqual([])
    expect(keysOf(year, '2200')).toEqual([])
    expect(keysOf(year, '6/1')).toEqual([])
  })

  it('「空の欄を探す」を使えば、入力途中の印（isDraft）を付けて出す', () => {
    const year = createLedgerYear()
    const rows = search(year, '入力途中の見本', { emptyFields: ['account'] }).rows
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ isDraft: true, date: '2024-06-01', text: '入力途中の見本' })
  })

  // 行が1つも無い入力途中の伝票（振替伝票の画面が保存する形）。番号が無ければ、帳簿に入る前なので記帳日も無い（保存形式.md 4.3）
  function emptyDraft(id: string, no: number | null, date: string | null): Voucher {
    const voucher = createDraftVoucher(id, no ?? 0, date, false)
    return { ...voucher, no, enteredAt: no === null ? null : voucher.enteredAt, lines: [] } as Voucher
  }

  it('日付だけの入力途中の伝票（行が無い）は、空の行1つとして出す。日付があるので「日付：空」では出さない', () => {
    const id = 'v_aaaaaaaaaae1'
    const year = withVouchers(emptyDraft(id, null, '2024-07-31'))
    const result = search(year, '', { emptyFields: ['text'] })
    const rows = result.rows.filter((row) => row.voucherId === id)
    expect(rows).toEqual([
      { voucherId: id, kind: 'transfer', lineNo: 1, isDraft: true, date: '2024-07-31', debit: null, credit: null, text: '', amount: null },
    ])
    expect(search(year, '', { emptyFields: ['date'] }).rows.some((row) => row.voucherId === id)).toBe(false)
  })

  it('中身を消した伝票（番号があり、日付と行が無い）は、「日付：空」で1件出し、件数に入れ、合計に入れない', () => {
    const id = 'v_aaaaaaaaaae2'
    const year = withVouchers(emptyDraft(id, 13, null))
    expect(search(year, '', { emptyFields: ['date'] })).toMatchObject({ rows: [{ voucherId: id, isDraft: true, date: null }], count: 1, total: 0 })
    expect(search(year, '番号13', { emptyFields: ['date'] }).rows.map((row) => row.voucherId)).toEqual([id])
    // 空の欄を選ばなければ、番号で探しても出さない
    expect(search(year, '番号13').rows).toEqual([])
  })

  it('件数には入れ、合計の金額には入れない', () => {
    const year = createLedgerYear()
    // no2 の2行目（3,300）・3行目（3,300）と、入力途中の no3（2,200）
    const result = search(year, '', { emptyFields: ['account'] })
    expect(result.count).toBe(3)
    expect(result.total).toBe(6600)
  })
})

describe('件数と合計', () => {
  it('件数は出した行の数、合計は出した行の金額の合計', () => {
    const year = createLedgerYear()
    const result = search(year, '普通預金')
    // 5,500 + 33,000 + 70,000 + 1,320 + 110,000 + 20,000
    expect(result.count).toBe(6)
    expect(result.total).toBe(239820)
  })

  it('1件も無ければ、件数も合計も0', () => {
    const year = createLedgerYear()
    expect(search(year, '地代家賃 3300')).toMatchObject({ rows: [], count: 0, total: 0 })
  })
})

describe('行の形', () => {
  it('借方・貸方は科目の名前（側が無ければ null）、金額は借方があれば借方の金額、無ければ貸方の金額', () => {
    const year = createLedgerYear()
    const rows = search(year, '番号2').rows
    expect(rows).toMatchObject([
      {
        voucherId: 'v_7m3x9c2v5n1k',
        kind: 'transfer',
        isDraft: false,
        date: '2024-02-29',
        debit: { accountName: '地代家賃', subAccountName: null },
        credit: { accountName: '普通預金', subAccountName: 'A銀行' },
        text: '家賃',
        amount: 70000,
      },
      { debit: { accountName: '消耗品費', subAccountName: null }, credit: null, text: '文房具', amount: 3300 },
      { debit: null, credit: { accountName: '現金', subAccountName: null }, text: '', amount: 3300 },
    ])
  })

  it('科目の ID が null の側は null、金額が null なら null', () => {
    const year = createLedgerYear()
    expect(search(year, '', { emptyFields: ['account'] }).rows.at(-1)).toMatchObject({ debit: null, credit: { accountName: '現金' }, amount: 2200 })
    expect(search(year, '', { emptyFields: ['amount'] }).rows[0]).toMatchObject({ amount: 2200 })
  })

  it('「金額：空」は、貸方だけ空・借方だけ空・両側とも空の行を出し、両側とも金額がある行は出さない', () => {
    const side = (accountId: string, accountName: string, amount: number | null): DraftVoucherEntry => ({
      accountId,
      accountName,
      subAccountId: null,
      subAccountName: null,
      amount,
    })
    // 番号の無い入力途中の伝票（架空）。帳簿に入る前なので記帳日も無い
    const draft = (id: string, date: string, lines: VoucherLine<DraftVoucherEntry>[]): Voucher =>
      ({ ...createDraftVoucher(id, 0, date, false), no: null, enteredAt: null, lines }) as Voucher
    const year = withVouchers(
      draft('v_aaaaaaaaaag1', '2024-06-02', [
        { debit: side(ACCOUNT.communication, '通信費', null), credit: side(ACCOUNT.cash, '現金', 500), text: '架空の借方の金額なし' },
        { debit: side(ACCOUNT.communication, '通信費', 400), credit: side(ACCOUNT.cash, '現金', 400), text: '架空の金額あり' },
      ]),
      draft('v_aaaaaaaaaag2', '2024-06-03', [
        { debit: side(ACCOUNT.communication, '通信費', null), credit: side(ACCOUNT.cash, '現金', null), text: '架空の金額なし' },
      ]),
    )
    // no3 は借方 2,200・貸方の金額なし
    expect(search(year, '', { emptyFields: ['amount'] }).rows.map((row) => row.text)).toEqual([
      '入力途中の見本',
      '架空の借方の金額なし',
      '架空の金額なし',
    ])
  })

  it('借方と貸方の金額が違う行は、金額の列に借方の金額を出し、どちらの金額でも探せる', () => {
    // 伝票全体では貸借が合う（借方 300,000、貸方 280,000 + 20,000）
    const year = withVouchers(
      extraVoucher('v_aaaaaaaaaas3', 13, '2024-03-20', [
        { debit: entry(ACCOUNT.supplies, '消耗品費', 300000), credit: entry(ACCOUNT.cash, '現金', 280000), text: '架空の貸借違い' },
        { debit: null, credit: entry(ACCOUNT.unpaid, '未払金', 20000), text: '架空の差額' },
      ]),
    )
    expect(keysOf(year, '280000')).toEqual(['13:架空の貸借違い'])
    expect(search(year, '300000').rows).toMatchObject([{ text: '架空の貸借違い', amount: 300000 }])
  })

  it('科目・補助科目の名前は、その年の帳簿のファイルの科目の一覧から ID で引き、伝票の名前は使わない', () => {
    const year = createLedgerYear()
    year.accounts = year.accounts.map((account) =>
      account.id === ACCOUNT.communication
        ? { ...account, name: '通信費（一覧）', subAccounts: account.subAccounts.map((sub) => ({ ...sub, name: '電話（一覧）' })) }
        : account,
    )
    expect(search(year, '番号1').rows).toMatchObject([{ debit: { accountName: '通信費（一覧）', subAccountName: '電話（一覧）' } }])
  })
})

describe('条件を外す', () => {
  it('その位置の語を除き、残りを半角の空白でつなぎ直す', () => {
    expect(removeSearchToken('通信　1/31  8000', 1)).toBe('通信 8000')
    expect(removeSearchToken(' 通信費 ', 0)).toBe('')
  })

  it('外したあとの言葉を読み取ると、外した語の条件だけが無くなる', () => {
    const year = createLedgerYear()
    const query = '通信費 1320'
    const amount = parse(query, year).find((condition) => condition.type === 'amount')
    if (amount === undefined) throw new Error('金額の条件が無い')
    const rest = removeSearchToken(query, amount.tokenIndex)
    expect(parse(rest, year)).toMatchObject([{ type: 'account', name: '通信費', tokenIndex: 0 }])
    expect(keysOf(year, rest)).toEqual(['1:1月分', '4:サーバー代'])
  })
})
