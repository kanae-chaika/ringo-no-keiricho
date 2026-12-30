import { describe, expect, it } from 'vitest'
import { parseOfficeFile, parseYearFile, serializeOfficeFile, serializeYearFile } from '@core/io'
import { buildFormLineStatement, buildTrialBalance } from '@core/ledger'
import { SAVE_FORMAT_VERSION } from '@core/model'
import type { FormLineKey, YearFile } from '@core/model'
import { ACCOUNT, broken, createSampleOffice, createSampleYear } from './fixtures/sampleBook'
import { TRIAL_ACCOUNT, createTrialBalanceYear } from './fixtures/trialBalanceBook'
import { at, expectIssues, expectOk, kindsAndPaths } from './fixtures/issues'

// 保存形式.md 2章「版の扱い」、order の「2. 読み込み」。

function toText(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`
}

const JAPANESE = /[぀-ヿ一-鿿]/

describe('往復', () => {
  it('事業所の見本を書き出して読み込むと、同じ値に戻る', () => {
    const office = { ...createSampleOffice(), years: [{ year: 2026, folder: '.' }, { year: 2027, folder: '../次.keiricho' }] }
    expect(expectOk(parseOfficeFile(serializeOfficeFile(office)))).toEqual(office)
  })

  it('年度の一覧のない版2の事業所は、版を変えず空の一覧で読む', () => {
    const office = { ...createSampleOffice(), version: 2, years: undefined }
    expect(parseOfficeFile(toText(office))).toEqual({ ok: true, migratedFrom: null, value: { ...office, years: [] } })
  })

  it('年度の見本を書き出して読み込むと、同じ値に戻る', () => {
    const year = createSampleYear()
    expect(expectOk(parseYearFile(expectOk(serializeYearFile(year))))).toEqual(createSampleYear())
  })

  it('入力途中の伝票・カードの利用の日付が null なら、書き出して読み込んでも null のまま', () => {
    // 見本の vouchers[2]・cardUses[2] は入力途中
    const year = broken(createSampleYear(), (d) => {
      d.vouchers[2].date = null
      d.cardUses[2].date = null
    }) as YearFile

    const text = expectOk(serializeYearFile(year))
    const read = expectOk(parseYearFile(text))

    expect(JSON.parse(text).vouchers[2].date).toBeNull()
    expect(JSON.parse(text).cardUses[2].date).toBeNull()
    expect(read.vouchers[2].date).toBeNull()
    expect(read.cardUses[2].date).toBeNull()
    expect(read).toEqual(year)
  })

  it('事業所: 書き出した文字列を読んでもう一度書き出すと、同じ文字列になる', () => {
    const text = serializeOfficeFile(createSampleOffice())
    expect(serializeOfficeFile(expectOk(parseOfficeFile(text)))).toBe(text)
  })

  it('年度: 書き出した文字列を読んでもう一度書き出すと、同じ文字列になる', () => {
    const text = expectOk(serializeYearFile(createSampleYear()))
    expect(expectOk(serializeYearFile(expectOk(parseYearFile(text))))).toBe(text)
  })
})

describe('アプリが知らないキー', () => {
  it('事業所: いちばん上・科目・補助科目・カードの中の知らないキーが、読んで書き出しても残る', () => {
    const office = JSON.parse(serializeOfficeFile(createSampleOffice()))
    office.futureTop = { nested: [1, 2, 3] }
    office.accounts[0].futureAccountKey = 'a'
    office.accounts[3].subAccounts[0].futureSubKey = true
    office.cards[0].futureCardKey = null
    office.bookmarks[0].lines[0].debit.futureEntryKey = 7

    const written = JSON.parse(serializeOfficeFile(expectOk(parseOfficeFile(toText(office)))))
    expect(written.futureTop).toEqual({ nested: [1, 2, 3] })
    expect(written.accounts[0].futureAccountKey).toBe('a')
    expect(written.accounts[3].subAccounts[0].futureSubKey).toBe(true)
    expect(written.cards[0]).toHaveProperty('futureCardKey', null)
    expect(written.bookmarks[0].lines[0].debit.futureEntryKey).toBe(7)
    expect(written).toEqual(office)
  })

  it('年度: いちばん上・科目・伝票・伝票の行の中の知らないキーが、読んで書き出しても残る', () => {
    const year = JSON.parse(expectOk(serializeYearFile(createSampleYear())))
    year.futureTop = 'x'
    year.accounts[3].futureAccountKey = { a: 1 }
    year.accounts[3].subAccounts[1].futureSubKey = 'y'
    year.vouchers[0].futureVoucherKey = [true]
    year.vouchers[0].lines[0].futureLineKey = 'z'
    year.vouchers[0].lines[0].debit.futureEntryKey = 3
    year.cardUses[0].futureCardUseKey = 1
    year.assets[0].futureAssetKey = 'w'

    const written = JSON.parse(expectOk(serializeYearFile(expectOk(parseYearFile(toText(year))))))
    expect(written.futureTop).toBe('x')
    expect(written.accounts[3].futureAccountKey).toEqual({ a: 1 })
    expect(written.accounts[3].subAccounts[1].futureSubKey).toBe('y')
    expect(written.vouchers[0].futureVoucherKey).toEqual([true])
    expect(written.vouchers[0].lines[0].futureLineKey).toBe('z')
    expect(written.vouchers[0].lines[0].debit.futureEntryKey).toBe(3)
    expect(written.cardUses[0].futureCardUseKey).toBe(1)
    expect(written.assets[0].futureAssetKey).toBe('w')
    expect(written).toEqual(year)
  })
})

describe('JSON として読めるか', () => {
  it.each([
    ['壊れた JSON', '{"format": '],
    ['空文字', ''],
    ['JSON でない文字列', 'ringo'],
  ])('%s は invalidJson の失敗1件になる', (_, text) => {
    expect(kindsAndPaths(expectIssues(parseOfficeFile(text)))).toEqual([at('invalidJson', '')])
    expect(kindsAndPaths(expectIssues(parseYearFile(text)))).toEqual([at('invalidJson', '')])
  })

  it.each([
    ['配列', '[]'],
    ['null', 'null'],
    ['数', '1'],
    ['文字列', '"office"'],
  ])('いちばん上が%sなら、例外を投げずに失敗を返す', (_, text) => {
    expect(() => parseOfficeFile(text)).not.toThrow()
    expect(() => parseYearFile(text)).not.toThrow()
    expect(parseOfficeFile(text).ok).toBe(false)
    expect(parseYearFile(text).ok).toBe(false)
  })
})

describe('format', () => {
  it('事業所用の関数にその年の帳簿のファイルを渡すと wrongFormat の失敗1件になる', () => {
    const text = expectOk(serializeYearFile(createSampleYear()))
    expect(kindsAndPaths(expectIssues(parseOfficeFile(text)))).toEqual([at('wrongFormat', 'format')])
  })

  it('年度用の関数に事業所のファイルを渡すと wrongFormat の失敗1件になる', () => {
    const text = serializeOfficeFile(createSampleOffice())
    expect(kindsAndPaths(expectIssues(parseYearFile(text)))).toEqual([at('wrongFormat', 'format')])
  })

  it('format が無いと wrongFormat の失敗になる', () => {
    const office = JSON.parse(serializeOfficeFile(createSampleOffice()))
    delete office.format
    expect(kindsAndPaths(expectIssues(parseOfficeFile(toText(office))))).toEqual([at('wrongFormat', 'format')])
  })
})

describe('version', () => {
  it('アプリの知っている版より新しいと newerVersion の失敗1件だけになり、項目は調べない', () => {
    const year = JSON.parse(expectOk(serializeYearFile(createSampleYear())))
    year.version = SAVE_FORMAT_VERSION + 1
    // 新しい版では形が変わっているかもしれないので、項目の誤りは返さない
    year.accounts = 'changed in a newer version'
    delete year.vouchers
    expect(kindsAndPaths(expectIssues(parseYearFile(toText(year))))).toEqual([at('newerVersion', 'version')])
  })

  it('事業所のファイルでも、新しい版は newerVersion の失敗1件になる', () => {
    const office = JSON.parse(serializeOfficeFile(createSampleOffice()))
    office.version = SAVE_FORMAT_VERSION + 1
    delete office.accounts
    expect(kindsAndPaths(expectIssues(parseOfficeFile(toText(office))))).toEqual([at('newerVersion', 'version')])
  })

  it('アプリの知っている版ちょうどは読める', () => {
    const office = JSON.parse(serializeOfficeFile(createSampleOffice()))
    expect(office.version).toBe(SAVE_FORMAT_VERSION)
    expect(parseOfficeFile(toText(office)).ok).toBe(true)
  })

  it.each([
    ['小数', 1.5],
    ['文字列', '1'],
    ['null', null],
  ])('version が%sなら wrongType の失敗1件になる', (_, version) => {
    const office = JSON.parse(serializeOfficeFile(createSampleOffice()))
    office.version = version
    expect(kindsAndPaths(expectIssues(parseOfficeFile(toText(office))))).toEqual([at('wrongType', 'version')])
  })

  it('version が無いと missingKey の失敗1件になる', () => {
    const office = JSON.parse(serializeOfficeFile(createSampleOffice()))
    delete office.version
    expect(kindsAndPaths(expectIssues(parseOfficeFile(toText(office))))).toEqual([at('missingKey', 'version')])
  })
})

describe('項目の検査', () => {
  it('読み込みでも項目の検査をかけ、誤りを全部返す', () => {
    const year = JSON.parse(expectOk(serializeYearFile(createSampleYear())))
    year.filing = 'red'
    year.vouchers[1].lines[0].debit.amount = 70001
    const issues = expectIssues(parseYearFile(toText(year)))
    expect(kindsAndPaths(issues)).toEqual(
      expect.arrayContaining([at('invalidValue', 'filing'), at('unbalanced', 'vouchers[1].lines')]),
    )
  })

  it('失敗の説明は日本語の文', () => {
    const year = JSON.parse(expectOk(serializeYearFile(createSampleYear())))
    year.filing = 'red'
    const results = [
      parseYearFile('{'),
      parseYearFile(serializeOfficeFile(createSampleOffice())),
      parseYearFile(toText(year)),
    ]
    for (const result of results) {
      for (const issue of expectIssues(result)) {
        expect(issue.message).toMatch(JAPANESE)
      }
    }
  })
})

// Issue 旧#64。確定申告の欄に「家事消費」「その他の収入」を足しても、版は2のまま。
// 前からある帳簿の雑収入（欄は「売上（収入）金額」）は、開くときに自動では変えず、金額も変わらない。
describe('確定申告の欄の「家事消費」「その他の収入」と、前からある帳簿', () => {
  const ALL = { period: { type: 'all' }, isInactiveHidden: true } as const
  const withFormLine = (year: YearFile, accountId: string, formLine: FormLineKey): YearFile => ({
    ...year,
    accounts: year.accounts.map((account) => (account.id === accountId ? { ...account, formLine } : account)),
  })
  // 前からある帳簿: 雑収入の欄が「売上（収入）金額」
  const createOldYear = (): YearFile => withFormLine(createTrialBalanceYear(), TRIAL_ACCOUNT.miscIncome, 'sales')

  it('保存形式の版は2のまま', () => {
    expect(SAVE_FORMAT_VERSION).toBe(2)
  })

  it('雑収入の欄が「売上（収入）金額」の版2のその年の帳簿のファイルは、検査を通り、欄を変えずに読め、書き出すと同じ文字列になる', () => {
    const text = expectOk(serializeYearFile(createOldYear()))
    expect(JSON.parse(text).version).toBe(2)
    const read = expectOk(parseYearFile(text))
    expect(read.accounts.find((account) => account.id === TRIAL_ACCOUNT.miscIncome)?.formLine).toBe('sales')
    expect(expectOk(serializeYearFile(read))).toBe(text)
  })

  it('読んだ帳簿の金額は前と同じ（損益計算書の所得 229,000、青色申告の欄ごとの表の ① 490,000・㊸ 229,000）', () => {
    const read = expectOk(parseYearFile(expectOk(serializeYearFile(createOldYear()))))
    expect(buildTrialBalance(read, ALL).preTaxIncome.ending).toBe(229000)
    const rows = buildFormLineStatement(read, ALL).rows
    expect(rows.find((row) => row.type !== 'heading' && row.number === '①')).toMatchObject({ amount: 490000 })
    expect(rows.find((row) => row.type !== 'heading' && row.number === '㊸')).toMatchObject({ amount: 229000 })
  })

  it('白色申告の年度にしても、雑収入は「売上（収入）金額」のまま ① に入る（③ に自動で移さない）', () => {
    const read = expectOk(parseYearFile(expectOk(serializeYearFile({ ...createOldYear(), filing: 'white' }))))
    const rows = buildFormLineStatement(read, ALL).rows
    const first = rows.find((row) => row.type === 'line' && row.number === '①')
    expect(first).toMatchObject({ amount: 490000 })
    expect(first?.type === 'line' ? first.accounts.map((account) => account.name) : []).toContain('雑収入')
    expect(rows.find((row) => row.type === 'line' && row.number === '③')).toMatchObject({ amount: 3000 })
    expect(rows.find((row) => row.type !== 'heading' && row.number === '④')).toMatchObject({ amount: 493000 })
  })

  it.each(['homeConsumption', 'otherIncome'] as const)('欄が %s の勘定科目がある事業所・その年の帳簿のファイルも、版2のまま書き出して読める', (formLine) => {
    const year = withFormLine(createSampleYear(), ACCOUNT.sales, formLine)
    const yearText = expectOk(serializeYearFile(year))
    expect(JSON.parse(yearText).version).toBe(2)
    expect(expectOk(parseYearFile(yearText)).accounts.find((account) => account.id === ACCOUNT.sales)?.formLine).toBe(formLine)

    const base = createSampleOffice()
    const office = { ...base, accounts: base.accounts.map((account) => (account.id === ACCOUNT.sales ? { ...account, formLine } : account)) }
    const officeText = serializeOfficeFile(office)
    expect(JSON.parse(officeText).version).toBe(2)
    expect(expectOk(parseOfficeFile(officeText)).accounts.find((account) => account.id === ACCOUNT.sales)?.formLine).toBe(formLine)
  })
})
