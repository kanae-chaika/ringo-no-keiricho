// @vitest-environment happy-dom
// 「データの取り込み」の画面（Issue 旧#59 の Q1〜Q8、docs/design/Import.dc.html）。
// メニューから画面に入り、開く窓の代わりで選んだファイルを読み、「中身を確かめる」の表と、取り込めるかどうかを見る。
// 帳簿に入れたあとの中身・保存・取り消しは ledger-import.test.ts で見る。
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { csvText, mfCsv, mfSingle, utf8Bytes, yayoiCsv, yayoiSingle } from '../fixtures/journalCsv'
import { ringoTextBytes } from '../fixtures/ringoText'
import { buildTienBytes, createTienSpec } from '../fixtures/tienFile'
import type { TienSpec } from '../fixtures/tienFile'
import type { ImportBalanceDiff } from '@core/closing'
import { formatAmount } from '../../src/components/format'
import type { LedgerStore } from '../../src/stores/ledger'
import { click, clickableByName, compact, editYearFile, hasClickable, mountApp, storageWithLedgers, textOf } from './mountApp'
import { yearFolderOf } from './support'
import {
  BANK_SOURCE,
  CHECK_COLUMNS,
  COLUMN_COLUMNS,
  COLUMN_ITEMS,
  CSV_SOURCE,
  RINGO_SOURCE,
  TO_CHECK,
  chooseCsvSource,
  columnRow,
  stepLabels,
  threeVoucherYayoiCsv,
  CHECK_TAG,
  DIFF_COLUMNS,
  IMPORT_BUTTON,
  IMPORT_FOLDER,
  IMPORT_NOW,
  IMPORT_OFFICE,
  IMPORT_YEAR,
  IMPORTED,
  NAME_COLUMNS,
  PAGE_NAME,
  PICK_FILE,
  YEAR_PATH,
  SKIPPED_ASSET_COLUMNS,
  cellTexts,
  checkRow,
  checkRowNames,
  choiceOf,
  chooseOption,
  diskTexts,
  diskYear,
  hasHeader,
  holdFirstWrite,
  importableTienSpec,
  isDisabled,
  isImportDisabled,
  mainOf,
  mountImportPage,
  pickFile,
  pressImport,
  pressUndoKey,
  rowByFirstCell,
  rowText,
  rowsAfterHeader,
  selectedOptionText,
  settle,
  textVoucher,
  threeVoucherText,
  waitForText,
  withImportFile,
} from './importPage'
import type { ImportFilePick } from './importPage'

enableAutoUnmount(afterEach)
// 途中で失敗しても、時計を本物に戻す（「読み取っている間」のテストが、時計を止めるため）
afterEach(() => {
  vi.useRealTimers()
})

it('取り込み元を読めないとき、操作名とアクセス権の理由を出す', async () => {
  const storage = await storageWithLedgers([{ name: IMPORT_OFFICE, filing: 'blue', year: IMPORT_YEAR }])
  const pickImportFile = vi.fn().mockRejectedValue('ファイルを読めない（/架空/仕訳.csv）: Permission denied (os error 13)')
  const { wrapper, session } = await mountApp({ ...storage, pickImportFile }, IMPORT_NOW)
  await session.openBook(IMPORT_FOLDER)
  await flushPromises()
  await click(clickableByName(wrapper.get('nav'), PAGE_NAME))
  await chooseCsvSource(wrapper)

  await click(clickableByName(mainOf(wrapper), PICK_FILE))

  expect(pickImportFile).toHaveBeenCalledOnce()
  expect(textOf(mainOf(wrapper))).toContain(compact('ファイルを読めませんでした。ファイルを開く許可がありません。ファイルのアクセス権を確かめてください。'))
  expect(textOf(mainOf(wrapper))).not.toMatch(/Permissiondenied|oserror13/)
})

// 断るときの文（Q3）。.tien のときは、最後に書き出しテキストを使うよう案内する
const REJECTED = 'このファイルは取り込めません。'
const USE_TEXT = 'RingoKeiriTien の仕訳日記帳から書き出したテキストを使ってください。'

function tienBytes(change: (spec: TienSpec) => void = () => {}): Uint8Array {
  const spec = importableTienSpec()
  change(spec)
  return buildTienBytes(spec)
}

// 「確かめた結果」の欄が「確認」の札で始まる行の名前
function flaggedRows(wrapper: VueWrapper): string[] {
  return checkRowNames(wrapper).filter((name) => checkRow(wrapper, name).result.startsWith(CHECK_TAG))
}

describe('メニューから画面に入る', () => {
  it('メニューの「データの取り込み」を押すと、題名・説明文・「ファイルを選ぶ」が出て、「この画面はまだありません」は出ない', async () => {
    const { wrapper } = await mountImportPage()
    const main = mainOf(wrapper)

    expect(textOf(main.get('h1'))).toBe(PAGE_NAME)
    expect(textOf(main)).toContain(compact('RingoKeiriTien の帳簿ファイル（.tien）か、仕訳日記帳から書き出したテキストを選びます。'))
    expect(hasClickable(main, PICK_FILE)).toBe(true)
    expect(textOf(main)).not.toContain('この画面はまだありません')
  })

  it('段階は「ファイルを選ぶ」「中身を確かめる」「取り込む」の3つが、この順に出る', async () => {
    const { wrapper } = await mountImportPage()

    const steps = mainOf(wrapper)
      .findAll('li')
      .map((item) => textOf(item).replace(/^[✓\d]+/, ''))
      .filter((text) => ['ファイルを選ぶ', '中身を確かめる', '取り込む', '列を選ぶ'].includes(text))

    expect(steps).toEqual(['ファイルを選ぶ', '中身を確かめる', '取り込む'])
  })

  it('取り込み元は RingoKeiriTien が選ばれ、「ほかの会計ソフト（仕訳の CSV）」は押せ、「銀行・カードの明細（CSV）」は押せない見た目で残る', async () => {
    const { wrapper } = await mountImportPage()
    const main = mainOf(wrapper)

    expect(clickableByName(main, RINGO_SOURCE).attributes('aria-pressed')).toBe('true')
    expect(clickableByName(main, CSV_SOURCE).attributes('aria-pressed')).toBe('false')
    expect(isDisabled(clickableByName(main, CSV_SOURCE))).toBe(false)
    expect(isDisabled(clickableByName(main, BANK_SOURCE))).toBe(true)
  })

  it('開く窓で選ばなかったときは、最初の段階のままで、帳簿のファイルは変わらない', async () => {
    const { wrapper, storage, files, store } = await mountImportPage()
    const before = await diskTexts(storage)

    await click(clickableByName(mainOf(wrapper), PICK_FILE))
    await store.flushSaves()

    expect(files.picks).toBe(1)
    expect(hasClickable(mainOf(wrapper), PICK_FILE)).toBe(true)
    expect(hasHeader(wrapper, CHECK_COLUMNS)).toBe(false)
    expect(await diskTexts(storage)).toEqual(before)
  })
})

describe('中身を確かめる段階の「やめる」', () => {
  it('「やめる」を押すと最初の段階に戻り、帳簿のファイルは変わらない', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()
    const before = await diskTexts(storage)
    await pickFile(wrapper, files, '仕訳日記帳.txt', threeVoucherText())

    await click(clickableByName(mainOf(wrapper), 'やめる'))
    await store.flushSaves()

    expect(hasClickable(mainOf(wrapper), PICK_FILE)).toBe(true)
    expect(hasHeader(wrapper, CHECK_COLUMNS)).toBe(false)
    expect(await diskTexts(storage)).toEqual(before)
  })
})

describe('読み取っている間', () => {
  it('画面を移っても読み取りを続け、帳簿を開き直したら処理中の読み取りを捨てる', async () => {
    const { wrapper, files, session, store } = await mountImportPage()
    const nav = wrapper.get('nav')
    const startReading = async () => {
      files.next = { type: 'picked', name: '仕訳日記帳.txt', bytes: threeVoucherText() }
      await click(clickableByName(mainOf(wrapper), PICK_FILE))
      expect(textOf(mainOf(wrapper))).toContain('読み取っています')
    }
    vi.useFakeTimers({ toFake: ['setTimeout'] })

    await startReading()
    await click(clickableByName(nav, '出納帳'))
    await vi.runAllTimersAsync()
    await click(clickableByName(nav, PAGE_NAME))
    expect(checkRow(wrapper, '仕訳').count).toBe('3')

    await click(clickableByName(mainOf(wrapper), 'やめる'))
    await startReading()
    await session.openBook(IMPORT_FOLDER)
    await click(clickableByName(nav, PAGE_NAME))
    await vi.runAllTimersAsync()
    await flushPromises()

    expect(hasClickable(mainOf(wrapper), PICK_FILE)).toBe(true)
    expect(hasHeader(wrapper, CHECK_COLUMNS)).toBe(false)
    expect(store.year.value?.vouchers).toEqual([])
  })

  it('「読み取っています」と「やめる」が出て、「やめる」を押すと最初の段階に戻り、あとから読み取りの結果が出ない', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()
    const before = await diskTexts(storage)
    files.next = { type: 'picked', name: '帳簿.tien', bytes: tienBytes() }
    // 読み取りの続きが動く時を、テストから決める（時計に任せると、押した直後に読み取りが終わることがある）
    vi.useFakeTimers({ toFake: ['setTimeout'] })

    // 押した直後（読み取りを始める前の、画面に戻した所）
    await click(clickableByName(mainOf(wrapper), PICK_FILE))
    expect(textOf(mainOf(wrapper))).toContain('読み取っています')
    expect(hasClickable(mainOf(wrapper), PICK_FILE)).toBe(false)

    await click(clickableByName(mainOf(wrapper), 'やめる'))
    // やめたあとに、読み取りの続きを動かす
    await vi.runAllTimersAsync()
    vi.useRealTimers()
    await flushPromises()
    await store.flushSaves()

    expect(textOf(mainOf(wrapper))).not.toContain('読み取っています')
    expect(hasClickable(mainOf(wrapper), PICK_FILE)).toBe(true)
    expect(hasHeader(wrapper, CHECK_COLUMNS)).toBe(false)
    expect(await diskTexts(storage)).toEqual(before)
  })

  it('やめたあとに別のファイルを選ぶと、そのファイルの中身だけが出る', async () => {
    const { wrapper, files } = await mountImportPage()
    files.next = { type: 'picked', name: '帳簿.tien', bytes: tienBytes() }
    // 1つめの読み取りが終わる前にやめるよう、読み取りの続きが動く時を、テストから決める
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    await click(clickableByName(mainOf(wrapper), PICK_FILE))
    await click(clickableByName(mainOf(wrapper), 'やめる'))

    // 1つめの読み取りの続きが残っている間に、次のファイルを選ぶ
    files.next = { type: 'picked', name: '仕訳日記帳.txt', bytes: threeVoucherText() }
    await click(clickableByName(mainOf(wrapper), PICK_FILE))
    await vi.runAllTimersAsync()
    vi.useRealTimers()
    await flushPromises()

    expect(checkRow(wrapper, '仕訳').count).toBe('3')
    expect(checkRowNames(wrapper)).not.toContain('資産管理台帳')
  })
})

describe('ファイルの形を、拡張子でなく中身で見分ける', () => {
  it('名前が「帳簿.txt」でも、中身が帳簿ファイルなら .tien として読み、「開始残高」と「資産管理台帳」の行を出す', async () => {
    const { wrapper, files } = await mountImportPage()

    await pickFile(wrapper, files, '帳簿.txt', tienBytes())

    expect(checkRowNames(wrapper)).toEqual(expect.arrayContaining(['開始残高', '資産管理台帳']))
  })

  it('名前が「帳簿.tien」でも、中身が書き出しテキストなら .tien として読まず、「仕訳」の行を件数1で出す', async () => {
    const { wrapper, files } = await mountImportPage()

    await pickFile(wrapper, files, '帳簿.tien', ringoTextBytes([textVoucher('20250108', '消耗品費', '現金', 1280, '文房具')]))

    expect(textOf(mainOf(wrapper))).not.toContain('知らない形のファイルです')
    expect(checkRow(wrapper, '仕訳').count).toBe('1')
  })
})

describe('取り込めないファイルを断る', () => {
  function replaceAscii(bytes: Uint8Array, from: string, to: string): Uint8Array {
    const source = new TextEncoder().encode(from)
    const start = bytes.findIndex((_, index) => source.every((byte, offset) => bytes[index + offset] === byte))
    if (start < 0) throw new Error(`${from} が、バイト列に無い`)
    const replaced = Uint8Array.from(bytes)
    replaced.set(new TextEncoder().encode(to), start)
    return replaced
  }

  it.each<[string, () => Uint8Array]>([
    ['ファイルが壊れています', () => Uint8Array.from([...tienBytes(), 0x00])],
    ['ファイルが途中で切れています', () => tienBytes().subarray(0, tienBytes().length - 10)],
    ['知らない形のファイルです', () => replaceAscii(tienBytes(), 'TekiyouGroup', 'TekiyouGroux')],
    ['0.7.11より前の版で保存したファイルです', () => tienBytes((spec) => (spec.layout = 'legacy'))],
    ['金額に小数を使う帳簿です', () => tienBytes((spec) => (spec.office.decimalPrecision = 2))],
  ])('.tien: 「%s」の理由で断り、読めた所までを出さない', async (reason, bytes) => {
    const { wrapper, files, storage } = await mountImportPage()
    const before = await diskTexts(storage)

    await pickFile(wrapper, files, '帳簿.tien', bytes())

    expect(textOf(mainOf(wrapper))).toContain(compact(`${REJECTED}${reason}。${USE_TEXT}`))
    expect(hasHeader(wrapper, CHECK_COLUMNS)).toBe(false)
    expect(await diskTexts(storage)).toEqual(before)
  })

  it('書き出しテキスト: 行番号を出し、最後の文（書き出したテキストを使う案内）は付けない', async () => {
    const { wrapper, files } = await mountImportPage()

    await pickFile(wrapper, files, '仕訳日記帳.txt', ringoTextBytes([textVoucher('20250108', '消耗品費', '現金', 1280), textVoucher('20250132', '現金', '売上高', 100)]))

    const text = textOf(mainOf(wrapper))
    expect(text).toContain(REJECTED)
    expect(text).toContain('2行目')
    expect(text).not.toContain(compact(USE_TEXT))
    expect(hasHeader(wrapper, CHECK_COLUMNS)).toBe(false)
  })

  it('上限（64MiB）を超えるファイルは、読まずに断る', async () => {
    const { wrapper, files } = await mountImportPage()

    files.next = { type: 'tooLarge' }
    await click(clickableByName(mainOf(wrapper), PICK_FILE))
    await waitForText(wrapper, (text) => text.includes(REJECTED))

    expect(hasHeader(wrapper, CHECK_COLUMNS)).toBe(false)
  })
})

// 見本の .tien（使う人が足した勘定科目がある）。摘要の先頭の記号と前後の空白は、この表と関係が無いので、ふつうの摘要にする
function tienWithNewAccounts(): Uint8Array {
  const spec = createTienSpec()
  spec.entries[6] = { ...spec.entries[6], text: '外注' }
  spec.entries[8] = { ...spec.entries[8], text: '講習' }
  return buildTienBytes(spec)
}

describe('帳簿に無い勘定科目', () => {
  it('画面を移っても当て先を残し、今の勘定科目で確かめ直す。タブを閉じたら最初から始める', async () => {
    const { wrapper, files, store } = await mountImportPage()
    const nav = wrapper.get('nav')
    const addAccount = (name: string) => {
      expect(store.changeAccounts({ type: 'addAccount', category: 'sga', name, kana: '', opening: 0, formLine: 'blank' })).toEqual({ ok: true })
    }
    addAccount('撮影費')
    await chooseCsvSource(wrapper)
    await pickFile(wrapper, files, '仕訳.csv', utf8Bytes(yayoiCsv([yayoiSingle('2025/01/08', '研修費', '現金', 1280, '')])))
    await chooseOption(choiceOf(wrapper, '研修費'), '撮影費')

    await click(clickableByName(nav, '勘定科目・補助科目'))
    addAccount('資料費')
    await click(clickableByName(nav, PAGE_NAME))
    expect(textOf(mainOf(wrapper))).toContain('仕訳.csv')
    expect(selectedOptionText(choiceOf(wrapper, '研修費'))).toBe('撮影費')
    expect(Array.from(choiceOf(wrapper, '研修費').options, (option) => option.text)).toContain('資料費')
    expect(isImportDisabled(wrapper)).toBe(false)

    await click(clickableByName(nav, '勘定科目・補助科目'))
    const target = store.year.value?.accounts.find((account) => account.name === '撮影費')
    if (target === undefined) throw new Error('撮影費がありません')
    expect(store.changeAccounts({ type: 'delete', id: target.id })).toEqual({ ok: true })
    await click(clickableByName(nav, PAGE_NAME))
    expect(selectedOptionText(choiceOf(wrapper, '研修費'))).toBe('選んでください')
    expect(isImportDisabled(wrapper)).toBe(true)

    await click(clickableByName(wrapper, `${PAGE_NAME}を閉じる`))
    await click(clickableByName(nav, PAGE_NAME))
    expect(hasClickable(mainOf(wrapper), PICK_FILE)).toBe(true)
    expect(clickableByName(mainOf(wrapper), RINGO_SOURCE).attributes('aria-pressed')).toBe('true')
  })

  it('初めから選ばれた当て先も、ほかの画面で名前を変えても同じ勘定科目のまま', async () => {
    const { wrapper, files, store } = await mountImportPage()
    const nav = wrapper.get('nav')
    await pickFile(wrapper, files, '帳簿.tien', tienWithNewAccounts())
    expect(selectedOptionText(choiceOf(wrapper, '外注工賃'))).toBe('外注費')
    const target = store.year.value?.accounts.find((account) => account.name === '外注費')
    if (target === undefined) throw new Error('外注費がありません')

    await click(clickableByName(nav, '勘定科目・補助科目'))
    expect(store.changeAccounts({ type: 'rename', id: target.id, name: '業務委託費' })).toEqual({ ok: true })
    await click(clickableByName(nav, PAGE_NAME))
    expect(selectedOptionText(choiceOf(wrapper, '外注工賃'))).toBe('業務委託費')
  })

  it('表の上に説明文を出し、5つの列で出す。表の名前は当て先が、.tien で作れる勘定科目は「新しく作る」が、初めから選ばれる', async () => {
    const { wrapper, files } = await mountImportPage()

    await pickFile(wrapper, files, '帳簿.tien', tienWithNewAccounts())

    expect(textOf(mainOf(wrapper))).toContain(compact('帳簿に無い勘定科目を、すべて決めてください。'))
    expect(hasHeader(wrapper, NAME_COLUMNS)).toBe(true)
    expect(selectedOptionText(choiceOf(wrapper, '外注工賃'))).toBe('外注費')
    expect(selectedOptionText(choiceOf(wrapper, '研修費'))).toBe('新しく作る')
    expect(selectedOptionText(choiceOf(wrapper, 'ネット銀行'))).toBe('新しく作る')
  })

  it('決まっていない行（.tien と同じ区分に作れない勘定科目）に「確認」の札を出し、取り込むボタンを押せない', async () => {
    const { wrapper, files } = await mountImportPage()

    await pickFile(wrapper, files, '帳簿.tien', tienWithNewAccounts())

    expect(rowText(rowByFirstCell(wrapper, NAME_COLUMNS, '店主積立'))).toContain(CHECK_TAG)
    expect(rowText(rowByFirstCell(wrapper, NAME_COLUMNS, '調整勘定'))).toContain(CHECK_TAG)
    expect(rowText(rowByFirstCell(wrapper, NAME_COLUMNS, '研修費'))).not.toContain(CHECK_TAG)
    expect(isImportDisabled(wrapper)).toBe(true)
  })

  it('決まっていない行を、全部今ある勘定科目に決めると、札が消えて取り込むボタンを押せる', async () => {
    const { wrapper, files } = await mountImportPage()
    await pickFile(wrapper, files, '帳簿.tien', tienWithNewAccounts())

    await chooseOption(choiceOf(wrapper, '店主積立'), '元入金')
    expect(isImportDisabled(wrapper)).toBe(true)
    await chooseOption(choiceOf(wrapper, '調整勘定'), '雑費')

    expect(rowText(rowByFirstCell(wrapper, NAME_COLUMNS, '店主積立'))).not.toContain(CHECK_TAG)
    expect(rowText(rowByFirstCell(wrapper, NAME_COLUMNS, '調整勘定'))).not.toContain(CHECK_TAG)
    expect(isImportDisabled(wrapper)).toBe(false)
  })
})

describe('帳簿に無い勘定科目を、新しく作る', () => {
  it('書き出しテキストの帳簿に無い名前は、「新しく作る」と区分を選ぶと取り込めて、その区分に勘定科目ができる', async () => {
    const { wrapper, files, store } = await mountImportPage()
    await pickFile(wrapper, files, '仕訳日記帳.txt', ringoTextBytes([textVoucher('20250108', '架空研修費', '現金', 1280)]))
    expect(rowText(rowByFirstCell(wrapper, NAME_COLUMNS, '架空研修費'))).toContain(CHECK_TAG)
    expect(isImportDisabled(wrapper)).toBe(true)

    // 区分を選ぶまでは、決まっていない
    await chooseOption(choiceOf(wrapper, '架空研修費'), '新しく作る')
    expect(isImportDisabled(wrapper)).toBe(true)
    const category = rowByFirstCell(wrapper, NAME_COLUMNS, '架空研修費').querySelectorAll('select')[1]
    await chooseOption(category, '販売費及び一般管理費')
    expect(rowText(rowByFirstCell(wrapper, NAME_COLUMNS, '架空研修費'))).not.toContain(CHECK_TAG)
    expect(isImportDisabled(wrapper)).toBe(false)

    await pressImport(wrapper, store)

    const created = store.year.value?.accounts.find((account) => account.name === '架空研修費')
    expect([created?.category, created?.formLine]).toEqual(['sga', 'blank'])
    expect(store.office.value?.accounts.some((account) => account.id === created?.id)).toBe(true)
    expect(store.year.value?.vouchers.map((voucher) => voucher.lines[0].debit?.accountId)).toEqual([created?.id])
  })

  it('区分を「選んでください」に戻すと、決まっていない行に戻って取り込めず、確定申告の欄も出ない。もう一度選ぶと取り込める', async () => {
    const { wrapper, files } = await mountImportPage()
    await pickFile(wrapper, files, '仕訳日記帳.txt', ringoTextBytes([textVoucher('20250108', '架空研修費', '現金', 1280)]))
    const row = () => rowByFirstCell(wrapper, NAME_COLUMNS, '架空研修費')
    const categoryOf = () => row().querySelector<HTMLSelectElement>('select[aria-label="架空研修費の区分"]')
    const hasFormLineSelect = () => row().querySelector('select[aria-label="架空研修費の確定申告の欄"]') !== null
    const category = (): HTMLSelectElement => {
      const found = categoryOf()
      if (found === null) throw new Error('区分のプルダウンが無い')
      return found
    }
    await chooseOption(choiceOf(wrapper, '架空研修費'), '新しく作る')
    await chooseOption(category(), '販売費及び一般管理費')
    expect(hasFormLineSelect()).toBe(true)
    expect(isImportDisabled(wrapper)).toBe(false)

    await chooseOption(category(), '選んでください')

    expect(rowText(row())).toContain(CHECK_TAG)
    expect(isImportDisabled(wrapper)).toBe(true)
    expect(hasFormLineSelect()).toBe(false)

    await chooseOption(category(), '販売費及び一般管理費')

    expect(rowText(row())).not.toContain(CHECK_TAG)
    expect(isImportDisabled(wrapper)).toBe(false)
  })

  it('白色申告の年度では、確定申告の欄の候補を収支内訳書の名前で出し、選んだ欄で勘定科目ができる', async () => {
    const { wrapper, files, store } = await mountImportPage((storage) => editYearFile(storage, IMPORT_FOLDER, IMPORT_YEAR, (year) => ({ ...year, filing: 'white' })))
    await pickFile(wrapper, files, '仕訳日記帳.txt', ringoTextBytes([textVoucher('20250115', '現金', '架空受取金', 5000)]))
    const row = () => rowByFirstCell(wrapper, NAME_COLUMNS, '架空受取金')
    const selectByName = (name: string): HTMLSelectElement => {
      const found = row().querySelector<HTMLSelectElement>(`select[aria-label="${name}"]`)
      if (found === null) throw new Error(`「${name}」のプルダウンが無い`)
      return found
    }
    await chooseOption(choiceOf(wrapper, '架空受取金'), '新しく作る')
    await chooseOption(selectByName('架空受取金の区分'), '営業外損益／営業外収益')

    const formLine = () => selectByName('架空受取金の確定申告の欄')
    const choices = Array.from(formLine().options).map((option) => compact(option.textContent ?? ''))
    expect(selectedOptionText(formLine())).toBe(compact('③ その他の収入'))
    expect(choices).toContain(compact('① 売上（収入）金額'))
    expect(choices).toContain(compact('② 家事消費'))
    expect(choices).not.toContain(compact('① その他の収入'))

    await chooseOption(formLine(), '② 家事消費')
    await pressImport(wrapper, store)

    const created = store.year.value?.accounts.find((account) => account.name === '架空受取金')
    expect([created?.category, created?.formLine]).toEqual(['nonOpIncome', 'homeConsumption'])
  })
})

describe('KANA を打ちかけているときの取り消し・やり直し', () => {
  const ADDED_TEXT = '架空の摘要'

  // 取り消せる変更を1つ作る（摘要を1つ足す）
  async function addDescription(store: LedgerStore): Promise<void> {
    store.applyChange('office', (file) => ({ ...file, descriptions: [...file.descriptions, { id: 't_aaaaaaaaaaa1', text: ADDED_TEXT, kana: 'KAKUUNOTEKIYOU' }] }))
    await flushPromises()
    await store.flushSaves()
  }

  function hasAddedDescription(store: LedgerStore): boolean {
    return store.office.value?.descriptions.some((item) => item.text === ADDED_TEXT) ?? false
  }

  // 「新しく作る」の行（架空研修費）を出す
  async function showCreateRow(wrapper: VueWrapper, files: { next: ImportFilePick | null }): Promise<void> {
    await pickFile(wrapper, files, '仕訳日記帳.txt', ringoTextBytes([textVoucher('20250108', '架空研修費', '現金', 1280)]))
    await chooseOption(choiceOf(wrapper, '架空研修費'), '新しく作る')
  }

  function kanaInput(wrapper: VueWrapper): HTMLInputElement {
    const input = rowByFirstCell(wrapper, NAME_COLUMNS, '架空研修費').querySelector<HTMLInputElement>('input[aria-label="架空研修費の KANA"]')
    if (input === null) throw new Error('KANA の欄が無い')
    return input
  }

  // KANA の欄にフォーカスを置いて、文字を打つ（打ったあとも、フォーカスは欄にある）
  async function typeKana(wrapper: VueWrapper, text: string): Promise<void> {
    const input = kanaInput(wrapper)
    input.focus()
    input.value = text
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
  }

  it('KANA の欄で文字を打ったあと、その欄で ⌘Z を押すと、打った KANA を初めの値に戻すだけで、帳簿を変えない。もう一度押すと、帳簿の変更を取り消す', async () => {
    const { wrapper, files, store } = await mountImportPage()
    await addDescription(store)
    await showCreateRow(wrapper, files)
    const initial = kanaInput(wrapper).value
    await typeKana(wrapper, 'KENSYUU')
    expect(kanaInput(wrapper).value).toBe('KENSYUU')
    expect(document.activeElement).toBe(kanaInput(wrapper))

    await pressUndoKey(false, kanaInput(wrapper))

    expect(hasAddedDescription(store)).toBe(true)
    expect(kanaInput(wrapper).value).toBe(initial)

    await pressUndoKey(false, kanaInput(wrapper))

    expect(hasAddedDescription(store)).toBe(false)
  })

  it('KANA の欄で文字を打ったあと、その欄で ⇧⌘Z を押しても、帳簿を変えず、打った KANA もそのまま', async () => {
    const { wrapper, files, store } = await mountImportPage()
    await addDescription(store)
    store.undo()
    await flushPromises()
    expect(hasAddedDescription(store)).toBe(false)
    await showCreateRow(wrapper, files)
    await typeKana(wrapper, 'KENSYUU')
    expect(document.activeElement).toBe(kanaInput(wrapper))

    await pressUndoKey(true, kanaInput(wrapper))

    expect(hasAddedDescription(store)).toBe(false)
    expect(kanaInput(wrapper).value).toBe('KENSYUU')
  })
})

describe('別の帳簿に切り替えたとき', () => {
  const nextFolder = yearFolderOf(IMPORT_OFFICE, IMPORT_YEAR + 1)
  const COLUMNS_CSV = '日にち,借方,借方円,貸方,貸方円\r\n2025/01/08,消耗品費,1280,現金,1280\r\n'

  // 切り替える前に、画面を途中の状態にする。戻り値は、切り替えたあとに、途中だった処理の続きを動かす
  type Opened = { wrapper: VueWrapper; files: { next: ImportFilePick | null }; storage: ReturnType<typeof withImportFile>['storage'] }
  const nothingLeft = async (): Promise<void> => {}

  it.each<[string, (opened: Opened) => Promise<() => Promise<void>>]>([
    [
      '開く窓を出している間',
      async ({ wrapper, storage }) => {
        let choose = (_picked: ImportFilePick): void => {}
        storage.pickImportFile = () => new Promise((resolve) => (choose = resolve))
        await click(clickableByName(mainOf(wrapper), PICK_FILE))
        return async () => choose({ type: 'picked', name: '仕訳日記帳.txt', bytes: threeVoucherText() })
      },
    ],
    [
      '読み取っている間',
      async ({ wrapper, files }) => {
        vi.useFakeTimers({ toFake: ['setTimeout'] })
        files.next = { type: 'picked', name: '仕訳日記帳.txt', bytes: threeVoucherText() }
        await click(clickableByName(mainOf(wrapper), PICK_FILE))
        expect(textOf(mainOf(wrapper))).toContain('読み取っています')
        return async () => {
          await vi.runAllTimersAsync()
          vi.useRealTimers()
        }
      },
    ],
    [
      '列を選んでいるとき',
      async ({ wrapper, files }) => {
        await chooseCsvSource(wrapper)
        await pickFile(wrapper, files, '仕訳.csv', utf8Bytes(COLUMNS_CSV))
        await chooseOption(columnRow(wrapper, '日付').select, '日にち')
        return nothingLeft
      },
    ],
    [
      '当て先を決めたあと',
      async ({ wrapper, files }) => {
        await chooseCsvSource(wrapper)
        await pickFile(wrapper, files, '仕訳.csv', utf8Bytes(yayoiCsv([yayoiSingle('2025/01/08', '研修費', '現金', 1280)])))
        await chooseOption(choiceOf(wrapper, '研修費'), '雑費')
        expect(isImportDisabled(wrapper)).toBe(false)
        return nothingLeft
      },
    ],
  ])('%sに切り替えると、前の帳簿で選んだファイル・列・当て先を捨て、切り替えた先の帳簿に取り込めない', async (_label, prepare) => {
    const created = await storageWithLedgers([
      { name: IMPORT_OFFICE, filing: 'blue', year: IMPORT_YEAR },
      { name: IMPORT_OFFICE, filing: 'blue', year: IMPORT_YEAR + 1 },
    ])
    const { storage, state: files } = withImportFile(created)
    const { wrapper, store, session } = await mountApp(storage, IMPORT_NOW)
    await session.openBook(IMPORT_FOLDER)
    await click(clickableByName(wrapper.get('nav'), PAGE_NAME))
    const finish = await prepare({ wrapper, files, storage })

    await session.openBook(nextFolder)
    await finish()
    await flushPromises()
    await click(clickableByName(wrapper.get('nav'), PAGE_NAME))
    await flushPromises()

    expect(store.year.value?.year).toBe(IMPORT_YEAR + 1)
    const main = mainOf(wrapper)
    expect(hasClickable(main, PICK_FILE)).toBe(true)
    expect(clickableByName(main, RINGO_SOURCE).attributes('aria-pressed')).toBe('true')
    expect(hasHeader(wrapper, CHECK_COLUMNS)).toBe(false)
    expect(hasHeader(wrapper, COLUMN_COLUMNS)).toBe(false)
    expect(hasClickable(main, `${IMPORT_YEAR + 1}年として取り込む`)).toBe(false)
    expect(textOf(main)).not.toContain('仕訳日記帳.txt')
    expect(textOf(main)).not.toContain('仕訳.csv')
  })
})

describe('取り込んでいる間の表', () => {
  it('保存が終わるまで画面を移れず、別の年に切り替えても取り込んだ内容と結果は元の年度にだけ残る', async () => {
    const nextYear = IMPORT_YEAR + 1
    const nextFolder = yearFolderOf(IMPORT_OFFICE, nextYear)
    const created = await storageWithLedgers([
      { name: IMPORT_OFFICE, filing: 'blue', year: IMPORT_YEAR },
      { name: IMPORT_OFFICE, filing: 'blue', year: nextYear },
    ])
    const { storage, state: files } = withImportFile(created)
    const { wrapper, store, session } = await mountApp(storage, IMPORT_NOW)
    await session.openBook(IMPORT_FOLDER)
    const nav = wrapper.get('nav')
    await click(clickableByName(nav, PAGE_NAME))
    await pickFile(wrapper, files, '仕訳日記帳.txt', threeVoucherText())
    const held = holdFirstWrite(storage, (path) => path === YEAR_PATH)
    let switching: Promise<void> | undefined

    try {
      await click(clickableByName(mainOf(wrapper), IMPORT_BUTTON))
      expect(held.isReached).toBe(true)
      await click(clickableByName(nav, '出納帳'))
      expect(session.history.current.value).toBe('import')
      expect(textOf(mainOf(wrapper))).toContain('取り込んでいます')
      switching = session.openBook(nextFolder)
      await flushPromises()
      expect(store.year.value?.year).toBe(IMPORT_YEAR)
    } finally {
      held.release()
      await switching
      await settle(store)
    }

    await click(clickableByName(nav, PAGE_NAME))
    expect((await diskYear(storage)).vouchers).toHaveLength(3)
    expect(store.year.value?.year).toBe(nextYear)
    expect(store.year.value?.vouchers).toEqual([])
    expect(hasClickable(mainOf(wrapper), PICK_FILE)).toBe(true)
    expect(textOf(mainOf(wrapper))).not.toContain(IMPORTED)
  })

  // 「中身を確かめる」の表の全部の行と、「帳簿に無い勘定科目」の表の全部の行（取り込む名前と、「どうするか」で選ばれているもの）。
  // 「どうするか」の選択肢は、今の帳簿の勘定科目から作るので、比べない
  function tablesOf(wrapper: VueWrapper) {
    const names = rowsAfterHeader(wrapper, NAME_COLUMNS).map((row) => cellTexts(row)[0])
    return {
      check: checkRowNames(wrapper).map((name) => [name, checkRow(wrapper, name).count, checkRow(wrapper, name).result]),
      names: names.map((name) => [name, selectedOptionText(choiceOf(wrapper, name))]),
    }
  }

  // 「新しく作る」の行がある .tien を選び、決まっていない行を決めて、取り込める状態にする
  async function readyToImport(wrapper: VueWrapper, files: { next: ImportFilePick | null }): Promise<void> {
    await pickFile(wrapper, files, '帳簿.tien', tienWithNewAccounts())
    await chooseOption(choiceOf(wrapper, '店主積立'), '元入金')
    await chooseOption(choiceOf(wrapper, '調整勘定'), '雑費')
    expect(selectedOptionText(choiceOf(wrapper, '研修費'))).toBe('新しく作る')
    expect(isImportDisabled(wrapper)).toBe(false)
  }

  it('取り込んでいる間は、帳簿を置き換えたあとも、押した時点の「中身を確かめる」の表と「帳簿に無い勘定科目」の表を出す', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()
    await readyToImport(wrapper, files)
    const before = tablesOf(wrapper)
    const held = holdFirstWrite(storage, (path) => path === YEAR_PATH)

    await click(clickableByName(mainOf(wrapper), IMPORT_BUTTON))
    await flushPromises()

    expect(held.isReached).toBe(true)
    // 開いている帳簿は、もう取り込んだ内容になっている
    expect(store.year.value?.accounts.some((account) => account.name === '研修費')).toBe(true)
    expect(tablesOf(wrapper)).toEqual(before)

    held.release()
    await settle(store)

    expect(textOf(mainOf(wrapper))).toContain(IMPORTED)
  })

  it('その年の帳簿のファイルが書けなかったときは、中身を確かめる段階に戻り、今の帳簿での判定で、取り込むボタンをまた押せる', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()
    await readyToImport(wrapper, files)
    const before = tablesOf(wrapper)
    const inner = storage.saveText.bind(storage)
    storage.saveText = async (folder, path, text, deviceId) => {
      if (folder === IMPORT_FOLDER && path === YEAR_PATH) throw new Error('書き込めない: その年の帳簿のファイル')
      return inner(folder, path, text, deviceId)
    }

    await click(clickableByName(mainOf(wrapper), IMPORT_BUTTON))
    await settle(store)

    expect(textOf(mainOf(wrapper))).not.toContain(IMPORTED)
    expect(store.year.value?.accounts.some((account) => account.name === '研修費')).toBe(false)
    expect(tablesOf(wrapper)).toEqual(before)
    expect(isImportDisabled(wrapper)).toBe(false)

    // 戻ったあとの表は、押した時点の写しではなく、今の当て先での判定。区分を外すと、札が出て押せなくなる
    const row = () => rowByFirstCell(wrapper, NAME_COLUMNS, '研修費')
    const category = (): HTMLSelectElement => {
      const found = row().querySelector<HTMLSelectElement>('select[aria-label="研修費の区分"]')
      if (found === null) throw new Error('区分のプルダウンが無い')
      return found
    }
    const chosen = selectedOptionText(category())
    await chooseOption(category(), '選んでください')

    expect(rowText(row())).toContain(CHECK_TAG)
    expect(checkRow(wrapper, '勘定科目（使っているもの）').result.startsWith(CHECK_TAG)).toBe(true)
    expect(isImportDisabled(wrapper)).toBe(true)

    await chooseOption(category(), chosen)

    expect(rowText(row())).not.toContain(CHECK_TAG)
    expect(checkRow(wrapper, '勘定科目（使っているもの）').result.startsWith(CHECK_TAG)).toBe(false)
    expect(isImportDisabled(wrapper)).toBe(false)
  })
})

describe('取り込みを止める条件', () => {
  it('確定済みの年度では段階を出さず、決まった文だけを出す', async () => {
    const { wrapper } = await mountImportPage((storage) =>
      editYearFile(storage, IMPORT_FOLDER, IMPORT_YEAR, (year) => ({ ...year, status: 'closed', closedAt: '2026-03-01T10:00:00+09:00' })),
    )
    const main = mainOf(wrapper)

    expect(textOf(main)).toContain(compact('確定済みの帳簿には取り込めません。確定を解除してから取り込めます。'))
    expect(hasClickable(main, PICK_FILE)).toBe(false)
  })

  it('伝票が1件でもある年度では、「確認」の札を出して取り込めない', async () => {
    const { wrapper, files } = await mountImportPage((storage) =>
      editYearFile(storage, IMPORT_FOLDER, IMPORT_YEAR, (year) => ({
        ...year,
        lastVoucherNo: 1,
        vouchers: [
          {
            id: 'v_aaaaaaaaaaa1',
            no: 1,
            date: '2025-04-01',
            closing: false,
            kind: 'transfer',
            draft: false,
            origin: null,
            lines: [
              {
                debit: { accountId: 'k_001', accountName: '現金', subAccountId: null, subAccountName: null, amount: 5000 },
                credit: { accountId: 'k_062', accountName: '売上高', subAccountId: null, subAccountName: null, amount: 5000 },
                text: '架空の売上',
              },
            ],
            createdAt: '2025-04-01T10:00:00+09:00',
            enteredAt: '2025-04-01T10:00:00+09:00',
            businessPercent: null,
            updatedAt: '2025-04-01T10:00:00+09:00',
          },
        ],
      })),
    )

    await pickFile(wrapper, files, '仕訳日記帳.txt', threeVoucherText())

    expect(flaggedRows(wrapper).length).toBeGreaterThan(0)
    expect(isImportDisabled(wrapper)).toBe(true)
  })

  it('年度の外の日付の仕訳があると、その行番号を「確認」の札で出し、取り込めない', async () => {
    const { wrapper, files } = await mountImportPage()

    await pickFile(wrapper, files, '仕訳日記帳.txt', ringoTextBytes([textVoucher('20250108', '消耗品費', '現金', 1280), textVoucher('20240105', '現金', '売上高', 100)]))

    const flagged = flaggedRows(wrapper).map((name) => checkRow(wrapper, name).result)
    expect(flagged.some((result) => result.includes('2行目'))).toBe(true)
    expect(isImportDisabled(wrapper)).toBe(true)
  })

  it('.tien の会計期間が、年度の1月1日〜12月31日でないと、「確認」の札を出して取り込めない', async () => {
    const { wrapper, files } = await mountImportPage()

    await pickFile(wrapper, files, '帳簿.tien', tienBytes((spec) => (spec.office.months[11][2] = '2025-12-30')))

    expect(flaggedRows(wrapper).length).toBeGreaterThan(0)
    expect(isImportDisabled(wrapper)).toBe(true)
  })

  it('同じ .tien でも、会計期間が1月1日〜12月31日なら、取り込める（止める条件が1つも無い）', async () => {
    const { wrapper, files } = await mountImportPage()

    await pickFile(wrapper, files, '帳簿.tien', tienBytes())

    expect(flaggedRows(wrapper)).toEqual([])
    expect(isImportDisabled(wrapper)).toBe(false)
  })

  it('年度の開始残高が0円でなく、取り込む値と違うときは、「開始残高」の行に「確認」の札を出して取り込めない', async () => {
    const { wrapper, files } = await mountImportPage((storage) =>
      editYearFile(storage, IMPORT_FOLDER, IMPORT_YEAR, (year) => ({
        ...year,
        accounts: year.accounts.map((account) => (account.name === '現金' || account.name === '元入金' ? { ...account, opening: 10000 } : account)),
      })),
    )

    await pickFile(wrapper, files, '帳簿.tien', tienBytes())

    expect(checkRow(wrapper, '開始残高').result.startsWith(CHECK_TAG)).toBe(true)
    expect(isImportDisabled(wrapper)).toBe(true)
  })

  it('年度の開始残高が、取り込む値と全部同じときは、取り込める', async () => {
    const opening: Record<string, number> = { 現金: 50000, 普通預金: 400000, 工具器具備品: 180000, 元入金: 630000 }
    const { wrapper, files } = await mountImportPage((storage) =>
      editYearFile(storage, IMPORT_FOLDER, IMPORT_YEAR, (year) => ({
        ...year,
        accounts: year.accounts.map((account) => {
          const withOpening = { ...account, opening: opening[account.name] ?? 0 }
          if (account.name !== '普通預金') return withOpening
          return {
            ...withOpening,
            subAccounts: [
              { id: 's_banka0000001', name: 'A銀行', kana: 'AGINKOU', visible: true, opening: 300000 },
              { id: 's_bankb0000001', name: 'B銀行', kana: 'BGINKOU', visible: true, opening: 100000 },
            ],
          }
        }),
      })),
    )

    await pickFile(wrapper, files, '帳簿.tien', tienBytes())

    expect(checkRow(wrapper, '開始残高').result.startsWith(CHECK_TAG)).toBe(false)
    expect(isImportDisabled(wrapper)).toBe(false)
  })
})

describe('ファイルを選び直す', () => {
  it('「別のファイルにする」で開いた窓をキャンセルすると、選んだ列がそのまま残る', async () => {
    const { wrapper, files } = await mountImportPage()
    await chooseCsvSource(wrapper)
    await pickFile(wrapper, files, '仕訳.csv', utf8Bytes('日にち,借方,借方円,貸方,貸方円\r\n2025/01/08,消耗品費,1280,現金,1280\r\n'))
    await chooseOption(columnRow(wrapper, '日付').select, '日にち')
    const before = textOf(mainOf(wrapper))
    const picks = files.picks

    await click(clickableByName(mainOf(wrapper), '別のファイルにする'))
    await flushPromises()

    expect(files.picks).toBe(picks + 1)
    expect(textOf(mainOf(wrapper))).toBe(before)
    expect(columnRow(wrapper, '日付').select.value).not.toBe('')
  })
})

describe('試算表の合計を比べる', () => {
  it.each([
    ['帳簿.tien', () => tienBytes(), '✓元の帳簿と一致します'],
    // 書き出しテキストには開始残高が無いので、元の帳簿の試算表とは比べられない
    ['仕訳日記帳.txt', () => threeVoucherText(), '✓読み取った仕訳の合計と一致します'],
  ])('%s: 取り込む前に、「試算表の合計」の行に、比べた相手と一致したことを出す', async (name, bytesOf, text) => {
    const { wrapper, files } = await mountImportPage()

    await pickFile(wrapper, files, name, bytesOf())

    expect(checkRow(wrapper, '試算表の合計').result).toBe(compact(text))
    expect(hasHeader(wrapper, DIFF_COLUMNS)).toBe(false)
  })

  it('取り込んだあとは「取り込みました。」と比べた結果を出し、「合計残高試算表を見る」で合計残高試算表へ移る', async () => {
    const { wrapper, files, store } = await mountImportPage()
    await pickFile(wrapper, files, '仕訳日記帳.txt', threeVoucherText())

    await pressImport(wrapper, store)

    const text = textOf(mainOf(wrapper))
    expect(text).toContain(IMPORTED)
    expect(text).toContain(compact('読み取った仕訳の合計と一致します'))

    await click(clickableByName(mainOf(wrapper), '合計残高試算表を見る'))
    await flushPromises()

    expect(textOf(mainOf(wrapper).get('h1'))).toBe('合計残高試算表')
  })

  // 名前が全部決まった正しいファイルでは、試算表は違わない（違うときの判定は tests/closing-import-book.test.ts で見る）。
  // ここでは store の判定（previewImport）に、試算表が違うという止める理由を足し、画面がそれを並べることを見る
  it('試算表が違うときは、「試算表の合計」の行に「確認」の札と、差の表（勘定科目・読み取った仕訳・取り込んだあと・差額）を出し、取り込めない', async () => {
    const { wrapper, files, store } = await mountImportPage()
    const accounts = store.year.value?.accounts ?? []
    const idOf = (name: string): string => {
      const found = accounts.find((account) => account.name === name)
      if (found === undefined) throw new Error(`勘定科目「${name}」が無い`)
      return found.id
    }
    const diffs: ImportBalanceDiff[] = [
      { accountId: idOf('現金'), accountName: '現金', source: 210720, imported: 211720, difference: 1000 },
      { accountId: idOf('通信費'), accountName: '通信費', source: 9000, imported: 8000, difference: -1000 },
    ]
    const preview = store.previewImport
    store.previewImport = (source, choices) => {
      const report = preview(source, choices)
      return { ...report, comparison: 'mismatched', stops: [...report.stops, { kind: 'trialBalanceMismatch', diffs }] }
    }

    await pickFile(wrapper, files, '仕訳日記帳.txt', threeVoucherText())

    expect(checkRow(wrapper, '試算表の合計').result.startsWith(CHECK_TAG)).toBe(true)
    expect(rowsAfterHeader(wrapper, DIFF_COLUMNS).map(cellTexts)).toEqual(
      diffs.map((diff) => [diff.accountName, formatAmount(diff.source), formatAmount(diff.imported), formatAmount(diff.difference)]),
    )
    expect(isImportDisabled(wrapper)).toBe(true)
  })
})

describe('試算表の合計が、計算できる範囲を超えるファイル', () => {
  it('「試算表の合計」の行に「確認」の札を出し、差の表は出さず、取り込むボタンを押せない。帳簿のファイルは変わらない', { timeout: 30_000 }, async () => {
    const { wrapper, files, store, storage } = await mountImportPage()
    const before = await diskTexts(storage)
    // 上限の金額（99,999,999,999円）の行を、1件の伝票では Number.MAX_SAFE_INTEGER に収まり、2件の合計では超える数だけ並べる
    const single = yayoiSingle('2025/01/08', '消耗品費', '現金', 99_999_999_999)
    const middleCount = Math.ceil(Number.MAX_SAFE_INTEGER / 99_999_999_999 / 2)
    const voucher = yayoiCsv([{ ...single, flag: '2110' }]) + yayoiCsv([{ ...single, flag: '2100' }]).repeat(middleCount) + yayoiCsv([{ ...single, flag: '2101' }])
    const csv = voucher.repeat(2)
    await chooseCsvSource(wrapper)

    vi.useFakeTimers({ toFake: ['setTimeout'] })
    files.next = { type: 'picked', name: '仕訳.csv', bytes: utf8Bytes(csv) }
    await click(clickableByName(mainOf(wrapper), PICK_FILE))
    await vi.runAllTimersAsync()
    await flushPromises()

    expect(checkRow(wrapper, '仕訳').count).toBe('2')
    expect(checkRow(wrapper, '試算表の合計').result.startsWith(CHECK_TAG)).toBe(true)
    expect(hasHeader(wrapper, DIFF_COLUMNS)).toBe(false)
    expect(isImportDisabled(wrapper)).toBe(true)
    await store.flushSaves()
    expect(await diskTexts(storage)).toEqual(before)
  })
})

describe('資産', () => {
  it('全部の資産を登録できるときは、「資産管理台帳」の行に ✓「減価償却費が元の帳簿と一致します」を出す', async () => {
    const { wrapper, files } = await mountImportPage()

    await pickFile(wrapper, files, '帳簿.tien', tienBytes())

    expect(checkRow(wrapper, '資産管理台帳').result).toBe(compact('✓減価償却費が元の帳簿と一致します'))
    expect(hasHeader(wrapper, SKIPPED_ASSET_COLUMNS)).toBe(false)
  })

  it('登録しない資産があるときは、「確認」の札と、説明文・資産の名前と理由の一覧を出す。この札だけでは取り込みを止めない', async () => {
    const { wrapper, files } = await mountImportPage()

    await pickFile(wrapper, files, '帳簿.tien', tienBytes((spec) => (spec.assets[0].method = '定率法')))

    expect(checkRow(wrapper, '資産管理台帳').result.startsWith(CHECK_TAG)).toBe(true)
    expect(textOf(mainOf(wrapper))).toContain(compact('次の資産は、資産管理台帳に登録しません。減価償却の仕訳は、元の帳簿のまま取り込みます。'))
    const skipped = rowByFirstCell(wrapper, SKIPPED_ASSET_COLUMNS, 'ノートパソコン')
    expect(rowText(skipped).length).toBeGreaterThan(compact('ノートパソコン').length)
    expect(isImportDisabled(wrapper)).toBe(false)
  })
})

// ほかの会計ソフトの仕訳の CSV（旧#60、docs/design/Import.dc.html）。CSV のときだけ段階は「ファイルを選ぶ → 列を選ぶ → 中身を確かめる → 取り込む」。
// 弥生会計・マネーフォワードの形は「列を選ぶ」を通らずに「中身を確かめる」へ進む。形の分からない CSV は「列を選ぶ」へ進む。
// 中身を確かめる段階・取り込み・止める条件は、RingoKeiriTien と同じ仕組みを使う。CSV の中身は tests/io-journal-csv.test.ts で見る
const CSV_STEPS = ['ファイルを選ぶ', '列を選ぶ', '中身を確かめる', '取り込む']
const RINGO_STEPS = ['ファイルを選ぶ', '中身を確かめる', '取り込む']

// 見出しの行が無い、形の分からない CSV（1件目は 2025/01/08 消耗品費 1,280 / 現金 1,280 文房具）
function headerlessCsv(): Uint8Array {
  return utf8Bytes(csvText([
    ['2025/01/08', '消耗品費', '1280', '現金', '1280', '文房具'],
    ['2025/01/15', '現金', '220000', '売上高', '220000', '1月分'],
  ]))
}

// 見出しの行がある、形の分からない CSV（列の名前は、初めから選べる名前ではない）
function headerCsv(): Uint8Array {
  return utf8Bytes(csvText([
    ['日', '借', '借の額', '貸', '貸の額', '摘要'],
    ['2025/01/09', '通信費', '8000', '現金', '8000', '電話'],
  ]))
}

// 見出しの行が無く、1行目に日付の形の欄も金額の形の欄も無い CSV（1行目は読めない行。2行目は正しい）
function headerlessCsvWithShapelessFirstLine(): Uint8Array {
  return utf8Bytes(csvText([
    ['', '消耗品費', '-100', '現金', '-100', '文房具'],
    ['2025/01/09', '通信費', '8000', '現金', '8000', '電話'],
  ]))
}

// 「列を選ぶ」の段階の「見出しの行」で、押されているボタンの名前
function pressedHeaderChoice(wrapper: VueWrapper): string[] {
  return mainOf(wrapper)
    .findAll('[role="group"][aria-label="見出しの行"] button')
    .filter((button) => button.attributes('aria-pressed') === 'true')
    .map((button) => textOf(button))
}

// 1〜6列目を、日付・借方の勘定科目・借方の金額・貸方の勘定科目・貸方の金額・摘要に選ぶ
async function chooseSixColumns(wrapper: VueWrapper): Promise<void> {
  const chosen: [string, string][] = [
    ['日付', '1列目'],
    ['借方の勘定科目', '2列目'],
    ['借方の金額', '3列目'],
    ['貸方の勘定科目', '4列目'],
    ['貸方の金額', '5列目'],
    ['摘要', '6列目'],
  ]
  for (const [item, column] of chosen) await chooseOption(columnRow(wrapper, item).select, column)
}

function columnOptionNames(wrapper: VueWrapper): string[] {
  return Array.from(columnRow(wrapper, '日付').select.options).slice(1).map((option) => compact(option.textContent ?? ''))
}

// 見出しの行が無く、1行目が実際に無い日付とカンマ付きの金額の CSV（2行目は正しい）
function headerlessCsvWithBadFirstLine(): Uint8Array {
  return utf8Bytes(csvText([
    ['2025/02/30', '消耗品費', '1,280', '現金', '1,280', '文房具'],
    ['2025/01/15', '現金', '220000', '売上高', '220000', '1月分'],
  ]))
}

// 見本の列の名前を見出しに持つ、形の分からない CSV
function namedColumnsCsv(): Uint8Array {
  return utf8Bytes(csvText([
    ['伝票No.', '取引日', '借方勘定科目', '借方補助科目', '借方金額', '貸方勘定科目', '貸方補助科目', '貸方金額', '摘要', '決算整理仕訳'],
    ['1', '2025/01/08', '消耗品費', '', '1280', '現金', '', '1280', '文房具', ''],
  ]))
}

describe('取り込み元を選ぶ', () => {
  it('同じ画面で、取り込み元を CSV → RingoKeiriTien → CSV と変えると、段階の並びと押されている取り込み元が、その時の取り込み元に合う', async () => {
    const { wrapper } = await mountImportPage()
    expect(stepLabels(wrapper)).toEqual(RINGO_STEPS)

    await chooseCsvSource(wrapper)
    expect(stepLabels(wrapper)).toEqual(CSV_STEPS)
    expect(clickableByName(mainOf(wrapper), CSV_SOURCE).attributes('aria-pressed')).toBe('true')
    expect(clickableByName(mainOf(wrapper), RINGO_SOURCE).attributes('aria-pressed')).toBe('false')

    await click(clickableByName(mainOf(wrapper), RINGO_SOURCE))
    expect(stepLabels(wrapper)).toEqual(RINGO_STEPS)
    expect(clickableByName(mainOf(wrapper), RINGO_SOURCE).attributes('aria-pressed')).toBe('true')
    expect(textOf(mainOf(wrapper))).toContain(compact('RingoKeiriTien の帳簿ファイル（.tien）か、仕訳日記帳から書き出したテキストを選びます。'))

    await chooseCsvSource(wrapper)
    expect(stepLabels(wrapper)).toEqual(CSV_STEPS)
    expect(hasClickable(mainOf(wrapper), PICK_FILE)).toBe(true)
  })

  it('「列を選ぶ」の段階で取り込み元を RingoKeiriTien に変えると、最初の段階に戻り、列の表は消え、帳簿のファイルは変わらない', async () => {
    const { wrapper, files, storage } = await mountImportPage()
    const before = await diskTexts(storage)
    await chooseCsvSource(wrapper)
    await pickFile(wrapper, files, '仕訳.csv', headerlessCsv())
    expect(hasHeader(wrapper, COLUMN_COLUMNS)).toBe(true)

    await click(clickableByName(mainOf(wrapper), RINGO_SOURCE))

    expect(stepLabels(wrapper)).toEqual(RINGO_STEPS)
    expect(hasHeader(wrapper, COLUMN_COLUMNS)).toBe(false)
    expect(hasClickable(mainOf(wrapper), PICK_FILE)).toBe(true)
    expect(await diskTexts(storage)).toEqual(before)
  })
})

describe('弥生会計・マネーフォワードの形の CSV', () => {
  it('弥生会計の形は「列を選ぶ」を通らずに「中身を確かめる」の表を出し、仕訳の件数を出す', async () => {
    const { wrapper, files } = await mountImportPage()
    await chooseCsvSource(wrapper)

    await pickFile(wrapper, files, '仕訳.csv', threeVoucherYayoiCsv())

    expect(hasHeader(wrapper, COLUMN_COLUMNS)).toBe(false)
    expect(hasHeader(wrapper, CHECK_COLUMNS)).toBe(true)
    expect(checkRow(wrapper, '仕訳').count).toBe('3')
    expect(isImportDisabled(wrapper)).toBe(false)
  })

  it('マネーフォワードの形も「列を選ぶ」を通らずに「中身を確かめる」の表を出す', async () => {
    const { wrapper, files } = await mountImportPage()
    await chooseCsvSource(wrapper)

    await pickFile(wrapper, files, '仕訳帳.csv', utf8Bytes(mfCsv([mfSingle('1', '2025/01/08', '消耗品費', '現金', 1280), mfSingle('2', '2025/02/10', '通信費', '現金', 8000)])))

    expect(hasHeader(wrapper, COLUMN_COLUMNS)).toBe(false)
    expect(checkRow(wrapper, '仕訳').count).toBe('2')
  })

  it('CSV の「中身を確かめる」の表には、開始残高・資産管理台帳・摘要の行を出さず、「元の帳簿と一致します」とも出さない', async () => {
    const { wrapper, files } = await mountImportPage()
    await chooseCsvSource(wrapper)

    await pickFile(wrapper, files, '仕訳.csv', threeVoucherYayoiCsv())

    expect(checkRowNames(wrapper)).not.toEqual(expect.arrayContaining(['開始残高']))
    expect(checkRowNames(wrapper)).not.toEqual(expect.arrayContaining(['資産管理台帳']))
    expect(checkRowNames(wrapper)).not.toEqual(expect.arrayContaining(['摘要']))
    for (const name of checkRowNames(wrapper)) expect(checkRow(wrapper, name).result).not.toContain('元の帳簿')
  })

  it('帳簿に無い勘定科目は、RingoKeiriTien と同じ「帳簿に無い勘定科目」の表に出て、決めるまで取り込めない', async () => {
    const { wrapper, files } = await mountImportPage()
    await chooseCsvSource(wrapper)

    await pickFile(wrapper, files, '仕訳.csv', utf8Bytes(yayoiCsv([yayoiSingle('2025/01/08', '架空研修費', '現金', 5000)])))

    expect(hasHeader(wrapper, NAME_COLUMNS)).toBe(true)
    expect(rowText(rowByFirstCell(wrapper, NAME_COLUMNS, '架空研修費'))).toContain(CHECK_TAG)
    expect(isImportDisabled(wrapper)).toBe(true)

    await chooseOption(choiceOf(wrapper, '架空研修費'), '雑費')

    expect(isImportDisabled(wrapper)).toBe(false)
  })

  it('年度の外の日付の伝票があると、「仕訳」の行に「確認」の札とファイルの行番号を出し、取り込めない', async () => {
    const { wrapper, files } = await mountImportPage()
    await chooseCsvSource(wrapper)

    await pickFile(wrapper, files, '仕訳.csv', utf8Bytes(yayoiCsv([yayoiSingle('2025/01/08', '消耗品費', '現金', 1280), yayoiSingle('2024/12/31', '消耗品費', '現金', 100)])))

    expect(checkRow(wrapper, '仕訳').result.startsWith(CHECK_TAG)).toBe(true)
    expect(checkRow(wrapper, '仕訳').result).toContain('2行目')
    expect(isImportDisabled(wrapper)).toBe(true)
  })

  it('読めない CSV は、行番号を出して断り、.tien の案内の文は付けず、読めた所までを出さない', async () => {
    const { wrapper, files, storage } = await mountImportPage()
    const before = await diskTexts(storage)
    await chooseCsvSource(wrapper)

    await pickFile(wrapper, files, '仕訳.csv', utf8Bytes(yayoiCsv([yayoiSingle('2025/01/08', '消耗品費', '現金', 1280), { ...yayoiSingle('2025/01/09', '消耗品費', '現金', 100), flag: '2001' }])))

    const text = textOf(mainOf(wrapper))
    expect(text).toContain(REJECTED)
    expect(text).toContain('2行目')
    expect(text).not.toContain(compact(USE_TEXT))
    expect(hasHeader(wrapper, CHECK_COLUMNS)).toBe(false)
    expect(await diskTexts(storage)).toEqual(before)
  })
})

describe('列を選ぶ', () => {
  it('形の分からない CSV は「列を選ぶ」の表を出し、帳簿の項目の10行を、見本の順に並べる', async () => {
    const { wrapper, files } = await mountImportPage()
    await chooseCsvSource(wrapper)

    await pickFile(wrapper, files, '仕訳.csv', namedColumnsCsv())

    expect(hasHeader(wrapper, CHECK_COLUMNS)).toBe(false)
    expect(rowsAfterHeader(wrapper, COLUMN_COLUMNS).map((row) => cellTexts(row)[0])).toEqual([...COLUMN_ITEMS])
  })

  it('列の名前から分かる項目は初めから選び、「1件目の値」に CSV の1件目の値を、値が空なら「—」を出す', async () => {
    const { wrapper, files } = await mountImportPage()
    await chooseCsvSource(wrapper)

    await pickFile(wrapper, files, '仕訳.csv', namedColumnsCsv())

    expect(selectedOptionText(columnRow(wrapper, '日付').select)).toBe('取引日')
    expect(selectedOptionText(columnRow(wrapper, '借方の勘定科目').select)).toBe('借方勘定科目')
    expect(columnRow(wrapper, '日付').value).toBe('2025/01/08')
    expect(columnRow(wrapper, '借方の勘定科目').value).toBe('消耗品費')
    expect(columnRow(wrapper, '借方の補助科目').value).toBe('—')
  })

  it('見出しの行の無い CSV は「1列目」「2列目」…から選び、日付・勘定科目・金額の列が決まるまで先へ進めない。決めると「中身を確かめる」の表を出す', async () => {
    const { wrapper, files } = await mountImportPage()
    await chooseCsvSource(wrapper)
    await pickFile(wrapper, files, '仕訳.csv', headerlessCsv())
    expect(Array.from(columnRow(wrapper, '日付').select.options).map((option) => compact(option.textContent ?? ''))).toEqual(expect.arrayContaining(['1列目', '2列目', '6列目']))
    expect(isDisabled(clickableByName(mainOf(wrapper), TO_CHECK))).toBe(true)

    const chosen: [string, string][] = [
      ['日付', '1列目'],
      ['借方の勘定科目', '2列目'],
      ['借方の金額', '3列目'],
      ['貸方の勘定科目', '4列目'],
    ]
    for (const [item, column] of chosen) await chooseOption(columnRow(wrapper, item).select, column)
    // 貸方の金額がまだ決まっていない
    expect(isDisabled(clickableByName(mainOf(wrapper), TO_CHECK))).toBe(true)
    await chooseOption(columnRow(wrapper, '貸方の金額').select, '5列目')
    await chooseOption(columnRow(wrapper, '摘要').select, '6列目')
    expect(isDisabled(clickableByName(mainOf(wrapper), TO_CHECK))).toBe(false)

    await click(clickableByName(mainOf(wrapper), TO_CHECK))
    await waitForText(wrapper, (text) => text.includes(compact(CHECK_COLUMNS.join(''))))

    expect(hasHeader(wrapper, COLUMN_COLUMNS)).toBe(false)
    expect(checkRow(wrapper, '仕訳').count).toBe('2')
  })

  it('「列を選ぶ」の段階の「やめる」で最初の段階に戻り、帳簿のファイルは変わらない', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()
    const before = await diskTexts(storage)
    await chooseCsvSource(wrapper)
    await pickFile(wrapper, files, '仕訳.csv', headerlessCsv())

    await click(clickableByName(mainOf(wrapper), 'やめる'))
    await store.flushSaves()

    expect(hasHeader(wrapper, COLUMN_COLUMNS)).toBe(false)
    expect(hasClickable(mainOf(wrapper), PICK_FILE)).toBe(true)
    expect(stepLabels(wrapper)).toEqual(CSV_STEPS)
    expect(await diskTexts(storage)).toEqual(before)
  })

  it('選んだ列で読めない行があれば、行番号を出して断り、帳簿のファイルは変わらない', async () => {
    const { wrapper, files, storage } = await mountImportPage()
    const before = await diskTexts(storage)
    await chooseCsvSource(wrapper)
    await pickFile(wrapper, files, '仕訳.csv', namedColumnsCsv())

    // 摘要の列を金額として選ぶ（「文房具」は金額として読めない）
    await chooseOption(columnRow(wrapper, '借方の金額').select, '摘要')
    await click(clickableByName(mainOf(wrapper), 'ある'))
    await click(clickableByName(mainOf(wrapper), TO_CHECK))
    await waitForText(wrapper, (text) => text.includes(REJECTED))

    expect(textOf(mainOf(wrapper))).toContain('2行目')
    expect(hasHeader(wrapper, CHECK_COLUMNS)).toBe(false)
    expect(await diskTexts(storage)).toEqual(before)
  })

  it('見出しの行の無い CSV の1行目が読めないときは、1行目を外して残りを読まずに、1行目の行番号を出して断り、帳簿のファイルは変わらない', async () => {
    const { wrapper, files, storage } = await mountImportPage()
    const before = await diskTexts(storage)
    await chooseCsvSource(wrapper)
    await pickFile(wrapper, files, '仕訳.csv', headerlessCsvWithBadFirstLine())
    expect(pressedHeaderChoice(wrapper)).toEqual(['ない'])
    await chooseSixColumns(wrapper)

    await click(clickableByName(mainOf(wrapper), TO_CHECK))
    await waitForText(wrapper, (text) => text.includes(REJECTED))

    expect(textOf(mainOf(wrapper))).toContain('1行目')
    expect(hasHeader(wrapper, COLUMN_COLUMNS)).toBe(true)
    expect(hasHeader(wrapper, CHECK_COLUMNS)).toBe(false)
    expect(await diskTexts(storage)).toEqual(before)
  })
})

describe('見出しの行があるかを選ぶ', () => {
  it('見出しの行がある CSV は、初めはどちらも押されていず、列の名前は見出しの名前、1件目の値は2行目の値。「ある」を押すと、選んだ列が残ったまま先へ進める', async () => {
    const { wrapper, files } = await mountImportPage()
    await chooseCsvSource(wrapper)
    await pickFile(wrapper, files, '仕訳.csv', headerCsv())
    expect(pressedHeaderChoice(wrapper)).toEqual([])
    expect(columnOptionNames(wrapper)).toEqual(['日', '借', '借の額', '貸', '貸の額', '摘要'])
    expect(selectedOptionText(columnRow(wrapper, '摘要').select)).toBe('摘要')
    expect(columnRow(wrapper, '摘要').value).toBe('電話')
    const chosen: [string, string][] = [
      ['日付', '日'],
      ['借方の勘定科目', '借'],
      ['借方の金額', '借の額'],
      ['貸方の勘定科目', '貸'],
      ['貸方の金額', '貸の額'],
    ]
    for (const [item, column] of chosen) await chooseOption(columnRow(wrapper, item).select, column)
    expect(isDisabled(clickableByName(mainOf(wrapper), TO_CHECK))).toBe(true)

    await click(clickableByName(mainOf(wrapper), 'ある'))

    expect(pressedHeaderChoice(wrapper)).toEqual(['ある'])
    expect(selectedOptionText(columnRow(wrapper, '日付').select)).toBe('日')
    expect(isDisabled(clickableByName(mainOf(wrapper), TO_CHECK))).toBe(false)
    await click(clickableByName(mainOf(wrapper), TO_CHECK))
    await waitForText(wrapper, (text) => text.includes(compact(CHECK_COLUMNS.join(''))))
    expect(checkRow(wrapper, '仕訳').count).toBe('1')
  })

  it('形の合わない1行目の CSV は、「見出しの行」を押さないと、列を選んでも、2行目だけで先へ進めない', async () => {
    const { wrapper, files } = await mountImportPage()
    await chooseCsvSource(wrapper)
    await pickFile(wrapper, files, '仕訳.csv', headerlessCsvWithShapelessFirstLine())
    // 列の名前は1行目の値になり、同じ名前（-100）が2つあるので、列の位置で選ぶ（プルダウンの1つ目は「選んでください」）
    const chosen: [string, number][] = [
      ['日付', 1],
      ['借方の勘定科目', 2],
      ['借方の金額', 3],
      ['貸方の勘定科目', 4],
      ['貸方の金額', 5],
    ]
    for (const [item, position] of chosen) {
      const { select } = columnRow(wrapper, item)
      select.selectedIndex = position
      select.dispatchEvent(new Event('change', { bubbles: true }))
      await flushPromises()
    }
    expect(selectedOptionText(columnRow(wrapper, '貸方の金額').select)).toBe('-100')

    expect(pressedHeaderChoice(wrapper)).toEqual([])
    expect(isDisabled(clickableByName(mainOf(wrapper), TO_CHECK))).toBe(true)
    await click(clickableByName(mainOf(wrapper), TO_CHECK))
    await flushPromises()
    expect(hasHeader(wrapper, COLUMN_COLUMNS)).toBe(true)
    expect(hasHeader(wrapper, CHECK_COLUMNS)).toBe(false)
  })

  it('形の合わない1行目は、「ない」を選んで読むと、2行目だけを読まずに、1行目の行番号を出して断り、帳簿のファイルは変わらない', async () => {
    const { wrapper, files, storage } = await mountImportPage()
    const before = await diskTexts(storage)
    await chooseCsvSource(wrapper)
    await pickFile(wrapper, files, '仕訳.csv', headerlessCsvWithShapelessFirstLine())

    await click(clickableByName(mainOf(wrapper), 'ない'))
    expect(pressedHeaderChoice(wrapper)).toEqual(['ない'])
    await chooseSixColumns(wrapper)
    await click(clickableByName(mainOf(wrapper), TO_CHECK))
    await waitForText(wrapper, (text) => text.includes(REJECTED))

    expect(textOf(mainOf(wrapper))).toContain('1行目')
    expect(hasHeader(wrapper, COLUMN_COLUMNS)).toBe(true)
    expect(hasHeader(wrapper, CHECK_COLUMNS)).toBe(false)
    expect(await diskTexts(storage)).toEqual(before)
  })

  it('「ない」を選ぶと列の名前は「1列目」…になり、「ある」へ戻すと、見出しの名前と、初めの列の選択に戻る', async () => {
    const { wrapper, files } = await mountImportPage()
    await chooseCsvSource(wrapper)
    await pickFile(wrapper, files, '仕訳.csv', headerCsv())

    await click(clickableByName(mainOf(wrapper), 'ない'))
    expect(columnOptionNames(wrapper)).toEqual(['1列目', '2列目', '3列目', '4列目', '5列目', '6列目'])
    expect(selectedOptionText(columnRow(wrapper, '摘要').select)).toBe('使わない')
    await chooseOption(columnRow(wrapper, '日付').select, '1列目')

    await click(clickableByName(mainOf(wrapper), 'ある'))

    expect(pressedHeaderChoice(wrapper)).toEqual(['ある'])
    expect(columnOptionNames(wrapper)).toEqual(['日', '借', '借の額', '貸', '貸の額', '摘要'])
    expect(selectedOptionText(columnRow(wrapper, '日付').select)).toBe('選んでください')
    expect(selectedOptionText(columnRow(wrapper, '摘要').select)).toBe('摘要')
  })
})

describe('取り込みの決まりの説明', () => {
  const OPENING_BALANCE_RULE = '開始残高は CSV に入っていません。いちばん古い年は勘定科目の画面で入れ、次の年からは前の年の繰越で入ります。'

  it('取り込み元が CSV のときは、開始残高の入れ方を、年度で分けて知らせる。RingoKeiriTien のときは出さない', async () => {
    const { wrapper } = await mountImportPage()
    expect(textOf(mainOf(wrapper))).not.toContain(compact(OPENING_BALANCE_RULE))

    await chooseCsvSource(wrapper)

    expect(textOf(mainOf(wrapper))).toContain(compact(OPENING_BALANCE_RULE))
  })
})

describe('CSV を取り込んだあと', () => {
  it('「取り込みました。」を出し、「元の帳簿と一致します」とは出さない', async () => {
    const { wrapper, files, store } = await mountImportPage()
    await chooseCsvSource(wrapper)
    await pickFile(wrapper, files, '仕訳.csv', threeVoucherYayoiCsv())

    await pressImport(wrapper, store)

    const text = textOf(mainOf(wrapper))
    expect(text).toContain(IMPORTED)
    expect(text).not.toContain('元の帳簿と一致')
  })
})

// 取り込んだあとの画面で取り込み元を押したときの動き（仮の決め方。旧#60 の報告の「決まっていない動き」）
describe('取り込んだあとに取り込み元を押す', () => {
  it('CSV を取り込んだあとに画面へ入り直すと、取り込み元は CSV が選ばれ、段階は4つとも済みで出る', async () => {
    const { wrapper, files, store } = await mountImportPage()
    await chooseCsvSource(wrapper)
    await pickFile(wrapper, files, '仕訳.csv', threeVoucherYayoiCsv())
    await pressImport(wrapper, store)

    await click(clickableByName(wrapper.get('nav'), '出納帳'))
    await click(clickableByName(wrapper.get('nav'), PAGE_NAME))

    expect(textOf(mainOf(wrapper))).toContain(IMPORTED)
    expect(clickableByName(mainOf(wrapper), CSV_SOURCE).attributes('aria-pressed')).toBe('true')
    expect(stepLabels(wrapper)).toEqual(CSV_STEPS)
    expect(textOf(mainOf(wrapper))).not.toContain('元の帳簿と一致')
  })

  it('CSV の取り込みを取り消し、取り込み元を RingoKeiriTien に変えてからやり直すと、完了の表示・段階・押されている取り込み元が、どれも CSV になる', async () => {
    const { wrapper, files, store } = await mountImportPage()
    await chooseCsvSource(wrapper)
    await pickFile(wrapper, files, '仕訳.csv', threeVoucherYayoiCsv())
    await pressImport(wrapper, store)
    await pressUndoKey()
    await settle(store)
    expect(textOf(mainOf(wrapper))).not.toContain(IMPORTED)
    await click(clickableByName(mainOf(wrapper), RINGO_SOURCE))
    expect(clickableByName(mainOf(wrapper), RINGO_SOURCE).attributes('aria-pressed')).toBe('true')

    await pressUndoKey(true)
    await settle(store)

    expect(store.year.value?.vouchers).toHaveLength(3)
    expect(textOf(mainOf(wrapper))).toContain(IMPORTED)
    expect(clickableByName(mainOf(wrapper), CSV_SOURCE).attributes('aria-pressed')).toBe('true')
    expect(clickableByName(mainOf(wrapper), RINGO_SOURCE).attributes('aria-pressed')).toBe('false')
    expect(stepLabels(wrapper)).toEqual(CSV_STEPS)
  })

  it('取り込んだあとの画面で、選ばれている取り込み元を押すと、最初の段階に戻り、取り込んだ帳簿は変わらない', async () => {
    const { wrapper, files, store, storage } = await mountImportPage()
    await pickFile(wrapper, files, '仕訳日記帳.txt', threeVoucherText())
    await pressImport(wrapper, store)
    const after = await diskTexts(storage)
    expect(textOf(mainOf(wrapper))).toContain(IMPORTED)

    await click(clickableByName(mainOf(wrapper), RINGO_SOURCE))
    await store.flushSaves()

    expect(textOf(mainOf(wrapper))).not.toContain(IMPORTED)
    expect(hasClickable(mainOf(wrapper), PICK_FILE)).toBe(true)
    expect(stepLabels(wrapper)).toEqual(RINGO_STEPS)
    expect(await diskTexts(storage)).toEqual(after)
  })

  it('中身を確かめる段階で、選ばれている取り込み元を押しても、段階は変わらない', async () => {
    const { wrapper, files } = await mountImportPage()
    await pickFile(wrapper, files, '仕訳日記帳.txt', threeVoucherText())

    await click(clickableByName(mainOf(wrapper), RINGO_SOURCE))

    expect(hasHeader(wrapper, CHECK_COLUMNS)).toBe(true)
  })
})
