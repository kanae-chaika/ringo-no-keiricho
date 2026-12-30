// カードの画面の入力の行で、tab・shift + tab がどの欄へ進むか（要件定義.md 4章「キーの動き」・5.2）。
import type { TabDirection } from './tabOrder'

// payDate は引き落とし日の欄（押したときだけ欄になる）。businessPercent は、個別の按分の事業用の割合の欄（金額の欄のあとに開く）
export type CardField = 'date' | 'account' | 'subAccount' | 'text' | 'amount' | 'payDate' | 'businessPercent'

const FIELD_ORDER: readonly CardField[] = ['date', 'account', 'subAccount', 'text', 'amount', 'payDate', 'businessPercent']

// その欄に止まるか。
// 補助科目は、補助科目のある勘定科目のときだけ止まる。戻るときは、補助科目の有無にかかわらず止まる（出納帳と同じ）。
// 引き落とし日には止まらない（order の回答8）。割合は、欄を開いているときだけ止まる。
function isStop(field: CardField, direction: TabDirection, hasSubAccounts: boolean, isBusinessPercentOpen: boolean): boolean {
  switch (field) {
    case 'payDate':
      return false
    case 'businessPercent':
      return isBusinessPercentOpen
    case 'subAccount':
      return direction === 'backward' || hasSubAccounts
    default:
      return true
  }
}

// 次に止まる欄。行の外へ出るときは null。hasSubAccounts は、勘定科目に表示する補助科目があるか（勘定科目が決まっていなければ真）。
export function nextCardField(field: CardField, direction: TabDirection, hasSubAccounts: boolean, isBusinessPercentOpen: boolean): CardField | null {
  const step = direction === 'forward' ? 1 : -1
  for (let index = FIELD_ORDER.indexOf(field) + step; index >= 0 && index < FIELD_ORDER.length; index += step) {
    const candidate = FIELD_ORDER[index]
    if (isStop(candidate, direction, hasSubAccounts, isBusinessPercentOpen)) return candidate
  }
  return null
}
