// 補助科目の無い行を入れる先を聞く窓（SubAccountPlacementDialog）の、ボタンの並び。
// 補助科目を足すときの窓（勘定科目・補助科目の画面と、補助科目の欄の小窓）と、出納帳の知らせから出す窓で使う。
import { OTHER_SUB_ACCOUNT_NAME } from '@core/ledger'
import type { SubAccountPlacementTarget, SubAccountRowChoice } from '@core/ledger'

// 入れる先のボタン。isPrimary が真のボタンは墨（base.css の .b.primary）
export type SubAccountPlacementChoice = { key: string; name: string; isPrimary: boolean }

// 補助科目を足すときのボタン。「その他に入れる」「<足す名前>に入れる」の順。足す名前が「その他」なら「その他に入れる」だけ。key は入れる先
export function addingPlacementChoices(name: string): (SubAccountPlacementChoice & { key: SubAccountPlacementTarget })[] {
  if (name === OTHER_SUB_ACCOUNT_NAME) return [{ key: 'added', name, isPrimary: true }]
  return [
    { key: 'other', name: OTHER_SUB_ACCOUNT_NAME, isPrimary: false },
    { key: 'added', name, isPrimary: true },
  ]
}

// 「その他」のまだ無い補助科目を表す key（補助科目の ID と重ならない）
const NEW_OTHER_KEY = ''

// 出納帳の知らせから出す窓のボタン。今ある補助科目と「その他」の順。key は補助科目の ID
export function rowPlacementChoices(choices: readonly SubAccountRowChoice[]): SubAccountPlacementChoice[] {
  return choices.map((choice) => ({ key: choice.subAccountId ?? NEW_OTHER_KEY, name: choice.name, isPrimary: false }))
}

// 選んだボタンの key から、入れる先の補助科目の ID（null なら、まだ無い「その他」）
export function rowPlacementTargetOf(key: string): string | null {
  return key === NEW_OTHER_KEY ? null : key
}
