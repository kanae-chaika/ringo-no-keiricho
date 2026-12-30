// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import type { Voucher, YearFile } from '@core/model'
import type { LedgerStorage } from '../../src/storage/types'
import type { LedgerStore } from '../../src/stores/ledger'
import { press, settle, typeAndTab, typeText } from './cashbookInput'
import { LINE_TITLE, VOUCHER_TITLE, cancelDelete, confirmDelete, expectDeleteDialogForm, requireDeleteDialog } from './deleteConfirm'
import { click } from './mountApp'
import { openNoticeDialog } from './procedures'
import { readYear } from './transferLedger'
import { enterDate, enterLine, filledLines, leaveSlip, mountTransferPage, pageButton, slipCount, typeLine, voucherByText } from './transferPage'

enableAutoUnmount(afterEach)

// Issue 旧#30、要件定義.md 4章・5.4・5.10。振替伝票の「削除」と、伝票の中の1行の command + delete で出す確認の窓。
// 帳簿に入った伝票（訂正・削除の履歴に残る伝票）では窓を出し、入力途中の伝票では出さない。
//
// 見本の帳簿で、この画面に出る伝票（新しい伝票から「前の伝票」を押す回数）:
//   5回: 2/29 no2 家賃（3行）/ 4回: 5/10 no6 見本商店（1行）/ 3回: 6/1 入力途中の見本（no3。帳簿に入ったあと入力途中に戻った伝票）

const RENT_ID = 'v_7m3x9c2v5n1k'
const DRAFT_SAMPLE_ID = 'v_2c8v4n6m1x3k'

const historyOf = (year: YearFile): string[] => year.history.map((entry) => `${entry.action}/${entry.cause}`)

async function goBack(wrapper: VueWrapper, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) await click(pageButton(wrapper, '前の伝票'))
}

async function savedText(store: LedgerStore, storage: LedgerStorage, folder: string): Promise<string> {
  await settle(store)
  return storage.readText(folder, '2024.json')
}

// マウスで押す。押し下げを止められていなければ、ボタンへフォーカスが移ってから click になる（ブラウザでボタンを押したときと同じ順）
async function pressWithMouse(button: DOMWrapper<Element>): Promise<void> {
  const element = button.element as HTMLButtonElement
  const mousedown = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
  element.dispatchEvent(mousedown)
  if (!mousedown.defaultPrevented) element.focus()
  await flushPromises()
  await click(button)
}

function linesOf(year: YearFile, id: string): string[] {
  const found = year.vouchers.find((voucher) => voucher.id === id)
  if (found === undefined) throw new Error(`伝票 ${id} が帳簿にない`)
  return found.lines.map((line) => line.text)
}

describe('振替伝票で帳簿に入った伝票を「削除」で消すとき', () => {
  it('窓が出る。窓は Issue の形で、フォーカスは窓の中にあり、伝票はまだ帳簿にも画面にもある', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await goBack(wrapper, 4)
    const before = await savedText(store, storage, folder)

    await click(pageButton(wrapper, '削除'))

    const dialog = requireDeleteDialog()
    expectDeleteDialogForm(dialog, VOUCHER_TITLE)
    expect(dialog.contains(document.activeElement)).toBe(true)
    expect(await savedText(store, storage, folder)).toBe(before)
    expect(filledLines(wrapper)[0][6]).toBe('見本商店')
  })

  it('「削除」で伝票が消え、空の新しい伝票が出る。履歴に削除が1件残り、command + Z で戻り、shift + command + Z でもう一度消える', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await goBack(wrapper, 4)
    await click(pageButton(wrapper, '削除'))

    await confirmDelete()
    await settle(store)

    expect(openNoticeDialog()).toBeNull()
    const deleted = await readYear(storage, folder)
    expect(voucherByText(deleted, '見本商店')).toBeUndefined()
    expect(historyOf(deleted)).toEqual(['delete/input'])
    expect(filledLines(wrapper)).toEqual([])
    expect(slipCount(wrapper)).toBe('全期間の伝票新規/4')

    await press('z', { metaKey: true })
    await settle(store)
    const undone = await readYear(storage, folder)
    expect(voucherByText(undone, '見本商店')).toMatchObject({ no: 6, draft: false })
    expect(historyOf(undone)).toEqual(['delete/input', 'restore/undo'])

    await press('Z', { metaKey: true, shiftKey: true })
    await settle(store)
    const redone = await readYear(storage, folder)
    expect(voucherByText(redone, '見本商店')).toBeUndefined()
    expect(historyOf(redone)).toEqual(['delete/input', 'restore/undo', 'delete/redo'])
  })

  it('「やめる」で窓が閉じ、帳簿は変わらず、同じ伝票が出たまま', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await goBack(wrapper, 4)
    const before = await savedText(store, storage, folder)
    await click(pageButton(wrapper, '削除'))

    await cancelDelete()

    expect(openNoticeDialog()).toBeNull()
    expect(await savedText(store, storage, folder)).toBe(before)
    expect(store.canUndo.value).toBe(false)
    expect(filledLines(wrapper)[0][6]).toBe('見本商店')
    expect(slipCount(wrapper)).toBe('全期間の伝票2/5')
  })

  // 取り消しのキーは画面ごとに受けているので、部品のテストとは別に、画面ごとに確かめる
  it('窓が出ている間に command + Z を押しても、取り消しは動かず、窓も出たまま', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    // 取り消せる変更を1つ作っておく（家賃の摘要の訂正）
    await goBack(wrapper, 5)
    await enterLine(wrapper, 0, '摘要')
    await typeText('架空の訂正')
    await leaveSlip(wrapper)
    await settle(store)
    expect(store.canUndo.value).toBe(true)
    await click(pageButton(wrapper, '次の伝票'))
    const before = await savedText(store, storage, folder)
    await click(pageButton(wrapper, '削除'))
    requireDeleteDialog()

    await press('z', { metaKey: true })

    requireDeleteDialog()
    expect(await savedText(store, storage, folder)).toBe(before)
    expect(voucherByText(await readYear(storage, folder), '架空の訂正')).toBeDefined()
  })

  it('帳簿に入ったあと入力途中に戻った伝票も、消すと履歴に残るので、窓を出す', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await goBack(wrapper, 3)
    expect(filledLines(wrapper)[0][6]).toBe('入力途中の見本')
    const before = await savedText(store, storage, folder)

    await click(pageButton(wrapper, '削除'))

    expectDeleteDialogForm(requireDeleteDialog(), VOUCHER_TITLE)
    expect(await savedText(store, storage, folder)).toBe(before)
    expect((await readYear(storage, folder)).vouchers.some((voucher) => voucher.id === DRAFT_SAMPLE_ID)).toBe(true)
  })
})

describe('振替伝票で、まだ保存していない変更のある伝票を「削除」で消すとき', () => {
  // 見本商店（no6、1行）の摘要を書き換える（まだ保存しない）
  async function editSampleShop(wrapper: VueWrapper): Promise<void> {
    await goBack(wrapper, 4)
    await enterLine(wrapper, 0, '摘要')
    await typeText('架空の訂正')
  }

  it('「やめる」で、帳簿は変わらず、変更した中身のまま同じ伝票が出ている', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    const before = await savedText(store, storage, folder)
    await editSampleShop(wrapper)

    await click(pageButton(wrapper, '削除'))
    requireDeleteDialog()
    expect(await savedText(store, storage, folder)).toBe(before)
    await cancelDelete()

    expect(openNoticeDialog()).toBeNull()
    expect(await savedText(store, storage, folder)).toBe(before)
    expect(store.canUndo.value).toBe(false)
    expect(filledLines(wrapper)[0][6]).toBe('架空の訂正')
    expect(slipCount(wrapper)).toBe('全期間の伝票2/5')
  })

  it('マウスで押しても、フォーカスは伝票の欄から移らず、「やめる」で帳簿は変わらない', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    const before = await savedText(store, storage, folder)
    await editSampleShop(wrapper)
    const field = document.activeElement

    await pressWithMouse(pageButton(wrapper, '削除'))
    requireDeleteDialog()
    expect(await savedText(store, storage, folder)).toBe(before)
    await cancelDelete()

    expect(document.activeElement).toBe(field)
    expect(await savedText(store, storage, folder)).toBe(before)
    expect(store.canUndo.value).toBe(false)
    expect(filledLines(wrapper)[0][6]).toBe('架空の訂正')
  })

  it('窓の「削除」で、変更を保存してから伝票が消える。command + Z で変更した中身に戻り、shift + command + Z でもう一度消える', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await editSampleShop(wrapper)
    await click(pageButton(wrapper, '削除'))

    await confirmDelete()
    await settle(store)

    const deleted = await readYear(storage, folder)
    expect(voucherByText(deleted, '見本商店')).toBeUndefined()
    expect(voucherByText(deleted, '架空の訂正')).toBeUndefined()
    expect(historyOf(deleted)).toEqual(['edit/input', 'delete/input'])

    await press('z', { metaKey: true })
    await settle(store)
    expect(voucherByText(await readYear(storage, folder), '架空の訂正')).toMatchObject({ no: 6, draft: false })

    await press('Z', { metaKey: true, shiftKey: true })
    await settle(store)
    expect(voucherByText(await readYear(storage, folder), '架空の訂正')).toBeUndefined()
  })

  // 保存してある、入力途中の伝票（番号なし。借方だけ）を出す
  async function mountWithDraft() {
    const mounted = await mountTransferPage()
    const { wrapper, store, storage, folder } = mounted
    await enterDate(wrapper)
    await typeAndTab('7/31')
    await typeLine({ account: '消耗品費', amount: '1000' }, null, '架空の途中の伝票')
    await leaveSlip(wrapper)
    await settle(store)
    expect(voucherByText(await readYear(storage, folder), '架空の途中の伝票')).toMatchObject({ draft: true, no: null })
    return mounted
  }

  it('入力途中の伝票は、変更しても入力途中のままなら、窓を出さずに消え、番号は付かない。command + Z で変更した中身に戻る', async () => {
    const { wrapper, store, storage, folder } = await mountWithDraft()
    await enterLine(wrapper, 0, '摘要')
    await typeText('架空の打ち直した摘要')

    await click(pageButton(wrapper, '削除'))
    await settle(store)

    expect(openNoticeDialog()).toBeNull()
    const saved = await readYear(storage, folder)
    expect(saved.vouchers.some((voucher) => voucher.draft && voucher.no === null)).toBe(false)
    expect(saved.history).toEqual([])
    expect(saved.lastVoucherNo).toBe(8)

    await press('z', { metaKey: true })
    await settle(store)
    expect(voucherByText(await readYear(storage, folder), '架空の打ち直した摘要')).toMatchObject({ draft: true, no: null })
  })

  it('入力途中の伝票でも、まだ保存していない変更で欄がそろっていれば窓が出る。「やめる」では番号が付かず、「削除」のあと command + Z でそろえた中身に戻る', async () => {
    const { wrapper, store, storage, folder } = await mountWithDraft()
    const before = await savedText(store, storage, folder)
    await enterLine(wrapper, 0, '借方科目')
    await typeLine({ account: '消耗品費', amount: '1000' }, { account: '現金', amount: '1000' }, '架空の途中の伝票')

    await click(pageButton(wrapper, '削除'))
    await cancelDelete()
    expect(await savedText(store, storage, folder)).toBe(before)

    await click(pageButton(wrapper, '削除'))
    await confirmDelete()
    await settle(store)
    expect(voucherByText(await readYear(storage, folder), '架空の途中の伝票')).toBeUndefined()

    await press('z', { metaKey: true })
    await settle(store)
    const restored = voucherByText(await readYear(storage, folder), '架空の途中の伝票')
    expect(restored).toMatchObject({ draft: false, no: 9 })
    expect(restored?.lines[0].credit).toMatchObject({ amount: 1000 })
  })
})

describe('振替伝票で窓を出さないとき', () => {
  it('一度も帳簿に入っていない入力途中の伝票は、窓を出さずにすぐ消え、履歴に残らない', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await enterDate(wrapper)
    await typeAndTab('7/31')
    await typeLine({ account: '消耗品費', amount: '1000' }, null, '架空の途中の伝票')
    await leaveSlip(wrapper)
    await settle(store)
    expect(voucherByText(await readYear(storage, folder), '架空の途中の伝票')).toMatchObject({ draft: true, no: null })

    await click(pageButton(wrapper, '削除'))
    await settle(store)

    expect(openNoticeDialog()).toBeNull()
    const saved = await readYear(storage, folder)
    expect(voucherByText(saved, '架空の途中の伝票')).toBeUndefined()
    expect(saved.history).toEqual([])
  })
})

describe('振替伝票で帳簿に入った伝票の中の1行を消すとき', () => {
  it('command + delete で窓が出る。窓の見出しは「この行を削除しますか？」で、行は画面にも帳簿にも残っている', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await goBack(wrapper, 5)
    const before = await savedText(store, storage, folder)
    await enterLine(wrapper, 1, '摘要')

    const event = await press('Backspace', { metaKey: true })

    expect(event.defaultPrevented).toBe(true)
    const dialog = requireDeleteDialog()
    expectDeleteDialogForm(dialog, LINE_TITLE)
    expect(dialog.contains(document.activeElement)).toBe(true)
    expect(filledLines(wrapper)).toHaveLength(3)
    expect(await savedText(store, storage, folder)).toBe(before)
  })

  it('「削除」で行が消え、伝票を離れると、訂正として履歴に1件残る。command + Z で戻る', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await goBack(wrapper, 5)
    const lineTextsBefore = linesOf(await readYear(storage, folder), RENT_ID)
    await enterLine(wrapper, 1, '摘要')
    await press('Backspace', { metaKey: true })

    await confirmDelete()
    expect(openNoticeDialog()).toBeNull()
    expect(filledLines(wrapper)).toHaveLength(2)
    await leaveSlip(wrapper)
    await settle(store)

    const saved = await readYear(storage, folder)
    expect(linesOf(saved, RENT_ID)).toEqual([lineTextsBefore[0], lineTextsBefore[2]])
    expect(historyOf(saved)).toEqual(['edit/input'])

    await press('z', { metaKey: true })
    await settle(store)
    const undone = await readYear(storage, folder)
    expect(linesOf(undone, RENT_ID)).toEqual(lineTextsBefore)
    expect(historyOf(undone)).toEqual(['edit/input', 'edit/undo'])
  })

  it('「やめる」で窓が閉じ、行は残る。伝票を離れても帳簿は変わらない', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await goBack(wrapper, 5)
    const before = await savedText(store, storage, folder)
    await enterLine(wrapper, 1, '摘要')
    await press('Backspace', { metaKey: true })

    await cancelDelete()
    expect(openNoticeDialog()).toBeNull()
    expect(filledLines(wrapper)).toHaveLength(3)
    expect(await savedText(store, storage, folder)).toBe(before)
    await leaveSlip(wrapper)

    expect(await savedText(store, storage, folder)).toBe(before)
    expect(store.canUndo.value).toBe(false)
  })

  it('摘要を書き換えた保存してある行でも窓が出て、「やめる」で帳簿は変わらず、行と書き換えた摘要が残る', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await goBack(wrapper, 5)
    const before = await savedText(store, storage, folder)
    await enterLine(wrapper, 1, '摘要')
    await typeText('架空の打ちかけ')

    await press('Backspace', { metaKey: true })
    expectDeleteDialogForm(requireDeleteDialog(), LINE_TITLE)
    expect(await savedText(store, storage, folder)).toBe(before)
    await cancelDelete()

    expect(openNoticeDialog()).toBeNull()
    expect(await savedText(store, storage, folder)).toBe(before)
    expect(store.canUndo.value).toBe(false)
    expect(filledLines(wrapper)).toHaveLength(3)
    expect(filledLines(wrapper)[1][6]).toBe('架空の打ちかけ')
  })
})

describe('振替伝票の行で窓を出さないとき', () => {
  // 家賃の伝票（3行）のいちばん下の空の行（4行目）に、摘要だけの行を足す（まだ保存しない）
  async function addLineToRent(wrapper: VueWrapper, lineIndex: number): Promise<void> {
    await enterLine(wrapper, lineIndex, '摘要')
    await typeText('架空の足した行')
  }

  it('帳簿に入った伝票に足しただけの行は、窓を出さずに消える。伝票を離れても帳簿は変わらない', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await goBack(wrapper, 5)
    const before = await savedText(store, storage, folder)
    await addLineToRent(wrapper, 3)
    expect(filledLines(wrapper)).toHaveLength(4)

    await press('Backspace', { metaKey: true })

    expect(openNoticeDialog()).toBeNull()
    expect(filledLines(wrapper)).toHaveLength(3)
    await leaveSlip(wrapper)
    expect(await savedText(store, storage, folder)).toBe(before)
    expect(store.canUndo.value).toBe(false)
  })

  it('行を足したあとでも、保存してある行を消すときは窓が出る', async () => {
    const { wrapper } = await mountTransferPage()
    await goBack(wrapper, 5)
    await addLineToRent(wrapper, 3)
    await enterLine(wrapper, 1, '摘要')

    await press('Backspace', { metaKey: true })

    expectDeleteDialogForm(requireDeleteDialog(), LINE_TITLE)
    expect(filledLines(wrapper)).toHaveLength(4)
  })

  it('保存してある行を消したあとに足した行は、位置がずれても、窓を出さずに消える', async () => {
    const { wrapper } = await mountTransferPage()
    await goBack(wrapper, 5)
    await enterLine(wrapper, 0, '摘要')
    await press('Backspace', { metaKey: true })
    await confirmDelete()
    expect(filledLines(wrapper)).toHaveLength(2)
    await addLineToRent(wrapper, 2)
    expect(filledLines(wrapper)).toHaveLength(3)

    await press('Backspace', { metaKey: true })

    expect(openNoticeDialog()).toBeNull()
    expect(filledLines(wrapper)).toHaveLength(2)
  })

  // 家賃の伝票の3行目は「貸方 現金 3300、摘要なし」（保存してある行）。いちばん下の空の行（4行目）に、貸方 現金 3300 の行を足す（まだ保存しない）
  async function addCashCreditToRent(wrapper: VueWrapper, text: string): Promise<void> {
    await enterLine(wrapper, 3, '借方科目')
    await typeLine(null, { account: '現金', amount: '3300' }, text)
  }

  it('保存してある行と同じ中身の行を足してから、元の行を消すときは、窓を出さずに消える。伝票を離れても帳簿は変わらない', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await goBack(wrapper, 5)
    const before = await savedText(store, storage, folder)
    await addCashCreditToRent(wrapper, '')
    expect(filledLines(wrapper)).toHaveLength(4)
    await enterLine(wrapper, 2, '摘要')

    await press('Backspace', { metaKey: true })

    expect(openNoticeDialog()).toBeNull()
    expect(filledLines(wrapper)).toHaveLength(3)
    await leaveSlip(wrapper)
    expect(await savedText(store, storage, folder)).toBe(before)
    expect((await readYear(storage, folder)).history).toEqual([])
    expect(store.canUndo.value).toBe(false)
  })

  it('摘要の違う行を足してから、保存してある行を消すときは、伝票が変わるので窓が出る', async () => {
    const { wrapper } = await mountTransferPage()
    await goBack(wrapper, 5)
    await addCashCreditToRent(wrapper, '架空の別の摘要')
    await enterLine(wrapper, 2, '摘要')

    await press('Backspace', { metaKey: true })

    expectDeleteDialogForm(requireDeleteDialog(), LINE_TITLE)
    expect(filledLines(wrapper)).toHaveLength(4)
  })

  // 家賃の伝票で、同じ中身の行を足してから3行目（保存してある行）を消す（窓は出ない）。フォーカスは、同じ位置に残った行へ移る
  async function replaceRentCashLine(wrapper: VueWrapper): Promise<void> {
    await goBack(wrapper, 5)
    await addCashCreditToRent(wrapper, '')
    await enterLine(wrapper, 2, '摘要')
    await press('Backspace', { metaKey: true })
    expect(openNoticeDialog()).toBeNull()
    expect(filledLines(wrapper)).toHaveLength(3)
  }

  it('同じ中身の行に置き換えたあと、残った行を続けて消すときは窓が出る。「削除」のあと離れると、訂正として履歴に1件残る', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await replaceRentCashLine(wrapper)

    await press('Backspace', { metaKey: true })
    expectDeleteDialogForm(requireDeleteDialog(), LINE_TITLE)
    expect(filledLines(wrapper)).toHaveLength(3)
    await confirmDelete()
    await leaveSlip(wrapper)
    await settle(store)

    const saved = await readYear(storage, folder)
    expect(linesOf(saved, RENT_ID)).toEqual(['家賃', '文房具'])
    expect(historyOf(saved)).toEqual(['edit/input'])
  })

  it('同じ中身の行に置き換えたあと、残った行を続けて消す窓で「やめる」を選ぶと、離れても帳簿は変わらない', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    const before = await savedText(store, storage, folder)
    await replaceRentCashLine(wrapper)

    await press('Backspace', { metaKey: true })
    await cancelDelete()
    await leaveSlip(wrapper)

    expect(filledLines(wrapper)).toHaveLength(3)
    expect(await savedText(store, storage, folder)).toBe(before)
    expect((await readYear(storage, folder)).history).toEqual([])
    expect(store.canUndo.value).toBe(false)
  })

  it('行が1つだけの伝票では、窓を出さず、行も伝票も消えない', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await goBack(wrapper, 4)
    const before = await savedText(store, storage, folder)
    await enterLine(wrapper, 0, '摘要')

    await press('Backspace', { metaKey: true })
    await leaveSlip(wrapper)

    expect(openNoticeDialog()).toBeNull()
    expect(filledLines(wrapper)[0][6]).toBe('見本商店')
    expect(await savedText(store, storage, folder)).toBe(before)
  })

  it('まだ帳簿に入っていない新しい伝票の行は、窓を出さずにすぐ消える', async () => {
    const { wrapper } = await mountTransferPage()
    await enterDate(wrapper)
    await typeAndTab('7/31')
    await typeLine({ account: '消耗品費', amount: '1000' }, null, '架空の一行目')
    await press('Tab')
    await typeLine(null, { account: '現金', amount: '1000' }, '架空の二行目')

    await press('Backspace', { metaKey: true })

    expect(openNoticeDialog()).toBeNull()
    expect(filledLines(wrapper).map((line) => line[6])).toEqual(['架空の一行目'])
  })
})

describe('日付の無い決算整理の入力途中の伝票（帳簿に入ったあと入力途中に戻った伝票）の行を消すとき', () => {
  // 入力から作り直すと日付が12月31日になるので、出したときの入力のままなら、離れても保存しない（保存形式.md 4.3）
  const CLOSING_DRAFT_ID = 'v_aaaaaaaaaaa9'

  // 見本の帳簿に、日付が null で貸借の合わない、決算整理の入力途中の伝票（番号9、2行）を足す。全期間の並びのいちばん最後に出る
  function withClosingDraft(year: YearFile): YearFile {
    const rent = year.vouchers.find((voucher) => voucher.id === RENT_ID)
    if (rent === undefined || rent.draft) throw new Error('家賃の伝票がない')
    const [, supplies, cash] = rent.lines
    if (cash.credit === null) throw new Error('家賃の伝票の3行目に貸方がない')
    const draft: Voucher = {
      ...rent,
      id: CLOSING_DRAFT_ID,
      no: 9,
      date: null,
      closing: true,
      draft: true,
      lines: [
        { ...supplies, text: '架空の決算の行' },
        { ...cash, credit: { ...cash.credit, amount: 3000 } },
      ],
    }
    return { ...year, lastVoucherNo: 9, vouchers: [...year.vouchers, draft] }
  }

  async function mountClosingDraft() {
    const mounted = await mountTransferPage({ editYear: withClosingDraft })
    await goBack(mounted.wrapper, 1)
    expect(filledLines(mounted.wrapper).map((line) => line[6])).toEqual(['架空の決算の行', ''])
    return mounted
  }

  it('最後の行と同じ中身の行を足してから、元の行を消すときは、窓を出さずに消える。伝票を離れても帳簿は変わらない', async () => {
    const { wrapper, store, storage, folder } = await mountClosingDraft()
    const before = await savedText(store, storage, folder)
    await enterLine(wrapper, 2, '借方科目')
    await typeLine(null, { account: '現金', amount: '3000' }, '')
    expect(filledLines(wrapper)).toHaveLength(3)
    await enterLine(wrapper, 1, '摘要')

    await press('Backspace', { metaKey: true })

    expect(openNoticeDialog()).toBeNull()
    expect(filledLines(wrapper)).toHaveLength(2)
    await leaveSlip(wrapper)
    expect(await savedText(store, storage, folder)).toBe(before)
    expect((await readYear(storage, folder)).history).toEqual([])
    expect(store.canUndo.value).toBe(false)
  })

  it('保存してある行を消すだけのときは窓が出る。「削除」のあと離れると、訂正として履歴に1件残る', async () => {
    const { wrapper, store, storage, folder } = await mountClosingDraft()
    await enterLine(wrapper, 1, '摘要')

    await press('Backspace', { metaKey: true })
    expectDeleteDialogForm(requireDeleteDialog(), LINE_TITLE)
    await confirmDelete()
    await leaveSlip(wrapper)
    await settle(store)

    const saved = await readYear(storage, folder)
    expect(linesOf(saved, CLOSING_DRAFT_ID)).toEqual(['架空の決算の行'])
    expect(historyOf(saved)).toEqual(['edit/input'])
  })
})

describe('窓を出したまま帳簿を開き直したとき', () => {
  it('伝票の「削除」の窓は消え、伝票は消えていない', async () => {
    const { wrapper, store, storage, folder, session } = await mountTransferPage()
    await goBack(wrapper, 4)
    const before = await savedText(store, storage, folder)
    await click(pageButton(wrapper, '削除'))
    requireDeleteDialog()

    await session.openBook(folder)
    await flushPromises()

    expect(openNoticeDialog()).toBeNull()
    expect(await savedText(store, storage, folder)).toBe(before)
  })

  it('行の削除の窓は消え、行は消えていない', async () => {
    const { wrapper, store, storage, folder, session } = await mountTransferPage()
    await goBack(wrapper, 5)
    const before = await savedText(store, storage, folder)
    await enterLine(wrapper, 1, '摘要')
    await press('Backspace', { metaKey: true })
    requireDeleteDialog()

    await session.openBook(folder)
    await flushPromises()

    expect(openNoticeDialog()).toBeNull()
    expect(await savedText(store, storage, folder)).toBe(before)
    expect(linesOf(store.year.value as YearFile, RENT_ID)).toHaveLength(3)
  })
})
