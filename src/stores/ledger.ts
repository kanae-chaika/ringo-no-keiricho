// 開いている帳簿の状態。新しい帳簿・開く・最近開いた帳簿の一覧・自動保存・取り消しとやり直し・出納帳の行の保存と削除・振替伝票の保存と削除と複製・ブックマークの追加と削除・事務手続の書類の保存・ウインドウを閉じる前の保存の待ちを受け持つ。
// 勘定科目・補助科目の変更（office.json と年度のファイルの両方を変える）と、開始残高の貸借の集計も受け持つ。
// 1つの帳簿は1つの年度のフォルダ（直下に office.json と <年>.json。保存形式.md 1章）。
// 開いている帳簿への変更は replaceFile だけを通り、年度のファイルの伝票番号・記帳日・訂正と削除の履歴は、そこで core の commitYearChange が作る（保存形式.md 4.7）。
// 例外は帳簿を開くとき（openLedger）で、年度のファイルの勘定科目を office.json に合わせる（4.2）。利用者の変更ではないので、保存の予約も、取り消しの履歴に積むこともしない。
// 年度の確定と解除・翌年の帳簿の作成・修正版の複製・翌年の開始残高を前の年に合わせること（要件定義.md 6章）も受け持つ。計算は core/closing の関数を使う。
// バックアップを取る機会（閉じる・切り替える・開く・「現在の時点を保存」・節目）と、バックアップの内容に戻すこと（保存形式.md 6章）も受け持つ。backups/ の読み書きは backups.ts に任せる。
// データの取り込み（要件定義.md 7章）で、読み取った内容を帳簿に入れて2つのファイルを保存すること・取り込みを取り消すことも受け持つ。入れる内容は core/closing の buildImportedBook が作る。
// 2台のパソコンで同じ帳簿を開いたとき（保存形式.md 7章）の、開いている間の印・開くときの知らせと閲覧のみ・保存の直前の revision の照合と、食い違ったときの読み直しと上書きも受け持つ。
// 検査と JSON の書き出しは core/io の関数を使う。ファイルの読み書きは LedgerStorage だけを通す。
import {
  allocationState as allocationStateOf,
  answerOpeningRebuild,
  buildImportedBook,
  carryOverOffice,
  carryOverYear,
  closeYear as closeOpenYear,
  decideOpeningFollow,
  editAssets,
  openingBookValueGaps,
  reopenYear as reopenClosedYear,
  withCurrentAllocations,
} from '@core/closing'
import type { AssetEditRejection, AssetOperation, CardCarry, ImportBookContext, ImportBookReport, ImportChoices, ImportSource, OpeningBookValueGap, OpeningConflict, OpeningFollow } from '@core/closing'
import { computed, shallowRef } from 'vue'
import { DEFAULT_ZOOM_PERCENT, nextZoomPercent, zoomFactor } from '@core/input'
import type { ZoomAction } from '@core/input'
import {
  BACKUP_DIR,
  FIRST_REVISION,
  backupFolderPath,
  conflictCopyFileName,
  findStrayJsonFiles,
  isSameSaveStamp,
  parseSaveStamp,
  createOfficeFile,
  createYearFile,
  nextRevisionFileName,
  parseOfficeFile,
  parseYearFile,
  parseYearFileName,
  rebaseYears,
  relativeFolderFrom,
  relativePathFrom,
  resolveRelativeFolder,
  sameYears,
  withYear,
  withoutYear,
  restoredOfficeFile,
  restoredYearFile,
  serializeOfficeFile,
  serializeYearFile,
  yearFileName,
} from '@core/io'
import type { BackupIdentity, BackupReason, BookLock, FileIssue, IoResult, ListedBackup, MigratedFrom, ParseResult, SaveStamp } from '@core/io'
import {
  applyProcedureChange,
  buildBookmarkContent,
  buildRowsPlacement,
  buildSubAccountPlacement,
  isPayFromPlacementNeeded,
  buildCardUse,
  cardRowInputFromUse,
  buildCashbookVoucher,
  cashbookRowInputFromVoucher,
  cashbookTabForCopy,
  hasOnlyCashbookDate,
  hasOnlyTransferDate,
  listInitialCashbookTabs,
  buildTransferVoucher,
  canEditTransferVoucher,
  canSaveProcedure,
  cardsLostOrSwitched,
  collectAccountUsage,
  commitYearChange,
  confirmedVouchers,
  editAccounts,
  editAllocations,
  editCards,
  editDescriptions,
  evaluateCardRow,
  evaluateCashbookRow,
  evaluateTransferVoucher,
  findBookmarkProblem,
  findYearCardConflict,
  followCardSubAccountNames,
  hasNextYearPaymentOverLimit,
  hasOnlyCardDate,
  isCardSubAccountRenameAllowed,
  isRecordedVoucherDeletion,
  isSameBookmarkContent,
  isUnchangedCardUse,
  isUnchangedVoucher,
  isTransferScreenVoucher,
  keepUsedCards,
  keptAllocationOf,
  listUnsavedChanges,
  moveBookmark as moveBookmarkInList,
  overwriteYearOnConflict,
  reconcileAccounts,
  reconcileAllocations,
  replaceCardUses,
  showUsedAccounts,
  summarizeOpeningBalance,
  transferInputFromBookmark,
  transferInputFromVoucher,
  withoutTabCounterpart,
} from '@core/ledger'
import type {
  AccountEditContext,
  AccountEditRejection,
  AccountOperation,
  AllocationEditRejection,
  AllocationOperation,
  BookmarkRejection,
  CardEditRejection,
  CardEditResult,
  CardOperation,
  CardRowInput,
  CashbookRowInput,
  CashbookTab,
  CashbookTabTarget,
  CommitContext,
  VoucherEditUnit,
  DescriptionEditRejection,
  DescriptionOperation,
  EditableTransferVoucher,
  LedgerFiles,
  ProcedureSaveMode,
  SubAccountPlacementInput,
  SubAccountPlacementResult,
  TransferVoucherInput,
  UnsavedChange,
  YearCardConflict,
} from '@core/ledger'
import { createId } from '@core/model'
import type { Asset, Card, CardUse, Filing, HistoryCause, OfficeFile, OfficeYear, PendingYearFile, Procedure, Voucher, YearFile } from '@core/model'
import type { DirEntry, LedgerStorage, PaperOrientation } from '../storage/types'
import { loadSettings, writeAppSettings } from './appSettings'
import type { AppSettings, BookSettings, RecentBook } from './appSettings'
import { BackupWriteError, createBackupStore } from './backups'
import { createBookLock } from './bookLock'
import type { LedgerAccess } from './bookLock'
import type { BackupMark, BackupMemoResult } from './backups'
import { formatDateTime } from './dateTime'
import { describeBookFileReadFailure, describeOpenFailure, describeOperationFailure, describeReadFailure, describeSaveFailure, YEAR_FILE_MISSING } from './errorText'
import { OFFICE_FILE_NAME, discoverYears, listViewBooks, listCardIdsUsedInSiblings, listYearMenuRows, listYearRows, readOriginalYear, readPreviousYear, withPreviousLocation } from './yearFiles'
import type { OtherYearRow, PreviousYearRead } from './yearFiles'

export type LedgerSnapshot = LedgerFiles & {
  lastSavedAt: string | null
  saveError: SaveError | null
}

export type LedgerStoreDeps = {
  isViewOnly?: boolean
  storage: LedgerStorage
  waitForWindowExports?: () => Promise<void>
  now: () => Date
  // ID を作るときの乱数（0以上1未満）
  random: () => number
}

// はじめの画面の、最近開いた帳簿の一覧の1行。isAvailable は、年度のフォルダがいまもその場所にあって開けるか
export type RecentBookEntry = RecentBook & (
  | { isAvailable: true }
  | { isAvailable: false; failure?: string }
)

export type CreateLedgerInput = {
  name: string
  filing: Filing
  year: number
}

// 保存の窓で選ばなかったときは cancelled: true（理由は出さない）
export type CreateLedgerResult = { ok: true; folder: string } | { ok: false; cancelled: true } | { ok: false; cancelled: false; message: string }

// 開けないときは、開けなかったファイル・年度のフォルダと理由（検査の issue。読めなかったときは空）を返す。
export type OpenLedgerFailure = { ok: false; path: string; message: string; issues: FileIssue[]; pendingSave?: true; readFailure?: true }
// cancelled: true は、「ほかのパソコンで開いている」の知らせに答えずに閉じたので、開かなかった（理由は出さない）
export type OpenLedgerResult = { ok: true } | OpenLedgerFailure | { ok: false; cancelled: true }

// 「ほかのパソコンで開いている」の知らせの答え。cancel は、答えずに閉じた（開かない）
export type LockAnswer = LedgerAccess | 'cancel'

// 保存できなかったファイルと、画面に出す理由（describeSaveFailure）
export type SaveError = { path: string; message: string }

export type LedgerTarget = 'office' | 'year'

type FileOf<T extends LedgerTarget> = T extends 'office' ? OfficeFile : YearFile

// 置き換えようとする内容。年度のファイルは、帳簿に初めて入る伝票の番号と記帳日がまだ無くてよい（置き換える所で入る）。
type ProposedFileOf<T extends LedgerTarget> = T extends 'office' ? OfficeFile : PendingYearFile

// 変えたファイルの、変える前と後の写し。
type FileChange = { target: LedgerTarget; before: OfficeFile | YearFile; after: OfficeFile | YearFile }

// 取り消し・やり直しの履歴の1つ（1回の操作）。勘定科目の変更は、office.json と年度のファイルの両方を1回で変える。
type HistoryEntry = readonly FileChange[]

// 勘定科目・補助科目の変更の結果。断ったときは理由を返す（closedYear は、確定済みの年度）。
export type ChangeAccountsResult = { ok: true } | { ok: false; reason: AccountEditRejection | 'closedYear' }

// 按分一括の割合の変更の結果。断ったときは理由を返す（closedYear は、確定済みの年度）。
export type ChangeAllocationsResult = { ok: true } | { ok: false; reason: AllocationEditRejection | 'closedYear' }

// 資産の変更の結果。断ったときは理由を返す（closedYear は、確定済みの年度）。
export type ChangeAssetsResult = { ok: true } | { ok: false; reason: AssetEditRejection | 'closedYear' }

// カードの設定の変更の結果。足したときは、足したカードの ID を返す。断ったときは理由を返す（closedYear は、確定済みの年度）。
export type ChangeCardsResult = { ok: true; addedCardId: string | null } | { ok: false; reason: CardEditRejection | 'closedYear' }

// カードの画面の行を保存するときに画面から渡すもの。cardUseId は、新しい行なら null。
export type SaveCardUseInput = {
  cardUseId: string | null
  cardId: string
  input: CardRowInput
  // 勘定科目・補助科目の欄に、候補から選んでいない文字が残っているか（ほかの欄が空でも、入力途中として残す）
  hasUnchosenText?: boolean
}

// カードの画面の行の保存の結果。cardUse は、保存した（中身が同じなら、既にある）利用。保存しなかったとき（何も入っていない行、空にして消した行）は null。
// 断ったときは理由を返す（closedYear は確定済みの年度、overLimit は引き落としの合計が伝票の行の金額の上限を超える、
// payDateBeforeYear は引き落とし日が年度より前の利用がある）
export type SaveCardUseResult = { ok: true; cardUse: CardUse | null } | { ok: false; reason: 'closedYear' | 'overLimit' | 'payDateBeforeYear' }

// 摘要の変更の結果。断ったときは理由を返す（closedYear は、確定済みの年度）。
export type ChangeDescriptionsResult = { ok: true } | { ok: false; reason: DescriptionEditRejection | 'closedYear' }

// 出納帳の行を保存するときに画面から渡すもの。voucherId は、新しい行なら null。
export type SaveCashbookRowInput = {
  voucherId: string | null
  tab: CashbookTab
  input: CashbookRowInput
  // 相手科目・補助科目の欄に、候補から選んでいない文字が残っているか（ほかの欄が空でも、入力途中として残す）
  hasUnchosenText?: boolean
}

// 振替伝票を保存するときに画面から渡すもの。voucherId は、新しい伝票なら null。
export type SaveTransferVoucherInput = {
  voucherId: string | null
  input: TransferVoucherInput
  // 科目・補助科目の欄に、候補から選んでいない文字が残っているか（ほかの欄が空でも、入力途中として残す）
  hasUnchosenText?: boolean
}

// ブックマークの追加の結果。断ったときは理由を返す（leadingFormulaSymbol は先頭が式の記号の摘要、closedYear は確定済みの年度）。
export type AddBookmarkResult = { ok: true; id: string } | { ok: false; reason: BookmarkRejection | 'leadingFormulaSymbol' | 'closedYear' }

// ブックマークの中身の変更の結果。断ったときは理由を返す（closedYear は確定済みの年度、notFound は無いブックマーク）。
// 先頭が式の記号の摘要（leadingFormulaSymbol）も断る
export type UpdateBookmarkResult = { ok: true } | { ok: false; reason: BookmarkRejection | 'leadingFormulaSymbol' | 'closedYear' | 'notFound' }

// 事務手続の書類を保存するときに画面から渡すもの。today は今日の日付（YYYY-MM-DD）。
export type SaveProcedureInput = {
  procedure: Procedure
  mode: ProcedureSaveMode
}

// 事務手続の書類の保存の結果。closedYear は確定済みの年度。unchanged は、担当者・入力の期限・保存場所がそろっていないか、適用する日が使えないか、保存してある内容から変えていない。
export type SaveProcedureResult = { ok: true } | { ok: false; reason: 'closedYear' | 'unchanged' }

// 年度の確定・確定の解除の結果。drafts は、入力途中の行が残っている（件数は画面が出している）。cancelled は、途中で別の帳簿を開いたので、年度のファイルを変えずにやめた。
// failed は、保存できていない変更がある・バックアップを書けない
// allocationOverLimit は、按分の伝票の金額が伝票の行の金額の上限（保存形式.md 2章）を超えるので、確定しなかった
export type YearStatusChangeResult =
  | { ok: true }
  | { ok: false; reason: 'drafts' | 'cancelled' | 'allocationOverLimit' }
  | { ok: false; reason: 'failed'; message: string }

// 確定・解除で、開いている年度から作る置き換える内容。作れないときは、その理由（確定・解除の結果になる）
type YearStatusChange = { ok: true; year: PendingYearFile } | { ok: false; reason: 'drafts' | 'allocationOverLimit' }

// 「現在の時点を保存」の結果。saved は、年度のファイルと office.json のどちらかを写した。unchanged は、どちらも前に自分で保存した内容と同じなので写さなかった。
// failed は、帳簿に保存できていない変更がある・バックアップを書けない（message は理由）
export type SaveCurrentPointResult = { type: 'saved' | 'unchanged' } | { type: 'failed'; message: string }

// バックアップの内容に戻した結果。cancelled は、途中で別の帳簿を開いたので、帳簿を変えずにやめた。
// failed は、確定済みの年度・バックアップを読めない・別の帳簿のバックアップ・保存できていない変更がある・戻す直前の内容をバックアップに書けない・戻した内容を保存できない。
// isWriteFailure は、ファイルに書けなかったための失敗か（あとの3つ）
export type RestoreBackupResult = { ok: true } | { ok: false; reason: 'cancelled' } | { ok: false; reason: 'failed'; message: string; isWriteFailure: boolean }

// データの取り込みの結果。
//   stopped: 取り込みを止める理由がある（report.stops）。帳簿は変えていない
//   cancelled: 途中で別の帳簿を開いたので、帳簿を変えずにやめた
//   failed: 保存できていない変更がある・バックアップを書けない・取り込んだ内容を保存できない。2つのファイルは、取り込む前のまま
//   rollbackFailed: 年度のファイルを書けず、先に書いた office.json を取り込む前に戻せなかった（office.json は、取り込んだ内容か、ほかから変えられた内容）。
//                   開いている帳簿は、取り込む前に戻してある
export type ImportBookOutcome =
  | { ok: true; report: ImportBookReport }
  | { ok: false; reason: 'stopped'; report: ImportBookReport }
  | { ok: false; reason: 'cancelled' }
  | { ok: false; reason: 'failed' | 'rollbackFailed'; message: string }

// 修正版の複製の結果。fileName は、作った修正版のファイルの名前。cancelled: true は、途中で別の帳簿を開いたので、書かずにやめた（理由は出さない）
export type CreateRevisionResult = { ok: true; fileName: string } | { ok: false; cancelled: true } | { ok: false; cancelled: false; message: string }

// 年度の一覧の保存の結果（saveYearList のコメントを参照）
type YearListSave = { type: 'saved' } | { type: 'kept' | 'failed'; message: string }
const SAVED: YearListSave = { type: 'saved' }

// 年度の帳簿の選び直しの結果。cancelled は、開く窓で選ばなかった。missing は、選んだ年度のフォルダの年度のファイルを読めない。
// otherOffice は別の事業所の帳簿、otherYear は選んだ行と年が違う帳簿（expectedYear は、選ぶべき年）
export type ChooseYearResult =
  | { ok: true }
  | { ok: false; reason: 'cancelled' | 'missing' | 'otherOffice' }
  | { ok: false; reason: 'otherYear'; expectedYear: number }
  | { ok: false; reason: 'failed'; message: string }

// 開いている年度の開始残高と、前の年の帳簿の関係（年度の画面の知らせと、勘定科目の画面の開始残高の欄が使う）。
//   none: 前の年に合わせていない（前の年が無い・確定済みの年度・開始残高を固めたあと・前の年のファイルを読めない）
//   following: 前の年を読めて、開始残高を自動で合わせている（開始残高は手で変えられない）
//   missing: 前の年の帳簿が見つからない
//   conflict: 前の年に合わせられない（conflict は、その原因）
export type OpeningFollowState =
  | { type: 'none' }
  | { type: 'following'; previousYear: number }
  | { type: 'missing'; previousYear: number }
  | { type: 'conflict'; conflict: OpeningConflict }

// 前の年のファイルを読んだ結果のうち、開いている間持つもの
type PreviousYearLink = { type: 'none' | 'missing' | 'readable' } | { type: 'conflict'; conflict: OpeningConflict }

// 年度のフォルダの中のファイルの、画面に出す場所（開けない・保存できないときの理由に使う）
function displayPath(folder: string, fileName: string): string {
  return `${folder}/${fileName}`
}

// 取り込みで、年度のファイルを書けず、先に書いた office.json を取り込む前に戻せなかったときの理由（Issue 旧#59 の Q12 の人の回答）。
// office.json がほかから変えられて戻さなかった場合も含むので、取り込んだ内容になっているとは言わない。バックアップの一覧は初めは年度のファイルなので、選ぶものを書く
const IMPORT_ROLLBACK_FAILED_MESSAGE =
  '取り込みを保存できませんでした。勘定科目などの設定が、取り込む前と違うおそれがあります。帳簿を開き直して、繰越・確定の画面のバックアップで「勘定科目などの設定」を選び、取り込む直前の内容に戻してください。'

// 検査を通らないファイル・別の帳簿のファイルを、開けない・使えないときの理由
const UNREADABLE_FILE_MESSAGE = '開けないファイル'
const CLOSED_YEAR_MESSAGE = '確定済みの帳簿は変えられません。先に確定を解除してください。'
const READ_ONLY_MESSAGE = '閲覧のみで開いた帳簿は変えられません'
// 保存の直前に、ディスクのファイルの revision・savedAt・savedBy が、読み込んだときと違ったときの理由（保存形式.md 7章）
const SAVE_CONFLICT_MESSAGE = 'ほかのパソコンで先に保存されたので、保存していません'

// 保存の直前に、保存されているファイルが無い・壊れていて読めないときの理由。上書きすると取り戻せないおそれがあるので、書かない
const MISSING_FILE_MESSAGE = '保存されているファイルが見つからないので、保存していません'
const BROKEN_FILE_MESSAGE = '保存されているファイルの中身を確かめられないので、保存していません'

// 修正版を作る前に、元の年度のファイルが、開いたときと違っていたときの理由
const REVISION_CONFLICT_MESSAGE = 'ほかのパソコンで保存された内容と違うので、修正版を作っていません。帳簿を開き直してから、もう一度作ってください。'
// 食い違ったときに上書きしようとしたら、ほかのパソコンで年度が確定されていたときの理由（確定済みの年度は変えられないため）
const CONFLICT_CLOSED_YEAR_MESSAGE = 'ほかのパソコンで帳簿が確定されたので、上書きできません'

// 年度だけを戻すときに、戻す年度が使うカードが今の設定に無いか、口座の種類が違うときの理由（order の回答1）。カードの名前が分からないときは、名前を省く
class RestoreRefusal extends Error {}

function yearCardConflictMessage(card: YearCardConflict): string {
  const name = card.name === null ? '' : `「${card.name}」`
  if (card.type === 'payFromDiffers') return `この時点の帳簿で使っているカード${name}の口座の種類が、今の設定と違うので、戻せません`
  return `この時点の帳簿で使っているカード${name}が、今の設定にありません。先に「勘定科目などの設定」を戻してください。`
}

// 「勘定科目などの設定」だけを戻す・上書きするときに、年度が使っているカードを残せないときの理由。action は、できないこと
function keptCardFailureMessage(cardName: string, action: '戻せません' | '上書きできません'): string {
  return `今の帳簿で使っているカード「${cardName}」を残せないので、${action}`
}

// 使っているカードが消えるか、口座の種類が変わるので、取り消し・やり直しをしないときの理由。action は、できないこと
function usedCardHistoryMessage(cardName: string, action: '取り消せません' | 'やり直せません'): string {
  return `同じ年のほかのファイル（元の帳簿・修正版）で使っているカード「${cardName}」が、消えるか、口座の種類が変わるので、${action}`
}

// 設定を戻す・上書きする、カードの変更を取り消す・やり直すときに、同じ年度のほかのファイルを読めず、使っているカードが分からないときの理由。action は、できないこと
function unreadableSiblingsMessage(action: '戻せません' | '上書きできません' | '取り消せません' | 'やり直せません'): string {
  return `同じ年のほかのファイル（元の帳簿・修正版）を読めず、使っているカードを確かめられないので、${action}`
}

// 翌年に落ちるカードの引き落としの合計が上限を超えて、翌年の帳簿を作れないときの理由（保存形式.md 4.4）
const NEXT_YEAR_PAYMENT_OVER_LIMIT_MESSAGE = 'カードの引き落としの合計が上限を超えるので、翌年の帳簿を作れません'

// 帳簿の年度として使える年（4桁の数字）。年度のファイルの名前（core/io の parseYearFileName）と同じく、1000〜9999 の整数だけ。
export function isLedgerYear(year: number): boolean {
  return Number.isInteger(year) && year >= 1000 && year <= 9999
}

// 帳簿の年度として使えない年で、帳簿を作れないときの理由
function notLedgerYearMessage(year: number): string {
  return `年が4桁の数字ではありません: ${year}`
}

export function createLedgerStore(deps: LedgerStoreDeps) {
  const { storage, isViewOnly = false } = deps
  const link: {
    zoom?: (action: ZoomAction) => Promise<void>
    save?: () => Promise<SaveCurrentPointResult | null>
  } = {}
  const settings = shallowRef<AppSettings | null>(null)
  const backups = createBackupStore({ storage, now: deps.now, deviceId: () => requireSettings().deviceId })
  // 開いている間の印（保存形式.md 7章）
  const bookLock = createBookLock({ storage, now: deps.now, device: () => requireSettings() })
  // 開いている帳簿の年度のフォルダの場所
  const folder = shallowRef<string | null>(null)
  const office = shallowRef<OfficeFile | null>(null)
  const year = shallowRef<YearFile | null>(null)
  const officeDisplayName = computed(() => year.value?.status === 'closed' ? year.value.officeName : office.value?.name ?? '')
  // 開いた年度のファイルの名前（元の年度は 2025.json、修正版は 2025-r1.json）。保存・バックアップは、年から作った名前ではなく、この名前へ書く
  const openedYearFile = shallowRef<string | null>(null)
  // 開いたとき（と、確定の解除・前の年の選び直しのあと）に、前の年のファイルを読んだ結果
  const previousLink = shallowRef<PreviousYearLink>({ type: 'none' })
  // 読んだ前の年の資産（資産管理台帳の、期首の帳簿価額のずれの知らせに使う）。前の年を読んでいない・読めなかったときは null。
  // previousLink と同じ所で入れる。帳簿には保存しない
  const previousAssets = shallowRef<readonly Asset[] | null>(null)
  // 「開始残高を作り直しますか？」の窓を出している間だけある。previous は、開いたときに読んだ前の年
  const openingRebuildQuestion = shallowRef<{ previous: YearFile; cards: Card[] } | null>(null)
  // 作っている途中の翌年の帳簿の年度（作っていなければ null）と、「やめる」が押されたか
  const creatingNextYear = shallowRef<number | null>(null)
  let isNextYearCreationCancelled = false
  // 「この時点に戻す」をしている間だけある、終わるのを待てるもの（していなければ null）。
  // 戻している間は、取り消し・やり直しをせず、帳簿を開く・閉じる・終わる要求を、終わるまで待たせる（保存形式.md 6章）
  const restoring = shallowRef<Promise<void> | null>(null)
  // 帳簿を開いた回数。同じ場所の帳簿を開き直したことを、画面が知るため（folder は変わらない）
  const openedCount = shallowRef(0)
  const lastSavedAt = shallowRef<string | null>(null)
  const saveError = shallowRef<SaveError | null>(null)
  // 変えたが、まだ保存していないファイル
  const unsavedTargets = new Set<LedgerTarget>()
  // 最後に保存した（まだ保存していなければ、開いたときの）2つのファイル。保存していない変更の中身を出すために持つ
  let savedFiles: LedgerFiles | null = null
  // 開くときに勘定科目などを合わせた・年度の一覧を補った帳簿の、合わせる前の2つのファイル。合わせた内容をまだ書いてはいけない間（次に利用者が変更するまで）だけ持つ。
  // この間の保存（版の移行の保存）は、開いている値ではなく、こちらを書く。
  // isReconciled は、勘定科目・按分の割合・開始残高を合わせたか（false なら、補ったのは年度の一覧だけ）
  let filesBeforeReconcile: (LedgerFiles & { isReconciled: boolean }) | null = null
  // 保存は1つずつ順に行う（同じファイルに同時に書かないため）
  let saveQueue: Promise<void> = Promise.resolve()
  // 保存先への書き込みが終わった回数（読んだあとに保存が入ったかを見分けるため）
  let savedCount = 0
  // 設定の書き込みも1つずつ順に行う（前の書き込みの結果を引き継ぐため。見ていた画面と表示の大きさは、いつ書いても重なりうる）
  let settingsQueue: Promise<void> = Promise.resolve()
  // 表示の大きさ（%）。設定に書き終わるのを待たずに変える（続けて変えたとき、次の段階をこの値から決めるため）
  const zoomPercent = shallowRef(DEFAULT_ZOOM_PERCENT)
  // 取り消し・やり直しの履歴。新しいものが末尾。開いている帳簿の変更だけを持つ（帳簿を開き直すと空にする）
  const undoStack = shallowRef<HistoryEntry[]>([])
  const redoStack = shallowRef<HistoryEntry[]>([])
  // 取り消し・やり直しを断った理由（なければ null）。次の取り消し・やり直しか、帳簿の変更で消す
  const historyFailure = shallowRef<string | null>(null)
  // 同じ年度のほかのファイル（元の年度・修正版）で使っているカードの、最後に読んだ結果。読んでいる間と、読めないときは、その印
  const siblingCardIds = shallowRef<ReadonlySet<string> | 'loading' | 'unreadable'>('loading')
  let siblingReadCount = 0
  // いちばん新しい取り込みの、取り消しの1回分と、画面に出す判定。帳簿を開き直したときと、取り消しの履歴を空にしたときに消す
  const lastImport = shallowRef<{ entry: HistoryEntry; report: ImportBookReport; sourceType: ImportSource['type'] } | null>(null)
  // 帳簿を開いてから一度でも開いている帳簿にあった伝票と、訂正・削除の履歴に残る伝票の ID（帳簿を開き直すと作り直す）
  const usedVoucherIds = new Set<string>()
  // 出納帳の「＋」で足したタブ（帳簿を開き直すと、初めのタブに戻す）。保存しない。足した順に持つ
  const addedCashbookTabs = shallowRef<readonly CashbookTabTarget[]>([])
  // 開いている帳簿を、閲覧のみで開いたか（保存形式.md 7章）。真の間は、年度のフォルダに何も書かず、帳簿の変更も受け付けない
  const isReadOnly = shallowRef(false)
  // 「ほかのパソコンで開いている」の知らせを出している間だけある。locks は、知らせるほかの端末の印
  const lockQuestion = shallowRef<{ locks: BookLock[]; answer: (answer: LockAnswer) => void } | null>(null)
  // 保存の直前に、ほかのパソコンが先に保存していたと分かったか（7章）。読み直すか上書きするまで、どちらのファイルも書かない
  const hasSaveConflict = shallowRef(false)
  // 食い違ったときの窓を出しているか。esc で閉じたら偽にし、次に保存するときにまた出す
  const isConflictNoticeShown = shallowRef(false)
  // 食い違ったときに読み直せなかった理由。窓を閉じて開き直すので、また出した窓に出すために持つ
  const reloadFailure = shallowRef<string | null>(null)
  // 開いたときに、年度のフォルダの直下にあった決まった名前でない JSON（クラウドが作った写しなど。7章）
  const strayJsonFiles = shallowRef<readonly string[]>([])

  // 帳簿を変えられるか。未確定の年度で、閲覧のみでもないとき
  const canEditLedger = computed(() => year.value !== null && year.value.status === 'open' && !isReadOnly.value)
  const canRenameOffice = computed(() => canEditLedger.value && restoring.value === null)

  // 見つからない翌年も、一覧から外すまでは作成済みとして扱う。閲覧のみで開いた帳簿では作らない（年度の一覧を書けないため）
  const canCreateNextYear = computed(() => {
    const current = year.value
    const fileName = openedYearFile.value
    if (current === null || fileName === null || office.value === null || isReadOnly.value) return false
    return current.revisionOf === null && parseYearFileName(fileName)?.revisionNo === null && !office.value.years.some((row) => row.year === current.year + 1)
  })

  const openingFollow = computed<OpeningFollowState>(() => {
    const current = year.value
    const link = previousLink.value
    // 確定済みの年度は、開始残高を前の年に合わせない。知らせも出さない
    if (current === null || current.status === 'closed') return { type: 'none' }
    if (link.type === 'missing') return { type: 'missing', previousYear: current.year - 1 }
    if (link.type === 'conflict') return link
    return link.type === 'readable' && current.opening.mode === 'followPrevious' ? { type: 'following', previousYear: current.year - 1 } : { type: 'none' }
  })

  function requireSettings(): AppSettings {
    if (settings.value === null) throw new Error('アプリの設定を読み込んでいない')
    return settings.value
  }

  // 設定を、書く時点の値から作り直して書く。呼んだ順に書く。
  // 前の書き込みが失敗しても、この書き込みは行う（失敗は、その呼び出し元に返している）
  function updateSettings(update: (current: AppSettings) => AppSettings): Promise<void> {
    const write = async (): Promise<void> => {
      const next = update(requireSettings())
      await writeAppSettings(storage, next)
      settings.value = next
    }
    settingsQueue = settingsQueue.then(write, write)
    return settingsQueue
  }

  async function initialize(isWindow = true): Promise<void> {
    settings.value = await loadSettings(storage, deps.random)
    zoomPercent.value = settings.value.zoomPercent
    if (isWindow) await applyZoom(zoomPercent.value)
  }

  // webview の倍率を変える。変えられなくても、画面は使えるので止めない（理由は出す）
  async function applyZoom(percent: number): Promise<void> {
    try {
      await storage.setZoom(zoomFactor(percent))
    } catch (error) {
      console.error('表示の大きさを変えられない', error)
    }
  }

  // 表示の大きさを1段変える（拡大・縮小・100%に戻す）。帳簿には入れず、取り消しの履歴にも入れない（アプリの設定に書く）
  async function changeZoom(action: ZoomAction): Promise<void> {
    if (link.zoom) return link.zoom(action)
    const next = nextZoomPercent(zoomPercent.value, action)
    if (next === zoomPercent.value) return
    zoomPercent.value = next
    const saved = updateSettings((current) => ({ ...current, zoomPercent: next }))
    await applyZoom(next)
    await saved
  }

  // 新しい帳簿を作る。保存の窓で置く場所と名前（初めの値は `<年>_<事業所の名前>`）を選ばせ、その年度のフォルダの直下に office.json と <年>.json を書く。
  // 同じ名前の年度のフォルダが既にあれば、保存先が作らずに断る（上書きしない）。
  async function createLedger(input: CreateLedgerInput): Promise<CreateLedgerResult> {
    const { deviceId } = requireSettings()
    if (input.name.trim() === '') return { ok: false, cancelled: false, message: '事業所の名前が空です' }
    if (!isLedgerYear(input.year)) return { ok: false, cancelled: false, message: notLedgerYearMessage(input.year) }
    const now = formatDateTime(deps.now())
    const newOffice = createOfficeFile({ year: input.year, name: input.name, deviceId, now, random: deps.random })
    const newYear = createYearFile({ office: newOffice, year: input.year, filing: input.filing, deviceId, now })
    const yearText = serializeYearFile(newYear)
    if (!yearText.ok) return { ok: false, cancelled: false, message: yearText.issues.map((issue) => issue.message).join('\n') }

    const officeText = serializeOfficeFile(newOffice)
    return writeNewBook(`${input.year}_${input.name}`, () => ({ ok: true, value: { office: officeText, yearFileName: yearFileName(input.year), year: yearText.value } }), () => false)
  }

  type NewBookTexts = { office: string; yearFileName: string; year: string }

  // 保存の窓で置く場所と名前（初めの値は defaultName）を選ばせて年度のフォルダを作り、office.json、年度のファイルの順に書く。
  // 中身は、作った年度のフォルダの場所が決まってから build が作る（翌年の帳簿は、その場所から見た前の年の場所を持つため）。
  // isCancelled が真を返したら、そこでやめる。やめたとき・失敗したときは、この操作で書いたファイルと、作った年度のフォルダだけを片づける。
  async function writeNewBook(defaultName: string, build: (createdFolder: string) => IoResult<NewBookTexts>, isCancelled: () => boolean): Promise<CreateLedgerResult> {
    const { deviceId } = requireSettings()
    let chosenFolder: string | null
    try {
      chosenFolder = await storage.createYearFolder(defaultName)
    } catch (error) {
      return { ok: false, cancelled: false, message: `帳簿を作れません: ${describeOperationFailure(error)}` }
    }
    if (chosenFolder === null) return { ok: false, cancelled: true }
    const createdFolder = chosenFolder
    // 書いたファイル（書いた順）。途中でやめた・失敗したら、逆の順に消してから年度のフォルダも消す（同じ名前で作り直せるようにするため）
    const savedFiles: string[] = []
    const abandon = async (message: string | null): Promise<CreateLedgerResult> => {
      const cleanupError = await removeCreated(createdFolder, savedFiles)
      if (cleanupError !== null) {
        const reason = `作りかけの帳簿を片づけられません: ${cleanupError}`
        return { ok: false, cancelled: false, message: message === null ? reason : `${message}\n${reason}` }
      }
      return message === null ? { ok: false, cancelled: true } : { ok: false, cancelled: false, message }
    }
    const texts = build(createdFolder)
    if (!texts.ok) return abandon(texts.issues.map((issue) => issue.message).join('\n'))
    try {
      // 作ることが最初の保存に当たるので、revision は作ったときの値のまま書く
      for (const [fileName, text] of [[OFFICE_FILE_NAME, texts.value.office], [texts.value.yearFileName, texts.value.year]] as const) {
        if (isCancelled()) return await abandon(null)
        await storage.saveText(createdFolder, fileName, text, deviceId)
        savedFiles.push(fileName)
      }
    } catch (error) {
      return abandon(`帳簿のファイルを作れません: ${describeOperationFailure(error)}`)
    }
    if (isCancelled()) return abandon(null)
    return { ok: true, folder: createdFolder }
  }

  // 書いたファイルを逆の順に消し、空になった年度のフォルダを消す。消せなかったときは、そこで止めて理由を返す（残りは消さない）。
  async function removeCreated(createdFolder: string, savedFiles: readonly string[]): Promise<string | null> {
    try {
      for (const fileName of [...savedFiles].reverse()) await storage.removeFile(createdFolder, fileName)
      await storage.removeYearFolder(createdFolder)
    } catch (error) {
      return describeOperationFailure(error)
    }
    return null
  }

  async function readFile<T>(
    yearFolder: string,
    fileName: string,
    parse: (text: string) => ParseResult<T>,
  ): Promise<{ ok: true; value: T; migratedFrom: MigratedFrom | null } | OpenLedgerFailure> {
    const path = displayPath(yearFolder, fileName)
    let text: string
    try {
      text = await storage.readText(yearFolder, fileName)
    } catch (error) {
      return { ok: false, path, message: describeBookFileReadFailure(error, path), issues: [] }
    }
    const parsed = parse(text)
    if (!parsed.ok) return { ok: false, path, message: UNREADABLE_FILE_MESSAGE, issues: parsed.issues }
    return parsed
  }

  // 年度のフォルダの直下の、決まった名前の年度のファイル（1つだけ。original）と、同じ年の修正版の名前。フォルダの名前は使わない。
  // 写し・一時ファイルと、別の年の修正版は含めない。
  // strayJsonFiles は、直下の決まった名前でない JSON（保存形式.md 7章）。
  async function findYearFiles(yearFolder: string): Promise<{ ok: true; original: string; year: number; revisions: string[]; strayJsonFiles: string[] } | OpenLedgerFailure> {
    let entries: DirEntry[]
    try {
      entries = await storage.listDir(yearFolder)
    } catch (error) {
      return { ok: false, path: yearFolder, message: describeOpenFailure(error, yearFolder), issues: [] }
    }
    const files = entries.filter((entry) => !entry.isDirectory).flatMap((entry) => {
      const parts = parseYearFileName(entry.name)
      return parts === null ? [] : [{ name: entry.name, ...parts }]
    })
    const originals = files.filter((file) => file.revisionNo === null)
    if (originals.length === 0) return { ok: false, path: yearFolder, message: YEAR_FILE_MISSING, issues: [] }
    // 1つの年度のフォルダには1つの年度だけを置く（保存形式.md 1章）。2つ以上あるときは、どちらかを選んで開かない
    if (originals.length > 1) {
      return { ok: false, path: yearFolder, message: `その年の帳簿のファイルが2つ以上あります: ${originals.map((file) => file.name).join('、')}`, issues: [] }
    }
    const [original] = originals
    const revisions = files.filter((file) => file.revisionNo !== null && file.year === original.year).map((file) => file.name)
    const strays = findStrayJsonFiles(entries.filter((entry) => !entry.isDirectory).map((entry) => entry.name))
    return { ok: true, original: original.name, year: original.year, revisions, strayJsonFiles: strays }
  }

  // 前に開いていた修正版の名前（元の年度のファイルを開いていたとき・覚えていないときは null）。
  // 「選び直す」で、動かした同じ帳簿を選んだとき（事業所の名前と年が、元の行と同じ）は、元の場所で覚えていた名前を引き継ぐ（保存形式.md 8章）
  function rememberedYearFile(yearFolder: string, officeName: string, year: number, replaceRecentFolder: string | undefined): string | null {
    const { books, recentBooks } = requireSettings()
    const replaced = recentBooks.find((book) => book.folder === replaceRecentFolder)
    const isMovedBook = replaced !== undefined && replaced.officeName.trim() === officeName.trim() && replaced.year === year
    const settings = (isMovedBook ? books[replaced.folder] : undefined) ?? books[yearFolder]
    return settings?.yearFile ?? null
  }

  async function readLedgerFiles(yearFolder: string, fileName?: string, replaceRecentFolder?: string) {
    const found = await findYearFiles(yearFolder)
    if (!found.ok) return found
    if (fileName !== undefined && fileName !== found.original && !found.revisions.includes(fileName)) {
      const failure: OpenLedgerFailure = { ok: false, path: displayPath(yearFolder, fileName), message: YEAR_FILE_MISSING, issues: [] }
      return failure
    }
    const officeResult = await readFile(yearFolder, OFFICE_FILE_NAME, parseOfficeFile)
    if (!officeResult.ok) return officeResult
    // 設定にある名前の修正版が無くなっていれば、元の年度のファイルを開く
    const remembered = rememberedYearFile(yearFolder, officeResult.value.name, found.year, replaceRecentFolder)
    const target = fileName ?? (remembered !== null && found.revisions.includes(remembered) ? remembered : found.original)
    const yearResult = await readFile(yearFolder, target, parseYearFile)
    if (!yearResult.ok) return yearResult
    return { ok: true as const, found, target, officeResult, yearResult }
  }

  async function checkRecentBook(yearFolder: string): Promise<OpenLedgerFailure | null> {
    const result = await readLedgerFiles(yearFolder)
    return result.ok ? null : result
  }

  // 「ほかのパソコンで開いている」の知らせを出し、答えを待つ
  function askOpenedElsewhere(locks: BookLock[]): Promise<LockAnswer> {
    // 答えを待っている間に、別の帳簿を開く要求（Finder など）が来たときは、前の要求をやめたことにする（待ったまま残さないため）
    lockQuestion.value?.answer('cancel')
    return new Promise((resolve) => {
      lockQuestion.value = {
        locks,
        answer: (answer) => {
          lockQuestion.value = null
          resolve(answer)
        },
      }
    })
  }

  // 帳簿を開くときの開き方。開いている帳簿を開き直すときは、今の開き方のまま。
  // ほかの帳簿を開くときは、ほかの端末の開いている印があれば知らせて、答えを待つ
  async function chooseAccess(yearFolder: string): Promise<LockAnswer> {
    const held = bookLock.heldAccess(yearFolder)
    if (held !== null) return held
    const locks = await bookLock.readActiveOtherLocks(yearFolder)
    return locks.length === 0 ? 'write' : askOpenedElsewhere(locks)
  }

  // 古い版から直したファイルの、直す前の内容をバックアップに書く（保存形式.md 2章「版の扱い」・6章「バックアップ」の節目の migrate）。
  // 書けなければ、その理由を返す（そのときは開かず、元のファイルも書き換えない）。
  async function writeMigrationBackup(
    yearFolder: string,
    fileName: string,
    file: OfficeFile | YearFile,
    migratedFrom: MigratedFrom,
    voucherCount: number | null,
  ): Promise<OpenLedgerFailure | null> {
    try {
      await backups.write(yearFolder, {
        fileName,
        savedAt: file.savedAt,
        original: migratedFrom.original,
        // 節目のバックアップは消さない（6章の表）
        backup: { kind: 'auto', reason: 'migrate', memo: null, keep: true, takenAt: formatDateTime(deps.now()), voucherCount },
      })
    } catch (error) {
      const [relative, cause] = error instanceof BackupWriteError ? [error.path, error.cause] : [backupFolderPath(fileName), error]
      const path = displayPath(yearFolder, relative)
      return { ok: false, path, message: `変換前の内容をバックアップに書けません: ${describeSaveFailure(cause, path)}`, issues: [] }
    }
    return null
  }

  // 年度のファイルと office.json の、その日の自動のバックアップを取る（保存形式.md 6章）。変わっていない方は書かない。
  // ディスクにある内容を写すので、開いている帳簿の値は見ない（切り替えたあとに、前の帳簿の分を取れるように）。失敗しても投げない
  async function takeDailyBackups(yearFolder: string, yearFile: string): Promise<void> {
    await backups.takeDailyBackup(yearFolder, yearFile)
    await backups.takeDailyBackup(yearFolder, OFFICE_FILE_NAME)
  }

  // 年度のフォルダの中の事業所のファイルと年度のファイルを読み、どちらも core/io の検査を通ったときだけ開く。
  // 古い版のファイルは、直す前の内容をバックアップに書いてから開き、直した内容を保存する（書けなければ開かない）。
  // 2つのファイルの勘定科目が食い違っていれば、合わせた内容を開く（保存形式.md 4.2）。
  // 開くのは、fileName の年度のファイル。渡さなければ、この帳簿で前に開いていた修正版（アプリの設定にある名前。同じ年の修正版で、いまもあるときだけ）、
  // それも無ければ元の年度のファイル（<年>.json）。
  // 未確定の年度で、開始残高の元にした前の年を読めれば、開始残高を前の年に合わせた内容を開く（4.1。decideOpeningFollow）。
  // 開いたら、最近開いた帳簿の一覧の先頭に入れる（同じ帳簿の古い行は消す）。
  // 開き方（保存形式.md 7章）は、開いている帳簿を開き直すときは今の開き方のまま、ほかの帳簿は、ほかの端末の開いている印があれば
  // 「ほかのパソコンで開いている」と知らせて、答えを待つ（答えるまで、開いている帳簿を替えない。chooseAccess）。答えずに閉じたときは開かない。
  // 閲覧のみで開くときは、年度のフォルダに何も書かない（古い版から直した内容も、保存せず、直す前のバックアップも取らない）。
  // 書ける帳簿として開いたら、開いている間の印を書く（bookLock.hold）。
  async function openLedger(yearFolder: string, fileName?: string, replaceRecentFolder?: string): Promise<OpenLedgerResult> {
    // 「この時点に戻す」をしている間に来た要求は、終わってから開く（戻す途中の帳簿を、切り替えで置き換えないため）
    while (restoring.value !== null) await restoring.value
    // 開いている帳簿の入力と変更を保存してから切り替える。保存できない変更があるときは切り替えない
    // （切り替えると変更が消えるため。開いている帳簿と変更はそのまま残す）
    const unsavedAtStart = await saveOpenLedgerCompletely()
    if (unsavedAtStart !== null) return unsavedAtStart
    const chosen = isViewOnly ? 'readOnly' : await chooseAccess(yearFolder)
    if (chosen === 'cancel') return { ok: false, cancelled: true }
    const isWritable = chosen === 'write'

    let officeFile: OfficeFile
    let yearFile: YearFile
    let yearFileToOpen: string
    let originalYearFile: string
    let years: OfficeYear[]
    let previous: PreviousYearRead
    let strays: string[]
    // 古い版から直したので、開いたあとで保存するファイル
    let migratedTargets: LedgerTarget[]
    for (;;) {
      const savedCountBeforeRead = savedCount
      const read = await readLedgerFiles(yearFolder, fileName, replaceRecentFolder)
      if (!read.ok) return { ...read, readFailure: true }
      const { found, target, officeResult, yearResult } = read
      // 確定済みの年度でも一覧を補うが、開始残高は合わせない。
      const previousRead: PreviousYearRead = yearResult.value.status === 'closed' ? { type: 'none' } : await readPreviousYear(storage, yearFolder, yearResult.value, officeResult.value.years)

      years = await discoverYears(storage, yearFolder, officeResult.value, yearResult.value, requireSettings().recentBooks)

      // 直す前の内容を、直した内容を保存するより前にバックアップへ書く
      if (isWritable && officeResult.migratedFrom !== null) {
        const failure = await writeMigrationBackup(yearFolder, OFFICE_FILE_NAME, officeResult.value, officeResult.migratedFrom, null)
        if (failure !== null) return failure
      }
      if (isWritable && yearResult.migratedFrom !== null) {
        const voucherCount = confirmedVouchers(yearResult.value.vouchers).length
        const failure = await writeMigrationBackup(yearFolder, target, yearResult.value, yearResult.migratedFrom, voucherCount)
        if (failure !== null) return failure
      }
      // 閉じる処理が走らなかった・前に書けなかった帳簿の内容を、変更を保存する前に写す（保存形式.md 6章）。同じ内容の分がもうあれば書かない。
      // 古い版から直したファイルは、直す前の内容が上の節目に残るので、ここでは写さない。書けなくても開く
      if (isWritable && yearResult.migratedFrom === null) await backups.takeDailyBackup(yearFolder, target)
      if (isWritable && officeResult.migratedFrom === null) await backups.takeDailyBackup(yearFolder, OFFICE_FILE_NAME)

      // 読んでいる間も画面は入力を受け付けるので、差し替える直前にもう一度、入力と変更を元の帳簿へ保存し切る。
      // ここから差し替えまでは待たない（待つと、その間の入力が切り替え先の帳簿に入るため）
      const unsavedBeforeSwitch = await saveOpenLedgerCompletely()
      if (unsavedBeforeSwitch !== null) return unsavedBeforeSwitch

      // 開いている帳簿を開き直すときに、読んだあとで保存が入っていたら、読んだ内容は保存より前のものなので読み直す
      // （そのまま差し替えると、保存した変更が画面から消え、次の保存で年度のファイルからも消えるため）
      // 開いている帳簿を前の年や一覧の参照先として読んだ場合も同じ。
      const isOpenLedgerRead =
        yearFolder === folder.value ||
        (previousRead.type === 'found' && previousRead.folder === folder.value) ||
        years.some((row) => resolveRelativeFolder(yearFolder, row.folder) === folder.value)
      if (!isOpenLedgerRead || savedCount === savedCountBeforeRead) {
        officeFile = officeResult.value
        yearFile = yearResult.value
        yearFileToOpen = target
        originalYearFile = found.original
        previous = previousRead
        strays = found.strayJsonFiles
        // 閲覧のみで開くときは、直した内容をメモリで開くだけにする
        migratedTargets = !isWritable
          ? []
          : [...(officeResult.migratedFrom === null ? [] : (['office'] as const)), ...(yearResult.migratedFrom === null ? [] : (['year'] as const))]
        break
      }
    }

    // 切り替える前の帳簿（自動のバックアップを、切り替えたあとに取る）。閲覧のみで開いていた帳簿は、書かないので取らない
    const leaving = folder.value === null || openedYearFile.value === null || isReadOnly.value ? null : { folder: folder.value, yearFile: openedYearFile.value }
    // 開く帳簿の伝票の ID を、合わせる前に入れる（合わせるときに作る伝票の ID が、開く帳簿の伝票・履歴と重ならないようにするため）
    usedVoucherIds.clear()
    for (const entry of yearFile.history) if (entry.target === 'voucher') usedVoucherIds.add(entry.id)
    for (const voucher of yearFile.vouchers) usedVoucherIds.add(voucher.id)
    // 合わせる前に入れる（閲覧のみでは、開始残高を作り直すかを聞かないため）
    isReadOnly.value = !isWritable
    adoptFiles(yearFolder, officeFile, yearFile, previous, years)
    folder.value = yearFolder
    openedYearFile.value = yearFileToOpen
    lastSavedAt.value = null
    saveError.value = null
    hasSaveConflict.value = false
    isConflictNoticeShown.value = false
    reloadFailure.value = null
    strayJsonFiles.value = strays
    unsavedTargets.clear()
    clearUndoHistory()
    // 開始残高を前の年に合わせたあとの年度で、使っている口座があるかを見る
    addedCashbookTabs.value = listInitialCashbookTabs(currentFile('year') as YearFile)
    openedCount.value += 1
    // 直した内容を保存する（古いアプリで、履歴を残さずに直せないようにするため。保存形式.md 2章）
    if (migratedTargets.length > 0) {
      for (const target of migratedTargets) unsavedTargets.add(target)
      saveQueue = saveQueue.then(saveUnsaved)
    }

    // 別の帳簿へ切り替えたときは、前の帳簿の印を消し、この帳簿の印を書く（設定を書けないときも印は書くよう、設定より先に書く）
    if (isViewOnly) return { ok: true }
    await bookLock.hold(yearFolder, chosen)

    const opened: RecentBook = {
      folder: yearFolder,
      officeName: officeFile.name,
      year: yearFile.year,
      lastOpenedAt: formatDateTime(deps.now()),
    }
    // 修正版を開いたときは、次もその修正版を開けるよう、ファイルの名前を残す（保存形式.md 8章）
    const rememberedYearFile = yearFileToOpen === originalYearFile ? null : yearFileToOpen
    await updateSettings((current) => ({
      ...current,
      recentBooks: [opened, ...current.recentBooks.filter((book) => book.folder !== yearFolder && book.folder !== replaceRecentFolder)],
      books: withBookSettings(current.books, yearFolder, { yearFile: rememberedYearFile }),
    }))
    // 別の帳簿へ切り替えたときは、前の帳簿の分を写す（最後の保存から差し替えまでは待てないので、差し替えたあとに取る）
    if (leaving !== null && (leaving.folder !== yearFolder || leaving.yearFile !== yearFileToOpen)) await takeDailyBackups(leaving.folder, leaving.yearFile)
    return { ok: true }
  }

  // ディスクにある内容（officeFile・yearFile）と、読んだ前の年（previous）から、開いている帳簿の値を入れる。
  // 2つのファイルの勘定科目が食い違っていれば合わせ（保存形式.md 4.2）、未確定の年度の按分の割合を office.json に合わせ（4.5）、
  // 開始残高を前の年に合わせる（4.1。decideOpeningFollow）。
  // 帳簿を開くときと、バックアップの内容に戻したあとに呼ぶ。合わせた内容は、ここでは保存しない
  function adoptFiles(yearFolder: string, officeFile: OfficeFile, yearFile: YearFile, previous: PreviousYearRead, years: OfficeYear[]): void {
    const withAccounts = reconcileAccounts(officeFile, yearFile) ?? { office: officeFile, year: yearFile }
    const withAllocations = reconcileAllocations(withAccounts.office, withAccounts.year)
    const matched = withAllocations === null ? withAccounts : { office: withAccounts.office, year: withAllocations }
    const reconciled = previous.type === 'found' ? { ...matched, year: withPreviousLocation(matched.year, yearFolder, previous) } : matched
    const follow: OpeningFollow = previous.type === 'found' ? decideOpeningFollow(reconciled, previous.year, cardCarry(previous.office.cards)) : { type: 'none' }
    const adjusted = follow.type === 'apply' ? follow : reconciled
    const isAdjusted = adjusted.office !== officeFile || adjusted.year !== yearFile
    const openedYear = isAdjusted ? commitYearChange(yearFile, adjusted.year, commitContext('auto', 'voucher')) : yearFile
    const isYearListAdded = !sameYears(adjusted.office.years, years)
    office.value = isYearListAdded ? { ...adjusted.office, years } : adjusted.office
    year.value = openedYear
    previousLink.value = linkOf(previous, follow)
    previousAssets.value = assetsOf(previous)
    openingRebuildQuestion.value = !isReadOnly.value && previous.type === 'found' && follow.type === 'ask' ? { previous: previous.year, cards: previous.office.cards } : null
    // 合わせるときに作った伝票（年をまたぐカードの引き落とし）の ID も、使った ID に入れる
    for (const voucher of openedYear.vouchers) usedVoucherIds.add(voucher.id)
    // 合わせた内容（勘定科目・開始残高）は、ここでは保存しない。クラウドのフォルダで片方のファイルだけ先に届いたときに保存すると、後から届くファイルとぶつかるため。
    // 開いただけで帳簿のファイルを変えないためでもある（要件定義.md 6章）。補った年度の一覧も、次の変更まで書かない（版の移行の保存にも入れない）
    filesBeforeReconcile = isAdjusted || isYearListAdded ? { office: officeFile, year: yearFile, isReconciled: isAdjusted } : null
    savedFiles = { office: adjusted.office, year: openedYear }
  }

  // 帳簿ごとの設定の一部を変える。ほかの項目は残す
  function withBookSettings(books: AppSettings['books'], yearFolder: string, change: Partial<BookSettings>): AppSettings['books'] {
    const current: BookSettings = books[yearFolder] ?? { page: null, yearFile: null }
    return { ...books, [yearFolder]: { ...current, ...change } }
  }

  // 読んだ前の年の資産。前の年が無い・見つからない・読めないときは null
  function assetsOf(read: PreviousYearRead): readonly Asset[] | null {
    return read.type === 'found' ? read.year.assets : null
  }

  // 前の年のファイルを読んだ結果と、開始残高について決めたことから、開いている間持つ関係を作る
  function linkOf(read: PreviousYearRead, follow: OpeningFollow): PreviousYearLink {
    if (read.type === 'none' || read.type === 'unreadable') return { type: 'none' }
    if (read.type === 'missing') return { type: 'missing' }
    return follow.type === 'conflict' ? follow : { type: 'readable' }
  }

  async function listRecentBooks(): Promise<RecentBookEntry[]> {
    const { recentBooks } = requireSettings()
    return Promise.all(
      recentBooks.map(async (book): Promise<RecentBookEntry> => {
        try {
          return { ...book, isAvailable: await storage.isYearFolderAvailable(book.folder) }
        } catch (error) {
          return { ...book, isAvailable: false, failure: describeOpenFailure(error, book.folder) }
        }
      }),
    )
  }

  async function removeRecentBook(bookFolder: string): Promise<void> {
    await updateSettings((current) => ({
      ...current,
      recentBooks: current.recentBooks.filter((book) => book.folder !== bookFolder),
    }))
  }

  // 最近開いた帳簿の一覧を全部消す（メニューバーの「ファイル」の「履歴をクリア」）。場所に年度のフォルダが無い帳簿の記録も消す。年度のフォルダの中身は消さない。
  // 年度の表から開けるよう、履歴を消してもフォルダの許可は残す。
  async function clearRecentBooks(): Promise<void> {
    const openFolder = folder.value
    await updateSettings((current) => ({
      ...current,
      recentBooks: [],
      books: Object.fromEntries(Object.entries(current.books).filter(([yearFolder]) => yearFolder === openFolder)),
    }))
  }

  // 開いている帳簿の、見ていた画面を設定に残す（保存形式.md 8章）。
  // 続けて呼ばれたときは呼んだ順に書く（updateSettings）。
  function rememberPage(page: string): Promise<void> {
    const yearFolder = folder.value
    if (yearFolder === null) return Promise.reject(new Error('帳簿を開いていない'))
    return updateSettings((current) => ({ ...current, books: withBookSettings(current.books, yearFolder, { page }) }))
  }

  // 保存する直前の値: revision を1増やし、savedAt・savedBy を入れる（保存形式.md 6章）
  function stamp<T extends OfficeFile | YearFile>(file: T, deviceId: string): T {
    return { ...file, revision: file.revision + 1, savedAt: formatDateTime(deps.now()), savedBy: deviceId }
  }

  // いま保存するなら書く内容
  function fileToSave(target: LedgerTarget): OfficeFile | YearFile {
    return filesBeforeReconcile === null ? currentFile(target) : filesBeforeReconcile[target]
  }

  async function saveTarget(target: LedgerTarget): Promise<void> {
    const yearFolder = folder.value
    if (yearFolder === null) return
    const current = fileToSave(target)
    const { deviceId } = requireSettings()
    const next = stamp<OfficeFile | YearFile>(current, deviceId)
    const yearFileAtStart = requireOpenedYearFile()
    const fileName = target === 'office' ? OFFICE_FILE_NAME : yearFileAtStart
    const path = displayPath(yearFolder, fileName)

    let text: string
    if (target === 'office') {
      text = serializeOfficeFile(next as OfficeFile)
    } else {
      const result = serializeYearFile(next as YearFile)
      if (!result.ok) {
        // 書き出せないときは保存しない。変更の印は残す
        saveError.value = { path, message: `帳簿の中に、保存できない形の内容があります。${result.issues.map((issue) => `${issue.path}: ${issue.message}`).join('\n')}` }
        return
      }
      text = result.value
    }

    // 食い違ったまま（読み直すか上書きするまで）は、どちらのファイルも書かない。変更の印は残し、窓をまた出す
    // 保存の失敗も必ず残す（残さないと、保存できていない変更があるのに、知らせずに閉じたり、別の帳簿へ切り替えたりできるため）
    if (hasSaveConflict.value) {
      isConflictNoticeShown.value = true
      saveError.value ??= { path, message: SAVE_CONFLICT_MESSAGE }
      return
    }
    const checked = await checkDiskFile(yearFolder, fileName, current)
    if (checked !== null) {
      if (checked.isConflict) startSaveConflict(path)
      else saveError.value = { path, message: checked.message }
      return
    }
    try {
      await storage.saveText(yearFolder, fileName, text, deviceId)
    } catch (error) {
      // 画面には分かる文だけを出すので、元の文は記録に残す
      console.error('帳簿を保存できない', error)
      saveError.value = { path, message: describeSaveFailure(error, path) }
      return
    }
    savedCount += 1
    adoptSaved(target, { yearFolder, yearFile: yearFileAtStart }, current, next)
    if (target === 'office') await rememberSavedOfficeName(yearFolder, (next as OfficeFile).name)
  }

  async function rememberSavedOfficeName(yearFolder: string, name: string): Promise<void> {
    if (!requireSettings().recentBooks.some((book) => book.folder === yearFolder && book.officeName !== name)) return
    try {
      await updateSettings((current) => ({
        ...current,
        recentBooks: current.recentBooks.map((book) => book.folder === yearFolder ? { ...book, officeName: name } : book),
      }))
    } catch {
      // 帳簿は保存済み。履歴は、次に帳簿を開いたときにも保存済みの名前で更新する。
      console.error('最近開いた帳簿の名前を保存できない')
    }
  }

  // 保存できたファイルを、開いている帳簿に反映する。book は、書いた帳簿。current は書く元にした値、next は書いた値（revision などを入れたもの）
  function adoptSaved(target: LedgerTarget, book: { yearFolder: string; yearFile: string }, current: OfficeFile | YearFile, next: OfficeFile | YearFile): void {
    // 保存している間に別の帳簿（同じ年度のフォルダの、別の年度のファイルを含む）を開いたときは、開いている帳簿の値を書き換えない
    if (folder.value !== book.yearFolder || openedYearFile.value !== book.yearFile) return
    // 保存している間に変更がなければ、もう書くものは無い。変更が入っていれば、次の保存で書く
    const isUnchanged = fileToSave(target) === current
    if (isUnchanged) unsavedTargets.delete(target)
    // 保存した値と違う値を開いているとき（保存している間に変更が入った、合わせた内容をまだ書いていない）は、保存した revision などだけを引き継ぐ
    const opened = currentFile(target)
    setFile(target, opened === current ? next : { ...opened, revision: next.revision, savedAt: next.savedAt, savedBy: next.savedBy })
    if (filesBeforeReconcile !== null) {
      filesBeforeReconcile = { ...filesBeforeReconcile, [target]: next }
      // 勘定科目を合わせる前の内容を書いたときは、合わせた値を比べる元にする（合わせた分は、利用者の変更ではないため）
      if (isUnchanged && savedFiles !== null) savedFiles = { ...savedFiles, [target]: currentFile(target) }
    } else if (savedFiles !== null) savedFiles = { ...savedFiles, [target]: current }
    lastSavedAt.value = next.savedAt
    // 消すのは、このファイルの保存の失敗だけ（別のファイルの失敗の理由は残す）
    if (saveError.value?.path === displayPath(book.yearFolder, target === 'office' ? OFFICE_FILE_NAME : book.yearFile)) saveError.value = null
  }

  // ほかの端末が先に保存していたと分かったときの印を付ける。path は、違っていたファイル
  function startSaveConflict(path: string): void {
    hasSaveConflict.value = true
    isConflictNoticeShown.value = true
    saveError.value = { path, message: SAVE_CONFLICT_MESSAGE }
  }

  // 保存の直前に、ディスクのファイルの revision・savedAt・savedBy を読んで、読み込んだとき（最後に保存したとき）の値（known）と比べる（保存形式.md 7章）。
  // 同じなら null。違う（ほかの端末が先に保存した）ときは isConflict を真にする。ファイルか値を読めないときも、書かずに保存の失敗にする
  async function checkDiskFile(yearFolder: string, fileName: string, known: SaveStamp): Promise<{ isConflict: boolean; message: string } | null> {
    let text: string
    try {
      text = await storage.readText(yearFolder, fileName)
    } catch (error) {
      console.error('保存の前に、保存されているファイルを読めない', error)
      return { isConflict: false, message: (await isFileMissing(yearFolder, fileName)) ? MISSING_FILE_MESSAGE : describeSaveFailure(error, displayPath(yearFolder, fileName)) }
    }
    const onDisk = parseSaveStamp(text)
    if (onDisk === null) return { isConflict: false, message: BROKEN_FILE_MESSAGE }
    return isSameSaveStamp(onDisk, known) ? null : { isConflict: true, message: SAVE_CONFLICT_MESSAGE }
  }

  // 年度のフォルダは読めるのに、その名前のファイルだけが無いか
  async function isFileMissing(yearFolder: string, fileName: string): Promise<boolean> {
    try {
      return !(await storage.listDir(yearFolder)).some((entry) => entry.name === fileName)
    } catch {
      return false
    }
  }

  function requireOpenedYearFile(): string {
    if (openedYearFile.value === null) throw new Error('帳簿を開いていない')
    return openedYearFile.value
  }

  function setFile(target: LedgerTarget, file: OfficeFile | YearFile): void {
    if (target === 'office') office.value = file as OfficeFile
    else year.value = file as YearFile
  }

  async function saveUnsaved(): Promise<void> {
    if (await findConflictBeforeSaving()) return
    for (const target of [...unsavedTargets]) await saveTarget(target)
  }

  // 2つのファイルを書くときに、どちらかをほかの端末が先に保存していたら、食い違いとして真を返す。
  // 片方だけを書くと、1回の操作の変更が半分だけ残るため、書く前に両方を確かめる（1つだけのときは saveTarget が確かめる）
  async function findConflictBeforeSaving(): Promise<boolean> {
    const yearFolder = folder.value
    const opened = openedCount.value
    if (yearFolder === null || hasSaveConflict.value || unsavedTargets.size < 2) return false
    for (const { target, fileName } of unsavedFileNames()) {
      const checked = await checkDiskFile(yearFolder, fileName, fileToSave(target))
      if (openedCount.value !== opened) return false
      if (checked === null || !checked.isConflict) continue
      startSaveConflict(displayPath(yearFolder, fileName))
      return true
    }
    return false
  }

  function currentFile(target: LedgerTarget): OfficeFile | YearFile {
    const current = target === 'office' ? office.value : year.value
    if (current === null) throw new Error('帳簿を開いていない')
    return current
  }

  function commitContext(cause: HistoryCause, voucherEditUnit: VoucherEditUnit): CommitContext {
    return {
      at: formatDateTime(deps.now()),
      by: requireSettings().deviceId,
      cause,
      voucherEditUnit,
      newBatchId: () => createId('historyBatch', deps.random),
    }
  }

  // 今日（YYYY-MM-DD。この端末の暦）。カードの引き落としが済んだか（引き落とし日が今日以前か）を決める
  function today(): string {
    return formatDateTime(deps.now()).slice(0, 10)
  }

  // カードの伝票を作り直すときに core へ渡すもの
  function cardVoucherContext() {
    return { today: today(), at: formatDateTime(deps.now()), newVoucherId }
  }

  // 年をまたぐ引き落としを作るのに使うもの。cards は、前の年の帳簿のカードの設定
  function cardCarry(cards: readonly Card[]): CardCarry {
    return { cards, ...cardVoucherContext() }
  }

  // 開くときに合わせた内容がまだ書かれていなければ、次に書くものに入れる。最初の変更と一緒に、2つのファイルとも書く（保存形式.md 4.2）。
  // 補ったのが年度の一覧だけなら、事業所のファイルだけを足す（年度のファイルは、変えていなければ書かない）
  function markReconciledUnsaved(): void {
    if (filesBeforeReconcile === null) return
    if (filesBeforeReconcile.isReconciled) unsavedTargets.add('year')
    unsavedTargets.add('office')
    filesBeforeReconcile = null
  }

  // 開いている帳簿への変更を入れる、ただ1つの所。変えたファイルを印す（保存の予約はしない）。置き換えたあとの値を返す。
  // 年度のファイルは、置き換える前と比べて、伝票番号・記帳日と訂正・削除の履歴を入れる（保存形式.md 4.1・4.3・4.7）。
  // 確定済みの年度は、確定の解除のほかは変えられない。年度のファイルは commitYearChange が、office.json はここで止める。
  function replaceOpenFile(target: LedgerTarget, file: OfficeFile | PendingYearFile, cause: HistoryCause, voucherEditUnit: VoucherEditUnit): OfficeFile | YearFile {
    if (isReadOnly.value) throw new Error(READ_ONLY_MESSAGE)
    if (target === 'office' && isYearClosed()) throw new Error(CLOSED_YEAR_MESSAGE)
    const next =
      target === 'year'
        ? commitYearChange(currentFile('year') as YearFile, file as PendingYearFile, commitContext(cause, voucherEditUnit))
        : (file as OfficeFile)
    setFile(target, next)
    historyFailure.value = null
    if (target === 'year') for (const voucher of (next as YearFile).vouchers) usedVoucherIds.add(voucher.id)
    unsavedTargets.add(target)
    markReconciledUnsaved()
    return next
  }

  // 開いている帳簿を置き換えて、自動で保存する。取り込み（2つのファイルを決まった順に書く）のほかの変更は、すべてここを通す
  function replaceFile(target: LedgerTarget, file: OfficeFile | PendingYearFile, cause: HistoryCause, voucherEditUnit: VoucherEditUnit): OfficeFile | YearFile {
    const next = replaceOpenFile(target, file, cause, voucherEditUnit)
    saveQueue = saveQueue.then(saveUnsaved)
    return next
  }

  // 1つのファイルを置き換え、置き換える前と後の写しを返す。
  // 後には、置き換えたあとの値（番号と履歴を入れたもの）を入れる（取り消し・やり直しで番号を付け直さないため）。
  function changeFile<T extends LedgerTarget>(target: T, proposed: ProposedFileOf<T>, voucherEditUnit: VoucherEditUnit): FileChange {
    const before = currentFile(target)
    return { target, before, after: replaceFile(target, proposed, 'input', voucherEditUnit) }
  }

  // 1回の操作で変えたファイルを、取り消しの履歴に積む。
  function pushUndo(entry: HistoryEntry): void {
    undoStack.value = [...undoStack.value, entry]
    redoStack.value = []
  }

  // 開いている帳簿の、1つのファイルへの変更は、この関数を通す。
  function applyChange<T extends LedgerTarget>(target: T, recipe: (current: FileOf<T>) => ProposedFileOf<T>): void {
    const proposed = recipe(currentFile(target) as FileOf<T>)
    const nextOffice = (target === 'office' ? proposed : currentFile('office')) as OfficeFile
    const nextYear = (target === 'year' ? proposed : currentFile('year')) as PendingYearFile
    if (nextYear.status === 'closed') {
      pushUndo([changeFile(target, proposed, 'voucher')])
      return
    }
    // この変更で使うようになった勘定科目の「表示」が外れていれば、同じ取り消しの1回分で付ける
    const usage = collectAccountUsage(nextOffice, nextYear)
    const officeAccounts = showUsedAccounts(nextOffice.accounts, usage)
    const yearAccounts = showUsedAccounts(nextYear.accounts, usage)
    const changes: FileChange[] = []
    // 年度のファイルを先に置き換える（理由は changeAccounts と同じ）
    if (target === 'year' || yearAccounts !== nextYear.accounts) {
      changes.push(changeFile('year', yearAccounts === nextYear.accounts ? nextYear : { ...nextYear, accounts: yearAccounts }, 'voucher'))
    }
    if (target === 'office' || officeAccounts !== nextOffice.accounts) {
      changes.push(changeFile('office', officeAccounts === nextOffice.accounts ? nextOffice : { ...nextOffice, accounts: officeAccounts }, 'voucher'))
    }
    pushUndo(changes)
  }

  // 既にある勘定科目・補助科目と、訂正・削除の履歴に残る勘定科目・補助科目の ID と重ならない、新しい ID。
  // 履歴は ID で勘定科目を見分けるので、消した勘定科目の ID も使わない。
  function newAccountId(kind: 'account' | 'subAccount', current: YearFile): string {
    const usedIds = new Set<string | null>([
      ...current.accounts.flatMap((account) => [account.id, ...account.subAccounts.map((sub) => sub.id)]),
      ...current.history.map((entry) => entry.id),
    ])
    for (;;) {
      const id = createId(kind, deps.random)
      if (!usedIds.has(id)) return id
    }
  }

  // 勘定科目・補助科目の変更を、決まりで調べる（帳簿は変えない）。通れば、変えたあとの科目の一覧を返す
  function editCurrentAccounts(operation: AccountOperation) {
    const currentOffice = currentFile('office') as OfficeFile
    const currentYear = currentFile('year') as YearFile
    if (currentYear.status === 'closed') return { ok: false as const, reason: 'closedYear' as const }
    // カードの未払金の補助科目の名前を変えると、カードの名前も変わる（要件定義.md 5.3）。同じ名前の、帳簿にない口座のカードがあれば断る
    if (operation.type === 'rename' && !isCardSubAccountRenameAllowed(currentOffice, operation.id, operation.name)) return { ok: false as const, reason: 'duplicateName' as const }
    const result = editAccounts({ office: currentOffice.accounts, year: currentYear.accounts }, operation, {
      usage: collectAccountUsage(currentOffice, currentYear),
      newId: (kind) => newAccountId(kind, currentYear),
    })
    if (!result.ok) return result
    return { ok: true as const, currentOffice, currentYear, result }
  }

  // 名前・KANA の変更と、補助科目の追加が、決まりで断られるかを調べる（帳簿は変えない）。
  // 変更を確かめる窓・補助科目の無い行の入れる先を聞く窓を出す前に、断る変更では窓を出さないために使う
  function checkAccountChange(operation: Extract<AccountOperation, { type: 'rename' | 'setKana' | 'addSubAccount' }>): ChangeAccountsResult {
    const checked = editCurrentAccounts(operation)
    return checked.ok ? { ok: true } : checked
  }

  // 勘定科目・補助科目を足す・変える・消す。勘定科目の変更は、すべてこの関数を通す。
  // 決まり（勘定科目の初期データ.md 5章・7章）は core の editAccounts が調べ、断られたら帳簿を変えずに理由を返す。
  // office.json と年度のファイルのうち、変わった方を置き換え、取り消しの1回分として積む。
  function changeAccounts(operation: AccountOperation): ChangeAccountsResult {
    // 補助科目の無い勘定科目から引き落とすカードがあれば、足す補助科目を引き落とし口座にする
    if (operation.type === 'addSubAccount') {
      const { office: currentOffice, year: currentYear } = currentFiles()
      const hasAccount = currentYear.accounts.some((account) => account.id === operation.accountId)
      if (hasAccount && isPayFromPlacementNeeded(currentOffice, currentYear, operation.accountId)) {
        const placed = applySubAccountPlacement((files, context) => buildSubAccountPlacement(files, { ...operation, target: 'added' }, context))
        return placed.ok ? { ok: true } : placed
      }
    }
    const checked = editCurrentAccounts(operation)
    if (!checked.ok) return checked
    const { currentOffice, currentYear, result } = checked
    const edited: LedgerFiles = {
      office: result.office === currentOffice.accounts ? currentOffice : { ...currentOffice, accounts: [...result.office] },
      year: result.year === currentYear.accounts ? currentYear : { ...currentYear, accounts: [...result.year] },
    }
    // カードの名前を補助科目の名前に合わせ、これからの引き落としの伝票の摘要を作り直す。カードの補助科目でなければ、何も変わらない
    const followed = operation.type === 'rename' ? followCardSubAccountNames(edited, cardVoucherContext()) : { ok: true as const, ...edited }
    if (!followed.ok) throw new Error(`カードの名前を補助科目の名前に合わせられない: ${followed.reason}`)
    applyFilesWithUndo(followed, 'voucher')
    return { ok: true }
  }

  // 補助科目の無い行を補助科目に入れる変更を、core で作って帳簿に入れる（要件定義.md 5.1「補助科目の無い行」）。
  // 足す補助科目・書き換える伝票・カードの利用・カードの設定を、取り消しの1回分として積む。伝票の行ごとの訂正は、履歴に1件ずつ残る（commitYearChange）
  function applySubAccountPlacement(build: (files: LedgerFiles, context: AccountEditContext) => SubAccountPlacementResult): SubAccountPlacementResult | { ok: false; reason: 'closedYear' } {
    const files = currentFiles()
    if (files.year.status === 'closed') return { ok: false, reason: 'closedYear' }
    // 1回の変更で補助科目を2つ足すことがあるので、作った ID も重ならないようにする
    const issuedIds = new Set<string>()
    const result = build(files, {
      usage: collectAccountUsage(files.office, files.year),
      newId: (kind) => {
        for (;;) {
          const id = newAccountId(kind, files.year)
          if (!issuedIds.has(id)) {
            issuedIds.add(id)
            return id
          }
        }
      },
    })
    if (!result.ok) return result
    applyFilesWithUndo(withCompletedCardUses(files, result), 'line')
    return result
  }

  // 補助科目だけが足りなかった入力途中のカードの利用を、確定した利用にして、伝票を作る（行を離れたときと同じ決まり）。
  // まだ足りない欄があるか、伝票の金額が上限を超えるときは、入力途中のまま
  function withCompletedCardUses(files: LedgerFiles, placed: { office: OfficeFile; year: PendingYearFile }): { office: OfficeFile; year: PendingYearFile } {
    const lookupYear: YearFile = { ...files.year, accounts: placed.year.accounts }
    const cardUses = placed.year.cardUses.map((use, index): CardUse => {
      const card = placed.office.cards.find((item) => item.id === use.cardId)
      return !use.draft || use === files.year.cardUses[index] || card === undefined ? use : buildCardUse(cardRowInputFromUse(use), lookupYear, card, use.id, use)
    })
    if (cardUses.every((use, index) => use.draft === placed.year.cardUses[index].draft)) return placed
    const rebuilt = replaceCardUses({ office: placed.office, year: placed.year as YearFile }, cardUses, cardVoucherContext())
    return rebuilt.ok ? rebuilt : placed
  }

  // 勘定科目に初めての補助科目を足し、前からある行と、分けていない開始残高を、選んだ補助科目（足す補助科目か「その他」）に入れる。
  // 出納帳の口座なら、足した補助科目のタブを出す（「その他」に入れたときも、足した名前のタブを出すため。使っていなければ、足したタブとして消せる）
  function addSubAccountWithPlacement(input: SubAccountPlacementInput): ChangeAccountsResult {
    const result = applySubAccountPlacement((files, context) => buildSubAccountPlacement(files, input, context))
    if (!result.ok) return result
    const isCashbookAccount = (currentFile('year') as YearFile).accounts.some((account) => account.id === input.accountId && account.category === 'cash')
    if (isCashbookAccount) addCashbookTab({ accountId: input.accountId, subAccountId: result.subAccountId })
    return { ok: true }
  }

  // 補助科目のある勘定科目の、補助科目の無い行を、選んだ補助科目に入れる。subAccountId が null なら「その他」に入れる
  function placeRowsWithoutSubAccount(accountId: string, subAccountId: string | null): ChangeAccountsResult {
    const result = applySubAccountPlacement((files, context) => buildRowsPlacement(files, accountId, subAccountId, context))
    return result.ok ? { ok: true } : result
  }

  // カード・カードの利用の ID と、帳簿に残っている伝票が指すカード・利用の ID と重ならない、新しい ID。
  function newCardRelatedId(kind: 'card' | 'cardUse', currentOffice: OfficeFile, currentYear: YearFile): string {
    const usedIds = new Set<string>([
      ...currentOffice.cards.map((card) => card.id),
      ...currentYear.cardUses.flatMap((use) => [use.id, use.cardId]),
      ...currentYear.vouchers.flatMap((voucher) => (voucher.kind === 'cardUse' ? [voucher.origin.cardUseId] : voucher.kind === 'cardPayment' ? [voucher.origin.cardId] : [])),
    ])
    for (;;) {
      const id = createId(kind, deps.random)
      if (!usedIds.has(id)) return id
    }
  }

  // 伝票が、1つも変わっていないか（カードの伝票の作り直しは、中身が同じ伝票をそのまま返す）
  function hasSameVouchers(a: PendingYearFile, b: YearFile): boolean {
    return a.vouchers.length === b.vouchers.length && a.vouchers.every((voucher, index) => voucher === b.vouchers[index])
  }

  // 年度のファイルが、伝票のほかも含めて、開いている値のままか
  function isSameYearContent(next: PendingYearFile, current: YearFile): boolean {
    const nextValues: Record<string, unknown> = next
    const currentValues: Record<string, unknown> = current
    return hasSameVouchers(next, current) && Object.keys(nextValues).every((key) => key === 'vouchers' || nextValues[key] === currentValues[key])
  }

  // 2つのファイルのうち、開いている値と違う方を置き換え、取り消しの1回分として積む。
  // 年度のファイルを先に置き換える（履歴を作る commitYearChange が失敗したときに、office.json だけが変わった状態にしないため）。
  // どちらも変わらなければ、取り消しに、空の1回分を積まない
  function applyFilesWithUndo(files: { office: OfficeFile; year: PendingYearFile }, voucherEditUnit: VoucherEditUnit): void {
    const changes: FileChange[] = []
    if (!isSameYearContent(files.year, currentFile('year') as YearFile)) changes.push(changeFile('year', files.year, voucherEditUnit))
    if (files.office !== currentFile('office')) changes.push(changeFile('office', files.office, voucherEditUnit))
    if (changes.length > 0) pushUndo(changes)
  }

  function renameOffice(name: string): boolean {
    if (!canRenameOffice.value || name.trim() === '') return false
    const files = currentFiles()
    applyFilesWithUndo({
      office: name === files.office.name ? files.office : { ...files.office, name },
      year: name === files.year.officeName ? files.year : { ...files.year, officeName: name },
    }, 'voucher')
    return true
  }

  // カードの設定を足す・変える・消す（要件定義.md 5.3）。カードの設定の変更は、すべてこの関数を通す。
  // 決まりは core の editCards が調べ、断られたら帳簿を変えずに理由を返す。
  // カードの設定（office.json）、未払金の補助科目（2つのファイル）、引き落とし日と伝票（年度のファイル）の変更を、取り消しの1回分として積む。
  function changeCards(operation: CardOperation): ChangeCardsResult {
    const { result, addedCardId } = editCurrentCards(operation)
    if (!result.ok) return result
    applyFilesWithUndo(result, 'voucher')
    return { ok: true, addedCardId }
  }

  // カードの設定の変更を、帳簿に入れずに調べる。断る理由か、断らなければ null を返す。帳簿も、取り消しも変えない。
  // カードの設定の画面が、支払日を断っている間に、名前の理由（ほかのカード・補助科目との重なり）を出すために使う
  function checkCardChange(operation: CardOperation): CardEditRejection | 'closedYear' | null {
    const { result } = editCurrentCards(operation)
    return result.ok ? null : result.reason
  }

  // 開いている帳簿で、core の editCards を呼ぶ。保存（changeCards）と、保存しない確認（checkCardChange）が、同じ呼び方で決まりを調べる
  function editCurrentCards(operation: CardOperation): { result: CardEditResult | { ok: false; reason: 'closedYear' }; addedCardId: string | null } {
    const files = currentFiles()
    if (files.year.status === 'closed') return { result: { ok: false, reason: 'closedYear' }, addedCardId: null }
    let addedCardId: string | null = null
    const result = editCards(files, operation, {
      ...cardVoucherContext(),
      newId: (kind) => {
        if (kind === 'subAccount') return newAccountId('subAccount', files.year)
        addedCardId = newCardRelatedId('card', files.office, files.year)
        return addedCardId
      },
    })
    return { result, addedCardId }
  }

  // カードの利用の一覧を置き換え、伝票を作り直して帳簿に入れる。savedId は、結果として返す利用の ID（消したときは null）
  function applyCardUses(cardUses: readonly CardUse[], savedId: string | null): SaveCardUseResult {
    const result = replaceCardUses(currentFiles(), cardUses, cardVoucherContext())
    if (!result.ok) {
      if (result.reason !== 'overLimit' && result.reason !== 'payDateBeforeYear') throw new Error(`カードの利用の保存が、起きないはずの理由で断られた: ${result.reason}`)
      return { ok: false, reason: result.reason }
    }
    applyFilesWithUndo(result, 'voucher')
    return { ok: true, cardUse: savedId === null ? null : ((currentFile('year') as YearFile).cardUses.find((use) => use.id === savedId) ?? null) }
  }

  // カードの画面の行を保存する（行を離れたとき）。そろった行は確定した利用（利用日と引き落とし日の伝票を作る）、そろわない行は入力途中の利用にする。
  // 伝票は、利用の一覧から core が作り直す（要件定義.md 5.2、保存形式.md 4.4）。伝票番号と記帳日は、replaceFile が付ける。
  function saveCardUse(request: SaveCardUseInput): SaveCardUseResult {
    const { office: currentOffice, year: current } = currentFiles()
    if (current.status === 'closed') return { ok: false, reason: 'closedYear' }
    const card = currentOffice.cards.find((item) => item.id === request.cardId)
    if (card === undefined) throw new Error(`カード ${request.cardId} が、カードの設定にない`)
    if (request.cardUseId === null) {
      if (evaluateCardRow(request.input, current, card, null).isEmpty && request.hasUnchosenText !== true) return { ok: true, cardUse: null }
      const use = buildCardUse(request.input, current, card, newCardRelatedId('cardUse', currentOffice, current), null)
      return applyCardUses([...current.cardUses, use], use.id)
    }
    const existing = current.cardUses.find((use) => use.id === request.cardUseId && use.cardId === card.id)
    if (existing === undefined) return { ok: true, cardUse: null }
    // 利用日の伝票が帳簿に入っていない行は、全部の欄か、日付のほかの欄を空にしたら残さない。
    // 伝票が帳簿に入っている行は、入力途中の行として残す（出納帳と同じ扱い。伝票は消え、訂正の履歴に残る。行を消すのは、確認の窓を通る command + delete だけ）。
    // もともと日付だけの行は、日付を直しただけなら残す
    const voucher = current.vouchers.find((item) => item.kind === 'cardUse' && item.origin.cardUseId === existing.id)
    const isRecorded = voucher !== undefined && isRecordedVoucherDeletion(voucher)
    const isCleared = evaluateCardRow(request.input, current, card, existing).isEmpty || (hasOnlyCardDate(request.input) && !(existing.accountId === null && existing.text.trim() === '' && existing.amount === null))
    if (!isRecorded && isCleared && request.hasUnchosenText !== true) return applyCardUses(current.cardUses.filter((use) => use.id !== existing.id), null)
    const rebuilt = buildCardUse(request.input, current, card, existing.id, existing)
    // 中身が変わっていなければ、保存も履歴もしない
    if (isUnchangedCardUse(rebuilt, existing)) return { ok: true, cardUse: existing }
    return applyCardUses(current.cardUses.map((use) => (use.id === existing.id ? rebuilt : use)), existing.id)
  }

  // カードの画面の行（利用）を削除する。利用日の伝票は消え、引き落としの伝票は金額が減る（利用が無くなれば消える）。確定済みの年度では削除しない。
  function deleteCardUse(cardUseId: string): void {
    const current = currentFile('year') as YearFile
    if (current.status === 'closed' || !current.cardUses.some((use) => use.id === cardUseId)) return
    const result = applyCardUses(current.cardUses.filter((use) => use.id !== cardUseId), null)
    if (!result.ok) throw new Error(`カードの利用を削除できない: ${result.reason}`)
  }

  // 既にある按分一括の行、帳簿に残っている按分の伝票が指す行の ID と重ならない、新しい ID。
  // 按分の伝票は行の ID で突き合わせるので、行を消したあとも帳簿に残っている伝票の ID は使わない。
  function newAllocationId(currentOffice: OfficeFile, currentYear: YearFile): string {
    const usedIds = new Set<string>([
      ...currentOffice.allocations.map((allocation) => allocation.id),
      ...currentYear.allocations.map((allocation) => allocation.id),
      ...currentYear.vouchers.flatMap((voucher) => (voucher.kind === 'allocation' ? [voucher.origin.allocationId] : [])),
    ])
    for (;;) {
      const id = createId('allocation', deps.random)
      if (!usedIds.has(id)) return id
    }
  }

  // 按分一括の割合を足す・変える・消す。割合の変更は、すべてこの関数を通す。
  // 決まり（要件定義.md 5.5）は core の editAllocations が調べ、断られたら帳簿を変えずに理由を返す。
  // 年度のファイルの割合を変え、office.json を同じ割合にする（未確定の年度では、2つのファイルの割合は同じ。保存形式.md 4.5）。
  // 2つのファイルの変更を、取り消しの1回分として積む。登録した勘定科目の「表示」が外れていれば、いっしょに付ける。
  function changeAllocations(operation: AllocationOperation): ChangeAllocationsResult {
    const currentOffice = currentFile('office') as OfficeFile
    const currentYear = currentFile('year') as YearFile
    if (currentYear.status === 'closed') return { ok: false, reason: 'closedYear' }
    const result = editAllocations(currentYear.allocations, operation, {
      accounts: currentYear.accounts,
      vouchers: currentYear.vouchers,
      cardUses: currentYear.cardUses,
      newId: () => newAllocationId(currentOffice, currentYear),
    })
    if (!result.ok) return result
    // 今の値と同じ値への変更では、どちらのファイルも変わらない。取り消しに、空の1回分を積まない
    if (result.allocations === currentYear.allocations) return { ok: true }
    const nextYear: YearFile = { ...currentYear, allocations: [...result.allocations] }
    const nextOffice: OfficeFile = { ...currentOffice, allocations: result.allocations.map((allocation) => ({ ...allocation })) }
    const usage = collectAccountUsage(nextOffice, nextYear)
    // 年度のファイルを先に置き換える（理由は changeAccounts と同じ）
    pushUndo([
      changeFile('year', { ...nextYear, accounts: showUsedAccounts(nextYear.accounts, usage) }, 'voucher'),
      changeFile('office', { ...nextOffice, accounts: showUsedAccounts(nextOffice.accounts, usage) }, 'voucher'),
    ])
    return { ok: true }
  }

  // 既にある資産、帳簿に残っている減価償却の伝票が指す資産の ID と重ならない、新しい ID。
  // 減価償却の伝票は資産の ID で突き合わせるので、帳簿に残っている伝票が指す ID は使わない。
  function newAssetId(currentYear: YearFile): string {
    const usedIds = new Set<string>([
      ...currentYear.assets.map((asset) => asset.id),
      ...currentYear.vouchers.flatMap((voucher) => (voucher.kind === 'depreciation' ? [voucher.origin.assetId] : [])),
    ])
    for (;;) {
      const id = createId('asset', deps.random)
      if (!usedIds.has(id)) return id
    }
  }

  // 資産管理台帳の資産を足す・変える・消す。資産の変更は、すべてこの関数を通す。
  // 決まり（要件定義.md 5.7）は core の editAssets が調べ、断られたら帳簿を変えずに理由を返す。
  // 資産と、その減価償却の伝票（12月31日の決算整理）を、年度のファイルの1回の置き換えで変える（取り消しの1回分。保存形式.md 4.6）。
  function changeAssets(operation: AssetOperation): ChangeAssetsResult {
    const currentYear = currentFile('year') as YearFile
    if (currentYear.status === 'closed') return { ok: false, reason: 'closedYear' }
    const result = editAssets(currentYear, operation, { at: formatDateTime(deps.now()), newVoucherId, newAssetId: () => newAssetId(currentYear) })
    if (!result.ok) return result
    // 今の値と同じ値への変更では、帳簿は変わらない。取り消しに、空の1回分を積まない
    if (result.year === currentYear) return { ok: true }
    applyChange('year', () => result.year)
    return { ok: true }
  }

  // 前の年の期末の帳簿価額と、この年度の期首の帳簿価額が違う資産（資産管理台帳の知らせ）。
  // 確定済みの年度と、前の年を読めていないときは、出さない。見るだけで、帳簿は変えない
  const openingBookValueNotices = computed<OpeningBookValueGap[]>(() => {
    const current = year.value
    const previous = previousAssets.value
    if (current === null || previous === null || current.status === 'closed') return []
    return openingBookValueGaps(current.assets, previous)
  })

  // 取り消しの履歴の写しの中身に戻す。revision・savedAt・savedBy は今の値を残す（保存で増やした revision を巻き戻さないため）。
  // 年度のファイルの訂正・削除の履歴と lastVoucherNo は、写しの値ではなく今の値に足す（replaceFile の commitYearChange）。
  function restore(target: LedgerTarget, snapshot: OfficeFile | YearFile, cause: HistoryCause): void {
    const current = currentFile(target)
    const restored = target === 'office'
      ? restoredOfficeFile(snapshot as OfficeFile, current as OfficeFile)
      : { ...snapshot, revision: current.revision, savedAt: current.savedAt, savedBy: current.savedBy }
    replaceFile(target, restored, cause, 'voucher')
  }

  // 確定済みの年度では、取り消しもやり直しもしない（前の時点の写しに戻すと、確定が外れるため）。閲覧のみで開いた帳簿でもしない。
  // 「この時点に戻す」をしている間もしない（戻した内容の書き込みを待つ間に、帳簿を変えないため）
  // カードが消えるか、口座の種類が変わるときは、同じ年度のほかのファイルで使っていないと確かめてから変える。断ったときは、履歴の位置も変えず、理由を historyFailure に入れる。
  // ほかの変更は、待ちを挟まずに、すぐ変える。待つ間に続けて押したときは、前の1回分が終わってから、次の1回分を変える
  function undo(): Promise<void> {
    return moveInHistory('undo')
  }

  function redo(): Promise<void> {
    return moveInHistory('redo')
  }

  // 次に取り消す・やり直す1回分。今は取り消し・やり直しができなければ null
  function nextHistoryEntry(cause: 'undo' | 'redo'): HistoryEntry | null {
    if (isYearClosed() || isReadOnly.value || restoring.value !== null) return null
    return (cause === 'undo' ? undoStack : redoStack).value.at(-1) ?? null
  }

  // ほかのファイルを読むのを待っている、取り消し・やり直し（待っていなければ null）。値は、帳簿を変えたか
  let waitingMove: Promise<boolean> | null = null

  async function moveInHistory(cause: 'undo' | 'redo'): Promise<void> {
    // 前の1回分を断った・やめたときは、続けて押した分もしない（断った理由を残し、待つ間に入れた別の変更を取り消さないため）
    while (waitingMove !== null) if (!(await waitingMove)) return
    const moved = applyHistoryEntry(cause)
    if (typeof moved === 'boolean') return
    waitingMove = moved
    try {
      await moved
    } finally {
      waitingMove = null
    }
  }

  // 1回分を取り消す・やり直す。帳簿を変えたら true。ほかのファイルを確かめるときだけ、待つ
  function applyHistoryEntry(cause: 'undo' | 'redo'): boolean | Promise<boolean> {
    historyFailure.value = null
    const entry = nextHistoryEntry(cause)
    if (entry === null) return false
    const snapshotOf = (change: FileChange): OfficeFile | YearFile => (cause === 'undo' ? change.before : change.after)
    const apply = (): true => {
      if (cause === 'undo') {
        undoStack.value = undoStack.value.slice(0, -1)
        redoStack.value = [...redoStack.value, entry]
      } else {
        redoStack.value = redoStack.value.slice(0, -1)
        undoStack.value = [...undoStack.value, entry]
      }
      for (const change of entry) restore(change.target, snapshotOf(change), cause)
      return true
    }
    const officeChange = entry.find((change) => change.target === 'office')
    const cards = officeChange === undefined ? [] : cardsLostOrSwitched((currentFile('office') as OfficeFile).cards, (snapshotOf(officeChange) as OfficeFile).cards)
    if (cards.length === 0) return apply()
    const opened = openedCount.value
    return listSiblingCardIds().then((usedIds) => {
      // 待つ間に、帳簿か履歴が変わったら、押したときの1回分ではないので、何もしない
      if (openedCount.value !== opened || nextHistoryEntry(cause) !== entry) return false
      const action = cause === 'undo' ? '取り消せません' : 'やり直せません'
      const used = cards.find((card) => usedIds?.has(card.id))
      if (usedIds !== null && used === undefined) return apply()
      historyFailure.value = used === undefined ? unreadableSiblingsMessage(action) : usedCardHistoryMessage(used.name, action)
      return false
    })
  }

  // 既にある伝票、訂正・削除の履歴に残る伝票、取り消しで戻せる写しにある伝票の ID と重ならない、新しい伝票の ID。
  // 履歴は ID で伝票を見分け、同じ ID の伝票には履歴の番号と記帳日を引き継ぐ（core/ledger/history.ts）ので、消した伝票の ID も使わない。
  // 取り消しの写しにある伝票は、どれも一度は開いている帳簿にあったので、usedVoucherIds に入っている。
  function newVoucherId(): string {
    for (;;) {
      const id = createId('voucher', deps.random)
      if (!usedVoucherIds.has(id)) return id
    }
  }

  // 出納帳の行として直せる伝票か。確定済みの年度と、ほかの kind の伝票（振替伝票など）は直さない。
  function findEditableVoucher(current: YearFile, voucherId: string): Voucher | null {
    if (current.status === 'closed') return null
    const found = current.vouchers.find((voucher) => voucher.id === voucherId)
    return found !== undefined && found.kind === 'cashbook' ? found : null
  }

  // 出納帳のタブを足す。既に足してあれば何もしない
  function addCashbookTab(target: CashbookTabTarget): void {
    const isAdded = addedCashbookTabs.value.some((item) => item.accountId === target.accountId && item.subAccountId === target.subAccountId)
    if (isAdded) return
    addedCashbookTabs.value = [...addedCashbookTabs.value, { accountId: target.accountId, subAccountId: target.subAccountId }]
  }

  // 足した出納帳のタブを消す。帳簿のファイルは変えない（使っているタブは、足したタブから外しても出たままになる）
  function removeCashbookTab(target: CashbookTabTarget): void {
    addedCashbookTabs.value = addedCashbookTabs.value.filter((item) => item.accountId !== target.accountId || item.subAccountId !== target.subAccountId)
  }

  // 置き換えたあとの開いている帳簿にある伝票（番号と記帳日が入ったもの）
  function openVoucher(voucherId: string): Voucher {
    const found = (currentFile('year') as YearFile).vouchers.find((voucher) => voucher.id === voucherId)
    if (found === undefined) throw new Error(`伝票 ${voucherId} が開いている帳簿にない`)
    return found
  }

  // 帳簿を変えずに、新しい出納帳行として使えるかを評価する。既存行だけに認める個別按分の例外は使わない。
  function duplicateCashbookRow(voucherId: string, tab: CashbookTab) {
    const current = year.value
    if (current === null || !canEditLedger.value) return null
    const source = current.vouchers.find((voucher) => voucher.id === voucherId)
    if (source === undefined) return null
    const input = cashbookRowInputFromVoucher(source, tab, current)
    if (input === null) return null
    const saveTab = cashbookTabForCopy(source.lines[0], tab)
    return {
      input,
      saveTab,
      isDraft: source.draft,
      state: evaluateCashbookRow(withoutTabCounterpart(saveTab, input), current),
    }
  }

  // 出納帳の行を保存する（行を離れたとき）。そろった行は確定した伝票、そろわない行は入力途中の伝票にする。
  // 伝票番号と記帳日は、ここでは付けない（帳簿に入った時点で replaceFile が付ける）。
  // 返すのは、保存した（中身が同じなら、既にある）伝票。保存しなかったとき（確定済みの年度、直せない伝票、何も入っていない行）は null。
  function saveCashbookRow(request: SaveCashbookRowInput): Voucher | null {
    const current = currentFile('year') as YearFile
    const now = formatDateTime(deps.now())
    // 相手にタブ自身を選んだだけの行は、相手を選んでいない行と同じに扱う
    const ownInput = withoutTabCounterpart(request.tab, request.input)
    if (request.voucherId === null) {
      const state = evaluateCashbookRow(ownInput, current)
      if (current.status === 'closed' || (state.isEmpty && request.hasUnchosenText !== true)) return null
      const voucher = buildCashbookVoucher(current, request.tab, request.input, {
        id: newVoucherId(),
        no: null,
        enteredAt: null,
        createdAt: now,
        updatedAt: now,
      })
      applyChange('year', (file) => ({ ...file, vouchers: [...file.vouchers, voucher] }))
      return openVoucher(voucher.id)
    }

    const existing = findEditableVoucher(current, request.voucherId)
    if (existing === null) return null
    // 元の伝票が個別に按分していた経費は、按分一括に登録してあっても、按分を続ける（order の回答14）
    const kept = keptAllocationOf(current, existing.id)
    const rebuilt = buildCashbookVoucher(
      current,
      request.tab,
      request.input,
      { id: existing.id, no: existing.no, enteredAt: existing.enteredAt, createdAt: existing.createdAt, updatedAt: now },
      kept,
    )
    // 帳簿に入ったことのない行は、全部の欄か、日付のほかの欄を空にしたら残さない（帳簿に入った伝票は、番号と訂正の履歴があるので残す）。
    // もともと日付だけの行は、日付を直しただけなら残す
    const existingInput = cashbookRowInputFromVoucher(existing, request.tab, current)
    const isCleared =
      evaluateCashbookRow(ownInput, current, kept).isEmpty || (hasOnlyCashbookDate(ownInput) && !(existingInput !== null && hasOnlyCashbookDate(existingInput)))
    if (existing.enteredAt === null && isCleared && request.hasUnchosenText !== true) {
      applyChange('year', (file) => ({ ...file, vouchers: file.vouchers.filter((voucher) => voucher.id !== existing.id) }))
      return null
    }
    // 中身が変わっていなければ、保存も履歴もしない
    if (isUnchangedVoucher(rebuilt, existing)) return existing
    applyChange('year', (file) => ({ ...file, vouchers: file.vouchers.map((voucher) => (voucher.id === existing.id ? rebuilt : voucher)) }))
    return openVoucher(existing.id)
  }

  // 出納帳の行（伝票）を削除する。確定済みの年度と、ほかの kind の伝票は削除しない。
  function deleteVoucher(voucherId: string): void {
    const existing = findEditableVoucher(currentFile('year') as YearFile, voucherId)
    if (existing === null) return
    applyChange('year', (file) => ({ ...file, vouchers: file.vouchers.filter((voucher) => voucher.id !== existing.id) }))
  }

  // 振替伝票の画面で直せる伝票。確定済みの年度と、直せない kind の伝票は null。
  function findEditableTransferVoucher(current: YearFile, voucherId: string): EditableTransferVoucher | null {
    const found = current.vouchers.find((voucher) => voucher.id === voucherId)
    return found !== undefined && canEditTransferVoucher(current, found) ? found : null
  }

  // 振替伝票を保存する。そろって貸借が合った伝票は確定した伝票、そうでなければ入力途中の伝票にする。
  // 伝票番号と記帳日は、出納帳の行と同じく replaceFile が付ける。
  // 返すのは、保存した（中身が同じなら、既にある）伝票。保存しなかったとき（確定済みの年度、直せない伝票、何も入っていない新しい伝票）と、空にした伝票を消したときは null。
  function saveTransferVoucher(request: SaveTransferVoucherInput): Voucher | null {
    const current = currentFile('year') as YearFile
    const now = formatDateTime(deps.now())
    if (request.voucherId === null) {
      if (current.status === 'closed' || evaluateTransferVoucher(request.input, current).isEmpty) return null
      const voucher = buildTransferVoucher(current, request.input, {
        id: newVoucherId(),
        no: null,
        enteredAt: null,
        kind: 'transfer',
        origin: null,
        createdAt: now,
        updatedAt: now,
      })
      applyChange('year', (file) => ({ ...file, vouchers: [...file.vouchers, voucher] }))
      return openVoucher(voucher.id)
    }

    const existing = findEditableTransferVoucher(current, request.voucherId)
    if (existing === null) return null
    const rebuilt = buildTransferVoucher(current, request.input, { ...existing, updatedAt: now })
    // 帳簿に入ったことのない伝票は、全部の欄か、日付のほかの欄を空にしたら残さない（出納帳の行と同じ決まり。帳簿に入った伝票は、番号と訂正の履歴があるので残す）。
    // もともと日付だけの伝票は、日付を直しただけなら残す
    const isDateBlank = request.input.isClosing || request.input.dateInput.trim() === ''
    const isCleared = hasOnlyTransferDate(request.input) && (isDateBlank || !hasOnlyTransferDate(transferInputFromVoucher(existing)))
    if (existing.enteredAt === null && isCleared && request.hasUnchosenText !== true) {
      applyChange('year', (file) => ({ ...file, vouchers: file.vouchers.filter((voucher) => voucher.id !== existing.id) }))
      return null
    }
    // 中身が変わっていなければ、保存も履歴もしない
    if (isUnchangedVoucher(rebuilt, existing)) return existing
    applyChange('year', (file) => ({ ...file, vouchers: file.vouchers.map((voucher) => (voucher.id === existing.id ? rebuilt : voucher)) }))
    return openVoucher(existing.id)
  }

  // 振替伝票の画面で直せる伝票を削除する。確定済みの年度と、直せない kind の伝票は削除しない。
  function deleteTransferVoucher(voucherId: string): void {
    const existing = findEditableTransferVoucher(currentFile('year') as YearFile, voucherId)
    if (existing === null) return
    applyChange('year', (file) => ({ ...file, vouchers: file.vouchers.filter((voucher) => voucher.id !== existing.id) }))
  }

  // 伝票を複製した、まだ保存していない入力を返す（帳簿は変えない。saveTransferVoucher に新しい伝票として渡すと、振替伝票になる）。
  // 確定済みの年度と、振替伝票の画面に出さない伝票は null。
  function duplicateTransferVoucher(voucherId: string): TransferVoucherInput | null {
    const current = currentFile('year') as YearFile
    if (current.status === 'closed') return null
    const found = current.vouchers.find((voucher) => voucher.id === voucherId)
    return found !== undefined && isTransferScreenVoucher(found) ? transferInputFromVoucher(found) : null
  }

  function isYearClosed(): boolean {
    return (currentFile('year') as YearFile).status === 'closed'
  }

  // 今あるブックマークの ID と重ならない、新しい ID。
  function newBookmarkId(current: OfficeFile): string {
    for (;;) {
      const id = createId('bookmark', deps.random)
      if (!current.bookmarks.some((bookmark) => bookmark.id === id)) return id
    }
  }

  // 今ある摘要の ID と重ならない、新しい ID。
  function newDescriptionId(current: OfficeFile): string {
    for (;;) {
      const id = createId('description', deps.random)
      if (!current.descriptions.some((description) => description.id === id)) return id
    }
  }

  // 摘要を足す・変える・消す（保存形式.md 3.2、要件定義.md 5.8）。摘要の変更は、すべてこの関数を通す。
  // 決まりは core の editDescriptions が調べ、断られたら帳簿を変えずに理由を返す。変えるのは office.json の descriptions だけで、伝票と訂正・削除の履歴は変えない。
  function changeDescriptions(operation: DescriptionOperation): ChangeDescriptionsResult {
    if (isYearClosed()) return { ok: false, reason: 'closedYear' }
    const current = currentFile('office') as OfficeFile
    const result = editDescriptions(current.descriptions, operation, { newId: () => newDescriptionId(current) })
    if (!result.ok) return result
    // 今の値と同じ値への変更では、帳簿を置き換えない。取り消しに、空の1回分を積まない
    if (result.descriptions !== current.descriptions) applyChange('office', (file) => ({ ...file, descriptions: [...result.descriptions] }))
    return { ok: true }
  }

  // 振替伝票の入力を、ブックマークの最後に足す。判定は変更と同じ（core の findBookmarkProblem）。断ったときは帳簿を変えずに理由を返す。
  function addBookmark(request: { name: string; input: TransferVoucherInput }): AddBookmarkResult {
    if (isYearClosed()) return { ok: false, reason: 'closedYear' }
    const current = currentFile('office') as OfficeFile
    const result = buildBookmarkContent(current, request.name, request.input)
    if (!result.ok) return result
    const problem = findBookmarkProblem(current, request.input)
    if (problem !== null) return { ok: false, reason: problem.reason }
    const id = newBookmarkId(current)
    applyChange('office', (file) => ({ ...file, bookmarks: [...file.bookmarks, { id, ...result.content }] }))
    return { ok: true, id }
  }

  // 事務手続の書類を保存する（保存形式.md 3.6）。断ったときは帳簿を変えずに理由を返す。
  function saveProcedure(request: SaveProcedureInput): SaveProcedureResult {
    if (isYearClosed()) return { ok: false, reason: 'closedYear' }
    const current = currentFile('office') as OfficeFile
    if (!canSaveProcedure(current.procedures, request.procedure, request.mode)) return { ok: false, reason: 'unchanged' }
    applyChange('office', (file) => ({ ...file, procedures: applyProcedureChange(file.procedures, request.procedure, request.mode) }))
    return { ok: true }
  }

  // ブックマークから、まだ保存していない新しい伝票の入力を作る（帳簿は変えない）。無いブックマークは null。
  function createTransferInputFromBookmark(request: { bookmarkId: string; isClosing: boolean }): TransferVoucherInput | null {
    const bookmark = (currentFile('office') as OfficeFile).bookmarks.find((item) => item.id === request.bookmarkId)
    return bookmark === undefined ? null : transferInputFromBookmark(currentFile('year') as YearFile, bookmark, request.isClosing)
  }

  // ブックマークの名前と行を、振替伝票の入力の形で受け取って置き換える。ID と一覧の位置は変えない。年度のファイルは変えない。
  // 判定は追加と同じ（core の findBookmarkProblem）。断ったときは帳簿を変えずに理由を返す。
  // 中身が今と同じなら、帳簿を変えずに ok を返す（帳簿にある記号の摘要は変えず、中身を変えるときに断る）。
  function updateBookmark(request: { bookmarkId: string; name: string; input: TransferVoucherInput }): UpdateBookmarkResult {
    if (isYearClosed()) return { ok: false, reason: 'closedYear' }
    const current = currentFile('office') as OfficeFile
    const existing = current.bookmarks.find((bookmark) => bookmark.id === request.bookmarkId)
    if (existing === undefined) return { ok: false, reason: 'notFound' }
    const result = buildBookmarkContent(current, request.name, request.input)
    if (!result.ok) return result
    if (isSameBookmarkContent(result.content, existing)) return { ok: true }
    const problem = findBookmarkProblem(current, request.input)
    if (problem !== null) return { ok: false, reason: problem.reason }
    applyChange('office', (file) => ({
      ...file,
      bookmarks: file.bookmarks.map((bookmark) => (bookmark.id === existing.id ? { id: existing.id, ...result.content } : bookmark)),
    }))
    return { ok: true }
  }

  // ブックマークを、一覧の行と行の間の位置（gapIndex。0がいちばん上）へ動かす。動かしたら真。
  // 確定済みの年度と、並びが変わらないとき（今と同じ位置、無いブックマーク、範囲の外）は、帳簿を変えず、取り消しにも積まない。
  function moveBookmark(request: { bookmarkId: string; gapIndex: number }): boolean {
    if (isYearClosed()) return false
    const { bookmarks } = currentFile('office') as OfficeFile
    const moved = moveBookmarkInList(bookmarks, request.bookmarkId, request.gapIndex)
    if (moved === bookmarks) return false
    applyChange('office', (file) => ({ ...file, bookmarks: moved }))
    return true
  }

  // ブックマークを削除する。確定済みの年度では削除しない。
  function deleteBookmark(bookmarkId: string): void {
    const { bookmarks } = currentFile('office') as OfficeFile
    if (isYearClosed() || !bookmarks.some((bookmark) => bookmark.id === bookmarkId)) return
    applyChange('office', (file) => ({ ...file, bookmarks: file.bookmarks.filter((bookmark) => bookmark.id !== bookmarkId) }))
  }

  function currentFiles(): LedgerFiles {
    return { office: currentFile('office') as OfficeFile, year: currentFile('year') as YearFile }
  }

  // 取り消し・やり直しの記録を空にする。確定・解除と、開始残高を前の年に合わせる操作は取り消せない
  // （前の時点の写しに戻すと、確定の状態や、前の年に合わせた開始残高が戻ってしまうため）
  function clearUndoHistory(): void {
    undoStack.value = []
    redoStack.value = []
    historyFailure.value = null
    lastImport.value = null
  }

  // 2つのファイルのうち、開いている値と違う方を置き換える。年度のファイルを先に置き換える（理由は changeAccounts と同じ）
  function replaceFiles(files: { office: OfficeFile; year: PendingYearFile }, cause: HistoryCause): void {
    if (files.year !== currentFile('year')) replaceFile('year', files.year, cause, 'voucher')
    if (files.office !== currentFile('office')) replaceFile('office', files.office, cause, 'voucher')
  }

  // 帳簿のファイル（fileName）の、いまディスクにある内容を、バックアップに書く（保存形式.md 6章）。書いたら真、中身が同じものが既にあって書かなかったら偽を返す。
  // 読めない・書けないときは、その理由を返す
  async function backUpDiskFile(yearFolder: string, fileName: string, mark: BackupMark): Promise<{ ok: true; isWritten: boolean } | { ok: false; message: string }> {
    try {
      const result = await backups.backUpDisk(yearFolder, fileName, mark)
      if (result.type === 'unreadable') return { ok: false, message: result.issues.map((issue) => `${issue.path}: ${issue.message}`).join('\n') }
      return { ok: true, isWritten: result.type === 'written' }
    } catch (error) {
      console.error('バックアップを書けない', error)
      const [relative, cause] = error instanceof BackupWriteError ? [error.path, error.cause] : [fileName, error]
      const path = displayPath(yearFolder, relative)
      return { ok: false, message: `${describeSaveFailure(cause, path)} 場所: ${path}` }
    }
  }

  // 帳簿のファイルの、いまディスクにある内容を、節目のバックアップ（消さない）に書く（保存形式.md 6章）。
  // 書けなかったら、その理由を返す（そのときは、帳簿のファイルを変えない）。
  async function writeMilestoneBackup(yearFolder: string, fileName: string, reason: BackupReason): Promise<string | null> {
    const result = await backUpDiskFile(yearFolder, fileName, { kind: 'auto', reason, keep: true })
    return result.ok ? null : result.message
  }

  // 年度の確定と、確定の解除（要件定義.md 6章）。change は、開いている年度から、置き換える内容を作る（確定できないときは null）。
  // 画面の入力を確定して保存を終え、変える前の年度のファイルをバックアップに書き終えてから、年度のファイルを変える。
  // バックアップを書いている間に帳簿が変わったときは、変わった内容でやり直す（バックアップを、変える直前の内容にするため）。
  async function changeYearStatus(reason: 'close' | 'reopen', change: (current: YearFile) => YearStatusChange): Promise<YearStatusChangeResult> {
    const yearFolder = folder.value
    const opened = openedCount.value
    if (yearFolder === null) throw new Error('帳簿を開いていない')
    if (isReadOnly.value) return { ok: false, reason: 'failed', message: READ_ONLY_MESSAGE }
    for (;;) {
      const pending = await saveOpenLedgerCompletely()
      if (pending !== null) return { ok: false, reason: 'failed', message: pending.message }
      if (openedCount.value !== opened) return { ok: false, reason: 'cancelled' }
      const queued = saveQueue
      const checked = change(currentFile('year') as YearFile)
      if (!checked.ok) return checked
      const backupError = await writeMilestoneBackup(yearFolder, requireOpenedYearFile(), reason)
      if (backupError !== null) return { ok: false, reason: 'failed', message: backupError }
      if (openedCount.value !== opened) return { ok: false, reason: 'cancelled' }
      if (saveQueue !== queued) continue
      const next = change(currentFile('year') as YearFile)
      if (!next.ok) return next
      replaceFile('year', next.year, 'input', 'voucher')
      clearUndoHistory()
      return { ok: true }
    }
  }

  // 開いている年度を確定する。入力途中の行が残っている年は確定しない。
  // 按分一括の仕訳は、ここで帳簿に入る（要件定義.md 5.5）。年度の確定と同じ1回の置き換えで入れる（履歴を、同じ操作としてまとめるため）。
  async function closeYear(): Promise<YearStatusChangeResult> {
    if (isYearClosed()) throw new Error('確定済みの年度は、確定できません')
    const result = await changeYearStatus('close', (current) => {
      const closing = closeOpenYear(current, { closedAt: formatDateTime(deps.now()), newVoucherId })
      return closing.ok
        ? { ok: true, year: { ...closing.year, officeName: officeDisplayName.value } }
        : { ok: false, reason: closing.reason }
    })
    if (result.ok) {
      previousLink.value = { type: 'none' }
      previousAssets.value = null
      openingRebuildQuestion.value = null
    }
    return result
  }

  // 開いている年度の勘定科目と按分の割合を、office.json に合わせる（保存形式.md 4.2・4.5）。確定済みの間は合わせていないので、確定を解除したときに呼ぶ。
  // 合わせないと、確定している間に修正版で変えた割合を、前に確定したときの割合で上書きする。利用者の操作のあとなので、合わせた内容はすぐに保存する
  function followOfficeSettings(): void {
    const files = currentFiles()
    const withAccounts = reconcileAccounts(files.office, files.year) ?? files
    const matched = { office: withAccounts.office, year: reconcileAllocations(withAccounts.office, withAccounts.year) ?? withAccounts.year }
    if (matched.office !== files.office || matched.year !== files.year) replaceFiles(matched, 'auto')
  }

  // 開いている年度の確定を解除する。解除したら、office.json と前の年に合わせ直す（確定済みの間は、合わせていないため）。
  async function reopenYear(): Promise<YearStatusChangeResult> {
    if (!isYearClosed()) throw new Error('未確定の年度は、確定を解除できません')
    const result = await changeYearStatus('reopen', (current) => ({ ok: true, year: reopenClosedYear(current) }))
    if (result.ok) {
      followOfficeSettings()
      await followPreviousYear()
    }
    return result
  }

  // 前の年のファイルを読んだ結果に合わせて、開いている年度の開始残高を前の年に合わせる。
  // 利用者の操作（確定の解除・前の年の選び直し）のあとに呼ぶので、合わせた内容は、すぐに保存する。
  function applyPreviousYear(yearFolder: string, read: PreviousYearRead): void {
    if (read.type === 'found') {
      const current = currentFile('year') as YearFile
      const located = withPreviousLocation(current, yearFolder, read)
      if (located !== current) replaceFile('year', located, 'auto', 'voucher')
    }
    const follow: OpeningFollow = read.type === 'found' ? decideOpeningFollow(currentFiles(), read.year, cardCarry(read.office.cards)) : { type: 'none' }
    previousLink.value = linkOf(read, follow)
    previousAssets.value = assetsOf(read)
    openingRebuildQuestion.value = read.type === 'found' && follow.type === 'ask' ? { previous: read.year, cards: read.office.cards } : null
    if (follow.type === 'apply') replaceFiles(follow, 'auto')
    clearUndoHistory()
  }

  // 開いている年度の opening.from が指す前の年を読み直して、開始残高を合わせる。読んでいる間に別の帳簿を開いたときは、何もしない
  async function followPreviousYear(): Promise<void> {
    const yearFolder = folder.value
    const opened = openedCount.value
    if (yearFolder === null) throw new Error('帳簿を開いていない')
    const read = await readPreviousYear(storage, yearFolder, currentFile('year') as YearFile, currentFiles().office.years)
    if (openedCount.value === opened) applyPreviousYear(yearFolder, read)
  }

  // 「開始残高を作り直しますか？」の答え。rebuild は開始残高を前の年に合わせ、keep は変えない。どちらも、次からは聞かない（元にした revision を今の版にして保存する）。
  function answerOpeningQuestion(answer: 'rebuild' | 'keep'): void {
    const question = openingRebuildQuestion.value
    if (question === null) return
    openingRebuildQuestion.value = null
    const result = answerOpeningRebuild(currentFiles(), question.previous, answer, cardCarry(question.cards))
    if (result.type === 'conflict') previousLink.value = result
    // 「作り直す」で変わった開始残高は、前の年に合わせたものなので、履歴の方法は「自動」にする（保存形式.md 4.7）
    if (result.type === 'apply') replaceFiles(result, answer === 'rebuild' ? 'auto' : 'input')
    clearUndoHistory()
  }

  // 窓を、答えずに閉じる。何も変えないので、次に開いたときにまた聞く
  function dismissOpeningQuestion(): void {
    openingRebuildQuestion.value = null
  }

  // 確定済みの年度や、開いたときに合わせた未保存の設定があっても、ディスク上の内容に一覧だけを反映する。
  // ほかの端末が先に office.json を保存していれば、上書きしない（保存形式.md 7章）。
  // 結果:
  //   saved: 書いた・書くものが無かった・途中で別の帳簿を開いた（呼ぶ側が openedCount を確かめる）
  //   kept: 食い違ったので、一覧の変更を開いている帳簿に入れて保存していない変更にし、食い違いの窓を出した（isKeptOnConflict が真のときだけ）。
  //     呼ぶ側は、一覧の変更に続く変更も同じように入れる（読み直すか上書きするかで、一緒に写しかファイルに残る）
  //   failed: 書かず、何も変えなかった（閲覧のみ・前から食い違っている・前からの保存の失敗・ファイルを読めない・書けない。
  //     isKeptOnConflict が偽で食い違ったときも。翌年を作るときで、一覧は、次に開いたときに履歴から補える）
  function saveYearList(opened: number, years: OfficeYear[], isKeptOnConflict: boolean): Promise<YearListSave> {
    const saving = saveQueue.then(async (): Promise<YearListSave> => {
      const base = folder.value
      if (base === null || openedCount.value !== opened) return SAVED
      if (isReadOnly.value) return { type: 'failed', message: READ_ONLY_MESSAGE }
      // 食い違ったまま（読み直すか上書きするまで）は書かない。窓をまた出す（saveTarget と同じ）
      if (hasSaveConflict.value) {
        isConflictNoticeShown.value = true
        return { type: 'failed', message: SAVE_CONFLICT_MESSAGE }
      }
      if (saveError.value !== null) return { type: 'failed', message: saveError.value.message }
      const original = fileToSave('office') as OfficeFile
      if (savedFiles !== null && sameYears(savedFiles.office.years, years) && sameYears(currentFiles().office.years, years)) return SAVED
      const { deviceId } = requireSettings()
      const next = stamp({ ...original, years }, deviceId)
      const checked = await checkDiskFile(base, OFFICE_FILE_NAME, original)
      if (checked !== null) {
        if (checked.isConflict && isKeptOnConflict) {
          office.value = { ...currentFiles().office, years }
          unsavedTargets.add('office')
          startSaveConflict(displayPath(base, OFFICE_FILE_NAME))
          return { type: 'kept', message: checked.message }
        }
        return { type: 'failed', message: checked.message }
      }
      try {
        await storage.saveText(base, OFFICE_FILE_NAME, serializeOfficeFile(next), deviceId)
      } catch (error) {
        console.error('年度の一覧を保存できない', error)
        return { type: 'failed', message: describeSaveFailure(error) }
      }
      savedCount += 1
      if (openedCount.value !== opened) return SAVED
      const { revision, savedAt, savedBy } = next
      office.value = { ...currentFiles().office, years, revision, savedAt, savedBy }
      // 補ったのが一覧だけなら、書いた時点で、開いている値とディスクの内容が同じになる
      if (filesBeforeReconcile !== null) filesBeforeReconcile = filesBeforeReconcile.isReconciled ? { ...filesBeforeReconcile, office: next } : null
      if (savedFiles !== null) savedFiles = { ...savedFiles, office: { ...savedFiles.office, years } }
      lastSavedAt.value = savedAt
      return SAVED
    })
    saveQueue = saving.then(() => undefined)
    return saving
  }

  async function chooseYearFolder(expectedYear: number): Promise<ChooseYearResult> {
    const yearFolder = folder.value
    const opened = openedCount.value
    if (yearFolder === null) throw new Error('帳簿を開いていない')
    const pending = await saveOpenLedgerCompletely()
    if (pending !== null) return { ok: false, reason: 'failed', message: pending.message }
    if (openedCount.value !== opened) return { ok: false, reason: 'cancelled' }
    const picked = await storage.pickYearFolder()
    if (picked === null) return { ok: false, reason: 'cancelled' }
    const candidate = await readOriginalYear(storage, picked)
    if (openedCount.value !== opened) return { ok: false, reason: 'cancelled' }
    if (candidate.type !== 'found') return { ok: false, reason: 'missing' }
    const current = currentFiles()
    if (candidate.office.id !== current.office.id) return { ok: false, reason: 'otherOffice' }
    if (candidate.year.year !== expectedYear) return { ok: false, reason: 'otherYear', expectedYear }
    const years = withYear(current.office.years, expectedYear, relativeFolderFrom(yearFolder, picked))
    const saved = await saveYearList(opened, years, true)
    if (saved.type === 'failed') return { ok: false, reason: 'failed', message: saved.message }
    if (openedCount.value !== opened) return { ok: false, reason: 'cancelled' }
    const latest = currentFiles().year
    if (latest.status === 'open' && expectedYear === latest.year - 1) {
      const from = relativePathFrom(yearFolder, picked, candidate.fileName)
      // 固めた開始残高（fixed）は、元にした revision ごと残す。変えるかは、開いたときと同じ決まりで決める（保存形式.md 4.1）
      const mode = latest.opening.mode === 'fixed' ? 'fixed' : 'followPrevious'
      replaceFile('year', { ...latest, opening: { ...latest.opening, mode, from } }, 'input', 'voucher')
      applyPreviousYear(yearFolder, candidate)
    }
    return saved.type === 'kept' ? { ok: false, reason: 'failed', message: saved.message } : { ok: true }
  }

  async function removeYearFromList(removed: number): Promise<string | null> {
    const opened = openedCount.value
    const pending = await saveOpenLedgerCompletely()
    if (pending !== null) return pending.message
    if (openedCount.value !== opened) return null
    const yearFolder = folder.value
    if (yearFolder === null) throw new Error('帳簿を開いていない')
    const current = currentFiles()
    if (removed === current.year.year) return null
    const saved = await saveYearList(opened, withoutYear(current.office.years, removed), true)
    if (saved.type === 'failed') return saved.message
    if (openedCount.value !== opened) return null
    const latest = currentFiles().year
    if (latest.status === 'open' && removed === latest.year - 1 && latest.opening.from !== null) {
      // opening のほかのキー（アプリが知らないものを含む）は残す（保存形式.md 2章）
      replaceFile('year', { ...latest, opening: { ...latest.opening, mode: 'manual', from: null, fromRevision: null } }, 'input', 'voucher')
      applyPreviousYear(yearFolder, { type: 'none' })
    }
    return saved.type === 'kept' ? saved.message : null
  }

  function listOtherYearRows(): Promise<OtherYearRow[]> {
    const yearFolder = folder.value
    if (yearFolder === null) throw new Error('帳簿を開いていない')
    const current = currentFiles()
    return listYearRows(storage, { folder: yearFolder, fileName: requireOpenedYearFile() }, current.office, current.year)
  }

  // 同じ年度のほかのファイル（元の年度・修正版）で使っているカードの ID。確かめられないときは null。
  // 読んだ結果は siblingCardIds にも入れる（上書きなど、画面の外で読んだときも、開いている設定の画面を新しい結果に合わせるため）
  async function listSiblingCardIds(): Promise<Set<string> | null> {
    const yearFolder = folder.value
    if (yearFolder === null) throw new Error('帳簿を開いていない')
    siblingReadCount += 1
    const read = siblingReadCount
    siblingCardIds.value = 'loading'
    const ids = await listCardIdsUsedInSiblings(storage, { folder: yearFolder, fileName: requireOpenedYearFile() })
    // 重ねて読んだときは、あとから始めた方の結果だけを残す
    if (siblingReadCount === read) siblingCardIds.value = ids ?? 'unreadable'
    return ids
  }

  // 開いている年度の翌年の帳簿を作る（要件定義.md 6章）。保存の窓で置く場所と名前（初めの値は `<翌年>_<事業所の名前>`）を選ばせる。
  // 作り終えたら、開いている年度の一覧だけを更新する。開始残高は、開いている年度の今の終了残高から core の carryOverYear が作る。
  // 修正版からは作らない（翌年の開始残高は、元の年度の帳簿に合わせるため。保存形式.md 4.1）。
  // 途中で別の帳簿を開いたときは、書かずにやめる（作った年度のフォルダは片づける）。翌年が4桁の年でないとき・翌年に落ちるカードの引き落としの合計が上限を超えるときは、何も作らずに断る。
  async function createNextYear(): Promise<CreateLedgerResult> {
    const yearFolder = folder.value
    const opened = openedCount.value
    if (yearFolder === null) throw new Error('帳簿を開いていない')
    const pending = await saveOpenLedgerCompletely()
    if (pending !== null) return { ok: false, cancelled: false, message: pending.message }
    if (openedCount.value !== opened) return { ok: false, cancelled: true }
    // 場所（yearFolder）・ファイルの名前・中身は、同じ帳簿のもの（帳簿を開き直すと openedCount が変わるので、上で確かめてある）
    const { deviceId } = requireSettings()
    const previous = currentFiles()
    const previousFileName = requireOpenedYearFile()
    const nextYear = previous.year.year + 1
    if (!canCreateNextYear.value) return { ok: false, cancelled: true }
    if (!isLedgerYear(nextYear)) return { ok: false, cancelled: false, message: notLedgerYearMessage(nextYear) }
    if (hasNextYearPaymentOverLimit(previous.year)) return { ok: false, cancelled: false, message: NEXT_YEAR_PAYMENT_OVER_LIMIT_MESSAGE }
    const now = formatDateTime(deps.now())
    isNextYearCreationCancelled = false
    try {
      const result = await writeNewBook(
        `${nextYear}_${previous.office.name}`,
        (createdFolder) => {
          creatingNextYear.value = nextYear
          const from = relativePathFrom(createdFolder, yearFolder, previousFileName)
          // 新しい帳簿なので、年をまたぐ引き落としの伝票の ID は、この中で重ならなければよい
          const newIds = new Set<string>()
          const newVoucherIdForNextYear = (): string => {
            for (;;) {
              const id = createId('voucher', deps.random)
              if (newIds.has(id)) continue
              newIds.add(id)
              return id
            }
          }
          const carried = carryOverYear({ previous: previous.year, cards: previous.office.cards, newVoucherId: newVoucherIdForNextYear, from, deviceId, now })
          const nextYearFile = { ...carried.year, officeName: previous.office.name }
          const yearText = serializeYearFile(nextYearFile)
          if (!yearText.ok) return yearText
          const years = withYear(rebaseYears(previous.office.years, yearFolder, createdFolder), nextYear, '.')
          const officeText = serializeOfficeFile(carryOverOffice({ office: previous.office, years, year: nextYearFile, deviceId, now }))
          return { ok: true, value: { office: officeText, yearFileName: yearFileName(nextYear), year: yearText.value } }
        },
        () => isNextYearCreationCancelled || openedCount.value !== opened,
      )
      if (!result.ok || openedCount.value !== opened) return result
      // 元の一覧だけを書けなかったときも、完成した帳簿は残して開く。次に開いたときに履歴から補える。
      creatingNextYear.value = null
      await saveYearList(opened, withYear(previous.office.years, nextYear, relativeFolderFrom(yearFolder, result.folder)), false)
      return result
    } finally {
      creatingNextYear.value = null
    }
  }

  // 翌年の帳簿の作成をやめる。書き込みは途中で止められないので、いまの書き込みが終わったところでやめて、作りかけを片づける
  function cancelNextYearCreation(): void {
    isNextYearCreationCancelled = true
  }

  // 開いている確定済みの年度を複製して、同じ年度のフォルダに修正版（<年>-r<N>.json）を未確定で作る（保存形式.md 1章・4.1）。
  // 訂正・削除の履歴と伝票番号は写す（4.7）。元の年度のファイルには書かない。作った修正版は、呼び出し元が開く。
  // 途中で別の帳簿を開いたときは、書かずにやめる。
  async function createRevision(): Promise<CreateRevisionResult> {
    const yearFolder = folder.value
    const opened = openedCount.value
    if (yearFolder === null) throw new Error('帳簿を開いていない')
    if (!isYearClosed()) throw new Error('未確定の年度は、複製して修正版を作れません')
    if (isReadOnly.value) return { ok: false, cancelled: false, message: READ_ONLY_MESSAGE }
    const pending = await saveOpenLedgerCompletely()
    if (pending !== null) return { ok: false, cancelled: false, message: pending.message }
    if (openedCount.value !== opened) return { ok: false, cancelled: true }
    // 場所（yearFolder）・ファイルの名前・中身は、同じ帳簿のもの（帳簿を開き直すと openedCount が変わるので、上で確かめてある）
    const sourceFileName = requireOpenedYearFile()
    const { deviceId } = requireSettings()
    const source = currentFile('year') as YearFile
    // ほかのパソコンで先に保存されていたら、その内容が抜けた修正版になるので、作らない
    const checked = await checkDiskFile(yearFolder, sourceFileName, source)
    if (openedCount.value !== opened) return { ok: false, cancelled: true }
    if (checked !== null) return { ok: false, cancelled: false, message: checked.isConflict ? REVISION_CONFLICT_MESSAGE : checked.message }
    let fileName: string
    try {
      const fileNames = (await storage.listDir(yearFolder)).filter((entry) => !entry.isDirectory).map((entry) => entry.name)
      const backupFolderNames = (await storage.listDir(yearFolder, BACKUP_DIR)).filter((entry) => entry.isDirectory).map((entry) => entry.name)
      fileName = nextRevisionFileName(source.year, fileNames, backupFolderNames)
    } catch (error) {
      return { ok: false, cancelled: false, message: `帳簿を読めません: ${describeReadFailure(error)}` }
    }
    if (openedCount.value !== opened) return { ok: false, cancelled: true }
    const revision: YearFile = {
      ...source,
      officeName: (currentFile('office') as OfficeFile).name,
      // 新しいファイルなので、revision は初めの値にする
      revision: FIRST_REVISION,
      savedAt: formatDateTime(deps.now()),
      savedBy: deviceId,
      status: 'open',
      closedAt: null,
      // 修正版からさらに作るときも、元の年度のファイルを指す
      revisionOf: source.revisionOf ?? sourceFileName,
    }
    const text = serializeYearFile(revision)
    if (!text.ok) return { ok: false, cancelled: false, message: text.issues.map((issue) => `${issue.path}: ${issue.message}`).join('\n') }
    try {
      await storage.saveText(yearFolder, fileName, text.value, deviceId)
    } catch (error) {
      console.error('修正版を作れない', error)
      return { ok: false, cancelled: false, message: describeSaveFailure(error) }
    }
    return { ok: true, fileName }
  }

  // 「現在の時点を保存」（要件定義.md 6章）。画面の入力を確定して保存を終えてから、年度のファイルと office.json の、いまディスクにある内容を「自分で保存」のバックアップに書く。
  // 前に自分で保存した内容と同じファイルは書かない。帳簿に保存できていない変更があるときは、写さない
  async function saveCurrentPoint(): Promise<SaveCurrentPointResult | null> {
    if (link.save) return link.save()
    // 待っている間に別の帳簿を開いたときは、その帳簿ではなく、頼まれたときの帳簿を写す。写すファイルは、待つ前に決めておく
    const yearFolder = requireFolder()
    const fileNames = [requireOpenedYearFile(), OFFICE_FILE_NAME]
    const opened = openedCount.value
    if (isReadOnly.value) return { type: 'failed', message: READ_ONLY_MESSAGE }
    const pending = await saveOpenLedgerCompletely()
    // 切り替わったあとの失敗は、切り替えた先の帳簿のもの。切り替えは、頼まれたときの帳簿を保存し切ってから起きる（openLedger）
    if (pending !== null && openedCount.value === opened) return { type: 'failed', message: pending.message }
    const results = []
    for (const fileName of fileNames) results.push(await backUpDiskFile(yearFolder, fileName, { kind: 'manual', reason: null, keep: true }))
    const failure = results.find((result) => !result.ok)
    if (failure !== undefined && !failure.ok) return { type: 'failed', message: failure.message }
    return { type: results.some((result) => result.ok && result.isWritten) ? 'saved' : 'unchanged' }
  }

  // 開いている帳簿の、その日の自動のバックアップを取る（最初の画面に戻るとき）。画面の入力を確定して保存を終えてから写す。
  // 写したあと、開いている間の印を消す（帳簿を閉じたことにする。保存形式.md 7章）。閲覧のみで開いた帳簿は、写さない。
  // 帳簿を開いていなければ何もしない。失敗しても投げない（理由は記録に残す）
  async function backUpOpenLedger(): Promise<void> {
    const yearFolder = folder.value
    const yearFile = openedYearFile.value
    if (yearFolder === null || yearFile === null) return
    // 待つ間に別の帳簿を開くことがあるので、開き方と、開いた回数は先に読む
    const wasReadOnly = isReadOnly.value
    const opened = openedCount.value
    try {
      await saveOpenLedgerCompletely()
    } catch (error) {
      console.error('自動のバックアップの前に、帳簿を保存できない', error)
    }
    if (!wasReadOnly) await takeDailyBackups(yearFolder, yearFile)
    // 待つ間に帳簿を開いていたら、いまの印はその帳簿のものなので消さない（前の帳簿の印は、開いたときに消してある）
    if (openedCount.value === opened) await bookLock.release()
  }

  // バックアップの一覧に出す、開いている帳簿のファイル（target）の名前と、どの帳簿のファイルか
  function backupTargetOf(target: LedgerTarget): { fileName: string; identity: BackupIdentity } {
    if (target === 'office') return { fileName: OFFICE_FILE_NAME, identity: { target, officeId: (currentFile('office') as OfficeFile).id } }
    const current = currentFile('year') as YearFile
    return { fileName: requireOpenedYearFile(), identity: { target, officeId: current.officeId, year: current.year } }
  }

  function requireFolder(): string {
    if (folder.value === null) throw new Error('帳簿を開いていない')
    return folder.value
  }

  // 開いている帳簿のファイル（target）のバックアップの一覧（新しい順）。読むだけで、書かない
  function listBackups(target: LedgerTarget): Promise<ListedBackup[]> {
    const { fileName, identity } = backupTargetOf(target)
    return backups.list(requireFolder(), fileName, identity)
  }

  // バックアップを1つ消す。消せなかったら、その理由を返す。帳簿のファイルは変えない
  async function deleteBackup(target: LedgerTarget, name: string): Promise<string | null> {
    if (isReadOnly.value) return READ_ONLY_MESSAGE
    try {
      await backups.remove(requireFolder(), backupTargetOf(target).fileName, name)
    } catch (error) {
      console.error('バックアップを消せない', error)
      return describeSaveFailure(error)
    }
    return null
  }

  // メモは帳簿の saveQueue とは別に書くため、閉じる・終了のときに待つ分を持つ
  const pendingMemoWrites = new Set<Promise<BackupMemoResult>>()
  // 閉じる・終了の要求で、画面の入力を最後に確定してから、答えを返すまでの間か。この間に打った分は、もう確定を呼ばないので、画面が打つたびに書く
  const isAwaitingMemoWrites = shallowRef(false)

  // バックアップのメモを変える。変えられなかったら、その理由を返す。メモが今と同じなら、何も書かない
  async function setBackupMemo(target: LedgerTarget, name: string, memo: string): Promise<string | null> {
    if (isReadOnly.value) return READ_ONLY_MESSAGE
    let result
    try {
      const writing = backups.setMemo(requireFolder(), backupTargetOf(target).fileName, name, memo)
      pendingMemoWrites.add(writing)
      result = await writing.finally(() => pendingMemoWrites.delete(writing))
    } catch (error) {
      console.error('バックアップのメモを書けない', error)
      return describeSaveFailure(error)
    }
    return result === 'unreadable' ? UNREADABLE_FILE_MESSAGE : null
  }

  // 開いている帳簿のファイル（target）を、バックアップ（name）の内容に戻す（保存形式.md 6章「この時点に戻す」）。確定済みの年度は戻さない。
  // 選んだバックアップを読んで検査し、画面の入力を確定して保存を終え、いまディスクにある内容を節目のバックアップに書き終えてから、差し替える。
  // バックアップを書いている間に帳簿が変わったときは、変わった内容でやり直す（節目のバックアップを、戻す直前の内容にするため）。
  // 差し替えるのは選んだファイルだけ。訂正・削除の履歴と伝票番号は巻き戻さず、変わった分を履歴に足す（replaceFile）。
  // 戻したあとは、帳簿を開いたときと同じく、勘定科目と開始残高を合わせる（4.1・4.2）。取り消し・やり直しの記録は空にする。
  // 始めてから終わるまで（失敗・例外のときも含む）を、戻している間とする
  async function restoreBackup(target: LedgerTarget, name: string): Promise<RestoreBackupResult> {
    while (restoring.value !== null) await restoring.value
    let finish = (): void => {}
    restoring.value = new Promise<void>((resolve) => {
      finish = resolve
    })
    try {
      return await restoreOpenFile(target, name)
    } finally {
      restoring.value = null
      finish()
    }
  }

  async function restoreOpenFile(target: LedgerTarget, name: string): Promise<RestoreBackupResult> {
    const yearFolder = requireFolder()
    const opened = openedCount.value
    if (isReadOnly.value) return { ok: false, reason: 'failed', message: READ_ONLY_MESSAGE, isWriteFailure: false }
    if (isYearClosed()) return { ok: false, reason: 'failed', message: CLOSED_YEAR_MESSAGE, isWriteFailure: false }
    const { fileName, identity } = backupTargetOf(target)
    let backup
    try {
      backup = await backups.read(yearFolder, fileName, name, identity)
    } catch (error) {
      return { ok: false, reason: 'failed', message: `ファイルを読めません: ${describeReadFailure(error)}`, isWriteFailure: false }
    }
    if (backup.type !== 'usable') return { ok: false, reason: 'failed', message: UNREADABLE_FILE_MESSAGE, isWriteFailure: false }
    const { content } = backup
    // 年度だけを戻すとき、戻す年度が使うカードが今の設定に無いか、口座の種類が違えば、何も変えずに理由を出す（order の回答1）
    if (content.target === 'year') {
      const conflict = findYearCardConflict(content.file, (currentFile('office') as OfficeFile).cards)
      if (conflict !== null) return { ok: false, reason: 'failed', message: yearCardConflictMessage(conflict), isWriteFailure: false }
    }
    // 戻した内容を書けなかったときの理由（書けたら null）。下の、保存の列に足した処理が入れる
    let writeFailure: string | null = null
    let judged: Promise<void>
    for (;;) {
      const pending = await saveOpenLedgerCompletely()
      if (pending !== null) return { ok: false, reason: 'failed', message: pending.message, isWriteFailure: true }
      if (openedCount.value !== opened) return { ok: false, reason: 'cancelled' }
      const queued = saveQueue
      // カードの設定は、同じ年度のほかのファイルと共通。設定を戻すときは、ほかのファイルが使っているカードを確かめられなければ戻さない
      const usedInSiblings = content.target === 'office' ? await listSiblingCardIds() : new Set<string>()
      if (openedCount.value !== opened) return { ok: false, reason: 'cancelled' }
      if (usedInSiblings === null) return { ok: false, reason: 'failed', message: unreadableSiblingsMessage('戻せません'), isWriteFailure: false }
      const backupError = await writeMilestoneBackup(yearFolder, fileName, 'restore')
      if (backupError !== null) return { ok: false, reason: 'failed', message: backupError, isWriteFailure: true }
      if (openedCount.value !== opened) return { ok: false, reason: 'cancelled' }
      if (saveQueue !== queued) continue
      // 開くときに合わせた内容（保存形式.md 4.1・4.2）が未保存のときは、外してから戻す。
      // 合わせたままで置き換えると、選んでいない側のファイルも一緒に書くため。合わせる処理は、戻した内容を保存したあとにやり直す（下の adoptFiles）
      const adjusted = {
        office: currentFile('office') as OfficeFile,
        year: currentFile('year') as YearFile,
        filesBeforeReconcile,
        savedFiles,
        undoStack: undoStack.value,
        redoStack: redoStack.value,
      }
      if (filesBeforeReconcile !== null) {
        office.value = filesBeforeReconcile.office
        year.value = filesBeforeReconcile.year
        savedFiles = { office: filesBeforeReconcile.office, year: filesBeforeReconcile.year }
        filesBeforeReconcile = null
      }
      try {
        if (content.target === 'year') {
          // 待っている間にカードの設定が変わったときのために、置き換える直前にも確かめる
          const conflict = findYearCardConflict(content.file, (currentFile('office') as OfficeFile).cards)
          if (conflict !== null) throw new RestoreRefusal(yearCardConflictMessage(conflict))
          replaceFile('year', restoredYearFile(content.file, currentFile('year') as YearFile), 'restoreBackup', 'voucher')
        } else {
          // 開いている年度か、同じ年度のほかのファイルが使っていて、戻す内容に無いカードは、今の設定のまま残す（order の回答1）。残せないときは、戻さない
          const currentOffice = currentFile('office') as OfficeFile
          const kept = keepUsedCards(restoredOfficeFile(content.file, adjusted.office), currentOffice, currentFile('year') as YearFile, usedInSiblings)
          if (!kept.ok) throw new RestoreRefusal(keptCardFailureMessage(kept.cardName, '戻せません'))
          replaceFile('office', kept.office, 'restoreBackup', 'voucher')
        }
      } catch (error) {
        // 確定済みの年度、戻すと伝票番号が重なるバックアップ（引き継いだ番号が、ほかの伝票の番号と同じになる）、カードを合わせられないバックアップなど。帳簿は変わっていない
        office.value = adjusted.office
        year.value = adjusted.year
        filesBeforeReconcile = adjusted.filesBeforeReconcile
        savedFiles = adjusted.savedFiles
        console.error('バックアップの内容に戻せない', error)
        const message = error instanceof RestoreRefusal ? error.message : describeOperationFailure(error)
        return { ok: false, reason: 'failed', message, isWriteFailure: false }
      }
      if (adjusted.filesBeforeReconcile !== null && adjusted.savedFiles !== null) {
        // 選んでいない側は、待ちを挟まずに、合わせた内容（未保存）へ戻す。保存を待つ間も、保存できなかったあとも、合わせる前の値を開いたままにしないため。
        // 書くのは選んだ側だけ（saveTarget は、合わせた内容が未保存の間、filesBeforeReconcile の値を書く）。
        // 比べる元の選んでいない側は、開いたときと同じく、補った年度の一覧を入れない値にする（一覧は、次の変更で書くため）
        const other: LedgerTarget = content.target === 'year' ? 'office' : 'year'
        const restored = currentFile(content.target)
        const beforeReconcile = adjusted.filesBeforeReconcile
        setFile(other, adjusted[other])
        filesBeforeReconcile = { ...beforeReconcile, [content.target]: restored }
        savedFiles = { office: beforeReconcile.office, year: beforeReconcile.year, [other]: adjusted.savedFiles[other] }
      }
      clearUndoHistory()
      // 戻した内容を書けたかどうかを、その書き込みの直後、あとから足される保存より前に決める（保存の列に足す。待ちは挟まない）。
      // 書けなかったら、戻す操作を取り消す: 開いている帳簿を戻す前に戻し、保存の対象からも外す（あとの保存や入力で、失敗と知らせた内容が書かれないように）。
      // 保存の失敗としても残さない（理由は、戻り値で返す）。
      // 書き込みの間に入力が入っていたときは、その入力を消さないよう、取り消さない（ほかの変更と同じ、保存の失敗として残る）
      const replaced = { office: currentFile('office'), year: currentFile('year') }
      const restoredPath = displayPath(yearFolder, fileName)
      saveQueue = saveQueue.then(() => {
        const failure = saveError.value
        // 食い違ったままのときは、もう一方のファイルが理由でも、戻した内容は書けていない
        if (failure === null || (failure.path !== restoredPath && !(hasSaveConflict.value && unsavedTargets.has(content.target)))) return
        writeFailure = failure.message
        if (openedCount.value !== opened || currentFile('office') !== replaced.office || currentFile('year') !== replaced.year) return
        office.value = adjusted.office
        year.value = adjusted.year
        filesBeforeReconcile = adjusted.filesBeforeReconcile
        savedFiles = adjusted.savedFiles
        undoStack.value = adjusted.undoStack
        redoStack.value = adjusted.redoStack
        unsavedTargets.delete(content.target)
        saveError.value = null
      })
      judged = saveQueue
      break
    }
    await judged
    if (writeFailure !== null) return { ok: false, reason: 'failed', message: writeFailure, isWriteFailure: true }
    if (openedCount.value !== opened) return { ok: true }
    // 前の年を読んで待つ間に入った変更も保存し切ってから、待ちを挟まずに合わせる（保存し切った時点の、ディスクにある内容から合わせるため）
    const current = currentFile('year') as YearFile
    // 設定を戻したときは、戻す直前の年度の一覧のまま（一覧から外した年度を、最近開いた帳簿などから足し直さないため。保存形式.md 6章）
    const discovered = content.target === 'year' ? await discoverYears(storage, yearFolder, currentFiles().office, current, requireSettings().recentBooks) : null
    const previous = await readPreviousYear(storage, yearFolder, current, (fileToSave('office') as OfficeFile).years)
    await flushSaves()
    if (openedCount.value !== opened) return { ok: true }
    // 待つ間に入った変更を保存できていないときは、合わせない（開いている値がディスクと同じでない間に合わせると、保存していない変更が、未保存の変更として数えられなくなるため）。
    // 戻した内容は書けているので、成功を返す。合わせるのは、次に開いたとき
    if (saveError.value !== null) return { ok: true }
    // 合わせる元は、ディスクにある内容（選んでいない側の、未保存の合わせた内容は、ここで合わせ直す）
    const officeOnDisk = fileToSave('office') as OfficeFile
    adoptFiles(yearFolder, officeOnDisk, fileToSave('year') as YearFile, previous, discovered ?? officeOnDisk.years)
    return { ok: true }
  }

  // 取り込みで core へ渡す、日時と新しい ID の作り手。ID は、今ある作り手で作り、この取り込みで先に作った ID とも重ならないようにする
  function importContext(files: LedgerFiles): ImportBookContext {
    const issued = new Set<string>()
    const fresh = (create: () => string): string => {
      for (;;) {
        const id = create()
        if (issued.has(id)) continue
        issued.add(id)
        return id
      }
    }
    return {
      at: formatDateTime(deps.now()),
      newVoucherId: () => fresh(newVoucherId),
      newAccountId: (kind) => fresh(() => newAccountId(kind, files.year)),
      newAssetId: () => fresh(() => newAssetId(files.year)),
      newDescriptionId: () => fresh(() => newDescriptionId(files.office)),
    }
  }

  // 読み取った内容を、開いている帳簿に取り込んだとしたときの判定（「中身を確かめる」の表に出す）。帳簿は変えない
  function previewImport(source: ImportSource, choices: ImportChoices): ImportBookReport {
    const files = currentFiles()
    return buildImportedBook(files, source, choices, importContext(files)).report
  }

  // 読み取った内容を、開いている帳簿に取り込む（要件定義.md 7章、Issue 旧#59 の Q12）。
  // 画面の入力を確定して保存を終え、いまディスクにある office.json と年度のファイルを節目のバックアップに書き終えてから、開いている帳簿を置き換え、
  // 2つのファイルを office.json → 年度のファイルの順に書く。書けなかったら、開いている帳簿を取り込む前に戻す。
  // 始めてから終わるまで（失敗・例外のときも含む）は、「この時点に戻す」と同じく、取り消し・やり直しをせず、帳簿を開く・閉じる・終わる要求を待たせる
  async function importBook(source: ImportSource, choices: ImportChoices): Promise<ImportBookOutcome> {
    while (restoring.value !== null) await restoring.value
    let finish = (): void => {}
    restoring.value = new Promise<void>((resolve) => {
      finish = resolve
    })
    try {
      return await importIntoOpenLedger(source, choices)
    } finally {
      restoring.value = null
      finish()
    }
  }

  async function importIntoOpenLedger(source: ImportSource, choices: ImportChoices): Promise<ImportBookOutcome> {
    if (isReadOnly.value) return { ok: false, reason: 'failed', message: READ_ONLY_MESSAGE }
    const yearFolder = requireFolder()
    const opened = openedCount.value
    for (;;) {
      const pending = await saveOpenLedgerCompletely()
      if (pending !== null) return { ok: false, reason: 'failed', message: pending.message }
      if (openedCount.value !== opened) return { ok: false, reason: 'cancelled' }
      const queued = saveQueue
      // 止める理由があるときは、バックアップを書かずにやめる
      const checked = buildImportedBook(currentFiles(), source, choices, importContext(currentFiles()))
      if (!checked.ok) return { ok: false, reason: 'stopped', report: checked.report }
      for (const fileName of [OFFICE_FILE_NAME, requireOpenedYearFile()]) {
        const backupError = await writeMilestoneBackup(yearFolder, fileName, 'import')
        if (backupError !== null) return { ok: false, reason: 'failed', message: backupError }
        if (openedCount.value !== opened) return { ok: false, reason: 'cancelled' }
      }
      // バックアップを書いている間に帳簿が変わったときは、変わった内容でやり直す（バックアップを、取り込む直前の内容にするため）
      if (saveQueue !== queued) continue
      const files = currentFiles()
      const built = buildImportedBook(files, source, choices, importContext(files))
      if (!built.ok) return { ok: false, reason: 'stopped', report: built.report }

      // 開いている帳簿を置き換える。年度のファイルを先に置き換える（理由は applyFilesWithUndo と同じ）
      const before = { ...files, filesBeforeReconcile, savedFiles, undoStack: undoStack.value, redoStack: redoStack.value, lastImport: lastImport.value }
      // 開いている帳簿を、取り込む前に戻す。保存の対象からも外す（あとの保存や入力で、失敗と知らせた内容が書かれないように）
      const revert = (): void => {
        office.value = before.office
        year.value = before.year
        filesBeforeReconcile = before.filesBeforeReconcile
        savedFiles = before.savedFiles
        undoStack.value = before.undoStack
        redoStack.value = before.redoStack
        lastImport.value = before.lastImport
        unsavedTargets.clear()
      }
      const changes: FileChange[] = []
      try {
        changes.push({ target: 'year', before: files.year, after: replaceOpenFile('year', built.year, 'import', 'voucher') })
        if (built.office !== files.office) changes.push({ target: 'office', before: files.office, after: replaceOpenFile('office', built.office, 'import', 'voucher') })
      } catch (error) {
        // 番号・履歴を入れられない内容（プログラムの誤り）。帳簿は、取り込む前に戻す
        revert()
        console.error('取り込んだ内容で、帳簿を置き換えられない', error)
        return { ok: false, reason: 'failed', message: describeOperationFailure(error) }
      }
      // office.json を書くかは、置き換えたあとの保存待ちの印で決める。取り込みで office.json が変わらなくても、
      // 開くときに合わせた内容が未保存なら、置き換えで office.json にも印が付く（合わせた内容は、2つとも書く。保存形式.md 4.2）
      const isOfficeUnsaved = unsavedTargets.has('office')
      pushUndo(changes)
      lastImport.value = { entry: changes, report: built.report, sourceType: source.type }
      // 2つのファイルを書く。あとから足される保存より前に書き終えるよう、待ちを挟まずに、保存の列に足す
      const replaced = currentFiles()
      let outcome: ImportBookOutcome = { ok: true, report: built.report }
      saveQueue = saveQueue.then(async () => {
        const failure = await saveImportedFiles(yearFolder, replaced, isOfficeUnsaved)
        if (failure === null) return
        // 書いている間に帳簿が変わっていたときは、その変更を消さないよう、戻さない（ほかの変更と同じ、保存の失敗として残る）
        if (currentFile('office') !== replaced.office || currentFile('year') !== replaced.year) {
          // 先に書けた設定の保存印を引き継ぎ、次の保存で自分の書き込みを食い違いと見なさないようにする。
          if (failure.savedOffice !== undefined) {
            adoptSaved('office', { yearFolder, yearFile: requireOpenedYearFile() }, replaced.office, failure.savedOffice)
          }
          saveError.value = { path: failure.path, message: failure.message }
          outcome = { ok: false, reason: 'failed', message: failure.message }
          return
        }
        revert()
        outcome = (await failure.rollBack()) ? { ok: false, reason: 'failed', message: failure.message } : { ok: false, reason: 'rollbackFailed', message: IMPORT_ROLLBACK_FAILED_MESSAGE }
      })
      await saveQueue
      return outcome
    }
  }

  // 取り込んだ内容を書けなかったときの、書けなかったファイルと理由、ディスクを取り込む前に戻す処理（戻せたら true）
  type ImportSaveFailure = { path: string; message: string; rollBack: () => Promise<boolean>; savedOffice?: OfficeFile }

  // 取り込んだ2つのファイル（files）を、office.json → 年度のファイルの順に書く（Issue 旧#59 の Q12）。書けたら null。
  // 先に両方を書き出して検査し、どちらかが検査を通らなければ、何も書かない。office.json に未保存の内容が無いとき（isOfficeUnsaved が偽）は、年度のファイルだけを書く。
  // 年度のファイルを書けなかったときは、先に書いた office.json を、自分が書いた内容のままか確かめてから、書く前の内容に戻す（rollBack）。
  // ほかから変えられていたら、上書きしない
  async function saveImportedFiles(yearFolder: string, files: LedgerFiles, isOfficeUnsaved: boolean): Promise<ImportSaveFailure | null> {
    const { deviceId } = requireSettings()
    const yearFile = requireOpenedYearFile()
    const book = { yearFolder, yearFile }
    const officePath = displayPath(yearFolder, OFFICE_FILE_NAME)
    const yearPath = displayPath(yearFolder, yearFile)
    const nothingWritten = async (): Promise<boolean> => true
    const nextOffice = stamp(files.office, deviceId)
    const nextYear = stamp(files.year, deviceId)
    const describeIssues = (issues: readonly FileIssue[]): string => `帳簿の中に、保存できない形の内容があります。${issues.map((issue) => `${issue.path}: ${issue.message}`).join('\n')}`

    const yearText = serializeYearFile(nextYear)
    if (!yearText.ok) return { path: yearPath, message: describeIssues(yearText.issues), rollBack: nothingWritten }
    const yearCheck = parseYearFile(yearText.value)
    if (!yearCheck.ok) return { path: yearPath, message: describeIssues(yearCheck.issues), rollBack: nothingWritten }
    const officeText = serializeOfficeFile(nextOffice)
    // office.json は、書き出しでは検査しないので、読み込みの検査を通す（取り込んだ名前・摘要が、開けない帳簿を作らないようにするため）
    const officeCheck = parseOfficeFile(officeText)
    if (!officeCheck.ok) return { path: officePath, message: describeIssues(officeCheck.issues), rollBack: nothingWritten }

    // 取り込みは失敗時に変更を戻すので、ディスクとの食い違いも取り込みの失敗として返す。
    // 事業所の設定は、変更しない場合も取り込んだ年度が参照するので、先に両方を確かめる。
    for (const [fileName, file] of [[OFFICE_FILE_NAME, files.office], [yearFile, files.year]] as const) {
      const checked = await checkDiskFile(yearFolder, fileName, file)
      if (checked !== null) return { path: displayPath(yearFolder, fileName), message: checked.message, rollBack: nothingWritten }
    }

    let officeBefore: string | null = null
    if (isOfficeUnsaved) {
      try {
        officeBefore = await storage.readText(yearFolder, OFFICE_FILE_NAME)
        const onDisk = parseSaveStamp(officeBefore)
        if (onDisk === null || !isSameSaveStamp(onDisk, files.office)) {
          return { path: officePath, message: onDisk === null ? BROKEN_FILE_MESSAGE : SAVE_CONFLICT_MESSAGE, rollBack: nothingWritten }
        }
        await storage.saveText(yearFolder, OFFICE_FILE_NAME, officeText, deviceId)
      } catch (error) {
        console.error('取り込んだ内容を保存できない', error)
        return { path: officePath, message: describeSaveFailure(error, officePath), rollBack: nothingWritten }
      }
      savedCount += 1
    }
    const restoreOffice = async (): Promise<boolean> => {
      if (officeBefore === null) return true
      try {
        // 自分が書いた内容のままのときだけ、書く前の内容に戻す
        if ((await storage.readText(yearFolder, OFFICE_FILE_NAME)) !== officeText) return false
        await storage.saveText(yearFolder, OFFICE_FILE_NAME, officeBefore, deviceId)
      } catch (rollbackError) {
        console.error('取り込む前の office.json に戻せない', rollbackError)
        return false
      }
      savedCount += 1
      return true
    }
    if (isOfficeUnsaved) {
      const checked = await checkDiskFile(yearFolder, yearFile, files.year)
      if (checked !== null) return { path: yearPath, message: checked.message, rollBack: restoreOffice, savedOffice: nextOffice }
    }
    try {
      await storage.saveText(yearFolder, yearFile, yearText.value, deviceId)
    } catch (error) {
      console.error('取り込んだ内容を保存できない', error)
      return { path: yearPath, message: describeSaveFailure(error, yearPath), rollBack: restoreOffice, savedOffice: isOfficeUnsaved ? nextOffice : undefined }
    }
    savedCount += 1
    if (isOfficeUnsaved) adoptSaved('office', book, files.office, nextOffice)
    adoptSaved('year', book, files.year, nextYear)
    return null
  }

  // いちばん新しい取り込み。取り込みが取り消しの履歴にある間（取り消していない間）だけある
  const shownImport = computed(() => {
    const imported = lastImport.value
    return imported !== null && undoStack.value.includes(imported.entry) ? imported : null
  })

  // 取り込みを取り消せるか。取り込みが、いちばん新しい操作のときだけ取り消せる（確定済みの年度と、取り込み・「この時点に戻す」の間は取り消せない）
  const canUndoImport = computed(() => {
    const imported = lastImport.value
    return imported !== null && undoStack.value.at(-1) === imported.entry && year.value?.status !== 'closed' && restoring.value === null
  })

  // 取り込みを取り消す（⌘Z と同じ、取り消しの1回分）。取り消せないときは、何もしない
  function undoImport(): void {
    if (canUndoImport.value) void undo()
  }

  // 食い違ったときの、保存していない変更のあるファイルと、その年度のフォルダの中の名前
  function unsavedFileNames(): { target: LedgerTarget; fileName: string }[] {
    return [...unsavedTargets].map((target) => ({ target, fileName: target === 'office' ? OFFICE_FILE_NAME : requireOpenedYearFile() }))
  }

  // 食い違ったときの「保存されている内容を読み直す」（保存形式.md 7章）。画面の入力を確定してから、保存していない変更のあるファイルの自分の内容を、
  // 年度のフォルダの <名前>.conflict-<端末の ID>-<日時>.json に書き、書き終えてから、同じ開き方で開き直す。
  // 同じ名前の写しが既にあるとき・写しを書けないときは、読み直さずに理由を返す（前からある写しは上書きしない）。開き直せなかったときは、変更の印を元に戻して理由を返す
  async function resolveConflictByReload(): Promise<string | null> {
    if (!hasSaveConflict.value) return null
    reloadFailure.value = null
    const yearFolder = requireFolder()
    for (const prepare of ledgerOpenPreparations) prepare()
    await flushSaves()
    const { deviceId } = requireSettings()
    const at = formatDateTime(deps.now())
    const copies = unsavedFileNames().map((item) => ({ ...item, name: conflictCopyFileName(item.fileName, deviceId, at) }))
    let names: Set<string>
    try {
      names = new Set((await storage.listDir(yearFolder)).map((entry) => entry.name))
    } catch (error) {
      return `帳簿を読めません: ${describeReadFailure(error)}`
    }
    const existing = copies.find((copy) => names.has(copy.name))
    if (existing !== undefined) return `同じ名前のファイルが既にあるので、変更を残せません: ${existing.name}`
    for (const copy of copies) {
      const file = currentFile(copy.target)
      const text = copy.target === 'office' ? { ok: true as const, value: serializeOfficeFile(file as OfficeFile) } : serializeYearFile(file as YearFile)
      if (!text.ok) return `帳簿の中に、保存できない形の内容があります。${text.issues.map((issue) => `${issue.path}: ${issue.message}`).join('\n')}`
      try {
        await storage.saveText(yearFolder, copy.name, text.value, deviceId)
      } catch (error) {
        console.error('食い違ったときの変更を残せない', error)
        return describeSaveFailure(error)
      }
    }
    // 写しに残したので、開き直すときに保存しない（保存できない変更として、開き直しを止めないため）
    const kept = { targets: [...unsavedTargets], error: saveError.value }
    unsavedTargets.clear()
    saveError.value = null
    hasSaveConflict.value = false
    // 開くときの知らせ（ほかのパソコンで開いている）と重ならないよう、窓を閉じてから開き直す
    isConflictNoticeShown.value = false
    const result = await openLedger(yearFolder, requireOpenedYearFile())
    if (result.ok) return null
    for (const target of kept.targets) unsavedTargets.add(target)
    saveError.value = kept.error
    hasSaveConflict.value = true
    // 理由を付けて、窓をまた出す
    const message = 'cancelled' in result ? '帳簿を開き直すのをやめたので、読み直していません' : result.message
    reloadFailure.value = message
    isConflictNoticeShown.value = true
    return message
  }

  // 食い違ったときに、ディスクにある帳簿のファイルを読む。読めなければ、その理由
  async function readDiskFile(target: LedgerTarget, yearFolder: string, fileName: string): Promise<{ ok: true; file: OfficeFile | YearFile } | { ok: false; message: string }> {
    let text: string
    try {
      text = await storage.readText(yearFolder, fileName)
    } catch (error) {
      return { ok: false, message: `ファイルを読めません: ${describeReadFailure(error)}` }
    }
    const parsed = target === 'office' ? parseOfficeFile(text) : parseYearFile(text)
    return parsed.ok ? { ok: true, file: parsed.value } : { ok: false, message: UNREADABLE_FILE_MESSAGE }
  }

  // 食い違ったときの「この内容で上書きする」（保存形式.md 7章）。画面の入力を確定してから、保存していない変更のあるファイルのうち、ほかの端末が先に保存したものを、
  // ディスクの内容を節目のバックアップ（conflict）に書き終えてから、自分の内容で上書きする。
  // 年度のファイルは、履歴をディスクの続きに足し、両方の端末で同じ番号を付けていた伝票に新しい番号を付ける（core の overwriteYearOnConflict）。
  // 取り消し・やり直しの記録は空にする。バックアップを書けないとき・ほかの端末で年度が確定されていたとき・内容を合わせられないときは、上書きせずに理由を返す。
  // 設定を上書きするときは、ディスクの年度と、同じ年度のほかのファイルが使っているカードを残す（残せないとき・確かめられないときは、上書きしない）。
  // 保存の直前には、いつもどおりディスクのファイルを確かめる
  async function resolveConflictByOverwrite(): Promise<string | null> {
    if (!hasSaveConflict.value) return null
    reloadFailure.value = null
    const yearFolder = requireFolder()
    const opened = openedCount.value
    for (const prepare of ledgerOpenPreparations) prepare()
    await flushSaves()
    // 開くときに合わせた内容がまだ書かれていなければ、最初の変更と同じく、合わせた内容を書く
    markReconciledUnsaved()
    // ディスクの内容を先にすべて読み、バックアップを取る。置き換えは、待ちを挟まずにまとめて行う（途中で止まって、片方だけが置き換わらないようにするため）
    const disks: { office: OfficeFile | null; year: YearFile | null } = { office: null, year: null }
    for (const { target, fileName } of unsavedFileNames()) {
      const read = await readDiskFile(target, yearFolder, fileName)
      if (!read.ok) return read.message
      if (isSameSaveStamp(read.file, currentFile(target))) continue
      if (target === 'year' && (read.file as YearFile).status === 'closed') return CONFLICT_CLOSED_YEAR_MESSAGE
      const backupError = await writeMilestoneBackup(yearFolder, fileName, 'conflict')
      if (backupError !== null) return backupError
      if (target === 'office') disks.office = read.file as OfficeFile
      else disks.year = read.file as YearFile
    }
    // 設定だけを上書きするときに、ディスクの年度が使っているカードを残すために読む（ほかのパソコンで足したカードと、その利用があるとき）
    let yearOnDisk: YearFile | null = null
    if (disks.office !== null && !unsavedTargets.has('year')) {
      const read = await readDiskFile('year', yearFolder, requireOpenedYearFile())
      if (!read.ok) return read.message
      yearOnDisk = read.file as YearFile
    }
    const usedInSiblings = disks.office === null ? new Set<string>() : await listSiblingCardIds()
    if (openedCount.value !== opened) return null
    if (usedInSiblings === null) return unreadableSiblingsMessage('上書きできません')

    let nextYear = currentFile('year') as YearFile
    if (disks.year !== null) {
      for (const entry of disks.year.history) if (entry.target === 'voucher') usedVoucherIds.add(entry.id)
      for (const voucher of disks.year.vouchers) usedVoucherIds.add(voucher.id)
      try {
        nextYear = overwriteYearOnConflict(disks.year, nextYear, commitContext('conflict', 'voucher'))
      } catch (error) {
        // 画面には理由だけを出すので、元の文は記録に残す。上書きせず、食い違いもそのまま残す
        console.error('食い違ったときに上書きできない', error)
        return `上書きできません: ${describeOperationFailure(error)}`
      }
    }
    if (disks.office !== null) {
      const { revision, savedAt, savedBy } = disks.office
      const kept = keepUsedCards({ ...(currentFile('office') as OfficeFile), revision, savedAt, savedBy }, disks.office, yearOnDisk ?? nextYear, usedInSiblings)
      if (!kept.ok) return keptCardFailureMessage(kept.cardName, '上書きできません')
      setFile('office', kept.office)
    }
    if (disks.year !== null) setFile('year', nextYear)
    if (savedFiles !== null) savedFiles = { office: disks.office ?? savedFiles.office, year: disks.year ?? savedFiles.year }
    reconcileOverwrittenAccounts()
    clearUndoHistory()
    hasSaveConflict.value = false
    isConflictNoticeShown.value = false
    saveError.value = null
    saveQueue = saveQueue.then(saveUnsaved)
    await flushSaves()
    return remainingSaveFailure()
  }

  // 上書きした設定に、開いている年度に無い勘定科目・補助科目（残したカードの未払金の補助科目など）があれば、開いたときと同じく合わせる（保存形式.md 4.2）。
  // 合わせないと、開き直すまで、残したカードを画面に出すことも変えることもできない。
  // 上書きを書けなかったときも同じなので、書く前に合わせる。書くのは合わせる前の内容で、合わせた内容は、次の変更まで書かない
  function reconcileOverwrittenAccounts(): void {
    const overwritten = currentFiles()
    const reconciled = reconcileAccounts(overwritten.office, overwritten.year)
    if (reconciled === null) return
    setFile('office', reconciled.office)
    setFile('year', commitYearChange(overwritten.year, reconciled.year, commitContext('auto', 'voucher')))
    filesBeforeReconcile = { ...overwritten, isReconciled: true }
    // 比べる元も同じく合わせる（合わせた分を、保存していない変更として出さないため）
    if (savedFiles !== null) savedFiles = reconcileAccounts(savedFiles.office, savedFiles.year) ?? savedFiles
  }

  // 残っている保存の失敗の理由（なければ null）
  function remainingSaveFailure(): string | null {
    return saveError.value?.message ?? null
  }

  // 食い違ったときの窓を、答えずに閉じる。食い違いは残り、次に保存するときにまた出す
  function dismissConflictNotice(): void {
    reloadFailure.value = null
    isConflictNoticeShown.value = false
  }

  // 待っている保存を終え、保存の失敗が残っていれば、保存できていない変更をもう一度保存する。残った失敗を返す（なければ null）。
  async function saveAgainIfFailed(): Promise<SaveError | null> {
    await flushSaves()
    if (saveError.value === null) return null
    saveQueue = saveQueue.then(saveUnsaved)
    await flushSaves()
    return saveError.value
  }

  // 画面が持つ入力中の値を prepare で確定し、save で変更を保存し切る。保存できない変更が残るときは、その失敗を返す（なければ null）。
  // 保存を待つ間も画面は入力を受け付けるので、待ち終えた直後にもう一度確定し、新しい変更が入らなくなるまで繰り返す。
  // 返した時点では、確定していない入力も、保存を待つ変更も無い
  async function commitAndSave(prepares: ReadonlySet<() => void>, save: () => Promise<SaveError | null>): Promise<SaveError | null> {
    for (const prepare of prepares) prepare()
    for (;;) {
      const pending = await save()
      const saved = saveQueue
      for (const prepare of prepares) prepare()
      if (saveQueue === saved) return pending
    }
  }

  // 帳簿を保存し直し、設定の書き込みも終える（アプリが終わる前の保存）。設定を待つ間に帳簿へ変更が入ったときは、その保存も待つ
  async function saveBeforeExit(): Promise<SaveError | null> {
    for (;;) {
      const pending = await saveAgainIfFailed()
      const saved = saveQueue
      await flushSettings()
      if (saveQueue === saved) return pending
    }
  }

  // 待っている保存がすべて終わるまで待つ
  async function flushSaves(): Promise<void> {
    let waiting = saveQueue
    await waiting
    while (waiting !== saveQueue) {
      waiting = saveQueue
      await waiting
    }
  }

  // 待っている設定の書き込みがすべて終わるまで待つ。書き込みが失敗しても投げない（失敗は、書き込みを頼んだ呼び出し元に返している）
  async function flushSettings(): Promise<void> {
    let waiting = settingsQueue
    await Promise.allSettled([waiting])
    while (waiting !== settingsQueue) {
      waiting = settingsQueue
      await Promise.allSettled([waiting])
    }
  }

  // アプリを閉じる・終わる直前に、開いている帳簿の、その日の自動のバックアップを取る（保存形式.md 6章）。
  // 書けなくても、閉じる・終わるのを止めない（失敗は投げず、記録に残る）
  // 閲覧のみで開いた帳簿は、書かないので取らない
  async function backUpClosingLedger(): Promise<void> {
    if (folder.value !== null && openedYearFile.value !== null && !isReadOnly.value) await takeDailyBackups(folder.value, openedYearFile.value)
  }

  // 待っているメモの書き込みがすべて終わるまで待つ。書けなくても投げない（失敗は、書き込みを頼んだ画面に返している）
  async function flushMemoWrites(): Promise<void> {
    while (pendingMemoWrites.size > 0) await Promise.allSettled(pendingMemoWrites)
  }

  // 保存を終えた帳簿を閉じる。閉じる・終了の要求に答えを返す直前までを受け持ち、閉じ終えたら true。
  // バックアップや別ウインドウの出力を待つ間に帳簿へ変更が入ったら、何も閉じずに false を返す（保存し直してから、もう一度呼ぶ）。
  // 別ウインドウを閉じられなければ投げ、印は残す
  async function closeSavedLedger(prepares: ReadonlySet<() => void>): Promise<boolean> {
    const saved = saveQueue
    await backUpClosingLedger()
    if (storage.windows) await deps.waitForWindowExports?.()
    isAwaitingMemoWrites.value = true
    try {
      for (const prepare of prepares) prepare()
      await flushMemoWrites()
      if (saveQueue !== saved) return false
      // 開いている年を出している別ウインドウも閉じてから印を消す（保存形式.md 7章）。
      // どちらを待つ間にもメモを打てるので、待つたびにメモの書き込みも待つ
      if (storage.windows) await storage.windows.closeOthers()
      await flushMemoWrites()
      await bookLock.release()
      await flushMemoWrites()
      return true
    } finally {
      isAwaitingMemoWrites.value = false
    }
  }

  // ウインドウを閉じる要求を受けたときに呼ぶ、画面が持つ入力中の値の確定
  const closePreparations = new Set<() => void>()
  // 保存先の閉じる要求を受けるのをやめる関数（受けていなければ null）
  let stopClose: (() => void) | null = null

  // 閉じる前に保存し直しても残った失敗、消える変更の一覧、閉じてよいかの答え方。確認の窓（UnsavedCloseDialog）を出している間だけある
  const closeQuestion = shallowRef<{ error: SaveError; changes: UnsavedChange[]; answer: (canClose: boolean) => void } | null>(null)

  // 開いている帳簿の、まだ保存していない変更の中身
  function unsavedChanges(): UnsavedChange[] {
    if (savedFiles === null) return []
    return listUnsavedChanges(savedFiles, { office: currentFile('office') as OfficeFile, year: currentFile('year') as YearFile })
  }

  // 確認の窓を出し、答えを待つ。「保存せずに閉じる」なら true
  function askCloseWithoutSaving(error: SaveError, changes: UnsavedChange[]): Promise<boolean> {
    return new Promise((resolve) => {
      closeQuestion.value = {
        error,
        changes,
        answer: (canClose) => {
          closeQuestion.value = null
          resolve(canClose)
        },
      }
    })
  }

  // ウインドウを閉じる要求を受けたら、登録したすべての prepare（画面が持つ入力中の値の確定）を呼び、帳簿の保存と設定の書き込みがすべて終わってから閉じさせる。
  // 前に保存できなかった変更は、ここで保存し直す。それでも残るときは、保存せずに閉じるかを確かめる（閉じると変更が消えるため）。
  // 消える変更が無いとき（古い版から直した内容の保存だけが残っている、変更を取り消した）は、確かめずに閉じる。
  // 確認の窓を出している間に、もう一度閉じる要求を受けたときは、窓を出したまま閉じない。
  // 「この時点に戻す」をしている間に受けたときは、終わるのを待ってから、同じ手順で進める。
  // 保存先へは、登録が1つ以上ある間だけ、1つの handler で受ける（受ける口が2つあると、先に終わった口がもう一方を待たずにウインドウを閉じるため）。
  // 戻り値を呼ぶと、この prepare を呼ばなくなる
  function onCloseRequested(prepare: () => void): () => void {
    closePreparations.add(prepare)
    if (!isViewOnly && stopClose === null) {
      stopClose = storage.onCloseRequested(async () => {
        while (restoring.value !== null) await restoring.value
        // 自動のバックアップを待つ間に変更が入ったら、保存とバックアップをやり直す
        for (;;) {
          const pending = await commitAndSave(closePreparations, saveBeforeExit)
          if (pending !== null) {
            if (closeQuestion.value !== null) return false
            const changes = unsavedChanges()
            if (changes.length > 0 && !(await askCloseWithoutSaving(pending, changes))) return false
          }
          try {
            if (await closeSavedLedger(closePreparations)) return true
          } catch (error) {
            console.error('別ウインドウを閉じられません', error)
            return false
          }
        }
      })
    }
    return () => {
      closePreparations.delete(prepare)
      if (closePreparations.size === 0 && stopClose !== null) {
        stopClose()
        stopClose = null
      }
    }
  }

  // アプリの終了の要求を受けたときに呼ぶ、画面が持つ入力中の値の確定（入力の画面を出している間だけある）
  const terminatePreparations = new Set<() => void>()

  // アプリの終了の要求は、この store がある間（どの画面にいても）受ける。保存の待ちと保存できない変更は、画面を離れても store に残るため。
  // 画面が登録した確定を呼び、保存と設定の書き込みがすべて終わってから終わらせる。前に保存できなかった変更は、ここで保存し直す。
  // 保存できない変更が残るときは失敗し、終了を取りやめる（終わると変更が消えるため。理由は、ヘッダーか、はじめの画面に出る）。
  // 設定の書き込みが失敗しても、終了は取りやめない。
  // 「この時点に戻す」をしている間に受けたときは、終わるのを待ってから、同じ手順で進める
  if (!isViewOnly) storage.onTerminateRequested(finishBeforeExit)

  async function finishBeforeExit(): Promise<void> {
    while (restoring.value !== null) await restoring.value
    // 自動のバックアップを待つ間に変更が入ったら、保存とバックアップをやり直す
    for (;;) {
      const pending = await commitAndSave(terminatePreparations, saveBeforeExit)
      if (pending !== null) throw new Error(`保存できていない変更があります: ${pending.path}: ${pending.message}`)
      if (await closeSavedLedger(terminatePreparations)) return
    }
  }

  // アプリを入れ替える前に、終了の要求と同じ値を確定して保存し、その日のバックアップを取る。帳簿は開いたままにする
  // （入れ替えに失敗したとき、そのまま使い続けられるように）。保存できない変更が残るときは、その失敗を返す（なければ null）
  async function saveBeforeUpdate(): Promise<SaveError | null> {
    while (restoring.value !== null) await restoring.value
    for (;;) {
      const pending = await commitAndSave(terminatePreparations, saveBeforeExit)
      if (pending !== null) return pending
      const saved = saveQueue
      await backUpClosingLedger()
      if (saveQueue === saved) return null
    }
  }

  // アプリの終了の要求を受けたときに、prepare（画面が持つ入力中の値の確定）を呼ぶようにする。戻り値を呼ぶと、呼ばなくなる
  function onTerminateRequested(prepare: () => void): () => void {
    terminatePreparations.add(prepare)
    return () => {
      terminatePreparations.delete(prepare)
    }
  }

  // 帳簿を開く前に呼ぶ、画面が持つ入力中の値の確定（入力の画面を出している間だけある）
  const ledgerOpenPreparations = new Set<() => void>()

  // 画面が持つ入力中の値を開いている帳簿へ確定し、変更を保存し切る。前に保存できなかった変更は、ここで保存し直す。
  // null を返した時点では、確定していない入力も、保存を待つ変更も無い。保存できない変更が残るときは、その理由を返す。
  async function saveOpenLedgerCompletely(): Promise<OpenLedgerFailure | null> {
    const pending = await commitAndSave(ledgerOpenPreparations, saveAgainIfFailed)
    return pending === null ? null : { ok: false, path: pending.path, message: `保存できていない変更があります: ${pending.message}`, issues: [], pendingSave: true }
  }

  // 帳簿を開く前（帳簿を開いたまま、OS からの要求で別の帳簿へ切り替えるとき）に、prepare（画面が持つ入力中の値の確定）を呼ぶようにする。
  // 戻り値を呼ぶと、呼ばなくなる
  function onBeforeLedgerOpen(prepare: () => void): () => void {
    ledgerOpenPreparations.add(prepare)
    return () => {
      ledgerOpenPreparations.delete(prepare)
    }
  }

  return {
    isViewOnly, link,
    snapshot(): LedgerSnapshot {
      return { ...currentFiles(), lastSavedAt: lastSavedAt.value, saveError: saveError.value }
    },
    receiveSnapshot(state: LedgerSnapshot): void {
      if (!isViewOnly) throw new Error('閲覧のみの画面に反映してください')
      office.value = state.office
      year.value = state.year
      lastSavedAt.value = state.lastSavedAt
      saveError.value = state.saveError
    },
    async followZoom(percent: number, isWindow = true) {
      zoomPercent.value = percent
      if (isWindow) await applyZoom(percent)
    },
    async viewBooks() {
      return listViewBooks(storage, await listOtherYearRows(), currentFiles().year)
    },
    settings: computed(() => settings.value),
    // 開いている帳簿の年度のフォルダの場所（帳簿を開いていなければ null）
    folder: computed(() => folder.value),
    openedCount: computed(() => openedCount.value),
    office: computed(() => office.value),
    officeDisplayName,
    year: computed(() => year.value),
    // 合計残高試算表・年間推移試算表・補助残高一覧表に使う年度（帳簿を開いていなければ null）。
    // 確定する前と、確定を解除している間は、按分一括の今の時点の金額を入れたもの（要件定義.md 5.5）。保存しない
    statementYear: computed(() => (year.value === null ? null : withCurrentAllocations(year.value))),
    // 按分一括の仕訳が、帳簿のどの段階にあるか（帳簿を開いていなければ null）
    allocationState: computed(() => (year.value === null ? null : allocationStateOf(year.value))),
    // 開いた年度のファイルの名前（帳簿を開いていなければ null）
    openedYearFile: computed(() => openedYearFile.value),
    openingFollow,
    // 「開始残高を作り直しますか？」の窓に出す、前の年（聞いていなければ null）
    openingRebuildQuestion: computed(() => (openingRebuildQuestion.value === null ? null : { previousYear: openingRebuildQuestion.value.previous.year })),
    rebuildOpening: () => answerOpeningQuestion('rebuild'),
    keepOpening: () => answerOpeningQuestion('keep'),
    dismissOpeningQuestion,
    chooseYearFolder,
    removeYearFromList,
    closeYear,
    reopenYear,
    canCreateNextYear,
    createNextYear,
    // 作っている途中の翌年の帳簿の年度（作っていなければ null）
    creatingNextYear: computed(() => creatingNextYear.value),
    cancelNextYearCreation,
    createRevision,
    listOtherYearRows,
    yearMenuRows() {
      const opened = { folder: requireFolder(), fileName: requireOpenedYearFile() }
      const current = currentFiles()
      return listYearMenuRows(storage, opened, current.office, current.year)
    },
    listCardIdsUsedInSiblings: listSiblingCardIds,
    siblingCardIds: computed(() => siblingCardIds.value),
    saveBeforeUpdate,
    finishBeforeExit,
    historyFailure: computed(() => historyFailure.value),
    saveCurrentPoint,
    backUpOpenLedger,
    listBackups,
    deleteBackup,
    setBackupMemo,
    isAwaitingMemoWrites: computed(() => isAwaitingMemoWrites.value),
    restoreBackup,
    // 「この時点に戻す」をしている間か（画面の移動と「現在の時点を保存」を止めるため）
    isRestoringBackup: computed(() => restoring.value !== null),
    // バックアップを書いた・消した・変えた回数（画面が一覧を読み直すため）
    backupChangeCount: backups.changeCount,
    lastSavedAt: computed(() => lastSavedAt.value),
    saveError: computed(() => saveError.value),
    closeQuestion: computed(() => closeQuestion.value),
    // 閲覧のみで開いた帳簿か（ヘッダーの札）。帳簿を変えられるかは canEditLedger
    isReadOnly: computed(() => isReadOnly.value),
    canEditLedger,
    canRenameOffice,
    renameOffice,
    // 「ほかのパソコンで開いている」の知らせ（出していなければ null）。answer で答える
    lockQuestion: computed(() => lockQuestion.value),
    // ほかのパソコンと食い違ったファイル（食い違っていなければ null）と、食い違ったときの窓を出すか
    hasSaveConflict: computed(() => hasSaveConflict.value),
    isConflictNoticeShown: computed(() => isConflictNoticeShown.value),
    reloadFailure: computed(() => reloadFailure.value),
    resolveConflictByReload,
    resolveConflictByOverwrite,
    dismissConflictNotice,
    // 開いたときに、年度のフォルダの直下にあった決まった名前でない JSON の名前
    strayJsonFiles: computed(() => strayJsonFiles.value),
    initialize,
    createLedger,
    openLedger,
    listRecentBooks,
    checkRecentBook,
    removeRecentBook,
    clearRecentBooks,
    // 開く窓で年度のフォルダを選ばせる。選ばなかったときは null
    pickYearFolder: () => storage.pickYearFolder(),
    // 保存の窓で CSV を書き出す（BOM は保存先が付ける）。取りやめたときは canceled。書けなければ失敗する
    saveCsv: (defaultName: string, text: string) => storage.saveCsv(defaultName, text),
    // 保存の窓で、いま出している画面の紙を PDF に保存する。取りやめたときは canceled。書けなければ失敗する
    savePdf: (defaultName: string, orientation: PaperOrientation) => storage.savePdf(defaultName, orientation),
    // 印刷の窓で、いま出している画面の紙を印刷する。取りやめたときは canceled。印刷できなければ失敗する
    print: (orientation: PaperOrientation) => storage.print(orientation),
    // OS から開く要求が来た年度のフォルダを取り出す（取り出すと空になる）
    takeOpenRequests: () => storage.takeOpenRequests(),
    // OS から開く要求が来たことを受ける。戻り値を呼ぶと、受けるのをやめる
    onOpenRequested: (handler: () => void) => storage.onOpenRequested(handler),
    // 表示の大きさ（%）
    zoomPercent: computed(() => zoomPercent.value),
    changeZoom,
    // メニューバーの「表示」の項目を選んだことを受ける。戻り値を呼ぶと、受けるのをやめる
    onZoomRequested: (handler: (action: ZoomAction) => void) => storage.onZoomRequested(handler),
    onClearRecentBooksRequested: (handler: () => void) => storage.onClearRecentBooksRequested(handler),
    rememberPage,
    applyChange,
    changeAccounts,
    addSubAccountWithPlacement,
    placeRowsWithoutSubAccount,
    checkAccountChange,
    changeAllocations,
    changeAssets,
    openingBookValueNotices,
    changeCards,
    checkCardChange,
    saveCardUse,
    deleteCardUse,
    // 今日（YYYY-MM-DD）。カードの画面が、引き落としが済んだか・予定かを決めるのに使う
    today,
    changeDescriptions,
    // 開いている帳簿の、開始残高の合計と貸借が合っているか（帳簿を開いていなければ null）
    openingBalance: computed(() => (year.value === null ? null : summarizeOpeningBalance(year.value.accounts))),
    // 開いている帳簿の、勘定科目・補助科目を指している所（帳簿を開いていなければ null）
    accountUsage: computed(() => (office.value === null || year.value === null ? null : collectAccountUsage(office.value, year.value))),
    // 開く窓で、取り込むファイルを1つ選ばせて読む。選ばなかったときは canceled、上限を超えるときは tooLarge
    pickImportFile: () => storage.pickImportFile(),
    previewImport,
    importBook,
    // いちばん新しい取り込みの判定。取り込みが取り消しの履歴にある間（取り消していない間）だけある
    importResult: computed(() => shownImport.value?.report ?? null),
    // いちばん新しい取り込みで読み取ったものの種類（取り込んだあとの文を、取り込み元に合わせるため）。importResult がある間だけある
    importedSourceType: computed(() => shownImport.value?.sourceType ?? null),
    canUndoImport,
    undoImport,
    canUndo: computed(() => undoStack.value.length > 0),
    canRedo: computed(() => redoStack.value.length > 0),
    addedCashbookTabs: computed(() => addedCashbookTabs.value),
    addCashbookTab,
    removeCashbookTab,
    undo,
    redo,
    duplicateCashbookRow,
    saveCashbookRow,
    deleteVoucher,
    saveTransferVoucher,
    deleteTransferVoucher,
    duplicateTransferVoucher,
    addBookmark,
    createTransferInputFromBookmark,
    updateBookmark,
    moveBookmark,
    deleteBookmark,
    saveProcedure,
    flushSaves,
    onCloseRequested,
    onTerminateRequested,
    onBeforeLedgerOpen,
  }
}

export type LedgerStore = ReturnType<typeof createLedgerStore>
