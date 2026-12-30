// 読み込み・検査・書き出しの失敗の形（order「2. 読み込み」）。
// 画面が種類で出し分けられるよう、種類は決まった値の一覧にする。

const FILE_ISSUE_KINDS = [
  // JSON として読めない
  'invalidJson',
  // format が無い、またはその関数の形式と違う
  'wrongFormat',
  // version がアプリの知っている版より新しい（新しいアプリが要る）
  'newerVersion',
  'missingKey',
  // 型が合わない（null を許さない項目の null を含む）
  'wrongType',
  // 決まった値のどれでもない
  'invalidValue',
  // 数の範囲の外
  'outOfRange',
  'invalidDate',
  'invalidDateTime',
  'duplicateId',
  'duplicateName',
  // 名前が30文字を超える（勘定科目の初期データ.md 7章）
  'nameTooLong',
  'duplicateNo',
  'unknownAccount',
  'unknownSubAccount',
  // カードの unpaidSubAccountId が、未払金の科目の補助科目でない
  'notUnpaidSubAccount',
  // 損益の科目・補助科目の開始残高が 0 でない
  'nonZeroOpening',
  // 確定した伝票で、日付・科目の ID・金額のどれかが null
  'missingValue',
  // 確定した伝票で、行が0件
  'noLines',
  // 確定した伝票で、借方も貸方も無い行
  'emptyLine',
  // 確定した伝票で、借方と貸方の合計が違う
  'unbalanced',
  // 出納帳の伝票が、行1つ・借方と貸方の両方ありの形でない
  'cashbookShape',
  // origin の形が kind に合わない
  'originMismatch',
  // 確定した伝票の日付が、その年でない
  'dateOutOfYear',
  // 決算整理の伝票の日付が、その年の12月31日でない
  'closingDateMismatch',
  // null であるべき項目に値がある（帳簿にない口座のカードの締め日など、伝票の行で ID が null の欄の名前）
  'mustBeNull',
  // status が closed なのに closedAt が null
  'missingClosedAt',
] as const

export type FileIssueKind = (typeof FILE_ISSUE_KINDS)[number]

export type FileIssue = {
  kind: FileIssueKind
  // 例: vouchers[3].lines[0].debit.amount。ファイル全体は空文字。
  path: string
  // 日本語の説明
  message: string
}

export type IoResult<T> = { ok: true; value: T } | { ok: false; issues: FileIssue[] }

export function addIssue(issues: FileIssue[], kind: FileIssueKind, path: string, message: string): void {
  issues.push({ kind, path, message })
}
