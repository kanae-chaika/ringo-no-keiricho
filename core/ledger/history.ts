// 開いている帳簿を置き換えるときの、伝票番号・記帳日・訂正と削除の履歴（保存形式.md 4.1・4.3・4.7、要件定義.md 4章・5.10）。
// 置き換える前の帳簿と、置き換えようとする内容を比べて、置き換えたあとの帳簿を作る。
// 変更前と変更後を比べて履歴を書くのは、開いている帳簿を置き換える所（src/stores）がこの関数を呼ぶ1か所だけにする（4.7）。
import type {
  HistoryCause,
  HistoryEntry,
  PendingVoucher,
  PendingYearFile,
  DraftVoucherEntry,
  Voucher,
  VoucherEntry,
  VoucherKind,
  VoucherSnapshot,
  YearAccount,
  YearFile,
  YearSubAccount,
} from '../model'
import { isSameLineContent, isSameSnapshotContent, isSameVoucherContent } from './voucherContent'

// 伝票の訂正を、伝票ごとに1件で書くか（voucher）、変わった行ごとに1件ずつ書くか（line）。
// line は、補助科目の無い行を補助科目に入れたとき（要件定義.md 5.1「補助科目の無い行」。行ごとに訂正の履歴に残す）
export type VoucherEditUnit = 'voucher' | 'line'

export type CommitContext = {
  // 操作した日時
  at: string
  // 操作した端末の ID
  by: string
  cause: HistoryCause
  voucherEditUnit: VoucherEditUnit
  // 1回で2件以上の履歴を書くときに、まとめる印（batch）を作る
  newBatchId: () => string
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

// 履歴の1件のうち、何をどう変えたか（target・action・id・no・before・after）
type HistoryChange = DistributiveOmit<HistoryEntry, 'seq' | 'at' | 'by' | 'cause' | 'batch'>

type Numbering = { no: number | null; enteredAt: string | null }

// 科目・補助科目の ID から、その時点の名前を引く表
type AccountNames = { accounts: ReadonlyMap<string, string>; subAccounts: ReadonlyMap<string, string> }

function accountNamesOf(accounts: readonly YearAccount[]): AccountNames {
  return {
    accounts: new Map(accounts.map((account) => [account.id, account.name])),
    subAccounts: new Map(accounts.flatMap((account) => account.subAccounts.map((sub) => [sub.id, sub.name] as const))),
  }
}

// 行の借方・貸方の名前を、その時点の科目の一覧から書き直す（保存のときの書き直し core/io/write.ts と同じ決まり）。
// 一覧に無い ID の名前は、行が持っている名前のまま残す。
// 科目が null で補助科目だけ入っている欄は、年度の全部の補助科目から名前を探す。
function renameSnapshotEntry<E extends VoucherEntry | DraftVoucherEntry>(entry: E | null, names: AccountNames): E | null {
  if (entry === null) return entry
  const subAccountName = entry.subAccountId === null ? null : (names.subAccounts.get(entry.subAccountId) ?? entry.subAccountName)
  if (entry.accountId === null) return { ...entry, subAccountName }
  return { ...entry, accountName: names.accounts.get(entry.accountId) ?? entry.accountName, subAccountName }
}

// 履歴の before・after に入る伝票の中身（4.7 の表）。
// 行の名前は、その時点（before は置き換える前、after は置き換えたあと）の科目の名前にし、書いたあとは書き直さない。
function snapshotOf(voucher: Voucher, names: AccountNames): VoucherSnapshot {
  const { date, closing, draft, enteredAt, businessPercent } = voucher
  const lines = voucher.lines.map((line: VoucherSnapshot['lines'][number]) => ({
    ...line,
    debit: renameSnapshotEntry(line.debit, names),
    credit: renameSnapshotEntry(line.credit, names),
  }))
  return { date, closing, draft, enteredAt, businessPercent, lines }
}

// 帳簿に入ったことのある伝票の番号。入ったことのある伝票は、入力途中に戻っても番号を持つ。
function enteredNo(voucher: Voucher): number {
  if (voucher.no === null) throw new Error(`帳簿に入った伝票 ${voucher.id} に番号がない`)
  return voucher.no
}

// 消えている伝票の、いちばん新しい履歴に残っている番号と記帳日。履歴に無ければ undefined。
function numberingInHistory(history: readonly HistoryEntry[], voucherId: string): Numbering | undefined {
  for (let index = history.length - 1; index >= 0; index--) {
    const entry = history[index]
    if (entry.target !== 'voucher' || entry.id !== voucherId) continue
    const snapshot = entry.after ?? entry.before
    if (snapshot === null) throw new Error(`伝票 ${voucherId} の履歴（seq ${entry.seq}）に中身がない`)
    return { no: entry.no, enteredAt: snapshot.enteredAt }
  }
  return undefined
}

// 番号と記帳日は、帳簿に初めて入ったときのものを残す（4.7「no と enteredAt はそのまま残す」）。
// 置き換える内容（取り消し・やり直しで戻す写しなど）が持っていなければ、置き換える前の同じ伝票か、履歴から引き継ぐ。
function inheritNumbering(voucher: PendingVoucher, before: YearFile, beforeById: ReadonlyMap<string, Voucher>): PendingVoucher {
  if (voucher.no !== null && voucher.enteredAt !== null) return voucher
  const source = beforeById.get(voucher.id) ?? numberingInHistory(before.history, voucher.id)
  if (source === undefined) return voucher
  return { ...voucher, no: voucher.no ?? source.no, enteredAt: voucher.enteredAt ?? source.enteredAt } as PendingVoucher
}

type NumberedVouchers = { vouchers: Voucher[]; lastVoucherNo: number; newlyEnteredIds: ReadonlySet<string> }

// 帳簿に初めて入る（確定していて、番号も記帳日もまだ無い）伝票に、lastVoucherNo の次の番号と、今の日時を入れる（4.1・4.3）。
// 入力途中の伝票には付けない。
export function numberNewVouchers(vouchers: readonly PendingVoucher[], lastVoucherNo: number, at: string): NumberedVouchers {
  let last = lastVoucherNo
  const newlyEnteredIds = new Set<string>()
  const numbered = vouchers.map((voucher): Voucher => {
    if (voucher.draft) return voucher
    if (voucher.no !== null && voucher.enteredAt !== null) {
      // lastVoucherNo より大きい番号を入れると、保存した帳簿が読み込みの検査（core/io）に落ちて開けなくなる（プログラムの誤り）
      if (voucher.no > lastVoucherNo) throw new Error(`伝票 ${voucher.id} の番号 ${voucher.no} が、最後に使った番号 ${lastVoucherNo} より大きい`)
      // 変わらない伝票は作り直さない（取り消しの写しが、同じ伝票を何重にも持たないようにするため）
      return voucher as Voucher
    }
    if (voucher.no !== null || voucher.enteredAt !== null) throw new Error(`伝票 ${voucher.id} の番号と記帳日の片方だけがある`)
    last += 1
    newlyEnteredIds.add(voucher.id)
    return { ...voucher, no: last, enteredAt: at }
  })
  return { vouchers: numbered, lastVoucherNo: last, newlyEnteredIds }
}

// 番号を持つ伝票（入力途中も含む）の番号が重なると、保存した帳簿が読み込みの検査（core/io）に落ちて開けなくなるので、例外にする。
// 引き継いだ番号（inheritNumbering）が、置き換える内容のほかの伝票の番号と同じになったときに起きる
function assertUniqueVoucherNos(vouchers: readonly Voucher[]): void {
  const used = new Set<number>()
  for (const voucher of vouchers) {
    if (voucher.no === null) continue
    if (used.has(voucher.no)) throw new Error(`伝票番号 ${voucher.no} が、ほかの伝票と重なる`)
    used.add(voucher.no)
  }
}

// 番号を付けるときの基準（最後に使った番号）。置き換える前の帳簿の値を使い、減らさない（4.1）。
// バックアップに戻すときだけは、バックアップの値が大きければそちらを使う（保存形式.md 6章）。
// 年度のファイルが古いものと入れ替わったあとでも、新しいバックアップに戻せるようにするため
function lastVoucherNoBase(before: YearFile, proposed: PendingYearFile, cause: HistoryCause): number {
  return cause === 'restoreBackup' ? Math.max(before.lastVoucherNo, proposed.lastVoucherNo) : before.lastVoucherNo
}

// 伝票を消すと、訂正・削除の履歴に残るか（4.7）。一度でも帳簿に入った伝票（記帳日を持つ伝票）だけが残る。
// 画面は、残る削除のときに確認の窓を出す（要件定義.md 4章）。
export function isRecordedVoucherDeletion(voucher: Pick<PendingVoucher, 'enteredAt'>): boolean {
  return voucher.enteredAt !== null
}

function hasOpening(item: YearAccount | YearSubAccount): boolean {
  return item.opening !== 0
}

// 勘定科目・補助科目を消すと、開始残高の変更が訂正・削除の履歴に残るか（4.7）。開始残高が0円でないものだけが残る。
// 勘定科目を消すと補助科目もいっしょに消えるので、補助科目の開始残高も見る（足して0円でも、補助科目ごとに残る）。
// 画面は、残る削除のときに確認の窓を出す（要件定義.md 4章）。
export function isRecordedAccountDeletion(item: YearAccount | YearSubAccount): boolean {
  const removed = 'subAccounts' in item ? [item, ...item.subAccounts] : [item]
  return removed.some(hasOpening)
}

// 行だけが変わった伝票の訂正を、変わった行ごとに1件ずつ作る。各件の before・after は伝票の全部の行で、行の順に1行ずつ変えていく
// （1件目の after が2件目の before になり、最後の件の after が置き換えたあとの伝票になる）。
// 日付・行の数など、行のほかが変わった伝票は、行ごとに分けられないので例外にする（プログラムの誤り）
function lineEditChanges(old: Voucher, next: Voucher, beforeNames: AccountNames, afterNames: AccountNames): HistoryChange[] {
  const first = snapshotOf(old, beforeNames)
  const last = snapshotOf(next, afterNames)
  if (first.lines.length !== last.lines.length || !isSameSnapshotContent({ ...first, lines: last.lines }, last)) {
    throw new Error(`伝票 ${old.id} は行のほかも変わっているので、行ごとの訂正に分けられない`)
  }
  const changedIndexes = last.lines.flatMap((line, index) => (isSameLineContent(first.lines[index], line) ? [] : [index]))
  const changes: HistoryChange[] = []
  let current = first
  changedIndexes.forEach((changedIndex, order) => {
    const doneIndexes = new Set(changedIndexes.slice(0, order + 1))
    // 変わらない行と、ここまでに変えた行は置き換えたあとの行、まだ変えていない行は置き換える前の行
    const lines = last.lines.map((line, index) => (doneIndexes.has(index) || !changedIndexes.includes(index) ? line : first.lines[index]))
    const after: VoucherSnapshot = { ...last, lines }
    changes.push({ target: 'voucher', action: 'edit', id: old.id, no: enteredNo(next), before: current, after })
    current = after
  })
  return changes
}

// 伝票の訂正・削除・消した伝票が戻ったこと（4.7）。
// 一度も帳簿に入っていない伝票の書き直しと削除、新しく入った伝票、中身が変わっていない伝票は書かない。
// 置き換える前は一度も帳簿に入っていない伝票が、帳簿に入っていた内容で戻ったとき（バックアップに戻すときなど）は、消した伝票が戻ったこととして書く。
// 訂正は、voucherEditUnit が line なら変わった行ごとに1件ずつ、voucher なら伝票ごとに1件書く。
function voucherChanges(before: YearFile, proposed: PendingYearFile, numbered: NumberedVouchers, voucherEditUnit: VoucherEditUnit): HistoryChange[] {
  const beforeNames = accountNamesOf(before.accounts)
  const afterNames = accountNamesOf(proposed.accounts)
  const afterById = new Map(numbered.vouchers.map((voucher) => [voucher.id, voucher]))
  const recordedBeforeIds = new Set(before.vouchers.filter(isRecordedVoucherDeletion).map((voucher) => voucher.id))
  const changes: HistoryChange[] = []
  for (const old of before.vouchers) {
    // 消しても履歴に残らない伝票（一度も帳簿に入っていない伝票）は、書き直しても書かない
    if (!isRecordedVoucherDeletion(old)) continue
    const next = afterById.get(old.id)
    if (next === undefined) {
      changes.push({ target: 'voucher', action: 'delete', id: old.id, no: enteredNo(old), before: snapshotOf(old, beforeNames), after: null })
    } else if (isSameVoucherContent(old, next)) {
      continue
    } else if (voucherEditUnit === 'line') {
      changes.push(...lineEditChanges(old, next, beforeNames, afterNames))
    } else {
      changes.push({ target: 'voucher', action: 'edit', id: old.id, no: enteredNo(next), before: snapshotOf(old, beforeNames), after: snapshotOf(next, afterNames) })
    }
  }
  for (const next of numbered.vouchers) {
    if (recordedBeforeIds.has(next.id) || next.enteredAt === null || numbered.newlyEnteredIds.has(next.id)) continue
    changes.push({ target: 'voucher', action: 'restore', id: next.id, no: enteredNo(next), before: null, after: snapshotOf(next, afterNames) })
  }
  return changes
}

// 勘定科目・補助科目の名前と開始残高（4.7）。KANA・並び順・「表示」は比べない（要件定義.md 5.10）。
function nameAndOpeningChanges(id: string, old: YearAccount | YearSubAccount, next: YearAccount | YearSubAccount): HistoryChange[] {
  const changes: HistoryChange[] = []
  if (old.name !== next.name) {
    changes.push({ target: 'account', action: 'edit', id, no: null, before: { name: old.name }, after: { name: next.name } })
  }
  if (old.opening !== next.opening) {
    changes.push({
      target: 'opening',
      action: 'edit',
      id,
      no: null,
      before: { name: old.name, opening: old.opening },
      after: { name: next.name, opening: next.opening },
    })
  }
  return changes
}

// 片方にしか無い勘定科目・補助科目（足した・消した・取り消しとやり直しで戻した）は、無い側の開始残高を0円として比べる（4.7）。
// 名前は、ある側の名前を両方に書く。開始残高が0円なら、変わっていないので書かない。
function oneSidedOpeningChanges(id: string, existing: YearAccount | YearSubAccount, isAdded: boolean): HistoryChange[] {
  if (!hasOpening(existing)) return []
  const present = { name: existing.name, opening: existing.opening }
  const absent = { name: existing.name, opening: 0 }
  return [{ target: 'opening', action: 'edit', id, no: null, before: isAdded ? absent : present, after: isAdded ? present : absent }]
}

// 勘定科目と、その補助科目を、一覧の順に1列に並べる。補助科目の ID はファイル全体で重ならない。
function flattenAccounts(accounts: readonly YearAccount[]): (YearAccount | YearSubAccount)[] {
  return accounts.flatMap((account) => [account, ...account.subAccounts])
}

// 置き換える前と後の勘定科目・補助科目を、ID で突き合わせて比べる。
function accountChanges(before: YearFile, proposed: PendingYearFile): HistoryChange[] {
  const oldItems = flattenAccounts(before.accounts)
  const nextItems = flattenAccounts(proposed.accounts)
  const oldById = new Map(oldItems.map((item) => [item.id, item]))
  const nextIds = new Set(nextItems.map((item) => item.id))
  const keptOrAdded = nextItems.flatMap((item) => {
    const old = oldById.get(item.id)
    return old === undefined ? oneSidedOpeningChanges(item.id, item, true) : nameAndOpeningChanges(item.id, old, item)
  })
  const removed = oldItems.filter((item) => !nextIds.has(item.id)).flatMap((item) => oneSidedOpeningChanges(item.id, item, false))
  return [...keptOrAdded, ...removed]
}

// 年度の確定と、確定の解除（4.7）
function yearChanges(before: YearFile, proposed: PendingYearFile): HistoryChange[] {
  if (before.status === proposed.status) return []
  const action = proposed.status === 'closed' ? 'close' : 'reopen'
  return [{ target: 'year', action, id: null, no: null, before: null, after: null }]
}

// アプリが作る伝票の kind（按分一括の伝票、カードの利用・引き落としの伝票、減価償却の伝票）。画面の操作で変わっても、利用者が伝票を直したのではない
const AUTO_VOUCHER_KINDS: ReadonlySet<VoucherKind> = new Set<VoucherKind>(['allocation', 'cardUse', 'cardPayment', 'depreciation'])

// アプリが作る伝票の ID。置き換える前と後の両方から集める（消えた伝票も入れるため）
function autoVoucherIdsOf(before: readonly Voucher[], after: readonly Voucher[]): ReadonlySet<string> {
  return new Set([...before, ...after].filter((voucher) => AUTO_VOUCHER_KINDS.has(voucher.kind)).map((voucher) => voucher.id))
}

// 画面の操作（年度の確定、カードの画面・カードの設定）でアプリが訂正・削除した伝票か。その分だけ、方法を「自動」にする（4.7 の cause の表）。
// 取り消し・バックアップに戻すなどで変わった分は、その操作の方法のまま残す
function isAutoVoucherChange(change: HistoryChange, cause: HistoryCause, autoVoucherIds: ReadonlySet<string>): boolean {
  return cause === 'input' && change.target === 'voucher' && autoVoucherIds.has(change.id)
}

// 置き換えのたびに変わるので、確定の解除かどうかの見分けに使わない項目
const KEYS_CHANGED_BY_REOPEN: ReadonlySet<string> = new Set(['status', 'closedAt', 'revision', 'savedAt', 'savedBy'])

// 確定済みの年度への置き換えが、確定の解除だけか。ほかの項目は、置き換える前の値そのもの（同じもの）であること。
// 取り消し・やり直しが渡す前の時点の写しは、伝票や履歴が別のものなので、解除とはみなさない。
function isReopenOnly(before: YearFile, proposed: PendingYearFile): boolean {
  if (proposed.status !== 'open' || proposed.closedAt !== null) return false
  const beforeValues: Record<string, unknown> = before
  const proposedValues: Record<string, unknown> = proposed
  const keys = new Set([...Object.keys(beforeValues), ...Object.keys(proposedValues)])
  return [...keys].every((key) => KEYS_CHANGED_BY_REOPEN.has(key) || beforeValues[key] === proposedValues[key])
}

// 置き換えたあとの年度のファイル。lastVoucherNo と history は、置き換える内容の値を使わず、置き換える前の帳簿の値に足す
// （取り消し・やり直しで前の時点の写しに戻しても、履歴と番号を巻き戻さない。要件定義.md 5.10）。
// バックアップに戻すときの lastVoucherNo は、置き換える前の値とバックアップの値の大きい方にする（lastVoucherNoBase）。
// 渡された値は書き換えない。確定済みの年度への、確定の解除のほかの置き換えと、伝票番号が重なる置き換えは、例外にする。
export function commitYearChange(before: YearFile, proposed: PendingYearFile, context: CommitContext): YearFile {
  // 確定した年度は、確定を解除するまで変えられない（要件定義.md 6章）。画面と store が止め損ねた変更も、ここで止める
  if (before.status === 'closed' && !isReopenOnly(before, proposed)) throw new Error('確定済みの年度は変えられない（先に確定を解除する）')
  const beforeById = new Map(before.vouchers.map((voucher) => [voucher.id, voucher]))
  const inherited = proposed.vouchers.map((voucher) => inheritNumbering(voucher, before, beforeById))
  const numbered = numberNewVouchers(inherited, lastVoucherNoBase(before, proposed, context.cause), context.at)
  assertUniqueVoucherNos(numbered.vouchers)

  const changes = [...voucherChanges(before, proposed, numbered, context.voucherEditUnit),...accountChanges(before, proposed), ...yearChanges(before, proposed)]
  const batch = changes.length >= 2 ? context.newBatchId() : null
  const autoVoucherIds = autoVoucherIdsOf(before.vouchers, numbered.vouchers)
  const added = changes.map((change, index) => {
    const cause = isAutoVoucherChange(change, context.cause, autoVoucherIds) ? 'auto' : context.cause
    // キーの並びは 4.7 の例と同じにする（seq・at・by・target・action・cause・batch・id・no・before・after）
    const head = { seq: before.history.length + index + 1, at: context.at, by: context.by, target: change.target, action: change.action, cause, batch }
    return { ...head, ...change } as HistoryEntry
  })
  return { ...proposed, vouchers: numbered.vouchers, lastVoucherNo: numbered.lastVoucherNo, history: [...before.history, ...added] }
}
