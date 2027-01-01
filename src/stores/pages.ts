// アプリの画面とメニューの並び（要件定義.md 3章「メニュー」）。
// 画面の ID は、アプリの設定の「見ていた画面」（保存形式.md 8章）に書く値でもある。
import { isProcedureTarget } from '@core/ledger'
import type { YearFile } from '@core/model'

export type PageId =
  | 'cashbook'
  | 'card'
  | 'transfer'
  | 'allocation'
  | 'journal'
  | 'generalLedger'
  | 'subAccountBalances'
  | 'trialBalance'
  | 'yearlyTrend'
  | 'revisionHistory'
  | 'assets'
  | 'officeName'
  | 'accounts'
  | 'descriptions'
  | 'years'
  | 'import'
  | 'procedures'
  | 'usage'
  // 仕訳を検索。メニューには出さない（ヘッダーのボタンと command + F で開く）
  | 'search'
  // カードの設定。メニューには出さない（カードの画面の「＋」と「カードの設定」から開く。要件定義.md 5.3）
  | 'cardSetting'

// title は、メニューの見出し。いちばん下の「使い方」は見出しを付けない（null）
export type PageGroup = {
  title: string | null
  pages: { id: PageId; name: string }[]
}

export const PAGE_GROUPS: PageGroup[] = [
  {
    title: '入力',
    pages: [
      { id: 'cashbook', name: '出納帳' },
      { id: 'card', name: 'カード' },
      { id: 'transfer', name: '振替伝票' },
      { id: 'allocation', name: '按分一括' },
    ],
  },
  {
    title: '帳票',
    pages: [
      { id: 'journal', name: '仕訳日記帳' },
      { id: 'generalLedger', name: '総勘定元帳・補助元帳' },
      { id: 'subAccountBalances', name: '補助残高一覧表' },
      { id: 'trialBalance', name: '合計残高試算表' },
      { id: 'yearlyTrend', name: '年間推移試算表' },
      { id: 'revisionHistory', name: '訂正・削除の履歴' },
    ],
  },
  {
    title: '資産',
    pages: [{ id: 'assets', name: '資産管理台帳' }],
  },
  {
    title: '設定',
    pages: [
      { id: 'officeName', name: '事業所の名前' },
      { id: 'accounts', name: '勘定科目・補助科目' },
      { id: 'descriptions', name: '摘要' },
      { id: 'years', name: '繰越・確定' },
      { id: 'import', name: 'データの取り込み' },
      { id: 'procedures', name: '事務手続の書類' },
    ],
  },
  {
    title: null,
    pages: [{ id: 'usage', name: '使い方' }],
  },
]

// 帳簿を開いたときに出す画面（開いた画面のタブは、この画面のタブ1つにする）
export const DEFAULT_PAGE: PageId = 'cashbook'

const PAGE_IDS = new Set<string>(PAGE_GROUPS.flatMap((group) => group.pages.map((page) => page.id)))

// メニューの画面の名前（印刷の画面の「‹」の「…へ戻る」）
export function pageNameOf(id: PageId): string {
  const page = PAGE_GROUPS.flatMap((group) => group.pages).find((item) => item.id === id)
  if (page === undefined) throw new Error(`メニューに無い画面: ${id}`)
  return page.name
}

// 開いた画面のタブの名前。メニューに無い画面は、画面の題名にする
export function screenNameOf(id: PageId): string {
  if (id === 'search') return '仕訳を検索'
  return pageNameOf(id)
}

// メニューと開いた画面のタブで「今いる画面」にする画面。カードの設定は、「カード」を今いる画面にする（docs/design/CardSetting.dc.html）。
// カードの設定のタブは作らず、「カード」のタブの中で開く（要件定義.md 3章「開いた画面のタブ」）
export function menuPageOf(id: PageId): PageId {
  return id === 'cardSetting' ? 'card' : id
}

// 設定から読んだ値が、知っている画面の ID か
export function isPageId(value: string | null): value is PageId {
  return value !== null && PAGE_IDS.has(value)
}

// 開いている帳簿の年度で、メニューに出し、開ける画面か。事務手続の書類は、白色申告の年度では出さない（要件定義.md 5.11）
export function isPageShown(page: PageId, year: Pick<YearFile, 'filing'>): boolean {
  return page !== 'procedures' || isProcedureTarget(year)
}

export function canOpenInPane(page: PageId): boolean {
  return !['officeName', 'years', 'import', 'procedures', 'usage'].includes(page)
}

export const PANE_GROUPS = PAGE_GROUPS.map(group => ({
  ...group,
  pages: group.pages.filter(page => canOpenInPane(page.id)),
})).filter(group => group.pages.length > 0)
