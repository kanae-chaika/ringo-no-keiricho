// 2次元の値から CSV の文字列を作る。
// 行の区切りと BOM の有無は、書き出す画面が決めて渡す。列・文字コード・保存する場所は、ここでは扱わない。

export type CsvFormat = {
  lineBreak: '\r\n' | '\n'
  // UTF-8 の BOM を、文字列の先頭に付けるか
  hasBom: boolean
}

const BOM = '\uFEFF'

// 区切りと読み違える文字を含む値だけを、二重引用符で囲む。
function csvField(value: string | number): string {
  const text = String(value)
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

// 行の区切りは、最後の行の終わりにも付ける。値の中の改行は変えない。
export function buildCsv(rows: readonly (readonly (string | number)[])[], format: CsvFormat): string {
  const body = rows.map((row) => row.map(csvField).join(',') + format.lineBreak).join('')
  return format.hasBom ? BOM + body : body
}

// CSV の日付（要件定義.md 5.6「CSV の書き出し」）。保存形式の日付（YYYY-MM-DD）を、いつも年を付けて YYYY/MM/DD にする。
export function formatCsvDate(date: string): string {
  return date.replaceAll('-', '/')
}
