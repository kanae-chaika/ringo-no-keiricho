// 振替伝票の入力（core/ledger の TransferVoucherInput）を、テストで短く書くための組み立て。
// 呼ぶたびに新しく作る。
import type { TransferEntryInput, TransferLineInput, TransferVoucherInput } from '@core/ledger'

// 借方・貸方の片側。人が入れた金額なので、isAutoFilled は偽
export function side(accountId: string | null, amountInput = '', subAccountId: string | null = null): TransferEntryInput {
  return { accountId, subAccountId, amountInput, isAutoFilled: false, isSavedBlank: false }
}

// 何も入っていない側
export function blankSide(): TransferEntryInput {
  return side(null)
}

// 足した行（保存してある伝票から読んだ行ではない）
export function line(debit: TransferEntryInput, credit: TransferEntryInput, text = ''): TransferLineInput {
  return { debit, credit, text, isSaved: false }
}

// 保存してある伝票から読んだ行
export function savedLine(debit: TransferEntryInput, credit: TransferEntryInput, text = ''): TransferLineInput {
  return { debit, credit, text, isSaved: true }
}

// 何も入っていない行
export function blankLine(): TransferLineInput {
  return line(blankSide(), blankSide())
}

export function voucherInput(dateInput: string, lines: TransferLineInput[]): TransferVoucherInput {
  return { dateInput, isClosing: false, lines }
}

export function closingInput(dateInput: string, lines: TransferLineInput[]): TransferVoucherInput {
  return { dateInput, isClosing: true, lines }
}
