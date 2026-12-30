// 按分一括の行の理由の文言（要件定義.md 5.5、order の「人の回答」2・4と5.5の案内の表）。
import type { AllocationEditRejection } from '@core/ledger'
import { SUB_ACCOUNT_MISSING_MESSAGE } from './inputMessages'

// 割合の欄の理由。空のときと、数字でないとき・範囲の外のときで文が分かれる
export function allocationPercentMessage(error: 'empty' | 'invalid'): string {
  return error === 'empty' ? '割合を入れてください' : '割合は0から100の数字で入れてください'
}

// 足りない欄と割合の間違いの理由を、欄ごとに返す（要件定義.md 4章。出納帳の行と同じ決まり）。画面では joinMessages で1つの文にまとめる
export function allocationInputErrors(missing: 'account' | 'subAccount' | null, percentError: 'empty' | 'invalid' | null): { field: 'account' | 'subAccount' | 'percent'; text: string }[] {
  return [
    ...(missing === null ? [] : [{ field: missing, text: missing === 'account' ? ALLOCATION_ACCOUNT_MISSING_MESSAGE : SUB_ACCOUNT_MISSING_MESSAGE }]),
    ...(percentError === null ? [] : [{ field: 'percent' as const, text: allocationPercentMessage(percentError) }]),
  ]
}

// 帳簿に断られた理由（経費でない勘定科目は、候補に出さないので、画面からは届かない）
export function allocationRejectionMessage(reason: AllocationEditRejection): string | null {
  switch (reason) {
    case 'duplicate':
      return 'この勘定科目・補助科目は按分一括に登録しています'
    case 'individuallyAllocated':
      return 'この勘定科目・補助科目は個別に按分しているため、一括では按分できません'
    case 'invalidPercent':
      return allocationPercentMessage('invalid')
    case 'notExpense':
      return null
  }
}

// 一括に登録済みのものを、個別に按分しようとした（相手科目を、按分一括に登録したものに変えて按分をやめた）ときの案内（要件定義.md 5.5）
export const bulkAllocatedMessage = 'この勘定科目・補助科目は按分一括に登録しているため、個別に按分できません'

// 年度を確定するとき、按分の私用の分が伝票の行の金額の上限（保存形式.md 2章）を超えて、確定を止めたときの理由。
// 既存の上限の文言（inputMessages.ts の outOfRange）は金額の入力欄向けなので使わず、仮の文言にしている（order の回答）
export const ALLOCATION_OVER_LIMIT_MESSAGE = '按分した金額が上限を超えるため、確定できません'

// 勘定科目が空のまま、按分一括の行を離れたときの理由（order の回答）
export const ALLOCATION_ACCOUNT_MISSING_MESSAGE = '勘定科目を入れてください'

// 初めて個別に按分したときの案内（要件定義.md 5.5）。補助科目のある勘定科目は、補助科目も書く
export function firstAllocationMessage(accountName: string, subAccountName: string | null): string {
  const target = subAccountName === null ? `「${accountName}」` : `「${accountName}」の補助科目「${subAccountName}」`
  return `個別に按分すると、${target}は按分一括に登録できません`
}
