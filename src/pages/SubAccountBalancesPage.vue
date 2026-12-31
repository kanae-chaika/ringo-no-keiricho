<script setup lang="ts">
// 補助残高一覧表（要件定義.md 5.6、docs/design/HojoZandaka.dc.html、Issue 旧#51）。補助科目のある勘定科目の、補助科目ごとの開始残高・借方・貸方・残高を、期間で絞って出す。
// 金額は core（buildSubAccountBalances）だけから出し、画面と紙と CSV は同じ行から作る。この画面は帳簿を変えない。
// 補助科目の行（「（補助科目なし）」を含む）をクリックするか、↑↓ で選んで return を押すと、選んでいる期間のまま、その補助元帳へ移る。勘定科目の行では何もしない。
// 行のキーの動きは、合計残高試算表と共通（useRowSelection）。
// 補助科目のある勘定科目が1つも無い帳簿では、表の代わりに文を出し、「印刷・PDF」「書き出し（CSV）」を押せなくする。
// 期間と勘定科目の選択は session が持ち、画面を離れても残す（帳簿を開き直すと初めの値に戻る）。
import { computed, useTemplateRef } from 'vue'
import { csvFileName } from '@core/io'
import { ALL_SUB_ACCOUNT_ACCOUNTS_NAME, WITHOUT_SUB_ACCOUNT, buildSubAccountBalances, listSubAccountBalanceAccounts } from '@core/ledger'
import type { JournalAccountChoice, SubAccountBalanceRow } from '@core/ledger'
import AccountFilterSelect from '../components/AccountFilterSelect.vue'
import AllocationOutputNotice from '../components/AllocationOutputNotice.vue'
import BookTable from '../components/BookTable.vue'
import type { BookColumn } from '../components/BookTable.vue'
import AllocationStatementNotice from '../components/AllocationStatementNotice.vue'
import DraftVoucherNotice from '../components/DraftVoucherNotice.vue'
import ExportFailure from '../components/ExportFailure.vue'
import PeriodSelect from '../components/PeriodSelect.vue'
import { useAllocationOutputGuard } from '../components/allocationOutput'
import { useCsvExport } from '../components/csvExport'
import { formatAmount } from '../components/format'
import { useRowSelection } from '../components/rowSelection'
import { isTextSelectionClick } from '../components/rowClick'
import { useAppContext } from '../stores/appContext'

const { store, session } = useAppContext()

// 表の列（見本の .c）
const COLUMNS: BookColumn[] = [
  { label: '勘定科目 / 補助科目', width: 'minmax(140px,207px)', isNumber: false },
  { label: '開始残高', width: '120px', isNumber: true },
  { label: '借方', width: '120px', isNumber: true },
  { label: '貸方', width: '120px', isNumber: true },
  { label: '残高', width: '120px', isNumber: true },
]

const year = computed(() => {
  if (store.statementYear.value === null) throw new Error('帳簿を開いていない')
  return store.statementYear.value
})

const { period, accountId: chosenAccountId } = session.pageState.subAccountBalances

// 勘定科目の選択肢（補助科目のある勘定科目）。1つも無い帳簿では、表を出さない
const accountChoices = computed(() => listSubAccountBalanceAccounts(year.value))

// 絞り込む勘定科目（null は「補助科目があるものすべて」）。選んだ勘定科目が選択肢に無くなっていれば、絞り込まない
const account = computed<JournalAccountChoice | null>({
  get: () => accountChoices.value.find((item) => item.accountId === chosenAccountId.value) ?? null,
  set: (choice) => {
    chosenAccountId.value = choice === null ? null : choice.accountId
  },
})

const rows = computed(() => buildSubAccountBalances(year.value, { period: period.value, accountId: account.value === null ? null : account.value.accountId }))

function rowKey(row: SubAccountBalanceRow): string {
  if (row.type === 'account') return `account-${row.accountId}`
  return `sub-${row.accountId}-${row.subAccountId === WITHOUT_SUB_ACCOUNT ? '' : row.subAccountId}`
}

// ---- 補助元帳へ移る ----

const page = useTemplateRef<HTMLElement>('page')

function openLedger(row: SubAccountBalanceRow): void {
  if (row.type !== 'subAccount') return
  session.showSubsidiaryLedger({ accountId: row.accountId, subAccountId: row.subAccountId }, period.value)
}

useRowSelection(page)

// ---- CSV・印刷 ----

const guard = useAllocationOutputGuard('statement')
const { failure: exportFailure, exportCsv } = useCsvExport({ isPreviousBookFailureHidden: true })

async function saveCsv(): Promise<void> {
  await guard.request(() =>
    exportCsv(() => {
      const office = store.office.value
      if (office === null) throw new Error('帳簿を開いていない')
      return {
        name: csvFileName({ type: 'subAccountBalances', officeName: office.name, year: year.value.year, period: period.value }),
        rows: [
          COLUMNS.map((column) => column.label),
          ...rows.value.map(({ name, balance }) => [
            name,
            String(balance.opening),
            String(balance.debitTotal),
            String(balance.creditTotal),
            String(balance.ending),
          ]),
        ],
      }
    }),
  )
}

function openPrint(): void {
  session.openPrint({ type: 'subAccountBalances', period: period.value, account: account.value })
}
</script>

<template>
  <div ref="page" class="mw">
    <div class="head">
      <h1 class="title">補助残高一覧表</h1>
      <PeriodSelect v-model="period" has-closing-option has-range-option />
      <AccountFilterSelect v-model="account" :choices="accountChoices" :all-label="ALL_SUB_ACCOUNT_ACCOUNTS_NAME" />
      <div class="head-actions">
        <ExportFailure kind="csv" :failure="exportFailure" />
        <button type="button" class="b" :disabled="accountChoices.length === 0" @click="openPrint">印刷・PDF</button>
        <button type="button" class="b" :disabled="accountChoices.length === 0" @click="saveCsv">書き出し（CSV）</button>
      </div>
    </div>
    <AllocationStatementNotice />
    <DraftVoucherNotice />
    <p v-if="accountChoices.length === 0" class="message">補助科目のある勘定科目はありません</p>
    <BookTable v-else :columns="COLUMNS" class="balances">
      <div
        v-for="row in rows"
        :key="rowKey(row)"
        class="r book-row"
        :class="row.type === 'account' ? 'account-row' : 'sub-row open-row'"
        :tabindex="row.type === 'subAccount' ? -1 : undefined"
        @click="isTextSelectionClick($event) || openLedger(row)"
      >
        <div>{{ row.name }}</div>
        <div class="n">{{ formatAmount(row.balance.opening) }}</div>
        <div class="n">{{ formatAmount(row.balance.debitTotal) }}</div>
        <div class="n">{{ formatAmount(row.balance.creditTotal) }}</div>
        <div class="n">{{ formatAmount(row.balance.ending) }}</div>
      </div>
    </BookTable>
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
/* 補助科目のある勘定科目が無い帳簿の文（訂正・削除の履歴の .message と同じ） */
.message {
  margin: 0;
}
/* 表の行は、見本の最小の幅（640px）より縮めない（狭いときは表の中だけが横にスクロールする） */
.balances :deep(.h),
.balances .book-row {
  min-width: 640px;
}
/* 勘定科目の行（見本の太字の行） */
.account-row {
  background: var(--purple-palest);
  font-weight: 700;
}
/* 補助科目の行（見本の字下げ）。押すと補助元帳へ移る */
.sub-row > :first-child {
  padding-left: 28px;
}
</style>
