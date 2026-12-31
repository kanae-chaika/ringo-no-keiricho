// 画面を離れても残す、帳票の絞り込みと、勘定科目の追加の欄・資産の入力欄の打ちかけ（要件定義.md 5章の初め・5.7）と、
// 入力・設定の画面で選んだ勘定科目・期間と振替伝票で出していた伝票（要件定義.md 3章「開いた画面のタブ」。タブごとに覚える値）。
// 仕訳を開いたあと「戻る」で戻ったときや、印刷の画面から戻ったとき、タブを移って戻ったときに、離れる前のまま出す。ファイルには保存しない。
// 帳簿を開き直したとき・別の帳簿に切り替えたとき（store.openedCount が変わったとき）は、初めの値に戻す。
import { reactive, ref, shallowRef, watch } from 'vue'
import type { CardPeriod, HistoryDateChoice, JournalOrder, Period, SubAccountTarget } from '@core/ledger'
import type { AssetType, CategoryKey, FormLineKey, Statement } from '@core/model'
import { createImportFlow } from './importFlow'
import type { LedgerStore } from './ledger'

// 合計残高試算表の損益計算書の並べ方（勘定科目ごと・確定申告の欄ごと）
export type TrialBalanceLayout = 'account' | 'formLine'

// 元帳の種類（総勘定元帳・補助元帳）
export type LedgerKind = 'general' | 'subsidiary'

// 補助元帳で選んだ補助科目。勘定科目と組で持つ（補助科目を付けていない分の値は、どの勘定科目でも同じ値のため）
export type LedgerSubAccount = { accountId: string; subAccountId: SubAccountTarget }

// 勘定科目の追加の行の値。区分ごとに持つ
export type NewAccountInput = { name: string; kana: string; opening: string; formLine: FormLineKey | null }

// 資産管理台帳の入力欄の値。日付と数は、打った文字のまま持つ
export type AssetForm = {
  name: string
  // 空は、まだ選んでいない
  accountId: string
  acquiredInput: string
  costInput: string
  // other は「一覧にないもの・中古」。空は、まだ選んでいない
  assetType: AssetType | 'other' | ''
  usefulLifeInput: string
  percentInput: string
  openingInput: string
  // 期首の帳簿価額の欄を、手で修正したか。修正するまでは、取得日・取得価額・耐用年数から計算した値を出す。
  // 開いている入力欄の間だけ持ち、帳簿には保存しない
  isOpeningEdited: boolean
}

// 資産管理台帳の、開いている入力欄。assetId が null なら、新しい資産を足す欄。
// initial は開いたときの値（打ちかけの値があるかを、form と比べて決める）
export type AssetEditor = { assetId: string | null; form: AssetForm; initial: AssetForm }

export function createPageState(store: LedgerStore) {
  // 出納帳。tabKey は選んだ口座のタブ（null は先頭のタブ）
  const cashbook = {
    tabKey: ref<string | null>(null),
    period: ref<Period>({ type: 'all' }),
  }
  // カード。cardId は選んだカードのタブ（null は先頭のタブ）
  const card = {
    cardId: ref<string | null>(null),
    period: ref<CardPeriod>({ type: 'all' }),
  }
  // カードの設定。cardId は選んだカード（null は先頭のカード）、isAdding は新しいカードを足している途中か。
  // 足す欄の打ちかけの値は、画面を離れると捨てる決まり（要件定義.md 5.3）なので、ここでは覚えない
  const cardSetting = {
    cardId: ref<string | null>(null),
    isAdding: ref(false),
  }
  // 振替伝票。voucherId は、画面を離れたときに出していた伝票（新しい伝票なら null）。開いているタブへ移ったときだけ出し直す
  const transfer = {
    period: ref<Period>({ type: 'all' }),
    voucherId: ref<string | null>(null),
  }
  // 摘要。accountId は勘定科目での絞り込み（null は「すべて」）
  const descriptions = {
    accountId: ref<string | null>(null),
  }
  // 勘定科目・補助科目。区分（初めは見本と同じ先頭の区分の現預金）と、補助科目を開いた勘定科目
  const accounts = {
    category: ref<CategoryKey>('cash'),
    accountId: ref<string | null>(null),
  }
  // 仕訳日記帳。accountId は null が「すべて」（名前は変わることがあるので持たない）
  const journal = {
    period: ref<Period>({ type: 'all' }),
    accountId: ref<string | null>(null),
    order: ref<JournalOrder>('date'),
  }
  // 総勘定元帳・補助元帳。accountId は、押して選んだ勘定科目（まだ選んでいなければ null）。
  // subAccount は、補助元帳で選んだ補助科目と、その勘定科目（まだ選んでいなければ null で、1つ目の補助科目を出す）。
  // 元帳の画面は、subAccount を、その勘定科目を出している間だけ持つ。表示中の勘定科目が替わったら
  // （探す欄の入力、勘定科目・補助科目の画面での変更を含む）、null に戻す。元の勘定科目に戻っても、1つ目の補助科目から出すため
  const ledger = {
    kind: ref<LedgerKind>('general'),
    period: ref<Period>({ type: 'all' }),
    query: ref(''),
    accountId: ref<string | null>(null),
    subAccount: ref<LedgerSubAccount | null>(null),
  }
  // 補助残高一覧表。accountId は null が「補助科目があるものすべて」
  const subAccountBalances = {
    period: ref<Period>({ type: 'all' }),
    accountId: ref<string | null>(null),
  }
  // 合計残高試算表。並べ方は損益計算書のもの（貸借対照表を見ている間も残す）
  const trialBalance = {
    statement: ref<Statement>('balanceSheet'),
    period: ref<Period>({ type: 'all' }),
    isInactiveHidden: ref(true),
    layout: ref<TrialBalanceLayout>('account'),
  }
  // 年間推移試算表。期間はいつも1年分なので、表示する帳票だけを持つ
  const yearlyTrend = {
    statement: ref<Statement>('balanceSheet'),
  }
  // 訂正・削除の履歴
  const history = {
    operated: ref<HistoryDateChoice>({ type: 'all' }),
    voucher: ref<HistoryDateChoice>({ type: 'all' }),
    noText: ref(''),
  }
  function resetHistory(): void {
    history.operated.value = { type: 'all' }
    history.voucher.value = { type: 'all' }
    history.noText.value = ''
  }

  // 絞り込みが、番号（no）だけを入れた形のままか
  function isHistoryNoOnly(no: number): boolean {
    return history.operated.value.type === 'all' && history.voucher.value.type === 'all' && history.noText.value === String(no)
  }

  const newAccounts = reactive(new Map<CategoryKey, NewAccountInput>())
  const assetEditor = shallowRef<AssetEditor | null>(null)
  const importFlow = createImportFlow(store)

  watch(
    store.openedCount,
    () => {
      cashbook.tabKey.value = null
      cashbook.period.value = { type: 'all' }
      card.cardId.value = null
      card.period.value = { type: 'all' }
      cardSetting.cardId.value = null
      cardSetting.isAdding.value = false
      transfer.period.value = { type: 'all' }
      transfer.voucherId.value = null
      descriptions.accountId.value = null
      accounts.category.value = 'cash'
      accounts.accountId.value = null
      journal.period.value = { type: 'all' }
      journal.accountId.value = null
      journal.order.value = 'date'
      ledger.kind.value = 'general'
      ledger.period.value = { type: 'all' }
      ledger.query.value = ''
      ledger.accountId.value = null
      ledger.subAccount.value = null
      subAccountBalances.period.value = { type: 'all' }
      subAccountBalances.accountId.value = null
      trialBalance.statement.value = 'balanceSheet'
      trialBalance.period.value = { type: 'all' }
      trialBalance.isInactiveHidden.value = true
      trialBalance.layout.value = 'account'
      yearlyTrend.statement.value = 'balanceSheet'
      resetHistory()
      newAccounts.clear()
      assetEditor.value = null
      importFlow.resetPage()
    },
    { flush: 'sync' },
  )

  return { cashbook, card, cardSetting, transfer, descriptions, accounts, journal, ledger, subAccountBalances, trialBalance, yearlyTrend, history, resetHistory, isHistoryNoOnly, newAccounts, assetEditor, importFlow }
}
