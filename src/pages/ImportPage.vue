<script setup lang="ts">
// データの取り込み（要件定義.md 7章、docs/design/Import.dc.html）。
// 取り込み元を選び、RingoKeiriTien の帳簿ファイル（.tien）・仕訳日記帳から書き出したテキストか、ほかの会計ソフトの仕訳の CSV を選び、中身を確かめてから、開いている年度に取り込む。
// 段階は「ファイルを選ぶ → 中身を確かめる → 取り込む」。仕訳の CSV のときだけ、間に「列を選ぶ」が入る（形の分かる CSV は、列を選ばずに通る）。
// 取り込み元・段階・読み取り・列の選択・当て先は importFlow、判定は core、帳簿の置き換えと保存・取り消しは store が受け持つ。
// この画面は、その結果を並べるだけ。確定済みの年度では、段階を出さない。
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { CSV_COLUMN_KEYS, isRequiredCsvColumn } from '@core/io'
import type { CsvColumnKey } from '@core/io'
import { CATEGORIES, formLineChoices, formLineName, statementOfTotal } from '@core/model'
import type { CategoryKey, FormLineKey } from '@core/model'
import ChoiceSwitch from '../components/ChoiceSwitch.vue'
import ErrorNotice from '../components/ErrorNotice.vue'
import { formatAmount } from '../components/format'
import { ASSET_SKIP_REASONS, SOURCE_KIND_NAMES, comparedSourceLabel, importAccountRejectionMessage, importCheckRows, trialBalanceMatchedText } from '../components/importMessages'
import { vKanaInput } from '../components/kanaInput'
import { isComposingKey, undoRedoKey } from '../components/keyboard'
import { useAppContext } from '../stores/appContext'
import type { ImportNameDraft } from '../stores/importFlow'

const { store, session } = useAppContext()
const flow = session.pageState.importFlow

const year = computed(() => {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
})

const isClosed = computed(() => year.value.status === 'closed')

// 取り込み元。銀行・カードの明細は、押せない見た目で残す
const sourceChoices = computed(() => [
  { label: 'RingoKeiriTien', value: 'ringo', isDisabled: stage.value === 'importing' },
  { label: 'ほかの会計ソフト（仕訳の CSV）', value: 'csv', isDisabled: stage.value === 'importing' },
  { label: '銀行・カードの明細（CSV）', value: 'bank', isDisabled: true },
] as const)
const HEADER_CHOICES = [
  { value: 'present', label: 'ある' },
  { value: 'absent', label: 'ない' },
] as const
const csvHeader = computed(() => flow.csvHasHeader.value === null ? 'undecided' : flow.csvHasHeader.value ? 'present' : 'absent')

const isCsvSource = computed(() => flow.sourceKind.value === 'csv')

// 段階の名前。仕訳の CSV のときだけ「列を選ぶ」が入る
const stepLabels = computed(() => (isCsvSource.value ? ['ファイルを選ぶ', '列を選ぶ', '中身を確かめる', '取り込む'] : ['ファイルを選ぶ', '中身を確かめる', '取り込む']))

// 取り込んだあとの判定（取り込みを取り消していない間だけある）。取り込みの保存が終わるまでと、取り込み元を選び直したあとは、出さない
const imported = computed(() => flow.shownResult.value)

// 画面に出す段階。取り込んだあとは done
const stage = computed(() => (imported.value === null ? flow.phase.value : 'done'))

// 段階の並びでの、今の位置（0から）。取り込んだあとは、全部が済み
const currentStep = computed(() => {
  const labels = stepLabels.value
  const check = labels.indexOf('中身を確かめる')
  const columns = labels.indexOf('列を選ぶ')
  return { pick: 0, reading: flow.isReadingColumns.value ? columns : 0, columns, check, importing: check + 1, done: labels.length }[stage.value]
})

// 「列を選ぶ」の表の、帳簿の項目の名前（docs/design/Import.dc.html）
const COLUMN_ITEM_NAMES: Readonly<Record<CsvColumnKey, string>> = {
  voucherNo: '伝票番号',
  date: '日付',
  debitAccount: '借方の勘定科目',
  debitSubAccount: '借方の補助科目',
  debitAmount: '借方の金額',
  creditAccount: '貸方の勘定科目',
  creditSubAccount: '貸方の補助科目',
  creditAmount: '貸方の金額',
  text: '摘要',
  closing: '決算整理の印',
}

const AMOUNT_COLUMN_KEYS: ReadonlySet<CsvColumnKey> = new Set(['debitAmount', 'creditAmount'])

// 「列を選ぶ」の表の行。firstValue は、選んだ列の、CSV の1件目の値（列を選んでいない・値が空なら「—」。数字だけの金額は、3桁ごとに区切る）
const columnRows = computed(() => {
  const table = flow.csvTable.value
  const columns = flow.csvColumns.value
  if (table === null || columns === null) return []
  return CSV_COLUMN_KEYS.map((key) => {
    const index = columns[key]
    const value = index === null ? '' : (table.rows[0]?.fields[index] ?? '')
    const shown = AMOUNT_COLUMN_KEYS.has(key) && /^\d+$/.test(value) ? formatAmount(Number(value)) : value
    return { key, name: COLUMN_ITEM_NAMES[key], index, isRequired: isRequiredCsvColumn(key), firstValue: shown === '' ? '—' : shown }
  })
})

function onColumnChange(key: CsvColumnKey, event: Event): void {
  const value = selectedValue(event)
  flow.chooseColumn(key, value === '' ? null : Number(value))
}

// 取り込んだあとの、試算表の合計の文（取り込み元に合わせる）
const importedMatchText = computed(() => trialBalanceMatchedText(store.importedSourceType.value === 'tien'))

const checkRows = computed(() => (flow.report.value === null || flow.file.value === null ? [] : importCheckRows(flow.file.value.kind, flow.report.value)))

// 試算表の違い（元の帳簿と違うときだけある）
const balanceDiffs = computed(() => flow.report.value?.stops.flatMap((stop) => (stop.kind === 'trialBalanceMismatch' ? stop.diffs : [])) ?? [])

// 登録しない資産（中身を確かめる段階では今の判定、取り込んだあとは取り込んだときの判定）
const skippedAssets = computed(() => (imported.value ?? flow.report.value)?.assets?.notRegistered ?? [])

const accountById = computed(() => new Map(year.value.accounts.map((account) => [account.id, account])))

const ADDABLE_CATEGORIES = CATEGORIES.filter((category) => category.canAddAccount)

function categoryNameOf(key: CategoryKey): string {
  const found = CATEGORIES.find((category) => category.key === key)
  if (found === undefined) throw new Error(`区分 ${key} が CATEGORIES にない`)
  return found.name
}

// 確定申告の欄を持つ区分か（損益の区分）
function hasFormLine(key: CategoryKey): boolean {
  const found = CATEGORIES.find((category) => category.key === key)
  return found !== undefined && statementOfTotal(found.total) === 'incomeStatement'
}

// 「どうするか」のプルダウンの値。決めていなければ空、新しく作るなら create、今ある勘定科目に入れるなら、その ID
const CREATE_VALUE = 'create'

function targetValue(draft: ImportNameDraft): string {
  if (draft.mode === 'create') return CREATE_VALUE
  return draft.mode === 'existing' && draft.accountId !== null ? draft.accountId : ''
}

// 「帳簿に無い勘定科目」の表の行。notice は、「確認」の札の横に出す理由（決まっていなければ空の文字、作れないときは理由。札を出さない行は null）
const nameRows = computed(() =>
  flow.nameRows.value.map((row) => {
    const draft = flow.drafts.value.get(row.name)
    if (draft === undefined) throw new Error(`「帳簿に無い勘定科目」の表の行の内容が無い: ${row.name}`)
    const stop = flow.report.value?.stops.find((item) => (item.kind === 'undecidedAccount' || item.kind === 'accountRejected') && item.name === row.name)
    const notice = stop === undefined ? null : stop.kind === 'accountRejected' ? importAccountRejectionMessage(stop.reason) : ''
    const target = draft.mode === 'existing' && draft.accountId !== null ? (accountById.value.get(draft.accountId) ?? null) : null
    return { name: row.name, draft, notice, target }
  }),
)

function selectedValue(event: Event): string {
  return (event.target as HTMLSelectElement).value
}

function onTargetChange(name: string, event: Event): void {
  const value = selectedValue(event)
  if (value === '') flow.chooseTarget(name, null)
  else if (value === CREATE_VALUE) flow.chooseTarget(name, { type: 'create' })
  else flow.chooseTarget(name, { type: 'existing', accountId: value })
}

function onCategoryChange(name: string, event: Event): void {
  const found = ADDABLE_CATEGORIES.find((category) => category.key === selectedValue(event))
  // 一覧に無い値（「選んでください」の空の値）は、区分を選んでいない状態に戻す
  flow.chooseCategory(name, found === undefined ? null : found.key)
}

function onFormLineChange(name: string, category: CategoryKey, event: Event): void {
  const found = formLineChoices(category, null).find((key: FormLineKey) => key === selectedValue(event))
  if (found !== undefined) flow.chooseFormLine(name, found)
}

function onKanaInput(name: string, event: Event): void {
  flow.setKana(name, (event.target as HTMLInputElement).value)
}

// command + Z で取り消し、shift + command + Z でやり直し（取り込みも、取り消しの1回分）。読み取り・取り込みの間は受けない。
// KANA の打ちかけがあるときは、帳簿を変えない。取り消しは打った KANA を戻すだけ、やり直しは何もしない
// （打った文字を消すつもりの取り消しで、帳簿が変わらないように。勘定科目・摘要の画面と同じ）
function onKeydown(event: KeyboardEvent): void {
  if (isComposingKey(event)) return
  const undoRedo = undoRedoKey(event)
  if (undoRedo === null || !store.canEditLedger.value || flow.phase.value === 'reading' || flow.phase.value === 'importing') return
  event.preventDefault()
  if (flow.hasTypedKana.value) {
    if (undoRedo === 'undo') flow.discardTypedKana()
    return
  }
  if (undoRedo === 'redo') store.redo()
  else store.undo()
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="mw import-page">
    <div class="head">
      <h1 class="page-title">データの取り込み</h1>
      <span class="m">ほかのソフトの帳簿や明細を、この年度に取り込みます。</span>
    </div>
    <p v-if="isClosed" class="text">確定済みの年度には取り込めません。確定を解除してから取り込めます。</p>
    <template v-else-if="store.canEditLedger.value">
      <div class="source">
        <span>取り込み元</span>
        <ChoiceSwitch
          :model-value="flow.sourceKind.value"
          :choices="sourceChoices"
          label="取り込み元"
          wrap-connected
          @choose="value => value !== 'bank' && flow.chooseSource(value)"
        />
      </div>
      <ol class="step-list steps">
        <li
          v-for="(label, index) in stepLabels"
          :key="label"
          class="step-item"
          :class="{ 'is-done': index < currentStep, 'is-current': index === currentStep }"
          :aria-current="index === currentStep ? 'step' : undefined"
        >
          <span class="step-dot">{{ index < currentStep ? '✓' : index + 1 }}</span>
          {{ label }}
        </li>
      </ol>
      <div class="layout">
        <div class="main-column">
          <ErrorNotice :message="stage === 'pick' || stage === 'columns' ? flow.rejection.value : null" />
          <div class="card">
            <!-- 取り込んだあと -->
            <div v-if="stage === 'done'" class="card-note">
              <p class="text"><b>取り込みました。</b></p>
              <p class="text">試算表の合計 <span class="ok-mark" aria-hidden="true">✓</span>{{ importedMatchText }}</p>
            </div>

            <!-- ファイルを選ぶ -->
            <div v-else-if="stage === 'pick'" class="card-note">
              <p v-if="isCsvSource" class="text">ほかの会計ソフトから書き出した、仕訳の CSV を選びます。</p>
              <p v-else class="text">RingoKeiriTien の帳簿ファイル（.tien）か、仕訳日記帳から書き出したテキストを選びます。</p>
            </div>

            <!-- 読み取っている -->
            <div v-else-if="stage === 'reading'" class="card-bar">
              <b>{{ flow.file.value?.name }}</b>
              <span class="m" role="status">読み取っています</span>
              <span class="spacer"></span>
              <button type="button" class="b" @click="flow.cancel()">やめる</button>
            </div>

            <!-- 列を選ぶ（形の分からない CSV のときだけ） -->
            <template v-else-if="stage === 'columns'">
              <div class="card-bar is-top">
                <b>{{ flow.file.value?.name }}</b>
                <span v-if="flow.file.value !== null" class="m">{{ SOURCE_KIND_NAMES[flow.file.value.kind] }}</span>
                <span class="spacer"></span>
                <button type="button" class="b" @click="flow.pickFile()">別のファイルにする</button>
              </div>
              <div class="section">
                <p class="text">帳簿の項目ごとに、CSV のどの列を使うかを選んでください。見出しの行があるかないかと、日付、借方・貸方の勘定科目と金額は、選ばないと先へ進めません。</p>
                <div class="header-choice">
                  <span>見出しの行</span>
                  <ChoiceSwitch
                    :model-value="csvHeader"
                    :choices="HEADER_CHOICES"
                    label="見出しの行"
                    wrap-connected
                    @update:model-value="value => flow.chooseCsvHeader(value === 'present')"
                  />
                </div>
              </div>
              <div class="table">
                <div class="column-rows">
                  <div class="r h">
                    <div>帳簿の項目</div>
                    <div>CSV の列</div>
                    <div>1件目の値</div>
                  </div>
                  <div v-for="row in columnRows" :key="row.key" class="r">
                    <div>{{ row.name }}</div>
                    <div class="wrap-cell">
                      <select class="cell-select" :aria-label="`${row.name}の列`" :value="row.index ?? ''" @change="onColumnChange(row.key, $event)">
                        <option value="">{{ row.isRequired ? '選んでください' : '使わない' }}</option>
                        <option v-for="(name, index) in flow.csvTable.value?.columnNames" :key="index" :value="index">{{ name }}</option>
                      </select>
                    </div>
                    <div class="wrap-cell">{{ row.firstValue }}</div>
                  </div>
                </div>
              </div>
            </template>

            <!-- 中身を確かめる・取り込んでいる -->
            <template v-else>
              <div class="card-bar is-top">
                <b>{{ flow.file.value?.name }}</b>
                <span v-if="flow.file.value !== null" class="m">{{ SOURCE_KIND_NAMES[flow.file.value.kind] }}</span>
                <span class="spacer"></span>
                <button type="button" class="b" :disabled="stage === 'importing'" @click="flow.pickFile()">別のファイルにする</button>
              </div>
              <div class="table">
                <div class="check-rows">
                  <div class="r h">
                    <div>読み取ったもの</div>
                    <div class="n">件数</div>
                    <div>確かめた結果</div>
                  </div>
                  <div v-for="row in checkRows" :key="row.key" class="r">
                    <div>{{ row.name }}</div>
                    <div class="n">{{ row.count === null ? '' : formatAmount(row.count) }}</div>
                    <div class="wrap-cell">
                      <span v-if="row.status === 'check'" class="check-tag">確認</span>
                      <span v-else-if="row.status === 'ok'" class="ok-mark" aria-hidden="true">✓</span>
                      <template v-for="(text, index) in row.texts" :key="index"><br v-if="index > 0" />{{ text }}</template>
                    </div>
                  </div>
                </div>
              </div>

              <div v-if="balanceDiffs.length > 0" class="section">
                <div class="table">
                  <div class="diff-rows">
                    <div class="r h">
                      <div>勘定科目</div>
                      <div class="n">{{ flow.file.value === null ? '' : comparedSourceLabel(flow.file.value.kind) }}</div>
                      <div class="n">取り込んだあと</div>
                      <div class="n">差額</div>
                    </div>
                    <div v-for="diff in balanceDiffs" :key="diff.accountId" class="r">
                      <div>{{ diff.accountName }}</div>
                      <div class="n">{{ formatAmount(diff.source) }}</div>
                      <div class="n">{{ formatAmount(diff.imported) }}</div>
                      <div class="n">{{ formatAmount(diff.difference) }}</div>
                    </div>
                  </div>
                </div>
              </div>

              <div v-if="nameRows.length > 0" class="section">
                <p class="text">帳簿に無い勘定科目を、すべて決めてください。</p>
                <div class="table">
                  <div class="name-rows">
                    <div class="r h">
                      <div>取り込む名前</div>
                      <div>どうするか</div>
                      <div>区分</div>
                      <div>KANA（入力用）</div>
                      <div>確定申告の欄（任意）</div>
                    </div>
                    <div v-for="row in nameRows" :key="row.name" class="r">
                      <div>{{ row.name }}</div>
                      <div class="wrap-cell">
                        <select class="cell-select" :aria-label="`${row.name}をどうするか`" :value="targetValue(row.draft)" :disabled="stage === 'importing'" @change="onTargetChange(row.name, $event)">
                          <option value="">選んでください</option>
                          <option :value="CREATE_VALUE">新しく作る</option>
                          <option v-for="account in year.accounts" :key="account.id" :value="account.id">{{ account.name }}</option>
                        </select>
                        <div v-if="row.notice !== null" class="notice"><span class="check-tag">確認</span>{{ row.notice }}</div>
                      </div>
                      <div class="wrap-cell">
                        <select
                          v-if="row.draft.mode === 'create'"
                          class="cell-select"
                          :aria-label="`${row.name}の区分`"
                          :value="row.draft.category ?? ''"
                          :disabled="stage === 'importing'"
                          @change="onCategoryChange(row.name, $event)"
                        >
                          <option value="">選んでください</option>
                          <option v-for="category in ADDABLE_CATEGORIES" :key="category.key" :value="category.key">{{ category.name }}</option>
                        </select>
                        <template v-else-if="row.target !== null">{{ categoryNameOf(row.target.category) }}</template>
                      </div>
                      <div class="wrap-cell">
                        <input
                          v-if="row.draft.mode === 'create'"
                          v-kana-input
                          type="text"
                          class="cell-input"
                          :aria-label="`${row.name}の KANA`"
                          :value="row.draft.kana"
                          :disabled="stage === 'importing'"
                          @input="onKanaInput(row.name, $event)"
                        />
                        <template v-else-if="row.target !== null">{{ row.target.kana }}</template>
                      </div>
                      <div class="wrap-cell">
                        <select
                          v-if="row.draft.mode === 'create' && row.draft.category !== null && hasFormLine(row.draft.category)"
                          class="cell-select"
                          :aria-label="`${row.name}の確定申告の欄`"
                          :value="row.draft.formLine ?? ''"
                          :disabled="stage === 'importing'"
                          @change="onFormLineChange(row.name, row.draft.category, $event)"
                        >
                          <option v-for="key in formLineChoices(row.draft.category, null)" :key="key" :value="key">{{ formLineName(key, year.filing) }}</option>
                        </select>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </template>

            <!-- 登録しない資産（中身を確かめる段階と、取り込んだあと） -->
            <div v-if="skippedAssets.length > 0" class="section">
              <p class="text">次の資産は、資産管理台帳に登録しません。減価償却の仕訳は、元の帳簿のまま取り込みます。</p>
              <div class="table">
                <div class="asset-rows">
                  <div class="r h">
                    <div>資産の名前</div>
                    <div>登録しない理由</div>
                  </div>
                  <div v-for="(asset, index) in skippedAssets" :key="index" class="r">
                    <div>{{ asset.source.name }}</div>
                    <div class="wrap-cell">{{ ASSET_SKIP_REASONS[asset.reason] }}</div>
                  </div>
                </div>
              </div>
            </div>

            <div v-if="stage === 'done'" class="card-bar is-end">
              <button type="button" class="b" :disabled="!store.canUndoImport.value" @click="store.undoImport()">取り込みを取り消す</button>
              <button type="button" class="b execute" @click="session.navigate('trialBalance')">合計残高試算表を見る</button>
            </div>
            <div v-else-if="stage === 'pick'" class="card-bar is-end">
              <button type="button" class="b execute" @click="flow.pickFile()">ファイルを選ぶ</button>
            </div>
            <div v-else-if="stage === 'columns'" class="card-bar is-end">
              <button type="button" class="b" @click="flow.cancel()">やめる</button>
              <button type="button" class="b execute" :disabled="!flow.canReadColumns.value" @click="flow.readColumns()">中身を確かめる</button>
            </div>
            <template v-else-if="stage !== 'reading'">
              <div class="failure">
                <ErrorNotice :message="flow.failure.value" />
              </div>
              <div class="card-bar is-end">
                <span v-if="stage === 'importing'" class="m" role="status">取り込んでいます</span>
                <button type="button" class="b" :disabled="stage === 'importing'" @click="flow.cancel()">やめる</button>
                <button type="button" class="b execute" :disabled="!flow.canImport.value" @click="session.importData()">{{ year.year }}年として取り込む</button>
              </div>
            </template>
          </div>
        </div>

        <aside class="card card-note side">
          <b>取り込める形</b>
          <ul v-if="isCsvSource">
            <li>弥生会計の形の仕訳の CSV（freee から弥生会計の形で書き出したものを含む）</li>
            <li>マネーフォワードの仕訳帳の CSV</li>
            <li>そのほかの仕訳の CSV（列を選んで読む）</li>
            <li>文字コードは、UTF-8 か Shift_JIS です。</li>
          </ul>
          <ul v-else>
            <li>RingoKeiriTien の帳簿ファイル（.tien）</li>
            <li>RingoKeiriTien のテキスト書き出し（Shift_JIS）</li>
          </ul>
          <b>取り込みの決まり</b>
          <ul>
            <li>元のファイルは書き換えません。</li>
            <template v-if="isCsvSource">
              <li>税区分・部門・取引先は取り込みません。</li>
              <li>開始残高は CSV に入っていません。いちばん古い年度は勘定科目の画面で入れ、次の年度からは前の年の繰越で入ります。</li>
            </template>
            <li v-else>取り込んだあと、試算表の合計を元の帳簿と比べて表示します。</li>
            <li>合わない点があれば、取り込む前にここで知らせます。</li>
            <li>取り込みは丸ごと取り消せます。</li>
          </ul>
        </aside>
      </div>
    </template>
  </div>
</template>

<style scoped>
/* 並べ方と幅だけを書く。色・枠・文字の形は、共通のスタイル（base.css）のもの */
:global(main:has(> .import-page)) {
  container: import-page / inline-size;
  scrollbar-gutter: stable;
}
/* 段階ごとの中身で、表の幅と枠の場所が変わらないようにする。 */
.import-page:has(> .layout) {
  max-width: none;
}
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-height: 34px;
  margin-bottom: 10px;
}
.source {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}
.header-choice {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}
.steps {
  margin-bottom: 12px;
}
.layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  align-items: flex-start;
}
@container import-page (width >= 1092px) {
  .layout {
    grid-template-columns: minmax(0, 1fr) 260px;
  }
}
.main-column > .card {
  max-width: none;
}
.side {
  max-width: 340px;
  min-width: 0;
}
.spacer {
  flex: 1;
}
.text {
  margin: 0;
}
.text + .text {
  margin-top: 6px;
}
.section {
  --section-inset: 12px;
  padding: 12px var(--section-inset) 0;
}
.section > .text {
  margin-bottom: 8px;
}
.failure {
  padding: 10px 12px 0;
}
.notice {
  margin-top: 4px;
}
.table {
  overflow-x: auto;
}
.check-rows {
  min-width: 480px;
}
.check-rows > .r {
  grid-template-columns: minmax(150px, 213px) 110px minmax(200px, 1fr);
}
.diff-rows {
  min-width: 480px;
}
.diff-rows > .r {
  grid-template-columns: minmax(150px, 1fr) 120px 120px 120px;
}
.column-rows {
  min-width: 440px;
}
.column-rows > .r {
  grid-template-columns: minmax(120px, 160px) minmax(170px, 220px) minmax(140px, 240px);
}
.name-rows {
  /* 820px の列に収まるよう、カードの枠と表の両側の余白を引く。 */
  min-width: calc(820px - 2 * (1px + var(--section-inset)));
}
.name-rows > .r {
  grid-template-columns: minmax(130px, 1fr) minmax(160px, 200px) minmax(170px, 250px) minmax(100px, 130px) minmax(170px, 230px);
}
.asset-rows {
  min-width: 480px;
}
.asset-rows > .r {
  grid-template-columns: minmax(150px, 240px) minmax(240px, 1fr);
}
</style>
