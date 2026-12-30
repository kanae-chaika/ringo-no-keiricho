import { describe, expect, it } from 'vitest'
import { readTien } from '@core/io'
import type { TienBook } from '@core/io'
import { importNameRows, initialAccountChoice, matchImportedNames, proposeTienAccountCategory, tienAccountsToCreate } from '@core/ledger'
import type { ImportedJournal } from '@core/model'
import { accountIdOf, createImportYear, importedEntry, importedJournal, importedLine, importedVoucher, simpleVoucher, subAccountIdOf } from './fixtures/importBook'
import { TIEN_CODE, buildTienBytes, createTienSpec, findTienAccount } from './fixtures/tienFile'
import type { TienSpec } from './fixtures/tienFile'

// 取り込む名前と、帳簿の勘定科目・補助科目の突き合わせと、初めに選んでおく当て先（要件定義.md 7章、Issue 旧#59）。
// core は、事実（同じ名前があるか、表の当て先、作れる区分）と、初めの案を返すだけ。帳簿には入れない。

const YEAR = createImportYear()

function readBook(change: (spec: TienSpec) => void = () => {}): TienBook {
  const spec = createTienSpec()
  change(spec)
  const result = readTien(buildTienBytes(spec))
  if (!result.ok) throw new Error(`断られた: ${result.rejection.kind}（${result.rejection.message}）`)
  return result.value
}

function tienAccountOf(book: TienBook, name: string): TienBook['accounts'][number] {
  const found = book.accounts.find((account) => account.name === name)
  if (found === undefined) throw new Error(`勘定科目「${name}」を読み取っていない`)
  return found
}

function matchOf(journal: ImportedJournal, name: string) {
  const found = matchImportedNames(journal, YEAR).find((match) => match.name === name)
  if (found === undefined) throw new Error(`「${name}」の突き合わせの結果が無い`)
  return found
}

describe('取り込む名前を、帳簿の勘定科目・補助科目と突き合わせる', () => {
  it('取り込む勘定科目の名前ごとに、同じ名前の勘定科目・使う回数・補助科目を返す（初めて出た順）', () => {
    const journal = importedJournal([
      simpleVoucher(1, '2025-01-08', '消耗品費', '現金', 1280),
      importedVoucher('2025-01-15', [importedLine(2, importedEntry('普通預金', 220000, 'A銀行'), importedEntry('売上高', 220000))]),
      importedVoucher('2025-02-10', [importedLine(3, importedEntry('研修費', 500), importedEntry('普通預金', 500, 'C銀行'))]),
      simpleVoucher(4, '2025-03-01', '消耗品費', '現金', 300),
    ])

    expect(matchImportedNames(journal, YEAR)).toEqual([
      { name: '消耗品費', accountId: accountIdOf(YEAR, '消耗品費'), aliasAccountId: null, usageCount: 2, subAccounts: [] },
      { name: '現金', accountId: accountIdOf(YEAR, '現金'), aliasAccountId: null, usageCount: 2, subAccounts: [] },
      {
        name: '普通預金',
        accountId: accountIdOf(YEAR, '普通預金'),
        aliasAccountId: null,
        usageCount: 2,
        subAccounts: [
          { name: 'A銀行', subAccountId: subAccountIdOf(YEAR, '普通預金', 'A銀行'), usageCount: 1 },
          { name: 'C銀行', subAccountId: null, usageCount: 1 },
        ],
      },
      { name: '売上高', accountId: accountIdOf(YEAR, '売上高'), aliasAccountId: null, usageCount: 1, subAccounts: [] },
      { name: '研修費', accountId: null, aliasAccountId: null, usageCount: 1, subAccounts: [] },
    ])
  })

  it('開始残高にだけ出る名前も、突き合わせる', () => {
    const journal = importedJournal([], [{ accountName: 'ネット銀行', subAccountName: null, side: 'debit', amount: 20000 }])

    expect(matchImportedNames(journal, YEAR).map((match) => [match.name, match.accountId])).toEqual([['ネット銀行', null]])
  })

  // 要件定義.md 7章「初めから選んでおく当て先」の表
  it.each([
    ['外注工賃', '外注費'],
    ['給料賃金', '給料手当'],
    ['賞与', '賞与手当'],
    ['荷造運賃', '荷造包装費'],
    ['損害保険料', '保険料'],
    ['利子割引料', '支払利息'],
    ['貸倒金', '貸倒損失'],
    ['貸倒金（損失）', '貸倒損失'],
    ['仕入高', '商品仕入高'],
    ['売上値引・返品', '売上値引'],
    ['仕入値引・返品', '仕入値引'],
    ['附属設備', '付属設備'],
    ['前払金', '前渡金'],
    ['未収金', '未収入金'],
    ['貸付金', '短期貸付金'],
    ['差入保証金', '保証金'],
    ['借入金', '短期借入金'],
  ])('帳簿に無い名前「%s」には、表の当て先「%s」を返す', (name, target) => {
    const match = matchOf(importedJournal([simpleVoucher(1, '2025-01-08', name, '現金', 100)]), name)

    expect(match).toMatchObject({ accountId: null, aliasAccountId: accountIdOf(YEAR, target) })
  })

  it('表に無い名前には、当て先を返さない（似た名前で当てない）', () => {
    const journal = importedJournal([simpleVoucher(1, '2025-01-08', '外注加工費', '現金', 100), simpleVoucher(2, '2025-01-08', '外注工賃 ', '現金', 100)])

    expect(matchOf(journal, '外注加工費')).toMatchObject({ accountId: null, aliasAccountId: null })
    expect(matchOf(journal, '外注工賃 ')).toMatchObject({ accountId: null, aliasAccountId: null })
  })
})

describe('.tien で使う人が足した勘定科目の、作れる区分', () => {
  const book = readBook()

  it.each([
    ['ネット銀行', 'cash'],
    ['暗号資産', 'otherCurrent'],
    ['車両運搬具', 'tangible'],
    ['未払金', 'currentLiab'],
    ['売上高', 'sales'],
    ['研修費', 'sga'],
  ] as const)('「%s」は、.tien と同じ区分（%s）に作れる。流動資産は、出納帳を持てるかどうかで分かれる', (name, category) => {
    expect(proposeTienAccountCategory(tienAccountOf(book, name))).toEqual({ ok: true, category })
  })

  it.each([
    ['店主積立', '純資産の部'],
    ['調整勘定', 'その他'],
  ])('足せない区分の「%s」（%s）は、作れない', (name) => {
    expect(proposeTienAccountCategory(tienAccountOf(book, name))).toEqual({ ok: false, reason: 'cannotAdd' })
  })

  it('貸借が区分と違う勘定科目は、作れない', () => {
    const changed = readBook((spec) => (findTienAccount(spec, TIEN_CODE.training).isDebit = false))

    expect(proposeTienAccountCategory(tienAccountOf(changed, '研修費'))).toEqual({ ok: false, reason: 'sideMismatch' })
  })

  it('同じ区分が新しいアプリに無い勘定科目は、作れない', () => {
    const changed = readBook((spec) => {
      const account = findTienAccount(spec, TIEN_CODE.training)
      spec.categories.push({ name: '製造原価', longName: '製造原価', accounts: [], children: [{ name: '経費', longName: '製造原価/経費', accounts: [{ ...account, code: 618, name: '工場消耗品費' }], children: [] }] })
    })

    expect(proposeTienAccountCategory(tienAccountOf(changed, '工場消耗品費'))).toEqual({ ok: false, reason: 'noCategory' })
  })
})

describe('.tien から自動で作る候補の勘定科目', () => {
  it('帳簿に無い名前で、「使用する」のもの・仕訳のあるもの・開始残高のあるものを返す。同じ名前のもの・名前の無い枠・使っていないものは返さない', () => {
    const names = tienAccountsToCreate(readBook(), YEAR).map((account) => account.name)

    // ネット銀行・暗号資産・研修費・店主積立・調整勘定は「使用する」。休止口座は「使用する」でないが、開始残高がある
    expect(names).toEqual(expect.arrayContaining(['ネット銀行', '休止口座', '暗号資産', '店主積立', '研修費', '調整勘定']))
    expect(names).not.toContain('現金')
    expect(names).not.toContain('')
    expect(names).not.toContain('旧科目')
  })

  it('「使用する」でなくても、仕訳で使っている勘定科目は返す', () => {
    const book = readBook((spec) => {
      findTienAccount(spec, TIEN_CODE.unused).isActive = false
      spec.entries[0] = { ...spec.entries[0], debit: { account: TIEN_CODE.unused, sub: -1, division: -1, amount: 1280 } }
    })

    expect(tienAccountsToCreate(book, YEAR).map((account) => account.name)).toContain('旧科目')
  })
})

describe('初めに選んでおく当て先', () => {
  const book = readBook()
  const journal = book.journal

  it('同じ名前の勘定科目があれば、その勘定科目', () => {
    expect(initialAccountChoice(matchOf(journal, '現金'), tienAccountOf(book, '現金'))).toEqual({ type: 'existing', accountId: accountIdOf(YEAR, '現金') })
  })

  it('同じ名前が無く、表にある名前は、表の当て先', () => {
    expect(initialAccountChoice(matchOf(journal, '外注工賃'), tienAccountOf(book, '外注工賃'))).toEqual({ type: 'existing', accountId: accountIdOf(YEAR, '外注費') })
  })

  it('.tien で使う人が足した勘定科目で、作れるものは、「新しく作る」と区分', () => {
    expect(initialAccountChoice(matchOf(journal, 'ネット銀行'), tienAccountOf(book, 'ネット銀行'))).toEqual({ type: 'create', category: 'cash' })
    expect(initialAccountChoice(matchOf(journal, '研修費'), tienAccountOf(book, '研修費'))).toEqual({ type: 'create', category: 'sga' })
  })

  it('作れない勘定科目は、決まっていない（使う人が決める）', () => {
    const withReserve = readBook((spec) => {
      spec.entries[0] = { ...spec.entries[0], credit: { account: TIEN_CODE.reserve, sub: -1, division: -1, amount: 1280 } }
    })

    expect(initialAccountChoice(matchOf(withReserve.journal, '店主積立'), tienAccountOf(withReserve, '店主積立'))).toEqual({ type: 'undecided' })
  })

  it('書き出しテキストの、帳簿にも表にも無い名前は、決まっていない', () => {
    const text = importedJournal([simpleVoucher(1, '2025-01-08', '研修費', '現金', 100)])

    expect(initialAccountChoice(matchOf(text, '研修費'), null)).toEqual({ type: 'undecided' })
  })
})

describe('「帳簿に無い勘定科目」の表の行', () => {
  it('書き出しテキストでは、帳簿に同じ名前の無い名前だけを、初めて出た順に返す。表の名前は当て先が、ほかは決まっていない', () => {
    const journal = importedJournal([
      simpleVoucher(1, '2025-01-08', '消耗品費', '現金', 1280),
      simpleVoucher(2, '2025-01-15', '研修費', '現金', 500),
      simpleVoucher(3, '2025-02-10', '外注工賃', '現金', 30000),
      simpleVoucher(4, '2025-02-11', '研修費', '現金', 700),
    ])

    const rows = importNameRows(journal, null, YEAR)

    expect(rows).toEqual([
      { name: '研修費', tienAccount: null, initial: { type: 'undecided' } },
      { name: '外注工賃', tienAccount: null, initial: { type: 'existing', accountId: accountIdOf(YEAR, '外注費') } },
    ])
  })

  it('.tien では、仕訳・開始残高で使う名前のあとに、使っていない「使用する」の勘定科目を足し、.tien の勘定科目と、作れる区分を付ける', () => {
    const book = readBook()

    const rows = importNameRows(book.journal, book, YEAR)

    expect(rows.map((row) => row.name)).toEqual(['外注工賃', 'ネット銀行', '研修費', '休止口座', '暗号資産', '店主積立', '調整勘定'])
    expect(rows.find((row) => row.name === '暗号資産')).toEqual({ name: '暗号資産', tienAccount: tienAccountOf(book, '暗号資産'), initial: { type: 'create', category: 'otherCurrent' } })
    expect(rows.find((row) => row.name === '店主積立')?.initial).toEqual({ type: 'undecided' })
    // 名前の無い枠と、使っていない「使用する」でない勘定科目は出ない
    expect(rows.some((row) => row.name === '' || row.name === '旧科目')).toBe(false)
  })

  it('帳簿に、全部の名前と同じ勘定科目があれば、行は無い', () => {
    expect(importNameRows(importedJournal([simpleVoucher(1, '2025-01-08', '消耗品費', '現金', 1280)]), null, YEAR)).toEqual([])
  })
})
