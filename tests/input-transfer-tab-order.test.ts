import { describe, expect, it } from 'vitest'
import { nextTransferField } from '@core/input'
import type { CounterpartForTab, TabDirection, TransferFieldPosition, TransferLineForTab } from '@core/input'

// 振替伝票で、tab・shift + tab がどの欄へ進むか（docs/design/Furikae.dc.html のキーの案内）。
// 伝票の前へ出るときは null、最後の摘要の次は 'register'（登録して新しい伝票へ）。

const WITH_SUB: CounterpartForTab = { side: 'debit', hasSubAccounts: true }
const WITHOUT_SUB: CounterpartForTab = { side: 'debit', hasSubAccounts: false }

// 1行目は両側に補助科目のある科目、2行目は借方だけ（補助科目なし）、3行目は空
const LINES: TransferLineForTab[] = [
  { debit: WITH_SUB, credit: WITH_SUB },
  { debit: WITHOUT_SUB, credit: null },
  { debit: null, credit: null },
]

function label(position: TransferFieldPosition): string {
  if (position.field === 'date') return 'date'
  if (position.field === 'text') return `${position.lineIndex}.text`
  return `${position.lineIndex}.${position.side}.${position.field}`
}

// start から押し続けて、伝票の外へ出るまでに止まる欄と、外への出方
function stopsFrom(start: TransferFieldPosition, direction: TabDirection): string[] {
  const stops: string[] = []
  let next = nextTransferField(start, direction, LINES)
  while (next !== null && next !== 'register') {
    stops.push(label(next))
    if (stops.length > 30) throw new Error(`伝票の外へ出ない: ${stops.join(' → ')}`)
    next = nextTransferField(next, direction, LINES)
  }
  return [...stops, String(next)]
}

describe('振替伝票の欄の止まり方', () => {
  it('tab は、補助科目のない科目の補助科目と、科目が空の側の金額を通りすぎ、最後の摘要の次は登録になる', () => {
    expect(stopsFrom({ field: 'date' }, 'forward')).toEqual([
      '0.debit.account',
      '0.debit.subAccount',
      '0.debit.amount',
      '0.credit.account',
      '0.credit.subAccount',
      '0.credit.amount',
      '0.text',
      '1.debit.account',
      '1.debit.amount',
      '1.credit.account',
      '1.text',
      '2.debit.account',
      '2.credit.account',
      '2.text',
      'register',
    ])
  })

  it('shift + tab は、補助科目のない科目でも補助科目を通り、科目が空の側は科目にだけ止まり、日付の前は伝票の外になる', () => {
    expect(stopsFrom({ field: 'text', lineIndex: 2 }, 'backward')).toEqual([
      '2.credit.account',
      '2.debit.account',
      '1.text',
      '1.credit.account',
      '1.debit.amount',
      '1.debit.subAccount',
      '1.debit.account',
      '0.text',
      '0.credit.amount',
      '0.credit.subAccount',
      '0.credit.account',
      '0.debit.amount',
      '0.debit.subAccount',
      '0.debit.account',
      'date',
      'null',
    ])
  })
})
