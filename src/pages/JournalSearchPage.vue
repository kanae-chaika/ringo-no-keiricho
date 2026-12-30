<script setup lang="ts">
// 仕訳を検索（要件定義.md 5.9、docs/design/Search.dc.html）。ヘッダーの「仕訳を検索」か command + F で開く。
// 打つそばから絞り込み、読み取った条件を札で出す。↑ ↓ で行を選び、return か行を押すと、その仕訳を入力した画面で開く。esc は「戻る」と同じ。
// 言葉の読み取り・絞り込み・件数・合計は core の searchJournal に任せる。言葉と条件は session.search に持ち、画面を離れても残す。
// 帳簿は読むだけで、変えない。
import { usePaneKeydown } from '../components/paneKeys'
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { EMPTY_FIELDS, parseSearchQuery, removeSearchToken, searchJournal } from '@core/ledger'
import type { EmptyField, SearchCondition, SearchRow, SearchRowSide } from '@core/ledger'
import type { VoucherKind } from '@core/model'
import BookTable from '../components/BookTable.vue'
import type { BookColumn } from '../components/BookTable.vue'
import DropdownMark from '../components/DropdownMark.vue'
import PeriodSelect from '../components/PeriodSelect.vue'
import { formatAmount, formatMonthSlashDay } from '../components/format'
import { isComposingKey, keyLabel } from '../components/keyboard'
import { useCloseOnOutsidePress } from '../components/outsidePress'
import { isTextSelectionClick } from '../components/rowClick'
import { useAppContext } from '../stores/appContext'

const { store, session } = useAppContext()
const { query, period, emptyFields } = session.search

const EMPTY_FIELD_NAMES: Readonly<Record<EmptyField, string>> = {
  date: '日付',
  account: '勘定科目',
  subAccount: '補助科目',
  text: '摘要',
  amount: '金額',
}

// 入力した画面の名前（保存形式.md 4.3 の「作る画面」）
const SCREEN_NAMES: Readonly<Record<VoucherKind, string>> = {
  cashbook: '出納帳',
  transfer: '振替伝票',
  import: 'データの取り込み',
  cardUse: 'カード',
  cardPayment: 'カード',
  allocation: '按分一括',
  depreciation: '資産管理台帳',
}

// 列の幅は見本（.c）のとおり
const COLUMNS: BookColumn[] = [
  { label: '年度', width: '64px', isNumber: false },
  { label: '日付', width: '60px', isNumber: false },
  { label: '借方', width: 'minmax(96px,125px)', isNumber: false },
  { label: '貸方', width: 'minmax(96px,125px)', isNumber: false },
  { label: '摘要', width: 'minmax(130px,192px)', isNumber: false },
  { label: '金額', width: '100px', isNumber: true },
  { label: '入力した画面', width: '92px', isNumber: false },
]

const year = computed(() => store.year.value)

const conditions = computed(() => (year.value === null ? [] : parseSearchQuery(query.value, year.value)))

// 条件が何も無い間は、表を出さない
const result = computed(() => {
  if (year.value === null || (conditions.value.length === 0 && emptyFields.value.length === 0)) return null
  return searchJournal(year.value, { conditions: conditions.value, emptyFields: emptyFields.value, period: period.value })
})

// 補助科目の欄を選んでいる間は、補助科目の無い側に「（空）」を出す
const isSubAccountEmptySearched = computed(() => emptyFields.value.includes('subAccount'))
// 金額の欄を選んでいる間は、金額の列に「（空）」を出す
const isAmountEmptySearched = computed(() => emptyFields.value.includes('amount'))

function amountText(amount: number | null): string {
  return amount === null ? '' : formatAmount(amount)
}

function conditionLabel(condition: SearchCondition): string {
  switch (condition.type) {
    case 'date':
      return `日付：${condition.isRange ? `${condition.fromText ?? ''}〜${condition.toText ?? ''}` : condition.fromText}`
    case 'amount':
      return `金額：${condition.isRange ? `${amountText(condition.min)}〜${amountText(condition.max)}` : amountText(condition.min)}`
    case 'voucherNo':
      return `番号：${condition.no}`
    case 'account':
      return `${condition.field === 'account' ? '勘定科目' : '補助科目'}：${condition.name}`
    case 'word':
      return `言葉：${condition.text}`
  }
}

type Chip = { key: string; label: string; remove: () => void }

// 札の並び: 言葉の札を打った順に、そのあとに空の欄の札を日付・勘定科目・補助科目・摘要・金額の順に
const chips = computed<Chip[]>(() => [
  ...conditions.value.map((condition) => ({
    key: `token-${condition.tokenIndex}`,
    label: conditionLabel(condition),
    remove: () => {
      query.value = removeSearchToken(query.value, condition.tokenIndex)
    },
  })),
  ...EMPTY_FIELDS.filter((field) => emptyFields.value.includes(field)).map((field) => ({
    key: `empty-${field}`,
    label: `${EMPTY_FIELD_NAMES[field]}：空`,
    remove: () => toggleEmptyField(field),
  })),
])

const isEmptyListOpen = ref(false)
const emptyListToggle = ref<HTMLButtonElement | null>(null)
useCloseOnOutsidePress(isEmptyListOpen, emptyListToggle)

function toggleEmptyField(field: EmptyField): void {
  emptyFields.value = emptyFields.value.includes(field) ? emptyFields.value.filter((item) => item !== field) : [...emptyFields.value, field]
}

// 選んでいる行。結果が変わったら先頭に戻す
const selectedIndex = ref(0)
watch(result, () => {
  selectedIndex.value = 0
})

// 結果の行の一覧と行の id
const listId = useId()
function rowId(index: number): string {
  return `${listId}-row-${index}`
}
// 選んでいる行の id（読み上げで、どの行を選んでいるかを検索欄から伝える）。行が出ていなければ属性を付けない（undefined）
const hasRows = computed(() => (result.value?.rows.length ?? 0) > 0)
const activeRowId = computed(() => (hasRows.value ? rowId(selectedIndex.value) : undefined))

function openRow(row: SearchRow): void {
  session.showVoucher({ voucherId: row.voucherId, kind: row.kind })
}

function onQueryKeydown(event: KeyboardEvent): void {
  if (isComposingKey(event)) return
  const rows = result.value?.rows ?? []
  if (rows.length === 0) return
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    const step = event.key === 'ArrowDown' ? 1 : -1
    selectedIndex.value = Math.min(Math.max(selectedIndex.value + step, 0), rows.length - 1)
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    openRow(rows[selectedIndex.value])
  }
}

// esc で元の画面へ戻る（ヘッダーの「戻る」と同じ）。期間の一覧を閉じた esc（既定の動作を止めたもの）では戻らない。
// 「空の欄を探す」の一覧が開いていれば、focus がどこにあっても、一覧を閉じてトグルへ focus を戻すだけにする
const onWindowKeydown = usePaneKeydown(handlePaneKey)
function handlePaneKey(event: KeyboardEvent): void {
  if (isComposingKey(event) || event.key !== 'Escape' || event.defaultPrevented) return
  event.preventDefault()
  if (isEmptyListOpen.value) {
    isEmptyListOpen.value = false
    emptyListToggle.value?.focus()
    return
  }
  session.goBack()
}

function sideName(side: SearchRowSide): string {
  return side.subAccountName === null ? side.accountName : `${side.accountName} / ${side.subAccountName}`
}

const queryInput = ref<HTMLInputElement | null>(null)

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown)
  queryInput.value?.focus()
})
onBeforeUnmount(() => window.removeEventListener('keydown', onWindowKeydown))
</script>

<template>
  <div class="mw">
    <div class="top">
      <h1 class="title">仕訳を検索</h1>
      <label for="journal-search-query" class="hidden-label">検索する言葉</label>
      <input
        id="journal-search-query"
        ref="queryInput"
        v-model="query"
        class="query"
        autocomplete="off"
        :aria-controls="hasRows ? listId : undefined"
        :aria-activedescendant="activeRowId"
        @keydown="onQueryKeydown"
      />
      <button v-if="year !== null" type="button" class="b" disabled>年度：{{ year.year }}年<DropdownMark /></button>
      <PeriodSelect v-model="period" />
      <div class="chooser">
        <button ref="emptyListToggle" type="button" class="b" :aria-expanded="isEmptyListOpen" @click="isEmptyListOpen = !isEmptyListOpen">空の欄を探す<DropdownMark /></button>
        <div v-if="isEmptyListOpen" role="listbox" aria-label="空の欄を探す" aria-multiselectable="true" class="empty-list popup-frame">
          <div
            v-for="field in EMPTY_FIELDS"
            :key="field"
            role="option"
            tabindex="0"
            class="empty-option"
            :aria-selected="emptyFields.includes(field)"
            @click="toggleEmptyField(field)"
            @keydown.enter.prevent="toggleEmptyField(field)"
            @keydown.space.prevent="toggleEmptyField(field)"
          >
            {{ EMPTY_FIELD_NAMES[field] }}
          </div>
        </div>
      </div>
    </div>

    <div class="conditions">
      <span class="m">読み取った条件：</span>
      <span v-for="chip in chips" :key="chip.key" class="chip">
        {{ chip.label }}<button type="button" class="remove-mark" :aria-label="`${chip.label}を外す`" @click="chip.remove()">×</button>
      </span>
      <span class="m hint">勘定科目・補助科目・摘要・金額・日付・番号のどれでも探せます。</span>
    </div>

    <template v-if="result !== null && year !== null">
      <p v-if="result.rows.length === 0" class="no-result">条件に合う仕訳はありません</p>
      <BookTable v-else :columns="COLUMNS">
        <div :id="listId" role="listbox" aria-label="条件に合う仕訳">
          <div
            v-for="(row, index) in result.rows"
            :id="rowId(index)"
            :key="`${row.voucherId}-${row.lineNo}`"
            role="option"
            class="r book-row result-row open-row"
            :class="{ selected: index === selectedIndex }"
            :aria-selected="index === selectedIndex"
            @click="isTextSelectionClick($event) || openRow(row)"
          >
            <div>{{ year.year }}年</div>
            <div>
              <template v-if="row.date !== null">{{ formatMonthSlashDay(row.date) }}</template>
              <span v-else class="m">（空）</span>
            </div>
            <div v-for="side in [row.debit, row.credit]" :key="side === row.debit ? 'debit' : 'credit'">
              <span v-if="side === null" class="m">（空）</span>
              <template v-else-if="side.subAccountName === null && isSubAccountEmptySearched">{{ side.accountName }} / <span class="m">（空）</span></template>
              <template v-else>{{ sideName(side) }}</template>
            </div>
            <!-- 入力途中の行は、摘要が長くても印が見えるよう、摘要の文字だけを縮める -->
            <div :class="{ 'draft-text': row.isDraft }">
              <span v-if="row.text.trim() !== ''" class="text-body">{{ row.text }}</span>
              <span v-else class="m">（空）</span>
              <span v-if="row.isDraft" class="tag">入力途中</span>
            </div>
            <div class="n">
              <!-- 金額の欄を選んでいる間に出る行は、どれも金額が空の側を持つので、「（空）」を出す -->
              <span v-if="isAmountEmptySearched || row.amount === null" class="m">（空）</span>
              <template v-else>{{ formatAmount(row.amount) }}</template>
            </div>
            <div>{{ SCREEN_NAMES[row.kind] }}</div>
          </div>
        </div>
        <div class="r book-row totals">
          <div></div>
          <div></div>
          <div class="m">{{ result.count }}件</div>
          <div></div>
          <div></div>
          <div class="n total">{{ formatAmount(result.total) }}</div>
          <div></div>
        </div>
      </BookTable>
    </template>

    <div class="keys">
      <span><span class="k">{{ keyLabel('↑') }}</span> <span class="k">{{ keyLabel('↓') }}</span> 行を選ぶ</span>
      <span><span class="k">{{ keyLabel('return') }}</span> 入力した画面で開く</span>
      <span><span class="k">{{ keyLabel('esc') }}</span> 元の画面へ</span>
    </div>
  </div>
</template>

<style scoped>
.top {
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
.hidden-label {
  position: absolute;
  left: -9999px;
}
.query {
  flex: 1 1 200px;
  max-width: 420px;
  font: inherit;
  padding: 7px 10px;
  border: 2px solid var(--sky-dark);
  border-radius: var(--field-radius);
}
.chooser {
  position: relative;
}
.empty-list {
  position: absolute;
  z-index: 4;
  top: calc(100% + 4px);
  left: 0;
  min-width: 100%;
  overflow: hidden;
  color: var(--gray-text);
  font-size: 13px;
}
.empty-option {
  padding: 6px 10px;
  white-space: nowrap;
  cursor: pointer;
}
.empty-option[aria-selected='true'] {
  background: var(--sky-pale);
}
.conditions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 10px;
  align-items: center;
}
.chip {
  background: var(--purple-pale);
  color: var(--purple-text);
  border-radius: 6px;
  padding: 3px 9px;
}
.hint {
  font-size: 12px;
}
.no-result {
  margin: 0;
}
.result-row.selected {
  background: var(--sky-pale);
}
.draft-text {
  display: flex;
  align-items: center;
  gap: 4px;
}
.draft-text .text-body {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.draft-text .tag {
  flex: none;
}
.tag {
  display: inline-block;
  background: var(--gray-hover);
  color: var(--gray-heading);
  border-radius: 4px;
  padding: 0 6px;
  font-size: 11px;
  line-height: 18px;
}
.totals {
  background: var(--gray-totals);
  border-bottom: 0;
}
.total {
  font-weight: 700;
}
.keys {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  margin-top: 10px;
  font-size: 12px;
  color: var(--gray-heading);
}
</style>
