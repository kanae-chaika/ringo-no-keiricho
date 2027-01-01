// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FIRST_REVISION } from '@core/io'
import type { Filing, Procedure, Side, YearFile } from '@core/model'
import type { LedgerStore } from '../../src/stores/ledger'
import { click, clickableByName, compact, editYearFile, hasClickable, textOf } from './mountApp'
import { clickInDialog, openNoticeDialog } from './procedures'
import {
  OFFICE,
  OFFICE_FILE,
  PAGE_NAME,
  accountByRole,
  alertTexts,
  createFilledBook,
  createYearsStorage,
  deferred,
  expectSwitchedWithoutAlert,
  folderOf,
  headerText,
  mainOf,
  mountSwitchableYearsPage,
  mountYearsPage,
  openWith,
  openYearOf,
  openingOf,
  readOfficeIn,
  readYearIn,
  saveCashDraft,
  saveCashIncome,
  settle,
  setupWorkStore,
  textsOf,
  yearFileOf,
} from './yearsPage'
import { ACCOUNT } from './support'

enableAutoUnmount(afterEach)

// Issue 旧#53 繰越・確定の画面のうち、「翌年を作成」（要件定義.md 6章、保存形式.md 1章・3章・3.6・4.1、docs/design/Nendo.dc.html）。
// order の AC3・AC6 と、人の回答【4】。画面のボタンを押し、保存先にできたファイルと、前の年のファイルの中身で確かめる。
// 繰越の金額は tests/app/yearsPage.ts の架空の帳簿から手で計算したもの（現金 39,000、元入金 35,000 + 5,000 + 0 − 1,000 = 39,000）。

const YEAR = 2025
const NEXT = YEAR + 1
const YEAR_FILE = yearFileOf(YEAR)
const NEXT_FILE = yearFileOf(NEXT)
const CREATE = `翌年（${NEXT}年）を作成`
const PROGRESS = `${NEXT}年の帳簿を作成しています`
const STOP = 'やめる'
const NEXT_FOLDER = folderOf(NEXT)
const RENAMED_OFFICE = '青空商店'
const RENAMED_NEXT_FOLDER = folderOf(NEXT, RENAMED_OFFICE)

type Prepare = (store: LedgerStore) => void

// 架空の帳簿を作り、年度の画面を出したところまで進める
// start は、画面を出す時計の初めの日時（渡さなければ、翌年の1月10日）
async function setup(options: { year?: number; filing?: Filing; prepare?: Prepare; start?: string; renamed?: boolean } = {}) {
  const target = createYearsStorage()
  const work = await setupWorkStore(target.storage)
  const year = options.year ?? YEAR
  const folder = await createFilledBook(work, { year, filing: options.filing, officeName: options.renamed ? RENAMED_OFFICE : OFFICE })
  if (options.prepare !== undefined) {
    options.prepare(work)
    await work.flushSaves()
  }
  if (options.renamed) {
    await editYearFile(target.storage, folder, year, (file) => ({ ...file, officeName: OFFICE }))
  }
  const texts = await textsOf(target.storage, folder, [OFFICE_FILE, yearFileOf(year)])
  const mounted = await mountYearsPage(target.storage, folder, options.start ?? `${year + 1}-01-10T09:30:00+09:00`)
  target.clearWrites()
  target.defaultNames.length = 0
  return { ...target, ...mounted, folder, texts, work }
}

type Context = Awaited<ReturnType<typeof setup>>

async function pressCreate({ wrapper, store }: Context, name: string = CREATE): Promise<void> {
  await click(clickableByName(mainOf(wrapper), name))
  await settle(store)
}

// 前の年の年度のフォルダが、作る前のまま（書き込み・削除が無く、2つのファイルの文字列が同じ）で、開いている帳簿も前の年のまま
async function expectPreviousUntouched(context: Context, year: number = YEAR): Promise<void> {
  expect(context.writesIn(context.folder)).toEqual([])
  expect(await textsOf(context.storage, context.folder, [OFFICE_FILE, yearFileOf(year)])).toEqual(context.texts)
}

async function expectOnlyListUpdated(context: Context, year: number): Promise<void> {
  const { storage, folder, texts } = context
  expect(context.bookWritesIn(folder)).toEqual([`save:${OFFICE_FILE}`])
  expect(await storage.readText(folder, yearFileOf(year))).toBe(texts[yearFileOf(year)])
  const office = await readOfficeIn(storage, folder)
  expect(office).toEqual({
    ...JSON.parse(texts[OFFICE_FILE]),
    revision: office.revision,
    savedAt: office.savedAt,
    savedBy: office.savedBy,
    years: [{ year, folder: '.' }, { year: year + 1, folder: `../${year + 1}_${OFFICE}.keiricho` }],
  })
}

function expectStillOnPreviousYear(context: Context): void {
  expect(context.store.folder.value).toBe(context.folder)
  expect(openYearOf(context.store).year).toBe(YEAR)
  expect(headerText(context.wrapper)).toContain(`${YEAR}年`)
  expect(textOf(mainOf(context.wrapper).get('h1'))).toBe(compact(PAGE_NAME))
}

function openingTotal(year: YearFile, side: Side): number {
  return year.accounts.filter((account) => account.side === side).reduce((sum, account) => sum + account.opening, 0)
}

describe('翌年の帳簿を作る', () => {
  it('設定の名前と元年度の名前が異なるとき、現在の設定の名前で翌年の帳簿を作る', async () => {
    const context = await setup({ renamed: true })

    await pressCreate(context)

    expect(context.defaultNames).toEqual([`${NEXT}_${RENAMED_OFFICE}`])
    expect((await readOfficeIn(context.storage, RENAMED_NEXT_FOLDER)).name).toBe(RENAMED_OFFICE)
    expect((await readYearIn(context.storage, RENAMED_NEXT_FOLDER, NEXT_FILE)).officeName).toBe(RENAMED_OFFICE)
  })

  it('保存の窓に「<翌年>_<事業所の名前>」を出し、選んだ場所に office.json と <翌年>.json だけを作る', async () => {
    const context = await setup()

    await pressCreate(context)

    expect(context.defaultNames).toEqual([`${NEXT}_${OFFICE}`])
    // backups は、開いたときに取る、その日の自動のバックアップのフォルダ（保存形式.md 6章）。locks は、開いている間の印のフォルダ（7章）。帳簿のファイルは2つだけ
    expect(await context.storage.listDir(NEXT_FOLDER)).toEqual([
      { name: NEXT_FILE, isDirectory: false },
      { name: 'backups', isDirectory: true },
      { name: 'locks', isDirectory: true },
      { name: OFFICE_FILE, isDirectory: false },
    ])
    expect(alertTexts(context.wrapper)).toEqual([])
  })

  it.each([
    ['青色申告', 'blue'],
    ['白色申告', 'white'],
  ] as const)('%sの年の翌年の開始残高は、6章の式どおりで、前の年の終了残高と一致し、貸借が合う', async (_label, filing) => {
    const context = await setup({ filing })
    const previous = await readYearIn(context.storage, context.folder, YEAR_FILE)

    await pressCreate(context)

    const next = await readYearIn(context.storage, NEXT_FOLDER, NEXT_FILE)
    expect(next).toMatchObject({ year: NEXT, filing, status: 'open', closedAt: null, revisionOf: null, officeId: previous.officeId, officeName: OFFICE })
    // 現金の終了残高: 35,000 + 5,000 − 1,000
    expect(openingOf(next, ACCOUNT.cash)).toBe(39000)
    // 元入金: 35,000 + 所得 5,000 + 事業主借 0 − 事業主貸 1,000
    expect(openingOf(next, accountByRole(next, 'capital').id)).toBe(39000)
    expect(openingOf(next, accountByRole(next, 'ownerDraw').id)).toBe(0)
    expect(openingOf(next, accountByRole(next, 'ownerLoan').id)).toBe(0)
    expect(openingOf(next, ACCOUNT.sales)).toBe(0)
    expect(openingTotal(next, 'debit')).toBe(39000)
    expect(openingTotal(next, 'credit')).toBe(39000)
    expect(next.vouchers).toEqual([])
    expect(next.history).toEqual([])
    expect(next.lastVoucherNo).toBe(0)
  })

  it('opening は followPrevious で、from は翌年の年度のフォルダから見た前の年のファイルの相対パス、fromRevision は前の年の revision', async () => {
    const context = await setup()
    const previous = await readYearIn(context.storage, context.folder, YEAR_FILE)

    await pressCreate(context)

    const next = await readYearIn(context.storage, NEXT_FOLDER, NEXT_FILE)
    expect(next.opening).toEqual({ mode: 'followPrevious', from: `../${YEAR}_${OFFICE}.keiricho/${YEAR_FILE}`, fromRevision: previous.revision })
  })

  it('翌年の office.json に、事業所の ID・勘定科目・摘要を写す（revision は新しい帳簿と同じ）', async () => {
    const context = await setup({
      prepare: (store) => store.applyChange('office', (file) => ({ ...file, descriptions: [...file.descriptions, { id: 't_aaaaaaaaaaa1', text: '架空の摘要', kana: 'TEKIYOU' }] })),
    })
    const previousOffice = await readOfficeIn(context.storage, context.folder)

    await pressCreate(context)

    const office = await readOfficeIn(context.storage, NEXT_FOLDER)
    const { revision, savedAt: _savedAt, savedBy: _savedBy, ...content } = office
    const { revision: _previousRevision, savedAt: _previousSavedAt, savedBy: _previousSavedBy, ...previousContent } = previousOffice
    expect(revision).toBe(FIRST_REVISION)
    expect(content).toEqual({ ...previousContent, years: [{ year: YEAR, folder: `../${YEAR}_${OFFICE}.keiricho` }, { year: NEXT, folder: '.' }] })
    expect(content.descriptions).toHaveLength(1)
  })

  it('事務手続の書類は、翌年の1月1日に使っているものと、それより後のものだけを写す', async () => {
    const base: Procedure = { from: '2027-01-01', operator: '架空 太郎', deadline: '取引の翌月末まで', location: '事務所のパソコン', other: '' }
    const procedures: Procedure[] = [base, { ...base, from: '2027-06-01', operator: '架空 花子' }, { ...base, from: '2028-04-01', operator: '架空 次郎' }]
    const context = await setup({ year: 2027, prepare: (store) => store.applyChange('office', (file) => ({ ...file, procedures })) })

    await pressCreate(context, '翌年（2028年）を作成')

    const office = await readOfficeIn(context.storage, folderOf(2028))
    expect(office.procedures).toEqual([procedures[1], procedures[2]])
    // 書類を引き継いだので、書類が無いことの知らせは出さない
    expect(openNoticeDialog()).toBeNull()
    await expectOnlyListUpdated(context, 2027)
  })

  it('作り終えると、翌年の帳簿の出納帳が開き、前の年には年度の一覧だけを書く', async () => {
    const context = await setup()

    await pressCreate(context)

    expect(context.store.folder.value).toBe(NEXT_FOLDER)
    expect(openYearOf(context.store).year).toBe(NEXT)
    expect(headerText(context.wrapper)).toContain(`${NEXT}年`)
    expect(textOf(mainOf(context.wrapper).get('h1'))).toBe('出納帳')
    await expectOnlyListUpdated(context, YEAR)
  })

  it.each([2026, 2027])('事務手続の書類が無い青色申告の%i年を作ったときは、知らせの窓を出す', async (next) => {
    const context = await setup({ year: next - 1 })

    await pressCreate(context, `翌年（${next}年）を作成`)

    const dialog = openNoticeDialog()
    expect(compact(dialog?.textContent ?? '')).toContain(compact(`${next}年の帳簿を作りました`))
    expect(textOf(mainOf(context.wrapper).get('h1'))).toBe('出納帳')
  })

  it('前の年と別の場所に置いても、from はその場所から見た相対パスになり、開くと前の年の今の終了残高に合う', async () => {
    const context = await setup()
    const place = `/memory/別の場所/${NEXT}_${OFFICE}`
    context.places.push(place)

    await pressCreate(context)

    const nextFolder = `${place}.keiricho`
    const next = await readYearIn(context.storage, nextFolder, NEXT_FILE)
    expect(await readOfficeIn(context.storage, nextFolder)).toMatchObject({ years: [{ year: YEAR, folder: `../../${YEAR}_${OFFICE}.keiricho` }, { year: NEXT, folder: '.' }] })
    expect(await readOfficeIn(context.storage, context.folder)).toMatchObject({ years: [{ year: YEAR, folder: '.' }, { year: NEXT, folder: `../別の場所/${NEXT}_${OFFICE}.keiricho` }] })
    expect(next.opening.from).toBe(`../../${YEAR}_${OFFICE}.keiricho/${YEAR_FILE}`)

    // 別に起動したアプリで、前の年に現金の売上 10,000 を足す
    await openWith(context.work, context.folder)
    saveCashIncome(context.work, 10000, 'あとから足した売上', '9/1')
    await context.work.flushSaves()

    await context.session.openBook(nextFolder)
    await flushPromises()

    expect(openingOf(openYearOf(context.store), ACCOUNT.cash)).toBe(49000)
    expect(openingOf(openYearOf(context.store), accountByRole(next, 'capital').id)).toBe(49000)
  })

  it('保存の窓で選ばなかったときは、何も作らず、知らせも出さない', async () => {
    const context = await setup()
    context.places.push(null)

    await pressCreate(context)

    expect(context.writes).toEqual([])
    expect(await context.storage.isYearFolderAvailable(NEXT_FOLDER)).toBe(false)
    expect(alertTexts(context.wrapper)).toEqual([])
    expectStillOnPreviousYear(context)
  })
})

describe('入力途中の行が残っている年の翌年を作る', () => {
  const withDrafts: Prepare = (store) => {
    for (const text of ['架空の入力途中1', '架空の入力途中2', '架空の入力途中3']) saveCashDraft(store, text)
  }

  function requireDialog(): HTMLElement {
    const dialog = openNoticeDialog()
    if (dialog === null) throw new Error('窓が出ていない')
    return dialog
  }

  it('帳簿が切り替わると入力途中の警告を閉じ、翌年を作らない', async () => {
    const context = await setup({ prepare: withDrafts })
    const other = await createFilledBook(await setupWorkStore(context.inner), { year: YEAR, officeName: '架空の別事業所' })
    context.defaultNames.length = 0
    await pressCreate(context)
    expect(requireDialog().isConnected).toBe(true)

    await openWith(context.store, other)
    await settle(context.store)

    expect(hasClickable(mainOf(context.wrapper), CREATE)).toBe(true)
    const remaining = openNoticeDialog()
    if (remaining !== null) await clickInDialog(remaining, 'このまま作成')
    await settle(context.store)
    expect(context.defaultNames).toEqual([])
    expect(remaining).toBeNull()
  })

  it('保存の窓より前に、件数の入った警告の窓を出す', async () => {
    const context = await setup({ prepare: withDrafts })

    await pressCreate(context)

    const dialog = requireDialog()
    const labelledBy = dialog.getAttribute('aria-labelledby')
    expect(compact(document.getElementById(labelledBy ?? '')?.textContent ?? '')).toBe(compact('入力途中の行が3件あります'))
    expect(compact(dialog.textContent ?? '')).toContain(compact('入力途中の行は、翌年の開始残高に入りません。'))
    expect([...dialog.querySelectorAll('button')].map((item) => compact(item.textContent ?? ''))).toEqual([STOP, 'このまま作成'])
    expect(context.defaultNames).toEqual([])
    expect(context.writes).toEqual([])
  })

  it('窓を出している間は、command + S・command + F・「戻る」のキーが効かない', async () => {
    const context = await setup({ prepare: withDrafts })
    // 「戻る」を押せるよう、ほかの画面から年度の画面へ来たところにする
    await click(clickableByName(context.wrapper.get('nav'), '仕訳日記帳'))
    await click(clickableByName(context.wrapper.get('nav'), PAGE_NAME))
    await settle(context.store)
    await pressCreate(context)
    const focused = document.activeElement
    expect(requireDialog().contains(focused)).toBe(true)

    for (const key of ['s', 'f', '[']) {
      focused?.dispatchEvent(new KeyboardEvent('keydown', { key, metaKey: true, bubbles: true, cancelable: true }))
      await settle(context.store)
    }

    expect(openNoticeDialog()).not.toBeNull()
    expect(compact(textOf(mainOf(context.wrapper).get('h1')))).toBe(compact(PAGE_NAME))
    expect(context.writes).toEqual([])
  })

  it('「やめる」を押すと、窓を閉じ、保存の窓も出さず、何も作らない', async () => {
    const context = await setup({ prepare: withDrafts })
    await pressCreate(context)

    await clickInDialog(requireDialog(), STOP)
    await settle(context.store)

    expect(openNoticeDialog()).toBeNull()
    expect(context.defaultNames).toEqual([])
    expect(await context.storage.isYearFolderAvailable(NEXT_FOLDER)).toBe(false)
    expectStillOnPreviousYear(context)
    await expectPreviousUntouched(context)
  })

  it('「このまま作成」を押すと作り、入力途中の行は翌年の開始残高に入らない', async () => {
    const context = await setup({ prepare: withDrafts })
    await pressCreate(context)

    await clickInDialog(requireDialog(), 'このまま作成')
    await settle(context.store)

    const next = await readYearIn(context.storage, NEXT_FOLDER, NEXT_FILE)
    // 入力途中の行（支出 1,280 が3件）は入らない
    expect(openingOf(next, ACCOUNT.cash)).toBe(39000)
    expect(openYearOf(context.store).year).toBe(NEXT)
    await expectOnlyListUpdated(context, YEAR)
  })
})

describe('翌年の帳簿を作っている間と、作れなかったとき', () => {
  it('作っている間は、進み具合と「やめる」を出す', async () => {
    const context = await setup()
    const hold = deferred()
    context.hooks.beforeSave = async (folder, path) => {
      if (folder === NEXT_FOLDER && path === NEXT_FILE) await hold.promise
    }

    await click(clickableByName(mainOf(context.wrapper), CREATE))

    try {
      expect(context.bookWritesIn(NEXT_FOLDER)).toContain(`save:${NEXT_FILE}`)
      expect(context.writesIn(context.folder)).toEqual([])
      expect(textOf(mainOf(context.wrapper))).toContain(compact(PROGRESS))
      expect(hasClickable(mainOf(context.wrapper), STOP)).toBe(true)
    } finally {
      hold.release()
    }
    await settle(context.store)

    expect(openYearOf(context.store).year).toBe(NEXT)
  })

  it('「やめる」を押すと、この操作で作ったファイルと年度のフォルダだけを消し、今の帳簿はそのまま開いている。同じ名前で作り直せる', async () => {
    const context = await setup()
    const hold = deferred()
    context.hooks.beforeSave = async (folder) => {
      if (folder === NEXT_FOLDER) await hold.promise
    }
    await click(clickableByName(mainOf(context.wrapper), CREATE))

    await click(clickableByName(mainOf(context.wrapper), STOP))
    hold.release()
    await settle(context.store)

    expect(await context.storage.isYearFolderAvailable(NEXT_FOLDER)).toBe(false)
    expect(textOf(mainOf(context.wrapper))).not.toContain(compact(PROGRESS))
    expectStillOnPreviousYear(context)
    await expectPreviousUntouched(context)

    context.hooks.beforeSave = null
    await pressCreate(context)

    expect((await readYearIn(context.storage, NEXT_FOLDER, NEXT_FILE)).year).toBe(NEXT)
    expect(openYearOf(context.store).year).toBe(NEXT)
  })

  it.each([OFFICE_FILE, NEXT_FILE])('%s を書けなければ、赤い文で理由を出し、作りかけを片づけて、今の帳簿はそのまま開いている。同じ名前で作り直せる', async (failedPath) => {
    const context = await setup()
    context.hooks.beforeSave = async (folder, path) => {
      if (folder === NEXT_FOLDER && path === failedPath) throw new Error('書き込めない')
    }

    await pressCreate(context)

    expect(alertTexts(context.wrapper)).toHaveLength(1)
    expect(await context.storage.isYearFolderAvailable(NEXT_FOLDER)).toBe(false)
    expect(textOf(mainOf(context.wrapper))).not.toContain(compact(PROGRESS))
    expectStillOnPreviousYear(context)
    await expectPreviousUntouched(context)

    context.hooks.beforeSave = null
    await pressCreate(context)

    expect((await readYearIn(context.storage, NEXT_FOLDER, NEXT_FILE)).year).toBe(NEXT)
  })

  it('同じ名前の年度のフォルダが既にあれば、作らずに理由を出し、前からあるフォルダとファイルを消さず、書き換えない', async () => {
    const context = await setup({ renamed: true })
    const other = await setupWorkStore(context.inner)
    context.places.push(RENAMED_NEXT_FOLDER)
    const existing = await other.createLedger({ name: '架空の別の事業所', filing: 'blue', year: NEXT })
    expect(existing).toEqual({ ok: true, folder: RENAMED_NEXT_FOLDER })
    const existingTexts = await textsOf(context.storage, RENAMED_NEXT_FOLDER, [OFFICE_FILE, NEXT_FILE])
    context.defaultNames.length = 0

    await pressCreate(context)

    expect(context.defaultNames[0]).toBe(`${NEXT}_${RENAMED_OFFICE}`)
    expect(alertTexts(context.wrapper)).toHaveLength(1)
    expect(context.writesIn(RENAMED_NEXT_FOLDER)).toEqual([])
    expect(await textsOf(context.storage, RENAMED_NEXT_FOLDER, [OFFICE_FILE, NEXT_FILE])).toEqual(existingTexts)
    expectStillOnPreviousYear(context)
    await expectPreviousUntouched(context)
  })
})

describe('翌年の帳簿を作れない年と、作っている途中で別の帳簿へ切り替わったとき', () => {
  it('9999年の帳簿では、保存の窓を出さず、何も作らずに赤い文で理由を出し、今の帳簿はそのまま開いている', async () => {
    const last = 9999
    const context = await setup({ year: last, start: '2026-01-10T09:30:00+09:00' })

    await pressCreate(context, `翌年（${last + 1}年）を作成`)

    expect(context.defaultNames).toEqual([])
    expect(context.writes).toEqual([])
    expect(alertTexts(context.wrapper)).toEqual([compact(`年が4桁の数字ではありません: ${last + 1}`)])
    expect(context.store.folder.value).toBe(context.folder)
    expect(openYearOf(context.store).year).toBe(last)
    await expectPreviousUntouched(context, last)
  })

  // 2025年の帳簿と、切り替え先の帳簿を用意し、開く要求を受ける App で 2025年の年度の画面を出す
  async function mountSwitchable() {
    const target = createYearsStorage()
    const work = await setupWorkStore(target.storage)
    const folder = await createFilledBook(work, { year: YEAR })
    const mounted = await mountSwitchableYearsPage(target, work, folder, `${NEXT}-01-10T09:30:00+09:00`)
    target.defaultNames.length = 0
    return { target, mounted, folder }
  }

  it('保存を待っている間に、開く要求で別の帳簿へ切り替わったら、保存の窓を出さず、翌年の帳簿を作らない', async () => {
    const { target, mounted, folder } = await mountSwitchable()
    const read = deferred()
    const save = deferred()
    // 切り替え先を読んでいる間に伝票を足し、その保存を待たせる
    target.hooks.beforeRead = async (readFolder) => {
      if (readFolder === mounted.otherFolder) await read.promise
    }
    mounted.requestOpenOther()
    await flushPromises()
    target.hooks.beforeSave = async (savedFolder, path) => {
      if (savedFolder === folder && path === YEAR_FILE) await save.promise
    }
    saveCashIncome(mounted.store, 2000, '架空の追加の売上')
    await flushPromises()
    // 切り替え先を読み終え、切り替えの前の保存の待ちに入ってから、「翌年を作成」を押す
    target.hooks.beforeRead = null
    read.release()
    await flushPromises()
    await click(clickableByName(mainOf(mounted.wrapper), CREATE))
    target.hooks.beforeSave = null
    save.release()
    await vi.waitFor(() => expect(mounted.store.folder.value).toBe(mounted.otherFolder))
    await settle(mounted.store)

    expect(target.defaultNames).toEqual([])
    expect(target.writes.filter((write) => write.folder !== folder && write.folder !== mounted.otherFolder)).toEqual([])
    await expectSwitchedWithoutAlert(mounted)
  })

  it('保存の窓を出している間に、開く要求で別の帳簿へ切り替わったら、作った年度のフォルダを片づけ、翌年の帳簿を開かない', async () => {
    const { target, mounted } = await mountSwitchable()
    const chosen = deferred()
    target.hooks.beforeCreateYearFolder = () => chosen.promise

    await click(clickableByName(mainOf(mounted.wrapper), CREATE))
    mounted.requestOpenOther()
    await vi.waitFor(() => expect(mounted.store.folder.value).toBe(mounted.otherFolder))
    target.hooks.beforeCreateYearFolder = null
    chosen.release()
    await settle(mounted.store)

    expect(await target.storage.isYearFolderAvailable(NEXT_FOLDER)).toBe(false)
    expect(target.writesIn(NEXT_FOLDER).filter((write) => write.startsWith('save:'))).toEqual([])
    await expectSwitchedWithoutAlert(mounted)
    expect(textOf(mainOf(mounted.wrapper))).not.toContain(compact(PROGRESS))
  })
})
