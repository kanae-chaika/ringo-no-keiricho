import { describe, expect, it } from 'vitest'
import { countUsage } from '@core/ledger'
import { accountCandidate, descriptionCandidates, subAccountCandidates } from '../../src/components/candidateItems'
import { periodName } from '../../src/components/format'
import { ACCOUNT, SUB_ACCOUNT, createSampleOffice, createSampleYear } from '../fixtures/sampleBook'

// 候補から選ぶ欄に渡す候補の組み立て（出納帳の行と、振替伝票の行で共通）。並びは core/ledger のテストで確かめる。
const YEAR = createSampleYear()
const COUNTS = countUsage(YEAR)

function accountOf(id: string) {
  const found = YEAR.accounts.find((account) => account.id === id)
  if (found === undefined) throw new Error(`勘定科目 ${id} がない`)
  return found
}

describe('候補の組み立て', () => {
  it('勘定科目・補助科目の候補は、ID・KANA・名前だけを持つ', () => {
    expect(accountCandidate(accountOf(ACCOUNT.cash))).toEqual({ id: ACCOUNT.cash, kana: accountOf(ACCOUNT.cash).kana, name: '現金' })
  })

  it('補助科目の候補は、表示する補助科目だけ（「（補助科目なし）」は選べない）', () => {
    const items = subAccountCandidates(accountOf(ACCOUNT.ordinaryDeposit), COUNTS)

    expect(items.map((item) => item.id).sort()).toEqual([SUB_ACCOUNT.bankA, SUB_ACCOUNT.bankB].sort())
  })

  it('表示を外した補助科目は、候補に出ない', () => {
    const deposit = accountOf(ACCOUNT.ordinaryDeposit)
    const hidden = { ...deposit, subAccounts: deposit.subAccounts.map((sub) => (sub.id === SUB_ACCOUNT.bankB ? { ...sub, visible: false } : sub)) }

    expect(subAccountCandidates(hidden, COUNTS).map((item) => item.id)).toEqual([SUB_ACCOUNT.bankA])
  })

  it('勘定科目が決まっていなければ、候補は無い', () => {
    expect(subAccountCandidates(null, COUNTS)).toEqual([])
  })

  it('摘要の候補は、登録した摘要と、その勘定科目で過去に入れた摘要', () => {
    const { descriptions } = createSampleOffice()

    expect(descriptionCandidates(descriptions, YEAR, null, COUNTS)).toEqual([{ id: '1月分', kana: '1GATSU', name: '1月分' }])
    expect(descriptionCandidates(descriptions, YEAR, ACCOUNT.rent, COUNTS)).toContainEqual({ id: '家賃', kana: '', name: '家賃' })
  })
})

describe('期間の名前', () => {
  it('全期間・月・決算整理', () => {
    expect(periodName({ type: 'all' })).toBe('全期間')
    expect(periodName({ type: 'month', month: 3 })).toBe('3月')
    expect(periodName({ type: 'closing' })).toBe('決算整理')
  })
})
