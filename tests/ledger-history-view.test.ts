import { describe, expect, it } from 'vitest'
import { buildCsv } from '@core/io'
import {
  buildHistoryCsvRows,
  buildHistoryRows,
  formatHistoryCsvDateTime,
  formatHistoryDateTime,
  historyCauseText,
  historyContentLines,
  historyKindText,
  readHistoryNoInput,
} from '@core/ledger'
import type { HistoryFilter } from '@core/ledger'
import type { DraftVoucherEntry, HistoryCause, HistoryEntry, VoucherEntry, VoucherSnapshot, YearFile } from '@core/model'
import { ACCOUNT, SUB_ACCOUNT, createSampleYear } from './fixtures/sampleBook'

// 訂正・削除の履歴の見せ方（要件定義.md 5.10、order「人が決めたこと」2〜4「判断の基準」）。
// 画面と CSV は、ここで作る同じ言葉と行から作る。見本の帳簿（2024年）に履歴を足して確かめる。

const ALL: HistoryFilter = { operatedDate: { type: 'all' }, voucherDate: { type: 'all' }, no: null }
const CRLF = { lineBreak: '\r\n', hasBom: false } as const
const HEADER = '操作した日時,番号,種類,方法,変更前,変更後\r\n'
const AT = '2024-12-05T10:00:00+09:00'
const AT_CSV = '2024/12/05 10:00'

const RENT_ID = 'v_7m3x9c2v5n1k' // no2 振替伝票
const GONE_ID = 'v_aaaaaaaaaaa9' // 帳簿に無い

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
type Change = DistributiveOmit<HistoryEntry, 'seq' | 'at' | 'by' | 'cause' | 'batch'> & Partial<Pick<HistoryEntry, 'at' | 'cause'>>

// 古い順に渡す
function yearWith(...changes: Change[]): YearFile {
  const history = changes.map((change, index) => ({
    seq: index + 1,
    at: AT,
    by: 'd_4h8s2k9w1m3p',
    cause: 'input',
    batch: null,
    ...change,
  })) as HistoryEntry[]
  return { ...createSampleYear(), history }
}

type Line = VoucherSnapshot['lines'][number]

function side(accountId: string, accountName: string, amount: number, sub: { id: string; name: string } | null = null): VoucherEntry {
  return { accountId, accountName, subAccountId: sub?.id ?? null, subAccountName: sub?.name ?? null, amount }
}

const NO_ACCOUNT = (amount: number): DraftVoucherEntry => ({ accountId: null, accountName: null, subAccountId: null, subAccountName: null, amount })
const BANK_A = { id: SUB_ACCOUNT.bankA, name: 'A銀行' }

const line = (debit: Line['debit'], credit: Line['credit'], text: string): Line => ({ debit, credit, text })

function snapshot(date: string | null, lines: Line[], flags: Partial<Pick<VoucherSnapshot, 'draft' | 'closing'>> = {}): VoucherSnapshot {
  return { date, closing: false, draft: false, enteredAt: '2024-01-21T10:02:11+09:00', businessPercent: null, lines, ...flags }
}

const edit = (no: number, before: VoucherSnapshot, after: VoucherSnapshot): Change => ({ target: 'voucher', action: 'edit', id: GONE_ID, no, before, after })
const remove = (no: number, before: VoucherSnapshot): Change => ({ target: 'voucher', action: 'delete', id: GONE_ID, no, before, after: null })
const restore = (no: number, after: VoucherSnapshot): Change => ({ target: 'voucher', action: 'restore', id: RENT_ID, no, before: null, after })

// 書き出す CSV（画面と同じく、見出しの行と、絞り込んだ行。行の区切りは CRLF、BOM は付けない）
function csvOf(year: YearFile): string {
  return buildCsv(buildHistoryCsvRows(buildHistoryRows(year, ALL)), CRLF)
}

// 履歴1件だけの CSV の、見出しのあとの行
function onlyCsvRow(change: Change): string {
  const csv = csvOf(yearWith(change))
  expect(csv.startsWith(HEADER)).toBe(true)
  return csv.slice(HEADER.length)
}

// 履歴1件だけの CSV の、見出しのあとの行の値（buildCsv で囲む前）
function onlyCells(change: Change): readonly (string | number)[] {
  const rows = buildHistoryCsvRows(buildHistoryRows(yearWith(change), ALL))
  expect(rows).toHaveLength(2)
  return rows[1]
}

const CASH = (amount: number) => side(ACCOUNT.cash, '現金', amount)
const SUPPLIES = (amount: number) => side(ACCOUNT.supplies, '消耗品費', amount)
const MEETING = snapshot('2024-01-22', [line(SUPPLIES(3300), CASH(3300), '打ち合わせ')])
const MEETING_DRAFT = snapshot('2024-01-22', [line(NO_ACCOUNT(3300), CASH(3300), '打ち合わせ')], { draft: true })
const PENS = snapshot('2024-01-08', [line(SUPPLIES(1280), CASH(1280), '文房具')])

describe('種類と方法の言葉（5.10 の表）', () => {
  it('7つの種類を、表の言葉にする', () => {
    const year = yearWith(
      edit(8, MEETING, MEETING_DRAFT),
      remove(8, MEETING_DRAFT),
      restore(2, PENS),
      { target: 'opening', action: 'edit', id: ACCOUNT.cash, no: null, before: { name: '現金', opening: 0 }, after: { name: '現金', opening: 1000 } },
      { target: 'account', action: 'edit', id: ACCOUNT.cash, no: null, before: { name: '現金' }, after: { name: '架空の現金' } },
      { target: 'year', action: 'close', id: null, no: null, before: null, after: null },
      { target: 'year', action: 'reopen', id: null, no: null, before: null, after: null },
    )

    expect(buildHistoryRows(year, ALL).map(historyKindText)).toEqual(['確定の解除', '年度の確定', '名前の変更', '開始残高', '復元', '削除', '訂正'])
  })

  it.each<[HistoryCause, string]>([
    ['input', '入力'],
    ['undo', '取り消し'],
    ['redo', 'やり直し'],
    ['auto', '自動'],
    ['restoreBackup', 'バックアップ'],
    ['import', '取り込み'],
    ['conflict', '上書き'],
  ])('方法 %s は「%s」', (cause, text) => {
    expect(historyCauseText(cause)).toBe(text)
  })
})

describe('操作した日時', () => {
  it.each([
    ['2026-01-09T09:40:00+09:00', '2026/1/9 9:40'],
    ['2026-12-10T14:05:59+09:00', '2026/12/10 14:05'],
    ['2027-01-05T00:03:00+09:00', '2027/1/5 0:03'],
  ])('画面では %s を %s にする（月・日・時は0で埋めない）', (at, text) => {
    expect(formatHistoryDateTime(at)).toBe(text)
  })

  it.each([
    ['2026-01-09T09:40:00+09:00', '2026/01/09 9:40'],
    ['2026-12-10T14:05:59+09:00', '2026/12/10 14:05'],
  ])('CSV では日付の部分を 5.6 の形にして、%s を %s にする', (at, text) => {
    expect(formatHistoryCsvDateTime(at)).toBe(text)
  })
})

describe('番号の欄の読み方（order「人が決めたこと」4）', () => {
  it.each(['', ' ', '\u3000', ' \u3000 '])('空か空白だけ（「%s」）なら、番号で絞り込まない', (input) => {
    expect(readHistoryNoInput(input)).toEqual({ type: 'none' })
  })

  it.each([
    ['8', 8],
    ['12', 12],
    ['８', 8],
    ['１２', 12],
    [' 12 ', 12],
    ['\u3000１２\u3000', 12],
  ])('「%s」は番号 %s として読む（前後の空白は除き、全角数字は半角に直す）', (input, no) => {
    expect(readHistoryNoInput(input)).toEqual({ type: 'no', no })
  })

  it.each(['abc', '1.5', '-1', '1a', '八', '1 2'])('数字として読めない %s は、どの番号にも合わないものとする', (input) => {
    expect(readHistoryNoInput(input)).toEqual({ type: 'unreadable' })
  })
})

describe('CSV（5.10、5.6「CSV の書き出し」、order「人が決めたこと」3）', () => {
  it('はじめの行は、5.10 の6つの列の名前', () => {
    expect(csvOf(yearWith())).toBe(HEADER)
  })

  it('入力途中に戻した伝票の訂正: 1行の中は半角スペース、日付に年、札は日付の後ろ、金額はカンマ無し、セルの中の改行は LF', () => {
    expect(onlyCsvRow(edit(8, MEETING, MEETING_DRAFT))).toBe(
      `${AT_CSV},8,訂正,入力,` +
        '"2024/01/22 打ち合わせ\n借方 消耗品費 3300\n貸方 現金 3300",' +
        '"2024/01/22 入力途中 打ち合わせ\n借方 （なし） 3300\n貸方 現金 3300"\r\n',
    )
  })

  it('削除: 金額にカンマが入らず、セルの中に CR が入らない。無い側は「（なし）」', () => {
    const cells = onlyCells(remove(3, PENS))

    expect(cells.map(String)).toEqual([AT_CSV, '3', '削除', '入力', '2024/01/08 文房具\n借方 消耗品費 1280\n貸方 現金 1280', '（なし）'])
    expect(String(cells[4])).not.toContain('1,280')
    expect(String(cells[4])).not.toContain('\r')
  })

  it('復元: 変更前が「（なし）」', () => {
    expect(onlyCells(restore(3, PENS)).slice(4).map(String)).toEqual(['（なし）', '2024/01/08 文房具\n借方 消耗品費 1280\n貸方 現金 1280'])
  })

  it('行が2つ以上ある伝票: 日付の行 → 借方を伝票の行の順に全部 → 貸方。2行目より後の摘要は、その行の科目名の後ろに添える', () => {
    // 見本の帳簿の no2 と同じ中身（2行目は借方だけ、3行目は貸方だけで摘要が無い）
    const rent = snapshot('2024-02-29', [
      line(side(ACCOUNT.rent, '地代家賃', 70000), side(ACCOUNT.ordinaryDeposit, '普通預金', 70000, BANK_A), '家賃'),
      line(SUPPLIES(3300), null, '文房具'),
      line(null, CASH(3300), ''),
    ])

    expect(String(onlyCells(restore(2, rent))[5])).toBe(
      ['2024/02/29 家賃', '借方 地代家賃 70000', '借方 消耗品費（文房具） 3300', '貸方 普通預金 / A銀行 70000', '貸方 現金 3300'].join('\n'),
    )
  })

  it('2行目より後の摘要は、1行目と同じなら添えない。貸方だけの行では、貸方の科目名の後ろに添える', () => {
    const fee = snapshot('2024-03-25', [
      line(side(ACCOUNT.rent, '地代家賃', 5000), side(ACCOUNT.ordinaryDeposit, '普通預金', 5000, BANK_A), '家賃'),
      line(SUPPLIES(100), null, '家賃'),
      line(null, CASH(100), '振込手数料'),
    ])

    expect(String(onlyCells(restore(2, fee))[5])).toBe(
      ['2024/03/25 家賃', '借方 地代家賃 5000', '借方 消耗品費 100', '貸方 普通預金 / A銀行 5000', '貸方 現金（振込手数料） 100'].join('\n'),
    )
  })

  it('決算整理の伝票は、日付の後ろに「決算整理」と書く', () => {
    const depreciation = snapshot('2024-12-31', [line(side(ACCOUNT.depreciation, '減価償却費', 60000), side(ACCOUNT.equipment, '工具器具備品', 60000), 'ノートパソコン')], {
      closing: true,
    })

    expect(String(onlyCells(restore(8, depreciation))[5])).toBe('2024/12/31 決算整理 ノートパソコン\n借方 減価償却費 60000\n貸方 工具器具備品 60000')
  })

  it('開始残高は名前と金額、名前の変更は名前だけ。補助科目は「親 / 名前」。番号は空', () => {
    const opening = onlyCells({
      target: 'opening',
      action: 'edit',
      id: SUB_ACCOUNT.bankA,
      no: null,
      before: { name: 'A銀行', opening: 800000 },
      after: { name: 'A銀行', opening: 900000 },
    })
    const rename = onlyCells({ target: 'account', action: 'edit', id: SUB_ACCOUNT.bankA, no: null, before: { name: 'A銀行' }, after: { name: '架空の銀行' } })

    expect(opening.map(String)).toEqual([AT_CSV, '', '開始残高', '入力', '普通預金 / A銀行 800000', '普通預金 / A銀行 900000'])
    expect(rename.map(String)).toEqual([AT_CSV, '', '名前の変更', '入力', '普通預金 / A銀行', '普通預金 / 架空の銀行'])
  })

  it.each([
    ['close', '年度の確定'],
    ['reopen', '確定の解除'],
  ] as const)('年度の %s は、番号・変更前・変更後が空', (action, kind) => {
    expect(onlyCsvRow({ target: 'year', action, id: null, no: null, before: null, after: null, cause: 'auto' })).toBe(`${AT_CSV},,${kind},自動,,\r\n`)
  })

  it('画面と同じく、新しい操作を上に並べる', () => {
    const csv = csvOf(yearWith(remove(3, PENS), { ...restore(3, PENS), at: '2024-12-06T09:05:00+09:00', cause: 'undo' }))

    expect(csv.split('\r\n').map((row) => row.split(',').slice(0, 4).join(','))).toEqual([
      '操作した日時,番号,種類,方法',
      '2024/12/06 9:05,3,復元,取り消し',
      `${AT_CSV},3,削除,入力`,
      '',
    ])
  })
})

describe('借方も貸方も無く、摘要だけが入った行（入力途中の伝票）', () => {
  const FIRST = line(NO_ACCOUNT(1000), CASH(1000), '架空の打ち合わせ')
  const draft = (...lines: Line[]) => snapshot('2024-01-22', lines, { draft: true })

  function onlyContent(change: Change) {
    const rows = buildHistoryRows(yearWith(change), ALL)
    expect(rows).toHaveLength(1)
    return historyContentLines(rows[0])
  }

  it('2行目より後の摘要だけの行は、見出し・金額を付けずに、貸方の行のあとに「（摘要）」だけを出す。足した行なので太字にする', () => {
    const { before, after } = onlyContent(edit(8, draft(FIRST), draft(FIRST, line(null, null, '架空のメモ'))))

    expect(before).toHaveLength(3)
    expect(after).toHaveLength(4)
    expect(after[2].heading).toEqual({ type: 'side', text: '貸方' })
    expect(after[3]).toEqual({ heading: null, tags: [], name: [{ text: '（架空のメモ）', isChanged: true }], amount: null })
  })

  it('摘要が変わっていなければ、太字にしない', () => {
    const memo = line(null, null, '架空のメモ')
    const { before, after } = onlyContent(edit(8, draft(FIRST, memo), draft(line(NO_ACCOUNT(2000), CASH(2000), '架空の打ち合わせ'), memo)))

    expect(before[3]).toEqual({ heading: null, tags: [], name: [{ text: '（架空のメモ）', isChanged: false }], amount: null })
    expect(after[3]).toEqual({ heading: null, tags: [], name: [{ text: '（架空のメモ）', isChanged: false }], amount: null })
  })

  it('摘要だけの行が2つ以上あれば、借方・貸方の行のあとに、伝票の行の順に並べる', () => {
    const { after } = onlyContent(
      restore(8, draft(FIRST, line(null, null, '架空のメモA'), line(SUPPLIES(500), null, ''), line(null, null, '架空のメモB'), line(null, CASH(500), ''))),
    )

    expect(after.map((contentLine) => contentLine.name.map((part) => part.text).join(''))).toEqual([
      '架空の打ち合わせ',
      '（なし）',
      '消耗品費',
      '現金',
      '現金',
      '（架空のメモA）',
      '（架空のメモB）',
    ])
  })

  it('CSV のセルでも、貸方の行のあとに LF で区切って「（摘要）」だけを入れる', () => {
    const cells = onlyCells(edit(8, draft(FIRST), draft(FIRST, line(null, null, '架空のメモ'))))

    expect(String(cells[4])).toBe('2024/01/22 入力途中 架空の打ち合わせ\n借方 （なし） 1000\n貸方 現金 1000')
    expect(String(cells[5])).toBe('2024/01/22 入力途中 架空の打ち合わせ\n借方 （なし） 1000\n貸方 現金 1000\n（架空のメモ）')
  })

  it.each([
    ['空', ''],
    ['1行目と同じ', '架空の打ち合わせ'],
  ])('摘要が%sの行は、摘要だけの行として出さない', (_, text) => {
    const { after } = onlyContent(restore(8, draft(FIRST, line(null, null, text))))

    expect(after.map((contentLine) => contentLine.heading?.type ?? null)).toEqual(['date', 'side', 'side'])
  })

  it('1行目が摘要だけの行なら、摘要は日付の行に出し、ほかの行は足さない', () => {
    const { after } = onlyContent(restore(8, draft(line(null, null, '架空のメモ'), line(NO_ACCOUNT(1000), CASH(1000), ''))))

    expect(after).toHaveLength(3)
    expect(after[0].name).toEqual([{ text: '架空のメモ', isChanged: false }])
    expect(after.map((contentLine) => contentLine.heading?.type ?? null)).toEqual(['date', 'side', 'side'])
  })
})

describe('CSV の値の囲み', () => {
  it('カンマ・引用符を含む摘要のセルは " で囲み、中の " は "" にし、セルの中の改行は残す', () => {
    const quoted = snapshot('2024-01-22', [line(SUPPLIES(3300), CASH(3300), '打ち合わせ,"A社"')])

    expect(onlyCsvRow(remove(8, quoted))).toBe(`${AT_CSV},8,削除,入力,"2024/01/22 打ち合わせ,""A社""\n借方 消耗品費 3300\n貸方 現金 3300",（なし）\r\n`)
  })

  it('区切りの文字を含まない値（種類・方法・番号）は囲まない', () => {
    const row = onlyCsvRow(edit(8, MEETING, MEETING_DRAFT))

    expect(row.startsWith(`${AT_CSV},8,訂正,入力,"`)).toBe(true)
  })
})
