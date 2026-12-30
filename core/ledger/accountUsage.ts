// 勘定科目・補助科目が、帳簿のどこかから指されているか（勘定科目の初期データ.md 7章「仕訳で使っている勘定科目・補助科目は、削除できない。「表示」も外せない」）。
// 候補の並びに使う回数（usage.ts の countUsage）は確定した伝票だけを数えるが、ここは入力途中の伝票も入れる
// （入力途中の伝票が指す勘定科目を消すと、その伝票の勘定科目が一覧に無くなるため）。
import type { Account, OfficeFile, YearFile } from '../model'
import type { PendingVoucher, PendingYearFile } from '../model/format'

// 勘定科目の ID と補助科目の ID の集まり。補助科目の ID はファイル全体で重ならない（保存形式.md 3.1）。
type ReferencedIds = { accounts: ReadonlySet<string>; subAccounts: ReadonlySet<string> }

export type AccountUsage = {
  // 伝票（確定したものと入力途中のもの）の行が指すもの
  vouchers: ReferencedIds
  // 伝票のほかに指すもの。消すと、指している側の ID が一覧に無くなり、ファイルが読み込みの検査（core/io）に落ちる。
  // 削除できない理由を場所ごとに出せるよう、場所ごとに集める
  // ブックマークの行（保存形式.md 3.3）
  bookmarks: ReferencedIds
  // カードの引き落とし口座と未払金の補助科目（3.4）、カードの利用（4.4）
  cards: ReferencedIds
  // 按分の割合（3.5・4.5）
  allocations: ReferencedIds
  // 資産の勘定科目（4.6）
  assets: ReferencedIds
}

type Reference = { accountId: string | null; subAccountId: string | null }

function collect(references: readonly (Reference | null)[]): ReferencedIds {
  const accounts = new Set<string>()
  const subAccounts = new Set<string>()
  for (const reference of references) {
    if (reference === null) continue
    if (reference.accountId !== null) accounts.add(reference.accountId)
    if (reference.subAccountId !== null) subAccounts.add(reference.subAccountId)
  }
  return { accounts, subAccounts }
}

function collectVouchers(vouchers: readonly PendingVoucher[]): ReferencedIds {
  return collect(vouchers.flatMap((voucher) => voucher.lines.flatMap((line): (Reference | null)[] => [line.debit, line.credit])))
}

const NO_REFERENCES: ReferencedIds = { accounts: new Set(), subAccounts: new Set() }

// 渡した伝票だけが指すもの（伝票のほかの場所は空）。アプリが作った伝票が使う勘定科目・補助科目だけに、showUsedAccounts で「表示」を付けるときに使う
export function voucherOnlyUsage(vouchers: readonly PendingVoucher[]): AccountUsage {
  return { vouchers: collectVouchers(vouchers), bookmarks: NO_REFERENCES, cards: NO_REFERENCES, allocations: NO_REFERENCES, assets: NO_REFERENCES }
}

// 年度の開始残高が0円でない勘定科目・補助科目（「表示」を外せないもの。要件定義.md 5.8）
export function collectOpeningIds(accounts: YearFile['accounts']): ReferencedIds {
  return {
    accounts: new Set(accounts.filter((account) => account.opening !== 0).map((account) => account.id)),
    subAccounts: new Set(accounts.flatMap((account) => account.subAccounts.filter((sub) => sub.opening !== 0).map((sub) => sub.id))),
  }
}

export function collectAccountUsage(office: OfficeFile, year: YearFile | PendingYearFile): AccountUsage {
  const bookmarkEntries = office.bookmarks.flatMap((bookmark) => bookmark.lines.flatMap((line): (Reference | null)[] => [line.debit, line.credit]))
  const cardReferences = office.cards.flatMap((card): Reference[] =>
    card.payFrom.type === 'book'
      ? [{ accountId: card.payFrom.accountId, subAccountId: card.payFrom.subAccountId }, { accountId: null, subAccountId: card.unpaidSubAccountId }]
      : [],
  )
  const assetReferences = year.assets.map((asset): Reference => ({ accountId: asset.accountId, subAccountId: null }))
  return {
    vouchers: collectVouchers(year.vouchers),
    bookmarks: collect(bookmarkEntries),
    cards: collect([...cardReferences, ...year.cardUses]),
    allocations: collect([...office.allocations, ...year.allocations]),
    assets: collect(assetReferences),
  }
}

// 使っている勘定科目・補助科目の「表示」を付ける（要件定義.md 5.8）。「表示」を外したものを、カードなどの操作でアプリが使ったときに、金額が画面と帳票から見えなくならないようにする。
// 補助科目を使っていれば、その勘定科目にも付ける。変わらないものは渡されたものをそのまま使い、どれも変わらなければ同じ配列を返す。
export function showUsedAccounts<A extends Account>(accounts: A[], usage: Readonly<Record<string, ReferencedIds>>): A[] {
  const places = Object.values(usage)
  const isUsedSub = (id: string): boolean => places.some((place) => place.subAccounts.has(id))
  const shown = accounts.map((account) => {
    const isUsed = places.some((place) => place.accounts.has(account.id)) || account.subAccounts.some((sub) => isUsedSub(sub.id))
    const hasHiddenSub = account.subAccounts.some((sub) => !sub.visible && isUsedSub(sub.id))
    if (!isUsed || (account.visible && !hasHiddenSub)) return account
    return { ...account, visible: true, subAccounts: account.subAccounts.map((sub) => (!sub.visible && isUsedSub(sub.id) ? { ...sub, visible: true } : sub)) }
  })
  return shown.every((account, index) => account === accounts[index]) ? accounts : shown
}
