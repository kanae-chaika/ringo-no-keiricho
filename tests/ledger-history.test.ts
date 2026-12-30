import { describe, expect, it } from 'vitest'
import { reopenYear } from '@core/closing'
import { commitYearChange } from '@core/ledger'
import { HISTORY_CAUSES } from '@core/model'
import type { HistoryEntry, YearFile } from '@core/model'
import { asClosedYear } from './fixtures/closedYear'
import { accountByName, createInputYear, editAccount, subAccount } from './fixtures/inputBook'

// 保存形式.md 4.1（伝票番号）・4.3（記帳日）・4.7（訂正・削除の履歴）、要件定義.md 4章・5.10。
// 開いている帳簿を置き換える所が呼ぶ計算。置き換える前の帳簿（before）と、置き換えようとする内容（proposed）を比べて、
// 伝票番号・記帳日・lastVoucherNo・履歴を入れたその年の帳簿のファイルを返す。

const AT = '2026-03-02T10:15:00+09:00'
const DEVICE_ID = 'd_4h8s2k9w1m3p'
const ENTERED_AT = '2026-01-21T10:02:11+09:00'
const CREATED_AT = '2026-01-21T10:00:00+09:00'

type Cause = HistoryEntry['cause']
type Proposed = Parameters<typeof commitYearChange>[1]

// 伝票の形（版2）。画面から来たばかりの確定した伝票は、番号と記帳日がまだ null。
type TestVoucher = {
  id: string
  no: number | null
  date: string | null
  closing: boolean
  kind: 'cashbook'
  draft: boolean
  origin: null
  lines: { debit: TestEntry; credit: TestEntry; text: string }[]
  createdAt: string
  updatedAt: string
  enteredAt: string | null
  businessPercent: number | null
}

type TestEntry = { accountId: string | null; accountName: string | null; subAccountId: null; subAccountName: null; amount: number | null }

const cash = (amount: number | null): TestEntry => ({ accountId: 'k_001', accountName: '現金', subAccountId: null, subAccountName: null, amount })
const sales = (amount: number): TestEntry => ({ accountId: 'k_062', accountName: '売上高', subAccountId: null, subAccountName: null, amount })
const noAccount = (amount: number | null): TestEntry => ({ accountId: null, accountName: null, subAccountId: null, subAccountName: null, amount })

// 帳簿に入っている、確定した伝票（現金の収入）
function entered(id: string, no: number, amount: number, text: string): TestVoucher {
  return {
    id,
    no,
    date: '2026-01-20',
    closing: false,
    kind: 'cashbook',
    draft: false,
    origin: null,
    lines: [{ debit: cash(amount), credit: sales(amount), text }],
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    enteredAt: ENTERED_AT,
    businessPercent: null,
  }
}

// 画面から来たばかりの、そろった伝票。番号と記帳日は、置き換える所で入る。
function arriving(id: string, amount: number, text: string): TestVoucher {
  return { ...entered(id, 0, amount, text), no: null, enteredAt: null }
}

// 一度も帳簿に入っていない、入力途中の伝票（相手科目なし）
function draft(id: string, text: string): TestVoucher {
  return { ...arriving(id, 0, text), draft: true, lines: [{ debit: cash(null), credit: noAccount(null), text }] }
}

// 履歴の before・after に入る、伝票の中身（4.7 の表）
function snapshot(voucher: TestVoucher) {
  const { date, closing, draft: isDraft, enteredAt, businessPercent, lines } = voucher
  return { date, closing, draft: isDraft, enteredAt, businessPercent, lines }
}

type YearOverrides = { lastVoucherNo?: number; history?: HistoryEntry[] }

// 型は実装が決めるので、形だけを作って渡す（確定していて番号が null の伝票は、置き換える所へ渡す途中の形）。
function withVouchers(year: YearFile, vouchers: readonly TestVoucher[], overrides: YearOverrides = {}): YearFile {
  return { ...year, ...overrides, vouchers } as unknown as YearFile
}

function commit(before: YearFile, proposed: YearFile, cause: Cause = 'input'): YearFile {
  return commitYearChange(before, proposed as Proposed, { at: AT, by: DEVICE_ID, cause, voucherEditUnit: 'voucher', newBatchId: () => 'h_aaaaaaaaaaa1' })
}

function voucherOf(year: YearFile, id: string) {
  const found = year.vouchers.find((voucher) => voucher.id === id)
  if (found === undefined) throw new Error(`伝票 ${id} がない`)
  return found
}

// すでにある履歴の1件（no 9 の伝票の削除）
function existingEntry(seq: number): HistoryEntry {
  const voucher = entered('v_aaaaaaaaaaa9', 9, 100, '前に消した伝票')
  return {
    seq,
    at: '2026-02-01T09:00:00+09:00',
    by: DEVICE_ID,
    target: 'voucher',
    action: 'delete',
    cause: 'input',
    batch: null,
    id: voucher.id,
    no: 9,
    before: snapshot(voucher),
    after: null,
  } as HistoryEntry
}

const X = 'v_aaaaaaaaaaa1'
const Y = 'v_aaaaaaaaaaa2'
const Z = 'v_aaaaaaaaaaa3'

describe('伝票番号と記帳日', () => {
  it('帳簿に初めて入る伝票に、lastVoucherNo の次の番号と、その時点の日時が入る。履歴には書かない', () => {
    const before = createInputYear()

    const result = commit(before, withVouchers(before, [arriving(X, 5000, '架空の売上')]))

    expect(voucherOf(result, X)).toMatchObject({ no: 1, enteredAt: AT, draft: false })
    expect(result.lastVoucherNo).toBe(1)
    expect(result.history).toEqual([])
  })

  it('番号は、今ある番号のいちばん大きいものの次ではなく、lastVoucherNo の次になる', () => {
    // 伝票の番号は 1 と 2。使い終えた番号は 7 まで。
    const before = withVouchers(createInputYear(), [entered(X, 1, 5000, '一'), entered(Y, 2, 3000, '二')], { lastVoucherNo: 7 })

    const result = commit(before, withVouchers(before, [entered(X, 1, 5000, '一'), entered(Y, 2, 3000, '二'), arriving(Z, 800, '三')]))

    expect(voucherOf(result, Z).no).toBe(8)
    expect(result.lastVoucherNo).toBe(8)
  })

  it('伝票を消しても lastVoucherNo は減らず、次の伝票に、消した伝票の番号を使わない', () => {
    const all = [entered(X, 1, 5000, '一'), entered(Y, 2, 3000, '二'), entered(Z, 3, 800, '三')]
    const before = withVouchers(createInputYear(), all, { lastVoucherNo: 3 })

    const deleted = commit(before, withVouchers(before, [all[0], all[1]]))
    const added = commit(deleted, withVouchers(deleted, [all[0], all[1], arriving('v_aaaaaaaaaaa4', 900, '四')]))

    expect(deleted.lastVoucherNo).toBe(3)
    expect(voucherOf(added, 'v_aaaaaaaaaaa4').no).toBe(4)
    expect(added.lastVoucherNo).toBe(4)
  })

  it('入力途中の伝票には番号も記帳日も付けず、lastVoucherNo も進めない。次のそろった伝票が、次の番号を使う', () => {
    const before = withVouchers(createInputYear(), [], { lastVoucherNo: 4 })

    const withDraft = commit(before, withVouchers(before, [draft(X, '架空の途中')]))
    const withBoth = commit(withDraft, withVouchers(withDraft, [draft(X, '架空の途中'), arriving(Y, 3000, '架空の売上')]))

    expect(voucherOf(withDraft, X)).toMatchObject({ no: null, enteredAt: null, draft: true })
    expect(withDraft.lastVoucherNo).toBe(4)
    expect(voucherOf(withBoth, X)).toMatchObject({ no: null, enteredAt: null })
    expect(voucherOf(withBoth, Y)).toMatchObject({ no: 5, enteredAt: AT })
  })

  it('入力途中だった伝票がそろうと、その時点で番号と記帳日が入る。履歴には書かない', () => {
    const before = withVouchers(createInputYear(), [draft(X, '架空の売上')], { lastVoucherNo: 2 })

    const result = commit(before, withVouchers(before, [arriving(X, 5000, '架空の売上')]))

    expect(voucherOf(result, X)).toMatchObject({ no: 3, enteredAt: AT, draft: false })
    expect(result.lastVoucherNo).toBe(3)
    expect(result.history).toEqual([])
  })

  // バックアップに戻すとき（restoreBackup）のほかは、置き換える内容の lastVoucherNo が大きくても、置き換える前の帳簿の lastVoucherNo で止める
  it.each(HISTORY_CAUSES.filter((cause) => cause !== 'restoreBackup'))(
    'lastVoucherNo より大きい番号の伝票は、開けない帳簿になるので、入れずに失敗する（%s。置き換える内容の lastVoucherNo が大きくても止める）',
    (cause) => {
      const before = withVouchers(createInputYear(), [entered(X, 1, 5000, '一')], { lastVoucherNo: 1 })
      const proposed = withVouchers(before, [entered(X, 1, 5000, '一'), entered(Y, 2, 3000, '二')], { lastVoucherNo: 2 })

      expect(() => commit(before, proposed, cause)).toThrow('最後に使った番号 1 より大きい')
    },
  )

  it('変わらない伝票は、作り直さずに同じ値のまま残す', () => {
    const before = withVouchers(createInputYear(), [entered(X, 1, 5000, '一')], { lastVoucherNo: 1 })

    const result = commit(before, { ...before, vouchers: [...before.vouchers, arriving(Y, 3000, '二')] } as unknown as YearFile)

    expect(voucherOf(result, X)).toBe(voucherOf(before, X))
  })

  it('渡した帳簿の値を書き換えない', () => {
    const before = withVouchers(createInputYear(), [entered(X, 1, 5000, '一')], { lastVoucherNo: 1 })
    const proposed = withVouchers(before, [entered(X, 1, 900, '一'), arriving(Y, 3000, '二')])
    const beforeCopy = structuredClone(before)
    const proposedCopy = structuredClone(proposed)

    commit(before, proposed)

    expect(before).toEqual(beforeCopy)
    expect(proposed).toEqual(proposedCopy)
  })
})

describe('伝票の履歴', () => {
  it('帳簿に入っている伝票を訂正すると、訂正の前と後を1件書く。番号と記帳日は変わらない', () => {
    const original = entered(X, 1, 5000, '架空の売上')
    const edited = { ...entered(X, 1, 900, '架空の売上'), date: '2026-01-21', updatedAt: AT }
    const before = withVouchers(createInputYear(), [original], { lastVoucherNo: 1 })

    const result = commit(before, withVouchers(before, [edited]))

    expect(result.history).toEqual([
      {
        seq: 1,
        at: AT,
        by: DEVICE_ID,
        target: 'voucher',
        action: 'edit',
        cause: 'input',
        batch: null,
        id: X,
        no: 1,
        before: snapshot(original),
        after: snapshot(edited),
      },
    ])
    expect(voucherOf(result, X)).toMatchObject({ no: 1, enteredAt: ENTERED_AT })
    expect(result.lastVoucherNo).toBe(1)
  })

  it('帳簿に入っている伝票を消すと、削除を1件書く（after は null）', () => {
    const original = entered(X, 1, 5000, '架空の売上')
    const before = withVouchers(createInputYear(), [original], { lastVoucherNo: 1 })

    const result = commit(before, withVouchers(before, []), 'redo')

    expect(result.history).toEqual([
      { seq: 1, at: AT, by: DEVICE_ID, target: 'voucher', action: 'delete', cause: 'redo', batch: null, id: X, no: 1, before: snapshot(original), after: null },
    ])
  })

  it('消した伝票が戻ると、restore を1件書く（before は null）。番号と記帳日は元のままで、lastVoucherNo は進まない', () => {
    const original = entered(X, 5, 5000, '架空の売上')
    const before = withVouchers(createInputYear(), [], { lastVoucherNo: 5 })

    const result = commit(before, withVouchers(before, [original]), 'undo')

    expect(result.history).toEqual([
      { seq: 1, at: AT, by: DEVICE_ID, target: 'voucher', action: 'restore', cause: 'undo', batch: null, id: X, no: 5, before: null, after: snapshot(original) },
    ])
    expect(voucherOf(result, X)).toMatchObject({ no: 5, enteredAt: ENTERED_AT })
    expect(result.lastVoucherNo).toBe(5)
  })

  it('帳簿に入っていた伝票が入力途中に戻ると、edit を1件書き（after.draft が真）、番号と記帳日はそのまま残る', () => {
    const original = entered(X, 1, 5000, '架空の売上')
    const backToDraft: TestVoucher = { ...original, draft: true, lines: [{ debit: cash(5000), credit: noAccount(5000), text: '架空の売上' }] }
    const before = withVouchers(createInputYear(), [original], { lastVoucherNo: 1 })

    const result = commit(before, withVouchers(before, [backToDraft]))

    expect(result.history).toHaveLength(1)
    expect(result.history[0]).toMatchObject({ target: 'voucher', action: 'edit', id: X, no: 1, before: { draft: false }, after: { draft: true, enteredAt: ENTERED_AT } })
    expect(voucherOf(result, X)).toMatchObject({ draft: true, no: 1, enteredAt: ENTERED_AT })
  })

  it('置き換える内容の伝票に番号と記帳日が無くても、帳簿に入っている同じ伝票の番号と記帳日を引き継ぐ', () => {
    // 取り消しで、帳簿に入る前（入力途中）の写しへ戻るとき。写しの伝票には、番号も記帳日も無い。
    const original = entered(X, 1, 5000, '架空の売上')
    const before = withVouchers(createInputYear(), [original], { lastVoucherNo: 1 })

    const result = commit(before, withVouchers(before, [draft(X, '架空の売上')]), 'undo')

    expect(voucherOf(result, X)).toMatchObject({ draft: true, no: 1, enteredAt: ENTERED_AT })
    expect(result.history).toHaveLength(1)
    expect(result.history[0]).toMatchObject({ action: 'edit', cause: 'undo', id: X, no: 1, after: { draft: true, enteredAt: ENTERED_AT } })
    expect(result.lastVoucherNo).toBe(1)
  })

  it('消えている伝票が、番号と記帳日の無い内容で戻るときは、履歴に残っている番号と記帳日を引き継ぐ', () => {
    // no 1 で帳簿に入り、消された伝票。やり直しで、帳簿に入る前（入力途中）の写しが戻る。
    const original = entered(X, 1, 5000, '架空の売上')
    const deletion = { ...existingEntry(1), id: X, no: 1, before: snapshot(original) } as HistoryEntry
    const before = withVouchers(createInputYear(), [], { lastVoucherNo: 1, history: [deletion] })

    const result = commit(before, withVouchers(before, [draft(X, '架空の売上')]), 'redo')

    expect(voucherOf(result, X)).toMatchObject({ draft: true, no: 1, enteredAt: ENTERED_AT })
    expect(result.history).toHaveLength(2)
    expect(result.history[1]).toMatchObject({ seq: 2, action: 'restore', cause: 'redo', id: X, no: 1, before: null, after: { draft: true, enteredAt: ENTERED_AT } })
    expect(result.lastVoucherNo).toBe(1)
  })

  it('一度も帳簿に入っていない伝票は、書き直しても消しても書かない', () => {
    const before = withVouchers(createInputYear(), [draft(X, '架空の途中')])

    const rewritten = commit(before, withVouchers(before, [{ ...draft(X, '書き直した途中'), date: null }]))
    const deleted = commit(rewritten, withVouchers(rewritten, []))

    expect(rewritten.history).toEqual([])
    expect(deleted.history).toEqual([])
    expect(deleted.lastVoucherNo).toBe(0)
  })

  it('中身が変わっていなければ書かない（最後に変えた日時だけが違う）', () => {
    const original = entered(X, 1, 5000, '架空の売上')
    const before = withVouchers(createInputYear(), [original], { lastVoucherNo: 1 })

    const result = commit(before, withVouchers(before, [{ ...original, updatedAt: AT }]))

    expect(result.history).toEqual([])
  })

  it('seq は今ある履歴の続きになり、今ある履歴は変えない', () => {
    const original = entered(X, 1, 5000, '架空の売上')
    const history = [existingEntry(1), existingEntry(2)]
    const before = withVouchers(createInputYear(), [original], { lastVoucherNo: 9, history })

    const result = commit(before, withVouchers(before, []))

    expect(result.history).toHaveLength(3)
    expect(result.history.slice(0, 2)).toEqual(history)
    expect(result.history[2]).toMatchObject({ seq: 3, action: 'delete', id: X })
  })

  it('1回で2件以上変わったときは、同じ batch を付け、seq は1つずつ進む', () => {
    const before = withVouchers(createInputYear(), [entered(X, 1, 5000, '一'), entered(Y, 2, 3000, '二')], { lastVoucherNo: 2 })

    const result = commit(before, withVouchers(before, []))

    expect(result.history.map((entry) => entry.seq)).toEqual([1, 2])
    expect(result.history.map((entry) => entry.id).sort()).toEqual([X, Y])
    expect(typeof result.history[0].batch).toBe('string')
    expect(result.history[1].batch).toBe(result.history[0].batch)
  })

  it('置き換える内容が持つ history と lastVoucherNo は使わず、置き換える前の帳簿のものに足す（巻き戻さない）', () => {
    // 取り消しで戻す写しは、履歴が空で lastVoucherNo が小さい、前の時点のもの。
    const original = entered(X, 1, 5000, '架空の売上')
    const history = [existingEntry(1), existingEntry(2)]
    const before = withVouchers(createInputYear(), [original], { lastVoucherNo: 9, history })
    const staleSnapshot = withVouchers(before, [], { lastVoucherNo: 0, history: [] })

    const result = commit(before, staleSnapshot, 'undo')

    expect(result.lastVoucherNo).toBe(9)
    expect(result.history).toHaveLength(3)
    expect(result.history.slice(0, 2)).toEqual(history)
    expect(result.history[2]).toMatchObject({ seq: 3, action: 'delete', cause: 'undo', id: X })
  })
})

// バックアップに戻すとき（cause が restoreBackup）。置き換える内容は、バックアップの内容（伝票と lastVoucherNo はバックアップのもの）。
// その年の帳簿のファイルが古いものと入れ替わったあと、新しいバックアップに戻せるよう、今の lastVoucherNo より大きい番号の伝票も受け入れる（保存形式.md 6章）
describe('バックアップに戻すときの伝票番号', () => {
  function restore(before: YearFile, backup: YearFile): YearFile {
    return commit(before, backup, 'restoreBackup')
  }

  it('今の lastVoucherNo より大きい番号の伝票を持つバックアップに戻せ、lastVoucherNo はバックアップの値になる。伝票の番号はそのまま残る', () => {
    const before = withVouchers(createInputYear(), [entered(X, 1, 5000, '一'), entered(Y, 2, 3000, '二')], { lastVoucherNo: 2 })
    const backup = withVouchers(before, [entered(X, 1, 5000, '一'), entered(Y, 2, 3000, '二'), entered(Z, 3, 800, '三')], { lastVoucherNo: 3 })

    const result = restore(before, backup)

    expect(result.lastVoucherNo).toBe(3)
    expect(result.vouchers.map((voucher) => [voucher.id, voucher.no])).toEqual([
      [X, 1],
      [Y, 2],
      [Z, 3],
    ])
  })

  it('lastVoucherNo は、今の値とバックアップの値の大きい方。バックアップの伝票の最大の番号ではなく、バックアップの lastVoucherNo を使う', () => {
    // バックアップでは、4番の伝票を消したあと（lastVoucherNo は 4 のまま）
    const before = withVouchers(createInputYear(), [entered(X, 1, 5000, '一')], { lastVoucherNo: 2 })
    const backup = withVouchers(before, [entered(X, 1, 5000, '一'), entered(Z, 3, 800, '三')], { lastVoucherNo: 4 })

    expect(restore(before, backup).lastVoucherNo).toBe(4)
  })

  it('バックアップの lastVoucherNo が今の値より小さいときは、今の値のまま（小さくしない）', () => {
    const before = withVouchers(createInputYear(), [entered(X, 1, 5000, '一'), entered(Y, 5, 3000, '五')], { lastVoucherNo: 5 })
    const backup = withVouchers(before, [entered(X, 1, 5000, '一'), entered(Z, 3, 800, '三')], { lastVoucherNo: 3 })

    expect(restore(before, backup).lastVoucherNo).toBe(5)
  })

  it('戻したあとに帳簿に入る伝票は、大きい方の次の番号になる', () => {
    const before = withVouchers(createInputYear(), [entered(X, 1, 5000, '一'), entered(Y, 2, 3000, '二')], { lastVoucherNo: 2 })
    const backup = withVouchers(before, [entered(X, 1, 5000, '一'), entered(Y, 2, 3000, '二'), entered(Z, 3, 800, '三')], { lastVoucherNo: 3 })
    const restored = restore(before, backup)
    const W = 'v_aaaaaaaaaaa4'

    const added = commit(restored, withVouchers(restored, [...(restored.vouchers as unknown as TestVoucher[]), arriving(W, 900, '四')]))

    expect(voucherOf(added, W)).toMatchObject({ no: 4, enteredAt: AT })
    expect(added.lastVoucherNo).toBe(4)
  })

  it('履歴は、バックアップの history を使わず、今の帳簿の history の後ろに、cause を restoreBackup として足す', () => {
    const history = [existingEntry(1), existingEntry(2)]
    const before = withVouchers(createInputYear(), [entered(X, 1, 5000, '一')], { lastVoucherNo: 9, history })
    const backup = withVouchers(before, [entered(X, 1, 5000, '一'), entered(Z, 10, 800, '十')], { lastVoucherNo: 10, history: [] })

    const result = restore(before, backup)

    expect(result.lastVoucherNo).toBe(10)
    expect(result.history.slice(0, 2)).toEqual(history)
    expect(result.history.slice(2)).toEqual([expect.objectContaining({ seq: 3, target: 'voucher', action: 'restore', cause: 'restoreBackup', id: Z, no: 10 })])
  })

  it('バックアップで入力途中の伝票が、今の帳簿の番号を引き継いでも、ほかの伝票の番号と重ならなければ戻せる', () => {
    // 今の帳簿では X が 3番。バックアップでは X は入力途中（番号なし）で、ほかに3番の伝票は無い
    const before = withVouchers(createInputYear(), [entered(Y, 1, 3000, '一'), entered(X, 3, 5000, '三')], { lastVoucherNo: 3 })
    const backup = withVouchers(before, [entered(Y, 1, 3000, '一'), draft(X, '架空の途中'), entered(Z, 4, 800, '四')], { lastVoucherNo: 4 })

    const result = restore(before, backup)

    expect(voucherOf(result, X)).toMatchObject({ no: 3, draft: true })
    expect(result.lastVoucherNo).toBe(4)
  })

  it('バックアップの入力途中の伝票が、今の帳簿でも入力途中なら、番号を付けずに戻せる', () => {
    const before = withVouchers(createInputYear(), [entered(Y, 1, 3000, '一'), draft(X, '架空の途中')], { lastVoucherNo: 1 })
    const backup = withVouchers(before, [entered(Y, 1, 3000, '一'), draft(X, '架空の途中'), entered(Z, 2, 800, '二')], { lastVoucherNo: 2 })

    const result = restore(before, backup)

    expect(voucherOf(result, X)).toMatchObject({ no: null, enteredAt: null, draft: true })
    expect(result.lastVoucherNo).toBe(2)
    expect(result.history.filter((entry) => entry.target === 'voucher' && entry.id === X)).toEqual([])
  })

  it('今の帳簿で入力途中（一度も帳簿に入っていない）の伝票が、バックアップでは帳簿に入っていたときは、消した伝票が戻ったこととして履歴に足す', () => {
    const history = [existingEntry(1), existingEntry(2)]
    const before = withVouchers(createInputYear(), [entered(Y, 1, 3000, '一'), draft(X, '架空の途中')], { lastVoucherNo: 1, history })
    const backup = withVouchers(before, [entered(Y, 1, 3000, '一'), entered(X, 2, 5000, '二')], { lastVoucherNo: 2 })

    const result = restore(before, backup)

    expect(result.history.slice(0, 2)).toEqual(history)
    expect(result.history.slice(2)).toEqual([
      { seq: 3, at: AT, by: DEVICE_ID, target: 'voucher', action: 'restore', cause: 'restoreBackup', batch: null, id: X, no: 2, before: null, after: snapshot(entered(X, 2, 5000, '二')) },
    ])
  })

  it('引き継いだ番号が、バックアップのほかの伝票の番号と重なるときは、開けない帳簿になるので、戻さずに失敗する。渡した帳簿の値は変わらない', () => {
    // 今の帳簿では X が 3番。バックアップでは Z が 3番で、X は入力途中（番号なし）。戻すと X が 3番を引き継ぎ、Z と重なる
    const before = withVouchers(createInputYear(), [entered(Y, 1, 3000, '一'), entered(X, 3, 5000, '三')], { lastVoucherNo: 3 })
    const backup = withVouchers(before, [entered(Y, 1, 3000, '一'), draft(X, '架空の途中'), entered(Z, 3, 800, '三')], { lastVoucherNo: 3 })
    const beforeCopy = structuredClone(before)
    const backupCopy = structuredClone(backup)

    expect(() => restore(before, backup)).toThrow()

    expect(before).toEqual(beforeCopy)
    expect(backup).toEqual(backupCopy)
  })
})

// 足す勘定科目（現預金の区分）。初めからある普通預金の項目を写して、ID・名前・KANA・開始残高だけ変える
const NET_BANK_ID = 'a_aaaaaaaaaaa1'
const SUB_ID = 's_aaaaaaaaaaa1'

function netBank(opening: number) {
  return { ...accountByName(createInputYear(), '普通預金'), id: NET_BANK_ID, name: 'ネット銀行', kana: 'NETTOGINKOU', opening }
}

describe('開始残高・名前・年度の履歴', () => {
  it('勘定科目の開始残高を変えると、名前と開始残高の前と後を1件書く', () => {
    const before = createInputYear()
    const cashAccount = accountByName(before, '現金')

    const result = commit(before, editAccount(before, '現金', (account) => ({ ...account, opening: 50000 })))

    expect(result.history).toEqual([
      {
        seq: 1,
        at: AT,
        by: DEVICE_ID,
        target: 'opening',
        action: 'edit',
        cause: 'input',
        batch: null,
        id: cashAccount.id,
        no: null,
        before: { name: '現金', opening: 0 },
        after: { name: '現金', opening: 50000 },
      },
    ])
  })

  it('補助科目の開始残高を変えると、補助科目の ID で書く', () => {
    const SUB_ID = 's_aaaaaaaaaaa1'
    const before = editAccount(createInputYear(), '普通預金', (account) => ({ ...account, subAccounts: [subAccount(SUB_ID, 'A銀行', 'AGINKOU')] }))

    const result = commit(
      before,
      editAccount(before, '普通預金', (account) => ({ ...account, subAccounts: account.subAccounts.map((sub) => ({ ...sub, opening: 800 })) })),
    )

    expect(result.history).toHaveLength(1)
    expect(result.history[0]).toMatchObject({ target: 'opening', action: 'edit', id: SUB_ID, no: null, before: { opening: 0 }, after: { opening: 800 } })
  })

  it('勘定科目の名前を変えると、名前の前と後を1件書く', () => {
    const before = createInputYear()
    const supplies = accountByName(before, '消耗品費')

    const result = commit(before, editAccount(before, '消耗品費', (account) => ({ ...account, name: '架空の消耗品' })))

    expect(result.history).toEqual([
      {
        seq: 1,
        at: AT,
        by: DEVICE_ID,
        target: 'account',
        action: 'edit',
        cause: 'input',
        batch: null,
        id: supplies.id,
        no: null,
        before: { name: '消耗品費' },
        after: { name: '架空の消耗品' },
      },
    ])
  })

  it('補助科目の名前を変えると、補助科目の ID で、名前の前と後を1件書く', () => {
    const SUB_ID = 's_aaaaaaaaaaa1'
    const before = editAccount(createInputYear(), '普通預金', (account) => ({ ...account, subAccounts: [subAccount(SUB_ID, 'A銀行', 'AGINKOU')] }))

    const result = commit(
      before,
      editAccount(before, '普通預金', (account) => ({ ...account, subAccounts: account.subAccounts.map((sub) => ({ ...sub, name: 'C銀行' })) })),
    )

    expect(result.history).toHaveLength(1)
    expect(result.history[0]).toMatchObject({ target: 'account', action: 'edit', id: SUB_ID, no: null, before: { name: 'A銀行' }, after: { name: 'C銀行' } })
  })

  it('KANA・「表示」・並び順だけの変更は書かない', () => {
    const SUB_ID = 's_aaaaaaaaaaa1'
    const before = editAccount(createInputYear(), '普通預金', (account) => ({ ...account, subAccounts: [subAccount(SUB_ID, 'A銀行', 'AGINKOU')] }))
    const changed = editAccount(before, '普通預金', (account) => ({
      ...account,
      kana: 'FUTSUU',
      visible: false,
      subAccounts: account.subAccounts.map((sub) => ({ ...sub, kana: 'AGIN', visible: false })),
    }))

    const result = commit(before, { ...changed, accounts: [...changed.accounts].reverse() })

    expect(result.history).toEqual([])
  })

  it('開始残高のある勘定科目を足すと、無い側（前）を0円として、開始残高の変更を1件書く', () => {
    const before = createInputYear()
    const added = netBank(30000)

    const result = commit(before, { ...before, accounts: [...before.accounts, added] })

    expect(result.history).toEqual([
      {
        seq: 1,
        at: AT,
        by: DEVICE_ID,
        target: 'opening',
        action: 'edit',
        cause: 'input',
        batch: null,
        id: NET_BANK_ID,
        no: null,
        before: { name: 'ネット銀行', opening: 0 },
        after: { name: 'ネット銀行', opening: 30000 },
      },
    ])
  })

  it('開始残高のある勘定科目を消すと、無い側（後）を0円として、開始残高の変更を1件書く', () => {
    const base = createInputYear()
    const before = { ...base, accounts: [...base.accounts, netBank(30000)] }

    const result = commit(before, base)

    expect(result.history).toHaveLength(1)
    expect(result.history[0]).toMatchObject({
      target: 'opening',
      action: 'edit',
      cause: 'input',
      id: NET_BANK_ID,
      before: { name: 'ネット銀行', opening: 30000 },
      after: { name: 'ネット銀行', opening: 0 },
    })
  })

  it('開始残高が0円の勘定科目・補助科目を足した・消したときは書かない', () => {
    const base = createInputYear()
    const withZero = editAccount({ ...base, accounts: [...base.accounts, netBank(0)] }, '普通預金', (account) => ({
      ...account,
      subAccounts: [subAccount(SUB_ID, 'A銀行', 'AGINKOU')],
    }))

    expect(commit(base, withZero).history).toEqual([])
    expect(commit(withZero, base).history).toEqual([])
  })

  it('開始残高のある補助科目を足すと、補助科目の ID で、無い側を0円とした開始残高の変更を1件書く', () => {
    const before = createInputYear()
    // 勘定科目の開始残高は、補助科目の分を含む（保存形式.md 4.2）。勘定科目の変更は既にある決まりで別に1件書く
    const proposed = editAccount(before, '普通預金', (account) => ({
      ...account,
      opening: account.opening + 800,
      subAccounts: [{ ...subAccount(SUB_ID, 'A銀行', 'AGINKOU'), opening: 800 }],
    }))

    const result = commit(before, proposed)

    const ofSub = result.history.filter((entry) => entry.id === SUB_ID)
    expect(ofSub).toHaveLength(1)
    expect(ofSub[0]).toMatchObject({
      target: 'opening',
      action: 'edit',
      no: null,
      before: { name: 'A銀行', opening: 0 },
      after: { name: 'A銀行', opening: 800 },
    })
  })

  it('開始残高のある補助科目を消すと、補助科目の ID で、無い側を0円とした開始残高の変更を1件書く', () => {
    const base = createInputYear()
    const before = editAccount(base, '普通預金', (account) => ({
      ...account,
      opening: 800,
      subAccounts: [{ ...subAccount(SUB_ID, 'A銀行', 'AGINKOU'), opening: 800 }],
    }))
    const proposed = editAccount(before, '普通預金', (account) => ({ ...account, opening: 0, subAccounts: [] }))

    const result = commit(before, proposed)

    const ofSub = result.history.filter((entry) => entry.id === SUB_ID)
    expect(ofSub).toHaveLength(1)
    expect(ofSub[0]).toMatchObject({ target: 'opening', before: { name: 'A銀行', opening: 800 }, after: { name: 'A銀行', opening: 0 } })
  })

  it('足した勘定科目が取り消しで消えたときと、やり直しで戻ったときも、cause を付けて1件ずつ書く', () => {
    const base = createInputYear()
    const withBank = { ...base, accounts: [...base.accounts, netBank(30000)] }

    const undone = commit(withBank, base, 'undo')
    const redone = commit(undone, withBank, 'redo')

    expect(undone.history).toHaveLength(1)
    expect(undone.history[0]).toMatchObject({ target: 'opening', cause: 'undo', id: NET_BANK_ID, before: { opening: 30000 }, after: { opening: 0 } })
    expect(redone.history).toHaveLength(2)
    expect(redone.history[1]).toMatchObject({ seq: 2, target: 'opening', cause: 'redo', id: NET_BANK_ID, before: { opening: 0 }, after: { opening: 30000 } })
  })

  it('年度を確定すると close を1件書く（id・no・before・after は null）。確定を解除すると reopen を1件書く', () => {
    const before = createInputYear()
    const closedYear = asClosedYear(before, AT)

    const closed = commit(before, closedYear)
    const reopened = commit(closed, reopenYear(closed))

    expect(closed.history).toEqual([
      { seq: 1, at: AT, by: DEVICE_ID, target: 'year', action: 'close', cause: 'input', batch: null, id: null, no: null, before: null, after: null },
    ])
    expect(reopened.history).toHaveLength(2)
    expect(reopened.history[1]).toEqual({
      seq: 2,
      at: AT,
      by: DEVICE_ID,
      target: 'year',
      action: 'reopen',
      cause: 'input',
      batch: null,
      id: null,
      no: null,
      before: null,
      after: null,
    })
  })
})

// 確定した年度は、帳簿を置き換える所でも変えられない（order の AC2、要件定義.md 6章）。通すのは、確定の解除だけ。
describe('確定済みの年度への変更', () => {
  // 伝票が1件ある、確定済みの年度
  function closedYear(): YearFile {
    const before = withVouchers(createInputYear(), [entered(X, 1, 5000, '確定する前の売上')], { lastVoucherNo: 1 })
    return commit(before, asClosedYear(before, AT))
  }

  it('確定済みのまま伝票を足す変更は、断る', () => {
    const closed = closedYear()

    expect(() => commit(closed, withVouchers(closed, [...(closed.vouchers as unknown as TestVoucher[]), arriving(Y, 800, '確定したあとの売上')]))).toThrow()
  })

  it('確定済みのまま開始残高を変える変更は、断る', () => {
    const closed = closedYear()

    expect(() => commit(closed, editAccount(closed, '現金', (account) => ({ ...account, opening: account.opening + 1000 })))).toThrow()
  })

  it.each(['undo', 'redo'] as const)('確定する前の写しに戻す変更（%s。確定が外れ、伝票も変わる）は、断る', (cause) => {
    const closed = closedYear()
    // 取り消し・やり直しが渡す形: 前の時点の写し（未確定で、伝票が違う）
    const snapshotBeforeClose = withVouchers(reopenYear(closed), [])

    expect(() => commit(closed, snapshotBeforeClose, cause)).toThrow()
  })

  it('確定の解除だけの変更は通り、伝票・勘定科目は変わらず、履歴に reopen が1件増える', () => {
    const closed = closedYear()

    const reopened = commit(closed, reopenYear(closed))

    expect(reopened.status).toBe('open')
    expect(reopened.closedAt).toBeNull()
    expect(reopened.vouchers).toEqual(closed.vouchers)
    expect(reopened.accounts).toEqual(closed.accounts)
    expect(reopened.history.slice(0, -1)).toEqual(closed.history)
    expect(reopened.history.at(-1)).toMatchObject({ target: 'year', action: 'reopen' })
  })
})
