// 勘定科目の一覧のテストに使う、office.json の側とその年の帳簿のファイルの側の形の変換。
import type { Account, YearAccount } from '@core/model'

// その年の帳簿のファイルの勘定科目から開始残高を除いたもの（office.json の勘定科目と同じ形）
export function withoutOpening(account: YearAccount): Account {
  const { opening: _opening, subAccounts, ...rest } = account
  return { ...rest, subAccounts: subAccounts.map(({ opening: _subOpening, ...sub }) => sub) }
}
