// 印刷・PDF の紙の中身（要件定義.md 5.9「印刷・PDF」、docs/design/Print.dc.html）。
// 帳票ごとの行（core の buildJournal・buildGeneralLedger・buildSubsidiaryLedger・buildSubAccountBalances・historyRowsOf・buildProcedureDocument と、使い方の文章）を、紙の行にする。
// 行はまとまり（伝票・期首・合計の行・履歴1件・書類の節・使い方の段落やリストの1項目）ごとに並べる。ページの分け方は core の splitIntoPages が、このまとまりで決める。
// 紙の上は白黒なので、画面の色の印は使わず、印の文字（「訂正済」「決算整理」）と太字で出す。
import {
  YEARLY_TREND_COLUMN_LABELS,
  yearlyTrendAmounts,
  buildFormLineStatement,
  buildGeneralLedger,
  buildJournal,
  formLineAccountsText,
  buildProcedureDocument,
  buildSubAccountBalances,
  buildSubsidiaryLedger,
  formatHistoryDateTime,
  groupGeneralLedgerRows,
  groupJournalRows,
  historyCauseText,
  historyContentLines,
  historyKindText,
  historyRowsOf,
} from '@core/ledger'
import type { GeneralLedger, HistoryCondition, HistoryContentLine, JournalEntry, JournalOrder, Period, SubAccountTarget, TrialBalanceRow, YearlyTrend } from '@core/ledger'
import type { Procedure, Statement, YearFile } from '@core/model'
import type { PaperOrientation } from '../storage/types'
import { formatAmount, formatDateInYear, formatMonthSlashDay } from './format'
import { HISTORY_EMPTY_TEXT, HISTORY_NO_MATCH_TEXT, historyAmountText, historyHeadingText } from './historyText'
import { keyLabel } from './keyboard'
import { isUsageKey, isUsageLink, isUsageNote, usageSectionsOf } from './usageGuide'
import type { UsageBlock, UsagePhrase } from './usageGuide'

// 欄の中の文字の1つ。isNoWrap は途中で折り返さない文字（日付・金額・番号）、isMark は印（「訂正済」「決算整理」など）
export type PaperSegment = { text: string; isBold: boolean; isNoWrap: boolean; isMark: boolean }

// 訂正・削除の履歴の、変更前・変更後の欄の1行（見出し・名前・金額）
export type PaperEntryLine = { heading: PaperSegment[]; name: PaperSegment[]; amount: PaperSegment[] }

export type PaperCell = ({ type: 'text'; segments: PaperSegment[] } | { type: 'entry'; line: PaperEntryLine }) & { columnSpan?: number }

// 紙の表の列。幅は CSS の grid の値（紙の大きさは mm で決めるので、固定の幅は mm）
// isApart は、左の列との間を広く空けるか（右にそろえた金額の列のすぐ右に、文字の列が並ぶとき）
export type PaperColumn = { label: string; width: string; isNumber: boolean; isApart?: boolean; fontSize?: string }

// 紙の1行。表の行（row）と、事務手続の書類の行（題・事業所の名前・適用する日・節の見出し・節の本文）と、
// 使い方の行（小見出し・段落・リストの1項目・表の1行）。使い方の行の文字は、キーを印（isMark）の部品にして持つ。
// 表の行の isJoinedToPrevious・isJoinedToNext は、上・下の行と1つの項目（履歴1件）としてつなげて出すか（間に線と余白を出さない）。
// 使い方の表の1行の columns は、その表の列の幅（CSS の grid の値）。isHead は見出しの行か
export type PaperItem =
  | { type: 'row'; cells: PaperCell[]; isTotal: boolean; isJoinedToPrevious: boolean; isJoinedToNext: boolean }
  | { type: 'title'; lines: string[] }
  | { type: 'office'; text: string }
  | { type: 'apply'; text: string }
  | { type: 'heading'; text: string }
  | { type: 'body'; text: string }
  | { type: 'subheading'; text: string }
  | { type: 'paragraph'; segments: PaperSegment[] }
  | { type: 'listItem'; marker: string; segments: PaperSegment[] }
  | { type: 'tableRow'; columns: string; cells: PaperSegment[][]; isHead: boolean }

export type Paper = {
  // 表の見出しの行。事務手続の書類は表でないので null
  columns: PaperColumn[] | null
  groups: PaperItem[][]
  ledgerBalances?: number[][]
  // 出す行が無いときに紙に出す文（画面と同じ文）。null なら出さない
  emptyText: string | null
}

const NO_WIDTH = '10mm'
const DATE_WIDTH = '15mm'
// 金額の列の幅（mm）。金額が長いときは、この幅から広げる
const AMOUNT_WIDTH_MM = 20
const BALANCE_WIDTH_MM = 22
// 紙の文字（9pt の太字）の、数字・「,」・「-」の1文字の幅と、欄の左右の余白（mm）。文字の幅は WebKit で測った値を切り上げたもの
const DIGIT_WIDTH_MM = 1.9
const COMMA_WIDTH_MM = 1.05
const MINUS_WIDTH_MM = 1.2
const CELL_PADDING_MM = 2

// 金額の列の幅。金額は折り返さないので、列の中のいちばん長い金額が入る幅にする
function amountColumnWidth(minimum: number, groups: readonly PaperItem[][], columnIndexes: readonly number[]): string {
  const widths = groups.flat().flatMap((item) => (item.type === 'row' ? columnIndexes.map((index) => amountTextWidth(item.cells[index])) : []))
  const width = widths.reduce((longest, value) => Math.max(longest, value + CELL_PADDING_MM), minimum)
  return `${Math.ceil(width)}mm`
}

function amountTextWidth(cell: PaperCell | undefined): number {
  if (cell?.type !== 'text') return 0
  const text = cell.segments.map((part) => part.text).join('')
  return Array.from(text).reduce((sum, char) => sum + (char === ',' ? COMMA_WIDTH_MM : char === '-' ? MINUS_WIDTH_MM : DIGIT_WIDTH_MM), 0)
}


function segment(text: string, options: { isBold?: boolean; isNoWrap?: boolean; isMark?: boolean } = {}): PaperSegment {
  return { text, isBold: options.isBold ?? false, isNoWrap: options.isNoWrap ?? false, isMark: options.isMark ?? false }
}

function textCell(text: string | null | undefined, options: { isBold?: boolean; isNoWrap?: boolean } = {}): PaperCell {
  return { type: 'text', segments: text === null || text === undefined || text === '' ? [] : [segment(text, options)] }
}

function numberCell(text: string): PaperCell {
  return textCell(text, { isNoWrap: true })
}

// 日付と、日付の横の印。印は日付の後ろで折り返してよい
function dateCell(date: string, marks: string[]): PaperCell {
  return { type: 'text', segments: [segment(formatMonthSlashDay(date), { isNoWrap: true }), ...marks.map((mark) => segment(mark, { isMark: true, isNoWrap: true }))] }
}

const EMPTY_CELL: PaperCell = { type: 'text', segments: [] }

// ---- 仕訳日記帳（画面の JournalPage と同じ列・同じ行） ----

const journalColumns = (amountWidth: string): PaperColumn[] => [
  { label: '番号', width: NO_WIDTH, isNumber: true },
  { label: '日付', width: DATE_WIDTH, isNumber: false },
  { label: '借方科目', width: 'minmax(0,1fr)', isNumber: false },
  { label: '補助科目', width: 'minmax(0,0.8fr)', isNumber: false },
  { label: '借方金額', width: amountWidth, isNumber: true },
  { label: '貸方科目', width: 'minmax(0,1fr)', isNumber: false },
  { label: '補助科目', width: 'minmax(0,0.8fr)', isNumber: false },
  { label: '貸方金額', width: amountWidth, isNumber: true },
  { label: '摘要', width: 'minmax(0,1.6fr)', isNumber: false },
  { label: '記帳日', width: '18mm', isNumber: false },
]

function amountCell(entry: JournalEntry | null): PaperCell {
  return entry === null ? EMPTY_CELL : numberCell(formatAmount(entry.amount))
}

export function journalPaper(year: YearFile, options: { period: Period; accountId: string | null; order: JournalOrder }): Paper {
  const journal = buildJournal(year, options)
  const groups = groupJournalRows(journal.rows).map((group) =>
    group.rows.map((row, index): PaperItem => {
      const isFirst = index === 0
      const marks = [...(group.isCorrected ? ['訂正済'] : []), ...(group.isClosing ? ['決算整理'] : [])]
      return {
        type: 'row',
        isTotal: false,
        isJoinedToPrevious: false,
        isJoinedToNext: false,
        cells: [
          isFirst ? numberCell(String(group.no)) : EMPTY_CELL,
          isFirst ? dateCell(group.date, marks) : EMPTY_CELL,
          textCell(row.debit?.accountName),
          textCell(row.debit?.subAccountName),
          amountCell(row.debit),
          textCell(row.credit?.accountName),
          textCell(row.credit?.subAccountName),
          amountCell(row.credit),
          textCell(row.text),
          isFirst ? textCell(formatDateInYear(group.enteredDate, year.year), { isNoWrap: true }) : EMPTY_CELL,
        ],
      }
    }),
  )
  const total: PaperItem = {
    type: 'row',
    isTotal: true,
    isJoinedToPrevious: false,
    isJoinedToNext: false,
    cells: [
      EMPTY_CELL,
      EMPTY_CELL,
      textCell('合計'),
      EMPTY_CELL,
      numberCell(formatAmount(journal.debitTotal)),
      EMPTY_CELL,
      EMPTY_CELL,
      numberCell(formatAmount(journal.creditTotal)),
      textCell(`${journal.voucherCount}件`, { isNoWrap: true }),
      EMPTY_CELL,
    ],
  }
  const allGroups = [...groups, [total]]
  return { columns: journalColumns(amountColumnWidth(AMOUNT_WIDTH_MM, allGroups, [4, 7])), groups: allGroups, emptyText: null }
}

// ---- 総勘定元帳・補助元帳（画面の GeneralLedgerPage と同じ列・同じ行） ----

const ledgerColumns = (amountWidth: string, balanceWidth: string): PaperColumn[] => [
  { label: '番号', width: NO_WIDTH, isNumber: true },
  { label: '日付', width: DATE_WIDTH, isNumber: false },
  { label: '相手科目', width: 'minmax(0,1fr)', isNumber: false },
  { label: '補助科目', width: 'minmax(0,0.8fr)', isNumber: false },
  { label: '摘要', width: 'minmax(0,1.6fr)', isNumber: false },
  { label: '借方', width: amountWidth, isNumber: true },
  { label: '貸方', width: amountWidth, isNumber: true },
  { label: '残高', width: balanceWidth, isNumber: true },
]

function optionalAmountCell(amount: number | null): PaperCell {
  return amount === null ? EMPTY_CELL : numberCell(formatAmount(amount))
}

export function ledgerPaper(year: YearFile, options: { period: Period; accountId: string }): Paper {
  return paperOfLedger(buildGeneralLedger(year, options.period, options.accountId))
}

// 補助元帳。1つの補助科目か、補助科目を付けていない分の元帳
export function subsidiaryLedgerPaper(year: YearFile, options: { period: Period; accountId: string; subAccountId: SubAccountTarget }): Paper {
  return paperOfLedger(buildSubsidiaryLedger(year, options.period, options.accountId, options.subAccountId))
}

function paperOfLedger(ledger: GeneralLedger): Paper {
  const blocks = groupGeneralLedgerRows(ledger.rows)
  const groups = blocks.map((block): PaperItem[] => {
    switch (block.type) {
      case 'opening':
        return [
          {
            type: 'row',
            isTotal: false,
            isJoinedToPrevious: false,
            isJoinedToNext: false,
            cells: [EMPTY_CELL, textCell('期首'), EMPTY_CELL, EMPTY_CELL, textCell(block.text), EMPTY_CELL, EMPTY_CELL, numberCell(formatAmount(block.balance))],
          },
        ]
      case 'summary':
        return [
          {
            type: 'row',
            isTotal: true,
            isJoinedToPrevious: false,
            isJoinedToNext: false,
            cells: [
              EMPTY_CELL,
              EMPTY_CELL,
              EMPTY_CELL,
              EMPTY_CELL,
              textCell(block.text),
              numberCell(formatAmount(block.debitTotal)),
              numberCell(formatAmount(block.creditTotal)),
              EMPTY_CELL,
            ],
          },
        ]
      case 'voucher':
        return block.rows.map((row, index) => ({
          type: 'row',
          isTotal: false,
          isJoinedToPrevious: false,
          isJoinedToNext: false,
          cells: [
            index === 0 ? numberCell(String(block.no)) : EMPTY_CELL,
            index === 0 ? dateCell(block.date, block.isClosing ? ['決算整理'] : []) : EMPTY_CELL,
            textCell(row.counterpartName),
            textCell(row.subAccountName),
            textCell(row.text),
            optionalAmountCell(row.debit),
            optionalAmountCell(row.credit),
            numberCell(formatAmount(row.balance)),
          ],
        }))
    }
  })
  const columns = ledgerColumns(amountColumnWidth(AMOUNT_WIDTH_MM, groups, [5, 6]), amountColumnWidth(BALANCE_WIDTH_MM, groups, [7]))
  // 月合計の残高欄は空だが、改ページでは直前の残高を引き継ぐ。
  const ledgerBalances: number[][] = []
  for (const block of blocks) {
    if (block.type === 'voucher') ledgerBalances.push(block.rows.map((row) => row.balance))
    else if (block.type === 'opening') ledgerBalances.push([block.balance])
    else {
      const balance = ledgerBalances.at(-1)?.at(-1)
      if (balance === undefined) throw new Error('元帳の合計の前に残高がありません')
      ledgerBalances.push([balance])
    }
  }
  return { columns, groups, ledgerBalances, emptyText: null }
}

export function ledgerCarryRow(balance: number): PaperItem {
  return paperRow([EMPTY_CELL, EMPTY_CELL, EMPTY_CELL, EMPTY_CELL, textCell('繰越金額'), EMPTY_CELL, EMPTY_CELL, amountNumberCell(balance)], false)
}

// ---- 合計残高試算表（画面の TrialBalancePage と同じ行。比率の列は出さない。order Q6） ----

// 見出しの行は、すぐ下の行と同じまとまりにする（ページの最後に見出しだけが残らないようにする）
function joinHeadings(items: readonly { item: PaperItem; isHeading: boolean }[]): PaperItem[][] {
  const groups: PaperItem[][] = []
  let pending: PaperItem[] = []
  for (const { item, isHeading } of items) {
    pending.push(item)
    if (isHeading) continue
    groups.push(pending)
    pending = []
  }
  if (pending.length > 0) groups.push(pending)
  return groups
}

function paperRow(cells: PaperCell[], isTotal: boolean): PaperItem {
  return { type: 'row', cells, isTotal, isJoinedToPrevious: false, isJoinedToNext: false }
}

const amountNumberCell = (amount: number): PaperCell => numberCell(formatAmount(amount))

export type TrialBalancePaperOptions = { period: Period; isInactiveHidden: boolean }

// 勘定科目ごとの表（貸借対照表・損益計算書）の行から作る。列は勘定科目と4つの金額
export function trialBalancePaper(rows: readonly TrialBalanceRow[]): Paper {
  const groups = joinHeadings(
    rows.map((row) => {
      if (row.type === 'heading') return { item: paperRow([textCell(row.name, { isBold: true }), EMPTY_CELL, EMPTY_CELL, EMPTY_CELL, EMPTY_CELL], false), isHeading: true }
      const { opening, debitTotal, creditTotal, ending } = row.amounts
      const cells = [textCell(row.name), amountNumberCell(opening), amountNumberCell(debitTotal), amountNumberCell(creditTotal), amountNumberCell(ending)]
      return { item: paperRow(cells, row.type !== 'account'), isHeading: false }
    }),
  )
  const amountWidth = amountColumnWidth(AMOUNT_WIDTH_MM, groups, [1, 2, 3, 4])
  const columns: PaperColumn[] = [
    { label: '勘定科目', width: 'minmax(0,1fr)', isNumber: false },
    { label: '開始残高', width: amountWidth, isNumber: true },
    { label: '借方合計', width: amountWidth, isNumber: true },
    { label: '貸方合計', width: amountWidth, isNumber: true },
    { label: '終了残高', width: amountWidth, isNumber: true },
  ]
  return { columns, groups, emptyText: null }
}

// 縦は半年ずつ。開始残高は前半、決算整理と合計は後半にだけ付ける。
export function yearlyTrendPapers(trend: YearlyTrend, statement: Statement, orientation: PaperOrientation): Paper[] {
  const [account, ...labels] = YEARLY_TREND_COLUMN_LABELS[statement]
  const split = statement === 'balanceSheet' ? 7 : 6
  const starts = orientation === 'portrait' ? [0, split] : [0]
  return starts.map((start, index) => {
    const amounts = labels.slice(start, starts[index + 1])
    const groups = joinHeadings(
      trend[statement].map((row) => {
        const values = yearlyTrendAmounts(row)
        const cells = values === null ? amounts.map(() => EMPTY_CELL) : values.slice(start, starts[index + 1]).map(optionalAmountCell)
        const isHeading = row.type === 'heading'
        const isTotal = row.type === 'total' || row.type === 'formula'
        return { item: paperRow([textCell(row.name, { isBold: isHeading }), ...cells], isTotal), isHeading }
      }),
    )
    // 左右12mmの余白を除いた幅から科目に28mmを確保し、9ptの実測幅に合わせて金額を縮める。
    const width = ((orientation === 'portrait' ? 186 : 273) - 28) / amounts.length
    const longest = groups.flat().reduce((max, item) => item.type === 'row' ? Math.max(max, ...item.cells.slice(1).map(amountTextWidth)) : max, 0)
    const fontSize = Math.min(orientation === 'portrait' ? 8 : 7, 9 * (width - CELL_PADDING_MM - 0.5) / longest)
    const columns = [
      { label: account, width: '28mm', isNumber: false },
      ...amounts.map((label) => ({ label, width: 'minmax(0,1fr)', isNumber: true, fontSize: `${fontSize}pt` })),
    ]
    return { columns, groups, emptyText: null }
  })
}

// ---- 補助残高一覧表（画面の SubAccountBalancesPage と同じ列・同じ行） ----

// 勘定科目の行は太字にし、すぐ下の補助科目の行と同じまとまりにする（ページの最後に勘定科目の行だけが残らないようにする）
export function subAccountBalancesPaper(year: YearFile, options: { period: Period; accountId: string | null }): Paper {
  const groups = joinHeadings(
    buildSubAccountBalances(year, options).map((row) => {
      const { opening, debitTotal, creditTotal, ending } = row.balance
      const cells = [textCell(row.name), amountNumberCell(opening), amountNumberCell(debitTotal), amountNumberCell(creditTotal), amountNumberCell(ending)]
      return { item: paperRow(cells, row.type === 'account'), isHeading: row.type === 'account' }
    }),
  )
  const amountWidth = amountColumnWidth(AMOUNT_WIDTH_MM, groups, [1, 2, 3, 4])
  const columns: PaperColumn[] = [
    { label: '勘定科目 / 補助科目', width: 'minmax(0,1fr)', isNumber: false },
    { label: '開始残高', width: amountWidth, isNumber: true },
    { label: '借方', width: amountWidth, isNumber: true },
    { label: '貸方', width: amountWidth, isNumber: true },
    { label: '残高', width: amountWidth, isNumber: true },
  ]
  return { columns, groups, emptyText: null }
}

// 確定申告の欄ごとの損益計算書。列は番号・確定申告の欄・金額・中の勘定科目
export function formLinePaper(year: YearFile, options: TrialBalancePaperOptions): Paper {
  const statement = buildFormLineStatement(year, options)
  const groups = joinHeadings(
    statement.rows.map((row) => {
      switch (row.type) {
        case 'heading':
          return { item: paperRow([{ ...textCell(row.name, { isBold: true }), columnSpan: 2 }], false), isHeading: true }
        case 'line':
          return {
            item: paperRow([numberCell(row.number), textCell(row.name), amountNumberCell(row.amount), textCell(formLineAccountsText(row.accounts, formatAmount))], false),
            isHeading: false,
          }
        case 'formula':
          return { item: paperRow([numberCell(row.number), textCell(row.name), amountNumberCell(row.amount), EMPTY_CELL], true), isHeading: false }
        // 金額を持たない行（白色申告の ⑳・㉑）。計算の行と同じ太字で、金額の欄を空にする
        case 'unfilled':
          return { item: paperRow([numberCell(row.number), textCell(row.name), EMPTY_CELL, EMPTY_CELL], true), isHeading: false }
      }
    }),
  )
  const columns: PaperColumn[] = [
    { label: '番号', width: NO_WIDTH, isNumber: false },
    { label: '確定申告の欄', width: 'minmax(0,1fr)', isNumber: false },
    { label: '金額', width: amountColumnWidth(AMOUNT_WIDTH_MM, groups, [2]), isNumber: true },
    { label: '中の勘定科目', width: 'minmax(0,1.6fr)', isNumber: false, isApart: true },
  ]
  return { columns, groups, emptyText: null }
}

// ---- 訂正・削除の履歴（画面の RevisionHistoryPage と同じ列・同じ行・同じ並び） ----

const HISTORY_COLUMNS: PaperColumn[] = [
  { label: '操作した日時', width: '28mm', isNumber: false },
  { label: '番号', width: NO_WIDTH, isNumber: true },
  { label: '種類', width: 'minmax(0,0.6fr)', isNumber: false },
  { label: '方法', width: 'minmax(0,0.85fr)', isNumber: false },
  { label: '変更前', width: 'minmax(0,2fr)', isNumber: false },
  // 空けた間の分だけ、変更前より広くする（中身の幅をそろえるため）
  { label: '変更後', width: 'minmax(0,2.2fr)', isNumber: false, isApart: true },
]

// 変更前・変更後の欄の1行。変わった所は太字（画面と同じ）。その位置に行が無ければ空の欄
function entryCell(line: HistoryContentLine | undefined): PaperCell {
  if (line === undefined) return EMPTY_CELL
  const heading = historyHeadingText(line.heading)
  return {
    type: 'entry',
    line: {
      heading: heading === '' ? [] : [segment(heading, { isNoWrap: true, isBold: line.heading?.type === 'date' && line.heading.isChanged })],
      name: [...line.tags.map((tag) => segment(tag, { isMark: true, isNoWrap: true })), ...line.name.map((part) => segment(part.text, { isBold: part.isChanged }))],
      amount: line.amount === null ? [] : [segment(historyAmountText(line.amount.value), { isNoWrap: true, isBold: line.amount.isChanged })],
    },
  }
}

// 履歴1件は、変更前・変更後の欄の行を位置ごとに並べた紙の行にする（1件が1ページに収まらないときに、行と行の間で分けられるようにする）。
// 日時・番号・種類・方法は1行目だけに出す（伝票の2行目から後と同じ）。変更前・変更後のどちらも空の1件（年度の確定など）は1行
export function historyPaper(year: YearFile, condition: HistoryCondition): Paper {
  const rows = historyRowsOf(year, condition)
  const groups = rows.map((row): PaperItem[] => {
    const { before, after } = historyContentLines(row)
    const count = Math.max(before.length, after.length, 1)
    return Array.from({ length: count }, (_, index): PaperItem => {
      const isFirst = index === 0
      return {
        type: 'row',
        isTotal: false,
        isJoinedToPrevious: !isFirst,
        isJoinedToNext: index < count - 1,
        cells: [
          isFirst ? textCell(formatHistoryDateTime(row.at), { isNoWrap: true }) : EMPTY_CELL,
          isFirst && row.no !== null ? numberCell(String(row.no)) : EMPTY_CELL,
          isFirst ? textCell(historyKindText(row)) : EMPTY_CELL,
          isFirst ? textCell(historyCauseText(row.cause)) : EMPTY_CELL,
          entryCell(before[index]),
          entryCell(after[index]),
        ],
      }
    })
  })
  // 行が無いときは、画面と同じ文を出す
  const emptyText = year.history.length === 0 ? HISTORY_EMPTY_TEXT : HISTORY_NO_MATCH_TEXT
  return { columns: HISTORY_COLUMNS, groups, emptyText: rows.length === 0 ? emptyText : null }
}

// ---- 事務手続の書類（画面の ProceduresPage の書類の見本と同じ内容） ----

// 題・事業所の名前・適用する日を1つのまとまりにし、節は見出しと本文の行（その他は改行で分けた行）を1つのまとまりにする。
// 空行は、文字の無い本文の行として残す（紙では1行分の高さを空ける）
export function proceduresPaper(officeName: string, procedures: readonly Procedure[], index: number): Paper {
  const document = buildProcedureDocument({ officeName, procedure: procedures[index], isFirst: index === 0 })
  const head: PaperItem[] = [
    { type: 'title', lines: document.titleLines },
    { type: 'office', text: document.officeName },
    { type: 'apply', text: document.applyLine },
  ]
  const sections = document.sections.map((section): PaperItem[] => [
    { type: 'heading', text: section.heading },
    ...section.body.split('\n').map((line): PaperItem => ({ type: 'body', text: line })),
  ])
  return { columns: null, groups: [head, ...sections], emptyText: null }
}

// ---- 使い方（画面の UsagePage と同じ文章。白色申告の年度では「事務手続の書類を作る」「青色申告特別控除を受けるためには」を出さない） ----

// 使い方の表の列の幅。列の数ごとに決める（仕訳を検索する: 入れる言葉・探すもの。キーの一覧: 場所・キー・動き）
const USAGE_TABLE_COLUMNS: Record<number, string> = {
  2: '36mm minmax(0,1fr)',
  3: '26mm 40mm minmax(0,1fr)',
}

function usageSegments(phrase: UsagePhrase): PaperSegment[] {
  return phrase.map((part) => {
    if (isUsageKey(part)) return segment(keyLabel(part.key), { isMark: true, isNoWrap: true })
    if (isUsageLink(part)) return segment(part.link)
    // 薄い文字とリンクは、紙では普通の文字で出す
    return segment(isUsageNote(part) ? part.note : part)
  })
}

// 中身の1つを、ページの途中で分けない行の並びにする。リストは1項目ずつ、表は全体で1つ
function usageUnits(block: UsageBlock): PaperItem[][] {
  switch (block.type) {
    case 'subheading':
      return [[{ type: 'subheading', text: block.text }]]
    case 'paragraph':
      return [[{ type: 'paragraph', segments: usageSegments(block.phrase) }]]
    case 'numbered':
      return block.items.map((item, index) => [{ type: 'listItem', marker: `${index + 1}.`, segments: usageSegments(item) }])
    case 'bulleted':
      return block.items.map((item) => [{ type: 'listItem', marker: '・', segments: usageSegments(item) }])
    case 'table': {
      const columns = USAGE_TABLE_COLUMNS[block.head.length]
      if (columns === undefined) throw new Error(`使い方の表の列の数（${block.head.length}）の幅が決まっていない`)
      return [
        [
          { type: 'tableRow', columns, cells: block.head.map((label) => [segment(label)]), isHead: true },
          ...block.rows.map((row): PaperItem => ({ type: 'tableRow', columns, cells: row.map(usageSegments), isHead: false })),
        ],
      ]
    }
  }
}

// 1つ目のまとまりは題「林檎の経理帳」「使い方」（1ページ目の上の中央）。節が変わっても改ページしない。
// 見出し・小見出しは、すぐ後ろの1つ（段落・リストの最初の1項目・表の全体）と同じまとまりにする（見出しだけをページの最後に残さない）
export function usagePaper(year: Pick<YearFile, 'filing'>): Paper {
  const groups: PaperItem[][] = [[{ type: 'title', lines: ['林檎の経理帳', '使い方'] }]]
  for (const section of usageSectionsOf(year)) {
    let headings: PaperItem[] = [{ type: 'heading', text: section.heading }]
    for (const unit of section.blocks.flatMap(usageUnits)) {
      if (unit.length === 1 && unit[0].type === 'subheading') {
        headings = [...headings, ...unit]
        continue
      }
      groups.push([...headings, ...unit])
      headings = []
    }
    if (headings.length > 0) throw new Error(`使い方の「${section.heading}」が見出しで終わっている`)
  }
  return { columns: null, groups, emptyText: null }
}
