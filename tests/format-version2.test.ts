import { describe, expect, it } from 'vitest'
import { carryOverYear } from '@core/closing'
import { createOfficeFile, createYearFile, parseYearFile, serializeYearFile, validateOfficeFile, validateYearFile } from '@core/io'
import { sortVouchers } from '@core/ledger'
import { TOTALS } from '@core/model'
import type { HistoryEntry, OfficeFile, Voucher, VoucherEntry, YearFile } from '@core/model'
import { accountByName, createInputYear, editAccount, entry } from './fixtures/inputBook'
import { at, expectOk, kindsAndPaths } from './fixtures/issues'
import type { IssueAt } from './fixtures/issues'
import { broken } from './fixtures/sampleBook'
import { noCards } from './fixtures/cardCarry'

// 保存形式.md の〔版2〕のキー（2章「版2で足すもの」の表）と、4.3 の並び順、4.7 の履歴の名前。
// 使う画面がまだ無いキーも、新しい帳簿・検査・書き出しのすべてに入っていることを確かめる。

const NOW = '2026-01-05T10:00:00+09:00'
const DEVICE_ID = 'd_aaaaaaaaaaaa'
const ENTERED_AT = '2026-01-21T10:02:11+09:00'

const SALE = 'v_aaaaaaaaaaa1'
const ENVELOPE = 'v_aaaaaaaaaaa2'

type VoucherBase = { id: string; no: number | null; date: string | null; createdAt?: string }

// 帳簿に入っている、確定した伝票（出納帳、行が1つ）
function confirmed(base: VoucherBase & { no: number; date: string }, debit: VoucherEntry, credit: VoucherEntry, text: string): Voucher {
  return {
    id: base.id,
    no: base.no,
    date: base.date,
    closing: false,
    kind: 'cashbook',
    draft: false,
    origin: null,
    lines: [{ debit, credit, text }],
    createdAt: base.createdAt ?? ENTERED_AT,
    updatedAt: base.createdAt ?? ENTERED_AT,
    enteredAt: ENTERED_AT,
    businessPercent: null,
  }
}

// 入力途中の伝票（相手科目なし）。enteredAt が null でないのは、帳簿に入っていた伝票が入力途中に戻ったもの。
function draft(year: YearFile, base: VoucherBase, enteredAt: string | null = null): Voucher {
  return {
    id: base.id,
    no: base.no,
    date: base.date,
    closing: false,
    kind: 'cashbook',
    draft: true,
    origin: null,
    lines: [
      {
        debit: { ...entry(year, '現金', 0), amount: null },
        credit: { accountId: null, accountName: null, subAccountId: null, subAccountName: null, amount: null },
        text: '架空の途中',
      },
    ],
    createdAt: base.createdAt ?? ENTERED_AT,
    updatedAt: base.createdAt ?? ENTERED_AT,
    enteredAt,
    businessPercent: null,
  }
}

// no 1 の伝票の訂正（金額を 4,000 から 5,000 に）。行の名前は、その時点の名前（今は「現金」という名前の勘定科目の、前の名前）。
function editEntry(year: YearFile): HistoryEntry {
  const lineOf = (amount: number) => ({
    debit: { ...entry(year, '現金', amount), accountName: '前の名前の現金' },
    credit: entry(year, '売上高', amount),
    text: '架空の売上',
  })
  return {
    seq: 1,
    at: '2026-02-01T09:00:00+09:00',
    by: DEVICE_ID,
    target: 'voucher',
    action: 'edit',
    cause: 'input',
    batch: null,
    id: SALE,
    no: 1,
    before: { date: '2026-01-20', closing: false, draft: false, enteredAt: ENTERED_AT, businessPercent: null, lines: [lineOf(4000)] },
    after: { date: '2026-01-20', closing: false, draft: false, enteredAt: ENTERED_AT, businessPercent: null, lines: [lineOf(5000)] },
  }
}

// 〔版2〕のキーを持つ要素（伝票・カードの利用・資産・履歴）が、どれも1つ以上あるその年の帳簿のファイル。
// vouchers の並び: [0] no 1 の収入 / [1] no 2 の支出
function version2Year(): YearFile {
  const year = createInputYear()
  return {
    ...year,
    lastVoucherNo: 2,
    vouchers: [
      confirmed({ id: SALE, no: 1, date: '2026-01-20' }, entry(year, '現金', 5000), entry(year, '売上高', 5000), '架空の売上'),
      confirmed({ id: ENVELOPE, no: 2, date: '2026-02-05' }, entry(year, '消耗品費', 1200), entry(year, '現金', 1200), '架空の封筒'),
    ],
    cardUses: [
      {
        id: 'u_aaaaaaaaaaa1',
        cardId: 'c_aaaaaaaaaaa1',
        date: '2026-03-05',
        accountId: accountByName(year, '通信費').id,
        subAccountId: null,
        text: '架空のサーバー代',
        amount: 1320,
        payDate: null,
        payDateEdited: false,
        draft: false,
        businessPercent: null,
      },
    ],
    assets: [
      {
        id: 'e_aaaaaaaaaaa1',
        name: '架空のノートパソコン',
        accountId: accountByName(year, '工具器具備品').id,
        acquiredOn: '2025-04-10',
        cost: 240000,
        method: 'straightLine',
        assetType: null,
        usefulLife: 4,
        rate: 0.25,
        businessPercent: 85,
        openingBookValue: 195000,
        depreciation: 60000,
        closingBookValue: 135000,
        disposedOn: null,
      },
    ],
    history: [editEntry(year)],
  }
}

function newOffice(): OfficeFile {
  return createOfficeFile({ year: 2026, name: '架空の事業所', deviceId: DEVICE_ID, now: NOW, random: () => 0.5 })
}

function yearIssues(edit: (draft: any) => void): IssueAt[] {
  return kindsAndPaths(validateYearFile(broken(version2Year(), edit)))
}

function officeIssues(edit: (draft: any) => void): IssueAt[] {
  return kindsAndPaths(validateOfficeFile(broken(newOffice(), edit)))
}

function accountIndexByName(name: string): number {
  const index = version2Year().accounts.findIndex((account) => account.name === name)
  if (index === -1) throw new Error(`「${name}」という名前の勘定科目がない`)
  return index
}

const INCOME_STATEMENT_TOTALS: ReadonlySet<string> = new Set(TOTALS.filter((total) => total.statement === 'incomeStatement').map((total) => total.key))

describe('新しい帳簿の〔版2〕のキー', () => {
  it('事業所のファイルは、事務手続の書類が空の配列で、検査を通る', () => {
    const office = newOffice()

    expect(office.procedures).toEqual([])
    expect(validateOfficeFile(office)).toEqual([])
  })

  it('勘定科目は確定申告の欄を持つ。貸借対照表の勘定科目は null で、損益の勘定科目は欄のキー', () => {
    const office = newOffice()

    expect(office.accounts.filter((account) => !INCOME_STATEMENT_TOTALS.has(account.total) && account.formLine !== null).map((account) => account.name)).toEqual([])
    expect(office.accounts.filter((account) => INCOME_STATEMENT_TOTALS.has(account.total) && typeof account.formLine !== 'string').map((account) => account.name)).toEqual([])
    expect(accountByName(createInputYear(), '売上高').formLine).toBe('sales')
    expect(accountByName(createInputYear(), '現金').formLine).toBeNull()
  })

  it('その年の帳簿のファイルは、lastVoucherNo が0、履歴が空の配列で、勘定科目の確定申告の欄は事業所のファイルと同じ', () => {
    const office = newOffice()
    const year = createYearFile({ office, year: 2026, filing: 'blue', deviceId: DEVICE_ID, now: NOW })

    expect(year.lastVoucherNo).toBe(0)
    expect(year.history).toEqual([])
    expect(year.accounts.map((account) => account.formLine)).toEqual(office.accounts.map((account) => account.formLine))
    expect(validateYearFile(year)).toEqual([])
  })

  it('翌年の帳簿には履歴を写さず、lastVoucherNo は0から始める', () => {
    // 資産があると、翌年に減価償却の伝票が入って番号が進む（保存形式.md 4.6）ので、資産は除く
    const previous = { ...version2Year(), lastVoucherNo: 12, assets: [] }

    const next = carryOverYear({ ...noCards(), previous, from: '../2026_架空の事業所.keiricho/2026.json', deviceId: DEVICE_ID, now: NOW }).year

    expect(next.lastVoucherNo).toBe(0)
    expect(next.history).toEqual([])
  })
})

describe('〔版2〕のキーの検査', () => {
  it('〔版2〕のキーをすべて持つその年の帳簿のファイルは、失敗が0件', () => {
    expect(validateYearFile(version2Year())).toEqual([])
  })

  it.each([
    ['lastVoucherNo', (d: any) => delete d.lastVoucherNo],
    ['history', (d: any) => delete d.history],
    ['vouchers[0].enteredAt', (d: any) => delete d.vouchers[0].enteredAt],
    ['vouchers[0].businessPercent', (d: any) => delete d.vouchers[0].businessPercent],
    ['cardUses[0].businessPercent', (d: any) => delete d.cardUses[0].businessPercent],
    ['assets[0].assetType', (d: any) => delete d.assets[0].assetType],
    ['accounts[0].formLine', (d: any) => delete d.accounts[0].formLine],
  ])('その年の帳簿のファイルに %s が無いと missingKey', (path, edit) => {
    expect(yearIssues(edit)).toContainEqual(at('missingKey', path))
  })

  it.each([
    ['procedures', (d: any) => delete d.procedures],
    ['accounts[0].formLine', (d: any) => delete d.accounts[0].formLine],
  ])('事業所のファイルに %s が無いと missingKey', (path, edit) => {
    expect(officeIssues(edit)).toContainEqual(at('missingKey', path))
  })

  it.each([
    ['伝票の個別の按分の割合が0', 'vouchers[0].businessPercent', (d: any) => (d.vouchers[0].businessPercent = 0)],
    ['伝票の個別の按分の割合が100', 'vouchers[0].businessPercent', (d: any) => (d.vouchers[0].businessPercent = 100)],
    ['カードの利用の個別の按分の割合が100', 'cardUses[0].businessPercent', (d: any) => (d.cardUses[0].businessPercent = 100)],
    ['資産の種類が表にない値', 'assets[0].assetType', (d: any) => (d.assets[0].assetType = 'spaceship')],
    ['確定した伝票の記帳日が null', 'vouchers[0].enteredAt', (d: any) => (d.vouchers[0].enteredAt = null)],
    ['確定した伝票の番号が null', 'vouchers[0].no', (d: any) => (d.vouchers[0].no = null)],
    ['記帳日が日時の形でない', 'vouchers[0].enteredAt', (d: any) => (d.vouchers[0].enteredAt = '2026-01-21')],
    ['lastVoucherNo がマイナス', 'lastVoucherNo', (d: any) => (d.lastVoucherNo = -1)],
    ['lastVoucherNo が整数でない', 'lastVoucherNo', (d: any) => (d.lastVoucherNo = 2.5)],
    ['history が配列でない', 'history', (d: any) => (d.history = null)],
  ])('%sと、その項目の失敗になる', (_label, path, edit) => {
    expect(yearIssues(edit).map((issue) => issue.path)).toContain(path)
  })

  it.each([
    ['貸借対照表の勘定科目（現金）が欄を持つ', '現金', 'sales'],
    ['損益の勘定科目（売上高）の欄が null', '売上高', null],
    ['損益の勘定科目（売上高）の欄が表にないキー', '売上高', 'unknownLine'],
  ])('%sと、その勘定科目の formLine の失敗になる', (_label, name, formLine) => {
    const index = accountIndexByName(name)

    expect(yearIssues((d) => (d.accounts[index].formLine = formLine)).map((issue) => issue.path)).toContain(`accounts[${index}].formLine`)
  })

  // 保存形式.md 4.3: no と enteredAt は、帳簿に初めて入った時点で両方付き、それまではどちらも null
  it.each([
    ['番号だけを持つ入力途中の伝票', { no: 2, enteredAt: null }],
    ['記帳日だけを持つ入力途中の伝票', { no: null, enteredAt: '2026-02-05T10:00:00+09:00' }],
  ])('%sは、enteredAt の失敗になる', (_label, numbering) => {
    const issues = yearIssues((d) => {
      d.vouchers[1].draft = true
      d.vouchers[1].no = numbering.no
      d.vouchers[1].enteredAt = numbering.enteredAt
    })
    expect(issues).toContainEqual(at('invalidValue', 'vouchers[1].enteredAt'))
  })

  // 保存形式.md 4.7 の表「before・after の中身」。history[0] は伝票の訂正（no 1）、lastVoucherNo は 2
  describe('履歴の before・after の中身', () => {
    const SNAPSHOT_OF_DOC = { date: '2027-01-20', closing: false, draft: false, enteredAt: '2027-01-21T10:02:11+09:00', businessPercent: null, lines: [] }

    it('[SCN-RA-003-P1] 4.7 の例の形（lines が空の配列）の伝票の履歴は、失敗が0件', () => {
      expect(
        yearIssues((d) => {
          d.history[0].before = SNAPSHOT_OF_DOC
          d.history[0].after = SNAPSHOT_OF_DOC
        }),
      ).toEqual([])
    })

    it('[SCN-RA-003-N1] 伝票の履歴の before が勘定科目の名前の形だと、伝票の中身のキーがどれも missingKey', () => {
      const issues = yearIssues((d) => (d.history[0].before = { name: '現金' }))
      for (const key of ['date', 'closing', 'draft', 'enteredAt', 'businessPercent', 'lines']) {
        expect(issues).toContainEqual(at('missingKey', `history[0].before.${key}`))
      }
    })

    it.each(['date', 'closing', 'draft', 'enteredAt', 'businessPercent', 'lines'])('伝票の履歴の after に %s が無いと missingKey', (key) => {
      expect(yearIssues((d) => delete d.history[0].after[key])).toContainEqual(at('missingKey', `history[0].after.${key}`))
    })

    it.each([
      ['行の摘要', 'history[0].before.lines[0].text', (d: any) => delete d.history[0].before.lines[0].text],
      ['借方の勘定科目の名前', 'history[0].before.lines[0].debit.accountName', (d: any) => delete d.history[0].before.lines[0].debit.accountName],
      ['貸方の金額', 'history[0].after.lines[0].credit.amount', (d: any) => delete d.history[0].after.lines[0].credit.amount],
    ])('伝票の履歴の行に%sが無いと missingKey', (_label, path, edit) => {
      expect(yearIssues(edit)).toContainEqual(at('missingKey', path))
    })

    it('伝票の履歴の closing が真偽でないと wrongType', () => {
      expect(yearIssues((d) => (d.history[0].before.closing = 'no'))).toContainEqual(at('wrongType', 'history[0].before.closing'))
    })

    it('開始残高の履歴は、名前と開始残高を持てば失敗が0件。無ければ missingKey、開始残高が文字列なら wrongType', () => {
      const asOpening = (d: any) => {
        d.history[0] = { ...d.history[0], target: 'opening', no: null, before: { name: '現金', opening: 0 }, after: { name: '現金', opening: 100 } }
      }
      expect(yearIssues(asOpening)).toEqual([])
      const missing = yearIssues((d) => {
        asOpening(d)
        d.history[0].before = {}
      })
      expect(missing).toContainEqual(at('missingKey', 'history[0].before.name'))
      expect(missing).toContainEqual(at('missingKey', 'history[0].before.opening'))
      expect(
        yearIssues((d) => {
          asOpening(d)
          d.history[0].after.opening = '100'
        }),
      ).toContainEqual(at('wrongType', 'history[0].after.opening'))
    })

    it('勘定科目の名前の履歴は、名前を持てば失敗が0件。無ければ missingKey', () => {
      const asAccount = (d: any) => {
        d.history[0] = { ...d.history[0], target: 'account', no: null, before: { name: '現金' }, after: { name: '架空の現金' } }
      }
      expect(yearIssues(asAccount)).toEqual([])
      expect(
        yearIssues((d) => {
          asAccount(d)
          d.history[0].after = {}
        }),
      ).toContainEqual(at('missingKey', 'history[0].after.name'))
    })
  })

  // 保存形式.md 4.1: lastVoucherNo は最後に使った伝票番号。履歴に残る伝票の番号も使った番号
  it('伝票の履歴の no が lastVoucherNo と同じなら失敗が0件、より大きいと outOfRange', () => {
    expect(yearIssues((d) => (d.history[0].no = 2))).toEqual([])
    expect(yearIssues((d) => (d.history[0].no = 3))).toContainEqual(at('outOfRange', 'history[0].no'))
  })

  it('伝票番号が lastVoucherNo より大きいと、失敗になる', () => {
    // 伝票の番号は 1 と 2
    expect(yearIssues((d) => (d.lastVoucherNo = 1)).length).toBeGreaterThan(0)
  })

  it.each([
    ['seq が1から始まらない', (d: any) => (d.history[0].seq = 2)],
    ['target が表にない値', (d: any) => (d.history[0].target = 'office')],
    ['cause が表にない値', (d: any) => (d.history[0].cause = 'manual')],
  ])('履歴の%sと、履歴の失敗になる', (_label, edit) => {
    expect(yearIssues(edit).some((issue) => issue.path.startsWith('history'))).toBe(true)
  })

  it.each([
    ['資産の種類が表にある値（computer）', (d: any) => (d.assets[0].assetType = 'computer')],
    ['カードの利用の個別の按分の割合が1', (d: any) => (d.cardUses[0].businessPercent = 1)],
    ['カードの利用の個別の按分の割合が99', (d: any) => (d.cardUses[0].businessPercent = 99)],
    ['lastVoucherNo が伝票番号のいちばん大きいものより大きい', (d: any) => (d.lastVoucherNo = 30)],
  ])('%sなら、失敗が0件', (_label, edit) => {
    expect(yearIssues(edit)).toEqual([])
  })
})

describe('〔版2〕のキーの書き出しと読み込み', () => {
  it('〔版2〕のキーを持つその年の帳簿のファイルを書き出して読み込むと、同じ値に戻る', () => {
    const year = version2Year()

    expect(expectOk(parseYearFile(expectOk(serializeYearFile(year))))).toEqual(year)
  })

  it('勘定科目の名前を変えてから書き出しても、履歴の行の名前はその時点のまま残す（伝票の行の名前は書き直す）', () => {
    const renamed = editAccount(version2Year(), '現金', (account) => ({ ...account, name: '手元の現金' }))

    const written = JSON.parse(expectOk(serializeYearFile(renamed)))

    expect(written.vouchers[0].lines[0].debit.accountName).toBe('手元の現金')
    expect(written.history[0].before.lines[0].debit.accountName).toBe('前の名前の現金')
    expect(written.history[0].after.lines[0].debit.accountName).toBe('前の名前の現金')
    expect(written.history).toEqual(renamed.history)
  })
})

describe('番号が null の伝票の並び', () => {
  const EARLY = '2026-02-06T10:00:00+09:00'
  const LATE = '2026-02-08T10:00:00+09:00'

  it('ファイルの中は、番号のある伝票を no の順に並べ、そのあとに番号が null の伝票を createdAt の順に並べる', () => {
    const year = version2Year()
    const [sale, envelope] = year.vouchers
    const vouchers = [
      draft(year, { id: 'v_aaaaaaaaaaa5', no: null, date: null, createdAt: LATE }),
      envelope,
      // 帳簿に入っていた伝票が入力途中に戻ったもの。番号は残っている
      draft(year, { id: 'v_aaaaaaaaaaa3', no: 3, date: '2026-02-07' }, ENTERED_AT),
      draft(year, { id: 'v_aaaaaaaaaaa4', no: null, date: '2026-01-01', createdAt: EARLY }),
      sale,
    ]

    const written = JSON.parse(expectOk(serializeYearFile({ ...year, lastVoucherNo: 3, vouchers })))

    expect(written.vouchers.map((voucher: { id: string }) => voucher.id)).toEqual([SALE, ENVELOPE, 'v_aaaaaaaaaaa3', 'v_aaaaaaaaaaa4', 'v_aaaaaaaaaaa5'])
  })

  it('画面と帳票は、同じ日付の中で、番号のある伝票を no の順に並べ、そのあとに番号が null の伝票を createdAt の順に並べる', () => {
    const year = version2Year()
    const sameDate = '2026-03-01'
    const vouchers = [
      draft(year, { id: 'v_aaaaaaaaaab4', no: null, date: sameDate, createdAt: LATE }),
      confirmed({ id: 'v_aaaaaaaaaab2', no: 3, date: sameDate }, entry(year, '現金', 300), entry(year, '売上高', 300), '三'),
      draft(year, { id: 'v_aaaaaaaaaab3', no: null, date: sameDate, createdAt: EARLY }),
      confirmed({ id: 'v_aaaaaaaaaab1', no: 1, date: sameDate }, entry(year, '現金', 100), entry(year, '売上高', 100), '一'),
    ]

    expect(sortVouchers(vouchers).map((voucher) => voucher.id)).toEqual(['v_aaaaaaaaaab1', 'v_aaaaaaaaaab2', 'v_aaaaaaaaaab3', 'v_aaaaaaaaaab4'])
  })

  it('日付が null の入力途中の伝票は最後に並べ、その中は、番号のある伝票を no の順、番号が null の伝票を createdAt の順に並べる', () => {
    const year = version2Year()
    const vouchers = [
      draft(year, { id: 'v_aaaaaaaaaac3', no: null, date: null, createdAt: LATE }),
      draft(year, { id: 'v_aaaaaaaaaac2', no: null, date: null, createdAt: EARLY }),
      draft(year, { id: 'v_aaaaaaaaaac1', no: 5, date: null, createdAt: LATE }, ENTERED_AT),
      ...year.vouchers,
    ]

    expect(sortVouchers(vouchers).map((voucher) => voucher.id)).toEqual([SALE, ENVELOPE, 'v_aaaaaaaaaac1', 'v_aaaaaaaaaac2', 'v_aaaaaaaaaac3'])
  })
})
