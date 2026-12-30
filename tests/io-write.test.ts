import { describe, expect, it } from 'vitest'
import { serializeOfficeFile, serializeYearFile } from '@core/io'
import type { YearFile } from '@core/model'
import { ACCOUNT, SUB_ACCOUNT, broken, createSampleOffice, createSampleYear } from './fixtures/sampleBook'
import { at, expectIssues, expectOk, kindsAndPaths } from './fixtures/issues'

// 保存形式.md 2章: UTF-8（BOM なし）、行末は LF、字下げは半角スペース2つ。
// 4.3: 名前は保存のたびに科目の一覧から書き直す。ファイルの中は no の順。

function writtenYear(file: YearFile): YearFile {
  return JSON.parse(expectOk(serializeYearFile(file))) as YearFile
}

describe.each([
  ['事業所のファイル', () => serializeOfficeFile(createSampleOffice())],
  ['その年の帳簿のファイル', () => expectOk(serializeYearFile(createSampleYear()))],
])('書き出しの形（%s）', (_, write) => {
  it('字下げは半角スペース2つで、JSON.stringify の2つ字下げと同じ', () => {
    const text = write()
    expect(text).toBe(`${JSON.stringify(JSON.parse(text), null, 2)}\n`)
    expect(text.split('\n')[1]).toMatch(/^ {2}"format": /)
    expect(text).not.toContain('\t')
  })

  it('行末は LF だけで、CR を含まない', () => {
    expect(write()).not.toContain('\r')
  })

  it('最後に改行が1つだけある', () => {
    const text = write()
    expect(text.endsWith('}\n')).toBe(true)
    expect(text.endsWith('\n\n')).toBe(false)
  })

  it('BOM が無い', () => {
    expect(write().charCodeAt(0)).not.toBe(0xfeff)
    expect(write().startsWith('{')).toBe(true)
  })
})

describe('serializeOfficeFile', () => {
  it('revision・savedAt・savedBy は渡した値のまま書く', () => {
    const office = { ...createSampleOffice(), revision: 99, savedAt: '2025-03-04T05:06:07+09:00', savedBy: 'd_aaaaaaaaaaaa' }
    const written = JSON.parse(serializeOfficeFile(office))
    expect(written.revision).toBe(99)
    expect(written.savedAt).toBe('2025-03-04T05:06:07+09:00')
    expect(written.savedBy).toBe('d_aaaaaaaaaaaa')
  })
})

describe('serializeYearFile', () => {
  it('revision・savedAt・savedBy は渡した値のまま書く', () => {
    const year = { ...createSampleYear(), revision: 1000, savedAt: '2025-03-04T05:06:07+09:00', savedBy: 'd_bbbbbbbbbbbb' }
    const written = writtenYear(year)
    expect(written.revision).toBe(1000)
    expect(written.savedAt).toBe('2025-03-04T05:06:07+09:00')
    expect(written.savedBy).toBe('d_bbbbbbbbbbbb')
  })

  describe('伝票の並び', () => {
    it('no の順でない伝票を渡すと、no の順で書き出す', () => {
      const year = createSampleYear()
      const shuffled: YearFile = { ...year, vouchers: [year.vouchers[5], year.vouchers[0], year.vouchers[7], year.vouchers[2], year.vouchers[1], year.vouchers[6], year.vouchers[3], year.vouchers[4]] }
      expect(writtenYear(shuffled).vouchers.map((voucher) => voucher.no)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    })

    it('欠番があっても no の数の順に並べる（文字列の順ではない）', () => {
      const year = createSampleYear()
      const vouchers = [
        { ...year.vouchers[0], no: 10 },
        { ...year.vouchers[1], no: 9 },
        { ...year.vouchers[3], no: 100 },
      ]
      expect(writtenYear({ ...year, vouchers }).vouchers.map((voucher) => voucher.no)).toEqual([9, 10, 100])
    })

    it('渡した値の伝票の配列を並べ替えない', () => {
      const year = createSampleYear()
      const vouchers = [...year.vouchers].reverse()
      const input: YearFile = { ...year, vouchers }
      const before = vouchers.map((voucher) => voucher.no)
      serializeYearFile(input)
      expect(input.vouchers.map((voucher) => voucher.no)).toEqual(before)
    })
  })

  describe('伝票の行の名前', () => {
    it('科目の名前を変えてから書き出すと、伝票の行の accountName も変わる', () => {
      const year = createSampleYear()
      const accounts = year.accounts.map((account) =>
        account.id === ACCOUNT.communication ? { ...account, name: '通信費（変更後）' } : account,
      )
      const written = writtenYear({ ...year, accounts })
      // vouchers[0] の借方と vouchers[3] の借方が通信費
      expect(written.vouchers[0].lines[0].debit?.accountName).toBe('通信費（変更後）')
      expect(written.vouchers[3].lines[0].debit?.accountName).toBe('通信費（変更後）')
      // ほかの科目の名前は変わらない
      expect(written.vouchers[0].lines[0].credit?.accountName).toBe('普通預金')
    })

    it('補助科目の名前を変えてから書き出すと、伝票の行の subAccountName も変わる', () => {
      const year = createSampleYear()
      const accounts = year.accounts.map((account) =>
        account.id === ACCOUNT.ordinaryDeposit
          ? { ...account, subAccounts: account.subAccounts.map((sub) => (sub.id === SUB_ACCOUNT.bankA ? { ...sub, name: 'C銀行' } : sub)) }
          : account,
      )
      const written = writtenYear({ ...year, accounts })
      expect(written.vouchers[0].lines[0].credit?.subAccountName).toBe('C銀行')
      expect(written.vouchers[1].lines[0].credit?.subAccountName).toBe('C銀行')
      // B銀行の行は変わらない
      expect(written.vouchers[5].lines[0].debit?.subAccountName).toBe('B銀行')
    })

    it('伝票の行に古い名前が入っていても、科目の一覧の名前で書き直す', () => {
      const year = createSampleYear()
      const voucher = year.vouchers[0]
      const line = voucher.lines[0]
      const staleLine = {
        ...line,
        debit: line.debit && { ...line.debit, accountName: '古い名前', subAccountName: '古い補助科目' },
      }
      const stale = { ...voucher, lines: [staleLine] } as YearFile['vouchers'][number]
      const written = writtenYear({ ...year, vouchers: [stale, ...year.vouchers.slice(1)] })
      expect(written.vouchers[0].lines[0].debit?.accountName).toBe('通信費')
      expect(written.vouchers[0].lines[0].debit?.subAccountName).toBe('電話')
    })

    it('subAccountId が null の行は、subAccountName を null で書く', () => {
      const year = createSampleYear()
      const voucher = year.vouchers[1]
      const line = voucher.lines[0]
      const withStaleSubName = {
        ...line,
        debit: line.debit && { ...line.debit, subAccountName: '残っていた名前' },
      }
      const changed = { ...voucher, lines: [withStaleSubName, ...voucher.lines.slice(1)] } as YearFile['vouchers'][number]
      const written = writtenYear({ ...year, vouchers: [year.vouchers[0], changed, ...year.vouchers.slice(2)] })
      expect(written.vouchers[1].lines[0].debit?.subAccountId).toBeNull()
      expect(written.vouchers[1].lines[0].debit?.subAccountName).toBeNull()
    })

    it('入力途中の伝票で accountId が null の欄は、accountName を null で書く', () => {
      const written = writtenYear(createSampleYear())
      expect(written.vouchers[2].lines[0].debit?.accountId).toBeNull()
      expect(written.vouchers[2].lines[0].debit?.accountName).toBeNull()
    })

    it('accountId が null の欄に名前が残っていても、accountName・subAccountName を null で書く', () => {
      // 型に合わない値（ID が null で名前が文字列）は、JSON の写しを書き換えて作る。
      const input = broken(createSampleYear(), (d) => {
        d.vouchers[2].lines[0].debit.accountName = '残っていた名前'
        d.vouchers[2].lines[0].debit.subAccountName = '残っていた補助科目'
      }) as YearFile
      const written = writtenYear(input)
      expect(written.vouchers[2].lines[0].debit).toEqual({
        accountId: null,
        accountName: null,
        subAccountId: null,
        subAccountName: null,
        amount: 2200,
      })
      // 渡した値は書き換えない
      expect(input.vouchers[2].lines[0].debit?.accountName).toBe('残っていた名前')
    })

    it('accountId が null で補助科目だけ入っている欄は、subAccountName を科目の一覧の名前で書き直す', () => {
      const input = broken(createSampleYear(), (d) => {
        d.vouchers[2].lines[0].debit.subAccountId = SUB_ACCOUNT.bankA
        d.vouchers[2].lines[0].debit.subAccountName = '古い補助科目'
      }) as YearFile
      const written = writtenYear(input)
      expect(written.vouchers[2].lines[0].debit?.accountName).toBeNull()
      expect(written.vouchers[2].lines[0].debit?.subAccountName).toBe('A銀行')
    })

    it('accountId が null の欄の補助科目が科目の一覧に無いと、unknownSubAccount で失敗する', () => {
      const input = broken(createSampleYear(), (d) => {
        d.vouchers[2].lines[0].debit.subAccountId = 's_000000000000'
        d.vouchers[2].lines[0].debit.subAccountName = '無い補助科目'
      }) as YearFile
      expect(kindsAndPaths(expectIssues(serializeYearFile(input)))).toEqual([
        at('unknownSubAccount', 'vouchers[2].lines[0].debit.subAccountId'),
      ])
    })

    it('渡した値の伝票の行の名前を書き換えない', () => {
      const year = createSampleYear()
      const accounts = year.accounts.map((account) =>
        account.id === ACCOUNT.communication ? { ...account, name: '通信費（変更後）' } : account,
      )
      const input: YearFile = { ...year, accounts }
      serializeYearFile(input)
      expect(input.vouchers[0].lines[0].debit?.accountName).toBe('通信費')
    })
  })

  describe('ID に当たる科目が無いとき', () => {
    it('科目の一覧に無い accountId は unknownAccount の失敗にし、文字列を返さない', () => {
      const year = createSampleYear()
      const accounts = year.accounts.filter((account) => account.id !== ACCOUNT.sales)
      const issues = expectIssues(serializeYearFile({ ...year, accounts }))
      expect(kindsAndPaths(issues)).toEqual([at('unknownAccount', 'vouchers[5].lines[0].credit.accountId')])
    })

    it('その科目の補助科目に無い subAccountId は unknownSubAccount の失敗にする', () => {
      const year = createSampleYear()
      // B銀行を消す。vouchers[5] の借方が B銀行を指している。
      const accounts = year.accounts.map((account) =>
        account.id === ACCOUNT.ordinaryDeposit
          ? { ...account, subAccounts: account.subAccounts.filter((sub) => sub.id !== SUB_ACCOUNT.bankB) }
          : account,
      )
      const issues = expectIssues(serializeYearFile({ ...year, accounts }))
      expect(kindsAndPaths(issues)).toEqual([at('unknownSubAccount', 'vouchers[5].lines[0].debit.subAccountId')])
    })

    it('別の科目の補助科目の ID は、その科目の補助科目に無いので unknownSubAccount にする', () => {
      const year = createSampleYear()
      const voucher = year.vouchers[1]
      const line = voucher.lines[0]
      // 地代家賃に、普通預金の補助科目（A銀行）を付ける
      const wrongSub = { ...line, debit: line.debit && { ...line.debit, subAccountId: SUB_ACCOUNT.bankA } }
      const changed = { ...voucher, lines: [wrongSub, ...voucher.lines.slice(1)] } as YearFile['vouchers'][number]
      const issues = expectIssues(serializeYearFile({ ...year, vouchers: [year.vouchers[0], changed, ...year.vouchers.slice(2)] }))
      expect(kindsAndPaths(issues)).toEqual([at('unknownSubAccount', 'vouchers[1].lines[0].debit.subAccountId')])
    })

    it('当たらない ID が複数あれば、全部を返す', () => {
      const year = createSampleYear()
      const accounts = year.accounts.filter((account) => account.id !== ACCOUNT.sales && account.id !== ACCOUNT.depreciation)
      const issues = expectIssues(serializeYearFile({ ...year, accounts }))
      expect(kindsAndPaths(issues)).toEqual(
        expect.arrayContaining([
          at('unknownAccount', 'vouchers[5].lines[0].credit.accountId'),
          at('unknownAccount', 'vouchers[7].lines[0].debit.accountId'),
        ]),
      )
      expect(issues).toHaveLength(2)
    })
  })
})
