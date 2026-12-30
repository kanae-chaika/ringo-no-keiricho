import { describe, expect, it } from 'vitest'
import { importTargetBlockers, planImportOpenings } from '@core/ledger'
import type { HistoryEntry, ImportedOpening, Voucher, VoucherEntry, YearFile } from '@core/model'
import { IMPORT_AT, accountByName, accountIdOf, createImportYear, importedEntry, importedJournal, importedLine, importedVoucher, resolveByName, simpleVoucher, subAccountIdOf } from './fixtures/importBook'

// 取り込みを止める条件と、開始残高の扱い（Issue 旧#59 の人の回答 Q7）。
//   伝票が1件でもある年度には取り込まない。消した伝票は数えず、按分・カード・資産から自動で作った伝票と、入力途中の伝票は数える
//   年度の外の日付が1件でもあれば止める。.tien の会計期間が、年度の1月1日〜12月31日でないときも止める
//   開始残高: 全部0円なら取り込む値を入れる。0円でないときは、同じときだけ取り込める。違えば、差を返す

const TIEN_PERIOD = { start: '2025-01-01', end: '2025-12-31' }

function entry(year: YearFile, name: string, amount: number): VoucherEntry {
  return { accountId: accountIdOf(year, name), accountName: name, subAccountId: null, subAccountName: null, amount }
}

function voucherBase(year: YearFile) {
  return {
    id: 'v_exist0000001',
    no: 1,
    enteredAt: IMPORT_AT,
    date: '2025-03-01',
    closing: false,
    draft: false as const,
    lines: [{ debit: entry(year, '消耗品費', 1000), credit: entry(year, '現金', 1000), text: '' }],
    createdAt: IMPORT_AT,
    updatedAt: IMPORT_AT,
    businessPercent: null,
  }
}

function withVoucher(year: YearFile, voucher: Voucher): YearFile {
  return { ...year, vouchers: [voucher], lastVoucherNo: 1 }
}

// 2025年の中の日付と、決算整理だけの仕訳
function journalInsideYear() {
  return importedJournal([simpleVoucher(1, '2025-01-01', '消耗品費', '現金', 1280), simpleVoucher(2, '2025-12-31', '消耗品費', '現金', 500), simpleVoucher(3, null, '減価償却費', '工具器具備品', 60000)])
}

describe('取り込みを止める条件', () => {
  it('伝票が無く、日付が年度の中だけなら、止める理由は無い', () => {
    expect(importTargetBlockers(createImportYear(), journalInsideYear(), TIEN_PERIOD)).toEqual([])
    expect(importTargetBlockers(createImportYear(), journalInsideYear(), null)).toEqual([])
  })

  it('消した伝票が履歴に残るだけの年度には、取り込める', () => {
    const year = createImportYear()
    const deleted: HistoryEntry = {
      seq: 1,
      at: IMPORT_AT,
      by: 'd_1a2b3c4d5e6f',
      cause: 'input',
      batch: null,
      target: 'voucher',
      action: 'delete',
      id: 'v_exist0000001',
      no: 1,
      before: { date: '2025-03-01', closing: false, draft: false, enteredAt: IMPORT_AT, businessPercent: null, lines: voucherBase(year).lines },
      after: null,
    }

    expect(importTargetBlockers({ ...year, history: [deleted], lastVoucherNo: 1 }, journalInsideYear(), TIEN_PERIOD)).toEqual([])
  })

  it('自動で作った伝票がある年度と、年度の外の日付は、どちらも止める理由として返す', () => {
    const year = createImportYear()
    const depreciation: Voucher = { ...voucherBase(year), kind: 'depreciation', origin: { assetId: 'e_asset0000001' }, date: '2025-12-31', closing: true }
    const journal = importedJournal([simpleVoucher(1, '2025-01-08', '消耗品費', '現金', 1280), simpleVoucher(4, '2024-12-31', '消耗品費', '現金', 500)])

    const blockers = importTargetBlockers(withVoucher(year, depreciation), journal, TIEN_PERIOD)

    expect(blockers).toHaveLength(2)
    expect(blockers).toEqual(expect.arrayContaining([{ kind: 'hasVouchers' }, { kind: 'datesOutsideYear', lines: [4] }]))
  })

  it.each<[string, (year: YearFile) => Voucher]>([
    ['出納帳の伝票', (year) => ({ ...voucherBase(year), kind: 'cashbook', origin: null })],
    ['按分から作った伝票', (year) => ({ ...voucherBase(year), kind: 'allocation', origin: { allocationId: 'p_alloc0000001' } })],
    ['カードの利用から作った伝票', (year) => ({ ...voucherBase(year), kind: 'cardUse', origin: { cardUseId: 'u_use000000001' } })],
    ['カードの引き落としの伝票', (year) => ({ ...voucherBase(year), kind: 'cardPayment', origin: { cardId: 'c_card00000001', payDate: '2025-03-27' } })],
    ['前に取り込んだ伝票', (year) => ({ ...voucherBase(year), kind: 'import', origin: { source: 'ringo', line: 1 } })],
    [
      '入力途中の伝票',
      (year) => ({
        ...voucherBase(year),
        kind: 'cashbook',
        origin: null,
        draft: true,
        no: null,
        enteredAt: null,
        date: null,
        lines: [{ debit: { accountId: null, accountName: null, subAccountId: null, subAccountName: null, amount: null }, credit: null, text: '' }],
      }),
    ],
  ])('%sが1件でもある年度では止める', (_label, build) => {
    const year = createImportYear()

    expect(importTargetBlockers(withVoucher(year, build(year)), journalInsideYear(), TIEN_PERIOD)).toEqual([{ kind: 'hasVouchers' }])
  })

  it('確定済みの年度では止める', () => {
    const closed: YearFile = { ...createImportYear(), status: 'closed', closedAt: IMPORT_AT }

    expect(importTargetBlockers(closed, journalInsideYear(), TIEN_PERIOD)).toEqual([{ kind: 'closedYear' }])
  })

  it('年度の外の日付の伝票は、前の年も次の年も、全部の行を返す（年度の中へ寄せない）', () => {
    const journal = importedJournal([simpleVoucher(1, '2024-12-31', '消耗品費', '現金', 100), simpleVoucher(2, '2025-06-01', '消耗品費', '現金', 200), simpleVoucher(3, '2026-01-01', '消耗品費', '現金', 300)])

    expect(importTargetBlockers(createImportYear(), journal, null)).toEqual([{ kind: 'datesOutsideYear', lines: [1, 3] }])
  })

  it.each([
    ['4月から始まる', { start: '2025-04-01', end: '2026-03-31' }],
    ['前の年', { start: '2024-01-01', end: '2024-12-31' }],
    ['年の途中で終わる', { start: '2025-01-01', end: '2025-06-30' }],
  ])('.tien の会計期間が、年度の1月1日〜12月31日でない（%s）ときは止める', (_label, period) => {
    const closingOnly = importedJournal([simpleVoucher(1, null, '減価償却費', '工具器具備品', 60000)])

    expect(importTargetBlockers(createImportYear(), closingOnly, period)).toEqual([{ kind: 'periodMismatch' }])
  })
})

describe('開始残高の扱い', () => {
  // 現金 50,000、普通預金 400,000（A銀行 300,000）= 元入金 450,000
  const OPENINGS: ImportedOpening[] = [
    { accountName: '現金', subAccountName: null, side: 'debit', amount: 50000 },
    { accountName: '普通預金', subAccountName: null, side: 'debit', amount: 400000 },
    { accountName: '普通預金', subAccountName: 'A銀行', side: 'debit', amount: 300000 },
    { accountName: '元入金', subAccountName: null, side: 'credit', amount: 450000 },
  ]

  function plan(year: YearFile, openings: ImportedOpening[] | null, aliases: Record<string, string> = {}) {
    const journal = importedJournal([], openings)
    return planImportOpenings(year, openings, resolveByName(year, journal, aliases))
  }

  // 年度の開始残高を、OPENINGS と同じ金額にする
  function withSameOpenings(year: YearFile): YearFile {
    const amounts: Record<string, number> = { 現金: 50000, 普通預金: 400000, 元入金: 450000 }
    return {
      ...year,
      accounts: year.accounts.map((account) => ({
        ...account,
        opening: amounts[account.name] ?? 0,
        subAccounts: account.subAccounts.map((sub) => ({ ...sub, opening: account.name === '普通預金' && sub.name === 'A銀行' ? 300000 : 0 })),
      })),
    }
  }

  function withOpening(year: YearFile, accountName: string, opening: number): YearFile {
    return { ...year, accounts: year.accounts.map((account) => (account.name === accountName ? { ...account, opening } : account)) }
  }

  it('年度の開始残高が全部0円なら、取り込む値を、当て先の勘定科目・補助科目ごとに返す', () => {
    const year = createImportYear()

    const result = plan(year, OPENINGS)

    if (result.type !== 'set') throw new Error(`set でない: ${result.type}`)
    const nonZero = result.openings.filter((opening) => opening.opening !== 0)
    expect(nonZero).toHaveLength(4)
    expect(nonZero).toEqual(
      expect.arrayContaining([
        { accountId: accountIdOf(year, '現金'), subAccountId: null, opening: 50000 },
        { accountId: accountIdOf(year, '普通預金'), subAccountId: null, opening: 400000 },
        { accountId: accountIdOf(year, '普通預金'), subAccountId: subAccountIdOf(year, '普通預金', 'A銀行'), opening: 300000 },
        { accountId: accountIdOf(year, '元入金'), subAccountId: null, opening: 450000 },
      ]),
    )
  })

  it('同じ当て先になる名前の金額は足し、貸借が当て先と違う金額は符号を変える', () => {
    const year = createImportYear()
    const openings: ImportedOpening[] = [
      { accountName: '現金', subAccountName: null, side: 'debit', amount: 50000 },
      { accountName: '手元の現金', subAccountName: null, side: 'debit', amount: 7000 },
      // 取り込み元では借方の勘定科目。当て先の貸倒引当金は貸方の勘定科目
      { accountName: '引当の戻し', subAccountName: null, side: 'debit', amount: 3000 },
      { accountName: '元入金', subAccountName: null, side: 'credit', amount: 54000 },
    ]

    const result = plan(year, openings, { 手元の現金: '現金', 引当の戻し: '貸倒引当金' })

    if (result.type !== 'set') throw new Error(`set でない: ${result.type}`)
    expect(accountByName(year, '貸倒引当金').side).toBe('credit')
    expect(result.openings).toEqual(
      expect.arrayContaining([
        { accountId: accountIdOf(year, '現金'), subAccountId: null, opening: 57000 },
        { accountId: accountIdOf(year, '貸倒引当金'), subAccountId: null, opening: -3000 },
      ]),
    )
  })

  it('年度の開始残高が0円でなく、取り込む値と全部同じなら、取り込める', () => {
    expect(plan(withSameOpenings(createImportYear()), OPENINGS)).toEqual({ type: 'same' })
  })

  it('年度の開始残高が、取り込む値と1円でも違えば、その勘定科目と差を返す（上書きしない）', () => {
    const year = withOpening(withSameOpenings(createImportYear()), '現金', 50001)

    expect(plan(year, OPENINGS)).toEqual({ type: 'mismatch', diffs: [{ accountId: accountIdOf(year, '現金'), subAccountId: null, current: 50001, imported: 50000 }] })
  })

  it('補助科目の開始残高だけが違うときも、その補助科目と差を返す', () => {
    const same = withSameOpenings(createImportYear())
    const year: YearFile = {
      ...same,
      accounts: same.accounts.map((account) => (account.name === '普通預金' ? { ...account, subAccounts: account.subAccounts.map((sub) => (sub.name === 'A銀行' ? { ...sub, opening: 299999 } : sub)) } : account)),
    }

    expect(plan(year, OPENINGS)).toEqual({
      type: 'mismatch',
      diffs: [{ accountId: accountIdOf(year, '普通預金'), subAccountId: subAccountIdOf(year, '普通預金', 'A銀行'), current: 299999, imported: 300000 }],
    })
  })

  it('取り込む値に無い勘定科目に、年度の開始残高があるときも、差として返す', () => {
    const year = withOpening(withSameOpenings(createImportYear()), '売掛金', 1000)

    expect(plan(year, OPENINGS)).toEqual({ type: 'mismatch', diffs: [{ accountId: accountIdOf(year, '売掛金'), subAccountId: null, current: 1000, imported: 0 }] })
  })

  it('損益の勘定科目に、0円でない開始残高を入れることになるときは、止める', () => {
    const year = createImportYear()
    const openings: ImportedOpening[] = [...OPENINGS, { accountName: '消耗品費', subAccountName: null, side: 'debit', amount: 100 }]

    expect(plan(year, openings)).toMatchObject({ type: 'mismatch', diffs: [{ accountId: accountIdOf(year, '消耗品費'), subAccountId: null, current: 0, imported: 100 }] })
  })

  it('当て先の決まっていない勘定科目・補助科目があれば、入れる値も差も返さず、その名前を返す', () => {
    const openings: ImportedOpening[] = [
      ...OPENINGS,
      { accountName: '雑費X', subAccountName: null, side: 'debit', amount: 100 },
      { accountName: '普通預金', subAccountName: 'C銀行', side: 'debit', amount: 100000 },
    ]

    expect(plan(createImportYear(), openings)).toEqual({
      type: 'unresolved',
      names: [
        { kind: 'unresolvedAccount', name: '雑費X' },
        { kind: 'unresolvedSubAccount', accountName: '普通預金', name: 'C銀行' },
      ],
    })
  })

  it('開始残高の入っていない取り込み元（書き出しテキスト）では、開始残高に触れない', () => {
    expect(plan(withSameOpenings(createImportYear()), null)).toEqual({ type: 'none' })
  })

  it('渡された年度と、取り込む値を書き換えない', () => {
    const year = createImportYear()
    const before = structuredClone(year)
    const openings = structuredClone(OPENINGS)

    plan(year, openings)

    expect(year).toEqual(before)
    expect(openings).toEqual(OPENINGS)
  })
})

describe('年度の外の日付の調べ方', () => {
  it('行が2つ以上の伝票は、伝票の1行目の行を返す', () => {
    const multi = importedVoucher('2024-12-31', [importedLine(5, importedEntry('地代家賃', 70000), null), importedLine(6, null, importedEntry('現金', 70000))])

    expect(importTargetBlockers(createImportYear(), importedJournal([multi]), null)).toEqual([{ kind: 'datesOutsideYear', lines: [5] }])
  })
})
