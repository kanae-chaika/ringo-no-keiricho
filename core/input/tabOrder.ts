// 出納帳の入力の行で、tab・shift + tab がどの欄へ進むか（要件定義.md 4章「科目・補助科目・摘要の選び方」「キーの動き」）。
import type { Side } from '../model'

// businessPercent は、個別の按分の事業用の割合の欄（要件定義.md 5.1）。支出の欄のあとに開く
export type CashbookField = 'date' | 'counterpart' | 'subAccount' | 'text' | 'income' | 'expense' | 'businessPercent'

export type TabDirection = 'forward' | 'backward'

// 相手科目の貸借と、表示する補助科目があるか。相手科目が決まっていなければ null。
export type CounterpartForTab = { side: Side; hasSubAccounts: boolean } | null

const FIELD_ORDER: readonly CashbookField[] = ['date', 'counterpart', 'subAccount', 'text', 'income', 'expense', 'businessPercent']

// 相手科目の貸借で決まる金額の欄。貸方の科目なら収入、借方の科目なら支出。相手科目が決まっていなければ支出。
// tab で止まる欄、伝票の向き、金額の理由を出す欄は、この決まりで決める。
export function amountFieldOf(counterpart: CounterpartForTab): 'income' | 'expense' {
  return counterpart?.side === 'credit' ? 'income' : 'expense'
}

// その欄に止まるか。
// 補助科目は、補助科目のある科目のときだけ止まる。戻るときは、補助科目の有無にかかわらず止まる。
// 金額は、相手科目で決まる側にだけ止まる。相手科目が決まっていなければ両方に止まる。
// 割合は、欄を開いているときだけ止まる（「按分」ボタンには止まらない）。
function isStop(field: CashbookField, direction: TabDirection, counterpart: CounterpartForTab, isBusinessPercentOpen: boolean): boolean {
  switch (field) {
    case 'businessPercent':
      return isBusinessPercentOpen
    case 'subAccount':
      return direction === 'backward' || counterpart?.hasSubAccounts === true
    case 'income':
    case 'expense':
      return counterpart === null || amountFieldOf(counterpart) === field
    default:
      return true
  }
}

// 次に止まる欄。行の外へ出るときは null。isBusinessPercentOpen は、割合の欄を開いているか。
export function nextCashbookField(field: CashbookField, direction: TabDirection, counterpart: CounterpartForTab, isBusinessPercentOpen: boolean): CashbookField | null {
  const step = direction === 'forward' ? 1 : -1
  for (let index = FIELD_ORDER.indexOf(field) + step; index >= 0 && index < FIELD_ORDER.length; index += step) {
    const candidate = FIELD_ORDER[index]
    if (isStop(candidate, direction, counterpart, isBusinessPercentOpen)) return candidate
  }
  return null
}

// 金額の欄が、tab で止まる欄か（止まらない側の欄は、画面で「—」を出す）。
export function isAmountStop(field: 'income' | 'expense', counterpart: CounterpartForTab): boolean {
  return isStop(field, 'forward', counterpart, false)
}
