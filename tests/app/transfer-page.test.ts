// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bookmark, OfficeFile, Voucher, YearFile } from '@core/model'
import { ACCOUNT, SUB_ACCOUNT } from '../fixtures/sampleBook'
import type { ComposingKind } from './cashbookInput'
import { activeField, activeFieldName, alertTexts, candidateTexts, clickRow, press, pressComposing, rowContaining, settle, typeAndTab, typeText } from './cashbookInput'
import { confirmDelete } from './deleteConfirm'
import { click, clickableByName, compact, firstMissingInOrder, tabs, textOf } from './mountApp'
import { storageWithOpenRequests } from './support'
import { closeSampleYear, readOffice, readYear } from './transferLedger'
import {
  choosePeriod,
  createExitRequests,
  differenceElements,
  differenceMessage,
  differenceTexts,
  elementsWithText,
  enterDate,
  enterLine,
  filledLines,
  hasSlipField,
  isAutoFilled,
  isDisabled,
  isSlipRed,
  leaveSlip,
  lineCell,
  lineTexts,
  mountTransferPage,
  openPage,
  pageButton,
  periodText,
  slip,
  slipCount,
  slipField,
  slipLines,
  totalsOf,
  typeLine,
  typeSimpleSlip,
  voucherByText,
} from './transferPage'

enableAutoUnmount(afterEach)

// 要件定義.md 4章・5.4、docs/design/Furikae.dc.html。計算は core、保存と履歴は store のテストで確かめ、
// ここでは、振替伝票の画面からキーと押す操作で入れたときに、それらがつながって動くことを確かめる。
//
// 見本の帳簿で、この画面に出る伝票（並び順）:
//   2/29 no2 家賃（3行）/ 5/10 no6 見本商店（取り込み）/ 6/1 入力途中の見本 / 12/31 no7 按分 / 12/31 no8 減価償却（どちらも決算整理）
// 出納帳（no1）とカード（no4・no5）の伝票は出ない。

const RENT_ID = 'v_7m3x9c2v5n1k'
const CASH_LINE = { account: '現金', amount: '1000' }
const SUPPLIES_LINE = { account: '消耗品費', amount: '1000' }

const historyOf = (year: YearFile): string[] => year.history.map((entry) => `${entry.action}/${entry.cause}`)

// 新しい伝票から、前の伝票を count 回押す
async function goBack(wrapper: VueWrapper, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) await click(pageButton(wrapper, '前の伝票'))
}

// 表の下の、「借方合計」と「貸方合計」を並べた段（2つの合計を含む、いちばん内側の要素）
function totalsRow(wrapper: VueWrapper): Element {
  const hasTotals = (element: Element): boolean => {
    const text = compact(element.textContent ?? '')
    return text.includes('借方合計') && text.includes('貸方合計')
  }
  const found = Array.from(slip(wrapper).querySelectorAll('*')).filter((element) => hasTotals(element) && !Array.from(element.children).some(hasTotals))
  if (found.length !== 1) throw new Error(`合計の段が${found.length}個ある（1個のはず）`)
  return found[0]
}

// a が b より前にあり、b を含まないか
function isBefore(a: Element, b: Element): boolean {
  return !a.contains(b) && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
}

// 欄の下に出ている理由のうち、差額の文を除いたもの
function fieldAlertTexts(wrapper: VueWrapper): string[] {
  return alertTexts(wrapper).filter((text) => !text.startsWith('差額'))
}

// 日本語入力がオンのまま、いま入力している欄に文字を打つ（変換中。まだ確定しない）
async function startComposing(text: string): Promise<void> {
  const input = activeField()
  input.dispatchEvent(new Event('compositionstart', { bubbles: true }))
  input.value = text
  input.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, isComposing: true }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  await flushPromises()
}

// 変換を return で確定する。変換の終わりのあとに、変換中の印（keyCode 229）の付いた return が届く
async function confirmComposing(text: string): Promise<void> {
  const input = activeField()
  input.value = text
  input.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, isComposing: true }))
  input.dispatchEvent(Object.defineProperty(new Event('compositionend', { bubbles: true }), 'data', { value: text }))
  await flushPromises()
  await pressComposing('Enter', 'keyCode229')
}

describe('画面を開いたとき', () => {
  it('メニューから開くと、空の新しい伝票が出て、出納帳とカードの伝票を除いた枚数が出る', async () => {
    const { wrapper } = await mountTransferPage()

    expect(textOf(wrapper.get('main').get('h1'))).toBe('振替伝票')
    expect(slipField(wrapper, '日付').value).toBe('')
    expect(filledLines(wrapper)).toEqual([])
    expect(slipCount(wrapper)).toBe('全期間の伝票新規/5')
  })

  it('新規伝票・複製・削除は、合計の段とは別の、伝票のいちばん下の段に並び、キーの札は名前の前に出す。「ブックマークを追加」は画面の上に出す', async () => {
    const { wrapper } = await mountTransferPage()

    const names = wrapper.get('main').findAll('button').map((button) => button.attributes('aria-label') ?? textOf(button))
    const first = names.indexOf('ブックマークを追加')
    expect(names.slice(first, first + 2)).toEqual(['ブックマークを追加', '前の伝票'])
    // 上の段に合計、いちばん下の段にボタン（Issue 旧#72 の11）
    const totals = totalsRow(wrapper)
    expect(compact(totals.textContent ?? '')).toBe('借方合計0貸方合計0')
    for (const name of ['新規伝票', '複製', '削除'] as const) expect(isBefore(totals, pageButton(wrapper, name).element)).toBe(true)
    expect(compact(slip(wrapper).textContent ?? '')).toMatch(/借方合計0貸方合計0⌘N新規伝票⌘D複製削除$/)
  })

  it('差額の文は、合計の段とボタンの段の間に出て、出ても合計の段の中身は変わらない', async () => {
    const { wrapper } = await mountTransferPage()

    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '800', text: '架空の文具' })

    const totals = totalsRow(wrapper)
    expect(compact(totals.textContent ?? '')).toBe('借方合計1,000貸方合計800')
    const [difference] = differenceElements(wrapper)
    expect(differenceTexts(wrapper)).toEqual([differenceMessage('200')])
    expect(isBefore(totals, difference)).toBe(true)
    for (const name of ['新規伝票', '複製', '削除'] as const) expect(isBefore(difference, pageButton(wrapper, name).element)).toBe(true)
  })

  it('画面の下のキーの案内は「tab 次の項目」と「金額の欄で tab 差額が自動で入る」と、日付の欄のキー', async () => {
    const { wrapper } = await mountTransferPage()

    const text = textOf(wrapper.get('main'))
    expect(firstMissingInOrder(text, ['tab 次の項目', '金額の欄で tab 差額が自動で入る', '日付の欄で', '+ 翌日 - 前日'])).toBeNull()
    for (const old of ['勘定科目が空なら借方', '金額が空のまま', '紫の数字', '登録して新しい伝票へ']) expect(text).not.toContain(compact(old))
  })

  it('日付の欄が無い決算整理の伝票では、日付の欄のキーの案内を出さない', async () => {
    const { wrapper } = await mountTransferPage()
    await choosePeriod(wrapper, '決算整理')

    const text = textOf(wrapper.get('main'))
    expect(text).toContain(compact('tab 次の項目'))
    expect(text).not.toContain(compact('日付の欄で'))
  })

  it('何も入れずに離れても、伝票は保存されず、枚数も変わらない', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await enterDate(wrapper)

    await click(pageButton(wrapper, '新規伝票'))
    expect(slipCount(wrapper)).toBe('全期間の伝票新規/5')
    await openPage(wrapper, '出納帳')
    await settle(store)

    expect((await readYear(storage, folder)).vouchers).toHaveLength(8)
  })
})

describe('前後の伝票と枚数', () => {
  it('前の伝票・次の伝票で、振替・取り込み・入力途中・按分・減価償却の伝票を並び順にたどる', async () => {
    const { wrapper } = await mountTransferPage()
    const seen: string[] = []
    for (let index = 0; index < 5; index += 1) {
      await goBack(wrapper, 1)
      seen.push(`${slipCount(wrapper)} ${filledLines(wrapper)[0][6]}`)
    }

    expect(seen).toEqual([
      '全期間の伝票5/5 ノートパソコン',
      '全期間の伝票4/5 家賃の家事分',
      '全期間の伝票3/5 入力途中の見本',
      '全期間の伝票2/5 見本商店',
      '全期間の伝票1/5 家賃',
    ])

    await click(pageButton(wrapper, '次の伝票'))
    expect(slipCount(wrapper)).toBe('全期間の伝票2/5')
    expect(elementsWithText(slip(wrapper), '番号 6')).toHaveLength(1)
  })

  it('月と決算整理では、その期間の伝票だけを数える', async () => {
    const { wrapper } = await mountTransferPage()

    await choosePeriod(wrapper, '2月')
    expect(slipCount(wrapper)).toBe('2月の伝票新規/1')
    await goBack(wrapper, 1)
    expect(slipCount(wrapper)).toBe('2月の伝票1/1')

    await choosePeriod(wrapper, '決算整理')
    expect(periodText(wrapper)).toBe('期間：決算整理')
    expect(slipCount(wrapper)).toBe('決算整理の伝票新規/2')
    await goBack(wrapper, 2)
    expect(slipCount(wrapper)).toBe('決算整理の伝票1/2')
  })
})

describe('貸借が合うまでの入力途中', () => {
  it('合わない伝票は番号が付かず帳票の計算に入らない。合わせて離れると、番号が付いて計算に入る', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    const ALL = { type: 'all' } as const
    const before = totalsOf(await readYear(storage, folder), ALL, ACCOUNT.supplies)

    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '800', text: '架空の文具' })
    await leaveSlip(wrapper)
    await settle(store)

    const draft = await readYear(storage, folder)
    expect(voucherByText(draft, '架空の文具')).toMatchObject({ kind: 'transfer', date: '2024-07-31', draft: true, no: null })
    expect(totalsOf(draft, ALL, ACCOUNT.supplies)).toEqual(before)

    await enterLine(wrapper, 0, '貸方金額')
    await typeText('1000')
    await leaveSlip(wrapper)
    await settle(store)

    const confirmed = await readYear(storage, folder)
    expect(confirmed.vouchers).toHaveLength(9)
    expect(voucherByText(confirmed, '架空の文具')).toMatchObject({ kind: 'transfer', date: '2024-07-31', draft: false, no: 9 })
    expect(totalsOf(confirmed, ALL, ACCOUNT.supplies)).toEqual({ ...before, debitTotal: before.debitTotal + 1000 })
  })
})

describe('合計と差額', () => {
  it.each([
    ['借方が多い', { debit: '2000', credit: '1000' }, ['借方合計2,000', '貸方合計1,000']],
    ['貸方が多い', { debit: '1000', credit: '2000' }, ['借方合計1,000', '貸方合計2,000']],
  ])('両方に金額があって%sとき、差額を符号なしで、赤文字で出す', async (_label, amounts, totals) => {
    const { wrapper } = await mountTransferPage()

    // 貸方金額の欄を離れて、摘要の欄にいる
    await typeSimpleSlip(wrapper, { date: '7/31', ...amounts, text: '架空の文具' })

    expect(firstMissingInOrder(compact(slip(wrapper).textContent ?? ''), totals)).toBeNull()
    expect(differenceTexts(wrapper)).toEqual([differenceMessage('1,000')])
    // 欄の下の赤い理由と同じ文字（base.css の .error-text）
    expect(differenceElements(wrapper)[0].closest('.error-text')).not.toBeNull()
  })

  it('金額を1つも入れていないときと、両方に金額があって合っているときは、差額を出さない（「差額 0」も出さない）', async () => {
    const { wrapper } = await mountTransferPage()
    expect(differenceTexts(wrapper)).toEqual([])

    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text: '架空の文具' })

    expect(compact(totalsRow(wrapper).textContent ?? '')).toBe('借方合計1,000貸方合計1,000')
    expect(differenceTexts(wrapper)).toEqual([])
  })

  it('片方だけに金額がある間は出さない。2つ目の金額は、打っている間は出さず、欄を離れると出す。一度出たら、直している間も出したままにし、合うと消す', async () => {
    const { wrapper } = await mountTransferPage()
    await enterLine(wrapper, 0, '借方科目')
    await typeAndTab('消耗')
    await typeAndTab('1000')

    // 借方金額だけを入れて、貸方科目の欄へ進んだ
    expect(activeFieldName()).toBe('貸方科目')
    expect(differenceTexts(wrapper)).toEqual([])

    // 貸方科目を選び、空の貸方金額で tab を押すと、差額が入って合う
    await typeAndTab('現金')
    expect(activeFieldName()).toBe('貸方金額')
    await press('Tab')
    expect(lineTexts(slipLines(wrapper)[0])[5]).toBe('1000')
    expect(differenceTexts(wrapper)).toEqual([])

    // 貸方金額を打ち直している間
    await enterLine(wrapper, 0, '貸方金額')
    await typeText('5')
    expect(differenceTexts(wrapper)).toEqual([])
    await typeText('500')
    expect(differenceTexts(wrapper)).toEqual([])

    // 欄を離れる
    await press('Tab')
    expect(differenceTexts(wrapper)).toEqual([differenceMessage('500')])

    // 直している間も、今の差額を出したままにする
    await enterLine(wrapper, 0, '貸方金額')
    expect(differenceTexts(wrapper)).toEqual([differenceMessage('500')])
    await typeText('700')
    expect(differenceTexts(wrapper)).toEqual([differenceMessage('300')])

    await typeText('1000')
    expect(differenceTexts(wrapper)).toEqual([])
  })

  it('片方だけに金額があるまま「新規伝票」を押すと、差額を赤文字で出す。同じ文を、もう一度は出さない', async () => {
    const { wrapper } = await mountTransferPage()
    await enterDate(wrapper)
    await typeAndTab('7/31')
    await typeAndTab('消耗')
    await typeText('1000')
    expect(differenceTexts(wrapper)).toEqual([])

    await click(pageButton(wrapper, '新規伝票'))

    expect(differenceTexts(wrapper)).toEqual([differenceMessage('1,000')])
    expect(compact(slip(wrapper).textContent ?? '').split('借方と貸方の合計を合わせてください')).toHaveLength(2)
  })

  it('片方だけに金額があるまま伝票を離れると、差額を赤文字で出す。同じ文を、もう一度は出さない', async () => {
    const { wrapper } = await mountTransferPage()
    await enterDate(wrapper)
    await typeAndTab('7/31')
    await typeAndTab('消耗')
    await typeText('1000')

    await leaveSlip(wrapper)

    expect(differenceTexts(wrapper)).toEqual([differenceMessage('1,000')])
    expect(compact(slip(wrapper).textContent ?? '').split('借方と貸方の合計を合わせてください')).toHaveLength(2)
  })

  it('別の伝票に替えると、差額の文は残らない', async () => {
    const { wrapper } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '800', text: '架空の文具' })
    expect(differenceTexts(wrapper)).toEqual([differenceMessage('200')])

    await click(pageButton(wrapper, '削除'))

    expect(filledLines(wrapper)).toEqual([])
    expect(differenceTexts(wrapper)).toEqual([])
  })

  it('差額を出した伝票を消して出した新しい伝票では、片方だけに金額を入れても差額を出さない', async () => {
    const { wrapper } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '800', text: '架空の文具' })
    expect(differenceTexts(wrapper)).toEqual([differenceMessage('200')])
    await click(pageButton(wrapper, '削除'))

    await enterDate(wrapper)
    await typeAndTab('7/31')
    await typeAndTab('消耗')
    await typeAndTab('1000')

    expect(differenceTexts(wrapper)).toEqual([])
  })
})

describe('入力途中の伝票の見せ方', () => {
  const UNBALANCED = '借方と貸方の合計を合わせてください'

  it('入力している間は赤くせず、離れると赤くなって理由が出る。同じ伝票にまた入ると、赤が消え、差額の文は出たままになる', async () => {
    const { wrapper } = await mountTransferPage()
    await enterDate(wrapper)
    await typeAndTab('7/31')
    await typeLine({ account: '消耗品費', amount: '' }, { account: '現金', amount: '800' }, '架空の文具')

    expect(isSlipRed(wrapper)).toBe(false)
    expect(alertTexts(wrapper)).toEqual([])
    expect(textOf(wrapper.get('main'))).not.toContain(UNBALANCED)

    await leaveSlip(wrapper)

    expect(isSlipRed(wrapper)).toBe(true)
    const reasons = Array.from(slipLines(wrapper)[0].querySelectorAll('[role="alert"]')).map((alert) => compact(alert.textContent ?? ''))
    expect(reasons).toEqual(['金額を入れてください'])
    expect(differenceTexts(wrapper)).toEqual([differenceMessage('800')])
    expect(compact(slip(wrapper).textContent ?? '').split(UNBALANCED)).toHaveLength(2)

    await enterLine(wrapper, 0, '借方金額')

    expect(isSlipRed(wrapper)).toBe(false)
    expect(fieldAlertTexts(wrapper)).toEqual([])
    // 一度出た差額は、金額を直している間も出したままにする（Issue 旧#72 の12）
    expect(differenceTexts(wrapper)).toEqual([differenceMessage('800')])
  })

  it('貸借が合っていて日付だけが無いときは、日付の理由だけを出し、合計を合わせる文は出さない', async () => {
    const { wrapper } = await mountTransferPage()
    await enterLine(wrapper, 0, '借方科目')
    await typeLine(SUPPLIES_LINE, CASH_LINE, '架空の文具')
    expect(differenceTexts(wrapper)).toEqual([])

    await leaveSlip(wrapper)

    expect(isSlipRed(wrapper)).toBe(true)
    expect(differenceTexts(wrapper)).toEqual([])
    expect(alertTexts(wrapper)).toEqual(['日付を入れてください'])
  })

  it('摘要だけの行は、借方科目を入れるように出す', async () => {
    const { wrapper } = await mountTransferPage()
    await enterDate(wrapper)
    await typeAndTab('7/31')
    await typeLine(null, null, '架空の摘要だけ')

    await leaveSlip(wrapper)

    expect(compact(slipLines(wrapper)[0].textContent ?? '')).toContain('借方科目を入れてください')
  })

  it('勘定科目の無い金額は、その側の勘定科目を入れるように出す', async () => {
    const { wrapper } = await mountTransferPage()
    await enterDate(wrapper)
    await typeAndTab('7/31')
    await typeLine(SUPPLIES_LINE, null, '架空の文具')
    await enterLine(wrapper, 0, '貸方金額')
    await typeText('1000')

    await leaveSlip(wrapper)

    expect(compact(slipLines(wrapper)[0].textContent ?? '')).toContain('貸方科目を入れてください')
  })

  it('読めない日付と金額は、欄を離れると、出納帳と同じ文で理由を出す', async () => {
    const { wrapper } = await mountTransferPage()
    await enterDate(wrapper)
    await typeAndTab('2/30')
    expect(alertTexts(wrapper)).toEqual(['2月30日はありません。日付を修正してください。'])

    await typeAndTab('消耗品費')
    await typeAndTab('1a')
    expect(alertTexts(wrapper)).toContain('金額は数字で入れてください')
    expect(isSlipRed(wrapper)).toBe(false)
  })
})

// 先頭が式の記号の摘要は、必要な欄が空のときと同じく入力途中になり、その行の摘要の欄の下に理由が出る（要件定義.md 4章・5.4、Issue 旧#35）。
// 帳簿にある記号の摘要は変えず、出しただけでは赤くしない。その伝票を次に修正するときに理由を出す。
describe('先頭が式の記号の摘要', () => {
  // 伝票の行の、理由の文言と、出している表の列（gridColumn の始まり）
  function lineAlerts(wrapper: VueWrapper, lineIndex: number): { message: string; column: string }[] {
    return Array.from(slipLines(wrapper)[lineIndex].querySelectorAll<HTMLElement>('[role="alert"]')).map((alert) => ({
      message: compact(alert.textContent ?? ''),
      column: alert.style.gridColumn.split('/')[0].trim(),
    }))
  }

  // 家賃の伝票（2/29 no2）の1行目の摘要を、先頭が記号の摘要にした帳簿（前からある帳簿）
  const withSymbolRent = (year: YearFile): YearFile => ({
    ...year,
    vouchers: year.vouchers.map((voucher) =>
      voucher.id === RENT_ID ? ({ ...voucher, lines: voucher.lines.map((line, index) => (index === 0 ? { ...line, text: '-架空の家賃' } : line)) } as Voucher) : voucher,
    ),
  })

  it.each([
    ['＋', '＋架空の追加分'],
    ['=', '=架空の売上分'],
    ['－', '－振込手数料'],
  ])('先頭が「%s」の摘要の伝票は、貸借が合っていても、離れると番号の無い入力途中で保存され、赤くなり、摘要の欄の下に理由が出る', async (symbol, text) => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text })

    await leaveSlip(wrapper)
    await settle(store)

    expect(voucherByText(await readYear(storage, folder), text)).toMatchObject({ kind: 'transfer', date: '2024-07-31', draft: true, no: null })
    expect(isSlipRed(wrapper)).toBe(true)
    expect(lineAlerts(wrapper, 0)).toEqual([{ message: `摘要の先頭に「${symbol}」は使えません`, column: '7' }])
    // 貸借は合っているので、合計を合わせる文は付けない
    expect(compact(slip(wrapper).textContent ?? '')).not.toContain('合計を合わせてください')
  })

  it('入力している最中は赤くせず、摘要の欄を離れると理由が出る', async () => {
    const { wrapper } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text: '−架空の摘要' })

    expect(alertTexts(wrapper)).toEqual([])

    await enterLine(wrapper, 0, '借方金額')

    expect(alertTexts(wrapper)).toEqual(['摘要の先頭に「−」は使えません'])
    expect(isSlipRed(wrapper)).toBe(false)
  })

  it.each([
    ['先頭の @', '@架空の店名'],
    ['2文字目より後の −', 'a−b'],
    ['2文字目の -', '文-具'],
  ])('%sの摘要の伝票は、番号の付いた確定した伝票になり、理由は出ない', async (_label, text) => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text })

    await leaveSlip(wrapper)
    await settle(store)

    expect(voucherByText(await readYear(storage, folder), text)).toMatchObject({ draft: false, no: 9 })
    expect(isSlipRed(wrapper)).toBe(false)
    expect(alertTexts(wrapper)).toEqual([])
  })

  it('帳簿にある記号の摘要の確定した伝票は、出しても赤くならず理由も出ない。押して何も変えずに離れても、帳簿は変わらない', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage({ editYear: withSymbolRent })
    const before = await readYear(storage, folder)

    await goBack(wrapper, 5)

    expect(filledLines(wrapper)[0][6]).toBe('-架空の家賃')
    expect(isSlipRed(wrapper)).toBe(false)
    expect(alertTexts(wrapper)).toEqual([])

    await enterLine(wrapper, 0, '摘要')
    await leaveSlip(wrapper)
    await settle(store)

    expect(isSlipRed(wrapper)).toBe(false)
    expect(alertTexts(wrapper)).toEqual([])
    expect(await readYear(storage, folder)).toEqual(before)
    expect(store.canUndo.value).toBe(false)
  })

  it('帳簿にある記号の摘要の確定した伝票は、何も変えずに摘要の欄から同じ伝票の別の欄へ移っても、理由が出ない', async () => {
    const { wrapper } = await mountTransferPage({ editYear: withSymbolRent })
    await goBack(wrapper, 5)
    await enterLine(wrapper, 0, '摘要')

    await enterLine(wrapper, 0, '借方金額')

    expect(lineAlerts(wrapper, 0)).toEqual([])
    expect(alertTexts(wrapper)).toEqual([])
    expect(isSlipRed(wrapper)).toBe(false)
  })

  it('帳簿にある記号の摘要の確定した伝票でも、摘要の欄を離れたあとに金額を変えると、伝票を離れる前にその摘要の欄の下に理由が出る', async () => {
    const { wrapper } = await mountTransferPage({ editYear: withSymbolRent })
    await goBack(wrapper, 5)
    await enterLine(wrapper, 0, '摘要')
    await enterLine(wrapper, 0, '借方金額')

    await typeText('12345')

    expect(lineAlerts(wrapper, 0)).toEqual([{ message: '摘要の先頭に「-」は使えません', column: '7' }])
    expect(isSlipRed(wrapper)).toBe(false)
  })

  it('帳簿にある記号の摘要の確定した伝票で、摘要の欄から tab で次の行へ移っても理由は出ず、その行の摘要を変えると、伝票を離れる前に1行目の摘要の欄の下に理由が出る', async () => {
    const { wrapper } = await mountTransferPage({ editYear: withSymbolRent })
    await goBack(wrapper, 5)
    await enterLine(wrapper, 0, '摘要')

    await press('Tab')

    expect(lineAlerts(wrapper, 0)).toEqual([])

    await enterLine(wrapper, 1, '摘要')
    await typeText('架空の文房具')

    expect(lineAlerts(wrapper, 0)).toEqual([{ message: '摘要の先頭に「-」は使えません', column: '7' }])
    expect(isSlipRed(wrapper)).toBe(false)
  })

  it('入力途中として保存してある記号の摘要の伝票は、何も変えずに摘要の欄から同じ伝票の別の欄へ移ると、理由が出る', async () => {
    const { wrapper, store } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text: '－架空の摘要' })
    await leaveSlip(wrapper)
    await settle(store)

    await enterLine(wrapper, 0, '摘要')
    await enterLine(wrapper, 0, '借方金額')

    expect(lineAlerts(wrapper, 0)).toEqual([{ message: '摘要の先頭に「－」は使えません', column: '7' }])
  })

  it('帳簿にある記号の摘要の伝票の金額を、同じ額のまま「,」を付けて打ち直して離れても、入力途中に戻らず、帳簿も履歴も変わらない', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage({ editYear: withSymbolRent })
    const before = await readYear(storage, folder)
    const amount = before.vouchers.find((voucher) => voucher.id === RENT_ID)?.lines[0].debit?.amount
    if (amount === undefined || amount === null || amount < 1000) throw new Error('「,」を付けられる金額が、1行目の借方に無い')
    await goBack(wrapper, 5)

    await enterLine(wrapper, 0, '借方金額')
    await typeText(amount.toLocaleString('en-US'))
    await leaveSlip(wrapper)
    await settle(store)

    expect(await readYear(storage, folder)).toEqual(before)
    expect(store.canUndo.value).toBe(false)
    expect(isSlipRed(wrapper)).toBe(false)
    expect(alertTexts(wrapper)).toEqual([])
  })

  it('帳簿にある記号の摘要の伝票の、ほかの欄を直して離れると、入力途中になり、その摘要の欄の下に理由が出る', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage({ editYear: withSymbolRent })
    await goBack(wrapper, 5)

    await enterLine(wrapper, 1, '摘要')
    await typeText('架空の文房具')
    await leaveSlip(wrapper)
    await settle(store)

    expect((await readYear(storage, folder)).vouchers.find((voucher) => voucher.id === RENT_ID)).toMatchObject({ draft: true })
    expect(isSlipRed(wrapper)).toBe(true)
    expect(lineAlerts(wrapper, 0)).toEqual([{ message: '摘要の先頭に「-」は使えません', column: '7' }])
  })
})

describe('訂正・削除・取り消し', () => {
  it('訂正・削除・command + Z・shift + command + Z が、履歴に1件ずつ残る', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await goBack(wrapper, 4)
    await enterLine(wrapper, 0, '摘要')
    await typeText('架空の訂正')
    await leaveSlip(wrapper)
    await settle(store)
    expect(historyOf(await readYear(storage, folder))).toEqual(['edit/input'])

    await click(pageButton(wrapper, '削除'))
    // 帳簿に入った伝票なので、確認の窓が出る（Issue 旧#30）
    await confirmDelete()
    await settle(store)
    const deleted = await readYear(storage, folder)
    expect(voucherByText(deleted, '架空の訂正')).toBeUndefined()
    expect(deleted.vouchers).toHaveLength(7)
    expect(historyOf(deleted)).toEqual(['edit/input', 'delete/input'])
    expect(slipCount(wrapper)).toMatch(/^全期間の伝票.+\/4$/)

    const undo = await press('z', { metaKey: true })
    await settle(store)
    const undone = await readYear(storage, folder)
    expect(undo.defaultPrevented).toBe(true)
    expect(voucherByText(undone, '架空の訂正')).toMatchObject({ kind: 'import', no: 6, draft: false })
    expect(historyOf(undone)).toEqual(['edit/input', 'delete/input', 'restore/undo'])
    expect(slipCount(wrapper)).toMatch(/^全期間の伝票.+\/5$/)

    const redo = await press('Z', { metaKey: true, shiftKey: true })
    await settle(store)
    const redone = await readYear(storage, folder)
    expect(redo.defaultPrevented).toBe(true)
    expect(voucherByText(redone, '架空の訂正')).toBeUndefined()
    expect(historyOf(redone)).toEqual(['edit/input', 'delete/input', 'restore/undo', 'delete/redo'])
  })

  it('まだ保存していない変更があるときの command + Z は、その変更だけを捨てる', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    const before = (await readYear(storage, folder)).vouchers
    await goBack(wrapper, 4)
    await enterLine(wrapper, 0, '摘要')
    await typeText('架空の捨てる変更')

    await press('z', { metaKey: true })
    await leaveSlip(wrapper)
    await settle(store)

    expect(filledLines(wrapper)[0][6]).toBe('見本商店')
    expect((await readYear(storage, folder)).vouchers).toEqual(before)
  })
})

describe('行の削除', () => {
  it('command + delete で、入力している行だけが消え、伝票は残る', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await goBack(wrapper, 5)
    await enterLine(wrapper, 1, '摘要')

    const event = await press('Backspace', { metaKey: true })
    expect(event.defaultPrevented).toBe(true)
    // 帳簿に入った伝票の行なので、確認の窓が出る（Issue 旧#30）
    await confirmDelete()
    await leaveSlip(wrapper)
    await settle(store)

    const saved = (await readYear(storage, folder)).vouchers.find((voucher) => voucher.id === RENT_ID)
    expect(saved?.lines.map((line) => [line.debit?.accountName ?? null, line.credit?.accountName ?? null])).toEqual([
      ['地代家賃', '普通預金'],
      [null, '現金'],
    ])
  })

  it('行が1つだけの伝票では、行も伝票も消えない', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    const before = (await readYear(storage, folder)).vouchers
    await goBack(wrapper, 4)
    await enterLine(wrapper, 0, '摘要')

    await press('Backspace', { metaKey: true })
    await leaveSlip(wrapper)
    await settle(store)

    expect(filledLines(wrapper)).toHaveLength(1)
    expect((await readYear(storage, folder)).vouchers).toEqual(before)
  })
})

describe('手で直せない伝票', () => {
  it.each([
    ['減価償却', 1, 'ノートパソコン'],
    ['按分', 2, '家賃の家事分'],
  ])('%sの伝票は中身を見せるだけで、欄が無く、「削除」も押せない。複製はできる', async (_label, backCount, text) => {
    const { wrapper } = await mountTransferPage()
    await goBack(wrapper, backCount)
    const line = slipLines(wrapper)[0]
    expect(lineTexts(line)[6]).toBe(text)

    line.children[0].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await flushPromises()

    expect(slip(wrapper).querySelectorAll('input')).toHaveLength(0)
    expect(isDisabled(pageButton(wrapper, '削除'))).toBe(true)
    expect(isDisabled(pageButton(wrapper, '複製'))).toBe(false)
  })

  it('直せる伝票では「削除」を押せる', async () => {
    const { wrapper } = await mountTransferPage()
    await goBack(wrapper, 4)

    expect(isDisabled(pageButton(wrapper, '削除'))).toBe(false)
  })

  it('確定済みの年度では、どの伝票も見るだけで、削除できない', async () => {
    const { wrapper } = await mountTransferPage({ editYear: closeSampleYear })
    await goBack(wrapper, 4)

    expect(filledLines(wrapper)[0][6]).toBe('見本商店')
    expect(slip(wrapper).querySelectorAll('input')).toHaveLength(0)
    expect(isDisabled(pageButton(wrapper, '削除'))).toBe(true)
  })
})

// ブックマークの一覧の中の、その名前のボタン（「〜を削除」は含めない）。名前の前の数字の印（⌃1）を含む文字を返せるよう、要素を返す
function bookmarkButton(wrapper: VueWrapper, name: string) {
  const found = wrapper
    .get('[aria-label="ブックマーク"]')
    .findAll('button')
    .filter((item) => textOf(item).replace(/^⌃\d+/, '') === compact(name))
  if (found.length !== 1) throw new Error(`ブックマーク「${name}」が${found.length}個ある（1個のはず）`)
  return found[0]
}

// 定型1〜定型10。摘要で見分ける
function withTenBookmarks(office: OfficeFile): OfficeFile {
  const [original] = office.bookmarks
  const bookmarks = Array.from({ length: 10 }, (_, index): Bookmark => {
    const name = `定型${index + 1}`
    return { ...original, id: `b_aaaaaaaaaa${String(index + 1).padStart(2, '0')}`, name, lines: [{ ...original.lines[0], text: `${name}の摘要` }] }
  })
  return { ...office, bookmarks }
}

describe('ブックマークを選ぶ・削除する', () => {
  it('一覧の下の説明文は「選ぶと複製され、日付の入力から始まります。」（1文でも「。」で終える）', async () => {
    const { wrapper } = await mountTransferPage()

    const note = '選ぶと複製され、日付の入力から始まります。'
    expect(wrapper.get('[aria-label="ブックマーク"]').findAll('*').filter((item) => item.text().trim() === note)).not.toHaveLength(0)
  })

  it('control + 数字で、ひな型を複製した新しい伝票ができ、日付から入力が始まる。選んだだけでは保存しない', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await goBack(wrapper, 4)

    const event = await press('1', { ctrlKey: true })
    await settle(store)

    expect(event.defaultPrevented).toBe(true)
    expect(slipCount(wrapper)).toBe('全期間の伝票新規/5')
    expect(activeFieldName()).toBe('日付')
    expect(activeField().value).toBe('')
    expect(filledLines(wrapper)).toEqual([
      ['地代家賃', '', '70000', '普通預金', 'A銀行', '70000', '家賃'],
      ['水道光熱費', '', '', '普通預金', 'A銀行', '', '電気代'],
    ])
    expect((await readYear(storage, folder)).vouchers).toHaveLength(8)
  })

  it('手を入れていないブックマークの伝票は、別のブックマークに入れ替えても、入力途中として残らない', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage({ editOffice: withTenBookmarks })
    const before = (await readYear(storage, folder)).vouchers.length
    await click(bookmarkButton(wrapper, '定型9'))
    await click(bookmarkButton(wrapper, '定型10'))
    await click(pageButton(wrapper, '新規伝票'))
    await settle(store)
    expect(filledLines(wrapper)).toEqual([])
    expect((await readYear(storage, folder)).vouchers).toHaveLength(before)
  })

  it.each([
    ['新規伝票のボタン', async (wrapper: VueWrapper) => click(pageButton(wrapper, '新規伝票'))],
    ['command + N', async () => void (await press('n', { metaKey: true }))],
    ['command + D', async () => void (await press('d', { metaKey: true }))],
    ['ブックマーク', async (wrapper: VueWrapper) => click(bookmarkButton(wrapper, '定型10'))],
    ['control + 1', async () => void (await press('1', { ctrlKey: true }))],
  ])('入力途中の伝票からは、%s で進めない。赤くして理由を出し、最初の直す欄に入る。「削除」で消すと進める', async (_name, go) => {
    const { wrapper } = await mountTransferPage({ editOffice: withTenBookmarks })
    await enterLine(wrapper, 0, '摘要')
    await typeText('架空の途中')
    await go(wrapper)
    expect(filledLines(wrapper)).toEqual([['', '', '', '', '', '', '架空の途中']])
    expect(isSlipRed(wrapper)).toBe(true)
    expect(alertTexts(wrapper)).toContain('日付を入れてください')
    expect(activeFieldName()).toBe('日付')

    await click(pageButton(wrapper, '削除'))
    await go(wrapper)
    expect(isSlipRed(wrapper)).toBe(false)
  })

  it('貸借だけが合わない伝票からも進めず、差額と、合計を合わせる文を出す', async () => {
    const { wrapper } = await mountTransferPage()
    await enterDate(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('消耗')
    await typeAndTab('1000')
    await typeAndTab('現金')
    await typeText('900')
    await press('n', { metaKey: true })
    expect(isSlipRed(wrapper)).toBe(true)
    expect(differenceTexts(wrapper)).toEqual([differenceMessage('100')])
    expect(activeField().value).toBe('900')
  })

  it('数字の印と control + 数字は9個目までで、10個目は印が無く、押して選ぶ', async () => {
    const { wrapper } = await mountTransferPage({ editOffice: withTenBookmarks })
    expect(textOf(bookmarkButton(wrapper, '定型9'))).toBe('⌃9定型9')
    expect(textOf(bookmarkButton(wrapper, '定型10'))).toBe('定型10')

    await press('9', { ctrlKey: true })
    expect(filledLines(wrapper)[0][6]).toBe('定型9の摘要')

    await click(bookmarkButton(wrapper, '定型10'))
    expect(filledLines(wrapper)[0][6]).toBe('定型10の摘要')
    expect(activeFieldName()).toBe('日付')
  })

  it('入力している伝票は、ブックマークを選ぶ前に保存する', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text: '架空の文具' })

    await click(bookmarkButton(wrapper, '家賃の支払い'))
    await settle(store)

    expect(voucherByText(await readYear(storage, folder), '架空の文具')).toMatchObject({ draft: false, no: 9 })
    expect(filledLines(wrapper)[0][6]).toBe('家賃')
  })

  it('行の右の「削除」で消え、command + Z で戻る。伝票は選ばない', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()

    await click(clickableByName(wrapper.get('main'), '家賃の支払いを削除'))
    await settle(store)
    expect((await readOffice(storage, folder)).bookmarks).toEqual([])
    expect(filledLines(wrapper)).toEqual([])

    await press('z', { metaKey: true })
    await settle(store)
    expect((await readOffice(storage, folder)).bookmarks.map((bookmark) => bookmark.name)).toEqual(['家賃の支払い'])
  })
})

describe('決算整理', () => {
  const expectClosingSlip = (wrapper: VueWrapper): void => {
    expect(hasSlipField(wrapper, '日付')).toBe(false)
    expect(elementsWithText(slip(wrapper), '12/31')).toHaveLength(1)
    expect(elementsWithText(slip(wrapper), '決算整理')).toHaveLength(1)
    expect(activeFieldName()).toBe('借方科目')
  }

  it('期間が決算整理の間に作った伝票は、12/31 で変えられず、借方科目から始まり、12月の集計に入らない', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    const DECEMBER = { type: 'month', month: 12 } as const
    const before = await readYear(storage, folder)
    await choosePeriod(wrapper, '決算整理')

    await press('n', { metaKey: true })
    expectClosingSlip(wrapper)
    await typeLine(SUPPLIES_LINE, CASH_LINE, '架空の決算整理')
    await press('n', { metaKey: true })
    await settle(store)

    expectClosingSlip(wrapper)
    expect(slipCount(wrapper)).toBe('決算整理の伝票新規/3')
    const saved = await readYear(storage, folder)
    expect(voucherByText(saved, '架空の決算整理')).toMatchObject({ kind: 'transfer', closing: true, date: '2024-12-31', draft: false })
    expect(totalsOf(saved, DECEMBER, ACCOUNT.supplies)).toEqual(totalsOf(before, DECEMBER, ACCOUNT.supplies))
    expect(totalsOf(saved, { type: 'closing' }, ACCOUNT.supplies).debitTotal).toBe(totalsOf(before, { type: 'closing' }, ACCOUNT.supplies).debitTotal + 1000)
  })

  it('全期間でも、決算整理の伝票を複製すると、決算整理の新しい伝票になる', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await goBack(wrapper, 1)

    await click(pageButton(wrapper, '複製'))
    expect(slipCount(wrapper)).toBe('全期間の伝票新規/5')
    expectClosingSlip(wrapper)
    await leaveSlip(wrapper)
    await settle(store)

    const copies = (await readYear(storage, folder)).vouchers.filter((voucher) => voucher.lines[0]?.text === 'ノートパソコン')
    expect(copies).toMatchObject([
      { kind: 'depreciation', closing: true },
      { kind: 'transfer', closing: true, date: '2024-12-31' },
    ])
  })

  it('期間が決算整理の間にブックマークを選ぶと、決算整理の伝票になり、借方科目から始まる', async () => {
    const { wrapper } = await mountTransferPage()
    await choosePeriod(wrapper, '決算整理')

    await press('1', { ctrlKey: true })

    expectClosingSlip(wrapper)
    expect(filledLines(wrapper)[0][6]).toBe('家賃')
  })
})

describe('tab と差額の自動入力', () => {
  it('金額が空のまま tab で差額が入って紫になり、手で書き換えると紫でなくなる', async () => {
    const { wrapper } = await mountTransferPage()
    await enterDate(wrapper)
    await typeAndTab('7/31')
    await typeAndTab('消耗品費')
    await typeAndTab('1000')
    await typeAndTab('現金')
    expect(activeFieldName()).toBe('貸方金額')

    await press('Tab')
    expect(activeFieldName()).toBe('摘要')
    expect(lineTexts(slipLines(wrapper)[0])[5]).toBe('1000')
    expect(isAutoFilled(lineCell(wrapper, 0, '貸方金額'))).toBe(true)
    // 人が入れた借方の金額は紫にしない
    expect(isAutoFilled(lineCell(wrapper, 0, '借方金額'))).toBe(false)

    await enterLine(wrapper, 0, '貸方金額')
    await typeText('900')
    expect(isAutoFilled(lineCell(wrapper, 0, '貸方金額'))).toBe(false)
  })

  it('勘定科目が空なら、前の伝票の値を入れずに 借方 → 貸方 → 摘要 と進み、最後の摘要で登録して新しい伝票の日付へ移る', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text: '架空の文具' })

    // 2行目（空の行）は、貸借が合っていれば ↓ で出す
    await enterLine(wrapper, 0, '借方科目')
    await press('ArrowDown')
    const stops = [`${activeFieldName()}=${activeField().value}${activeField().getAttribute('placeholder') ?? ''}`]
    for (let index = 0; index < 3; index += 1) {
      await press('Tab')
      stops.push(`${activeFieldName()}=${activeField().value}${activeField().getAttribute('placeholder') ?? ''}`)
    }
    await settle(store)

    expect(stops.slice(0, 3)).toEqual(['借方科目=', '貸方科目=', '摘要='])
    expect(activeFieldName()).toBe('日付')
    expect(activeField().value).toBe('')
    expect(slipCount(wrapper)).toBe('全期間の伝票新規/6')
    const saved = voucherByText(await readYear(storage, folder), '架空の文具')
    expect(saved).toMatchObject({ draft: false, no: 9 })
    expect(saved?.lines).toHaveLength(1)
  })

  it('shift + tab で前の欄へ戻る', async () => {
    const { wrapper } = await mountTransferPage()
    await enterDate(wrapper)
    await typeAndTab('7/31')
    await typeAndTab('消耗品費')
    await typeAndTab('1000')
    expect(activeFieldName()).toBe('貸方科目')

    await press('Tab', { shiftKey: true })

    expect(activeFieldName()).toBe('借方金額')
  })

  it.each([
    ['5月', '5/10'],
    ['3月', ''],
  ])('日付が空のまま tab を押すと、期間（%s）の最後の伝票の日付「%s」で借方科目へ進む', async (period, expected) => {
    const { wrapper } = await mountTransferPage()
    await choosePeriod(wrapper, period)
    await enterDate(wrapper)

    await press('Tab')

    expect(slipField(wrapper, '日付').value).toBe(expected)
    expect(activeFieldName()).toBe('借方科目')
  })

  it('勘定科目を選び直すと、補助科目が空になる', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await goBack(wrapper, 5)
    await enterLine(wrapper, 0, '貸方科目')
    expect(slipField(wrapper, '貸方の補助科目').value).toBe('A銀行')

    await typeText('通信費')
    await press('Enter')

    expect(slipField(wrapper, '貸方の補助科目').value).toBe('')
    await leaveSlip(wrapper)
    await settle(store)
    const saved = (await readYear(storage, folder)).vouchers.find((voucher) => voucher.id === RENT_ID)
    expect(saved?.lines[0].credit).toMatchObject({ accountId: ACCOUNT.communication, subAccountId: null })
  })
})

describe('新規伝票と複製のキー', () => {
  it('command + N で、入力している伝票を保存して、空の新しい伝票の日付へ移る', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text: '架空の文具' })

    const event = await press('n', { metaKey: true })
    await settle(store)

    expect(event.defaultPrevented).toBe(true)
    expect(voucherByText(await readYear(storage, folder), '架空の文具')).toMatchObject({ draft: false })
    expect(filledLines(wrapper)).toEqual([])
    expect(activeFieldName()).toBe('日付')
  })

  it('command + D で、同じ中身の新しい伝票になり、離れると別の伝票として保存される', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await goBack(wrapper, 4)

    const event = await press('d', { metaKey: true })
    expect(event.defaultPrevented).toBe(true)
    expect(slipCount(wrapper)).toBe('全期間の伝票新規/5')
    expect(filledLines(wrapper)).toEqual([['普通預金', 'B銀行', '110000', '売上高', '', '110000', '見本商店']])
    await leaveSlip(wrapper)
    await settle(store)

    const copies = (await readYear(storage, folder)).vouchers.filter((voucher) => voucher.lines[0]?.text === '見本商店')
    expect(copies).toMatchObject([
      { kind: 'import', no: 6 },
      { kind: 'transfer', no: 9, date: '2024-05-10' },
    ])
  })
})

describe('日本語の変換中のキー', () => {
  it.each<ComposingKind>(['isComposing', 'keyCode229'])('変換中の tab・return・command のキーでは、欄を移らず、伝票も変えない（%s）', async (kind) => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text: '架空の文具' })

    await pressComposing('Tab', kind)
    await pressComposing('Enter', kind)
    await pressComposing('n', kind, { metaKey: true })
    await pressComposing('z', kind, { metaKey: true })
    await settle(store)

    expect(activeFieldName()).toBe('摘要')
    expect(activeField().value).toBe('架空の文具')
    expect((await readYear(storage, folder)).vouchers).toHaveLength(8)
  })
})

describe('別の月の日付', () => {
  it('月に絞って別の月の日付を入れて離れると、表示がその月へ移り、伝票が枚数に入る', async () => {
    const { wrapper } = await mountTransferPage()
    await choosePeriod(wrapper, '2月')
    await typeSimpleSlip(wrapper, { date: '3/3', debit: '1000', credit: '1000', text: '架空の文具' })
    expect(periodText(wrapper)).toBe('期間：2月')
    expect(slipCount(wrapper)).toBe('2月の伝票新規/1')

    await leaveSlip(wrapper)

    expect(periodText(wrapper)).toBe('期間：3月')
    expect(slipCount(wrapper)).toBe('3月の伝票1/1')
    expect(filledLines(wrapper)[0][6]).toBe('架空の文具')
  })
})

describe('出納帳への反映', () => {
  it('口座の勘定科目を使った振替伝票が、補助科目のタブを含めて、出納帳にも出る', async () => {
    const { wrapper } = await mountTransferPage()
    await enterDate(wrapper)
    await typeAndTab('7/31')
    await typeLine({ account: '現金', amount: '5000' }, { account: '普通預金', sub: 'A銀行', amount: '5000' }, '架空の引き出し')

    await openPage(wrapper, '出納帳')

    for (const name of ['現金', '普通預金 / A銀行']) {
      const tab = tabs(wrapper).find((item) => textOf(item).endsWith(compact(name)))
      if (tab === undefined) throw new Error(`「${name}」のタブがない`)
      await click(tab)
      expect(compact(rowContaining(wrapper, '架空の引き出し').textContent ?? '')).toContain('振伝')
    }
  })
})

describe('画面を離れる・帳簿の切り替え・終了のとき', () => {
  const typeUnsaved = (wrapper: VueWrapper) => typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text: '架空の文具' })
  const saved = (year: YearFile) => year.vouchers.filter((voucher) => voucher.lines[0]?.text === '架空の文具')

  it('別の画面へ移ると、入力している伝票が1枚だけ保存される', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await typeUnsaved(wrapper)

    await openPage(wrapper, '摘要')
    await settle(store)

    expect(saved(await readYear(storage, folder))).toMatchObject([{ draft: false, no: 9 }])
  })

  it('ウインドウを閉じる要求のあと、終了の要求と画面の片づけが続いても、伝票は1枚だけ保存される', async () => {
    const exits = createExitRequests()
    const { wrapper, store, storage, folder } = await mountTransferPage({ wrapStorage: exits.wrap })
    await typeUnsaved(wrapper)

    await exits.requestClose()
    expect(saved(await readYear(storage, folder))).toMatchObject([{ draft: false, no: 9 }])
    await exits.requestTerminate()
    wrapper.unmount()
    await settle(store)

    expect(saved(await readYear(storage, folder))).toHaveLength(1)
  })

  it('終了の要求だけを受けたときも、保存が終わってから終わってよくなる', async () => {
    const exits = createExitRequests()
    const { wrapper, storage, folder } = await mountTransferPage({ wrapStorage: exits.wrap })
    await typeUnsaved(wrapper)

    await exits.requestTerminate()

    expect(saved(await readYear(storage, folder))).toHaveLength(1)
  })

  it('振替伝票の画面で別の帳簿へ切り替わると、元の帳簿にだけ保存し、切り替えた帳簿では出納帳を出す。振替伝票を開くと空の新しい伝票を全期間で出す', async () => {
    const openRequests: ((folder: string) => void)[] = []
    const { wrapper, store, setup, storage, folder } = await mountTransferPage({
      wrapStorage: (inner) => {
        const requests = storageWithOpenRequests(inner)
        openRequests.push(requests.request)
        return requests.storage
      },
    })
    const created = await setup.createLedger({ name: '架空の第二事業所', filing: 'blue', year: 2024 })
    if (!created.ok) throw new Error('帳簿を作れなかった')
    await choosePeriod(wrapper, '7月')
    await typeUnsaved(wrapper)

    openRequests[0](created.folder)
    await vi.waitFor(() => expect(store.folder.value).toBe(created.folder))
    await settle(store)

    // 帳簿を開くと、いつも出納帳が出る（要件定義.md 3章「開いた画面のタブ」）
    expect(textOf(wrapper.get('main').get('h1'))).toBe('出納帳')
    expect(saved(await readYear(storage, folder))).toMatchObject([{ draft: false, no: 9 }])
    expect((await readYear(storage, created.folder)).vouchers).toEqual([])
    await openPage(wrapper, '振替伝票')
    await settle(store)
    expect((await readYear(storage, created.folder)).vouchers).toEqual([])
    expect(filledLines(wrapper)).toEqual([])
    expect(slipCount(wrapper)).toBe('全期間の伝票新規/0')
  })
})

describe('保存する補助科目', () => {
  it('候補から選んだ補助科目が、伝票に入る', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await enterDate(wrapper)
    await typeAndTab('7/31')
    await typeLine({ account: '通信費', sub: '電話', amount: '1000' }, { account: '普通預金', sub: 'B銀行', amount: '1000' }, '架空の電話代')
    await leaveSlip(wrapper)
    await settle(store)

    expect(voucherByText(await readYear(storage, folder), '架空の電話代')?.lines).toMatchObject([
      { debit: { subAccountId: SUB_ACCOUNT.phone, amount: 1000 }, credit: { subAccountId: SUB_ACCOUNT.bankB, amount: 1000 } },
    ])
  })
})

// ここから下は、人の確認を待つ案のまま作った動きと、計画の「実装ガイドライン」の細部。
describe('差額が0でも登録できないとき', () => {
  it('何も入っていない伝票は、差額を出さず、「削除」を押せない。入れると押せる', async () => {
    const { wrapper } = await mountTransferPage()

    expect(differenceTexts(wrapper)).toEqual([])
    expect(isDisabled(pageButton(wrapper, '削除'))).toBe(true)

    await enterDate(wrapper)
    await typeText('7/31')

    expect(isDisabled(pageButton(wrapper, '削除'))).toBe(false)
  })
})

describe('確定済みの年度の画面', () => {
  it('初めに出る空の伝票にも、入力できない', async () => {
    const { wrapper } = await mountTransferPage({ editYear: closeSampleYear })

    expect(slipCount(wrapper)).toBe('全期間の伝票新規/5')
    expect(slip(wrapper).querySelectorAll('input')).toHaveLength(0)
  })

  it('変更のボタンとブックマークは押せず、キーの案内を出さない。command + N でも新しい伝票にならない', async () => {
    const { wrapper } = await mountTransferPage({ editYear: closeSampleYear })
    await goBack(wrapper, 4)

    for (const name of ['新規伝票', '複製', 'ブックマークを追加', '削除'] as const) expect(isDisabled(pageButton(wrapper, name))).toBe(true)
    expect(isDisabled(bookmarkButton(wrapper, '家賃の支払い'))).toBe(true)
    expect(isDisabled(clickableByName(wrapper.get('main'), '家賃の支払いを削除'))).toBe(true)
    expect(textOf(wrapper.get('main'))).not.toContain(compact('tab 次の項目'))
    expect(textOf(wrapper.get('main'))).not.toContain(compact('金額の欄で tab 差額が自動で入る'))

    const event = await press('n', { metaKey: true })

    expect(event.defaultPrevented).toBe(false)
    expect(filledLines(wrapper)[0][6]).toBe('見本商店')
  })
})

describe('取り消しの細部', () => {
  it('削除を取り消すと、戻った伝票が出る', async () => {
    const { wrapper } = await mountTransferPage()
    await goBack(wrapper, 4)
    await click(pageButton(wrapper, '削除'))
    // 帳簿に入った伝票なので、確認の窓が出る（Issue 旧#30）
    await confirmDelete()
    expect(filledLines(wrapper)).toEqual([])

    await press('z', { metaKey: true })

    expect(filledLines(wrapper)[0][6]).toBe('見本商店')
    expect(slipCount(wrapper)).toBe('全期間の伝票2/5')
  })

  it('やり直しで、出している伝票が消えると、空の新しい伝票が出る', async () => {
    const { wrapper } = await mountTransferPage()
    await goBack(wrapper, 4)
    await click(pageButton(wrapper, '削除'))
    // 帳簿に入った伝票なので、確認の窓が出る（Issue 旧#30）
    await confirmDelete()
    await press('z', { metaKey: true })

    await press('Z', { metaKey: true, shiftKey: true })

    expect(filledLines(wrapper)).toEqual([])
    expect(slipCount(wrapper)).toBe('全期間の伝票新規/4')
  })

  it('まだ保存していない新しい伝票を「削除」すると、伝票が消え、command + Z で戻せる', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text: '架空の文具' })

    await click(pageButton(wrapper, '削除'))
    // そろった伝票は、保存して帳簿に入ってから消すので、確認の窓が出る（Issue 旧#30）
    await confirmDelete()
    await settle(store)
    expect(voucherByText(await readYear(storage, folder), '架空の文具')).toBeUndefined()
    expect(filledLines(wrapper)).toEqual([])

    await press('z', { metaKey: true })
    await settle(store)

    expect(voucherByText(await readYear(storage, folder), '架空の文具')).toMatchObject({ draft: false })
    expect(filledLines(wrapper)[0][6]).toBe('架空の文具')
  })

  it('手を入れていないブックマークの伝票での command + Z は、帳簿を変えずに、空の新しい伝票に戻す', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await goBack(wrapper, 4)
    await enterLine(wrapper, 0, '摘要')
    await typeText('架空の訂正')
    await press('1', { ctrlKey: true })
    await settle(store)
    expect(filledLines(wrapper)[0][6]).toBe('家賃')

    await press('z', { metaKey: true })
    await settle(store)

    expect(filledLines(wrapper)).toEqual([])
    // 選ぶ前に保存した訂正は、取り消されていない
    expect(voucherByText(await readYear(storage, folder), '架空の訂正')).toBeDefined()
  })

  it('まだ保存していない変更があるときの shift + command + Z は、何もしない', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await goBack(wrapper, 4)
    await click(pageButton(wrapper, '削除'))
    // 帳簿に入った伝票なので、確認の窓が出る（Issue 旧#30）
    await confirmDelete()
    await press('z', { metaKey: true })
    await enterLine(wrapper, 0, '摘要')
    await typeText('架空の書きかけ')

    await press('Z', { metaKey: true, shiftKey: true })
    await settle(store)

    expect(activeField().value).toBe('架空の書きかけ')
    expect((await readYear(storage, folder)).vouchers).toHaveLength(8)
  })
})

describe('決算整理の伝票の最初の欄', () => {
  it('1行目の借方科目で shift + tab を押しても、動かない', async () => {
    const { wrapper } = await mountTransferPage()
    await choosePeriod(wrapper, '決算整理')
    await press('n', { metaKey: true })
    expect(activeFieldName()).toBe('借方科目')

    await press('Tab', { shiftKey: true })

    expect(activeFieldName()).toBe('借方科目')
  })
})

describe('入力していない行', () => {
  it('行の先頭のボタンから、キーボードでも行に入れる。下の空の行は出さない', async () => {
    const { wrapper } = await mountTransferPage()
    await goBack(wrapper, 5)

    await click(clickableByName(wrapper.get('main'), '2行目を修正'))
    expect(activeFieldName()).toBe('借方科目')
    expect(activeField().value).toBe('消耗品費')

    expect(slipLines(wrapper)).toHaveLength(3)
  })
})

// 科目が無く金額も読めない行は、科目も金額も無い側として保存される（保存形式.md 4.3）。開き直しても、足りない欄のある入力途中のままにする
describe('科目も金額も無いまま保存された行のある伝票', () => {
  const ALL = { type: 'all' } as const

  // 日付と貸借のそろった伝票の2行目に、科目の無い読めない金額だけを入れて、伝票を離れる
  async function saveUnfinishedSlip(wrapper: VueWrapper): Promise<void> {
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text: '架空の文具' })
    await enterLine(wrapper, 1, '借方金額')
    await typeText('1a')
    await leaveSlip(wrapper)
  }

  // 保存した伝票・履歴・消耗品費の合計
  async function savedState(storage: Parameters<typeof readYear>[0], folder: string) {
    const year = await readYear(storage, folder)
    return { vouchers: year.vouchers, history: year.history, supplies: totalsOf(year, ALL, ACCOUNT.supplies) }
  }

  it('離れたあとは、赤い背景と足りない欄の理由を出す。貸借は合っているので、差額は出さない', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()

    await saveUnfinishedSlip(wrapper)
    await settle(store)

    expect(voucherByText(await readYear(storage, folder), '架空の文具')).toMatchObject({
      draft: true,
      no: null,
      lines: [{}, { debit: { accountId: null, amount: null }, credit: null }],
    })
    expect(isSlipRed(wrapper)).toBe(true)
    expect(compact(slipLines(wrapper)[1].textContent ?? '')).toContain('借方科目を入れてください')
    expect(differenceTexts(wrapper)).toEqual([])
  })

  type Exits = ReturnType<typeof createExitRequests>

  it.each<[string, (wrapper: VueWrapper, exits: Exits) => Promise<void>]>([
    [
      '欄に入って、表の外へ移る',
      async (wrapper) => {
        await enterLine(wrapper, 0, '摘要')
        await leaveSlip(wrapper)
      },
    ],
    ['別の画面へ移る', (wrapper) => openPage(wrapper, '摘要')],
    [
      '閉じる要求と終了の要求が続き、画面が片づく',
      async (wrapper, exits) => {
        await exits.requestClose()
        await exits.requestTerminate()
        wrapper.unmount()
      },
    ],
    [
      '一覧から出し直して、欄に入り、表の外へ移る',
      async (wrapper) => {
        await choosePeriod(wrapper, '7月')
        await goBack(wrapper, 1)
        expect(slipCount(wrapper)).toBe('7月の伝票1/1')
        expect(isSlipRed(wrapper)).toBe(true)
        await enterLine(wrapper, 0, '摘要')
        await leaveSlip(wrapper)
      },
    ],
  ])('何も変えずに、%sと、入力途中のままで、伝票も履歴も集計も変わらない', async (_label, leave) => {
    const exits = createExitRequests()
    const { wrapper, store, storage, folder } = await mountTransferPage({ wrapStorage: exits.wrap })
    await saveUnfinishedSlip(wrapper)
    await settle(store)
    const before = await savedState(storage, folder)

    await leave(wrapper, exits)
    await settle(store)

    const after = await savedState(storage, folder)
    expect(after).toEqual(before)
    expect(after.vouchers.find((voucher) => voucher.lines[0]?.text === '架空の文具')).toMatchObject({ draft: true, no: null })
  })

  it('何も変えずに別の帳簿へ切り替わっても、入力途中のままで、伝票も履歴も集計も変わらない', async () => {
    const openRequests: ((folder: string) => void)[] = []
    const { wrapper, store, setup, storage, folder } = await mountTransferPage({
      wrapStorage: (inner) => {
        const requests = storageWithOpenRequests(inner)
        openRequests.push(requests.request)
        return requests.storage
      },
    })
    const created = await setup.createLedger({ name: '架空の第二事業所', filing: 'blue', year: 2024 })
    if (!created.ok) throw new Error('帳簿を作れなかった')
    await saveUnfinishedSlip(wrapper)
    await settle(store)
    const before = await savedState(storage, folder)

    openRequests[0](created.folder)
    await vi.waitFor(() => expect(store.folder.value).toBe(created.folder))
    await settle(store)

    expect(await savedState(storage, folder)).toEqual(before)
    expect((await readYear(storage, created.folder)).vouchers).toEqual([])
  })

  it('その行に手を入れて空にすると、確定して帳票に入る', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await saveUnfinishedSlip(wrapper)

    await enterLine(wrapper, 1, '借方金額')
    await typeText('1')
    await typeText('')
    await leaveSlip(wrapper)
    await settle(store)

    const saved = voucherByText(await readYear(storage, folder), '架空の文具')
    expect(saved).toMatchObject({ draft: false, no: 9 })
    expect(saved?.lines).toHaveLength(1)
  })

})

// 日付も行も無いまま保存した入力途中の伝票は、入力からは空の新しい伝票と見分けられない
describe('日付も行も無い、保存してある入力途中の伝票', () => {
  function expectShownAsDraft(wrapper: VueWrapper): void {
    expect(isSlipRed(wrapper)).toBe(true)
    const text = compact(slip(wrapper).textContent ?? '')
    expect(text).toContain('日付を入れてください')
    expect(text).toContain('借方科目を入れてください')
  }

  const emptyDrafts = (year: YearFile) => year.vouchers.filter((voucher) => voucher.draft && voucher.date === null && voucher.lines.length === 0)

  it('何も入れていない新しい伝票は、離れても赤くしない', async () => {
    const { wrapper } = await mountTransferPage()
    await enterDate(wrapper)

    await leaveSlip(wrapper)

    expect(isSlipRed(wrapper)).toBe(false)
    expect(alertTexts(wrapper)).toEqual([])
  })

  it('存在しない日付だけを入れた新しい伝票は、離れた直後も、一覧から出し直したときも、赤くして理由を出す', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await enterDate(wrapper)
    await typeText('2/30')

    await leaveSlip(wrapper)
    await settle(store)

    expect(emptyDrafts(await readYear(storage, folder))).toHaveLength(1)
    expectShownAsDraft(wrapper)

    await openPage(wrapper, '出納帳')
    await openPage(wrapper, '振替伝票')
    expect(isSlipRed(wrapper)).toBe(false)
    // 行の無い伝票が出るまで、前の伝票へ戻る（新しい伝票のほかに、行の無い伝票は、この伝票だけ）
    for (let count = 0; count < 6; count += 1) {
      await goBack(wrapper, 1)
      if (filledLines(wrapper).length === 0) break
    }

    expect(slipCount(wrapper)).toMatch(/^全期間の伝票\d+\/6$/)
    expectShownAsDraft(wrapper)
  })

  it('保存してある伝票の日付と行を全部消して離れても、同じ伝票のまま、赤くして理由を出す', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text: '架空の文具' })
    await leaveSlip(wrapper)
    await settle(store)
    const savedId = voucherByText(await readYear(storage, folder), '架空の文具')?.id

    await enterDate(wrapper)
    await typeText('')
    for (const name of ['借方科目', '借方金額', '貸方科目', '貸方金額', '摘要'] as const) {
      await enterLine(wrapper, 0, name)
      await typeText('')
    }
    await leaveSlip(wrapper)
    await settle(store)

    const year = await readYear(storage, folder)
    expect(year.vouchers).toHaveLength(9)
    expect(emptyDrafts(year).map((voucher) => voucher.id)).toEqual([savedId])
    expectShownAsDraft(wrapper)
  })
})

describe('何も無い所を押したとき', () => {
  const editingCount = (wrapper: VueWrapper): number => slipLines(wrapper).filter((row) => row.querySelector('input') !== null).length

  async function pressOn(target: Element): Promise<void> {
    target.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await flushPromises()
  }

  it('伝票を保存して、どの行も入力中でなくなる。入力している行の中では離れない', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text: '架空の文具' })

    await pressOn(slipLines(wrapper)[0])
    expect(editingCount(wrapper)).toBe(1)

    await pressOn(wrapper.get('main').element)
    await settle(store)
    expect(editingCount(wrapper)).toBe(0)
    expect(slipLines(wrapper)).toHaveLength(1)
    expect(voucherByText(await readYear(storage, folder), '架空の文具')).toMatchObject({ draft: false })
  })

  it('書きかけの伝票は、入力途中として保存して赤くする', async () => {
    const { wrapper } = await mountTransferPage()
    await enterLine(wrapper, 0, '借方科目')
    await typeAndTab('消耗')

    await pressOn(wrapper.get('main').element)

    expect(editingCount(wrapper)).toBe(0)
    expect(isSlipRed(wrapper)).toBe(true)
  })
})

describe('次の行', () => {
  it('書きかけの行の下には出さない。最後の欄の tab は同じ行の先頭へ戻り、↓ では動かない', async () => {
    const { wrapper } = await mountTransferPage()
    await enterLine(wrapper, 0, '借方科目')
    await typeAndTab('消耗')
    expect(slipLines(wrapper)).toHaveLength(1)
    await press('ArrowDown')
    expect(activeFieldName()).toBe('借方金額')

    await enterLine(wrapper, 0, '摘要')
    await press('Tab')

    expect(activeFieldName()).toBe('借方科目')
    expect(slipLines(wrapper)).toHaveLength(1)
  })

  it('貸借が合わないときは、最後の欄の tab で出して移る', async () => {
    const { wrapper } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '800', credit: '1000', text: '架空の文具' })
    expect(slipLines(wrapper)).toHaveLength(1)

    await press('Tab')

    expect(slipLines(wrapper)).toHaveLength(2)
    expect(slipLines(wrapper)[1].contains(document.activeElement)).toBe(true)
    expect(activeFieldName()).toBe('借方科目')
  })

  it('貸借が合っていれば出さず、最後の欄の tab で登録して、新しい伝票の日付へ移る', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text: '架空の文具' })
    expect(slipLines(wrapper)).toHaveLength(1)

    await press('Tab')
    await settle(store)

    expect(activeFieldName()).toBe('日付')
    expect(activeField().value).toBe('')
    expect(voucherByText(await readYear(storage, folder), '架空の文具')).toMatchObject({ draft: false })
  })
})

describe('矢印のキー', () => {
  // フォーカスのある欄が、伝票の何行目にあるか（0から）
  const activeLineIndex = (wrapper: VueWrapper): number => slipLines(wrapper).findIndex((row) => row.contains(document.activeElement))

  it('中身のあるいちばん下の行で ↓ を押すと、すぐ下の新しい行の同じ欄へ移る', async () => {
    const { wrapper } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text: '架空の文具' })
    await enterLine(wrapper, 0, '借方金額')

    const event = await press('ArrowDown')

    expect(event.defaultPrevented).toBe(true)
    expect(activeFieldName()).toBe('借方金額')
    expect(activeLineIndex(wrapper)).toBe(1)
  })

  it('空の行に入れて消しても、空の行は1つのままで、上の行へ移ると消える。空の行の ↓ では移らない', async () => {
    const { wrapper } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text: '架空の文具' })
    await enterLine(wrapper, 1, '摘要')
    await typeText('x')
    await typeText('')
    expect(slipLines(wrapper)).toHaveLength(2)
    expect(filledLines(wrapper)).toHaveLength(1)

    await press('ArrowDown')
    expect([activeFieldName(), activeLineIndex(wrapper)]).toEqual(['摘要', 1])

    await enterLine(wrapper, 0, '借方金額')
    expect(slipLines(wrapper)).toHaveLength(1)
    await press('ArrowDown')
    expect([activeFieldName(), activeLineIndex(wrapper)]).toEqual(['借方金額', 1])
  })

  it('途中の行でも、すぐ上・下の行の同じ欄へ移る。1行目の上は日付。空のいちばん下の行の ↓ と、日付の ↑ では動かない', async () => {
    const { wrapper } = await mountTransferPage()
    // 家賃の伝票（3行と、いちばん下の空の行）
    await goBack(wrapper, 5)
    expect(filledLines(wrapper)).toHaveLength(3)

    await enterLine(wrapper, 0, '借方金額')
    await press('ArrowDown')
    expect([activeFieldName(), activeLineIndex(wrapper)]).toEqual(['借方金額', 1])

    await enterLine(wrapper, 3, '摘要')
    await press('ArrowDown')
    expect([activeFieldName(), activeLineIndex(wrapper)]).toEqual(['摘要', 3])

    await enterLine(wrapper, 1, '貸方金額')
    await press('ArrowUp')
    expect([activeFieldName(), activeLineIndex(wrapper)]).toEqual(['貸方金額', 0])
    await press('ArrowUp')
    expect(activeFieldName()).toBe('日付')
    await press('ArrowUp')
    expect(activeFieldName()).toBe('日付')
    await press('ArrowDown')
    expect([activeFieldName(), activeLineIndex(wrapper)]).toEqual(['借方科目', 0])
  })

  it('→ は文字の終わり、← は文字の始めで、隣の欄へ移る。行の外へは出ず、差額も入れない', async () => {
    const { wrapper } = await mountTransferPage()
    await goBack(wrapper, 5)
    const amounts = filledLines(wrapper)
    await enterLine(wrapper, 0, '借方金額')
    activeField().setSelectionRange(1, 1)
    await press('ArrowRight')
    expect(activeFieldName()).toBe('借方金額')

    activeField().setSelectionRange(activeField().value.length, activeField().value.length)
    await press('ArrowRight')
    expect(activeFieldName()).toBe('貸方科目')
    await press('ArrowRight')
    await press('ArrowRight')
    await press('ArrowRight')
    await press('ArrowRight')
    expect([activeFieldName(), activeLineIndex(wrapper)]).toEqual(['摘要', 0])

    activeField().setSelectionRange(0, 0)
    await press('ArrowLeft')
    expect(activeFieldName()).toBe('貸方金額')
    for (let step = 0; step < 8; step += 1) await press('ArrowLeft')
    expect([activeFieldName(), activeLineIndex(wrapper)]).toEqual(['借方科目', 0])

    // 金額が空の行を通っても、差額は入らない
    await enterLine(wrapper, 3, '借方金額')
    await press('ArrowRight')
    expect(filledLines(wrapper)).toEqual(amounts)
  })

  it('候補の一覧が開いている間の ↓ は、候補の中を動き、行を移らない', async () => {
    const { wrapper } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text: '架空の文具' })
    await enterLine(wrapper, 0, '借方科目')
    await typeText('消耗')
    expect(candidateTexts(wrapper)).not.toBeNull()

    await press('ArrowDown')

    expect([activeFieldName(), activeLineIndex(wrapper)]).toEqual(['借方科目', 0])
  })

  it.each<ComposingKind>(['isComposing', 'keyCode229'])('日本語の変換中の ↓（%s）では、移らない', async (kind) => {
    const { wrapper } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text: '架空の文具' })
    await enterLine(wrapper, 0, '借方金額')

    await pressComposing('ArrowDown', kind)

    expect([activeFieldName(), activeLineIndex(wrapper)]).toEqual(['借方金額', 0])
  })
})

describe('日付の理由の位置', () => {
  // 日付の理由が、日付の欄と同じ入れ物の中で、欄の後ろにある（バーのほかの部品とは別の入れ物）
  function expectUnderDateField(wrapper: VueWrapper, message: string): void {
    const alerts = elementsWithText(slip(wrapper), message)
    expect(alerts).toHaveLength(1)
    const container = alerts[0].parentElement as Element
    const field = slipField(wrapper, '日付')
    expect(container.contains(field)).toBe(true)
    expect(field.compareDocumentPosition(alerts[0]) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    expect(container.querySelector('button')).toBeNull()
    expect(compact(container.textContent ?? '')).toBe(compact(message))
  }

  it('日付が無い入力途中の伝票の理由は、日付の欄のすぐ下に出る', async () => {
    const { wrapper } = await mountTransferPage()
    await enterLine(wrapper, 0, '借方科目')
    await typeLine(SUPPLIES_LINE, CASH_LINE, '架空の文具')

    await leaveSlip(wrapper)

    expectUnderDateField(wrapper, '日付を入れてください')
  })

  it('読めない日付の理由も、日付の欄のすぐ下に出る', async () => {
    const { wrapper } = await mountTransferPage()
    await enterDate(wrapper)

    await typeAndTab('2/30')

    const messages = alertTexts(wrapper)
    expect(messages).toHaveLength(1)
    expectUnderDateField(wrapper, messages[0])
  })
})

describe('貸借が合っている、帳簿の伝票の差額', () => {
  // 合計は出し、差額は出さない（「差額 0」は、どの場面でも出さない。Issue 旧#72 の12）
  function expectNoDifference(wrapper: VueWrapper): void {
    expect(compact(totalsRow(wrapper).textContent ?? '')).toMatch(/^借方合計[\d,]+貸方合計[\d,]+$/)
    expect(differenceTexts(wrapper)).toEqual([])
  }

  it('確定済みの年度では、差額を出さない', async () => {
    const { wrapper } = await mountTransferPage({ editYear: closeSampleYear })
    await goBack(wrapper, 4)
    expect(filledLines(wrapper)[0][6]).toBe('見本商店')

    expectNoDifference(wrapper)
  })

  it('手で修正できない伝票（按分）では、差額を出さない', async () => {
    const { wrapper } = await mountTransferPage()
    await goBack(wrapper, 2)
    expect(filledLines(wrapper)[0][6]).toBe('家賃の家事分')

    expectNoDifference(wrapper)
  })

  it('修正できて登録できる伝票でも、差額を出さない', async () => {
    const { wrapper } = await mountTransferPage()
    await goBack(wrapper, 4)
    expect(filledLines(wrapper)[0][6]).toBe('見本商店')

    expectNoDifference(wrapper)
  })
})

describe('取り消し・やり直しで戻った伝票と期間', () => {
  // 日付の無い入力途中の伝票を保存する
  async function saveUndatedSlip(wrapper: VueWrapper): Promise<void> {
    await enterLine(wrapper, 0, '借方科目')
    await typeLine(SUPPLIES_LINE, CASH_LINE, '架空の文具')
    await leaveSlip(wrapper)
  }

  it('日付の無い伝票を削除し、「決算整理」を選んでから取り消すと、全期間へ移り、枚数がその伝票の位置を示す', async () => {
    const { wrapper, store } = await mountTransferPage()
    await saveUndatedSlip(wrapper)
    await click(pageButton(wrapper, '削除'))
    await choosePeriod(wrapper, '決算整理')
    expect(slipCount(wrapper)).toBe('決算整理の伝票新規/2')

    await press('z', { metaKey: true })
    await settle(store)

    expect(filledLines(wrapper)[0][6]).toBe('架空の文具')
    expect(periodText(wrapper)).toBe('期間：全期間')
    expect(slipCount(wrapper)).toMatch(/^全期間の伝票\d+\/6$/)
  })

  it('日付の無い伝票の保存を取り消し、「決算整理」を選んでからやり直しても、同じ', async () => {
    const { wrapper, store } = await mountTransferPage()
    await saveUndatedSlip(wrapper)
    await press('z', { metaKey: true })
    expect(filledLines(wrapper)).toEqual([])
    await choosePeriod(wrapper, '決算整理')

    await press('Z', { metaKey: true, shiftKey: true })
    await settle(store)

    expect(filledLines(wrapper)[0][6]).toBe('架空の文具')
    expect(periodText(wrapper)).toBe('期間：全期間')
    expect(slipCount(wrapper)).toMatch(/^全期間の伝票\d+\/6$/)
  })

  it('日付のある伝票では、その伝票の月へ移る', async () => {
    const { wrapper, store } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text: '架空の文具' })
    await leaveSlip(wrapper)
    await click(pageButton(wrapper, '削除'))
    // 帳簿に入った伝票なので、確認の窓が出る（Issue 旧#30）
    await confirmDelete()
    await choosePeriod(wrapper, '決算整理')

    await press('z', { metaKey: true })
    await settle(store)

    expect(filledLines(wrapper)[0][6]).toBe('架空の文具')
    expect(periodText(wrapper)).toBe('期間：7月')
    expect(slipCount(wrapper)).toBe('7月の伝票1/1')
  })
})

describe('借方と貸方を別の行に入れる', () => {
  it('1行目に借方、2行目に貸方を入れ、最後の摘要から登録すると、2行とも同じ確定した伝票に入る', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await enterDate(wrapper)
    await typeAndTab('7/31')
    await typeLine(SUPPLIES_LINE, null, '架空の文具')
    await press('Tab')
    await typeLine(null, CASH_LINE, '架空の支払い')

    // 3行目（空の行）を通りすぎ、最後の摘要で登録して、新しい伝票の日付へ移る
    for (let count = 0; count < 6 && activeFieldName() !== '日付'; count += 1) await press('Tab')
    await settle(store)

    expect(activeFieldName()).toBe('日付')
    expect(slipCount(wrapper)).toBe('全期間の伝票新規/6')
    const year = await readYear(storage, folder)
    expect(year.vouchers).toHaveLength(9)
    expect(voucherByText(year, '架空の文具')).toMatchObject({
      draft: false,
      no: 9,
      date: '2024-07-31',
      lines: [
        { debit: { accountId: ACCOUNT.supplies, amount: 1000 }, credit: null, text: '架空の文具' },
        { debit: null, credit: { accountId: ACCOUNT.cash, amount: 1000 }, text: '架空の支払い' },
      ],
    })
  })
})

describe('事業所の勘定科目に無いものがある伝票', () => {
  // 事業所と年度の勘定科目を合わせられない帳簿（合わせると、別の ID で同じ名前が重なる。保存形式.md 3.5）。読んだ内容のまま開く
  const YEAR_ONLY_NAME = '架空の電子マネー'
  const withYearOnlyAccount = (year: YearFile): YearFile => {
    const base = year.accounts.find((account) => account.id === ACCOUNT.supplies)
    if (base === undefined) throw new Error('消耗品費がない')
    return { ...year, accounts: [...year.accounts, { ...base, id: 'k_901', name: YEAR_ONLY_NAME, kana: 'KAKUUDENSHI', opening: 0, subAccounts: [] }] }
  }
  const withSameNameInOffice = (office: OfficeFile): OfficeFile => ({
    ...office,
    accounts: office.accounts.map((account) => (account.name === '小口現金' ? { ...account, name: YEAR_ONLY_NAME } : account)),
  })

  it('年度にだけある勘定科目を選んだ伝票から「ブックマークを追加」を開くと、その科目の欄が空になり、選ぶまで保存できない', async () => {
    const { wrapper, store } = await mountTransferPage({ editYear: withYearOnlyAccount, editOffice: withSameNameInOffice })
    await enterDate(wrapper)
    await typeAndTab('7/31')

    await typeLine({ account: YEAR_ONLY_NAME, amount: '1000' }, CASH_LINE, '架空のチャージ')

    expect(filledLines(wrapper)[0].slice(0, 3)).toEqual([YEAR_ONLY_NAME, '', '1000'])
    await click(pageButton(wrapper, 'ブックマークを追加'))
    expect(filledLines(wrapper)[0].slice(0, 3)).toEqual(['', '', '1000'])
    const form = wrapper.get('form[aria-label="ブックマークを追加"]')
    await click(clickableByName(form, '保存'))

    expect(form.findAll('[role="alert"]').map((alert) => textOf(alert))).toEqual(['借方科目を入れてください'])
    expect(store.office.value?.bookmarks).toHaveLength(1)
  })
})

describe('日付だけを保存した伝票', () => {
  it('一覧から出し直すと、日付を保ったまま、最初の行に入力でき、同じ伝票に行が入る', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await enterDate(wrapper)
    await typeText('7/31')
    await leaveSlip(wrapper)
    await settle(store)
    const dateOnly = (await readYear(storage, folder)).vouchers.find((voucher) => voucher.date === '2024-07-31')
    expect(dateOnly).toMatchObject({ draft: true, lines: [] })

    await choosePeriod(wrapper, '7月')
    await goBack(wrapper, 1)
    expect(slipCount(wrapper)).toBe('7月の伝票1/1')
    expect(slipField(wrapper, '日付').value).toBe('7/31')
    await enterLine(wrapper, 0, '借方科目')
    await typeLine(SUPPLIES_LINE, CASH_LINE, '架空の文具')
    await leaveSlip(wrapper)
    await settle(store)

    const year = await readYear(storage, folder)
    expect(year.vouchers).toHaveLength(9)
    expect(voucherByText(year, '架空の文具')).toMatchObject({ id: dateOnly?.id, draft: false, date: '2024-07-31', no: 9 })
  })
})

describe('欄の移動と、帳簿の開き直し', () => {
  it('下の行を入力しているときに上の行の欄を押すと、押した欄に入る', async () => {
    const { wrapper } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text: '架空の文具' })
    await enterLine(wrapper, 1, '摘要')

    await clickRow(lineCell(wrapper, 0, '借方金額'))

    expect(activeFieldName()).toBe('借方金額')
    expect(lineCell(wrapper, 0, '借方金額').contains(document.activeElement)).toBe(true)
  })

  it('日付の欄の command + delete では、行を消さない', async () => {
    const { wrapper } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text: '架空の文具' })
    const before = filledLines(wrapper)
    await enterDate(wrapper)

    const event = await press('Backspace', { metaKey: true })

    expect(event.defaultPrevented).toBe(false)
    expect(filledLines(wrapper)).toEqual(before)
  })

  it('同じ場所の帳簿を開き直すと、外で新しくなった伝票を出し、そのあと金額を変えても古い摘要で上書きしない', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text: '架空の文具' })
    await leaveSlip(wrapper)
    await settle(store)
    // 別の Mac で摘要が変わった帳簿が、クラウドのフォルダから届いた
    const fileName = '2024.json'
    const changed = (await storage.readText(folder, fileName)).replaceAll('架空の文具', '架空の新しい文具')
    await storage.saveText(folder, fileName, changed, 'testdevice01')

    expect((await store.openLedger(folder)).ok).toBe(true)
    await flushPromises()
    expect(filledLines(wrapper)[0].at(-1)).toBe('架空の新しい文具')

    await enterLine(wrapper, 0, '借方金額')
    await typeText('2000')
    await enterLine(wrapper, 0, '貸方金額')
    await typeText('2000')
    await leaveSlip(wrapper)
    await settle(store)
    expect(voucherByText(await readYear(storage, folder), '架空の新しい文具')?.lines[0].debit?.amount).toBe(2000)
    expect(voucherByText(await readYear(storage, folder), '架空の文具')).toBeUndefined()
  })

  it('終了の要求で途中の空の行が詰まったあとの入力は、別の行に入らない', async () => {
    const exits = createExitRequests()
    const { wrapper, store } = await mountTransferPage({ wrapStorage: exits.wrap })
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '1000', text: '架空の文具' })
    await enterLine(wrapper, 1, '摘要')

    await exits.requestTerminate()
    await settle(store)

    expect(hasSlipField(wrapper, '摘要')).toBe(false)
    expect(filledLines(wrapper)).toHaveLength(1)
  })
})

// Issue 旧#72 の4。番号の無い入力途中の伝票は、全部の欄か、日付のほかの欄を全部空にして離れたら残さない（出納帳の行と同じ決まり）。
// 保存の決まりは store のテスト（ledger-transfer.test.ts）で確かめ、ここでは画面の入口から、消えて空の新しい伝票が出るところまでを確かめる。
describe('途中でやめて空にした、番号の無い入力途中の伝票', () => {
  const LINE_FIELDS = ['借方科目', '借方金額', '貸方科目', '貸方金額', '摘要'] as const

  // 新しい伝票に日付と借方科目だけを入れて離れ、番号の無い入力途中の伝票として保存する
  async function saveDraft(mounted: Awaited<ReturnType<typeof mountTransferPage>>): Promise<Voucher> {
    const { wrapper, store, storage, folder } = mounted
    await enterDate(wrapper)
    await typeAndTab('7/31')
    await typeAndTab('消耗品費')
    await leaveSlip(wrapper)
    await settle(store)
    const draft = (await readYear(storage, folder)).vouchers.find((voucher) => voucher.date === '2024-07-31')
    if (draft === undefined) throw new Error('入力途中の伝票が保存されていない')
    expect(draft).toMatchObject({ kind: 'transfer', draft: true, no: null })
    return draft
  }

  async function clearLine(wrapper: VueWrapper): Promise<void> {
    for (const name of LINE_FIELDS) {
      await enterLine(wrapper, 0, name)
      await typeText('')
    }
  }

  function expectBlankNewSlip(wrapper: VueWrapper): void {
    expect(slipCount(wrapper)).toBe('全期間の伝票新規/5')
    expect(isSlipRed(wrapper)).toBe(false)
    expect(alertTexts(wrapper)).toEqual([])
    expect(slipField(wrapper, '日付').value).toBe('')
    expect(filledLines(wrapper)).toEqual([])
  }

  it('日付と借方科目を入れて離れると、赤くなって理由が出て、枚数が1つ増える。両方を消して離れると、赤が消えて空の新しい伝票になり、枚数が元に戻る。command + Z で、消えた伝票が戻る', async () => {
    const mounted = await mountTransferPage()
    const { wrapper, store, storage, folder } = mounted
    expect(slipCount(wrapper)).toBe('全期間の伝票新規/5')

    const draft = await saveDraft(mounted)

    expect(isSlipRed(wrapper)).toBe(true)
    expect(alertTexts(wrapper).length).toBeGreaterThan(0)
    expect(slipCount(wrapper)).toMatch(/^全期間の伝票\d+\/6$/)

    await enterDate(wrapper)
    await typeText('')
    await clearLine(wrapper)
    await leaveSlip(wrapper)
    await settle(store)

    expectBlankNewSlip(wrapper)
    const removed = await readYear(storage, folder)
    expect(removed.vouchers).toHaveLength(8)
    expect(removed.vouchers.some((voucher) => voucher.id === draft.id)).toBe(false)
    expect(removed.history).toEqual([])

    await press('z', { metaKey: true })
    await settle(store)

    expect((await readYear(storage, folder)).vouchers.filter((voucher) => voucher.id === draft.id)).toEqual([draft])
    expect(slipCount(wrapper)).toMatch(/^全期間の伝票(新規|\d+)\/6$/)
  })

  it('日付を残して、ほかの欄を全部空にして離れても、伝票は残らず、空の新しい伝票になる', async () => {
    const mounted = await mountTransferPage()
    const { wrapper, store, storage, folder } = mounted
    const draft = await saveDraft(mounted)

    await clearLine(wrapper)
    await leaveSlip(wrapper)
    await settle(store)

    expectBlankNewSlip(wrapper)
    expect((await readYear(storage, folder)).vouchers.some((voucher) => voucher.id === draft.id)).toBe(false)
  })

  it('もともと日付だけの伝票は、日付を変えただけなら残る。日付も消して離れると、残らない', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await enterDate(wrapper)
    await typeText('7/31')
    await leaveSlip(wrapper)
    await settle(store)
    const dateOnly = (await readYear(storage, folder)).vouchers.find((voucher) => voucher.date === '2024-07-31')
    expect(dateOnly).toMatchObject({ draft: true, no: null, lines: [] })

    await enterDate(wrapper)
    await typeText('8/1')
    await leaveSlip(wrapper)
    await settle(store)

    expect((await readYear(storage, folder)).vouchers.filter((voucher) => voucher.id === dateOnly?.id)).toMatchObject([{ draft: true, no: null, date: '2024-08-01', lines: [] }])
    expect(slipCount(wrapper)).toMatch(/^全期間の伝票\d+\/6$/)

    await enterDate(wrapper)
    await typeText('')
    await leaveSlip(wrapper)
    await settle(store)

    expectBlankNewSlip(wrapper)
    expect((await readYear(storage, folder)).vouchers.some((voucher) => voucher.id === dateOnly?.id)).toBe(false)
  })

  it('候補から選んでいない文字が欄に残っている間は、ほかの欄を全部空にして離れても、伝票は消えない', async () => {
    const mounted = await mountTransferPage()
    const { wrapper, store, storage, folder } = mounted
    const draft = await saveDraft(mounted)

    await enterDate(wrapper)
    await typeText('')
    await clearLine(wrapper)
    await enterLine(wrapper, 0, '借方科目')
    await typeText('ほげほげ')
    await leaveSlip(wrapper)
    await settle(store)

    expect((await readYear(storage, folder)).vouchers.filter((voucher) => voucher.id === draft.id)).toMatchObject([{ draft: true, no: null }])
    expect(slipCount(wrapper)).toMatch(/^全期間の伝票\d+\/6$/)
  })
})

// Issue 旧#72 の5。振替伝票の科目の欄でも、変換を確定するまでアプリの候補を出さない。確定すると候補が出て、tab で選べる。
describe('日本語の変換と候補', () => {
  it('借方科目で「つう」と打っても、確定するまで候補は出ない。return で確定すると通信費を含む候補が出て、その return では候補を決めない。tab で先頭の候補が入る', async () => {
    const { wrapper } = await mountTransferPage()
    await enterLine(wrapper, 0, '借方科目')

    await startComposing('つう')
    expect(candidateTexts(wrapper)).toBeNull()

    await confirmComposing('つう')
    const candidates = candidateTexts(wrapper) ?? []
    expect(candidates.some((item) => item.endsWith('通信費'))).toBe(true)
    expect(activeFieldName()).toBe('借方科目')
    expect(activeField().value).toBe('つう')

    await press('Tab')

    const chosen = lineTexts(slipLines(wrapper)[0])[0]
    expect(chosen).not.toBe('つう')
    expect(candidates[0].endsWith(chosen)).toBe(true)
    expect(activeFieldName()).not.toBe('借方科目')
  })
})

// Issue 旧#72 の13。借方科目・貸方科目・補助科目の欄に、候補に無い文字が残っているときは、その欄を赤い枠にして、すぐ下に理由を出す。
describe('候補に無い科目の文字', () => {
  const noAccount = (text: string): string => `「${text}」という勘定科目はありません`
  const noSubAccount = (text: string): string => `「${text}」という補助科目はありません`

  // 伝票の行の、理由の文言と、出している表の列（gridColumn の始まり）
  function lineAlerts(wrapper: VueWrapper, lineIndex: number): { message: string; column: string }[] {
    return Array.from(slipLines(wrapper)[lineIndex].querySelectorAll<HTMLElement>('[role="alert"]')).map((alert) => ({
      message: compact(alert.textContent ?? ''),
      column: alert.style.gridColumn.split('/')[0].trim(),
    }))
  }

  // 伝票の中の、赤い枠の入力の欄の名前
  function errorFieldNames(wrapper: VueWrapper): string[] {
    return Array.from(slip(wrapper).querySelectorAll('input.has-error')).map((input) => compact(input.getAttribute('aria-label') ?? document.querySelector(`label[for="${input.id}"]`)?.textContent ?? ''))
  }

  it('空の新しい伝票の貸方科目に「ほげほげ」と打って「新規伝票」を押すと、貸方科目の欄が赤い枠になり、その下に勘定科目が無い理由が出る。「借方科目を入れてください」は出ない。日付が足りないので、日付にカーソルが入る', async () => {
    const { wrapper } = await mountTransferPage()
    await enterLine(wrapper, 0, '貸方科目')
    await typeText('ほげほげ')

    await click(pageButton(wrapper, '新規伝票'))

    expect(slipCount(wrapper)).toBe('全期間の伝票新規/5')
    expect(lineAlerts(wrapper, 0)).toEqual([{ message: noAccount('ほげほげ'), column: '4' }])
    expect(errorFieldNames(wrapper)).toContain('貸方科目')
    expect(errorFieldNames(wrapper)).not.toContain('借方科目')
    const messages = alertTexts(wrapper)
    expect(messages).toContain('日付を入れてください')
    expect(messages.filter((message) => message.endsWith('科目を入れてください'))).toEqual([])
    expect(activeFieldName()).toBe('日付')
  })

  it('続けて「ほげほげ」を消して「現金」を選ぶと、その理由と赤い枠が消える', async () => {
    const { wrapper } = await mountTransferPage()
    await enterLine(wrapper, 0, '貸方科目')
    await typeText('ほげほげ')
    await click(pageButton(wrapper, '新規伝票'))
    expect(lineAlerts(wrapper, 0)).toEqual([{ message: noAccount('ほげほげ'), column: '4' }])

    await enterLine(wrapper, 0, '貸方科目')
    await typeAndTab('現金')

    expect(lineTexts(slipLines(wrapper)[0])[3]).toBe('現金')
    expect(alertTexts(wrapper).filter((message) => message.endsWith('ありません'))).toEqual([])
    expect(errorFieldNames(wrapper)).not.toContain('貸方科目')
  })

  it('借方科目に「ほげほげ」と打って「新規伝票」を押しても、「借方科目を入れてください」ではなく、勘定科目が無い理由が出る', async () => {
    const { wrapper } = await mountTransferPage()
    await enterLine(wrapper, 0, '借方科目')
    await typeText('ほげほげ')

    await click(pageButton(wrapper, '新規伝票'))

    expect(lineAlerts(wrapper, 0)).toEqual([{ message: noAccount('ほげほげ'), column: '1' }])
    expect(errorFieldNames(wrapper)).toContain('借方科目')
  })

  it('打っている間は理由を出さず、その欄を離れると（伝票を離れる前でも）出して、その行を赤くする', async () => {
    const { wrapper } = await mountTransferPage()
    await enterDate(wrapper)
    await typeAndTab('7/31')
    expect(activeFieldName()).toBe('借方科目')

    await typeText('ほげほげ')

    expect(alertTexts(wrapper)).toEqual([])
    expect(errorFieldNames(wrapper)).toEqual([])

    await press('Tab')

    expect(lineAlerts(wrapper, 0)).toEqual([{ message: noAccount('ほげほげ'), column: '1' }])
    expect(errorFieldNames(wrapper)).toEqual(['借方科目'])
    expect(isSlipRed(wrapper)).toBe(true)
  })

  it('補助科目の欄に「ほげほげ」と打って離れると、補助科目が無い理由が出る。同じ欄に「補助科目を選んでください」は重ねない', async () => {
    const { wrapper } = await mountTransferPage()
    await enterDate(wrapper)
    await typeAndTab('7/31')
    await typeAndTab('普通預金')
    expect(activeFieldName()).toBe('借方の補助科目')

    await typeAndTab('ほげほげ')

    expect(lineAlerts(wrapper, 0)).toEqual([{ message: noSubAccount('ほげほげ'), column: '2' }])
    expect(errorFieldNames(wrapper)).toEqual(['借方の補助科目'])

    // 伝票を離れると、候補から選んでいない文字は残らない（入力の行が閉じる）ので、今までと同じ理由に戻る。同じ欄に2つは出さない
    await leaveSlip(wrapper)

    expect(lineAlerts(wrapper, 0).filter((alert) => alert.column === '2')).toEqual([{ message: '補助科目を選んでください', column: '2' }])
  })

  it.each([
    { amountField: '借方金額', textField: '貸方科目', textColumn: '4', missing: { message: '借方科目を入れてください', column: '1' } } as const,
    { amountField: '貸方金額', textField: '借方科目', textColumn: '1', missing: { message: '貸方科目を入れてください', column: '4' } } as const,
  ])('$amountField だけを入れ、同じ行の$textField に「ほげほげ」と打って「新規伝票」を押すと、勘定科目が無い理由と、金額を入れた側の「入れてください」の両方が出る', async ({ amountField, textField, textColumn, missing }) => {
    const { wrapper } = await mountTransferPage()
    await enterDate(wrapper)
    await typeAndTab('7/31')
    await enterLine(wrapper, 0, amountField)
    await typeText('1000')
    await enterLine(wrapper, 0, textField)
    await typeText('ほげほげ')

    await click(pageButton(wrapper, '新規伝票'))

    const alerts = lineAlerts(wrapper, 0)
    expect(alerts).toContainEqual({ message: noAccount('ほげほげ'), column: textColumn })
    expect(alerts).toContainEqual(missing)
    expect(alerts.filter((alert) => alert.column === textColumn)).toHaveLength(1)
  })

  it('赤いままの伝票で、候補に無い文字の欄を打ち直している間は理由を出さず、その欄を離れると出す', async () => {
    const { wrapper } = await mountTransferPage()
    await enterLine(wrapper, 0, '貸方科目')
    await typeText('ほげほげ')
    await click(pageButton(wrapper, '新規伝票'))
    expect(lineAlerts(wrapper, 0)).toEqual([{ message: noAccount('ほげほげ'), column: '4' }])

    await enterLine(wrapper, 0, '貸方科目')
    await typeText('ふがふが')

    // 日付が足りない理由が残っているので、伝票は赤いまま
    expect(isSlipRed(wrapper)).toBe(true)
    expect(lineAlerts(wrapper, 0)).toEqual([])

    await press('Tab')

    expect(lineAlerts(wrapper, 0)).toEqual([{ message: noAccount('ふがふが'), column: '4' }])
  })

  it('赤いままの伝票で、残りのエラーが打っている欄だけなら、赤い背景も消し、直さずに離れるとまた赤くする', async () => {
    const { wrapper } = await mountTransferPage()
    await enterDate(wrapper)
    await typeAndTab('7/31')
    await enterLine(wrapper, 0, '借方科目')
    await typeText('ほげほげ')
    await click(pageButton(wrapper, '新規伝票'))
    expect(isSlipRed(wrapper)).toBe(true)

    await enterLine(wrapper, 0, '借方科目')
    expect(isSlipRed(wrapper)).toBe(true)
    // 日本語入力の変換を確定する前でも、打ち始めた時点で消す
    await startComposing('ふが')
    expect(alertTexts(wrapper)).toEqual([])
    expect(isSlipRed(wrapper)).toBe(false)
    await confirmComposing('ふがふが')
    expect(alertTexts(wrapper)).toEqual([])
    expect(isSlipRed(wrapper)).toBe(false)

    await press('Tab')
    expect(lineAlerts(wrapper, 0)).toEqual([{ message: noAccount('ふがふが'), column: '1' }])
    expect(isSlipRed(wrapper)).toBe(true)
  })

  it('赤いままの伝票で行を消すと、繰り上がった行のエラーは、打っている途中の欄とみなさずに出す', async () => {
    const { wrapper } = await mountTransferPage()
    await enterDate(wrapper)
    await typeAndTab('7/31')
    await enterLine(wrapper, 0, '借方科目')
    await typeLine(SUPPLIES_LINE, CASH_LINE, '架空の文具')
    await enterLine(wrapper, 1, '借方金額')
    await typeText('500')
    await enterLine(wrapper, 1, '貸方科目')
    await typeAndTab('現金')
    await typeText('500')
    await click(pageButton(wrapper, '新規伝票'))
    const reason = '借方科目を入れてください'
    expect(lineAlerts(wrapper, 1).map((alert) => alert.message)).toEqual([reason])

    await enterLine(wrapper, 0, '借方科目')
    await press('Backspace', { metaKey: true })

    expect(filledLines(wrapper)).toHaveLength(1)
    expect(lineAlerts(wrapper, 0).map((alert) => alert.message)).toEqual([reason])
    expect(isSlipRed(wrapper)).toBe(true)
  })

  it('候補にある名前を全部打って、選ばずに「新規伝票」を押しても、勘定科目が無い理由は出さず、今までどおり「借方科目を入れてください」を出す', async () => {
    const { wrapper } = await mountTransferPage()
    await enterDate(wrapper)
    await typeAndTab('7/31')
    await enterLine(wrapper, 0, '借方金額')
    await typeText('1000')
    await enterLine(wrapper, 0, '借方科目')
    await typeText('現金')

    await click(pageButton(wrapper, '新規伝票'))

    expect(lineAlerts(wrapper, 0)).toEqual([{ message: '借方科目を入れてください', column: '1' }])
    // 自動では選ばない（打った文字は、科目にならない）
    expect(slipCount(wrapper)).toBe('全期間の伝票新規/5')
  })

  // 選んでいない文字は入力の値に出ないので、行は、借方も貸方も入っていない行になる。その理由は、文字を打った側に出す（何も打っていない借方には出さない）
  it('空の伝票の貸方科目に、候補にある名前を全部打って、選ばずに「新規伝票」を押すと、貸方科目にだけ「貸方科目を入れてください」が出て、カーソルが貸方科目に入る', async () => {
    const { wrapper } = await mountTransferPage()
    await enterDate(wrapper)
    await typeAndTab('7/31')
    await enterLine(wrapper, 0, '貸方科目')
    await typeText('現金')

    await click(pageButton(wrapper, '新規伝票'))

    expect(lineAlerts(wrapper, 0)).toEqual([{ message: '貸方科目を入れてください', column: '4' }])
    expect(errorFieldNames(wrapper)).toEqual(['貸方科目'])
    expect(activeFieldName()).toBe('貸方科目')
    expect(slipCount(wrapper)).toBe('全期間の伝票新規/5')
  })

  it.each([
    { amountField: '借方金額', textField: '貸方科目', debit: { message: '借方科目を入れてください', column: '1' }, credit: { message: '貸方科目を入れてください', column: '4' } } as const,
    { amountField: '貸方金額', textField: '借方科目', debit: { message: '借方科目を入れてください', column: '1' }, credit: { message: '貸方科目を入れてください', column: '4' } } as const,
  ])('$amountField だけを入れ、同じ行の$textField に候補にある名前を全部打って、選ばずに「新規伝票」を押すと、両方の科目に「入れてください」が1つずつ出て、カーソルが$textField に入る', async ({ amountField, textField, debit, credit }) => {
    const { wrapper } = await mountTransferPage()
    await enterDate(wrapper)
    await typeAndTab('7/31')
    await enterLine(wrapper, 0, amountField)
    await typeText('1000')
    await enterLine(wrapper, 0, textField)
    await typeText('現金')

    await click(pageButton(wrapper, '新規伝票'))

    const alerts = lineAlerts(wrapper, 0)
    // 理由は列の位置で並べるので、要素の順は決めない
    expect(alerts.filter((alert) => alert.column === '1')).toEqual([debit])
    expect(alerts.filter((alert) => alert.column === '4')).toEqual([credit])
    expect(alerts.map((alert) => alert.message).filter((message) => message.includes('ありません'))).toEqual([])
    expect(activeFieldName()).toBe(textField)
    expect(slipCount(wrapper)).toBe('全期間の伝票新規/5')
  })

  it('貸借の合わない伝票で、足した行の貸方科目に候補にある名前を全部打って、選ばずに「新規伝票」を押すと、その行の貸方科目に「貸方科目を入れてください」が出て、カーソルがその欄に入る', async () => {
    const { wrapper } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '7/31', debit: '1000', credit: '900', text: '架空の文具' })
    // 貸借が合っていないので、最後の摘要の tab で次の行が出る
    await press('Tab')
    await enterLine(wrapper, 1, '貸方科目')
    await typeText('現金')

    await click(pageButton(wrapper, '新規伝票'))

    expect(lineAlerts(wrapper, 1)).toEqual([{ message: '貸方科目を入れてください', column: '4' }])
    expect(lineAlerts(wrapper, 0)).toEqual([])
    expect(activeFieldName()).toBe('貸方科目')
    expect(slipLines(wrapper)[1].contains(document.activeElement)).toBe(true)
    expect(differenceTexts(wrapper)).toEqual([differenceMessage('100')])
    expect(slipCount(wrapper)).toBe('全期間の伝票新規/5')
  })

  it('有効な日付を入れ、貸方科目にだけ「ほげほげ」と打って「新規伝票」を押すと、貸方科目に勘定科目が無い理由だけが出て、カーソルが貸方科目に入る', async () => {
    const { wrapper } = await mountTransferPage()
    await enterDate(wrapper)
    await typeAndTab('7/31')
    await enterLine(wrapper, 0, '貸方科目')
    await typeText('ほげほげ')

    await click(pageButton(wrapper, '新規伝票'))

    expect(lineAlerts(wrapper, 0)).toEqual([{ message: noAccount('ほげほげ'), column: '4' }])
    expect(errorFieldNames(wrapper)).toEqual(['貸方科目'])
    expect(activeFieldName()).toBe('貸方科目')
    expect(slipCount(wrapper)).toBe('全期間の伝票新規/5')
  })

  it('候補にある補助科目の名前を全部打って、選ばずに欄を離れても、補助科目が無い理由は出さず、今までどおり「補助科目を選んでください」を出す', async () => {
    const { wrapper } = await mountTransferPage()
    await enterDate(wrapper)
    await typeAndTab('7/31')
    await typeAndTab('普通預金')
    expect(activeFieldName()).toBe('借方の補助科目')
    await typeText('A銀行')

    await enterLine(wrapper, 0, '摘要')

    expect(lineAlerts(wrapper, 0)).toEqual([{ message: '補助科目を選んでください', column: '2' }])
    expect(errorFieldNames(wrapper)).toEqual(['借方の補助科目'])
  })
})
