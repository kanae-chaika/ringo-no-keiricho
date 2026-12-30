import { describe, expect, it } from 'vitest'
import { carryOverOffice, carryOverYear, matchOpeningToPrevious } from '@core/closing'
import { FIRST_REVISION, createYearFile, validateOfficeFile, validateYearFile } from '@core/io'
import { calculateBalances } from '@core/ledger'
import { TOTALS } from '@core/model'
import type { Asset, Side, Voucher, YearAccount, YearFile, YearSubAccount } from '@core/model'
import { ACCOUNT, BOOK_CARD_ID, SUB_ACCOUNT, createSampleOffice, createSampleYear } from './fixtures/sampleBook'
import { TRIAL_ACCOUNT } from './fixtures/trialBalanceBook'
import { createDraftVoucher } from './fixtures/ledgerBook'
import { CLOSING_ACCOUNT, CLOSING_SUB_ACCOUNT, RENAMED_ACCOUNT, createClosingYear, createLossYear, createRenamedClosingYear } from './fixtures/closingBook'
import { noCards, NO_CARD_CARRY, enteredYear } from './fixtures/cardCarry'

// order「6. 繰越」、要件定義.md 6章、保存形式.md 4.1・4.2。
// 期待値は tests/fixtures/closingBook.ts の伝票から手で計算したもの。

const NOW = '2025-01-05T10:00:00+09:00'
const DEVICE_ID = 'd_7k2m9x4c1v6n'
// 翌年の年度のフォルダから見た、前の年のファイルの場所（保存形式.md 4.1）
const FROM = '../2024_架空の事業所.keiricho/2024.json'

function carryOver(previous: YearFile): YearFile {
  return carryOverYear({ ...noCards(), previous, from: FROM, deviceId: DEVICE_ID, now: NOW }).year
}

function accountOf(year: YearFile, accountId: string): YearAccount {
  const found = year.accounts.find((account) => account.id === accountId)
  if (found === undefined) throw new Error(`科目 ${accountId} がありません`)
  return found
}

function subAccountOf(year: YearFile, accountId: string, subAccountId: string): YearSubAccount {
  const found = accountOf(year, accountId).subAccounts.find((sub) => sub.id === subAccountId)
  if (found === undefined) throw new Error(`補助科目 ${subAccountId} がありません`)
  return found
}

function openingOf(year: YearFile, accountId: string): number {
  return accountOf(year, accountId).opening
}

// 開始残高の、借方の科目の合計・貸方の科目の合計
function openingTotal(year: YearFile, side: Side): number {
  return year.accounts.filter((account) => account.side === side).reduce((sum, account) => sum + account.opening, 0)
}

const INCOME_STATEMENT_TOTALS: readonly string[] = TOTALS.filter((total) => total.statement === 'incomeStatement').map((total) => total.key)

function withVouchers(year: YearFile, vouchers: Voucher[]): YearFile {
  return { ...year, vouchers: [...year.vouchers, ...vouchers] }
}

// 前の年に足す確定した伝票: 普通預金（B銀行）10,000 / 売上高
function extraSale(): Voucher {
  return {
    id: 'v_e1a2b3c4d5e6',
    no: 30,
    date: '2024-08-01',
    closing: false,
    kind: 'transfer',
    draft: false,
    origin: null,
    lines: [
      {
        debit: { accountId: ACCOUNT.ordinaryDeposit, accountName: '普通預金', subAccountId: SUB_ACCOUNT.bankB, subAccountName: 'B銀行', amount: 10000 },
        credit: { accountId: ACCOUNT.sales, accountName: '売上高', subAccountId: null, subAccountName: null, amount: 10000 },
        text: 'あとから足した売上',
      },
    ],
    createdAt: '2025-02-01T10:00:00+09:00',
    enteredAt: '2025-02-01T10:00:00+09:00',
    businessPercent: null,
    updatedAt: '2025-02-01T10:00:00+09:00',
  }
}

describe('繰越: 貸借対照表の科目の開始残高', () => {
  it('終了残高（全期間）が、翌年の開始残高になる', () => {
    const next = carryOver(createClosingYear())
    expect(openingOf(next, ACCOUNT.cash)).toBe(315000)
    expect(openingOf(next, ACCOUNT.ordinaryDeposit)).toBe(1260000)
    expect(openingOf(next, ACCOUNT.unpaid)).toBe(4000)
  })

  it('決算整理の伝票の分も入る', () => {
    const next = carryOver(createClosingYear())
    // 工具器具備品 195,000 − 減価償却 60,000、商品 30,000 − 30,000 + 40,000、貸倒引当金 3,000 + 9,000 − 3,000
    expect(openingOf(next, ACCOUNT.equipment)).toBe(135000)
    expect(openingOf(next, TRIAL_ACCOUNT.merchandise)).toBe(40000)
    expect(openingOf(next, TRIAL_ACCOUNT.doubtfulAllowance)).toBe(9000)
  })

  it('補助科目の終了残高が、翌年の補助科目の開始残高になる', () => {
    const next = carryOver(createClosingYear())
    expect(subAccountOf(next, ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.bankA).opening).toBe(750000)
    expect(subAccountOf(next, ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.bankB).opening).toBe(570000)
    expect(subAccountOf(next, ACCOUNT.unpaid, SUB_ACCOUNT.cardA).opening).toBe(4000)
  })
})

describe('繰越: 開始残高が0になる科目', () => {
  it('損益の科目と、その補助科目の開始残高は0', () => {
    const next = carryOver(createClosingYear())
    const incomeAccounts = next.accounts.filter((account) => INCOME_STATEMENT_TOTALS.includes(account.total))
    expect(incomeAccounts.length).toBeGreaterThan(0)
    expect(incomeAccounts.filter((account) => account.opening !== 0).map((account) => account.id)).toEqual([])
    // 通信費（電話）は前の年に 4,000 の動きがある
    expect(subAccountOf(next, ACCOUNT.communication, SUB_ACCOUNT.phone).opening).toBe(0)
  })

  it('事業主貸と事業主借の開始残高は0', () => {
    const next = carryOver(createClosingYear())
    expect(openingOf(next, ACCOUNT.ownerDraw)).toBe(0)
    expect(openingOf(next, CLOSING_ACCOUNT.ownerLoan)).toBe(0)
  })

  it('事業主貸の補助科目の開始残高も0', () => {
    const next = carryOver(createClosingYear())
    expect(subAccountOf(next, ACCOUNT.ownerDraw, CLOSING_SUB_ACCOUNT.living).opening).toBe(0)
  })
})

describe('繰越: 元入金', () => {
  it('元入金の終了残高 + 青色申告控除前所得 + 事業主借の終了残高 − 事業主貸の終了残高 になる', () => {
    // 1,472,000 + 303,000 + 30,000 − 68,000
    expect(openingOf(carryOver(createClosingYear()), ACCOUNT.capital)).toBe(1737000)
  })

  it('所得がマイナスの年でも式どおり', () => {
    const next = carryOver(createLossYear())
    // 1,472,000 − 597,000 + 30,000 − 68,000
    expect(openingOf(next, ACCOUNT.capital)).toBe(837000)
    expect(openingOf(next, ACCOUNT.ordinaryDeposit)).toBe(360000)
  })

  it('白色申告の年でも同じ式で、filing は前の年と同じ', () => {
    const next = carryOver({ ...createClosingYear(), filing: 'white' })
    expect(next.filing).toBe('white')
    expect(openingOf(next, ACCOUNT.capital)).toBe(1737000)
  })

  it('事業主貸・事業主借・元入金の名前と ID を変えた帳簿でも、役割で探して同じ結果になる', () => {
    const next = carryOver(createRenamedClosingYear())
    expect(openingOf(next, RENAMED_ACCOUNT.capital.id)).toBe(1737000)
    expect(openingOf(next, RENAMED_ACCOUNT.ownerDraw.id)).toBe(0)
    expect(openingOf(next, RENAMED_ACCOUNT.ownerLoan.id)).toBe(0)
    expect(subAccountOf(next, RENAMED_ACCOUNT.ownerDraw.id, CLOSING_SUB_ACCOUNT.living).opening).toBe(0)
    expect(openingTotal(next, 'debit')).toBe(openingTotal(next, 'credit'))
  })
})

// order の AC3: 翌年の開始残高が、前の年の終了残高と一致し、貸借も合うこと（青色申告と白色申告の両方）。
describe.each([
  ['青色申告', 'blue'],
  ['白色申告', 'white'],
] as const)('繰越: %sの年', (_label, filing) => {
  const previousOf = (): YearFile => ({ ...createClosingYear(), filing })

  it('貸借対照表の勘定科目（事業主貸・事業主借・元入金を除く）の開始残高が、前の年の終了残高と一致する', () => {
    const previous = previousOf()
    const next = carryOver(previous)
    const special = new Set(previous.accounts.filter((account) => ['ownerDraw', 'ownerLoan', 'capital'].includes(account.role ?? '')).map((account) => account.id))
    const endings = calculateBalances(previous, { type: 'all' })
      .filter((result) => !special.has(result.accountId))
      .filter((result) => !INCOME_STATEMENT_TOTALS.includes(accountOf(previous, result.accountId).total))

    expect(endings.length).toBeGreaterThan(0)
    expect(endings.map((result) => [result.accountId, openingOf(next, result.accountId)])).toEqual(endings.map((result) => [result.accountId, result.balance.ending]))
  })

  it('元入金は式どおりで、事業主貸・事業主借と損益の勘定科目は0、開始残高の貸借が合う', () => {
    const next = carryOver(previousOf())

    // 1,472,000 + 303,000 + 30,000 − 68,000
    expect(openingOf(next, ACCOUNT.capital)).toBe(1737000)
    expect(openingOf(next, ACCOUNT.ownerDraw)).toBe(0)
    expect(openingOf(next, CLOSING_ACCOUNT.ownerLoan)).toBe(0)
    expect(next.accounts.filter((account) => INCOME_STATEMENT_TOTALS.includes(account.total) && account.opening !== 0)).toEqual([])
    expect(openingTotal(next, 'debit')).toBe(1750000)
    expect(openingTotal(next, 'credit')).toBe(1750000)
    expect(next.filing).toBe(filing)
  })
})

describe('繰越: 翌年のデータ', () => {
  it('core/io の検査を問題なしで通る', () => {
    expect(validateYearFile(carryOver(createClosingYear()))).toEqual([])
    expect(validateYearFile(carryOver(createLossYear()))).toEqual([])
  })

  it('year は前の年 + 1で、事業所・申告の種類は前の年と同じ', () => {
    const previous = createClosingYear()
    const next = carryOver(previous)
    expect(next.year).toBe(2025)
    expect(next.filing).toBe('blue')
    expect(next.officeId).toBe(previous.officeId)
    expect(next.officeName).toBe(previous.officeName)
  })

  it('opening は followPrevious・渡した前の年のファイルの場所（翌年の年度のフォルダから見た相対パス）・前の年の revision', () => {
    const previous = createClosingYear()
    expect(carryOver(previous).opening).toEqual({ mode: 'followPrevious', from: FROM, fromRevision: previous.revision })
  })

  it('前の年と翌年を別の場所に置いたときの場所も、渡したまま入る', () => {
    const from = '../../前の年の置き場/2024_架空の事業所.keiricho/2024.json'
    const next = carryOverYear({ ...noCards(), previous: createClosingYear(), from, deviceId: DEVICE_ID, now: NOW }).year
    expect(next.opening.from).toBe(from)
  })

  it('status は open、closedAt と revisionOf は null', () => {
    // 前の年が確定済みでも、翌年は未確定で始まる
    const next = carryOver({ ...createClosingYear(), status: 'closed', closedAt: '2025-01-04T18:00:00+09:00' })
    expect(next.status).toBe('open')
    expect(next.closedAt).toBeNull()
    expect(next.revisionOf).toBeNull()
  })

  it('revision は新しい帳簿の年度と同じで、savedAt と savedBy は渡した値', () => {
    const next = carryOver(createClosingYear())
    const created = createYearFile({ office: createSampleOffice(), year: 2025, filing: 'blue', deviceId: DEVICE_ID, now: NOW })
    expect(next.revision).toBe(created.revision)
    expect(next.savedAt).toBe(NOW)
    expect(next.savedBy).toBe(DEVICE_ID)
  })

  it('cardUses は空で、allocations は前の年と同じ。前の年の伝票は写さない', () => {
    const previous = createClosingYear()
    expect(previous.cardUses.length).toBeGreaterThan(0)
    const next = carryOver(previous)
    expect(next.cardUses).toEqual([])
    expect(next.allocations).toEqual(previous.allocations)
    expect(next.allocations.length).toBeGreaterThan(0)
    // 翌年に入るのは、写した資産の減価償却の伝票だけ（下の「繰越: 資産」）
    const previousIds = new Set(previous.vouchers.map((voucher) => voucher.id))
    expect(next.vouchers.filter((voucher) => voucher.kind !== 'depreciation' || previousIds.has(voucher.id))).toEqual([])
  })

  it('科目の一覧は前の年の科目で、開始残高のほかは同じ', () => {
    const previous = createRenamedClosingYear()
    const withoutOpening = (year: YearFile) =>
      year.accounts.map(({ opening: _opening, subAccounts, ...account }) => ({
        ...account,
        subAccounts: subAccounts.map(({ opening: _subOpening, ...sub }) => sub),
      }))
    expect(withoutOpening(carryOver(previous))).toEqual(withoutOpening(previous))
  })

  it('前の年の開始残高の貸借が合っているとき、翌年の開始残高の貸借の合計が等しい', () => {
    const previous = createClosingYear()
    expect(openingTotal(previous, 'debit')).toBe(1475000)
    expect(openingTotal(previous, 'credit')).toBe(1475000)

    const next = carryOver(previous)
    // 借方: 315,000 + 1,260,000 + 40,000 + 135,000、貸方: 9,000 + 4,000 + 1,737,000
    expect(openingTotal(next, 'debit')).toBe(1750000)
    expect(openingTotal(next, 'credit')).toBe(1750000)
  })

  it('所得がマイナスの年でも、翌年の開始残高の貸借の合計が等しい', () => {
    const next = carryOver(createLossYear())
    expect(openingTotal(next, 'debit')).toBe(850000)
    expect(openingTotal(next, 'credit')).toBe(850000)
  })

  it('役割の科目が無い・2つある帳簿は、0として続けずに失敗する', () => {
    const previous = createClosingYear()
    const withoutCapital: YearFile = {
      ...previous,
      accounts: previous.accounts.map((account) => (account.role === 'capital' ? { ...account, role: null } : account)),
    }
    const twoOwnerDraws: YearFile = {
      ...previous,
      accounts: previous.accounts.map((account) => (account.id === ACCOUNT.cash ? { ...account, role: 'ownerDraw' } : account)),
    }
    expect(() => carryOver(withoutCapital)).toThrow()
    expect(() => carryOver(twoOwnerDraws)).toThrow()
  })

  it('修正版の年度からは繰越さない', () => {
    const revised: YearFile = { ...createClosingYear(), revisionOf: '2024.json' }
    expect(() => carryOverYear({ ...noCards(), previous: revised, from: FROM, deviceId: DEVICE_ID, now: NOW })).toThrow()
  })
})

// 資産と減価償却の伝票（要件定義.md 5.7、保存形式.md 4.6）。
// 黒字の年（2024年）の資産は、見本のノートパソコン1つ: 2023-04-10 取得、240,000円、定額法4年（償却率0.250）、事業割合85%、
// 期首 195,000・今期の償却費 60,000・期末 135,000。
// 定額法の式と、最後の年に1円を残すことの元: https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2106.htm
describe('繰越: 資産', () => {
  it('翌年払いの利用と資産があるとき、引き落としと減価償却の伝票を別の番号で1件ずつ作る', () => {
    const sample = createSampleYear()
    const previous: YearFile = {
      ...sample,
      cardUses: sample.cardUses.map((use) => use.cardId === BOOK_CARD_ID ? { ...use, date: '2024-12-20', payDate: '2025-01-27' } : use),
      vouchers: sample.vouchers.filter((v) => v.kind !== 'cardPayment').map((v) => v.kind === 'cardUse' ? { ...v, date: '2024-12-20' } : v),
    }
    const { year } = carryOverYear({ previous, cards: createSampleOffice().cards, newVoucherId: noCards().newVoucherId, from: FROM, deviceId: DEVICE_ID, now: NOW })

    expect(year.vouchers.map((v) => [v.kind, v.date]).sort()).toEqual([
      ['cardPayment', '2025-01-27'],
      ['depreciation', '2025-12-31'],
    ])
    expect(year.vouchers.map((v) => v.no).sort()).toEqual([1, 2])
    expect(year.lastVoucherNo).toBe(2)
  })

  const ASSET_ID = 'e_7c3v9n5m1x2k'

  // 前の年の資産（1つ）の一部を変えた年
  function withAsset(patch: Partial<Asset>): YearFile {
    const previous = createClosingYear()
    return { ...previous, assets: previous.assets.map((asset) => ({ ...asset, ...patch })) }
  }

  function depreciationVouchers(year: YearFile): Voucher[] {
    return year.vouchers.filter((voucher) => voucher.kind === 'depreciation')
  }

  // 伝票の行の、借方・貸方の [勘定科目, 金額]（その側が無ければ null）
  function sidesOf(voucher: Voucher) {
    return voucher.lines.map((line) => [line.debit && [line.debit.accountId, line.debit.amount], line.credit && [line.credit.accountId, line.credit.amount]])
  }

  it('資産を写し、翌年の期首の帳簿価額を前の年の期末にして、今期の償却費と期末を計算する', () => {
    const previous = createClosingYear()

    const next = carryOver(previous)

    // 135,000 − 240,000 × 0.250 = 75,000
    expect(next.assets).toEqual([{ ...previous.assets[0], openingBookValue: 135000, depreciation: 60000, closingBookValue: 75000 }])
  })

  it('手で修正した期首の帳簿価額から続ける（取得日から計算し直さない）', () => {
    // 取得日から計算した期末は 135,000。期首を 160,000 に修正してあった年の期末は 100,000
    const next = carryOver(withAsset({ openingBookValue: 160000, depreciation: 60000, closingBookValue: 100000 }))

    expect(next.assets.map((asset) => [asset.openingBookValue, asset.depreciation, asset.closingBookValue])).toEqual([[100000, 60000, 40000]])
  })

  it('写した資産1つにつき、翌年の12月31日の決算整理の伝票が1つ入る。借方は減価償却費と事業主貸、貸方は資産の勘定科目', () => {
    const next = carryOver(createClosingYear())

    const vouchers = depreciationVouchers(next)
    expect(vouchers).toHaveLength(1)
    expect(vouchers[0]).toMatchObject({ no: 1, date: '2025-12-31', closing: true, draft: false, origin: { assetId: ASSET_ID }, businessPercent: null, enteredAt: NOW })
    // 経費に入る額 60,000 × 85% = 51,000、事業主貸は残りの 9,000
    expect(sidesOf(vouchers[0])).toEqual([
      [
        [ACCOUNT.depreciation, 51000],
        [ACCOUNT.equipment, 60000],
      ],
      [[ACCOUNT.ownerDraw, 9000], null],
    ])
    expect(vouchers[0].lines[0]).toMatchObject({ debit: { accountName: '減価償却費' }, credit: { accountName: '工具器具備品' }, text: 'ノートパソコン' })
    expect(next.lastVoucherNo).toBe(1)
  })

  it('最後の年は、期首の帳簿価額 − 1円 を償却して、1円を残す', () => {
    const next = carryOver(withAsset({ openingBookValue: 75000, depreciation: 60000, closingBookValue: 15000 }))

    expect(next.assets.map((asset) => [asset.openingBookValue, asset.depreciation, asset.closingBookValue])).toEqual([[15000, 14999, 1]])
    // 経費に入る額 14,999 × 85% = 12,749.15 → 切り上げて 12,750、事業主貸は残りの 2,249
    expect(sidesOf(depreciationVouchers(next)[0])).toEqual([
      [
        [ACCOUNT.depreciation, 12750],
        [ACCOUNT.equipment, 14999],
      ],
      [[ACCOUNT.ownerDraw, 2249], null],
    ])
  })

  it('償却が済んだ資産（期末が1円）は、翌年にも写すが、償却費は0円で、伝票を作らない', () => {
    const next = carryOver(withAsset({ openingBookValue: 15000, depreciation: 14999, closingBookValue: 1 }))

    expect(next.assets.map((asset) => [asset.id, asset.openingBookValue, asset.depreciation, asset.closingBookValue])).toEqual([[ASSET_ID, 1, 0, 1]])
    expect(next.vouchers).toEqual([])
    expect(next.lastVoucherNo).toBe(0)
  })

  it('資産が2つなら、伝票も2つで、番号が重ならない', () => {
    const previous = createClosingYear()
    const second: Asset = { ...previous.assets[0], id: 'e_bbbbbbbbbbbb', name: '架空のカメラ', businessPercent: 100, openingBookValue: 200000, depreciation: 60000, closingBookValue: 140000 }

    const next = carryOver({ ...previous, assets: [...previous.assets, second] })

    const vouchers = depreciationVouchers(next)
    expect(vouchers.map((voucher) => voucher.origin)).toEqual([{ assetId: ASSET_ID }, { assetId: 'e_bbbbbbbbbbbb' }])
    expect(vouchers.map((voucher) => voucher.no).sort()).toEqual([1, 2])
    // 事業割合が100の資産は、事業主貸の行を書かない
    expect(sidesOf(vouchers[1])).toEqual([
      [
        [ACCOUNT.depreciation, 60000],
        [ACCOUNT.equipment, 60000],
      ],
    ])
  })
})

// 翌年の作成で作った伝票が使う勘定科目と、開始残高が入った勘定科目の「表示」（要件定義.md 5.8「外したあとに…アプリが使ったら、「表示」を自動で付ける」）。
// 翌年の作成は、開いている帳簿への変更の入口を通らないので、ここで付ける。翌年のその年の帳簿のファイルと office.json の両方に付ける
describe('繰越: 翌年の作成で付ける勘定科目の「表示」', () => {
  // 前の年の、事業主貸と、伝票が使わない経費の科目（消耗品費）の「表示」を外し、資産の事業割合を変えた年
  function hiddenYear(businessPercent: number): YearFile {
    const previous = createClosingYear()
    return {
      ...previous,
      accounts: previous.accounts.map((account) => (account.id === ACCOUNT.ownerDraw || account.id === ACCOUNT.supplies ? { ...account, visible: false } : account)),
      assets: previous.assets.map((asset) => ({ ...asset, businessPercent })),
    }
  }

  // office.json の、同じ2つの科目の「表示」を外したもの
  function hiddenOffice() {
    const office = createSampleOffice()
    return { ...office, accounts: office.accounts.map((account) => (account.id === ACCOUNT.ownerDraw || account.id === ACCOUNT.supplies ? { ...account, visible: false } : account)) }
  }

  const visibleOf = (accounts: readonly { id: string; visible: boolean }[], accountId: string): boolean | undefined => accounts.find((account) => account.id === accountId)?.visible

  it('事業主貸を使う減価償却の伝票ができると、翌年のその年の帳簿のファイルで事業主貸が「表示」になる。伝票が使わない科目は非表示のまま', () => {
    const previous = hiddenYear(85)
    const before = structuredClone(previous)

    const next = carryOver(previous)

    expect(next.vouchers.some((voucher) => voucher.lines.some((line) => line.debit?.accountId === ACCOUNT.ownerDraw))).toBe(true)
    expect(visibleOf(next.accounts, ACCOUNT.ownerDraw)).toBe(true)
    expect(visibleOf(next.accounts, ACCOUNT.supplies)).toBe(false)
    expect(validateYearFile(next)).toEqual([])
    // 渡した前の年は書き換えない
    expect(previous).toEqual(before)
  })

  it('事業割合が100で、伝票が事業主貸を使わなければ、事業主貸は非表示のまま', () => {
    const next = carryOver(hiddenYear(100))

    expect(next.vouchers.some((voucher) => voucher.kind === 'depreciation')).toBe(true)
    expect(visibleOf(next.accounts, ACCOUNT.ownerDraw)).toBe(false)
  })

  it('翌年の office.json でも、同じ伝票が使う科目が「表示」になる。伝票が使わない科目と、渡した office.json は変えない', () => {
    const office = hiddenOffice()
    const before = structuredClone(office)

    const carried = carryOverOffice({ years: [{ year: 2025, folder: '.' }], office, year: carryOver(hiddenYear(85)), deviceId: DEVICE_ID, now: NOW })

    expect(visibleOf(carried.accounts, ACCOUNT.ownerDraw)).toBe(true)
    expect(visibleOf(carried.accounts, ACCOUNT.supplies)).toBe(false)
    expect(validateOfficeFile(carried)).toEqual([])
    expect(office).toEqual(before)
  })

  it('伝票が事業主貸を使わなければ、翌年の office.json の事業主貸は非表示のまま', () => {
    const carried = carryOverOffice({ years: [{ year: 2025, folder: '.' }], office: hiddenOffice(), year: carryOver(hiddenYear(100)), deviceId: DEVICE_ID, now: NOW })

    expect(visibleOf(carried.accounts, ACCOUNT.ownerDraw)).toBe(false)
  })

  // 前の年に使わず、開始残高も0円の元入金は「表示」を外せる。翌年の元入金には、所得などから計算した額が入る
  it('0円でない開始残高が入る元入金の「表示」が外れていれば、翌年のその年の帳簿のファイルと office.json の両方で付ける', () => {
    const hideCapital = <A extends { id: string; visible: boolean }>(accounts: readonly A[]): A[] => accounts.map((account) => (account.id === ACCOUNT.capital ? { ...account, visible: false } : account))
    const closing = createClosingYear()
    const year = carryOver({ ...closing, accounts: hideCapital(closing.accounts) })
    const sample = createSampleOffice()
    const office = carryOverOffice({ years: [{ year: 2025, folder: '.' }], office: { ...sample, accounts: hideCapital(sample.accounts) }, year, deviceId: DEVICE_ID, now: NOW })

    expect(openingOf(year, ACCOUNT.capital)).not.toBe(0)
    expect(visibleOf(year.accounts, ACCOUNT.capital)).toBe(true)
    expect(visibleOf(office.accounts, ACCOUNT.capital)).toBe(true)
  })
})

describe('繰越: 入力途中の伝票', () => {
  const drafts = (): Voucher[] => [
    createDraftVoucher('v_d1a2b3c4d5e6', 20, '2024-07-01', false),
    createDraftVoucher('v_d2a2b3c4d5e6', 21, '2024-12-31', true),
    createDraftVoucher('v_d3a2b3c4d5e6', 22, null, false),
  ]

  it('入力途中の伝票が残っていても繰越でき、繰越の計算に入らない', () => {
    const withDrafts = carryOverYear({ ...noCards(), previous: withVouchers(createClosingYear(), drafts()), from: FROM, deviceId: DEVICE_ID, now: NOW })
    expect(withDrafts.year).toEqual(carryOver(createClosingYear()))
    expect(openingOf(withDrafts.year, ACCOUNT.ordinaryDeposit)).toBe(1260000)
  })

  it('入力途中の伝票の件数が結果に入る', () => {
    const withDrafts = carryOverYear({ ...noCards(), previous: withVouchers(createClosingYear(), drafts()), from: FROM, deviceId: DEVICE_ID, now: NOW })
    expect(withDrafts.draftVoucherCount).toBe(3)
  })

  it('入力途中の伝票が無い年の件数は0', () => {
    expect(carryOverYear({ ...noCards(), previous: createClosingYear(), from: FROM, deviceId: DEVICE_ID, now: NOW }).draftVoucherCount).toBe(0)
  })
})

describe('繰越: 時刻・乱数を読まず、整数だけで計算する', () => {
  it('同じ引数なら同じ結果になる', () => {
    const first = carryOverYear({ ...noCards(), previous: createClosingYear(), from: FROM, deviceId: DEVICE_ID, now: NOW })
    const second = carryOverYear({ ...noCards(), previous: createClosingYear(), from: FROM, deviceId: DEVICE_ID, now: NOW })
    expect(second).toEqual(first)
  })

  it('開始残高はすべて整数', () => {
    const next = carryOver(createLossYear())
    const openings = next.accounts.flatMap((account) => [account.opening, ...account.subAccounts.map((sub) => sub.opening)])
    expect(openings.filter((opening) => !Number.isInteger(opening))).toEqual([])
  })
})

describe('合わせ直し', () => {
  // 翌年に入力済みの伝票（合わせ直しで変わらないことを確かめる）
  function nextYearVoucher(): Voucher {
    return {
      id: 'v_n1a2b3c4d5e6',
      no: 1,
      date: '2025-01-15',
      closing: false,
      kind: 'cashbook',
      draft: false,
      origin: null,
      lines: [
        {
          debit: { accountId: ACCOUNT.supplies, accountName: '消耗品費', subAccountId: null, subAccountName: null, amount: 1200 },
          credit: { accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount: 1200 },
          text: '翌年の文房具',
        },
      ],
      createdAt: '2025-01-15T10:00:00+09:00',
      enteredAt: '2025-01-15T10:00:00+09:00',
      businessPercent: null,
      updatedAt: '2025-01-15T10:00:00+09:00',
    }
  }

  // 翌年の office.json（勘定科目は、その年の帳簿のファイルと同じもの）と合わせて渡し、合わせたあとのその年の帳簿のファイルを取り出す
  function officeOf(year: YearFile) {
    return { ...createSampleOffice(), accounts: year.accounts.map(({ opening: _opening, ...account }) => ({ ...account, subAccounts: account.subAccounts.map(({ opening: _subOpening, ...sub }) => sub) })) }
  }

  function matchedYear(next: YearFile, previous: YearFile): YearFile {
    const matched = matchOpeningToPrevious({ office: officeOf(next), year: next }, previous, NO_CARD_CARRY)
    if (!matched.ok) throw new Error(`合わせられなかった: ${JSON.stringify(matched.conflict)}`)
    return enteredYear(matched.year)
  }

  // 翌年を作って伝票を入力したあと、前の年に伝票を足して保存した（revision が進んだ）状態
  function scenario(): { next: YearFile; previous: YearFile } {
    const original = createClosingYear()
    const next: YearFile = { ...carryOver(original), revision: 5, vouchers: [nextYearVoucher()] }
    const previous: YearFile = { ...withVouchers(original, [extraSale()]), revision: original.revision + 1 }
    return { next, previous }
  }

  it('前の年の伝票を足したあとに合わせ直すと、翌年の開始残高が前の年の今の終了残高になる', () => {
    const { next, previous } = scenario()
    const matched = matchedYear(next, previous)
    expect(openingOf(matched, ACCOUNT.ordinaryDeposit)).toBe(1270000)
    expect(subAccountOf(matched, ACCOUNT.ordinaryDeposit, SUB_ACCOUNT.bankB).opening).toBe(580000)
    // 所得が 10,000 増えるので、元入金も 10,000 増える
    expect(openingOf(matched, ACCOUNT.capital)).toBe(1747000)
    expect(openingTotal(matched, 'debit')).toBe(openingTotal(matched, 'credit'))
  })

  // 前の年には補助科目が無く、翌年に初めて足した勘定科目（要件定義.md 5.1「補助科目の無い行」）
  it('翌年に足した補助科目に開始残高の全部を入れていれば、合わせ直しても、その補助科目が勘定科目と同じ額になる', () => {
    const { next, previous } = scenario()
    const cashOpening = openingOf(next, ACCOUNT.cash)
    expect(cashOpening).not.toBe(0)
    const added = (id: string, opening: number): YearSubAccount => ({ id, name: id, kana: '', visible: true, opening })
    const withAdded = (...subs: YearSubAccount[]): YearFile => ({ ...next, accounts: next.accounts.map((account) => (account.id === ACCOUNT.cash ? { ...account, subAccounts: subs } : account)) })
    const changedPrevious: YearFile = { ...previous, accounts: previous.accounts.map((account) => (account.id === ACCOUNT.cash ? { ...account, opening: account.opening + 500 } : account)) }

    const matched = matchedYear(withAdded(added('s_aaaaaaaaaaa1', 0), added('s_aaaaaaaaaaa2', cashOpening)), changedPrevious)

    expect(accountOf(matched, ACCOUNT.cash)).toMatchObject({ opening: cashOpening + 500, subAccounts: [{ opening: 0 }, { opening: cashOpening + 500 }] })
    // 分け方が1つに決まらないときは、前と同じく0にする
    expect(accountOf(matchedYear(withAdded(added('s_aaaaaaaaaaa1', 1), added('s_aaaaaaaaaaa2', cashOpening - 1)), previous), ACCOUNT.cash).subAccounts.map((sub) => sub.opening)).toEqual([0, 0])
  })

  it('opening.fromRevision が、前の年の今の revision になる', () => {
    const { next, previous } = scenario()
    expect(next.opening.fromRevision).not.toBe(previous.revision)
    expect(matchedYear(next, previous).opening.fromRevision).toBe(previous.revision)
  })

  it('開始残高と opening.fromRevision のほかは、翌年の伝票も含めて変わらない', () => {
    const { next, previous } = scenario()
    const changed: Record<string, number> = {
      [ACCOUNT.ordinaryDeposit]: 1270000,
      [SUB_ACCOUNT.bankB]: 580000,
      [ACCOUNT.capital]: 1747000,
    }
    const expected: YearFile = {
      ...next,
      opening: { ...next.opening, fromRevision: previous.revision },
      accounts: next.accounts.map((account) => ({
        ...account,
        opening: changed[account.id] ?? account.opening,
        subAccounts: account.subAccounts.map((sub) => ({ ...sub, opening: changed[sub.id] ?? sub.opening })),
      })),
    }
    const matched = matchedYear(next, previous)
    expect(matched).toEqual(expected)
    expect(matched.vouchers).toEqual([nextYearVoucher()])
  })

  it('前の年に無い科目の開始残高は0になる', () => {
    const previous = createClosingYear()
    const next = carryOver(previous)
    // 翌年だけにある科目（開始残高に仮の値を入れておく）
    const extra: YearAccount = { ...accountOf(next, ACCOUNT.cash), id: 'k_901', name: '翌年だけの科目', opening: 5000, subAccounts: [] }
    const matched = matchedYear({ ...next, accounts: [...next.accounts, extra] }, previous)
    expect(openingOf(matched, 'k_901')).toBe(0)
    expect(openingOf(matched, ACCOUNT.cash)).toBe(315000)
  })

  it('前の年が変わっていなければ、合わせ直しても同じ', () => {
    const previous = createClosingYear()
    const next = carryOver(previous)
    expect(matchedYear(next, previous)).toEqual(next)
  })

  // 翌年を作ったあとで前の年に足した、終了残高が0円でない勘定科目（開始残高 5,000）
  function addedInPrevious(previous: YearFile): YearAccount {
    return { ...accountOf(previous, ACCOUNT.cash), id: 'k_901', name: '架空の預金', kana: 'KAKUUNOYOKIN', opening: 5000, subAccounts: [] }
  }

  it('終了残高が0円でない前の年の勘定科目が翌年に無ければ、同じ ID のまま、その年の帳簿のファイルと office.json の両方に足す', () => {
    const original = createClosingYear()
    const next = carryOver(original)
    const added = addedInPrevious(original)
    const previous: YearFile = { ...original, accounts: [...original.accounts, added], revision: original.revision + 1 }

    const matched = matchOpeningToPrevious({ office: officeOf(next), year: next }, previous, NO_CARD_CARRY)

    if (!matched.ok) throw new Error(`合わせられなかった: ${JSON.stringify(matched.conflict)}`)
    expect(accountOf(enteredYear(matched.year), 'k_901')).toMatchObject({ name: '架空の預金', opening: 5000 })
    expect(matched.office.accounts.filter((account) => account.id === 'k_901').map((account) => account.name)).toEqual(['架空の預金'])
    expect(validateYearFile(matched.year)).toEqual([])
    // ほかの勘定科目の開始残高は、足す前と同じ
    expect(openingOf(enteredYear(matched.year), ACCOUNT.cash)).toBe(openingOf(next, ACCOUNT.cash))
  })

  it('終了残高が0円の前の年の勘定科目は、翌年に無くても足さない', () => {
    const original = createClosingYear()
    const next = carryOver(original)
    const previous: YearFile = { ...original, accounts: [...original.accounts, { ...addedInPrevious(original), opening: 0 }] }

    const matched = matchOpeningToPrevious({ office: officeOf(next), year: next }, previous, NO_CARD_CARRY)

    if (!matched.ok) throw new Error(`合わせられなかった: ${JSON.stringify(matched.conflict)}`)
    expect(matched.year.accounts.map((account) => account.id)).toEqual(next.accounts.map((account) => account.id))
    expect(matched.office).toEqual(officeOf(next))
  })

  // 翌年で「表示」を外したあとに、前の年の残高が変わったとき（Issue 旧#82）
  it('0円でない開始残高が入った科目の「表示」が外れていれば、両方のファイルで付ける。0円の科目は外れたまま', () => {
    const { next, previous } = scenario()
    const zero = next.accounts.find((account) => account.opening === 0 && openingOf(matchedYear(next, previous), account.id) === 0)
    if (zero === undefined) throw new Error('開始残高が0円の科目が無い')
    const hide = <A extends { id: string; visible: boolean }>(accounts: A[]): A[] => accounts.map((account) => (account.id === ACCOUNT.cash || account.id === zero.id ? { ...account, visible: false } : account))
    const files = { office: { ...officeOf(next), accounts: hide(officeOf(next).accounts) }, year: { ...next, accounts: hide(next.accounts) } }

    const matched = matchOpeningToPrevious(files, previous, NO_CARD_CARRY)

    if (!matched.ok) throw new Error(`合わせられなかった: ${JSON.stringify(matched.conflict)}`)
    expect(openingOf(enteredYear(matched.year), ACCOUNT.cash)).not.toBe(0)
    for (const accounts of [matched.office.accounts, matched.year.accounts]) {
      expect(accounts.find((account) => account.id === ACCOUNT.cash)?.visible).toBe(true)
      expect(accounts.find((account) => account.id === zero.id)?.visible).toBe(false)
    }
  })

  it('足す勘定科目と同じ名前が、翌年に別の ID であるときは、1つも合わせず、足せなかった名前を返す', () => {
    const original = createClosingYear()
    const carried = carryOver(original)
    const sameName: YearAccount = { ...addedInPrevious(original), id: 'k_902', opening: 0 }
    const next: YearFile = { ...carried, accounts: [...carried.accounts, sameName] }
    // 前の年には、売上も足してある（名前が重なると、この分も合わせない）
    const previous: YearFile = { ...withVouchers(original, [extraSale()]), accounts: [...original.accounts, addedInPrevious(original)], revision: original.revision + 1 }
    const files = { office: officeOf(next), year: next }
    const before = structuredClone(files)

    expect(matchOpeningToPrevious(files, previous, NO_CARD_CARRY)).toEqual({ ok: false, conflict: { cause: 'accountName', name: '架空の預金' } })
    expect(files).toEqual(before)
  })
})

describe('繰越: 翌年の office.json', () => {
  const procedure = (from: string) => ({ from, operator: '架空 太郎', deadline: '取引の翌月末まで', location: '事務所のパソコン', other: '' })

  it('id と中身は写し、revision は初めの値、savedAt・savedBy は渡した値にする', () => {
    const office = { ...createSampleOffice(), revision: 9 }
    const carried = carryOverOffice({ years: [{ year: 2025, folder: '.' }], office, year: carryOver(createClosingYear()), deviceId: DEVICE_ID, now: NOW })
    expect(carried).toEqual({ ...office, years: [{ year: 2025, folder: '.' }], revision: FIRST_REVISION, savedAt: NOW, savedBy: DEVICE_ID })
    expect(validateOfficeFile(carried)).toEqual([])
  })

  it('事務手続の書類は、翌年の1月1日に使っているものと、それより後のものだけを写す', () => {
    const office = { ...createSampleOffice(), procedures: [procedure('2023-01-01'), procedure('2024-06-01'), procedure('2025-04-01')] }
    const carried = carryOverOffice({ years: [{ year: 2025, folder: '.' }], office, year: carryOver(createClosingYear()), deviceId: DEVICE_ID, now: NOW })
    expect(carried.procedures.map((item) => item.from)).toEqual(['2024-06-01', '2025-04-01'])
  })

  it('渡した office.json は書き換えない', () => {
    const office = createSampleOffice()
    carryOverOffice({ years: [{ year: 2025, folder: '.' }], office, year: carryOver(createClosingYear()), deviceId: DEVICE_ID, now: NOW })
    expect(office).toEqual(createSampleOffice())
  })
})
