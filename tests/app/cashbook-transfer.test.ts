// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Voucher, YearFile } from '@core/model'
import { formatDateTime } from '../../src/stores/dateTime'
import { activeField, activeFieldName, alertTexts, clickRow, isDraftRow, newRow, press, rowByColumn, settle, tableRows, typeAndTab, typeText } from './cashbookInput'
import { LINE_TITLE, cancelDelete, confirmDelete, expectDeleteDialogForm, requireDeleteDialog } from './deleteConfirm'
import { click, compact, textOf } from './mountApp'
import { clickInDialog, openNoticeDialog } from './procedures'
import { storageWithOpenRequests } from './support'
import { closeSampleYear, readYear } from './transferLedger'
import {
  bookRows,
  choosePeriod,
  createExitRequests,
  differenceMessage,
  differenceTexts,
  enterDate,
  enterLine,
  filledLines,
  isSlipRed,
  leaveSlip,
  mountSampleBook,
  openPage,
  openSlip,
  pageButton,
  pageButtons,
  periodText,
  selectTab,
  slip,
  slipField,
  slipHeaders,
  slipLines,
  typeLine,
  unbalanceRent,
} from './transferPage'
import type { MountSampleOptions } from './transferPage'

enableAutoUnmount(afterEach)

// 要件定義.md 5.1。出納帳の「振伝」の行を押すと、すぐ下に振替伝票の表が開き、その場で修正できる。
//
// 見本の帳簿の、普通預金 / A銀行 のタブ（並び順）:
//   1/20 no1 出納帳 1月分 / 2/29 no2 振替伝票 家賃（3行の伝票）/ 4/30 no5 カードの引き落とし Aカード
const RENT_ID = 'v_7m3x9c2v5n1k'
const SLIP_BUTTONS = ['新規伝票', 'ブックマークを追加', '前の伝票', '次の伝票']

async function mountBankA(options: MountSampleOptions = {}) {
  const mounted = await mountSampleBook(options)
  await selectTab(mounted.wrapper, '普通預金 / A銀行')
  return mounted
}

const rentOf = (year: YearFile): Voucher | undefined => year.vouchers.find((voucher) => voucher.id === RENT_ID)

// 家賃の伝票を開き、1行目の摘要を書き換える（まだ確定しない）
async function editRentText(wrapper: VueWrapper, text: string): Promise<void> {
  await openSlip(wrapper, '家賃')
  await enterLine(wrapper, 0, '摘要')
  await typeText(text)
}

// 同じ口座が2行にある振替伝票（出納帳に2行出る）
function withTwoRowSlip(year: YearFile): YearFile {
  const rent = rentOf(year)
  if (rent === undefined) throw new Error('家賃の伝票がない')
  const [first] = rent.lines
  const twice = { ...rent, id: 'v_aaaaaaaaaaa9', no: 9, date: '2024-03-10', lines: [{ ...first, text: '架空の前半' }, { ...first, text: '架空の後半' }] } as Voucher
  return { ...year, lastVoucherNo: 9, vouchers: [...year.vouchers, twice] }
}

describe('出納帳で振替伝票を開く', () => {
  it('「振伝」の行のすぐ下に伝票の全部の行が開き、新規・ブックマーク・前後のボタンは出ず、複製できない', async () => {
    const { wrapper } = await mountBankA()
    expect(slipHeaders(wrapper)).toHaveLength(0)

    await openSlip(wrapper, '家賃')

    expect(filledLines(wrapper)).toEqual([
      ['地代家賃', '', '70000', '普通預金', 'A銀行', '70000', '家賃'],
      ['消耗品費', '', '3300', '', '', '', '文房具'],
      ['', '', '', '現金', '', '3300', ''],
    ])
    expect(bookRows(wrapper, '家賃')[0].nextElementSibling?.contains(slip(wrapper))).toBe(true)
    expect(SLIP_BUTTONS.flatMap((name) => pageButtons(wrapper, name))).toEqual([])
    expect(pageButtons(wrapper, '複製').filter((button) => slip(wrapper).contains(button.element))).toEqual([])

    await enterLine(wrapper, 0, '摘要')
    await press('d', { metaKey: true })

    expect(slip(wrapper).contains(document.activeElement)).toBe(true)
    expect(newRow(wrapper).querySelector('input')).toBeNull()
  })

  it('修正してほかの行へ移ると、確定して閉じ、出納帳の行にも反映される', async () => {
    const { wrapper, store, storage, folder } = await mountBankA()
    await openSlip(wrapper, '家賃')
    await enterLine(wrapper, 0, '借方金額')
    await typeText('71000')
    await enterLine(wrapper, 0, '貸方金額')
    await typeText('71000')
    expect(rentOf(await readYear(storage, folder))?.lines[0].debit?.amount).toBe(70000)

    await clickRow(bookRows(wrapper, '1月分')[0])
    await settle(store)

    expect(slipHeaders(wrapper)).toHaveLength(0)
    expect(rowByColumn(bookRows(wrapper, '家賃')[0])).toMatchObject({ 番号: '2', 支出: '71,000' })
    const saved = await readYear(storage, folder)
    expect(rentOf(saved)).toMatchObject({ kind: 'transfer', no: 2, draft: false, lines: [{ debit: { amount: 71000 }, credit: { amount: 71000 } }, {}, {}] })
    expect(saved.history.map((entry) => `${entry.action}/${entry.cause}`)).toEqual(['edit/input'])
  })

  it('修正せずに閉じると、伝票も履歴も変わらない', async () => {
    const { wrapper, store, storage, folder } = await mountBankA()
    const before = await readYear(storage, folder)
    await openSlip(wrapper, '家賃')
    expect(slipHeaders(wrapper)).toHaveLength(1)

    await clickRow(bookRows(wrapper, '1月分')[0])
    await settle(store)

    expect(slipHeaders(wrapper)).toHaveLength(0)
    const after = await readYear(storage, folder)
    expect(after.vouchers).toEqual(before.vouchers)
    expect(after.history).toEqual([])
  })

  it('最後の摘要で tab を押すと、確定して閉じる。新しい振替伝票は作らない', async () => {
    const { wrapper, store, storage, folder } = await mountBankA()
    await openSlip(wrapper, '家賃')
    await enterLine(wrapper, 0, '摘要')
    await typeText('架空の修正')
    // 4行目は、いちばん下の空の行
    await enterLine(wrapper, 3, '摘要')

    await press('Tab')
    await settle(store)

    expect(slipHeaders(wrapper)).toHaveLength(0)
    // 出納帳のいちばん下の新しい行の、日付の欄へ移る
    expect(activeFieldName()).toBe('日付')
    expect(tableRows(wrapper).at(-1)?.contains(document.activeElement)).toBe(true)
    const saved = await readYear(storage, folder)
    expect(rentOf(saved)?.lines[0].text).toBe('架空の修正')
    expect(saved.vouchers).toHaveLength(8)
  })

  it('入力している行を command + delete で消せる。伝票は残る', async () => {
    const { wrapper, store, storage, folder } = await mountBankA()
    await openSlip(wrapper, '家賃')
    await enterLine(wrapper, 1, '摘要')

    await press('Backspace', { metaKey: true })
    // 帳簿に入った伝票の行なので、確認の窓が出る（Issue 旧#30）
    await confirmDelete()
    await clickRow(bookRows(wrapper, '1月分')[0])
    await settle(store)

    expect(rentOf(await readYear(storage, folder))?.lines.map((line) => line.text)).toEqual(['家賃', ''])
  })

  it('いちばん下に足しただけの行は、窓を出さずに消える。伝票を閉じても帳簿は変わらない（Issue 旧#30）', async () => {
    const { wrapper, store, storage, folder } = await mountBankA()
    await settle(store)
    const before = await storage.readText(folder, '2024.json')
    await openSlip(wrapper, '家賃')
    await enterLine(wrapper, 3, '摘要')
    await typeText('架空の足した行')

    await press('Backspace', { metaKey: true })

    expect(document.querySelector('[role="alertdialog"]')).toBeNull()
    expect(filledLines(wrapper)).toHaveLength(3)
    await clickRow(bookRows(wrapper, '1月分')[0])
    await settle(store)
    expect(await storage.readText(folder, '2024.json')).toBe(before)
    expect(store.canUndo.value).toBe(false)
  })

  it('保存してある行と同じ中身の行を足してから、元の行を消すときは、窓を出さずに消える。伝票を閉じても帳簿は変わらない（Issue 旧#30）', async () => {
    const { wrapper, store, storage, folder } = await mountBankA()
    await settle(store)
    const before = await storage.readText(folder, '2024.json')
    await openSlip(wrapper, '家賃')
    // 3行目は「貸方 現金 3300、摘要なし」（保存してある行）。いちばん下の空の行に、同じ中身の行を足す
    await enterLine(wrapper, 3, '借方科目')
    await typeLine(null, { account: '現金', amount: '3300' }, '')
    expect(filledLines(wrapper)).toHaveLength(4)
    await enterLine(wrapper, 2, '摘要')

    await press('Backspace', { metaKey: true })

    expect(document.querySelector('[role="alertdialog"]')).toBeNull()
    expect(filledLines(wrapper)).toHaveLength(3)
    await clickRow(bookRows(wrapper, '1月分')[0])
    await settle(store)
    expect(await storage.readText(folder, '2024.json')).toBe(before)
    expect((await readYear(storage, folder)).history).toEqual([])
    expect(store.canUndo.value).toBe(false)
  })

  it('摘要の違う行を足してから、保存してある行を消すときは、伝票が変わるので窓が出る（Issue 旧#30）', async () => {
    const { wrapper } = await mountBankA()
    await openSlip(wrapper, '家賃')
    await enterLine(wrapper, 3, '借方科目')
    await typeLine(null, { account: '現金', amount: '3300' }, '架空の別の摘要')
    await enterLine(wrapper, 2, '摘要')

    await press('Backspace', { metaKey: true })

    expectDeleteDialogForm(requireDeleteDialog(), LINE_TITLE)
    expect(filledLines(wrapper)).toHaveLength(4)
  })

  // 家賃の伝票を開き、3行目（保存してある行）と同じ中身の行を足してから、3行目を消す（窓は出ない）。フォーカスは、同じ位置に残った行へ移る
  async function replaceRentCashLine(wrapper: VueWrapper): Promise<void> {
    await openSlip(wrapper, '家賃')
    await enterLine(wrapper, 3, '借方科目')
    await typeLine(null, { account: '現金', amount: '3300' }, '')
    await enterLine(wrapper, 2, '摘要')
    await press('Backspace', { metaKey: true })
    expect(document.querySelector('[role="alertdialog"]')).toBeNull()
    expect(filledLines(wrapper)).toHaveLength(3)
  }

  it('同じ中身の行に置き換えたあと、残った行を続けて消すときは窓が出る。「削除」のあと閉じると、訂正として履歴に1件残る（Issue 旧#30）', async () => {
    const { wrapper, store, storage, folder } = await mountBankA()
    await replaceRentCashLine(wrapper)

    await press('Backspace', { metaKey: true })
    expectDeleteDialogForm(requireDeleteDialog(), LINE_TITLE)
    expect(filledLines(wrapper)).toHaveLength(3)
    await confirmDelete()
    await clickRow(bookRows(wrapper, '1月分')[0])
    await settle(store)

    const saved = await readYear(storage, folder)
    expect(rentOf(saved)?.lines.map((line) => line.text)).toEqual(['家賃', '文房具'])
    expect(saved.history.map((entry) => `${entry.action}/${entry.cause}`)).toEqual(['edit/input'])
  })

  it('同じ中身の行に置き換えたあと、残った行を続けて消す窓で「やめる」を選ぶと、閉じても帳簿は変わらない（Issue 旧#30）', async () => {
    const { wrapper, store, storage, folder } = await mountBankA()
    await settle(store)
    const before = await storage.readText(folder, '2024.json')
    await replaceRentCashLine(wrapper)

    await press('Backspace', { metaKey: true })
    await cancelDelete()
    expect(filledLines(wrapper)).toHaveLength(3)
    await clickRow(bookRows(wrapper, '1月分')[0])
    await settle(store)

    expect(await storage.readText(folder, '2024.json')).toBe(before)
    expect((await readYear(storage, folder)).history).toEqual([])
    expect(store.canUndo.value).toBe(false)
  })

  it('月に絞っているときに日付を別の月にすると、表示がその月へ移る', async () => {
    const { wrapper } = await mountBankA()
    await choosePeriod(wrapper, '2月')
    await openSlip(wrapper, '家賃')
    await enterDate(wrapper)
    await typeText('3/3')

    // いちばん下の新しい行へ移る
    await clickRow(tableRows(wrapper).at(-1) as Element)

    expect(periodText(wrapper)).toBe('期間：3月')
    expect(bookRows(wrapper, '家賃')).toHaveLength(1)
  })
})

describe('開いた伝票の取り消し', () => {
  it('確定したあとの command + Z で、修正する前の伝票に戻る', async () => {
    const { wrapper, store, storage, folder } = await mountBankA()
    await editRentText(wrapper, '架空の修正')
    await clickRow(bookRows(wrapper, '1月分')[0])

    await press('z', { metaKey: true })
    await settle(store)

    expect(rentOf(await readYear(storage, folder))?.lines[0].text).toBe('家賃')
    expect(bookRows(wrapper, '家賃')).toHaveLength(1)
  })

  it('確定する前の command + Z は、その変更だけを捨てる', async () => {
    const { wrapper, store, storage, folder } = await mountBankA()
    await editRentText(wrapper, '架空の修正')

    await press('z', { metaKey: true })
    expect(filledLines(wrapper)[0][6]).toBe('家賃')
    await clickRow(bookRows(wrapper, '1月分')[0])
    await settle(store)

    const saved = await readYear(storage, folder)
    expect(rentOf(saved)?.lines[0].text).toBe('家賃')
    expect(saved.history).toEqual([])
  })
})

describe('貸借が合わないまま離れたとき', () => {
  // 家賃の伝票の貸借を合わなくして、ほかの行へ移る
  async function leaveUnbalanced(wrapper: VueWrapper): Promise<void> {
    await unbalanceRent(wrapper)
    await clickRow(bookRows(wrapper, '1月分')[0])
  }

  // Issue 旧#28: 行は出納帳から消えず、赤い背景の入力途中の行として残る
  it('入力途中として保存し、行は出納帳に赤い行として残る。振替伝票の画面にも、赤い背景の伝票として残る', async () => {
    const { wrapper, store, storage, folder } = await mountBankA()

    await leaveUnbalanced(wrapper)
    await settle(store)

    expect(slipHeaders(wrapper)).toHaveLength(0)
    expect(bookRows(wrapper, '家賃').map(isDraftRow)).toEqual([true])
    expect(rentOf(await readYear(storage, folder))).toMatchObject({ kind: 'transfer', draft: true, lines: [{ debit: { amount: 71000 }, credit: { amount: 70000 } }, {}, {}] })

    await openPage(wrapper, '振替伝票')
    await choosePeriod(wrapper, '2月')
    await click(pageButton(wrapper, '前の伝票'))

    expect(filledLines(wrapper)[0]).toEqual(['地代家賃', '', '71000', '普通預金', 'A銀行', '70000', '家賃'])
    expect(isSlipRed(wrapper)).toBe(true)
  })

  it('command + Z で、貸借が合っていた伝票に戻り、行は赤くない確定した行に戻る', async () => {
    const { wrapper, store, storage, folder } = await mountBankA()
    await leaveUnbalanced(wrapper)

    await press('z', { metaKey: true })
    await settle(store)

    expect(rentOf(await readYear(storage, folder))).toMatchObject({ draft: false, no: 2, lines: [{ debit: { amount: 70000 } }, {}, {}] })
    const rows = bookRows(wrapper, '家賃')
    expect(rows.map(isDraftRow)).toEqual([false])
    expect(rowByColumn(rows[0])).toMatchObject({ 番号: '2', 支出: '70,000' })
  })
})

// 出納帳で開いた伝票でも、先頭が式の記号の摘要は入力途中になる（要件定義.md 4章・5.1、Issue 旧#35）。
describe('先頭が式の記号の摘要', () => {
  // 家賃の伝票の1行目の摘要を、先頭が記号の摘要にした帳簿（前からある帳簿）
  const withSymbolRent = (year: YearFile): YearFile => ({
    ...year,
    vouchers: year.vouchers.map((voucher) =>
      voucher.id === RENT_ID ? ({ ...voucher, lines: voucher.lines.map((line, index) => (index === 0 ? { ...line, text: '-架空の家賃' } : line)) } as Voucher) : voucher,
    ),
  })

  it('摘要を記号で始めてほかの行へ移ると、入力途中として保存され、出納帳に赤い行として残る。開き直すと摘要の欄の下に理由が出る', async () => {
    const { wrapper, store, storage, folder } = await mountBankA()
    await editRentText(wrapper, '＝架空の家賃')

    await clickRow(bookRows(wrapper, '1月分')[0])
    await settle(store)

    expect(rentOf(await readYear(storage, folder))).toMatchObject({ kind: 'transfer', draft: true, lines: [{ text: '＝架空の家賃' }, {}, {}] })
    expect(bookRows(wrapper, '＝架空の家賃').map(isDraftRow)).toEqual([true])
    expect(alertTexts(wrapper)).toContain('入力途中の伝票です')

    await openSlip(wrapper, '＝架空の家賃')

    const reasons = Array.from(slipLines(wrapper)[0].querySelectorAll('[role="alert"]')).map((alert) => compact(alert.textContent ?? ''))
    expect(reasons).toEqual(['摘要の先頭に「＝」は使えません'])
  })

  it('command + Z で、記号の無い確定した伝票に戻り、行は赤くない', async () => {
    const { wrapper, store, storage, folder } = await mountBankA()
    await editRentText(wrapper, '＝架空の家賃')
    await clickRow(bookRows(wrapper, '1月分')[0])
    await settle(store)

    await press('z', { metaKey: true })
    await settle(store)

    expect(rentOf(await readYear(storage, folder))).toMatchObject({ draft: false, no: 2, lines: [{ text: '家賃' }, {}, {}] })
    expect(bookRows(wrapper, '家賃').map(isDraftRow)).toEqual([false])
  })

  // 開いた伝票の、行の理由の文言
  function slipLineAlertTexts(wrapper: VueWrapper, lineIndex: number): string[] {
    return Array.from(slipLines(wrapper)[lineIndex].querySelectorAll('[role="alert"]')).map((alert) => compact(alert.textContent ?? ''))
  }

  it('帳簿にある記号の摘要の確定した伝票を開き、何も変えずに摘要の欄から同じ伝票の別の欄へ移っても、理由が出ない', async () => {
    const { wrapper } = await mountBankA({ editYear: withSymbolRent })
    await openSlip(wrapper, '-架空の家賃')
    await enterLine(wrapper, 0, '摘要')

    await enterLine(wrapper, 0, '借方金額')

    expect(slipLineAlertTexts(wrapper, 0)).toEqual([])
    expect(alertTexts(wrapper)).toEqual([])
  })

  it('帳簿にある記号の摘要の確定した伝票を開き、摘要の欄を離れたあとに金額を変えると、閉じる前に理由が出る', async () => {
    const { wrapper } = await mountBankA({ editYear: withSymbolRent })
    await openSlip(wrapper, '-架空の家賃')
    await enterLine(wrapper, 0, '摘要')
    await enterLine(wrapper, 0, '借方金額')

    await typeText('12345')

    expect(slipLineAlertTexts(wrapper, 0)).toEqual(['摘要の先頭に「-」は使えません'])
  })

  it('帳簿にある記号の摘要の確定した伝票を開き、摘要の欄から tab で次の行へ移っても理由は出ず、その行の摘要を変えると、閉じる前に1行目に理由が出る', async () => {
    const { wrapper } = await mountBankA({ editYear: withSymbolRent })
    await openSlip(wrapper, '-架空の家賃')
    await enterLine(wrapper, 0, '摘要')

    await press('Tab')

    expect(slipLineAlertTexts(wrapper, 0)).toEqual([])

    await enterLine(wrapper, 1, '摘要')
    await typeText('架空の文房具')

    expect(slipLineAlertTexts(wrapper, 0)).toEqual(['摘要の先頭に「-」は使えません'])
  })

  it('帳簿にある記号の摘要の確定した伝票は、出納帳で赤くならない。開いて何も変えずに閉じても、伝票も履歴も変わらない', async () => {
    const { wrapper, store, storage, folder } = await mountBankA({ editYear: withSymbolRent })
    const before = await readYear(storage, folder)

    expect(bookRows(wrapper, '-架空の家賃').map(isDraftRow)).toEqual([false])
    expect(alertTexts(wrapper)).toEqual([])

    await openSlip(wrapper, '-架空の家賃')
    expect(isSlipRed(wrapper)).toBe(false)
    expect(alertTexts(wrapper)).toEqual([])
    await clickRow(bookRows(wrapper, '1月分')[0])
    await settle(store)

    expect(await readYear(storage, folder)).toEqual(before)
    expect(bookRows(wrapper, '-架空の家賃').map(isDraftRow)).toEqual([false])
    expect(store.canUndo.value).toBe(false)
  })
})

describe('科目も金額も無いまま保存された行のある伝票', () => {
  it('出納帳で保存してから振替伝票の画面で出し、何も変えずに離れても、入力途中のままで、伝票も履歴も変わらない', async () => {
    const { wrapper, store, storage, folder } = await mountBankA()
    await openSlip(wrapper, '家賃')
    // 4行目は、いちばん下の空の行。科目の無い読めない金額だけを入れる
    await enterLine(wrapper, 3, '借方金額')
    await typeText('1a')
    await clickRow(bookRows(wrapper, '1月分')[0])
    await settle(store)
    const before = await readYear(storage, folder)
    expect(rentOf(before)).toMatchObject({ draft: true, lines: [{}, {}, {}, { debit: { accountId: null, amount: null }, credit: null }] })
    expect(bookRows(wrapper, '家賃').map(isDraftRow)).toEqual([true])

    await openPage(wrapper, '振替伝票')
    await choosePeriod(wrapper, '2月')
    await click(pageButton(wrapper, '前の伝票'))
    expect(isSlipRed(wrapper)).toBe(true)
    expect(compact(slipLines(wrapper)[3].textContent ?? '')).toContain('借方科目を入れてください')
    expect(differenceTexts(wrapper)).toEqual([])
    await enterLine(wrapper, 0, '摘要')
    await leaveSlip(wrapper)
    await settle(store)

    const after = await readYear(storage, folder)
    expect(after.vouchers).toEqual(before.vouchers)
    expect(after.history).toEqual(before.history)
  })
})

describe('開いた伝票の return', () => {
  it('日付を直して return を押すと、保存して伝票が閉じる', async () => {
    const { wrapper, store, storage, folder } = await mountBankA()
    await openSlip(wrapper, '家賃')
    await enterDate(wrapper)
    await typeText('0301')

    await press('Enter')
    await settle(store)

    expect(slipHeaders(wrapper)).toHaveLength(0)
    expect(rentOf(await readYear(storage, folder))).toMatchObject({ draft: false, date: '2024-03-01' })
  })

  it('候補を return で選ぶだけでは閉じない。もう一度 return を押すと閉じる', async () => {
    const { wrapper } = await mountBankA()
    await openSlip(wrapper, '家賃')
    await enterLine(wrapper, 0, '借方科目')
    await typeText('消耗品費')

    await press('Enter')
    expect(slipHeaders(wrapper)).toHaveLength(1)
    expect(slipField(wrapper, '借方科目').value).toBe('消耗品費')

    await press('Enter')
    expect(slipHeaders(wrapper)).toHaveLength(0)
  })

  it('伝票を開いただけで、どの欄にも入っていないときも、return を押すと閉じる', async () => {
    const { wrapper } = await mountBankA()
    await openSlip(wrapper, '家賃')
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()

    await press('Enter')

    expect(slipHeaders(wrapper)).toHaveLength(0)
  })

  it('貸借が合わない伝票では、return を押しても閉じない', async () => {
    const { wrapper } = await mountBankA()
    await openSlip(wrapper, '家賃')
    await enterLine(wrapper, 0, '借方金額')
    await typeText('71000')

    await press('Enter')

    expect(slipHeaders(wrapper)).toHaveLength(1)
  })
})

describe('開いた伝票の、矢印のキー', () => {
  const activeLineIndex = (wrapper: VueWrapper): number => slipLines(wrapper).findIndex((row) => row.contains(document.activeElement))

  it('中身のあるいちばん下の行で ↓ を押すと、すぐ下の新しい行の同じ欄へ移る。途中の行でも、すぐ下へ移る', async () => {
    const { wrapper } = await mountBankA()
    await openSlip(wrapper, '家賃')

    await enterLine(wrapper, 0, '借方金額')
    await press('ArrowDown')
    expect([activeFieldName(), activeLineIndex(wrapper)]).toEqual(['借方金額', 1])

    await enterLine(wrapper, 2, '貸方金額')
    await press('ArrowDown')
    expect([activeFieldName(), activeLineIndex(wrapper)]).toEqual(['貸方金額', 3])
  })

  it('空の行に入れて消しても、空の行は1つのままで、上の行へ移ると消える。中身のあるいちばん下の行の ↓ で、また出して移る', async () => {
    const { wrapper } = await mountBankA()
    await openSlip(wrapper, '家賃')
    await enterLine(wrapper, 3, '摘要')
    await typeText('x')
    await typeText('')
    expect(slipLines(wrapper)).toHaveLength(4)
    expect(filledLines(wrapper)).toHaveLength(3)

    await enterLine(wrapper, 0, '借方金額')
    await press('ArrowDown')
    expect([activeFieldName(), activeLineIndex(wrapper)]).toEqual(['借方金額', 1])

    await enterLine(wrapper, 2, '貸方金額')
    expect(slipLines(wrapper)).toHaveLength(3)
    await press('ArrowDown')
    expect([activeFieldName(), activeLineIndex(wrapper)]).toEqual(['貸方金額', 3])
  })

  it('伝票のいちばん下の空の行の ↓ で、出納帳の下の行へ、日付の ↑ で上の行へ移る', async () => {
    const { wrapper } = await mountBankA()
    await openSlip(wrapper, '家賃')
    await enterDate(wrapper)
    await press('ArrowUp')
    expect(slipHeaders(wrapper)).toHaveLength(0)
    expect(activeField().closest('.book-row')?.querySelector<HTMLInputElement>('input[aria-label="摘要"]')?.value).toBe('1月分')

    await press('ArrowDown')
    expect(slipHeaders(wrapper)).toHaveLength(1)
    expect(activeFieldName()).toBe('日付')
    await enterLine(wrapper, 3, '摘要')
    await press('ArrowDown')
    // すぐ下のカードの引き落としは手で修正できないので通りすぎ、新しい行へ移る
    expect(slipHeaders(wrapper)).toHaveLength(0)
    expect(tableRows(wrapper).at(-1)?.contains(document.activeElement)).toBe(true)
  })
})

describe('開いた伝票の日付の理由と差額', () => {
  it('読めない日付の理由は、日付の欄のすぐ下に出る', async () => {
    const { wrapper } = await mountBankA()
    await openSlip(wrapper, '家賃')
    await enterDate(wrapper)

    await typeAndTab('2/30')

    const alerts = Array.from(slip(wrapper).querySelectorAll('[role="alert"]'))
    expect(alerts).toHaveLength(1)
    expect(alertTexts(wrapper)).toContain(compact(alerts[0].textContent ?? ''))
    const container = alerts[0].parentElement as Element
    const field = slipField(wrapper, '日付')
    expect(container.contains(field)).toBe(true)
    expect(field.compareDocumentPosition(alerts[0]) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    expect(compact(container.textContent ?? '')).toBe(compact(alerts[0].textContent ?? ''))
  })

  // Issue 旧#72 の12。「差額 0」は、どの場面でも出さない
  it('貸借が合っている伝票を開いても、修正できる伝票でも、手で修正できない伝票でも、差額を出さない', async () => {
    const { wrapper } = await mountBankA()

    await openSlip(wrapper, '家賃')
    expect(compact(slip(wrapper).textContent ?? '')).toContain('借方合計')
    expect(differenceTexts(wrapper)).toEqual([])

    await openSlip(wrapper, 'Aカード')
    expect(compact(slip(wrapper).textContent ?? '')).toContain('借方合計')
    expect(differenceTexts(wrapper)).toEqual([])
  })

  it('確定済みの年度でも、貸借が合っている伝票の差額を出さない', async () => {
    const { wrapper } = await mountBankA({ editYear: closeSampleYear })

    await openSlip(wrapper, '家賃')

    expect(compact(slip(wrapper).textContent ?? '')).toContain('借方合計')
    expect(differenceTexts(wrapper)).toEqual([])
  })

  it('開いた伝票でも、金額を打っている間は差額を出さず、その欄を離れると、伝票の金額の下に赤文字で出す', async () => {
    const { wrapper } = await mountBankA()

    await unbalanceRent(wrapper)
    expect(differenceTexts(wrapper)).toEqual([])

    await press('Tab')

    expect(slipHeaders(wrapper)).toHaveLength(1)
    expect(differenceTexts(wrapper)).toEqual([differenceMessage('1,000')])
    expect(slip(wrapper).querySelector('.error-text')?.textContent ?? '').toContain('差額')
  })
  it('差額を出した伝票を離れて、ほかの伝票を開いたときは、金額を打っている間は差額を出さない（前の伝票の差額を引き継がない）', async () => {
    const { wrapper } = await mountBankA({ editYear: withTwoRowSlip })
    await unbalanceRent(wrapper)
    await press('Tab')
    expect(differenceTexts(wrapper)).toEqual([differenceMessage('1,000')])

    await clickRow(bookRows(wrapper, '架空の前半')[0])
    await enterLine(wrapper, 0, '借方金額')
    await typeText('71000')

    expect(slipHeaders(wrapper)).toHaveLength(1)
    expect(differenceTexts(wrapper)).toEqual([])
  })
})

// Issue 旧#72 の12。貸借が合わない「振伝」の行の文は、伝票を閉じているときは赤い行の下に、開いているときは開いた伝票の金額の下にだけ出す。
// 同じ行の上で、閉じている → 開く → 閉じる、を続けて確かめる。
describe('貸借が合わない「振伝」の行の、差額の文を出す場所', () => {
  const UNBALANCED = '借方と貸方の合計を合わせてください'
  // 行のすぐ下に出す文（role="alert"）。全角の空白を確かめるため、前後の空白だけを除く
  const rowAlertTexts = (row: Element): string[] => Array.from(row.querySelectorAll('[role="alert"]')).map((alert) => (alert.textContent ?? '').trim())
  // 画面の中身に、合計を合わせる文が出ている数
  const unbalancedCount = (wrapper: VueWrapper): number => compact(wrapper.get('main').element.textContent ?? '').split(UNBALANCED).length - 1

  it('閉じているときは赤い行の下に出す。行を押して開くと、開いた伝票の金額の下にだけ出て、赤い行の下には出ない。もう一度押して閉じると、赤い行の下に戻る', async () => {
    const { wrapper, store } = await mountBankA()
    await unbalanceRent(wrapper)
    await clickRow(bookRows(wrapper, '1月分')[0])
    await settle(store)
    const rentRow = (): Element => bookRows(wrapper, '家賃')[0]

    // 閉じているとき
    expect(slipHeaders(wrapper)).toHaveLength(0)
    expect(isDraftRow(rentRow())).toBe(true)
    expect(rowAlertTexts(rentRow())).toEqual([differenceMessage('1,000')])
    expect(unbalancedCount(wrapper)).toBe(1)

    // 開いているとき
    await openSlip(wrapper, '家賃')

    expect(slipHeaders(wrapper)).toHaveLength(1)
    expect(differenceTexts(wrapper)).toEqual([differenceMessage('1,000')])
    expect(rowAlertTexts(rentRow()).filter((text) => text.includes('差額') || text.includes(UNBALANCED))).toEqual([])
    expect(unbalancedCount(wrapper)).toBe(1)

    // もう一度押して閉じる（Issue 旧#72 の6）
    await clickRow(rentRow())
    await settle(store)

    expect(slipHeaders(wrapper)).toHaveLength(0)
    expect(rowAlertTexts(rentRow())).toEqual([differenceMessage('1,000')])
    expect(unbalancedCount(wrapper)).toBe(1)
  })
})

// Issue 旧#72 の6。開いている「振伝」の行をもう一度押すと、伝票を閉じる。中身を変えていれば、ほかの行へ移ったときと同じように保存してから閉じる。
describe('開いている「振伝」の行をもう一度押す', () => {
  it('何も変えずにもう一度押すと閉じ、伝票も履歴も変わらず、取り消しの1回分も積まれない', async () => {
    const { wrapper, store, storage, folder } = await mountBankA()
    const before = await readYear(storage, folder)
    await openSlip(wrapper, '家賃')
    expect(slipHeaders(wrapper)).toHaveLength(1)

    await clickRow(bookRows(wrapper, '家賃')[0])
    await settle(store)

    expect(slipHeaders(wrapper)).toHaveLength(0)
    const after = await readYear(storage, folder)
    expect(after.vouchers).toEqual(before.vouchers)
    expect(after.history).toEqual([])
    expect(store.canUndo.value).toBe(false)
  })

  it('摘要を書き換えて同じ行をもう一度押すと、保存して閉じ、書き換えた摘要が行に出る。履歴には訂正が1件残る', async () => {
    const { wrapper, store, storage, folder } = await mountBankA()
    await editRentText(wrapper, '書き換えた家賃')
    expect(rentOf(await readYear(storage, folder))?.lines[0].text).toBe('家賃')

    await clickRow(bookRows(wrapper, '家賃')[0])
    await settle(store)

    expect(slipHeaders(wrapper)).toHaveLength(0)
    expect(bookRows(wrapper, '書き換えた家賃')).toHaveLength(1)
    const saved = await readYear(storage, folder)
    expect(rentOf(saved)).toMatchObject({ kind: 'transfer', no: 2, draft: false, lines: [{ text: '書き換えた家賃' }, {}, {}] })
    expect(saved.history.map((entry) => `${entry.action}/${entry.cause}`)).toEqual(['edit/input'])
  })

  it('閉じたあと、同じ行をもう一度押すと、また開く', async () => {
    const { wrapper, store } = await mountBankA()
    await openSlip(wrapper, '家賃')
    await clickRow(bookRows(wrapper, '家賃')[0])
    await settle(store)
    expect(slipHeaders(wrapper)).toHaveLength(0)

    await openSlip(wrapper, '家賃')

    expect(slipHeaders(wrapper)).toHaveLength(1)
    expect(filledLines(wrapper)).toHaveLength(3)
  })
})

// Issue 旧#72 の4。出納帳で開いた伝票の入口でも、番号の無い入力途中の伝票を空にして離れたら残さない。候補から選んでいない文字が残っている間は消さない。
describe('出納帳で開いた、番号の無い入力途中の伝票を空にして離れる', () => {
  const TEXT = '架空の途中の伝票'
  const LINE_FIELDS = ['借方科目', '借方金額', '貸方科目', '貸方金額', '摘要'] as const

  // 振替伝票の画面で、貸借の合わない伝票（消耗品費 1,000 / 現金 500）を入れて離れ、出納帳の現金のタブで、その行の伝票を開く
  async function openDraftInCashbook() {
    const mounted = await mountSampleBook()
    const { wrapper, store, storage, folder } = mounted
    await openPage(wrapper, '振替伝票')
    await enterDate(wrapper)
    await typeAndTab('7/31')
    await typeLine({ account: '消耗品費', amount: '1000' }, { account: '現金', amount: '500' }, TEXT)
    await leaveSlip(wrapper)
    await settle(store)
    const draft = (await readYear(storage, folder)).vouchers.find((voucher) => voucher.lines[0]?.text === TEXT)
    if (draft === undefined) throw new Error('入力途中の伝票が保存されていない')
    expect(draft).toMatchObject({ kind: 'transfer', draft: true, no: null })
    await openPage(wrapper, '出納帳')
    await selectTab(wrapper, '現金')
    await openSlip(wrapper, TEXT)
    return { ...mounted, draft }
  }

  async function clearSlip(wrapper: VueWrapper): Promise<void> {
    await enterDate(wrapper)
    await typeText('')
    for (const name of LINE_FIELDS) {
      await enterLine(wrapper, 0, name)
      await typeText('')
    }
  }

  // 表の外の余白を押して、開いた伝票を離れる
  async function pressBlank(wrapper: VueWrapper): Promise<void> {
    wrapper.get('main h1').element.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await flushPromises()
  }

  it('全部の欄を空にして余白を押すと、伝票が帳簿から消え、出納帳の行も無くなる。command + Z で戻る', async () => {
    const { wrapper, store, storage, folder, draft } = await openDraftInCashbook()

    await clearSlip(wrapper)
    await pressBlank(wrapper)
    await settle(store)

    expect(slipHeaders(wrapper)).toHaveLength(0)
    expect(bookRows(wrapper, TEXT)).toEqual([])
    const removed = await readYear(storage, folder)
    expect(removed.vouchers.some((voucher) => voucher.id === draft.id)).toBe(false)
    expect(removed.history).toEqual([])

    await press('z', { metaKey: true })
    await settle(store)

    expect((await readYear(storage, folder)).vouchers.filter((voucher) => voucher.id === draft.id)).toEqual([draft])
    expect(bookRows(wrapper, TEXT)).toHaveLength(1)
  })

  // Issue 旧#72 の13。出納帳で開いた伝票は、入力している間は赤いままにしないので、足りない欄の「入れてください」は出さず（今までどおり）、
  // 候補に無い文字の理由だけを、その欄を離れたときに出す
  it('借方科目を消し（金額は残す）、貸方科目に「ほげほげ」と打って欄を離れると、勘定科目が無い理由が貸方科目に出る。足りない欄の理由は、入力している間は出さない', async () => {
    const { wrapper } = await openDraftInCashbook()
    await enterLine(wrapper, 0, '借方科目')
    await typeText('')
    await enterLine(wrapper, 0, '貸方科目')
    await typeText('ほげほげ')

    await enterLine(wrapper, 0, '摘要')

    const messages = Array.from(wrapper.get('main').element.querySelectorAll('.slip-row [role="alert"]')).map((alert) => compact(alert.textContent ?? ''))
    expect(messages.filter((message) => message.includes('科目'))).toEqual(['「ほげほげ」という勘定科目はありません'])
  })

  it('貸方科目に「ほげほげ」と打って欄を離れると、その行が赤くなる。欄に戻って打ち直している間は、理由も赤も出さない', async () => {
    const { wrapper } = await openDraftInCashbook()
    const redRows = (): number => wrapper.get('main').element.querySelectorAll('.slip-row .editing.draft').length
    const unknown = (): string[] =>
      Array.from(wrapper.get('main').element.querySelectorAll('.slip-row [role="alert"]')).map((alert) => compact(alert.textContent ?? '')).filter((text) => text.includes('ありません'))
    await enterLine(wrapper, 0, '貸方科目')
    await typeText('ほげほげ')
    await enterLine(wrapper, 0, '摘要')
    expect(redRows()).toBe(1)

    await enterLine(wrapper, 0, '貸方科目')
    await typeText('ふつう')

    expect(unknown()).toEqual([])
    expect(redRows()).toBe(0)
  })

  // 出納帳で開いた伝票には「新規伝票」が無いので、入力している間に2つの理由が並ぶ状態（選ばずに離れた補助科目と、候補に無い文字）で確かめる。
  // 文字のある欄の「ありません」は、同じ行のほかの欄の理由を消さない
  it('借方の補助科目を選ばずに離れ、同じ行の貸方科目に「ほげほげ」と打って離れると、「補助科目を選んでください」と、勘定科目が無い理由の両方が出る', async () => {
    const { wrapper } = await openDraftInCashbook()
    const messages = (): string[] => Array.from(wrapper.get('main').element.querySelectorAll('.slip-row [role="alert"]')).map((alert) => compact(alert.textContent ?? ''))
    await enterLine(wrapper, 0, '借方科目')
    await typeAndTab('普通預金')
    expect(activeFieldName()).toBe('借方の補助科目')
    await enterLine(wrapper, 0, '貸方科目')
    await typeText('ほげほげ')

    // 貸方科目を離れるまでは、勘定科目が無い理由は出ない
    expect(messages().filter((message) => message.includes('科目'))).toEqual(['補助科目を選んでください'])

    await enterLine(wrapper, 0, '摘要')

    // 理由は列の位置で並べるので、要素の順は決めない
    expect(messages().filter((message) => message.includes('科目')).sort()).toEqual(['「ほげほげ」という勘定科目はありません', '補助科目を選んでください'])
  })

  // 伝票を開いている行の、番号のボタン（入力途中の伝票は番号が無いので、名前は「入力途中の伝票（N行目）を開く」）
  function openedRowButton(wrapper: VueWrapper): HTMLButtonElement {
    const buttons = wrapper.get('main').element.querySelectorAll<HTMLButtonElement>('.book-row button[aria-expanded="true"]')
    if (buttons.length !== 1) throw new Error(`伝票を開いている行のボタンが${buttons.length}個ある（1個のはず）`)
    return buttons[0]
  }

  // 伝票の欄から、同じ行の番号のボタンへフォーカスを移してから押す（マウスで押したときと同じ順）
  async function pressOpenedRowButton(wrapper: VueWrapper): Promise<void> {
    const button = openedRowButton(wrapper)
    button.focus()
    await flushPromises()
    button.click()
    await flushPromises()
  }

  it('候補から選んでいない文字が欄に残っている間は、ほかの欄を全部空にして、同じ行の番号のボタンを押しても、伝票は帳簿から消えない', async () => {
    const { wrapper, store, storage, folder, draft } = await openDraftInCashbook()

    await clearSlip(wrapper)
    await enterLine(wrapper, 0, '借方科目')
    await typeText('ほげほげ')
    await pressOpenedRowButton(wrapper)
    await settle(store)

    expect(slipHeaders(wrapper)).toHaveLength(0)
    expect((await readYear(storage, folder)).vouchers.filter((voucher) => voucher.id === draft.id)).toMatchObject([{ kind: 'transfer', draft: true, no: null }])
  })

  it('全部の欄を空にして、同じ行の番号のボタンを押すと、伝票が帳簿から消える', async () => {
    const { wrapper, store, storage, folder, draft } = await openDraftInCashbook()

    await clearSlip(wrapper)
    await pressOpenedRowButton(wrapper)
    await settle(store)

    expect(slipHeaders(wrapper)).toHaveLength(0)
    expect((await readYear(storage, folder)).vouchers.some((voucher) => voucher.id === draft.id)).toBe(false)
  })

  it('候補から選んでいない文字が欄に残っている間は、ほかの欄を全部空にして余白を押しても、伝票は帳簿から消えない', async () => {
    const { wrapper, store, storage, folder, draft } = await openDraftInCashbook()

    await clearSlip(wrapper)
    await enterLine(wrapper, 0, '借方科目')
    await typeText('ほげほげ')
    await pressBlank(wrapper)
    await settle(store)

    expect((await readYear(storage, folder)).vouchers.filter((voucher) => voucher.id === draft.id)).toMatchObject([{ kind: 'transfer', draft: true, no: null }])
  })
})

describe('入力できない伝票', () => {
  it('手で直せない伝票（カードの引き落とし）は、同じ場所に中身を見せるだけにする', async () => {
    const { wrapper } = await mountBankA()

    await openSlip(wrapper, 'Aカード')

    expect(bookRows(wrapper, 'Aカード')[0].nextElementSibling?.contains(slip(wrapper))).toBe(true)
    expect(filledLines(wrapper)).toEqual([['未払金', 'Aカード', '1320', '普通預金', 'A銀行', '1320', 'Aカード']])
    expect(slip(wrapper).querySelectorAll('input')).toHaveLength(0)
  })

  it('確定済みの年度では、振替伝票も見るだけにする', async () => {
    const { wrapper } = await mountBankA({ editYear: closeSampleYear })

    await openSlip(wrapper, '家賃')

    expect(filledLines(wrapper)).toHaveLength(3)
    expect(slip(wrapper).querySelectorAll('input')).toHaveLength(0)
  })

  it('閲覧のみで開いた帳簿（ほかのパソコンで開いている帳簿）では、振替伝票も見るだけにする', async () => {
    const { wrapper, store, session, storage, folder } = await mountSampleBook()
    // いったんはじめの画面に戻り（自分の印を消す）、ほかの端末の新しい印（画面の時計と同じ日時）を置いてから、閲覧のみで開き直す
    session.showStart()
    await settle(store)
    const now = formatDateTime(new Date('2024-12-12T09:30:00+09:00'))
    const otherLock = { deviceId: 'd_bbbbbbbbbbbb', deviceName: null, openedAt: now, heartbeatAt: now }
    await storage.saveText(folder, 'locks/d_bbbbbbbbbbbb.json', `${JSON.stringify(otherLock)}\n`, 'd_bbbbbbbbbbbb')
    const opening = session.openBook(folder)
    await flushPromises()
    const lockDialog = openNoticeDialog()
    if (lockDialog === null) throw new Error('ほかのパソコンで開いているときの窓が出ていない')
    await clickInDialog(lockDialog, '閲覧のみで開く')
    await opening
    await flushPromises()
    expect(store.isReadOnly.value).toBe(true)
    await selectTab(wrapper, '普通預金 / A銀行')

    await openSlip(wrapper, '家賃')

    expect(filledLines(wrapper)).toHaveLength(3)
    expect(slip(wrapper).querySelectorAll('input')).toHaveLength(0)
  })
})

describe('同じ伝票の行が2つあるとき', () => {
  it.each([0, 1])('押した行（%i）の下にだけ開く', async (pressed) => {
    const { wrapper } = await mountBankA({ editYear: withTwoRowSlip })
    const rows = () => bookRows(wrapper, '架空の')
    expect(rows()).toHaveLength(2)

    await clickRow(rows()[pressed])

    expect(slipHeaders(wrapper)).toHaveLength(1)
    expect(rows().map((row) => row.nextElementSibling?.contains(slip(wrapper)) ?? false)).toEqual([pressed === 0, pressed === 1])
  })
})

describe('伝票を開いたまま離れるとき', () => {
  it('別の画面へ移ると、修正が保存される', async () => {
    const { wrapper, store, storage, folder } = await mountBankA()
    await editRentText(wrapper, '架空の修正')

    await openPage(wrapper, '摘要')
    await settle(store)

    expect(rentOf(await readYear(storage, folder))?.lines[0].text).toBe('架空の修正')
  })

  it.each(['requestClose', 'requestTerminate'] as const)('閉じる要求・終了の要求（%s）を受けると、修正を1回だけ保存する', async (request) => {
    const exits = createExitRequests()
    const { wrapper, storage, folder, store } = await mountBankA({ wrapStorage: exits.wrap })
    await editRentText(wrapper, '架空の修正')

    await exits[request]()
    expect(rentOf(await readYear(storage, folder))?.lines[0].text).toBe('架空の修正')
    wrapper.unmount()
    await settle(store)

    expect((await readYear(storage, folder)).history).toHaveLength(1)
  })

  it('別の帳簿へ切り替わると、元の帳簿にだけ修正を1回保存し、切り替えた帳簿に伝票を開いたまま残さない', async () => {
    const openRequests: ((folder: string) => void)[] = []
    const { wrapper, store, session, setup, storage, folder } = await mountSampleBook({
      wrapStorage: (inner) => {
        const requests = storageWithOpenRequests(inner)
        openRequests.push(requests.request)
        return requests.storage
      },
    })
    const created = await setup.createLedger({ name: '架空の第二事業所', filing: 'blue', year: 2024 })
    if (!created.ok) throw new Error('帳簿を作れなかった')
    // どちらの帳簿でも、見ていた画面を出納帳にしておく（切り替えても、画面が作り直されない）
    await session.openBook(created.folder)
    await flushPromises()
    await session.openBook(folder)
    await flushPromises()
    await selectTab(wrapper, '普通預金 / A銀行')
    await editRentText(wrapper, '架空の修正')

    openRequests[0](created.folder)
    await vi.waitFor(() => expect(store.folder.value).toBe(created.folder))
    await settle(store)

    const saved = await readYear(storage, folder)
    expect(rentOf(saved)?.lines[0].text).toBe('架空の修正')
    expect(saved.history).toHaveLength(1)
    expect((await readYear(storage, created.folder)).vouchers).toEqual([])
    expect(slipHeaders(wrapper)).toHaveLength(0)
  })

  it('別のタブへ移ると、修正が保存されて閉じる', async () => {
    const { wrapper, store, storage, folder } = await mountBankA()
    await editRentText(wrapper, '架空の修正')

    await selectTab(wrapper, '現金')
    await settle(store)

    expect(slipHeaders(wrapper)).toHaveLength(0)
    expect(rentOf(await readYear(storage, folder))?.lines[0].text).toBe('架空の修正')
  })
})

describe('出納帳の変わらない動き', () => {
  it('出納帳の期間の選択肢に「決算整理」は出ない', async () => {
    const { wrapper } = await mountBankA()
    const toggle = wrapper.get('main').findAll('button').find((item) => textOf(item).startsWith('期間：'))
    if (toggle === undefined) throw new Error('期間のボタンがない')

    await click(toggle)

    expect(wrapper.findAll('[role="menuitemradio"]').map(textOf)).toEqual(['全期間', ...Array.from({ length: 12 }, (_, index) => `${index + 1}月`)])
  })

  it('出納帳で入れた行を押すと、伝票を開かずに、その行が入力になる', async () => {
    const { wrapper } = await mountBankA()

    await clickRow(bookRows(wrapper, '1月分')[0])

    expect(slipHeaders(wrapper)).toHaveLength(0)
    expect(activeFieldName()).toBe('日付')
  })
})
