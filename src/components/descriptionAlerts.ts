// 摘要の変更を断られたときに、画面に出す理由（要件定義.md 5.8「摘要の画面の動き」）。摘要の画面で使う。
// 先頭の記号と KANA の文は、入力の行・勘定科目の画面と同じ文言を使う。
import { leadingFormulaSymbol } from '@core/input'
import type { ChangeDescriptionsResult } from '../stores/ledger'
import { INVALID_KANA_MESSAGE } from './accountAlerts'
import { leadingFormulaSymbolMessage } from './inputMessages'

export type DescriptionFormField = 'text' | 'kana'

// 欄の下に出す理由（欄と文言）
export type DescriptionFieldAlert = { field: DescriptionFormField; message: string }

// 断られた理由から、理由を出す欄と文を決める。画面の欄から起きない理由（確定した年度）は、プログラムの誤り。
// sentText は、断られた操作で送った摘要の文字（先頭の記号を理由に出すために使う）
export function descriptionAlertOf(reason: Extract<ChangeDescriptionsResult, { ok: false }>['reason'], sentText: string): DescriptionFieldAlert {
  switch (reason) {
    case 'emptyText':
      return { field: 'text', message: '摘要を入れてください' }
    case 'leadingFormulaSymbol': {
      const symbol = leadingFormulaSymbol(sentText)
      if (symbol === null) throw new Error(`先頭が記号でない摘要で、先頭の記号を理由に断られた: ${sentText}`)
      return { field: 'text', message: leadingFormulaSymbolMessage(symbol) }
    }
    case 'duplicateText':
      return { field: 'text', message: '同じ摘要があります' }
    case 'invalidKana':
      return { field: 'kana', message: INVALID_KANA_MESSAGE }
    case 'closedYear':
      throw new Error('確定した年度で、摘要の画面の欄から変更を送った')
  }
}
