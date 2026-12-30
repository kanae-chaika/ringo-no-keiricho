// 取り込み途中の内容は、帳簿を開いている間、タブを閉じるまで持つ。帳簿には保存しない。
// 判定と帳簿に入れる内容は core、帳簿の置き換えと保存は store が受け持つ。
// 読み取りは、短い時間ごとに区切って進める（大きなファイルで画面が固まらないように。区切りで「やめる」を見る）。
import { importNameRowsOf, initialImportChoices } from '@core/closing'
import type { ImportAccountChoice, ImportBookReport, ImportSource } from '@core/closing'
import { csvTableOf, detectRingoFile, hasRequiredCsvColumns, initialCsvColumns, readCsvColumnsSteps, readJournalCsvSteps, readRingoTextSteps, readTienSteps } from '@core/io'
import type { CsvColumnKey, CsvColumns, CsvRecord, ImportReadResult, ImportSteps } from '@core/io'
import { isKanaInput } from '@core/input'
import { proposeTienAccountCategory } from '@core/ledger'
import type { ImportNameRow } from '@core/ledger'
import { defaultFormLine } from '@core/model'
import type { CategoryKey, FormLineKey } from '@core/model'
import { computed, shallowRef, watch } from 'vue'
import { importFailureMessage, importRejectionMessage, TOO_LARGE_MESSAGE, unreadableFileMessage } from '../components/importMessages'
import type { ImportFileKind } from '../components/importMessages'
import { describeOperationFailure, describeReadFailure } from './errorText'
import type { LedgerStore } from './ledger'

// 取り込み元。ringo: RingoKeiriTien。csv: ほかの会計ソフト（仕訳の CSV）
export type ImportSourceKind = 'ringo' | 'csv'

// 段階。pick: ファイルを選ぶ。reading: 読み取っている。columns: 列を選ぶ（形の分からない CSV のときだけ）。check: 中身を確かめる。importing: 取り込んでいる
export type ImportPhase = 'pick' | 'reading' | 'columns' | 'check' | 'importing'

// 形の分からない CSV の、1行目が見出しの行か。undecided: 使う人がまだ決めていない（アプリの推定は「ある」）。present: ある。absent: ない。
// 推定と、使う人が決めた値を分ける。推定だけで1行目を外して先へ進むと、その行を確かめずに残りだけを読んでしまう
type CsvHeaderState = 'undecided' | 'present' | 'absent'

// 「帳簿に無い勘定科目」の表の行で、使う人が選んでいる内容。新しく作るときの区分が決まっていない間は、category が null
export type ImportNameDraft = {
  mode: 'undecided' | 'existing' | 'create'
  accountId: string | null
  category: CategoryKey | null
  kana: string
  formLine: FormLineKey | null
}

// 読み取りを1回に進める時間（ミリ秒）。これを超えたら、画面に戻してから続ける
const READ_SLICE_MS = 40

function waitForScreen(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function draftOf(choice: ImportAccountChoice): ImportNameDraft {
  if (choice.type === 'existing') return { mode: 'existing', accountId: choice.accountId, category: null, kana: '', formLine: null }
  if (choice.type === 'create') return { mode: 'create', accountId: null, category: choice.category, kana: choice.kana, formLine: choice.formLine }
  return { mode: 'undecided', accountId: null, category: null, kana: '', formLine: null }
}

// 新しく作るときの、初めの区分・KANA・確定申告の欄。.tien と同じ区分に作れるときは、その区分。作れないとき・書き出しテキストでは、区分は決まっていない
function proposedCreation(row: ImportNameRow): Pick<ImportNameDraft, 'category' | 'kana' | 'formLine'> {
  const proposal = row.tienAccount === null ? null : proposeTienAccountCategory(row.tienAccount)
  const category = proposal !== null && proposal.ok ? proposal.category : null
  const kana = row.tienAccount !== null && isKanaInput(row.tienAccount.kana) ? row.tienAccount.kana : ''
  return { category, kana, formLine: category === null ? null : defaultFormLine(category) }
}

function choiceOf(draft: ImportNameDraft): ImportAccountChoice {
  if (draft.mode === 'existing' && draft.accountId !== null) return { type: 'existing', accountId: draft.accountId }
  if (draft.mode === 'create' && draft.category !== null) return { type: 'create', category: draft.category, kana: draft.kana, formLine: draft.formLine }
  return { type: 'undecided' }
}

export function createImportFlow(store: LedgerStore) {
  // 取り込んだあとの画面では、取り込んだファイルに合う取り込み元を初めに出す
  const initialSourceKind = (): ImportSourceKind => store.importedSourceType.value === 'csv' ? 'csv' : 'ringo'
  const sourceKind = shallowRef(initialSourceKind())
  const phase = shallowRef<ImportPhase>('pick')
  // 選んだファイルの名前と形（読み取りを始めてから、最初の段階に戻るまで）。形を見分ける前の CSV は csv
  const file = shallowRef<{ name: string; kind: ImportFileKind } | null>(null)
  const source = shallowRef<ImportSource | null>(null)
  // 形の分からない CSV の、分けた行・見出しの行があるかと、帳簿の項目ごとに選んでいる列（「列を選ぶ」の段階から、最初の段階に戻るまで）。
  // 表は、決めていない間も、見出しの行があるものとして出す（列の名前と初めの選択を出すため。先へは進めない）
  const csvFile = shallowRef<{ records: readonly CsvRecord[]; header: CsvHeaderState } | null>(null)
  const csvTable = computed(() => (csvFile.value === null ? null : csvTableOf(csvFile.value.records, csvFile.value.header !== 'absent')))
  const csvColumns = shallowRef<CsvColumns | null>(null)
  // 最初の段階と「列を選ぶ」の段階に出す、断る文（ファイルを読めない・取り込めない形・選んだ列で読めない）
  const rejection = shallowRef<string | null>(null)
  // 取り込み元を選び直して、画面から外した取り込みの判定（次の取り込みまで、取り込んだあとの表示を出さない）
  const dismissedResult = shallowRef<ImportBookReport | null>(null)
  // 「中身を確かめる」の段階に出す、取り込めなかった理由
  const failure = shallowRef<string | null>(null)
  // 開く窓を出してから、読み取りが終わるまでの間か（続けて押しても、窓を2つ出さない）
  const isPicking = shallowRef(false)
  // ファイルを選んだ回。「やめる」で増やし、やめた回の後始末が、次の回の印を消さないようにする
  let pickCount = 0
  // 表の行の内容（取り込む名前 → 内容）。読み取ったときに初めの当て先を入れ、使う人が変えた内容で置き換える。
  // 読み取ったあとに帳簿の勘定科目が変わって表に出た行は、入っていない（初めの当て先を出す）
  const rowDrafts = shallowRef<ReadonlyMap<string, ImportNameDraft>>(new Map())
  // 読み取りの回。「やめる」や次の読み取りで増やし、古い読み取りの結果を捨てる
  let readCount = 0

  const year = computed(() => {
    if (store.year.value === null) throw new Error('帳簿を開いていない')
    return store.year.value
  })

  // 「帳簿に無い勘定科目」の表の行（帳簿の勘定科目が変わると、作り直す）
  const nameRows = computed<ImportNameRow[]>(() => (source.value === null ? [] : importNameRowsOf(source.value, year.value)))

  // 当て先の勘定科目が無くなったら、前の選択が復活しないように選び直す状態に戻す
  watch(() => store.year.value?.accounts, (accounts) => {
    if (rowDrafts.value.size === 0) return
    const ids = new Set(accounts?.map((account) => account.id))
    let next: Map<string, ImportNameDraft> | undefined
    for (const [name, draft] of rowDrafts.value) {
      if (draft.mode !== 'existing' || draft.accountId === null || ids.has(draft.accountId)) continue
      next ??= new Map(rowDrafts.value)
      next.set(name, { ...draft, mode: 'undecided', accountId: null })
    }
    if (next !== undefined) rowDrafts.value = next
  }, { flush: 'sync' })

  const drafts = computed<ReadonlyMap<string, ImportNameDraft>>(() => {
    const initial = initialImportChoices(nameRows.value)
    return new Map(nameRows.value.map((row) => [row.name, rowDrafts.value.get(row.name) ?? draftOf(initial.get(row.name) ?? { type: 'undecided' })]))
  })

  const choices = computed(() => new Map([...drafts.value].map(([name, draft]) => [name, choiceOf(draft)])))

  // 取り込んだとしたときの判定（「中身を確かめる」の表と、取り込むボタンの状態に使う）。帳簿か当て先が変わると、作り直す
  const report = computed<ImportBookReport | null>(() => (source.value === null ? null : store.previewImport(source.value, choices.value)))

  // 取り込むボタンを押した時点の、表の行・行の内容・判定。取り込んでいる間だけ入れる。
  // 取り込みは、保存の前に開いている帳簿を置き換えるので、その間に今の帳簿で作り直すと、
  // 取り込んだあとの帳簿での判定（伝票のある年度、など）と、作った勘定科目が消えた表が出てしまう
  const viewAtImport = shallowRef<{ nameRows: ImportNameRow[]; drafts: ReadonlyMap<string, ImportNameDraft>; report: ImportBookReport | null } | null>(null)

  // 読み取った内容で「中身を確かめる」の段階へ進む。初めの当て先もここで決めて、ほかの画面で勘定科目の名前を変えても、別の当て先に替わらないようにする
  function showCheck(next: ImportSource): void {
    source.value = next
    rowDrafts.value = new Map(drafts.value)
    phase.value = 'check'
  }

  function reset(): void {
    readCount += 1
    phase.value = 'pick'
    file.value = null
    source.value = null
    csvFile.value = null
    csvColumns.value = null
    failure.value = null
    rowDrafts.value = new Map()
  }

  // 区切りごとに画面へ戻しながら、最後まで読む。途中でやめたら null
  async function runSteps<T>(steps: ImportSteps<T>, count: number): Promise<ImportReadResult<T> | null> {
    for (;;) {
      const sliceEnd = performance.now() + READ_SLICE_MS
      for (;;) {
        const step = steps.next()
        if (step.done === true) return step.value
        if (performance.now() >= sliceEnd) break
      }
      await waitForScreen()
      if (count !== readCount) return null
    }
  }

  async function read(name: string, bytes: Uint8Array): Promise<void> {
    readCount += 1
    const count = readCount
    const kind: ImportFileKind = sourceKind.value === 'csv' ? 'csv' : detectRingoFile(bytes)
    file.value = { name, kind }
    phase.value = 'reading'
    // 読み取り中の画面（「読み取っています」「やめる」）を出してから、読み始める
    await waitForScreen()
    if (count !== readCount) return
    let read: { ok: true; source: ImportSource } | { ok: false; message: string }
    if (kind === 'csv') {
      const result = await runSteps(readJournalCsvSteps(bytes), count)
      if (result === null || count !== readCount) return
      if (!result.ok) {
        read = { ok: false, message: importRejectionMessage(kind, result.rejection) }
      } else if (result.value.format === 'csv') {
        // 形の分からない CSV は、列を選んでから読む
        // 推定が「ない」なら、1行目も読む行に入って確かめられるので、そのまま決まりとする
        csvFile.value = { records: result.value.records, header: result.value.hasHeader ? 'undecided' : 'absent' }
        csvColumns.value = initialCsvColumns(csvTableOf(result.value.records, result.value.hasHeader))
        phase.value = 'columns'
        return
      } else {
        file.value = { name, kind: result.value.format }
        read = { ok: true, source: { type: 'csv', format: result.value.format, journal: result.value.journal } }
      }
    } else if (kind === 'tien') {
      const result = await runSteps(readTienSteps(bytes), count)
      if (result === null || count !== readCount) return
      read = result.ok ? { ok: true, source: { type: 'tien', book: result.value } } : { ok: false, message: importRejectionMessage(kind, result.rejection) }
    } else {
      const result = await runSteps(readRingoTextSteps(bytes), count)
      if (result === null || count !== readCount) return
      read = result.ok ? { ok: true, source: { type: 'text', journal: result.value } } : { ok: false, message: importRejectionMessage(kind, result.rejection) }
    }
    if (!read.ok) {
      // 読めた所までは出さない
      reset()
      rejection.value = read.message
      return
    }
    showCheck(read.source)
  }

  // 「列を選ぶ」の段階で、1行目が見出しの行かを選ぶ。
  // 「ない」との行き来では、列の名前と読む行が変わるので、列は、新しい列の名前から選び直す。
  // 決めていない状態で「ある」を選んだときは、表が変わらないので、選んだ列を残す
  function chooseCsvHeader(hasHeader: boolean): void {
    const current = csvFile.value
    const header: CsvHeaderState = hasHeader ? 'present' : 'absent'
    if (phase.value !== 'columns' || current === null || current.header === header) return
    csvFile.value = { records: current.records, header }
    if ((current.header === 'absent') === (header === 'absent')) return
    csvColumns.value = initialCsvColumns(csvTableOf(current.records, hasHeader))
    rejection.value = null
  }

  // 「列を選ぶ」の段階で、帳簿の項目に使う列を選ぶ（index は列の何番目か。null は選ばない）
  function chooseColumn(key: CsvColumnKey, index: number | null): void {
    if (phase.value !== 'columns' || csvColumns.value === null) return
    csvColumns.value = { ...csvColumns.value, [key]: index }
    rejection.value = null
  }

  // 「列を選ぶ」の段階から先へ進めるか（見出しの行があるかないかと、日付と、借方・貸方の勘定科目と金額の列が決まっている）
  const canReadColumns = computed(
    () => phase.value === 'columns' && csvFile.value !== null && csvFile.value.header !== 'undecided' && csvColumns.value !== null && hasRequiredCsvColumns(csvColumns.value),
  )

  // 選んだ列で仕訳を読み、「中身を確かめる」の段階へ進む。読めない行があれば、「列を選ぶ」の段階のまま、断る文を出す
  async function readColumns(): Promise<void> {
    const table = csvTable.value
    const columns = csvColumns.value
    if (!canReadColumns.value || table === null || columns === null) return
    readCount += 1
    const count = readCount
    rejection.value = null
    phase.value = 'reading'
    await waitForScreen()
    if (count !== readCount) return
    const result = await runSteps(readCsvColumnsSteps(table, columns), count)
    if (result === null || count !== readCount) return
    if (!result.ok) {
      phase.value = 'columns'
      rejection.value = importRejectionMessage('csv', result.rejection)
      return
    }
    showCheck({ type: 'csv', format: 'csv', journal: result.value })
  }

  // 開く窓でファイルを選ばせて、読み取る。「列を選ぶ」「中身を確かめる」の段階で選び直すときは、ファイルが選ばれるまで、今の内容を残す
  async function pickFile(): Promise<void> {
    if (phase.value === 'reading' || phase.value === 'importing' || isPicking.value) return
    pickCount += 1
    const count = pickCount
    isPicking.value = true
    try {
      const picked = await store.pickImportFile()
      // 窓を出している間に、取り込み元を変えた・やめた・取り込んだときは、選んだファイルを使わない
      if (picked.type === 'canceled' || count !== pickCount) return
      reset()
      rejection.value = null
      if (picked.type === 'tooLarge') {
        rejection.value = TOO_LARGE_MESSAGE
        return
      }
      await read(picked.name, picked.bytes)
    } catch (error) {
      console.error('取り込むファイルを読めない', error)
      // やめたあとの回の失敗は、次の回の画面に出さない
      if (count !== pickCount) return
      reset()
      rejection.value = unreadableFileMessage(describeReadFailure(error))
    } finally {
      if (count === pickCount) isPicking.value = false
    }
  }

  function clearAttempt(): void {
    reset()
    rejection.value = null
    // やめた読み取りが終わるのを待たずに、次のファイルを選べるようにする
    pickCount += 1
    isPicking.value = false
  }

  // 読み取り・列を選ぶ段階・中身を確かめる段階をやめて、最初の段階に戻る
  function cancel(): void {
    if (phase.value !== 'importing') clearAttempt()
  }

  // タブや帳簿を開き直すときは、選んだ取り込み元も含めて初めに戻す
  function resetPage(): void {
    clearAttempt()
    viewAtImport.value = null
    dismissedResult.value = null
    sourceKind.value = initialSourceKind()
  }

  // 取り込んだあとの判定（取り込みを取り消していない間だけある）。取り込みの保存が終わるまでと、取り込み元を選び直したあとは、出さない
  const shownResult = computed(() => {
    const result = store.importResult.value
    return phase.value === 'importing' || result === dismissedResult.value ? null : result
  })

  // 取り込み元を選ぶ。読み取ったもの・選んだ列・当て先を捨てて、最初の段階に戻る（帳簿は変えていない）。
  // 取り込んだあとの画面で押したときは、同じ取り込み元でも、次の取り込みを始める。取り込んでいる間は変えない
  function chooseSource(kind: ImportSourceKind): void {
    if (phase.value === 'importing') return
    if (kind === sourceKind.value && shownResult.value === null) return
    dismissedResult.value = store.importResult.value
    cancel()
    sourceKind.value = kind
  }

  function changeDraft(name: string, change: (draft: ImportNameDraft) => ImportNameDraft): void {
    const current = drafts.value.get(name)
    if (current === undefined) throw new Error(`「帳簿に無い勘定科目」の表に無い名前: ${name}`)
    rowDrafts.value = new Map(rowDrafts.value).set(name, change(current))
  }

  // 「どうするか」を選ぶ。target は、今ある勘定科目の ID・'create'（新しく作る）・null（決めていない）。
  // 新しく作るときの区分・KANA・確定申告の欄は、前に選んでいた値か、初めの当て先（.tien の区分）から入れる
  function chooseTarget(name: string, target: { type: 'existing'; accountId: string } | { type: 'create' } | null): void {
    const row = nameRows.value.find((item) => item.name === name)
    if (row === undefined) throw new Error(`「帳簿に無い勘定科目」の表に無い名前: ${name}`)
    changeDraft(name, (draft) => {
      if (target === null) return { ...draft, mode: 'undecided', accountId: null }
      if (target.type === 'existing') return { ...draft, mode: 'existing', accountId: target.accountId }
      // 前に区分を選んでいれば、そのときの値のまま
      if (draft.category !== null) return { ...draft, mode: 'create', accountId: null }
      return { mode: 'create', accountId: null, ...proposedCreation(row) }
    })
  }

  // 新しく作る勘定科目の区分を選ぶ。確定申告の欄は、区分の初めの値にする。
  // null は「選んでください」に戻したとき。決まっていない行に戻す（KANA は、打った値を残す）
  function chooseCategory(name: string, category: CategoryKey | null): void {
    changeDraft(name, (draft) => ({ ...draft, category, formLine: category === null ? null : defaultFormLine(category) }))
  }

  function setKana(name: string, kana: string): void {
    changeDraft(name, (draft) => ({ ...draft, kana }))
  }

  // 「新しく作る」の行で、KANA が初めの値（.tien の KANA。無ければ空）と違う行の名前
  function typedKanaNames(): string[] {
    return nameRows.value.filter((row) => {
      const draft = drafts.value.get(row.name)
      return draft !== undefined && draft.mode === 'create' && draft.kana !== proposedCreation(row).kana
    }).map((row) => row.name)
  }

  // KANA の打ちかけがあるか（あるときの取り消しは、帳簿を変えずに、打った KANA だけを戻す）
  const hasTypedKana = computed(() => typedKanaNames().length > 0)

  // 打ちかけの KANA を、初めの値に戻す
  function discardTypedKana(): void {
    const rowByName = new Map(nameRows.value.map((row) => [row.name, row]))
    const next = new Map(rowDrafts.value)
    for (const name of typedKanaNames()) {
      const row = rowByName.get(name)
      const draft = drafts.value.get(name)
      if (row === undefined || draft === undefined) throw new Error(`「帳簿に無い勘定科目」の表に無い名前: ${name}`)
      next.set(name, { ...draft, kana: proposedCreation(row).kana })
    }
    rowDrafts.value = next
  }

  function chooseFormLine(name: string, formLine: FormLineKey): void {
    changeDraft(name, (draft) => ({ ...draft, formLine }))
  }

  // 取り込めるか（中身を確かめる段階で、止める理由が1つも無い）
  const canImport = computed(() => phase.value === 'check' && report.value !== null && report.value.stops.length === 0)

  // 帳簿に取り込み、取り込めたかを返す。取り込めたら最初の段階に戻す（取り込んだあとの画面は、store の importResult から出す）
  async function importNow(): Promise<boolean> {
    const current = source.value
    if (!canImport.value || current === null) return false
    const view = { nameRows: nameRows.value, drafts: drafts.value, report: report.value }
    viewAtImport.value = view
    phase.value = 'importing'
    failure.value = null
    pickCount += 1
    isPicking.value = false
    try {
      const outcome = await store.importBook(current, choices.value)
      // タブや帳簿を開き直したあとの画面に、前の取り込み途中の表示を戻さない
      if (viewAtImport.value !== view) return outcome.ok
      if (outcome.ok || outcome.reason === 'cancelled') {
        reset()
        return outcome.ok
      }
      // 止める理由は、表に出る（帳簿が、確かめたあとに変わっていた）
      if (outcome.reason !== 'stopped') failure.value = outcome.reason === 'failed' ? importFailureMessage(outcome.message) : outcome.message
    } catch (error) {
      console.error('取り込めない', error)
      if (viewAtImport.value !== view) return false
      failure.value = importFailureMessage(describeOperationFailure(error))
    } finally {
      // 取り込みを抜けたら（取り込めた・取り込めなかった・例外）、今の帳簿での判定に戻す
      if (viewAtImport.value === view) viewAtImport.value = null
    }
    phase.value = 'check'
    return false
  }

  return {
    sourceKind: computed(() => shownResult.value === null ? sourceKind.value : initialSourceKind()),
    chooseSource,
    phase: computed(() => phase.value),
    // 選んだ列で読んでいる間か（読み取りの段階のうち、「列を選ぶ」のあとのもの）
    isReadingColumns: computed(() => phase.value === 'reading' && csvTable.value !== null),
    file: computed(() => file.value),
    csvTable,
    // 使う人が決めた、見出しの行があるか。まだ決めていない間（と、形の分からない CSV を読んでいない間）は null
    csvHasHeader: computed(() => (csvFile.value === null || csvFile.value.header === 'undecided' ? null : csvFile.value.header === 'present')),
    chooseCsvHeader,
    csvColumns: computed(() => csvColumns.value),
    chooseColumn,
    canReadColumns,
    readColumns,
    shownResult,
    rejection: computed(() => rejection.value),
    failure: computed(() => failure.value),
    nameRows: computed(() => (viewAtImport.value === null ? nameRows.value : viewAtImport.value.nameRows)),
    drafts: computed(() => (viewAtImport.value === null ? drafts.value : viewAtImport.value.drafts)),
    report: computed(() => (viewAtImport.value === null ? report.value : viewAtImport.value.report)),
    canImport,
    pickFile,
    cancel,
    resetPage,
    chooseTarget,
    chooseCategory,
    setKana,
    chooseFormLine,
    hasTypedKana,
    discardTypedKana,
    importNow,
  }
}
