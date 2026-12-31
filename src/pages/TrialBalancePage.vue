<script setup lang="ts">
// 合計残高試算表（要件定義.md 5.6、docs/design/Shisan.dc.html・ShisanPL.dc.html、Issue 旧#50）。貸借対照表と損益計算書を、期間で絞って出す。
// 損益計算書は、並べ方を「勘定科目ごと」と「確定申告の欄ごと」で切り替える。欄ごとの表は、青色申告の年度は青色申告決算書、白色申告の年度は収支内訳書の欄（Issue 旧#64）。
// 金額は core（buildTrialBalance・buildFormLineStatement）だけから出し、画面・CSV・紙は同じ結果から作る。この画面は帳簿を変えない。
// 勘定科目の行をクリックするか、↑↓ で選んで return を押すと、選んでいる期間のまま、その勘定科目の総勘定元帳へ移る。見出し・合計・計算の行では何もしない。
// ↑↓ は、表の行・この画面のボタン・左のメニューのボタンにいるときと、フォーカスがどこにも無いときに効く（期間を選んだ直後やメニューから開いた直後でも、キーだけで行を選べる）。
// 表・期間・隠す設定・並べ方は session が持ち、画面を離れても残す（帳簿を開き直すと初めの値に戻る）。
import { computed, useTemplateRef } from 'vue'
import { csvFileName } from '@core/io'
import type { TrialBalanceReport } from '@core/io'
import { buildFormLineCsvRows, buildFormLineStatement, buildTrialBalance, buildTrialBalanceCsvRows, formLineAccountsText, ratioText } from '@core/ledger'
import type { FormLineRow, TrialBalanceRow } from '@core/ledger'
import type { Filing, Statement } from '@core/model'
import BookTable from '../components/BookTable.vue'
import ChoiceSwitch from '../components/ChoiceSwitch.vue'
import { FORM_LINE_OPTIONS, INCOME_STATEMENT_LAYOUTS, STATEMENTS } from '../components/statementChoices'
import type { BookColumn } from '../components/BookTable.vue'
import AllocationOutputNotice from '../components/AllocationOutputNotice.vue'
import AllocationStatementNotice from '../components/AllocationStatementNotice.vue'
import DraftVoucherNotice from '../components/DraftVoucherNotice.vue'
import ErrorNotice from '../components/ErrorNotice.vue'
import ExportFailure from '../components/ExportFailure.vue'
import PeriodSelect from '../components/PeriodSelect.vue'
import { useCsvExport } from '../components/csvExport'
import { formatAmount } from '../components/format'
import { keyLabel } from '../components/keyboard'
import { useRowSelection } from '../components/rowSelection'
import { useAllocationOutputGuard } from '../components/allocationOutput'
import { isTextSelectionClick } from '../components/rowClick'
import { useAppContext } from '../stores/appContext'
import type { TrialBalanceLayout } from '../stores/pageState'

const { store, session } = useAppContext()
const guard = useAllocationOutputGuard('statement')

// 勘定科目ごとの表の列（見本の .c）
const ACCOUNT_COLUMNS: BookColumn[] = [
  { label: '勘定科目', width: 'minmax(180px,266px)', isNumber: false },
  { label: '開始残高', width: '124px', isNumber: true },
  { label: '借方合計', width: '124px', isNumber: true },
  { label: '貸方合計', width: '124px', isNumber: true },
  { label: '終了残高', width: '124px', isNumber: true },
  { label: '比率（%）', width: '84px', isNumber: true },
]
// 確定申告の欄ごとの表の列（見本の欄ごとの表）
const FORM_LINE_COLUMNS: BookColumn[] = [
  { label: '番号', width: 'var(--form-line-number-width)', isNumber: false },
  { label: '確定申告の欄', width: 'minmax(210px,260px)', isNumber: false },
  { label: '金額', width: '124px', isNumber: true },
  { label: '中の勘定科目', width: 'minmax(240px,410px)', isNumber: false },
]

// 比率の案内（見本の文）
const RATIO_NOTES: Record<Statement, string> = {
  balanceSheet: '比率は、資産の部合計（負債・純資産の部合計）を100とした割合です。',
  incomeStatement: '比率は、収入金額合計を100とした割合です。',
}

// 目立たせる合計の行（見本の k）。貸借対照表は部の合計、損益計算書は売上総損益・差引金額・青色申告控除前所得
const STRONG_ROWS: Record<Statement, ReadonlySet<string>> = {
  balanceSheet: new Set(['assets', 'liabilities', 'equity', 'liabilitiesAndEquity']),
  incomeStatement: new Set(['grossProfit', 'netAmount', 'preTaxIncome']),
}
// 確定申告の欄ごとの表で、目立たせる計算の行（青 ⑦・㉝・㊸、白 ⑩・⑲・㉑）と、太さ500の計算の行（青 ④・⑥・㉜・㊲・㊷、白 ④・⑦・⑨・⑰・⑱・⑳）
const STRONG_FORM_LINE_ROWS: ReadonlySet<string> = new Set(['grossAmount', 'netAmount', 'preDeductionIncome', 'preFamilyDeductionIncome', 'income'])

const year = computed(() => {
  if (store.statementYear.value === null) throw new Error('帳簿を開いていない')
  return store.statementYear.value
})

const { statement, period, isInactiveHidden, layout } = session.pageState.trialBalance
// 書き出せなかったときの札。書き出している間に帳簿を開き直したときは、前の帳簿の失敗を出さない
const { failure: exportFailure, exportCsv } = useCsvExport({ isPreviousBookFailureHidden: true })

// 並べ方を選べるのは、損益計算書だけ（青色申告・白色申告のどちらの年度でも）
const isLayoutShown = computed(() => statement.value === 'incomeStatement')
const isFormLineShown = computed(() => isLayoutShown.value && layout.value === 'formLine')

const options = computed(() => ({ period: period.value, isInactiveHidden: isInactiveHidden.value }))
const trialBalance = computed(() => buildTrialBalance(year.value, options.value))
const accountRows = computed<TrialBalanceRow[]>(() => trialBalance.value[statement.value])
const formLineStatement = computed(() => (isFormLineShown.value ? buildFormLineStatement(year.value, FORM_LINE_OPTIONS) : null))

// 欄ごとの表の書き写し先の書類。文の中の呼び名（白色申告は収支内訳書、青色申告は決算書）と、番号の出どころ
const FORM_NAMES: Record<Filing, { short: string; numbers: string }> = {
  blue: { short: '決算書', numbers: '青色申告決算書（一般用）の損益計算書' },
  white: { short: '収支内訳書', numbers: '収支内訳書（一般用）' },
}
const formName = computed(() => FORM_NAMES[year.value.filing])

// 欄ごとの表の上の知らせ（要件定義.md 5.6、order Q4）
const blankNotice = computed(() => {
  const result = formLineStatement.value
  if (result === null || result.blankAccountCount <= result.blankLineCount) return null
  return `${formName.value.short}の空いている欄は${result.blankLineCount}つですが、${result.blankAccountCount}つの勘定科目があります。勘定科目の設定で、確定申告の欄を「雑費」などに変えてください。`
})
// 欄ごとの表の上の説明
const formLineNote = computed(() => `番号は、${formName.value.numbers}の番号です。この金額を、${formName.value.short}にそのまま書き写せます。`)
const unlistedNotice = computed(() => {
  const names = formLineStatement.value?.unlistedAccountNames ?? []
  if (names.length === 0) return null
  return `${names.join('、')}は、決算書に書かない勘定科目です。${formName.value.short}の所得金額は、この帳簿の損益計算書と違います。`
})
// 白色申告の年度の、専従者給与の知らせと、⑳・㉑ の書き方の案内（Issue 旧#64「専従者」の案の文）
const familyWagesNotice = computed(() => (formLineStatement.value?.hasFamilyWagesAmount === true ? '白色申告では、専従者に払った給与は経費になりません。' : null))
const isDeductionGuideShown = computed(() => year.value.filing === 'white')

function accountRowKey(row: TrialBalanceRow, index: number): string {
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

// 行の見た目（見本の a・s・k・見出し）
function accountRowClass(row: TrialBalanceRow): string {
  switch (row.type) {
    case 'heading':
      return 'report-heading'
    case 'account':
      return 'account-row open-row'
    case 'total':
    case 'formula':
      if (STRONG_ROWS[statement.value].has(row.key)) return 'strong-row report-highlight'
      // 貸借対照表の青色申告控除前所得は、勘定科目の行と同じ見た目（純資産の部の中の1行）。押しても元帳へ移らないので、指のマークは出さない
      if (statement.value === 'balanceSheet' && row.key === 'preTaxIncome') return ''
      return statement.value === 'balanceSheet' ? 'total-row report-highlight' : 'total-row'
  }
}

function formLineRowClass(row: FormLineRow): string {
  if (row.type === 'heading') return 'report-heading'
  if (row.type === 'line') return ''
  return STRONG_FORM_LINE_ROWS.has(row.key) ? 'strong-row report-highlight' : 'total-row'
}

// ---- 総勘定元帳へ移る ----

const page = useTemplateRef<HTMLElement>('page')

function openLedger(row: TrialBalanceRow): void {
  if (row.type !== 'account') return
  session.showGeneralLedger(row.accountId, period.value)
}

useRowSelection(page)

// ---- CSV・印刷 ----

// 画面で見ている表（ファイル名の最後の部分。order Q7）
const report = computed<TrialBalanceReport>(() => {
  if (statement.value === 'balanceSheet') return 'balanceSheet'
  return isFormLineShown.value ? 'incomeStatementByFormLine' : 'incomeStatement'
})

// 確定する前と、確定を解除している間は、書き出しの前に知らせる（要件定義.md 5.5）
async function saveCsv(): Promise<void> {
  await guard.request(() =>
    exportCsv(() => ({
      name: csvFileName({
        type: 'trialBalance',
        officeName: store.office.value?.name ?? '',
        year: year.value.year,
        period: isFormLineShown.value ? FORM_LINE_OPTIONS.period : period.value,
        report: report.value,
      }),
      rows: formLineStatement.value === null ? buildTrialBalanceCsvRows(accountRows.value) : buildFormLineCsvRows(formLineStatement.value),
    })),
  )
}

function openPrint(): void {
  session.openPrint({ type: 'trialBalance', period: period.value, statement: statement.value, layout: layout.value, isInactiveHidden: isInactiveHidden.value })
}
</script>

<template>
  <div ref="page" class="mw">
    <div class="head">
      <h1 class="title">合計残高試算表</h1>
      <ChoiceSwitch v-model="statement" :choices="STATEMENTS" label="表示する帳票" />
      <template v-if="!isFormLineShown">
        <PeriodSelect v-model="period" has-closing-option has-range-option />
        <label class="check"><input v-model="isInactiveHidden" type="checkbox" /> 取引のない勘定科目を隠す</label>
      </template>
      <div class="head-actions">
        <ExportFailure kind="csv" :failure="exportFailure" />
        <button type="button" class="b" @click="openPrint">印刷・PDF</button>
        <button type="button" class="b" @click="saveCsv">書き出し（CSV）</button>
      </div>
    </div>
    <AllocationStatementNotice />
    <div v-if="isLayoutShown" class="layout-line">
      <span class="layout-label">並べ方</span>
      <ChoiceSwitch v-model="layout" :choices="INCOME_STATEMENT_LAYOUTS" label="並べ方" />
    </div>
    <DraftVoucherNotice />
    <template v-if="formLineStatement !== null">
      <ErrorNotice :message="blankNotice" />
      <ErrorNotice :message="unlistedNotice" />
      <ErrorNotice :message="familyWagesNotice" />
      <p class="form-line-note">{{ formLineNote }}</p>
      <p v-if="isDeductionGuideShown" class="form-line-note">
        専従者がいないときは、㉑ に ⑲ と同じ金額を書いてください。専従者がいるときは、⑳ 専従者控除を計算して書き、⑲ から引いた金額を ㉑ に書いてください。
      </p>
      <BookTable :columns="FORM_LINE_COLUMNS" class="form-line-table report-table">
        <div v-for="(row, index) in formLineStatement.rows" :key="index" class="r book-row" :class="formLineRowClass(row)">
          <template v-if="row.type === 'heading'">
            <div class="form-line-heading">{{ row.name }}</div>
            <div class="n"></div>
            <div></div>
          </template>
          <template v-else>
            <div>{{ row.number }}</div>
            <div>{{ row.name }}</div>
            <div class="n">{{ row.type === 'unfilled' ? '' : formatAmount(row.amount) }}</div>
            <div>{{ row.type === 'line' ? formLineAccountsText(row.accounts, formatAmount) : '' }}</div>
          </template>
        </div>
      </BookTable>
      <div class="notes">
        <span>月ごとは年間推移試算表</span>
      </div>
    </template>
    <template v-else>
      <BookTable :columns="ACCOUNT_COLUMNS" class="report-table" :class="statement === 'incomeStatement' ? 'income-statement' : 'balance-sheet'">
        <div
          v-for="(row, index) in accountRows"
          :key="accountRowKey(row, index)"
          class="r book-row"
          :class="accountRowClass(row)"
          :tabindex="row.type === 'account' ? -1 : undefined"
          @click="isTextSelectionClick($event) || openLedger(row)"
        >
          <template v-if="row.type === 'heading'">
            <div>{{ row.name }}</div>
            <div></div>
            <div></div>
            <div></div>
            <div></div>
            <div></div>
          </template>
          <template v-else>
            <div>{{ row.name }}</div>
            <div class="n">{{ formatAmount(row.amounts.opening) }}</div>
            <div class="n">{{ formatAmount(row.amounts.debitTotal) }}</div>
            <div class="n">{{ formatAmount(row.amounts.creditTotal) }}</div>
            <div class="n">{{ formatAmount(row.amounts.ending) }}</div>
            <div class="n">{{ ratioText(row.amounts.ratio) }}</div>
          </template>
        </div>
      </BookTable>
      <div class="notes">
        <span>クリック・<span class="k">{{ keyLabel('return') }}</span> 総勘定元帳へ</span>
        <span>月ごとは年間推移試算表</span>
        <span>{{ RATIO_NOTES[statement] }}</span>
      </div>
    </template>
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
.check {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.head-actions {
  margin-left: auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}
.layout-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}
.layout-label {
  color: var(--gray-heading);
}
.form-line-note {
  margin: 0 0 8px;
  font-size: 12px;
  color: var(--gray-heading);
}
.form-line-table {
  --form-line-number-width: 52px;
}
.form-line-table :deep(.book-row > :first-child:not(.form-line-heading)) {
  text-align: center;
}
/* 中央揃えの「番号」（12px の全角2文字）の左端にそろえる */
.form-line-heading {
  grid-column: span 2;
  padding-left: calc((var(--form-line-number-width) - 24px) / 2);
}
/* 「中の勘定科目」は、数が多いと列に収まらない。切らずに折り返して、全部読めるようにする（要件定義.md 5.6） */
.form-line-table .book-row > :last-child {
  white-space: normal;
  overflow-wrap: anywhere;
}
/* 行の見た目（見本の a・s・k・見出し）。左の余白は貸借対照表と損益計算書で違う */
.balance-sheet .account-row > :first-child {
  padding-left: 8px;
}
.balance-sheet .total-row > :first-child {
  padding-left: 24px;
}
.income-statement .account-row > :first-child {
  padding-left: 24px;
}
.income-statement .total-row > :first-child {
  padding-left: 40px;
}
.balance-sheet .strong-row > :first-child,
.income-statement .strong-row > :first-child {
  padding-left: 24px;
}
.balance-sheet .total-row {
  background: var(--purple-palest);
}
.total-row {
  font-weight: 500;
}
.strong-row {
  background: var(--purple-pale);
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
