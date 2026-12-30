// @vitest-environment happy-dom
import { enableAutoUnmount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { serializeOfficeFile } from '@core/io'
import type { OfficeFile, YearFile } from '@core/model'
import { click, clickableByName, hasClickable } from './mountApp'
import { listYearRows } from '../../src/stores/yearFiles'
import { payExpense, registerAllocation } from './allocation'
import { ACCOUNT } from './support'
import {
  OFFICE, OFFICE_FILE, accountByName, alertTexts, clickAndSettle, closeYearFile, createFilledBook, createYearsStorage,
  folderOf, mainOf, mountYearsPage, openOfficeOf, openRow, openWith, openYearOf, openYearsPage, openingOf,
  readOfficeIn, readYearIn, saveCashIncome, settle, setupWorkStore, statusNotices, textsOf,
  writeNextYearBook, writeSameOfficeBook, writeYearIn, yearFileOf, yearRow, yearRows,
} from './yearsPage'
import type { YearsStorage } from './yearsPage'

enableAutoUnmount(afterEach)

const CREATE = '翌年（2027年）を作成'
const MISSING = '見つかりません'
const NOTICE = '前の年の帳簿が見つかりません'
const first = folderOf(2026)
const second = folderOf(2027)
const third = folderOf(2028)
const otherOffice = '/memory/別事業所.keiricho'
const moved = `/memory/移動先/2027_${OFFICE}.keiricho`
const OTHER_DEVICE = 'd_bbbbbbbbbbbb'

function entry(year: number, folder: string) {
  return { year, folder }
}

function sibling(year: number) {
  return entry(year, `../${year}_${OFFICE}.keiricho`)
}

async function seedList(target: YearsStorage, folder: string, years: ReturnType<typeof entry>[] | undefined) {
  const office = await readOfficeIn(target.inner, folder)
  await target.inner.saveText(folder, OFFICE_FILE, JSON.stringify({ ...office, years }), office.savedBy)
}

async function prepare() {
  const target = createYearsStorage()
  const work = await setupWorkStore(target.inner)
  await createFilledBook(work, { year: 2026 })
  return { target, work }
}

async function show(target: YearsStorage, folder: string) {
  target.clearWrites()
  target.defaultNames.length = 0
  const page = await mountYearsPage(target.storage, folder, '2029-01-10T09:30:00+09:00')
  await settle(page.store)
  return page
}

type Page = Awaited<ReturnType<typeof show>>

async function pressInRow({ wrapper, store }: Page, year: number, label: string) {
  const buttons = Array.from(yearRow(wrapper, `${year}年`).element.querySelectorAll('button'))
  const matches = buttons.filter((button) => button.textContent?.trim() === label)
  expect(matches, `${year}年の「${label}」`).toHaveLength(1)
  matches[0].click()
  await settle(store)
}

async function missingNext() {
  const { target } = await prepare()
  await seedList(target, first, [entry(2026, '.'), sibling(2027)])
  return { target, ...await show(target, first) }
}

async function missingPrevious(isClosed = false) {
  const { target, work } = await prepare()
  target.places.push(moved)
  await writeNextYearBook(target, first, 2026, { from: `../../2026_${OFFICE}.keiricho/2026.json` })
  await seedList(target, moved, [entry(2026, `../../2026_${OFFICE}.keiricho`), entry(2027, '.')])
  await writeNextYearBook(target, moved, 2027)
  await seedList(target, third, [sibling(2026), sibling(2027), entry(2028, '.')])
  if (isClosed) await closeYearFile(target.inner, third, yearFileOf(2028), '2029-01-01T09:00:00+09:00')
  await openWith(work, moved)
  saveCashIncome(work, 10000, '移動後の売上')
  await work.flushSaves()
  const start = await setupWorkStore(target.inner)
  await start.clearRecentBooks()
  return { target, ...await show(target, third) }
}

describe('開いていない年度の按分と所得金額', () => {
  async function prepareRent() {
    const { target, work } = await prepare()
    const rent = accountByName(openYearOf(work), '地代家賃').id
    payExpense(work, rent, 10000, '架空の家賃')
    const allocation = registerAllocation(work, rent, null, 30)
    await work.flushSaves()
    const office = await readOfficeIn(target.inner, first)
    const current = { ...office, allocations: [{ ...allocation, businessPercent: 80 }] }
    return { target, work, current }
  }

  it.each([true, false])('前年度の登録が %s のときも、前年度の事業所の割合で計算し、書き戻さない', async (isRegistered) => {
    const { target, current } = await prepareRent()
    await writeNextYearBook(target, first, 2026)
    await target.inner.saveText(first, OFFICE_FILE, serializeOfficeFile(current), current.savedBy)
    if (isRegistered) await seedList(target, second, [sibling(2026), entry(2027, '.')])
    const office = await readOfficeIn(target.inner, second)
    const opened = { folder: second, fileName: yearFileOf(2027) }
    const year = await readYearIn(target.inner, second, opened.fileName)
    target.clearWrites()

    const rows = await listYearRows(target.storage, opened, office, year)

    expect(target.writes).toEqual([])
    expect(rows).toMatchObject([{ year: 2026, summary: { voucherCount: 3, income: -3000 } }])
  })

  it('同じフォルダの未確定の修正版には今の割合を使い、確定済みの元年度は確定時の所得を保つ', async () => {
    const { target, work, current } = await prepareRent()
    expect(await work.closeYear()).toEqual({ ok: true })
    await work.flushSaves()
    const original = yearFileOf(2026)
    const closed = await readYearIn(target.inner, first, original)
    const revision = { ...closed, revisionOf: original, status: 'open' as const, closedAt: null }
    for (const name of ['2026-r1.json', '2026-r2.json']) await writeYearIn(target.inner, first, name, revision)
    await target.inner.saveText(first, OFFICE_FILE, serializeOfficeFile(current), current.savedBy)
    const { wrapper, store } = await show(target, first)

    await openRow(wrapper, '2026年修正版2')
    await settle(store)
    await openYearsPage(wrapper)
    await settle(store)

    expect(yearRow(wrapper, '2026年修正版2').income).toBe('-3,000')

    expect(yearRow(wrapper, '2026年').income).toBe('2,000')
    expect(yearRow(wrapper, '2026年修正版').income).toBe('-3,000')
  })
})

it('新しい帳簿には自分の年度だけを書く', async () => {
  const target = createYearsStorage()
  const store = await setupWorkStore(target.storage)
  expect(await store.createLedger({ name: OFFICE, year: 2026, filing: 'blue' })).toMatchObject({ ok: true })
  expect(JSON.parse(await target.storage.readText(first, OFFICE_FILE)).years).toEqual([entry(2026, '.')])
})

it('確認方法1 翌年を作り、元の帳簿を開き直すと二重に作れない', async () => {
  const { target } = await prepare()
  const { wrapper, store, session } = await show(target, first)
  await clickAndSettle(wrapper, store, CREATE)
  expect(store.folder.value).toBe(second)
  await session.openBook(first)
  await settle(store)
  await openYearsPage(wrapper)
  await settle(store)

  expect(yearRow(wrapper, '2027年').actions).toContain('2027年を開く')
  expect(hasClickable(mainOf(wrapper), CREATE)).toBe(false)
})

it('確認方法2 履歴をクリアしても、年度の表から翌年を開ける', async () => {
  const { target, work } = await prepare()
  await writeNextYearBook(target, first, 2026)
  await seedList(target, first, [entry(2026, '.'), sibling(2027)])
  await seedList(target, second, [sibling(2026), entry(2027, '.')])
  await openWith(work, second)
  const { wrapper, store, session } = await show(target, first)
  expect((await store.listRecentBooks()).map((book) => book.folder)).toContain(second)

  await store.clearRecentBooks()
  expect(await store.listRecentBooks()).toEqual([])
  await session.openBook(first)
  await settle(store)
  await openYearsPage(wrapper)
  await settle(store)

  expect(await target.storage.isYearFolderAvailable(second)).toBe(true)
  expect(hasClickable(mainOf(wrapper), CREATE)).toBe(false)
  await openRow(wrapper, '2027年')
  expect(store.folder.value).toBe(second)
})

it('2027年から2028年を作り終えたあと、開いている帳簿だけに3年分の一覧を書く', async () => {
  const { target } = await prepare()
  await writeNextYearBook(target, first, 2026)
  await seedList(target, second, [sibling(2026), entry(2027, '.')])
  const { wrapper, store } = await show(target, second)
  target.clearWrites()

  await clickAndSettle(wrapper, store, '翌年（2028年）を作成')

  expect(store.folder.value).toBe(third)
  expect(target.writesIn(first)).toEqual([])
  expect(target.bookWritesIn(second)).toEqual([`save:${OFFICE_FILE}`])
  expect(target.bookWrites().map(({ folder }) => folder)).toEqual([third, third, second])
  expect(await readOfficeIn(target.storage, third)).toMatchObject({ years: [sibling(2026), sibling(2027), entry(2028, '.')] })
  expect(await readOfficeIn(target.storage, second)).toMatchObject({ years: [sibling(2026), entry(2027, '.'), sibling(2028)] })
})

it('元の一覧を書けなくても翌年が残り、次に元の帳簿を開くと翌年が見つかる', async () => {
  const { target } = await prepare()
  const { wrapper, store, session } = await show(target, first)
  target.hooks.beforeSave = async (folder, path) => {
    if (folder === first && path === OFFICE_FILE) throw new Error('一覧を書けない')
  }
  await clickAndSettle(wrapper, store, CREATE)
  expect(store.folder.value).toBe(second)
  expect(target.bookWritesIn(first)).toContain(`save:${OFFICE_FILE}`)
  target.hooks.beforeSave = null
  await session.openBook(first)
  await settle(store)
  await openYearsPage(wrapper)
  await settle(store)
  expect(yearRow(wrapper, '2027年').actions).toContain('2027年を開く')
  expect(hasClickable(mainOf(wrapper), CREATE)).toBe(false)
})

it('確認方法3 一覧の先の一覧から2年先を見つけ、次の変更で初めて保存する', async () => {
  const { target } = await prepare()
  await writeNextYearBook(target, first, 2026)
  await writeNextYearBook(target, second, 2027)
  await seedList(target, first, [entry(2026, '.'), sibling(2027)])
  await seedList(target, second, [sibling(2026), entry(2027, '.'), sibling(2028)])
  await seedList(target, third, [entry(2028, '.')])

  const { wrapper, store } = await show(target, first)
  expect(yearRows(wrapper).map((row) => row.label)).toEqual(['2028年', '2027年', '2026年'])
  expect(target.bookWrites()).toEqual([])
  saveCashIncome(store, 2000, '追加の売上')
  await settle(store)
  expect(await readOfficeIn(target.storage, first)).toMatchObject({ years: [entry(2026, '.'), sibling(2027), sibling(2028)] })
})

it('外した年の場所がほかの一覧に残っても、読めない年は戻さない', async () => {
  const { target } = await prepare()
  await writeSameOfficeBook(target, first, 2026, 2028)
  await seedList(target, first, [entry(2026, '.'), sibling(2028)])
  await seedList(target, third, [sibling(2027), entry(2028, '.')])
  const { wrapper, store } = await show(target, first)
  expect(openOfficeOf(store)).toMatchObject({ years: [entry(2026, '.'), sibling(2028)] })
  expect(yearRows(wrapper).map((row) => row.label)).toEqual(['2028年', '2026年'])
})

it('ほかの一覧が指す帳簿の年が違えば足さない', async () => {
  const { target } = await prepare()
  await writeSameOfficeBook(target, first, 2026, 2028)
  const wrong = await writeSameOfficeBook(target, first, 2026, 2029)
  await seedList(target, first, [entry(2026, '.'), sibling(2028)])
  await seedList(target, third, [entry(2027, sibling(2029).folder), entry(2028, '.')])
  await seedList(target, wrong, [entry(2029, '.')])
  const { wrapper, store } = await show(target, first)
  expect(yearRows(wrapper).map((row) => row.label)).toEqual(['2028年', '2026年'])
  expect(openOfficeOf(store)).toMatchObject({ years: [entry(2026, '.'), sibling(2028)] })
})

it('一覧の古い場所より読める opening.from を優先し、前の年を開ける', async () => {
  const { target } = await prepare()
  await writeNextYearBook(target, first, 2026)
  await writeNextYearBook(target, second, 2027)
  await seedList(target, second, [entry(2027, '.')])
  await seedList(target, third, [entry(2027, '../旧/2027.keiricho'), entry(2028, '.')])
  const start = await setupWorkStore(target.inner)
  await start.clearRecentBooks()
  const { wrapper, store } = await show(target, third)
  expect(openOfficeOf(store)).toMatchObject({ years: [sibling(2026), sibling(2027), entry(2028, '.')] })
  await openRow(wrapper, '2027年')
  expect(store.folder.value).toBe(second)
})

it('最近開いた同名の別事業所の翌年は足さない', async () => {
  const { target, work } = await prepare()
  await createFilledBook(work, { year: 2027 })
  expect((await readOfficeIn(target.inner, first)).id).not.toBe((await readOfficeIn(target.inner, second)).id)
  await seedList(target, first, [entry(2026, '.')])
  const { wrapper, store } = await show(target, first)
  expect(openOfficeOf(store)).toMatchObject({ years: [entry(2026, '.')] })
  expect(yearRows(wrapper).map((row) => row.label)).toEqual(['2026年'])
  expect(hasClickable(mainOf(wrapper), CREATE)).toBe(true)
})

it('確認方法4 途中の年だけが見つからなくても、ほかの年を開ける', async () => {
  const { wrapper, store } = await missingPrevious()
  const row = yearRow(wrapper, '2027年')
  expect(row.status).toBe(MISSING)
  expect(Array.from(row.element.querySelectorAll('button'), (button) => button.textContent?.trim()).sort()).toEqual(['一覧から外す', '選び直す'])
  await openRow(wrapper, '2026年')
  expect(store.folder.value).toBe(first)
})

it('確認方法5 移動した前の年を選び直すと、場所と開始残高が変わり、表から開ける', async () => {
  const page = await missingPrevious()
  const { wrapper, store, target } = page
  expect(yearRow(wrapper, '2027年').status).toBe(MISSING)
  expect(openingOf(openYearOf(store), ACCOUNT.cash)).toBe(39000)
  target.picks.push(moved)

  await pressInRow(page, 2027, '選び直す')

  const folder = `../移動先/2027_${OFFICE}.keiricho`
  expect(await readOfficeIn(target.storage, third)).toMatchObject({ years: [sibling(2026), entry(2027, folder), entry(2028, '.')] })
  const saved = await readYearIn(target.storage, third, yearFileOf(2028))
  expect(saved.opening.from).toBe(`${folder}/2027.json`)
  expect(openingOf(saved, ACCOUNT.cash)).toBe(49000)
  expect(yearRow(wrapper, '2027年').status).toBe('未確定')
  await openRow(wrapper, '2027年')
  expect(store.folder.value).toBe(moved)
})

it('移動した翌年を選び直すと、その年の帳簿のファイルを変えずに新しい場所を保存する', async () => {
  const page = await missingNext()
  const { target, wrapper, store } = page
  target.places.push(moved)
  await writeNextYearBook(target, first, 2026, { from: `../../2026_${OFFICE}.keiricho/2026.json` })
  target.picks.push(moved)
  await pressInRow(page, 2027, '選び直す')

  expect(target.bookWrites()).toEqual([{ kind: 'save', folder: first, path: OFFICE_FILE }])
  expect(await readOfficeIn(target.storage, first)).toMatchObject({ years: [entry(2026, '.'), entry(2027, `../移動先/2027_${OFFICE}.keiricho`)] })
  expect(hasClickable(mainOf(wrapper), CREATE)).toBe(false)
  await openRow(wrapper, '2027年')
  expect(store.folder.value).toBe(moved)
})

it('選び直した場所を保存できなければ、前の年の場所と開始残高を変えない', async () => {
  const page = await missingPrevious()
  const { target, wrapper, store } = page
  const files = [OFFICE_FILE, yearFileOf(2028)]
  const before = await textsOf(target.storage, third, files)
  target.hooks.beforeSave = async (folder, path) => {
    if (folder === third && path === OFFICE_FILE) throw new Error('一覧を書けない')
  }
  target.picks.push(moved)
  await pressInRow(page, 2027, '選び直す')

  expect(alertTexts(wrapper)).toHaveLength(1)
  expect(yearRow(wrapper, '2027年').status).toBe(MISSING)
  expect(openYearOf(store)).toEqual(JSON.parse(before[yearFileOf(2028)]))
  expect(await textsOf(target.storage, third, files)).toEqual(before)
})

it('確定済みなら前の年を選び直しても一覧だけを変更する', async () => {
  const page = await missingPrevious(true)
  const { target, wrapper, store } = page
  const before = await target.storage.readText(third, yearFileOf(2028))
  target.picks.push(moved)
  await pressInRow(page, 2027, '選び直す')
  expect(target.bookWritesIn(third)).toEqual([`save:${OFFICE_FILE}`])
  expect(await target.storage.readText(third, yearFileOf(2028))).toBe(before)
  expect(openYearOf(store)).toEqual(JSON.parse(before))
  expect(await readOfficeIn(target.storage, third)).toMatchObject({ years: [sibling(2026), entry(2027, `../移動先/2027_${OFFICE}.keiricho`), entry(2028, '.')] })
  expect(yearRow(wrapper, '2027年').actions).toContain('2027年を開く')
})

it.each([
  ['確認方法6 違う年', '選んだ帳簿は、2027年の帳簿ではありません', first],
  ['別の事業所', '選んだ帳簿は、別の事業所のものです', otherOffice],
])('%sを選んでも行と帳簿を変えない', async (_, message, picked) => {
  const page = await missingPrevious()
  const { target, wrapper, store } = page
  if (picked === otherOffice) {
    const work = await setupWorkStore(target.inner)
    target.places.push(otherOffice)
    await createFilledBook(work, { year: 2027 })
    expect(openOfficeOf(work).id).not.toBe(openOfficeOf(store).id)
  }
  const before = JSON.stringify([openOfficeOf(store), openYearOf(store)])
  target.picks.push(picked)
  await pressInRow(page, 2027, '選び直す')
  expect(alertTexts(wrapper)).toContain(message)
  expect(yearRow(wrapper, '2027年').status).toBe(MISSING)
  expect(JSON.stringify([openOfficeOf(store), openYearOf(store)])).toBe(before)
  expect(target.bookWrites()).toEqual([])
})

it('見つからない翌年も一覧にあれば、作成ボタンも保存の窓も出ない', async () => {
  const { wrapper, target, store } = await missingNext()
  expect(hasClickable(mainOf(wrapper), CREATE)).toBe(false)
  expect(yearRow(wrapper, '2027年').status).toBe(MISSING)
  expect(await store.createNextYear()).toMatchObject({ ok: false })
  expect(target.defaultNames).toEqual([])
  expect(target.bookWrites()).toEqual([])
})

it('読む許可のない翌年を同じ場所で選び直すと表から開ける', async () => {
  const { target } = await prepare()
  await writeNextYearBook(target, first, 2026)
  await seedList(target, first, [entry(2026, '.'), sibling(2027)])
  await seedList(target, second, [sibling(2026), entry(2027, '.')])
  await target.revokeAccess(second)
  const page = await show(target, first)
  expect(yearRow(page.wrapper, '2027年').status).toBe(MISSING)
  target.picks.push(second)
  await pressInRow(page, 2027, '選び直す')
  await openRow(page.wrapper, '2027年')
  expect(page.store.folder.value).toBe(second)
})

it('一覧の保存に失敗したら翌年を残し、もう一度外せる', async () => {
  const page = await missingNext()
  const { target, wrapper } = page
  target.hooks.beforeSave = async (folder, path) => {
    if (folder === first && path === OFFICE_FILE) throw new Error('一覧を書けない')
  }
  await pressInRow(page, 2027, '一覧から外す')
  expect(alertTexts(wrapper)).toHaveLength(1)
  expect(yearRow(wrapper, '2027年').status).toBe(MISSING)
  expect(hasClickable(mainOf(wrapper), CREATE)).toBe(false)
  target.hooks.beforeSave = null
  await pressInRow(page, 2027, '一覧から外す')
  expect(hasClickable(mainOf(wrapper), CREATE)).toBe(true)
})

it('確認方法7 翌年を外すと作成ボタンが戻り、繰越額を引き継いで作り直せる', async () => {
  const page = await missingNext()
  const { wrapper, store, target } = page
  expect(hasClickable(mainOf(wrapper), CREATE)).toBe(false)
  await pressInRow(page, 2027, '一覧から外す')
  expect(yearRows(wrapper).map((row) => row.label)).toEqual(['2026年'])
  expect(await readOfficeIn(target.storage, first)).toMatchObject({ years: [entry(2026, '.')] })
  expect(target.bookWrites()).toEqual([{ kind: 'save', folder: first, path: OFFICE_FILE }])
  await clickAndSettle(wrapper, store, CREATE)
  expect(store.folder.value).toBe(second)
  expect(openingOf(openYearOf(store), ACCOUNT.cash)).toBe(39000)
})

it('前の年を外しても開始残高と移動先のファイルは残り、知らせが消える', async () => {
  const page = await missingPrevious()
  const { wrapper, store, target } = page
  const files = [OFFICE_FILE, yearFileOf(2027)]
  const before = await textsOf(target.inner, moved, files)
  expect(statusNotices(wrapper, NOTICE)).toHaveLength(1)
  await pressInRow(page, 2027, '一覧から外す')
  expect(statusNotices(wrapper, NOTICE)).toHaveLength(0)
  expect(yearRows(wrapper).map((row) => row.label)).toEqual(['2028年', '2026年'])
  expect(openingOf(openYearOf(store), ACCOUNT.cash)).toBe(39000)
  const saved = await readYearIn(target.storage, third, yearFileOf(2028))
  expect(openingOf(saved, ACCOUNT.cash)).toBe(39000)
  expect(saved.opening.from).toBeNull()
  expect(await textsOf(target.inner, moved, files)).toEqual(before)
})

// ほかの端末が、先に office.json を保存したことにする（ディスクの revision を上げる。保存形式.md 7章）
async function saveOfficeElsewhere(target: YearsStorage, folder: string): Promise<void> {
  const office = await readOfficeIn(target.inner, folder)
  await target.inner.saveText(folder, OFFICE_FILE, serializeOfficeFile({ ...office, revision: office.revision + 1, savedBy: OTHER_DEVICE }), OTHER_DEVICE)
}

// 年度のフォルダにある、食い違ったときの写し（<名前>.conflict-…json）を、元のファイルの名前ごとに読む
async function conflictCopiesIn(target: YearsStorage, folder: string): Promise<Record<string, unknown>> {
  const copies: Record<string, unknown> = {}
  for (const { name } of await target.inner.listDir(folder)) {
    const matched = /^(.+)\.conflict-.+\.json$/.exec(name)
    if (matched !== null) copies[`${matched[1]}.json`] = JSON.parse(await target.inner.readText(folder, name))
  }
  return copies
}

describe('一覧の保存で食い違ったときも、一覧の変更とあとの変更を一緒に持つ', () => {
  const movedFolder = `../移動先/2027_${OFFICE}.keiricho`

  async function removeOnConflict() {
    const page = await missingPrevious()
    await saveOfficeElsewhere(page.target, third)
    await pressInRow(page, 2027, '一覧から外す')
    expect(page.store.hasSaveConflict.value).toBe(true)
    return page
  }

  async function chooseOnConflict() {
    const page = await missingPrevious()
    await saveOfficeElsewhere(page.target, third)
    page.target.picks.push(moved)
    await pressInRow(page, 2027, '選び直す')
    expect(page.store.hasSaveConflict.value).toBe(true)
    return page
  }

  it('一覧から外して上書きすると、一覧と開始残高の前の年を両方書き、知らせが消える', async () => {
    const { store, target, wrapper } = await removeOnConflict()

    expect(await store.resolveConflictByOverwrite()).toBeNull()
    await settle(store)

    expect((await readOfficeIn(target.storage, third)).years.some((row) => row.year === 2027)).toBe(false)
    const saved = await readYearIn(target.storage, third, yearFileOf(2028))
    expect(saved.opening).toMatchObject({ mode: 'manual', from: null, fromRevision: null })
    expect(openingOf(saved, ACCOUNT.cash)).toBe(39000)
    expect(store.openingFollow.value.type).not.toBe('missing')
    expect(statusNotices(wrapper, NOTICE)).toHaveLength(0)
  })

  it('一覧から外して読み直すと、一覧と開始残高の前の年を両方写しに残し、開いた帳簿はディスクの内容のまま', async () => {
    const { store, target } = await removeOnConflict()
    const diskYear = await target.storage.readText(third, yearFileOf(2028))

    expect(await store.resolveConflictByReload()).toBeNull()
    await settle(store)

    const copies = await conflictCopiesIn(target, third)
    expect((copies[OFFICE_FILE] as OfficeFile).years.some((row) => row.year === 2027)).toBe(false)
    expect((copies[yearFileOf(2028)] as YearFile).opening.from).toBeNull()
    expect(openOfficeOf(store).years.some((row) => row.year === 2027)).toBe(true)
    expect(openYearOf(store).opening.from).not.toBeNull()
    expect(await target.storage.readText(third, yearFileOf(2028))).toBe(diskYear)
  })

  it('選び直して上書きすると、一覧の場所と開始残高の前の年を両方書き、開始残高を前の年に合わせる', async () => {
    const { store, target } = await chooseOnConflict()

    expect(await store.resolveConflictByOverwrite()).toBeNull()
    await settle(store)

    expect(await readOfficeIn(target.storage, third)).toMatchObject({ years: [sibling(2026), entry(2027, movedFolder), entry(2028, '.')] })
    const saved = await readYearIn(target.storage, third, yearFileOf(2028))
    expect(saved.opening.from).toBe(`${movedFolder}/2027.json`)
    expect(openingOf(saved, ACCOUNT.cash)).toBe(49000)
    expect(store.openingFollow.value.type).not.toBe('missing')
  })

  it('選び直して読み直すと、一覧の場所と開始残高の前の年を両方写しに残し、開いた帳簿はディスクの内容のまま', async () => {
    const { store, target } = await chooseOnConflict()
    const diskYear = await target.storage.readText(third, yearFileOf(2028))

    expect(await store.resolveConflictByReload()).toBeNull()
    await settle(store)

    const copies = await conflictCopiesIn(target, third)
    expect((copies[OFFICE_FILE] as OfficeFile).years).toEqual([sibling(2026), entry(2027, movedFolder), entry(2028, '.')])
    expect((copies[yearFileOf(2028)] as YearFile).opening.from).toBe(`${movedFolder}/2027.json`)
    expect(openOfficeOf(store).years).toEqual([sibling(2026), sibling(2027), entry(2028, '.')])
    expect(await target.storage.readText(third, yearFileOf(2028))).toBe(diskYear)
  })
})

it('科目名を取り消し、やり直しても、外した翌年は戻らない', async () => {
  const page = await missingNext()
  const { store, wrapper, target } = page
  expect(store.changeAccounts({ type: 'rename', id: ACCOUNT.cash, name: '手元現金' }).ok).toBe(true)
  await settle(store)
  await pressInRow(page, 2027, '一覧から外す')
  expect(hasClickable(mainOf(wrapper), CREATE)).toBe(true)

  for (const [isRedo, name] of [[false, '現金'], [true, '手元現金']] as const) {
    await click(clickableByName(wrapper.get('nav'), '出納帳'))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, shiftKey: isRedo }))
    await settle(store)
    expect(openOfficeOf(store).accounts.find((account) => account.id === ACCOUNT.cash)?.name).toBe(name)
    expect(await readOfficeIn(target.storage, first)).toMatchObject({ years: [entry(2026, '.')] })
    await openYearsPage(wrapper)
    await settle(store)
    expect(hasClickable(mainOf(wrapper), CREATE)).toBe(true)
    expect(yearRows(wrapper).map((row) => row.label)).toEqual(['2026年'])
  }
})

it('確認方法9 確定済みから翌年を作っても、確定状態と仕訳を保つ', async () => {
  const { target } = await prepare()
  const { wrapper, store, session } = await show(target, first)
  await clickAndSettle(wrapper, store, '確定する')
  expect(openYearOf(store).status).toBe('closed')
  const before = await target.storage.readText(first, yearFileOf(2026))
  target.clearWrites()
  await clickAndSettle(wrapper, store, CREATE)
  expect(store.folder.value).toBe(second)
  expect(target.bookWritesIn(first)).toEqual([`save:${OFFICE_FILE}`])
  expect(await target.storage.readText(first, yearFileOf(2026))).toBe(before)
  await session.openBook(first)
  await settle(store)
  await openYearsPage(wrapper)
  await settle(store)
  expect(yearRow(wrapper, '2026年')).toMatchObject({ status: '確定済み', voucherCount: '2' })
  expect(yearRow(wrapper, '2027年').actions).toContain('2027年を開く')
})

it('確認方法10 一覧のない既存の帳簿でも最近開いた翌年を見つける', async () => {
  const { target, work } = await prepare()
  await writeNextYearBook(target, first, 2026)
  await seedList(target, first, undefined)
  await seedList(target, second, undefined)
  await openWith(work, second)
  const { wrapper, store } = await show(target, first)
  expect(yearRow(wrapper, '2027年').actions).toContain('2027年を開く')
  expect(hasClickable(mainOf(wrapper), CREATE)).toBe(false)
  expect(openOfficeOf(store)).toMatchObject({ years: [entry(2026, '.'), sibling(2027)] })
  expect(target.bookWrites()).toEqual([])
})

// 2026年の一覧にある2027年の場所に、壊れたその年の帳簿のファイル（fileName）だけを置く
async function brokenNext(fileName: string) {
  const { target } = await prepare()
  await writeNextYearBook(target, first, 2026)
  await seedList(target, first, [entry(2026, '.'), sibling(2027)])
  const office = await readOfficeIn(target.inner, second)
  await target.inner.removeFile(second, yearFileOf(2027))
  await target.inner.saveText(second, fileName, '{', office.savedBy)
  return { target, ...await show(target, first) }
}

it('一覧の年の場所に別の年の壊れたファイルしかなければ、見つからないとして、選び直し・一覧から外すを出す', async () => {
  const page = await brokenNext(yearFileOf(2025))
  const { target, wrapper } = page
  const row = yearRow(wrapper, '2027年')
  expect(row.status).toBe(MISSING)
  expect(Array.from(row.element.querySelectorAll('button'), (button) => button.textContent?.trim()).sort()).toEqual(['一覧から外す', '選び直す'])

  await pressInRow(page, 2027, '一覧から外す')
  expect(yearRows(wrapper).map((item) => item.label)).toEqual(['2026年'])
  expect(hasClickable(mainOf(wrapper), CREATE)).toBe(true)
  expect(await target.inner.readText(second, yearFileOf(2025))).toBe('{')
})

it('一覧の年の場所に別の年の壊れたファイルしかなくても、選び直すと正しい場所を保存して表から開ける', async () => {
  const page = await brokenNext(yearFileOf(2025))
  const { target, wrapper, store } = page
  target.places.push(moved)
  await writeNextYearBook(target, first, 2026, { from: `../../2026_${OFFICE}.keiricho/2026.json` })
  target.picks.push(moved)
  await pressInRow(page, 2027, '選び直す')
  expect(await readOfficeIn(target.storage, first)).toMatchObject({ years: [entry(2026, '.'), entry(2027, `../移動先/2027_${OFFICE}.keiricho`)] })
  await openRow(wrapper, '2027年')
  expect(store.folder.value).toBe(moved)
})

it('一覧の年のファイルそのものが壊れていれば、見つからないとはせず、仕訳と所得金額を空にする', async () => {
  const { target, wrapper } = await brokenNext(yearFileOf(2027))
  const row = yearRow(wrapper, '2027年')
  expect(row.status).not.toBe(MISSING)
  expect(row).toMatchObject({ voucherCount: '', income: '', actions: ['2027年を開く'] })
  expect(target.bookWrites()).toEqual([])
})

it('前の年を外しても、opening のアプリが知らないキーを残す', async () => {
  const page = await missingPrevious()
  const { target, wrapper, store, session } = page
  const stored = JSON.parse(await target.inner.readText(third, yearFileOf(2028)))
  await target.inner.saveText(third, yearFileOf(2028), JSON.stringify({ ...stored, opening: { ...stored.opening, extra: { value: 7 } } }), stored.savedBy)
  await session.openBook(third)
  await settle(store)
  await openYearsPage(wrapper)
  await settle(store)
  const files = [OFFICE_FILE, yearFileOf(2027)]
  const before = await textsOf(target.inner, moved, files)

  await pressInRow(page, 2027, '一覧から外す')

  const saved = JSON.parse(await target.storage.readText(third, yearFileOf(2028)))
  expect(saved.opening).toEqual({ mode: 'manual', from: null, fromRevision: null, extra: { value: 7 } })
  expect(openingOf(saved, ACCOUNT.cash)).toBe(39000)
  expect(statusNotices(wrapper, NOTICE)).toHaveLength(0)
  expect(await textsOf(target.inner, moved, files)).toEqual(before)
})

it('一覧だけを補った帳簿で事業所のファイルだけを変えると、一覧と一緒に office.json だけを書く', async () => {
  const { target, work } = await prepare()
  await writeNextYearBook(target, first, 2026)
  await seedList(target, second, [sibling(2026), entry(2027, '.')])
  await openWith(work, second)
  const { store } = await show(target, first)
  expect(openOfficeOf(store)).toMatchObject({ years: [entry(2026, '.'), sibling(2027)] })
  const yearText = await target.storage.readText(first, yearFileOf(2026))

  const procedure = { from: '2027-01-01', operator: '架空 太郎', deadline: '取引の翌月末まで', location: '事務所のパソコン', other: '' }
  expect(store.saveProcedure({ procedure, mode: 'fix' })).toEqual({ ok: true })
  await settle(store)

  expect(target.bookWrites()).toEqual([{ kind: 'save', folder: first, path: OFFICE_FILE }])
  expect(await readOfficeIn(target.storage, first)).toMatchObject({ years: [entry(2026, '.'), sibling(2027)], procedures: [procedure] })
  expect(await target.storage.readText(first, yearFileOf(2026))).toBe(yearText)
})

// ダブルクリックの2回目（detail が2のクリック）を、その行のボタンに送る
async function pressSecondClick({ wrapper, store }: Page, year: number, label: string) {
  const button = Array.from(yearRow(wrapper, `${year}年`).element.querySelectorAll('button')).find((found) => found.textContent?.trim() === label)
  if (button === undefined) throw new Error(`${year}年の「${label}」が無い`)
  button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 }))
  await settle(store)
}

it('「一覧から外す」の2回目のクリックが、行が消えて真下に来た「確定する」に当たっても、確定しない', async () => {
  const { target } = await prepare()
  await seedList(target, first, [entry(2026, '.'), sibling(2027)])
  const page = await show(target, first)

  await pressInRow(page, 2027, '一覧から外す')
  await pressSecondClick(page, 2026, '確定する')
  expect((await readYearIn(target.inner, first, '2026.json')).status).toBe('open')

  await pressInRow(page, 2026, '確定する')
  expect((await readYearIn(target.inner, first, '2026.json')).status).toBe('closed')
})

it('「確定する」の2回目のクリックが、入れ替わった「確定を解除」に当たっても、解除しない', async () => {
  const { target } = await prepare()
  const page = await show(target, first)

  await pressInRow(page, 2026, '確定する')
  await pressSecondClick(page, 2026, '確定を解除')
  expect((await readYearIn(target.inner, first, '2026.json')).status).toBe('closed')
})

// いちばん古いバックアップの時点に、その年の帳簿のファイルを戻す
async function restoreOldestYear({ store }: Page) {
  const backups = await store.listBackups('year')
  expect(await store.restoreBackup('year', backups[backups.length - 1].name)).toEqual({ ok: true })
  await settle(store)
}

it('確定済みで前の年を選び直してから確定を解除すると、選び直した場所につながり、開始残高が合う', async () => {
  const page = await missingPrevious(true)
  const { wrapper, store, target } = page
  target.picks.push(moved)
  await pressInRow(page, 2027, '選び直す')
  await clickAndSettle(wrapper, store, '確定を解除')

  expect(statusNotices(wrapper, NOTICE)).toHaveLength(0)
  const saved = await readYearIn(target.inner, third, yearFileOf(2028))
  expect(saved.opening.from).toBe(`../移動先/2027_${OFFICE}.keiricho/2027.json`)
  expect(openingOf(saved, ACCOUNT.cash)).toBe(49000)
})

it('前の年を選び直したあと、年度を選び直す前の時点に戻しても、選び直した場所につながる', async () => {
  const page = await missingPrevious()
  const { wrapper, store, target } = page
  await store.saveCurrentPoint()
  target.picks.push(moved)
  await pressInRow(page, 2027, '選び直す')
  await restoreOldestYear(page)

  expect(statusNotices(wrapper, NOTICE)).toHaveLength(0)
  expect(openingOf(openYearOf(store), ACCOUNT.cash)).toBe(49000)
})

it('確定済みで前の年を外してから確定を解除すると、見つからない行がまた出て、外すと知らせが消える', async () => {
  const page = await missingPrevious(true)
  const { wrapper, store, target } = page
  await pressInRow(page, 2027, '一覧から外す')
  expect(yearRows(wrapper).map((row) => row.label)).toEqual(['2028年', '2026年'])
  await clickAndSettle(wrapper, store, '確定を解除')
  expect(statusNotices(wrapper, NOTICE)).toHaveLength(1)
  expect(yearRow(wrapper, '2027年').status).toBe(MISSING)

  await pressInRow(page, 2027, '一覧から外す')
  expect(statusNotices(wrapper, NOTICE)).toHaveLength(0)
  expect(yearRows(wrapper).map((row) => row.label)).toEqual(['2028年', '2026年'])
  expect((await readYearIn(target.inner, third, yearFileOf(2028))).opening.from).toBeNull()
})

it('前の年を外したあと、年度を外す前の時点に戻しても、見つからない行からまた外せる', async () => {
  const page = await missingPrevious()
  const { wrapper, store } = page
  await store.saveCurrentPoint()
  await pressInRow(page, 2027, '一覧から外す')
  await restoreOldestYear(page)
  expect(statusNotices(wrapper, NOTICE)).toHaveLength(1)

  await pressInRow(page, 2027, '一覧から外す')
  expect(statusNotices(wrapper, NOTICE)).toHaveLength(0)
  expect(openYearOf(store).opening.from).toBeNull()
})

it('写した帳簿を開いたとき、読めない前の年を、最近開いた元の帳簿の場所に替えない', async () => {
  const { target, work } = await prepare()
  await writeNextYearBook(target, first, 2026)
  await seedList(target, second, [sibling(2026), entry(2027, '.')])
  await openWith(work, second)
  const copy = `/memory/写し/2027_${OFFICE}.keiricho`
  target.places.push(copy)
  await target.inner.createYearFolder('写し')
  const files = [OFFICE_FILE, yearFileOf(2027)]
  const texts = await textsOf(target.inner, second, files)
  for (const file of files) await target.inner.saveText(copy, file, texts[file as keyof typeof texts], 'd_c0pyc0pyc0py')

  const { wrapper, store } = await show(target, copy)
  expect(yearRow(wrapper, '2026年').status).toBe(MISSING)
  expect(openOfficeOf(store).years).toEqual([sibling(2026), entry(2027, '.')])
})
