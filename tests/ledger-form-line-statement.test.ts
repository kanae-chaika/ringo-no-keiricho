import { describe, expect, it } from 'vitest'
import { buildFormLineStatement, buildTrialBalance } from '@core/ledger'
import type { FormLineRow, FormLineStatement, Period } from '@core/ledger'
import type { FormLineKey, Voucher, YearAccount, YearFile } from '@core/model'
import { ACCOUNT } from './fixtures/sampleBook'
import { createDraftVoucher } from './fixtures/ledgerBook'
import { TRIAL_ACCOUNT, createTrialBalanceYear } from './fixtures/trialBalanceBook'

// 合計残高試算表の損益計算書の「確定申告の欄ごと」（Issue 旧#50、要件定義.md 5.6、勘定科目の初期データ.md 8章、
// docs/design/ShisanPL.dc.html の memo、order「人が決めたこと」Q1〜Q4）。
// 金額は年度の開始からの累計（終了残高）を、勘定科目の「確定申告の欄」で集める。①・⑤・㉞ は貸方の欄、ほかは借方の欄で、
// 勘定科目の貸借が欄と違えば引く。
//
// 試算表の見本の帳簿（tests/fixtures/trialBalanceBook.ts）の、損益の勘定科目の全期間の終了残高:
//   ① 売上高 500,000・売上値引 20,000（借方）・雑収入 10,000 = 490,000
//   ② 期首商品棚卸高 30,000（決算整理）、③ 商品仕入高 200,000、⑤ 期末商品棚卸高 40,000（決算整理）
//   ⑰ 消耗品費 5,000、㉓ 地代家賃 60,000、㉞ 貸倒引当金戻入 3,000（決算整理）、㊴ 貸倒引当金繰入 9,000（決算整理）
//   ④ 230,000、⑥ 190,000、⑦ 300,000、㉜ 65,000、㉝ 235,000、㊲ 3,000、㊷ 9,000、㊸ 229,000

const ALL: Period = { type: 'all' }

// 初めから「空いている欄に書く」の勘定科目（8章の表の順。勘定科目の一覧の順と同じ）
const BLANK_NAMES = ['賃借料', '支払手数料', '会議費', '新聞図書費', '雑損失', '固定資産除却損'] as const

function build(year: YearFile, period: Period = ALL, isInactiveHidden = true): FormLineStatement {
  return buildFormLineStatement(year, { period, isInactiveHidden })
}

// 行を「番号|名前|金額」の文字にする。見出しは「見出し:名前」。金額を持たない行（白色申告の ⑳・㉑）は、金額を空にする
function labelOf(row: FormLineRow): string {
  if (row.type === 'heading') return `見出し:${row.name}`
  return `${row.number}|${row.name}|${'amount' in row ? row.amount : ''}`
}

const labels = (statement: FormLineStatement): string[] => statement.rows.map(labelOf)

// 金額を持つ行（欄の行と計算の行）
type AmountRow = Extract<FormLineRow, { amount: number }>

function rowByNumber(statement: FormLineStatement, number: string): AmountRow {
  const found = statement.rows.filter((row): row is AmountRow => 'amount' in row && row.number === number)
  if (found.length !== 1) throw new Error(`番号 ${number} の行が${found.length}個ある（1個のはず）`)
  return found[0]
}

function lineByNumber(statement: FormLineStatement, number: string): Extract<FormLineRow, { type: 'line' }> {
  const row = rowByNumber(statement, number)
  if (row.type !== 'line') throw new Error(`番号 ${number} の行は欄の行ではない（${row.type}）`)
  return row
}

const innerAccounts = (row: Extract<FormLineRow, { type: 'line' }>): [string, number][] => row.accounts.map((account) => [account.name, account.amount])

function idOf(year: YearFile, name: string): string {
  const account = year.accounts.find((item) => item.name === name)
  if (account === undefined) throw new Error(`勘定科目「${name}」が無い`)
  return account.id
}

function transferVoucher(year: YearFile, no: number, debitId: string, creditId: string, amount: number): Voucher {
  return {
    ...structuredClone(year.vouchers[0]),
    id: `v_f${String(no).padStart(3, '0')}b3c4d5e6`,
    no,
    date: '2024-03-01',
    closing: false,
    lines: [
      {
        debit: { accountId: debitId, accountName: debitId, subAccountId: null, subAccountName: null, amount },
        credit: { accountId: creditId, accountName: creditId, subAccountId: null, subAccountName: null, amount },
        text: '確定申告の欄の見本',
      },
    ],
  } as Voucher
}

// 伝票を、渡した金額の伝票だけにした帳簿（科目は試算表の見本の帳簿のまま）。debit の科目に、現金を相手に記入する
function yearWithOnly(entries: [accountId: string, amount: number][], edit: (year: YearFile) => YearFile = (year) => year): YearFile {
  const base = edit(createTrialBalanceYear())
  const vouchers = entries.map(([accountId, amount], index) => transferVoucher(base, index + 1, accountId, ACCOUNT.cash, amount))
  return { ...base, vouchers }
}

function withAddedVouchers(year: YearFile, entries: [debitId: string, creditId: string, amount: number][]): YearFile {
  const start = year.vouchers.length + 1
  return { ...year, vouchers: [...year.vouchers, ...entries.map(([debitId, creditId, amount], index) => transferVoucher(year, start + index, debitId, creditId, amount))] }
}

// 「空いている欄に書く」の勘定科目「研修費」を、勘定科目の一覧の最後に足す（賃借料の設定を写す）
const TRAINING_ID = 'k_901'
function withTrainingAccount(year: YearFile): YearFile {
  const source = year.accounts.find((account) => account.name === '賃借料')
  if (source === undefined) throw new Error('賃借料が無い')
  const training: YearAccount = { ...structuredClone(source), id: TRAINING_ID, name: '研修費', kana: 'KENSHUUHI' }
  return { ...year, accounts: [...year.accounts, training] }
}

const blankId = (name: (typeof BLANK_NAMES)[number]): string => idOf(createTrialBalanceYear(), name)
const SIX_BLANKS: [string, number][] = BLANK_NAMES.map((name) => [blankId(name), 1000])

describe('架空の帳簿', () => {
  it('「空いている欄に書く」の勘定科目は6つで、勘定科目の一覧の順に BLANK_NAMES のとおり', () => {
    const year = createTrialBalanceYear()
    expect(year.accounts.filter((account) => account.formLine === 'blank').map((account) => account.name)).toEqual([...BLANK_NAMES])
  })
})

describe('行の名前・番号・金額（Q1）と、隠すがオンのときに出す行（Q3）', () => {
  it('見本の帳簿の全期間: 金額のある欄と、いつも出す行を、決算書の並びで出す。番号を除いた名前で、式は出さない', () => {
    expect(labels(build(createTrialBalanceYear()))).toEqual([
      '①|売上（収入）金額|490000',
      '②|期首商品（製品）棚卸高|30000',
      '③|仕入金額|200000',
      '④|小計|230000',
      '⑤|期末商品（製品）棚卸高|40000',
      '⑥|差引原価|190000',
      '⑦|差引金額|300000',
      '見出し:経費',
      '⑰|消耗品費|5000',
      '㉓|地代家賃|60000',
      '㉜|計|65000',
      '㉝|差引金額|235000',
      '見出し:繰戻額等',
      '㉞|貸倒引当金（繰戻額等）|3000',
      '㊲|計|3000',
      '見出し:繰入額等',
      '㊴|貸倒引当金（繰入額等）|9000',
      '㊷|計|9000',
      '㊸|青色申告特別控除前の所得金額|229000',
    ])
  })

  it('④・⑥・⑦・㉜・㉝・㊲・㊷・㊸ は計算の行で、①などは中の勘定科目を持つ欄の行', () => {
    const statement = build(createTrialBalanceYear())
    for (const number of ['④', '⑥', '⑦', '㉜', '㉝', '㊲', '㊷', '㊸']) expect(rowByNumber(statement, number).type).toBe('formula')
    for (const number of ['①', '②', '③', '⑤', '⑰', '㉓', '㉞', '㊴']) expect(rowByNumber(statement, number).type).toBe('line')
  })

  it('1月: ②・⑤ は出ず、③ が出るので ④・⑥ は出る。決算整理の ㉞・㊴ が無いので、繰戻額等・繰入額等の見出しと計も出ない', () => {
    // 1月までの累計: 売上高 500,000・売上値引 20,000・雑収入 10,000・商品仕入高 200,000
    expect(labels(build(createTrialBalanceYear(), { type: 'month', month: 1 }))).toEqual([
      '①|売上（収入）金額|490000',
      '③|仕入金額|200000',
      '④|小計|200000',
      '⑥|差引原価|200000',
      '⑦|差引金額|290000',
      '見出し:経費',
      '㉜|計|0',
      '㉝|差引金額|290000',
      '㊸|青色申告特別控除前の所得金額|290000',
    ])
  })

  it('②・③・⑤ がどれも出ないときは ④・⑥ も出さない。⑦・㉜・㉝・㊸ は0でも出す', () => {
    const year = yearWithOnly([[ACCOUNT.supplies, 1000]])
    expect(labels(build(year))).toEqual([
      '⑦|差引金額|0',
      '見出し:経費',
      '⑰|消耗品費|1000',
      '㉜|計|1000',
      '㉝|差引金額|-1000',
      '㊸|青色申告特別控除前の所得金額|-1000',
    ])
  })

  it('㊳ 専従者給与だけがあるときは、繰入額等の見出しと ㊳・㊷ を出し、㊴ は出さない', () => {
    const year = yearWithOnly([[TRIAL_ACCOUNT.familyWages, 7000]])
    const shown = labels(build(year))
    expect(shown.slice(shown.indexOf('㉝|差引金額|0'))).toEqual(['㉝|差引金額|0', '見出し:繰入額等', '㊳|専従者給与|7000', '㊷|計|7000', '㊸|青色申告特別控除前の所得金額|-7000'])
  })

  it('欄の金額が0でも、中の勘定科目に金額があれば出す', () => {
    // 売上高 1,000 と売上値引 1,000 で、① は0
    const year = yearWithOnly([[TRIAL_ACCOUNT.salesDiscount, 1000]], (base) => base)
    const withSales = withAddedVouchers(year, [[ACCOUNT.cash, ACCOUNT.sales, 1000]])
    const statement = build(withSales)
    const first = lineByNumber(statement, '①')
    expect(first.amount).toBe(0)
    expect(innerAccounts(first)).toEqual([
      ['売上高', 1000],
      ['売上値引', -1000],
    ])
  })
})

describe('中の勘定科目', () => {
  it('欄に入る勘定科目を、勘定科目の一覧の順に、欄の貸借で符号を付けた金額で並べる。隠すがオンなら、取引の無い勘定科目は入れない', () => {
    const statement = build(createTrialBalanceYear())
    expect(innerAccounts(lineByNumber(statement, '①'))).toEqual([
      ['売上高', 500000],
      ['売上値引', -20000],
      ['雑収入', 10000],
    ])
    expect(innerAccounts(lineByNumber(statement, '⑤'))).toEqual([['期末商品棚卸高', 40000]])
    expect(innerAccounts(lineByNumber(statement, '㉞'))).toEqual([['貸倒引当金戻入', 3000]])
    expect(innerAccounts(lineByNumber(statement, '㊴'))).toEqual([['貸倒引当金繰入', 9000]])
  })

  it('「表示」を外した勘定科目は中の勘定科目に出さないが、欄の金額には入れる（試算表の合計と同じ）', () => {
    const base = createTrialBalanceYear()
    const year = { ...base, accounts: base.accounts.map((account) => (account.id === TRIAL_ACCOUNT.salesDiscount ? { ...account, visible: false } : account)) }
    const first = lineByNumber(build(year), '①')
    expect(first.amount).toBe(490000)
    expect(innerAccounts(first)).toEqual([
      ['売上高', 500000],
      ['雑収入', 10000],
    ])
  })
})

describe('隠すがオフのとき（Q3）', () => {
  it('欄と貸借が逆の、残高0の勘定科目の金額は 0（-0 にしない）', () => {
    const first = lineByNumber(build(createTrialBalanceYear(), ALL, false), '①')
    const returned = first.accounts.find((account) => account.name === '売上戻し')
    expect(Object.is(returned?.amount, 0)).toBe(true)
  })

  it('金額の無い欄も、①から㊴まで決算書の並びで全部出す。勘定科目の無い空欄（㉟・㊱・㊵・㊶）の番号は出さない', () => {
    const shown = labels(build(createTrialBalanceYear(), ALL, false))
    const numbers = shown.map((label) => label.split('|')[0])
    expect(numbers).toEqual([
      '①', '②', '③', '④', '⑤', '⑥', '⑦',
      '見出し:経費',
      '⑧', '⑨', '⑩', '⑪', '⑫', '⑬', '⑭', '⑮', '⑯', '⑰', '⑱', '⑲', '⑳', '㉑', '㉒', '㉓', '㉔',
      '㉕', '㉖', '㉗', '㉘', '㉙', '㉚',
      '㉛', '㉜', '㉝',
      '見出し:繰戻額等', '㉞', '㊲',
      '見出し:繰入額等', '㊳', '㊴', '㊷',
      '㊸',
    ])
    expect(shown).toContain('⑨|荷造運賃|0')
    // 金額は、隠すがオンのときと同じ
    expect(rowByNumber(build(createTrialBalanceYear(), ALL, false), '㊸').amount).toBe(229000)
  })

  it('空いている欄の勘定科目が6つより少なければ、余りの番号（㉕〜㉚）は出さない', () => {
    // 6つのうち2つを「雑費」に変える
    const base = createTrialBalanceYear()
    const year = {
      ...base,
      accounts: base.accounts.map((account) => (account.name === '雑損失' || account.name === '固定資産除却損' ? { ...account, formLine: 'misc' as const } : account)),
    }
    const numbers = labels(build(year, ALL, false)).map((label) => label.split('|')[0])
    expect(numbers.filter((number) => ['㉕', '㉖', '㉗', '㉘', '㉙', '㉚'].includes(number))).toEqual(['㉕', '㉖', '㉗', '㉘'])
  })
})

describe('空いている欄の番号（Q2）', () => {
  it('金額のある空いている欄の勘定科目が6つなら、一覧の順に㉕〜㉚が付く', () => {
    const statement = build(yearWithOnly(SIX_BLANKS))
    const blanks = labels(statement).filter((label) => ['㉕', '㉖', '㉗', '㉘', '㉙', '㉚'].includes(label.split('|')[0]))
    expect(blanks).toEqual(['㉕|賃借料|1000', '㉖|支払手数料|1000', '㉗|会議費|1000', '㉘|新聞図書費|1000', '㉙|雑損失|1000', '㉚|固定資産除却損|1000'])
    expect(statement.blankAccountCount).toBe(6)
    expect(rowByNumber(statement, '㉜').amount).toBe(6000)
    // 空いている欄の行は、㉔ と ㉛ の間（⑦・経費の見出しのあと、㉜ の前）
    const shown = labels(statement)
    expect(shown.indexOf('㉕|賃借料|1000')).toBeGreaterThan(shown.indexOf('見出し:経費'))
    expect(shown.indexOf('㉚|固定資産除却損|1000')).toBeLessThan(shown.indexOf('㉜|計|6000'))
  })

  it('7つ目の勘定科目には番号を付けず、㉚を2回使わない。7つ目の金額も ㉜ に入れる', () => {
    const year = yearWithOnly([...SIX_BLANKS, [TRAINING_ID, 2000]], withTrainingAccount)
    const statement = build(year)
    const shown = labels(statement)
    expect(shown).toContain('|研修費|2000')
    expect(shown.filter((label) => label.startsWith('㉚|'))).toEqual(['㉚|固定資産除却損|1000'])
    // 研修費は、㉚ の次で ㉜ の前
    expect(shown.indexOf('|研修費|2000')).toBe(shown.indexOf('㉚|固定資産除却損|1000') + 1)
    expect(statement.blankAccountCount).toBe(7)
    expect(rowByNumber(statement, '㉜').amount).toBe(8000)
  })

  it('金額が0の空いている欄の勘定科目は、知らせの数に入れない（隠すがオフで行が出ても）', () => {
    // 研修費は取引が無い。隠すがオフなので行は出るが、金額のある勘定科目は6つ
    const year = yearWithOnly(SIX_BLANKS, withTrainingAccount)
    const statement = build(year, ALL, false)
    expect(labels(statement)).toContain('|研修費|0')
    expect(statement.blankAccountCount).toBe(6)
  })

  it('隠すがオフでも、金額のある勘定科目から先に番号を振る（0円の勘定科目が番号を使い切らない。隠すがオンのときと同じ番号になる）', () => {
    const year = yearWithOnly([[TRAINING_ID, 50000]], withTrainingAccount)
    expect(labels(build(year))).toContain('㉕|研修費|50000')
    const shown = labels(build(year, ALL, false))
    expect(shown).toContain('㉕|研修費|50000')
    expect(shown).toContain('㉖|賃借料|0')
    expect(shown).toContain('|固定資産除却損|0')
  })

  it('隠すがオンなら、金額の無い空いている欄の勘定科目は出さず、出す行にだけ ㉕ から振る', () => {
    const year = yearWithOnly([
      [blankId('会議費'), 1000],
      [blankId('固定資産除却損'), 2000],
    ])
    const blanks = labels(build(year)).filter((label) => ['㉕', '㉖', '㉗', '㉘', '㉙', '㉚'].includes(label.split('|')[0]))
    expect(blanks).toEqual(['㉕|会議費|1000', '㉖|固定資産除却損|2000'])
  })
})

describe('「決算書に書かない」勘定科目', () => {
  it('金額があれば名前を一覧の順に返し、どの欄にも入れない。㊸ は損益計算書の青色申告控除前所得からその分を除いた額', () => {
    const base = createTrialBalanceYear()
    const gainId = idOf(base, '固定資産売却益')
    const lossId = idOf(base, '固定資産売却損')
    const year = withAddedVouchers(base, [
      [ACCOUNT.cash, gainId, 50000],
      [lossId, ACCOUNT.cash, 8000],
    ])
    const statement = build(year)

    expect(statement.unlistedAccountNames).toEqual(['固定資産売却益', '固定資産売却損'])
    const preTaxIncome = buildTrialBalance(year, { period: ALL, isInactiveHidden: true }).preTaxIncome.ending
    expect(preTaxIncome).toBe(229000 + 50000 - 8000)
    expect(rowByNumber(statement, '㊸').amount).toBe(229000)
    const innerNames = statement.rows.flatMap((row) => (row.type === 'line' ? row.accounts.map((account) => account.name) : []))
    expect(innerNames).not.toContain('固定資産売却益')
    expect(innerNames).not.toContain('固定資産売却損')
  })

  it('金額が0なら返さない', () => {
    expect(build(createTrialBalanceYear()).unlistedAccountNames).toEqual([])
  })

  it('「決算書に書かない」勘定科目が無ければ、㊸ は損益計算書の青色申告控除前所得と同じ', () => {
    for (const period of [ALL, { type: 'month', month: 2 }, { type: 'closing' }] as Period[]) {
      const year = createTrialBalanceYear()
      expect(rowByNumber(build(year, period), '㊸').amount).toBe(buildTrialBalance(year, { period, isInactiveHidden: true }).preTaxIncome.ending)
    }
  })
})

describe('入力途中の伝票と引数', () => {
  it('入力途中の伝票を足しても、結果は変わらない', () => {
    const year = createTrialBalanceYear()
    const before = build(year)
    const withDraft = { ...year, vouchers: [...year.vouchers, createDraftVoucher('v_fdraftaaaaaa', 99, '2024-03-10', false)] }
    expect(build(withDraft)).toEqual(before)
  })

  it('年度のデータを書き換えない', () => {
    const year = createTrialBalanceYear()
    const copy = structuredClone(year)
    build(year)
    build(year, ALL, false)
    expect(year).toEqual(copy)
  })
})

// ---- 白色申告の年度（Issue 旧#64）----
// 並びと番号・名前・式は、収支内訳書（一般用）令和8年分以降用のとおり。
//   収入: ① 売上（収入）金額、② 家事消費、③ その他の収入、④ 計
//   売上原価: ⑤ 期首、⑥ 仕入金額、⑦ 小計、⑧ 期末、⑨ 差引原価。⑩ 差引金額
//   経費: ⑪ 給料賃金〜⑯ 利子割引料。その他の経費: ㋑ 租税公課〜㋸ 福利厚生費、空いている欄 ㋾・㋻・㋕・㋵・㋟（5つ）、㋹ 雑費
//   ⑰ 小計、⑱ 経費計、⑲ 専従者控除前の所得金額、⑳ 専従者控除・㉑ 所得金額（金額は空）
// 貸倒引当金の戻入は ③、繰入は空いている欄。専従者給与はどの欄にも入れない。
//
// 白色申告の見本（試算表の見本の帳簿を白色申告にし、雑収入の欄を「その他の収入」にしたもの）の全期間:
//   ① 売上高 500,000・売上値引 −20,000 = 480,000、③ 雑収入 10,000・貸倒引当金戻入 3,000 = 13,000、④ 493,000
//   ⑤ 30,000、⑥ 200,000、⑦ 230,000、⑧ 40,000、⑨ 190,000、⑩ 303,000
//   ⑮ 地代家賃 60,000、㋦ 消耗品費 5,000、㋾ 貸倒引当金繰入 9,000、⑰ 14,000、⑱ 74,000、⑲ 229,000（損益計算書の所得金額と同じ）

function withFormLines(year: YearFile, formLines: Record<string, FormLineKey>): YearFile {
  return { ...year, accounts: year.accounts.map((account) => (formLines[account.id] === undefined ? account : { ...account, formLine: formLines[account.id] })) }
}

const asWhite = (year: YearFile): YearFile => ({ ...withFormLines(year, { [TRIAL_ACCOUNT.miscIncome]: 'otherIncome' }), filing: 'white' })
const createWhiteYear = (): YearFile => asWhite(createTrialBalanceYear())

// 金額を持たない行（⑳・㉑）
function unfilledByNumber(statement: FormLineStatement, number: string): FormLineRow {
  const found = statement.rows.filter((row) => row.type !== 'heading' && row.number === number)
  if (found.length !== 1) throw new Error(`番号 ${number} の行が${found.length}個ある（1個のはず）`)
  return found[0]
}

const withoutHeadings = (shown: readonly string[]): string[] => shown.filter((label) => !label.startsWith('見出し:'))
const innerNamesOf = (statement: FormLineStatement): string[] => statement.rows.flatMap((row) => (row.type === 'line' ? row.accounts.map((account) => account.name) : []))
const WHITE_BLANK_NUMBERS = ['㋾', '㋻', '㋕', '㋵', '㋟']

describe('白色申告の年度: 行の名前・番号・金額', () => {
  it('見本の全期間: 金額のある欄と、いつも出す行を、収支内訳書の並びで出す。⑳・㉑ は金額を空にする', () => {
    expect(labels(build(createWhiteYear()))).toEqual([
      '①|売上（収入）金額|480000',
      '③|その他の収入|13000',
      '④|計|493000',
      '⑤|期首商品（製品）棚卸高|30000',
      '⑥|仕入金額|200000',
      '⑦|小計|230000',
      '⑧|期末商品（製品）棚卸高|40000',
      '⑨|差引原価|190000',
      '⑩|差引金額|303000',
      '見出し:経費',
      '⑮|地代家賃|60000',
      '見出し:その他の経費',
      '㋦|消耗品費|5000',
      '㋾|貸倒引当金繰入|9000',
      '⑰|小計|14000',
      '⑱|経費計|74000',
      '⑲|専従者控除前の所得金額|229000',
      '⑳|専従者控除|',
      '㉑|所得金額|',
    ])
  })

  it('④・⑦・⑨・⑩・⑰・⑱・⑲ は計算の行、⑳・㉑ は金額を持たない行（0円の行ではない）', () => {
    const statement = build(createWhiteYear())
    for (const number of ['④', '⑦', '⑨', '⑩', '⑰', '⑱', '⑲']) expect(rowByNumber(statement, number).type).toBe('formula')
    for (const number of ['①', '③', '⑤', '⑥', '⑧', '⑮', '㋦', '㋾']) expect(rowByNumber(statement, number).type).toBe('line')
    for (const number of ['⑳', '㉑']) {
      const row = unfilledByNumber(statement, number)
      expect(row.type).toBe('unfilled')
      expect(row).not.toHaveProperty('amount')
    }
  })

  it('貸倒引当金戻入は ③ に、貸倒引当金繰入は空いている欄に入る。雑収入は ③ に入り、① には売上の勘定科目だけが入る', () => {
    const statement = build(createWhiteYear())
    expect(innerAccounts(lineByNumber(statement, '①'))).toEqual([
      ['売上高', 500000],
      ['売上値引', -20000],
    ])
    expect(innerAccounts(lineByNumber(statement, '③'))).toEqual([
      ['雑収入', 10000],
      ['貸倒引当金戻入', 3000],
    ])
    expect(innerAccounts(lineByNumber(statement, '㋾'))).toEqual([['貸倒引当金繰入', 9000]])
    expect(statement.blankAccountCount).toBe(1)
  })

  it('「家事消費」の勘定科目は ② に入り、④ に足される', () => {
    // 売上値引を「家事消費」にした架空の帳簿。② は貸方の欄なので、借方の売上値引は −20,000
    const year = withFormLines(createWhiteYear(), { [TRIAL_ACCOUNT.salesDiscount]: 'homeConsumption' })
    const statement = build(year)
    expect(labelOf(lineByNumber(statement, '①'))).toBe('①|売上（収入）金額|500000')
    expect(innerAccounts(lineByNumber(statement, '②'))).toEqual([['売上値引', -20000]])
    expect(labelOf(lineByNumber(statement, '②'))).toBe('②|家事消費|-20000')
    expect(rowByNumber(statement, '④').amount).toBe(493000)
  })

  it('1月: ⑤・⑧ は出ず、⑥ が出るので ⑦・⑨ は出る', () => {
    // 1月までの累計: 売上高 500,000・売上値引 20,000・雑収入 10,000・商品仕入高 200,000
    expect(withoutHeadings(labels(build(createWhiteYear(), { type: 'month', month: 1 })))).toEqual([
      '①|売上（収入）金額|480000',
      '③|その他の収入|10000',
      '④|計|490000',
      '⑥|仕入金額|200000',
      '⑦|小計|200000',
      '⑨|差引原価|200000',
      '⑩|差引金額|290000',
      '⑰|小計|0',
      '⑱|経費計|0',
      '⑲|専従者控除前の所得金額|290000',
      '⑳|専従者控除|',
      '㉑|所得金額|',
    ])
  })

  it('⑤・⑥・⑧ がどれも出ないときは ⑦・⑨ も出さない。④・⑩・⑰・⑱・⑲・⑳・㉑ は0でも出す', () => {
    const year = asWhite(yearWithOnly([[ACCOUNT.supplies, 1000]]))
    expect(withoutHeadings(labels(build(year)))).toEqual([
      '④|計|0',
      '⑩|差引金額|0',
      '㋦|消耗品費|1000',
      '⑰|小計|1000',
      '⑱|経費計|1000',
      '⑲|専従者控除前の所得金額|-1000',
      '⑳|専従者控除|',
      '㉑|所得金額|',
    ])
  })

  it('㋹ 雑費の金額は ⑰ に入り、⑱・⑲ に伝わる', () => {
    const year = asWhite(
      yearWithOnly([
        [ACCOUNT.supplies, 1000],
        [idOf(createTrialBalanceYear(), '雑費'), 3000],
      ]),
    )
    expect(withoutHeadings(labels(build(year)))).toEqual([
      '④|計|0',
      '⑩|差引金額|0',
      '㋦|消耗品費|1000',
      '㋹|雑費|3000',
      '⑰|小計|4000',
      '⑱|経費計|4000',
      '⑲|専従者控除前の所得金額|-4000',
      '⑳|専従者控除|',
      '㉑|所得金額|',
    ])
  })

  it('隠すがオフなら、金額の無い欄も、収支内訳書の並びで全部出す。⑪〜⑯ が ㋑〜㋹ より前', () => {
    const statement = build(createWhiteYear(), ALL, false)
    const shown = labels(statement)
    expect(shown.map((label) => (label.startsWith('見出し:') ? label : label.split('|')[0]))).toEqual([
      '①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩',
      '見出し:経費',
      '⑪', '⑫', '⑬', '⑭', '⑮', '⑯',
      '見出し:その他の経費',
      '㋑', '㋺', '㋩', '㋥', '㋭', '㋬', '㋣', '㋠', '㋷', '㋦', '㋸',
      '㋾', '㋻', '㋕', '㋵', '㋟', '', '',
      '㋹',
      '⑰', '⑱', '⑲', '⑳', '㉑',
    ])
    // 空いている欄は、金額のある貸倒引当金繰入から先に番号を振り、6つ目からは番号を付けない
    const blanks = shown.slice(shown.indexOf('㋸|福利厚生費|0') + 1, shown.indexOf('㋹|雑費|0'))
    expect(blanks).toEqual(['㋾|貸倒引当金繰入|9000', '㋻|賃借料|0', '㋕|支払手数料|0', '㋵|会議費|0', '㋟|新聞図書費|0', '|雑損失|0', '|固定資産除却損|0'])
    expect(shown).toContain('②|家事消費|0')
    expect(shown).toContain('⑪|給料賃金|0')
    expect(rowByNumber(statement, '⑲').amount).toBe(229000)
  })

  it('「専従者控除」などの空欄の番号のほかに、青色申告決算書の番号（㉜・㊸ など）を出さない', () => {
    const numbers = build(createWhiteYear(), ALL, false).rows.flatMap((row) => (row.type === 'heading' ? [] : [row.number]))
    for (const number of ['㉕', '㉚', '㉛', '㉜', '㉝', '㉞', '㊲', '㊳', '㊴', '㊷', '㊸']) expect(numbers).not.toContain(number)
  })

  it('「決算書に書かない」・専従者給与の勘定科目が無ければ、⑲ は損益計算書の所得金額と同じ', () => {
    for (const period of [ALL, { type: 'month', month: 2 }, { type: 'closing' }] as Period[]) {
      const year = createWhiteYear()
      expect(rowByNumber(build(year, period), '⑲').amount).toBe(buildTrialBalance(year, { period, isInactiveHidden: true }).preTaxIncome.ending)
    }
  })
})

describe('白色申告の年度: 空いている欄は5つ', () => {
  it('金額のある空いている欄の勘定科目が6つなら、一覧の順に ㋾・㋻・㋕・㋵・㋟ を付け、6つ目には番号を付けない。6つ目の金額も ⑰ に入れる', () => {
    const statement = build(asWhite(yearWithOnly(SIX_BLANKS)))
    const shown = labels(statement)
    const blanks = shown.filter((label) => label.startsWith('|') || WHITE_BLANK_NUMBERS.includes(label.split('|')[0]))
    expect(blanks).toEqual(['㋾|賃借料|1000', '㋻|支払手数料|1000', '㋕|会議費|1000', '㋵|新聞図書費|1000', '㋟|雑損失|1000', '|固定資産除却損|1000'])
    expect(shown.filter((label) => label.startsWith('㋟|'))).toHaveLength(1)
    // 空いている欄の行は、その他の経費の見出しのあと、⑰ の前
    expect(shown.indexOf('㋾|賃借料|1000')).toBeGreaterThan(shown.indexOf('見出し:その他の経費'))
    expect(shown.indexOf('|固定資産除却損|1000')).toBeLessThan(shown.indexOf('⑰|小計|6000'))
    expect(statement.blankAccountCount).toBe(6)
    expect(statement.blankLineCount).toBe(5)
  })

  it('青色申告の年度の空いている欄の数は6つのまま', () => {
    expect(build(yearWithOnly(SIX_BLANKS)).blankLineCount).toBe(6)
  })
})

describe('白色申告の年度: 専従者給与', () => {
  const withFamilyWages = (year: YearFile): YearFile => withAddedVouchers(year, [[TRIAL_ACCOUNT.familyWages, ACCOUNT.cash, 7000]])

  it('専従者給与に金額があれば、どの欄にも入れず、そのことを返す。⑲ は損益計算書の所得金額にその分を足した額', () => {
    const year = withFamilyWages(createWhiteYear())
    const statement = build(year)

    expect(statement.hasFamilyWagesAmount).toBe(true)
    expect(innerNamesOf(statement)).not.toContain('専従者給与')
    expect(labels(statement).some((label) => label.includes('専従者給与'))).toBe(false)
    expect(rowByNumber(statement, '⑱').amount).toBe(74000)
    expect(buildTrialBalance(year, { period: ALL, isInactiveHidden: true }).preTaxIncome.ending).toBe(229000 - 7000)
    expect(rowByNumber(statement, '⑲').amount).toBe(229000)
  })

  it('隠すがオフでも、専従者給与の行は出さない', () => {
    expect(innerNamesOf(build(createWhiteYear(), ALL, false))).not.toContain('専従者給与')
  })

  it('専従者給与の金額が0なら、金額があるとは返さない', () => {
    expect(build(createWhiteYear()).hasFamilyWagesAmount).toBe(false)
  })

  it('青色申告の年度では、今のまま ㊳ に入る', () => {
    const statement = build(withFamilyWages(createTrialBalanceYear()))
    expect(innerAccounts(lineByNumber(statement, '㊳'))).toEqual([['専従者給与', 7000]])
    expect(rowByNumber(statement, '㊸').amount).toBe(229000 - 7000)
  })
})

describe('白色申告の年度: 「決算書に書かない」勘定科目', () => {
  it('金額があれば名前を返し、どの欄にも入れない。⑲ はその分を除いた額', () => {
    const base = createWhiteYear()
    const year = withAddedVouchers(base, [
      [ACCOUNT.cash, idOf(base, '固定資産売却益'), 50000],
      [idOf(base, '固定資産売却損'), ACCOUNT.cash, 8000],
    ])
    const statement = build(year)
    expect(statement.unlistedAccountNames).toEqual(['固定資産売却益', '固定資産売却損'])
    expect(innerNamesOf(statement)).not.toContain('固定資産売却益')
    expect(innerNamesOf(statement)).not.toContain('固定資産売却損')
    expect(rowByNumber(statement, '⑲').amount).toBe(229000)
  })
})

// 青色申告決算書の ① の金額は変えない（Issue 旧#64）。家事消費・その他の収入は ① に足す
describe('青色申告の年度: 家事消費・その他の収入を足しても表は変わらない', () => {
  it('同じ帳簿で、勘定科目の欄を「家事消費」「その他の収入」にしても、「売上（収入）金額」にしたときと全部の行が同じ', () => {
    const base = createTrialBalanceYear()
    const asSales = withFormLines(base, { [TRIAL_ACCOUNT.salesDiscount]: 'sales', [TRIAL_ACCOUNT.miscIncome]: 'sales' })
    const asNew = withFormLines(base, { [TRIAL_ACCOUNT.salesDiscount]: 'homeConsumption', [TRIAL_ACCOUNT.miscIncome]: 'otherIncome' })
    for (const period of [ALL, { type: 'month', month: 1 }, { type: 'closing' }] as Period[]) {
      for (const isInactiveHidden of [true, false]) {
        expect(build(asNew, period, isInactiveHidden)).toEqual(build(asSales, period, isInactiveHidden))
      }
    }
  })

  it('① の金額と中の勘定科目は、勘定科目の一覧の順のまま', () => {
    const year = withFormLines(createTrialBalanceYear(), { [TRIAL_ACCOUNT.salesDiscount]: 'homeConsumption', [TRIAL_ACCOUNT.miscIncome]: 'otherIncome' })
    const first = lineByNumber(build(year), '①')
    expect(labelOf(first)).toBe('①|売上（収入）金額|490000')
    expect(innerAccounts(first)).toEqual([
      ['売上高', 500000],
      ['売上値引', -20000],
      ['雑収入', 10000],
    ])
  })
})
