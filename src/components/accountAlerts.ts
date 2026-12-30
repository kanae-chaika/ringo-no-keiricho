// 勘定科目・補助科目の変更を断られたときに、画面に出す理由（要件定義.md 5.8）。
// 勘定科目・補助科目の画面と、入力の行で補助科目を足す欄（CandidateAddForm）で使う。
import { isKanaInput, leadingFormulaSymbol } from '@core/input'
import { newNameRejection } from '@core/ledger'
import type { AccountLists } from '@core/ledger'
import { MAX_ACCOUNT_NAME_LENGTH } from '@core/model'
import type { ChangeAccountsResult } from '../stores/ledger'

export type AccountFormField = 'name' | 'kana' | 'opening'

// 欄の下に出す理由（欄と文言）
export type AccountFieldAlert = { field: AccountFormField; message: string }

export const INVALID_OPENING_MESSAGE = '開始残高は数字で入れてください'

// KANA の決まり（半角の英字と数字）に合わないときの理由。摘要の画面（descriptionAlerts.ts）でも使う
export const INVALID_KANA_MESSAGE = 'KANAは半角の英字と数字で入れてください'

// 名前の先頭の式の記号の理由。記号は、送った名前から core の判定で取る
function leadingFormulaSymbolAlert(name: string): AccountFieldAlert {
  const symbol = leadingFormulaSymbol(name)
  if (symbol === null) throw new Error(`先頭が記号でない名前で、先頭の記号を理由に断られた: ${name}`)
  return { field: 'name', message: `名前の先頭に「${symbol}」は使えません` }
}

// 断られた理由から、理由を出す欄と文を決める。画面の欄から起きない理由は、プログラムの誤り。
// sentText は、断られた操作で送った欄の文字（名前の先頭の記号を理由に出すために使う）
export function accountAlertOf(reason: Extract<ChangeAccountsResult, { ok: false }>['reason'], kind: 'account' | 'subAccount', sentText: string): AccountFieldAlert {
  switch (reason) {
    case 'emptyName':
      return { field: 'name', message: '名前を入れてください' }
    case 'leadingFormulaSymbol':
      return leadingFormulaSymbolAlert(sentText)
    case 'nameTooLong':
      return { field: 'name', message: `名前は${MAX_ACCOUNT_NAME_LENGTH}文字まで入れられます` }
    case 'duplicateName':
      return { field: 'name', message: kind === 'account' ? '同じ名前の勘定科目があります' : '同じ名前の補助科目があります' }
    case 'invalidKana':
      return { field: 'kana', message: INVALID_KANA_MESSAGE }
    case 'invalidOpening':
      return { field: 'opening', message: INVALID_OPENING_MESSAGE }
    default:
      throw new Error(`画面の欄から起きないはずの理由: ${reason}`)
  }
}

// これから足す勘定科目・補助科目の、名前か KANA の欄だけを調べる（帳簿は変えない。足す欄を離れたときの検査）。間違いが無ければ null。
// parentAccountId は、補助科目を足す先の勘定科目。勘定科目を足すときは null。理由の文は、足すのを断られたときと同じ
export function newAccountFieldAlert(lists: AccountLists, parentAccountId: string | null, field: 'name' | 'kana', text: string): AccountFieldAlert | null {
  const kind = parentAccountId === null ? 'account' : 'subAccount'
  if (field === 'kana') return isKanaInput(text) ? null : accountAlertOf('invalidKana', kind, text)
  const rejection = newNameRejection(lists, parentAccountId, text)
  return rejection === null ? null : accountAlertOf(rejection, kind, text)
}
