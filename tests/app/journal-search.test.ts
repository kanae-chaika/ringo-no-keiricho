// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import type { DraftVoucherEntry, Voucher, VoucherLine } from '@core/model'
import { ACCOUNT } from '../fixtures/sampleBook'
import { fieldIn, focusField, focusNewRow, newRow, press, pressComposing, settle, typeAndTab, typeText } from './cashbookInput'
import type { ComposingKind } from './cashbookInput'
import { click, clickableByName, compact, firstMissingInOrder, hasClickable, textOf } from './mountApp'
import { clickInDialog, openNoticeDialog } from './procedures'
import { readYear } from './transferLedger'
import { choosePeriod, filledLines, mountSampleBook, mountTransferPage, openPage, periodText, typeSimpleSlip, voucherByText } from './transferPage'

enableAutoUnmount(afterEach)

// 仕訳を検索（order「作るもの」「人が決めたこと」「判断の基準」「確認」、要件定義.md 5.9、docs/design/Search.dc.html）。
// 本物の store と画面で、見本の帳簿（tests/fixtures/sampleBook.ts。2024年）を開いて確かめる。
//   no1 1/20 出納帳 通信費/電話 5,500 / 普通預金/A銀行「1月分」
//   no2 2/29 振替  1行目 地代家賃 70,000 / 普通預金/A銀行「家賃」、2行目 消耗品費 3,300 /（なし）「文房具」、3行目（なし）/ 現金 3,300（摘要なし）
//   no3 6/1  入力途中 （科目なし）2,200 / 現金（金額なし）「入力途中の見本」
//   no4 3/5  カードの利用 通信費/電話 1,320 / 未払金/Aカード「サーバー代」
//   no5 4/30 カードの引き落とし 未払金/Aカード 1,320 / 普通預金/A銀行「Aカード」
//   no6 5/10 取り込み 普通預金/B銀行 110,000 / 売上高「見本商店」
//   no7 決算整理・按分 事業主貸 49,000 / 地代家賃「家賃の家事分」
//   no8 決算整理・減価償却 減価償却費 60,000 / 工具器具備品「ノートパソコン」

const SEARCH_TITLE = '仕訳を検索'
const SEARCH_BUTTON = '⌘F 仕訳を検索'
const QUERY_LABEL = '検索する言葉'
const NO_RESULT = '条件に合う仕訳はありません'
const YEAR_CELL = '2024年'
const RENT_LINE = ['地代家賃', '', '70000', '普通預金', 'A銀行', '70000', '家賃']
const ALLOCATION_LINE = ['事業主貸', '', '49000', '地代家賃', '', '49000', '家賃の家事分']

// 見本に足す、番号の無い入力途中の振替伝票（架空）
function draftVoucher(id: string, date: string, lines: VoucherLine<DraftVoucherEntry>[]): Voucher {
  return {
    id,
    no: null,
    date,
    closing: false,
    kind: 'transfer',
    draft: true,
    origin: null,
    lines,
    createdAt: '2024-12-01T10:00:00+09:00',
    enteredAt: null,
    businessPercent: null,
    updatedAt: '2024-12-01T10:00:00+09:00',
  } as Voucher
}

function sideOf(accountId: string, accountName: string, amount: number | null): DraftVoucherEntry {
  return { accountId, accountName, subAccountId: null, subAccountName: null, amount }
}

let scrollIntoView: MockInstance<Element['scrollIntoView']>

beforeEach(() => {
  // 出納帳で伝票を出すときに使う（happy-dom には無い）
  scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
})
afterEach(() => {
  scrollIntoView.mockRestore()
})

const pageTitle = (wrapper: VueWrapper): string => textOf(wrapper.get('main').get('h1'))

// 入力の欄の名前。aria-label、label の for、欄を包む label の順に見る。
function fieldNameOf(element: Element): string {
  const label = element.getAttribute('aria-label')
  if (label !== null) return compact(label)
  const id = element.getAttribute('id')
  const labelled = id === null ? null : document.querySelector(`label[for="${id}"]`)
  return compact((labelled ?? element.closest('label'))?.textContent ?? '')
}

// 検索する言葉の欄
function queryField(wrapper: VueWrapper): HTMLInputElement {
  const found = Array.from(wrapper.get('main').element.querySelectorAll('input')).filter((input) => fieldNameOf(input) === QUERY_LABEL)
  if (found.length !== 1) throw new Error(`「${QUERY_LABEL}」の欄が${found.length}個ある（1個のはず）`)
  return found[0]
}

// 検索する言葉の欄に打つ（欄の中身を、その文字にする）。フォーカスも欄に置く
async function typeQuery(wrapper: VueWrapper, text: string): Promise<void> {
  const input = queryField(wrapper)
  input.focus()
  input.value = text
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await flushPromises()
}

async function pressCommandF(): Promise<KeyboardEvent> {
  return press('f', { metaKey: true })
}

async function openByButton(wrapper: VueWrapper): Promise<void> {
  await click(clickableByName(wrapper.get('header'), SEARCH_BUTTON))
}

// 結果の表の行（年度の列から始まる行。見出しと合計の行は含めない）
function resultRows(wrapper: VueWrapper): DOMWrapper<Element>[] {
  return wrapper
    .get('main')
    .findAll('.r')
    .filter((row) => compact(row.element.children[0]?.textContent ?? '') === YEAR_CELL)
}

// 行の7つの欄の文字（空白を除く）
function cellsOf(row: DOMWrapper<Element>): string[] {
  return Array.from(row.element.children).map((cell) => compact(cell.textContent ?? ''))
}

function resultCells(wrapper: VueWrapper): string[][] {
  return resultRows(wrapper).map(cellsOf)
}

// 摘要の列（5列目）
function resultTexts(wrapper: VueWrapper): string[] {
  return resultCells(wrapper).map((cells) => cells[4])
}

// 「読み取った条件」の札の文言（× の読み上げ名「{札}を外す」から読む。並んでいる順）
function chips(wrapper: VueWrapper): string[] {
  return wrapper
    .get('main')
    .findAll('button')
    .map((item) => compact(item.attributes('aria-label') ?? ''))
    .filter((name) => name.endsWith('を外す'))
    .map((name) => name.slice(0, -'を外す'.length))
}

async function removeChip(wrapper: VueWrapper, chip: string): Promise<void> {
  await click(clickableByName(wrapper.get('main'), `${chip}を外す`))
}

// 「空の欄を探す」の一覧（結果の行の一覧も listbox なので、読み上げ名で見分ける）
function emptyFieldList(wrapper: VueWrapper): DOMWrapper<Element> | null {
  const list = wrapper.get('main').find('[role="listbox"][aria-label="空の欄を探す"]')
  return list.exists() ? list : null
}

function emptyFieldOption(wrapper: VueWrapper, name: string): DOMWrapper<Element> {
  const list = emptyFieldList(wrapper)
  if (list === null) throw new Error('「空の欄を探す」の一覧が開いていない')
  const found = list.findAll('[role="option"]').filter((item) => textOf(item) === name)
  if (found.length !== 1) throw new Error(`「${name}」の選択肢が${found.length}個ある（1個のはず）`)
  return found[0]
}

// 「空の欄を探す」の一覧を開き（開いていなければ）、欄を押す
async function chooseEmptyField(wrapper: VueWrapper, name: string): Promise<void> {
  if (emptyFieldList(wrapper) === null) await click(clickableByName(wrapper.get('main'), '空の欄を探す'))
  await click(emptyFieldOption(wrapper, name))
}

function yearButton(wrapper: VueWrapper): DOMWrapper<Element> {
  const found = wrapper
    .get('main')
    .findAll('button')
    .filter((item) => textOf(item).startsWith('年度：'))
  if (found.length !== 1) throw new Error(`年度のボタンが${found.length}個ある（1個のはず）`)
  return found[0]
}

function menuCurrent(wrapper: VueWrapper): string[] {
  return wrapper
    .get('nav')
    .findAll('[aria-current="page"]')
    .map((item) => textOf(item))
}

// 出納帳で、その摘要の行が入力できる状態で出ている
function expectCashbookEditing(wrapper: VueWrapper, text: string): void {
  expect(pageTitle(wrapper)).toBe('出納帳')
  const values = Array.from(wrapper.get('main').element.querySelectorAll('input')).map((input) => input.value)
  expect(values).toContain(text)
}

function expectSearchOpenedWithFocus(wrapper: VueWrapper): void {
  expect(pageTitle(wrapper)).toBe(SEARCH_TITLE)
  expect(document.activeElement).toBe(queryField(wrapper))
}

describe('開く', () => {
  it('ヘッダーの「⌘F 仕訳を検索」を押すと、検索の画面が出て、検索する言葉の欄にフォーカスがある', async () => {
    const { wrapper } = await mountSampleBook()
    expect(clickableByName(wrapper.get('header'), SEARCH_BUTTON).attributes('disabled')).toBeUndefined()

    await openByButton(wrapper)

    expectSearchOpenedWithFocus(wrapper)
  })

  it.each(['出納帳', '振替伝票', '勘定科目・補助科目'])('「%s」の画面で command + F を押すと、検索の画面が出て、欄にフォーカスがある', async (name) => {
    const { wrapper } = await mountSampleBook()
    if (name !== '出納帳') await openPage(wrapper, name)

    const event = await pressCommandF()

    expect(event.defaultPrevented).toBe(true)
    expectSearchOpenedWithFocus(wrapper)
  })

  it('検索の画面で、ほかの所にフォーカスがあるときに command + F を押すと、言葉はそのままで、欄にフォーカスが戻る', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()
    await typeQuery(wrapper, '家賃')
    ;(clickableByName(wrapper.get('main'), '空の欄を探す').element as HTMLElement).focus()
    await flushPromises()

    await pressCommandF()

    expectSearchOpenedWithFocus(wrapper)
    expect(queryField(wrapper).value).toBe('家賃')
  })

  it.each<ComposingKind>(['isComposing', 'keyCode229'])('日本語の変換中のキー（%s）では、command + F でも開かない', async (kind) => {
    const { wrapper } = await mountSampleBook()

    await pressComposing('f', kind, { metaKey: true })

    expect(pageTitle(wrapper)).toBe('出納帳')
  })

  it('左のメニューには無く、検索の画面を出している間は、メニューのどれも選択中にならない', async () => {
    const { wrapper } = await mountSampleBook()
    expect(textOf(wrapper.get('nav'))).not.toContain(SEARCH_TITLE)

    await pressCommandF()

    expect(textOf(wrapper.get('nav'))).not.toContain(SEARCH_TITLE)
    expect(menuCurrent(wrapper)).toEqual([])
  })
})

describe('画面の形', () => {
  it('「年度：2024年」のボタンは押せない形で出し、過去の年度をまとめて探す案内は出さない', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()

    expect(textOf(yearButton(wrapper))).toBe('年度：2024年')
    expect(yearButton(wrapper).attributes('disabled')).toBeDefined()
    expect(textOf(wrapper.get('main'))).not.toContain('すべて')
    expect(textOf(wrapper.get('main'))).not.toContain('過去の年')
  })

  it('画面の下に「↑ ↓ 行を選ぶ」「return 入力した画面で開く」「esc 元の画面へ」の案内を出し、前の長い文は出さない（Issue 旧#31）', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()

    const text = textOf(wrapper.get('main'))
    expect(firstMissingInOrder(text, ['↑ ↓ 行を選ぶ', 'return 入力した画面で開く', 'esc 元の画面へ'])).toBeNull()
    for (const old of ['その仕訳を入力した画面で開く', '元の画面へ戻る', '上の ‹ でも戻れる']) expect(text).not.toContain(compact(old))
  })

  it('ヘッダーの検索の欄は、キーの札「⌘F」を「仕訳を検索」の前に出す', async () => {
    const { wrapper } = await mountSampleBook()

    const button = clickableByName(wrapper.get('header'), SEARCH_BUTTON)
    // キーの名前は、今と同じキーの札（.k）で出す
    expect(button.findAll('.k').map(textOf)).toEqual(['⌘F'])
    expect(textOf(button)).toBe('⌘F仕訳を検索')
    expect(hasClickable(wrapper.get('header'), '仕訳を検索 ⌘F')).toBe(false)
  })

  it('条件が何も無い間は、表も「条件に合う仕訳はありません」も出さない', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()

    expect(pageTitle(wrapper)).toBe(SEARCH_TITLE)
    expect(resultRows(wrapper)).toEqual([])
    expect(textOf(wrapper.get('main'))).not.toContain(NO_RESULT)
    expect(textOf(wrapper.get('main'))).not.toContain(compact('年度 日付 借方 貸方 摘要 金額 入力した画面'))
  })

  it('条件があって1件も無いときは「条件に合う仕訳はありません」を出す', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()

    // no2 の地代家賃は1行目（70,000）、3,300 は2行目と3行目（判定は行の単位）
    await typeQuery(wrapper, '地代家賃 3300')

    expect(resultRows(wrapper)).toEqual([])
    expect(textOf(wrapper.get('main'))).toContain(NO_RESULT)
  })

  it('結果の表は、年度・日付・借方・貸方・摘要・金額・入力した画面の列で、下に件数と金額の合計を出す', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()

    await typeQuery(wrapper, '普通預金')

    expect(textOf(wrapper.get('main'))).toContain(compact('年度 日付 借方 貸方 摘要 金額 入力した画面'))
    expect(resultCells(wrapper)).toEqual([
      [YEAR_CELL, '1/20', '通信費/電話', '普通預金/A銀行', '1月分', '5,500', '出納帳'],
      [YEAR_CELL, '2/29', '地代家賃', '普通預金/A銀行', '家賃', '70,000', '振替伝票'],
      [YEAR_CELL, '4/30', '未払金/Aカード', '普通預金/A銀行', 'Aカード', '1,320', 'カード'],
      [YEAR_CELL, '5/10', '普通預金/B銀行', '売上高', '見本商店', '110,000', 'データの取り込み'],
    ])
    // 5,500 + 70,000 + 1,320 + 110,000
    expect(textOf(wrapper.get('main'))).toContain('4件186,820')
  })

  it('入力した画面の列は、按分は「按分一括」、減価償却は「資産管理台帳」と出す', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()

    await typeQuery(wrapper, '12/31')

    expect(resultCells(wrapper).map((cells) => [cells[4], cells[6]])).toEqual([
      ['家賃の家事分', '按分一括'],
      ['ノートパソコン', '資産管理台帳'],
    ])
  })
})

describe('打つそばから絞り込む', () => {
  it('日付でも金額でも探せ、打ち直すとすぐに結果が変わる', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()

    await typeQuery(wrapper, '1/20')
    expect(resultTexts(wrapper)).toEqual(['1月分'])

    await typeQuery(wrapper, '1320')
    expect(resultTexts(wrapper)).toEqual(['サーバー代', 'Aカード'])

    await typeQuery(wrapper, '5,500')
    expect(resultTexts(wrapper)).toEqual(['1月分'])
  })

  it('科目の名前の一部では、科目の行に加えて摘要に同じ言葉を含む行も出す', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()

    // 「家賃」は地代家賃の一部で、摘要「家賃」「家賃の家事分」にも含む
    await typeQuery(wrapper, '家賃')

    expect(resultTexts(wrapper)).toEqual(['家賃', '家賃の家事分'])
    expect(chips(wrapper)).toEqual(['言葉：家賃'])
  })

  it('読み取った条件を、打った順に見本の文言で並べる', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()

    await typeQuery(wrapper, '1/1〜1/31 5000～10000 番号2 通信費 A銀行 電 1月 1/1〜 〜1000 1/20')

    expect(chips(wrapper)).toEqual([
      '日付：1/1〜1/31',
      '金額：5,000〜10,000',
      '番号：2',
      '勘定科目：通信費',
      '補助科目：A銀行',
      '言葉：電',
      '日付：1月',
      '日付：1/1〜',
      '金額：〜1,000',
      '日付：1/20',
    ])
  })

  it('0だけの語と、0から始まる範囲は、金額の札になる', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()

    await typeQuery(wrapper, '0 0〜1000')

    expect(chips(wrapper)).toEqual(['金額：0', '金額：0〜1,000'])
  })

  it('「読み取った条件：」と案内は、条件が無い間も出す', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()

    expect(textOf(wrapper.get('main'))).toContain('読み取った条件：')
    // 案内は説明文なので、1文でも「。」で終える（Issue 旧#38）
    const hint = '勘定科目・補助科目・摘要・金額・日付・番号のどれでも探せます。'
    expect(wrapper.get('main').findAll('*').filter((item) => item.text().trim() === hint)).not.toHaveLength(0)
    expect(chips(wrapper)).toEqual([])
  })
})

describe('× で外す', () => {
  it('言葉の札の × を押すと、その語が欄から消え、その条件を外した結果になる', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()
    await typeQuery(wrapper, '通信費 1320')
    expect(chips(wrapper)).toEqual(['勘定科目：通信費', '金額：1,320'])
    expect(resultTexts(wrapper)).toEqual(['サーバー代'])

    await removeChip(wrapper, '金額：1,320')

    expect(queryField(wrapper).value).toBe('通信費')
    expect(chips(wrapper)).toEqual(['勘定科目：通信費'])
    expect(resultTexts(wrapper)).toEqual(['1月分', 'サーバー代'])

    await removeChip(wrapper, '勘定科目：通信費')

    expect(queryField(wrapper).value).toBe('')
    expect(chips(wrapper)).toEqual([])
    expect(resultRows(wrapper)).toEqual([])
  })

  it('空の欄の札の × を押すと、その欄の選択が外れる', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()
    await chooseEmptyField(wrapper, '摘要')
    expect(chips(wrapper)).toEqual(['摘要：空'])

    await removeChip(wrapper, '摘要：空')

    expect(chips(wrapper)).toEqual([])
    expect(resultRows(wrapper)).toEqual([])
    if (emptyFieldList(wrapper) !== null) expect(emptyFieldOption(wrapper, '摘要').attributes('aria-selected')).toBe('false')
  })
})

describe('空の欄を探す', () => {
  it('一覧は日付・勘定科目・補助科目・摘要・金額で、選んでも開いたままで、選んだ欄は選択中になる', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()

    await chooseEmptyField(wrapper, '摘要')

    const list = emptyFieldList(wrapper)
    expect(list).not.toBeNull()
    expect(list?.attributes('aria-label')).toBe('空の欄を探す')
    expect(list?.findAll('[role="option"]').map((item) => textOf(item))).toEqual(['日付', '勘定科目', '補助科目', '摘要', '金額'])
    expect(emptyFieldOption(wrapper, '摘要').attributes('aria-selected')).toBe('true')
    expect(emptyFieldOption(wrapper, '金額').attributes('aria-selected')).toBe('false')
  })

  it('摘要を選ぶと、摘要が空の行だけを出し、空の欄に「（空）」と出す', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()

    await chooseEmptyField(wrapper, '摘要')

    expect(resultCells(wrapper)).toEqual([[YEAR_CELL, '2/29', '（空）', '現金', '（空）', '3,300', '振替伝票']])
  })

  it('入力途中の仕訳は「入力途中」の印を付けて出し、件数に入れ、合計の金額には入れない', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()

    await chooseEmptyField(wrapper, '勘定科目')

    expect(resultCells(wrapper)).toEqual([
      [YEAR_CELL, '2/29', '消耗品費', '（空）', '文房具', '3,300', '振替伝票'],
      [YEAR_CELL, '2/29', '（空）', '現金', '（空）', '3,300', '振替伝票'],
      [YEAR_CELL, '6/1', '（空）', '現金', '入力途中の見本入力途中', '2,200', '振替伝票'],
    ])
    expect(textOf(wrapper.get('main'))).toContain('3件6,600')
  })

  it('「空の欄を探す」を使っていなければ、入力途中の仕訳は条件に合っても出さない', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()

    await typeQuery(wrapper, '入力途中の見本')

    expect(resultRows(wrapper)).toEqual([])
    expect(textOf(wrapper.get('main'))).toContain(NO_RESULT)
  })

  it('欄を2つ以上選ぶと、どれも空の行だけを出し、札は日付・勘定科目・補助科目・摘要・金額の順に並ぶ', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()

    await chooseEmptyField(wrapper, '摘要')
    await chooseEmptyField(wrapper, '勘定科目')

    expect(chips(wrapper)).toEqual(['勘定科目：空', '摘要：空'])
    expect(resultTexts(wrapper)).toEqual(['（空）'])
  })

  it('言葉の条件と組み合わせられ、言葉の札のあとに空の欄の札が並ぶ', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()

    await chooseEmptyField(wrapper, '勘定科目')
    await typeQuery(wrapper, '文房具')

    expect(chips(wrapper)).toEqual(['言葉：文房具', '勘定科目：空'])
    expect(resultTexts(wrapper)).toEqual(['文房具'])
  })

  it('金額を選んでいるときは、金額の列に灰色で「（空）」と出す（借方だけ空・貸方だけ空・両側とも空）', async () => {
    const { wrapper } = await mountSampleBook({
      editYear: (year) => ({
        ...year,
        vouchers: [
          ...year.vouchers,
          draftVoucher('v_aaaaaaaaaaf1', '2024-06-02', [
            { debit: sideOf(ACCOUNT.communication, '通信費', null), credit: sideOf(ACCOUNT.cash, '現金', 500), text: '架空の借方の金額なし' },
          ]),
          draftVoucher('v_aaaaaaaaaaf2', '2024-06-03', [
            { debit: sideOf(ACCOUNT.communication, '通信費', null), credit: sideOf(ACCOUNT.cash, '現金', null), text: '架空の金額なし' },
          ]),
        ],
      }),
    })
    await pressCommandF()

    await chooseEmptyField(wrapper, '金額')

    // no3 は借方 2,200・貸方の金額なし
    expect(resultCells(wrapper).map((cells) => [cells[4], cells[5]])).toEqual([
      ['入力途中の見本入力途中', '（空）'],
      ['架空の借方の金額なし入力途中', '（空）'],
      ['架空の金額なし入力途中', '（空）'],
    ])
    // 金額の列の「（空）」は灰色（.m）
    expect(resultRows(wrapper).map((row) => row.findAll('.n .m').map((item) => textOf(item)))).toEqual([['（空）'], ['（空）'], ['（空）']])
    // 入力途中の行は、合計の金額に入れない
    expect(textOf(wrapper.get('main'))).toContain('3件0')

    // 金額の選択を外すと、金額の列は借方の金額に戻る
    await removeChip(wrapper, '金額：空')
    await chooseEmptyField(wrapper, '勘定科目')
    expect(resultCells(wrapper).find((cells) => cells[4] === '入力途中の見本入力途中')?.[5]).toBe('2,200')
  })

  it('行の無い入力途中の伝票（日付だけ）も、空の行1つとして「入力途中」の印を付けて出す', async () => {
    const { wrapper } = await mountSampleBook({
      editYear: (year) => ({ ...year, vouchers: [...year.vouchers, draftVoucher('v_aaaaaaaaaaf3', '2024-07-31', [])] }),
    })
    await pressCommandF()

    await chooseEmptyField(wrapper, '摘要')

    expect(resultCells(wrapper)).toEqual([
      [YEAR_CELL, '2/29', '（空）', '現金', '（空）', '3,300', '振替伝票'],
      [YEAR_CELL, '7/31', '（空）', '（空）', '（空）入力途中', '（空）', '振替伝票'],
    ])
    expect(textOf(wrapper.get('main'))).toContain('2件3,300')
  })

  it('補助科目を選んでいるときは、補助科目の無い側を「勘定科目 / （空）」と出す', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()

    await chooseEmptyField(wrapper, '補助科目')
    await typeQuery(wrapper, '番号2')

    expect(resultCells(wrapper)[0]).toEqual([YEAR_CELL, '2/29', '地代家賃/（空）', '普通預金/A銀行', '家賃', '70,000', '振替伝票'])
  })
})

describe('入力した画面で開く', () => {
  it('return を押すと、先頭の行の仕訳を入力した画面で開く（出納帳）', async () => {
    const { wrapper } = await mountSampleBook()
    await openPage(wrapper, '勘定科目・補助科目')
    await pressCommandF()
    await typeQuery(wrapper, '1/20')

    await press('Enter')

    expectCashbookEditing(wrapper, '1月分')
  })

  it('↓ で次の行を選び、return で開く（按分の仕訳は振替伝票の画面で開く）', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()
    await typeQuery(wrapper, '家賃')

    await press('ArrowDown')
    await press('Enter')

    expect(pageTitle(wrapper)).toBe('振替伝票')
    expect(filledLines(wrapper)[0]).toEqual(ALLOCATION_LINE)
  })

  it('↓ のあと ↑ で戻った行を開く', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()
    await typeQuery(wrapper, '家賃')

    await press('ArrowDown')
    await press('ArrowUp')
    await press('Enter')

    expect(pageTitle(wrapper)).toBe('振替伝票')
    expect(filledLines(wrapper)[0]).toEqual(RENT_LINE)
  })

  it('選んでいる行は、検索欄の aria-activedescendant が指し、その行だけが選択中（aria-selected）になる', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()
    await typeQuery(wrapper, '家賃')

    await press('ArrowDown')

    const input = queryField(wrapper)
    const activeId = input.getAttribute('aria-activedescendant') ?? ''
    expect(document.querySelectorAll(`[id="${activeId}"]`)).toHaveLength(1)
    const rows = resultRows(wrapper)
    expect(rows.map((row) => row.attributes('role'))).toEqual(['option', 'option'])
    expect(rows.map((row) => row.attributes('aria-selected'))).toEqual(['false', 'true'])
    expect(rows[1].attributes('id')).toBe(activeId)
    expect(cellsOf(rows[1])[4]).toBe('家賃の家事分')
    // 検索欄が指す一覧は、結果の行の一覧
    const list = document.getElementById(input.getAttribute('aria-controls') ?? '')
    expect(list?.getAttribute('role')).toBe('listbox')
    expect(list?.getAttribute('aria-label')).toBe('条件に合う仕訳')
    expect(list?.contains(rows[1].element)).toBe(true)

    // return で開くのは、指している行
    await press('Enter')
    expect(filledLines(wrapper)[0]).toEqual(ALLOCATION_LINE)
  })

  it('結果の行が無い間は、検索欄は行を指さない', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()
    expect(queryField(wrapper).hasAttribute('aria-activedescendant')).toBe(false)
    expect(queryField(wrapper).hasAttribute('aria-controls')).toBe(false)

    await typeQuery(wrapper, '地代家賃 3300')

    expect(textOf(wrapper.get('main'))).toContain(NO_RESULT)
    expect(queryField(wrapper).hasAttribute('aria-activedescendant')).toBe(false)
    expect(queryField(wrapper).hasAttribute('aria-controls')).toBe(false)
  })

  it.each<ComposingKind>(['isComposing', 'keyCode229'])('日本語の変換中のキー（%s）の return・esc・↓ では、開かず、戻らず、選ぶ行も変わらない', async (kind) => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()
    await typeQuery(wrapper, '家賃')

    await pressComposing('Enter', kind)
    expect(pageTitle(wrapper)).toBe(SEARCH_TITLE)
    await pressComposing('Escape', kind)
    expect(pageTitle(wrapper)).toBe(SEARCH_TITLE)

    await pressComposing('ArrowDown', kind)
    await press('Enter')

    expect(pageTitle(wrapper)).toBe('振替伝票')
    expect(filledLines(wrapper)[0]).toEqual(RENT_LINE)
  })

  it('結果が変わったら、選ぶ行は先頭に戻る', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()
    await typeQuery(wrapper, '家賃')
    await press('ArrowDown')

    await typeQuery(wrapper, '1月分')
    await press('Enter')

    expectCashbookEditing(wrapper, '1月分')
  })

  it('行を押すと、その仕訳を入力した画面で開く', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()
    await typeQuery(wrapper, '家賃')

    await click(resultRows(wrapper)[1])

    expect(pageTitle(wrapper)).toBe('振替伝票')
    expect(filledLines(wrapper)[0]).toEqual(ALLOCATION_LINE)
  })

  // 「Aカード」は補助科目の名前でもあるので、引き落としの仕訳は番号で探す
  it.each([
    ['カードの利用', 'サーバー代', 'サーバー代'],
    ['カードの引き落とし', '番号5', 'Aカード'],
  ])('%sの仕訳は、return を押しても行を押しても、カードの画面のそのカードのタブで開く', async (_label, query, text) => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()
    await typeQuery(wrapper, query)
    expect(resultTexts(wrapper)).toEqual([text])

    await press('Enter')
    expect(pageTitle(wrapper)).toBe('カード')
    expect(wrapper.get('main').findAll('[role="tab"][aria-selected="true"]').map((tab) => tab.text().replace(/\s+/g, ''))).toEqual(['⌘1Aカード'])

    await pressCommandF()
    expect(pageTitle(wrapper)).toBe(SEARCH_TITLE)
    await click(resultRows(wrapper)[0])
    expect(pageTitle(wrapper)).toBe('カード')
  })
})

describe('esc で元の画面へ戻る', () => {
  it.each(['出納帳', '勘定科目・補助科目'])('「%s」から開いた検索の画面で esc を押すと、元の画面へ戻る', async (name) => {
    const { wrapper } = await mountSampleBook()
    if (name !== '出納帳') await openPage(wrapper, name)
    await openByButton(wrapper)

    await press('Escape')

    expect(pageTitle(wrapper)).toBe(name)
    // ヘッダーの「戻る」と同じで、「進む」で検索の画面へ行ける
    expect(clickableByName(wrapper.get('header'), '進む').attributes('disabled')).toBeUndefined()
  })

  it.each(['一覧の項目', 'トグルのボタン', '検索する言葉の欄'])(
    '「空の欄を探す」の一覧を開いて%sに focus があるときの esc は、一覧を閉じてトグルへ focus を戻すだけで、検索の画面のまま',
    async (place) => {
      const { wrapper } = await mountSampleBook()
      await pressCommandF()
      const toggle = clickableByName(wrapper.get('main'), '空の欄を探す').element as HTMLElement
      await chooseEmptyField(wrapper, '摘要')
      const focused = { 一覧の項目: emptyFieldOption(wrapper, '摘要').element as HTMLElement, トグルのボタン: toggle, 検索する言葉の欄: queryField(wrapper) }[place]
      if (focused === undefined) throw new Error(`知らない場所: ${place}`)
      focused.focus()
      await flushPromises()

      const event = await press('Escape')

      expect(event.defaultPrevented).toBe(true)
      expect(emptyFieldList(wrapper)).toBeNull()
      expect(document.activeElement).toBe(toggle)
      expect(pageTitle(wrapper)).toBe(SEARCH_TITLE)
      expect(chips(wrapper)).toEqual(['摘要：空'])

      await press('Escape')

      expect(pageTitle(wrapper)).toBe('出納帳')
    },
  )

  it('期間の一覧を開いているときの esc は、一覧を閉じるだけで、検索の画面のまま', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()
    const toggle = wrapper
      .get('main')
      .findAll('button')
      .find((item) => textOf(item).startsWith('期間：'))
    if (toggle === undefined) throw new Error('期間のボタンが無い')
    await click(toggle)
    const firstOption = wrapper.get('main').get('[role="menu"]').get('[role="menuitemradio"]')
    ;(firstOption.element as HTMLElement).focus()
    await flushPromises()

    await press('Escape')

    expect(wrapper.get('main').find('[role="menu"]').exists()).toBe(false)
    expect(pageTitle(wrapper)).toBe(SEARCH_TITLE)

    await press('Escape')

    expect(pageTitle(wrapper)).toBe('出納帳')
  })
})

describe('開いているだけでは、帳簿も履歴も変わらない', () => {
  it('開いて打ち、期間と空の欄を選んでも、帳簿は同じもののままで、保存もしない', async () => {
    const { wrapper, store, storage, folder } = await mountSampleBook()
    const yearBefore = store.year.value
    const savedBefore = await readYear(storage, folder)
    const savedAtBefore = store.lastSavedAt.value

    await pressCommandF()
    await typeQuery(wrapper, '普通預金 1/1〜')
    await choosePeriod(wrapper, '2月')
    await chooseEmptyField(wrapper, '摘要')
    await press('ArrowDown')
    await settle(store)

    expect(store.year.value).toBe(yearBefore)
    expect(store.lastSavedAt.value).toBe(savedAtBefore)
    expect(store.canUndo.value).toBe(false)
    const savedAfter = await readYear(storage, folder)
    expect(savedAfter.vouchers).toEqual(savedBefore.vouchers)
    expect(savedAfter.history).toEqual(savedBefore.history)
  })
})

describe('入力している最中の command + F', () => {
  it('出納帳で入力している行は、先に保存してから検索の画面を出す', async () => {
    const { wrapper, store, storage, folder } = await mountSampleBook()
    await focusNewRow(wrapper)
    await typeAndTab('12/1')
    await typeAndTab('消耗品費')
    await focusField(fieldIn(newRow(wrapper), '摘要'))
    await typeText('架空の検索前の封筒')
    await focusField(fieldIn(newRow(wrapper), '支出'))
    await typeText('500')

    await pressCommandF()
    await settle(store)

    expect(pageTitle(wrapper)).toBe(SEARCH_TITLE)
    expect(voucherByText(await readYear(storage, folder), '架空の検索前の封筒')).toMatchObject({ kind: 'cashbook', draft: false, lines: [{ credit: { accountId: ACCOUNT.cash, amount: 500 } }] })
  })

  it('振替伝票で入力している伝票は、先に保存してから検索の画面を出す', async () => {
    const { wrapper, store, storage, folder } = await mountTransferPage()
    await typeSimpleSlip(wrapper, { date: '12/1', debit: '600', credit: '600', text: '架空の検索前の伝票' })

    await pressCommandF()
    await settle(store)

    expect(pageTitle(wrapper)).toBe(SEARCH_TITLE)
    expect(voucherByText(await readYear(storage, folder), '架空の検索前の伝票')).toMatchObject({ kind: 'transfer', draft: false })
  })
})

describe('戻ったときの条件', () => {
  it('仕訳を開いたあと「戻る」で検索に戻ると、言葉・期間・空の欄の条件が残っている', async () => {
    const { wrapper } = await mountSampleBook()
    await pressCommandF()
    await typeQuery(wrapper, '家賃')
    await choosePeriod(wrapper, '2月')
    await chooseEmptyField(wrapper, '補助科目')
    expect(resultTexts(wrapper)).toEqual(['家賃'])
    await focusField(queryField(wrapper))
    await press('Enter')
    expect(pageTitle(wrapper)).toBe('振替伝票')

    await click(clickableByName(wrapper.get('header'), '戻る'))

    expect(pageTitle(wrapper)).toBe(SEARCH_TITLE)
    expect(queryField(wrapper).value).toBe('家賃')
    expect(periodText(wrapper)).toBe('期間：2月')
    expect(chips(wrapper)).toEqual(['言葉：家賃', '補助科目：空'])
    expect(resultTexts(wrapper)).toEqual(['家賃'])
  })

  it('同じ帳簿を開き直すと、言葉と条件は残らない', async () => {
    const { wrapper, session, folder } = await mountSampleBook()
    await pressCommandF()
    await typeQuery(wrapper, '家賃')
    await choosePeriod(wrapper, '2月')
    await chooseEmptyField(wrapper, '補助科目')

    await session.openBook(folder)
    await flushPromises()
    await pressCommandF()

    expectSearchOpenedWithFocus(wrapper)
    expect(queryField(wrapper).value).toBe('')
    expect(periodText(wrapper)).toBe('期間：全期間')
    expect(chips(wrapper)).toEqual([])
    expect(resultRows(wrapper)).toEqual([])
  })

  it('別の帳簿に切り替えると、言葉と条件は残らない', async () => {
    const { wrapper, session } = await mountSampleBook()
    await pressCommandF()
    await typeQuery(wrapper, '家賃')
    await choosePeriod(wrapper, '2月')
    await chooseEmptyField(wrapper, '補助科目')

    const created = await session.createAndOpen({ name: '架空の第二事業所', filing: 'blue', year: 2024 })
    expect(created.ok).toBe(true)
    await flushPromises()
    // 作った直後の、事務手続の書類が無いことの窓を閉じる
    const notice = openNoticeDialog()
    if (notice === null) throw new Error('窓が出ていない')
    await clickInDialog(notice, 'あとで作る')
    await pressCommandF()

    expectSearchOpenedWithFocus(wrapper)
    expect(queryField(wrapper).value).toBe('')
    expect(periodText(wrapper)).toBe('期間：全期間')
    expect(chips(wrapper)).toEqual([])
  })
})

describe('見ていた画面', () => {
  it('検索の画面は「見ていた画面」に残さず、検索の前に見ていた画面のまま', async () => {
    const { wrapper, store, folder } = await mountSampleBook()
    await openPage(wrapper, '勘定科目・補助科目')
    await settle(store)
    expect(store.settings.value?.books[folder]?.page).toBe('accounts')

    await pressCommandF()
    await settle(store)

    expect(pageTitle(wrapper)).toBe(SEARCH_TITLE)
    expect(store.settings.value?.books[folder]?.page).toBe('accounts')
  })
})
