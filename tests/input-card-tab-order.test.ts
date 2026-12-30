import { describe, expect, it } from 'vitest'
import { nextCardField } from '@core/input'
import type { CardField } from '@core/input'

// カードの画面の入力の行で、tab・shift + tab が進む欄（core/input/cardTabOrder.ts、要件定義.md 5.2）。
// 引き落とし日には止まらない。補助科目は、補助科目のある勘定科目のときだけ止まる（戻るときはいつも止まる）。

// 欄から、行の外へ出るまで進んだ道すじ
function pathFrom(start: CardField, direction: 'forward' | 'backward', hasSubAccounts: boolean, isBusinessPercentOpen: boolean): CardField[] {
  const path: CardField[] = []
  for (let field = nextCardField(start, direction, hasSubAccounts, isBusinessPercentOpen); field !== null; field = nextCardField(field, direction, hasSubAccounts, isBusinessPercentOpen)) {
    path.push(field)
  }
  return path
}

describe('nextCardField（tab で進む欄）', () => {
  it('補助科目のある勘定科目では、利用日 → 勘定科目 → 補助科目 → 摘要 → 金額 と進み、金額の次は行の外', () => {
    expect(pathFrom('date', 'forward', true, false)).toEqual(['account', 'subAccount', 'text', 'amount'])
    expect(nextCardField('amount', 'forward', true, false)).toBeNull()
  })

  it('補助科目の無い勘定科目では、補助科目を飛ばす', () => {
    expect(pathFrom('date', 'forward', false, false)).toEqual(['account', 'text', 'amount'])
  })

  it('割合の欄を開いているときは、金額の次に割合の欄へ進む。引き落とし日には止まらない', () => {
    expect(pathFrom('date', 'forward', false, true)).toEqual(['account', 'text', 'amount', 'businessPercent'])
    expect(nextCardField('payDate', 'forward', true, true)).toBe('businessPercent')
    expect(nextCardField('payDate', 'forward', true, false)).toBeNull()
  })
})

describe('nextCardField（shift + tab で戻る欄）', () => {
  it('戻るときは、補助科目の有無にかかわらず補助科目に止まる。利用日の前は行の外', () => {
    expect(pathFrom('amount', 'backward', false, false)).toEqual(['text', 'subAccount', 'account', 'date'])
    expect(nextCardField('date', 'backward', true, false)).toBeNull()
  })

  it('割合の欄からは金額へ、引き落とし日の欄からも金額へ戻る', () => {
    expect(nextCardField('businessPercent', 'backward', true, true)).toBe('amount')
    expect(nextCardField('payDate', 'backward', true, false)).toBe('amount')
  })
})
