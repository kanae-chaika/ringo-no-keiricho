// 見本の帳簿（架空の事業所・架空の取引）。
// 保存形式.md の例に出てくる種類（出納帳の伝票、振替伝票、入力途中の伝票、決算整理、補助科目、
// カード、カードの利用、按分の割合、ブックマーク、摘要、資産）を一通り含める。
// 往復で同じ値に戻るよう、伝票は no の順に並べ、行の名前は科目の一覧と同じにする。
// テストが書き換えても他のテストに響かないよう、呼ぶたびに新しく作る。
import { OFFICE_FILE_FORMAT, SAVE_FORMAT_VERSION, YEAR_FILE_FORMAT, createInitialAccounts } from '@core/model'
import type { Account, OfficeFile, SubAccount, YearAccount, YearFile } from '@core/model'

export const SAMPLE_DEVICE_ID = 'd_4h8s2k9w1m3p'
export const SAMPLE_OFFICE_ID = 'o_9x2c7v5b1n4m'
export const SAMPLE_OFFICE_NAME = '見本の事業所'
export const SAMPLE_YEAR = 2024

// 科目の ID（createInitialAccounts の並び順で決まる）
export const ACCOUNT = {
  cash: 'k_001', // 現金
  ordinaryDeposit: 'k_004', // 普通預金
  ownerDraw: 'k_026', // 事業主貸
  equipment: 'k_032', // 工具器具備品
  unpaid: 'k_048', // 未払金
  capital: 'k_061', // 元入金
  sales: 'k_062', // 売上高
  communication: 'k_083', // 通信費
  utilities: 'k_084', // 水道光熱費
  supplies: 'k_087', // 消耗品費
  depreciation: 'k_093', // 減価償却費
  rent: 'k_094', // 地代家賃
} as const

// 補助科目の ID
export const SUB_ACCOUNT = {
  bankA: 's_2m8x4k1p9q7c', // 普通預金 / A銀行
  bankB: 's_6t1y4u7i2o5p', // 普通預金 / B銀行
  cardA: 's_7q2w5e8r1t4y', // 未払金 / Aカード
  phone: 's_9a3s7d1f5g2h', // 通信費 / 電話
} as const

export const BOOK_CARD_ID = 'c_8n4m1x6c2v9k'
export const PRIVATE_CARD_ID = 'c_3v7n1m5x9c2k'

const SUB_ACCOUNTS: Record<string, SubAccount[]> = {
  [ACCOUNT.ordinaryDeposit]: [
    { id: SUB_ACCOUNT.bankA, name: 'A銀行', kana: 'AGINKOU', visible: true },
    { id: SUB_ACCOUNT.bankB, name: 'B銀行', kana: 'BGINKOU', visible: true },
  ],
  [ACCOUNT.unpaid]: [{ id: SUB_ACCOUNT.cardA, name: 'Aカード', kana: 'ACARD', visible: true }],
  [ACCOUNT.communication]: [{ id: SUB_ACCOUNT.phone, name: '電話', kana: 'DENWA', visible: true }],
}

function sampleAccounts(): Account[] {
  return createInitialAccounts().map((account) => ({
    ...account,
    subAccounts: (SUB_ACCOUNTS[account.id] ?? []).map((sub) => ({ ...sub })),
  }))
}

export function createSampleOffice(): OfficeFile {
  return {
    format: OFFICE_FILE_FORMAT,
    version: SAVE_FORMAT_VERSION,
    revision: 12,
    savedAt: '2024-12-10T09:30:00+09:00',
    savedBy: SAMPLE_DEVICE_ID,
    id: SAMPLE_OFFICE_ID,
    name: SAMPLE_OFFICE_NAME,
    accounts: sampleAccounts(),
    descriptions: [{ id: 't_5c1v8n3m7k2x', text: '1月分', kana: '1GATSU' }],
    bookmarks: [
      {
        id: 'b_3k9m2x7c5v1n',
        name: '家賃の支払い',
        lines: [
          {
            debit: { accountId: ACCOUNT.rent, subAccountId: null, amount: 70000 },
            credit: { accountId: ACCOUNT.ordinaryDeposit, subAccountId: SUB_ACCOUNT.bankA, amount: 70000 },
            text: '家賃',
          },
          {
            debit: { accountId: ACCOUNT.utilities, subAccountId: null, amount: null },
            credit: { accountId: ACCOUNT.ordinaryDeposit, subAccountId: SUB_ACCOUNT.bankA, amount: null },
            text: '電気代',
          },
        ],
      },
    ],
    cards: [
      {
        id: BOOK_CARD_ID,
        name: 'Aカード',
        unpaidSubAccountId: SUB_ACCOUNT.cardA,
        payFrom: { type: 'book', accountId: ACCOUNT.ordinaryDeposit, subAccountId: SUB_ACCOUNT.bankA },
        closingDay: 31,
        payMonthOffset: 1,
        payDay: 27,
        holidayRule: 'next',
      },
      {
        id: PRIVATE_CARD_ID,
        name: 'Bカード',
        unpaidSubAccountId: null,
        payFrom: { type: 'private' },
        closingDay: null,
        payMonthOffset: null,
        payDay: null,
        holidayRule: null,
      },
    ],
    allocations: [
      { id: 'p_1x7c3v9n5m2k', accountId: ACCOUNT.rent, subAccountId: null, businessPercent: 30 },
      { id: 'p_8k2m6x4c9v1n', accountId: ACCOUNT.communication, subAccountId: SUB_ACCOUNT.phone, businessPercent: 50 },
    ],
    years: [],
    procedures: [],
  }
}

// 開始残高。ここに無い科目・補助科目は0。
const OPENING: Record<string, number> = {
  [ACCOUNT.ordinaryDeposit]: 1250000,
  [SUB_ACCOUNT.bankA]: 800000,
  [SUB_ACCOUNT.bankB]: 450000,
  [ACCOUNT.equipment]: 195000,
  [ACCOUNT.capital]: 1445000,
}

function yearAccounts(accounts: Account[]): YearAccount[] {
  return accounts.map((account) => ({
    ...account,
    opening: OPENING[account.id] ?? 0,
    subAccounts: account.subAccounts.map((sub) => ({ ...sub, opening: OPENING[sub.id] ?? 0 })),
  }))
}

const CREATED_AT = '2024-01-21T10:02:11+09:00'

// vouchers の並び（テストが場所を書くときに使う）
// [0] no1 出納帳 / [1] no2 振替（3行） / [2] no3 入力途中 / [3] no4 カードの利用
// [4] no5 カードの引き落とし / [5] no6 取り込み / [6] no7 按分（決算整理） / [7] no8 減価償却（決算整理）
export function createSampleYear(): YearFile {
  const office = createSampleOffice()
  return {
    format: YEAR_FILE_FORMAT,
    version: SAVE_FORMAT_VERSION,
    revision: 348,
    savedAt: '2024-12-10T09:30:00+09:00',
    savedBy: SAMPLE_DEVICE_ID,
    officeId: SAMPLE_OFFICE_ID,
    officeName: SAMPLE_OFFICE_NAME,
    year: SAMPLE_YEAR,
    revisionOf: null,
    filing: 'blue',
    status: 'open',
    closedAt: null,
    opening: { mode: 'manual', from: null, fromRevision: null },
    accounts: yearAccounts(office.accounts),
    lastVoucherNo: 8,
    vouchers: [
      {
        id: 'v_4k8m2x6c1v9n',
        no: 1,
        date: '2024-01-20',
        closing: false,
        kind: 'cashbook',
        draft: false,
        origin: null,
        lines: [
          {
            debit: { accountId: ACCOUNT.communication, accountName: '通信費', subAccountId: SUB_ACCOUNT.phone, subAccountName: '電話', amount: 5500 },
            credit: { accountId: ACCOUNT.ordinaryDeposit, accountName: '普通預金', subAccountId: SUB_ACCOUNT.bankA, subAccountName: 'A銀行', amount: 5500 },
            text: '1月分',
          },
        ],
        createdAt: CREATED_AT,
        enteredAt: CREATED_AT,
        businessPercent: null,
        updatedAt: CREATED_AT,
      },
      {
        // うるう年の2月29日。借方だけの行と貸方だけの行を含む。
        id: 'v_7m3x9c2v5n1k',
        no: 2,
        date: '2024-02-29',
        closing: false,
        kind: 'transfer',
        draft: false,
        origin: null,
        lines: [
          {
            debit: { accountId: ACCOUNT.rent, accountName: '地代家賃', subAccountId: null, subAccountName: null, amount: 70000 },
            credit: { accountId: ACCOUNT.ordinaryDeposit, accountName: '普通預金', subAccountId: SUB_ACCOUNT.bankA, subAccountName: 'A銀行', amount: 70000 },
            text: '家賃',
          },
          {
            debit: { accountId: ACCOUNT.supplies, accountName: '消耗品費', subAccountId: null, subAccountName: null, amount: 3300 },
            credit: null,
            text: '文房具',
          },
          {
            debit: null,
            credit: { accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount: 3300 },
            text: '',
          },
        ],
        createdAt: CREATED_AT,
        enteredAt: CREATED_AT,
        businessPercent: null,
        updatedAt: '2024-03-01T08:15:00+09:00',
      },
      {
        // 入力途中。科目の ID と金額が null の欄がある。科目の ID が null の欄は、名前も null。
        id: 'v_2c8v4n6m1x3k',
        no: 3,
        date: '2024-06-01',
        closing: false,
        kind: 'transfer',
        draft: true,
        origin: null,
        lines: [
          {
            debit: { accountId: null, accountName: null, subAccountId: null, subAccountName: null, amount: 2200 },
            credit: { accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount: null },
            text: '入力途中の見本',
          },
        ],
        createdAt: CREATED_AT,
        // 番号を持つ入力途中の伝票は、帳簿に入ったあと入力途中に戻ったもの（保存形式.md 4.7）なので、記帳日も持つ
        enteredAt: CREATED_AT,
        businessPercent: null,
        updatedAt: CREATED_AT,
      },
      {
        id: 'v_9n5m1x7c3v8k',
        no: 4,
        date: '2024-03-05',
        closing: false,
        kind: 'cardUse',
        draft: false,
        origin: { cardUseId: 'u_2x6c1v9n4k8m' },
        lines: [
          {
            debit: { accountId: ACCOUNT.communication, accountName: '通信費', subAccountId: SUB_ACCOUNT.phone, subAccountName: '電話', amount: 1320 },
            credit: { accountId: ACCOUNT.unpaid, accountName: '未払金', subAccountId: SUB_ACCOUNT.cardA, subAccountName: 'Aカード', amount: 1320 },
            text: 'サーバー代',
          },
        ],
        createdAt: CREATED_AT,
        enteredAt: CREATED_AT,
        businessPercent: null,
        updatedAt: CREATED_AT,
      },
      {
        id: 'v_5x1c9v3n7m2k',
        no: 5,
        date: '2024-04-30',
        closing: false,
        kind: 'cardPayment',
        draft: false,
        origin: { cardId: BOOK_CARD_ID, payDate: '2024-04-30' },
        lines: [
          {
            debit: { accountId: ACCOUNT.unpaid, accountName: '未払金', subAccountId: SUB_ACCOUNT.cardA, subAccountName: 'Aカード', amount: 1320 },
            credit: { accountId: ACCOUNT.ordinaryDeposit, accountName: '普通預金', subAccountId: SUB_ACCOUNT.bankA, subAccountName: 'A銀行', amount: 1320 },
            text: 'Aカード',
          },
        ],
        createdAt: CREATED_AT,
        enteredAt: CREATED_AT,
        businessPercent: null,
        updatedAt: CREATED_AT,
      },
      {
        id: 'v_1k6m3x8c4v2n',
        no: 6,
        date: '2024-05-10',
        closing: false,
        kind: 'import',
        draft: false,
        origin: { source: 'ringo', line: 12 },
        lines: [
          {
            debit: { accountId: ACCOUNT.ordinaryDeposit, accountName: '普通預金', subAccountId: SUB_ACCOUNT.bankB, subAccountName: 'B銀行', amount: 110000 },
            credit: { accountId: ACCOUNT.sales, accountName: '売上高', subAccountId: null, subAccountName: null, amount: 110000 },
            text: '見本商店',
          },
        ],
        createdAt: CREATED_AT,
        enteredAt: CREATED_AT,
        businessPercent: null,
        updatedAt: CREATED_AT,
      },
      {
        id: 'v_6v2n8m4x1c7k',
        no: 7,
        date: '2024-12-31',
        closing: true,
        kind: 'allocation',
        draft: false,
        origin: { allocationId: 'p_1x7c3v9n5m2k' },
        lines: [
          {
            debit: { accountId: ACCOUNT.ownerDraw, accountName: '事業主貸', subAccountId: null, subAccountName: null, amount: 49000 },
            credit: { accountId: ACCOUNT.rent, accountName: '地代家賃', subAccountId: null, subAccountName: null, amount: 49000 },
            text: '家賃の家事分',
          },
        ],
        createdAt: CREATED_AT,
        enteredAt: CREATED_AT,
        businessPercent: null,
        updatedAt: CREATED_AT,
      },
      {
        id: 'v_3m9x5c1v6n8k',
        no: 8,
        date: '2024-12-31',
        closing: true,
        kind: 'depreciation',
        draft: false,
        origin: { assetId: 'e_7c3v9n5m1x2k' },
        lines: [
          {
            debit: { accountId: ACCOUNT.depreciation, accountName: '減価償却費', subAccountId: null, subAccountName: null, amount: 60000 },
            credit: { accountId: ACCOUNT.equipment, accountName: '工具器具備品', subAccountId: null, subAccountName: null, amount: 60000 },
            text: 'ノートパソコン',
          },
        ],
        createdAt: CREATED_AT,
        enteredAt: CREATED_AT,
        businessPercent: null,
        updatedAt: CREATED_AT,
      },
    ],
    cardUses: [
      {
        id: 'u_2x6c1v9n4k8m',
        cardId: BOOK_CARD_ID,
        date: '2024-03-05',
        accountId: ACCOUNT.communication,
        subAccountId: SUB_ACCOUNT.phone,
        text: 'サーバー代',
        amount: 1320,
        payDate: '2024-04-30',
        payDateEdited: false,
        draft: false,
        businessPercent: null,
      },
      {
        id: 'u_8m4x2c6v1n9k',
        cardId: PRIVATE_CARD_ID,
        date: '2024-07-15',
        accountId: ACCOUNT.supplies,
        subAccountId: null,
        text: 'インク',
        amount: 880,
        payDate: null,
        payDateEdited: false,
        draft: false,
        businessPercent: null,
      },
      {
        // 入力途中。科目の ID と金額が null。
        id: 'u_5k9m3x7c1v4n',
        cardId: PRIVATE_CARD_ID,
        date: '2024-08-02',
        accountId: null,
        subAccountId: null,
        text: '',
        amount: null,
        payDate: null,
        payDateEdited: false,
        draft: true,
        businessPercent: null,
      },
    ],
    allocations: office.allocations.map((allocation) => ({ ...allocation })),
    assets: [
      {
        id: 'e_7c3v9n5m1x2k',
        name: 'ノートパソコン',
        assetType: 'computer',
        accountId: ACCOUNT.equipment,
        acquiredOn: '2023-04-10',
        cost: 240000,
        method: 'straightLine',
        usefulLife: 4,
        rate: 0.25,
        businessPercent: 85,
        openingBookValue: 195000,
        depreciation: 60000,
        closingBookValue: 135000,
        disposedOn: null,
      },
    ],
    history: [],
  }
}

// 型に合わない値を作るため、JSON の写しを any として書き換える。元の値は変えない。
export function broken(value: unknown, edit: (draft: any) => void): unknown {
  const draft = JSON.parse(JSON.stringify(value))
  edit(draft)
  return draft
}
