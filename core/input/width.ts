// 全角の文字を半角に直す。日付の入力と KANA の検索が、直す文字の範囲だけを変えて使う。
// NFKC は全角の記号や半角カタカナまで変えてしまうので使わない。
// 全角の英数字と「／」は、半角と同じ差（U+FF10 → U+0030 など）で並んでいる。
const FULL_WIDTH_OFFSET = 0xfee0

// pattern は直す全角の文字（g フラグつき）。U+FF01〜U+FF5E の範囲の文字だけを渡す。
export function toHalfWidth(text: string, pattern: RegExp): string {
  return text.replace(pattern, (char) => String.fromCharCode(char.charCodeAt(0) - FULL_WIDTH_OFFSET))
}
