import { describe, expect, it } from 'vitest'
import { createOfficeFile, createYearFile, validateOfficeFile } from '@core/io'
import { collectAccountUsage } from '@core/ledger'
import type { Account, OfficeFile, YearFile } from '@core/model'
import { accountByName, confirmedVoucher, draftVoucher, editAccount, entry, subAccount } from './fixtures/inputBook'

// 勘定科目・補助科目を指している所（勘定科目の初期データ.md 7章「仕訳で使っている勘定科目・補助科目は、削除できない。「表示」も外せない」）。
// 伝票は、確定したものも入力途中のものも数える。伝票のほか（ブックマーク・カード・按分の割合・資産）は、場所ごとに集める（削除できない理由を場所ごとに出すため）。

const NOW = '2026-01-05T10:00:00+09:00'
const DEVICE_ID = 'd_aaaaaaaaaaaa'
const BANK_A = 's_aaaaaaaaaaa1'
const CARD_SUB = 's_aaaaaaaaaaa2'

// office.json の勘定科目に、補助科目を足す（office.json から指す補助科目は、office.json の勘定科目に無いと、読み込みの検査を通らない）
function withOfficeSubAccount(office: OfficeFile, accountName: string, id: string, name: string, kana: string): OfficeFile {
  const edit = (account: Account): Account =>
    account.name === accountName ? { ...account, subAccounts: [...account.subAccounts, { id, name, kana, visible: true }] } : account
  return { ...office, accounts: office.accounts.map(edit) }
}

// 普通預金に補助科目「A銀行」、未払金に補助科目「架空のカード」のある、架空の帳簿（office.json とその年の帳簿のファイルの両方にある）
function createBooks(): { office: OfficeFile; year: YearFile } {
  const created = createOfficeFile({ year: 2026, name: '架空の事業所', deviceId: DEVICE_ID, now: NOW, random: () => 0.5 })
  const office = withOfficeSubAccount(withOfficeSubAccount(created, '普通預金', BANK_A, 'A銀行', 'AGINKOU'), '未払金', CARD_SUB, '架空のカード', 'KAKUUNOKADO')
  const base = createYearFile({ office: created, year: 2026, filing: 'blue', deviceId: DEVICE_ID, now: NOW })
  const withBank = editAccount(base, '普通預金', (account) => ({ ...account, subAccounts: [subAccount(BANK_A, 'A銀行', 'AGINKOU')] }))
  const year = editAccount(withBank, '未払金', (account) => ({ ...account, subAccounts: [subAccount(CARD_SUB, '架空のカード', 'KAKUUNOKADO')] }))
  return { office, year }
}

function idOf(year: YearFile, name: string): string {
  return accountByName(year, name).id
}

describe('collectAccountUsage', () => {
  it('伝票もほかの設定も無い帳簿では、どれも指されていない', () => {
    const { office, year } = createBooks()

    const usage = collectAccountUsage(office, year)

    for (const place of [usage.vouchers, usage.bookmarks, usage.cards, usage.allocations, usage.assets]) {
      expect([...place.accounts, ...place.subAccounts]).toEqual([])
    }
  })

  it('確定した伝票の借方・貸方の勘定科目と補助科目を集める', () => {
    const { office, year } = createBooks()
    const voucher = confirmedVoucher(
      { id: 'v_aaaaaaaaaaa1', no: 1, date: '2026-05-03' },
      entry(year, '消耗品費', 1280),
      entry(year, '普通預金', 1280, 'A銀行'),
      '架空の封筒',
    )

    const usage = collectAccountUsage(office, { ...year, vouchers: [voucher] })

    expect([...usage.vouchers.accounts].sort()).toEqual([idOf(year, '消耗品費'), idOf(year, '普通預金')].sort())
    expect([...usage.vouchers.subAccounts]).toEqual([BANK_A])
    for (const place of [usage.bookmarks, usage.cards, usage.allocations, usage.assets]) expect(place.accounts.size).toBe(0)
  })

  it('入力途中の伝票が指す勘定科目も集める。勘定科目が入っていない欄の補助科目も集める', () => {
    const { office, year } = createBooks()
    const cash = accountByName(year, '現金')
    const voucher = draftVoucher(
      { id: 'v_aaaaaaaaaaa1', no: 1, date: null },
      { accountId: cash.id, accountName: cash.name, subAccountId: null, subAccountName: null, amount: null },
      { accountId: null, accountName: null, subAccountId: BANK_A, subAccountName: 'A銀行', amount: null },
      '入力途中の見本',
    )

    const usage = collectAccountUsage(office, { ...year, vouchers: [voucher] })

    expect([...usage.vouchers.accounts]).toEqual([cash.id])
    expect([...usage.vouchers.subAccounts]).toEqual([BANK_A])
  })

  it('ブックマーク・カード・按分の割合が指す勘定科目と補助科目は、伝票とは別に、場所ごとに集める', () => {
    const { office, year } = createBooks()
    const deposit = idOf(year, '普通預金')
    const rent = idOf(year, '地代家賃')
    const communication = idOf(year, '通信費')
    const withSettings: OfficeFile = {
      ...office,
      bookmarks: [{ id: 'b_aaaaaaaaaaa1', name: '架空の家賃', lines: [{ debit: { accountId: rent, subAccountId: null, amount: null }, credit: null, text: '' }] }],
      cards: [
        {
          id: 'c_aaaaaaaaaaa1',
          name: '架空のカード',
          unpaidSubAccountId: CARD_SUB,
          payFrom: { type: 'book', accountId: deposit, subAccountId: BANK_A },
          closingDay: 15,
          payMonthOffset: 1,
          payDay: 10,
          holidayRule: 'next',
        },
        { id: 'c_aaaaaaaaaaa2', name: '架空の家計のカード', unpaidSubAccountId: null, payFrom: { type: 'private' }, closingDay: null, payMonthOffset: null, payDay: null, holidayRule: null },
      ],
      allocations: [{ id: 'p_aaaaaaaaaaa1', accountId: communication, subAccountId: null, businessPercent: 60 }],
    }

    const usage = collectAccountUsage(withSettings, year)

    expect(validateOfficeFile(withSettings)).toEqual([])
    expect([...usage.bookmarks.accounts]).toEqual([rent])
    expect(usage.bookmarks.subAccounts.size).toBe(0)
    // カードは、引き落とし口座の勘定科目・補助科目と、未払金の補助科目
    expect([...usage.cards.accounts]).toEqual([deposit])
    expect([...usage.cards.subAccounts].sort()).toEqual([BANK_A, CARD_SUB].sort())
    expect([...usage.allocations.accounts]).toEqual([communication])
    expect(usage.assets.accounts.size).toBe(0)
    expect(usage.vouchers.accounts.size).toBe(0)
  })

  it('その年の帳簿のファイルの按分の割合・カードの利用・資産が指す勘定科目も、場所ごとに集める（カードの利用は、カードに入る）', () => {
    const { office, year } = createBooks()
    const utilities = idOf(year, '水道光熱費')
    const supplies = idOf(year, '消耗品費')
    const equipment = idOf(year, '工具器具備品')
    const withSettings: YearFile = {
      ...year,
      allocations: [{ id: 'p_aaaaaaaaaaa1', accountId: utilities, subAccountId: null, businessPercent: 50 }],
      cardUses: [
        { id: 'u_aaaaaaaaaaa1', cardId: 'c_aaaaaaaaaaa1', subAccountId: null, text: '架空の文具', payDate: null, payDateEdited: false, businessPercent: null, draft: false, date: '2026-05-03', accountId: supplies, amount: 500 },
        { id: 'u_aaaaaaaaaaa2', cardId: 'c_aaaaaaaaaaa1', subAccountId: null, text: '', payDate: null, payDateEdited: false, businessPercent: null, draft: true, date: null, accountId: null, amount: null },
      ],
      assets: [
        {
          id: 'e_aaaaaaaaaaa1',
          name: '架空のパソコン',
          accountId: equipment,
          acquiredOn: '2026-02-01',
          cost: 200000,
          method: 'straightLine',
          assetType: 'computer',
          usefulLife: 4,
          rate: 0.25,
          businessPercent: 100,
          openingBookValue: 0,
          depreciation: 45834,
          closingBookValue: 154166,
          disposedOn: null,
        },
      ],
    }

    const usage = collectAccountUsage(office, withSettings)

    expect([...usage.allocations.accounts]).toEqual([utilities])
    expect([...usage.cards.accounts]).toEqual([supplies])
    expect([...usage.assets.accounts]).toEqual([equipment])
    expect(usage.bookmarks.accounts.size).toBe(0)
    for (const place of [usage.allocations, usage.cards, usage.assets]) expect(place.subAccounts.size).toBe(0)
  })

  // 補助科目の ID は、ブックマークの借方と貸方（保存形式.md 3.3）、按分の割合（3.5・4.5）、カードの利用（4.4）にもある
  it('ブックマークの借方と貸方、office.json と年度の按分の割合、カードの利用が指す補助科目も、場所ごとに集める', () => {
    const { office, year: base } = createBooks()
    const RENT_SUB = 's_aaaaaaaaaaa3'
    const COMMUNICATION_SUB = 's_aaaaaaaaaaa4'
    const UTILITIES_SUB = 's_aaaaaaaaaaa5'
    const SUPPLIES_SUB = 's_aaaaaaaaaaa6'
    const withSubs = [
      ['地代家賃', RENT_SUB, '架空の事務所'],
      ['通信費', COMMUNICATION_SUB, '架空の回線'],
      ['水道光熱費', UTILITIES_SUB, '架空の電気'],
      ['消耗品費', SUPPLIES_SUB, '架空の文具'],
    ].reduce((current, [name, id, subName]) => editAccount(current, name, (account) => ({ ...account, subAccounts: [subAccount(id, subName, '')] })), base)
    const rent = idOf(withSubs, '地代家賃')
    const deposit = idOf(withSubs, '普通預金')
    const communication = idOf(withSubs, '通信費')
    const utilities = idOf(withSubs, '水道光熱費')
    const supplies = idOf(withSubs, '消耗品費')
    const withOfficeReferences: OfficeFile = {
      ...withOfficeSubAccount(withOfficeSubAccount(office, '地代家賃', RENT_SUB, '架空の事務所', ''), '通信費', COMMUNICATION_SUB, '架空の回線', ''),
      bookmarks: [
        {
          id: 'b_aaaaaaaaaaa1',
          name: '架空の家賃',
          lines: [{ debit: { accountId: rent, subAccountId: RENT_SUB, amount: null }, credit: { accountId: deposit, subAccountId: BANK_A, amount: null }, text: '' }],
        },
      ],
      allocations: [{ id: 'p_aaaaaaaaaaa1', accountId: communication, subAccountId: COMMUNICATION_SUB, businessPercent: 60 }],
    }
    const withYearReferences: YearFile = {
      ...withSubs,
      allocations: [{ id: 'p_aaaaaaaaaaa2', accountId: utilities, subAccountId: UTILITIES_SUB, businessPercent: 50 }],
      cardUses: [
        { id: 'u_aaaaaaaaaaa1', cardId: 'c_aaaaaaaaaaa1', subAccountId: SUPPLIES_SUB, text: '架空の文具', payDate: null, payDateEdited: false, businessPercent: null, draft: false, date: '2026-05-03', accountId: supplies, amount: 500 },
      ],
    }

    const usage = collectAccountUsage(withOfficeReferences, withYearReferences)

    expect(validateOfficeFile(withOfficeReferences)).toEqual([])
    expect([...usage.bookmarks.accounts].sort()).toEqual([rent, deposit].sort())
    expect([...usage.bookmarks.subAccounts].sort()).toEqual([RENT_SUB, BANK_A].sort())
    expect([...usage.allocations.subAccounts].sort()).toEqual([COMMUNICATION_SUB, UTILITIES_SUB].sort())
    expect([...usage.cards.subAccounts]).toEqual([SUPPLIES_SUB])
    for (const place of [usage.vouchers, usage.assets]) expect(place.subAccounts.size).toBe(0)
  })
})
