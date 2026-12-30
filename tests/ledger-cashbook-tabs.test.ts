import { describe, expect, it } from 'vitest'
import {
  cashbookTabKey,
  initialPayFromTab,
  isCashbookTabUsed,
  listAddableCashbookTabs,
  listCashbookTabCandidates,
  listCashbookTabs,
  listInitialCashbookTabs,
  WITHOUT_SUB_ACCOUNT,
} from '@core/ledger'
import type { CashbookTab, CashbookTabTarget } from '@core/ledger'
import type { DraftVoucherEntry, Voucher, VoucherEntry, YearFile } from '@core/model'
import { ACCOUNT, SUB_ACCOUNT } from './fixtures/sampleBook'
import { createLedgerYear } from './fixtures/ledgerBook'

// order「1. 出納帳のタブの決まりを変える」。
// タブの候補は、区分が cash で表示が真の科目（表示が真の補助科目があれば補助科目ごと）。初めの科目では次の8つ。
// 現金・小口現金・当座預金・普通預金 / A銀行・普通預金 / B銀行・定期積立・定期預金・その他の預金
// 出すタブは、候補のうちその年度で使っているもの（伝票の行があるか、開始残高が0でない）と、足したタブ。

const CREATED_AT = '2024-12-01T10:00:00+09:00'

const CASH: CashbookTabTarget = { accountId: ACCOUNT.cash, subAccountId: null }
const BANK_A: CashbookTabTarget = { accountId: ACCOUNT.ordinaryDeposit, subAccountId: SUB_ACCOUNT.bankA }
const BANK_B: CashbookTabTarget = { accountId: ACCOUNT.ordinaryDeposit, subAccountId: SUB_ACCOUNT.bankB }

const ALL_CANDIDATE_NAMES = ['現金', '小口現金', '当座預金', '普通預金 / A銀行', '普通預金 / B銀行', '定期積立', '定期預金', 'その他の預金']

// 名前から科目の ID を引く（区分が cash の科目の ID は、初めの科目の並びで決まる）
function accountIdOf(year: YearFile, name: string): string {
  const account = year.accounts.find((item) => item.name === name)
  if (account === undefined) throw new Error(`科目が無い: ${name}`)
  return account.id
}

function targetOf(year: YearFile, name: string): CashbookTabTarget {
  return { accountId: accountIdOf(year, name), subAccountId: null }
}

// 伝票も開始残高も無い年度。候補（科目・補助科目・表示）は createLedgerYear と同じ。
function createUnusedYear(): YearFile {
  const year = createLedgerYear()
  return {
    ...year,
    accounts: year.accounts.map((account) => ({
      ...account,
      opening: 0,
      subAccounts: account.subAccounts.map((sub) => ({ ...sub, opening: 0 })),
    })),
    vouchers: [],
  }
}

function editAccount(year: YearFile, accountId: string, edit: (account: YearFile['accounts'][number]) => YearFile['accounts'][number]): YearFile {
  return { ...year, accounts: year.accounts.map((account) => (account.id === accountId ? edit(account) : account)) }
}

function setOpening(year: YearFile, accountId: string, opening: number): YearFile {
  return editAccount(year, accountId, (account) => ({ ...account, opening }))
}

function setSubOpening(year: YearFile, accountId: string, subAccountId: string, opening: number): YearFile {
  return editAccount(year, accountId, (account) => ({
    ...account,
    subAccounts: account.subAccounts.map((sub) => (sub.id === subAccountId ? { ...sub, opening } : sub)),
  }))
}

function withVouchers(year: YearFile, ...vouchers: Voucher[]): YearFile {
  return { ...year, vouchers: [...year.vouchers, ...vouchers] }
}

function entry(accountId: string, subAccountId: string | null, amount: number): VoucherEntry {
  return { accountId, accountName: '見本の科目', subAccountId, subAccountName: subAccountId === null ? null : '見本の補助科目', amount }
}

// 確定した伝票。借方・貸方の組を1行ずつ持つ。
function confirmedVoucher(
  id: string,
  no: number,
  lines: { debit: VoucherEntry; credit: VoucherEntry }[],
  options: { kind?: 'cashbook' | 'transfer'; closing?: boolean } = {},
): Voucher {
  return {
    id,
    no,
    date: '2024-03-15',
    closing: options.closing ?? false,
    kind: options.kind ?? 'transfer',
    draft: false,
    origin: null,
    lines: lines.map((line) => ({ ...line, text: '見本の取引' })),
    createdAt: CREATED_AT,
    enteredAt: CREATED_AT,
    businessPercent: null,
    updatedAt: CREATED_AT,
  }
}

// 入力途中の伝票
function draftVoucher(id: string, no: number, debit: DraftVoucherEntry | null, credit: DraftVoucherEntry | null): Voucher {
  return {
    id,
    no,
    date: '2024-03-15',
    closing: false,
    kind: 'cashbook',
    draft: true,
    origin: null,
    lines: [{ debit, credit, text: '入力途中の見本' }],
    createdAt: CREATED_AT,
    // 番号を持つ入力途中の伝票は、帳簿に入ったあと入力途中に戻ったもの（保存形式.md 4.7）なので、記帳日も持つ
    enteredAt: CREATED_AT,
    businessPercent: null,
    updatedAt: CREATED_AT,
  }
}

// 指定した口座と売上高の確定した伝票
function salesVoucher(id: string, no: number, accountId: string, subAccountId: string | null): Voucher {
  return confirmedVoucher(id, no, [{ debit: entry(accountId, subAccountId, 1000), credit: entry(ACCOUNT.sales, null, 1000) }])
}

function tabOf(year: YearFile, target: CashbookTabTarget): CashbookTab {
  const tab = listCashbookTabCandidates(year).find((item) => item.accountId === target.accountId && item.subAccountId === target.subAccountId)
  if (tab === undefined) throw new Error('候補に無いタブ')
  return tab
}

function nameOf(tab: CashbookTab): string {
  return tab.subAccountName === null ? tab.accountName : `${tab.accountName} / ${tab.subAccountName}`
}

const names = (tabs: CashbookTab[]): string[] => tabs.map(nameOf)

describe('出納帳のタブの候補', () => {
  it('候補は区分が cash で表示が真の科目で、表示が真の補助科目がある科目は補助科目ごとになる（今のタブの一覧と同じ）', () => {
    expect(names(listCashbookTabCandidates(createLedgerYear()))).toEqual(ALL_CANDIDATE_NAMES)
  })

  it('候補は、使っているかどうかに関わらず全部出る', () => {
    expect(names(listCashbookTabCandidates(createUnusedYear()))).toEqual(ALL_CANDIDATE_NAMES)
  })
})

describe('出納帳のタブを使っているか', () => {
  it('開始残高が0で伝票の行も無い口座は使っていない', () => {
    const year = createUnusedYear()

    expect(isCashbookTabUsed(year, tabOf(year, targetOf(year, '小口現金')))).toBe(false)
    expect(isCashbookTabUsed(year, tabOf(year, CASH))).toBe(false)
    expect(isCashbookTabUsed(year, tabOf(year, BANK_A))).toBe(false)
  })

  it('確定した伝票の借方の行がある口座は使っている', () => {
    const base = createUnusedYear()
    const pettyCash = targetOf(base, '小口現金')
    const year = withVouchers(base, salesVoucher('v_tab000000001', 1, pettyCash.accountId, null))

    expect(isCashbookTabUsed(year, tabOf(year, pettyCash))).toBe(true)
    expect(isCashbookTabUsed(year, tabOf(year, CASH))).toBe(false)
  })

  it('確定した伝票の貸方の行がある口座も使っている', () => {
    const year = withVouchers(
      createUnusedYear(),
      confirmedVoucher('v_tab000000002', 1, [{ debit: entry(ACCOUNT.supplies, null, 500), credit: entry(ACCOUNT.cash, null, 500) }]),
    )

    expect(isCashbookTabUsed(year, tabOf(year, CASH))).toBe(true)
  })

  it('伝票の2行目以降の行でも使っている', () => {
    const year = withVouchers(
      createUnusedYear(),
      confirmedVoucher('v_tab000000003', 1, [
        { debit: entry(ACCOUNT.supplies, null, 500), credit: entry(ACCOUNT.unpaid, null, 500) },
        { debit: entry(ACCOUNT.supplies, null, 300), credit: entry(ACCOUNT.cash, null, 300) },
      ]),
    )

    expect(isCashbookTabUsed(year, tabOf(year, CASH))).toBe(true)
  })

  it('振替伝票や決算整理の伝票の行も数える（出納帳の伝票に限らない）', () => {
    const transfer = withVouchers(createUnusedYear(), salesVoucher('v_tab000000004', 1, ACCOUNT.cash, null))
    const closing = withVouchers(
      createUnusedYear(),
      confirmedVoucher('v_tab000000005', 1, [{ debit: entry(ACCOUNT.cash, null, 100), credit: entry(ACCOUNT.sales, null, 100) }], { closing: true }),
    )

    expect(isCashbookTabUsed(transfer, tabOf(transfer, CASH))).toBe(true)
    expect(isCashbookTabUsed(closing, tabOf(closing, CASH))).toBe(true)
  })

  it('補助科目ごとのタブは、同じ補助科目の行があるときだけ使っている（別の補助科目や、補助科目を付けない行では使っていない）', () => {
    const base = createUnusedYear()
    const withBankB = withVouchers(base, salesVoucher('v_tab000000006', 1, ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.bankB))
    const withoutSub = withVouchers(base, salesVoucher('v_tab000000007', 1, ACCOUNT.ordinaryDeposit, null))

    expect(isCashbookTabUsed(withBankB, tabOf(withBankB, BANK_B))).toBe(true)
    expect(isCashbookTabUsed(withBankB, tabOf(withBankB, BANK_A))).toBe(false)
    expect(isCashbookTabUsed(withoutSub, tabOf(withoutSub, BANK_A))).toBe(false)
    expect(isCashbookTabUsed(withoutSub, tabOf(withoutSub, BANK_B))).toBe(false)
  })

  it('補助科目が全部表示が偽で科目のタブになったときは、補助科目に関わらずその科目の行があれば使っている', () => {
    const base = editAccount(createUnusedYear(), ACCOUNT.ordinaryDeposit, (account) => ({
      ...account,
      subAccounts: account.subAccounts.map((sub) => ({ ...sub, visible: false })),
    }))
    const year = withVouchers(base, salesVoucher('v_tab000000008', 1, ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.bankA))
    const depositTab = tabOf(year, { accountId: ACCOUNT.ordinaryDeposit, subAccountId: null })

    expect(isCashbookTabUsed(base, depositTab)).toBe(false)
    expect(isCashbookTabUsed(year, depositTab)).toBe(true)
  })

  it('開始残高が0でない科目は、伝票の行が無くても使っている（負の開始残高も含む）', () => {
    const base = createUnusedYear()
    const pettyCash = targetOf(base, '小口現金')
    const positive = setOpening(base, pettyCash.accountId, 3000)
    const negative = setOpening(base, pettyCash.accountId, -3000)

    expect(isCashbookTabUsed(positive, tabOf(positive, pettyCash))).toBe(true)
    expect(isCashbookTabUsed(negative, tabOf(negative, pettyCash))).toBe(true)
  })

  it('補助科目ごとのタブは、その補助科目の開始残高を見る（科目の開始残高は見ない）', () => {
    const base = createUnusedYear()
    // 補助科目を付けていない分だけ、科目の開始残高がある
    const accountOnly = setOpening(base, ACCOUNT.ordinaryDeposit, 50000)
    // B銀行の開始残高だけがある
    const bankBOnly = setOpening(setSubOpening(base, ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.bankB, 450000), ACCOUNT.ordinaryDeposit, 450000)

    expect(isCashbookTabUsed(accountOnly, tabOf(accountOnly, BANK_A))).toBe(false)
    expect(isCashbookTabUsed(accountOnly, tabOf(accountOnly, BANK_B))).toBe(false)
    expect(isCashbookTabUsed(bankBOnly, tabOf(bankBOnly, BANK_B))).toBe(true)
    expect(isCashbookTabUsed(bankBOnly, tabOf(bankBOnly, BANK_A))).toBe(false)
  })

  it('入力途中の伝票の行も数える（入力途中の行だけがある口座のタブが消えると、その行を直せなくなるため）', () => {
    const base = createUnusedYear()
    const pettyCash = targetOf(base, '小口現金')
    const year = withVouchers(
      base,
      draftVoucher('v_tab000000009', 1, { accountId: pettyCash.accountId, accountName: '小口現金', subAccountId: null, subAccountName: null, amount: null }, null),
    )

    expect(isCashbookTabUsed(year, tabOf(year, pettyCash))).toBe(true)
  })

  it('入力途中の伝票で、補助科目ごとのタブは同じ補助科目の行だけを数える', () => {
    const year = withVouchers(
      createUnusedYear(),
      draftVoucher('v_tab000000010', 1, null, { accountId: ACCOUNT.ordinaryDeposit, accountName: '普通預金', subAccountId: SUB_ACCOUNT.bankB, subAccountName: 'B銀行', amount: 2000 }),
    )

    expect(isCashbookTabUsed(year, tabOf(year, BANK_B))).toBe(true)
    expect(isCashbookTabUsed(year, tabOf(year, BANK_A))).toBe(false)
  })

  it('入力途中の伝票の、科目が入っていない欄はどの口座にも当たらない', () => {
    const year = withVouchers(
      createUnusedYear(),
      draftVoucher('v_tab000000011', 1, { accountId: null, accountName: null, subAccountId: null, subAccountName: null, amount: 1000 }, null),
    )

    expect(listCashbookTabCandidates(year).filter((tab) => isCashbookTabUsed(year, tab))).toEqual([])
  })
})

describe('出す出納帳のタブ', () => {
  it('使っている口座だけを、候補の順に出す（伝票の並びや使った回数の順ではない）', () => {
    const base = createUnusedYear()
    const fixedDeposit = targetOf(base, '定期預金')
    const year = withVouchers(
      setOpening(base, fixedDeposit.accountId, 100000),
      // B銀行を先に、現金を後に2回使う
      salesVoucher('v_tab000000012', 1, ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.bankB),
      salesVoucher('v_tab000000013', 2, ACCOUNT.cash, null),
      salesVoucher('v_tab000000014', 3, ACCOUNT.cash, null),
    )

    expect(names(listCashbookTabs(year, []))).toEqual(['現金', '普通預金 / B銀行', '定期預金'])
  })

  it('タブは、科目と補助科目の ID と名前を持つ', () => {
    const year = withVouchers(createUnusedYear(), salesVoucher('v_tab000000015', 1, ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.bankA))

    expect(listCashbookTabs(year, [])).toEqual([
      { accountId: ACCOUNT.ordinaryDeposit, subAccountId: SUB_ACCOUNT.bankA, accountName: '普通預金', subAccountName: 'A銀行' },
    ])
  })

  it('使っている口座でも、表示が偽の科目・補助科目は出さない', () => {
    const base = withVouchers(
      createUnusedYear(),
      salesVoucher('v_tab000000016', 1, ACCOUNT.cash, null),
      salesVoucher('v_tab000000017', 2, ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.bankA),
      salesVoucher('v_tab000000018', 3, ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.bankB),
    )
    const year = editAccount(base, ACCOUNT.ordinaryDeposit, (account) => ({
      ...account,
      subAccounts: account.subAccounts.map((sub) => (sub.id === SUB_ACCOUNT.bankA ? { ...sub, visible: false } : sub)),
    }))

    expect(names(listCashbookTabs(year, []))).toEqual(['現金', '普通預金 / B銀行'])
  })

  it('使っている口座が無いときは、候補の先頭の1つだけを出す', () => {
    expect(listCashbookTabs(createUnusedYear(), [])).toEqual([
      { accountId: ACCOUNT.cash, subAccountId: null, accountName: '現金', subAccountName: null },
    ])
  })

  it('使っている口座が無く、先頭の科目に補助科目があるときは、その最初の補助科目を出す', () => {
    const base = createUnusedYear()
    const deposit = base.accounts.find((account) => account.id === ACCOUNT.ordinaryDeposit)!
    const year: YearFile = { ...base, accounts: [deposit, ...base.accounts.filter((account) => account.id !== ACCOUNT.ordinaryDeposit)] }

    expect(names(listCashbookTabs(year, []))).toEqual(['普通預金 / A銀行'])
  })

  it('使っている口座が無く、先頭の科目の補助科目が全部表示が偽なら、科目そのものを出す', () => {
    const base = createUnusedYear()
    const deposit = base.accounts.find((account) => account.id === ACCOUNT.ordinaryDeposit)!
    const hidden = { ...deposit, subAccounts: deposit.subAccounts.map((sub) => ({ ...sub, visible: false })) }
    const year: YearFile = { ...base, accounts: [hidden, ...base.accounts.filter((account) => account.id !== ACCOUNT.ordinaryDeposit)] }

    expect(listCashbookTabs(year, [])).toEqual([{ accountId: ACCOUNT.ordinaryDeposit, subAccountId: null, accountName: '普通預金', subAccountName: null }])
  })

  it('候補が1つも無いときは、何も出さない', () => {
    const base = createUnusedYear()
    const year: YearFile = { ...base, accounts: base.accounts.map((account) => (account.category === 'cash' ? { ...account, visible: false } : account)) }

    expect(listCashbookTabs(year, [])).toEqual([])
    expect(listCashbookTabs(year, [CASH])).toEqual([])
    expect(listAddableCashbookTabs(year, [])).toEqual([])
  })

  it('使っている口座があるときは、使っていない先頭の口座は出さない', () => {
    const year = withVouchers(createUnusedYear(), salesVoucher('v_tab000000019', 1, ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.bankB))

    expect(names(listCashbookTabs(year, []))).toEqual(['普通預金 / B銀行'])
  })

  it('足したタブは、末尾ではなく候補の順の位置に入る', () => {
    const base = createUnusedYear()
    const fixedDeposit = targetOf(base, '定期預金')
    const pettyCash = targetOf(base, '小口現金')
    const year = withVouchers(base, salesVoucher('v_tab000000020', 1, ACCOUNT.cash, null), salesVoucher('v_tab000000021', 2, fixedDeposit.accountId, null))

    // 足した順は B銀行・小口現金
    expect(names(listCashbookTabs(year, [BANK_B, pettyCash]))).toEqual(['現金', '小口現金', '普通預金 / B銀行', '定期預金'])
  })

  it('使っている口座が無い帳簿でも、足したタブがあれば、先頭の口座は足していない限り出さない（初めのタブの片方を消せるように）', () => {
    expect(names(listCashbookTabs(createUnusedYear(), [BANK_B]))).toEqual(['普通預金 / B銀行'])
    expect(names(listCashbookTabs(createUnusedYear(), [CASH, BANK_A]))).toEqual(['現金', '普通預金 / A銀行'])
    expect(names(listCashbookTabs(createUnusedYear(), [BANK_A]))).toEqual(['普通預金 / A銀行'])
  })

  it('使っている口座も、出せる足したタブも無ければ、候補の先頭を出す', () => {
    expect(names(listCashbookTabs(createUnusedYear(), []))).toEqual(['現金'])
    // 候補に無いタブだけを足してあるとき
    expect(names(listCashbookTabs(createUnusedYear(), [{ accountId: ACCOUNT.sales, subAccountId: null }]))).toEqual(['現金'])
  })

  it('先頭の口座を足しても、同じタブは1つだけ', () => {
    expect(names(listCashbookTabs(createUnusedYear(), [CASH]))).toEqual(['現金'])
  })

  it('使っている口座を足しても、同じタブを2つ出さない（同じタブを2回足しても1つ）', () => {
    const year = withVouchers(createUnusedYear(), salesVoucher('v_tab000000022', 1, ACCOUNT.cash, null))

    expect(names(listCashbookTabs(year, [CASH, BANK_A, BANK_A]))).toEqual(['現金', '普通預金 / A銀行'])
  })

  it('候補に無いもの（表示が偽・区分が cash ではない・補助科目ごとのタブがある科目そのもの）は、足してあっても出さない', () => {
    const year = withVouchers(createUnusedYear(), salesVoucher('v_tab000000023', 1, ACCOUNT.cash, null))
    const pettyCash = targetOf(year, '小口現金')
    const hiddenPettyCash = editAccount(year, pettyCash.accountId, (account) => ({ ...account, visible: false }))

    expect(
      names(
        listCashbookTabs(hiddenPettyCash, [
          pettyCash,
          { accountId: ACCOUNT.sales, subAccountId: null },
          { accountId: ACCOUNT.ordinaryDeposit, subAccountId: null },
          { accountId: ACCOUNT.unpaid, subAccountId: SUB_ACCOUNT.cardA },
        ]),
      ),
    ).toEqual(['現金'])
  })

  it('同じ口座の別の補助科目を足しても、足していない補助科目は出さない', () => {
    const year = withVouchers(createUnusedYear(), salesVoucher('v_tab000000024', 1, ACCOUNT.cash, null))

    expect(names(listCashbookTabs(year, [BANK_A]))).toEqual(['現金', '普通預金 / A銀行'])
  })

  it('並びは年度の科目の順で、その中は補助科目の順（⌘1〜 はこの順に割り当てる）', () => {
    const base = createUnusedYear()
    const deposit = base.accounts.find((account) => account.id === ACCOUNT.ordinaryDeposit)!
    const reordered: YearFile = withVouchers(
      {
        ...base,
        accounts: [
          { ...deposit, subAccounts: [...deposit.subAccounts].reverse() },
          ...base.accounts.filter((account) => account.id !== ACCOUNT.ordinaryDeposit),
        ],
      },
      salesVoucher('v_tab000000025', 1, ACCOUNT.cash, null),
      salesVoucher('v_tab000000026', 2, ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.bankA),
    )

    expect(names(listCashbookTabs(reordered, [BANK_B]))).toEqual(['普通預金 / B銀行', '普通預金 / A銀行', '現金'])
  })

  it('その年の帳簿のファイルを変えない', () => {
    const year = withVouchers(createUnusedYear(), salesVoucher('v_tab000000027', 1, ACCOUNT.cash, null))
    const before = structuredClone(year)
    const added = [BANK_B]

    listCashbookTabs(year, added)
    listAddableCashbookTabs(year, added)

    expect(year).toEqual(before)
    expect(added).toEqual([BANK_B])
  })
})

describe('足せる出納帳のタブ', () => {
  it('候補のうち、出ていないものを候補の順に出す', () => {
    const year = withVouchers(createUnusedYear(), salesVoucher('v_tab000000028', 1, ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.bankA))

    expect(names(listAddableCashbookTabs(year, []))).toEqual(['現金', '小口現金', '当座預金', '普通預金 / B銀行', '定期積立', '定期預金', 'その他の預金'])
  })

  it('足したタブは、足せる一覧から外れる', () => {
    const year = withVouchers(createUnusedYear(), salesVoucher('v_tab000000029', 1, ACCOUNT.cash, null))

    expect(names(listAddableCashbookTabs(year, [BANK_B]))).toEqual(['小口現金', '当座預金', '普通預金 / A銀行', '定期積立', '定期預金', 'その他の預金'])
  })

  it('使っている口座が無い帳簿では、出ている先頭の口座を除いたものになる', () => {
    expect(names(listAddableCashbookTabs(createUnusedYear(), []))).toEqual(ALL_CANDIDATE_NAMES.slice(1))
  })

  it('足せるタブを足すと、出すタブと足せるタブを合わせて候補と同じになる', () => {
    const year = withVouchers(createUnusedYear(), salesVoucher('v_tab000000030', 1, ACCOUNT.cash, null))
    const added: CashbookTabTarget[] = [BANK_A, targetOf(year, 'その他の預金')]

    const shown = listCashbookTabs(year, added)
    const addable = listAddableCashbookTabs(year, added)

    expect(shown.length + addable.length).toBe(ALL_CANDIDATE_NAMES.length)
    expect(names(shown).filter((name) => names(addable).includes(name))).toEqual([])
  })

  it('候補が全部出ていれば、足せるタブは無い', () => {
    const year = createLedgerYear()
    const added = listCashbookTabCandidates(year).map((tab): CashbookTabTarget => ({ accountId: tab.accountId, subAccountId: tab.subAccountId }))

    expect(listAddableCashbookTabs(year, added)).toEqual([])
    // createLedgerYear の普通預金には、補助科目に分けていない開始残高と行があるが、そのタブは出さない（Issue 旧#89）
    expect(names(listCashbookTabs(year, added))).toEqual(ALL_CANDIDATE_NAMES)
  })
})

// Issue 旧#89。補助科目のある口座でも、補助科目に分けていない分（開始残高と行）のタブ「（補助科目なし）」は、どの場合も出さない。
// その行は、出納帳の上の知らせから補助科目に入れる（tests/app/sub-account-placement.test.ts）。
describe('「（補助科目なし）」のタブを出さない', () => {
  const DEPOSIT = ACCOUNT.ordinaryDeposit
  const NO_SUB_NAME = '普通預金 / （補助科目なし）'

  function draftWithoutSub(): Voucher {
    return draftVoucher(
      'v_tab000000101',
      1,
      { accountId: DEPOSIT, accountName: '普通預金', subAccountId: null, subAccountName: null, amount: null },
      null,
    )
  }

  // 出すタブにも、足せるタブにも、名前が「（補助科目なし）」のタブが無い
  function expectNoWithoutSubAccountTab(year: YearFile, added: CashbookTabTarget[]): void {
    const all = [...listCashbookTabs(year, added), ...listAddableCashbookTabs(year, added)]
    expect(all.filter((tab) => tab.subAccountName === '（補助科目なし）')).toEqual([])
    expect(names(all)).not.toContain(NO_SUB_NAME)
  }

  it.each<[string, () => YearFile]>([
    ['分けていない開始残高だけ', () => setOpening(createUnusedYear(), DEPOSIT, 50000)],
    ['補助科目を付けていない確定した行だけ', () => withVouchers(createUnusedYear(), salesVoucher('v_tab000000102', 1, DEPOSIT, null))],
    ['補助科目を付けていない入力途中の行だけ', () => withVouchers(createUnusedYear(), draftWithoutSub())],
  ])('%sがあっても出さない。タブが1つも無い画面にしないため、候補の先頭を出す', (_label, makeYear) => {
    const year = makeYear()

    expectNoWithoutSubAccountTab(year, [])
    expect(names(listCashbookTabs(year, []))).toEqual(['現金'])
  })

  it('分けていない開始残高がマイナスでも出さない', () => {
    const year = setOpening(setSubOpening(createUnusedYear(), DEPOSIT, SUB_ACCOUNT.bankA, 800000), DEPOSIT, 700000)

    expectNoWithoutSubAccountTab(year, [])
    expect(names(listCashbookTabs(year, []))).toEqual(['普通預金 / A銀行'])
  })

  it('補助科目の無い行があっても、ほかのタブの並びは変わらない', () => {
    const base = createUnusedYear()
    const year = withVouchers(
      setOpening(base, accountIdOf(base, '定期預金'), 100000),
      salesVoucher('v_tab000000105', 1, DEPOSIT, null),
      salesVoucher('v_tab000000106', 2, DEPOSIT, SUB_ACCOUNT.bankB),
      salesVoucher('v_tab000000107', 3, DEPOSIT, SUB_ACCOUNT.bankA),
      salesVoucher('v_tab000000108', 4, ACCOUNT.cash, null),
    )

    expect(names(listCashbookTabs(year, []))).toEqual(['現金', '普通預金 / A銀行', '普通預金 / B銀行', '定期預金'])
  })

  it('補助科目の無い口座と、補助科目がすべて表示が偽の口座は、今までどおり科目のタブで出る', () => {
    const base = createUnusedYear()
    const pettyCashId = accountIdOf(base, '小口現金')
    const hidden = editAccount(base, DEPOSIT, (account) => ({
      ...account,
      opening: 50000,
      subAccounts: account.subAccounts.map((sub) => ({ ...sub, visible: false })),
    }))
    const year = withVouchers(
      setOpening(hidden, pettyCashId, 3000),
      salesVoucher('v_tab000000109', 1, pettyCashId, null),
      salesVoucher('v_tab000000110', 2, DEPOSIT, null),
    )

    expect(names(listCashbookTabs(year, []))).toEqual(['小口現金', '普通預金'])
  })

  it('足せるタブの一覧にも入らない', () => {
    const used = setOpening(createUnusedYear(), DEPOSIT, 50000)

    expect(names(listAddableCashbookTabs(used, []))).toEqual(ALL_CANDIDATE_NAMES.slice(1))
  })

  it('補助科目を付けていない分を、足したタブとして渡しても出さない', () => {
    const year = setOpening(createUnusedYear(), DEPOSIT, 50000)
    const withoutSubAccount: CashbookTabTarget = { accountId: DEPOSIT, subAccountId: WITHOUT_SUB_ACCOUNT }

    expectNoWithoutSubAccountTab(year, [withoutSubAccount])
    expect(names(listCashbookTabs(year, [withoutSubAccount, BANK_B]))).toEqual(['普通預金 / B銀行'])
  })
})

// Issue 旧#72 の9。使っている口座が1つも無い帳簿では、「現金」と「普通預金」を足したタブとして初めから入れる。
describe('初めから入れておく出納帳のタブ', () => {
  const DEPOSIT = ACCOUNT.ordinaryDeposit

  it('使っている口座が無ければ、「現金」と、「普通預金」の先頭の補助科目を返す', () => {
    expect(listInitialCashbookTabs(createUnusedYear())).toEqual([CASH, BANK_A])
  })

  it('補助科目の無い「普通預金」は、勘定科目のタブを返す', () => {
    const year = editAccount(createUnusedYear(), DEPOSIT, (account) => ({ ...account, subAccounts: [] }))

    expect(listInitialCashbookTabs(year)).toEqual([CASH, { accountId: DEPOSIT, subAccountId: null }])
  })

  it('表示を外した補助科目は飛ばし、表示している先頭の補助科目を返す', () => {
    const year = editAccount(createUnusedYear(), DEPOSIT, (account) => ({
      ...account,
      subAccounts: account.subAccounts.map((sub) => (sub.id === SUB_ACCOUNT.bankA ? { ...sub, visible: false } : sub)),
    }))

    expect(listInitialCashbookTabs(year)).toEqual([CASH, BANK_B])
  })

  it('表示を外した「現金」は返さない', () => {
    const year = editAccount(createUnusedYear(), ACCOUNT.cash, (account) => ({ ...account, visible: false }))

    expect(listInitialCashbookTabs(year)).toEqual([BANK_A])
  })

  it.each<[string, () => YearFile]>([
    ['伝票の行', () => withVouchers(createUnusedYear(), salesVoucher('v_tab000000201', 1, accountIdOf(createUnusedYear(), '定期預金'), null))],
    ['開始残高', () => setOpening(createUnusedYear(), accountIdOf(createUnusedYear(), '小口現金'), 3000)],
    ['補助科目に分けていない開始残高', () => setOpening(createUnusedYear(), DEPOSIT, 50000)],
    ['補助科目を付けていない行', () => withVouchers(createUnusedYear(), salesVoucher('v_tab000000202', 1, DEPOSIT, null))],
  ])('使っている口座（%s）が1つでもあれば、何も返さない', (_label, makeYear) => {
    expect(listInitialCashbookTabs(makeYear())).toEqual([])
  })
})

describe('カードを足すときの、引き落とし口座の初めの値', () => {
  const DEPOSIT = ACCOUNT.ordinaryDeposit

  it('「普通預金」の、表示しているいちばん上の補助科目を返す', () => {
    expect(initialPayFromTab(createUnusedYear())).toMatchObject(BANK_A)
    const hidden = editAccount(createUnusedYear(), DEPOSIT, (account) => ({
      ...account,
      subAccounts: account.subAccounts.map((sub) => (sub.id === SUB_ACCOUNT.bankA ? { ...sub, visible: false } : sub)),
    }))
    expect(initialPayFromTab(hidden)).toMatchObject(BANK_B)
  })

  it('補助科目の無い「普通預金」は、勘定科目を返す', () => {
    const year = editAccount(createUnusedYear(), DEPOSIT, (account) => ({ ...account, subAccounts: [] }))
    expect(initialPayFromTab(year)).toMatchObject({ accountId: DEPOSIT, subAccountId: null })
  })

  it('「普通預金」の表示を外していれば候補の先頭、候補が無ければ null を返す', () => {
    const year = editAccount(createUnusedYear(), DEPOSIT, (account) => ({ ...account, visible: false }))
    expect(initialPayFromTab(year)).toMatchObject(CASH)
    const empty = { ...year, accounts: year.accounts.map((account) => ({ ...account, visible: false })) }
    expect(initialPayFromTab(empty)).toBeNull()
  })
})
