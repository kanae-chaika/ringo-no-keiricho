// 開いた画面のタブの一覧（要件定義.md 3章「開いた画面のタブ」、docs/design/TabsSplit.html）。保存しない。
// 同じ画面のタブは2つ作らない。並べて表示（旧#61）では、パネルごとに作る。
import { computed, shallowRef } from 'vue'
import type { PageId } from './pages'

export function createScreenTabs(initial: PageId) {
  // 開いた順の並び
  const entries = shallowRef<PageId[]>([initial])

  const pages = computed(() => entries.value)
  // タブが1つだけのときは閉じられない（× を出さない）
  const canClose = computed(() => entries.value.length > 1)

  // 開いていなければ、末尾に足す
  function open(page: PageId): void {
    if (entries.value.includes(page)) return
    entries.value = [...entries.value, page]
  }

  // 閉じたあとに出すタブ。右隣があれば右隣、無ければ左隣
  function neighborOf(page: PageId): PageId | null {
    const index = entries.value.indexOf(page)
    if (index === -1) return null
    return entries.value[index + 1] ?? entries.value[index - 1] ?? null
  }

  // タブが1つだけのときは何もしない
  function close(page: PageId): void {
    if (!canClose.value) return
    entries.value = entries.value.filter((item) => item !== page)
  }

  // 渡した画面のタブだけにする（帳簿を開いたとき）
  function reset(page: PageId): void {
    entries.value = [page]
  }

  return { pages, canClose, open, neighborOf, close, reset }
}

export type ScreenTabs = ReturnType<typeof createScreenTabs>
