// 繰越と確定（core/closing）のテストに使う、架空の帳簿。
// 試算表の帳簿（createTrialBalanceYear）に、事業主貸・事業主借・補助科目・決算整理の伝票を足す。
// テストが書き換えても他のテストに響かないよう、呼ぶたびに新しく作る。
import type { Voucher, VoucherEntry, YearFile } from '@core/model'
import { ACCOUNT, SUB_ACCOUNT } from './sampleBook'
import { createTrialBalanceYear } from './trialBalanceBook'
import { withLastVoucherNo } from './lastVoucherNo'

// 見本の帳簿・試算表の帳簿に無い科目の ID（createInitialAccounts の並び順で決まる）
export const CLOSING_ACCOUNT = {
  ownerLoan: 'k_058', // 事業主借
} as const

// 足す補助科目の ID
export const CLOSING_SUB_ACCOUNT = {
  living: 's_4d9f2g6h1j8k', // 事業主貸 / 生活費
} as const

const CREATED_AT = '2024-12-01T10:00:00+09:00'

function entry(accountId: string, subAccountId: string | null, amount: number): VoucherEntry {
  // 名前は読み込みに使わないので、ID をそのまま入れる。
  return { accountId, accountName: accountId, subAccountId, subAccountName: subAccountId, amount }
}

function voucher(id: string, no: number, date: string, isClosing: boolean, debit: VoucherEntry, credit: VoucherEntry): Voucher {
  return {
    id,
    no,
    date,
    closing: isClosing,
    kind: 'transfer',
    draft: false,
    origin: null,
    lines: [{ debit, credit, text: '繰越の見本' }],
    createdAt: CREATED_AT,
    enteredAt: CREATED_AT,
    businessPercent: null,
    updatedAt: CREATED_AT,
  }
}

// 足す伝票（どれも確定）。
// 3月: 事業主貸（生活費）50,000 / 普通預金（A銀行）
// 4月: 現金 30,000 / 事業主借
// 5月: 普通預金（B銀行）120,000 / 売上高
// 6月: 通信費（電話）4,000 / 未払金（Aカード）
// 決算整理: 事業主貸（補助科目なし）18,000 / 地代家賃、減価償却費 60,000 / 工具器具備品
const CLOSING_VOUCHERS: Voucher[] = [
  voucher('v_c1a2b3c4d5e6', 13, '2024-03-10', false, entry(ACCOUNT.ownerDraw, CLOSING_SUB_ACCOUNT.living, 50000), entry(ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.bankA, 50000)),
  voucher('v_c2a2b3c4d5e6', 14, '2024-04-05', false, entry(ACCOUNT.cash, null, 30000), entry(CLOSING_ACCOUNT.ownerLoan, null, 30000)),
  voucher('v_c3a2b3c4d5e6', 15, '2024-05-20', false, entry(ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.bankB, 120000), entry(ACCOUNT.sales, null, 120000)),
  voucher('v_c4a2b3c4d5e6', 16, '2024-06-15', false, entry(ACCOUNT.communication, SUB_ACCOUNT.phone, 4000), entry(ACCOUNT.unpaid, SUB_ACCOUNT.cardA, 4000)),
  voucher('v_c5a2b3c4d5e6', 17, '2024-12-31', true, entry(ACCOUNT.ownerDraw, null, 18000), entry(ACCOUNT.rent, null, 18000)),
  voucher('v_c6a2b3c4d5e6', 18, '2024-12-31', true, entry(ACCOUNT.depreciation, null, 60000), entry(ACCOUNT.equipment, null, 60000)),
]

// 黒字の年（2024年、青色申告）。入力途中の伝票は無い。
// 開始残高の貸借: 借方 1,250,000 + 30,000 + 195,000 = 貸方 3,000 + 1,472,000 = 1,475,000
// 青色申告控除前所得 = 229,000（試算表の帳簿）+ 売上 120,000 + 家事分 18,000 − 減価償却費 60,000 − 通信費 4,000 = 303,000
// 終了残高（全期間）:
//   現金 315,000、普通預金 1,260,000（A銀行 750,000・B銀行 570,000・付けていない分 −60,000）、商品 40,000、
//   貸倒引当金 9,000、事業主貸 68,000（生活費 50,000）、工具器具備品 135,000、
//   未払金 4,000（Aカード 4,000）、事業主借 30,000、元入金 1,472,000
// 翌年の元入金 = 1,472,000 + 303,000 + 30,000 − 68,000 = 1,737,000
export function createClosingYear(): YearFile {
  const year = createTrialBalanceYear()
  return withLastVoucherNo({
    ...year,
    accounts: year.accounts.map((account) =>
      account.id === ACCOUNT.ownerDraw
        ? { ...account, subAccounts: [{ id: CLOSING_SUB_ACCOUNT.living, name: '生活費', kana: 'SEIKATSUHI', visible: true, opening: 0 }] }
        : account,
    ),
    vouchers: [...year.vouchers, ...structuredClone(CLOSING_VOUCHERS)],
    // 入力途中のカードの行が残る年は確定できない（要件定義.md 6章）ので、確定できる年にするため、見本の入力途中の行（u_5k9m3x7c1v4n）は除く
    cardUses: year.cardUses.filter((cardUse) => !cardUse.draft),
  })
}

// 赤字の年。黒字の年に、地代家賃 900,000 / 普通預金（補助科目なし）を足す。
// 青色申告控除前所得 = 303,000 − 900,000 = −597,000。普通預金の終了残高は 360,000。
// 翌年の元入金 = 1,472,000 − 597,000 + 30,000 − 68,000 = 837,000
export function createLossYear(): YearFile {
  const year = createClosingYear()
  return withLastVoucherNo({
    ...year,
    vouchers: [...year.vouchers, voucher('v_c7a2b3c4d5e6', 19, '2024-07-01', false, entry(ACCOUNT.rent, null, 900000), entry(ACCOUNT.ordinaryDeposit, null, 900000))],
  })
}

// 事業主貸・事業主借・元入金の、名前と ID を変えた帳簿の科目。役割（role）は元のまま。
export const RENAMED_ACCOUNT = {
  ownerDraw: { id: 'k_926', name: '店主への貸し' },
  ownerLoan: { id: 'k_958', name: '店主からの借り' },
  capital: { id: 'k_961', name: '事業の元手' },
} as const

const RENAMED_BY_ID: Record<string, { id: string; name: string }> = {
  [ACCOUNT.ownerDraw]: RENAMED_ACCOUNT.ownerDraw,
  [CLOSING_ACCOUNT.ownerLoan]: RENAMED_ACCOUNT.ownerLoan,
  [ACCOUNT.capital]: RENAMED_ACCOUNT.capital,
}

// 黒字の年と同じ金額で、事業主貸・事業主借・元入金の名前と ID だけが違う帳簿。
// 名前や決まった ID で科目を探す作りでは、正しく繰越せない。
export function createRenamedClosingYear(): YearFile {
  const year = createClosingYear()
  for (const line of year.vouchers.flatMap((target) => target.lines)) {
    for (const side of [line.debit, line.credit]) {
      if (side === null || side.accountId === null) continue
      const renamed = RENAMED_BY_ID[side.accountId]
      if (renamed === undefined) continue
      side.accountId = renamed.id
      side.accountName = renamed.name
    }
  }
  return {
    ...year,
    accounts: year.accounts.map((account) => ({ ...account, ...RENAMED_BY_ID[account.id] })),
  }
}
