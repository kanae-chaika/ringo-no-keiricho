import { describe, expect, it } from 'vitest'
import { buildHistoryRows } from '@core/ledger'
import type { HistoryFilter, HistoryRow } from '@core/ledger'
import { HISTORY_CAUSES } from '@core/model'
import type { HistoryEntry, VoucherEntry, VoucherSnapshot, YearFile } from '@core/model'
import { ACCOUNT, SUB_ACCOUNT, createSampleYear } from './fixtures/sampleBook'

// 訂正・削除の履歴の一覧（要件定義.md 5.10、保存形式.md 4.7）。見本の帳簿（2024年）に、履歴を足して確かめる。

const ALL: HistoryFilter = { operatedDate: { type: 'all' }, voucherDate: { type: 'all' }, no: null }

// 見本の帳簿の伝票
const CASHBOOK_ID = 'v_4k8m2x6c1v9n' // no1
const RENT_ID = 'v_7m3x9c2v5n1k' // no2 振替伝票
const GONE_ID = 'v_aaaaaaaaaaa9' // 帳簿に無い

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
type Change = DistributiveOmit<HistoryEntry, 'seq' | 'at' | 'by' | 'cause' | 'batch'> & Partial<Pick<HistoryEntry, 'at' | 'cause'>>

// 古い順に渡す
function yearWith(...changes: Change[]): YearFile {
  const history = changes.map((change, index) => ({
    seq: index + 1,
    at: '2024-12-05T10:00:00+09:00',
    by: 'd_4h8s2k9w1m3p',
    cause: 'input',
    batch: null,
    ...change,
  })) as HistoryEntry[]
  return { ...createSampleYear(), history }
}

type Line = VoucherSnapshot['lines'][number]

const NAMES: Record<string, string> = {
  [ACCOUNT.cash]: '現金',
  [ACCOUNT.ordinaryDeposit]: '普通預金',
  [ACCOUNT.supplies]: '消耗品費',
  [ACCOUNT.communication]: '通信費',
  [ACCOUNT.utilities]: '水道光熱費',
  [ACCOUNT.rent]: '地代家賃',
}
const SUB_NAMES: Record<string, string> = { [SUB_ACCOUNT.bankA]: 'A銀行', [SUB_ACCOUNT.bankB]: 'B銀行' }

function side(accountId: string, amount: number, subAccountId: string | null = null): VoucherEntry {
  return { accountId, accountName: NAMES[accountId], subAccountId, subAccountName: subAccountId === null ? null : SUB_NAMES[subAccountId], amount }
}

const line = (debit: Line['debit'], credit: Line['credit'], text: string): Line => ({ debit, credit, text })

function snapshot(date: string | null, lines: Line[], flags: Partial<Pick<VoucherSnapshot, 'draft' | 'closing'>> = {}): VoucherSnapshot {
  return { date, closing: false, draft: false, enteredAt: '2024-01-21T10:02:11+09:00', businessPercent: null, lines, ...flags }
}

const PENS = line(side(ACCOUNT.supplies, 1200), side(ACCOUNT.cash, 1200), '架空のペン')
const PHONE = line(side(ACCOUNT.communication, 3000), side(ACCOUNT.ordinaryDeposit, 3000, SUB_ACCOUNT.bankA), '架空の電話代')
const POWER = line(side(ACCOUNT.utilities, 8000), side(ACCOUNT.ordinaryDeposit, 8000, SUB_ACCOUNT.bankB), '架空の電気代')

const SIMPLE = snapshot('2024-01-20', [PENS])

const edit = (before: VoucherSnapshot, after: VoucherSnapshot, rest: { id?: string; no?: number; at?: string } = {}): Change => ({
  target: 'voucher',
  action: 'edit',
  id: RENT_ID,
  no: 2,
  before,
  after,
  ...rest,
})
const remove = (id: string, no: number, before: VoucherSnapshot, at?: string): Change => ({ target: 'voucher', action: 'delete', id, no, before, after: null, ...(at === undefined ? {} : { at }) })
const restore = (id: string, no: number, after: VoucherSnapshot): Change => ({ target: 'voucher', action: 'restore', id, no, before: null, after })
const opening = (id: string, name: string, before: number, after: number): Change => ({
  target: 'opening',
  action: 'edit',
  id,
  no: null,
  before: { name, opening: before },
  after: { name, opening: after },
})
const rename = (id: string, before: string, after: string): Change => ({ target: 'account', action: 'edit', id, no: null, before: { name: before }, after: { name: after } })
const closing = (action: 'close' | 'reopen'): Change => ({ target: 'year', action, id: null, no: null, before: null, after: null })

// 1件だけの履歴から作った行
function onlyRow(year: YearFile): HistoryRow {
  const rows = buildHistoryRows(year, ALL)
  expect(rows).toHaveLength(1)
  return rows[0]
}

type VoucherRow = Extract<HistoryRow, { type: 'correction' | 'deletion' | 'restoration' }>

function voucherRow(row: HistoryRow): VoucherRow {
  if (row.type !== 'correction' && row.type !== 'deletion' && row.type !== 'restoration') throw new Error(`伝票の履歴ではない: ${row.type}`)
  return row
}

// 変わった所の一覧。行は「何行目か.借方・貸方.項目」で表す
function changedParts(content: VoucherRow['before'] | VoucherRow['after']): string[] {
  if (content === null) return []
  const parts = content.isDateChanged ? ['日付'] : []
  content.lines.forEach((item, index) => {
    if (item.isTextChanged) parts.push(`${index + 1}.摘要`)
    for (const [label, entry] of [['借方', item.debit], ['貸方', item.credit]] as const) {
      if (entry === null) continue
      if (entry.isAccountChanged) parts.push(`${index + 1}.${label}.勘定科目`)
      if (entry.isSubAccountChanged) parts.push(`${index + 1}.${label}.補助科目`)
      if (entry.isAmountChanged) parts.push(`${index + 1}.${label}.金額`)
    }
  })
  return parts
}

function changesOf(before: VoucherSnapshot, after: VoucherSnapshot): { before: string[]; after: string[] } {
  const row = voucherRow(onlyRow(yearWith(edit(before, after))))
  return { before: changedParts(row.before), after: changedParts(row.after) }
}

describe('履歴の一覧', () => {
  it('すべての種類が、新しい操作を上にして、1件も漏れずに出る', () => {
    const year = yearWith(
      edit(SIMPLE, snapshot('2024-01-21', [PENS])),
      remove(RENT_ID, 2, SIMPLE),
      restore(RENT_ID, 2, SIMPLE),
      opening(ACCOUNT.cash, '現金', 0, 1000),
      rename(ACCOUNT.cash, '現金', '架空の現金'),
      closing('close'),
      closing('reopen'),
    )

    expect(buildHistoryRows(year, ALL).map((row) => [row.seq, row.type, row.no])).toEqual([
      [7, 'yearReopen', null],
      [6, 'yearClose', null],
      [5, 'accountName', null],
      [4, 'opening', null],
      [3, 'restoration', 2],
      [2, 'deletion', 2],
      [1, 'correction', 2],
    ])
  })

  it('同じ日時の操作も、連番の新しい順に並ぶ。元の帳簿の履歴は並べ替えない', () => {
    const year = yearWith(closing('close'), closing('reopen'), closing('close'))
    const copy = structuredClone(year)

    expect(buildHistoryRows(year, ALL).map((row) => row.seq)).toEqual([3, 2, 1])
    expect(year).toEqual(copy)
  })

  it('履歴が無ければ、空になる', () => {
    expect(buildHistoryRows(createSampleYear(), ALL)).toEqual([])
  })

  it('操作した日時と方法を、履歴に残したまま持つ', () => {
    const year = yearWith(...HISTORY_CAUSES.map((cause, index): Change => ({ ...closing('close'), cause, at: `2024-12-0${index + 1}T10:00:00+09:00` })))

    expect(buildHistoryRows(year, ALL).map((row) => [row.at, row.cause])).toEqual(
      HISTORY_CAUSES.map((cause, index) => [`2024-12-0${index + 1}T10:00:00+09:00`, cause]).reverse(),
    )
  })

  it.each(['close', 'reopen'] as const)('年度の %s は、番号・変更前・変更後が空', (action) => {
    expect(onlyRow(yearWith(closing(action)))).toMatchObject({ no: null, before: null, after: null })
  })

  it('開始残高は、変更前と変更後の名前と金額を持つ', () => {
    expect(onlyRow(yearWith(opening(ACCOUNT.cash, '現金', 0, 1000)))).toMatchObject({
      type: 'opening',
      parentName: null,
      before: { name: '現金', opening: 0 },
      after: { name: '現金', opening: 1000 },
    })
  })

  it('補助科目の開始残高と名前の変更は、親の勘定科目の名前も持つ', () => {
    const year = yearWith(opening(SUB_ACCOUNT.bankA, 'A銀行', 700, 800), rename(SUB_ACCOUNT.bankA, '架空の旧銀行', 'A銀行'))

    expect(buildHistoryRows(year, ALL)).toMatchObject([
      { type: 'accountName', parentName: '普通預金', before: { name: '架空の旧銀行' }, after: { name: 'A銀行' } },
      { type: 'opening', parentName: '普通預金', before: { name: 'A銀行', opening: 700 }, after: { name: 'A銀行', opening: 800 } },
    ])
  })

  it('今は一覧に無い勘定科目・補助科目の履歴も出し、親の名前は空にする', () => {
    expect(onlyRow(yearWith(opening('s_zzzzzzzzzzzz', '架空の消した口座', 500, 0)))).toMatchObject({ parentName: null, before: { name: '架空の消した口座', opening: 500 } })
  })
})

describe('伝票の変更前と変更後', () => {
  it('伝票の、すべての行と、決算整理・入力途中の別を持つ。名前は履歴に残した時点のもの', () => {
    const oldName = line({ ...side(ACCOUNT.supplies, 500), accountName: '架空の旧科目' }, null, '')
    const noAccount = { accountId: null, accountName: null, subAccountId: null, subAccountName: null, amount: 500 }
    const before = snapshot('2024-12-31', [PHONE, oldName], { closing: true })
    const after = snapshot(null, [PHONE, line(noAccount, null, '')], { closing: true, draft: true })

    expect(onlyRow(yearWith(edit(before, after)))).toMatchObject({
      before: {
        date: '2024-12-31',
        isClosing: true,
        isDraft: false,
        lines: [
          {
            text: '架空の電話代',
            debit: { accountName: '通信費', subAccountName: null, amount: 3000 },
            credit: { accountName: '普通預金', subAccountName: 'A銀行', amount: 3000 },
          },
          { text: '', debit: { accountName: '架空の旧科目', amount: 500 }, credit: null },
        ],
      },
      after: { date: null, isClosing: true, isDraft: true, lines: [{}, { debit: { accountName: null, amount: 500 }, credit: null }] },
    })
  })

  it('削除は変更後が、復元は変更前が空で、どちらも変わった所は無い', () => {
    const [restoration, deletion] = buildHistoryRows(yearWith(remove(RENT_ID, 2, SIMPLE), restore(RENT_ID, 2, SIMPLE)), ALL).map(voucherRow)

    expect(deletion.after).toBeNull()
    expect(deletion.before?.lines).toHaveLength(1)
    expect(changedParts(deletion.before)).toEqual([])
    expect(restoration.before).toBeNull()
    expect(restoration.after?.lines).toHaveLength(1)
    expect(changedParts(restoration.after)).toEqual([])
  })
})

describe('変わった所', () => {
  const both = (...parts: string[]) => ({ before: parts, after: parts })

  it.each<[string, VoucherSnapshot, string[]]>([
    ['日付', snapshot('2024-01-21', [PENS]), ['日付']],
    ['日付が空になったこと', snapshot(null, [PENS], { draft: true }), ['日付']],
    ['摘要', snapshot('2024-01-20', [{ ...PENS, text: '架空の鉛筆' }]), ['1.摘要']],
    ['借方の勘定科目', snapshot('2024-01-20', [{ ...PENS, debit: side(ACCOUNT.communication, 1200) }]), ['1.借方.勘定科目']],
    ['貸方の金額', snapshot('2024-01-20', [{ ...PENS, credit: side(ACCOUNT.cash, 1300) }]), ['1.貸方.金額']],
  ])('%sだけが変わると、変更前と変更後のその項目だけが変わった所になる', (_label, after, parts) => {
    expect(changesOf(SIMPLE, after)).toEqual(both(...parts))
  })

  it('補助科目だけが変わると、勘定科目は変わった所にならない', () => {
    const after = { ...PHONE, credit: side(ACCOUNT.ordinaryDeposit, 3000, SUB_ACCOUNT.bankB) }
    expect(changesOf(snapshot('2024-01-20', [PHONE]), snapshot('2024-01-20', [after]))).toEqual(both('1.貸方.補助科目'))
  })

  it('勘定科目の名前が違うだけなら、変わった所にならない', () => {
    const before = snapshot('2024-01-20', [line({ ...side(ACCOUNT.supplies, 1200), accountName: '架空の旧科目' }, side(ACCOUNT.cash, 1200), '架空のペン')])
    expect(changesOf(before, snapshot('2024-01-21', [PENS]))).toEqual(both('日付'))
  })

  const PHONE_PARTS = (no: number) => [`${no}.摘要`, `${no}.借方.勘定科目`, `${no}.借方.金額`, `${no}.貸方.勘定科目`, `${no}.貸方.補助科目`, `${no}.貸方.金額`]

  it('3行の真ん中の行を消すと、変更前のその行だけが変わった所になる', () => {
    expect(changesOf(snapshot('2024-01-20', [PENS, PHONE, POWER]), snapshot('2024-01-20', [PENS, POWER]))).toEqual({ before: PHONE_PARTS(2), after: [] })
  })

  it('先頭に行を足すと、変更後のその行だけが変わった所になる', () => {
    expect(changesOf(snapshot('2024-01-20', [PENS, POWER]), snapshot('2024-01-20', [PHONE, PENS, POWER]))).toEqual({ before: [], after: PHONE_PARTS(1) })
  })

  it('行を足して、後ろの行の金額も直すと、足した行と、直した金額だけが変わった所になる', () => {
    const cheaper = line(side(ACCOUNT.utilities, 7000), side(ACCOUNT.ordinaryDeposit, 7000, SUB_ACCOUNT.bankB), '架空の電気代')
    expect(changesOf(snapshot('2024-01-20', [PENS, POWER]), snapshot('2024-01-20', [PENS, PHONE, cheaper]))).toEqual({
      before: ['2.借方.金額', '2.貸方.金額'],
      after: [...PHONE_PARTS(2), '3.借方.金額', '3.貸方.金額'],
    })
  })

  it('片側だけだった行に貸方を足すと、足した貸方だけが変わった所になる', () => {
    const debitOnly = line(side(ACCOUNT.supplies, 1200), null, '架空のペン')
    expect(changesOf(snapshot('2024-01-20', [debitOnly]), SIMPLE)).toEqual({ before: [], after: ['1.貸方.勘定科目', '1.貸方.金額'] })
  })

  describe('科目の同じ行が並ぶ伝票でも、変えていない行は変わった所にならない', () => {
    const cashLine = (text: string, amount: number): Line => line(side(ACCOUNT.supplies, amount), side(ACCOUNT.cash, amount), text)
    // 補助科目の無い行で、入っている項目のすべて
    const allParts = (no: number) => [`${no}.摘要`, `${no}.借方.勘定科目`, `${no}.借方.金額`, `${no}.貸方.勘定科目`, `${no}.貸方.金額`]
    const ENVELOPE = cashLine('架空の封筒', 100)
    const NO_TEXT = cashLine('', 100)

    it.each<[string, Line[], Line[], { before: string[]; after: string[] }]>([
      ['摘要の無い行を残して、前の行を消す', [ENVELOPE, NO_TEXT], [NO_TEXT], { before: allParts(1), after: [] }],
      ['摘要の無い行の前に、行を足す', [NO_TEXT], [ENVELOPE, NO_TEXT], { before: [], after: allParts(1) }],
      [
        '金額だけが違う行を、前から消して後ろに足す',
        [cashLine('架空の封筒', 100), cashLine('架空の封筒', 200)],
        [cashLine('架空の封筒', 200), cashLine('架空の封筒', 300), cashLine('架空の封筒', 400)],
        { before: allParts(1), after: [...allParts(2), ...allParts(3)] },
      ],
      [
        '摘要だけが違う行を、前から消して後ろに足す',
        [cashLine('架空の品A', 100), cashLine('架空の品B', 100)],
        [cashLine('架空の品B', 100), cashLine('架空の品C', 100), cashLine('架空の品D', 100)],
        { before: allParts(1), after: [...allParts(2), ...allParts(3)] },
      ],
    ])('%s', (_label, before, after, expected) => {
      expect(changesOf(snapshot('2024-01-20', before), snapshot('2024-01-20', after))).toEqual(expected)
    })
  })
})

describe('番号から、入力した画面へ移れるか', () => {
  it('帳簿にある伝票は移れて、消した伝票は移れない', () => {
    const year = yearWith(edit(SIMPLE, snapshot('2024-01-21', [PENS]), { id: CASHBOOK_ID, no: 1 }), edit(SIMPLE, snapshot(null, [PENS], { draft: true }), { id: GONE_ID, no: 9 }), remove(GONE_ID, 9, SIMPLE))

    expect(buildHistoryRows(year, ALL).map((row) => voucherRow(row).openTarget)).toEqual([null, null, { voucherId: CASHBOOK_ID, kind: 'cashbook' }])
  })

  it('消したあとに戻した伝票は、削除の履歴からも移れる', () => {
    const target = { voucherId: RENT_ID, kind: 'transfer' }
    const rows = buildHistoryRows(yearWith(remove(RENT_ID, 2, SIMPLE), restore(RENT_ID, 2, SIMPLE)), ALL)

    expect(rows.map((row) => voucherRow(row).openTarget)).toEqual([target, target])
  })

  // カードの利用と引き落としの伝票も、カードの画面へ移れる（要件定義.md 5.9・5.10、order の回答22）
  it.each([
    ['カードの利用', 'cardUse'],
    ['カードの引き落とし', 'cardPayment'],
    ['取り込み', 'import'],
    ['減価償却', 'depreciation'],
  ])('%sの伝票', (_label, kind) => {
    const voucher = createSampleYear().vouchers.find((item) => item.kind === kind)
    if (voucher === undefined || voucher.no === null) throw new Error(`${kind} の伝票がない`)
    const row = voucherRow(onlyRow(yearWith(edit(SIMPLE, snapshot('2024-01-21', [PENS]), { id: voucher.id, no: voucher.no }))))

    expect(row.openTarget).toEqual({ voucherId: voucher.id, kind })
  })
})

describe('絞り込み', () => {
  const seqs = (year: YearFile, filter: Partial<HistoryFilter>): number[] => buildHistoryRows(year, { ...ALL, ...filter }).map((row) => row.seq)

  describe('操作した日', () => {
    // seq 1〜5。5は翌年の1月の操作
    const year = () =>
      yearWith(
        ...['2024-01-31T23:59:59+09:00', '2024-02-01T00:30:00+09:00', '2024-02-29T23:30:00+09:00', '2024-03-01T00:00:00+09:00', '2025-01-10T10:00:00+09:00'].map(
          (at): Change => ({ ...closing('close'), at }),
        ),
      )

    it.each<[string, HistoryFilter['operatedDate'], number[]]>([
      ['すべて', { type: 'all' }, [5, 4, 3, 2, 1]],
      ['月（2月。初日の未明と末日の夜を含む）', { type: 'month', year: 2024, month: 2 }, [3, 2]],
      ['月（1月。翌年の1月を含まない）', { type: 'month', year: 2024, month: 1 }, [1]],
      ['翌年の1月', { type: 'month', year: 2025, month: 1 }, [5]],
      ['期間（始めの日と終わりの日を含む）', { type: 'range', from: '2024-01-31', to: '2024-02-29' }, [3, 2, 1]],
      ['1日だけの期間', { type: 'range', from: '2024-03-01', to: '2024-03-01' }, [4]],
    ])('%s', (_label, operatedDate, expected) => {
      expect(seqs(year(), { operatedDate })).toEqual(expected)
    })
  })

  describe('取引の日付', () => {
    const at = (date: string | null) => snapshot(date, [PENS], date === null ? { draft: true } : {})
    const year = () =>
      yearWith(
        edit(at('2024-01-31'), at('2024-02-01')), // 1
        edit(at('2024-02-29'), at('2024-03-01')), // 2
        edit(at('2024-02-10'), at(null)), // 3
        remove(GONE_ID, 9, at('2024-02-15')), // 4
        restore(RENT_ID, 2, at('2024-03-31')), // 5
        edit(at(null), { ...at(null), lines: [PHONE] }), // 6 日付の無い伝票
        opening(ACCOUNT.cash, '現金', 0, 1000), // 7
        rename(ACCOUNT.cash, '現金', '架空の現金'), // 8
        closing('close'), // 9
        closing('reopen'), // 10
        edit(snapshot('2024-12-31', [PENS], { closing: true }), snapshot('2024-12-31', [PHONE], { closing: true })), // 11 決算整理
        edit(at('2024-01-10'), at('2024-04-10')), // 12 2月と3月をまたぐ訂正
      )

    it.each<[string, HistoryFilter['voucherDate'], number[]]>([
      ['すべて（日付の無い履歴も出す）', { type: 'all' }, [12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]],
      ['2月（変更前か変更後のどちらかが合う）', { type: 'month', year: 2024, month: 2 }, [4, 3, 2, 1]],
      ['12月（決算整理の伝票も、日付で見る）', { type: 'month', year: 2024, month: 12 }, [11]],
      ['期間（始めの日と終わりの日を含む）', { type: 'range', from: '2024-03-01', to: '2024-03-31' }, [5, 2]],
      ['変更前と変更後の間だけの期間は、どちらにも合わない', { type: 'range', from: '2024-03-02', to: '2024-03-30' }, []],
      ['年の全部（日付の無い履歴は出さない）', { type: 'range', from: '2024-01-01', to: '2024-12-31' }, [12, 11, 5, 4, 3, 2, 1]],
    ])('%s', (_label, voucherDate, expected) => {
      expect(seqs(year(), { voucherDate })).toEqual(expected)
    })
  })

  it('番号は、ちょうど同じ番号の伝票の履歴だけを出す', () => {
    const after = snapshot('2024-01-21', [PENS])
    const year = yearWith(edit(SIMPLE, after), edit(SIMPLE, after, { id: GONE_ID, no: 12 }), remove(GONE_ID, 12, after), opening(ACCOUNT.cash, '現金', 0, 1000))

    expect(seqs(year, { no: 2 })).toEqual([1])
    expect(seqs(year, { no: 12 })).toEqual([3, 2])
    expect(seqs(year, { no: 99 })).toEqual([])
  })

  it('3つの条件を組み合わせると、すべてに合う履歴だけを出す', () => {
    const FEB = '2024-02-10T10:00:00+09:00'
    const MAR = '2024-03-10T10:00:00+09:00'
    const january = snapshot('2024-01-20', [PENS])
    const may = snapshot('2024-05-20', [PENS])
    const mayEdited = snapshot('2024-05-20', [PHONE])
    const year = yearWith(
      edit(january, may, { at: FEB }), // 1 すべて合う
      edit(january, may, { at: MAR }), // 2 操作した日だけ違う
      edit(may, mayEdited, { at: FEB }), // 3 取引の日付だけ違う
      edit(january, may, { at: FEB, id: GONE_ID, no: 9 }), // 4 番号だけ違う
    )

    expect(
      seqs(year, { operatedDate: { type: 'month', year: 2024, month: 2 }, voucherDate: { type: 'range', from: '2024-01-01', to: '2024-01-31' }, no: 2 }),
    ).toEqual([1])
  })
})
