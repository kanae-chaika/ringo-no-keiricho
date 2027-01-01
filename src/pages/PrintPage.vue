<script setup lang="ts">
// 印刷・PDF の画面（要件定義.md 5.9「印刷・PDF」、docs/design/Print.dc.html）。仕訳日記帳・総勘定元帳・補助元帳・補助残高一覧表・合計残高試算表・年間推移試算表・訂正・削除の履歴・事務手続の書類・使い方から開く。
// ヘッダーと左のメニューの無い、ウインドウ全体の画面。左に設定、右に紙の見本（1ページずつ）。設定を変えると、見本がその場で変わる。
// 紙のページの分け方: 見えない入れ物に全部の行を紙の幅で並べて、行の高さと本文の高さを測り、core の splitIntoPages で分ける。
// 本文より高い書類の段落は、折り返した行の始まりを測って行ごとに分けてから渡す（段落の途中の行と行の間でページを分けられるようにする）。
// 見本・印刷・PDF は、同じ紙の部品（PrintSheet）と同じページの分け方を使う。印刷と PDF は、印刷用の CSS で紙のページだけを出す。
// この画面は帳簿を変えない。設定は保存しない。帳簿を開き直したとき・切り替えたときは、この画面を閉じる（前の帳簿の紙と札を残さない）。
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { zoomFactor } from '@core/input'
import { pdfFileName } from '@core/io'
import type { PdfFileTarget, TrialBalanceReport } from '@core/io'
import {
  ALL_SUB_ACCOUNT_ACCOUNTS_NAME,
  buildTrialBalance,
  buildYearlyTrend,
  formatProcedureDate,
  historyPrintPeriodLine,
  listGeneralLedgerAccounts,
  listJournalAccountChoices,
  listSubAccountBalanceAccounts,
  printPeriodLine,
  isParagraphSplitAtLines,
  splitIntoPages,
  splitTextAtLineStarts,
} from '@core/ledger'
import type { JournalAccountChoice, JournalOrder, Period, PrintPageSlice, TrialBalance } from '@core/ledger'
import type { Statement } from '@core/model'
import ExportFailure from '../components/ExportFailure.vue'
import OpeningBalanceNotice from '../components/OpeningBalanceNotice.vue'
import PrintSheet from '../components/PrintSheet.vue'
import StepMark from '../components/StepMark.vue'
import MonthRangeSelect, { INITIAL_MONTH_RANGE } from '../components/MonthRangeSelect.vue'
import { periodName } from '../components/format'
import { FORM_LINE_OPTIONS, INCOME_STATEMENT_LAYOUTS, STATEMENTS } from '../components/statementChoices'
import { historyKey, isComposingKey, keyLabel } from '../components/keyboard'
import {
  formLinePaper,
  historyPaper,
  journalPaper,
  ledgerCarryRow,
  ledgerPaper,
  proceduresPaper,
  subAccountBalancesPaper,
  subsidiaryLedgerPaper,
  trialBalancePaper,
  usagePaper,
  yearlyTrendPapers,
} from '../components/printPaper'
import type { Paper, PaperItem } from '../components/printPaper'
import type { PaperOrientation } from '../storage/types'
import AllocationOutputNotice from '../components/AllocationOutputNotice.vue'
import { useAllocationOutputGuard } from '../components/allocationOutput'
import type { OutputKind } from '../components/allocationAlerts'
import { useAppContext } from '../stores/appContext'
import type { PrintRequest } from '../stores/appSession'
import type { TrialBalanceLayout } from '../stores/pageState'
import { describeOutputFailure } from '../stores/errorText'
import { pageNameOf } from '../stores/pages'
import type { PageId } from '../stores/pages'

const { store, session } = useAppContext()

// 開いたときの指定。開いている間は変わらない（閉じると、この画面ごと無くなる）
function openedRequest(): PrintRequest {
  const opened = session.printRequest.value
  if (opened === null) throw new Error('印刷の画面の指定が無い')
  return opened
}
const request = openedRequest()

// 帳票ごとの、戻る先の画面と、見出しの帳票の名前（総勘定元帳と補助元帳は、同じ画面から開く）
const REPORTS = {
  journal: { page: 'journal', name: '仕訳日記帳' },
  ledger: { page: 'generalLedger', name: '総勘定元帳' },
  subsidiaryLedger: { page: 'generalLedger', name: '補助元帳' },
  subAccountBalances: { page: 'subAccountBalances', name: '補助残高一覧表' },
  trialBalance: { page: 'trialBalance', name: '合計残高試算表' },
  yearlyTrend: { page: 'yearlyTrend', name: '年間推移試算表' },
  history: { page: 'revisionHistory', name: '訂正・削除の履歴' },
  procedures: { page: 'procedures', name: '事務手続の書類' },
  usage: { page: 'usage', name: '使い方' },
} as const satisfies Record<PrintRequest['type'], { page: PageId; name: string }>

const PAPERS: { value: PaperOrientation; label: string }[] = [
  { value: 'portrait', label: 'A4 縦' },
  { value: 'landscape', label: 'A4 横' },
]

const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1)
const PERIODS: Period[] = [{ type: 'all' }, ...MONTHS.map((month): Period => ({ type: 'month', month })), { type: 'closing' }, INITIAL_MONTH_RANGE]

// 期間の選択肢の値（select の value）
function periodValueOf(item: Period): string {
  return item.type === 'month' ? String(item.month) : item.type
}

const ids = { report: useId(), layout: useId(), period: useId(), account: useId(), order: useId(), paper: useId(), procedure: useId() }

// 合計残高試算表・年間推移試算表の「出すもの」（order Q6）。「両方」は、貸借対照表のページの後ろに損益計算書のページを続ける
type TrialBalancePrintReport = Statement | 'both'
const TRIAL_BALANCE_REPORTS: readonly { value: TrialBalancePrintReport; label: string }[] = [...STATEMENTS, { value: 'both', label: '両方' }]

// 紙の左上の帳票の名前と紙の組。年間推移の続きの月は、同じ行の範囲で分ける
type PaperSection = { title: string | null; paper: Paper; isColumnContinuation?: boolean }

const report = REPORTS[request.type]
const backName = pageNameOf(report.page)
// 帳票（表）の紙か。事務手続の書類と使い方は表でなく、帳票の名前・事業所の名前・期間の行と「用紙」を出さない（用紙は A4 縦だけ）
const isTable = request.type !== 'procedures' && request.type !== 'usage'
// 左の設定に「期間」を出す帳票か（訂正・削除の履歴は、画面の条件のまま出す）
const hasPeriodSetting = 'period' in request

// 帳票の種類ごとの、按分一括の仕訳の扱い（要件定義.md 5.5）。
//   statement: 確定する前と確定を解除している間は、今の時点の按分の金額を入れた年度で紙を作る
//   book: 帳簿のまま出す。どちらも、出力の前に知らせる。訂正・削除の履歴・事務手続の書類・使い方は、按分に関わらない
const OUTPUT_KINDS: Partial<Record<PrintRequest['type'], OutputKind>> = {
  journal: 'book',
  ledger: 'book',
  subsidiaryLedger: 'book',
  subAccountBalances: 'statement',
  trialBalance: 'statement',
  yearlyTrend: 'statement',
}
const outputKind = OUTPUT_KINDS[request.type]
const guard = useAllocationOutputGuard(outputKind ?? 'statement')

// 保存・印刷の前に、按分の知らせが要る帳票だけ知らせる
async function guarded(action: () => Promise<void>): Promise<void> {
  if (outputKind === undefined) await action()
  else await guard.request(action)
}

const year = computed(() => {
  const opened = outputKind === 'statement' ? store.statementYear.value : store.year.value
  if (opened === null) throw new Error('帳簿を開いていない')
  return opened
})
const office = computed(() => {
  if (store.office.value === null) throw new Error('帳簿を開いていない')
  return store.office.value
})

// 左の設定。最初の値は、帳票の画面で選んでいた値
const period = ref<Period>('period' in request ? request.period : { type: 'all' })
const trialBalanceReport = ref<TrialBalancePrintReport>('statement' in request ? request.statement : 'balanceSheet')
const chosenLayout = ref<TrialBalanceLayout>(request.type === 'trialBalance' ? request.layout : 'account')
const isLayoutShown = computed(() => request.type === 'trialBalance' && trialBalanceReport.value !== 'balanceSheet')
const isFormLineShown = computed(() => isLayoutShown.value && chosenLayout.value === 'formLine')
const isInactiveHidden = ref(request.type === 'trialBalance' ? request.isInactiveHidden : true)
const trialBalanceOptions = computed(() => (isFormLineShown.value ? FORM_LINE_OPTIONS : { period: period.value, isInactiveHidden: isInactiveHidden.value }))
const journalAccount = shallowRef<JournalAccountChoice | null>(request.type === 'journal' ? request.account : null)
const ledgerAccount = shallowRef<JournalAccountChoice | null>(request.type === 'ledger' ? request.account : null)
// 補助残高一覧表の勘定科目（null は「補助科目があるものすべて」）
const balancesAccount = shallowRef<JournalAccountChoice | null>(request.type === 'subAccountBalances' ? request.account : null)
const order = ref<JournalOrder>(request.type === 'journal' ? request.order : 'date')
const orientation = ref<PaperOrientation>(request.type === 'yearlyTrend' ? 'landscape' : 'portrait')
const procedureIndex = ref(request.type === 'procedures' ? Math.max(0, office.value.procedures.findIndex((item) => item.from === request.from)) : 0)
// 入れるもの。事務手続の書類は、ページ番号も初めはオフ
const isOfficeShown = ref(isTable)
const isPageNumberShown = ref(request.type !== 'procedures')
const isPrintedDateShown = ref(false)
// 印刷日。印刷した日を入れたとき・印刷と保存の前に読み直す
const today = ref(session.today())

// 保存・印刷できなかったときの札。保存・印刷を始めるたびに消す
type PrintFailureKind = 'pdf' | 'print'
const failure = shallowRef<{ kind: PrintFailureKind; reason: string } | null>(null)
let isBusy = false

const periodValue = computed({
  get: () => periodValueOf(period.value),
  set: (value: string) => {
    const next = PERIODS.find((item) => periodValueOf(item) === value)
    if (next === undefined) throw new Error(`期間の選択肢に無い値: ${value}`)
    period.value = next
  },
})

// 勘定科目の選択肢。一覧に無い勘定科目を選んでいても（期間を変えたとき・画面で探して選んだとき）、選んだままにする。並びは年度の勘定科目の順
function choicesWith(listed: readonly JournalAccountChoice[], chosen: JournalAccountChoice | null): JournalAccountChoice[] {
  const shown = new Set(listed.map((item) => item.accountId))
  if (chosen !== null) shown.add(chosen.accountId)
  return year.value.accounts.filter((account) => shown.has(account.id)).map((account) => ({ accountId: account.id, accountName: account.name }))
}

const journalChoices = computed(() => choicesWith(listJournalAccountChoices(year.value, period.value), journalAccount.value))
const ledgerChoices = computed(() => choicesWith(listGeneralLedgerAccounts(year.value, period.value), ledgerAccount.value))
// 補助残高一覧表は、補助科目のある勘定科目（期間に左右されない）
const balancesChoices = computed(() => listSubAccountBalanceAccounts(year.value))

// 仕訳日記帳の勘定科目（'' は「すべて」）と、総勘定元帳の勘定科目、補助残高一覧表の勘定科目（'' は「補助科目があるものすべて」）
function choiceOf(choices: readonly JournalAccountChoice[], accountId: string): JournalAccountChoice {
  const choice = choices.find((item) => item.accountId === accountId)
  if (choice === undefined) throw new Error(`勘定科目の選択肢に無い値: ${accountId}`)
  return choice
}

const journalAccountValue = computed({
  get: () => journalAccount.value?.accountId ?? '',
  set: (value: string) => {
    journalAccount.value = value === '' ? null : choiceOf(journalChoices.value, value)
  },
})
const balancesAccountValue = computed({
  get: () => balancesAccount.value?.accountId ?? '',
  set: (value: string) => {
    balancesAccount.value = value === '' ? null : choiceOf(balancesChoices.value, value)
  },
})
const ledgerAccountValue = computed({
  get: () => requireLedgerAccount().accountId,
  set: (value: string) => {
    ledgerAccount.value = choiceOf(ledgerChoices.value, value)
  },
})

function requireLedgerAccount(): JournalAccountChoice {
  if (ledgerAccount.value === null) throw new Error('総勘定元帳の勘定科目が無い')
  return ledgerAccount.value
}

// 選んだ紙だけを作り、勘定科目ごとの表の計算は1回だけにする
function trialBalanceSections(): PaperSection[] {
  let trialBalance: TrialBalance | null = null
  const trialBalanceOf = (): TrialBalance => (trialBalance ??= buildTrialBalance(year.value, trialBalanceOptions.value))
  const balanceSheet = (): PaperSection => ({ title: '合計残高試算表（貸借対照表）', paper: trialBalancePaper(trialBalanceOf().balanceSheet) })
  const incomeStatement = (): PaperSection =>
    isFormLineShown.value
      ? { title: '合計残高試算表（損益計算書・確定申告の欄ごと）', paper: formLinePaper(year.value, FORM_LINE_OPTIONS) }
      : { title: '合計残高試算表（損益計算書）', paper: trialBalancePaper(trialBalanceOf().incomeStatement) }
  switch (trialBalanceReport.value) {
    case 'balanceSheet':
      return [balanceSheet()]
    case 'incomeStatement':
      return [incomeStatement()]
    case 'both':
      return [balanceSheet(), incomeStatement()]
  }
}

const sections = computed<PaperSection[]>(() => {
  switch (request.type) {
    case 'journal':
      return [{ title: report.name, paper: journalPaper(year.value, { period: period.value, accountId: journalAccount.value?.accountId ?? null, order: order.value }) }]
    case 'ledger':
      return [{ title: `総勘定元帳（${requireLedgerAccount().accountName}）`, paper: ledgerPaper(year.value, { period: period.value, accountId: requireLedgerAccount().accountId }) }]
    case 'subsidiaryLedger':
      return [
        {
          title: `補助元帳（${request.account.accountName} / ${request.subAccount.name}）`,
          paper: subsidiaryLedgerPaper(year.value, { period: period.value, accountId: request.account.accountId, subAccountId: request.subAccount.subAccountId }),
        },
      ]
    case 'subAccountBalances':
      return [{ title: report.name, paper: subAccountBalancesPaper(year.value, { period: period.value, accountId: balancesAccount.value?.accountId ?? null }) }]
    case 'trialBalance':
      return trialBalanceSections()
    case 'yearlyTrend': {
      const trend = buildYearlyTrend(year.value)
      return STATEMENTS.filter(({ value }) => trialBalanceReport.value === 'both' || trialBalanceReport.value === value).flatMap(({ value, label }) =>
        yearlyTrendPapers(trend, value, orientation.value).map((paper, index) => ({
          title: `${report.name}（${label}）`, paper, isColumnContinuation: index > 0,
        })),
      )
    }
    case 'history':
      return [{ title: report.name, paper: historyPaper(year.value, request.condition) }]
    // 事務手続の書類と使い方は、紙の左上に帳票の名前を出さない
    case 'procedures':
      return [{ title: null, paper: proceduresPaper(office.value.name, office.value.procedures, procedureIndex.value) }]
    case 'usage':
      return [{ title: null, paper: usagePaper(year.value) }]
  }
})

// 紙の期間の行。事務手続の書類と使い方は出さない
const periodLine = computed<string | null>(() => {
  switch (request.type) {
    case 'journal':
      return printPeriodLine(year.value.year, period.value, journalAccount.value?.accountName ?? null)
    case 'ledger':
    case 'subsidiaryLedger':
    case 'subAccountBalances':
    case 'yearlyTrend':
      return printPeriodLine(year.value.year, period.value, null)
    case 'trialBalance':
      return printPeriodLine(year.value.year, trialBalanceOptions.value.period, null)
    case 'history':
      return historyPrintPeriodLine({ year: year.value.year, ...request.condition })
    case 'procedures':
    case 'usage':
      return null
  }
})

// PDF の名前の、合計残高試算表の表（order Q6・Q7）
function trialBalanceFileReport(): TrialBalanceReport | 'both' {
  switch (trialBalanceReport.value) {
    case 'balanceSheet':
      return 'balanceSheet'
    case 'incomeStatement':
      return isFormLineShown.value ? 'incomeStatementByFormLine' : 'incomeStatement'
    case 'both':
      return 'both'
  }
}

const pdfTarget = computed<PdfFileTarget>(() => {
  switch (request.type) {
    case 'journal':
      return { type: 'journal', officeName: office.value.name, year: year.value.year, period: period.value }
    case 'ledger':
      return { type: 'ledger', officeName: office.value.name, year: year.value.year, period: period.value, accountName: requireLedgerAccount().accountName }
    case 'subsidiaryLedger':
      return {
        type: 'subsidiaryLedger',
        officeName: office.value.name,
        year: year.value.year,
        period: period.value,
        accountName: request.account.accountName,
        subAccountName: request.subAccount.name,
      }
    case 'subAccountBalances':
      return { type: 'subAccountBalances', officeName: office.value.name, year: year.value.year, period: period.value }
    case 'trialBalance':
      return { type: 'trialBalance', officeName: office.value.name, year: year.value.year, period: trialBalanceOptions.value.period, report: trialBalanceFileReport() }
    case 'yearlyTrend':
      return { type: 'yearlyTrend', officeName: office.value.name, year: year.value.year, statement: trialBalanceReport.value }
    case 'history':
      return { type: 'history', officeName: office.value.name, year: year.value.year }
    case 'procedures':
      return { type: 'procedures', officeName: office.value.name, year: year.value.year }
    case 'usage':
      return { type: 'usage' }
  }
})

const officeName = computed(() => (isTable && isOfficeShown.value ? office.value.name : null))
const printedDate = computed(() => (isPrintedDateShown.value ? `印刷日 ${formatProcedureDate(today.value)}` : null))

// 測った紙の組と、組ごとの、測って決めた行のまとまり（本文より高い段落は、折り返した行ごとに分けたもの）とページの分け方。
// 紙が変わってから測り直すまでは、組ごとに全部の行を1ページに入れる（前の紙の分け方を使わない）
type MeasuredSection = { groups: PaperItem[][]; heights: number[][]; bodyHeight: number; carryHeight: number }
const measured = shallowRef<{ sections: PaperSection[]; pages: PrintPageItems[] } | null>(null)
const measureArea = useTemplateRef<HTMLElement>('measureArea')

// 1ページ分。section は、紙の組の番号（帳票の名前と列は、その組のもの）
type PrintPageItems = { section: number; items: PaperItem[] }

const pages = computed<PrintPageItems[]>(() => {
  if (measured.value === null || measured.value.sections !== sections.value) {
    return sections.value.map((section, index) => ({ section: index, items: section.paper.groups.flat() }))
  }
  return measured.value.pages
})

// 見本に出しているページ（0から）。ページが減ったときは最後のページ
const pageIndex = ref(0)
const shownIndex = computed(() => Math.min(pageIndex.value, pages.value.length - 1))

// 見本に出しているページの、紙の組
const shownSection = computed(() => sections.value[pages.value[shownIndex.value].section])

function pageNumberOf(index: number): string | null {
  return isPageNumberShown.value ? `${index + 1} / ${pages.value.length}` : null
}

// 折り返した文字の、各行の始まりの位置（1行目の0から）。1文字ずつの位置を測り、前の行より下に出た文字を行の始まりにする
function wrappedLineStarts(row: Element): number[] {
  const node = Array.from(row.childNodes).find((child): child is Text => child.nodeType === Node.TEXT_NODE)
  if (node === undefined) throw new Error('書類の本文の行に文字がありません')
  const range = document.createRange()
  const starts = [0]
  let lineTop: number | null = null
  let index = 0
  while (index < node.data.length) {
    // サロゲートペアの途中では区切らない
    const size = (node.data.codePointAt(index) ?? 0) > 0xffff ? 2 : 1
    range.setStart(node, index)
    range.setEnd(node, index + size)
    const rect = range.getBoundingClientRect()
    // 高さの無い文字（位置を持たない文字）は、行の判定に使わない
    if (rect.height > 0) {
      const isNewLine = lineTop !== null && rect.top - lineTop > rect.height / 2
      if (isNewLine) starts.push(index)
      if (lineTop === null || isNewLine) lineTop = rect.top
    }
    index += size
  }
  return starts
}

// 測った1行を、ページ分けに渡す行にする。1ページに収まらない書類の段落（core の isParagraphSplitAtLines）だけ、
// 折り返した行ごとの段落に分ける（高さは行の数で等分）。headingHeight は、節の見出しのすぐ後ろの段落なら見出しの高さ、ほかは0。
// ほかの行と、折り返していない行は、そのまま1行
function measuredRows(item: PaperItem, row: Element, bodyHeight: number, headingHeight: number): { item: PaperItem; height: number }[] {
  const { height } = row.getBoundingClientRect()
  if (item.type !== 'body' || !isParagraphSplitAtLines(bodyHeight, height, headingHeight)) return [{ item, height }]
  const lines = splitTextAtLineStarts(item.text, wrappedLineStarts(row))
  return lines.map((text) => ({ item: { type: 'body', text }, height: height / lines.length }))
}

// 測る入れ物の CSS の倍率。webview の表示の大きさの倍率（zoomFactor）を打ち消して、印刷と同じ1倍で並べる。
// 倍率がかかったままだと、WebKit が1行の高さを画面の画素に丸めるので、印刷より低く測られ、ページの最後の行が切れる（実機で確認）
const measureZoom = computed(() => 1 / zoomFactor(store.zoomPercent.value))

// 見本の紙も、印刷と同じ1倍で並べてから、transform で縮める。CSS の zoom で縮めると、縮めた大きさで行の高さと折り返しが決まり直し、
// 測った高さより本文が高くなって、ページの最後の行が切れる（WebKit で確認）。
// 枠（.preview）の zoom と webview の倍率を中の zoom で打ち消し、同じ分だけ transform で縮めて、枠の大きさに合わせる
const PREVIEW_ZOOM = 0.655
const previewPaperStyle = computed(() => {
  const zoom = measureZoom.value / PREVIEW_ZOOM
  return { zoom, transform: `scale(${1 / zoom})` }
})

// 見えない入れ物に、組ごとに並べた行の高さと本文の高さを測り、組ごとにページに分ける
function measure(): void {
  const area = measureArea.value
  if (area === null) return
  const sheets = Array.from(area.querySelectorAll('[data-print-section]'))
  if (sheets.length !== sections.value.length) throw new Error(`測った紙の数（${sheets.length}）が紙の組の数（${sections.value.length}）と違います`)
  const results: PrintPageItems[] = []
  for (let start = 0; start < sheets.length;) {
    const parts: MeasuredSection[] = []
    do {
      const index = start + parts.length
      parts.push(measureSection(sections.value[index].paper, sheets[index]))
    } while (sections.value[start + parts.length]?.isColumnContinuation)
    results.push(...sectionPages(start, parts))
    start += parts.length
  }
  measured.value = { sections: sections.value, pages: results }
}

function sectionPages(start: number, parts: MeasuredSection[]): PrintPageItems[] {
  const bodyHeight = Math.min(...parts.map((part) => part.bodyHeight))
  const heights = parts[0].heights.map((group, g) => group.map((_, r) => Math.max(...parts.map((part) => part.heights[g][r]))))
  const { carryHeight } = parts[0]
  const pages = splitIntoPages(bodyHeight, heights, carryHeight)
  // 繰越金額の行を足すと本文からはみ出す高い1行だけのページ。摘要の末尾が切れないように、繰越金額の行を出さない
  const isFilledByTallRow = ([slice]: PrintPageSlice[]): boolean => heights[slice.group][slice.from] > bodyHeight - carryHeight
  return pages.flatMap((slices, page) =>
    parts.map(({ groups }, index) => {
      const section = start + index
      const items = slices.flatMap((slice) => groups[slice.group].slice(slice.from, slice.to))
      const balances = sections.value[section].paper.ledgerBalances
      if (balances && page > 0 && !isFilledByTallRow(slices)) {
        const previous = pages[page - 1].at(-1)
        if (!previous) throw new Error('元帳の前のページに行がありません')
        items.unshift(ledgerCarryRow(balances[previous.group][previous.to - 1]))
      }
      return { section, items }
    }),
  )
}

function measurementItems(paper: Paper): PaperItem[] {
  const items = paper.groups.flat()
  if (paper.ledgerBalances) items.push(ledgerCarryRow(paper.ledgerBalances[0][0]))
  return items
}

function measureSection(paper: Paper, sheet: Element): MeasuredSection {
  const body = sheet.querySelector('[data-print-body]')
  if (body === null) throw new Error('紙の本文がありません')
  const rows = Array.from(sheet.querySelectorAll('[data-print-row]'))
  const carryHeight = paper.ledgerBalances ? rows.pop()!.getBoundingClientRect().height : 0
  const itemCount = paper.groups.flat().length
  if (rows.length !== itemCount) throw new Error(`測った行の数（${rows.length}）が紙の行の数（${itemCount}）と違います`)
  const bodyHeight = body.getBoundingClientRect().height
  let next = 0
  const groups = paper.groups.map((group) => {
    // まとまりの中の、すぐ前の行が見出しのときの、その高さ
    let headingHeight = 0
    return group.flatMap((item) => {
      const measuredItems = measuredRows(item, rows[next++], bodyHeight, headingHeight)
      headingHeight = item.type === 'heading' ? measuredItems[0].height : 0
      return measuredItems
    })
  })
  return {
    groups: groups.map((group) => group.map((row) => row.item)),
    bodyHeight,
    carryHeight,
    heights: groups.map((group) => group.map((row) => row.height)),
  }
}

onMounted(measure)
watch([sections, orientation, officeName, printedDate, isPageNumberShown], measure, { flush: 'post' })

function refreshToday(): void {
  today.value = session.today()
}

watch(isPrintedDateShown, refreshToday)

// 保存・印刷の前に、印刷日を読み直して紙を描き直す（画面を開いたまま日付が進んだとき）
async function run(kind: PrintFailureKind, action: () => Promise<unknown>): Promise<void> {
  if (isBusy) return
  isBusy = true
  failure.value = null
  try {
    refreshToday()
    await nextTick()
    // 取りやめた（canceled）ときは何も出さない
    await session.runExport(action)
  } catch (error) {
    failure.value = { kind, reason: describeOutputFailure(error, kind) }
  } finally {
    isBusy = false
  }
}

async function savePdf(): Promise<void> {
  await guarded(() => run('pdf', () => store.savePdf(pdfFileName(pdfTarget.value), orientation.value)))
}

async function print(): Promise<void> {
  await guarded(() => run('print', () => store.print(orientation.value)))
}

// ヘッダーの「戻る」と同じキーで、「‹」と同じく元の画面に戻る（この画面にはヘッダーが無いので、ここで受ける）
function onKeydown(event: KeyboardEvent): void {
  if (isComposingKey(event) || historyKey(event) !== 'back') return
  event.preventDefault()
  session.closePrint()
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))

// 帳簿を開き直したとき・別の帳簿に切り替えたときは、この画面を閉じる（前の帳簿の紙・設定・札を残さない）
watch(
  store.openedCount,
  () => {
    session.closePrint()
  },
  { flush: 'sync' },
)
</script>

<template>
  <div class="print-screen">
    <div class="screen-only">
      <OpeningBalanceNotice />
    </div>
    <AllocationOutputNotice :guard="guard" />
    <header class="print-head screen-only">
      <button type="button" class="b back" :aria-label="`${backName}へ戻る`" :title="`戻る ${keyLabel('⌘[')}`" @click="session.closePrint()"><StepMark direction="back" /></button>
      <h1 class="title">印刷・PDF　<span class="report">{{ report.name }}</span></h1>
      <ExportFailure v-if="failure !== null" :kind="failure.kind" :failure="failure.reason" />
      <span class="spacer"></span>
      <button type="button" class="b" @click="savePdf">PDF保存</button>
      <button type="button" class="b primary" @click="print">印刷</button>
    </header>
    <div class="layout screen-only">
      <form class="settings" aria-label="印刷の設定" @submit.prevent>
        <div v-if="'statement' in request" class="sr">
          <label :for="ids.report">出すもの</label>
          <select :id="ids.report" v-model="trialBalanceReport" class="fi">
            <option v-for="item in TRIAL_BALANCE_REPORTS" :key="item.value" :value="item.value">{{ item.label }}</option>
          </select>
        </div>
        <div v-if="isLayoutShown" class="sr">
          <label :for="ids.layout">並べ方</label>
          <select :id="ids.layout" v-model="chosenLayout" class="fi">
            <option v-for="item in INCOME_STATEMENT_LAYOUTS" :key="item.value" :value="item.value">{{ item.label }}</option>
          </select>
        </div>
        <div v-if="hasPeriodSetting && !isFormLineShown" class="sr">
          <label :for="ids.period">期間</label>
          <select :id="ids.period" v-model="periodValue" class="fi">
            <option v-for="item in PERIODS" :key="periodValueOf(item)" :value="periodValueOf(item)">{{ periodName(item) }}</option>
          </select>
          <MonthRangeSelect v-if="period.type === 'range'" v-model="period" has-labels />
        </div>
        <template v-if="request.type === 'journal' || request.type === 'ledger' || request.type === 'subAccountBalances'">
          <div class="sr">
            <label :for="ids.account">勘定科目</label>
            <select v-if="request.type === 'journal'" :id="ids.account" v-model="journalAccountValue" class="fi">
              <option value="">すべて</option>
              <option v-for="item in journalChoices" :key="item.accountId" :value="item.accountId">{{ item.accountName }}</option>
            </select>
            <select v-else-if="request.type === 'subAccountBalances'" :id="ids.account" v-model="balancesAccountValue" class="fi">
              <option value="">{{ ALL_SUB_ACCOUNT_ACCOUNTS_NAME }}</option>
              <option v-for="item in balancesChoices" :key="item.accountId" :value="item.accountId">{{ item.accountName }}</option>
            </select>
            <select v-else :id="ids.account" v-model="ledgerAccountValue" class="fi">
              <option v-for="item in ledgerChoices" :key="item.accountId" :value="item.accountId">{{ item.accountName }}</option>
            </select>
          </div>
        </template>
        <div v-if="request.type === 'journal'" class="sr">
          <label :for="ids.order">並び順</label>
          <select :id="ids.order" v-model="order" class="fi">
            <option value="date">日付順</option>
            <option value="no">入力順</option>
          </select>
        </div>
        <div v-if="request.type === 'procedures' && office.procedures.length >= 2" class="sr">
          <label :for="ids.procedure">書類</label>
          <select :id="ids.procedure" v-model="procedureIndex" class="fi">
            <option v-for="(item, index) in office.procedures" :key="item.from" :value="index">{{ formatProcedureDate(item.from) }}から</option>
          </select>
        </div>
        <div v-if="isTable" class="sr">
          <label :for="ids.paper">用紙</label>
          <select :id="ids.paper" v-model="orientation" class="fi">
            <option v-for="item in PAPERS" :key="item.value" :value="item.value">{{ item.label }}</option>
          </select>
        </div>
        <div class="sr">
          <span>入れるもの</span>
          <div>
            <label v-if="isTable" class="check"><input v-model="isOfficeShown" type="checkbox" /> 事業所の名前</label>
            <label class="check"><input v-model="isPageNumberShown" type="checkbox" /> ページ番号</label>
            <label class="check"><input v-model="isPrintedDateShown" type="checkbox" /> 印刷した日</label>
          </div>
        </div>
        <!-- 合計残高試算表だけ（見本のとおり、入れるものの下に置く） -->
        <div v-if="request.type === 'trialBalance' && !isFormLineShown" class="sr">
          <span></span>
          <label class="check"><input v-model="isInactiveHidden" type="checkbox" /> 取引のない勘定科目を隠す</label>
        </div>
      </form>
      <div class="preview-area">
        <div class="pager">
          <button type="button" class="b step" aria-label="前のページ" :disabled="shownIndex === 0" @click="pageIndex = shownIndex - 1"><StepMark direction="back" /></button>
          {{ shownIndex + 1 }} / {{ pages.length }} ページ
          <button type="button" class="b step" aria-label="次のページ" :disabled="shownIndex === pages.length - 1" @click="pageIndex = shownIndex + 1">
            <StepMark direction="forward" />
          </button>
        </div>
        <div class="preview" :class="orientation" :style="{ zoom: PREVIEW_ZOOM }" role="img" :aria-label="`紙の見本：${shownSection.title ?? report.name}`">
          <div class="preview-paper" :style="previewPaperStyle">
            <PrintSheet
              :orientation="orientation"
              :title="shownSection.title"
              :office-name="officeName"
              :period-line="periodLine"
              :printed-date="printedDate"
              :columns="shownSection.paper.columns"
              :items="pages[shownIndex].items"
              :empty-text="shownSection.paper.emptyText"
              :page-number="pageNumberOf(shownIndex)"
            />
          </div>
        </div>
      </div>
    </div>
    <!-- 行の高さを測る入れ物。紙の組ごとに、全部の行を1ページの本文に並べる（本文からはみ出た行も、高さは測れる） -->
    <div ref="measureArea" class="measure screen-only" :style="{ zoom: measureZoom }" aria-hidden="true">
      <div v-for="(section, index) in sections" :key="index" data-print-section>
        <PrintSheet
          :orientation="orientation"
          :title="section.title"
          :office-name="officeName"
          :period-line="periodLine"
          :printed-date="printedDate"
          :columns="section.paper.columns"
          :items="measurementItems(section.paper)"
          :empty-text="section.paper.emptyText"
          :page-number="pageNumberOf(0)"
        />
      </div>
    </div>
    <!-- 印刷・PDF に出すページ。画面には出さない -->
    <div class="print-pages" data-print-pages>
      <PrintSheet
        v-for="(page, index) in pages"
        :key="index"
        :orientation="orientation"
        :title="sections[page.section].title"
        :office-name="officeName"
        :period-line="periodLine"
        :printed-date="printedDate"
        :columns="sections[page.section].paper.columns"
        :items="page.items"
        :empty-text="sections[page.section].paper.emptyText"
        :page-number="pageNumberOf(index)"
      />
    </div>
  </div>
</template>

<style scoped>
.print-head {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 10px 16px;
  background: var(--gray-surface);
  border-bottom: 1px solid var(--gray-divider);
}
.back {
  padding: 0 10px;
}
.title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
}
.report {
  font-weight: 400;
}
.spacer {
  flex: 1 1 0;
}
.layout {
  display: flex;
  flex-wrap: wrap;
  gap: 20px;
  padding: 16px;
  align-items: flex-start;
}
.settings {
  flex: 0 0 270px;
  background: var(--gray-surface);
  border: 1px solid var(--gray-divider);
  border-radius: 10px;
  padding: 8px 14px 12px;
  box-sizing: border-box;
}
.sr {
  display: grid;
  grid-template-columns: 84px minmax(0, 1fr);
  gap: 8px;
  align-items: center;
  padding: 7px 0;
}
.check {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 0;
}
.check input {
  accent-color: var(--ink);
}
.preview-area {
  flex: 1 1 540px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}
.pager {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--gray-heading);
}
.step {
  padding: 0 10px;
}
/* 紙の見本。A4 の紙を、見本と同じ幅（縦で 520px）に縮めて出す。transform は並びの大きさを変えないので、枠の大きさを決めておく
   （PrintSheet の紙と同じ大きさ。縮める倍率は PREVIEW_ZOOM） */
.preview {
  width: 210mm;
  height: 296mm;
  box-shadow: 0 2px 14px var(--popup-shadow);
}
.preview.landscape {
  width: 297mm;
  height: 209mm;
}
/* 幅は中の紙に合わせる（枠の幅まで広がると、transform で枠の外へはみ出す） */
.preview-paper {
  width: max-content;
  transform-origin: 0 0;
}
/* 行の高さを測る入れ物。紙と同じ大きさで並べるが、画面には見せない */
.measure {
  position: fixed;
  top: 0;
  left: -10000px;
  visibility: hidden;
  pointer-events: none;
}
.print-pages {
  display: none;
}
/* 印刷・PDF は、紙のページだけを出し、1ページずつ改ページする */
@media print {
  .screen-only {
    display: none;
  }
  .print-pages {
    display: block;
  }
  .print-pages > :not(:last-child) {
    break-after: page;
  }
}
</style>

<style>
/* 紙のページが余白を持つので、印刷の余白は0にする（余白は上下15mm・左右12mm。PrintSheet） */
@media print {
  @page {
    margin: 0;
  }
}
</style>
