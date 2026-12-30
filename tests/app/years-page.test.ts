// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { MAX_AMOUNT } from '@core/io'
import type { YearFile } from '@core/model'
import { payExpense, registerAllocation } from './allocation'
import { click, clickableByName, compact, hasClickable, textOf } from './mountApp'
import { openNoticeDialog } from './procedures'
import {
  OFFICE_FILE,
  PAGE_NAME,
  accountByName,
  alertTexts,
  attempt,
  clickAndSettle,
  createFilledBook,
  createYearsStorage,
  deferred,
  expectSwitchedWithoutAlert,
  headerText,
  mainOf,
  mountSwitchableYearsPage,
  mountYearsPage,
  openYearOf,
  readYearIn,
  saveCashDraft,
  saveCashIncome,
  settle,
  setupWorkStore,
  statusNotices,
  textsOf,
  yearFileOf,
  yearRow,
  yearRows,
} from './yearsPage'

enableAutoUnmount(afterEach)

// Issue 旧#53 繰越・確定の画面のうち、表・確定・確定の解除（要件定義.md 6章、保存形式.md 4.1・4.7・6章、docs/design/Nendo.dc.html、
// docs/design/InputStates.dc.html の8）。order の AC1・AC2・AC6。
// 画面のボタンを押し、開いている帳簿と、保存先のファイルの中身で確かめる。

const YEAR = 2025
const YEAR_FILE = yearFileOf(YEAR)
const CLOSE = '確定する'
const REOPEN = '確定を解除'
const DUPLICATE = '複製して修正版を作る'
const NEXT_YEAR = `翌年（${YEAR + 1}年）を作成`

let scrollIntoView: MockInstance<Element['scrollIntoView']>

beforeEach(() => {
  scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
})
afterEach(() => {
  scrollIntoView.mockRestore()
})

// 架空の帳簿（2025年）を作り、年度の画面を出したところまで進める。prepare は、画面を出す前に帳簿へ入れる変更
async function setup(prepare?: (store: Awaited<ReturnType<typeof setupWorkStore>>) => void) {
  const target = createYearsStorage()
  const work = await setupWorkStore(target.storage)
  const folder = await createFilledBook(work, { year: YEAR })
  if (prepare !== undefined) {
    prepare(work)
    await work.flushSaves()
  }
  const mounted = await mountYearsPage(target.storage, folder)
  target.clearWrites()
  return { ...target, ...mounted, folder }
}

// 保存のたびに変わる項目・確定の状態・履歴を除いた、その年の帳簿のファイルの中身
function contentOf(year: YearFile) {
  const { revision: _revision, savedAt: _savedAt, savedBy: _savedBy, status: _status, closedAt: _closedAt, history: _history, ...content } = year
  return content
}

// バックアップのファイルの置き場所（保存形式.md 6章）: backups/<その年の帳簿のファイルの名前から .json を除いたもの>/<savedAt>-auto.json。
// 同じ名前で中身の違うバックアップ（開いたときに取った、その日の自動の分など）が既にあるときは、番号が付く（<savedAt>-auto-2.json）
const BACKUP_PATH = new RegExp(`^save:backups/${YEAR}/\\d{4}-\\d{2}-\\d{2}T\\d{6}-auto(?:-\\d+)?\\.json$`)

// その年の帳簿のファイルのバックアップを1つ書いてから、その年の帳簿のファイルを1回だけ書いたことを確かめ、バックアップの置き場所を返す
function expectBackupBeforeYearFile(writes: string[]): string {
  const backups = writes.filter((write) => BACKUP_PATH.test(write))
  expect(backups).toHaveLength(1)
  expect(writes.filter((write) => write === `save:${YEAR_FILE}`)).toHaveLength(1)
  expect(writes.indexOf(backups[0])).toBeLessThan(writes.indexOf(`save:${YEAR_FILE}`))
  expect(writes.filter((write) => write.startsWith('remove'))).toEqual([])
  return backups[0].slice('save:'.length)
}

describe('年度の画面を出す', () => {
  it('メニューの「繰越・確定」から開け、見出しと表の見出しが出る', async () => {
    const { wrapper } = await setup()

    expect(textOf(mainOf(wrapper).get('h1'))).toBe(compact(PAGE_NAME))
    expect(textOf(mainOf(wrapper))).not.toContain('この画面はまだありません')
    expect(
      wrapper
        .get('nav')
        .findAll('[aria-current="page"]')
        .map((item) => textOf(item)),
    ).toEqual([compact(PAGE_NAME)])
    expect(yearRows(wrapper).length).toBeGreaterThan(0)
  })

  it('ヘッダーの年度一覧の末尾から年度の画面を開ける', async () => {
    const { wrapper } = await setup()
    await click(clickableByName(wrapper.get('nav'), '仕訳日記帳'))

    const header = wrapper.get('header')
    await click(clickableByName(header, `${YEAR}年`))
    const menu = header.get('[role="menu"]')
    const item = clickableByName(menu, PAGE_NAME)
    expect(menu.findAll('button').at(-1)?.element).toBe(item.element)
    await click(item)

    expect(textOf(mainOf(wrapper).get('h1'))).toBe(compact(PAGE_NAME))
  })

  it('開いている年度の行に、状態・確定した伝票の件数・所得金額が出て、未確定の年度では「開く」「確定する」だけが並ぶ', async () => {
    const { wrapper } = await setup()

    const row = yearRow(wrapper, `${YEAR}年`)
    // 確定した伝票は2件。所得は 売上 5,000
    expect(row).toMatchObject({ status: '未確定', voucherCount: '2', income: '5,000', actions: [`${YEAR}年を開く`, CLOSE] })
  })

  it('入力途中の伝票は、仕訳の件数に入れない', async () => {
    const { wrapper } = await setup((store) => saveCashDraft(store, '架空の入力途中'))

    expect(yearRow(wrapper, `${YEAR}年`).voucherCount).toBe('2')
  })

  it('「翌年を作成すると」の説明が、見本の文言で出る', async () => {
    const { wrapper } = await setup()

    const text = textOf(mainOf(wrapper))
    expect(hasClickable(mainOf(wrapper), NEXT_YEAR)).toBe(true)
    expect(text).toContain(compact('翌年を作成すると'))
    for (const line of [
      '貸借の勘定科目の期末残高が、翌年の開始残高になります。',
      '勘定科目・補助科目・摘要・ブックマーク・カード・按分の割合・資産の台帳・事務手続の書類を引き継ぎます。',
      '今年は自動では確定しません。あとから修正すると、翌年の開始残高も付いてきます。',
    ]) {
      expect(text).toContain(compact(line))
    }
  })

  it('白色申告の年度では、事務手続の書類の画面が無いので、引き継ぐものの説明にも書類を出さない', async () => {
    const target = createYearsStorage()
    const work = await setupWorkStore(target.storage)
    const folder = await createFilledBook(work, { year: YEAR, filing: 'white' })
    const { wrapper } = await mountYearsPage(target.storage, folder)

    const text = textOf(mainOf(wrapper))
    expect(text).toContain(compact('按分の割合・資産の台帳を引き継ぎます。'))
    expect(text).not.toContain(compact('事務手続の書類'))
  })
})

describe('確定する', () => {
  it('確認の窓を出さずに確定し、行とヘッダーが「確定済み」になり、「確定を解除」「複製して修正版を作る」が出る', async () => {
    const { wrapper, store } = await setup()

    await clickAndSettle(wrapper, store, CLOSE)

    expect(openNoticeDialog()).toBeNull()
    expect(openYearOf(store).status).toBe('closed')
    expect(yearRow(wrapper, `${YEAR}年`)).toMatchObject({ status: '確定済み', actions: [`${YEAR}年を開く`, REOPEN, DUPLICATE] })
    expect(headerText(wrapper)).toContain('確定済み')
    expect(headerText(wrapper)).not.toContain('未確定')
  })

  it('その年の帳簿のファイルは、確定の状態・確定した日時・履歴の1件（帳簿の確定）だけが変わり、office.json は変わらない', async () => {
    const { wrapper, store, storage, folder } = await setup()
    const before = await readYearIn(storage, folder, YEAR_FILE)
    const officeBefore = await storage.readText(folder, OFFICE_FILE)

    await clickAndSettle(wrapper, store, CLOSE)

    const after = await readYearIn(storage, folder, YEAR_FILE)
    expect(after.status).toBe('closed')
    expect(after.closedAt).not.toBeNull()
    expect(after.revision).toBe(before.revision + 1)
    expect(contentOf(after)).toEqual(contentOf(before))
    expect(after.history.slice(0, -1)).toEqual(before.history)
    expect(after.history.at(-1)).toMatchObject({ target: 'year', action: 'close', id: null, no: null, before: null, after: null })
    expect(await storage.readText(folder, OFFICE_FILE)).toBe(officeBefore)
  })

  it('その年の帳簿のファイルを変える前に、変える前の内容を、消さない節目のバックアップ（理由は close）に書く', async () => {
    const { wrapper, store, storage, folder, writesIn } = await setup()
    const beforeText = await storage.readText(folder, YEAR_FILE)

    await clickAndSettle(wrapper, store, CLOSE)

    const backupPath = expectBackupBeforeYearFile(writesIn(folder))
    const backup = JSON.parse(await storage.readText(folder, backupPath))
    expect(backup.backup).toMatchObject({ kind: 'auto', reason: 'close', memo: null, keep: true, voucherCount: 2 })
    const { backup: _backup, ...original } = backup
    expect(original).toEqual(JSON.parse(beforeText))
  })

  it('バックアップを書けなければ確定せず、その年の帳簿のファイルも変えない', async () => {
    const { wrapper, store, storage, folder, hooks } = await setup()
    const beforeText = await storage.readText(folder, YEAR_FILE)
    hooks.beforeSave = async (_folder, path) => {
      if (path.startsWith('backups/')) throw new Error('書き込めない')
    }

    await clickAndSettle(wrapper, store, CLOSE)

    expect(openYearOf(store).status).toBe('open')
    expect(yearRow(wrapper, `${YEAR}年`).status).toBe('未確定')
    expect(await storage.readText(folder, YEAR_FILE)).toBe(beforeText)

    // 書けるようになれば、確定できる
    hooks.beforeSave = null
    await clickAndSettle(wrapper, store, CLOSE)
    expect((await readYearIn(storage, folder, YEAR_FILE)).status).toBe('closed')
  })

  it('按分の私用が伝票の行の金額の上限を超えるときは確定せず、理由を出し、バックアップもその年の帳簿のファイルも書かない', async () => {
    const { wrapper, store, storage, folder, writes } = await setup((work) => {
      const rent = accountByName(openYearOf(work), '地代家賃').id
      payExpense(work, rent, MAX_AMOUNT, '架空の家賃')
      payExpense(work, rent, 1, '架空の家賃の残り')
      registerAllocation(work, rent, null, 0)
    })
    const beforeText = await storage.readText(folder, YEAR_FILE)

    await clickAndSettle(wrapper, store, CLOSE)

    expect(openYearOf(store).status).toBe('open')
    expect(alertTexts(wrapper)).toEqual(['按分した金額が上限を超えるため、確定できません'])
    expect(writes).toEqual([])
    expect(await storage.readText(folder, YEAR_FILE)).toBe(beforeText)
  })

  it('バックアップを書いている間に、開く要求で別の帳簿へ切り替わったら、確定せず、赤い文も出さない', async () => {
    const target = createYearsStorage()
    const work = await setupWorkStore(target.storage)
    const folder = await createFilledBook(work, { year: YEAR })
    const mounted = await mountSwitchableYearsPage(target, work, folder)
    const beforeText = await target.storage.readText(folder, YEAR_FILE)
    const hold = deferred()
    target.hooks.beforeSave = async (savedFolder, path) => {
      if (savedFolder === folder && path.startsWith('backups/')) await hold.promise
    }

    await click(clickableByName(mainOf(mounted.wrapper), CLOSE))
    mounted.requestOpenOther()
    await vi.waitFor(() => expect(mounted.store.folder.value).toBe(mounted.otherFolder))
    target.hooks.beforeSave = null
    hold.release()
    await settle(mounted.store)

    await expectSwitchedWithoutAlert(mounted)
    expect(await target.storage.readText(folder, YEAR_FILE)).toBe(beforeText)
    expect((await readYearIn(target.storage, folder, YEAR_FILE)).status).toBe('open')
  })
})

describe('確定を解除する', () => {
  async function setupClosed() {
    const context = await setup()
    await clickAndSettle(context.wrapper, context.store, CLOSE)
    context.clearWrites()
    return context
  }

  it('確認の窓を出さずに解除し、行とヘッダーが「未確定」に戻り、「確定する」が出る', async () => {
    const { wrapper, store } = await setupClosed()

    await clickAndSettle(wrapper, store, REOPEN)

    expect(openNoticeDialog()).toBeNull()
    expect(openYearOf(store).status).toBe('open')
    expect(yearRow(wrapper, `${YEAR}年`)).toMatchObject({ status: '未確定', actions: [`${YEAR}年を開く`, CLOSE] })
    expect(headerText(wrapper)).toContain('未確定')
  })

  it('その年の帳簿のファイルは、確定の状態・確定した日時・履歴の1件（確定の解除）だけが変わり、office.json は変わらない', async () => {
    const { wrapper, store, storage, folder } = await setupClosed()
    const before = await readYearIn(storage, folder, YEAR_FILE)
    const officeBefore = await storage.readText(folder, OFFICE_FILE)

    await clickAndSettle(wrapper, store, REOPEN)

    const after = await readYearIn(storage, folder, YEAR_FILE)
    expect(after.status).toBe('open')
    expect(after.closedAt).toBeNull()
    expect(contentOf(after)).toEqual(contentOf(before))
    expect(after.history.slice(0, -1)).toEqual(before.history)
    expect(after.history.at(-1)).toMatchObject({ target: 'year', action: 'reopen', id: null, no: null, before: null, after: null })
    expect(await storage.readText(folder, OFFICE_FILE)).toBe(officeBefore)
  })

  it('その年の帳簿のファイルを変える前に、確定済みの内容を、消さない節目のバックアップ（理由は reopen）に書く', async () => {
    const { wrapper, store, storage, folder, writesIn } = await setupClosed()
    const beforeText = await storage.readText(folder, YEAR_FILE)

    await clickAndSettle(wrapper, store, REOPEN)

    const backupPath = expectBackupBeforeYearFile(writesIn(folder))
    const backup = JSON.parse(await storage.readText(folder, backupPath))
    expect(backup.backup).toMatchObject({ kind: 'auto', reason: 'reopen', keep: true })
    const { backup: _backup, ...original } = backup
    expect(original).toEqual(JSON.parse(beforeText))
  })

  it('バックアップを書けなければ解除せず、その年の帳簿のファイルも変えない', async () => {
    const { wrapper, store, storage, folder, hooks } = await setupClosed()
    const beforeText = await storage.readText(folder, YEAR_FILE)
    hooks.beforeSave = async (_folder, path) => {
      if (path.startsWith('backups/')) throw new Error('書き込めない')
    }

    await clickAndSettle(wrapper, store, REOPEN)

    expect(openYearOf(store).status).toBe('closed')
    expect(yearRow(wrapper, `${YEAR}年`).status).toBe('確定済み')
    expect(await storage.readText(folder, YEAR_FILE)).toBe(beforeText)
  })
})

describe('入力途中の行が残っている年', () => {
  const withDrafts = (store: Awaited<ReturnType<typeof setupWorkStore>>): void => {
    for (const text of ['架空の入力途中1', '架空の入力途中2', '架空の入力途中3']) saveCashDraft(store, text)
  }

  it('「確定する」は押せず、件数の入った理由が出る', async () => {
    const { wrapper } = await setup(withDrafts)

    const button = clickableByName(mainOf(wrapper), CLOSE)
    expect((button.element as HTMLButtonElement).disabled).toBe(true)
    expect(textOf(mainOf(wrapper))).toContain(compact('入力途中の行が3件あるので確定できません'))
  })

  it('入力途中の行が無い年では、「確定する」を押せて、理由は出ない', async () => {
    const { wrapper } = await setup()

    expect((clickableByName(mainOf(wrapper), CLOSE).element as HTMLButtonElement).disabled).toBe(false)
    expect(textOf(mainOf(wrapper))).not.toContain(compact('確定できません'))
  })

  it('画面の上に件数の知らせが出て、「行を見る」で、その行を入力した画面へ移る', async () => {
    const { wrapper } = await setup(withDrafts)

    const notices = statusNotices(wrapper, '入力途中の行が')
    expect(notices).toHaveLength(1)
    expect(textOf(notices[0])).toContain(compact('入力途中の行が3件あります（帳票に入っていません）'))

    await click(clickableByName(notices[0], '行を見る'))

    expect(textOf(mainOf(wrapper).get('h1'))).toBe('出納帳')
    expect(textOf(mainOf(wrapper))).toContain(compact('入力途中の行　残り3件'))
  })

  it('帳簿を変える処理の側（store）でも断り、確定の状態もファイルも変わらない', async () => {
    const { store, storage, folder, writesIn } = await setup(withDrafts)
    const before = await textsOf(storage, folder, [OFFICE_FILE, YEAR_FILE])

    const result = await store.closeYear()
    await settle(store)

    expect(result.ok).toBe(false)
    expect(openYearOf(store).status).toBe('open')
    expect(writesIn(folder)).toEqual([])
    expect(await textsOf(storage, folder, [OFFICE_FILE, YEAR_FILE])).toEqual(before)
  })
})

// order の AC2: 確定した年度は、帳簿を変える処理の側（store）でも変えられない。取り消し・やり直しでも変わらない。
describe('確定した年度は、store からも変えられない', () => {
  // 変更（伝票を1件足す）→ 確定、まで進める。同じ store と画面のまま、続けて操作する
  async function setupChangedThenClosed() {
    const context = await setup()
    saveCashIncome(context.store, 800, '確定する前に足した売上', '8/1')
    await settle(context.store)
    await clickAndSettle(context.wrapper, context.store, CLOSE)
    const texts = await textsOf(context.storage, context.folder, [OFFICE_FILE, YEAR_FILE])
    context.clearWrites()
    return { ...context, texts }
  }

  async function expectUnchanged(context: Awaited<ReturnType<typeof setupChangedThenClosed>>): Promise<void> {
    await settle(context.store)
    expect(openYearOf(context.store).status).toBe('closed')
    expect(openYearOf(context.store).vouchers).toHaveLength(3)
    expect(context.writesIn(context.folder)).toEqual([])
    expect(await textsOf(context.storage, context.folder, [OFFICE_FILE, YEAR_FILE])).toEqual(context.texts)
    expect(yearRow(context.wrapper, `${YEAR}年`)).toMatchObject({ status: '確定済み', voucherCount: '3' })
  }

  it('確定の直後に取り消しても、確定は外れず、確定する前の変更も戻らない', async () => {
    const context = await setupChangedThenClosed()

    attempt(() => context.store.undo())

    await expectUnchanged(context)
  })

  it('取り消しとやり直しを続けても、どちらのファイルも変わらない', async () => {
    const context = await setupChangedThenClosed()

    attempt(() => context.store.undo())
    attempt(() => context.store.undo())
    attempt(() => context.store.redo())

    await expectUnchanged(context)
  })

  it('その年の帳簿のファイルへの変更を入れようとしても、変わらない', async () => {
    const context = await setupChangedThenClosed()

    attempt(() => context.store.applyChange('year', (file) => ({ ...file, vouchers: file.vouchers.slice(0, 1) })))

    await expectUnchanged(context)
  })

  it('office.json への変更を入れようとしても、変わらない', async () => {
    const context = await setupChangedThenClosed()
    const officeBefore = context.store.office.value

    attempt(() => context.store.applyChange('office', (file) => ({ ...file, descriptions: [...file.descriptions, { id: 't_aaaaaaaaaaa1', text: '架空の摘要', kana: 'TEKIYOU' }] })))

    await expectUnchanged(context)
    expect(context.store.office.value?.descriptions).toEqual(officeBefore?.descriptions)
  })

  it('勘定科目の変更と、伝票の保存も断る', async () => {
    const context = await setupChangedThenClosed()

    expect(context.store.changeAccounts({ type: 'setOpening', id: 'k_001', opening: 1 })).toEqual({ ok: false, reason: 'closedYear' })
    expect(
      context.store.saveCashbookRow({
        voucherId: null,
        tab: { accountId: 'k_001', subAccountId: null, accountName: '現金', subAccountName: null },
        input: { dateInput: '9/1', counterpartAccountId: 'k_062', subAccountId: null, text: '確定したあとの売上', incomeInput: '100', expenseInput: '', businessPercentInput: null },
      }),
    ).toBeNull()

    await expectUnchanged(context)
  })

  it('確定を解除したあとは、また変えられる', async () => {
    const context = await setupChangedThenClosed()
    await clickAndSettle(context.wrapper, context.store, REOPEN)

    saveCashIncome(context.store, 300, '解除したあとの売上', '9/1')
    await settle(context.store)

    const saved = await readYearIn(context.storage, context.folder, YEAR_FILE)
    expect(saved.status).toBe('open')
    expect(saved.vouchers).toHaveLength(4)
    await flushPromises()
    expect(yearRow(context.wrapper, `${YEAR}年`).voucherCount).toBe('4')
  })
})
