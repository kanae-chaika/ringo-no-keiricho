<script setup lang="ts">
// 総勘定元帳（要件定義.md 5.6、docs/design/Motocho.dc.html）。左の勘定科目の一覧で選んだ勘定科目の元帳を、期間で絞って出す。
// 表と CSV は、同じ buildGeneralLedger の行から作る（画面と CSV の行・合計がずれないため）。残高の計算は出納帳と同じ（buildAccountLedger）。
// 仕訳日記帳と同じく、行のクリック・番号の欄の return で、その伝票を入力した画面へ移る。
// 「補助元帳」に切り替えると、左の一覧は補助科目のある勘定科目だけになり、右は選んだ補助科目（か、補助科目を付けていない分）だけの元帳になる。
// 補助科目は「補助科目：A銀行 ▾」のボタンで選ぶ。勘定科目を替えたときと、切り替えた直後は、1つ目の補助科目を出す。表の部品は総勘定元帳と同じ。
// 補助科目のある勘定科目が1つも無い帳簿では、補助元帳に文を出し、「印刷・PDF」と「書き出し（CSV）」を押せなくする。
// 「印刷・PDF」は、選んでいる期間と表示中の勘定科目（補助元帳では補助科目も）を最初の値にして、印刷の画面（PrintPage）を開く。勘定科目の一覧が空のときは押せない。
// 期間・探す言葉・選んだ勘定科目・元帳の種類・選んだ補助科目は session が持ち、画面を離れても残す。帳簿を開き直したとき・別の帳簿に切り替えたときは、前の帳簿のものと、札・書き出しの一覧を残さない。
import { usePaneKeydown } from '../components/paneKeys'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { csvFileName } from '@core/io'
import {
  buildGeneralLedger,
  buildGeneralLedgerCsvRows,
  buildSubsidiaryLedger,
  buildSubsidiaryLedgerCsvRows,
  groupGeneralLedgerRows,
  listGeneralLedgerAccounts,
  listSubAccountBalanceAccounts,
  listSubAccountChoices,
  listSubsidiaryLedgerAccounts,
  searchGeneralLedgerAccounts,
} from '@core/ledger'
import type { GeneralLedgerBlock, SubAccountChoice } from '@core/ledger'
import BookTable from '../components/BookTable.vue'
import ChoiceSwitch from '../components/ChoiceSwitch.vue'
import type { BookColumn } from '../components/BookTable.vue'
import { bookTableMinWidth } from '../components/bookColumns'
import ExportFailure from '../components/ExportFailure.vue'
import AllocationOutputNotice from '../components/AllocationOutputNotice.vue'
import AllocationStatementNotice from '../components/AllocationStatementNotice.vue'
import DraftVoucherNotice from '../components/DraftVoucherNotice.vue'
import DropdownMenu from '../components/DropdownMenu.vue'
import PeriodSelect from '../components/PeriodSelect.vue'
import VoucherGroup from '../components/VoucherGroup.vue'
import VoucherNoButton from '../components/VoucherNoButton.vue'
import { useCsvExport } from '../components/csvExport'
import { formatAmount, formatMonthSlashDay } from '../components/format'
import { isComposingKey, keyLabel } from '../components/keyboard'
import { useAllocationOutputGuard } from '../components/allocationOutput'
import { useAppContext } from '../stores/appContext'
import type { LedgerKind } from '../stores/pageState'

// 表の行のまとまりと、Vue の key。期首・合計の行は1行で1つ、記入の行は伝票のまとまり（core の groupGeneralLedgerRows）
type KeyedBlock = { key: string; block: GeneralLedgerBlock }

const { store, session } = useAppContext()
const guard = useAllocationOutputGuard('book')

const KINDS: { value: LedgerKind; label: string }[] = [
  { value: 'general', label: '総勘定元帳' },
  { value: 'subsidiary', label: '補助元帳' },
]

// 日付の列の幅。決算整理の印のある仕訳が表に無いときは狭くする（要件定義.md 5.6）。仕訳日記帳と同じ幅
const DATE_WIDTHS = {
  none: '60px',
  closing: '112px',
} as const

const year = computed(() => {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
})

// 期間・探す欄の言葉・押して選んだ勘定科目は、画面を離れても残す。選んだ勘定科目が一覧に無ければ、一覧の最初の勘定科目を出す
// 元帳の種類と、補助元帳で選んだ補助科目も同じ（選んだ補助科目が選択肢に無ければ、1つ目の補助科目を出す）
const { kind, period, query, accountId: chosenAccountId, subAccount: chosenSubAccount } = session.pageState.ledger
const isSubsidiary = computed(() => kind.value === 'subsidiary')
const isExportListOpen = ref(false)
// 書き出しと、書き出せなかったときの札
// 書き出している間に帳簿を開き直したとき・切り替えたときは、前の帳簿の書き出しの失敗を出さない
const { failure: exportFailure, exportCsv: runCsvExport } = useCsvExport({ isPreviousBookFailureHidden: true })

const accountPane = useTemplateRef<HTMLElement>('accountPane')
const queryInput = useTemplateRef<HTMLInputElement>('queryInput')
const accountList = useTemplateRef<HTMLElement>('accountList')

// 総勘定元帳の初めの一覧（仕訳か開始残高のある勘定科目）。「すべての勘定科目」の CSV もこの勘定科目を書き出す
const normalAccounts = computed(() => listGeneralLedgerAccounts(year.value, period.value))

// 左の一覧。総勘定元帳は、探す欄に言葉があれば、ほかの勘定科目も探して出す。補助元帳は、補助科目のある勘定科目だけ（探したときも）
const accounts = computed(() => {
  if (isSubsidiary.value) return listSubsidiaryLedgerAccounts(year.value, period.value, query.value)
  return query.value.trim() === '' ? normalAccounts.value : searchGeneralLedgerAccounts(year.value, period.value, query.value)
})

// 補助元帳で、補助科目のある勘定科目が1つも無い帳簿か（文を出し、印刷と書き出しを押せなくする）
const isSubsidiaryUnavailable = computed(() => isSubsidiary.value && listSubAccountBalanceAccounts(year.value).length === 0)

// 右に出す勘定科目。一覧が空なら null（右の元帳を出さない）
const shownAccount = computed(() => accounts.value.find((item) => item.accountId === chosenAccountId.value) ?? accounts.value[0] ?? null)

// 補助元帳で選べる補助科目（総勘定元帳のときと、一覧が空のときは空）
const subAccountChoices = computed<SubAccountChoice[]>(() =>
  isSubsidiary.value && shownAccount.value !== null ? listSubAccountChoices(year.value, period.value, shownAccount.value.accountId) : [],
)

// 選んだ補助科目は、その勘定科目を出している間だけ持つ。表示中の勘定科目が替わったら
// （探す欄の入力、勘定科目・補助科目の画面での変更を含む）、その時点で選択を外す。元の勘定科目に戻っても、1つ目の補助科目から出すため。
// 画面を出した時点でも確かめる（この画面を出していない間に、一覧が変わっていることがある）。
// 途中の勘定科目を取りこぼさないよう、描き直しを待たずに、替わったその場で外す
watch(
  () => shownAccount.value?.accountId,
  (accountId) => {
    if (chosenSubAccount.value !== null && chosenSubAccount.value.accountId !== accountId) chosenSubAccount.value = null
  },
  { immediate: true, flush: 'sync' },
)

// 補助元帳で出す補助科目。総勘定元帳のときと、一覧が空のときは null。
// 選んだ補助科目が選択肢に無ければ（期間を替えて「（補助科目なし）」が無くなったときなど）、1つ目の補助科目を出す
const shownSubAccount = computed(() => {
  const chosen = chosenSubAccount.value
  const choices = subAccountChoices.value
  const found = chosen === null ? undefined : choices.find((item) => item.subAccountId === chosen.subAccountId)
  return found ?? choices[0] ?? null
})

const ledger = computed(() => {
  if (shownAccount.value === null) return null
  const { accountId } = shownAccount.value
  if (!isSubsidiary.value) return buildGeneralLedger(year.value, period.value, accountId)
  return buildSubsidiaryLedger(year.value, period.value, accountId, requireShownSubAccount().subAccountId)
})

// 補助元帳の左の一覧の勘定科目には、補助科目が1つ以上ある
function requireShownSubAccount(): SubAccountChoice {
  if (shownSubAccount.value === null) throw new Error('補助元帳に出す補助科目が無い')
  return shownSubAccount.value
}

const blocks = computed<KeyedBlock[]>(() => {
  if (ledger.value === null) return []
  return groupGeneralLedgerRows(ledger.value.rows).map((block) => {
    switch (block.type) {
      case 'opening':
        return { key: 'opening', block }
      case 'summary':
        return { key: `summary-${block.text}`, block }
      case 'voucher':
        return { key: block.voucherId, block }
    }
  })
})

const columns = computed<BookColumn[]>(() => {
  const hasClosing = ledger.value !== null && ledger.value.rows.some((row) => row.type === 'entry' && row.isClosing)
  // 日付の列のほかは、見本（.c）のとおり
  return [
    { label: '番号', width: '44px', isNumber: true },
    { label: '日付', width: hasClosing ? DATE_WIDTHS.closing : DATE_WIDTHS.none, isNumber: false },
    { label: '相手科目', width: 'minmax(96px,125px)', isNumber: false },
    { label: '補助科目', width: 'minmax(76px,94px)', isNumber: false },
    { label: '摘要', width: 'minmax(120px,178px)', isNumber: false },
    { label: '借方', width: '96px', isNumber: true },
    { label: '貸方', width: '96px', isNumber: true },
    { label: '残高', width: '104px', isNumber: true },
  ]
})

// 表の行の最小幅（列の最小幅の合計）。ウインドウが狭いときは、行を縮めず、表の中だけを横にスクロールさせる（仕訳日記帳と同じ）
const tableStyle = computed(() => ({
  '--ledger-min-width': `${bookTableMinWidth(columns.value)}px`,
}))

function amountText(amount: number | null): string {
  return amount === null ? '' : formatAmount(amount)
}

// 勘定科目を替えたら、補助元帳は1つ目の補助科目から出す
function chooseAccount(accountId: string): void {
  chosenAccountId.value = accountId
  chosenSubAccount.value = null
}

// 元帳の種類を切り替える。選んだ勘定科目は、切り替える前に見ていた勘定科目から決め直す（前に押して選んだ勘定科目を持ち越さない）。
// 補助元帳は、1つ目の補助科目から出す。見ている勘定科目に補助科目があれば、その勘定科目のまま。
// 無ければ、一覧の1つ目の勘定科目を出す（探す欄の言葉は消す。残すと、補助元帳の一覧が空になることがあるため）。
// 補助科目のある勘定科目が1つも無い帳簿では、移る先が無いので、選んだ勘定科目と探す欄の言葉を変えない（総勘定元帳に戻したときに、前の勘定科目を出すため）。
// 総勘定元帳に戻すときは、補助元帳で見ていた勘定科目のままにする。その勘定科目が総勘定元帳の初めの一覧に無いとき
// （取引も開始残高も無い勘定科目）は、探す欄に名前を入れて出す（session.showGeneralLedger と同じ）
function showKind(next: LedgerKind): void {
  if (kind.value === next) return
  const shown = shownAccount.value
  if (next === 'general' && shown !== null) {
    chosenAccountId.value = shown.accountId
    if (query.value.trim() === '' && !normalAccounts.value.some((item) => item.accountId === shown.accountId)) query.value = shown.accountName
  }
  if (next === 'subsidiary' && shown !== null) {
    const subsidiaryAccounts = listSubAccountBalanceAccounts(year.value)
    if (subsidiaryAccounts.some((item) => item.accountId === shown.accountId)) {
      chosenAccountId.value = shown.accountId
    } else if (subsidiaryAccounts.length > 0) {
      chosenAccountId.value = null
      query.value = ''
    }
  }
  chosenSubAccount.value = null
  kind.value = next
}

// 一覧を閉じてから、選んだ補助科目の元帳を出す。選んだ補助科目は、表示中の勘定科目と組で持つ
function chooseSubAccount(choice: SubAccountChoice, close: () => void): void {
  close()
  if (shownAccount.value === null) throw new Error('補助科目を選ぶ勘定科目が無い')
  chosenSubAccount.value = { accountId: shownAccount.value.accountId, subAccountId: choice.subAccountId }
}

// ↑ ↓ で、一覧の前・次の勘定科目に切り替え、そのボタンへ focus を移す。探す欄にいるときは、続けて打てるよう、欄に残す
async function moveAccount(step: number): Promise<void> {
  if (shownAccount.value === null) return
  const index = accounts.value.findIndex((item) => item.accountId === shownAccount.value?.accountId)
  const next = accounts.value[index + step]
  if (next === undefined) return
  chooseAccount(next.accountId)
  await nextTick()
  const button = accountList.value?.querySelector<HTMLButtonElement>('[aria-current="true"]')
  if (document.activeElement === queryInput.value) button?.scrollIntoView({ block: 'nearest' })
  else button?.focus()
}

// ↑ ↓ は、勘定科目の側（一覧と探す欄）にいるときと、どこにもフォーカスが無いときに効く（Mac では、ボタンを押してもフォーカスが移らないため）
const onKeydown = usePaneKeydown(handlePaneKey)
function handlePaneKey(event: KeyboardEvent): void {
  if (event.defaultPrevented || isComposingKey(event)) return
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
  const focused = document.activeElement
  if (focused !== null && focused !== document.body && accountPane.value?.contains(focused) !== true) return
  event.preventDefault()
  void moveAccount(event.key === 'ArrowDown' ? 1 : -1)
}

// 確定する前と、確定を解除している間は、書き出しの前に知らせる（要件定義.md 5.5）
const exportCsv: typeof runCsvExport = (build) => guard.request(() => runCsvExport(build))

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))

// 書き出しの一覧を閉じてから、渡した勘定科目の元帳を、画面と同じ行で書き出す。取りやめたときは何も出さない
async function saveLedgerCsv(accountIds: string[], accountName: string | null, close: () => void): Promise<void> {
  close()
  await exportCsv(() => ({
    name: csvFileName({ type: 'ledger', officeName: store.office.value?.name ?? '', year: year.value.year, period: period.value, accountName }),
    rows: buildGeneralLedgerCsvRows(year.value, period.value, accountIds),
  }))
}

// 「表示中の勘定科目」。一覧が空のときは押せない
async function exportShownCsv(close: () => void): Promise<void> {
  if (ledger.value === null) return
  await saveLedgerCsv([ledger.value.accountId], ledger.value.accountName, close)
}

// 「すべての勘定科目」。初めの一覧の勘定科目を、一覧の順に書き出す（探す欄の言葉には左右されない）
async function exportAllCsv(close: () => void): Promise<void> {
  await saveLedgerCsv(
    normalAccounts.value.map((item) => item.accountId),
    null,
    close,
  )
}

// 「表示中の補助科目」（補助元帳）。出している補助科目の元帳を、画面と同じ行で書き出す
async function exportShownSubAccountCsv(): Promise<void> {
  if (ledger.value === null) return
  const { accountId, accountName } = ledger.value
  const subAccount = requireShownSubAccount()
  await exportCsv(() => ({
    name: csvFileName({
      type: 'subsidiaryLedger',
      officeName: store.office.value?.name ?? '',
      year: year.value.year,
      period: period.value,
      accountName,
      subAccountName: subAccount.name,
    }),
    rows: buildSubsidiaryLedgerCsvRows(year.value, period.value, accountId, subAccount.subAccountId),
  }))
}

function openPrint(): void {
  if (shownAccount.value === null) return
  const { accountId, accountName } = shownAccount.value
  const account = { accountId, accountName }
  session.openPrint(
    isSubsidiary.value
      ? { type: 'subsidiaryLedger', period: period.value, account, subAccount: requireShownSubAccount() }
      : { type: 'ledger', period: period.value, account },
  )
}

// 元帳の種類や帳簿が替わったときは、書き出しの一覧を閉じる
watch(
  [kind, store.openedCount],
  () => {
    isExportListOpen.value = false
  },
  { flush: 'sync' },
)
</script>

<template>
  <div class="mw">
    <div class="head">
      <h1 class="title">総勘定元帳・補助元帳</h1>
      <AllocationStatementNotice />
      <PeriodSelect v-model="period" has-closing-option has-range-option />
      <ChoiceSwitch :model-value="kind" :choices="KINDS" label="元帳の種類" @update:model-value="showKind" />
      <div class="head-actions">
        <ExportFailure kind="csv" :failure="exportFailure" />
        <button type="button" class="b" :disabled="shownAccount === null" @click="openPrint">印刷・PDF</button>
        <button v-if="isSubsidiary" type="button" class="b" :disabled="ledger === null" @click="exportShownSubAccountCsv">書き出し（CSV）</button>
        <!-- 書き出しの対象の一覧（共通の部品 DropdownMenu）。ボタンが右端にあるので、右端にそろえて開く -->
        <DropdownMenu
          v-else
          v-slot="{ close }"
          v-model:is-open="isExportListOpen"
          toggle-text="書き出し（CSV）"
          align="right"
          aria-haspopup="menu"
        >
          <button type="button" role="menuitem" class="option" :disabled="shownAccount === null" @click="exportShownCsv(close)">表示中の勘定科目</button>
          <button type="button" role="menuitem" class="option" @click="exportAllCsv(close)">すべての勘定科目</button>
        </DropdownMenu>
      </div>
    </div>
    <DraftVoucherNotice />
    <div class="panes">
      <aside ref="accountPane" class="card accounts" aria-label="勘定科目">
        <label for="general-ledger-account-query" class="hidden-label">勘定科目を探す</label>
        <input id="general-ledger-account-query" ref="queryInput" v-model="query" class="fi query" placeholder="名称・KANA" />
        <div ref="accountList">
          <button
            v-for="item in accounts"
            :key="item.accountId"
            type="button"
            class="b account"
            :aria-current="item.accountId === shownAccount?.accountId ? 'true' : undefined"
            @click="chooseAccount(item.accountId)"
          >
            {{ item.accountName }} <span class="n" :class="{ m: item.accountId !== shownAccount?.accountId }">{{ item.count }}</span>
          </button>
        </div>
        <p class="m accounts-note">右の数字は仕訳の件数です。<span class="k">{{ keyLabel('↑') }}</span> <span class="k">{{ keyLabel('↓') }}</span> で勘定科目を切り替えます。</p>
      </aside>
      <section v-if="ledger !== null" class="card ledger">
        <div class="ledger-head">
          <b class="ledger-name">{{ ledger.accountName }}</b>
          <!-- 補助元帳のときだけ、補助科目を選ぶボタンにする（一覧に「すべて」は入れない） -->
          <div v-if="shownSubAccount !== null" role="group" aria-label="補助科目">
            <DropdownMenu v-slot="{ close }" :toggle-text="`補助科目：${shownSubAccount.name}`">
              <button
                v-for="(choice, index) in subAccountChoices"
                :key="index"
                type="button"
                role="menuitemradio"
                class="option"
                :aria-checked="choice.subAccountId === shownSubAccount.subAccountId"
                @click="chooseSubAccount(choice, close)"
              >
                {{ choice.name }}
              </button>
            </DropdownMenu>
          </div>
          <span v-else class="m">補助科目：すべて</span>
          <span class="spacer"></span>
          <span class="m">期末残高</span>
          <b class="n ending">{{ formatAmount(ledger.ending) }}</b>
        </div>
        <BookTable :columns="columns" :style="tableStyle" class="ledger-table report-table in-card" has-table-roles :aria-label="`${ledger.accountName}の元帳`">
          <template v-for="{ key, block } in blocks" :key="key">
            <div v-if="block.type === 'opening'" role="row" class="r book-row line">
              <div role="cell"></div>
              <div role="cell" class="m">期首</div>
              <div role="cell"></div>
              <div role="cell"></div>
              <div role="cell" class="m">{{ block.text }}</div>
              <div role="cell"></div>
              <div role="cell"></div>
              <div role="cell" class="n">{{ formatAmount(block.balance) }}</div>
            </div>
            <div v-else-if="block.type === 'summary'" role="row" class="r book-row line totals report-highlight">
              <div role="cell"></div>
              <div role="cell"></div>
              <div role="cell"></div>
              <div role="cell"></div>
              <div role="cell" class="summary-text">{{ block.text }}</div>
              <div role="cell" class="n">{{ formatAmount(block.debitTotal) }}</div>
              <div role="cell" class="n">{{ formatAmount(block.creditTotal) }}</div>
              <div role="cell"></div>
            </div>
            <VoucherGroup v-else v-slot="{ open }" role="rowgroup" :voucher-id="block.voucherId" :kind="block.kind">
              <div
                v-for="(row, index) in block.rows"
                :key="index"
                role="row"
                class="r book-row"
                :class="{ 'inner-line': index < block.rows.length - 1 }"
              >
                <div role="cell" class="n m">
                  <VoucherNoButton v-if="index === 0" :no="block.no" @open="open" />
                </div>
                <div role="cell">
                  <template v-if="index === 0">
                    <span class="dt">{{ formatMonthSlashDay(block.date) }}</span>
                    <template v-if="block.isClosing">{{ ' ' }}<span class="tag">決算整理</span></template>
                  </template>
                </div>
                <div role="cell">{{ row.counterpartName }}</div>
                <div role="cell">{{ row.subAccountName }}</div>
                <div role="cell">{{ row.text }}</div>
                <div role="cell" class="n">{{ amountText(row.debit) }}</div>
                <div role="cell" class="n">{{ amountText(row.credit) }}</div>
                <div role="cell" class="n">{{ formatAmount(row.balance) }}</div>
              </div>
            </VoucherGroup>
          </template>
        </BookTable>
      </section>
      <p v-else-if="isSubsidiaryUnavailable" class="message">補助科目のある勘定科目はありません</p>
    </div>
    <AllocationOutputNotice :guard="guard" />
  </div>
</template>

<style scoped>
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}
.title {
  margin: 0 8px 0 0;
  font-size: 20px;
  font-weight: 700;
}
.head-actions {
  margin-left: auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}
/* 左の勘定科目の一覧と右の元帳（見本の並び） */
.panes {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: flex-start;
}
.accounts {
  flex: 1 1 180px;
  max-width: 220px;
  padding: 8px;
}
.hidden-label {
  position: absolute;
  left: -9999px;
}
.query {
  width: 100%;
  margin-bottom: 6px;
}
.account {
  display: flex;
  justify-content: space-between;
  align-items: center;
  width: 100%;
  border-color: transparent;
  text-align: left;
}
.account[aria-current='true'] {
  background: var(--purple-pale);
  color: var(--purple-text);
  font-weight: 700;
}
.accounts-note {
  margin: 6px 6px 2px;
  font-size: 11px;
}
.ledger {
  flex: 999 1 480px;
  min-width: 0;
}
.ledger-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 12px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--gray-row-line);
}
.ledger-name {
  font-size: 15px;
}
.spacer {
  flex: 1;
}
.ending {
  font-size: 16px;
}
/* 補助科目のある勘定科目が無い帳簿の、補助元帳の文（訂正・削除の履歴の .message と同じ） */
.message {
  margin: 0;
}
.book-row > :first-child {
  padding-left: 5px;
}
/* 表の行は、列の最小幅の合計より縮めない（狭いときは表の中だけが横にスクロールし、背景・罫線・フォーカスの枠が右端まで続く） */
.book :deep(.h),
.line,
.voucher {
  min-width: var(--ledger-min-width);
}
/* 番号の欄にフォーカスがあるときも、枠は伝票のまとまり全体に出す（base.css の [tabindex]:focus と同じ枠） */
.voucher [role='button']:focus {
  outline: none;
}
.voucher:has([role='button']:focus) {
  outline: 2px solid var(--purple-text);
  outline-offset: -2px;
}
/* 行が2つ以上ある伝票は、行の間に線を引かず、伝票と伝票の間にだけ引く */
.inner-line {
  border-bottom: 0;
}
.dt {
  display: inline-block;
  min-width: 36px;
}
.tag {
  background: var(--gray-hover);
  color: var(--gray-heading);
  border-radius: 4px;
  padding: 1px 6px;
  font-size: 11px;
}
/* 月・決算整理・全体の合計の行（見本の合計の行） */
.totals {
  background: var(--purple-pale);
  font-weight: 700;
}
.summary-text {
  text-align: center;
}
</style>
