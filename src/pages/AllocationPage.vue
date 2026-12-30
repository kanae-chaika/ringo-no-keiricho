<script setup lang="ts">
// 按分一括（要件定義.md 5.5、docs/design/Anbun.dc.html、Issue 旧#56）。経費のうち私用の分を、期末にまとめて事業主貸へ振り替える割合を登録する。
// 入れるのは勘定科目・補助科目・事業用の割合。1年の合計と、事業用・私用の金額は core（shownAllocations）が出す。
// 仕訳は、年度を確定したときに自動で帳簿に入る（登録のボタンは置かない）。確定するまでは、今の時点の金額を見せるだけ。
// 確定済みの年度は、摘要の画面と同じように、新しい行を出さず、どの欄も入力欄にしない。
// 閲覧のみで開いた帳簿（ほかのパソコンで開いている帳簿）も、確定済みの年度と同じく見るだけにする。
import { usePaneKeydown } from '../components/paneKeys'
import { computed, onBeforeUnmount, onMounted, watch } from 'vue'
import { shownAllocations } from '@core/closing'
import AllocationBadge from '../components/AllocationBadge.vue'
import AllocationRow from '../components/AllocationRow.vue'
import type { AllocationField } from '../components/AllocationRow.vue'
import BookTable from '../components/BookTable.vue'
import type { BookColumn } from '../components/BookTable.vue'
import { allocationPageMessage, isAllocationPending } from '../components/allocationAlerts'
import { formatAmount, formatMonthSlashDay } from '../components/format'
import { isComposingKey, keyLabel, undoRedoKey } from '../components/keyboard'
import { useAppContext } from '../stores/appContext'

const { store } = useAppContext()

const GUIDE = 'ここに登録した勘定科目・補助科目は、入力のときに個別に按分できません。'
const EMPTY_MESSAGE = '按分一括の登録はまだありません'

// 表の列（見本の .c）
const COLUMNS: BookColumn[] = [
  { label: '勘定科目', width: 'minmax(120px,160px)', isNumber: false },
  { label: '補助科目', width: 'minmax(120px,156px)', isNumber: false },
  { label: '1年の合計', width: '116px', isNumber: true },
  { label: '事業用の割合', width: '108px', isNumber: true },
  { label: '事業用', width: '116px', isNumber: true },
  { label: '私用（事業主貸へ）', width: '132px', isNumber: true },
]
// 期末に入れる按分の仕訳の表の列（見本の .j）
const VOUCHER_COLUMNS: BookColumn[] = [
  { label: '日付', width: '110px', isNumber: false },
  { label: '借方', width: 'minmax(104px,136px)', isNumber: false },
  { label: '金額', width: '96px', isNumber: true },
  { label: '貸方', width: 'minmax(104px,136px)', isNumber: false },
  { label: '金額', width: '96px', isNumber: true },
  { label: '摘要', width: 'minmax(140px,226px)', isNumber: false },
]

const year = computed(() => {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
})
const statementYear = computed(() => {
  if (store.statementYear.value === null) throw new Error('帳簿を開いていない')
  return store.statementYear.value
})
// 帳簿を変えられない間か（確定済みの年度と、閲覧のみで開いた帳簿）
const isLedgerLocked = computed(() => !store.canEditLedger.value)

const amounts = computed(() => shownAllocations(year.value))
const totals = computed(() => ({
  total: amounts.value.reduce((sum, item) => sum + item.total, 0),
  business: amounts.value.reduce((sum, item) => sum + item.business, 0),
  private: amounts.value.reduce((sum, item) => sum + item.private, 0),
}))

// 確定済みの年度の行の、勘定科目・補助科目の名前
const closedRows = computed(() =>
  amounts.value.map((item) => {
    const account = year.value.accounts.find((candidate) => candidate.id === item.allocation.accountId)
    const sub = account?.subAccounts.find((candidate) => candidate.id === item.allocation.subAccountId)
    return { ...item, accountName: account?.name ?? '', subAccountName: sub?.name ?? '' }
  }),
)

function nameOf(entry: { accountName: string; subAccountName: string | null }): string {
  return entry.subAccountName === null ? entry.accountName : `${entry.accountName} / ${entry.subAccountName}`
}

// 期末に入れる按分の仕訳。確定する前と確定を解除している間は、今の時点の金額で計算した仕訳。確定済みは、帳簿に入っている仕訳
const voucherRows = computed(() =>
  statementYear.value.vouchers.flatMap((voucher) =>
    voucher.kind !== 'allocation' || voucher.draft
      ? []
      : voucher.lines.map((line, index) => ({ key: `${voucher.id}-${index}`, date: voucher.date, debit: line.debit, credit: line.credit, text: line.text })),
  ),
)

const state = computed(() => store.allocationState.value)
const pendingState = computed(() => (isAllocationPending(state.value) ? state.value : null))

// ---- 入力の行 ----

// 入力の行の部品（登録した行を上から順に、いちばん下が新しい行）
type RowEditor = { commit: () => void; hasPendingInput: () => boolean; discardInput: () => void; enterField: (field: AllocationField) => Promise<void> }
const rowEditors = new Map<string, RowEditor>()
const NEW_ROW_KEY = 'new-allocation'
const rowKeys = computed(() => [...amounts.value.map((item) => item.allocation.id), NEW_ROW_KEY])

function setRowEditor(key: string, editor: unknown): void {
  if (editor === null) rowEditors.delete(key)
  else rowEditors.set(key, editor as RowEditor)
}

// ↑・↓ で、上・下の行の同じ欄へ移る。上・下に行が無ければ動かない（出納帳と同じ）
function moveToRow(key: string, direction: 'up' | 'down', field: AllocationField): void {
  const keys = rowKeys.value
  const next = keys[keys.indexOf(key) + (direction === 'up' ? -1 : 1)]
  if (next === undefined) return
  void rowEditors.get(next)?.enterField(field)
}

// 入力中の行を、全部帳簿へ送る（足りない欄や間違いのある行は、赤い行のまま残り、帳簿は変えない）
function commitAllRows(): void {
  for (const editor of rowEditors.values()) editor.commit()
}

// command + Z で取り消し、shift + command + Z でやり直し。
// まだ帳簿に送っていない入力があるときは、取り消しは入力を捨てるだけにし、やり直しは何もしない（出納帳と同じ。捨てた値は戻せず、先に送ると、やり直しの履歴が消えるため）
function undoOrRedo(isRedo: boolean): void {
  const pending = [...rowEditors.values()].filter((editor) => editor.hasPendingInput())
  if (pending.length > 0) {
    if (!isRedo) for (const editor of pending) editor.discardInput()
    return
  }
  if (isRedo) store.redo()
  else store.undo()
}

const onKeydown = usePaneKeydown(handlePaneKey)
function handlePaneKey(event: KeyboardEvent): void {
  if (isComposingKey(event)) return
  const undoRedo = undoRedoKey(event)
  if (undoRedo === null || isLedgerLocked.value) return
  event.preventDefault()
  undoOrRedo(undoRedo === 'redo')
}

// ウインドウを閉じる・アプリを終える・別の帳簿へ切り替えるときは、入力中の行を、入力した帳簿へ確定する（摘要の画面と同じ3つ）
const stopCloseRequests = store.onCloseRequested(commitAllRows)
const stopTerminateRequests = store.onTerminateRequested(commitAllRows)
const stopLedgerOpens = store.onBeforeLedgerOpen(commitAllRows)

// 行を作り直す前に画面が閉じても、前の帳簿の入力を切り替え先へ送らない
watch(store.openedCount, () => rowEditors.clear(), { flush: 'sync' })

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  stopCloseRequests()
  stopTerminateRequests()
  stopLedgerOpens()
  commitAllRows()
})
</script>

<template>
  <div class="mw">
    <div class="head">
      <h1 class="title">按分一括</h1>
    </div>
    <div class="guide">
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" class="guide-icon">
        <circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" stroke-width="1.3" />
        <path d="M7 6.2v3.6M7 4v.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
      </svg>
      <span>{{ GUIDE }}</span>
    </div>

    <BookTable :columns="COLUMNS">
      <template v-if="isLedgerLocked">
        <div v-for="item in closedRows" :key="item.allocation.id" class="r book-row">
          <div>{{ item.accountName }}</div>
          <div>{{ item.subAccountName }}</div>
          <div class="n">{{ formatAmount(item.total) }}</div>
          <div class="n">{{ item.allocation.businessPercent }}%</div>
          <div class="n">{{ formatAmount(item.business) }}</div>
          <div class="n">{{ formatAmount(item.private) }}</div>
        </div>
      </template>
      <template v-else>
        <AllocationRow
          v-for="item in amounts"
          :key="`${store.openedCount.value}:${item.allocation.id}`"
          :ref="(editor: unknown) => setRowEditor(item.allocation.id, editor)"
          :allocation="item.allocation"
          :amount="item"
          @move="(direction: 'up' | 'down', field: AllocationField) => moveToRow(item.allocation.id, direction, field)"
        />
        <AllocationRow
          :key="`${store.openedCount.value}:${NEW_ROW_KEY}`"
          :ref="(editor: unknown) => setRowEditor(NEW_ROW_KEY, editor)"
          :allocation="null"
          :amount="null"
          @move="(direction: 'up' | 'down', field: AllocationField) => moveToRow(NEW_ROW_KEY, direction, field)"
        />
      </template>
      <div v-if="amounts.length === 0" class="r book-row empty">
        <div class="m empty-message">{{ EMPTY_MESSAGE }}</div>
      </div>
      <div v-else class="r book-row total-row">
        <div>合計</div>
        <div></div>
        <div class="n">{{ formatAmount(totals.total) }}</div>
        <div></div>
        <div class="n">{{ formatAmount(totals.business) }}</div>
        <div class="n">{{ formatAmount(totals.private) }}</div>
      </div>
    </BookTable>

    <div v-if="!isLedgerLocked" class="notes">
      <span><span class="k">{{ keyLabel('tab') }}</span> 次の項目</span>
      <span><span class="k">{{ keyLabel('return') }}</span> 一覧を開く</span>
      <span><span class="k">{{ keyLabel('⌘Z') }}</span> 取り消し</span>
      <span><span class="k">{{ keyLabel('⌘⌫') }}</span> 行を削除</span>
      <span>行を離れると保存</span>
    </div>

    <template v-if="state !== 'none'">
      <div class="vouchers-head">
        <h2 class="vouchers-title">期末に入れる按分の仕訳</h2>
        <template v-if="pendingState !== null">
          <AllocationBadge />
          <span class="vouchers-message">{{ allocationPageMessage(pendingState) }}</span>
        </template>
        <span v-else class="entered-badge">帳簿に入っています</span>
      </div>
      <BookTable v-if="voucherRows.length > 0" :columns="VOUCHER_COLUMNS">
        <div v-for="row in voucherRows" :key="row.key" class="r book-row">
          <div>{{ formatMonthSlashDay(row.date) }} <span class="tag">決算整理</span></div>
          <div>{{ row.debit === null ? '' : nameOf(row.debit) }}</div>
          <div class="n">{{ row.debit === null ? '' : formatAmount(row.debit.amount) }}</div>
          <div>{{ row.credit === null ? '' : nameOf(row.credit) }}</div>
          <div class="n">{{ row.credit === null ? '' : formatAmount(row.credit.amount) }}</div>
          <div>{{ row.text }}</div>
        </div>
      </BookTable>
    </template>
  </div>
</template>

<style scoped>
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
}
.title {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
}
.guide {
  display: flex;
  gap: 6px;
  margin-bottom: 10px;
}
.guide-icon {
  flex: none;
  position: relative;
  top: 2px;
}
.total-row {
  background: var(--purple-palest);
  font-weight: 700;
  border-bottom: 0;
}
/* 登録が無いときの文は、1列目の幅で切れないように、行の端まで使う */
.empty-message {
  grid-column: 1 / -1;
}
.notes {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  margin-top: 10px;
  font-size: 12px;
  color: var(--gray-heading);
}
.vouchers-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  margin: 24px 0 6px;
}
.vouchers-title {
  margin: 0;
  font-size: 13px;
  font-weight: 700;
}
.vouchers-message {
  font-size: 12px;
}
/* 確定済みの年度の「帳簿に入っています」の印（docs/design/InputStates.dc.html の12） */
.entered-badge {
  background: var(--teal-pale);
  color: var(--teal-text);
  border-radius: 6px;
  padding: 2px 8px;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
}
.tag {
  background: var(--gray-hover);
  color: var(--gray-heading);
  border-radius: 4px;
  padding: 1px 6px;
  font-size: 11px;
}
</style>
