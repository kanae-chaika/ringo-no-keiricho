<script setup lang="ts">
// 仕訳日記帳（要件定義.md 5.6、docs/design/Nikki.dc.html）。帳簿に入った仕訳を、期間と勘定科目で絞り、日付順か入力順に並べて出す。
// 表・件数・合計・CSV は、1つの buildJournal の結果から作る（画面と CSV の件数と合計がずれないため）。
// 「印刷・PDF」は、選んでいる期間・勘定科目・並び順を最初の値にして、印刷の画面（PrintPage）を開く。
// 行のクリック・番号の欄の return で、その伝票を入力した画面へ移る。
// 絞り込みと並び順は session が持ち、画面を離れても残す。帳簿を開き直したとき・別の帳簿に切り替えたときは、前の帳簿の絞り込み・並び順・札を残さない。
import { computed } from 'vue'
import { csvFileName } from '@core/io'
import { buildJournal, buildJournalCsvRows, groupJournalRows, listJournalAccountChoices } from '@core/ledger'
import type { JournalAccountChoice, JournalEntry, JournalOrder } from '@core/ledger'
import AccountFilterSelect from '../components/AccountFilterSelect.vue'
import BookTable from '../components/BookTable.vue'
import ChoiceSwitch from '../components/ChoiceSwitch.vue'
import type { BookColumn } from '../components/BookTable.vue'
import { bookTableMinWidth } from '../components/bookColumns'
import ExportFailure from '../components/ExportFailure.vue'
import AllocationOutputNotice from '../components/AllocationOutputNotice.vue'
import AllocationStatementNotice from '../components/AllocationStatementNotice.vue'
import DraftVoucherNotice from '../components/DraftVoucherNotice.vue'
import PeriodSelect from '../components/PeriodSelect.vue'
import VoucherGroup from '../components/VoucherGroup.vue'
import VoucherNoButton from '../components/VoucherNoButton.vue'
import { useCsvExport } from '../components/csvExport'
import { formatAmount, formatDateInYear, formatMonthSlashDay } from '../components/format'
import { keyLabel } from '../components/keyboard'
import { useAllocationOutputGuard } from '../components/allocationOutput'
import { useAppContext } from '../stores/appContext'

const { store, session } = useAppContext()
const guard = useAllocationOutputGuard('book')

// 日付の列の幅。表に出ている印に合わせる（印のある仕訳が表に無いときは狭くする。要件定義.md 5.6）。
// 2つの印が並ぶときは見本の .c の幅。印が1つのときは、日付とその印が入る幅
const DATE_WIDTHS = {
  none: '60px',
  corrected: '104px',
  closing: '112px',
  both: '164px',
} as const

const year = computed(() => {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
})

// 絞り込みと並び順は、画面を離れても残す
const { period, accountId, order } = session.pageState.journal

// 並び順の切り替え（見本の「日付順」「入力順」）
const ORDERS: { value: JournalOrder; label: string }[] = [
  { value: 'date', label: '日付順' },
  { value: 'no', label: '入力順' },
]
// 選んでいる勘定科目（null が「すべて」）。名前は、選んだあとに変わることがあるので、いまの帳簿から取る
const account = computed<JournalAccountChoice | null>({
  get() {
    const found = year.value.accounts.find((item) => item.id === accountId.value)
    return found === undefined ? null : { accountId: found.id, accountName: found.name }
  },
  set(next) {
    accountId.value = next?.accountId ?? null
  },
})
// 書き出しと、書き出せなかったときの札
const { failure: exportFailure, exportCsv: saveCsv } = useCsvExport()

const accountChoices = computed(() => listJournalAccountChoices(year.value, period.value))

const journal = computed(() =>
  buildJournal(year.value, { period: period.value, accountId: account.value === null ? null : account.value.accountId, order: order.value }),
)

const groups = computed(() => groupJournalRows(journal.value.rows))

const columns = computed<BookColumn[]>(() => {
  const hasCorrected = groups.value.some((group) => group.isCorrected)
  const hasClosing = groups.value.some((group) => group.isClosing)
  const dateWidth = hasCorrected && hasClosing ? DATE_WIDTHS.both : hasCorrected ? DATE_WIDTHS.corrected : hasClosing ? DATE_WIDTHS.closing : DATE_WIDTHS.none
  // 日付の列のほかは、見本（.c）のとおり
  return [
    { label: '番号', width: '44px', isNumber: true },
    { label: '日付', width: dateWidth, isNumber: false },
    { label: '借方科目', width: 'minmax(96px,125px)', isNumber: false },
    { label: '補助科目', width: 'minmax(76px,94px)', isNumber: false },
    { label: '借方金額', width: '96px', isNumber: true },
    { label: '貸方科目', width: 'minmax(96px,125px)', isNumber: false },
    { label: '補助科目', width: 'minmax(76px,94px)', isNumber: false },
    { label: '貸方金額', width: '96px', isNumber: true },
    { label: '摘要', width: 'minmax(120px,174px)', isNumber: false },
    { label: '記帳日', width: '84px', isNumber: false },
  ]
})

// 表の行の最小幅（列の最小幅の合計）。ウインドウが狭いときは、行を縮めず、表の中だけを横にスクロールさせる（要件定義.md 3、見本の min-width）
const tableStyle = computed(() => ({
  '--journal-min-width': `${bookTableMinWidth(columns.value)}px`,
}))

function amountText(entry: JournalEntry | null): string {
  return entry === null ? '' : formatAmount(entry.amount)
}

// 絞り込んだ結果を、画面と同じ行・同じ並びで書き出す。取りやめたときは何も出さない
async function exportCsv(): Promise<void> {
  // 確定する前と、確定を解除している間は、書き出しの前に知らせる（要件定義.md 5.5）
  await guard.request(() =>
    saveCsv(() => ({
      name: csvFileName({ type: 'journal', officeName: store.office.value?.name ?? '', year: year.value.year, period: period.value }),
      rows: buildJournalCsvRows(journal.value),
    })),
  )
}

</script>

<template>
  <div class="mw">
    <div class="head">
      <h1 class="title">仕訳日記帳</h1>
      <AllocationStatementNotice />
      <PeriodSelect v-model="period" has-closing-option has-range-option />
      <AccountFilterSelect v-model="account" :choices="accountChoices" />
      <ChoiceSwitch v-model="order" :choices="ORDERS" label="並び順" />
      <div class="head-actions">
        <ExportFailure kind="csv" :failure="exportFailure" />
        <button type="button" class="b" @click="session.openPrint({ type: 'journal', period, account, order })">印刷・PDF</button>
        <button type="button" class="b" @click="exportCsv">書き出し（CSV）</button>
      </div>
    </div>
    <DraftVoucherNotice />
    <BookTable :columns="columns" :style="tableStyle">
      <VoucherGroup v-for="group in groups" :key="group.voucherId" v-slot="{ open }" :voucher-id="group.voucherId" :kind="group.kind">
        <div v-for="(row, index) in group.rows" :key="row.lineNo" class="r book-row" :class="{ 'inner-line': index < group.rows.length - 1 }">
          <div class="n m">
            <VoucherNoButton v-if="index === 0" :no="group.no" @open="open" />
          </div>
          <div>
            <template v-if="index === 0">
              <span class="dt">{{ formatMonthSlashDay(group.date) }}</span>
              <template v-if="group.isCorrected">
                {{ ' ' }}<a href="#" class="ed" :aria-label="`番号${group.no}の訂正の履歴を見る`" @click.stop.prevent="session.showVoucherHistory(group.no)">訂正済</a>
              </template>
              <template v-if="group.isClosing">{{ ' ' }}<span class="tag">決算整理</span></template>
            </template>
          </div>
          <div>{{ row.debit?.accountName }}</div>
          <div>{{ row.debit?.subAccountName }}</div>
          <div class="n">{{ amountText(row.debit) }}</div>
          <div>{{ row.credit?.accountName }}</div>
          <div>{{ row.credit?.subAccountName }}</div>
          <div class="n">{{ amountText(row.credit) }}</div>
          <div>{{ row.text }}</div>
          <div>{{ index === 0 ? formatDateInYear(group.enteredDate, year.year) : '' }}</div>
        </div>
      </VoucherGroup>
      <div class="r book-row totals">
        <div></div>
        <div></div>
        <div>合計</div>
        <div></div>
        <div class="n">{{ formatAmount(journal.debitTotal) }}</div>
        <div></div>
        <div></div>
        <div class="n">{{ formatAmount(journal.creditTotal) }}</div>
        <div class="m count">{{ journal.voucherCount }}件</div>
        <div></div>
      </div>
    </BookTable>
    <div class="notes">
      <span>クリック・<span class="k">{{ keyLabel('return') }}</span> 入力した画面へ</span>
      <!-- 表の中の「訂正済」と同じ札の見た目。押しても何も起きない -->
      <span><span class="ed">訂正済</span> 訂正の履歴へ</span>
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
.book-row > :first-child {
  padding-left: 5px;
}
/* 表の行は、列の最小幅の合計より縮めない（狭いときは表の中だけが横にスクロールし、背景・罫線・フォーカスの枠が右端まで続く） */
.book :deep(.h),
.voucher,
.totals {
  min-width: var(--journal-min-width);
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
/* 「訂正済」の印（見本の .ed） */
.ed {
  display: inline-block;
  border: 1px solid var(--gray-control-border);
  border-radius: 4px;
  background: var(--gray-surface);
  color: var(--gray-text);
  padding: 0 6px;
  font-size: 11px;
  line-height: 18px;
  text-decoration: none;
}
.ed:hover {
  background: var(--button-hover);
  color: var(--gray-text);
}
.tag {
  background: var(--gray-hover);
  color: var(--gray-heading);
  border-radius: 4px;
  padding: 1px 6px;
  font-size: 11px;
}
.totals {
  background: var(--purple-palest);
  font-weight: 700;
  border-bottom: 0;
}
.count {
  font-weight: 400;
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
