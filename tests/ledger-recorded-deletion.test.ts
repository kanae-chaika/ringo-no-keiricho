import { describe, expect, it } from 'vitest'
import { commitYearChange, isRecordedAccountDeletion, isRecordedVoucherDeletion } from '@core/ledger'
import type { YearFile } from '@core/model'
import { EMPTY_ENTRY, accountByName, confirmedVoucher, createInputYear, draftVoucher, editAccount, entry, subAccount } from './fixtures/inputBook'

// Issue 旧#30、要件定義.md 4章・5.10、保存形式.md 4.7。消すと訂正・削除の履歴に残るか（確認の窓を出すか）の判定。
// 画面は窓を出すかをこの判定で決めるので、判定は、置き換える所（commitYearChange）が実際に履歴を書くかと同じでなければならない。

const AT = '2026-03-02T10:15:00+09:00'
const DEVICE_ID = 'd_4h8s2k9w1m3p'
const ENTERED_AT = '2026-01-21T10:02:11+09:00'
const SUB_A = 's_aaaaaaaaaaa1'
const SUB_B = 's_aaaaaaaaaaa2'

function commit(before: YearFile, proposed: YearFile): YearFile {
  return commitYearChange(before, proposed, { at: AT, by: DEVICE_ID, cause: 'input', voucherEditUnit: 'voucher', newBatchId: () => 'h_aaaaaaaaaaa1' })
}

// 帳簿に入っている伝票（no 1）・一度も帳簿に入っていない入力途中の伝票・帳簿に入ったあと入力途中に戻った伝票（no 2）
function yearWithVouchers(): YearFile {
  const year = createInputYear()
  const entered = confirmedVoucher({ id: 'v_aaaaaaaaaaa1', no: 1, date: '2026-01-20' }, entry(year, '現金', 5000), entry(year, '売上高', 5000), '架空の売上')
  const neverEntered = { ...draftVoucher({ id: 'v_aaaaaaaaaaa2', no: 0, date: null }, EMPTY_ENTRY, EMPTY_ENTRY, '架空の途中'), no: null, enteredAt: null }
  const returnedToDraft = { ...draftVoucher({ id: 'v_aaaaaaaaaaa3', no: 2, date: '2026-01-22' }, EMPTY_ENTRY, EMPTY_ENTRY, '架空の戻った途中'), enteredAt: ENTERED_AT }
  return { ...year, lastVoucherNo: 2, vouchers: [entered, neverEntered, returnedToDraft] as YearFile['vouchers'] }
}

function withoutVoucher(year: YearFile, id: string): YearFile {
  return { ...year, vouchers: year.vouchers.filter((voucher) => voucher.id !== id) }
}

describe('伝票を消すと履歴に残るか', () => {
  it('帳簿に入っている伝票は、残る', () => {
    const year = yearWithVouchers()
    expect(isRecordedVoucherDeletion(year.vouchers[0])).toBe(true)
  })

  it('一度も帳簿に入っていない入力途中の伝票は、残らない', () => {
    const year = yearWithVouchers()
    expect(isRecordedVoucherDeletion(year.vouchers[1])).toBe(false)
  })

  it('帳簿に入ったあと入力途中に戻った伝票は、残る（番号と記帳日を持つ）', () => {
    const year = yearWithVouchers()
    expect(isRecordedVoucherDeletion(year.vouchers[2])).toBe(true)
  })

  it('判定は、置き換える所が削除の履歴を書くかと同じ', () => {
    const year = yearWithVouchers()
    for (const voucher of year.vouchers) {
      const written = commit(year, withoutVoucher(year, voucher.id)).history
      expect({ id: voucher.id, isRecorded: written.length > 0 }).toEqual({ id: voucher.id, isRecorded: isRecordedVoucherDeletion(voucher) })
    }
  })
})

// 普通預金に補助科目を2つ付け、開始残高を入れる。勘定科目の開始残高は補助科目の合計
function withBankSubs(openingA: number, openingB: number): YearFile {
  return editAccount(createInputYear(), '普通預金', (account) => ({
    ...account,
    opening: openingA + openingB,
    subAccounts: [
      { ...subAccount(SUB_A, 'A銀行', 'AGINKOU'), opening: openingA },
      { ...subAccount(SUB_B, 'B銀行', 'BGINKOU'), opening: openingB },
    ],
  }))
}

function withoutAccount(year: YearFile, name: string): YearFile {
  return { ...year, accounts: year.accounts.filter((account) => account.name !== name) }
}

function withoutSub(year: YearFile, id: string): YearFile {
  return editAccount(year, '普通預金', (account) => {
    const removed = account.subAccounts.find((sub) => sub.id === id)
    return { ...account, opening: account.opening - (removed?.opening ?? 0), subAccounts: account.subAccounts.filter((sub) => sub.id !== id) }
  })
}

describe('勘定科目・補助科目を消すと履歴に残るか', () => {
  it('開始残高が0円でない勘定科目は、残る', () => {
    const year = editAccount(createInputYear(), '定期積立', (account) => ({ ...account, opening: 30000 }))
    expect(isRecordedAccountDeletion(accountByName(year, '定期積立'))).toBe(true)
  })

  it('開始残高がマイナスの勘定科目も、残る', () => {
    const year = editAccount(createInputYear(), '定期積立', (account) => ({ ...account, opening: -30000 }))
    expect(isRecordedAccountDeletion(accountByName(year, '定期積立'))).toBe(true)
  })

  it('開始残高が0円で、補助科目の無い勘定科目は、残らない', () => {
    expect(isRecordedAccountDeletion(accountByName(createInputYear(), '定期積立'))).toBe(false)
  })

  it('補助科目の開始残高が足して0円になる勘定科目は、補助科目の開始残高の変更が残るので、残る', () => {
    const year = withBankSubs(800, -800)
    const bank = accountByName(year, '普通預金')
    expect(bank.opening).toBe(0)
    expect(isRecordedAccountDeletion(bank)).toBe(true)
  })

  it('開始残高が0円でない補助科目は残り、0円の補助科目は残らない', () => {
    const [subA, subB] = accountByName(withBankSubs(800000, 0), '普通預金').subAccounts
    expect(isRecordedAccountDeletion(subA)).toBe(true)
    expect(isRecordedAccountDeletion(subB)).toBe(false)
  })

  it('判定は、置き換える所が開始残高の履歴を書くかと同じ（勘定科目）', () => {
    const cases: [string, YearFile, string][] = [
      ['開始残高あり', editAccount(createInputYear(), '定期積立', (account) => ({ ...account, opening: 30000 })), '定期積立'],
      ['開始残高0円', createInputYear(), '定期積立'],
      ['補助科目の合計が0円', withBankSubs(800, -800), '普通預金'],
      ['補助科目がすべて0円', withBankSubs(0, 0), '普通預金'],
    ]
    for (const [label, year, name] of cases) {
      const written = commit(year, withoutAccount(year, name)).history
      expect({ label, isRecorded: written.length > 0 }).toEqual({ label, isRecorded: isRecordedAccountDeletion(accountByName(year, name)) })
    }
  })

  it('判定は、置き換える所が開始残高の履歴を書くかと同じ（補助科目）', () => {
    const year = withBankSubs(800000, 0)
    for (const sub of accountByName(year, '普通預金').subAccounts) {
      const written = commit(year, withoutSub(year, sub.id)).history.filter((change) => change.id === sub.id)
      expect({ id: sub.id, isRecorded: written.length > 0 }).toEqual({ id: sub.id, isRecorded: isRecordedAccountDeletion(sub) })
    }
  })
})
