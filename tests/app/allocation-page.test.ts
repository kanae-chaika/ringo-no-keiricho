// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import AllocationOutputNotice from '../../src/components/AllocationOutputNotice.vue'
import type { YearFile } from '@core/model'
import type { LedgerStorage } from '../../src/storage/types'
import type { LedgerStore } from '../../src/stores/ledger'
import { ALLOCATION_YEAR, ALLOCATION_YEAR_FILE, addSubAccount, payExpense, registerAllocation } from './allocation'
import { addAsset, cameraValues, laptopValues } from './assets'
import { click, clickableByName, compact, textOf } from './mountApp'
import { chooseOption, openPrint, printReceiver, printedPageRows, savePdf, printPaper, withPrintReceiver } from './printPage'
import { clickInDialog, openNoticeDialog } from './procedures'
import { openPage } from './transferPage'
import { accountByName, accountByRole, createFilledBook, createYearsStorage, mainOf, mountBook, openYearOf, openYearsPage, readYearIn, settle, setupWorkStore, textsOf, writeYearIn, yearRow } from './yearsPage'

enableAutoUnmount(afterEach)

// Issue 旧#56 按分一括の画面と、帳票の「未確定 今の時点の金額」の印、印刷・出力の前の知らせ
// （要件定義.md 5.5 の「画面の文言」の表、docs/design/Anbun.dc.html、docs/design/InputStates.dc.html の12、order の AC2・AC4 と「人の回答」5・6・8〜11）。
// メニューから画面を出し、同じ画面を出したまま、登録・確定・解除で文と金額が変わることを見る。帳簿は架空のもの。

const PAGE_NAME = '按分一括'
const GUIDE = 'ここに登録した勘定科目・補助科目は、入力のときに個別に按分できません'
const EMPTY = '按分一括の登録はまだありません'
const VOUCHERS_HEADING = '期末に入れる按分の仕訳'
const BADGE = '未確定 今の時点の金額'
const BEFORE_CLOSE = 'まだ帳簿に入っていません。帳簿を確定すると入ります。'
const CLOSED = '帳簿に入っています'
const REOPENED = '帳簿には、前に確定したときの金額が入っています。確定し直すと、今の金額が反映されます。'
const STATEMENT_BEFORE_CLOSE = '按分一括の仕訳は、まだ帳簿に入っていません'
const STATEMENT_REOPENED = '帳簿には、前に確定したときの金額が入っています'
const NOTICE_AMOUNT = '按分の金額がまだ確定していません。印刷・出力の前に、帳簿を確定してください。'
const NOTICE_NOT_ENTERED = '按分の仕訳がまだ帳簿に入っていません。印刷・出力の前に、帳簿を確定してください。'
const GO_CLOSE = '確定へ進む'
const STOP = 'やめる'
const CONTINUE = 'このまま出力'
const PRINT_BUTTON = '印刷・PDF'
const CSV_BUTTON = '書き出し（CSV）'
const YEARS_HEADING = '繰越・確定'

// 5つの帳票の、メニューの名前
const STATEMENT_PAGES = ['合計残高試算表', '年間推移試算表', '補助残高一覧表'] as const
const BOOK_PAGES = ['仕訳日記帳', '総勘定元帳・補助元帳'] as const

type SetupOptions = {
  // 用意の store で、画面を出す前に行う操作（割合の登録など）
  prepare?: (work: LedgerStore, rent: string) => void | Promise<void>
  // 用意の store が保存したあと、画面の store で開く前に、年度のファイルの中身を変える
  rewriteYear?: (year: YearFile) => YearFile
}

// 架空の帳簿（地代家賃 840,000円の支出が1件ある）を作り、アプリを出して帳簿を開く。
// PDF保存・印刷・CSV の書き出しは、呼ばれたことを覚える代わりの関数にする
async function setup(options: SetupOptions = {}) {
  const target = createYearsStorage()
  const work = await setupWorkStore(target.inner)
  const folder = await createFilledBook(work, { year: ALLOCATION_YEAR })
  const rent = accountByName(openYearOf(work), '地代家賃').id
  payExpense(work, rent, 840000, '架空の家賃')
  if (options.prepare !== undefined) await options.prepare(work, rent)
  await work.flushSaves()
  if (options.rewriteYear !== undefined) await writeYearIn(target.inner, folder, ALLOCATION_YEAR_FILE, options.rewriteYear(await readYearIn(target.inner, folder, ALLOCATION_YEAR_FILE)))
  const receiver = printReceiver()
  const csvCalls: string[] = []
  const saveCsv: LedgerStorage['saveCsv'] = async (name) => {
    csvCalls.push(name)
    return 'saved'
  }
  const storage: LedgerStorage = { ...withPrintReceiver(target.storage, receiver), saveCsv }
  const mounted = await mountBook(storage, folder, '2027-01-10T09:30:00+09:00')
  return { ...mounted, folder, rent, receiver, csvCalls, inner: target.inner }
}

function mainText(wrapper: VueWrapper): string {
  return textOf(mainOf(wrapper))
}

function has(wrapper: VueWrapper, text: string): boolean {
  return mainText(wrapper).includes(compact(text))
}

async function closeYearOf(store: LedgerStore): Promise<void> {
  expect(await store.closeYear()).toEqual({ ok: true })
  await settle(store)
}

async function reopenYearOf(store: LedgerStore): Promise<void> {
  expect(await store.reopenYear()).toEqual({ ok: true })
  await settle(store)
}

function dialogText(): string | null {
  const dialog = openNoticeDialog()
  return dialog === null ? null : compact(dialog.textContent ?? '')
}

function requireDialog(): HTMLElement {
  const dialog = openNoticeDialog()
  if (dialog === null) throw new Error('知らせの窓が開いていない')
  return dialog
}

function dialogButtons(dialog: HTMLElement): string[] {
  return [...dialog.querySelectorAll('button')].map((button) => compact(button.textContent ?? ''))
}

describe('按分一括の画面', () => {
  it('メニューの「按分一括」から画面に着き、いつもの案内と、登録が無いことが出る', async () => {
    const { wrapper } = await setup()

    await openPage(wrapper, PAGE_NAME)
    await flushPromises()

    expect(has(wrapper, GUIDE)).toBe(true)
    expect(has(wrapper, EMPTY)).toBe(true)
    expect(has(wrapper, 'この画面はまだありません')).toBe(false)
  })

  it('登録すると、1年の合計・事業用・私用と、期末に入れる仕訳が「今の時点の金額」で出る', async () => {
    const { wrapper, store, rent } = await setup()
    await openPage(wrapper, PAGE_NAME)

    registerAllocation(store, rent, null, 30)
    await settle(store)

    expect(has(wrapper, EMPTY)).toBe(false)
    // 840,000 × 30% = 252,000、残りの 588,000 が私用
    for (const amount of ['840,000', '252,000', '588,000']) expect(has(wrapper, amount)).toBe(true)
    expect(has(wrapper, `${VOUCHERS_HEADING}${BADGE}${BEFORE_CLOSE}`)).toBe(true)
    for (const text of ['12/31', '決算整理', '事業主貸', '地代家賃']) expect(has(wrapper, text)).toBe(true)
  })

  it('同じ画面を出したまま、確定すると「帳簿に入っています」、解除すると「前に確定したときの金額が入っています」に変わる', async () => {
    const { wrapper, store } = await setup({ prepare: (work, rent) => void registerAllocation(work, rent, null, 30) })
    await openPage(wrapper, PAGE_NAME)
    await flushPromises()
    expect(has(wrapper, `${VOUCHERS_HEADING}${BADGE}${BEFORE_CLOSE}`)).toBe(true)

    await closeYearOf(store)

    expect(has(wrapper, `${VOUCHERS_HEADING}${CLOSED}`)).toBe(true)
    // 「帳簿に入っています」は、青緑の印（InputStates.dc.html の12）
    expect(mainOf(wrapper).find('.entered-badge').text()).toBe(CLOSED)
    expect(has(wrapper, BADGE)).toBe(false)
    expect(has(wrapper, '588,000')).toBe(true)

    await reopenYearOf(store)

    expect(has(wrapper, `${VOUCHERS_HEADING}${BADGE}${REOPENED}`)).toBe(true)
    expect(has(wrapper, CLOSED)).toBe(false)
  })

  // Issue 旧#58 資産の事業割合で事業主貸に分けた減価償却費は、按分一括でもう一度按分しない（要件定義.md 5.5・5.7。人の回答で決まったこと: 案A）
  it('減価償却費を登録すると、1年の合計には、事業割合100%の資産の分だけが出る（90%の資産の分は出さない）', async () => {
    const { wrapper } = await setup({
      prepare: (work) => {
        const year = openYearOf(work)
        const equipment = accountByName(year, '工具器具備品').id
        // 90%: 償却費 60,000 のうち減価償却費 54,000・事業主貸 6,000。100%: 償却費 48,000
        addAsset(work, laptopValues({ equipment }))
        addAsset(work, cameraValues({ equipment }, { businessPercent: 100 }))
        registerAllocation(work, accountByRole(year, 'depreciation').id, null, 50)
      },
    })

    await openPage(wrapper, PAGE_NAME)
    await flushPromises()

    // 1年の合計 48,000、事業用と私用は 24,000。90%の資産の 54,000 も数えると、合計 102,000・私用 51,000 になる
    for (const amount of ['48,000', '24,000']) expect(has(wrapper, amount)).toBe(true)
    for (const amount of ['102,000', '51,000']) expect(has(wrapper, amount)).toBe(false)
  })

  // 事業割合99%の資産の償却費2円は、切り上げで全額が経費に入り、事業主貸の行が無い。前の版は、この2円も1年の合計に数えて確定した
  describe('切り上げで私用が0円になる減価償却費がある、確定済みの年度', () => {
    const CURRENT = { row: ['減価償却費', '', '58,000', '50%', '29,000', '29,000'], total: ['合計', '', '58,000', '', '29,000', '29,000'], voucher: '29,000' }
    const PREVIOUS = { row: ['減価償却費', '', '58,002', '50%', '29,001', '29,001'], total: ['合計', '', '58,002', '', '29,001', '29,001'], voucher: '29,001' }

    async function setupClosed(rewriteYear?: SetupOptions['rewriteYear']) {
      const context = await setup({
        prepare: async (work) => {
          const year = openYearOf(work)
          const equipment = accountByName(year, '工具器具備品').id
          const depreciation = accountByRole(year, 'depreciation').id
          addAsset(work, laptopValues({ equipment }, { businessPercent: 99, openingBookValue: 3 }))
          addAsset(work, cameraValues({ equipment }, { businessPercent: 100 }))
          payExpense(work, depreciation, 10000, '架空の経費')
          registerAllocation(work, depreciation, null, 50)
          expect(await work.closeYear()).toEqual({ ok: true })
        },
        rewriteYear,
      })
      await openPage(context.wrapper, PAGE_NAME)
      await flushPromises()
      return context
    }

    // 前の版が確定したときの、按分の伝票の金額にする
    function withPreviousAmount(year: YearFile): YearFile {
      return {
        ...year,
        vouchers: year.vouchers.map((voucher) =>
          voucher.kind !== 'allocation' || voucher.draft
            ? voucher
            : {
                ...voucher,
                lines: voucher.lines.map((line) => ({
                  ...line,
                  debit: line.debit && { ...line.debit, amount: 29001 },
                  credit: line.credit && { ...line.credit, amount: 29001 },
                })),
              },
        ),
      }
    }

    // 確定済みの表に出ている、登録した行・合計・仕訳の金額
    function shownAmounts(wrapper: VueWrapper) {
      const cells = mainOf(wrapper)
        .findAll('.book-row')
        .map((row) => Array.from(row.element.children).map((cell) => compact(cell.textContent ?? '')))
      const voucher = cells.find((row) => row[0].startsWith('12/31'))
      if (voucher === undefined) throw new Error('按分の仕訳の行が無い')
      return { row: cells.find((row) => row[0] === '減価償却費'), total: cells.find((row) => row[0] === '合計'), voucher: voucher[2] }
    }

    it('今の版で確定した年度は、2円を除いた金額を、行・合計・仕訳に出す', async () => {
      const { wrapper } = await setupClosed()

      expect(shownAmounts(wrapper)).toEqual(CURRENT)
    })

    it('前の版で確定した年度は、確定したときの金額を行・合計・仕訳に出し、解除すると今の計算に変わり、確定し直すと仕訳も今の金額になる', async () => {
      const { wrapper, store, folder, inner } = await setupClosed(withPreviousAmount)
      const incomeOf = async (): Promise<number> => {
        await openYearsPage(wrapper)
        await settle(store)
        const income = Number(yearRow(wrapper, `${ALLOCATION_YEAR}年`).income.replace(/[^\d-]/g, ''))
        await openPage(wrapper, PAGE_NAME)
        await flushPromises()
        return income
      }
      const texts = await textsOf(inner, folder, [ALLOCATION_YEAR_FILE])

      expect(shownAmounts(wrapper)).toEqual(PREVIOUS)
      const closedIncome = await incomeOf()
      expect(await textsOf(inner, folder, [ALLOCATION_YEAR_FILE])).toEqual(texts)

      await reopenYearOf(store)
      const savedPrivate = () => openYearOf(store).vouchers.find((voucher) => voucher.kind === 'allocation')?.lines[0].credit?.amount
      expect(savedPrivate()).toBe(29001)
      expect(shownAmounts(wrapper).total).toEqual(CURRENT.total)
      expect(shownAmounts(wrapper).voucher).toBe(CURRENT.voucher)
      // 私用が1円減り、経費が1円増える
      expect(await incomeOf()).toBe(closedIncome - 1)

      await closeYearOf(store)
      expect(savedPrivate()).toBe(29000)
      expect(shownAmounts(wrapper)).toEqual(CURRENT)
    })
  })

  it('確定済みの年度では、登録した行は見えるが、新しい行を出さず、どの欄も入力欄にしない', async () => {
    const { wrapper, store } = await setup({ prepare: (work, rent) => void registerAllocation(work, rent, null, 30) })
    await openPage(wrapper, PAGE_NAME)
    await flushPromises()
    expect(mainOf(wrapper).findAll('input').length).toBeGreaterThan(0)

    await closeYearOf(store)

    expect(has(wrapper, '地代家賃')).toBe(true)
    expect(mainOf(wrapper).findAll('input, select, textarea')).toHaveLength(0)
  })
})

describe('帳票の「未確定 今の時点の金額」の印', () => {
  it.each([...STATEMENT_PAGES, ...BOOK_PAGES])('%s: 同じ画面を出したまま、登録が無ければ出ず、登録すると出て、確定すると消え、解除すると解除している間の文になる', async (pageName) => {
    const { wrapper, store, rent } = await setup()
    await openPage(wrapper, pageName)
    await flushPromises()
    expect(has(wrapper, BADGE)).toBe(false)

    const row = registerAllocation(store, rent, null, 30)
    await settle(store)
    expect(has(wrapper, `${BADGE}${STATEMENT_BEFORE_CLOSE}`)).toBe(true)

    await closeYearOf(store)
    expect(has(wrapper, BADGE)).toBe(false)

    await reopenYearOf(store)
    expect(has(wrapper, `${BADGE}${STATEMENT_REOPENED}`)).toBe(true)
    expect(has(wrapper, STATEMENT_BEFORE_CLOSE)).toBe(false)

    // 登録をすべて消しても、前の按分の伝票が帳簿に残っている間は出す（order の「人の回答」11）
    expect(store.changeAllocations({ type: 'delete', id: row.id })).toEqual({ ok: true })
    await settle(store)
    expect(has(wrapper, `${BADGE}${STATEMENT_REOPENED}`)).toBe(true)
  })

  it('合計残高試算表は、確定する前から、今の時点の按分の金額を入れた金額を出す', async () => {
    const { wrapper, store, rent } = await setup()
    await openPage(wrapper, '合計残高試算表')
    await flushPromises()
    // 地代家賃は損益計算書の勘定科目（初めの表は貸借対照表なので、切り替える）
    await click(clickableByName(mainOf(wrapper), '損益計算書'))
    await flushPromises()
    expect(has(wrapper, '840,000')).toBe(true)
    expect(has(wrapper, '252,000')).toBe(false)

    registerAllocation(store, rent, null, 30)
    await settle(store)

    // 地代家賃の終了残高は、事業用の 252,000
    expect(has(wrapper, '252,000')).toBe(true)
  })

  it('合計残高試算表の紙も、確定する前から、地代家賃と事業主貸に今の時点の按分の金額を入れる', async () => {
    const { wrapper } = await setup({ prepare: (work, rent) => void registerAllocation(work, rent, null, 30) })
    await openPage(wrapper, '合計残高試算表')
    await openPrint(wrapper, PRINT_BUTTON)
    await chooseOption(wrapper, '出すもの', '両方')

    const rows = printedPageRows(wrapper).flat()
    const rowOf = (name: string): string => {
      const found = rows.filter((row) => row.startsWith(`${name}|`))
      if (found.length !== 1) throw new Error(`${name}の行が${found.length}個ある（1個のはず）`)
      return found[0]
    }
    // 地代家賃の終了残高は事業用の 252,000。事業主貸は、帳簿にある生活費 1,000 に私用の 588,000 を足した 589,000（画面と同じ）
    expect(rowOf('地代家賃').endsWith('|252,000')).toBe(true)
    expect(rowOf('事業主貸').endsWith('|589,000')).toBe(true)
  })

  it('仕訳日記帳は、確定する前は按分の仕訳を出さず、確定すると出す', async () => {
    const { wrapper, store } = await setup({ prepare: (work, rent) => void registerAllocation(work, rent, null, 30) })
    await openPage(wrapper, '仕訳日記帳')
    await flushPromises()
    expect(has(wrapper, '588,000')).toBe(false)

    await closeYearOf(store)

    expect(has(wrapper, '588,000')).toBe(true)
    expect(has(wrapper, '家事按分（私用 70%）')).toBe(true)
  })
})

describe('印刷・出力の前の知らせ', () => {
  async function setupRegistered() {
    return setup({ prepare: (work, rent) => void registerAllocation(work, rent, null, 30) })
  }

  async function pressCsv(wrapper: VueWrapper): Promise<void> {
    await click(clickableByName(mainOf(wrapper), CSV_BUTTON))
    await flushPromises()
  }

  it.each(['CSV', '印刷', 'PDF'])('%sの確認中に同じ年度の別帳簿を開くと保留した出力を捨てる', async (kind) => {
    const { wrapper, store, inner, receiver, csvCalls } = await setupRegistered()
    const work = await setupWorkStore(inner)
    const other = await createFilledBook(work, { year: ALLOCATION_YEAR, officeName: '架空の別事業所' })
    registerAllocation(work, accountByName(openYearOf(work), '地代家賃').id, null, 80)
    await work.flushSaves()
    await openPage(wrapper, '合計残高試算表')
    if (kind === 'CSV') await pressCsv(wrapper)
    else {
      await openPrint(wrapper, PRINT_BUTTON)
      if (kind === '印刷') await printPaper(wrapper)
      else await savePdf(wrapper)
    }
    const guard = wrapper.getComponent(AllocationOutputNotice).props('guard')
    expect(dialogButtons(requireDialog())).toContain(CONTINUE)

    expect(await store.openLedger(other)).toMatchObject({ ok: true })
    await settle(store)
    const remaining = openNoticeDialog()
    if (remaining !== null) await clickInDialog(remaining, CONTINUE)
    else if (kind === 'CSV') await guard.continueOutput()

    expect([csvCalls.length, receiver.printCalls.length, receiver.pdfCalls.length]).toEqual([0, 0, 0])
    expect(remaining).toBeNull()
  })

  it.each(['f', '['])('出力確認の窓で command + %s を押しても背景の画面が移らず、Tab は窓の中を移る', async (key) => {
    const { wrapper } = await setupRegistered()
    await openPage(wrapper, '合計残高試算表')
    await pressCsv(wrapper)
    const dialog = requireDialog()
    const focused = document.activeElement
    expect(dialog.contains(focused)).toBe(true)
    focused?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    expect(document.activeElement?.textContent).toBe(CONTINUE)

    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, metaKey: true, bubbles: true, cancelable: true }))
    await flushPromises()

    expect(textOf(mainOf(wrapper).get('h1'))).toBe('合計残高試算表')
    expect(openNoticeDialog()).toBe(dialog)
  })

  it('印刷の確認中に command + [ を押しても印刷画面を閉じない', async () => {
    const { wrapper } = await setupRegistered()
    await openPage(wrapper, '合計残高試算表')
    await openPrint(wrapper, PRINT_BUTTON)
    await printPaper(wrapper)
    const dialog = requireDialog()
    expect(dialog.contains(document.activeElement)).toBe(true)

    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: '[', metaKey: true, bubbles: true, cancelable: true }))
    await flushPromises()

    expect(openNoticeDialog()).toBe(dialog)
  })

  it('確定する前に試算表を「PDF保存」しようとすると、赤い知らせの窓が出て、初めのフォーカスは「やめる」にある。「やめる」では保存しない', async () => {
    const { wrapper, receiver } = await setupRegistered()
    await openPage(wrapper, '合計残高試算表')
    await openPrint(wrapper, PRINT_BUTTON)

    await savePdf(wrapper)

    const dialog = requireDialog()
    expect(compact(dialog.textContent ?? '')).toContain(compact(NOTICE_AMOUNT))
    // 見本（InputStates.dc.html の12）の順。「確定へ進む」が主のボタン。見出しは置かず、知らせの文が窓の読み上げ名になる
    expect(dialogButtons(dialog)).toEqual([STOP, CONTINUE, GO_CLOSE])
    expect([...dialog.querySelectorAll('button')].filter((button) => button.classList.contains('primary')).map((button) => compact(button.textContent ?? ''))).toEqual([GO_CLOSE])
    expect(dialog.querySelector('.title')).toBeNull()
    expect(compact(document.getElementById(dialog.getAttribute('aria-labelledby') ?? '')?.textContent ?? '')).toBe(compact(NOTICE_AMOUNT))
    expect(compact(document.activeElement?.textContent ?? '')).toBe(STOP)
    expect(receiver.pdfCalls).toHaveLength(0)

    await clickInDialog(dialog, STOP)

    expect(openNoticeDialog()).toBeNull()
    expect(receiver.pdfCalls).toHaveLength(0)
  })

  it('esc で窓を閉じたときも、保存しない', async () => {
    const { wrapper, receiver } = await setupRegistered()
    await openPage(wrapper, '合計残高試算表')
    await openPrint(wrapper, PRINT_BUTTON)
    await savePdf(wrapper)

    // esc は、<dialog> の close として届く（AlertDialog は close で cancel を知らせる）
    const dialog = requireDialog() as HTMLDialogElement
    dialog.close()
    await flushPromises()

    expect(openNoticeDialog()).toBeNull()
    expect(receiver.pdfCalls).toHaveLength(0)
  })

  it('「このまま出力」を押すと、PDF保存・印刷がそのまま続く', async () => {
    const { wrapper, receiver } = await setupRegistered()
    await openPage(wrapper, '合計残高試算表')
    await openPrint(wrapper, PRINT_BUTTON)

    await savePdf(wrapper)
    await clickInDialog(requireDialog(), CONTINUE)
    expect(receiver.pdfCalls).toHaveLength(1)
    expect(openNoticeDialog()).toBeNull()

    await printPaper(wrapper)
    expect(receiver.printCalls).toHaveLength(0)
    await clickInDialog(requireDialog(), CONTINUE)
    expect(receiver.printCalls).toHaveLength(1)
  })

  it('「確定へ進む」を押すと、出力せずに年度の画面へ移り、押しただけでは確定しない', async () => {
    const { wrapper, store, receiver } = await setupRegistered()
    await openPage(wrapper, '合計残高試算表')
    await openPrint(wrapper, PRINT_BUTTON)
    await savePdf(wrapper)

    await clickInDialog(requireDialog(), GO_CLOSE)
    await flushPromises()

    expect(receiver.pdfCalls).toHaveLength(0)
    expect(wrapper.findAll('h1').map((item) => textOf(item))).toContain(compact(YEARS_HEADING))
    expect(openYearOf(store).status).toBe('open')
  })

  it.each([...STATEMENT_PAGES, '仕訳日記帳'])('%s の CSV の書き出しでも、確定する前は窓が出て、「やめる」では書き出さず、「このまま出力」で書き出す', async (pageName) => {
    const { wrapper, csvCalls } = await setup({
      prepare: (work, rent) => {
        if (pageName === '補助残高一覧表') addSubAccount(work, rent, '架空の貸主', 'KASHINUSHI')
        registerAllocation(work, rent, null, 30)
      },
    })
    await openPage(wrapper, pageName)
    await flushPromises()

    await pressCsv(wrapper)
    expect(dialogText()).not.toBeNull()
    expect(csvCalls).toHaveLength(0)
    await clickInDialog(requireDialog(), STOP)
    expect(csvCalls).toHaveLength(0)

    await pressCsv(wrapper)
    await clickInDialog(requireDialog(), CONTINUE)
    expect(csvCalls).toHaveLength(1)
  })

  it('仕訳日記帳の知らせは、確定する前は「仕訳がまだ帳簿に入っていません」、確定を解除している間は「金額がまだ確定していません」の文になる', async () => {
    const { wrapper, store } = await setupRegistered()
    await openPage(wrapper, '仕訳日記帳')
    await flushPromises()

    await pressCsv(wrapper)
    expect(dialogText()).toContain(compact(NOTICE_NOT_ENTERED))
    await clickInDialog(requireDialog(), STOP)

    await closeYearOf(store)
    await reopenYearOf(store)
    await pressCsv(wrapper)
    expect(dialogText()).toContain(compact(NOTICE_AMOUNT))
    expect(dialogText()).not.toContain(compact(NOTICE_NOT_ENTERED))
  })

  it('按分一括に登録が無い年度と、確定済みの年度では、窓を出さずに出力する', async () => {
    const { wrapper, store, rent, receiver, csvCalls } = await setup()
    await openPage(wrapper, '合計残高試算表')
    await flushPromises()

    await pressCsv(wrapper)
    expect(openNoticeDialog()).toBeNull()
    expect(csvCalls).toHaveLength(1)

    registerAllocation(store, rent, null, 30)
    await closeYearOf(store)
    await pressCsv(wrapper)
    expect(openNoticeDialog()).toBeNull()
    expect(csvCalls).toHaveLength(2)

    await openPrint(wrapper, PRINT_BUTTON)
    await savePdf(wrapper)
    expect(openNoticeDialog()).toBeNull()
    expect(receiver.pdfCalls).toHaveLength(1)
  })
})
