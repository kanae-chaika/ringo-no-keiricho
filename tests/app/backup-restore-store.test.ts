import { afterEach, describe, expect, it, vi } from 'vitest'
import { describeSaveFailure } from '../../src/stores/errorText'
import type { LedgerStore } from '../../src/stores/ledger'
import { backupDirOf, createBackupStorage, fileNamesIn, fileTextsIn, readBackup, readJson, seedBackup, stampOf } from './backups'
import { ACCOUNT, setupStore } from './support'
import {
  OFFICE_FILE,
  createFilledBook,
  deferred,
  openOfficeOf,
  openWith,
  openYearOf,
  openingOf,
  saveCashDraft,
  saveCashIncome,
  setupWorkStore,
  textsOf,
  writeNextYearBook,
  yearFileOf,
} from './yearsPage'

// Issue 旧#54 「現在の時点を保存」と「この時点に戻す」を、store の入口で確かめる（保存形式.md 6章、order の「人の回答」5）。
// 画面が止めている操作（確定済みの年度・名前の形が違うファイル）を store が断ること、戻している間の取り消し・やり直しの止めと、帳簿を開く・閉じる・終わる要求の待ち、
// バックアップを書いている間に帳簿が変わったときのやり直し、戻したあとの状態が開き直したときと同じことを見る。帳簿は架空のもの。

const YEAR = 2026
const YEAR_FILE = yearFileOf(YEAR)
const YEAR_DIR = backupDirOf(YEAR_FILE)
const OFFICE_DIR = backupDirOf(OFFICE_FILE)
const NOW = new Date(YEAR, 11, 12, 9, 30, 0)
const CLOSED_YEAR = '確定済みの帳簿は変えられません。先に確定を解除してください。'

afterEach(() => {
  vi.restoreAllMocks()
})

async function launch(target: ReturnType<typeof createBackupStorage>): Promise<LedgerStore> {
  const { store } = await setupStore({ storage: target.storage, now: () => NOW })
  return store
}

// 架空の帳簿（2026年。確定した伝票は2件）を開き、「現在の時点を保存」で写したところ。
// yearBackup・officeBackup は、写したバックアップのファイルの名前
async function setupSaved() {
  const target = createBackupStorage()
  const work = await setupWorkStore(target.inner, () => NOW)
  const folder = await createFilledBook(work, { year: YEAR })
  const store = await launch(target)
  await openWith(store, folder)
  expect(await store.saveCurrentPoint()).toEqual({ type: 'saved' })
  const yearBackup = `${stampOf((await readJson(target.storage, folder, YEAR_FILE)).savedAt as string)}-manual.json`
  const officeBackup = `${stampOf((await readJson(target.storage, folder, OFFICE_FILE)).savedAt as string)}-manual.json`
  target.clearWrites()
  return { ...target, work, store, folder, yearBackup, officeBackup }
}

// 待っている処理が進めるだけ進むまで待つ（止めてある書き込みは、止まったまま）
function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

// 次のバックアップの書き込み（戻す直前の節目）を1回だけ止める。reached は止まったとき、release で進める。
// 止まっている間、戻す操作は、帳簿を差し替える前で待っている
function holdFirstBackupWrite(context: { hooks: ReturnType<typeof createBackupStorage>['hooks'] }) {
  const reached = deferred()
  const hold = deferred()
  let isHeld = false
  context.hooks.beforeSave = async (_folder, path) => {
    if (isHeld || !path.startsWith('backups/')) return
    isHeld = true
    reached.release()
    await hold.promise
  }
  return { reached: reached.promise, release: hold.release }
}

// 出納帳の現金のタブ（tests/app/yearsPage.ts の saveCashIncome と同じ）
const CASH_TAB = { accountId: ACCOUNT.cash, subAccountId: null, accountName: '現金', subAccountName: null }
// 大きい番号のバックアップで足す伝票の ID
const HIGHER_VOUCHER_ID = 'v_kakuunodenpyo'

// 最後の伝票番号が、今の帳簿（2）より先へ進んだバックアップ（ほかの場所で入力を続けた帳簿の写し）を置く。
// 元にするのは、いまディスクにあるその年の帳簿のファイル。2番の伝票を写した、3番の伝票を足し、lastVoucherNo を 3 にする。置いた名前を返す
async function seedHigherBackup(context: Awaited<ReturnType<typeof setupSaved>>): Promise<string> {
  return seedBackup(context.inner, context.folder, YEAR_FILE, {
    savedAt: '2026-11-01T09:00:00+09:00',
    kind: 'manual',
    edit: (original) => {
      const vouchers = original.vouchers as { id: string; no: number | null; draft: boolean }[]
      const second = vouchers.find((voucher) => voucher.no === 2)
      if (second === undefined) throw new Error('2番の伝票が無い')
      return { ...original, lastVoucherNo: 3, vouchers: [...vouchers, { ...second, id: HIGHER_VOUCHER_ID, no: 3 }] }
    },
  })
}

// 帳簿のファイルと、バックアップのフォルダの、いまの文字列
async function snapshot(context: Awaited<ReturnType<typeof setupSaved>>) {
  return {
    files: await textsOf(context.storage, context.folder, [YEAR_FILE, OFFICE_FILE]),
    yearBackups: await fileTextsIn(context.storage, context.folder, YEAR_DIR),
    officeBackups: await fileTextsIn(context.storage, context.folder, OFFICE_DIR),
  }
}

async function restoreMilestones(context: Awaited<ReturnType<typeof setupSaved>>, dir: string) {
  const found = []
  for (const name of await fileNamesIn(context.storage, context.folder, dir)) {
    const read = await readBackup(context.storage, context.folder, `${dir}/${name}`)
    if (read.backup.reason === 'restore') found.push(read)
  }
  return found
}

// ほかのパソコンで勘定科目の名前を変えた office.json だけが届いた帳簿を、開き直したところ。
// 開いている年度の勘定科目の名前は office.json に合わせてあり、合わせた内容はまだ保存していない（保存形式.md 4.2）。
// ディスクのその年の帳簿のファイルには、バックアップを取ったあとに足した伝票が1件ある
async function setupUnsavedReconcile() {
  const context = await setupSaved()
  saveCashIncome(context.store, 700, '架空の追加の売上')
  await context.store.flushSaves()
  const office = await readJson(context.storage, context.folder, OFFICE_FILE)
  const accounts = (office.accounts as { id: string; name: string }[]).map((account) => (account.id === ACCOUNT.cash ? { ...account, name: '手元の現金' } : account))
  await context.inner.saveText(context.folder, OFFICE_FILE, `${JSON.stringify({ ...office, accounts }, null, 2)}\n`, 'd_aaaaaaaaaaaa')
  const store = await launch(context)
  await openWith(store, context.folder)
  expect(openYearOf(store).accounts.find((account) => account.id === ACCOUNT.cash)?.name).toBe('手元の現金')
  const texts = await textsOf(context.storage, context.folder, [YEAR_FILE, OFFICE_FILE])
  return { ...context, store, texts }
}

describe('現在の時点を保存（store）', () => {
  it('写したら saved、どちらのファイルも前に自分で保存した内容と同じなら unchanged を返し、何も書かない', async () => {
    const context = await setupSaved()

    expect(await context.store.saveCurrentPoint()).toEqual({ type: 'unchanged' })

    expect(context.writesIn(context.folder)).toEqual([])
  })

  it('バックアップを書けなければ failed を返し、帳簿のファイルは変わらない', async () => {
    const context = await setupSaved()
    saveCashIncome(context.store, 700, '架空の追加の売上')
    await context.store.flushSaves()
    const before = await snapshot(context)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    context.hooks.beforeSave = async (_folder, path) => {
      if (path.startsWith('backups/')) throw new Error('書き込めない')
    }

    expect(await context.store.saveCurrentPoint()).toMatchObject({ type: 'failed' })

    expect(await snapshot(context)).toEqual(before)
  })

  it.each([
    { title: '「勘定科目などの設定」の側だけ', dir: OFFICE_DIR },
    { title: '年度の側だけ', dir: YEAR_DIR },
  ])('$title 書けないときも failed を返し、帳簿のファイルは変わらない', async ({ dir }) => {
    const context = await setupSaved()
    saveCashIncome(context.store, 700, '架空の追加の売上')
    expect(context.store.changeAccounts({ type: 'rename', id: ACCOUNT.supplies, name: '架空の消耗品' }).ok).toBe(true)
    await context.store.flushSaves()
    const files = await textsOf(context.storage, context.folder, [YEAR_FILE, OFFICE_FILE])
    vi.spyOn(console, 'error').mockImplementation(() => {})
    context.hooks.beforeSave = async (_folder, path) => {
      if (path.startsWith(`${dir}/`)) throw new Error('書き込めない')
    }

    expect(await context.store.saveCurrentPoint()).toMatchObject({ type: 'failed' })

    expect(await textsOf(context.storage, context.folder, [YEAR_FILE, OFFICE_FILE])).toEqual(files)
    expect((await fileNamesIn(context.storage, context.folder, dir)).filter((name) => name.includes('-manual'))).toHaveLength(1)
    // 書けた側には、いまの内容の分が1つ増えている
    const written = dir === OFFICE_DIR ? { dir: YEAR_DIR, file: YEAR_FILE, before: context.yearBackup } : { dir: OFFICE_DIR, file: OFFICE_FILE, before: context.officeBackup }
    const names = (await fileNamesIn(context.storage, context.folder, written.dir)).filter((name) => name.includes('-manual'))
    expect(names).toHaveLength(2)
    const added = await readBackup(context.storage, context.folder, `${written.dir}/${names.find((name) => name !== written.before)}`)
    expect(added.backup).toMatchObject({ kind: 'manual', keep: true })
    expect(added.original).toEqual(JSON.parse(files[written.file]))
  })

  it('保存を待つ間に別の帳簿へ切り替わっても、頼まれたときの帳簿の2つのファイルを写す', async () => {
    const context = await setupSaved()
    // 元の帳簿の office.json も、前に自分で保存した内容から変えておく（その年の帳簿のファイルの勘定科目の名前も変わる）
    expect(context.store.changeAccounts({ type: 'rename', id: ACCOUNT.supplies, name: '架空の消耗品' }).ok).toBe(true)
    await context.store.flushSaves()
    const otherYear = YEAR + 1
    const otherFolder = await createFilledBook(context.work, { year: otherYear, officeName: '架空の第二事業所' })
    const readReached = deferred()
    const readHold = deferred()
    context.hooks.beforeRead = async (folder) => {
      if (folder !== otherFolder) return
      readReached.release()
      await readHold.promise
    }
    const saveReached = deferred()
    const saveHold = deferred()
    context.hooks.beforeSave = async (folder, path) => {
      if (folder !== context.folder || path !== YEAR_FILE) return
      saveReached.release()
      await saveHold.promise
    }

    const opening = context.store.openLedger(otherFolder)
    await readReached.promise
    saveCashIncome(context.store, 700, '架空の追加の売上')
    await saveReached.promise
    readHold.release()
    // 切り替えは、読み終えたあと、開いている帳簿の保存が終わるのを待っている
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(context.store.folder.value).toBe(context.folder)
    const saving = context.store.saveCurrentPoint()
    saveHold.release()

    expect(await saving).toEqual({ type: 'saved' })
    expect(await opening).toEqual({ ok: true })
    expect(context.store.folder.value).toBe(otherFolder)
    const yearText = await context.storage.readText(context.folder, YEAR_FILE)
    expect(JSON.parse(yearText).vouchers).toHaveLength(3)
    // 切り替えるときに取る自動の分（-auto）は、ここでは見ない
    const yearBackups = (await fileNamesIn(context.storage, context.folder, YEAR_DIR)).filter((name) => name.includes('-manual'))
    expect(yearBackups).toHaveLength(2)
    const added = yearBackups.find((name) => name !== context.yearBackup) as string
    const { backup, original } = await readBackup(context.storage, context.folder, `${YEAR_DIR}/${added}`)
    expect(backup).toMatchObject({ kind: 'manual', keep: true })
    expect(original).toEqual(JSON.parse(yearText))
    // office.json も、元の帳簿のフォルダに、元の帳簿の内容で写す
    const officeText = await context.storage.readText(context.folder, OFFICE_FILE)
    expect((JSON.parse(officeText).accounts as { id: string; name: string }[]).find((account) => account.id === ACCOUNT.supplies)?.name).toBe('架空の消耗品')
    const officeBackups = (await fileNamesIn(context.storage, context.folder, OFFICE_DIR)).filter((name) => name.includes('-manual'))
    expect(officeBackups).toHaveLength(2)
    const addedOffice = await readBackup(context.storage, context.folder, `${OFFICE_DIR}/${officeBackups.find((name) => name !== context.officeBackup)}`)
    expect(addedOffice.backup).toMatchObject({ kind: 'manual', keep: true })
    expect(addedOffice.original).toEqual(JSON.parse(officeText))
    // 切り替えた先の帳簿の名前のフォルダは、元の帳簿にできない。切り替えた先には書かない
    expect(await fileNamesIn(context.storage, context.folder, backupDirOf(yearFileOf(otherYear)))).toEqual([])
    expect(context.writesIn(otherFolder).filter((write) => write.endsWith('-manual.json'))).toEqual([])
  })
})

describe('バックアップのメモ（store）', () => {
  // 決まった名前の、読めるバックアップで、メモの書き込みだけが失敗する場合（名前の形が違う値は、書き込みの前に断られるので、ここまで届かない）
  it('メモを書けなかったときは、保存できなかった理由の文を返し、バックアップのファイルは変わらない', async () => {
    const context = await setupSaved()
    const path = `${YEAR_DIR}/${context.yearBackup}`
    const before = await context.storage.readText(context.folder, path)
    const failure = new Error(`${path}: Permission denied (os error 13)`)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    context.hooks.beforeSave = async (_folder, savedPath) => {
      if (savedPath === path) throw failure
    }

    const message = await context.store.setBackupMemo('year', context.yearBackup, '架空のメモ')

    expect(message).toBe(describeSaveFailure(failure))
    expect(message).toContain('書き込む許可がありません')
    expect(context.writesIn(context.folder)).toEqual([`save:${path}`])
    expect(await context.storage.readText(context.folder, path)).toBe(before)
  })
})

describe('この時点に戻す（store）', () => {
  it('確定済みの年度では、その年の帳簿のファイルも office.json も戻さず、何も書かない', async () => {
    const context = await setupSaved()
    expect(await context.store.closeYear()).toEqual({ ok: true })
    await context.store.flushSaves()
    const before = await snapshot(context)
    context.clearWrites()

    expect(await context.store.restoreBackup('year', context.yearBackup)).toEqual({ ok: false, reason: 'failed', message: CLOSED_YEAR, isWriteFailure: false })
    expect(await context.store.restoreBackup('office', context.officeBackup)).toEqual({ ok: false, reason: 'failed', message: CLOSED_YEAR, isWriteFailure: false })

    expect(openYearOf(context.store).status).toBe('closed')
    expect(context.writesIn(context.folder)).toEqual([])
    expect(await snapshot(context)).toEqual(before)
  })

  it.each(['../2026.json', `../../${YEAR_FILE}`, '2026-12-12T093000-manual 2.json', 'office.json'])(
    'バックアップの名前の形でない %s は、戻さず、消さず、メモも書かない',
    async (name) => {
      const context = await setupSaved()
      saveCashIncome(context.store, 700, '架空の追加の売上')
      await context.store.flushSaves()
      const before = await snapshot(context)
      const year = openYearOf(context.store)
      vi.spyOn(console, 'error').mockImplementation(() => {})
      context.clearWrites()

      expect(await context.store.restoreBackup('year', name)).toMatchObject({ ok: false, reason: 'failed' })
      expect(await context.store.deleteBackup('year', name)).not.toBeNull()
      expect(await context.store.setBackupMemo('year', name, '架空のメモ')).not.toBeNull()

      expect(openYearOf(context.store)).toBe(year)
      expect(context.writesIn(context.folder)).toEqual([])
      expect(await snapshot(context)).toEqual(before)
    },
  )

  it('年度のバックアップを、office.json のバックアップとして戻そうとしても、戻さない', async () => {
    const context = await setupSaved()
    // その年の帳簿のファイルのバックアップを、office.json のバックアップのフォルダに置く
    const misplaced = '2026-11-01T090000-manual.json'
    await context.inner.saveText(context.folder, `${OFFICE_DIR}/${misplaced}`, await context.storage.readText(context.folder, `${YEAR_DIR}/${context.yearBackup}`), 'd_aaaaaaaaaaaa')
    const before = await snapshot(context)
    const office = openOfficeOf(context.store)

    expect(await context.store.restoreBackup('office', misplaced)).toEqual({ ok: false, reason: 'failed', message: '開けないファイル', isWriteFailure: false })

    expect(openOfficeOf(context.store)).toBe(office)
    expect(await snapshot(context)).toEqual(before)
  })

  it('今の最後の伝票番号より大きい番号の伝票を持つバックアップにも戻せ、lastVoucherNo はバックアップの値になる。保存した帳簿は開き直せる', async () => {
    const context = await setupSaved()
    const name = await seedHigherBackup(context)
    const saved = (await readBackup(context.storage, context.folder, `${YEAR_DIR}/${name}`)).original

    expect(await context.store.restoreBackup('year', name)).toEqual({ ok: true })
    await context.store.flushSaves()

    const onDisk = await readJson(context.storage, context.folder, YEAR_FILE)
    expect(onDisk.lastVoucherNo).toBe(3)
    expect(onDisk.vouchers).toEqual(saved.vouchers)
    expect(openYearOf(context.store).lastVoucherNo).toBe(3)
    const reopened = await launch(context)
    await openWith(reopened, context.folder)
    expect(openYearOf(reopened).lastVoucherNo).toBe(3)
    expect(openYearOf(reopened).vouchers).toEqual(saved.vouchers)
  })

  it('大きい番号の伝票を持つバックアップに戻したあとに入れた伝票は、戻したあとの最後の番号の次の番号になり、保存した帳簿は開き直せる', async () => {
    const context = await setupSaved()
    const name = await seedHigherBackup(context)
    expect(await context.store.restoreBackup('year', name)).toEqual({ ok: true })

    saveCashIncome(context.store, 900, '戻したあとの架空の売上')
    await context.store.flushSaves()

    const onDisk = await readJson(context.storage, context.folder, YEAR_FILE)
    const vouchers = onDisk.vouchers as { no: number | null; lines: { text: string }[] }[]
    expect(vouchers.find((voucher) => voucher.lines[0].text === '戻したあとの架空の売上')?.no).toBe(4)
    expect(vouchers.map((voucher) => voucher.no)).toEqual([1, 2, 3, 4])
    expect(onDisk.lastVoucherNo).toBe(4)
    const reopened = await launch(context)
    await openWith(reopened, context.folder)
    expect(openYearOf(reopened).vouchers.map((voucher) => voucher.no)).toEqual([1, 2, 3, 4])
  })

  it('大きい番号の伝票を持つバックアップに戻しても、今の訂正・削除の履歴は消えず、戻して変わった分が cause「restoreBackup」で後ろに足される', async () => {
    const context = await setupSaved()
    const name = await seedHigherBackup(context)
    // バックアップを取ったあとに、1番の伝票を消した（いちばん新しい履歴が、その削除）
    const deleted = openYearOf(context.store).vouchers.find((voucher) => voucher.no === 1)
    if (deleted === undefined) throw new Error('1番の伝票が無い')
    context.store.deleteVoucher(deleted.id)
    await context.store.flushSaves()
    const history = (await readJson(context.storage, context.folder, YEAR_FILE)).history as { seq: number; action: string; id: string }[]
    expect(history.at(-1)).toMatchObject({ seq: history.length, action: 'delete', id: deleted.id })

    expect(await context.store.restoreBackup('year', name)).toEqual({ ok: true })
    await context.store.flushSaves()

    const restored = (await readJson(context.storage, context.folder, YEAR_FILE)).history as { seq: number; action: string; cause: string; id: string; no: number }[]
    expect(restored.slice(0, history.length)).toEqual(history)
    expect(restored.slice(history.length).map(({ seq, action, cause, id, no }) => ({ seq, action, cause, id, no }))).toEqual([
      { seq: history.length + 1, action: 'restore', cause: 'restoreBackup', id: deleted.id, no: 1 },
      { seq: history.length + 2, action: 'restore', cause: 'restoreBackup', id: HIGHER_VOUCHER_ID, no: 3 },
    ])
    const reopened = await launch(context)
    await openWith(reopened, context.folder)
    expect(openYearOf(reopened).history).toEqual(restored)
  })

  it('バックアップで入力途中の伝票が、今の帳簿でも入力途中なら、大きい番号の伝票があっても戻せ、入力途中の伝票は番号を持たない', async () => {
    const context = await setupSaved()
    saveCashDraft(context.store, '架空の途中')
    await context.store.flushSaves()
    const draftId = openYearOf(context.store).vouchers.find((voucher) => voucher.draft)?.id
    const name = await seedHigherBackup(context)

    expect(await context.store.restoreBackup('year', name)).toEqual({ ok: true })
    await context.store.flushSaves()

    const reopened = await launch(context)
    await openWith(reopened, context.folder)
    expect(openYearOf(reopened).vouchers.find((voucher) => voucher.id === draftId)).toMatchObject({ draft: true, no: null })
    expect(openYearOf(reopened).lastVoucherNo).toBe(3)
    expect(openYearOf(reopened).history.filter((entry) => entry.target === 'voucher' && entry.id === draftId)).toEqual([])
  })

  it('今の帳簿で入力途中（一度も帳簿に入っていない）の伝票が、バックアップでは帳簿に入っていたときは、消した伝票が戻ったこととして履歴に足され、保存した帳簿は開き直せる', async () => {
    const context = await setupSaved()
    saveCashDraft(context.store, '架空の途中')
    await context.store.flushSaves()
    const draftId = openYearOf(context.store).vouchers.find((voucher) => voucher.draft)?.id
    if (draftId === undefined) throw new Error('入力途中の伝票を用意できなかった')
    // バックアップは、ほかの場所で伝票D がそろって帳簿に入り、3番が付いた内容
    const name = await seedBackup(context.inner, context.folder, YEAR_FILE, {
      savedAt: '2026-11-01T09:00:00+09:00',
      kind: 'manual',
      edit: (original) => {
        const vouchers = original.vouchers as { id: string; no: number | null; draft: boolean }[]
        const second = vouchers.find((voucher) => voucher.no === 2)
        if (second === undefined) throw new Error('2番の伝票が無い')
        return { ...original, lastVoucherNo: 3, vouchers: vouchers.map((voucher) => (voucher.id === draftId ? { ...second, id: draftId, no: 3 } : voucher)) }
      },
    })
    const history = (await readJson(context.storage, context.folder, YEAR_FILE)).history as unknown[]

    expect(await context.store.restoreBackup('year', name)).toEqual({ ok: true })
    await context.store.flushSaves()

    const restored = (await readJson(context.storage, context.folder, YEAR_FILE)).history as { seq: number; action: string; cause: string; id: string; no: number }[]
    expect(restored.slice(0, history.length)).toEqual(history)
    expect(restored.slice(history.length).map(({ seq, action, cause, id, no }) => ({ seq, action, cause, id, no }))).toEqual([
      { seq: history.length + 1, action: 'restore', cause: 'restoreBackup', id: draftId, no: 3 },
    ])
    const reopened = await launch(context)
    await openWith(reopened, context.folder)
    expect(openYearOf(reopened).vouchers.find((voucher) => voucher.id === draftId)).toMatchObject({ draft: false, no: 3 })
    expect(openYearOf(reopened).history).toEqual(restored)
  })

  it('戻すと、今の帳簿で付いた番号を、バックアップで入力途中の伝票が引き継ぎ、バックアップのほかの伝票と番号が重なるときは、戻さず、帳簿のファイルは変わらない', async () => {
    const context = await setupSaved()
    // バックアップは、入力途中の伝票D があり、ほかの場所で3番の伝票を入れた内容
    saveCashDraft(context.store, '架空の途中')
    await context.store.flushSaves()
    const draftId = openYearOf(context.store).vouchers.find((voucher) => voucher.draft)?.id
    if (draftId === undefined) throw new Error('入力途中の伝票を用意できなかった')
    const name = await seedHigherBackup(context)
    // 今の帳簿では、伝票D がそろって帳簿に入り、3番が付いた
    const completed = context.store.saveCashbookRow({
      voucherId: draftId,
      tab: CASH_TAB,
      input: { dateInput: '7/1', counterpartAccountId: ACCOUNT.sales, subAccountId: null, text: '架空の途中', incomeInput: '1280', expenseInput: '', businessPercentInput: null },
    })
    expect(completed).toMatchObject({ draft: false })
    await context.store.flushSaves()
    expect(openYearOf(context.store).vouchers.find((voucher) => voucher.id === draftId)?.no).toBe(3)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const texts = await textsOf(context.storage, context.folder, [YEAR_FILE, OFFICE_FILE])
    const year = openYearOf(context.store)

    expect(await context.store.restoreBackup('year', name)).toEqual({ ok: false, reason: 'failed', message: expect.any(String), isWriteFailure: false })
    await context.store.flushSaves()

    expect(openYearOf(context.store)).toBe(year)
    expect(await textsOf(context.storage, context.folder, [YEAR_FILE, OFFICE_FILE])).toEqual(texts)
  })

  it('戻している間に別の帳簿を開く要求が来たら、戻す操作が終わってから開く。戻した内容は、頼まれた帳簿に保存される', async () => {
    const context = await setupSaved()
    const saved = (await readBackup(context.storage, context.folder, `${YEAR_DIR}/${context.yearBackup}`)).original
    const otherFolder = await createFilledBook(context.work, { year: YEAR, officeName: '架空の第二事業所' })
    saveCashIncome(context.store, 700, '架空の追加の売上')
    await context.store.flushSaves()
    const otherTexts = await textsOf(context.storage, otherFolder, [YEAR_FILE, OFFICE_FILE])
    const held = holdFirstBackupWrite(context)

    const restoring = context.store.restoreBackup('year', context.yearBackup)
    await held.reached
    const opening = context.store.openLedger(otherFolder)
    await nextTask()
    expect(context.store.folder.value).toBe(context.folder)
    held.release()

    expect(await restoring).toEqual({ ok: true })
    expect(await opening).toEqual({ ok: true })
    expect(context.store.folder.value).toBe(otherFolder)
    expect((await readJson(context.storage, context.folder, YEAR_FILE)).vouchers).toEqual(saved.vouchers)
    expect(await textsOf(context.storage, otherFolder, [YEAR_FILE, OFFICE_FILE])).toEqual(otherTexts)
  })

  it('戻す直前のバックアップを書いている間に帳簿が変わったら、変わった内容を写し直してから戻す', async () => {
    const context = await setupSaved()
    const saved = (await readBackup(context.storage, context.folder, `${YEAR_DIR}/${context.yearBackup}`)).original
    saveCashIncome(context.store, 700, '架空の追加の売上')
    await context.store.flushSaves()
    const reached = deferred()
    const hold = deferred()
    let isHeld = false
    context.hooks.beforeSave = async (_folder, path) => {
      // 1回めのバックアップの書き込みだけを待たせる
      if (isHeld || !path.startsWith('backups/')) return
      isHeld = true
      reached.release()
      await hold.promise
    }

    const restoring = context.store.restoreBackup('year', context.yearBackup)
    await reached.promise
    saveCashIncome(context.store, 900, '写している間に足した売上')
    hold.release()

    expect(await restoring).toEqual({ ok: true })
    await context.store.flushSaves()
    const milestones = await restoreMilestones(context, YEAR_DIR)
    // 1回めに写した内容（伝票3件）と、帳簿が変わったあとに写し直した内容（伝票4件）
    expect(milestones.map(({ backup }) => backup.voucherCount).sort()).toEqual([3, 4])
    const latest = milestones.find(({ backup }) => backup.voucherCount === 4)
    expect((latest?.original.vouchers as { lines: { text: string }[] }[]).some((voucher) => voucher.lines[0].text === '写している間に足した売上')).toBe(true)
    expect(openYearOf(context.store).vouchers).toEqual(saved.vouchers)
    expect((await readJson(context.storage, context.folder, YEAR_FILE)).vouchers).toEqual(saved.vouchers)
  })

  it('年度を戻したあとは、開き直したときと同じく、勘定科目の名前を office.json に合わせ、合わせた内容はすぐには保存しない', async () => {
    const context = await setupSaved()
    expect(context.store.changeAccounts({ type: 'rename', id: ACCOUNT.cash, name: '手元の現金' })).toEqual({ ok: true })
    await context.store.flushSaves()

    expect(await context.store.restoreBackup('year', context.yearBackup)).toEqual({ ok: true })
    await context.store.flushSaves()

    // ディスクのその年の帳簿のファイルは、戻した内容（前の名前）のまま
    const onDisk = (await readJson(context.storage, context.folder, YEAR_FILE)).accounts as { id: string; name: string }[]
    expect(onDisk.find((account) => account.id === ACCOUNT.cash)?.name).toBe('現金')
    // 開いている帳簿は、office.json に合わせた名前
    expect(openYearOf(context.store).accounts.find((account) => account.id === ACCOUNT.cash)?.name).toBe('手元の現金')
    const reopened = await launch(context)
    await openWith(reopened, context.folder)
    expect(openYearOf(context.store).accounts).toEqual(openYearOf(reopened).accounts)
    expect(openYearOf(context.store).vouchers).toEqual(openYearOf(reopened).vouchers)
    expect(openOfficeOf(context.store).accounts).toEqual(openOfficeOf(reopened).accounts)
  })

  it('「勘定科目などの設定」を戻しても、その年の帳簿のファイルに残っている勘定科目は消えず、office.json の側へ足される', async () => {
    const context = await setupSaved()
    expect(context.store.changeAccounts({ type: 'addAccount', category: 'cash', name: '架空の預金', kana: 'KAKUUNOYOKIN', opening: 0, formLine: null })).toEqual({ ok: true })
    await context.store.flushSaves()
    const added = openYearOf(context.store).accounts.find((account) => account.name === '架空の預金')
    if (added === undefined) throw new Error('勘定科目を足せなかった')
    const yearText = await context.storage.readText(context.folder, YEAR_FILE)

    expect(await context.store.restoreBackup('office', context.officeBackup)).toEqual({ ok: true })
    await context.store.flushSaves()

    // ディスクの office.json は、戻した内容（足す前）のまま。その年の帳簿のファイルは変わらない
    const onDisk = (await readJson(context.storage, context.folder, OFFICE_FILE)).accounts as { id: string }[]
    expect(onDisk.some((account) => account.id === added.id)).toBe(false)
    expect(await context.storage.readText(context.folder, YEAR_FILE)).toBe(yearText)
    // 開いている帳簿では、その年の帳簿のファイルにある勘定科目が office.json の側にも足されている
    expect(openOfficeOf(context.store).accounts.some((account) => account.id === added.id)).toBe(true)
    expect(openYearOf(context.store).accounts.some((account) => account.id === added.id)).toBe(true)
    const reopened = await launch(context)
    await openWith(reopened, context.folder)
    expect(openOfficeOf(context.store).accounts).toEqual(openOfficeOf(reopened).accounts)
    expect(context.store.canUndo.value).toBe(false)
  })
})

describe('戻している間（store）', () => {
  it('戻している間だけ isRestoringBackup が真になり、取り消し・やり直しは帳簿を変えない', async () => {
    const context = await setupSaved()
    saveCashIncome(context.store, 700, '架空の追加の売上')
    saveCashIncome(context.store, 900, '架空の2つめの売上')
    context.store.undo()
    await context.store.flushSaves()
    const year = openYearOf(context.store)
    expect([context.store.canUndo.value, context.store.canRedo.value]).toEqual([true, true])
    expect(context.store.isRestoringBackup.value).toBe(false)
    const held = holdFirstBackupWrite(context)

    const restoring = context.store.restoreBackup('year', context.yearBackup)
    await held.reached
    expect(context.store.isRestoringBackup.value).toBe(true)
    context.store.undo()
    context.store.redo()

    expect(openYearOf(context.store)).toBe(year)
    expect([context.store.canUndo.value, context.store.canRedo.value]).toEqual([true, true])
    held.release()
    expect(await restoring).toEqual({ ok: true })
    expect(context.store.isRestoringBackup.value).toBe(false)
  })

  it('戻している間に来たウインドウを閉じる要求は、戻す操作が終わってから進み、閉じてよいと答える', async () => {
    const context = await setupSaved()
    saveCashIncome(context.store, 700, '架空の追加の売上')
    await context.store.flushSaves()
    context.store.onCloseRequested(() => {})
    const held = holdFirstBackupWrite(context)
    const finished: string[] = []

    const restoring = context.store.restoreBackup('year', context.yearBackup).then((result) => {
      finished.push('restore')
      return result
    })
    await held.reached
    const closing = context.requestClose().then((canClose) => {
      finished.push('close')
      return canClose
    })
    await nextTask()
    expect(finished).toEqual([])
    held.release()

    expect(await closing).toBe(true)
    expect(await restoring).toEqual({ ok: true })
    expect(finished).toEqual(['restore', 'close'])
    // 閉じる直前の自動の分は、戻したあとの内容（伝票2件）
    const autos = (await fileNamesIn(context.storage, context.folder, YEAR_DIR)).filter((name) => name.includes('-auto'))
    const autoBackups = await Promise.all(autos.map(async (name) => (await readBackup(context.storage, context.folder, `${YEAR_DIR}/${name}`)).backup))
    expect(autoBackups.filter((backup) => !backup.keep).map((backup) => backup.voucherCount)).toEqual([2])
  })

  it('戻している間に来たアプリの終了の要求は、戻す操作が終わってから進む', async () => {
    const context = await setupSaved()
    saveCashIncome(context.store, 700, '架空の追加の売上')
    await context.store.flushSaves()
    const held = holdFirstBackupWrite(context)
    const finished: string[] = []

    const restoring = context.store.restoreBackup('year', context.yearBackup).then((result) => {
      finished.push('restore')
      return result
    })
    await held.reached
    const terminating = context.requestTerminate().then(() => {
      finished.push('terminate')
    })
    await nextTask()
    expect(finished).toEqual([])
    held.release()

    await terminating
    expect(await restoring).toEqual({ ok: true })
    expect(finished).toEqual(['restore', 'terminate'])
  })

  it('戻す操作が例外で止まっても、戻している間は終わり、取り消しと、帳簿を開くことができる', async () => {
    const context = await setupSaved()
    saveCashIncome(context.store, 700, '架空の追加の売上')
    await context.store.flushSaves()
    const stop = context.store.onBeforeLedgerOpen(() => {
      throw new Error('架空の失敗')
    })

    await expect(context.store.restoreBackup('year', context.yearBackup)).rejects.toThrow('架空の失敗')
    stop()

    expect(context.store.isRestoringBackup.value).toBe(false)
    context.store.undo()
    expect(openYearOf(context.store).vouchers).toHaveLength(2)
    await context.store.flushSaves()
    expect(await context.store.openLedger(context.folder)).toEqual({ ok: true })
  })
})

describe('戻した内容を保存できないとき', () => {
  it('ディスクのファイルも、開いている帳簿も、戻す前のまま。保存の失敗としては残さず、あとの保存で戻した内容は書かれない。もう一度戻せる', async () => {
    const context = await setupSaved()
    saveCashIncome(context.store, 700, '架空の追加の売上')
    await context.store.flushSaves()
    const texts = await textsOf(context.storage, context.folder, [YEAR_FILE, OFFICE_FILE])
    const year = openYearOf(context.store)
    const office = openOfficeOf(context.store)
    expect(context.store.canUndo.value).toBe(true)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    context.hooks.beforeSave = async (_folder, path) => {
      if (path === YEAR_FILE) throw new Error('書き込めない')
    }

    const result = await context.store.restoreBackup('year', context.yearBackup)
    await context.store.flushSaves()

    expect(result).toMatchObject({ ok: false, reason: 'failed', isWriteFailure: true })
    expect(result.ok ? '' : result.reason === 'failed' ? result.message : '').not.toBe('')
    expect(await textsOf(context.storage, context.folder, [YEAR_FILE, OFFICE_FILE])).toEqual(texts)
    expect(openYearOf(context.store)).toBe(year)
    expect(openOfficeOf(context.store)).toBe(office)
    expect(context.store.canUndo.value).toBe(true)
    expect(context.store.saveError.value).toBeNull()

    // 書けるようになってから「現在の時点を保存」を押しても、失敗と知らせた戻した内容は書かれない
    context.hooks.beforeSave = null
    expect(await context.store.saveCurrentPoint()).toEqual({ type: 'saved' })
    expect(await textsOf(context.storage, context.folder, [YEAR_FILE, OFFICE_FILE])).toEqual(texts)

    // もう一度戻すと、選んだその年の帳簿のファイルだけが変わり、開き直したときと同じになる
    expect(await context.store.restoreBackup('year', context.yearBackup)).toEqual({ ok: true })
    await context.store.flushSaves()
    expect((await readJson(context.storage, context.folder, YEAR_FILE)).vouchers).toHaveLength(2)
    expect(await context.storage.readText(context.folder, OFFICE_FILE)).toBe(texts[OFFICE_FILE])
    expect(context.store.canUndo.value).toBe(false)
    const reopened = await launch(context)
    await openWith(reopened, context.folder)
    expect(openYearOf(context.store).accounts).toEqual(openYearOf(reopened).accounts)
    expect(openYearOf(context.store).vouchers).toEqual(openYearOf(reopened).vouchers)
  })
})

describe('勘定科目を合わせた内容が未保存の帳簿で戻す', () => {
  it('年度を戻しても office.json は変わらず、合わせた内容はその年の帳簿のファイルに保存しない', async () => {
    const context = await setupUnsavedReconcile()
    const before = await readJson(context.storage, context.folder, YEAR_FILE)
    const saved = (await readBackup(context.storage, context.folder, `${YEAR_DIR}/${context.yearBackup}`)).original

    expect(await context.store.restoreBackup('year', context.yearBackup)).toEqual({ ok: true })
    await context.store.flushSaves()

    expect(await context.storage.readText(context.folder, OFFICE_FILE)).toBe(context.texts[OFFICE_FILE])
    const onDisk = await readJson(context.storage, context.folder, YEAR_FILE)
    expect(onDisk.vouchers).toEqual(saved.vouchers)
    expect(onDisk.accounts).toEqual(saved.accounts)
    expect(onDisk.revision).toBe((before.revision as number) + 1)
    expect(onDisk.lastVoucherNo).toBe(before.lastVoucherNo)
    // 足した履歴は、戻して変わった分だけ（名前を合わせた分は入らない）
    const added = (onDisk.history as { cause: string }[]).slice((before.history as unknown[]).length)
    expect(added.length).toBeGreaterThan(0)
    expect(added.every((entry) => entry.cause === 'restoreBackup')).toBe(true)
    // 開いている帳簿は、開き直したときと同じく、office.json の名前に合わせてある
    expect(openYearOf(context.store).accounts.find((account) => account.id === ACCOUNT.cash)?.name).toBe('手元の現金')
    const reopened = await launch(context)
    await openWith(reopened, context.folder)
    expect(openYearOf(context.store).accounts).toEqual(openYearOf(reopened).accounts)
    expect(openYearOf(context.store).vouchers).toEqual(openYearOf(reopened).vouchers)
  })

  it('「勘定科目などの設定」を戻しても、その年の帳簿のファイルは変わらない', async () => {
    const context = await setupUnsavedReconcile()
    const saved = (await readBackup(context.storage, context.folder, `${OFFICE_DIR}/${context.officeBackup}`)).original

    expect(await context.store.restoreBackup('office', context.officeBackup)).toEqual({ ok: true })
    await context.store.flushSaves()

    expect(await context.storage.readText(context.folder, YEAR_FILE)).toBe(context.texts[YEAR_FILE])
    expect((await readJson(context.storage, context.folder, OFFICE_FILE)).accounts).toEqual(saved.accounts)
  })

  it('その年の帳簿のファイルを保存できないときは、その年の帳簿のファイルも office.json も変わらず、失敗を返す', async () => {
    const context = await setupUnsavedReconcile()
    const year = openYearOf(context.store)
    const office = openOfficeOf(context.store)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    context.hooks.beforeSave = async (_folder, path) => {
      if (path === YEAR_FILE) throw new Error('書き込めない')
    }

    expect(await context.store.restoreBackup('year', context.yearBackup)).toMatchObject({ ok: false, reason: 'failed' })
    await context.store.flushSaves()

    expect(await textsOf(context.storage, context.folder, [YEAR_FILE, OFFICE_FILE])).toEqual(context.texts)
    // 開いている帳簿は、戻す前のまま（足した伝票も、合わせた名前も残っている）。保存の失敗としては残さない
    expect(openOfficeOf(context.store)).toBe(office)
    expect(openYearOf(context.store)).toBe(year)
    expect(openYearOf(context.store).vouchers).toHaveLength(3)
    expect(context.store.saveError.value).toBeNull()
  })

  it('その年の帳簿のファイルを保存できないときは、開いている office.json の側に足してあった勘定科目も、戻す前のまま残る', async () => {
    // ほかのパソコンで勘定科目を足したその年の帳簿のファイルだけが届いた帳簿（ディスクの office.json には、その勘定科目が無い）を、開き直したところ。
    // 開いている office.json の側には、その勘定科目が足してあり、まだ保存していない（保存形式.md 4.2）
    const context = await setupSaved()
    saveCashIncome(context.store, 700, '架空の追加の売上')
    await context.store.flushSaves()
    const diskOffice = await readJson(context.storage, context.folder, OFFICE_FILE)
    const accounts = (diskOffice.accounts as { id: string }[]).filter((account) => account.id !== ACCOUNT.supplies)
    await context.inner.saveText(context.folder, OFFICE_FILE, `${JSON.stringify({ ...diskOffice, accounts }, null, 2)}\n`, 'd_aaaaaaaaaaaa')
    const store = await launch(context)
    await openWith(store, context.folder)
    const hasSupplies = (file: { accounts: readonly { id: string }[] }) => file.accounts.some((account) => account.id === ACCOUNT.supplies)
    expect(hasSupplies(openOfficeOf(store))).toBe(true)
    const texts = await textsOf(context.storage, context.folder, [YEAR_FILE, OFFICE_FILE])
    expect(hasSupplies(JSON.parse(texts[OFFICE_FILE]))).toBe(false)
    const year = openYearOf(store)
    const office = openOfficeOf(store)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    context.hooks.beforeSave = async (_folder, path) => {
      if (path === YEAR_FILE) throw new Error('書き込めない')
    }

    expect(await store.restoreBackup('year', context.yearBackup)).toMatchObject({ ok: false, reason: 'failed' })
    await store.flushSaves()

    expect(await textsOf(context.storage, context.folder, [YEAR_FILE, OFFICE_FILE])).toEqual(texts)
    expect(openOfficeOf(store)).toBe(office)
    expect(hasSupplies(openOfficeOf(store))).toBe(true)
    // 選んだ側（年度）も戻す前のまま（足した伝票が残っている）
    expect(openYearOf(store)).toBe(year)
    expect(openYearOf(store).vouchers).toHaveLength(3)
    expect(store.saveError.value).toBeNull()
  })

  it('office.json を保存できないときは、office.json もその年の帳簿のファイルも変わらず、失敗を返す', async () => {
    const context = await setupUnsavedReconcile()
    const year = openYearOf(context.store)
    const office = openOfficeOf(context.store)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    context.hooks.beforeSave = async (_folder, path) => {
      if (path === OFFICE_FILE) throw new Error('書き込めない')
    }

    expect(await context.store.restoreBackup('office', context.officeBackup)).toMatchObject({ ok: false, reason: 'failed' })
    await context.store.flushSaves()

    expect(await textsOf(context.storage, context.folder, [YEAR_FILE, OFFICE_FILE])).toEqual(context.texts)
    // 開いている帳簿は、戻す前のまま（年度の勘定科目の名前は、office.json に合わせたまま）。保存の失敗としては残さない
    expect(openYearOf(context.store)).toBe(year)
    expect(openOfficeOf(context.store)).toBe(office)
    expect(openYearOf(context.store).accounts.find((account) => account.id === ACCOUNT.cash)?.name).toBe('手元の現金')
    expect(context.store.saveError.value).toBeNull()

    // 書けるようになってから次の変更を入れると、合わせた内容が2つのファイルとも保存される（保存形式.md 4.2）。戻そうとした内容は書かれない
    context.hooks.beforeSave = null
    saveCashIncome(context.store, 900, '架空の次の売上')
    await context.store.flushSaves()
    const yearOnDisk = (await readJson(context.storage, context.folder, YEAR_FILE)).accounts as { id: string; name: string }[]
    expect(yearOnDisk.find((account) => account.id === ACCOUNT.cash)?.name).toBe('手元の現金')
    const before = JSON.parse(context.texts[OFFICE_FILE])
    const officeOnDisk = await readJson(context.storage, context.folder, OFFICE_FILE)
    expect(officeOnDisk.accounts).toEqual(before.accounts)
    expect(officeOnDisk.revision).toBe((before.revision as number) + 1)
  })

  it('戻せない内容のバックアップでは、開いている帳簿は合わせた内容のまま変わらない', async () => {
    const context = await setupUnsavedReconcile()
    // 戻すと伝票番号が重なるバックアップ。今の帳簿の3番の伝票が入力途中（番号なし）で、ほかの伝票が3番を持つ。
    // 戻すと、入力途中の伝票が今の帳簿の3番を引き継ぎ、重なる
    const name = await seedBackup(context.inner, context.folder, YEAR_FILE, {
      savedAt: '2026-11-01T09:00:00+09:00',
      kind: 'manual',
      edit: (original) => {
        const vouchers = original.vouchers as { id: string; no: number | null; draft: boolean; enteredAt: string | null }[]
        const third = vouchers.find((voucher) => voucher.no === 3)
        if (third === undefined) throw new Error('3番の伝票が無い')
        const others = vouchers.filter((voucher) => voucher !== third)
        return { ...original, vouchers: [...others, { ...third, draft: true, no: null, enteredAt: null }, { ...vouchers[1], id: 'v_kakuunodenpyo', no: 3 }] }
      },
    })
    const year = openYearOf(context.store)
    const office = openOfficeOf(context.store)
    vi.spyOn(console, 'error').mockImplementation(() => {})

    // 読み込みの検査は通り、差し替えの所（commitYearChange）で断られる
    expect(await context.store.restoreBackup('year', name)).toEqual({ ok: false, reason: 'failed', message: expect.stringContaining('伝票番号 3 が、ほかの伝票と重なる'), isWriteFailure: false })

    expect(openYearOf(context.store)).toBe(year)
    expect(openOfficeOf(context.store)).toBe(office)
    // 合わせた内容は、次の変更と一緒に、2つのファイルとも保存される（保存形式.md 4.2）
    saveCashIncome(context.store, 900, '架空の次の売上')
    await context.store.flushSaves()
    const onDisk = (await readJson(context.storage, context.folder, YEAR_FILE)).accounts as { id: string; name: string }[]
    expect(onDisk.find((account) => account.id === ACCOUNT.cash)?.name).toBe('手元の現金')
    expect(await context.storage.readText(context.folder, OFFICE_FILE)).not.toBe(context.texts[OFFICE_FILE])
  })
})

// 金額は tests/app/yearsPage.ts の架空の帳簿から手で計算したもの。前の年の終了残高は 現金 39,000。前の年に現金の売上 10,000 を足すと 49,000
describe('開始残高を前の年に合わせた内容が未保存の帳簿で戻す', () => {
  const PREVIOUS = YEAR - 1

  // 前の年（2025年）から作った翌年（2026年）の帳簿で「現在の時点を保存」し、伝票を1件足したあと、前の年に売上を足して、翌年を開き直したところ。
  // 開いている年度の開始残高は前の年に合わせてあり（39,000 → 49,000）、合わせた内容はまだ保存していない（保存形式.md 4.1）
  async function setupUnsavedOpeningFollow() {
    const target = createBackupStorage()
    const work = await setupWorkStore(target.inner, () => NOW)
    const previousFolder = await createFilledBook(work, { year: PREVIOUS })
    const folder = await writeNextYearBook(target, previousFolder, PREVIOUS)
    const first = await launch(target)
    await openWith(first, folder)
    expect(openingOf(openYearOf(first), ACCOUNT.cash)).toBe(39000)
    expect(await first.saveCurrentPoint()).toEqual({ type: 'saved' })
    const yearBackup = `${stampOf((await readJson(target.storage, folder, YEAR_FILE)).savedAt as string)}-manual.json`
    const officeBackup = `${stampOf((await readJson(target.storage, folder, OFFICE_FILE)).savedAt as string)}-manual.json`
    saveCashIncome(first, 700, '架空の追加の売上')
    await first.flushSaves()
    await openWith(work, previousFolder)
    saveCashIncome(work, 10000, 'あとから足した売上', '9/1')
    await work.flushSaves()
    const store = await launch(target)
    await openWith(store, folder)
    expect(openingOf(openYearOf(store), ACCOUNT.cash)).toBe(49000)
    const texts = await textsOf(target.storage, folder, [YEAR_FILE, OFFICE_FILE])
    expect(openingOf(JSON.parse(texts[YEAR_FILE]), ACCOUNT.cash)).toBe(39000)
    return { ...target, store, folder, previousFolder, yearBackup, officeBackup, texts }
  }

  it('年度を戻しても office.json は変わらず、合わせた開始残高はその年の帳簿のファイルに保存しない。戻したあとは開き直したときと同じ', async () => {
    const context = await setupUnsavedOpeningFollow()
    const before = JSON.parse(context.texts[YEAR_FILE])
    const saved = (await readBackup(context.storage, context.folder, `${YEAR_DIR}/${context.yearBackup}`)).original

    expect(await context.store.restoreBackup('year', context.yearBackup)).toEqual({ ok: true })
    await context.store.flushSaves()

    expect(await context.storage.readText(context.folder, OFFICE_FILE)).toBe(context.texts[OFFICE_FILE])
    const onDisk = await readJson(context.storage, context.folder, YEAR_FILE)
    expect(onDisk.vouchers).toEqual(saved.vouchers)
    expect(onDisk.accounts).toEqual(saved.accounts)
    expect(openingOf(onDisk as never, ACCOUNT.cash)).toBe(39000)
    expect(onDisk.revision).toBe(before.revision + 1)
    expect(onDisk.lastVoucherNo).toBe(before.lastVoucherNo)
    const added = (onDisk.history as { cause: string }[]).slice(before.history.length)
    expect(added.length).toBeGreaterThan(0)
    expect(added.every((entry) => entry.cause === 'restoreBackup')).toBe(true)
    // 開いている帳簿は、開き直したときと同じく、開始残高を前の年に合わせてある
    expect(openingOf(openYearOf(context.store), ACCOUNT.cash)).toBe(49000)
    const reopened = await launch(context)
    await openWith(reopened, context.folder)
    expect(openYearOf(context.store).accounts).toEqual(openYearOf(reopened).accounts)
    expect(openYearOf(context.store).opening).toEqual(openYearOf(reopened).opening)
    expect(openYearOf(context.store).vouchers).toEqual(openYearOf(reopened).vouchers)
  })

  it('「勘定科目などの設定」を戻しても、その年の帳簿のファイルは変わらない', async () => {
    const context = await setupUnsavedOpeningFollow()
    const before = JSON.parse(context.texts[OFFICE_FILE])

    expect(await context.store.restoreBackup('office', context.officeBackup)).toEqual({ ok: true })
    await context.store.flushSaves()

    expect(await context.storage.readText(context.folder, YEAR_FILE)).toBe(context.texts[YEAR_FILE])
    expect((await readJson(context.storage, context.folder, OFFICE_FILE)).revision).toBe(before.revision + 1)
    expect(openingOf(openYearOf(context.store), ACCOUNT.cash)).toBe(49000)
  })

  it('office.json を保存できないときは、開いている年度の開始残高は、前の年に合わせた値のまま', async () => {
    const context = await setupUnsavedOpeningFollow()
    const year = openYearOf(context.store)
    const office = openOfficeOf(context.store)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    context.hooks.beforeSave = async (_folder, path) => {
      if (path === OFFICE_FILE) throw new Error('書き込めない')
    }

    expect(await context.store.restoreBackup('office', context.officeBackup)).toMatchObject({ ok: false, reason: 'failed' })
    await context.store.flushSaves()

    expect(await textsOf(context.storage, context.folder, [YEAR_FILE, OFFICE_FILE])).toEqual(context.texts)
    expect(openingOf(openYearOf(context.store), ACCOUNT.cash)).toBe(49000)
    expect(openYearOf(context.store)).toBe(year)
    expect(openOfficeOf(context.store)).toBe(office)
    expect(context.store.saveError.value).toBeNull()
  })

  // 「勘定科目などの設定」を戻し、差し替えたあと、office.json への書き込みで止めたところ。fail を呼ぶと、その書き込みが失敗する（あとの書き込みも失敗し続ける）
  async function restoreOfficeUntilWrite() {
    const context = await setupUnsavedOpeningFollow()
    const year = openYearOf(context.store)
    const office = openOfficeOf(context.store)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const reached = deferred()
    const hold = deferred()
    context.hooks.beforeSave = async (_folder, path) => {
      if (path !== OFFICE_FILE) return
      reached.release()
      await hold.promise
      throw new Error('書き込めない')
    }
    context.clearWrites()
    const restoring = context.store.restoreBackup('office', context.officeBackup)
    await reached.promise
    // 差し替えは済んでいる。選んでいない側（年度）は、この時点でも、前の年に合わせた値のまま
    expect(openOfficeOf(context.store)).not.toBe(office)
    expect(openYearOf(context.store)).toBe(year)
    return { ...context, year, office, restoring, fail: hold.release }
  }

  it('戻した内容の書き込みを待つ間に「現在の時点を保存」を押しても、書き込みが失敗したら、開いている帳簿は戻す前のままで、戻した内容は書き直されない', async () => {
    const context = await restoreOfficeUntilWrite()

    const saving = context.store.saveCurrentPoint()
    context.fail()

    expect(await context.restoring).toMatchObject({ ok: false, reason: 'failed', isWriteFailure: true })
    // 帳簿に保存できていない変更は無いので、ディスクにある内容（その年の帳簿のファイルは、前に保存したあと伝票が増えている）が写される
    expect(await saving).toEqual({ type: 'saved' })
    await context.store.flushSaves()
    expect(openYearOf(context.store)).toBe(context.year)
    expect(openOfficeOf(context.store)).toBe(context.office)
    expect(openingOf(openYearOf(context.store), ACCOUNT.cash)).toBe(49000)
    expect(context.store.saveError.value).toBeNull()
    expect(await textsOf(context.storage, context.folder, [YEAR_FILE, OFFICE_FILE])).toEqual(context.texts)
    expect(context.writesIn(context.folder).filter((write) => write === `save:${OFFICE_FILE}`)).toHaveLength(1)
  })

  it('戻した内容の書き込みを待つ間に伝票を足すと、書き込みが失敗しても伝票は消えず、その年の帳簿のファイルには、合わせた開始残高と一緒に保存される', async () => {
    const context = await restoreOfficeUntilWrite()

    saveCashIncome(context.store, 900, '架空の途中の売上')
    context.fail()

    expect(await context.restoring).toMatchObject({ ok: false, reason: 'failed' })
    await context.store.flushSaves()
    const onDisk = await readJson(context.storage, context.folder, YEAR_FILE)
    expect(openingOf(onDisk as never, ACCOUNT.cash)).toBe(49000)
    expect((onDisk.vouchers as unknown[]).length).toBe((JSON.parse(context.texts[YEAR_FILE]).vouchers as unknown[]).length + 1)
    expect(await context.storage.readText(context.folder, OFFICE_FILE)).toBe(context.texts[OFFICE_FILE])
    // 入力を消さないよう、取り消さない。ほかの変更と同じ保存の失敗として残る
    expect(context.store.saveError.value).not.toBeNull()
  })

  it('戻した内容は書けて、待つ間に足した伝票の保存だけが失敗したときは、戻す操作は成功を返す', async () => {
    const context = await setupUnsavedOpeningFollow()
    const saved = (await readBackup(context.storage, context.folder, `${OFFICE_DIR}/${context.officeBackup}`)).original
    vi.spyOn(console, 'error').mockImplementation(() => {})
    context.hooks.beforeSave = async (_folder, path) => {
      if (path === YEAR_FILE) throw new Error('書き込めない')
    }
    const reached = deferred()
    const hold = deferred()
    context.hooks.beforeRead = async (folder) => {
      if (folder !== context.previousFolder) return
      reached.release()
      await hold.promise
    }

    const restoring = context.store.restoreBackup('office', context.officeBackup)
    await reached.promise
    saveCashIncome(context.store, 900, '架空の途中の売上')
    hold.release()

    expect(await restoring).toEqual({ ok: true })
    await context.store.flushSaves()
    const officeOnDisk = await readJson(context.storage, context.folder, OFFICE_FILE)
    expect(officeOnDisk.accounts).toEqual(saved.accounts)
    // office.json は、戻した内容の保存と、足した伝票と一緒の保存（保存形式.md 4.2）で、2回書かれる
    expect(officeOnDisk.revision).toBe((JSON.parse(context.texts[OFFICE_FILE]).revision as number) + 2)
    expect(await context.storage.readText(context.folder, YEAR_FILE)).toBe(context.texts[YEAR_FILE])
    expect(context.store.saveError.value?.path).toContain(YEAR_FILE)
  })
})
