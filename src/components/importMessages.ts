// 「データの取り込み」の画面に出す文（要件定義.md 7章、Issue 旧#59 の Q3・Q5・Q8、Issue 旧#60）。
// 判定は core（読み取りの断る理由、core/closing の buildImportedBook の判定）がする。ここでは、その結果を文にするだけ。
// 「このファイルは取り込めません。」の文と .tien の5つの理由、試算表・資産の一致の文、説明文と、
// 伝票のある年度・資産のある年度・開始残高を前の年に合わせている年度の文（Issue 旧#59 の人の回答）は、決まった文言。ほか（仕訳の CSV の文を含む）は仮の文言。
import type { ImportedAssetSkipReason, ImportBookReport, ImportStop } from '@core/closing'
import type { ImportRejection, ImportRejectionKind, JournalCsvFormat, RingoFileKind } from '@core/io'
import type { AccountEditRejection } from '@core/ledger'
import { MAX_ACCOUNT_NAME_LENGTH } from '@core/model'
import { INVALID_KANA_MESSAGE } from './accountAlerts'
import { formatAmount } from './format'

const REJECTED = 'このファイルは取り込めません。'
const USE_TEXT = 'RingoKeiriTien の仕訳日記帳から書き出したテキストを使ってください。'

// 断る理由の種類ごとの文（句点は、つなぐ所で付ける）
const REJECTION_REASONS: Readonly<Record<ImportRejectionKind, string>> = {
  corrupt: 'ファイルが壊れています',
  truncated: 'ファイルが途中で切れています',
  unknownFormat: '知らない形のファイルです',
  olderVersion: '0.7.11より前の版で保存したファイルです',
  decimalAmounts: '金額に小数を使う帳簿です',
  tooLarge: 'ファイルが大きすぎます',
  invalidEncoding: 'Shift_JIS の文字として読めません',
  invalidLine: '書き出したテキストの形ではありません',
  outOfRange: '金額か日付が、入れられる範囲の外です',
  unbalanced: '借方と貸方の合計が合いません',
  unsupportedClosing: '決算の欄が、空欄でも「本決」でもありません',
  taxAmount: '税額が、0でも空欄でもありません',
}

// 書き出しテキストの、行で決まる理由の文（先頭に「<行>行目の」「<行>行目が」を付ける）
const TEXT_LINE_REASONS: Readonly<Partial<Record<ImportRejectionKind, string>>> = {
  decimalAmounts: '行目の金額に小数があります',
  invalidLine: '行目が、書き出したテキストの形ではありません',
  outOfRange: '行目の金額が、入れられる範囲の外です',
  unbalanced: '行目で終わる伝票の、借方と貸方の合計が合いません',
}

// 仕訳の CSV の、理由の文（無い種類は、上の文を使う）
const CSV_REASONS: Readonly<Partial<Record<ImportRejectionKind, string>>> = {
  unknownFormat: '読める形の仕訳の CSV ではありません',
  decimalAmounts: '金額に小数があります',
  invalidEncoding: 'UTF-8 でも Shift_JIS でも読めない文字があります',
  invalidLine: '仕訳の CSV の形ではありません',
}

// 仕訳の CSV の、行で決まる理由の文（先頭に行番号を付ける）
const CSV_LINE_REASONS: Readonly<Partial<Record<ImportRejectionKind, string>>> = {
  decimalAmounts: '行目の金額に小数があります',
  invalidLine: '行目が、読める形ではありません',
  outOfRange: '行目の金額が、入れられる範囲の外です',
  unbalanced: '行目から始まる伝票の、借方と貸方の合計が合いません',
  unsupportedClosing: '行目の決算の欄が、空欄でも「本決」でもありません',
  taxAmount: '行目の税額が、0でも空欄でもありません',
}

// 読み取ったファイルの形。RingoKeiriTien の2つと、仕訳の CSV の3つ（列を選ぶ前の CSV は csv）
export type ImportFileKind = RingoFileKind | JournalCsvFormat

// 読み取りで断られたときの文。.tien は、最後に書き出しテキストを使う案内を付ける。書き出しテキストと仕訳の CSV は、行番号を出して、案内は付けない
export function importRejectionMessage(kind: ImportFileKind, rejection: ImportRejection): string {
  if (kind === 'tien') return `${REJECTED}${REJECTION_REASONS[rejection.kind]}。${USE_TEXT}`
  const [reasons, lineReasons] = kind === 'text' ? [REJECTION_REASONS, TEXT_LINE_REASONS] : [{ ...REJECTION_REASONS, ...CSV_REASONS }, CSV_LINE_REASONS]
  const lineReason = rejection.line === null ? undefined : lineReasons[rejection.kind]
  return `${REJECTED}${lineReason === undefined ? reasons[rejection.kind] : `${rejection.line}${lineReason}`}。`
}

// 上限を超えるので、読まなかったときの文
export const TOO_LARGE_MESSAGE = `${REJECTED}${REJECTION_REASONS.tooLarge}。`

// ファイルを開けなかった・読めなかったときの文
export function unreadableFileMessage(detail: string): string {
  return `ファイルを読めませんでした。${detail}`
}

// 取り込んだ内容を保存できなかったときの文
export function importFailureMessage(detail: string): string {
  return `取り込めませんでした。帳簿は、取り込む前のままです。${detail}`
}

// 取り込む形の説明（選んだファイルの名前の横に出す）
export const SOURCE_KIND_NAMES: Readonly<Record<ImportFileKind, string>> = {
  tien: 'RingoKeiriTien の帳簿ファイル（.tien）',
  text: 'RingoKeiriTien のテキスト書き出し',
  yayoi: '弥生会計の形の仕訳の CSV',
  moneyforward: 'マネーフォワードの形の仕訳の CSV',
  csv: '仕訳の CSV（列を選んで読む）',
}

// 資産を登録しない理由
export const ASSET_SKIP_REASONS: Readonly<Record<ImportedAssetSkipReason, string>> = {
  notStraightLine: '償却方法が定額法ではありません',
  acquiredTooEarly: '2007年3月31日以前に取得しました',
  usefulLifeOutOfRange: '耐用年数が2〜50年ではありません',
  hasDecrease: '減少の履歴があります',
  accumulatedDepreciation: '帳簿が減価償却累計額を使っています',
  notRegistrable: 'アプリの資産管理台帳に登録できない値があります',
  noUniqueVoucher: '減価償却の仕訳が無いか、どの仕訳か1つに決められません',
  amountMismatch: '減価償却の仕訳の金額が、アプリの計算と違います',
}

// 勘定科目・補助科目を作れない理由
export function importAccountRejectionMessage(reason: AccountEditRejection): string {
  switch (reason) {
    case 'emptyName':
      return '名前がありません'
    case 'nameTooLong':
      return `名前が${MAX_ACCOUNT_NAME_LENGTH}文字を超えています`
    case 'duplicateName':
      return '同じ名前があります'
    case 'invalidKana':
      return INVALID_KANA_MESSAGE
    case 'formLineMismatch':
      return '確定申告の欄を選んでください'
    case 'categoryNotAddable':
      return 'この区分には勘定科目を作れません'
    case 'subAccountNotAllowed':
      return 'この勘定科目には補助科目を付けられません'
    case 'invalidOpening':
      return '開始残高が、入れられる範囲の外です'
    case 'openingOnIncomeStatement':
      return '損益の勘定科目には開始残高を入れられません'
    default:
      throw new Error(`取り込みで起きないはずの理由: ${reason}`)
  }
}

// 「中身を確かめる」の表の行。status は、check が「確認」の札、ok が ✓、none は印なし
// count は、件数の無い行（試算表の合計）では null。texts は、理由が2つ以上あれば、その全部
export type ImportCheckRow = { key: string; name: string; count: number | null; status: 'ok' | 'check' | 'none'; texts: string[] }

// 並べる位置の数の上限（行番号などを、これより多くは並べない）
const MAX_LISTED = 5

// 取り込み元の位置の言い方。書き出しテキストと仕訳の CSV は行番号、.tien は仕訳の何番目か
function positionsText(kind: ImportFileKind, lines: readonly number[]): string {
  const unit = kind === 'tien' ? '番目' : '行目'
  const listed = lines.slice(0, MAX_LISTED).map((line) => `${line}${unit}`).join('・')
  return lines.length > MAX_LISTED ? `${listed}ほか${lines.length - MAX_LISTED}件` : listed
}

function subAccountLabel(accountName: string, subAccountName: string | null): string {
  return subAccountName === null ? `「${accountName}」` : `「${accountName}」の補助科目「${subAccountName}」`
}

type RowKey = 'vouchers' | 'accounts' | 'subAccounts' | 'descriptions' | 'openings' | 'assets' | 'comparison'

// 止める理由を出す行と、その文
function stopText(kind: ImportFileKind, stop: ImportStop): { row: RowKey; text: string } {
  switch (stop.kind) {
    case 'closedYear':
      return { row: 'vouchers', text: '確定済みの年度には取り込めません' }
    case 'hasVouchers':
      return { row: 'vouchers', text: '伝票のある年度には取り込めません。新しい帳簿を作って取り込んでください。' }
    case 'datesOutsideYear':
      return { row: 'vouchers', text: `${positionsText(kind, stop.lines)}の日付が年度の外です` }
    case 'periodMismatch':
      return { row: 'vouchers', text: '会計期間が、この年度の1月1日〜12月31日と違います' }
    case 'undecidedAccount':
      return { row: 'accounts', text: `「${stop.name}」が決まっていません` }
    case 'accountRejected':
      return { row: 'accounts', text: `「${stop.name}」を作れません（${importAccountRejectionMessage(stop.reason)}）` }
    case 'subAccountRejected':
      return { row: 'subAccounts', text: `${subAccountLabel(stop.accountName, stop.name)}を作れません（${importAccountRejectionMessage(stop.reason)}）` }
    case 'openingFollowsPreviousYear':
      return { row: 'openings', text: '開始残高を前の年に合わせている年度には、開始残高を取り込めません。新しい帳簿を作って取り込んでください。' }
    case 'openingMismatch': {
      const listed = stop.diffs
        .slice(0, MAX_LISTED)
        .map((diff) => `${subAccountLabel(diff.accountName, diff.subAccountName)}は年度が${formatAmount(diff.current)}円、取り込む値が${formatAmount(diff.imported)}円`)
        .join('・')
      const rest = stop.diffs.length > MAX_LISTED ? `ほか${stop.diffs.length - MAX_LISTED}件` : ''
      return { row: 'openings', text: `年度の開始残高と違います（${listed}${rest}）` }
    }
    case 'openingRejected':
      return { row: 'openings', text: `${subAccountLabel(stop.accountName, stop.subAccountName)}の開始残高を入れられません（${importAccountRejectionMessage(stop.reason)}）` }
    case 'yearHasAssets':
      return { row: 'assets', text: '資産のある年度には、資産を取り込めません。新しい帳簿を作って取り込んでください。' }
    case 'trialBalanceOutOfRange':
      return { row: 'comparison', text: '試算表の金額が、正しく計算できる範囲を超えています' }
    case 'trialBalanceMismatch':
      return { row: 'comparison', text: kind === 'tien' ? '元の帳簿と違います' : '読み取った仕訳の合計と違います' }
  }
}

// 試算表の合計が合ったときの文。書き出しテキストと仕訳の CSV には開始残高が無く、元の帳簿の試算表とは比べられないので、比べる相手は、読み取った仕訳の合計
export function trialBalanceMatchedText(isTien: boolean): string {
  return isTien ? '元の帳簿と一致します' : '読み取った仕訳の合計と一致します'
}

// 試算表の違いの表の、比べる相手の列の見出し
export function comparedSourceLabel(kind: ImportFileKind): string {
  return kind === 'tien' ? '元の帳簿' : '読み取った仕訳'
}

// 借方と貸方が合った仕訳の文。伝票にしなかった仕訳と、日付の変わる決算整理の仕訳があれば、件数を付ける
function vouchersMatchedText({ skippedVouchers, movedClosings }: ImportBookReport['counts']): string {
  const skipped = [
    ...(skippedVouchers.zeroAmounts > 0 ? [`金額が0円の行${skippedVouchers.zeroAmounts}件`] : []),
    ...(skippedVouchers.nonPositiveNo > 0 ? [`伝票番号が0以下の仕訳${skippedVouchers.nonPositiveNo}件`] : []),
  ]
  const notes = [
    ...(skipped.length > 0 ? [`${skipped.join('と')}は取り込みません`] : []),
    ...(movedClosings > 0 ? [`決算整理の仕訳${movedClosings}件は12月31日の日付にします`] : []),
  ]
  return `借方と貸方の合計が一致します${notes.length === 0 ? '' : `（${notes.join('、')}）`}`
}

const ASSETS_MATCHED = '減価償却費が元の帳簿と一致します'

// 「中身を確かめる」の表の行。止める理由のある行は「確認」の札と理由（1つの行に理由が2つ以上あれば、全部を並べる）。
// kind は、読み取ったファイルの形（書き出しテキストと仕訳の CSV では、摘要・開始残高・資産管理台帳の行を出さない）
export function importCheckRows(kind: ImportFileKind, report: ImportBookReport): ImportCheckRow[] {
  const stopTexts = new Map<RowKey, string[]>()
  // 決まっていない勘定科目は、件数にまとめる（名前は「帳簿に無い勘定科目」の表に出す）
  const undecided = report.stops.filter((stop) => stop.kind === 'undecidedAccount').length
  if (undecided > 0) stopTexts.set('accounts', [`決まっていない勘定科目が${undecided}件あります`])
  for (const stop of report.stops) {
    if (stop.kind === 'undecidedAccount') continue
    const { row, text } = stopText(kind, stop)
    stopTexts.set(row, [...(stopTexts.get(row) ?? []), text])
  }
  // 当て先が決まっていて、資産・開始残高・伝票まで確かめたか
  const isResolved = !report.stops.some((stop) => stop.kind === 'undecidedAccount' || stop.kind === 'accountRejected' || stop.kind === 'subAccountRejected' || stop.kind === 'closedYear')
  type Fine = { status: ImportCheckRow['status']; text: string | null }
  const row = (key: RowKey, name: string, count: number | null, fine: Fine): ImportCheckRow => {
    const stops = stopTexts.get(key)
    if (stops !== undefined) return { key, name, count, status: 'check', texts: stops }
    return { key, name, count, status: fine.status, texts: fine.text === null ? [] : [fine.text] }
  }
  const notChecked: Fine = { status: 'none', text: null }
  const { subAccounts } = report
  const subAccountsFine: Fine =
    subAccounts === null
      ? notChecked
      : subAccounts.skipped === 0
        ? { status: 'ok', text: 'そのまま取り込みます' }
        : { status: 'ok', text: `${subAccounts.added}件を取り込みます（${subAccounts.skipped}件は、同じ名前の補助科目があるか、登録できないので取り込みません）` }
  const rows: ImportCheckRow[] = [
    row('vouchers', '仕訳', report.counts.vouchers, { status: 'ok', text: vouchersMatchedText(report.counts) }),
    row('accounts', '勘定科目（使っているもの）', report.counts.accounts, { status: 'ok', text: 'すべて対応する勘定科目があります' }),
    row('subAccounts', '補助科目', report.counts.subAccounts, subAccountsFine),
  ]
  if (report.counts.descriptions !== null) {
    const { descriptions } = report
    const fine: Fine =
      descriptions === null
        ? notChecked
        : descriptions.skipped === 0
          ? { status: 'ok', text: 'そのまま取り込みます' }
          : { status: 'ok', text: `${descriptions.added}件を取り込みます（${descriptions.skipped}件は、同じ摘要があるか、登録できない文字なので取り込みません）` }
    rows.push(row('descriptions', '摘要', report.counts.descriptions, fine))
  }
  if (report.counts.openings !== null) rows.push(row('openings', '開始残高', report.counts.openings, isResolved ? { status: 'ok', text: '借方と貸方が一致します' } : notChecked))
  if (report.counts.assets !== null) {
    const { assets } = report
    const fine: Fine =
      assets === null
        ? notChecked
        : assets.notRegistered.length > 0
          ? { status: 'check', text: `登録しない資産が${assets.notRegistered.length}件あります` }
          : report.counts.assets === 0
            ? { status: 'none', text: '資産はありません' }
            : { status: 'ok', text: ASSETS_MATCHED }
    rows.push(row('assets', '資産管理台帳', report.counts.assets, fine))
  }
  rows.push(
    row('comparison', '試算表の合計', null, report.comparison === 'matched' ? { status: 'ok', text: trialBalanceMatchedText(kind === 'tien') } : { status: 'none', text: 'ほかの確認が済むと比べます' }),
  )
  return rows
}
