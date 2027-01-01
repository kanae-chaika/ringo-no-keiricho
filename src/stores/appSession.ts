// アプリの起動と、はじめの画面・帳簿の画面の切り替え、画面の移動（order「2. アプリの枠」「6. アプリの設定」）。
// 帳簿を作ったあとと取り込んだあとの、事務手続の書類が無いことの知らせ（要件定義.md 5.11）と、印刷の画面を出す指定（要件定義.md 5.9「印刷・PDF」）も持つ。
// 帳簿の読み書きと設定の保存は store に任せ、ここでは手順だけを持つ。
import { computed, reactive, shallowRef } from 'vue'
import { cashbookTabKey, isMissingProcedureNoticeNeeded, listGeneralLedgerAccounts, voucherScreenOf } from '@core/ledger'
import type { CashbookField } from '@core/input'
import type { CashbookRowInput, CashbookTabTarget, DraftRow, HistoryCondition, JournalAccountChoice, JournalOrder, Period, ProcedureSaveMode, SubAccountChoice } from '@core/ledger'
import type { Procedure, Statement, Voucher, VoucherKind } from '@core/model'
import { formatDateTime } from './dateTime'
import { describeOpenFailure, describeOperationFailure } from './errorText'
import type { CreateLedgerInput, CreateLedgerResult, CreateRevisionResult, LedgerStore, LedgerTarget, OpenLedgerFailure, RestoreBackupResult, SaveCurrentPointResult } from './ledger'
import { createJournalSearchState } from './journalSearch'
import { createPageHistory } from './pageHistory'
import { createPageState } from './pageState'
import type { LedgerSubAccount, TrialBalanceLayout } from './pageState'
import { DEFAULT_PAGE, canOpenInPane, isPageId, menuPageOf } from './pages'
import type { PageId } from './pages'
import { createScreenTabs } from './screenTabs'

// 移った先の画面に渡す指定
// カードの設定の画面で開くカード。isAdding が真なら、新しいカードを足す欄を開く（カードの画面の「＋」）
export type CardSettingRequest = { cardId: string | null; isAdding: boolean }

type PageRequest =
  | { type: 'voucher'; voucherId: string }
  | { type: 'cardUse'; cardUseId: string }
  | { type: 'history'; no: number }
  | { type: 'cardSetting'; request: CardSettingRequest }
  // カードの画面で出すカードのタブ（カードの設定の「カードの画面へ戻る」）
  | { type: 'card'; cardId: string }
  // 使い方の画面で出す項目（事務手続の書類のリンク）
  | { type: 'usage'; sectionId: string }

// 印刷の画面に出す帳票と、帳票の画面で選んでいた値（印刷の画面の最初の値）。
// 仕訳日記帳の account は null が「すべて」。事務手続の書類は、画面で選んでいる書類の適用する日（from）
// 補助元帳は、画面に出している勘定科目と補助科目。補助残高一覧表の account は null が「補助科目があるものすべて」
// 合計残高試算表の statement は画面で見ている表（「出すもの」の最初の値）、layout は損益計算書の並べ方
export type PrintRequest =
  | { type: 'journal'; period: Period; account: JournalAccountChoice | null; order: JournalOrder }
  | { type: 'ledger'; period: Period; account: JournalAccountChoice }
  | { type: 'subsidiaryLedger'; period: Period; account: JournalAccountChoice; subAccount: SubAccountChoice }
  | { type: 'subAccountBalances'; period: Period; account: JournalAccountChoice | null }
  | { type: 'trialBalance'; period: Period; statement: Statement; layout: TrialBalanceLayout; isInactiveHidden: boolean }
  | { type: 'history'; condition: HistoryCondition }
  | { type: 'procedures'; from: string }
  | { type: 'usage' }

// 事務手続の書類の画面の入力欄の値。入力の期限は、プルダウンで選んだもの（deadlineChoice）と、「その他（自由記入）」の欄に書いたもの（freeDeadline）に分けて持つ
export type ProcedureForm = {
  // 適用する日（保存形式）。入っていなければ空文字
  from: string
  operator: string
  deadlineChoice: string
  freeDeadline: string
  location: string
  other: string
}

// 事務手続の書類の画面の、打ちかけの入力（無ければ null）と、開いている入力欄の種類（「修正」「次の書類を作る」。どちらも押していなければ null）
// target は、入力欄を開いていたときの最後の書類（まだ無ければ null）
export type ProcedureDraft = { target: Procedure | null; form: ProcedureForm | null; editMode: ProcedureSaveMode | null }

// 出納帳で行を入力している途中に、ほかの画面へ移ったときの行。voucher は移る前に保存した伝票（戻ったときに、変わっていないかを見る）。
// input と texts は、保存では残らない読めない値と、候補から選んでいない文字も含む、打ちかけのままの値
export type CashbookResume = {
  voucher: Voucher
  target: CashbookTabTarget
  // 離れたときに選んでいたタブ。口座全体のタブで複製した行は、保存する先（target）と違うことがある
  tabKey: string
  period: Period
  field: CashbookField
  input: CashbookRowInput
  texts: { counterpart: string; subAccount: string }
}

// 事務手続の書類が無いことを知らせる窓に出すもの。cause は、知らせるきっかけ（帳簿を作った・取り込んだ）
export type ProcedureNotice = { year: number; cause: 'created' | 'imported' }

export type AppSessionDeps = {
  store: LedgerStore
  isSecondary?: boolean
  now: () => Date
}

// loading: 起動して設定を読むまで。start: はじめの画面。book: 帳簿の画面（ヘッダー・メニュー・中身）
export type AppView = 'loading' | 'start' | 'book'

export function createAppSession(deps: AppSessionDeps) {
  const { store } = deps
  const view = shallowRef<AppView>('loading')
  // 帳簿を開けなかったときの、store が返した理由（はじめの画面に出す）
  const startFailure = shallowRef<(OpenLedgerFailure & { bookFolder: string | null }) | null>(null)
  // 起動（設定を読む・帳簿を開く）が例外で止まったときの理由（はじめの画面に出す）
  const launchError = shallowRef<string | null>(null)
  // 最後の「現在の時点を保存」の結果（まだ押していなければ null）。押すたびに新しい値を入れる
  const savePointNotice = shallowRef<SaveCurrentPointResult | null>(null)
  const history = createPageHistory(DEFAULT_PAGE)
  // 開いた画面のタブ（要件定義.md 3章「開いた画面のタブ」）。保存せず、帳簿を開くたびに出納帳のタブ1つに戻す
  const tabs = createScreenTabs(DEFAULT_PAGE)
  // 今の画面へ、開いているタブを押して（か、隣のタブを閉じて）移ったか。メニュー・「戻る」「進む」・帳簿を開いたときは偽。
  // 振替伝票の画面が、出していた伝票を出し直すかを決める（要件定義.md 5.4）
  const isEnteredFromTab = shallowRef(false)
  // 移った先の画面に渡す指定。出納帳・振替伝票・カードの画面で出す伝票か、カードの画面で出す利用か、訂正・削除の履歴で絞り込む番号。
  // 移動の履歴には入れない（「戻る」「進む」で開き直したときに残さないため）。指定は1つだけ持ち、新しい指定で前の指定は消える
  let pageRequest: PageRequest | null = null
  // 帳票の「行を見る」か「次へ」で開いた入力途中の行（開いたときの中身）。ほかの移動をしたら null にする
  const reviewedDraft = shallowRef<DraftRow | null>(null)
  // 訂正・削除の履歴の絞り込みに、番号の指定（仕訳日記帳の「訂正済」）で入れた番号。指定で開いていなければ null
  let requestedHistoryNo: number | null = null
  // 指定した回数。同じ画面を出したまま指定されたときも、画面を作り直して指定を取り出すための key に使う
  const pageRequestCount = shallowRef(0)
  // 事務手続の書類が無いことを知らせる窓。出していなければ null。
  // 帳簿を開くたびに消す（開き直した帳簿では、もう出さない。要件定義.md 5.11）
  const procedureNotice = shallowRef<ProcedureNotice | null>(null)
  // 取り込むために帳簿を作り、まだ取り込んでいないか。その間は知らせを待たせ、取り込まずにほかの画面へ移ったときに出す
  let isNoticeWaitingForImport = false
  // 仕訳の検索の言葉と条件。画面を離れても残し、帳簿を開き直したときに消す
  const search = createJournalSearchState(store)
  // 帳票の絞り込みと、勘定科目の追加の欄の打ちかけ。画面を離れても残し、帳簿を開き直したときに消す
  const pageState = createPageState(store)
  // 検索の画面を開いた回数。検索の画面を出したまま開いたときも、画面を作り直して言葉の欄にフォーカスを置くための key に使う
  const searchRequestCount = shallowRef(0)
  // command + F で検索を開かないよう登録している画面の数（ブックマークの変更の画面を出している間は1）
  const searchShortcutSuppressionCount = shallowRef(0)
  // 印刷の画面の指定。出していなければ null。移動の履歴には入れない（「見ていた画面」に書かないため）。
  // 帳簿を開くたび・はじめの画面に戻るたびに消す（前の帳簿の印刷の画面を残さない）
  const printRequest = shallowRef<PrintRequest | null>(null)
  // 事務手続の書類の画面を離れている間（ほかの画面・印刷の画面）預かる、打ちかけの入力。
  // openedCount は預けたときの帳簿。書類の画面に戻ったときに1回だけ取り出す。帳簿を開き直したときと、はじめの画面に戻ったときは捨てる
  let procedureDraft: { openedCount: number; draft: ProcedureDraft } | null = null

  // 出納帳を離れている間預かる、入力の途中の行。扱いは procedureDraft と同じ
  let cashbookResume: { openedCount: number; resume: CashbookResume } | null = null

  // 家のボタンではじめの画面に来る前に開いていた帳簿（はじめの画面の「<事業所の名前>（<年>年）に戻る」）。
  // 帳簿を開いたら消す。保存しないので、アプリを起動したときは無い
  const leftBook = shallowRef<{ folder: string; fileName: string; officeName: string; year: number } | null>(null)
  let isReturning = false

  function clearStartFailure(): void {
    startFailure.value = null
  }

  // 年度のフォルダの帳簿を開き、出納帳を出す。画面の指定があれば、開けたあとに移る。開けなければ、はじめの画面で理由を持つ。
  // fileName は、開く年度のファイルの名前（年度の画面の行の「開く」）。渡さなければ、前に開いていた年度のファイルを開く
  // 「ほかのパソコンで開いている」の知らせに答えずに閉じたときは、今の画面のまま（起動しているところなら、はじめの画面）。
  async function openBook(folder: string, fileName?: string, page = DEFAULT_PAGE, replaceRecentFolder?: string): Promise<void> {
    await openBookThen(folder, fileName, () => {
      if (page !== DEFAULT_PAGE) navigate(page)
    }, replaceRecentFolder)
  }

  // はじめの画面から、来る前に開いていた帳簿に戻る。見ていた画面と、開いていたタブ・絞り込み・「戻る」「進む」の行き先も戻す。
  // 開けなかったときは openBook と同じ。続けて押したときは、1回だけ受ける
  async function returnToBook(): Promise<void> {
    const book = leftBook.value
    if (book === null || isReturning) return
    isReturning = true
    // 帳簿を開くと絞り込みは初めの値に戻るので、開く前に写しておく（別ウインドウへ渡すときと同じ形）。
    // 家のボタンを押した時点では写さない（振替伝票の画面は、出していた伝票を、画面が外れるときに書くため）
    const state: ReturnType<typeof exportPaneState> = JSON.parse(JSON.stringify(exportPaneState()))
    const historyNo = requestedHistoryNo
    try {
      await openBookThen(book.folder, book.fileName, () => {
        importPaneState(state)
        requestedHistoryNo = historyNo
      })
    } finally {
      isReturning = false
    }
  }

  // 帳簿を開き、開けたら showPages で画面を選ぶ。出納帳をいったん描かないよう、開いてから showPages までは待たない
  async function openBookThen(folder: string, fileName: string | undefined, showPages: () => void, replaceRecentFolder?: string): Promise<void> {
    if (deps.isSecondary) return
    if (view.value === 'book' && beforeBookSwitch && !(await beforeBookSwitch())) return
    const result = await store.openLedger(folder, fileName, replaceRecentFolder)
    if (!result.ok && 'cancelled' in result) {
      if (view.value === 'loading') view.value = 'start'
      return
    }
    if (!result.ok) {
      // はじめの画面に移るので、開いていた帳簿があれば閉じる（showStart と同じ）
      void store.backUpOpenLedger()
      clearBookRequests()
      startFailure.value = { ...result, bookFolder: result.pendingSave ? null : folder }
      view.value = 'start'
      return
    }
    showOpenedBook()
    showPages()
  }

  // ほかのパソコンと食い違ったときの「保存されている内容を読み直す」（保存形式.md 7章）。開き直せたら、帳簿を開いたときと同じく、前の帳簿の指定を片づける。
  // 読み直せなかったときは、その理由を返す（帳簿と画面はそのまま）
  async function resolveConflictByReload(): Promise<string | null> {
    if (store.folder.value === null) throw new Error('帳簿を開いていない')
    if (beforeBookSwitch && !(await beforeBookSwitch())) return '別ウインドウを閉じられません'
    const failure = await store.resolveConflictByReload()
    if (failure === null) showOpenedBook()
    return failure
  }

  // 帳簿を開いた（開けなかった）ときに、前の帳簿の画面への指定と預かった入力を捨てる
  function clearBookRequests(): void {
    pageRequest = null
    reviewedDraft.value = null
    procedureNotice.value = null
    isNoticeWaitingForImport = false
    printRequest.value = null
    procedureDraft = null
    cashbookResume = null
    requestedHistoryNo = null
  }

  // 開いた帳簿の、出納帳を出す。開いていたタブは残さず、出納帳のタブ1つにする（要件定義.md 3章「開いた画面のタブ」）
  function showOpenedBook(): void {
    clearBookRequests()
    leftBook.value = null
    startFailure.value = null
    launchError.value = null
    // 前の帳簿の移動へは戻れないよう、履歴は作り直す
    history.reset(DEFAULT_PAGE)
    tabs.reset(DEFAULT_PAGE)
    isEnteredFromTab.value = false
    view.value = 'book'
  }

  // PDF の保存か印刷をしている間、終わるのを待てるもの。していなければ null
  let exporting: Promise<void> | null = null

  // PDF の保存・印刷をする。窓を出している間に帳簿が切り替わると、別の画面が PDF・紙になるので、終わるまで OS からの開く要求を待たせる
  async function runExport<T>(action: () => Promise<T>): Promise<T> {
    let finish = (): void => {}
    const current = new Promise<void>((resolve) => {
      finish = resolve
    })
    exporting = current
    try {
      return await action()
    } finally {
      if (exporting === current) exporting = null
      finish()
    }
  }

  // OS から開く要求が来た（Finder でダブルクリックした）帳簿を開く。いくつか来ていたら、最後に来たものを開く。要求が無ければ false。
  // PDF の保存・印刷をしている間に来た要求は、終わってから開く
  let beforeFinder: (() => Promise<void>) | undefined
  async function waitForExport() {
    while (exporting !== null) await exporting
  }
  async function openRequestedBook(): Promise<boolean> {
    if (beforeFinder) await beforeFinder()
    else await waitForExport()
    const requested = (await store.takeOpenRequests()).at(-1)
    if (requested === undefined) return false
    await openSelectedBook(requested)
    return true
  }

  // 起動。OS から開く要求が来ていればその帳簿を開く。要求がなければ、はじめの画面で帳簿を選べるようにする。
  // 途中で例外になったときは、はじめの画面で理由を出す（画面が出ないままにしないため）。
  async function start(): Promise<void> {
    try {
      await launch()
    } catch (error) {
      launchError.value = `起動できません: ${describeOperationFailure(error)}`
      view.value = 'start'
    }
  }

  async function launch(): Promise<void> {
    await store.initialize()
    // 起動したあとに来た要求は、来たときに開く（起動の前に来ていた要求は、下で取り出す）
    store.onOpenRequested(() => {
      openRequestedBook().catch((error: unknown) => console.error('開く要求の帳簿を開けない', error))
    })
    // メニューバーの「表示」の項目。書けなかったときの失敗は、ここで止めずに投げたままにする（キーとボタンと同じ）
    store.onZoomRequested((action) => {
      void store.changeZoom(action)
    })
    // メニューバーの「ファイル」の「履歴をクリア」。帳簿を開いていても、はじめの画面でも受ける
    store.onClearRecentBooksRequested(() => {
      store.clearRecentBooks().catch((error: unknown) => console.error('最近開いた帳簿の一覧を消せない', error))
    })
    if (await openRequestedBook()) return
    view.value = 'start'
  }

  // 開く窓で年度のフォルダを選ばせ、その帳簿を開く。選ばなかったときは何もしない。
  async function chooseAndOpen(page?: PageId, replaceRecentFolder?: string): Promise<void> {
    if (deps.isSecondary) return
    const folder = await store.pickYearFolder()
    if (folder !== null) await openSelectedBook(folder, page, replaceRecentFolder)
  }

  async function openSelectedBook(folder: string, page?: PageId, replaceRecentFolder?: string): Promise<void> {
    try {
      await openBook(folder, undefined, page, replaceRecentFolder)
    } catch (error) {
      if (view.value === 'book') throw error
      startFailure.value = { ok: false, bookFolder: folder, path: folder, message: describeOpenFailure(error, folder), issues: [] }
      view.value = 'start'
    }
  }

  // 新しい帳簿を作って開く。作れなかったときは store の結果をそのまま返す（はじめの画面が理由を出す）。
  // 開けたら、事務手続の書類が無いことを知らせるかを決める。データの取り込みを出すときは、取り込みの途中に出ないよう、あとで決める。
  async function createAndOpen(input: CreateLedgerInput, page?: PageId): Promise<CreateLedgerResult> {
    if (deps.isSecondary) return { ok: false, cancelled: true }
    const created = await store.createLedger(input)
    if (!created.ok) return created
    await openBook(created.folder, undefined, page)
    if (view.value === 'book') {
      if (page === 'import') isNoticeWaitingForImport = true
      else notifyMissingProcedureIfNeeded()
    }
    return created
  }

  // 開いている年度の翌年の帳簿を作って開く（要件定義.md 6章）。作れなかったときは store の結果をそのまま返す（年度の画面が理由を出す）。
  // 開いたら出納帳を出し、事務手続の書類が無いことを知らせるかを決める。
  async function createNextYearAndOpen(): Promise<CreateLedgerResult> {
    if (deps.isSecondary) return { ok: false, cancelled: true }
    const created = await store.createNextYear()
    if (!created.ok) return created
    await openBook(created.folder)
    if (view.value === 'book') notifyMissingProcedureIfNeeded()
    return created
  }

  // 開いている確定済みの年度を複製して修正版を作り、その修正版を開く。作れなかったときは store の結果をそのまま返す（年度の画面が理由を出す）。
  async function createRevisionAndOpen(): Promise<CreateRevisionResult> {
    if (deps.isSecondary) return { ok: false, cancelled: true }
    const folder = store.folder.value
    if (folder === null) throw new Error('帳簿を開いていない')
    const created = await store.createRevision()
    if (created.ok) await openBook(folder, created.fileName)
    return created
  }

  // 開いている帳簿に事務手続の書類が無ければ、窓で知らせる（白色申告の年度・書類があるときは知らせない）。
  // 新しい帳簿か翌年の帳簿を作ったときと、データを取り込んだときに呼ぶ
  function notifyMissingProcedureIfNeeded(cause: ProcedureNotice['cause'] = 'created'): void {
    const office = store.office.value
    const year = store.year.value
    if (office === null || year === null || !isMissingProcedureNoticeNeeded(office, year)) return
    procedureNotice.value = { year: year.year, cause }
  }

  // 取り込むために作った帳簿で、取り込まずにほかの画面へ移ったら、待たせていた知らせを出す（取り込んでいる間は、画面を移れない）。
  // 書類の画面へ移ったときは、もう書類を作るところなので出さない
  function showWaitingNoticeOnLeave(): void {
    if (!isNoticeWaitingForImport || history.current.value === 'import') return
    isNoticeWaitingForImport = false
    if (history.current.value !== 'procedures') notifyMissingProcedureIfNeeded()
  }

  // データの取り込みの「取り込む」。取り込めて、書類が無ければ知らせる（入口や回数によらず、取り込むたびに見る）
  async function importData(): Promise<void> {
    const openedCount = store.openedCount.value
    const isImported = await pageState.importFlow.importNow()
    // 取り込んでいる間に帳簿を開き直した・はじめの画面に戻ったときは、別の帳簿の知らせになるので出さない
    if (!isImported || store.openedCount.value !== openedCount || view.value !== 'book') return
    isNoticeWaitingForImport = false
    notifyMissingProcedureIfNeeded('imported')
  }

  // 知らせの窓の「あとで作る」
  function closeProcedureNotice(): void {
    procedureNotice.value = null
  }

  // 知らせの窓の「書類を作る」
  function openProceduresFromNotice(): void {
    procedureNotice.value = null
    navigate('procedures')
  }

  // メニューにある画面だけを「見ていた画面」に書く（検索の画面は書かない）。帳簿を開くときは、見ていた画面ではなく出納帳を出す（要件定義.md 3章「開いた画面のタブ」）
  function rememberCurrentPage(): void {
    const page = history.current.value
    if (deps.isSecondary || !isPageId(page)) return
    // 書けなかったときの失敗は、呼び出し元（画面の操作）では扱えないので、ここで止めずに投げたままにする
    void store.rememberPage(page)
  }

  // 画面を移ったあとに、移った画面のタブを開き（無ければ末尾に足す。閉じた画面へ「戻る」「進む」で移ったときも）、見ていた画面に書く。
  // isFromTab は、開いているタブを押して（か、隣のタブを閉じて）移ったか
  function enterCurrentPage(isFromTab: boolean): void {
    isEnteredFromTab.value = isFromTab
    tabs.open(menuPageOf(history.current.value))
    rememberCurrentPage()
    showWaitingNoticeOnLeave()
  }

  // 印刷の画面を出しているときも、画面を移ったら印刷の画面を閉じる（開始残高の知らせの「勘定科目を見る」）。
  // 「この時点に戻す」をしている間は移らない（入力の画面へ移ると、戻した内容の書き込みを待つ間に帳簿を変えられるため。保存形式.md 6章）。
  // goBack・goForward・openSearch・showStart・saveCurrentPoint も、同じ間は何もしない
  function navigate(page: PageId): void {
    if (deps.isSecondary && !canOpenInPane(page)) return
    if (store.isRestoringBackup.value) return
    pageRequest = null
    reviewedDraft.value = null
    printRequest.value = null
    // 番号を指定して開いた履歴の絞り込みは、メニューから開き直したときには残さない。開いたあとに自分で変えた絞り込みは残す
    if (page === 'revisionHistory' && requestedHistoryNo !== null) {
      if (pageState.isHistoryNoOnly(requestedHistoryNo)) pageState.resetHistory()
      requestedHistoryNo = null
    }
    if (history.navigate(page)) enterCurrentPage(false)
  }

  // 開いているタブを押して、その画面へ移る。タブごとに覚えた値（pageState）で出す。指定して開いた伝票などは残さない
  // 「カード」のタブは、離れたときに出していた画面（カードの画面か、カードの設定）に戻す
  function selectTab(page: PageId): void {
    if (deps.isSecondary && !canOpenInPane(page)) return
    if (store.isRestoringBackup.value) return
    pageRequest = null
    reviewedDraft.value = null
    printRequest.value = null
    if (history.navigate(history.findLatest((item) => menuPageOf(item) === page) ?? page)) enterCurrentPage(true)
  }

  // タブの × で閉じる。タブが1つだけのときは閉じない。見ているタブを閉じたら、隣のタブへ移る（移動の履歴にも入れる）。
  // 入力途中の行は、画面を離れたときと同じく、外れる画面が保存する（出納帳は続きから入力できるよう預ける）。見ていないタブの画面は、もう外れている
  function closeTab(page: PageId): void {
    if (store.isRestoringBackup.value || !tabs.canClose.value) return
    if (page === menuPageOf(history.current.value)) {
      const next = tabs.neighborOf(page)
      if (next === null) return
      selectTab(next)
    }
    tabs.close(page)
    if (page === 'import') pageState.importFlow.resetPage()
  }

  // 仕訳の検索の画面へ移る（ヘッダーのボタンと command + F）
  function openSearch(): void {
    if (store.isRestoringBackup.value) return
    navigate('search')
    searchRequestCount.value += 1
  }

  // command + F で検索を開かないようにする（画面を離れると打ちかけの値が消える画面が、出している間だけ登録する）。
  // ヘッダーのボタンからは開ける。戻り値を呼ぶと、登録をやめる（2回目からは何もしない）
  function suppressSearchShortcut(): () => void {
    searchShortcutSuppressionCount.value += 1
    let isReleased = false
    return () => {
      if (isReleased) return
      isReleased = true
      searchShortcutSuppressionCount.value -= 1
    }
  }

  // 伝票を指定して、その伝票を入力した画面へ移る。
  // 画面は kind で決める。帳簿に無い伝票でも、入力した画面を開くため
  function showVoucher(target: { voucherId: string; kind: VoucherKind }): void {
    navigate(voucherScreenOf(target.kind))
    pageRequest = { type: 'voucher', voucherId: target.voucherId }
    pageRequestCount.value += 1
  }

  // 勘定科目の総勘定元帳を、渡した期間で開く（合計残高試算表の勘定科目の行。要件定義.md 5.6）。
  // 元帳の探す欄の言葉は消す（残っていると、選んだ勘定科目が一覧に無く、別の勘定科目が出るため）。
  // 取引も開始残高も無い勘定科目は元帳の初めの一覧に入らないので、そのときだけ探す欄に勘定科目の名前を入れて出す。
  // 補助元帳を見たあとでも、総勘定元帳で出す
  function showGeneralLedger(accountId: string, period: Period): void {
    const year = store.year.value
    if (year === null) throw new Error('帳簿を開いていない')
    const account = year.accounts.find((item) => item.id === accountId)
    if (account === undefined) throw new Error(`勘定科目 ${accountId} がありません`)
    const isListed = listGeneralLedgerAccounts(year, period).some((item) => item.accountId === accountId)
    const { ledger } = pageState
    ledger.kind.value = 'general'
    ledger.period.value = period
    ledger.query.value = isListed ? '' : account.name
    ledger.accountId.value = accountId
    navigate('generalLedger')
  }

  // 補助科目（か、補助科目を付けていない分）の補助元帳を、渡した期間で開く（補助残高一覧表の補助科目の行。要件定義.md 5.6）。
  // 補助元帳の左の一覧には、補助科目のある勘定科目が取引の有無にかかわらず出るので、探す欄の言葉は消すだけでよい
  function showSubsidiaryLedger(target: LedgerSubAccount, period: Period): void {
    const { ledger } = pageState
    ledger.kind.value = 'subsidiary'
    ledger.period.value = period
    ledger.query.value = ''
    ledger.accountId.value = target.accountId
    ledger.subAccount.value = { accountId: target.accountId, subAccountId: target.subAccountId }
    navigate('generalLedger')
  }

  // 入力途中の行を直すために、入力した画面で開く（帳票の「行を見る」と、開いた画面の「次へ」）。
  // 入力途中のカードの利用は、伝票がまだ無いので、利用の ID で指定してカードの画面を開く
  function reviewDraft(row: DraftRow): void {
    if (row.type === 'voucher') {
      showVoucher({ voucherId: row.voucher.id, kind: row.voucher.kind })
    } else {
      navigate('card')
      pageRequest = { type: 'cardUse', cardUseId: row.cardUse.id }
      pageRequestCount.value += 1
    }
    reviewedDraft.value = row
  }

  // カードの設定の画面へ移る（カードの画面の「＋」と「カードの設定」）
  function openCardSetting(request: CardSettingRequest): void {
    navigate('cardSetting')
    pageRequest = { type: 'cardSetting', request }
    pageRequestCount.value += 1
  }

  // カードの画面へ移り、そのカードのタブを出す（カードの設定の「カードの画面へ戻る」）。cardId が null なら、先頭のタブ
  function showCard(cardId: string | null): void {
    navigate('card')
    if (cardId === null) return
    pageRequest = { type: 'card', cardId }
    pageRequestCount.value += 1
  }

  // 伝票の番号で絞り込んだ状態で、訂正・削除の履歴の画面へ移る（仕訳日記帳の「訂正済」から使う）
  function showVoucherHistory(no: number): void {
    navigate('revisionHistory')
    pageRequest = { type: 'history', no }
    requestedHistoryNo = no
    pageRequestCount.value += 1
  }

  // 使い方の画面へ移り、指定した項目を出す（事務手続の書類の画面と、書類が無いことを知らせる窓のリンク）。窓を出していれば閉じる。
  // 使い方の画面の上に出た窓から押したときも、画面を作り直して、その項目に切り替える
  function showUsageSection(sectionId: string): void {
    procedureNotice.value = null
    navigate('usage')
    pageRequest = { type: 'usage', sectionId }
    pageRequestCount.value += 1
  }

  // 指定された使い方の項目の ID を取り出す。1回取り出すと、指定は無くなる。指定が使い方の項目でなければ null で、指定はそのまま
  function takeRequestedUsageSectionId(): string | null {
    if (pageRequest?.type !== 'usage') return null
    const { sectionId } = pageRequest
    pageRequest = null
    return sectionId
  }

  // 指定された伝票の ID を取り出す。1回取り出すと、指定は無くなる。指定が伝票でなければ null で、指定はそのまま
  function takeRequestedVoucherId(): string | null {
    if (pageRequest?.type !== 'voucher') return null
    const { voucherId } = pageRequest
    pageRequest = null
    return voucherId
  }

  // 指定されたカードの利用の ID を取り出す。1回取り出すと、指定は無くなる。指定がカードの利用でなければ null で、指定はそのまま
  function takeRequestedCardUseId(): string | null {
    if (pageRequest?.type !== 'cardUse') return null
    const { cardUseId } = pageRequest
    pageRequest = null
    return cardUseId
  }

  // 指定された履歴の番号を取り出す。1回取り出すと、指定は無くなる。指定が履歴の番号でなければ null で、指定はそのまま
  // カードの設定の画面が、開くカードの指定を1回だけ取り出す
  function takeCardSettingRequest(): CardSettingRequest | null {
    if (pageRequest?.type !== 'cardSetting') return null
    const { request } = pageRequest
    pageRequest = null
    return request
  }

  // カードの画面が、出すカードのタブの指定を1回だけ取り出す
  function takeRequestedCardId(): string | null {
    if (pageRequest?.type !== 'card') return null
    const { cardId } = pageRequest
    pageRequest = null
    return cardId
  }

  function takeRequestedHistoryNo(): number | null {
    if (pageRequest?.type !== 'history') return null
    const { no } = pageRequest
    pageRequest = null
    return no
  }

  function goBack(): void {
    if (store.isRestoringBackup.value) return
    pageRequest = null
    reviewedDraft.value = null
    if (history.goBack()) enterCurrentPage(false)
  }

  function goForward(): void {
    if (store.isRestoringBackup.value) return
    pageRequest = null
    reviewedDraft.value = null
    if (history.goForward()) enterCurrentPage(false)
  }

  // 帳票の画面から印刷の画面を開く
  function openPrint(request: PrintRequest): void {
    printRequest.value = request
  }

  // 印刷の画面の「‹」。帳票の画面に戻る（帳票の画面は作り直すが、絞り込みは pageState に、事務手続の書類の打ちかけの入力は procedureDraft に残っている）
  function closePrint(): void {
    printRequest.value = null
  }

  // 事務手続の書類の画面が、無くなる直前に、打ちかけの入力を預ける
  function keepProcedureDraft(draft: ProcedureDraft): void {
    procedureDraft = { openedCount: store.openedCount.value, draft }
  }

  // 預かった打ちかけの入力を取り出す。1回取り出すと無くなる。預かっていないとき・預けたあとに帳簿を開き直したときは null
  function takeProcedureDraft(): ProcedureDraft | null {
    const kept = procedureDraft
    procedureDraft = null
    return kept !== null && kept.openedCount === store.openedCount.value ? kept.draft : null
  }

  // 出納帳の画面が、無くなる直前に、入力の途中の行を預ける
  function keepCashbookResume(resume: CashbookResume): void {
    cashbookResume = { openedCount: store.openedCount.value, resume }
  }

  // 預かった入力の途中の行を取り出す。1回取り出すと無くなる。預かっていないとき・預けたあとに帳簿を開き直したときは null
  function takeCashbookResume(): CashbookResume | null {
    const kept = cashbookResume
    cashbookResume = null
    return kept !== null && kept.openedCount === store.openedCount.value ? kept.resume : null
  }

  async function requestSaveCurrentPoint(): Promise<SaveCurrentPointResult | null> {
    if (store.isRestoringBackup.value) return null
    return store.saveCurrentPoint()
  }

  // 「現在の時点を保存」（command + S と、年度の画面のボタン）。結果は、ヘッダーが数秒だけ知らせる
  async function saveCurrentPoint(): Promise<void> {
    try {
      const result = await requestSaveCurrentPoint()
      if (result !== null) savePointNotice.value = result
    } catch (error) {
      console.error('現在の時点を保存できない', error)
      savePointNotice.value = { type: 'failed', message: describeOperationFailure(error) }
    }
  }

  // 「この時点に戻す」（年度の画面）。ファイルに書けなかったための失敗は、ヘッダーも数秒だけ知らせる（「現在の時点を保存」で書けなかったときと同じ知らせ）
  async function restoreBackup(target: LedgerTarget, name: string): Promise<RestoreBackupResult> {
    const result = await store.restoreBackup(target, name)
    if (!result.ok && result.reason === 'failed' && result.isWriteFailure) savePointNotice.value = { type: 'failed', message: result.message }
    return result
  }

  // はじめの画面へ戻る。開いていた帳簿の、その日の自動のバックアップを取る（終わるのを待たずに画面を切り替える。保存形式.md 6章）
  function showStart(): void {
    if (deps.isSecondary) return
    if (store.isRestoringBackup.value) return
    if (beforeBookSwitch) {
      void beforeBookSwitch().then(canSwitch => { if (canSwitch) returnToStart() })
    } else returnToStart()
  }

  function returnToStart(): void {
    const { folder, openedYearFile, office, year } = store
    if (folder.value !== null && openedYearFile.value !== null && office.value !== null && year.value !== null) {
      leftBook.value = {
        folder: folder.value, fileName: openedYearFile.value, officeName: store.officeDisplayName.value, year: year.value.year,
      }
    }
    void store.backUpOpenLedger()
    pageRequest = null
    reviewedDraft.value = null
    printRequest.value = null
    procedureDraft = null
    cashbookResume = null
    startFailure.value = null
    view.value = 'start'
  }

  // 今日の日付（保存形式の YYYY-MM-DD。この端末の暦）
  function today(): string {
    return formatDateTime(deps.now()).slice(0, 10)
  }

  let beforeBookSwitch: (() => Promise<boolean>) | undefined
  const { cashbook, card, cardSetting, transfer, descriptions, accounts, journal, ledger, subAccountBalances, trialBalance, yearlyTrend } = pageState
  const fields = reactive({ cashbook, card, cardSetting, transfer, descriptions, accounts, journal, ledger, subAccountBalances, trialBalance, yearlyTrend, history: pageState.history, search })

  function exportPaneState() {
    return {
      pages: tabs.pages.value.slice(), history: history.snapshot(), fields,
      addedTabs: store.addedCashbookTabs.value,
    }
  }

  function showPane(page: PageId): void {
    if (deps.isSecondary && !canOpenInPane(page)) return
    history.reset(page)
    tabs.reset(menuPageOf(page))
    view.value = 'book'
  }

  function importPaneState(state: ReturnType<typeof exportPaneState>): void {
    const isKnown = (page: PageId) => (!deps.isSecondary || canOpenInPane(page)) &&
      (isPageId(page) || page === 'search' || page === 'cardSetting')
    if (!state.pages.length || !state.pages.every(isKnown) || !state.history.entries.every(isKnown) ||
        !state.pages.includes(menuPageOf(state.history.entries[state.history.index]))) throw new Error('画面の指定が正しくありません')
    pageRequest = null
    reviewedDraft.value = null
    requestedHistoryNo = null
    showPane(state.pages[0])
    state.pages.forEach(tabs.open)
    // 左を閉じて取り込みのタブが無くなったときも、タブを閉じたときと同じく、途中の内容を捨てる
    if (!tabs.pages.value.includes('import')) pageState.importFlow.resetPage()
    history.restore(state.history)
    isEnteredFromTab.value = true
    for (const group of Object.keys(fields) as (keyof typeof fields)[]) {
      const values = state.fields[group]
      for (const key of Object.keys(fields[group])) {
        if (values && Object.hasOwn(values, key)) Reflect.set(fields[group], key, Reflect.get(values, key))
      }
    }
    for (const tab of state.addedTabs) store.addCashbookTab(tab)
    // 左の行は画面を離れたときに保存済み。口座や期間が違う右の画面を、その行の入力で上書きしない。
    const resume = cashbookResume?.resume
    if (resume && (![resume.tabKey, cashbookTabKey(resume.target)].includes(cashbook.tabKey.value ?? '') || resume.period.type !== cashbook.period.value.type ||
      (resume.period.type === 'month' && cashbook.period.value.type === 'month' && resume.period.month !== cashbook.period.value.month))) {
      cashbookResume = null
    }
  }

  return {
    showPane, exportPaneState, importPaneState,
    onBookSwitch(handler: () => Promise<boolean>) { beforeBookSwitch = handler },
    view: computed(() => view.value),
    startFailure: computed(() => startFailure.value),
    clearStartFailure,
    leftBook: computed(() => leftBook.value),
    returnToBook,
    launchError: computed(() => launchError.value),
    history,
    tabs,
    selectTab,
    closeTab,
    isEnteredFromTab: computed(() => isEnteredFromTab.value),
    start,
    openBook,
    chooseAndOpen,
    createAndOpen,
    createNextYearAndOpen,
    createRevisionAndOpen,
    navigate,
    showVoucher,
    showGeneralLedger,
    showSubsidiaryLedger,
    showVoucherHistory,
    reviewDraft,
    reviewedDraft: computed(() => reviewedDraft.value),
    pageRequestCount: computed(() => pageRequestCount.value),
    search,
    pageState,
    openSearch,
    searchRequestCount: computed(() => searchRequestCount.value),
    suppressSearchShortcut,
    isSearchShortcutSuppressed: computed(() => searchShortcutSuppressionCount.value > 0),
    takeRequestedVoucherId,
    takeRequestedCardUseId,
    takeRequestedCardId,
    takeCardSettingRequest,
    openCardSetting,
    showCard,
    takeRequestedHistoryNo,
    showUsageSection,
    takeRequestedUsageSectionId,
    goBack,
    goForward,
    showStart,
    saveCurrentPoint, requestSaveCurrentPoint,
    restoreBackup,
    resolveConflictByReload,
    savePointNotice: computed(() => savePointNotice.value),
    today,
    procedureNotice: computed(() => procedureNotice.value),
    notifyMissingProcedureIfNeeded,
    importData,
    closeProcedureNotice,
    openProceduresFromNotice,
    printRequest: computed(() => printRequest.value),
    openPrint,
    closePrint,
    runExport, waitForExport,
    onFinderRequest(handler: () => Promise<void>) { beforeFinder = handler },
    canManageBook: !deps.isSecondary,
    keepProcedureDraft,
    takeProcedureDraft,
    keepCashbookResume,
    takeCashbookResume,
  }
}

export type AppSession = ReturnType<typeof createAppSession>
