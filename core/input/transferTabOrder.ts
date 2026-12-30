// 振替伝票で、tab・shift + tab がどの欄へ進むか（docs/design/Furikae.dc.html、要件定義.md 4章「キーの動き」）。
import type { Side } from '../model'
import type { CounterpartForTab, TabDirection } from './tabOrder'

export type TransferFieldPosition =
  | { field: 'date' }
  | { field: 'account' | 'subAccount' | 'amount'; lineIndex: number; side: Side }
  | { field: 'text'; lineIndex: number }

// 行の借方・貸方の科目の情報。科目が空の側は null。
export type TransferLineForTab = { debit: CounterpartForTab; credit: CounterpartForTab }

function nextField(position: TransferFieldPosition, lines: readonly TransferLineForTab[]): TransferFieldPosition | 'register' {
  switch (position.field) {
    case 'date':
      return { field: 'account', lineIndex: 0, side: 'debit' }
    case 'account': {
      const account = lines[position.lineIndex][position.side]
      if (account === null) return fieldAfterSide(position.lineIndex, position.side)
      return { ...position, field: account.hasSubAccounts ? 'subAccount' : 'amount' }
    }
    case 'subAccount':
      return { ...position, field: 'amount' }
    case 'amount':
      return fieldAfterSide(position.lineIndex, position.side)
    case 'text':
      return position.lineIndex + 1 < lines.length ? { field: 'account', lineIndex: position.lineIndex + 1, side: 'debit' } : 'register'
  }
}

function fieldAfterSide(lineIndex: number, side: Side): TransferFieldPosition {
  return side === 'debit' ? { field: 'account', lineIndex, side: 'credit' } : { field: 'text', lineIndex }
}

// 補助科目は、補助科目の無い科目でも戻るときは通る（出納帳と同じ）。
function previousField(position: TransferFieldPosition, lines: readonly TransferLineForTab[]): TransferFieldPosition | null {
  switch (position.field) {
    case 'date':
      return null
    case 'account':
      if (position.side === 'credit') return lastFieldOfSide(position.lineIndex, 'debit', lines)
      return position.lineIndex === 0 ? { field: 'date' } : { field: 'text', lineIndex: position.lineIndex - 1 }
    case 'subAccount':
      return { ...position, field: 'account' }
    case 'amount':
      return { ...position, field: 'subAccount' }
    case 'text':
      return lastFieldOfSide(position.lineIndex, 'credit', lines)
  }
}

function lastFieldOfSide(lineIndex: number, side: Side, lines: readonly TransferLineForTab[]): TransferFieldPosition {
  return { field: lines[lineIndex][side] === null ? 'account' : 'amount', lineIndex, side }
}

// 次に止まる欄。最後の行の摘要から進むときは 'register'（登録して新しい伝票へ）、日付から戻るときは null（伝票の外）。
export function nextTransferField(
  position: TransferFieldPosition,
  direction: TabDirection,
  lines: readonly TransferLineForTab[],
): TransferFieldPosition | 'register' | null {
  return direction === 'forward' ? nextField(position, lines) : previousField(position, lines)
}
