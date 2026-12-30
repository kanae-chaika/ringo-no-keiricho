import { describe, expect, it } from 'vitest'
import { parseOfficeFile, parseYearFile, serializeOfficeFile, serializeYearFile } from '@core/io'
import { buildJournal, buildTrialBalance, calculateBalances } from '@core/ledger'
import { TOTALS } from '@core/model'
import type { OfficeFile, YearFile } from '@core/model'
import { expectIssues, expectOk } from './fixtures/issues'
import {
  V1_ACCOUNT,
  V1_ADDED_ACCOUNT,
  V1_MAX_VOUCHER_NO,
  V1_VOUCHER,
  createVersion1Office,
  createVersion1Year,
  toFileText,
} from './fixtures/version1Book'

// 保存形式.md 2章「版1のファイルを版2に直すとき」。版1のファイルは、読み込むときに版2へ直す。

function migratedYear(edit: (year: Record<string, unknown>) => void = () => {}): YearFile {
  const year = createVersion1Year()
  edit(year)
  return expectOk(parseYearFile(toFileText(year)))
}

function migratedOffice(edit: (office: Record<string, unknown>) => void = () => {}): OfficeFile {
  const office = createVersion1Office()
  edit(office)
  return expectOk(parseOfficeFile(toFileText(office)))
}

function voucherOf(year: YearFile, id: string): YearFile['vouchers'][number] {
  const found = year.vouchers.find((voucher) => voucher.id === id)
  if (found === undefined) throw new Error(`伝票 ${id} がない`)
  return found
}

type WithFormLine = { id: string; name: string; total: string; formLine: string | null }

function formLineByName(accounts: readonly WithFormLine[], name: string): string | null {
  const found = accounts.filter((account) => account.name === name)
  if (found.length !== 1) throw new Error(`「${name}」という名前の勘定科目が${found.length}個ある（1個のはず）`)
  return found[0].formLine
}

function formLineById(accounts: readonly WithFormLine[], id: string): string | null {
  const found = accounts.find((account) => account.id === id)
  if (found === undefined) throw new Error(`勘定科目 ${id} がない`)
  return found.formLine
}

const INCOME_STATEMENT_TOTALS: ReadonlySet<string> = new Set(TOTALS.filter((total) => total.statement === 'incomeStatement').map((total) => total.key))

describe('その年の帳簿のファイルを版1から版2に直す', () => {
  it('version が2になり、履歴は空の配列になる', () => {
    const year = migratedYear()

    expect(year.version).toBe(2)
    expect(year.history).toEqual([])
  })

  it('lastVoucherNo は、入力途中の伝票の番号も含めた、いちばん大きい伝票番号になる', () => {
    // 確定した伝票の番号は 1 と 2。入力途中の伝票の番号は 4 と 7。
    expect(migratedYear().lastVoucherNo).toBe(V1_MAX_VOUCHER_NO)
  })

  it('伝票がなければ、lastVoucherNo は0', () => {
    const year = migratedYear((file) => {
      file.vouchers = []
    })

    expect(year.lastVoucherNo).toBe(0)
  })

  it('確定した伝票の記帳日は、作った日時（最後に変えた日時ではない）になり、番号は変わらない', () => {
    const year = migratedYear()

    expect(voucherOf(year, V1_VOUCHER.sale)).toMatchObject({ no: 1, enteredAt: '2026-01-11T09:00:00+09:00', updatedAt: '2026-01-12T08:00:00+09:00' })
    expect(voucherOf(year, V1_VOUCHER.envelope)).toMatchObject({ no: 2, enteredAt: '2026-02-05T18:30:00+09:00' })
  })

  it('入力途中の伝票は、番号と記帳日が null になる', () => {
    const year = migratedYear()

    expect(voucherOf(year, V1_VOUCHER.draftWithDate)).toMatchObject({ draft: true, no: null, enteredAt: null })
    expect(voucherOf(year, V1_VOUCHER.draftWithoutDate)).toMatchObject({ draft: true, no: null, enteredAt: null })
  })

  // 版1の伝票番号は、入力途中の伝票も整数で1から、ほかの伝票と重ならない（4.3）。壊れたファイルは版2に直さずに失敗にする。
  describe('入力途中の伝票の番号が壊れている版1のファイル', () => {
    // vouchers[2] は入力途中の伝票（no 4）。その no だけを変える
    function issuePathsWithDraftNo(edit: (draft: Record<string, unknown>) => void): string[] {
      const year = createVersion1Year() as { vouchers: Record<string, unknown>[] }
      expect(year.vouchers[2]).toMatchObject({ id: V1_VOUCHER.draftWithDate, draft: true, no: 4 })
      edit(year.vouchers[2])
      return expectIssues(parseYearFile(toFileText(year))).map((issue) => issue.path)
    }

    it('[SCN-RA-011-N1] 確定した伝票と同じ番号なら、読み込めない', () => {
      expect(
        issuePathsWithDraftNo((draft) => {
          draft.no = 2
        }),
      ).toContain('vouchers[2].no')
    })

    it.each([
      ['0（1より小さい）', 0],
      ['1.5（整数でない）', 1.5],
      ['"4"（数でない）', '4'],
    ])('[SCN-RA-011-N2] 番号が %s なら、読み込めない', (_label, no) => {
      expect(
        issuePathsWithDraftNo((draft) => {
          draft.no = no
        }),
      ).toContain('vouchers[2].no')
    })

    it('[SCN-RA-011-N2] 番号のキーが無ければ、読み込めない', () => {
      expect(
        issuePathsWithDraftNo((draft) => {
          delete draft.no
        }),
      ).toContain('vouchers[2].no')
    })

    // 版2では入力途中の伝票の番号は null でよいが、版1の番号は整数だけ
    it('[SCN-RA-011-N3] 番号が null なら、読み込めない', () => {
      expect(
        issuePathsWithDraftNo((draft) => {
          draft.no = null
        }),
      ).toContain('vouchers[2].no')
    })

    it('[SCN-RA-011-N4] ほかの入力途中の伝票と同じ番号なら、読み込めない', () => {
      const year = createVersion1Year() as { vouchers: Record<string, unknown>[] }
      expect(year.vouchers[3]).toMatchObject({ id: V1_VOUCHER.draftWithoutDate, draft: true, no: 7 })

      expect(
        issuePathsWithDraftNo((draft) => {
          draft.no = 7
        }),
      ).toContain('vouchers[2].no')
    })
  })

  it('伝票・カードの利用の個別の按分の割合と、資産の種類は null になる', () => {
    const year = migratedYear()

    expect(year.vouchers.map((voucher) => voucher.businessPercent)).toEqual([null, null, null, null])
    expect(year.cardUses.map((cardUse) => cardUse.businessPercent)).toEqual([null])
    expect(year.assets.map((asset) => asset.assetType)).toEqual([null])
  })

  it('伝票の日付・行・作った日時と、勘定科目の開始残高は変わらない', () => {
    const before = createVersion1Year() as { vouchers: { id: string; date: string | null; lines: unknown; createdAt: string }[]; accounts: { id: string; opening: number }[] }
    const year = migratedYear()

    expect(year.vouchers.map(({ id, date, lines, createdAt }) => ({ id, date, lines, createdAt }))).toEqual(
      before.vouchers.map(({ id, date, lines, createdAt }) => ({ id, date, lines, createdAt })),
    )
    expect(year.accounts.map(({ id, opening }) => ({ id, opening }))).toEqual(before.accounts.map(({ id, opening }) => ({ id, opening })))
  })

  it('直したあとも、試算表と仕訳日記帳の計算の結果が、直す前と同じになる', () => {
    // 直す前の値は、版1の形に、計算が使う版2の項目（保存形式.md 2章の、直すときの値）だけを足して渡す。
    const version1 = createVersion1Year() as { vouchers: { createdAt: string }[] }
    const before = {
      ...version1,
      history: [],
      vouchers: version1.vouchers.map((voucher) => ({ ...voucher, enteredAt: voucher.createdAt })),
    } as unknown as YearFile
    const after = migratedYear()

    expect(buildTrialBalance(after, { period: { type: 'all' }, isInactiveHidden: false })).toEqual(
      buildTrialBalance(before, { period: { type: 'all' }, isInactiveHidden: false }),
    )
    expect(buildJournal(after, { period: { type: 'all' }, accountId: null, order: 'date' })).toEqual(
      buildJournal(before, { period: { type: 'all' }, accountId: null, order: 'date' }),
    )
  })

  it('直したあとの現金の残高は、版1の内容から数えた 78,800（50,000 + 30,000 − 1,200）', () => {
    const balances = calculateBalances(migratedYear(), { type: 'all' })

    expect(balances.find((balance) => balance.accountId === V1_ACCOUNT.cash)?.balance.ending).toBe(78800)
  })

  it('直した値は、書き出して読み込むと同じ値に戻る', () => {
    const year = migratedYear()

    expect(expectOk(parseYearFile(expectOk(serializeYearFile(year))))).toEqual(year)
  })

  it('アプリが知らないキー（いちばん上・伝票・勘定科目の中）は、直して書き出しても残る', () => {
    const year = migratedYear((file) => {
      file.futureTop = { note: 'いちばん上の知らないキー' }
      ;(file.vouchers as Record<string, unknown>[])[0].futureVoucher = '伝票の知らないキー'
      ;(file.accounts as Record<string, unknown>[])[0].futureAccount = 7
    })

    const written = JSON.parse(expectOk(serializeYearFile(year))) as Record<string, any>

    expect(written.futureTop).toEqual({ note: 'いちばん上の知らないキー' })
    expect(written.vouchers.find((voucher: { id: string }) => voucher.id === V1_VOUCHER.sale).futureVoucher).toBe('伝票の知らないキー')
    expect(written.accounts[0].futureAccount).toBe(7)
  })
})

describe('確定申告の欄を版1から版2に直す', () => {
  it.each([
    ['現金', null],
    ['売上高', 'sales'],
    ['消耗品費', 'supplies'],
    ['賃借料', 'blank'],
    ['固定資産売却益', 'none'],
    ['専従者給与', 'familyWages'],
  ])('初めから入っている勘定科目「%s」は、初期データの8章の表の欄（%s）になる', (name, formLine) => {
    expect(formLineByName(migratedOffice().accounts, name)).toBe(formLine)
    expect(formLineByName(migratedYear().accounts, name)).toBe(formLine)
  })

  // 新しく作る帳簿の雑収入は「その他の収入」だが、前からある帳簿の雑収入は自動では変えない（Issue 旧#64「収入の3つの欄」）
  it('雑収入（k_099）は、新しい帳簿の初めの値にかかわらず「売上（収入）金額」（sales）になる', () => {
    expect(formLineByName(migratedOffice().accounts, '雑収入')).toBe('sales')
    expect(formLineByName(migratedYear().accounts, '雑収入')).toBe('sales')
  })

  it('営業外収益に追加した勘定科目は、新しく追加するときの初めの値にかかわらず「売上（収入）金額」（sales）になる', () => {
    const moveToNonOpIncome = (file: Record<string, unknown>): void => {
      const account = (file.accounts as Record<string, unknown>[]).find(({ id }) => id === V1_ADDED_ACCOUNT.subsidy)
      if (account === undefined) throw new Error('追加した勘定科目が無い')
      Object.assign(account, { category: 'nonOpIncome', total: 'income' })
    }

    expect(formLineById(migratedOffice(moveToNonOpIncome).accounts, V1_ADDED_ACCOUNT.subsidy)).toBe('sales')
    expect(formLineById(migratedYear(moveToNonOpIncome).accounts, V1_ADDED_ACCOUNT.subsidy)).toBe('sales')
  })

  it.each([
    ['販売費及び一般管理費', V1_ADDED_ACCOUNT.training, 'blank'],
    ['特別利益', V1_ADDED_ACCOUNT.subsidy, 'none'],
    ['現預金（貸借対照表）', V1_ADDED_ACCOUNT.eMoney, null],
  ])('追加した勘定科目（%s）は、区分ごとの初めの値になる', (_label, id, formLine) => {
    expect(formLineById(migratedOffice().accounts, id)).toBe(formLine)
    expect(formLineById(migratedYear().accounts, id)).toBe(formLine)
  })

  it('貸借対照表の勘定科目はどれも null で、損益の勘定科目はどれも欄を持つ', () => {
    for (const accounts of [migratedOffice().accounts, migratedYear().accounts]) {
      const balanceSheet = accounts.filter((account) => !INCOME_STATEMENT_TOTALS.has(account.total))
      const incomeStatement = accounts.filter((account) => INCOME_STATEMENT_TOTALS.has(account.total))
      expect(balanceSheet.filter((account) => account.formLine !== null).map((account) => account.name)).toEqual([])
      expect(incomeStatement.filter((account) => typeof account.formLine !== 'string').map((account) => account.name)).toEqual([])
    }
  })
})

describe('事業所のファイルを版1から版2に直す', () => {
  it('version が2になり、事務手続の書類は空の配列になる', () => {
    const office = migratedOffice()

    expect(office.version).toBe(2)
    expect(office.procedures).toEqual([])
  })

  it('すでにある帳簿には「外注費」を足さず、勘定科目の数と並びは変わらない', () => {
    const before = createVersion1Office() as { accounts: { id: string }[] }
    const office = migratedOffice()

    expect(office.accounts.map((account) => account.id)).toEqual(before.accounts.map((account) => account.id))
    expect(office.accounts.filter((account) => account.name === '外注費')).toEqual([])
  })

  it('直した値は、書き出して読み込むと同じ値に戻る', () => {
    const office = migratedOffice()

    expect(expectOk(parseOfficeFile(serializeOfficeFile(office)))).toEqual(office)
  })
})
