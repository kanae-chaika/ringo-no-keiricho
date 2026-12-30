// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_AMOUNT } from '@core/io'
import { emptyCardRowInput } from '@core/ledger'
import type { CardRowInput, CardValues } from '@core/ledger'
import type { YearFile } from '@core/model'
import { parseSettings, serializeSettings } from '../../src/stores/appSettings'
import type { LedgerStore } from '../../src/stores/ledger'
import { click, clickableByName, compact, hasClickable, textOf } from './mountApp'
import { clickInDialog, openNoticeDialog } from './procedures'
import {
  OFFICE,
  OFFICE_FILE,
  accountByName,
  accountByRole,
  closeYearFile,
  createFilledBook,
  createYearsStorage,
  deferred,
  folderOf,
  mainOf,
  mountBook,
  openOfficeOf,
  openRow,
  openWith,
  openYearOf,
  openYearsPage,
  openingOf,
  readOfficeIn,
  readYearIn,
  saveCashIncome,
  settle,
  setupWorkStore,
  statusNotices,
  textsOf,
  writeNextYearBook,
  writeSameOfficeBook,
  writeYearIn,
  yearFileOf,
  yearRow,
  yearRows,
} from './yearsPage'
import type { NextYearOptions, YearsStorage } from './yearsPage'
import { ACCOUNT, storageWithOpenRequests } from './support'

enableAutoUnmount(afterEach)

// Issue 旧#53 のうち、翌年の開始残高を前の年に合わせる動き（要件定義.md 6章、保存形式.md 4.1・4.2・4.7）。order の AC4 と、人の回答【2】【3】。
// 前の年（2025年）と翌年（2026年）の年度のフォルダを保存先に用意し、翌年の帳簿を画面で開いて確かめる。
// 金額は tests/app/yearsPage.ts の架空の帳簿から手で計算したもの。前の年の終了残高は 現金 39,000、翌年の元入金は 39,000。

const PREVIOUS = 2025
const YEAR = 2026
const PREVIOUS_FILE = yearFileOf(PREVIOUS)
const YEAR_FILE = yearFileOf(YEAR)
const PREVIOUS_FOLDER = folderOf(PREVIOUS)
const YEAR_FOLDER = folderOf(YEAR)
const CLOSED_AT = '2026-01-08T10:00:00+09:00'

const REBUILD_TITLE = '開始残高を作り直しますか？'
const REBUILD_BODY = `前の年（${PREVIOUS}年）の帳簿が確定し直されています。作り直すと、開始残高が前の年の終了残高に合います。`
const KEEP = 'そのままにする'
const REBUILD = '作り直す'
const MISSING = '前の年の帳簿が見つかりません'
const CHOOSE_AGAIN = '選び直す'
const FOLLOWING_NOTE = `開始残高は、前の年（${PREVIOUS}年）の終了残高に合わせています。`

type Prepared = { target: YearsStorage; work: LedgerStore }

// 前の年の帳簿を作り、その内容から翌年の帳簿を保存先に作る（まだ、どちらも画面では開いていない）
async function prepare(options: NextYearOptions = {}): Promise<Prepared> {
  const target = createYearsStorage()
  const work = await setupWorkStore(target.storage)
  await createFilledBook(work, { year: PREVIOUS })
  await writeNextYearBook(target, PREVIOUS_FOLDER, PREVIOUS, options)
  return { target, work }
}

// 別に起動したアプリで、前の年に現金の売上 10,000 を足す（前の年の終了残高は 現金 49,000、翌年の元入金は 49,000 になる）
async function addSaleToPrevious(work: LedgerStore): Promise<void> {
  await openWith(work, PREVIOUS_FOLDER)
  saveCashIncome(work, 10000, 'あとから足した売上', '9/1')
  await work.flushSaves()
}

// 前の年の帳簿を、最近開いた帳簿の一覧・最後に開いた帳簿・見ていた画面の記録から外し、読み書きできる範囲からも外す。年度のフォルダの中身は残る。
// 画面には、開いている帳簿を一覧から外す操作が無いので、設定のファイルと保存先を直接使って用意する
async function forgetPrevious({ target }: Prepared): Promise<void> {
  const text = await target.storage.readSettings()
  const settings = text === null ? null : parseSettings(text)
  if (settings === null) throw new Error('設定が保存されていない')
  const { [PREVIOUS_FOLDER]: _removed, ...books } = settings.books
  await target.storage.writeSettings(
    serializeSettings({
      ...settings,
      recentBooks: settings.recentBooks.filter((book) => book.folder !== PREVIOUS_FOLDER),
      lastBook: settings.lastBook === PREVIOUS_FOLDER ? null : settings.lastBook,
      books,
    }),
  )
  await target.revokeAccess(PREVIOUS_FOLDER)
}

// 前の年を確定済みにする（revision が1進む）
async function closePrevious({ target }: Prepared): Promise<void> {
  await closeYearFile(target.inner, PREVIOUS_FOLDER, PREVIOUS_FILE, CLOSED_AT)
}

// 翌年の帳簿を、画面で開く。開く直前の、翌年の2つのファイルの文字列も返す
async function openNextYear({ target }: Prepared, folder: string = YEAR_FOLDER) {
  const fileNames = [OFFICE_FILE, folder === PREVIOUS_FOLDER ? PREVIOUS_FILE : YEAR_FILE]
  const texts = await textsOf(target.storage, folder, fileNames)
  const previousTexts = (await target.storage.isYearFolderAvailable(PREVIOUS_FOLDER)) ? await textsOf(target.storage, PREVIOUS_FOLDER, [OFFICE_FILE, PREVIOUS_FILE]) : null
  target.clearWrites()
  const mounted = await mountBook(target.storage, folder, '2026-01-10T09:30:00+09:00')
  await settle(mounted.store)
  return { ...target, ...mounted, folder, fileNames, texts, previousTexts }
}

type Opened = Awaited<ReturnType<typeof openNextYear>>

function capitalId(store: LedgerStore): string {
  return accountByRole(openYearOf(store), 'capital').id
}

// 開いただけでは、翌年の年度のフォルダにも前の年の年度のフォルダにも、帳簿のファイルを何も書かず、文字列も変わらない
// （開いたときに取る、その日の自動のバックアップは、帳簿のファイルではないので数えない）
async function expectNothingWritten(opened: Opened): Promise<void> {
  expect(opened.bookWrites()).toEqual([])
  expect(await textsOf(opened.storage, opened.folder, opened.fileNames)).toEqual(opened.texts)
}

async function expectPreviousUntouched(opened: Opened): Promise<void> {
  expect(opened.bookWritesIn(PREVIOUS_FOLDER)).toEqual([])
  if (opened.previousTexts !== null) expect(await textsOf(opened.storage, PREVIOUS_FOLDER, [OFFICE_FILE, PREVIOUS_FILE])).toEqual(opened.previousTexts)
}

function requireDialog(): HTMLElement {
  const dialog = openNoticeDialog()
  if (dialog === null) throw new Error('窓が出ていない')
  return dialog
}

describe('前の年が未確定の間', () => {
  it('前の年に伝票を足してから翌年を開くと、開始残高が前の年の今の終了残高になり、開いただけではファイルに書かない', async () => {
    const prepared = await prepare()
    await addSaleToPrevious(prepared.work)
    const previous = await readYearIn(prepared.target.storage, PREVIOUS_FOLDER, PREVIOUS_FILE)

    const opened = await openNextYear(prepared)

    const year = openYearOf(opened.store)
    expect(openingOf(year, ACCOUNT.cash)).toBe(49000)
    expect(openingOf(year, capitalId(opened.store))).toBe(49000)
    expect(year.opening).toMatchObject({ mode: 'followPrevious', fromRevision: previous.revision })
    expect(openNoticeDialog()).toBeNull()
    // 利用者の変更ではないので、取り消すものは無い
    expect(opened.store.canUndo.value).toBe(false)
    await expectNothingWritten(opened)
    await expectPreviousUntouched(opened)
  })

  it('合わせた開始残高は、次に利用者が帳簿を変えたときに一緒に保存し、履歴には「自動」で残す', async () => {
    const prepared = await prepare()
    await addSaleToPrevious(prepared.work)
    const opened = await openNextYear(prepared)

    saveCashIncome(opened.store, 700, '翌年の売上', '1/9')
    await settle(opened.store)

    const saved = await readYearIn(opened.storage, YEAR_FOLDER, YEAR_FILE)
    expect(openingOf(saved, ACCOUNT.cash)).toBe(49000)
    expect(openingOf(saved, accountByRole(saved, 'capital').id)).toBe(49000)
    expect(saved.vouchers).toHaveLength(1)
    const openingEntries = saved.history.filter((entry) => entry.target === 'opening')
    expect(openingEntries.map((entry) => [entry.id, entry.cause]).sort()).toEqual(
      [
        [ACCOUNT.cash, 'auto'],
        [accountByRole(saved, 'capital').id, 'auto'],
      ].sort(),
    )
    await expectPreviousUntouched(opened)
  })

  it('前の年が変わっていなければ、開いても開始残高は同じで、何も書かない', async () => {
    const prepared = await prepare()

    const opened = await openNextYear(prepared)

    expect(openingOf(openYearOf(opened.store), ACCOUNT.cash)).toBe(39000)
    saveCashIncome(opened.store, 700, '翌年の売上', '1/9')
    await settle(opened.store)
    expect((await readYearIn(opened.storage, YEAR_FOLDER, YEAR_FILE)).history.filter((entry) => entry.target === 'opening')).toEqual([])
  })

  it('前の年で足した、終了残高のある勘定科目が翌年に無ければ、同じ ID で翌年の2つのファイルに足して合わせる', async () => {
    const prepared = await prepare()
    await openWith(prepared.work, PREVIOUS_FOLDER)
    expect(prepared.work.changeAccounts({ type: 'addAccount', category: 'cash', name: '架空の預金', kana: 'KAKUUNOYOKIN', opening: 5000, formLine: null })).toEqual({ ok: true })
    await prepared.work.flushSaves()
    const added = accountByName(await readYearIn(prepared.target.storage, PREVIOUS_FOLDER, PREVIOUS_FILE), '架空の預金')

    const opened = await openNextYear(prepared)

    expect(openingOf(openYearOf(opened.store), added.id)).toBe(5000)
    expect(openOfficeOf(opened.store).accounts.map((account) => account.id)).toContain(added.id)
    await expectNothingWritten(opened)

    saveCashIncome(opened.store, 700, '翌年の売上', '1/9')
    await settle(opened.store)

    expect(openingOf(await readYearIn(opened.storage, YEAR_FOLDER, YEAR_FILE), added.id)).toBe(5000)
    expect((await readOfficeIn(opened.storage, YEAR_FOLDER)).accounts.find((account) => account.id === added.id)?.name).toBe('架空の預金')
    await expectPreviousUntouched(opened)
  })

  it('足すと別の ID で同じ名前が重なるときは、どの開始残高も合わせず、年度の画面に赤い知らせを出す', async () => {
    const prepared = await prepare()
    // 同じ store で続けて足すので、2つの勘定科目の ID は別になる
    await openWith(prepared.work, YEAR_FOLDER)
    expect(prepared.work.changeAccounts({ type: 'addAccount', category: 'cash', name: '架空の預金', kana: 'KAKUUNOYOKIN', opening: 0, formLine: null })).toEqual({ ok: true })
    await prepared.work.flushSaves()
    await openWith(prepared.work, PREVIOUS_FOLDER)
    expect(prepared.work.changeAccounts({ type: 'addAccount', category: 'cash', name: '架空の預金', kana: 'KAKUUNOYOKIN', opening: 5000, formLine: null })).toEqual({ ok: true })
    saveCashIncome(prepared.work, 10000, 'あとから足した売上', '9/1')
    await prepared.work.flushSaves()
    const inPrevious = accountByName(await readYearIn(prepared.target.storage, PREVIOUS_FOLDER, PREVIOUS_FILE), '架空の預金')
    const inNext = accountByName(await readYearIn(prepared.target.storage, YEAR_FOLDER, YEAR_FILE), '架空の預金')
    expect(inPrevious.id).not.toBe(inNext.id)

    const opened = await openNextYear(prepared)

    const year = openYearOf(opened.store)
    expect(year.accounts.map((account) => account.id)).not.toContain(inPrevious.id)
    // 売上 10,000 の分も合わせない（保存されている値のまま）
    expect(openingOf(year, ACCOUNT.cash)).toBe(39000)
    expect(openingOf(year, capitalId(opened.store))).toBe(39000)
    expect(openingOf(year, inNext.id)).toBe(0)
    await expectNothingWritten(opened)
    // 知らせは年度の画面にだけ出す
    const message = '前の年の「架空の預金」が、この年の別の勘定科目と同じ名前なので、開始残高を合わせられません'
    expect(statusNotices(opened.wrapper, message)).toHaveLength(0)
    await openYearsPage(opened.wrapper)
    expect(statusNotices(opened.wrapper, message)).toHaveLength(1)
  })
})

// 年をまたぐカードの引き落とし（要件定義.md 6章）。カードが原因で合わせられないときは、原因に合う知らせを出す
describe('カードが原因で、前の年に合わせられないとき', () => {
  const useInput = (store: LedgerStore, dateInput: string, amountInput: string, patch: Partial<CardRowInput> = {}): CardRowInput => ({
    ...emptyCardRowInput(),
    dateInput,
    accountId: accountByName(openYearOf(store), '消耗品費').id,
    text: '架空の利用',
    amountInput,
    ...patch,
  })

  // 帳簿にある口座（accountName）から落ちるカード（月末締め・翌月27日払い）を足す
  function addBookCard(store: LedgerStore, name: string, accountName: string): string {
    const values: CardValues = { name, payFrom: { type: 'book', accountId: accountByName(openYearOf(store), accountName).id, subAccountId: null }, closingDay: 31, payMonthOffset: 1, payDay: 27, holidayRule: 'next' }
    const added = store.changeCards({ type: 'add', values })
    if (!added.ok || added.addedCardId === null) throw new Error(`カードを足せなかった: ${JSON.stringify(added)}`)
    return added.addedCardId
  }

  function saveUse(store: LedgerStore, cardId: string, input: CardRowInput, cardUseId: string | null = null): string {
    const saved = store.saveCardUse({ cardUseId, cardId, input })
    if (!saved.ok || saved.cardUse === null) throw new Error(`利用を保存できなかった: ${JSON.stringify(saved)}`)
    return saved.cardUse.id
  }

  // 翌年に、同じ名前の別のカード（帳簿にない口座）がある
  async function sameCardName({ work }: Prepared): Promise<void> {
    await openWith(work, YEAR_FOLDER)
    expect(work.changeCards({ type: 'add', values: { name: '架空のカード', payFrom: { type: 'private' } } }).ok).toBe(true)
    await work.flushSaves()
    await openWith(work, PREVIOUS_FOLDER)
    saveUse(work, addBookCard(work, '架空のカード', '普通預金'), useInput(work, '12/10', '2500'))
    await work.flushSaves()
  }

  // 前の年のカードの引き落とし口座（終了残高が0円）が、翌年に無い
  async function missingPayAccount({ work }: Prepared): Promise<void> {
    await openWith(work, PREVIOUS_FOLDER)
    expect(work.changeAccounts({ type: 'addAccount', category: 'cash', name: '架空の口座', kana: 'KAKUUNOKOUZA', opening: 0, formLine: null })).toEqual({ ok: true })
    saveUse(work, addBookCard(work, '架空のカード', '架空の口座'), useInput(work, '12/10', '2500'))
    await work.flushSaves()
  }

  // 翌年の利用を前の年の分と同じ日に落とし、前の年の利用を上限の金額にする
  async function overLimit({ work }: Prepared): Promise<void> {
    await openWith(work, PREVIOUS_FOLDER)
    const cardId = addBookCard(work, '架空のカード', '普通預金')
    const useId = saveUse(work, cardId, useInput(work, '12/10', '2500'))
    await work.flushSaves()
    await openWith(work, YEAR_FOLDER)
    saveUse(work, cardId, useInput(work, '1/5', '1000', { payDateInput: '1/27' }))
    await work.flushSaves()
    await openWith(work, PREVIOUS_FOLDER)
    saveUse(work, cardId, useInput(work, '12/10', String(MAX_AMOUNT)), useId)
    await work.flushSaves()
  }

  it.each<[string, (prepared: Prepared) => Promise<void>, string]>([
    ['同じ名前の別のカードが翌年にある', sameCardName, '前の年のカード「架空のカード」が、この年の別のカードと同じ名前なので、開始残高と引き落としを合わせられません'],
    ['カードの引き落とし口座が翌年に無い', missingPayAccount, '前の年のカード「架空のカード」の引き落とし口座が、この年の勘定科目に無いので、開始残高と引き落としを合わせられません'],
    ['引き落としの合計が上限を超える', overLimit, '前の年から続くカードの引き落としの合計が上限を超えるので、開始残高と引き落としを合わせられません'],
  ])('%sときは、年度の画面に、その原因の赤い知らせだけを出し、何も書かない', async (_name, setup, message) => {
    const prepared = await prepare()
    await setup(prepared)

    const opened = await openNextYear(prepared)

    await expectNothingWritten(opened)
    await openYearsPage(opened.wrapper)
    expect(statusNotices(opened.wrapper, message)).toHaveLength(1)
    expect(statusNotices(opened.wrapper, '前の年')).toHaveLength(1)
  })
})

describe('前の年が確定済みのとき', () => {
  it('followPrevious の翌年を開くと、前の年の終了残高に合わせてから fixed にし、開いただけではファイルに書かない', async () => {
    const prepared = await prepare()
    await addSaleToPrevious(prepared.work)
    await closePrevious(prepared)
    const previous = await readYearIn(prepared.target.storage, PREVIOUS_FOLDER, PREVIOUS_FILE)

    const opened = await openNextYear(prepared)

    const year = openYearOf(opened.store)
    expect(openingOf(year, ACCOUNT.cash)).toBe(49000)
    expect(year.opening).toMatchObject({ mode: 'fixed', fromRevision: previous.revision })
    expect(openNoticeDialog()).toBeNull()
    await expectNothingWritten(opened)

    saveCashIncome(opened.store, 700, '翌年の売上', '1/9')
    await settle(opened.store)

    const saved = await readYearIn(opened.storage, YEAR_FOLDER, YEAR_FILE)
    expect(saved.opening).toMatchObject({ mode: 'fixed', fromRevision: previous.revision })
    expect(openingOf(saved, ACCOUNT.cash)).toBe(49000)
    await expectPreviousUntouched(opened)
  })
})

describe('開始残高が固まっている（fixed）翌年', () => {
  const fixed = (year: YearFile): YearFile => ({ ...year, opening: { ...year.opening, mode: 'fixed' } })

  // 翌年は fixed（前の年を確定したときの revision を覚えている）。そのあと前の年を解除し、change を入れて、確定し直す
  // beforeClose は、前の年を初めに確定する前に入れる変更（年をまたぐカードの利用など）
  async function prepareReclosed(change: (work: LedgerStore) => void, beforeClose?: (work: LedgerStore) => void): Promise<Prepared> {
    const target = createYearsStorage()
    const work = await setupWorkStore(target.storage)
    await createFilledBook(work, { year: PREVIOUS })
    if (beforeClose !== undefined) {
      await openWith(work, PREVIOUS_FOLDER)
      beforeClose(work)
      await work.flushSaves()
    }
    await closeYearFile(target.inner, PREVIOUS_FOLDER, PREVIOUS_FILE, CLOSED_AT)
    await writeNextYearBook(target, PREVIOUS_FOLDER, PREVIOUS, { edit: fixed })
    // 確定を解除する（保存先のその年の帳簿のファイルを、未確定にして書く）
    const closed = await readYearIn(target.inner, PREVIOUS_FOLDER, PREVIOUS_FILE)
    await writeYearIn(target.inner, PREVIOUS_FOLDER, PREVIOUS_FILE, { ...closed, status: 'open', closedAt: null, revision: closed.revision + 1 })
    await openWith(work, PREVIOUS_FOLDER)
    change(work)
    await work.flushSaves()
    return { target, work }
  }

  const addSale = (work: LedgerStore): void => saveCashIncome(work, 10000, 'あとから足した売上', '9/1')
  // 開始残高の変わらない変更（摘要を足す。office.json だけが変わる）と、その年の帳簿のファイルの保存（伝票を足して消す）
  const changeWithoutBalance = (work: LedgerStore): void => {
    saveCashIncome(work, 10000, 'あとから足した売上', '9/1')
    work.undo()
  }

  async function reclose(prepared: Prepared): Promise<void> {
    await openWith(prepared.work, YEAR_FOLDER)
    await closePrevious(prepared)
  }

  it('前の年を確定し直して終了残高が変わっていれば、作り直すかの窓を、決まった文言で出す', async () => {
    const prepared = await prepareReclosed(addSale)
    await reclose(prepared)

    const opened = await openNextYear(prepared)

    const dialog = requireDialog()
    expect(compact(document.getElementById(dialog.getAttribute('aria-labelledby') ?? '')?.textContent ?? '')).toBe(compact(REBUILD_TITLE))
    expect(compact(dialog.textContent ?? '')).toContain(compact(REBUILD_BODY))
    expect([...dialog.querySelectorAll('button')].map((item) => compact(item.textContent ?? ''))).toEqual([KEEP, REBUILD])
    // 答えるまでは、保存されている値のまま
    expect(openingOf(openYearOf(opened.store), ACCOUNT.cash)).toBe(39000)
    await expectNothingWritten(opened)
  })

  it('「そのままにする」は、開始残高を変えずに fromRevision だけを今の版にして保存し、開き直しても窓を出さない', async () => {
    const prepared = await prepareReclosed(addSale)
    await reclose(prepared)
    const previous = await readYearIn(prepared.target.storage, PREVIOUS_FOLDER, PREVIOUS_FILE)
    const opened = await openNextYear(prepared)
    const before = await readYearIn(opened.storage, YEAR_FOLDER, YEAR_FILE)

    await clickInDialog(requireDialog(), KEEP)
    await settle(opened.store)

    expect(openNoticeDialog()).toBeNull()
    const saved = await readYearIn(opened.storage, YEAR_FOLDER, YEAR_FILE)
    expect(saved.opening).toEqual({ ...before.opening, fromRevision: previous.revision })
    expect(saved.accounts).toEqual(before.accounts)
    await expectPreviousUntouched(opened)

    await opened.session.openBook(YEAR_FOLDER)
    await settle(opened.store)

    expect(openNoticeDialog()).toBeNull()
    expect(openingOf(openYearOf(opened.store), ACCOUNT.cash)).toBe(39000)
  })

  it('「作り直す」は、開始残高を前の年の終了残高に合わせて保存する', async () => {
    const prepared = await prepareReclosed(addSale)
    await reclose(prepared)
    const previous = await readYearIn(prepared.target.storage, PREVIOUS_FOLDER, PREVIOUS_FILE)
    const opened = await openNextYear(prepared)

    await clickInDialog(requireDialog(), REBUILD)
    await settle(opened.store)

    expect(openNoticeDialog()).toBeNull()
    const saved = await readYearIn(opened.storage, YEAR_FOLDER, YEAR_FILE)
    expect(openingOf(saved, ACCOUNT.cash)).toBe(49000)
    expect(openingOf(saved, accountByRole(saved, 'capital').id)).toBe(49000)
    expect(saved.opening).toMatchObject({ mode: 'fixed', fromRevision: previous.revision })
    expect(openingOf(openYearOf(opened.store), ACCOUNT.cash)).toBe(49000)
    await expectPreviousUntouched(opened)
  })

  it('確定し直しても開始残高が同じなら、窓を出さず、fromRevision だけを新しくし、次の変更まで書かない', async () => {
    const prepared = await prepareReclosed(changeWithoutBalance)
    await reclose(prepared)
    const previous = await readYearIn(prepared.target.storage, PREVIOUS_FOLDER, PREVIOUS_FILE)
    const stored = await readYearIn(prepared.target.storage, YEAR_FOLDER, YEAR_FILE)
    expect(stored.opening.fromRevision).not.toBe(previous.revision)

    const opened = await openNextYear(prepared)

    expect(openNoticeDialog()).toBeNull()
    const year = openYearOf(opened.store)
    expect(year.opening).toEqual({ ...stored.opening, fromRevision: previous.revision })
    expect(year.accounts).toEqual(stored.accounts)
    await expectNothingWritten(opened)

    saveCashIncome(opened.store, 700, '翌年の売上', '1/9')
    await settle(opened.store)

    expect((await readYearIn(opened.storage, YEAR_FOLDER, YEAR_FILE)).opening.fromRevision).toBe(previous.revision)
  })

  it('前の年の確定を解除している間は、窓を出さず、開始残高も変えない', async () => {
    const prepared = await prepareReclosed(addSale)
    await openWith(prepared.work, YEAR_FOLDER)
    const stored = await readYearIn(prepared.target.storage, YEAR_FOLDER, YEAR_FILE)

    const opened = await openNextYear(prepared)

    expect(openNoticeDialog()).toBeNull()
    expect(openYearOf(opened.store).opening).toEqual(stored.opening)
    expect(openingOf(openYearOf(opened.store), ACCOUNT.cash)).toBe(39000)
    await expectNothingWritten(opened)
  })

  describe('見つからない前の年を選び直したとき', () => {
    const STALE_FOLDER = `../無くなった場所/${PREVIOUS}_${OFFICE}.keiricho`
    const ENTRANCES = [
      ['上の知らせ', 'notice'],
      ['年度の行', 'row'],
    ] as const
    type Entrance = (typeof ENTRANCES)[number][1]

    // 翌年の opening.from を、年度のフォルダの無い場所に変える。行から選び直すときは、一覧にもその場所の前の年を入れ、
    // 前の年を最近開いた帳簿から外す（最近開いた帳簿から見つけて、行が「見つかりません」にならないため）
    async function moveAway(prepared: Prepared, entrance: Entrance): Promise<YearFile> {
      const { inner } = prepared.target
      const stored = await readYearIn(inner, YEAR_FOLDER, YEAR_FILE)
      const moved = { ...stored, opening: { ...stored.opening, from: `${STALE_FOLDER}/${PREVIOUS_FILE}` } }
      await writeYearIn(inner, YEAR_FOLDER, YEAR_FILE, moved)
      if (entrance === 'row') {
        const office = await readOfficeIn(inner, YEAR_FOLDER)
        const years = [{ year: PREVIOUS, folder: STALE_FOLDER }, { year: YEAR, folder: '.' }]
        await inner.saveText(YEAR_FOLDER, OFFICE_FILE, JSON.stringify({ ...office, years }), office.savedBy)
        await forgetPrevious(prepared)
      }
      return moved
    }

    async function chooseFrom(opened: Opened, entrance: Entrance): Promise<void> {
      await openYearsPage(opened.wrapper)
      opened.picks.push(PREVIOUS_FOLDER)
      const scope = entrance === 'notice' ? statusNotices(opened.wrapper, MISSING)[0].element : yearRow(opened.wrapper, `${PREVIOUS}年`).element
      const buttons = Array.from(scope.querySelectorAll('button')).filter((button) => compact(button.textContent ?? '') === CHOOSE_AGAIN)
      expect(buttons).toHaveLength(1)
      buttons[0].click()
      await settle(opened.store)
    }

    it.each(ENTRANCES)('%sから、確定を解除している前の年を選ぶと、場所だけを変え、固めた開始残高と元にした revision を残す', async (_, entrance) => {
      const prepared = await prepareReclosed(addSale)
      const moved = await moveAway(prepared, entrance)
      const opened = await openNextYear(prepared)

      await chooseFrom(opened, entrance)

      expect(openNoticeDialog()).toBeNull()
      const saved = await readYearIn(opened.storage, YEAR_FOLDER, YEAR_FILE)
      expect(saved.opening).toEqual({ ...moved.opening, from: `../${PREVIOUS}_${OFFICE}.keiricho/${PREVIOUS_FILE}` })
      expect(saved.accounts).toEqual(moved.accounts)
      expect(saved.vouchers).toEqual(moved.vouchers)
      expect(openingOf(openYearOf(opened.store), ACCOUNT.cash)).toBe(39000)
      expect(statusNotices(opened.wrapper, MISSING)).toHaveLength(0)
      await expectPreviousUntouched(opened)
    })

    it.each(ENTRANCES)('%sから、確定し直して終了残高が変わった前の年を選ぶと、作り直すかの窓を出し、答えるまで開始残高を変えない', async (_, entrance) => {
      const prepared = await prepareReclosed(addSale)
      await reclose(prepared)
      const previous = await readYearIn(prepared.target.inner, PREVIOUS_FOLDER, PREVIOUS_FILE)
      const moved = await moveAway(prepared, entrance)
      const opened = await openNextYear(prepared)

      await chooseFrom(opened, entrance)

      const dialog = requireDialog()
      expect(compact(dialog.textContent ?? '')).toContain(compact(REBUILD_BODY))
      const beforeAnswer = await readYearIn(opened.storage, YEAR_FOLDER, YEAR_FILE)
      expect(beforeAnswer.opening).toMatchObject({ mode: 'fixed', fromRevision: moved.opening.fromRevision })
      expect(beforeAnswer.accounts).toEqual(moved.accounts)
      expect(beforeAnswer.vouchers).toEqual(moved.vouchers)
      expect(openingOf(openYearOf(opened.store), ACCOUNT.cash)).toBe(39000)

      await clickInDialog(dialog, REBUILD)
      await settle(opened.store)

      const saved = await readYearIn(opened.storage, YEAR_FOLDER, YEAR_FILE)
      expect(saved.opening).toMatchObject({ mode: 'fixed', fromRevision: previous.revision })
      expect(openingOf(saved, ACCOUNT.cash)).toBe(49000)
    })

    it('選び直して出た窓で「そのままにする」と、開始残高を変えずに元にした revision だけを新しくし、開き直しても窓を出さない', async () => {
      const prepared = await prepareReclosed(addSale)
      await reclose(prepared)
      const previous = await readYearIn(prepared.target.inner, PREVIOUS_FOLDER, PREVIOUS_FILE)
      const moved = await moveAway(prepared, 'notice')
      const opened = await openNextYear(prepared)
      await chooseFrom(opened, 'notice')

      await clickInDialog(requireDialog(), KEEP)
      await settle(opened.store)

      expect(openNoticeDialog()).toBeNull()
      const saved = await readYearIn(opened.storage, YEAR_FOLDER, YEAR_FILE)
      expect(saved.opening).toEqual({ ...moved.opening, from: `../${PREVIOUS}_${OFFICE}.keiricho/${PREVIOUS_FILE}`, fromRevision: previous.revision })
      expect(saved.accounts).toEqual(moved.accounts)
      expect(saved.vouchers).toEqual(moved.vouchers)
      await opened.session.openBook(YEAR_FOLDER)
      await settle(opened.store)
      expect(openNoticeDialog()).toBeNull()
      expect(openingOf(openYearOf(opened.store), ACCOUNT.cash)).toBe(39000)
    })

    it('選び直して出た窓を答えずに閉じると、場所だけを変え、開始残高と元にした revision は変えず、開き直すとまた聞く', async () => {
      const prepared = await prepareReclosed(addSale)
      await reclose(prepared)
      const moved = await moveAway(prepared, 'notice')
      const opened = await openNextYear(prepared)
      await chooseFrom(opened, 'notice')

      ;(requireDialog() as HTMLDialogElement).close()
      await settle(opened.store)

      expect(openNoticeDialog()).toBeNull()
      const saved = await readYearIn(opened.storage, YEAR_FOLDER, YEAR_FILE)
      expect(saved.opening).toEqual({ ...moved.opening, from: `../${PREVIOUS}_${OFFICE}.keiricho/${PREVIOUS_FILE}` })
      expect(saved.accounts).toEqual(moved.accounts)
      expect(saved.vouchers).toEqual(moved.vouchers)
      await opened.session.openBook(YEAR_FOLDER)
      await settle(opened.store)
      expect(compact(requireDialog().textContent ?? '')).toContain(compact(REBUILD_BODY))
      expect(openingOf(openYearOf(opened.store), ACCOUNT.cash)).toBe(39000)
    })

    it('年をまたぐカードの引き落としも、答えるまでは選び直す前のまま残し、「作り直す」で前の年の利用に合わせる', async () => {
      let cardUseId = ''
      let cardId = ''
      const useOf = (work: LedgerStore, amountInput: string): CardRowInput => ({
        ...emptyCardRowInput(),
        dateInput: '12/10',
        accountId: accountByName(openYearOf(work), '消耗品費').id,
        text: '架空の利用',
        amountInput,
      })
      const prepared = await prepareReclosed(
        (work) => {
          const saved = work.saveCardUse({ cardUseId, cardId, input: useOf(work, '3500') })
          if (!saved.ok) throw new Error(`利用を変えられなかった: ${JSON.stringify(saved)}`)
        },
        (work) => {
          const payFrom = { type: 'book' as const, accountId: accountByName(openYearOf(work), '普通預金').id, subAccountId: null }
          const added = work.changeCards({ type: 'add', values: { name: '架空のカード', payFrom, closingDay: 31, payMonthOffset: 1, payDay: 27, holidayRule: 'next' } })
          if (!added.ok || added.addedCardId === null) throw new Error('カードを足せなかった')
          cardId = added.addedCardId
          const saved = work.saveCardUse({ cardUseId: null, cardId, input: useOf(work, '2500') })
          if (!saved.ok || saved.cardUse === null) throw new Error('利用を保存できなかった')
          cardUseId = saved.cardUse.id
        },
      )
      await reclose(prepared)
      const moved = await moveAway(prepared, 'notice')
      // 翌年の伝票の金額（翌年の伝票は、年をまたぐ引き落としだけ）
      const amountsOf = (year: YearFile): (number | null)[] => year.vouchers.flatMap((voucher) => voucher.lines.flatMap((line) => [line.debit?.amount ?? null, line.credit?.amount ?? null]))
      expect(new Set(amountsOf(moved))).toEqual(new Set([2500]))
      const opened = await openNextYear(prepared)
      await chooseFrom(opened, 'notice')

      const dialog = requireDialog()
      const beforeAnswer = await readYearIn(opened.storage, YEAR_FOLDER, YEAR_FILE)
      expect(beforeAnswer.vouchers).toEqual(moved.vouchers)
      expect(openYearOf(opened.store).vouchers).toEqual(moved.vouchers)

      await clickInDialog(dialog, REBUILD)
      await settle(opened.store)

      const saved = await readYearIn(opened.storage, YEAR_FOLDER, YEAR_FILE)
      expect(new Set(amountsOf(saved))).toEqual(new Set([3500]))
    })

    it('確定し直しても開始残高が同じ前の年を選ぶと、窓を出さず、元にした revision だけを新しくする', async () => {
      const prepared = await prepareReclosed(changeWithoutBalance)
      await reclose(prepared)
      const previous = await readYearIn(prepared.target.inner, PREVIOUS_FOLDER, PREVIOUS_FILE)
      const moved = await moveAway(prepared, 'notice')
      expect(moved.opening.fromRevision).not.toBe(previous.revision)
      const opened = await openNextYear(prepared)

      await chooseFrom(opened, 'notice')

      expect(openNoticeDialog()).toBeNull()
      const saved = await readYearIn(opened.storage, YEAR_FOLDER, YEAR_FILE)
      expect(saved.opening).toMatchObject({ mode: 'fixed', fromRevision: previous.revision })
      expect(saved.accounts).toEqual(moved.accounts)
    })
  })
})

describe('合わせない帳簿', () => {
  it('開いている年度が確定済みなら、合わせず、fixed にもせず、窓も出さない', async () => {
    const prepared = await prepare()
    await addSaleToPrevious(prepared.work)
    await closeYearFile(prepared.target.inner, YEAR_FOLDER, YEAR_FILE, '2026-01-09T10:00:00+09:00')
    const stored = await readYearIn(prepared.target.storage, YEAR_FOLDER, YEAR_FILE)

    const opened = await openNextYear(prepared)

    expect(openYearOf(opened.store)).toEqual(stored)
    expect(openNoticeDialog()).toBeNull()
    await expectNothingWritten(opened)
    await openYearsPage(opened.wrapper)
    expect(statusNotices(opened.wrapper, MISSING)).toHaveLength(0)
  })

  it('確定済みの翌年の確定を解除すると、開始残高を前の年の今の終了残高に合わせて保存する', async () => {
    const prepared = await prepare()
    await addSaleToPrevious(prepared.work)
    await closeYearFile(prepared.target.inner, YEAR_FOLDER, YEAR_FILE, '2026-01-09T10:00:00+09:00')
    const opened = await openNextYear(prepared)
    expect(openingOf(openYearOf(opened.store), ACCOUNT.cash)).toBe(39000)
    await openYearsPage(opened.wrapper)

    await click(clickableByName(mainOf(opened.wrapper), '確定を解除'))
    await settle(opened.store)

    expect(openYearOf(opened.store).status).toBe('open')
    expect(openingOf(openYearOf(opened.store), ACCOUNT.cash)).toBe(49000)
    const saved = await readYearIn(opened.storage, YEAR_FOLDER, YEAR_FILE)
    expect(saved.status).toBe('open')
    expect(openingOf(saved, ACCOUNT.cash)).toBe(49000)
    expect(openingOf(saved, accountByRole(saved, 'capital').id)).toBe(49000)
    await expectPreviousUntouched(opened)
  })

  it('前の年のファイルが壊れていて読めないときは、保存されている値のまま開ける', async () => {
    const prepared = await prepare()
    await prepared.target.inner.saveText(PREVIOUS_FOLDER, PREVIOUS_FILE, '{ 壊れた中身', 'd_aaaaaaaaaaaa')
    const stored = await readYearIn(prepared.target.storage, YEAR_FOLDER, YEAR_FILE)

    const opened = await openNextYear(prepared)

    expect(openYearOf(opened.store).accounts).toEqual(stored.accounts)
    expect(openYearOf(opened.store).opening).toEqual(stored.opening)
    expect(textOf(mainOf(opened.wrapper).get('h1'))).toBe('出納帳')
    await expectNothingWritten(opened)
    expect(await opened.storage.readText(PREVIOUS_FOLDER, PREVIOUS_FILE)).toBe('{ 壊れた中身')
  })
})

describe('前の年の帳簿が見つからないとき', () => {
  const STALE_FROM = `../無くなった場所/${PREVIOUS}_${OFFICE}.keiricho/${PREVIOUS_FILE}`

  // 翌年の opening.from が、年度のフォルダの無い場所を指している
  async function prepareMissing(): Promise<Prepared> {
    const prepared = await prepare({ from: STALE_FROM })
    await addSaleToPrevious(prepared.work)
    return prepared
  }

  it('保存されている開始残高のまま開け、年度の画面にだけ、赤い知らせと「選び直す」を出す', async () => {
    const opened = await openNextYear(await prepareMissing())

    expect(openingOf(openYearOf(opened.store), ACCOUNT.cash)).toBe(39000)
    expect(statusNotices(opened.wrapper, MISSING)).toHaveLength(0)
    await click(clickableByName(opened.wrapper.get('nav'), '仕訳日記帳'))
    expect(statusNotices(opened.wrapper, MISSING)).toHaveLength(0)

    await openYearsPage(opened.wrapper)

    const notices = statusNotices(opened.wrapper, MISSING)
    expect(notices).toHaveLength(1)
    expect(hasClickable(notices[0], CHOOSE_AGAIN)).toBe(true)
    await expectNothingWritten(opened)
  })

  it('前の年が見つかる帳簿と、前の年の無い帳簿（手で入れた開始残高）では、知らせを出さない', async () => {
    const opened = await openNextYear(await prepare())
    await openYearsPage(opened.wrapper)
    expect(statusNotices(opened.wrapper, MISSING)).toHaveLength(0)

    await opened.session.openBook(PREVIOUS_FOLDER)
    await flushPromises()
    await openYearsPage(opened.wrapper)
    expect(statusNotices(opened.wrapper, MISSING)).toHaveLength(0)
  })

  it('確定済みの年度では、知らせを出さない', async () => {
    const prepared = await prepareMissing()
    await closeYearFile(prepared.target.inner, YEAR_FOLDER, YEAR_FILE, '2026-01-09T10:00:00+09:00')

    const opened = await openNextYear(prepared)
    await openYearsPage(opened.wrapper)

    expect(statusNotices(opened.wrapper, MISSING)).toHaveLength(0)
    expect(hasClickable(mainOf(opened.wrapper), CHOOSE_AGAIN)).toBe(false)
  })

  async function chooseAgain(opened: Opened, picked: string): Promise<void> {
    await openYearsPage(opened.wrapper)
    opened.picks.push(picked)
    await click(clickableByName(mainOf(opened.wrapper), CHOOSE_AGAIN))
    await settle(opened.store)
  }

  it('選び直すと、opening.from を選んだ場所への相対パスに書き直して保存し、開始残高が前の年の終了残高に合う', async () => {
    const opened = await openNextYear(await prepareMissing())

    await chooseAgain(opened, PREVIOUS_FOLDER)

    const saved = await readYearIn(opened.storage, YEAR_FOLDER, YEAR_FILE)
    expect(saved.opening.from).toBe(`../${PREVIOUS}_${OFFICE}.keiricho/${PREVIOUS_FILE}`)
    expect(openingOf(openYearOf(opened.store), ACCOUNT.cash)).toBe(49000)
    expect(statusNotices(opened.wrapper, MISSING)).toHaveLength(0)
    await expectPreviousUntouched(opened)
  })

  it('選び直した直後に、年度の表に前の年の行を出し、その行の「開く」で前の年の帳簿が開く', async () => {
    const prepared = await prepareMissing()
    // 最近開いた帳簿から外しておく（最近開いた帳簿としてではなく、opening.from でたどれる前の年として出ることを確かめるため）
    await forgetPrevious(prepared)
    const opened = await openNextYear(prepared)
    await openYearsPage(opened.wrapper)
    expect(yearRows(opened.wrapper).map((row) => row.label)).toEqual([`${YEAR}年`, `${PREVIOUS}年`])
    expect(yearRow(opened.wrapper, `${PREVIOUS}年`).status).toBe('見つかりません')

    await chooseAgain(opened, PREVIOUS_FOLDER)

    expect(yearRows(opened.wrapper).map((row) => row.label)).toEqual([`${YEAR}年`, `${PREVIOUS}年`])
    expect(yearRow(opened.wrapper, `${PREVIOUS}年`).actions).toEqual([`${PREVIOUS}年を開く`])
    await openRow(opened.wrapper, `${PREVIOUS}年`)
    await settle(opened.store)
    expect(opened.store.folder.value).toBe(PREVIOUS_FOLDER)
    expect(openYearOf(opened.store).year).toBe(PREVIOUS)
  })

  it('読み書きできる範囲から外した前の年を、同じ場所で選び直した直後にも、年度の表に前の年の行を出し、その行の「開く」で前の年の帳簿が開く', async () => {
    // opening.from は前の年の場所を指したまま。前の年の年度のフォルダを、読み書きできる範囲から外して読めなくしておく
    const prepared = await prepare()
    await addSaleToPrevious(prepared.work)
    await forgetPrevious(prepared)
    const opened = await openNextYear(prepared)
    await openYearsPage(opened.wrapper)
    const from = openYearOf(opened.store).opening.from
    expect(statusNotices(opened.wrapper, MISSING)).toHaveLength(1)
    expect(yearRows(opened.wrapper).map((row) => row.label)).toEqual([`${YEAR}年`, `${PREVIOUS}年`])
    expect(yearRow(opened.wrapper, `${PREVIOUS}年`).status).toBe('見つかりません')

    await chooseAgain(opened, PREVIOUS_FOLDER)

    expect((await readYearIn(opened.storage, YEAR_FOLDER, YEAR_FILE)).opening.from).toBe(from)
    expect(yearRows(opened.wrapper).map((row) => row.label)).toEqual([`${YEAR}年`, `${PREVIOUS}年`])
    expect(yearRow(opened.wrapper, `${PREVIOUS}年`).actions).toEqual([`${PREVIOUS}年を開く`])
    await openRow(opened.wrapper, `${PREVIOUS}年`)
    await settle(opened.store)
    expect(opened.store.folder.value).toBe(PREVIOUS_FOLDER)
    expect(openYearOf(opened.store).year).toBe(PREVIOUS)
  })

  it('読み書きできる範囲から外した前の年のファイルが読めないときも、同じ場所で選び直した直後に、年度の表に前の年の行を出して、仕訳と所得金額を空にする。どのファイルも変えない', async () => {
    const broken = '{ 壊れた中身'
    const prepared = await prepare()
    await forgetPrevious(prepared)
    await prepared.target.inner.saveText(PREVIOUS_FOLDER, PREVIOUS_FILE, broken, 'd_aaaaaaaaaaaa')
    const opened = await openNextYear(prepared)
    await openYearsPage(opened.wrapper)
    expect(yearRows(opened.wrapper).map((row) => row.label)).toEqual([`${YEAR}年`, `${PREVIOUS}年`])
    expect(yearRow(opened.wrapper, `${PREVIOUS}年`).status).toBe('見つかりません')

    await chooseAgain(opened, PREVIOUS_FOLDER)

    expect(yearRows(opened.wrapper).map((row) => row.label)).toEqual([`${YEAR}年`, `${PREVIOUS}年`])
    expect(yearRow(opened.wrapper, `${PREVIOUS}年`)).toMatchObject({ voucherCount: '', income: '' })
    expect(openingOf(openYearOf(opened.store), ACCOUNT.cash)).toBe(39000)
    await expectNothingWritten(opened)
    expect(opened.bookWritesIn(PREVIOUS_FOLDER)).toEqual([])
    expect(await opened.inner.readText(PREVIOUS_FOLDER, PREVIOUS_FILE)).toBe(broken)
  })

  it('開く窓を出している間に、開く要求で同じ帳簿が開き直されても、年度のフォルダを選んだあとに前の年の行を出す。取りやめた選び直しは、帳簿を書かない', async () => {
    const prepared = await prepare()
    const { target } = prepared
    await forgetPrevious(prepared)
    const requests = storageWithOpenRequests(target.storage)
    const mounted = await mountBook(requests.storage, YEAR_FOLDER, '2026-01-10T09:30:00+09:00')
    await settle(mounted.store)
    await openYearsPage(mounted.wrapper)
    const text = await target.storage.readText(YEAR_FOLDER, YEAR_FILE)
    target.clearWrites()
    const picking = deferred()
    target.hooks.beforePickYearFolder = () => picking.promise
    target.picks.push(PREVIOUS_FOLDER)
    await click(clickableByName(mainOf(mounted.wrapper), CHOOSE_AGAIN))
    await flushPromises()

    const openedCount = mounted.store.openedCount.value
    requests.request(YEAR_FOLDER)
    await vi.waitFor(() => expect(mounted.store.openedCount.value).toBeGreaterThan(openedCount))
    await flushPromises()
    // 開き直すと出納帳が出る（要件定義.md 3章「開いた画面のタブ」）ので、窓を閉じる前に、メニューから年度の画面を出し直す
    expect(textOf(mainOf(mounted.wrapper).get('h1'))).toBe('出納帳')
    await openYearsPage(mounted.wrapper)
    expect(yearRows(mounted.wrapper).map((row) => row.label)).toEqual([`${YEAR}年`, `${PREVIOUS}年`])
    expect(yearRow(mounted.wrapper, `${PREVIOUS}年`).status).toBe('見つかりません')
    picking.release()
    await settle(mounted.store)

    expect(yearRows(mounted.wrapper).map((row) => row.label)).toEqual([`${YEAR}年`, `${PREVIOUS}年`])
    expect(target.bookWritesIn(YEAR_FOLDER)).toEqual([])
    expect(await target.storage.readText(YEAR_FOLDER, YEAR_FILE)).toBe(text)
  })

  it('開く窓で選ばなかったときは、何も変えない', async () => {
    const opened = await openNextYear(await prepareMissing())
    await openYearsPage(opened.wrapper)

    await click(clickableByName(mainOf(opened.wrapper), CHOOSE_AGAIN))
    await settle(opened.store)

    expect(statusNotices(opened.wrapper, MISSING)).toHaveLength(1)
    await expectNothingWritten(opened)
  })

  it('別の事業所の帳簿を選んだときは、決まった文で知らせ、opening.from も開始残高も変えない', async () => {
    const prepared = await prepareMissing()
    const otherFolder = await createFilledBook(prepared.work, { year: PREVIOUS, officeName: '架空の第二事業所' })
    const opened = await openNextYear(prepared)

    await chooseAgain(opened, otherFolder)

    expect(textOf(mainOf(opened.wrapper))).toContain(compact('選んだ帳簿は、別の事業所のものです'))
    expect(openYearOf(opened.store).opening.from).toBe(STALE_FROM)
    expect(openingOf(openYearOf(opened.store), ACCOUNT.cash)).toBe(39000)
    await expectNothingWritten(opened)
    expect(opened.bookWritesIn(otherFolder)).toEqual([])
  })

  it('同じ事業所でも、1つ前の年度でない帳簿を選んだときは、決まった文で知らせ、opening.from も開始残高も変えない', async () => {
    const prepared = await prepareMissing()
    // 同じ事業所の2024年の帳簿（伝票なし）
    const olderFolder = await writeSameOfficeBook(prepared.target, PREVIOUS_FOLDER, PREVIOUS, 2024)
    const opened = await openNextYear(prepared)

    await chooseAgain(opened, olderFolder)

    expect(textOf(mainOf(opened.wrapper))).toContain(compact(`選んだ帳簿は、${PREVIOUS}年の帳簿ではありません`))
    expect(openYearOf(opened.store).opening.from).toBe(STALE_FROM)
    expect(openingOf(openYearOf(opened.store), ACCOUNT.cash)).toBe(39000)
    await expectNothingWritten(opened)
  })
})

describe('勘定科目の画面の開始残高', () => {
  const OPENING_ENTRANCES = '[aria-label$="の開始残高を変更"]'
  const KANA_ENTRANCES = '[aria-label$="のKANAを変更"]'
  const NEW_OPENING_FIELDS = 'input[aria-label$="の開始残高"]'

  async function openAccountsPage(opened: Opened): Promise<void> {
    await click(clickableByName(opened.wrapper.get('nav'), '勘定科目・補助科目'))
  }

  it('前の年に自動で合わせている間は、開始残高を入力する入口が無く、「開始残高の合計」の近くに説明文を出す', async () => {
    const opened = await openNextYear(await prepare())

    await openAccountsPage(opened)

    const main = mainOf(opened.wrapper)
    expect(main.findAll(OPENING_ENTRANCES)).toHaveLength(0)
    expect(main.findAll(NEW_OPENING_FIELDS)).toHaveLength(0)
    // ほかの欄は、今までどおり変えられる
    expect(main.findAll(KANA_ENTRANCES).length).toBeGreaterThan(0)
    expect(textOf(main)).toContain(compact(FOLLOWING_NOTE))
    expect(textOf(main).indexOf(compact(FOLLOWING_NOTE))).toBeGreaterThan(textOf(main).indexOf(compact('開始残高の合計')))
  })

  it.each([
    ['前の年が見つからない', async () => prepare({ from: `../無くなった場所/${PREVIOUS}_${OFFICE}.keiricho/${PREVIOUS_FILE}` })],
    [
      '開始残高が固まっている（fixed）',
      async () => {
        const prepared = await prepare({ edit: (year) => ({ ...year, opening: { ...year.opening, mode: 'fixed' } }) })
        await closePrevious(prepared)
        // 翌年が覚えている revision を、確定した前の年の revision にそろえる（作り直すかの窓を出さない）
        const previous = await readYearIn(prepared.target.inner, PREVIOUS_FOLDER, PREVIOUS_FILE)
        const next = await readYearIn(prepared.target.inner, YEAR_FOLDER, YEAR_FILE)
        await writeYearIn(prepared.target.inner, YEAR_FOLDER, YEAR_FILE, { ...next, opening: { ...next.opening, fromRevision: previous.revision } })
        return prepared
      },
    ],
  ] as const)('%sときは、今までどおり開始残高を変えられ、説明文は出さない', async (_label, prepareBook) => {
    const opened = await openNextYear(await prepareBook())

    await openAccountsPage(opened)

    const main = mainOf(opened.wrapper)
    expect(main.findAll(OPENING_ENTRANCES).length).toBeGreaterThan(0)
    expect(textOf(main)).not.toContain(compact('の終了残高に合わせています'))
  })

  it('前の年の無い帳簿（手で入れた開始残高）では、今までどおり開始残高を変えられ、説明文は出さない', async () => {
    const opened = await openNextYear(await prepare(), PREVIOUS_FOLDER)

    await openAccountsPage(opened)

    const main = mainOf(opened.wrapper)
    expect(main.findAll(OPENING_ENTRANCES).length).toBeGreaterThan(0)
    expect(main.findAll(NEW_OPENING_FIELDS).length).toBeGreaterThan(0)
    expect(textOf(main)).not.toContain(compact('の終了残高に合わせています'))
  })
})
