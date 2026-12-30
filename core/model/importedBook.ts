// 取り込んだ仕訳を、帳簿の形にする前の形（要件定義.md 7章）。
// RingoKeiriTien の帳簿ファイル（.tien）・書き出しテキストと、ほかの会計ソフトの CSV（旧#60）で同じ形を使う。
// 勘定科目・補助科目・事業部は、取り込み元の名前のまま持つ（帳簿の勘定科目との突き合わせは core/ledger がする）。
import type { Side } from './chart'

// 仕訳の行の借方・貸方
export type ImportedEntry = {
  accountName: string
  // 補助科目を付けていなければ null
  subAccountName: string | null
  // 事業部の元の名前。読むだけで、帳簿には入れない。事業部を付けていなければ null
  division: string | null
  // 金額（整数、円）。1以上
  amount: number
}

// 仕訳の行。行が2つ以上ある伝票では、片側だけの行がある（無い側は null）
export type ImportedLine = {
  // 取り込み元の位置（書き出しテキストと CSV ではファイルの行番号、.tien では仕訳の配列の何番目か。どれも1から。CSV は見出しの行も数える）
  sourceLine: number
  debit: ImportedEntry | null
  credit: ImportedEntry | null
  text: string
}

// 伝票。sourceLine は1行目の sourceLine
export type ImportedVoucher = {
  sourceLine: number
  // 決算整理の伝票か
  closing: boolean
  // "2025-01-08" の形の日付。RingoKeiriTien の決算整理の伝票は日付を持たない（null）。CSV の決算整理の伝票は、CSV の日付を持つ（年度の外かを確かめるため）
  date: string | null
  lines: ImportedLine[]
}

// 開始残高。金額は、side の側をプラスとする
export type ImportedOpening = {
  accountName: string
  // 勘定科目全体の開始残高なら null（補助科目の分を含む）
  subAccountName: string | null
  side: Side
  amount: number
}

// 伝票にしなかった仕訳と、その理由
//   nonPositiveNo: 伝票番号が0以下（定型伝票など。RingoKeiriTien の集計も飛ばす）
//   zeroAmounts: 借方も貸方も0円
export type SkippedSource = {
  sourceLine: number
  reason: 'nonPositiveNo' | 'zeroAmounts'
}

// 読み取った仕訳の全部
export type ImportedJournal = {
  vouchers: ImportedVoucher[]
  // 開始残高。開始残高の入っていない取り込み元（書き出しテキスト・CSV）では null
  openings: ImportedOpening[] | null
  skipped: SkippedSource[]
}
