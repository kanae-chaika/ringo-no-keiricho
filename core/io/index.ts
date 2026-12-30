// 帳簿のファイルの中身を、文字列と型の間で行き来させる。ファイルには触らない。
export { MAX_AMOUNT, USEFUL_LIFE } from './ranges'
export type { FileIssue, FileIssueKind, IoResult } from './issue'
export { serializeOfficeFile, serializeYearFile } from './write'
export { parseOfficeFile, parseYearFile } from './read'
export type { MigratedFrom, ParseResult } from './read'
export { buildCsv } from './csv'
export type { CsvFormat } from './csv'
export {
  BACKUP_DIR,
  BACKUP_MEMO_MAX_LENGTH,
  backupFolderPath,
  classifyBackup,
  compareListedBackups,
  parseBackupFileName,
  planBackupFile,
  restoredOfficeFile,
  restoredYearFile,
  sameSlotBackupNames,
  selectBackupsToPrune,
  withBackupMemo,
} from './backup'
export type { BackupContent, BackupIdentity, BackupInfo, BackupKind, BackupNameParts, BackupReason, BackupSource, ClassifiedBackup, ListedBackup } from './backup'
export type { JsonObject } from './checks'
export { validateOfficeFile, validateYearFile } from './validate'
export { FIRST_REVISION, createOfficeFile, createYearFile } from './create'
export { withBom } from './bom'
export { csvFileName, pdfFileName } from './exportFileName'
export type { CsvFileTarget, PdfFileTarget, TrialBalanceReport } from './exportFileName'
export { nextRevisionFileName, parseYearFileName, yearFileName } from './yearFileName'
export type { YearFileNameParts } from './yearFileName'
export { mergeYears, rebaseYears, withYear, withoutYear, sameYears } from './yearList'
export { relativeFolderFrom, relativePathFrom, resolveRelativeFolder, resolveRelativePath } from './relativePath'
// 取り込むファイルの読み取りの結果の形と上限。RingoKeiriTien の帳簿ファイル（.tien）・書き出しテキストの読み取り（帳簿には入れない）
export { MAX_IMPORT_BYTES, MAX_IMPORT_VOUCHERS, MAX_TEXT_LINES, runToEnd } from './importResult'
export type { ImportProgress, ImportReadResult, ImportRejection, ImportRejectionKind, ImportSteps } from './importResult'
export { readTien, readTienSteps } from './ringoTien'
export type { TienAccount, TienAsset, TienBook, TienDescription, TienDescriptionGroup, TienDivision, TienOffice, TienOpeningValue, TienSubAccount } from './ringoTien'
export { readRingoText, readRingoTextSteps } from './ringoText'
export { detectRingoFile } from './ringoSource'
export type { RingoFileKind } from './ringoSource'
// ほかの会計ソフトの仕訳の CSV の読み取り（帳簿には入れない）
export { CSV_COLUMN_KEYS, csvTableOf, hasRequiredCsvColumns, initialCsvColumns, isRequiredCsvColumn, readCsvColumns, readCsvColumnsSteps, readJournalCsv, readJournalCsvSteps } from './journalCsv'
export type { CsvRecord } from './csvRead'
export type { CsvColumnKey, CsvColumns, CsvTable, JournalCsvFile, JournalCsvFormat } from './journalCsv'
export type { SaveStamp } from './lock'
export { LOCK_DIR, LOCK_HEARTBEAT_MS, conflictCopyFileName, findActiveOtherLocks, findStrayJsonFiles, lockFilePath, isSameSaveStamp, parseLock, parseSaveStamp, serializeLock } from './lock'
export type { BookLock } from './lock'
