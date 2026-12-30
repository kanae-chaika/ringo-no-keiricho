// 読み取ったファイル（RingoKeiriTien の .tien・書き出しテキスト、ほかの会計ソフトの仕訳の CSV）と、使う人が決めた当て先から、帳簿に入れる内容を1つにまとめる（Issue 旧#59・旧#60、要件定義.md 7章）。
// 今の2つのファイルを受け取り、置き換える2つのファイルと、画面に出す判定を返す。帳簿には入れない。渡された値は書き換えない。
// 次の順に作る:
//   取り込みを止める条件 → 勘定科目を作る → 補助科目を作る → 当て先を決める → 使っていない補助科目を作る → 資産を分ける → 開始残高 → 伝票 → 資産と減価償却の伝票 → 摘要 → 試算表を比べる
// 止める理由が1つでもあれば、ファイルを返さずに、理由を全部返す（途中で先へ進めなくなったときは、そこまでの理由）。
// 伝票番号・記帳日・訂正と削除の履歴は入れない（開いている帳簿を置き換える所が入れる）。
import { isKanaInput } from '../input'
import type { JournalCsvFormat } from '../io/journalCsv'
import type { TienBook } from '../io/ringoTien'
import {
  buildImportVouchers,
  collectAccountUsage,
  collectOpeningIds,
  compareImportedTrialBalance,
  editAccounts,
  editDescriptions,
  importNameRows,
  importTargetBlockers,
  matchImportedNames,
  numberNewVouchers,
  planImportOpenings,
  showUsedAccounts,
  signedAmount,
} from '../ledger'
import type { AccountEditRejection, AccountLists, ImportBlocker, ImportNameRow, ImportResolution, LedgerFiles, TrialBalanceComparison } from '../ledger'
import { defaultFormLine } from '../model'
import type { CategoryKey, Description, FormLineKey, ImportSource as OriginSource, ImportedJournal, OfficeFile, PendingYearFile, SkippedSource, YearAccount, YearFile } from '../model'
import { editAssets } from './assetEdit'
import { splitImportedAssets } from './importAssets'
import type { NotRegisteredImportedAsset } from './importAssets'

// 読み取ったもの。.tien は帳簿の全部、書き出しテキストと CSV は仕訳だけ。CSV の format は、読んだ形（伝票の origin.source に入る）
export type ImportSource = { type: 'tien'; book: TienBook } | { type: 'text'; journal: ImportedJournal } | { type: 'csv'; format: JournalCsvFormat; journal: ImportedJournal }

// 「帳簿に無い勘定科目」の表で、使う人が決めた当て先
export type ImportAccountChoice =
  // 今ある勘定科目に入れる
  | { type: 'existing'; accountId: string }
  // 新しく作る。formLine は、損益の区分ではキー、貸借対照表の区分では null
  | { type: 'create'; category: CategoryKey; kana: string; formLine: FormLineKey | null }
  // 決まっていない
  | { type: 'undecided' }

// 取り込む名前 → 当て先。表に無い名前（帳簿に同じ名前がある）は入れない
export type ImportChoices = ReadonlyMap<string, ImportAccountChoice>

export type ImportBookContext = {
  // 作る伝票の日時
  at: string
  // 新しい ID を作る。どれも、今ある ID・履歴に残る ID と、この取り込みで先に作った ID と重ならないもの
  newVoucherId: () => string
  newAccountId: (kind: 'account' | 'subAccount') => string
  newAssetId: () => string
  newDescriptionId: () => string
}

// 開始残高の違い（年度の今の値と、取り込む値）。名前は、補助科目なら「勘定科目／補助科目」の2つ
export type ImportOpeningDiff = { accountName: string; subAccountName: string | null; current: number; imported: number }

// 試算表の違い。金額は、開始残高のある取り込み元では終了残高、無い取り込み元では借方と貸方の差（どちらも、勘定科目の貸借の側をプラスとする）
export type ImportBalanceDiff = { accountId: string; accountName: string; source: number; imported: number; difference: number }

// 取り込みを止める理由
export type ImportStop =
  | ImportBlocker
  // 開始残高を前の年に合わせる年度（opening.mode が manual でない）に、開始残高を入れることになる
  | { kind: 'openingFollowsPreviousYear' }
  // 当て先の決まっていない名前
  | { kind: 'undecidedAccount'; name: string }
  // 新しく作れない勘定科目・補助科目（名前・KANA・区分の決まりに合わない）
  | { kind: 'accountRejected'; name: string; reason: AccountEditRejection }
  | { kind: 'subAccountRejected'; accountName: string; name: string; reason: AccountEditRejection }
  // 年度の開始残高が0円でなく、取り込む値と違う（損益の勘定科目に入れることになるときも含む）
  | { kind: 'openingMismatch'; diffs: ImportOpeningDiff[] }
  // 入れられない開始残高（範囲の外）
  | { kind: 'openingRejected'; accountName: string; subAccountName: string | null; reason: AccountEditRejection }
  // 資産のある年度に、資産を登録することになる（伝票ができない取り込みは、伝票の有無では二重の取り込みを止められない）
  | { kind: 'yearHasAssets' }
  // 試算表の金額が、正しく計算できる範囲を超える（差額も正しく出せないので、違いの一覧は持たない）
  | { kind: 'trialBalanceOutOfRange' }
  // 取り込んだあとの試算表が、元の帳簿と違う
  | { kind: 'trialBalanceMismatch'; diffs: ImportBalanceDiff[] }

// 画面に出す判定
export type ImportBookReport = {
  // 読み取ったものの件数。書き出しテキストに無いものは null
  counts: {
    vouchers: number
    // 伝票にしなかった仕訳の、理由ごとの数
    skippedVouchers: Record<SkippedSource['reason'], number>
    // 12月31日の伝票に変わる、元の日付が12月31日でない決算整理の仕訳の数
    movedClosings: number
    // 仕訳・開始残高で使っている勘定科目の名前の数
    accounts: number
    // 作る対象の補助科目の数（仕訳・開始残高で使っている補助科目の名前と、作る対象の使っていない補助科目）
    subAccounts: number
    // 「使用する」の摘要
    descriptions: number | null
    openings: number | null
    assets: number | null
  }
  stops: ImportStop[]
  // 登録しない資産と、全部の資産を登録できるか。.tien でないときと、そこまで進めなかったときは null
  assets: { notRegistered: NotRegisteredImportedAsset[]; isAllMatched: boolean } | null
  // 帳簿に足す摘要と、足さない摘要（同じ文字がある・登録の決まりに合わない）の数。.tien でないときと、そこまで進めなかったときは null
  descriptions: { added: number; skipped: number } | null
  // 取り込む補助科目と、作らない補助科目（同じ名前がある・補助科目の決まりに合わない、使っていないもの）の数。そこまで進めなかったときは null
  subAccounts: { added: number; skipped: number } | null
  // 試算表を比べた結果。ほかの止める理由があって比べなかったときは notCompared
  comparison: 'matched' | 'mismatched' | 'notCompared'
}

export type ImportBookResult = { ok: true; office: OfficeFile; year: PendingYearFile; report: ImportBookReport } | { ok: false; report: ImportBookReport }

function journalOfSource(source: ImportSource): ImportedJournal {
  return source.type === 'tien' ? source.book.journal : source.journal
}

function bookOfSource(source: ImportSource): TienBook | null {
  return source.type === 'tien' ? source.book : null
}

// 伝票の origin.source に入れる値
function originSourceOf(source: ImportSource): OriginSource {
  return source.type === 'csv' ? source.format : 'ringo'
}

// 「帳簿に無い勘定科目」の表の行
export function importNameRowsOf(source: ImportSource, year: Pick<YearFile, 'accounts'>): ImportNameRow[] {
  return importNameRows(journalOfSource(source), bookOfSource(source), year)
}

// .tien の KANA は、入力用の KANA の決まりに合うときだけ使う
function usableKana(kana: string | undefined): string {
  return kana !== undefined && isKanaInput(kana) ? kana : ''
}

// 表の行の、初めに選んでおく当て先。新しく作るときの KANA は .tien のもの、確定申告の欄は区分の初めの値
export function initialImportChoices(rows: readonly ImportNameRow[]): Map<string, ImportAccountChoice> {
  return new Map(
    rows.map((row): [string, ImportAccountChoice] => {
      if (row.initial.type !== 'create') return [row.name, row.initial]
      return [row.name, { type: 'create', category: row.initial.category, kana: usableKana(row.tienAccount?.kana), formLine: defaultFormLine(row.initial.category) }]
    }),
  )
}

// .tien の、仕訳・開始残高で使っていない補助科目のうち、作る対象のもの（要件定義.md 7章。.tien の並びの順）。
// 親は、帳簿に同じ名前のある勘定科目と、「帳簿に無い勘定科目」の表で新しく作ると決めた勘定科目（.tien の同じ名前の勘定科目は、初めのものだけを見る）。
// 「使用する」でないもの・名前が空のものは入れない。今ある別の名前の勘定科目に当てた名前の下のものも入れない
type UnusedSubAccount = { accountName: string; name: string; kana: string }

function unusedSubAccountsToCreate(source: ImportSource, year: Pick<YearFile, 'accounts'>, choices: ImportChoices): UnusedSubAccount[] {
  const book = bookOfSource(source)
  if (book === null) return []
  const journal = journalOfSource(source)
  const usedByAccount = new Map(matchImportedNames(journal, year).map((match) => [match.name, new Set(match.subAccounts.map((sub) => sub.name))]))
  const createdNames = new Set(importNameRows(journal, book, year).filter((row) => choices.get(row.name)?.type === 'create').map((row) => row.name))
  const seen = new Set<string>()
  const found: UnusedSubAccount[] = []
  for (const account of book.accounts) {
    if (account.name === '' || seen.has(account.name)) continue
    seen.add(account.name)
    if (!createdNames.has(account.name) && !year.accounts.some((item) => item.name === account.name)) continue
    const used = usedByAccount.get(account.name)
    for (const sub of account.subAccounts) {
      if (!sub.isActive || sub.name === '' || used?.has(sub.name) === true) continue
      found.push({ accountName: account.name, name: sub.name, kana: usableKana(sub.kana) })
    }
  }
  return found
}

function countsOf(source: ImportSource, year: Pick<YearFile, 'accounts' | 'year'>, choices: ImportChoices): ImportBookReport['counts'] {
  const journal = journalOfSource(source)
  const matches = matchImportedNames(journal, year)
  const book = bookOfSource(source)
  return {
    vouchers: journal.vouchers.length,
    skippedVouchers: {
      nonPositiveNo: journal.skipped.filter((source) => source.reason === 'nonPositiveNo').length,
      zeroAmounts: journal.skipped.filter((source) => source.reason === 'zeroAmounts').length,
    },
    movedClosings: journal.vouchers.filter((voucher) => voucher.closing && voucher.date !== null && voucher.date !== `${year.year}-12-31`).length,
    accounts: matches.length,
    subAccounts: matches.reduce((total, match) => total + match.subAccounts.length, 0) + unusedSubAccountsToCreate(source, year, choices).length,
    descriptions: book === null ? null : book.descriptionGroups.reduce((total, group) => total + group.descriptions.filter((item) => item.isActive).length, 0),
    openings: journal.openings === null ? null : journal.openings.length,
    assets: book === null ? null : book.assets.length,
  }
}

type NameTarget = { accountId: string; subAccounts: Map<string, string> }

// .tien の、その勘定科目の、その補助科目の KANA
function tienSubAccountKana(book: TienBook | null, accountName: string, subAccountName: string): string {
  const account = book?.accounts.find((item) => item.name === accountName)
  return usableKana(account?.subAccounts.find((sub) => sub.name === subAccountName)?.kana)
}

// 試算表の違いの行。一致しない勘定科目を、年度の勘定科目の一覧の順に返す
export function importBalanceDiffs(comparison: TrialBalanceComparison, accounts: readonly YearAccount[]): ImportBalanceDiff[] {
  const accountById = new Map(accounts.map((account) => [account.id, account]))
  return comparison.accounts
    .filter((row) => !row.isMatched)
    .map((row) => {
      const account = accountById.get(row.accountId)
      if (account === undefined) throw new Error(`勘定科目 ${row.accountId} が、年度の勘定科目の一覧に無い`)
      const net = (totals: { debitTotal: number; creditTotal: number }): number => signedAmount(account.side, 'debit', totals.debitTotal) + signedAmount(account.side, 'credit', totals.creditTotal)
      const source = row.source.ending ?? net(row.source)
      const imported = row.source.ending === null ? net(row.imported) : row.imported.ending
      return { accountId: row.accountId, accountName: account.name, source, imported, difference: imported - source }
    })
}

export function buildImportedBook(files: LedgerFiles, source: ImportSource, choices: ImportChoices, context: ImportBookContext): ImportBookResult {
  const journal = journalOfSource(source)
  const book = bookOfSource(source)
  const report: ImportBookReport = { counts: countsOf(source, files.year, choices), stops: [], assets: null, descriptions: null, subAccounts: null, comparison: 'notCompared' }
  const { stops } = report
  const stopped = (): ImportBookResult => ({ ok: false, report })

  // 1. 取り込みを止める条件
  stops.push(...importTargetBlockers(files.year, journal, book === null ? null : { start: book.office.periodStart, end: book.office.periodEnd }))
  // 確定済みの年度は、何も変えられない。先へ進めない
  if (files.year.status === 'closed') return stopped()

  // 2. 勘定科目を作る
  let lists: AccountLists = { office: files.office.accounts, year: files.year.accounts }
  const usage = collectAccountUsage(files.office, files.year)
  // 表の行の当て先（取り込む名前 → 勘定科目の ID）
  const rowTargets = new Map<string, string>()
  let hasUnresolvedName = false
  for (const row of importNameRows(journal, book, files.year)) {
    const choice = choices.get(row.name) ?? { type: 'undecided' as const }
    // 帳簿に無い勘定科目を指す当て先は、決まっていないものとして扱う
    if (choice.type === 'undecided' || (choice.type === 'existing' && !lists.year.some((account) => account.id === choice.accountId))) {
      stops.push({ kind: 'undecidedAccount', name: row.name })
      hasUnresolvedName = true
      continue
    }
    if (choice.type === 'existing') {
      rowTargets.set(row.name, choice.accountId)
      continue
    }
    let createdId: string | null = null
    const edited = editAccounts(
      lists,
      { type: 'addAccount', category: choice.category, name: row.name, kana: choice.kana, opening: 0, formLine: choice.formLine },
      {
        usage,
        isImportedName: true,
        newId: (kind) => {
          createdId = context.newAccountId(kind)
          return createdId
        },
      },
    )
    if (!edited.ok) {
      stops.push({ kind: 'accountRejected', name: row.name, reason: edited.reason })
      hasUnresolvedName = true
      continue
    }
    if (createdId === null) throw new Error(`勘定科目「${row.name}」を作ったのに、ID が無い`)
    lists = { office: edited.office, year: edited.year }
    rowTargets.set(row.name, createdId)
  }

  // 3. 補助科目を作る。4. 当て先を決める
  const targets = new Map<string, NameTarget>()
  for (const match of matchImportedNames(journal, files.year)) {
    const accountId = match.accountId ?? rowTargets.get(match.name)
    // 当て先の決まっていない名前（理由は、上で足している）
    if (accountId === undefined) continue
    const target: NameTarget = { accountId, subAccounts: new Map() }
    targets.set(match.name, target)
    for (const sub of match.subAccounts) {
      const parent = lists.year.find((account) => account.id === accountId)
      if (parent === undefined) throw new Error(`当て先の勘定科目 ${accountId} が、年度の勘定科目の一覧に無い`)
      const existing = parent.subAccounts.find((item) => item.name === sub.name)
      if (existing !== undefined) {
        target.subAccounts.set(sub.name, existing.id)
        continue
      }
      let createdId: string | null = null
      const edited = editAccounts(
        lists,
        { type: 'addSubAccount', accountId, name: sub.name, kana: tienSubAccountKana(book, match.name, sub.name), opening: 0 },
        {
          usage,
          isImportedName: true,
          newId: (kind) => {
            createdId = context.newAccountId(kind)
            return createdId
          },
        },
      )
      if (!edited.ok) {
        stops.push({ kind: 'subAccountRejected', accountName: match.name, name: sub.name, reason: edited.reason })
        hasUnresolvedName = true
        continue
      }
      if (createdId === null) throw new Error(`補助科目「${sub.name}」を作ったのに、ID が無い`)
      lists = { office: edited.office, year: edited.year }
      target.subAccounts.set(sub.name, createdId)
    }
  }
  // 当て先の決まっていない名前があると、開始残高・伝票・資産を作れない
  if (hasUnresolvedName) return stopped()

  // 使っていない補助科目を作る。作れないもの（同じ名前がある・補助科目の決まりに合わない）は、取り込みを止めずに作らない（金額が無いので、試算表は変わらない）
  const subAccountCounts = { added: [...targets.values()].reduce((total, target) => total + target.subAccounts.size, 0), skipped: 0 }
  for (const unused of unusedSubAccountsToCreate(source, files.year, choices)) {
    const parent = lists.year.find((account) => account.name === unused.accountName)
    if (parent === undefined) throw new Error(`補助科目「${unused.name}」の親の勘定科目「${unused.accountName}」が、年度の勘定科目の一覧に無い`)
    const edited = editAccounts(lists, { type: 'addSubAccount', accountId: parent.id, name: unused.name, kana: unused.kana, opening: 0 }, { usage, isImportedName: true, newId: context.newAccountId })
    if (!edited.ok) {
      subAccountCounts.skipped += 1
      continue
    }
    lists = { office: edited.office, year: edited.year }
    subAccountCounts.added += 1
  }
  report.subAccounts = subAccountCounts
  const resolution: ImportResolution = { accounts: targets }
  const withAccounts: YearFile = { ...files.year, accounts: [...lists.year] }

  // 5. 資産を、登録するものと登録しないものに分ける
  const split = book === null ? null : splitImportedAssets(book, journal, withAccounts, resolution)
  if (split !== null) report.assets = { notRegistered: split.notRegistered, isAllMatched: split.isAllMatched }
  if (split !== null && split.registered.length > 0 && files.year.assets.length > 0) stops.push({ kind: 'yearHasAssets' })
  const journalToImport = split === null ? journal : split.journal

  // 6. 開始残高
  const openingPlan = planImportOpenings(withAccounts, journal.openings, resolution)
  if (openingPlan.type === 'unresolved') throw new Error('当て先を全部決めたのに、開始残高に、当て先の決まっていない名前がある')
  const nameOf = (accountId: string, subAccountId: string | null): { accountName: string; subAccountName: string | null } => {
    const account = lists.year.find((item) => item.id === accountId)
    if (account === undefined) throw new Error(`勘定科目 ${accountId} が、年度の勘定科目の一覧に無い`)
    return { accountName: account.name, subAccountName: subAccountId === null ? null : (account.subAccounts.find((sub) => sub.id === subAccountId)?.name ?? null) }
  }
  if (openingPlan.type === 'mismatch') {
    stops.push({ kind: 'openingMismatch', diffs: openingPlan.diffs.map((diff) => ({ ...nameOf(diff.accountId, diff.subAccountId), current: diff.current, imported: diff.imported })) })
  }
  if (openingPlan.type === 'set' && openingPlan.openings.length > 0) {
    // 前の年に合わせる年度に入れると、次に開いたときに、前の年の値へ合わせ直される
    if (files.year.opening.mode !== 'manual') stops.push({ kind: 'openingFollowsPreviousYear' })
    for (const planned of openingPlan.openings) {
      const edited = editAccounts(lists, { type: 'setOpening', id: planned.subAccountId ?? planned.accountId, opening: planned.opening }, { usage, newId: context.newAccountId })
      if (!edited.ok) {
        stops.push({ kind: 'openingRejected', ...nameOf(planned.accountId, planned.subAccountId), reason: edited.reason })
        continue
      }
      lists = { office: edited.office, year: edited.year }
    }
  }
  const withOpenings: YearFile = { ...files.year, accounts: [...lists.year] }

  // 7. 伝票。摘要は変えない。摘要の先頭が式の記号でも、止めずに帳簿に入った伝票にする（要件定義.md 4章「データの取り込みでは止めない」）
  const built = buildImportVouchers(journalToImport, withOpenings, resolution, { at: context.at, newVoucherId: context.newVoucherId, source: originSourceOf(source) })
  if (!built.ok && !stops.some((stop) => stop.kind === 'datesOutsideYear')) throw new Error(`伝票を作れない理由が、止める条件に無い: ${JSON.stringify(built.rejections)}`)
  if (!built.ok || stops.length > 0) return stopped()

  // 8. 登録する資産を足す。減価償却の伝票も、ここでできる（年度に伝票は無いので、できるのは減価償却の伝票だけ）
  let withAssets: YearFile | PendingYearFile = withOpenings
  for (const asset of split?.registered ?? []) {
    const edited = editAssets(withAssets, { type: 'add', ...asset.values }, { at: context.at, newVoucherId: context.newVoucherId, newAssetId: context.newAssetId })
    if (!edited.ok) throw new Error(`登録できると分けた資産「${asset.values.name}」を、登録できない: ${edited.reason}`)
    withAssets = edited.year
  }
  const year: PendingYearFile = { ...withAssets, vouchers: [...built.vouchers, ...withAssets.vouchers] }

  // 9. 摘要。.tien で「使用する」のものだけを足す。同じ文字があるもの・登録の決まりに合わないものは足さない
  let descriptions: readonly Description[] = files.office.descriptions
  if (book !== null) {
    const counted = { added: 0, skipped: 0 }
    for (const item of book.descriptionGroups.flatMap((group) => group.descriptions)) {
      if (!item.isActive) continue
      const edited = editDescriptions(descriptions, { type: 'add', text: item.text, kana: usableKana(item.kana) }, { newId: context.newDescriptionId })
      if (edited.ok) {
        descriptions = edited.descriptions
        counted.added += 1
      } else {
        counted.skipped += 1
      }
    }
    report.descriptions = counted
  }

  // 10. 試算表を、元の帳簿と比べる（元の側は、資産の仕訳を外す前の仕訳）
  const numbered = numberNewVouchers(year.vouchers, year.lastVoucherNo, context.at)
  const comparison = compareImportedTrialBalance(journal, { ...year, vouchers: numbered.vouchers }, resolution)
  if (comparison.isOutOfRange) {
    stops.push({ kind: 'trialBalanceOutOfRange' })
    return stopped()
  }
  if (!comparison.isMatched) {
    report.comparison = 'mismatched'
    stops.push({ kind: 'trialBalanceMismatch', diffs: importBalanceDiffs(comparison, year.accounts) })
    return stopped()
  }
  report.comparison = 'matched'

  // office.json は、勘定科目も摘要も変わらなければ、渡された値をそのまま返す（変わらないファイルを書かないため）
  const isOfficeUnchanged = lists.office === files.office.accounts && descriptions === files.office.descriptions
  const office: OfficeFile = isOfficeUnchanged ? files.office : { ...files.office, accounts: [...lists.office], descriptions: [...descriptions] }
  // 取り込みで使うようになった・開始残高が入った勘定科目の「表示」が外れていれば、付ける
  const accountUsage = { ...collectAccountUsage(office, year), openings: collectOpeningIds(year.accounts) }
  const officeAccounts = showUsedAccounts(office.accounts, accountUsage)
  return {
    ok: true,
    office: officeAccounts === office.accounts ? office : { ...office, accounts: officeAccounts },
    year: { ...year, accounts: showUsedAccounts(year.accounts, accountUsage) },
    report,
  }
}
