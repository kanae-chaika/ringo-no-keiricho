// 按分一括の仕訳が、帳簿にまだ入っていない間（確定する前と、確定を解除している間）の文言（要件定義.md 5.5「画面の文言」の表）。
import type { AllocationState } from '@core/closing'

// 印・知らせを出す段階（none と closed では、印も知らせも出さない）
export type PendingAllocationState = Extract<AllocationState, 'beforeClose' | 'reopened'>

export function isAllocationPending(state: AllocationState | null): state is PendingAllocationState {
  return state === 'beforeClose' || state === 'reopened'
}

// 印の文字
export const ALLOCATION_BADGE_TEXT = '未確定 今の時点の金額'

// 按分一括の画面の「期末に入れる按分の仕訳」の見出しの、印のすぐ後ろの文
export function allocationPageMessage(state: PendingAllocationState): string {
  return state === 'beforeClose'
    ? 'まだ帳簿に入っていません。帳簿を確定すると入ります。'
    : '帳簿には、前に確定したときの金額が入っています。確定し直すと、今の金額が反映されます。'
}

// 帳票の見出しの行の、印のすぐ後ろの文
export function allocationStatementMessage(state: PendingAllocationState): string {
  return state === 'beforeClose' ? '按分一括の仕訳は、まだ帳簿に入っていません' : '帳簿には、前に確定したときの金額が入っています'
}

// 印刷・PDF保存・CSV の書き出しの前の知らせの文。
// 試算表など（statement）は、どちらの段階でも同じ。仕訳日記帳・総勘定元帳（book）は、確定する前だけ「仕訳がまだ入っていない」文にする
export type OutputKind = 'statement' | 'book'

export function allocationOutputMessage(kind: OutputKind, state: PendingAllocationState): string {
  if (kind === 'book' && state === 'beforeClose') return '按分の仕訳がまだ帳簿に入っていません。印刷・出力の前に、帳簿を確定してください。'
  return '按分の金額がまだ確定していません。印刷・出力の前に、帳簿を確定してください。'
}
