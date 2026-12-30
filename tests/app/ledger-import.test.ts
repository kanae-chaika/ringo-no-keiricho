// @vitest-environment happy-dom
// 「データの取り込み」の画面から取り込んだあとの、帳簿の中身・2つのファイルの保存・取り消し（Issue 旧#59 の Q6〜Q10・Q12）。
// どれも画面の「2025年として取り込む」から、store の置き換えと保存の列を通して、保存先のファイルまでを見る。
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildTrialBalance } from '@core/ledger'
import { importCheckRows } from '../../src/components/importMessages'
import { formatDateTime } from '../../src/stores/dateTime'
import type { OfficeFile, Voucher, YearFile } from '@core/model'
import type { LedgerStorage } from '../../src/storage/types'
import type { LedgerStore } from '../../src/stores/ledger'
import { csvText, utf8Bytes, yayoiCsv, yayoiSingle } from '../fixtures/journalCsv'
import { importedJournal, simpleVoucher, vouchersTotaling } from '../fixtures/importBook'
import { TIEN_CODE, assetOnlyTienSpec, buildTienBytes, findTienAccount, tienSide } from '../fixtures/tienFile'
import type { TienSpec } from '../fixtures/tienFile'
import { click, clickableByName, compact, hasClickable, textOf } from './mountApp'
import {
  CHECK_COLUMNS,
  CHECK_TAG,
  IMPORTED,
  IMPORT_BUTTON,
  TO_CHECK,
  chooseCsvSource,
  threeVoucherYayoiCsv,
  IMPORT_FOLDER,
  IMPORT_NOW,
  OFFICE_PATH,
  PAGE_NAME,
  UNDO_IMPORT,
  YEAR_PATH,
  backupsWithReason,
  checkRow,
  diskOffice,
  diskTexts,
  diskYear,
  holdFirstWrite,
  importableTienSpec,
  isDisabled,
  isImportDisabled,
  mainOf,
  mountImportPage,
  pickFile,
  pressImport,
  pressUndoKey,
  settle,
  threeVoucherText,
  waitForText,
} from './importPage'
import type { ImportFilePick } from './importPage'
import { clickInDialog, openNoticeDialog } from './procedures'
import { setupStore } from './support'

enableAutoUnmount(afterEach)

// その年の帳簿のファイルを書けず、先に書いた office.json を戻せなかったときの文（Issue 旧#59 の人の回答6）
const ROLLBACK_FAILED_MESSAGE =
  '取り込みを保存できませんでした。勘定科目などの設定が、取り込む前と違うおそれがあります。帳簿を開き直して、繰越・確定の画面のバックアップで「勘定科目などの設定」を選び、取り込む直前の内容に戻してください。'

function tienBytes(change: (spec: TienSpec) => void = () => {}): Uint8Array {
  const spec = importableTienSpec()
  change(spec)
  return buildTienBytes(spec)
}

function requireYear(store: LedgerStore): YearFile {
  const year = store.year.value
  if (year === null) throw new Error('帳簿を開いていない')
  return year
}

function requireOffice(store: LedgerStore): OfficeFile {
  const office = store.office.value
  if (office === null) throw new Error('帳簿を開いていない')
  return office
}

function accountIdOf(year: YearFile, name: string): string {
  const found = year.accounts.find((account) => account.name === name)
  if (found === undefined) throw new Error(`勘定科目「${name}」が無い`)
  return found.id
}

// 伝票の行の借方・貸方に、その勘定科目の、その金額があるか
function hasEntry(voucher: Voucher, accountId: string, amount: number): boolean {
  return voucher.lines.some((line) => [line.debit, line.credit].some((entry) => entry !== null && entry.accountId === accountId && entry.amount === amount))
}

// 取り込みで変わる、帳簿の中身（取り消しで戻ることを比べる所）
function importedParts(store: LedgerStore) {
  const year = requireYear(store)
  const office = requireOffice(store)
  return {
    vouchers: year.vouchers,
    yearAccounts: year.accounts,
    assets: year.assets,
    officeAccounts: office.accounts,
    descriptions: office.descriptions,
  }
}

async function importTien(wrapper: VueWrapper, files: { next: ImportFilePick | null }, store: LedgerStore, bytes: Uint8Array = tienBytes()): Promise<void> {
  await pickFile(wrapper, files, '帳簿.tien', bytes)
  await pressImport(wrapper, store)
}

describe('取り込んだ中身', () => {
  it('伝票の無い年度へ書き出しテキストを取り込むと、伝票番号は1から付き、kind は import、origin は ringo と行番号になる', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()
    await pickFile(wrapper, files, '仕訳日記帳.txt', threeVoucherText())

    await pressImport(wrapper, store)

    const saved = await diskYear(storage)
    expect(saved.vouchers.map((voucher) => voucher.no)).toEqual([1, 2, 3])
    expect(saved.lastVoucherNo).toBe(3)
    expect(saved.vouchers.map((voucher) => voucher.kind)).toEqual(['import', 'import', 'import'])
    expect(saved.vouchers.map((voucher) => voucher.origin)).toEqual([1, 2, 3].map((line) => ({ source: 'ringo', line })))
    expect(saved.vouchers.every((voucher) => !voucher.draft && voucher.enteredAt !== null)).toBe(true)
    expect(requireYear(store).vouchers).toEqual(saved.vouchers)
  })

  it('.tien を取り込むと、補助科目・開始残高・資産が入り、決算整理の仕訳は12月31日の決算整理の伝票になる', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()

    await importTien(wrapper, files, store)

    const saved = await diskYear(storage)
    const deposit = saved.accounts.find((account) => account.name === '普通預金')
    expect(deposit?.subAccounts.map((sub) => [sub.name, sub.opening])).toEqual([
      ['A銀行', 300000],
      ['B銀行', 100000],
    ])
    const openings = Object.fromEntries(saved.accounts.filter((account) => account.opening !== 0).map((account) => [account.name, account.opening]))
    expect(openings).toEqual({ 現金: 50000, 普通預金: 400000, 工具器具備品: 180000, 元入金: 630000 })
    expect(saved.assets.map((asset) => asset.name)).toEqual(['ノートパソコン'])
    // 伝票8（事業主貸 18,000 / 地代家賃）
    const closing = saved.vouchers.filter((voucher) => voucher.kind === 'import' && voucher.closing)
    expect(closing.map((voucher) => voucher.date)).toEqual(['2025-12-31'])
    expect(hasEntry(closing[0], accountIdOf(saved, '事業主貸'), 18000)).toBe(true)
  })

  it('.tien の開始残高を入れた履歴は、方法（cause）が import になる', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()
    const before = requireYear(store).history.length

    await importTien(wrapper, files, store)

    const added = (await diskYear(storage)).history.slice(before).filter((entry) => entry.target === 'opening')
    expect(added.length).toBeGreaterThan(0)
    expect(added.map((entry) => entry.cause)).toEqual(added.map(() => 'import'))
  })

  it('登録した資産の減価償却は、アプリの減価償却の伝票1つだけで、同じ金額の取り込んだ仕訳は入らない', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()

    await importTien(wrapper, files, store)

    const saved = await diskYear(storage)
    const depreciation = accountIdOf(saved, '減価償却費')
    expect(saved.vouchers.filter((voucher) => voucher.kind === 'depreciation')).toHaveLength(1)
    expect(saved.vouchers.filter((voucher) => voucher.kind === 'import' && hasEntry(voucher, depreciation, 51000))).toEqual([])
  })

  it('登録しない資産の減価償却は、取り込んだ仕訳のまま入り、アプリの減価償却の伝票と資産は作らない', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()

    await importTien(wrapper, files, store, tienBytes((spec) => (spec.assets[0].method = '定率法')))

    const saved = await diskYear(storage)
    const depreciation = accountIdOf(saved, '減価償却費')
    expect(saved.assets).toEqual([])
    expect(saved.vouchers.filter((voucher) => voucher.kind === 'depreciation')).toEqual([])
    expect(saved.vouchers.filter((voucher) => voucher.kind === 'import' && hasEntry(voucher, depreciation, 51000))).toHaveLength(1)
  })

  // 摘要・補助科目の名前の先頭が式の記号でも、データの取り込みでは止めない（要件定義.md 4章・5.8）
  it('摘要と補助科目の名前の先頭が式の記号の .tien を取り込み、保存したファイルは読み込みの検査を通り、開き直すと同じ摘要の帳簿に入った伝票と補助科目がある', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()
    const bytes = tienBytes((spec) => {
      const deposit = findTienAccount(spec, TIEN_CODE.deposit)
      deposit.subAccounts.push({ code: 3, name: '-予備', kana: 'YOBI', isActive: true, openings: [] })
      // 2番目: 普通預金（-予備）220,000 / 売上高
      spec.entries[1] = { ...spec.entries[1], debit: tienSide(TIEN_CODE.deposit, 220000, 3) }
      // 7番目: 外注工賃 30,000 / 現金
      spec.entries[6] = { ...spec.entries[6], text: '=SUM(A1)' }
    })

    await importTien(wrapper, files, store, bytes)
    expect(textOf(mainOf(wrapper))).toContain(IMPORTED)

    // diskOffice・diskYear は、読み込みの検査（parseOfficeFile・parseYearFile）を通らなければ失敗する
    await diskOffice(storage)
    await diskYear(storage)
    const { store: reopened } = await setupStore({ storage })
    const opened = await reopened.openLedger(IMPORT_FOLDER)
    if (!opened.ok) throw new Error(`帳簿を開けなかった: ${'cancelled' in opened ? '取り消し' : opened.message}`)
    const year = requireYear(reopened)
    const withFormula = year.vouchers.filter((voucher) => voucher.lines.some((line) => line.text === '=SUM(A1)'))
    expect(withFormula.map((voucher) => [voucher.kind, voucher.draft, voucher.no !== null])).toEqual([['import', false, true]])
    const deposit = year.accounts.find((account) => account.name === '普通預金')
    const reserve = deposit?.subAccounts.find((sub) => sub.name === '-予備')
    expect(reserve).toBeDefined()
    expect(year.vouchers.some((voucher) => voucher.lines.some((line) => line.debit?.subAccountId === reserve?.id && line.debit?.amount === 220000))).toBe(true)
    expect(requireOffice(reopened).accounts.find((account) => account.id === deposit?.id)?.subAccounts.map((sub) => sub.name)).toContain('-予備')
  })

  it('.tien のブックマーク（定型伝票）は取り込まない', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()
    const before = requireOffice(store).bookmarks

    await importTien(wrapper, files, store)

    expect((await diskOffice(storage)).bookmarks).toEqual(before)
  })
})

describe('2つのファイルの保存', () => {
  it('取り込む前の office.json とその年の帳簿のファイルを、節目のバックアップ（import）に書いてから、2つのファイルを書く', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()
    const before = await diskTexts(storage)

    await importTien(wrapper, files, store)

    expect((await backupsWithReason(storage, 'office', 'import')).map((backup) => backup.original)).toEqual([JSON.parse(before.office)])
    expect((await backupsWithReason(storage, '2025', 'import')).map((backup) => backup.original)).toEqual([JSON.parse(before.year)])
    expect(await diskTexts(storage)).not.toEqual(before)
    expect(textOf(mainOf(wrapper))).toContain(IMPORTED)
  })

  it.each([OFFICE_PATH, YEAR_PATH])('%s をほかの端末が先に保存したら、取り込みでどちらの帳簿ファイルも書かない', async (path) => {
    const { wrapper, files, store, storage } = await mountImportPage()
    const parts = importedParts(store)
    await pickFile(wrapper, files, '帳簿.tien', tienBytes())
    const contents = JSON.parse(await storage.readText(IMPORT_FOLDER, path))
    const otherDevice = 'd_bbbbbbbbbbbb'
    await storage.saveText(IMPORT_FOLDER, path, JSON.stringify({ ...contents, savedBy: otherDevice }), otherDevice)
    const before = await diskTexts(storage)

    await pressImport(wrapper, store)

    expect(await diskTexts(storage)).toEqual(before)
    expect(importedParts(store)).toEqual(parts)
    expect(textOf(mainOf(wrapper))).toContain(compact('ほかのパソコンで先に保存されたので、保存していません'))
  })

  it.each<[string, (path: string) => boolean]>([
    ['office.json のバックアップが書けない', (path) => path.startsWith('backups/office/')],
    ['その年の帳簿のファイルのバックアップが書けない', (path) => path.startsWith('backups/2025/')],
    ['1つ目（office.json）が書けない', (path) => path === OFFICE_PATH],
    ['2つ目（その年の帳簿のファイル）が書けない', (path) => path === YEAR_PATH],
  ])('%sときは取り込まず、2つのファイルと開いている帳簿は、取り込む前と同じ', async (_label, isFailing) => {
    const { wrapper, files, store, storage } = await mountImportPage()
    const before = await diskTexts(storage)
    const parts = importedParts(store)
    await pickFile(wrapper, files, '帳簿.tien', tienBytes())
    // 取り込むボタンを押したあとの、path が当たる書き込みを失敗させる（store と画面が使う保存先は、mountImportPage が作った1つ）
    const inner = storage.saveText.bind(storage)
    storage.saveText = async (folder, path, text, deviceId) => {
      if (folder === IMPORT_FOLDER && isFailing(path)) throw new Error('Permission denied (os error 13)')
      return inner(folder, path, text, deviceId)
    }

    await click(clickableByName(mainOf(wrapper), IMPORT_BUTTON))
    await settle(store)

    expect(await diskTexts(storage)).toEqual(before)
    expect(importedParts(store)).toEqual(parts)
    expect(textOf(mainOf(wrapper)).split('帳簿に書き込む許可がありません。')).toHaveLength(2)
    expect(textOf(mainOf(wrapper))).toContain(compact(
      '取り込めませんでした。帳簿は、取り込む前のままです。帳簿に書き込む許可がありません。帳簿のアクセス権とロックを確かめてください。',
    ))
    expect(textOf(mainOf(wrapper))).not.toContain(IMPORTED)
  })

  it('2つ目が書けず、1つ目が外から変えられていたときは、1つ目を上書きせず、開いている帳簿は取り込む前に戻す', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()
    const before = await diskTexts(storage)
    const parts = importedParts(store)
    const external = before.office.replace('架空の取り込み事業所', '外から変えた事業所')
    await pickFile(wrapper, files, '帳簿.tien', tienBytes())
    const inner = storage.saveText.bind(storage)
    storage.saveText = async (folder, path, text, deviceId) => {
      if (folder === IMPORT_FOLDER && path === YEAR_PATH) {
        // その年の帳簿のファイルを書く前に、ほかから office.json が書き換えられた
        await inner(folder, OFFICE_PATH, external, 'd_bbbbbbbbbbbb')
        throw new Error('書き込めない: その年の帳簿のファイル')
      }
      return inner(folder, path, text, deviceId)
    }

    await click(clickableByName(mainOf(wrapper), IMPORT_BUTTON))
    await settle(store)

    expect(await diskTexts(storage)).toEqual({ office: external, year: before.year })
    expect(importedParts(store)).toEqual(parts)
    expect(textOf(mainOf(wrapper))).not.toContain(IMPORTED)
  })

  // その年の帳簿のファイルを書けず、先に書いた office.json を戻す書き込みも失敗するようにする。戻り値を呼ぶと、書き込みの失敗を解除する
  function failYearAndOfficeRollback(storage: LedgerStorage): () => void {
    const inner = storage.saveText.bind(storage)
    let officeWrites = 0
    storage.saveText = async (folder, path, text, deviceId) => {
      if (folder === IMPORT_FOLDER && path === YEAR_PATH) throw new Error('書き込めない: その年の帳簿のファイル')
      if (folder === IMPORT_FOLDER && path === OFFICE_PATH) {
        officeWrites += 1
        // 1回目は取り込んだ内容の書き込み、2回目からは戻す書き込み
        if (officeWrites >= 2) throw new Error('書き込めない: 戻す office.json')
      }
      return inner(folder, path, text, deviceId)
    }
    return () => {
      storage.saveText = inner
    }
  }

  it('2つ目が書けず、1つ目を戻す書き込みも失敗したときは、その年の帳簿のファイルは取り込む前のままで、開いている帳簿は取り込む前に戻す', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()
    const before = await diskTexts(storage)
    const parts = importedParts(store)
    await pickFile(wrapper, files, '帳簿.tien', tienBytes())
    failYearAndOfficeRollback(storage)

    await click(clickableByName(mainOf(wrapper), IMPORT_BUTTON))
    await settle(store)

    expect((await diskTexts(storage)).year).toBe(before.year)
    expect(importedParts(store)).toEqual(parts)
    expect(textOf(mainOf(wrapper))).not.toContain(IMPORTED)
    expect(textOf(mainOf(wrapper))).toContain(compact(ROLLBACK_FAILED_MESSAGE))
  })

  // 文のとおりに、年度の画面のバックアップで「勘定科目などの設定」を選ぶと、取り込む直前の office.json の行が「データの取り込みの直前」で見分けられる
  it('1つ目を戻せなかったときの文のとおりに、年度の画面で「勘定科目などの設定」を選ぶと、取り込む直前の内容のバックアップが「データの取り込みの直前」の行で出る', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()
    const before = await diskTexts(storage)
    await pickFile(wrapper, files, '帳簿.tien', tienBytes())
    const allowWrites = failYearAndOfficeRollback(storage)
    await click(clickableByName(mainOf(wrapper), IMPORT_BUTTON))
    await settle(store)
    expect(textOf(mainOf(wrapper))).toContain(compact(ROLLBACK_FAILED_MESSAGE))
    allowWrites()

    expect((await backupsWithReason(storage, 'office', 'import')).map((backup) => backup.original)).toEqual([JSON.parse(before.office)])
    await click(clickableByName(wrapper.get('nav'), '繰越・確定'))
    await settle(store)
    const select = mainOf(wrapper).get<HTMLSelectElement>('select[aria-label="バックアップを見る年"]')
    // 一覧は、初めはその年の帳簿のファイルのもの
    expect(select.element.value).toBe('year')
    const option = Array.from(select.element.options).find((item) => compact(item.textContent ?? '') === compact('勘定科目などの設定'))
    if (option === undefined) throw new Error('選択に「勘定科目などの設定」が無い')
    await select.setValue(option.value)
    await settle(store)

    const text = textOf(mainOf(wrapper))
    expect(text).toContain(compact('勘定科目などの設定を、保存した時点に戻せます。伝票は変わりません。'))
    expect(text).toContain(compact('データの取り込みの直前'))
  })

  it('1つ目を戻せなかったときの文のとおりに、帳簿を開き直し、年度の画面で「勘定科目などの設定」の「データの取り込みの直前」の行を戻すと、office.json は取り込む直前の内容に戻り、その年の帳簿のファイルは変わらない', async () => {
    const { wrapper, files, store, storage, session } = await mountImportPage()
    const before = await diskTexts(storage)
    const officeBefore = await diskOffice(storage)
    await pickFile(wrapper, files, '帳簿.tien', tienBytes())
    const allowWrites = failYearAndOfficeRollback(storage)
    await click(clickableByName(mainOf(wrapper), IMPORT_BUTTON))
    await settle(store)
    expect(textOf(mainOf(wrapper))).toContain(compact(ROLLBACK_FAILED_MESSAGE))
    allowWrites()
    // 戻す前は、office.json が取り込んだ内容のまま
    expect((await diskOffice(storage)).accounts).not.toEqual(officeBefore.accounts)

    await session.openBook(IMPORT_FOLDER)
    await settle(store)
    await click(clickableByName(wrapper.get('nav'), '繰越・確定'))
    await settle(store)
    const select = mainOf(wrapper).get<HTMLSelectElement>('select[aria-label="バックアップを見る年"]')
    const option = Array.from(select.element.options).find((item) => compact(item.textContent ?? '') === compact('勘定科目などの設定'))
    if (option === undefined) throw new Error('選択に「勘定科目などの設定」が無い')
    await select.setValue(option.value)
    await settle(store)
    // 一覧の行は欄が5つで、3つ目の欄がメモ
    const rows = mainOf(wrapper)
      .findAll('*')
      .filter((item) => item.element.children.length === 5 && compact(item.element.children[2].textContent ?? '') === compact('データの取り込みの直前'))
    if (rows.length !== 1) throw new Error(`「データの取り込みの直前」の行が${rows.length}個ある（1個のはず）`)
    // ボタンの名前には日時が入るので、見えている文字で探す
    const restoreButtons = rows[0].findAll('button').filter((button) => compact(button.text()) === compact('この時点に戻す'))
    if (restoreButtons.length !== 1) throw new Error(`行に「この時点に戻す」のボタンが${restoreButtons.length}個ある（1個のはず）`)
    await click(restoreButtons[0])
    const dialog = openNoticeDialog()
    if (dialog === null) throw new Error('確かめる窓が開いていない')
    await clickInDialog(dialog, 'この時点に戻す')
    await settle(store)

    const restored = await diskOffice(storage)
    expect(restored.accounts).toEqual(officeBefore.accounts)
    expect(restored.descriptions).toEqual(officeBefore.descriptions)
    expect((await diskTexts(storage)).year).toBe(before.year)
  })

  // 勘定科目「架空の電子マネー」がその年の帳簿のファイルだけにある帳簿にする（開くときに office.json へ足して合わせる。保存形式.md 4.2）。
  // 作り方は tests/app/ledger-reconcile.test.ts と同じ（変更を保存してから、office.json だけを変える前に戻す）
  async function addAccountOnlyToYear(storage: LedgerStorage): Promise<void> {
    const officeBefore = await storage.readText(IMPORT_FOLDER, OFFICE_PATH)
    const { store } = await setupStore({ storage })
    const opened = await store.openLedger(IMPORT_FOLDER)
    if (!opened.ok) throw new Error(`帳簿を開けなかった: ${'cancelled' in opened ? '取り消し' : opened.message}`)
    const added = store.changeAccounts({ type: 'addAccount', category: 'cash', name: '架空の電子マネー', kana: 'DENSHI', opening: 0, formLine: null })
    if (!added.ok) throw new Error('勘定科目を足せなかった')
    await store.flushSaves()
    await storage.saveText(IMPORT_FOLDER, OFFICE_PATH, officeBefore, 'd_aaaaaaaaaaaa')
  }

  function hasElectronicMoney(file: { accounts: readonly { name: string }[] }): boolean {
    return file.accounts.some((account) => account.name === '架空の電子マネー')
  }

  it('取り込み先の途中残高が上限を超えたら保存前に止め、支出を先にすると取り込める', async () => {
    const { store, storage } = await mountImportPage(async (storage) => {
      const { store } = await setupStore({ storage })
      expect((await store.openLedger(IMPORT_FOLDER)).ok).toBe(true)
      for (const name of ['現金', '元入金']) {
        expect(store.changeAccounts({ type: 'setOpening', id: accountIdOf(requireYear(store), name), opening: 4 }).ok).toBe(true)
      }
      await store.flushSaves()
      await addAccountOnlyToYear(storage)
    })
    const before = await diskTexts(storage)
    expect(hasElectronicMoney(await diskOffice(storage))).toBe(false)
    expect(hasElectronicMoney(requireOffice(store))).toBe(true)
    const saves = vi.spyOn(storage, 'saveText')
    const sales = vouchersTotaling(Number.MAX_SAFE_INTEGER - 2, [['現金', '売上高']])
    const expense = simpleVoucher(90_073, '2025-01-08', '消耗品費', '現金', 2)
    const source = { type: 'csv', format: 'yayoi', journal: importedJournal([...sales, expense]) } as const
    const preview = store.previewImport(source, new Map())
    expect(importCheckRows('yayoi', preview).find((row) => row.key === 'comparison')).toMatchObject({ status: 'check', texts: [expect.stringContaining('範囲')] })

    const stopped = await store.importBook(source, new Map())
    expect(stopped).toMatchObject({ ok: false, reason: 'stopped', report: { comparison: 'notCompared', stops: [{ kind: 'trialBalanceOutOfRange' }] } })
    expect(await backupsWithReason(storage, 'office', 'import')).toEqual([])
    expect(await backupsWithReason(storage, '2025', 'import')).toEqual([])
    expect(saves).not.toHaveBeenCalled()
    saves.mockRestore()
    expect(await diskTexts(storage)).toEqual(before)

    const safe = { ...source, journal: importedJournal([expense, ...sales]) }
    expect(store.previewImport(safe, new Map())).toMatchObject({ comparison: 'matched', stops: [] })
    expect(await store.importBook(safe, new Map())).toMatchObject({ ok: true })
    expect(await backupsWithReason(storage, 'office', 'import')).toHaveLength(1)
    expect(await backupsWithReason(storage, '2025', 'import')).toHaveLength(1)
    expect(hasElectronicMoney(await diskOffice(storage))).toBe(true)
    const year = await diskYear(storage)
    const cash = accountIdOf(year, '現金')
    const trial = buildTrialBalance(year, { period: { type: 'all' }, isInactiveHidden: false })
    expect(trial.balanceSheet.find((row) => row.type === 'account' && row.accountId === cash)).toMatchObject({ amounts: { ending: Number.MAX_SAFE_INTEGER } })
  })

  it('開くときに合わせた勘定科目が未保存の帳簿に、office.json を変えない取り込みをしても、office.json → その年の帳簿のファイルの順に、合わせた内容を2つとも書く', async () => {
    const { wrapper, files, store, storage } = await mountImportPage(addAccountOnlyToYear)
    expect(hasElectronicMoney(await diskOffice(storage))).toBe(false)
    expect(hasElectronicMoney(requireOffice(store))).toBe(true)
    const written: string[] = []
    const inner = storage.saveText.bind(storage)
    storage.saveText = async (folder, path, text, deviceId) => {
      await inner(folder, path, text, deviceId)
      if (folder === IMPORT_FOLDER && !path.startsWith('backups/')) written.push(path)
    }

    await pickFile(wrapper, files, '仕訳日記帳.txt', threeVoucherText())
    await pressImport(wrapper, store)

    expect(written).toEqual([OFFICE_PATH, YEAR_PATH])
    expect(hasElectronicMoney(await diskOffice(storage))).toBe(true)
    expect(hasElectronicMoney(await diskYear(storage))).toBe(true)
    expect((await diskYear(storage)).vouchers).toHaveLength(3)
    expect(textOf(mainOf(wrapper))).toContain(IMPORTED)
    // 保存待ちの印が残っていないので、その年の帳簿のファイルだけの変更では office.json を書かない
    const officeText = (await diskTexts(storage)).office
    const year = requireYear(store)
    expect(store.changeAccounts({ type: 'setOpening', id: accountIdOf(year, '架空の電子マネー'), opening: 700 }).ok).toBe(true)
    await settle(store)
    expect(written).toEqual([OFFICE_PATH, YEAR_PATH, YEAR_PATH])
    expect((await diskTexts(storage)).office).toBe(officeText)
  })

  it('開くときに合わせた勘定科目が未保存の帳簿で、その年の帳簿のファイルが書けないときは、2つのファイルと開いている帳簿は、取り込む前と同じ', async () => {
    const { wrapper, files, store, storage } = await mountImportPage(addAccountOnlyToYear)
    const before = await diskTexts(storage)
    const parts = importedParts(store)
    await pickFile(wrapper, files, '仕訳日記帳.txt', threeVoucherText())
    const inner = storage.saveText.bind(storage)
    storage.saveText = async (folder, path, text, deviceId) => {
      if (folder === IMPORT_FOLDER && path === YEAR_PATH) throw new Error('書き込めない: その年の帳簿のファイル')
      return inner(folder, path, text, deviceId)
    }

    await click(clickableByName(mainOf(wrapper), IMPORT_BUTTON))
    await settle(store)

    expect(await diskTexts(storage)).toEqual(before)
    expect(importedParts(store)).toEqual(parts)
    expect(textOf(mainOf(wrapper))).not.toContain(IMPORTED)
  })

  // 読み取りからは出ない値（整数でない行番号）を、取り込む所に渡す。書き出しは通るが、読み込みの検査は通らないその年の帳簿のファイルになる
  it('その年の帳簿のファイルが読み込みの検査を通らないときは、office.json も書く取り込みでも、2つのファイルのどちらも書かず、開いている帳簿は取り込む前と同じ', async () => {
    const { wrapper, files, store, storage } = await mountImportPage(addAccountOnlyToYear)
    const before = await diskTexts(storage)
    const parts = importedParts(store)
    await pickFile(wrapper, files, '仕訳日記帳.txt', threeVoucherText())
    const importBook = store.importBook
    store.importBook = (source, choices) => {
      if (source.type !== 'text') throw new Error('書き出しテキストのはず')
      return importBook({ ...source, journal: { ...source.journal, vouchers: source.journal.vouchers.map((voucher) => ({ ...voucher, sourceLine: voucher.sourceLine + 0.5 })) } }, choices)
    }
    const written: string[] = []
    const inner = storage.saveText.bind(storage)
    storage.saveText = async (folder, path, text, deviceId) => {
      if (folder === IMPORT_FOLDER && !path.startsWith('backups/')) written.push(path)
      return inner(folder, path, text, deviceId)
    }

    await pressImport(wrapper, store)

    expect(written).toEqual([])
    expect(await diskTexts(storage)).toEqual(before)
    expect(importedParts(store)).toEqual(parts)
    expect(store.canUndoImport.value).toBe(false)
    const text = textOf(mainOf(wrapper))
    expect(text).not.toContain(IMPORTED)
    expect(text).toContain(compact('取り込めませんでした。帳簿は、取り込む前のままです。'))
  })

  function addDescription(store: LedgerStore): void {
    store.applyChange('office', (file) => ({ ...file, descriptions: [...file.descriptions, { id: 't_aaaaaaaaaaa1', text: '架空の摘要', kana: 'KAKUUNOTEKIYOU' }] }))
  }

  function hasAddedDescription(office: { descriptions?: unknown }): boolean {
    return Array.isArray(office.descriptions) && office.descriptions.some((item: { text?: unknown }) => item.text === '架空の摘要')
  }

  it('バックアップを書いている間に帳簿が変わったときは、変わった内容でやり直し、その変更を含むバックアップを書いてから取り込む', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()
    await pickFile(wrapper, files, '帳簿.tien', tienBytes())
    const held = holdFirstWrite(storage, (path) => path.startsWith('backups/office/'))

    await click(clickableByName(mainOf(wrapper), IMPORT_BUTTON))
    expect(held.isReached).toBe(true)
    addDescription(store)
    held.release()
    await settle(store)

    expect((await backupsWithReason(storage, 'office', 'import')).some((backup) => hasAddedDescription(backup.original))).toBe(true)
    const savedOffice = await diskOffice(storage)
    expect(hasAddedDescription(savedOffice)).toBe(true)
    expect((await diskYear(storage)).vouchers.length).toBeGreaterThan(0)
    expect(textOf(mainOf(wrapper))).toContain(IMPORTED)
  })

  it('その年の帳簿のファイルを書いている間に帳簿が変わり、書けなかったときは、あとから入った変更を消さず（開いている帳簿を戻さず）、続く保存で2つのファイルに書く', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()
    await pickFile(wrapper, files, '帳簿.tien', tienBytes())
    const held = holdFirstWrite(
      storage,
      (path) => path === YEAR_PATH,
      async () => {
        throw new Error('書き込めない: その年の帳簿のファイル')
      },
    )

    await click(clickableByName(mainOf(wrapper), IMPORT_BUTTON))
    expect(held.isReached).toBe(true)
    addDescription(store)
    held.release()
    await settle(store)

    expect(hasAddedDescription(requireOffice(store))).toBe(true)
    expect(requireYear(store).vouchers.length).toBeGreaterThan(0)
    // 戻さなかった内容は、あとから足された変更の保存で、2つのファイルとも書かれる
    expect((await diskYear(storage)).vouchers).toEqual(requireYear(store).vouchers)
    expect(hasAddedDescription(await diskOffice(storage))).toBe(true)
  })
})

describe('閲覧のみで開いた帳簿', () => {
  it('取り込み元もファイルを選ぶボタンも出さず、ファイルを変えない', async () => {
    const { wrapper, store, session, storage } = await mountImportPage()
    // いったんはじめの画面に戻り（自分の印を消す）、ほかの端末の新しい印（画面の時計と同じ日時）を置いてから、閲覧のみで開き直す
    session.showStart()
    await settle(store)
    const now = formatDateTime(IMPORT_NOW())
    const otherLock = { deviceId: 'd_bbbbbbbbbbbb', deviceName: null, openedAt: now, heartbeatAt: now }
    await storage.saveText(IMPORT_FOLDER, 'locks/d_bbbbbbbbbbbb.json', `${JSON.stringify(otherLock)}\n`, 'd_bbbbbbbbbbbb')
    const before = await diskTexts(storage)
    const opening = session.openBook(IMPORT_FOLDER)
    await flushPromises()
    const lockDialog = openNoticeDialog()
    if (lockDialog === null) throw new Error('ほかのパソコンで開いているときの窓が出ていない')
    await clickInDialog(lockDialog, '閲覧のみで開く')
    await opening
    await flushPromises()
    expect(store.isReadOnly.value).toBe(true)

    await click(clickableByName(wrapper.get('nav'), PAGE_NAME))

    expect(textOf(mainOf(wrapper))).toContain(PAGE_NAME)
    expect(textOf(mainOf(wrapper))).not.toContain('取り込み元')
    expect(mainOf(wrapper).findAll('button')).toHaveLength(0)
    expect(await diskTexts(storage)).toEqual(before)
  })
})

describe('資産のある年度への取り込み', () => {
  // 伝票ができない取り込み（仕訳が無く、資産の償却費が0円）は、伝票の有無では2回目を止められない
  it('資産を取り込んだ帳簿を開き直して、同じファイルを選ぶと、「資産管理台帳」の行に「確認」の札が出て取り込めず、資産は増えない', async () => {
    const { wrapper, files, store, storage, session } = await mountImportPage()
    await pickFile(wrapper, files, '帳簿.tien', buildTienBytes(assetOnlyTienSpec()))
    await pressImport(wrapper, store)
    expect(requireYear(store).vouchers).toEqual([])
    expect(requireYear(store).assets.map((asset) => asset.name)).toEqual(['ノートパソコン'])

    await session.openBook(IMPORT_FOLDER)
    await settle(store)
    await click(clickableByName(wrapper.get('nav'), PAGE_NAME))
    await pickFile(wrapper, files, '帳簿.tien', buildTienBytes(assetOnlyTienSpec()))

    expect(checkRow(wrapper, '資産管理台帳').result.startsWith(CHECK_TAG)).toBe(true)
    expect(isImportDisabled(wrapper)).toBe(true)
    expect(requireYear(store).assets).toHaveLength(1)
    expect((await diskYear(storage)).assets).toHaveLength(1)
  })

  it('取り消したあとは、同じファイルをもう一度取り込めて、資産は1回分だけになる', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()
    await pickFile(wrapper, files, '帳簿.tien', buildTienBytes(assetOnlyTienSpec()))
    await pressImport(wrapper, store)
    await pressUndoKey()
    await settle(store)
    expect(requireYear(store).assets).toEqual([])

    await click(clickableByName(wrapper.get('nav'), '出納帳'))
    await click(clickableByName(wrapper.get('nav'), PAGE_NAME))
    await pickFile(wrapper, files, '帳簿.tien', buildTienBytes(assetOnlyTienSpec()))
    await pressImport(wrapper, store)

    expect((await diskYear(storage)).assets.map((asset) => asset.name)).toEqual(['ノートパソコン'])
    expect(textOf(mainOf(wrapper))).toContain(IMPORTED)
  })
})

describe('取り消し', () => {
  it('⌘Z を1回押すと、伝票・勘定科目・補助科目・摘要・資産・開始残高が、取り込む前に戻り、保存される', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()
    const parts = importedParts(store)
    await importTien(wrapper, files, store)
    expect(importedParts(store)).not.toEqual(parts)

    await pressUndoKey()
    await settle(store)

    expect(importedParts(store)).toEqual(parts)
    const savedYear = await diskYear(storage)
    expect(savedYear.vouchers).toEqual([])
    expect(savedYear.accounts).toEqual(parts.yearAccounts)
    expect((await diskOffice(storage)).descriptions).toEqual(parts.descriptions)
  })

  it('「取り込みを取り消す」を押すと、取り込む前に戻り、ボタンは押せなくなる', async () => {
    const { wrapper, files, store } = await mountImportPage()
    const parts = importedParts(store)
    await importTien(wrapper, files, store)

    await click(clickableByName(mainOf(wrapper), UNDO_IMPORT))
    await settle(store)

    expect(importedParts(store)).toEqual(parts)
    const main = mainOf(wrapper)
    expect(!hasClickable(main, UNDO_IMPORT) || isDisabled(clickableByName(main, UNDO_IMPORT))).toBe(true)
  })

  it('取り込んだあとに別の変更をすると、「取り込みを取り消す」は押せない', async () => {
    const { wrapper, files, store } = await mountImportPage()
    await importTien(wrapper, files, store)
    expect(isDisabled(clickableByName(mainOf(wrapper), UNDO_IMPORT))).toBe(false)

    store.applyChange('office', (file) => ({ ...file, descriptions: [...file.descriptions, { id: 't_aaaaaaaaaaa1', text: '架空の摘要', kana: 'KAKUUNOTEKIYOU' }] }))
    await settle(store)

    expect(isDisabled(clickableByName(mainOf(wrapper), UNDO_IMPORT))).toBe(true)
  })

  it('取り消したあとは、もう一度取り込める。伝票番号と伝票の ID は、1回目のものを使い回さない', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()
    await pickFile(wrapper, files, '仕訳日記帳.txt', threeVoucherText())
    await pressImport(wrapper, store)
    const firstIds = requireYear(store).vouchers.map((voucher) => voucher.id)
    expect(requireYear(store).vouchers.map((voucher) => voucher.no)).toEqual([1, 2, 3])
    await pressUndoKey()
    await settle(store)
    expect(requireYear(store).vouchers).toEqual([])

    await click(clickableByName(wrapper.get('nav'), '出納帳'))
    await click(clickableByName(wrapper.get('nav'), PAGE_NAME))
    await pickFile(wrapper, files, '仕訳日記帳.txt', threeVoucherText())
    await pressImport(wrapper, store)

    const saved = await diskYear(storage)
    expect(saved.vouchers.map((voucher) => voucher.no)).toEqual([4, 5, 6])
    expect(saved.vouchers.filter((voucher) => firstIds.includes(voucher.id))).toEqual([])
  })
})

// ほかの会計ソフトの仕訳の CSV（旧#60）。取り込み・保存・取り消し・二重の取り込みは、RingoKeiriTien と同じ仕組みを通る
describe('仕訳の CSV を取り込む', () => {
  async function importYayoi(wrapper: VueWrapper, files: { next: ImportFilePick | null }, store: LedgerStore): Promise<void> {
    await chooseCsvSource(wrapper)
    await pickFile(wrapper, files, '仕訳.csv', threeVoucherYayoiCsv())
    await pressImport(wrapper, store)
  }

  it('弥生会計の形の CSV を取り込むと、伝票番号は1から付き、kind は import、origin は yayoi とファイルの行番号になり、保存したファイルは読み込みの検査を通る', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()

    await importYayoi(wrapper, files, store)

    const saved = await diskYear(storage)
    expect(saved.vouchers.map((voucher) => [voucher.no, voucher.kind, voucher.origin, voucher.draft, voucher.enteredAt !== null])).toEqual(
      [1, 2, 3].map((line) => [line, 'import', { source: 'yayoi', line }, false, true]),
    )
    expect(saved.lastVoucherNo).toBe(3)
    expect(requireYear(store).vouchers).toEqual(saved.vouchers)
  })

  it('先頭と最後の0円の仕訳を2件と表示し、保存した伝票の行番号は元の先頭行になる', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()
    const zero = yayoiSingle('2025/01/08', '消耗品費', '現金', 0)
    const paid = yayoiSingle('2025/01/08', '消耗品費', '現金', 100)
    await chooseCsvSource(wrapper)
    await pickFile(wrapper, files, '仕訳.csv', utf8Bytes(yayoiCsv([{ ...zero, flag: '2110' }, { ...paid, flag: '2100' }, { ...zero, flag: '2101' }])))
    expect(checkRow(wrapper, '仕訳').result).toContain('金額が0円の行2件')
    await pressImport(wrapper, store)
    const saved = await diskYear(storage)
    expect(saved.vouchers.map((voucher) => voucher.origin)).toEqual([{ source: 'yayoi', line: 1 }])
    expect(saved.vouchers[0].lines).toHaveLength(1)
  })

  it('試算表の合計が範囲を超えるときは、直接取り込んでもバックアップと保存の前に止まる', async () => {
    const { store, storage } = await mountImportPage()
    const before = await diskTexts(storage)
    const journal = importedJournal(vouchersTotaling(Number.MAX_SAFE_INTEGER, [['消耗品費', '現金']], 1))
    const result = await store.importBook({ type: 'csv', format: 'yayoi', journal }, new Map())
    expect(result).toMatchObject({ ok: false, reason: 'stopped', report: { comparison: 'notCompared', stops: [{ kind: 'trialBalanceOutOfRange' }] } })
    expect(await backupsWithReason(storage, 'office', 'import')).toEqual([])
    expect(await backupsWithReason(storage, '2025', 'import')).toEqual([])
    expect(await diskTexts(storage)).toEqual(before)
  })

  it('列を選んで読んだ CSV の伝票は、origin が csv と、見出しを1とした行番号になる', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()
    await chooseCsvSource(wrapper)
    await pickFile(
      wrapper,
      files,
      '仕訳.csv',
      utf8Bytes(csvText([
        ['取引日', '借方勘定科目', '借方金額', '貸方勘定科目', '貸方金額', '摘要'],
        ['2025/01/08', '消耗品費', '1280', '現金', '1280', '文房具\nノート'],
        ['2025/02/10', '通信費', '8000', '現金', '8000', '電話'],
      ])),
    )
    await click(clickableByName(mainOf(wrapper), 'ある'))
    await click(clickableByName(mainOf(wrapper), TO_CHECK))
    await waitForText(wrapper, (text) => text.includes(compact(CHECK_COLUMNS.join(''))))

    await pressImport(wrapper, store)

    expect((await diskYear(storage)).vouchers.map((voucher) => voucher.origin)).toEqual([
      { source: 'csv', line: 2 },
      { source: 'csv', line: 4 },
    ])
  })

  it('取り込む前の2つのファイルを節目のバックアップに書いてから書く。その年の帳簿のファイルが書けないときは、2つのファイルと開いている帳簿は取り込む前と同じ', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()
    const before = await diskTexts(storage)
    const parts = importedParts(store)
    await chooseCsvSource(wrapper)
    await pickFile(wrapper, files, '仕訳.csv', threeVoucherYayoiCsv())
    const inner = storage.saveText.bind(storage)
    // 2つのファイルのどちらかを初めて書こうとした時点で、節目のバックアップにあったもの
    let backupsAtFirstWrite: { office: Record<string, unknown>[]; year: Record<string, unknown>[] } | null = null
    storage.saveText = async (folder, path, text, deviceId) => {
      if (folder === IMPORT_FOLDER && (path === OFFICE_PATH || path === YEAR_PATH) && backupsAtFirstWrite === null) {
        backupsAtFirstWrite = {
          office: (await backupsWithReason(storage, 'office', 'import')).map((backup) => backup.original),
          year: (await backupsWithReason(storage, '2025', 'import')).map((backup) => backup.original),
        }
      }
      if (folder === IMPORT_FOLDER && path === YEAR_PATH) throw new Error(`書き込めない: ${path}`)
      return inner(folder, path, text, deviceId)
    }

    await click(clickableByName(mainOf(wrapper), IMPORT_BUTTON))
    await settle(store)

    expect(backupsAtFirstWrite).toEqual({ office: [JSON.parse(before.office)], year: [JSON.parse(before.year)] })
    expect(await diskTexts(storage)).toEqual(before)
    expect(importedParts(store)).toEqual(parts)
    expect(textOf(mainOf(wrapper))).not.toContain(IMPORTED)
  })

  it('⌘Z を1回押すと、取り込む前に戻り、保存される', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()
    const parts = importedParts(store)
    await importYayoi(wrapper, files, store)
    expect(importedParts(store)).not.toEqual(parts)

    await pressUndoKey()
    await settle(store)

    expect(importedParts(store)).toEqual(parts)
    expect((await diskYear(storage)).vouchers).toEqual([])
  })

  it('取り込んだあとに同じ CSV を選ぶと、伝票のある年度として止まり、伝票は増えない', async () => {
    const { wrapper, files, store } = await mountImportPage()
    await importYayoi(wrapper, files, store)

    await click(clickableByName(wrapper.get('nav'), '出納帳'))
    await click(clickableByName(wrapper.get('nav'), PAGE_NAME))
    await chooseCsvSource(wrapper)
    await pickFile(wrapper, files, '仕訳.csv', threeVoucherYayoiCsv())

    expect(checkRow(wrapper, '仕訳').result.startsWith(CHECK_TAG)).toBe(true)
    expect(isImportDisabled(wrapper)).toBe(true)
    expect(requireYear(store).vouchers).toHaveLength(3)
  })
})
