// 画面の ID を、メニューの画面の名前（要件定義.md 3章）から引く。
// 既存のテストが使う support.ts とは別のファイルにする（画面の定義を import しないテストに響かせないため）。
import { PAGE_GROUPS } from '../../src/stores/pages'
import type { PageId } from '../../src/stores/pages'

export function pageIdOf(name: string): PageId {
  const page = PAGE_GROUPS.flatMap((group) => group.pages).find((item) => item.name === name)
  if (page === undefined) throw new Error(`メニューにない画面: ${name}`)
  return page.id
}
