// 合計残高試算表（core/ledger）のテストに使う、架空の帳簿。
// 見本の帳簿（createSampleYear）の科目の一覧を使い、開始残高と伝票を、手で計算できる数字に置き換える。
// 損益計算書の全部のまとまり（収入金額・期首商品棚卸高・当期商品仕入高・期末商品棚卸高・経費・繰戻額等・繰入額等）に記入があり、
// 貸借がまとまりと逆の科目（貸倒引当金・売上値引）にも記入がある。
// テストが書き換えても他のテストに響かないよう、呼ぶたびに新しく作る。
import type { Voucher, VoucherEntry, YearFile } from '@core/model'
import { ACCOUNT, SUB_ACCOUNT, createSampleYear } from './sampleBook'
import { withLastVoucherNo } from './lastVoucherNo'

// 見本の帳簿に無い科目の ID（createInitialAccounts の並び順で決まる）
export const TRIAL_ACCOUNT = {
  pettyCash: 'k_002', // 小口現金（動きが無い）
  merchandise: 'k_011', // 商品
  suspensePayment: 'k_021', // 仮払金（借方・貸方が同じ額で、残高は0）
  doubtfulAllowance: 'k_024', // 貸倒引当金（その他の流動資産の、貸方の科目）
  salesDiscount: 'k_063', // 売上値引（収入金額の、借方の科目）
  openingMerchandise: 'k_065', // 期首商品棚卸高（区分は仕入関係、集計先は openingStock）
  openingProduct: 'k_066', // 期首製品棚卸高（集計先は openingStock）
  purchase: 'k_067', // 商品仕入高
  closingMerchandise: 'k_070', // 期末商品棚卸高（集計先は closingStock）
  closingProduct: 'k_071', // 期末製品棚卸高（集計先は closingStock）
  miscIncome: 'k_099', // 雑収入
  allowanceReversal: 'k_100', // 貸倒引当金戻入（集計先は reversal）
  allowanceProvision: 'k_107', // 貸倒引当金繰入（集計先は provision）
  familyWages: 'k_111', // 専従者給与（区分は その他、集計先は provision）
} as const

const CREATED_AT = '2024-12-01T10:00:00+09:00'

// 開始残高。ここに無い科目・補助科目は0。
// 資産 = 普通預金 1,250,000 + 商品 30,000 − 貸倒引当金 3,000 + 工具器具備品 195,000 = 1,472,000 = 元入金
const OPENING: Record<string, number> = {
  [ACCOUNT.ordinaryDeposit]: 1250000,
  [SUB_ACCOUNT.bankA]: 800000,
  [SUB_ACCOUNT.bankB]: 450000,
  [TRIAL_ACCOUNT.merchandise]: 30000,
  [TRIAL_ACCOUNT.doubtfulAllowance]: 3000,
  [ACCOUNT.equipment]: 195000,
  [ACCOUNT.capital]: 1472000,
}

function entry(accountId: string, amount: number): VoucherEntry {
  // 名前は読み込みに使わないので、ID をそのまま入れる。
  return { accountId, accountName: accountId, subAccountId: null, subAccountName: null, amount }
}

function voucher(id: string, no: number, date: string, isClosing: boolean, debitId: string, creditId: string, amount: number): Voucher {
  return {
    id,
    no,
    date,
    closing: isClosing,
    kind: 'transfer',
    draft: false,
    origin: null,
    lines: [{ debit: entry(debitId, amount), credit: entry(creditId, amount), text: '試算表の見本' }],
    createdAt: CREATED_AT,
    enteredAt: CREATED_AT,
    businessPercent: null,
    updatedAt: CREATED_AT,
  }
}

// 伝票（どれも確定）。
// 1月: 売上 500,000、売上値引 20,000、雑収入 10,000、仕入 200,000
// 2月: 地代家賃 60,000、消耗品費 5,000、仮払金の出し入れ 8,000
// 決算整理: 期首商品棚卸高 30,000、期末商品棚卸高 40,000、貸倒引当金繰入 9,000、貸倒引当金戻入 3,000
const TRIAL_VOUCHERS: Voucher[] = [
  voucher('v_t1a2b3c4d5e6', 1, '2024-01-10', false, ACCOUNT.cash, ACCOUNT.sales, 500000),
  voucher('v_t2a2b3c4d5e6', 2, '2024-01-15', false, TRIAL_ACCOUNT.salesDiscount, ACCOUNT.cash, 20000),
  voucher('v_t3a2b3c4d5e6', 3, '2024-01-20', false, ACCOUNT.cash, TRIAL_ACCOUNT.miscIncome, 10000),
  voucher('v_t4a2b3c4d5e6', 4, '2024-01-25', false, TRIAL_ACCOUNT.purchase, ACCOUNT.cash, 200000),
  voucher('v_t5a2b3c4d5e6', 5, '2024-02-01', false, ACCOUNT.rent, ACCOUNT.ordinaryDeposit, 60000),
  voucher('v_t6a2b3c4d5e6', 6, '2024-02-05', false, ACCOUNT.supplies, ACCOUNT.cash, 5000),
  voucher('v_t7a2b3c4d5e6', 7, '2024-02-10', false, TRIAL_ACCOUNT.suspensePayment, ACCOUNT.cash, 8000),
  voucher('v_t8a2b3c4d5e6', 8, '2024-02-20', false, ACCOUNT.cash, TRIAL_ACCOUNT.suspensePayment, 8000),
  voucher('v_t9a2b3c4d5e6', 9, '2024-12-31', true, TRIAL_ACCOUNT.openingMerchandise, TRIAL_ACCOUNT.merchandise, 30000),
  voucher('v_t10b3c4d5e6x', 10, '2024-12-31', true, TRIAL_ACCOUNT.merchandise, TRIAL_ACCOUNT.closingMerchandise, 40000),
  voucher('v_t11b3c4d5e6x', 11, '2024-12-31', true, TRIAL_ACCOUNT.allowanceProvision, TRIAL_ACCOUNT.doubtfulAllowance, 9000),
  voucher('v_t12b3c4d5e6x', 12, '2024-12-31', true, TRIAL_ACCOUNT.doubtfulAllowance, TRIAL_ACCOUNT.allowanceReversal, 3000),
]

export function createTrialBalanceYear(): YearFile {
  const year = createSampleYear()
  return withLastVoucherNo({
    ...year,
    accounts: year.accounts.map((account) => ({
      ...account,
      opening: OPENING[account.id] ?? 0,
      subAccounts: account.subAccounts.map((sub) => ({ ...sub, opening: OPENING[sub.id] ?? 0 })),
    })),
    vouchers: structuredClone(TRIAL_VOUCHERS),
    // 入力途中のカードの行も「入力途中の行」に数える（要件定義.md 5.6）。帳票のテストは伝票の件数で確かめるので、見本の入力途中のカードの行（u_5k9m3x7c1v4n）は除く
    cardUses: year.cardUses.filter((cardUse) => !cardUse.draft),
  })
}
