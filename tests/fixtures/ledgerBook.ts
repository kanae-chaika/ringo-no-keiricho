// 帳票の計算（core/ledger）のテストに使う、架空の帳簿。
// 見本の帳簿（createSampleYear）に、期間・並び順・残高を確かめるための確定した伝票を足す。
// テストが書き換えても他のテストに響かないよう、呼ぶたびに新しく作る。
import type { Voucher, YearFile } from '@core/model'
import { ACCOUNT, SUB_ACCOUNT, createSampleYear } from './sampleBook'
import { withLastVoucherNo } from './lastVoucherNo'

const CREATED_AT = '2024-12-01T10:00:00+09:00'

// 見本の帳簿の開始残高を変える分。
// 普通預金・未払金は、科目の開始残高を補助科目の合計より大きくし、補助科目を付けていない分の開始残高が0にならないようにする。
const OPENING: Record<string, number> = {
  [ACCOUNT.cash]: 50000,
  [ACCOUNT.ordinaryDeposit]: 1300000, // A銀行 800,000・B銀行 450,000・付けていない分 50,000
  [ACCOUNT.unpaid]: 30000, // Aカード 10,000・付けていない分 20,000
  [SUB_ACCOUNT.cardA]: 10000,
  [ACCOUNT.capital]: 1515000,
}

// 足す伝票。同じ日付（2月10日）の伝票は、no の大きいほうを配列の先に置く。
const EXTRA_VOUCHERS: Voucher[] = [
  {
    // 普通預金に補助科目を付けない行
    id: 'v_8c2v6n1m4x9k',
    no: 9,
    date: '2024-01-25',
    closing: false,
    kind: 'cashbook',
    draft: false,
    origin: null,
    lines: [
      {
        debit: { accountId: ACCOUNT.ordinaryDeposit, accountName: '普通預金', subAccountId: null, subAccountName: null, amount: 33000 },
        credit: { accountId: ACCOUNT.sales, accountName: '売上高', subAccountId: null, subAccountName: null, amount: 33000 },
        text: '見本の入金',
      },
    ],
    createdAt: CREATED_AT,
    enteredAt: CREATED_AT,
    businessPercent: null,
    updatedAt: CREATED_AT,
  },
  {
    // 貸方の科目（売上高）が借方に来る行
    id: 'v_4n9m2x7c5v1k',
    no: 11,
    date: '2024-02-10',
    closing: false,
    kind: 'cashbook',
    draft: false,
    origin: null,
    lines: [
      {
        debit: { accountId: ACCOUNT.sales, accountName: '売上高', subAccountId: null, subAccountName: null, amount: 1000 },
        credit: { accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount: 1000 },
        text: '見本の返金',
      },
    ],
    createdAt: CREATED_AT,
    enteredAt: CREATED_AT,
    businessPercent: null,
    updatedAt: CREATED_AT,
  },
  {
    // 未払金に補助科目を付けない行
    id: 'v_1x5c9v3n7m2k',
    no: 10,
    date: '2024-02-10',
    closing: false,
    kind: 'transfer',
    draft: false,
    origin: null,
    lines: [
      {
        debit: { accountId: ACCOUNT.supplies, accountName: '消耗品費', subAccountId: null, subAccountName: null, amount: 800 },
        credit: { accountId: ACCOUNT.unpaid, accountName: '未払金', subAccountId: null, subAccountName: null, amount: 800 },
        text: '見本の文房具',
      },
    ],
    createdAt: CREATED_AT,
    enteredAt: CREATED_AT,
    businessPercent: null,
    updatedAt: CREATED_AT,
  },
  {
    // 決算整理ではない、12月31日の伝票
    id: 'v_6m1x4c8v2n5k',
    no: 12,
    date: '2024-12-31',
    closing: false,
    kind: 'cashbook',
    draft: false,
    origin: null,
    lines: [
      {
        debit: { accountId: ACCOUNT.ordinaryDeposit, accountName: '普通預金', subAccountId: SUB_ACCOUNT.bankB, subAccountName: 'B銀行', amount: 20000 },
        credit: { accountId: ACCOUNT.sales, accountName: '売上高', subAccountId: null, subAccountName: null, amount: 20000 },
        text: '見本の年末の売上',
      },
    ],
    createdAt: CREATED_AT,
    enteredAt: CREATED_AT,
    businessPercent: null,
    updatedAt: CREATED_AT,
  },
]

// 伝票の配列の並び（no）: 1, 2, 3（入力途中）, 4, 5, 6, 7（決算整理）, 8（決算整理）, 9, 11, 10, 12
export function createLedgerYear(): YearFile {
  const year = createSampleYear()
  return withLastVoucherNo({
    ...year,
    accounts: year.accounts.map((account) => ({
      ...account,
      opening: OPENING[account.id] ?? account.opening,
      subAccounts: account.subAccounts.map((sub) => ({ ...sub, opening: OPENING[sub.id] ?? sub.opening })),
    })),
    vouchers: [...year.vouchers, ...structuredClone(EXTRA_VOUCHERS)],
    // 入力途中のカードの行も「入力途中の行」に数える（要件定義.md 5.6）。帳票のテストは伝票の件数で確かめるので、見本の入力途中のカードの行（u_5k9m3x7c1v4n）は除く
    cardUses: year.cardUses.filter((cardUse) => !cardUse.draft),
  })
}

// 入力途中の伝票。科目の ID と金額がすべて入っていても、計算に入らないことを確かめるために使う。
export function createDraftVoucher(id: string, no: number, date: string | null, isClosing: boolean): Voucher {
  return {
    id,
    no,
    date,
    closing: isClosing,
    kind: 'transfer',
    draft: true,
    origin: null,
    lines: [
      {
        debit: { accountId: ACCOUNT.ordinaryDeposit, accountName: '普通預金', subAccountId: SUB_ACCOUNT.bankA, subAccountName: 'A銀行', amount: 7000 },
        credit: { accountId: ACCOUNT.sales, accountName: '売上高', subAccountId: null, subAccountName: null, amount: 7000 },
        text: '入力途中の見本',
      },
      {
        debit: { accountId: ACCOUNT.unpaid, accountName: '未払金', subAccountId: null, subAccountName: null, amount: 900 },
        credit: { accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount: 900 },
        text: '',
      },
    ],
    createdAt: CREATED_AT,
    // 番号を持つ入力途中の伝票は、帳簿に入ったあと入力途中に戻ったもの（保存形式.md 4.7）なので、記帳日も持つ
    enteredAt: CREATED_AT,
    businessPercent: null,
    updatedAt: CREATED_AT,
  }
}
