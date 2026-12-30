// @vitest-environment happy-dom
import { enableAutoUnmount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import type { DraftVoucherEntry, Voucher, YearFile } from '@core/model'
import { createDraftVoucher } from '../fixtures/ledgerBook'
import { withLastVoucherNo } from '../fixtures/lastVoucherNo'
import { ACCOUNT, SUB_ACCOUNT } from '../fixtures/sampleBook'
import { clickRow, isDraftRow, press, rowByColumn, settle, tableRows, typeText } from './cashbookInput'
import { clickableByName, hasClickable, textOf } from './mountApp'
import { closeSampleYear, readYear } from './transferLedger'
import { bookRows, choosePeriod, enterLine, filledLines, mountSampleBook, selectTab, slip, slipHeaders, unbalanceRent } from './transferPage'

enableAutoUnmount(afterEach)

// 要件定義.md 5.1、Issue 旧#28、docs/design/InputStates.dc.html の8。入力途中の振替伝票（取り込んだ伝票を含む）を、
// 出納帳の表の中に、赤い背景の入力途中の行として出す。残高には入らない。表の上に件数の知らせは出さない。
// 行の形（相手科目・収入と支出の向き・並び・期間）は core（tests/ledger-cashbook-input-rows.test.ts）で確かめ、ここでは画面とつながって動くことを確かめる。
//
// 見本の帳簿の入力途中の振替伝票は、6/1 no3「入力途中の見本」（借方は科目なしで 2,200、貸方は現金で金額なし）の1件だけ。
// 家賃の伝票（2/29 no2）は、普通預金 / A銀行 と現金を使う。
const BANK_A = '普通預金 / A銀行'
const BANK_B = '普通預金 / B銀行'
const RENT_ID = 'v_7m3x9c2v5n1k'
const OTHER_KIND_MARK = '振伝'
const SAMPLE_DRAFT_LINE = ['', '', '2200', '現金', '', '', '入力途中の見本']
const UNBALANCED_RENT_LINE = ['地代家賃', '', '71000', '普通預金', 'A銀行', '70000', '家賃']
const differenceMessage = (difference: string): string => `差額 ${difference}　借方と貸方の合計を合わせてください`

// 表の中の、赤い背景の入力途中の行（開いた伝票の行は含めない）
const draftRows = (wrapper: VueWrapper): Element[] => tableRows(wrapper).filter((row) => row.classList.contains('book-row') && isDraftRow(row))

// 行の摘要（「振伝」の印を除く）
const textOfRow = (row: Element): string => {
  const text = rowByColumn(row)['摘要']
  return text.endsWith(OTHER_KIND_MARK) ? text.slice(0, -OTHER_KIND_MARK.length) : text
}

// 伝票の ID で探す、出納帳の行（摘要が空の行もあるため）
const rowsOfVoucher = (wrapper: VueWrapper, voucherId: string): Element[] =>
  tableRows(wrapper).filter((row) => row.classList.contains('book-row') && row.getAttribute('data-voucher-id') === voucherId)

// 行のすぐ下に出す文（role="alert"）。全角の空白を確かめるため、前後の空白だけを除く
const rowAlertTexts = (row: Element): string[] => Array.from(row.querySelectorAll('[role="alert"]')).map((alert) => (alert.textContent ?? '').trim())

function onlyRow(rows: Element[]): Element {
  if (rows.length !== 1) throw new Error(`行が${rows.length}個ある（1個のはず）`)
  return rows[0]
}

// 貸借の合わない入力途中の振替伝票（普通預金 / A銀行 と現金を使う）
function unbalancedDraft(no: number, date: string | null, text: string): Voucher {
  return {
    ...createDraftVoucher(`v_aaaaaaaaaa${no}`, no, date, false),
    lines: [
      {
        debit: { accountId: ACCOUNT.ordinaryDeposit, accountName: '普通預金', subAccountId: SUB_ACCOUNT.bankA, subAccountName: 'A銀行', amount: 7000 },
        credit: { accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount: 6000 },
        text,
      },
    ],
  } as Voucher
}

// 貸借は合っているが、借方の科目が無い入力途中の振替伝票（現金を使う）
function balancedDraftWithoutAccount(no: number, text: string): Voucher {
  return {
    ...createDraftVoucher(`v_aaaaaaaaaa${no}`, no, '2024-03-12', false),
    lines: [
      {
        debit: { accountId: null, accountName: null, subAccountId: null, subAccountName: null, amount: 5000 },
        credit: { accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount: 5000 },
        text,
      },
    ],
  } as Voucher
}

// 貸方が普通預金 / B銀行で、貸借の合わない入力途中の振替伝票
function bankBDraft(date: string | null, isClosing: boolean, debit: DraftVoucherEntry): Voucher {
  return {
    ...createDraftVoucher('v_aaaaaaaaaa19', 19, date, isClosing),
    lines: [
      {
        debit,
        credit: { accountId: ACCOUNT.ordinaryDeposit, accountName: '普通預金', subAccountId: SUB_ACCOUNT.bankB, subAccountName: 'B銀行', amount: 6000 },
        text: '架空の伝票',
      },
    ],
  } as Voucher
}

const withDrafts =
  (...drafts: Voucher[]) =>
  (year: YearFile): YearFile =>
    withLastVoucherNo({ ...year, vouchers: [...year.vouchers, ...drafts] })

describe('入力途中の振替伝票の行', () => {
  it('表の中に赤い行として出し、残高の欄は空にする。表の上に件数の知らせと「伝票を見る」は出さない', async () => {
    const { wrapper } = await mountSampleBook()

    await selectTab(wrapper, '現金')

    const row = onlyRow(bookRows(wrapper, '入力途中の見本'))
    expect(isDraftRow(row)).toBe(true)
    expect(rowByColumn(row)).toMatchObject({ 番号: '3', 摘要: `入力途中の見本${OTHER_KIND_MARK}`, 残高: '' })
    const main = wrapper.get('main')
    expect(hasClickable(main, '伝票を見る')).toBe(false)
    expect(main.findAll('[role="status"]').map(textOf).filter((text) => text.includes('入力途中の振替伝票が'))).toEqual([])
  })

  it.each<[string, Voucher[], string, string]>([
    ['貸借が合わない伝票は、符号を付けない差額と、合計を合わせること', [], '入力途中の見本', differenceMessage('2,200')],
    ['貸借が合っていてほかの理由がある伝票は、入力途中の伝票であることだけ', [balancedDraftWithoutAccount(18, '架空の科目なし')], '架空の科目なし', '入力途中の伝票です'],
  ])('赤い行のすぐ下に文を出す（%s）', async (_label, drafts, text, expected) => {
    const { wrapper } = await mountSampleBook({ editYear: withDrafts(...drafts) })

    await selectTab(wrapper, '現金')

    expect(rowAlertTexts(onlyRow(bookRows(wrapper, text)))).toEqual([expected])
  })

  it('タブを替えると、そのタブの口座を使う伝票の行に替わる', async () => {
    const { wrapper } = await mountSampleBook({ editYear: withDrafts(unbalancedDraft(19, '2024-03-10', '架空の先の伝票')) })

    await selectTab(wrapper, '現金')
    expect(draftRows(wrapper).map(textOfRow)).toEqual(['架空の先の伝票', '入力途中の見本'])
    await selectTab(wrapper, BANK_A)
    expect(draftRows(wrapper).map(textOfRow)).toEqual(['架空の先の伝票'])
    await selectTab(wrapper, BANK_B)
    expect(draftRows(wrapper).map(textOfRow)).toEqual([])
  })

  it('期間を絞ると、その期間の行と、日付の無い行だけが出る', async () => {
    const { wrapper } = await mountSampleBook({
      editYear: withDrafts(unbalancedDraft(18, null, '架空の日付なし'), unbalancedDraft(19, '2024-03-10', '架空の先の伝票')),
    })
    await selectTab(wrapper, '現金')
    expect(draftRows(wrapper).map(textOfRow)).toEqual(['架空の先の伝票', '入力途中の見本', '架空の日付なし'])

    await choosePeriod(wrapper, '3月')

    expect(draftRows(wrapper).map(textOfRow)).toEqual(['架空の先の伝票', '架空の日付なし'])
  })

  it('帳簿に入る前の伝票（番号が無い）の行の番号のボタンは、何行目かで伝票を開くと読み上げる', async () => {
    const draft = unbalancedDraft(18, null, '架空の番号なし')
    if (!draft.draft) throw new Error('入力途中の伝票ではない')
    const { wrapper } = await mountSampleBook({ editYear: withDrafts({ ...draft, no: null, enteredAt: null }) })

    // 普通預金 / A銀行 の行は、1/20「1月分」・2/29「家賃」・4/30「Aカード」のあとの4行目
    await selectTab(wrapper, BANK_A)

    const button = clickableByName(wrapper.get('main'), '入力途中の伝票（4行目）を開く')
    expect(onlyRow(bookRows(wrapper, '架空の番号なし')).contains(button.element)).toBe(true)
  })
})

describe('伝票が入力途中になったとき・でなくなったとき', () => {
  it('開いた伝票を貸借が合わないまま離れると、同じ行が赤く残り、取り消すと戻り、やり直すとまた赤くなる', async () => {
    const { wrapper, store } = await mountSampleBook()
    await selectTab(wrapper, BANK_A)
    await unbalanceRent(wrapper)

    await clickRow(bookRows(wrapper, '1月分')[0])
    await settle(store)
    const left = onlyRow(bookRows(wrapper, '家賃'))
    expect(isDraftRow(left)).toBe(true)
    expect(rowByColumn(left)).toMatchObject({ 番号: '2', 支出: '70,000', 残高: '' })
    expect(rowAlertTexts(left)).toEqual([differenceMessage('1,000')])

    await press('z', { metaKey: true })
    await settle(store)
    const undone = onlyRow(bookRows(wrapper, '家賃'))
    expect(isDraftRow(undone)).toBe(false)
    expect(rowAlertTexts(undone)).toEqual([])

    await press('z', { metaKey: true, shiftKey: true })
    await settle(store)
    expect(isDraftRow(onlyRow(bookRows(wrapper, '家賃')))).toBe(true)
  })

  it('赤い行を押すと、すぐ下に伝票が開く。貸借を合わせて離れると、赤くない行に戻る', async () => {
    const { wrapper, store, storage, folder } = await mountSampleBook()
    await selectTab(wrapper, BANK_A)
    await unbalanceRent(wrapper)
    await clickRow(bookRows(wrapper, '1月分')[0])
    await settle(store)

    await clickRow(onlyRow(bookRows(wrapper, '家賃')))
    expect(slipHeaders(wrapper)).toHaveLength(1)
    expect(onlyRow(bookRows(wrapper, '家賃')).nextElementSibling?.contains(slip(wrapper))).toBe(true)
    expect(filledLines(wrapper)[0]).toEqual(UNBALANCED_RENT_LINE)
    await enterLine(wrapper, 0, '借方金額')
    await typeText('70000')
    await clickRow(bookRows(wrapper, '1月分')[0])
    await settle(store)

    expect(slipHeaders(wrapper)).toHaveLength(0)
    expect(isDraftRow(onlyRow(bookRows(wrapper, '家賃')))).toBe(false)
    expect((await readYear(storage, folder)).vouchers.find((voucher) => voucher.id === RENT_ID)).toMatchObject({ draft: false, no: 2 })
  })

  it('伝票の中でタブの口座の欄を空にして離れると、そのタブの表から行が消える。口座がまだ残るタブには赤い行で出る', async () => {
    const { wrapper, store, storage, folder } = await mountSampleBook()
    await selectTab(wrapper, BANK_A)
    await clickRow(onlyRow(bookRows(wrapper, '家賃')))
    // 1行目の貸方の「普通預金 / A銀行」を空にする（現金は3行目に残る）
    await enterLine(wrapper, 0, '貸方科目')
    await typeText('')

    await clickRow(bookRows(wrapper, '1月分')[0])
    await settle(store)

    expect(rowsOfVoucher(wrapper, RENT_ID)).toEqual([])
    expect((await readYear(storage, folder)).vouchers.find((voucher) => voucher.id === RENT_ID)).toMatchObject({ draft: true, lines: [{ credit: { accountId: null } }, {}, {}] })
    await selectTab(wrapper, '現金')
    expect(rowsOfVoucher(wrapper, RENT_ID).map(isDraftRow)).toEqual([true])
  })
})

describe('赤い行で開いた伝票を、何も変えずに離れたとき', () => {
  // どちらも、入力の形に戻してから作り直すと値が変わる伝票（日付が12月31日に、補助科目が null になる）
  it.each<[string, Voucher, string[]]>([
    [
      '決算整理で日付の無い伝票',
      bankBDraft(null, true, { accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount: 7000 }),
      ['現金', '', '7000', '普通預金', 'B銀行', '6000', '架空の伝票'],
    ],
    [
      '科目が無く補助科目だけの欄がある伝票',
      bankBDraft('2024-03-10', false, { accountId: null, accountName: null, subAccountId: SUB_ACCOUNT.bankA, subAccountName: 'A銀行', amount: 7000 }),
      ['', '', '7000', '普通預金', 'B銀行', '6000', '架空の伝票'],
    ],
  ])('%sも、伝票も履歴も変わらない', async (_label, draft, line) => {
    const { wrapper, store, storage, folder } = await mountSampleBook({ editYear: withDrafts(draft) })
    const before = await readYear(storage, folder)
    await selectTab(wrapper, BANK_B)

    await clickRow(onlyRow(bookRows(wrapper, '架空の伝票')))
    expect(filledLines(wrapper)).toEqual([line])
    await clickRow(tableRows(wrapper).at(-1) as Element)
    await settle(store)

    const after = await readYear(storage, folder)
    expect(after.vouchers).toEqual(before.vouchers)
    expect(after.history).toEqual(before.history)
  })
})

describe('確定済みの年度', () => {
  it('赤い行を出し、押すと伝票を見るだけで開く', async () => {
    const { wrapper } = await mountSampleBook({ editYear: closeSampleYear })
    await selectTab(wrapper, '現金')
    const row = onlyRow(bookRows(wrapper, '入力途中の見本'))
    expect(isDraftRow(row)).toBe(true)

    await clickRow(row)

    expect(filledLines(wrapper)).toEqual([SAMPLE_DRAFT_LINE])
    expect(slip(wrapper).querySelectorAll('input')).toHaveLength(0)
  })
})
