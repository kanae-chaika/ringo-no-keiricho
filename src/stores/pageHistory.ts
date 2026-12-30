// 画面の移動の履歴。ヘッダーの「戻る」「進む」が使う（ブラウザの history は使わない）。
import { computed, shallowRef } from 'vue'
import type { PageId } from './pages'

export function createPageHistory(initial: PageId) {
  const entries = shallowRef<PageId[]>([initial])
  const index = shallowRef(0)

  const current = computed(() => entries.value[index.value])
  const canGoBack = computed(() => index.value > 0)
  const canGoForward = computed(() => index.value < entries.value.length - 1)

  // 画面を移る。今いる画面のときは何もしない。戻ったあとに移ると、先の履歴は消す。移ったら true。
  function navigate(page: PageId): boolean {
    if (page === current.value) return false
    entries.value = [...entries.value.slice(0, index.value + 1), page]
    index.value = entries.value.length - 1
    return true
  }

  // 移ったら true
  function goBack(): boolean {
    if (!canGoBack.value) return false
    index.value -= 1
    return true
  }

  // 移ったら true
  function goForward(): boolean {
    if (!canGoForward.value) return false
    index.value += 1
    return true
  }

  // 今の位置までで、条件に合う画面のうち、いちばん後に出した画面。無ければ null
  function findLatest(matches: (page: PageId) => boolean): PageId | null {
    return entries.value.slice(0, index.value + 1).filter(matches).at(-1) ?? null
  }

  // 渡した画面だけの履歴にする（別の帳簿を開いたとき）
  function reset(page: PageId): void {
    entries.value = [page]
    index.value = 0
  }

  function snapshot() {
    return { entries: entries.value.slice(), index: index.value }
  }

  function restore(state: ReturnType<typeof snapshot>): void {
    entries.value = state.entries.slice()
    index.value = state.index
  }

  return { snapshot, restore, current, canGoBack, canGoForward, navigate, findLatest, goBack, goForward, reset }
}

export type PageHistory = ReturnType<typeof createPageHistory>
