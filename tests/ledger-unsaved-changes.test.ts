import { describe, expect, it } from 'vitest'
import { createOfficeFile, createYearFile } from '@core/io'
import { listUnsavedChanges } from '@core/ledger'
import type { LedgerFiles, UnsavedChange } from '@core/ledger'
import type { OfficeFile, Voucher, YearFile } from '@core/model'
import { EMPTY_ENTRY, confirmedVoucher, draftVoucher, editAccount, entry, subAccount } from './fixtures/inputBook'

// Issue 旧#41。保存せずに閉じるかを確かめる窓に並べる、消える変更の一覧。
const NOW = '2026-01-05T10:00:00+09:00'
const DEVICE_ID = 'd_aaaaaaaaaaaa'
const V1 = { id: 'v_aaaaaaaaaaa1', no: 1, date: '2026-05-03' }
const V2 = { id: 'v_aaaaaaaaaaa2', no: 2, date: '2026-05-10' }

function files(): LedgerFiles {
  const office = createOfficeFile({ year: 2026, name: '架空の事業所', deviceId: DEVICE_ID, now: NOW, random: () => 0.5 })
  return { office, year: createYearFile({ office, year: 2026, filing: 'blue', deviceId: DEVICE_ID, now: NOW }) }
}

function expense(year: YearFile, base: typeof V1, amount: number, text: string): Voucher {
  return confirmedVoucher(base, entry(year, '消耗品費', amount), entry(year, '現金', amount), text)
}

const withVouchers = (saved: LedgerFiles, ...vouchers: Voucher[]): LedgerFiles => ({ ...saved, year: { ...saved.year, vouchers } })
const withOffice = (saved: LedgerFiles, part: Partial<OfficeFile>): LedgerFiles => ({ ...saved, office: { ...saved.office, ...part } })

function change(part: Partial<UnsavedChange> & Pick<UnsavedChange, 'action' | 'target'>): UnsavedChange {
  return { date: null, title: '', detail: '', amount: null, ...part }
}

describe('保存していない変更の一覧', () => {
  it('同じ内容なら空。保存のたびに変わる項目は見ない', () => {
    const saved = files()
    expect(listUnsavedChanges(saved, { office: { ...saved.office, revision: 9, savedAt: 'x' }, year: { ...saved.year, revision: 9, savedBy: 'x' } })).toEqual([])
  })

  it('伝票の追加・修正・削除を、日付・勘定科目・摘要・金額で出す（修正は変えたあとの内容）', () => {
    const base = files()
    const { year } = base
    const saved = withVouchers(base, expense(year, V1, 1280, '架空の封筒'), expense(year, V2, 500, '架空の付せん'))
    const added = expense(year, { id: 'v_aaaaaaaaaaa3', no: 3, date: '2026-06-01' }, 300, '架空の切手')
    const current = withVouchers(base, expense(year, V1, 1380, '架空の封筒'), added)

    const title = '消耗品費 / 現金'
    expect(listUnsavedChanges(saved, current)).toEqual([
      { action: 'edit', target: '伝票 1', date: '2026-05-03', title, detail: '架空の封筒', amount: 1380 },
      { action: 'add', target: '伝票 3', date: '2026-06-01', title, detail: '架空の切手', amount: 300 },
      { action: 'delete', target: '伝票 2', date: '2026-05-10', title, detail: '架空の付せん', amount: 500 },
    ])
  })

  it('行が2つ以上の伝票は、勘定科目を「ほか」でまとめ、金額を合計する', () => {
    const saved = files()
    const { year } = saved
    const voucher = expense(year, V1, 1000, '')
    const second = expense(year, V1, 200, '架空の2行目')
    const lines = [voucher.lines[0], { ...second.lines[0], debit: entry(year, '通信費', 200) }]
    const current = withVouchers(saved, { ...voucher, lines } as Voucher)

    expect(listUnsavedChanges(saved, current)).toEqual([
      { action: 'add', target: '伝票 1', date: '2026-05-03', title: '消耗品費 ほか / 現金', detail: '架空の2行目', amount: 1200 },
    ])
  })

  it('空の欄がある入力途中の伝票も出す', () => {
    const saved = files()
    const draft = { ...draftVoucher({ ...V1, date: null }, EMPTY_ENTRY, EMPTY_ENTRY, '架空の途中'), no: null, enteredAt: null } as Voucher

    expect(listUnsavedChanges(saved, withVouchers(saved, draft))).toEqual([change({ action: 'add', target: '伝票', detail: '架空の途中' })])
  })

  it('勘定科目の名前と開始残高、補助科目の追加を出す', () => {
    const saved = files()
    const renamed = editAccount(saved.year, '消耗品費', (account) => ({ ...account, name: '架空の消耗品' }))
    const year = editAccount(renamed, '普通預金', (account) => ({
      ...account,
      opening: 800,
      subAccounts: [{ ...subAccount('s_aaaaaaaaaaa1', 'A銀行', 'AGINKOU'), opening: 800 }],
    }))

    const changes = listUnsavedChanges(saved, { ...saved, year })
    expect(changes).toHaveLength(3)
    expect(changes).toEqual(
      expect.arrayContaining([
        change({ action: 'edit', target: '勘定科目', title: '普通預金', detail: '開始残高', amount: 800 }),
        change({ action: 'add', target: '補助科目', title: 'A銀行', detail: '開始残高', amount: 800 }),
        change({ action: 'edit', target: '勘定科目', title: '消耗品費 → 架空の消耗品' }),
      ]),
    )
  })

  it('勘定科目の変更は、office.json だけが保存できていなくても出し、両方に残っていても1件にする', () => {
    const saved = files()
    const rename = <T extends { name: string }>(items: T[]): T[] => items.map((item) => (item.name === '消耗品費' ? { ...item, name: '架空の消耗品' } : item))
    const office = { ...saved.office, accounts: rename(saved.office.accounts) }
    const year = { ...saved.year, accounts: rename(saved.year.accounts) }
    const expected = [change({ action: 'edit', target: '勘定科目', title: '消耗品費 → 架空の消耗品' })]

    expect(listUnsavedChanges(saved, { ...saved, office })).toEqual(expected)
    expect(listUnsavedChanges(saved, { office, year })).toEqual(expected)
  })

  it('名前の変更がその年の帳簿のファイルにだけ保存できたあとで開始残高を変えたときは、名前の変更と開始残高を1件に出す', () => {
    const before = files()
    const renamed = editAccount(before.year, '普通預金', (account) => ({ ...account, name: '架空の預金' }))
    const office = { ...before.office, accounts: before.office.accounts.map((account) => (account.name === '普通預金' ? { ...account, name: '架空の預金' } : account)) }
    const year = editAccount(renamed, '架空の預金', (account) => ({ ...account, opening: 5000 }))

    expect(listUnsavedChanges({ office: before.office, year: renamed }, { office, year })).toEqual([
      change({ action: 'edit', target: '勘定科目', title: '普通預金 → 架空の預金', detail: '開始残高', amount: 5000 }),
    ])
  })

  it('並べ替え・ブックマーク・事務手続の書類・そのほかの項目も漏らさない', () => {
    const base = files()
    const marks = ['A', 'B'].map((name) => ({ id: `b_${name}`, name: `架空の${name}`, lines: [] }))
    const saved = withOffice(base, { bookmarks: marks })
    const procedure = { from: '2026-01-01', operator: '架空', deadline: '', location: '', other: '' }

    expect(listUnsavedChanges(saved, withOffice(saved, { bookmarks: [marks[1], marks[0]] }))).toEqual([change({ action: 'edit', target: 'ブックマークの並び順' })])
    expect(listUnsavedChanges(saved, withOffice(saved, { bookmarks: [marks[0]] }))).toEqual([change({ action: 'delete', target: 'ブックマーク', title: '架空のB' })])
    expect(listUnsavedChanges(saved, withOffice(saved, { accounts: [...saved.office.accounts].reverse() }))).toEqual([
      change({ action: 'edit', target: '勘定科目の並び順' }),
    ])
    expect(listUnsavedChanges(saved, withOffice(saved, { procedures: [procedure] }))).toEqual([change({ action: 'edit', target: '事務手続の書類' })])
    expect(listUnsavedChanges(saved, withOffice(saved, { name: '別の事業所' }))).toEqual([change({ action: 'edit', target: 'そのほかの設定' })])
  })

  it('開いたときに補った年度の一覧は、変更に数えない', () => {
    const saved = files()
    expect(listUnsavedChanges(saved, withOffice(saved, { years: [{ year: 2025, folder: '../2025.keiricho' }] }))).toEqual([])
  })

  it('直してから取り消したときは、増えた訂正・削除の履歴だけを出す', () => {
    const saved = files()
    const entryOfYear = { seq: 1, at: NOW, by: DEVICE_ID, target: 'year', action: 'close', cause: 'input', batch: null, id: null, no: null, before: null, after: null } as const
    expect(listUnsavedChanges(saved, { ...saved, year: { ...saved.year, history: [entryOfYear] } })).toEqual([
      change({ action: 'edit', target: '訂正・削除の履歴' }),
    ])
  })
})
