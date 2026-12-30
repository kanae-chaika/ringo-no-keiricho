import { describe, expect, it } from 'vitest'
import { OFFICE_FILE_FORMAT, SAVE_FORMAT_VERSION, YEAR_FILE_FORMAT } from '@core/model'
import type {
  Account,
  Allocation,
  Asset,
  Bookmark,
  Card,
  CardUse,
  Description,
  OfficeFile,
  Voucher,
  YearAccount,
  YearFile,
} from '@core/model'

// 保存形式.md 2〜4章。型の検査は `yarn typecheck`（tsconfig.core.json が tests/ を含む）で行う。
// `@ts-expect-error` の行は、その型で受け付けてはいけない値。型エラーにならなければ typecheck が失敗する。
// 1つの文を1行に書き、エラーが別の行に出て見逃されないようにする。

// ---- 文書の例（受け付ける値） ----

const account: Account = {
  id: 'k_004',
  name: '普通預金',
  kana: 'FUTSUUYOKIN',
  category: 'cash',
  side: 'debit',
  total: 'cash',
  role: null,
  // 貸借対照表の勘定科目は、決算書の行を持たない（8章）
  formLine: null,
  visible: true,
  subAccounts: [{ id: 's_2m8x4k1p9q7c', name: 'A銀行', kana: 'AGINKOU', visible: true }],
}

const description: Description = { id: 't_5c1v8n3m7k2x', text: '1月分', kana: '1GATSU' }

const bookmark: Bookmark = {
  id: 'b_3k9m2x7c5v1n',
  name: '家賃の支払い',
  lines: [
    {
      debit: { accountId: 'k_094', subAccountId: null, amount: 70000 },
      credit: { accountId: 'k_004', subAccountId: 's_2m8x4k1p9q7c', amount: 70000 },
      text: '家賃',
    },
  ],
}

// ブックマークの金額は null でもよい。借方・貸方は null でもよい。
const bookmarkWithoutAmount: Bookmark = {
  id: 'b_0000000000aa',
  name: '金額なし',
  lines: [{ debit: { accountId: 'k_094', subAccountId: null, amount: null }, credit: null, text: '' }],
}

const bookCard: Card = {
  id: 'c_8n4m1x6c2v9k',
  name: 'Aカード',
  unpaidSubAccountId: 's_7q2w5e8r1t4y',
  payFrom: { type: 'book', accountId: 'k_004', subAccountId: 's_2m8x4k1p9q7c' },
  closingDay: 31,
  payMonthOffset: 1,
  payDay: 27,
  holidayRule: 'next',
}

// 引き落とし口座に補助科目がなければ、subAccountId だけ null。
const bookCardWithoutSubAccount: Card = { ...bookCard, payFrom: { type: 'book', accountId: 'k_004', subAccountId: null } }

const privateCard: Card = {
  id: 'c_0000000000bb',
  name: 'Bカード',
  unpaidSubAccountId: null,
  payFrom: { type: 'private' },
  closingDay: null,
  payMonthOffset: null,
  payDay: null,
  holidayRule: null,
}

const allocation: Allocation = {
  id: 'p_1x7c3v9n5m2k',
  accountId: 'k_094',
  subAccountId: null,
  businessPercent: 30,
}

const officeFile: OfficeFile = {
  format: 'ringo-no-keiricho/office',
  version: 1,
  revision: 12,
  savedAt: '2026-12-10T09:30:00+09:00',
  savedBy: 'd_4h8s2k9w1m3p',
  id: 'o_9x2c7v5b1n4m',
  name: 'サンプル事業所',
  accounts: [account],
  descriptions: [description],
  bookmarks: [bookmark, bookmarkWithoutAmount],
  cards: [bookCard, bookCardWithoutSubAccount, privateCard],
  allocations: [allocation],
  years: [{ year: 2026, folder: '.' }],
  procedures: [{ from: '2026-01-01', operator: '架空の記帳者', deadline: '翌月10日', location: '事務所', other: '' }],
}

const yearAccount: YearAccount = {
  id: 'k_004',
  name: '普通預金',
  kana: 'FUTSUUYOKIN',
  category: 'cash',
  side: 'debit',
  total: 'cash',
  role: null,
  formLine: null,
  visible: true,
  opening: 1250000,
  subAccounts: [
    { id: 's_2m8x4k1p9q7c', name: 'A銀行', kana: 'AGINKOU', visible: true, opening: 800000 },
    { id: 's_6t1y4u7i2o5p', name: 'B銀行', kana: 'BGINKOU', visible: true, opening: 450000 },
  ],
}

const cashbookVoucher: Voucher = {
  id: 'v_4k8m2x6c1v9n',
  no: 152,
  date: '2026-01-20',
  closing: false,
  kind: 'cashbook',
  draft: false,
  origin: null,
  lines: [
    {
      debit: { accountId: 'k_083', accountName: '通信費', subAccountId: 's_9a3s7d1f5g2h', subAccountName: '電話', amount: 5500 },
      credit: { accountId: 'k_004', accountName: '普通預金', subAccountId: 's_2m8x4k1p9q7c', subAccountName: 'A銀行', amount: 5500 },
      text: '1月分',
    },
  ],
  createdAt: '2026-01-21T10:02:11+09:00',
  enteredAt: '2026-01-21T10:02:11+09:00',
  businessPercent: null,
  updatedAt: '2026-01-21T10:02:11+09:00',
}

// 入力途中の伝票では、科目の ID と金額が null でもよい。科目の ID が null の欄は、名前も null。
const draftVoucher: Voucher = {
  ...cashbookVoucher,
  id: 'v_0000000000cc',
  kind: 'transfer',
  draft: true,
  lines: [
    {
      debit: { accountId: null, accountName: null, subAccountId: null, subAccountName: null, amount: null },
      credit: { accountId: 'k_083', accountName: '通信費', subAccountId: null, subAccountName: null, amount: null },
      text: '',
    },
  ],
}

// kind ごとの origin の形（4.3 の表）。
const importVoucher: Voucher = { ...cashbookVoucher, kind: 'import', origin: { source: 'ringo', line: 12 } }
const cardUseVoucher: Voucher = { ...cashbookVoucher, kind: 'cardUse', origin: { cardUseId: 'u_2x6c1v9n4k8m' } }
const cardPaymentVoucher: Voucher = { ...cashbookVoucher, kind: 'cardPayment', origin: { cardId: 'c_8n4m1x6c2v9k', payDate: '2026-02-27' } }
const allocationVoucher: Voucher = { ...cashbookVoucher, kind: 'allocation', origin: { allocationId: 'p_1x7c3v9n5m2k' } }
const depreciationVoucher: Voucher = { ...cashbookVoucher, kind: 'depreciation', origin: { assetId: 'e_7c3v9n5m1x2k' } }

const cardUse: CardUse = {
  id: 'u_2x6c1v9n4k8m',
  cardId: 'c_8n4m1x6c2v9k',
  date: '2026-01-20',
  accountId: 'k_083',
  subAccountId: null,
  text: 'サーバー代',
  amount: 1320,
  payDate: '2026-02-27',
  payDateEdited: false,
  draft: false,
  businessPercent: 50,
}

// 帳簿にない口座のカードでは、引き落とし日が null。
const privateCardUse: CardUse = { ...cardUse, payDate: null }

// 入力途中のカードの利用では、科目の ID と金額が null でもよい。
const draftCardUse: CardUse = { ...cardUse, id: 'u_0000000000dd', accountId: null, amount: null, draft: true }

const asset: Asset = {
  id: 'e_7c3v9n5m1x2k',
  name: 'ノートパソコン',
  assetType: 'computer',
  accountId: 'k_032',
  acquiredOn: '2025-04-10',
  cost: 240000,
  method: 'straightLine',
  usefulLife: 4,
  rate: 0.25,
  businessPercent: 85,
  openingBookValue: 195000,
  depreciation: 60000,
  closingBookValue: 135000,
  disposedOn: null,
}

const yearFile: YearFile = {
  format: 'ringo-no-keiricho/year',
  version: 1,
  revision: 348,
  savedAt: '2026-12-10T09:30:00+09:00',
  savedBy: 'd_4h8s2k9w1m3p',
  officeId: 'o_9x2c7v5b1n4m',
  officeName: 'サンプル事業所',
  year: 2026,
  revisionOf: null,
  filing: 'blue',
  status: 'open',
  closedAt: null,
  opening: { mode: 'followPrevious', from: '2025.json', fromRevision: 412 },
  accounts: [yearAccount],
  lastVoucherNo: 152,
  vouchers: [cashbookVoucher, draftVoucher, importVoucher, cardUseVoucher, cardPaymentVoucher, allocationVoucher, depreciationVoucher],
  cardUses: [cardUse, privateCardUse, draftCardUse],
  allocations: [allocation],
  assets: [asset],
  history: [],
}

const manualYearFile: YearFile = { ...yearFile, filing: 'white', status: 'closed', closedAt: '2027-03-01T10:00:00+09:00', revisionOf: '2025.json', opening: { mode: 'manual', from: null, fromRevision: null } }
const fixedYearFile: YearFile = { ...yearFile, opening: { mode: 'fixed', from: '2025.json', fromRevision: 412 } }

// 保存形式.md 3章・4章の冒頭の例を、そのままの形で書いたもの。
const officeFileExample: OfficeFile = {
  format: 'ringo-no-keiricho/office',
  version: 1,
  revision: 12,
  savedAt: '2026-12-10T09:30:00+09:00',
  savedBy: 'd_4h8s2k9w1m3p',
  id: 'o_9x2c7v5b1n4m',
  name: 'サンプル事業所',
  accounts: [],
  descriptions: [],
  bookmarks: [],
  cards: [],
  allocations: [],
  years: [{ year: 2026, folder: '.' }],
  procedures: [],
}

const yearFileExample: YearFile = {
  format: 'ringo-no-keiricho/year',
  version: 1,
  revision: 348,
  savedAt: '2026-12-10T09:30:00+09:00',
  savedBy: 'd_4h8s2k9w1m3p',
  officeId: 'o_9x2c7v5b1n4m',
  officeName: 'サンプル事業所',
  year: 2026,
  revisionOf: null,
  filing: 'blue',
  status: 'open',
  closedAt: null,
  opening: { mode: 'followPrevious', from: '2025.json', fromRevision: 412 },
  accounts: [],
  lastVoucherNo: 0,
  vouchers: [],
  cardUses: [],
  allocations: [],
  assets: [],
  history: [],
}

export const acceptedValues = [officeFileExample, yearFileExample, officeFile, yearFile, manualYearFile, fixedYearFile]

// ---- 受け付けてはいけない値 ----

const { role: _role, ...accountWithoutRole } = account
const { disposedOn: _disposedOn, ...assetWithoutDisposedOn } = asset
const { closedAt: _closedAt, ...yearFileWithoutClosedAt } = yearFile
const nullAmountEntry = { accountId: 'k_083', accountName: '通信費', subAccountId: null, subAccountName: null, amount: null }
const nullAccountEntry = { accountId: null, accountName: null, subAccountId: null, subAccountName: null, amount: 5500 }

export const rejectedValues = [
  // 区分・集計先・役割は、定義したキーだけ。集計先に区分のキー（sga）は入らない。
  // @ts-expect-error 区分のキーにない
  ((): Account => ({ ...account, category: 'unknown' }))(),
  // @ts-expect-error 集計先のキーにない
  ((): Account => ({ ...account, total: 'sga' }))(),
  // @ts-expect-error 役割のキーにない
  ((): Account => ({ ...account, role: 'owner' }))(),
  // @ts-expect-error 貸借は debit / credit だけ
  ((): Account => ({ ...account, side: 'both' }))(),
  // @ts-expect-error null でもよい項目も、キーは省けない
  ((): Account => accountWithoutRole)(),
  // @ts-expect-error null でもよい項目も、キーは省けない
  ((): Asset => assetWithoutDisposedOn)(),
  // @ts-expect-error null でもよい項目も、キーは省けない
  ((): YearFile => yearFileWithoutClosedAt)(),

  // カード: book と private を型で分ける。
  // @ts-expect-error 帳簿にない口座のカードに締め日は入らない
  ((): Card => ({ ...privateCard, closingDay: 31 }))(),
  // @ts-expect-error 帳簿にない口座のカードに未払金の補助科目は入らない
  ((): Card => ({ ...privateCard, unpaidSubAccountId: 's_7q2w5e8r1t4y' }))(),
  // @ts-expect-error 帳簿にある口座のカードの締め日は null にならない
  ((): Card => ({ ...bookCard, closingDay: null }))(),
  // @ts-expect-error 帳簿にある口座のカードの土日祝の扱いは null にならない
  ((): Card => ({ ...bookCard, holidayRule: null }))(),
  // @ts-expect-error 支払日の月は 0 / 1 / 2 だけ
  ((): Card => ({ ...bookCard, payMonthOffset: 3 }))(),
  // @ts-expect-error 土日祝の扱いは next / prev だけ
  ((): Card => ({ ...bookCard, holidayRule: 'after' }))(),
  // @ts-expect-error payFrom.type は book / private だけ
  ((): Card => ({ ...bookCard, payFrom: { type: 'bank', accountId: 'k_004', subAccountId: null } }))(),
  // @ts-expect-error 帳簿にある口座のカードの引き落とし口座（accountId）は null にならない
  ((): Card => ({ ...bookCard, payFrom: { type: 'book', accountId: null, subAccountId: null } }))(),

  // 伝票: 確定した伝票では、科目の ID と金額に null を入れない。
  // @ts-expect-error 確定した伝票の金額は null にならない
  ((): Voucher => ({ ...cashbookVoucher, lines: [{ debit: nullAmountEntry, credit: null, text: '' }] }))(),
  // @ts-expect-error 確定した伝票の科目の ID は null にならない
  ((): Voucher => ({ ...cashbookVoucher, lines: [{ debit: nullAccountEntry, credit: null, text: '' }] }))(),
  // @ts-expect-error kind は7つだけ
  ((): Voucher => ({ ...cashbookVoucher, kind: 'manual' }))(),
  // @ts-expect-error cardUse の伝票の origin は null にならない
  ((): Voucher => ({ ...cashbookVoucher, kind: 'cardUse', origin: null }))(),
  // @ts-expect-error cashbook の伝票の origin は null だけ
  ((): Voucher => ({ ...cashbookVoucher, kind: 'cashbook', origin: { cardUseId: 'u_2x6c1v9n4k8m' } }))(),
  // @ts-expect-error cardPayment の origin に cardUse の形は入らない
  ((): Voucher => ({ ...cashbookVoucher, kind: 'cardPayment', origin: { cardUseId: 'u_2x6c1v9n4k8m' } }))(),
  // @ts-expect-error 取り込みの origin.source は ringo・yayoi・moneyforward・csv だけ
  ((): Voucher => ({ ...cashbookVoucher, kind: 'import', origin: { source: 'otherApp', line: 1 } }))(),

  // 伝票の行の名前: 科目の ID が null の欄だけ、accountName が null。
  // @ts-expect-error 科目の ID が null の欄に、科目の名前は入らない
  ((): Voucher => ({ ...cashbookVoucher, kind: 'transfer', draft: true, lines: [{ debit: { accountId: null, accountName: '通信費', subAccountId: null, subAccountName: null, amount: null }, credit: null, text: '' }] }))(),
  // @ts-expect-error 科目の ID がある欄の科目の名前は null にならない（入力途中の伝票）
  ((): Voucher => ({ ...cashbookVoucher, kind: 'transfer', draft: true, lines: [{ debit: { accountId: 'k_083', accountName: null, subAccountId: null, subAccountName: null, amount: null }, credit: null, text: '' }] }))(),
  // @ts-expect-error 科目の ID がある欄の科目の名前は null にならない（確定した伝票）
  ((): Voucher => ({ ...cashbookVoucher, lines: [{ debit: { accountId: 'k_083', accountName: null, subAccountId: null, subAccountName: null, amount: 5500 }, credit: null, text: '' }] }))(),

  // カードの利用: 入力途中でない行では、科目の ID と金額に null を入れない。
  // @ts-expect-error 入力途中でないカードの利用の科目の ID は null にならない
  ((): CardUse => ({ ...cardUse, draft: false, accountId: null }))(),
  // @ts-expect-error 入力途中でないカードの利用の金額は null にならない
  ((): CardUse => ({ ...cardUse, draft: false, amount: null }))(),

  // ブックマークの行は、科目の名前を持たない。
  // @ts-expect-error ブックマークの行に accountName は入らない
  ((): Bookmark => ({ ...bookmark, lines: [{ debit: { accountId: 'k_094', accountName: '地代家賃', subAccountId: null, amount: 70000 }, credit: null, text: '' }] }))(),

  // その年の帳簿のファイルの決まった値。
  // @ts-expect-error status は open / closed だけ
  ((): YearFile => ({ ...yearFile, status: 'draft' }))(),
  // @ts-expect-error filing は blue / white だけ
  ((): YearFile => ({ ...yearFile, filing: 'red' }))(),
  // @ts-expect-error opening.mode は manual / followPrevious / fixed だけ
  ((): YearFile => ({ ...yearFile, opening: { mode: 'auto', from: null, fromRevision: null } }))(),
  // @ts-expect-error format は文書の2つの文字列だけ
  ((): OfficeFile => ({ ...officeFile, format: 'other/office' }))(),
]

describe('保存形式の定数', () => {
  it('保存形式の版は2', () => {
    expect(SAVE_FORMAT_VERSION).toBe(2)
  })

  it('format の文字列が文書どおり', () => {
    expect(OFFICE_FILE_FORMAT).toBe('ringo-no-keiricho/office')
    expect(YEAR_FILE_FORMAT).toBe('ringo-no-keiricho/year')
  })
})

