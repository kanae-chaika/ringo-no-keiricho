// 取り込むファイル（RingoKeiriTien の .tien・書き出しテキスト）を読んだ結果の形と、読む量の上限。
// 取り込むファイルの中身は信用しない。読めないファイルは、読めた所までを返さずに、理由の種類を1つ返して断る。

// 断る理由の種類
export type ImportRejectionKind =
  // 壊れている（知らない印、表の外の参照、最後の物のあとの余り、文字として読めない文字列など）
  | 'corrupt'
  // 途中で切れている（長さ・数の欄が、残りのバイト数を超える場合を含む）
  | 'truncated'
  // 知らない形（読み方が合わない。推定で読んでいる所の値が合わない場合を含む）
  | 'unknownFormat'
  // 0.7.11 より前の版が保存した形（変換せずに断る）
  | 'olderVersion'
  // 小数を使う帳簿・小数の金額（丸めずに断る）
  | 'decimalAmounts'
  // 上限を超える大きさ（バイト数・行の数・伝票の数・物の数・文字列を指す所ごとのバイト数の合計）
  | 'tooLarge'
  // Shift_JIS として読めない
  | 'invalidEncoding'
  // 書き出しテキストの行の形が合わない
  | 'invalidLine'
  // 金額・日付が範囲の外
  | 'outOfRange'
  // 伝票・開始残高の借方と貸方の合計が違う
  | 'unbalanced'
  // 仕訳の CSV の決算の欄が、読める値（空欄か本決）でない（中間決算など）
  | 'unsupportedClosing'
  // 仕訳の CSV の税額が、0でも空欄でもない（金額が税込か決められない）
  | 'taxAmount'

export type ImportRejection = {
  kind: ImportRejectionKind
  // 書き出しテキストの行番号（1から）。行で決まらないときは null
  line: number | null
  // 日本語の説明
  message: string
}

// 断るときは、読めた所までの中身を持たない
export type ImportReadResult<T> = { ok: true; value: T } | { ok: false; rejection: ImportRejection }

// 読み取りの進み具合。done は total を超えない
export type ImportProgress = { done: number; total: number }

// 区切りごとに進み具合を返しながら読む関数の形。読み終えると、結果を返す
export type ImportSteps<T> = Generator<ImportProgress, ImportReadResult<T>, void>

// 進み具合を見ずに、最後まで読む
export function runToEnd<T>(steps: ImportSteps<T>): ImportReadResult<T> {
  for (;;) {
    const step = steps.next()
    if (step.done === true) return step.value
  }
}

// 取り込むファイルのバイト数の上限（64MiB）
export const MAX_IMPORT_BYTES = 64 * 1024 * 1024

// 伝票の数の上限（RingoKeiriTien の伝票番号の上限と同じ）
export const MAX_IMPORT_VOUCHERS = 99_999

// 書き出しテキストの行の数の上限
export const MAX_TEXT_LINES = 1_000_000

export function rejectImport(kind: ImportRejectionKind, message: string, line: number | null = null): { ok: false; rejection: ImportRejection } {
  return { ok: false, rejection: { kind, line, message } }
}
