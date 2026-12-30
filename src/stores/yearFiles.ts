// 開いている帳簿のほかの年度のファイル（年度の一覧・同じ年度のフォルダの修正版）を読む。読むだけで、書かない。
// ファイルの読み取りは LedgerStorage だけを通す（読めるのは、窓で選んだ年度のフォルダの中だけ）。
import { mergeYears, parseOfficeFile, parseYearFile, parseYearFileName, relativePathFrom, resolveRelativeFolder, resolveRelativePath, yearFileName } from '@core/io'
import { withCurrentAllocations } from '@core/closing'
import { buildTrialBalance, confirmedVouchers, reconcileAccounts, reconcileAllocations, usedCardIds } from '@core/ledger'
import type { OfficeFile, OfficeYear, YearFile, YearStatus } from '@core/model'
import type { LedgerStorage } from '../storage/types'

export const OFFICE_FILE_NAME = 'office.json'

// 年度のフォルダの場所と、その中の年度のファイルの名前
export type YearFileRef = { folder: string; fileName: string }

// 修正版の印（要件定義.md 6章）。1つめは「修正版」、2つめからは番号を付ける。元の年度のファイルは null
export function revisionMark(revisionNo: bigint | null): string | null {
  if (revisionNo === null) return null
  return revisionNo === 1n ? '修正版' : `修正版${revisionNo}`
}

// 年度のフォルダの直下にある、年度のファイル（元の年度と修正版）の名前。フォルダを読めないときはエラーを投げる
async function loadYearFileNames(storage: LedgerStorage, folder: string): Promise<string[]> {
  const entries = await storage.listDir(folder)
  return entries.filter((entry) => !entry.isDirectory && parseYearFileName(entry.name) !== null).map((entry) => entry.name)
}

// 年度のファイルの名前。フォルダを読めないときは null
async function readYearFileNames(storage: LedgerStorage, folder: string): Promise<string[] | null> {
  try {
    if (!(await storage.isYearFolderAvailable(folder))) return null
    return await loadYearFileNames(storage, folder)
  } catch {
    console.error('年度のフォルダを読めない')
    return null
  }
}

// 年度のファイルの名前。フォルダを読めないときは、無いものとして扱う（一覧にある年は「見つかりません」）
async function listYearFileNames(storage: LedgerStorage, folder: string): Promise<string[]> {
  return (await readYearFileNames(storage, folder)) ?? []
}

// 年度のファイルを読む。読めない・検査を通らないときは null（ファイルは変えない）
async function readYearFile(storage: LedgerStorage, ref: YearFileRef): Promise<YearFile | null> {
  let text: string
  try {
    text = await storage.readText(ref.folder, ref.fileName)
  } catch {
    console.error('年度のファイルを読めない')
    return null
  }
  const parsed = parseYearFile(text)
  return parsed.ok ? parsed.value : null
}

// 開始残高の元にする前の年（opening.from が指す年度のファイル）を読んだ結果。
//   none: 前の年を指していない
//   missing: 見つからない（年度のフォルダが読める範囲に無い・ファイルが無い・別の事業所や別の年の帳簿）
//   unreadable: ファイルはあるが、壊れている・新しい版で読めない（同じ年度のフォルダの office.json が読めないときも含む）
//   found: 読めた。office.cards は、その年度のフォルダのカードの設定（年をまたぐ引き落としを、翌年の帳簿に作るのに使う。保存形式.md 4.4）
export type PreviousYearRead = { type: 'none' } | { type: 'missing' } | { type: 'unreadable' } | ({ type: 'found'; year: YearFile; office: OfficeFile } & YearFileRef)

// 年度のフォルダの office.json を読む。読めない・検査を通らないときは null（ファイルは変えない）
async function readOffice(storage: LedgerStorage, folder: string): Promise<OfficeFile | null> {
  let text: string
  try {
    text = await storage.readText(folder, OFFICE_FILE_NAME)
  } catch {
    console.error('office.json を読めない')
    return null
  }
  const parsed = parseOfficeFile(text)
  return parsed.ok ? parsed.value : null
}

// 選び直しと年度の探索では、開くときと同じく元の年度が1つだけある帳簿を使う。
export async function readOriginalYear(storage: LedgerStorage, folder: string): Promise<PreviousYearRead> {
  const fileName = await findOriginalYearFileName(storage, folder)
  return fileName === null ? { type: 'missing' } : readYearAt(storage, { folder, fileName })
}

// 一覧にある年（year）の帳簿を読む。元の年度のファイルが別の年のものなら、中身を読まずに見つからないとする
// （別の年のファイルが壊れていても、その年が無いことを出し、選び直し・一覧から外す操作を出すため）
async function readRegisteredYear(storage: LedgerStorage, folder: string, year: number): Promise<PreviousYearRead> {
  const fileName = await findOriginalYearFileName(storage, folder)
  return fileName === yearFileName(year) ? readYearAt(storage, { folder, fileName }) : { type: 'missing' }
}

// 年度のフォルダの元の年度のファイルの名前。1つだけないときは null
async function findOriginalYearFileName(storage: LedgerStorage, folder: string): Promise<string | null> {
  const originals = (await listYearFileNames(storage, folder)).filter((name) => parseYearFileName(name)?.revisionNo === null)
  return originals.length === 1 ? originals[0] : null
}

async function readYearAt(storage: LedgerStorage, ref: YearFileRef): Promise<PreviousYearRead> {
  const year = await readYearFile(storage, ref)
  if (year === null) return { type: 'unreadable' }
  const office = await readOffice(storage, ref.folder)
  if (office === null) return { type: 'unreadable' }
  if (office.id !== year.officeId || parseYearFileName(ref.fileName)?.year !== year.year) return { type: 'missing' }
  return { type: 'found', ...ref, year, office }
}

// folder の年度のフォルダにある年度（year）の、前の年を読む。同じ事業所の、1つ前の年の帳簿だけを前の年とする（保存形式.md 4.1）。
// opening.from の場所に無ければ、年度の一覧（years）にある前の年の場所を読む（確定済みの間に選び直したときなど、一覧だけが新しい場所を持つことがあるため）
export async function readPreviousYear(storage: LedgerStorage, folder: string, year: Pick<YearFile, 'officeId' | 'year' | 'opening'>, years: readonly OfficeYear[]): Promise<PreviousYearRead> {
  const { from } = year.opening
  if (from === null) return { type: 'none' }
  function checked(read: PreviousYearRead): PreviousYearRead {
    return read.type === 'found' && (read.year.officeId !== year.officeId || read.year.year !== year.year - 1) ? { type: 'missing' } : read
  }
  const ref = resolveRelativePath(folder, from)
  if (ref !== null && (await listYearFileNames(storage, ref.folder)).includes(ref.fileName)) {
    const read = checked(await readYearAt(storage, ref))
    if (read.type !== 'missing') return read
  }
  const row = years.find((found) => found.year === year.year - 1)
  const listed = row === undefined ? null : resolveRelativeFolder(folder, row.folder)
  return listed === null ? { type: 'missing' } : checked(await readRegisteredYear(storage, listed, year.year - 1))
}

// 読めた前の年の場所を opening.from に入れた年度。もう同じ場所を指していれば、そのまま返す
export function withPreviousLocation<T extends Pick<YearFile, 'opening'>>(year: T, folder: string, previous: YearFileRef): T {
  if (year.opening.from === null) return year
  const current = resolveRelativePath(folder, year.opening.from)
  if (current?.folder === previous.folder && current.fileName === previous.fileName) return year
  return { ...year, opening: { ...year.opening, from: relativePathFrom(folder, previous.folder, previous.fileName) } }
}

// 年度の表の1行に出す、年度のファイルの中身
export type YearSummary = {
  status: YearStatus
  // 確定した伝票の件数（保存形式.md 6章の「仕訳の合計」と同じ数え方）
  voucherCount: number
  // 青色申告控除前所得（白色申告では所得金額）。合計残高試算表と同じ金額（未確定の年度では、按分一括の今の時点の金額を入れる）
  income: number
}

export function summarizeYear(year: YearFile): YearSummary {
  return {
    status: year.status,
    voucherCount: confirmedVouchers(year.vouchers).length,
    income: buildTrialBalance(withCurrentAllocations(year), { period: { type: 'all' }, isInactiveHidden: false }).preTaxIncome.ending,
  }
}

// 年度の表の、開いていない年度の1行。summary は、読めない年度のファイルでは null
export type OtherYearRow = YearFileRef & { year: number; revisionNo: bigint | null; summary: YearSummary | null; isMissing: boolean }
export type YearRow = OtherYearRow & { isOpened: boolean }

export function openedYearRow(opened: YearFileRef, year: YearFile): YearRow {
  const parts = parseYearFileName(opened.fileName)
  if (parts === null) throw new Error(`年度のファイルの名前ではありません: ${opened.fileName}`)
  return { ...opened, year: year.year, revisionNo: parts.revisionNo, summary: summarizeYear(year), isMissing: false, isOpened: true }
}

export function combineYearRows(opened: YearRow, others: readonly OtherYearRow[]): YearRow[] {
  return [opened, ...others.map((row) => ({ ...row, isOpened: false }))].sort(compareYearRows)
}

// 年の新しい順。同じ年では、修正版の番号の大きい順で、元の年度のファイルを最後にする
export function compareYearRows(a: Pick<OtherYearRow, 'year' | 'revisionNo'>, b: Pick<OtherYearRow, 'year' | 'revisionNo'>): number {
  if (a.year !== b.year) return b.year - a.year
  if (a.revisionNo === b.revisionNo) return 0
  if (a.revisionNo === null) return 1
  if (b.revisionNo === null) return -1
  return a.revisionNo > b.revisionNo ? -1 : 1
}

// 同じ年度のフォルダの、ほかの年度のファイル（元の年度・修正版）で使っているカードの ID。
// カードの設定（office.json）はこれらのファイルで共通なので、カードを消す・口座の種類を変える・設定を戻す前に確かめる。
// フォルダか、どれか1つのファイルでも読めないときは null（使っていないとはみなさない）
export async function listCardIdsUsedInSiblings(storage: LedgerStorage, opened: YearFileRef): Promise<Set<string> | null> {
  const names = await readYearFileNames(storage, opened.folder)
  if (names === null) return null
  const siblings = names.filter((name) => name !== opened.fileName)
  const cardIds = new Set<string>()
  for (const year of await Promise.all(siblings.map((fileName) => readYearFile(storage, { folder: opened.folder, fileName })))) {
    if (year === null) return null
    for (const cardId of usedCardIds(year)) cardIds.add(cardId)
  }
  return cardIds
}

// 自分の一覧からたどれる帳簿を先に調べ、読めた年は、最近開いた帳簿の情報で上書きしない。
// 開いた帳簿（base）が、最近開いた帳簿の写し（同じ事業所・同じ年が別の場所で読める）なら、場所を持っている年は、読めなくても最近開いた帳簿の場所に替えない。
// 替えると、写しの表から元の帳簿を開いて、間違えて直すことがあるため。
export async function discoverYears(storage: LedgerStorage, base: string, office: OfficeFile, year: YearFile, recent: readonly OfficeYear[]): Promise<OfficeYear[]> {
  const found = new Map([[year.year, base]])
  let candidates: OfficeYear[] = []
  function collect(folder: string, source: OfficeFile, original: YearFile): void {
    for (const row of source.years) {
      const location = resolveRelativeFolder(folder, row.folder)
      if (location !== null) candidates.push({ year: row.year, folder: location })
    }
    const from = original.opening.from
    if (from === null) return
    const ref = resolveRelativePath(folder, from)
    if (ref !== null && ref.fileName === yearFileName(original.year - 1)) candidates.push({ year: original.year - 1, folder: ref.folder })
  }

  async function readSameOffice(candidate: OfficeYear): Promise<Extract<PreviousYearRead, { type: 'found' }> | null> {
    const read = await readOriginalYear(storage, candidate.folder)
    return read.type === 'found' && read.office.id === office.id && read.year.year === candidate.year ? read : null
  }
  const checked = new Set<string>()
  // candidates を順に調べ、読めた帳簿の一覧からもたどる。kept の年は調べない
  async function search(kept: ReadonlySet<number>): Promise<void> {
    for (const candidate of candidates) {
      if (found.has(candidate.year) || kept.has(candidate.year) || candidate.folder === base) continue
      const key = `${candidate.folder}/${yearFileName(candidate.year)}`
      if (checked.has(key)) continue
      checked.add(key)
      const read = await readSameOffice(candidate)
      if (read === null) continue
      found.set(candidate.year, candidate.folder)
      collect(candidate.folder, read.office, read.year)
    }
  }

  collect(base, office, year)
  const knownYears = new Set(candidates.map((candidate) => candidate.year))
  await search(new Set())

  let isCopy = false
  for (const book of recent) {
    if (book.year === year.year && book.folder !== base && (await readSameOffice(book)) !== null) isCopy = true
  }
  candidates = [...recent]
  await search(isCopy ? knownYears : new Set())
  return mergeYears(office.years, base, found)
}

// 割合が指す科目が年度にまだ無い場合も、帳簿を開くときと同じ順で合わせる
function summarizeOtherYear(office: OfficeFile, year: YearFile): YearSummary {
  const matched = reconcileAccounts(office, year) ?? { office, year }
  return summarizeYear(reconcileAllocations(matched.office, matched.year) ?? matched.year)
}

export async function listYearRows(storage: LedgerStorage, opened: YearFileRef, office: OfficeFile, year: YearFile): Promise<OtherYearRow[]> {
  const names = await listYearFileNames(storage, opened.folder)
  return collectOtherYearRows(storage, opened, office, year, names)
}

async function collectOtherYearRows(storage: LedgerStorage, opened: YearFileRef, office: OfficeFile, year: YearFile, names: readonly string[]): Promise<OtherYearRow[]> {
  const rows: OtherYearRow[] = []
  for (const fileName of names) {
    const parts = parseYearFileName(fileName)
    if (fileName === opened.fileName || parts?.year !== year.year) continue
    const ref = { folder: opened.folder, fileName }
    const sibling = await readYearFile(storage, ref)
    rows.push({ ...ref, ...parts, summary: sibling === null ? null : summarizeOtherYear(office, sibling), isMissing: false })
  }

  for (const row of office.years) {
    if (row.year === year.year) continue
    const folder = resolveRelativeFolder(opened.folder, row.folder)
    const fileName = yearFileName(row.year)
    const read = folder === null ? { type: 'missing' } as const : await readRegisteredYear(storage, folder, row.year)
    const isMissing = read.type === 'missing' || (read.type === 'found' && read.office.id !== office.id)
    const summary = !isMissing && read.type === 'found' ? summarizeOtherYear(read.office, read.year) : null
    rows.push({ year: row.year, folder: folder ?? row.folder, fileName, revisionNo: null, isMissing, summary })
  }

  // 一覧に無い前の年も表に出す（一覧を持つ前の帳簿で、前の年を読めないときなど）。保存する一覧には加えない。
  // 見つからない前の年を出すのは未確定の間だけ。確定済みの年度は知らせを出さず、一覧から外しても opening.from を変えないため
  if (year.opening.from !== null && !office.years.some((row) => row.year === year.year - 1)) {
    const fileName = yearFileName(year.year - 1)
    const ref = resolveRelativePath(opened.folder, year.opening.from)
    const read = await readPreviousYear(storage, opened.folder, year, office.years)
    if (read.type === 'missing') {
      if (year.status === 'open') rows.push({ folder: ref?.folder ?? year.opening.from, fileName, year: year.year - 1, revisionNo: null, isMissing: true, summary: null })
    } else if (ref !== null && ref.fileName === fileName) {
      rows.push({ ...ref, year: year.year - 1, revisionNo: null, isMissing: false, summary: read.type === 'found' ? summarizeOtherYear(read.office, read.year) : null })
    }
  }
  return rows
}

export type ViewBook = YearFileRef & { year: number; mark: string | null }

async function* listOtherYearRevisions(storage: LedgerStorage, row: OtherYearRow, officeId: YearFile['officeId']) {
  for (const fileName of await listYearFileNames(storage, row.folder)) {
    const parts = parseYearFileName(fileName)
    if (!parts || parts.year !== row.year || parts.revisionNo === null) continue
    const ref = { folder: row.folder, fileName }
    const file = await readYearFile(storage, ref)
    if (file?.year === row.year && file.officeId === officeId) {
      yield { ...ref, year: row.year, revisionNo: parts.revisionNo, file }
    }
  }
}

export async function listYearMenuRows(storage: LedgerStorage, opened: YearFileRef, office: OfficeFile, year: YearFile): Promise<YearRow[]> {
  // 開いている年度の一覧自体が読めなければ知らせを出す。ほかの年度の個別の欠落は、表と同じ行で知らせる。
  const names = await loadYearFileNames(storage, opened.folder)
  const others = await collectOtherYearRows(storage, opened, office, year, names)
  const revisions: OtherYearRow[] = []
  for (const row of others) {
    if (row.year === year.year || row.isMissing) continue
    for await (const { file, ...ref } of listOtherYearRevisions(storage, row, office.id)) {
      revisions.push({ ...ref, summary: summarizeYear(file), isMissing: false })
    }
  }
  return combineYearRows(openedYearRow(opened, year), [...others, ...revisions])
}

export async function listViewBooks(storage: LedgerStorage, rows: OtherYearRow[], current: YearFile): Promise<ViewBook[]> {
  const books: ViewBook[] = []
  for (const row of rows.sort(compareYearRows)) {
    if (row.year === current.year || !row.summary) continue
    const { folder, fileName, year } = row
    books.push({ folder, fileName, year, mark: null })
    for await (const revision of listOtherYearRevisions(storage, row, current.officeId)) {
      books.push({ folder, fileName: revision.fileName, year, mark: revisionMark(revision.revisionNo) })
    }
  }
  return books
}
