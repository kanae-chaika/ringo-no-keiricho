// 先頭が式の記号になっている文字列（要件定義.md 4章「確定と間違い」・5.8）。
// CSV を Excel で開いたときに式として読まれないよう、摘要と、勘定科目・補助科目の名前の入力で止める。
// 帳簿にある値と、読み込み・取り込みでは使わない（帳簿にある値は変えず、次に修正するときに止める）。

// 止める記号。@ は止めない（Issue 旧#35）。
const FORMULA_SYMBOLS: readonly string[] = ['=', '+', '-', '＝', '＋', '－', '−']

// 先頭の文字が止める記号なら、その記号を返す。ほかは null。
// 先頭の空白は除かずに、1文字目だけを見る（2文字目より後の記号は止めない）。
export function leadingFormulaSymbol(text: string): string | null {
  const first = text.charAt(0)
  return FORMULA_SYMBOLS.includes(first) ? first : null
}
