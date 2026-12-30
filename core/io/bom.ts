// CSV の先頭に付ける BOM（U+FEFF）。Excel が UTF-8 と見分けられるようにする（要件定義.md 5.6）。帳簿のファイルには付けない（保存形式.md 2章）。
const BOM = '\uFEFF'

export function withBom(text: string): string {
  return text.startsWith(BOM) ? text : `${BOM}${text}`
}
