// 出納帳のタブ（要件定義.md 5.1「口座ごとのタブ」）の候補・使っているか・出すタブ・足せるタブ。
// 出すのは、その年度で使っている口座と、帳簿を開いている間に「＋」で足した口座（使っている口座が無い帳簿の、初めのタブを含む）。足したタブは画面の側（store）が持ち、ここへ渡す。
// 補助科目を付けていない分（「（補助科目なし）」）のタブは出さない。その行は、出納帳の画面の知らせから補助科目に入れる（subAccountPlacement.ts）。
import { createInitialAccounts } from '../model'
import type { YearFile } from '../model'
import { WITHOUT_SUB_ACCOUNT, hasLedgerTargetEntry } from './accountLedger'
import type { CashbookTab } from './cashbook'
import { NO_SUB_ACCOUNT_NAME, indexAccounts } from './names'
import { openingWithoutSubAccount } from './openingBalance'

// 足したタブの覚え方。名前は年度のファイルから出すので、科目と補助科目の ID だけを持つ。
export type CashbookTabTarget = Pick<CashbookTab, 'accountId' | 'subAccountId'>

function isSameTab(a: CashbookTabTarget, b: CashbookTabTarget): boolean {
  return a.accountId === b.accountId && a.subAccountId === b.subAccountId
}

// タブを見分ける文字（画面の選択中のタブと、一覧の key に使う）。3つの種類のタブが、どれも別の文字になる。
export function cashbookTabKey(tab: CashbookTabTarget): string {
  if (tab.subAccountId === null) return tab.accountId
  return `${tab.accountId}/${tab.subAccountId === WITHOUT_SUB_ACCOUNT ? '' : tab.subAccountId}`
}

// タブの候補（「＋」で足せるもの）。補助科目を付けていない分のタブは、出す条件が決まっているので入れない。
// 区分が cash で表示が真の科目を、年度の科目の順に出す。
// 表示が真の補助科目がある科目は補助科目ごとに1つ（補助科目の順）、なければ科目で1つ。
export function listCashbookTabCandidates(year: YearFile): CashbookTab[] {
  return year.accounts
    .filter((account) => account.category === 'cash' && account.visible)
    .flatMap((account): CashbookTab[] => {
      const visibleSubAccounts = account.subAccounts.filter((sub) => sub.visible)
      if (visibleSubAccounts.length === 0) {
        return [{ accountId: account.id, subAccountId: null, accountName: account.name, subAccountName: null }]
      }
      return visibleSubAccounts.map((sub) => ({ accountId: account.id, subAccountId: sub.id, accountName: account.name, subAccountName: sub.name }))
    })
}

// タブの開始残高。
function openingOf(year: YearFile, tab: CashbookTab): number {
  const index = indexAccounts(year)
  if (tab.subAccountId === null) return index.account(tab.accountId).opening
  if (tab.subAccountId === WITHOUT_SUB_ACCOUNT) return openingWithoutSubAccount(index.account(tab.accountId))
  return index.subAccount(tab.accountId, tab.subAccountId).opening
}

// その年度でタブの口座を使っているか。開始残高が0でないか、伝票にタブに当たる行があれば使っている。
// 補助科目ごとのタブは、その補助科目の開始残高を見る（科目の開始残高は補助科目の分を含むため）。
// 伝票は入力途中のものも数える。入力途中の行だけがある口座のタブが消えると、その行を直せなくなるため。
export function isCashbookTabUsed(year: YearFile, tab: CashbookTab): boolean {
  if (openingOf(year, tab) !== 0) return true
  return year.vouchers.some((voucher) => hasLedgerTargetEntry(voucher, tab))
}

// 補助科目ごとのタブがある科目の、最後の補助科目の後ろに、補助科目を付けていない分を入れる。
// タブとしては出さない。使っている口座があるかを見るときに、補助科目を付けていない分の開始残高と行も数えるために使う。
function insertWithoutSubAccountTargets(candidates: readonly CashbookTab[]): CashbookTab[] {
  return candidates.flatMap((tab, index): CashbookTab[] => {
    const isLastOfAccount = candidates[index + 1]?.accountId !== tab.accountId
    if (tab.subAccountId === null || !isLastOfAccount) return [tab]
    return [tab, { ...tab, subAccountId: WITHOUT_SUB_ACCOUNT, subAccountName: NO_SUB_ACCOUNT_NAME }]
  })
}

// 出すタブ。候補のうち、使っているものと足したものを、候補の順に出す。
// 使っているものも、出せる足したタブも無ければ、候補の先頭を出す（タブが1つも無い画面にしないため）。
export function listCashbookTabs(year: YearFile, addedTabs: readonly CashbookTabTarget[]): CashbookTab[] {
  const candidates = listCashbookTabCandidates(year)
  const isAdded = (tab: CashbookTab): boolean => addedTabs.some((added) => isSameTab(added, tab))
  const shown = candidates.filter((tab) => isCashbookTabUsed(year, tab) || isAdded(tab))
  return shown.length === 0 ? candidates.slice(0, 1) : shown
}

// 使っている口座が1つも無い帳簿で、初めから出すタブの勘定科目（最初から入っている「現金」と「普通預金」）の ID。名前を変えていても ID で見分ける
const ORDINARY_DEPOSIT_NAME = '普通預金'
const INITIAL_TAB_ACCOUNT_NAMES: readonly string[] = ['現金', ORDINARY_DEPOSIT_NAME]
const INITIAL_TAB_ACCOUNTS = createInitialAccounts().filter((account) => INITIAL_TAB_ACCOUNT_NAMES.includes(account.name))
const INITIAL_TAB_ACCOUNT_IDS: readonly string[] = INITIAL_TAB_ACCOUNTS.map((account) => account.id)
const ORDINARY_DEPOSIT_ID = INITIAL_TAB_ACCOUNTS.find((account) => account.name === ORDINARY_DEPOSIT_NAME)?.id

// カードを足すときの、引き落とし口座の初めの値。「普通預金」（補助科目があれば、いちばん上の補助科目）。
// 「普通預金」が候補に無ければ（表示しない設定にしたときなど）、候補の先頭。候補が1つも無ければ null
export function initialPayFromTab(year: YearFile): CashbookTab | null {
  const candidates = listCashbookTabCandidates(year)
  return candidates.find((tab) => tab.accountId === ORDINARY_DEPOSIT_ID) ?? candidates[0] ?? null
}

// 帳簿を開いたときに、足したタブとして初めから入れておくタブ。使っている口座が1つも無いときだけ、「現金」と「普通預金」のタブを1つずつ返す
// （補助科目のある勘定科目は、先頭の補助科目のタブ）。足したタブと同じ扱いなので、何も入れていない間は消せる。
export function listInitialCashbookTabs(year: YearFile): CashbookTabTarget[] {
  const candidates = listCashbookTabCandidates(year)
  if (insertWithoutSubAccountTargets(candidates).some((tab) => isCashbookTabUsed(year, tab))) return []
  return INITIAL_TAB_ACCOUNT_IDS.flatMap((accountId): CashbookTabTarget[] => {
    const first = candidates.find((tab) => tab.accountId === accountId)
    return first === undefined ? [] : [{ accountId: first.accountId, subAccountId: first.subAccountId }]
  })
}

// 足せるタブ。候補のうち、出ていないものを候補の順に出す。
export function listAddableCashbookTabs(year: YearFile, addedTabs: readonly CashbookTabTarget[]): CashbookTab[] {
  const shown = listCashbookTabs(year, addedTabs)
  return listCashbookTabCandidates(year).filter((tab) => !shown.some((item) => isSameTab(item, tab)))
}
