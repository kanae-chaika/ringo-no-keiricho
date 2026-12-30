// 入力の行の補助科目の欄から、その勘定科目に補助科目を足す（出納帳と振替伝票で使う）。
import { OTHER_SUB_ACCOUNT_NAME, canHaveSubAccounts, subAccountPlacementQuestion } from '@core/ledger'
import type { YearAccount } from '@core/model'
import type { LedgerStore } from '../stores/ledger'
import type { CandidateAdding } from './CandidateInput.vue'
import { accountAlertOf, newAccountFieldAlert } from './accountAlerts'
import { accountCandidate } from './candidateItems'

// 前からある行を入れた補助科目
export type PlacedSubAccount = { accountId: string; subAccountId: string; subAccountName: string }

// 補助科目を足せない勘定科目と、勘定科目が決まっていないときは null。開始残高は0で足す（勘定科目・補助科目の画面で直せる）
// 補助科目の無い行か、開始残高がある勘定科目に、初めての補助科目を足すときは、入れる先を聞いてから足す（要件定義.md 5.1）
// isSavedEntry は、補助科目を足す欄の記入が、帳簿にある補助科目の無い記入か（足す前に調べる）。
// 帳簿にある記入は、前からある行として入れる先の補助科目に入るので、欄にも入れる先の補助科目を入れる（「その他」に入れたのに、足した補助科目で保存し直さないため）。
// 新しく入力している記入なら、欄には足した補助科目を入れる。
// onPlaced は、入れる先を選んで足したあとに、行を入れた補助科目を受け取る（開いている振替伝票の、まだ保存していない記入も同じ補助科目にするため）
export function subAccountAdding(
  store: LedgerStore,
  account: YearAccount | null,
  isSavedEntry: () => boolean,
  onPlaced: ((placed: PlacedSubAccount) => void) | null,
): CandidateAdding | null {
  if (account === null || !canHaveSubAccounts(account)) return null
  const operationOf = (name: string, kana: string) => ({ type: 'addSubAccount' as const, accountId: account.id, name, kana, opening: 0 })
  return {
    title: `${account.name}に補助科目を追加`,
    add: (name, kana, target) => {
      const isPlacedField = target !== undefined && isSavedEntry()
      const result = target === undefined ? store.changeAccounts(operationOf(name, kana)) : store.addSubAccountWithPlacement({ ...operationOf(name, kana), target })
      if (!result.ok) return { ok: false, alert: accountAlertOf(result.reason, 'subAccount', name) }
      const subs = store.year.value?.accounts.find((item) => item.id === account.id)?.subAccounts ?? []
      const added = subs.find((sub) => sub.name === name)
      if (added === undefined) throw new Error(`足した補助科目「${name}」が${account.name}に無い`)
      if (target === undefined) return { ok: true, item: accountCandidate(added) }
      const placed = target === 'other' ? subs.find((sub) => sub.name === OTHER_SUB_ACCOUNT_NAME) : added
      if (placed === undefined) throw new Error(`行を入れた補助科目が${account.name}に無い`)
      onPlaced?.({ accountId: account.id, subAccountId: placed.id, subAccountName: placed.name })
      return { ok: true, item: accountCandidate(isPlacedField ? placed : added) }
    },
    check: (field, text) => {
      const office = store.office.value
      const year = store.year.value
      if (office === null || year === null) throw new Error('帳簿を開いていない')
      return newAccountFieldAlert({ office: office.accounts, year: year.accounts }, account.id, field, text)
    },
    placementOf: (name, kana) => {
      const year = store.year.value
      if (year === null) throw new Error('帳簿を開いていない')
      const question = subAccountPlacementQuestion(year, account.id)
      if (question === null) return { ok: true, placement: null }
      const checked = store.checkAccountChange(operationOf(name, kana))
      if (!checked.ok) return { ok: false, alert: accountAlertOf(checked.reason, 'subAccount', name) }
      return { ok: true, placement: { accountName: account.name, question } }
    },
  }
}
