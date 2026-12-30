<script setup lang="ts">
// 訂正・削除の履歴（要件定義.md 5.10、docs/design/Rireki.dc.html）。
// 履歴を新しい操作を上にして出し、操作した日・取引の日付・番号で絞り込み、絞り込んだ結果を CSV に書き出す。印刷・PDF は、絞り込んだ条件のまま印刷の画面（PrintPage）で出す。
// 行の並び・言葉・変更前と変更後の行は core（historyRows・historyView）が作り、画面と CSV は同じものを使う。
// この画面は帳簿を変えない（修正・削除の操作は作らない）。
// 絞り込みは session が持ち、画面を離れても残す。帳簿を開き直したとき・別の帳簿に切り替えたときは、前の帳簿の絞り込みと打ちかけの値を残さない。
import { computed, ref, useId } from 'vue'
import { csvFileName } from '@core/io'
import {
  buildHistoryCsvRows,
  formatHistoryDateTime,
  historyCauseText,
  historyContentLines,
  historyDateFilterOf,
  historyKindText,
  historyOperatedMonthRange,
  historyRowsOf,
  readHistoryNoInput,
} from '@core/ledger'
import type { HistoryCondition, HistoryRow, HistoryYearMonth } from '@core/ledger'
import ExportFailure from '../components/ExportFailure.vue'
import HistoryDateFilterSelect from '../components/HistoryDateFilterSelect.vue'
import StickyTable from '../components/StickyTable.vue'
import { useCsvExport } from '../components/csvExport'
import { HISTORY_EMPTY_TEXT, HISTORY_NO_MATCH_TEXT, historyAmountText, historyHeadingText } from '../components/historyText'
import { vNumberInput } from '../components/numberInput'
import { useAppContext } from '../stores/appContext'

const { store, session } = useAppContext()

const year = computed(() => {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
})

// 絞り込みは、画面を離れても残す
const { operated: operatedChoice, voucher: voucherChoice, noText } = session.pageState.history

// ほかの画面から番号を指定して開いたときは、前の絞り込みをやめて、その番号だけで絞り込んだ状態で出す（指定は1回だけ取り出す）
const requestedNo = session.takeRequestedHistoryNo()
if (requestedNo !== null) {
  session.pageState.resetHistory()
  noText.value = String(requestedNo)
}
// 書き出しと、書き出せなかったときの札
const { failure: exportFailure, exportCsv: saveCsv } = useCsvExport()
const today = ref(session.today())

const noId = useId()

// 操作した日の月は、最も古い履歴の月から今日の月まで。「月ごと」は今日の月から始める。
// 今日は「月ごと」を選んだ時点で読み直す（画面を開いたまま月が変わっても、選んだ時点の今日の月にする）
const operatedRange = computed(() => historyOperatedMonthRange(year.value, today.value))
// 取引の日付の月は、年度の1月〜12月。「月ごと」は1月から始める
const voucherFirst = computed<HistoryYearMonth>(() => ({ year: year.value.year, month: 1 }))
const voucherLast = computed<HistoryYearMonth>(() => ({ year: year.value.year, month: 12 }))

const noInput = computed(() => readHistoryNoInput(noText.value))

// 一覧に効いている条件。印刷・PDF の紙にも、この条件のまま渡す
const condition = computed<HistoryCondition>(() => ({
  operatedDate: historyDateFilterOf(operatedChoice.value, year.value.year),
  voucherDate: historyDateFilterOf(voucherChoice.value, year.value.year),
  noText: noText.value,
}))

// 番号の欄が数字として読めないときは、どの番号にも合わないので0件（historyRowsOf）
const rows = computed<HistoryRow[]>(() => historyRowsOf(year.value, condition.value))

const hasHistory = computed(() => year.value.history.length > 0)
// 一覧に効いている条件から決める（「期間を指定」を選んでも、両方の欄に正しい日付が入るまでは絞り込んでいない）
const isFiltering = computed(() => condition.value.operatedDate.type !== 'all' || condition.value.voucherDate.type !== 'all' || noInput.value.type !== 'none')

function openTargetOf(row: HistoryRow) {
  return row.type === 'correction' || row.type === 'deletion' || row.type === 'restoration' ? row.openTarget : null
}

const shownRows = computed(() =>
  rows.value.map((row) => ({
    seq: row.seq,
    at: formatHistoryDateTime(row.at),
    no: row.no,
    openTarget: openTargetOf(row),
    kind: historyKindText(row),
    cause: historyCauseText(row.cause),
    ...historyContentLines(row),
  })),
)

// 操作した日の「月ごと」を選んだ: 今日を読み直してから、今日の月を入れる
function chooseOperatedMonth(): void {
  today.value = session.today()
  operatedChoice.value = { type: 'month', ...operatedRange.value.last }
}

// 取引の日付の「月ごと」を選んだ: 年度の1月を入れる
function chooseVoucherMonth(): void {
  voucherChoice.value = { type: 'month', ...voucherFirst.value }
}

// 絞り込んだ結果を、画面と同じ並びと内容で書き出す。取りやめたときは何も出さない
async function exportCsv(): Promise<void> {
  await saveCsv(() => ({
    name: csvFileName({ type: 'history', officeName: store.office.value?.name ?? '', year: year.value.year }),
    rows: buildHistoryCsvRows(rows.value),
  }))
}
</script>

<template>
  <div class="mw page">
    <div class="head">
      <div class="filters">
        <h1 class="title">訂正・削除の履歴</h1>
        <HistoryDateFilterSelect
          v-model="operatedChoice"
          label="操作した日"
          :first="operatedRange.first"
          :last="operatedRange.last"
          @choose-month="chooseOperatedMonth"
        />
        <HistoryDateFilterSelect v-model="voucherChoice" label="取引の日付" :first="voucherFirst" :last="voucherLast" @choose-month="chooseVoucherMonth" />
        <span class="no-filter">
          <label :for="noId">番号</label>
          <input :id="noId" v-model="noText" v-number-input class="fi no-input" inputmode="numeric" autocomplete="off" />
        </span>
        <button v-if="isFiltering" type="button" class="b" @click="session.pageState.resetHistory()">絞り込みをやめる</button>
      </div>
      <div class="head-actions">
        <ExportFailure kind="csv" :failure="exportFailure" />
        <button type="button" class="b" @click="session.openPrint({ type: 'history', condition })">印刷・PDF</button>
        <button type="button" class="b" @click="exportCsv">書き出し（CSV）</button>
      </div>
    </div>
    <p v-if="!hasHistory" class="message">{{ HISTORY_EMPTY_TEXT }}</p>
    <p v-else-if="rows.length === 0" class="message">{{ HISTORY_NO_MATCH_TEXT }}</p>
    <template v-else>
      <StickyTable class="history">
        <template #heading>
          <div class="r c h">
            <div>操作した日時</div>
            <div class="n">番号</div>
            <div>種類</div>
            <div>方法</div>
            <div class="ba">
              <div>変更前</div>
              <div>変更後</div>
            </div>
          </div>
        </template>
        <div v-for="row in shownRows" :key="row.seq" class="r c">
          <div class="at">{{ row.at }}</div>
          <div class="n">
            <a v-if="row.openTarget !== null" href="#" class="no-link" @click.prevent="session.showVoucher(row.openTarget)">{{ row.no }}</a>
            <template v-else-if="row.no !== null">{{ row.no }}</template>
          </div>
          <div class="kind">{{ row.kind }}</div>
          <div>{{ row.cause }}</div>
          <div class="ba">
            <div v-for="(lines, side) in { before: row.before, after: row.after }" :key="side">
              <div v-for="(line, index) in lines" :key="index" class="v">
                <span class="m heading">
                  <b v-if="line.heading?.type === 'date' && line.heading.isChanged">{{ historyHeadingText(line.heading) }}</b>
                  <template v-else>{{ historyHeadingText(line.heading) }}</template>
                </span>
                <span>
                  <template v-for="tag in line.tags" :key="tag"><span class="tag">{{ tag }}</span>{{ ' ' }}</template>
                  <template v-for="(part, partIndex) in line.name" :key="partIndex">
                    <b v-if="part.isChanged">{{ part.text }}</b>
                    <template v-else>{{ part.text }}</template>
                  </template>
                </span>
                <span class="n">
                  <template v-if="line.amount !== null">
                    <b v-if="line.amount.isChanged">{{ historyAmountText(line.amount.value) }}</b>
                    <template v-else>{{ historyAmountText(line.amount.value) }}</template>
                  </template>
                </span>
              </div>
            </div>
          </div>
        </div>
        <div class="m count">{{ rows.length }}件</div>
      </StickyTable>
      <div class="notes">
        <span>変わった所は太字です。</span>
        <span>番号クリック 入力した画面へ</span>
      </div>
    </template>
  </div>
</template>

<style scoped>
/* 幅は、表の列の幅（.c）と枠を足した幅。絞り込んで表や件数が変わっても、幅を変えない */
.page {
  width: 100%;
  max-width: 996px;
}
/* 絞り込みの欄が増えたり折り返したりしても、右のボタンは動かさない */
.head {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-bottom: 10px;
}
.filters {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.title {
  margin: 0 8px 0 0;
  font-size: 20px;
  font-weight: 700;
}
.no-filter {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.no-input {
  width: 64px;
  min-height: 34px;
  text-align: right;
}
.head-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}
.message {
  margin: 0;
}
.c {
  grid-template-columns: 124px 44px 92px 94px minmax(520px, 640px);
  align-items: stretch;
}
.c > :nth-child(2) {
  padding-left: 5px;
}
.at {
  font-variant-numeric: tabular-nums;
}
.kind {
  white-space: normal;
}
.no-link {
  text-decoration: none;
}
.r > .ba {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  padding: 0;
}
.ba > div {
  padding: 6px 10px;
  border-left: 1px solid var(--gray-row-line);
  min-width: 0;
}
/* 変更前・変更後の1行。見出し・名前・金額。長い名前は省略せずに折り返す */
.v {
  display: grid;
  grid-template-columns: 36px minmax(0, 1fr) auto;
  column-gap: 6px;
  white-space: normal;
  overflow-wrap: anywhere;
}
/* 日付の「（なし）」を、日付と同じ幅の列に1行で収める（かっこの余白を詰める） */
.heading {
  white-space: nowrap;
  font-feature-settings: 'palt';
}
.tag {
  background: var(--gray-hover);
  color: var(--gray-heading);
  border-radius: 4px;
  padding: 1px 6px;
  font-size: 11px;
  font-weight: 400;
}
.count {
  padding: 8px 10px;
  background: var(--gray-totals);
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
