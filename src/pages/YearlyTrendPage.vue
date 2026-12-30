<script setup lang="ts">
// 年間推移試算表（要件定義.md 5.6、docs/design/SuiiBS.dc.html・Suii.dc.html、Issue 旧#52）。貸借対照表と損益計算書の月ごとの金額を、1年分並べる。
// 貸借対照表は、開始残高・各月の終わりの残高・決算整理後の残高。損益計算書は、各月の増減・決算整理の増減・1年の合計。まだ入力のない月は空欄。
// 金額は core（buildYearlyTrend）だけから出し、画面と CSV は同じ結果から作る。この画面は帳簿を変えない。
// 表は横に長いので、勘定科目の列を左に固定し、表のカードの中を横にスクロールする。
// 勘定科目の行をクリックするか、↑↓ で選んで return を押すと、その勘定科目の総勘定元帳を全期間で開く。見出し・合計・計算の行では何もしない（合計残高試算表と同じ useRowSelection）。
// 表示する帳票は session が持ち、画面を離れても残す（帳簿を開き直すと貸借対照表に戻る）。
import { computed, useTemplateRef } from 'vue'
import { csvFileName } from '@core/io'
import { YEARLY_TREND_COLUMN_LABELS, buildYearlyTrend, buildYearlyTrendCsvRows } from '@core/ledger'
import type { YearlyTrendBalanceAmounts, YearlyTrendIncomeAmounts, YearlyTrendRow } from '@core/ledger'
import type { Statement } from '@core/model'
import BookTable from '../components/BookTable.vue'
import ChoiceSwitch from '../components/ChoiceSwitch.vue'
import { STATEMENTS } from '../components/statementChoices'
import type { BookColumn } from '../components/BookTable.vue'
import AllocationOutputNotice from '../components/AllocationOutputNotice.vue'
import AllocationStatementNotice from '../components/AllocationStatementNotice.vue'
import DraftVoucherNotice from '../components/DraftVoucherNotice.vue'
import ExportFailure from '../components/ExportFailure.vue'
import { useCsvExport } from '../components/csvExport'
import { formatAmount } from '../components/format'
import { keyLabel } from '../components/keyboard'
import { useRowSelection } from '../components/rowSelection'
import { useAllocationOutputGuard } from '../components/allocationOutput'
import { isTextSelectionClick } from '../components/rowClick'
import { useAppContext } from '../stores/appContext'

const { store, session } = useAppContext()
const guard = useAllocationOutputGuard('statement')


// 列の幅（見本の .c）。どれも固定の幅にして、行ごとの grid の列をそろえる
const MONTH_WIDTHS = Array<string>(12).fill('100px')
const COLUMN_WIDTHS: Record<Statement, readonly string[]> = {
  balanceSheet: ['150px', '112px', ...MONTH_WIDTHS, '100px'],
  incomeStatement: ['150px', ...MONTH_WIDTHS, '100px', '112px'],
}
const COLUMNS: Record<Statement, BookColumn[]> = {
  balanceSheet: columnsOf('balanceSheet'),
  incomeStatement: columnsOf('incomeStatement'),
}

function columnsOf(statement: Statement): BookColumn[] {
  return YEARLY_TREND_COLUMN_LABELS[statement].map((label, index) => ({ label, width: COLUMN_WIDTHS[statement][index], isNumber: index > 0 }))
}

// 表の下の案内（見本の文から、要件定義.md 5.6 と違う「金額のマスを選ぶと…」を除いたもの）
const MONTH_NOTES: Record<Statement, string> = {
  balanceSheet: '各月の金額は、その月の終わりの残高です。',
  incomeStatement: '各月の金額は、その月の増減です。',
}

type TrendRow = YearlyTrendRow<YearlyTrendBalanceAmounts> | YearlyTrendRow<YearlyTrendIncomeAmounts>

// 画面の1行。amounts は金額の欄の値を列の順に並べたもの（見出しの行は null）。null の値は、まだ入力のない月
type ShownRow = { key: string; source: TrendRow; amounts: (number | null)[] | null; className: string }

const year = computed(() => {
  if (store.statementYear.value === null) throw new Error('帳簿を開いていない')
  return store.statementYear.value
})

const { statement } = session.pageState.yearlyTrend
// 書き出せなかったときの札。書き出している間に帳簿を開き直したときは、前の帳簿の失敗を出さない
const { failure: exportFailure, exportCsv } = useCsvExport({ isPreviousBookFailureHidden: true })

const trend = computed(() => buildYearlyTrend(year.value))

function rowKey(row: TrendRow, index: number): string {
  switch (row.type) {
    case 'heading':
      return `heading-${index}`
    case 'account':
      return `account-${row.accountId}`
    case 'total':
      return `total-${row.key}`
    case 'formula':
      return `formula-${row.key}-${index}`
  }
}

// 貸借対照表の青色申告控除前所得は、勘定科目の行と同じ見た目（純資産の部の中の1行）
function rowClass(row: TrendRow, shown: Statement): string {
  switch (row.type) {
    case 'account':
      return 'open-row'
    case 'heading':
      return 'report-heading'
    case 'total':
    case 'formula':
      return shown === 'balanceSheet' && row.key === 'preTaxIncome' ? '' : 'strong-row report-highlight'
  }
}

const rows = computed<ShownRow[]>(() => {
  const shown = statement.value
  const source: TrendRow[] = shown === 'balanceSheet' ? trend.value.balanceSheet : trend.value.incomeStatement
  return source.map((row, index) => ({ key: rowKey(row, index), source: row, amounts: amountsOf(row), className: rowClass(row, shown) }))
})

// 金額の欄の値（列の順）。貸借対照表は開始残高・各月・決算整理、損益計算書は各月・決算整理・合計
function amountsOf(row: TrendRow): (number | null)[] | null {
  if (row.type === 'heading') return null
  const amounts = row.amounts
  if ('opening' in amounts) return [amounts.opening, ...amounts.months, amounts.closing]
  return [...amounts.months, amounts.closing, amounts.total]
}

const amountText = (amount: number | null): string => (amount === null ? '' : formatAmount(amount))

// 見出しの行の、空の金額の欄
const blankCells = computed(() => COLUMNS[statement.value].length - 1)

// ---- 総勘定元帳へ移る ----

const page = useTemplateRef<HTMLElement>('page')

// 全期間の総勘定元帳を開く（元帳で前に選んだ期間にかかわらず。要件定義.md 5.6）
function openLedger(row: TrendRow): void {
  if (row.type !== 'account') return
  session.showGeneralLedger(row.accountId, { type: 'all' })
}

useRowSelection(page)

// ---- CSV ----

async function saveCsv(): Promise<void> {
  // 確定する前と、確定を解除している間は、書き出しの前に知らせる（要件定義.md 5.5）
  await guard.request(() =>
    exportCsv(() => ({
      name: csvFileName({ type: 'yearlyTrend', officeName: store.office.value?.name ?? '', year: year.value.year, statement: statement.value }),
      rows: buildYearlyTrendCsvRows(trend.value, statement.value),
    })),
  )
}
</script>

<template>
  <div ref="page" class="mw">
    <div class="head">
      <h1 class="title">年間推移試算表</h1>
      <ChoiceSwitch v-model="statement" :choices="STATEMENTS" label="表示する帳票" />
      <div class="head-actions">
        <ExportFailure kind="csv" :failure="exportFailure" />
        <button type="button" class="b" @click="saveCsv">書き出し（CSV）</button>
      </div>
    </div>
    <AllocationStatementNotice />
    <DraftVoucherNotice />
    <BookTable :columns="COLUMNS[statement]" class="trend-table report-table">
      <div
        v-for="row in rows"
        :key="row.key"
        class="r book-row trend-row row-focus-over-cells"
        :class="row.className"
        :tabindex="row.source.type === 'account' ? -1 : undefined"
        @click="isTextSelectionClick($event) || openLedger(row.source)"
      >
        <div>{{ row.source.name }}</div>
        <template v-if="row.amounts === null">
          <div v-for="cell in blankCells" :key="cell" class="n"></div>
        </template>
        <template v-else>
          <div v-for="(amount, index) in row.amounts" :key="index" class="n">{{ amountText(amount) }}</div>
        </template>
      </div>
    </BookTable>
    <div class="notes">
      <span>クリック・<span class="k">{{ keyLabel('return') }}</span> 総勘定元帳へ</span>
      <span>{{ MONTH_NOTES[statement] }}</span>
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
/* 行は列の幅の合計まで広げ、横にスクロールしても行の地と線が切れないようにする（見本の min-width: 1562px の囲み） */
.trend-table :deep(.book-row) {
  min-width: max-content;
}
/* 勘定科目の列を左に固定する（見本の .r.c>div:first-child）。地は行の色を引き継ぎ、後ろの金額が透けないようにする */
.trend-table :deep(.book-row > :first-child) {
  position: sticky;
  left: 0;
  z-index: 1;
  background: inherit;
  border-right: 1px solid var(--gray-row-line);
}
/* 行の見た目（見本の2種類）。固定した勘定科目の欄が引き継ぐよう、どの行にも地の色を付ける */
.trend-row {
  background: var(--gray-surface);
}
.trend-row.strong-row {
  background: var(--purple-palest);
  font-weight: 700;
}
.notes {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  margin-top: 10px;
  font-size: 12px;
  color: var(--gray-heading);
}
</style>
