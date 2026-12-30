import { describe, expect, it } from 'vitest'
import { createOfficeFile, createYearFile, validateOfficeFile, validateYearFile } from '@core/io'
import { collectAccountUsage, editAccounts, reconcileAccounts } from '@core/ledger'
import type { AccountOperation } from '@core/ledger'
import type { Account, OfficeFile, YearAccount, YearFile } from '@core/model'
import { asClosedYear } from './fixtures/closedYear'
import { withoutOpening } from './fixtures/accountLists'

// 未確定の年度を開くときに、その年の帳簿のファイルの勘定科目を office.json に合わせる計算（保存形式.md 4.2）。
// 保存・履歴・取り消しは tests/app/ledger-reconcile.test.ts で確かめ、ここでは合わせたあとの2つのファイルの中身を確かめる。

const NOW = '2026-01-05T10:00:00+09:00'
const DEVICE_ID = 'd_aaaaaaaaaaaa'
const CASH_ID = 'k_001' // 現金
const DEPOSIT_ID = 'k_004' // 普通預金
const SUPPLIES_ID = 'k_087' // 消耗品費
const NET_BANK_ID = 'a_aaaaaaaaaaa1'
const NEW_ACCOUNT_ID = 'a_aaaaaaaaaaa2'
const BANK_A_ID = 's_aaaaaaaaaaa1'
const BANK_B_ID = 's_aaaaaaaaaaa2'
const NEW_SUB_ID = 's_aaaaaaaaaaa3'

type Books = { office: OfficeFile; year: YearFile }

// 両方のファイルに同じ勘定科目の変更を入れる。ID は渡したものを付ける。
function change(books: Books, operation: AccountOperation, newId = 'a_bbbbbbbbbbb1'): Books {
  const result = editAccounts({ office: books.office.accounts, year: books.year.accounts }, operation, {
    usage: collectAccountUsage(books.office, books.year),
    newId: () => newId,
  })
  if (!result.ok) throw new Error(`勘定科目の変更を断られた: ${result.reason}`)
  return { office: { ...books.office, accounts: [...result.office] }, year: { ...books.year, accounts: [...result.year] } }
}

// 2つのファイルの勘定科目が同じ帳簿。
//   現金 開始残高 35,000 / 普通預金 1,000（A銀行 800・B銀行 200）/ ネット銀行（追加した勘定科目）500
//   伝票は1件（消耗品費 1,280 を現金で）
function createBooks(): Books {
  const office = createOfficeFile({ year: 2026, name: '架空の事業所', deviceId: DEVICE_ID, now: NOW, random: () => 0.5 })
  let books: Books = { office, year: createYearFile({ office, year: 2026, filing: 'blue', deviceId: DEVICE_ID, now: NOW }) }
  books = change(books, { type: 'setOpening', id: CASH_ID, opening: 35000 })
  books = change(books, { type: 'addSubAccount', accountId: DEPOSIT_ID, name: 'A銀行', kana: 'AGINKOU', opening: 800 }, BANK_A_ID)
  books = change(books, { type: 'addSubAccount', accountId: DEPOSIT_ID, name: 'B銀行', kana: 'BGINKOU', opening: 200 }, BANK_B_ID)
  // 補助科目を足しても勘定科目の開始残高は変わらないので、普通預金の開始残高は別に入れる（Issue 旧#27）
  books = change(books, { type: 'setOpening', id: DEPOSIT_ID, opening: 1000 })
  books = change(books, { type: 'addAccount', category: 'cash', name: 'ネット銀行', kana: 'NETTOGINKOU', opening: 500, formLine: null }, NET_BANK_ID)
  return {
    office: books.office,
    year: {
      ...books.year,
      lastVoucherNo: 1,
      vouchers: [
        {
          id: 'v_aaaaaaaaaaa1',
          no: 1,
          date: '2026-05-03',
          closing: false,
          kind: 'cashbook',
          draft: false,
          origin: null,
          lines: [
            {
              debit: { accountId: SUPPLIES_ID, accountName: '消耗品費', subAccountId: null, subAccountName: null, amount: 1280 },
              credit: { accountId: CASH_ID, accountName: '現金', subAccountId: null, subAccountName: null, amount: 1280 },
              text: '架空の封筒',
            },
          ],
          createdAt: NOW,
          updatedAt: NOW,
          enteredAt: NOW,
          businessPercent: null,
        },
      ],
    },
  }
}

function expectReconciled(result: Books | null): Books {
  if (result === null) throw new Error('合わせられなかった')
  return result
}

function accountOf<T extends Account>(accounts: readonly T[], id: string): T {
  const found = accounts.find((account) => account.id === id)
  if (found === undefined) throw new Error(`勘定科目 ${id} がない`)
  return found
}

function editAccountIn<T extends Account>(accounts: readonly T[], id: string, edit: (account: T) => T): T[] {
  accountOf(accounts, id)
  return accounts.map((account) => (account.id === id ? edit(account) : account))
}

// 勘定科目・補助科目の ID ごとの開始残高
function openingsOf(accounts: readonly YearAccount[]): Record<string, number> {
  return Object.fromEntries(accounts.flatMap((account) => [account, ...account.subAccounts]).map(({ id, opening }) => [id, opening]))
}

const addAccount: AccountOperation = { type: 'addAccount', category: 'cash', name: '架空の電子マネー', kana: 'DENSHI', opening: 700, formLine: null }
const addSub: AccountOperation = { type: 'addSubAccount', accountId: DEPOSIT_ID, name: 'C銀行', kana: 'CGINKOU', opening: 300 }

describe('片方のファイルだけが新しい帳簿', () => {
  const operations: [string, AccountOperation, string][] = [
    ['勘定科目を足した', addAccount, NEW_ACCOUNT_ID],
    ['勘定科目の名前を変えた', { type: 'rename', id: SUPPLIES_ID, name: '架空の消耗品' }, ''],
    ['勘定科目を消した', { type: 'delete', id: NET_BANK_ID }, ''],
    ['補助科目を足した', addSub, NEW_SUB_ID],
    ['補助科目の名前を変えた', { type: 'rename', id: BANK_A_ID, name: '架空のA銀行' }, ''],
    ['補助科目を消した', { type: 'delete', id: BANK_B_ID }, ''],
  ]

  for (const newer of ['office', 'year'] as const) {
    const newerName = newer === 'office' ? 'office.json' : 'その年の帳簿のファイル'
    it.each(operations)(`%s変更が${newerName}だけにあるとき、両方の勘定科目がそろい、開始残高とほかの項目は変わらない`, (_label, operation, newId) => {
      const before = createBooks()
      const after = change(before, operation, newId)
      const read: Books = newer === 'office' ? { office: after.office, year: before.year } : { office: before.office, year: after.year }

      const result = expectReconciled(reconcileAccounts(read.office, read.year))

      expect(result.year.accounts.map(withoutOpening)).toEqual(result.office.accounts)
      // 片方にしか無いものは残り、年度の側に足したものの開始残高は0円
      const idsInOffice = read.office.accounts.flatMap((account) => [account.id, ...account.subAccounts.map((sub) => sub.id)])
      expect(openingsOf(result.year.accounts)).toEqual({ ...Object.fromEntries(idsInOffice.map((id) => [id, 0])), ...openingsOf(read.year.accounts) })
      // 勘定科目のほか（伝票・カード・按分など）は、読んだ内容のまま
      expect({ ...result.office, accounts: [] }).toEqual({ ...read.office, accounts: [] })
      expect({ ...result.year, accounts: [] }).toEqual({ ...read.year, accounts: [] })
      expect(validateOfficeFile(result.office)).toEqual([])
      expect(validateYearFile(result.year)).toEqual([])
    })
  }
})

describe('名前・KANA・表示・確定申告の欄・並び順', () => {
  it.each([
    ['名前', { name: '架空の消耗品' }],
    ['KANA', { kana: 'KAKUUSHOUMOU' }],
    ['表示', { visible: false }],
    ['確定申告の欄', { formLine: 'blank' }],
  ] as const)('勘定科目の%sだけが違うとき、その年の帳簿のファイルが office.json の値になり、office.json は変わらない', (_label, patch) => {
    const { office, year } = createBooks()
    const changedOffice = { ...office, accounts: editAccountIn(office.accounts, SUPPLIES_ID, (account): Account => ({ ...account, ...patch })) }

    const result = expectReconciled(reconcileAccounts(changedOffice, year))

    expect(result.year.accounts).toEqual(editAccountIn(year.accounts, SUPPLIES_ID, (account): YearAccount => ({ ...account, ...patch })))
    expect(result.office).toEqual(changedOffice)
  })

  it('補助科目の KANA・表示・並び順だけが違うとき、その年の帳簿のファイルが office.json の値と並びになり、開始残高は ID のまま付いてくる', () => {
    const { office, year } = createBooks()
    const subAccounts = [
      { id: BANK_B_ID, name: 'B銀行', kana: 'BBANK', visible: false },
      { id: BANK_A_ID, name: 'A銀行', kana: 'AGINKOU', visible: true },
    ]
    const changedOffice = { ...office, accounts: editAccountIn(office.accounts, DEPOSIT_ID, (account) => ({ ...account, subAccounts })) }

    const result = expectReconciled(reconcileAccounts(changedOffice, year))

    expect(accountOf(result.year.accounts, DEPOSIT_ID)).toMatchObject({
      opening: 1000,
      subAccounts: [
        { ...subAccounts[0], opening: 200 },
        { ...subAccounts[1], opening: 800 },
      ],
    })
  })

  it('勘定科目の並び順だけが違うとき、その年の帳簿のファイルが office.json の並びになる', () => {
    const { office, year } = createBooks()
    const [first, second, ...rest] = office.accounts
    const changedOffice = { ...office, accounts: [second, first, ...rest] }

    const result = expectReconciled(reconcileAccounts(changedOffice, year))

    expect(result.year.accounts).toEqual([year.accounts[1], year.accounts[0], ...year.accounts.slice(2)])
    expect(result.office).toEqual(changedOffice)
  })

  it('アプリが知らないキーが年度の勘定科目にあっても、消えない', () => {
    const { office, year } = createBooks()
    const yearWithUnknownKey = { ...year, accounts: editAccountIn(year.accounts, SUPPLIES_ID, (account) => ({ ...account, futureKey: '架空の値' })) }
    const renamed = { ...office, accounts: editAccountIn(office.accounts, SUPPLIES_ID, (account) => ({ ...account, name: '架空の消耗品' })) }

    const result = expectReconciled(reconcileAccounts(renamed, yearWithUnknownKey))

    expect(accountOf(result.year.accounts, SUPPLIES_ID)).toMatchObject({ name: '架空の消耗品', futureKey: '架空の値' })
  })
})

describe('片方のファイルにしか無いもの', () => {
  it('両方のファイルに、それぞれ片方にしか無い勘定科目・補助科目があれば、どちらも残る。年度にしか無いものは、区分・補助科目の最後に入る', () => {
    const books = createBooks()
    const officeOnly = change(change(books, addAccount, NEW_ACCOUNT_ID), addSub, NEW_SUB_ID).office
    const yearOnly = change(
      change(books, { type: 'addAccount', category: 'cash', name: '架空の積立', kana: 'TSUMITATE', opening: 900, formLine: null }, 'a_aaaaaaaaaaa9'),
      { type: 'addSubAccount', accountId: DEPOSIT_ID, name: 'D銀行', kana: 'DGINKOU', opening: 50 },
      's_aaaaaaaaaaa9',
    ).year

    const result = expectReconciled(reconcileAccounts(officeOnly, yearOnly))

    const cashIds = result.office.accounts.filter((account) => account.category === 'cash').map((account) => account.id)
    expect(cashIds.slice(-3)).toEqual([NET_BANK_ID, NEW_ACCOUNT_ID, 'a_aaaaaaaaaaa9'])
    expect(result.year.accounts.map(withoutOpening)).toEqual(result.office.accounts)
    expect(accountOf(result.year.accounts, NEW_ACCOUNT_ID).opening).toBe(0)
    expect(accountOf(result.year.accounts, 'a_aaaaaaaaaaa9').opening).toBe(900)
    const deposit = accountOf(result.year.accounts, DEPOSIT_ID)
    // 年度にしか無い補助科目（D銀行）の開始残高は、勘定科目の開始残高に足されない
    expect(deposit.opening).toBe(1000)
    expect(deposit.subAccounts.map(({ id, opening }) => [id, opening])).toEqual([
      [BANK_A_ID, 800],
      [BANK_B_ID, 200],
      [NEW_SUB_ID, 0],
      ['s_aaaaaaaaaaa9', 50],
    ])
  })
})

describe('合わせないとき（読んだ内容のまま開く）', () => {
  it('食い違いが無ければ null', () => {
    const { office, year } = createBooks()

    expect(reconcileAccounts(office, year)).toBeNull()
  })

  it.each([
    ['office.json だけが新しい', 'office'],
    ['その年の帳簿のファイルだけが新しい', 'year'],
  ] as const)('確定済みの年度は、%sときも null', (_label, newer) => {
    const before = createBooks()
    const after = change(before, addAccount, NEW_ACCOUNT_ID)
    const year = newer === 'office' ? before.year : after.year
    const closedYear = asClosedYear(year, '2027-03-01T10:00:00+09:00')

    expect(reconcileAccounts(newer === 'office' ? after.office : before.office, closedYear)).toBeNull()
  })

  it('合わせると、別の ID で勘定科目の名前が重なるなら null', () => {
    const books = createBooks()
    const office = change(books, { type: 'rename', id: NET_BANK_ID, name: '架空の電子マネー' }).office
    const year = change(books, addAccount, NEW_ACCOUNT_ID).year

    expect(reconcileAccounts(office, year)).toBeNull()
  })

  it('合わせると、同じ勘定科目の中で、別の ID で補助科目の名前が重なるなら null', () => {
    const books = createBooks()
    const office = change(books, { type: 'rename', id: BANK_A_ID, name: 'C銀行' }).office
    const year = change(books, addSub, NEW_SUB_ID).year

    expect(reconcileAccounts(office, year)).toBeNull()
  })
})

it('渡された2つのファイルを書き換えない', () => {
  const books = createBooks()
  const office = change(books, addSub, NEW_SUB_ID).office
  const year = change(books, addAccount, NEW_ACCOUNT_ID).year
  const copy = JSON.stringify({ office, year })

  expectReconciled(reconcileAccounts(office, year))

  expect(JSON.stringify({ office, year })).toBe(copy)
})
