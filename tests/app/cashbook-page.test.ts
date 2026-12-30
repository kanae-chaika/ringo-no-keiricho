// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import type { Period } from '@core/ledger'
import type { Voucher, VoucherEntry, YearFile } from '@core/model'
import PeriodSelect from '../../src/components/PeriodSelect.vue'
import { fieldIn, focusField, focusNewRow, newRow, settle, typeAndTab, typeText } from './cashbookInput'
import {
  click,
  clickableByName,
  compact,
  editYearFile,
  firstMissingInOrder,
  mountApp,
  recentBookOpenButton,
  selectedTabName,
  storageWithLedgers,
  tabs,
  textOf,
  tableBodyOfHeading,
} from './mountApp'
import { ACCOUNT, TEST_YEAR, cashIncomeVoucher, yearFolderOf } from './support'

enableAutoUnmount(afterEach)

// order「4. 出納帳の表示」。計算は core/ledger（tests/ledger-cashbook.test.ts）で確かめ、ここでは画面に出ることを確かめる。
// 今日は5月20日（見出しの「その月」は5月）。
const NOW = () => new Date('2026-05-20T09:30:00+09:00')
const OFFICE_A = '架空の事業所'
const OFFICE_B = '架空の第二事業所'
const FOLDER_A = yearFolderOf(OFFICE_A, TEST_YEAR)
const FOLDER_B = yearFolderOf(OFFICE_B, TEST_YEAR)

const PETTY_CASH_ID = 'k_002' // 小口現金
const DEPOSIT_ID = 'k_004' // 普通預金
const BANK_A_ID = 's_aaaaaaaaaaa1'
const BANK_B_ID = 's_aaaaaaaaaaa2'

const cash = (amount: number): VoucherEntry => ({ accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount })
const supplies = (amount: number): VoucherEntry => ({ accountId: ACCOUNT.supplies, accountName: '消耗品費', subAccountId: null, subAccountName: null, amount })
const sales = (amount: number): VoucherEntry => ({ accountId: ACCOUNT.sales, accountName: '売上高', subAccountId: null, subAccountName: null, amount })
const bankA = (amount: number): VoucherEntry => ({ accountId: DEPOSIT_ID, accountName: '普通預金', subAccountId: BANK_A_ID, subAccountName: 'A銀行', amount })

function voucher(base: { id: string; no: number; date: string; kind: 'cashbook' | 'transfer' }, line: { debit: VoucherEntry; credit: VoucherEntry; text: string }): Voucher {
  return {
    ...base,
    closing: false,
    draft: false,
    origin: null,
    lines: [line],
    createdAt: '2026-05-01T10:00:00+09:00',
    enteredAt: '2026-05-01T10:00:00+09:00',
    businessPercent: null,
    updatedAt: '2026-05-01T10:00:00+09:00',
  }
}

// 入力途中の伝票（現金の支出 900 が入っているが、確定していない）
const DRAFT_VOUCHER: Voucher = {
  id: 'v_aaaaaaaaaaa4',
  no: 4,
  date: '2026-04-25',
  closing: false,
  kind: 'transfer',
  draft: true,
  origin: null,
  lines: [{ debit: supplies(900), credit: cash(900), text: '入力途中の見本' }],
  createdAt: '2026-05-01T10:00:00+09:00',
  // 番号を持つ入力途中の伝票は、帳簿に入ったあと入力途中に戻ったもの（保存形式.md 4.7）なので、記帳日も持つ
  enteredAt: '2026-05-01T10:00:00+09:00',
  businessPercent: null,
  updatedAt: '2026-05-01T10:00:00+09:00',
}

// 現金（開始残高0）の行。伝票の配列は、日付と逆の順に置く。
//   4/1 no1 出納帳 収入 5,000 → 5,000 / 4/20 no3 出納帳 支出 700 → 4,300 / 5/10 no2 振替伝票 支出 3,000（A銀行へ）→ 1,300
// 4/25 no4 は入力途中なので、行にも残高にも入らない。
function withCashbookData(year: YearFile): YearFile {
  return {
    ...year,
    accounts: year.accounts.map((account) => {
      if (account.id === PETTY_CASH_ID) return { ...account, visible: false }
      if (account.id !== DEPOSIT_ID) return account
      return {
        ...account,
        subAccounts: [
          { id: BANK_A_ID, name: 'A銀行', kana: 'AGINKOU', visible: true, opening: 0 },
          { id: BANK_B_ID, name: 'B銀行', kana: 'BGINKOU', visible: true, opening: 0 },
        ],
      }
    }),
    lastVoucherNo: 4,
    vouchers: [
      voucher({ id: 'v_aaaaaaaaaaa2', no: 2, date: '2026-05-10', kind: 'transfer' }, { debit: bankA(3000), credit: cash(3000), text: '預け入れ' }),
      DRAFT_VOUCHER,
      voucher({ id: 'v_aaaaaaaaaaa3', no: 3, date: '2026-04-20', kind: 'cashbook' }, { debit: supplies(700), credit: cash(700), text: '見本の封筒' }),
      cashIncomeVoucher('v_aaaaaaaaaaa1', 1),
    ],
  }
}

const TAB_NAMES = ['⌘1現金', '⌘2普通預金/A銀行']

const CASH_ROWS = [
  ...['4/1', '売上高', '見本の売上', '5,000', '5,000'],
  ...['4/20', '消耗品費', '見本の封筒', '700', '4,300'],
  ...['5/10', '普通預金', 'A銀行', '預け入れ', '振伝', '3,000', '1,300'],
]

async function mountCashbook(now = NOW) {
  const storage = await storageWithLedgers([
    { name: OFFICE_A, filing: 'blue', year: TEST_YEAR },
    { name: OFFICE_B, filing: 'blue', year: TEST_YEAR },
  ])
  await editYearFile(storage, FOLDER_A, TEST_YEAR, withCashbookData)
  const mounted = await mountApp(storage, now)
  await mounted.session.openBook(FOLDER_A)
  await flushPromises()
  return { ...mounted, storage }
}

// 表の見出しの行から後ろの文字
function tableText(wrapper: VueWrapper): string {
  const text = textOf(wrapper.get('main'))
  return text.slice(text.indexOf('番号'))
}

const COLUMN_LABELS = ['番号', '日付', '相手科目', '補助科目', '摘要', '収入', '支出', '残高']

// 表の行を「見出しの名前 → 同じ位置のセルの文字」にして読む。
// 見出しの行は、子の文字が見出しの名前と並びどおりに一致する要素。行は、見出しの行のあとに並ぶ兄弟の要素。
function tableRowsByColumn(wrapper: VueWrapper): Record<string, string>[] {
  const header = wrapper
    .get('main')
    .findAll('div')
    .find((element) => {
      const cells = Array.from(element.element.children)
      return cells.length === COLUMN_LABELS.length && cells.every((cell, index) => compact(cell.textContent ?? '') === COLUMN_LABELS[index])
    })
  if (header === undefined) throw new Error('表の見出しの行がありません')
  const rows: Record<string, string>[] = []
  for (let row = tableBodyOfHeading(header.element).firstElementChild; row !== null; row = row.nextElementSibling) {
    const cells = Array.from(row.children)
    rows.push(Object.fromEntries(COLUMN_LABELS.map((label, index) => [label, compact(cells[index]?.textContent ?? '')])))
  }
  return rows
}

// 表より前（タブ・期間・見出しの数値）の文字
function headingText(wrapper: VueWrapper): string {
  const text = textOf(wrapper.get('main'))
  return text.slice(0, text.indexOf('番号'))
}

async function pressDigit(digit: number, modifier: 'metaKey' | 'ctrlKey'): Promise<KeyboardEvent> {
  const event = new KeyboardEvent('keydown', {
    key: String(digit),
    code: `Digit${digit}`,
    metaKey: modifier === 'metaKey',
    ctrlKey: modifier === 'ctrlKey',
    bubbles: true,
    cancelable: true,
  })
  document.body.dispatchEvent(event)
  await flushPromises()
  return event
}

async function choosePeriod(wrapper: VueWrapper, period: Period): Promise<void> {
  wrapper.getComponent(PeriodSelect).vm.$emit('update:modelValue', period)
  await flushPromises()
}

describe('出納帳のタブ', () => {
  it('その年度で使っている cash の口座だけを、科目・補助科目の順に出し、先頭を選ぶ', async () => {
    const { wrapper } = await mountCashbook()

    // 現金と A銀行だけに伝票の行がある（B銀行・当座預金などは開始残高も0）
    expect(tabs(wrapper).map(textOf)).toEqual(TAB_NAMES)
    expect(selectedTabName(wrapper)).toBe('⌘1現金')
  })

  it('タブを押すと、その科目・補助科目の行に切り替わる', async () => {
    const { wrapper } = await mountCashbook()

    await click(tabs(wrapper)[1])

    expect(selectedTabName(wrapper)).toBe('⌘2普通預金/A銀行')
    expect(firstMissingInOrder(tableText(wrapper), ['期首', '開始残高', '5/10', '現金', '預け入れ', '振伝', '3,000', '3,000'])).toBeNull()
    expect(tableText(wrapper)).not.toContain('見本の売上')
    expect(firstMissingInOrder(headingText(wrapper), ['現在の残高', '3,000', '5月の収入', '3,000', '5月の支出', '0'])).toBeNull()
  })

  it('command + 数字で、その番目のタブに切り替わり、ブラウザの動きを止める', async () => {
    const { wrapper } = await mountCashbook()

    const event = await pressDigit(2, 'metaKey')

    expect(selectedTabName(wrapper)).toBe('⌘2普通預金/A銀行')
    expect(event.defaultPrevented).toBe(true)

    await pressDigit(1, 'metaKey')
    expect(selectedTabName(wrapper)).toBe('⌘1現金')
  })

  it('control + 数字や、タブのない番号では切り替わらない', async () => {
    const { wrapper } = await mountCashbook()
    await pressDigit(2, 'metaKey')

    const withControl = await pressDigit(1, 'ctrlKey')
    const outOfRange = await pressDigit(3, 'metaKey')

    expect(selectedTabName(wrapper)).toBe('⌘2普通預金/A銀行')
    expect(withControl.defaultPrevented).toBe(false)
    expect(outOfRange.defaultPrevented).toBe(false)
  })

  it('日本語の変換中の command + 数字では切り替わらず、ブラウザの動きも止めない', async () => {
    const { wrapper } = await mountCashbook()
    const composing = new KeyboardEvent('keydown', { key: '2', code: 'Digit2', metaKey: true, isComposing: true, bubbles: true, cancelable: true })
    const withKeyCode229 = new KeyboardEvent('keydown', { key: '2', code: 'Digit2', metaKey: true, bubbles: true, cancelable: true })
    Object.defineProperty(withKeyCode229, 'keyCode', { value: 229 })

    document.body.dispatchEvent(composing)
    document.body.dispatchEvent(withKeyCode229)
    await flushPromises()

    expect(selectedTabName(wrapper)).toBe('⌘1現金')
    expect(composing.defaultPrevented).toBe(false)
    expect(withKeyCode229.defaultPrevented).toBe(false)
  })

  it('出納帳を離れると、command + 数字を受けなくなる', async () => {
    const { wrapper } = await mountCashbook()
    await click(clickableByName(wrapper.get('nav'), '摘要'))

    const event = await pressDigit(2, 'metaKey')

    expect(event.defaultPrevented).toBe(false)
  })

  // Issue 旧#72 の9。使っている口座が無い帳簿では、初めから「現金」と「普通預金」の2つを出す
  it('別の帳簿を開き直すと、その帳簿の先頭のタブに戻る。使っている口座が無い帳簿では、「現金」と「普通預金」のタブを出す', async () => {
    const { wrapper } = await mountCashbook()
    await pressDigit(2, 'metaKey')

    await click(clickableByName(wrapper.get('header'), 'はじめの画面'))
    await click(recentBookOpenButton(wrapper, OFFICE_B, TEST_YEAR))

    // 2つ目の事業所は伝票も開始残高も無い
    expect(tabs(wrapper).map(textOf)).toEqual(['⌘1現金', '⌘2普通預金'])
    expect(selectedTabName(wrapper)).toBe('⌘1現金')
  })
})

// order「1. 出納帳のタブの決まりを変える」の 3・4。
// 2つ目の事業所の候補は初めの科目のまま（小口現金・当座預金・普通預金・定期積立・定期預金・その他の預金が足せる）。
// 1つ目の事業所は小口現金が表示が偽で、普通預金に A銀行・B銀行がある。
describe('出納帳のタブを足す', () => {
  // 「＋」で開く一覧の項目（押せる要素の名前）
  function menuItems(wrapper: VueWrapper): DOMWrapper<Element>[] {
    return wrapper.get('main').findAll('[role="menu"] button')
  }

  async function openAddMenu(wrapper: VueWrapper): Promise<void> {
    await click(clickableByName(wrapper.get('main'), '出納帳を追加'))
  }

  async function addTab(wrapper: VueWrapper, name: string): Promise<void> {
    await openAddMenu(wrapper)
    await click(clickableByName(wrapper.get('main').get('[role="menu"]'), name))
  }

  it('「＋」は見本と同じ名前のボタンで、足せる口座があれば押せる。初めは一覧を閉じている', async () => {
    const { wrapper } = await mountCashbook()

    const plus = clickableByName(wrapper.get('main'), '出納帳を追加')

    expect(textOf(plus)).toBe('＋')
    expect(plus.element.tagName).toBe('BUTTON')
    expect(plus.attributes('disabled')).toBeUndefined()
    expect(wrapper.get('main').find('[role="menu"]').exists()).toBe(false)
  })

  it('「＋」を押すと、まだタブに出ていない cash の口座を、科目・補助科目の順に出す', async () => {
    const { wrapper } = await mountCashbook()

    await openAddMenu(wrapper)

    expect(clickableByName(wrapper.get('main'), '出納帳を追加').attributes('aria-expanded')).toBe('true')
    // 現金・A銀行は出ている。小口現金は表示が偽
    expect(menuItems(wrapper).map(textOf)).toEqual(['当座預金', '普通預金/B銀行', '定期積立', '定期預金', 'その他の預金'])
  })

  it('一覧から選ぶと、そのタブが足されて開き、一覧を閉じる', async () => {
    const { wrapper } = await mountCashbook()

    await addTab(wrapper, '普通預金/B銀行')

    expect(tabs(wrapper).map(textOf)).toEqual(['⌘1現金', '⌘2普通預金/A銀行', '⌘3普通預金/B銀行'])
    expect(selectedTabName(wrapper)).toBe('⌘3普通預金/B銀行')
    expect(wrapper.get('main').find('[role="menu"]').exists()).toBe(false)
    // B銀行には行が無く、開始残高だけ
    expect(firstMissingInOrder(tableText(wrapper), ['期首', '開始残高'])).toBeNull()
    expect(tableText(wrapper)).not.toContain('預け入れ')
    expect(tableText(wrapper)).not.toContain('見本の売上')
  })

  it('足したタブは科目の順の位置に入り、command + 数字はタブの並びの順に割り当て直す', async () => {
    const { wrapper } = await mountCashbook()

    await addTab(wrapper, '当座預金')

    expect(tabs(wrapper).map(textOf)).toEqual(['⌘1現金', '⌘2当座預金', '⌘3普通預金/A銀行'])
    expect(selectedTabName(wrapper)).toBe('⌘2当座預金')

    await pressDigit(3, 'metaKey')
    expect(selectedTabName(wrapper)).toBe('⌘3普通預金/A銀行')
    expect(firstMissingInOrder(tableText(wrapper), ['5/10', '現金', '預け入れ'])).toBeNull()

    await pressDigit(2, 'metaKey')
    expect(selectedTabName(wrapper)).toBe('⌘2当座預金')
  })

  it('足したタブは、足せる一覧から外れる', async () => {
    const { wrapper } = await mountCashbook()
    await addTab(wrapper, '定期積立')

    await openAddMenu(wrapper)

    expect(menuItems(wrapper).map(textOf)).toEqual(['当座預金', '普通預金/B銀行', '定期預金', 'その他の預金'])
  })

  it('足せる口座を全部足すと、「＋」は押せなくなる', async () => {
    const { wrapper } = await mountCashbook()

    for (const name of ['当座預金', '普通預金/B銀行', '定期積立', '定期預金', 'その他の預金']) await addTab(wrapper, name)

    expect(tabs(wrapper).map(textOf)).toEqual([
      '⌘1現金',
      '⌘2当座預金',
      '⌘3普通預金/A銀行',
      '⌘4普通預金/B銀行',
      '⌘5定期積立',
      '⌘6定期預金',
      '⌘7その他の預金',
    ])
    const plus = clickableByName(wrapper.get('main'), '出納帳を追加')
    expect(plus.attributes('disabled')).toBeDefined()
    await click(plus)
    expect(wrapper.get('main').find('[role="menu"]').exists()).toBe(false)
  })

  it('一覧を開いたまま esc を押すと、選ばずに閉じて「＋」へ focus を戻す', async () => {
    const { wrapper } = await mountCashbook()
    await openAddMenu(wrapper)

    await wrapper.get('main').get('[role="menu"]').trigger('keydown', { key: 'Escape' })

    expect(wrapper.get('main').find('[role="menu"]').exists()).toBe(false)
    expect(document.activeElement).toBe(clickableByName(wrapper.get('main'), '出納帳を追加').element)
    expect(tabs(wrapper).map(textOf)).toEqual(TAB_NAMES)
  })

  it('使っている口座が無い帳簿でタブを足しても、初めのタブ（現金・普通預金）は残る', async () => {
    const { wrapper } = await mountCashbook()
    await click(clickableByName(wrapper.get('header'), 'はじめの画面'))
    await click(recentBookOpenButton(wrapper, OFFICE_B, TEST_YEAR))

    await addTab(wrapper, '定期預金')

    expect(tabs(wrapper).map(textOf)).toEqual(['⌘1現金', '⌘2普通預金', '⌘3定期預金'])
    expect(selectedTabName(wrapper)).toBe('⌘3定期預金')
  })

  it('足したタブは、ほかの画面へ移って戻っても残り、帳簿を開き直すと消える。ファイルには書かない', async () => {
    const { wrapper, storage } = await mountCashbook()
    const before = await storage.readText(FOLDER_A, `${TEST_YEAR}.json`)

    await addTab(wrapper, '普通預金/B銀行')
    await click(clickableByName(wrapper.get('nav'), '摘要'))
    await click(clickableByName(wrapper.get('nav'), '出納帳'))

    expect(tabs(wrapper).map(textOf)).toEqual(['⌘1現金', '⌘2普通預金/A銀行', '⌘3普通預金/B銀行'])
    expect(await storage.readText(FOLDER_A, `${TEST_YEAR}.json`)).toBe(before)

    // 同じ帳簿を開き直す
    await click(clickableByName(wrapper.get('header'), 'はじめの画面'))
    await click(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR))

    expect(tabs(wrapper).map(textOf)).toEqual(TAB_NAMES)
    expect(selectedTabName(wrapper)).toBe('⌘1現金')
  })

  it('足したタブの口座に伝票が入ると、開き直してもタブに出る', async () => {
    const { wrapper, store } = await mountCashbook()
    await addTab(wrapper, '普通預金/B銀行')

    store.applyChange('year', (year) => ({
      ...year,
      vouchers: [
        ...year.vouchers,
        // 帳簿に新しく入る伝票（番号と記帳日は store が付ける）
        {
          ...voucher(
            { id: 'v_aaaaaaaaaaa6', no: 6, date: '2026-05-12', kind: 'transfer' },
            { debit: { accountId: DEPOSIT_ID, accountName: '普通預金', subAccountId: BANK_B_ID, subAccountName: 'B銀行', amount: 1000 }, credit: sales(1000), text: '見本の入金' },
          ),
          no: null,
          enteredAt: null,
        },
      ],
    }))
    await store.flushSaves()
    await flushPromises()
    await click(clickableByName(wrapper.get('header'), 'はじめの画面'))
    await click(recentBookOpenButton(wrapper, OFFICE_A, TEST_YEAR))

    expect(tabs(wrapper).map(textOf)).toEqual(['⌘1現金', '⌘2普通預金/A銀行', '⌘3普通預金/B銀行'])
  })

  // Issue 旧#72 の8・9。「＋」で足して、まだ何も入れていないタブにだけ「×」を出す。押すと、そのタブが消える。
  // 使っている口座が無い帳簿の初めのタブ（現金・普通預金）も、同じ「×」で消せる。
  describe('足したタブを消す', () => {
    function tabRemoveButtons(wrapper: VueWrapper, name: string): DOMWrapper<Element>[] {
      return wrapper.get('main').findAll('button[aria-label]')
        .filter((button) => compact(button.attributes('aria-label') ?? '') === `${compact(name)}のタブを消す`)
    }

    async function removeTab(wrapper: VueWrapper, name: string): Promise<void> {
      const buttons = tabRemoveButtons(wrapper, name)
      if (buttons.length !== 1) throw new Error(`「${name}」のタブの「×」が${buttons.length}個ある（1個のはず）`)
      await click(buttons[0])
    }

    // 開いているタブの新しい行に、支出の行を1つ入れて、表の外の余白を押して確定する
    async function enterExpenseRow(wrapper: VueWrapper, store: Parameters<typeof settle>[0], text: string): Promise<void> {
      await focusNewRow(wrapper)
      await typeAndTab('5/12')
      await typeAndTab('消耗')
      await typeText(text)
      await focusField(fieldIn(newRow(wrapper), '支出'))
      await typeText('100')
      wrapper.get('main h1').element.dispatchEvent(new Event('pointerdown', { bubbles: true }))
      await settle(store)
    }

    async function openUnusedBook(wrapper: VueWrapper): Promise<void> {
      await click(clickableByName(wrapper.get('header'), 'はじめの画面'))
      await click(recentBookOpenButton(wrapper, OFFICE_B, TEST_YEAR))
    }

    it('足して何も入れていないタブにだけ「×」が出る。押すとそのタブが消える。ファイルには書かない', async () => {
      const { wrapper, store, storage } = await mountCashbook()
      const before = await storage.readText(FOLDER_A, `${TEST_YEAR}.json`)
      // 行の入っているタブ（現金・A銀行）には、足す前から「×」が無い
      expect(tabRemoveButtons(wrapper, '現金')).toEqual([])
      expect(tabRemoveButtons(wrapper, '普通預金/A銀行')).toEqual([])

      await addTab(wrapper, '普通預金/B銀行')
      await addTab(wrapper, '定期積立')

      const tab = clickableByName(wrapper.get('main'), '⌘3普通預金/B銀行')
      const closingTabs = [[tab, '普通預金/B銀行'], [clickableByName(wrapper.get('main'), '⌘4定期積立'), '定期積立']] as const
      for (const [tabButton, name] of closingTabs) {
        const removeButtons = tabRemoveButtons(wrapper, name)
        expect(removeButtons).toHaveLength(1)
        const [remove] = removeButtons
        expect(textOf(remove)).toBe('×')
        expect(remove.element.previousElementSibling).toBe(tabButton.element)
        expect(remove.element.parentElement?.matches('button, [role="tablist"]')).toBe(false)
      }
      expect(tabRemoveButtons(wrapper, '現金')).toEqual([])
      expect(tabRemoveButtons(wrapper, '普通預金/A銀行')).toEqual([])

      await click(tab)
      await removeTab(wrapper, '定期積立')
      expect(tabs(wrapper).map(textOf)).toEqual(['⌘1現金', '⌘2普通預金/A銀行', '⌘3普通預金/B銀行'])
      expect(selectedTabName(wrapper)).toBe('⌘3普通預金/B銀行')

      await removeTab(wrapper, '普通預金/B銀行')
      await settle(store)

      expect(tabs(wrapper).map(textOf)).toEqual(TAB_NAMES)
      expect(selectedTabName(wrapper)).toBe('⌘1現金')
      expect(await storage.readText(FOLDER_A, `${TEST_YEAR}.json`)).toBe(before)
    })

    it('足したタブに行を1つ入れると、そのタブの「×」が消える（タブは残る）', async () => {
      const { wrapper, store } = await mountCashbook()
      await addTab(wrapper, '普通預金/B銀行')
      expect(tabRemoveButtons(wrapper, '普通預金/B銀行')).toHaveLength(1)

      await enterExpenseRow(wrapper, store, '架空の足した行')

      expect(tableText(wrapper)).toContain('架空の足した行')
      expect(tabs(wrapper).map(textOf)).toEqual(['⌘1現金', '⌘2普通預金/A銀行', '⌘3普通預金/B銀行'])
      expect(tabRemoveButtons(wrapper, '普通預金/B銀行')).toEqual([])
    })

    it('足したタブの口座に開始残高が入ると、そのタブの「×」が消える', async () => {
      const { wrapper, store } = await mountCashbook()
      await addTab(wrapper, '普通預金/B銀行')
      expect(tabRemoveButtons(wrapper, '普通預金/B銀行')).toHaveLength(1)

      store.applyChange('year', (year) => ({
        ...year,
        accounts: year.accounts.map((account) =>
          account.id !== DEPOSIT_ID
            ? account
            : { ...account, opening: account.opening + 1000, subAccounts: account.subAccounts.map((sub) => (sub.id === BANK_B_ID ? { ...sub, opening: 1000 } : sub)) },
        ),
      }))
      await settle(store)

      expect(tabs(wrapper).map(textOf)).toEqual(['⌘1現金', '⌘2普通預金/A銀行', '⌘3普通預金/B銀行'])
      expect(tabRemoveButtons(wrapper, '普通預金/B銀行')).toEqual([])
    })

    // 消した口座を相手科目に使うとタブがまた出る。そのときに、入力している口座が勝手に替わらない
    it.each([
      ['普通預金', '現金'],
      ['現金', '普通預金'],
    ])('出している「%s」のタブを消して、「%s」の行の相手科目に使っても、出しているタブは替わらない', async (removed, kept) => {
      const { wrapper, store } = await mountCashbook()
      await openUnusedBook(wrapper)
      if (removed !== '現金') await click(tabs(wrapper)[1])
      await removeTab(wrapper, removed)

      await focusNewRow(wrapper)
      await typeAndTab('5/12')
      await typeAndTab(removed)
      await focusField(fieldIn(newRow(wrapper), '支出'))
      await typeAndTab('10000')
      await settle(store)

      const selected = tabs(wrapper).filter((tab) => tab.attributes('aria-selected') === 'true')
      expect(tabs(wrapper)).toHaveLength(2)
      expect(selected.map(textOf).map((name) => name.replace(/^⌘\d/, ''))).toEqual([kept])
    })

    it('使っている口座が無い帳簿の「普通預金」のタブの「×」を押すと、「現金」だけになる。ファイルには書かない', async () => {
      const { wrapper, store, storage } = await mountCashbook()
      const before = await storage.readText(FOLDER_B, `${TEST_YEAR}.json`)
      await openUnusedBook(wrapper)
      expect(tabs(wrapper).map(textOf)).toEqual(['⌘1現金', '⌘2普通預金'])

      await removeTab(wrapper, '普通預金')
      await settle(store)

      expect(tabs(wrapper).map(textOf)).toEqual(['⌘1現金'])
      expect(selectedTabName(wrapper)).toBe('⌘1現金')
      expect(await storage.readText(FOLDER_B, `${TEST_YEAR}.json`)).toBe(before)
    })

    it('使っている口座が無い帳簿の「現金」のタブの「×」を押すと、「普通預金」だけになる。続けて「普通預金」も消すと、「現金」が「×」なしで出る', async () => {
      const { wrapper, store } = await mountCashbook()
      await openUnusedBook(wrapper)

      await removeTab(wrapper, '現金')
      await settle(store)

      expect(tabs(wrapper).map(textOf)).toEqual(['⌘1普通預金'])
      expect(selectedTabName(wrapper)).toBe('⌘1普通預金')

      await removeTab(wrapper, '普通預金')
      await settle(store)

      expect(tabs(wrapper).map(textOf)).toEqual(['⌘1現金'])
      expect(tabRemoveButtons(wrapper, '現金')).toEqual([])
    })

    it('使っている口座が無い帳簿で「現金」に行を入れても、「普通預金」のタブは「×」が付いたまま残る。「現金」の「×」は消える', async () => {
      const { wrapper, store } = await mountCashbook()
      await openUnusedBook(wrapper)
      expect(tabRemoveButtons(wrapper, '現金')).toHaveLength(1)

      await enterExpenseRow(wrapper, store, '架空の初めの行')

      expect(tabs(wrapper).map(textOf)).toEqual(['⌘1現金', '⌘2普通預金'])
      expect(tabRemoveButtons(wrapper, '現金')).toEqual([])
      expect(tabRemoveButtons(wrapper, '普通預金')).toHaveLength(1)
    })

    it('使っている口座がある帳簿では、使っていない「現金」「普通預金」のタブを出さない。使っているタブに「×」は無い', async () => {
      // 定期預金だけを使っている帳簿（開始残高を入れる）
      const storage = await storageWithLedgers([{ name: OFFICE_B, filing: 'blue', year: TEST_YEAR }])
      await editYearFile(storage, FOLDER_B, TEST_YEAR, (year) => ({
        ...year,
        accounts: year.accounts.map((account) => (account.name === '定期預金' ? { ...account, opening: 1000 } : account)),
      }))
      const { wrapper, session } = await mountApp(storage, NOW)

      await session.openBook(FOLDER_B)
      await flushPromises()

      expect(tabs(wrapper).map(textOf)).toEqual(['⌘1定期預金'])
      expect(tabRemoveButtons(wrapper, '定期預金')).toEqual([])
    })
  })
})

// 表の下のキーの案内（Issue 旧#31「変える文言」の出納帳、docs/design/Main.dc.html）。表に無い案内は変えない
describe('出納帳のキーの案内', () => {
  it('「tab 次の項目」から「行を離れると保存」までを、この順に出し、前の長い文は出さない', async () => {
    const { wrapper } = await mountCashbook()

    const text = textOf(wrapper.get('main'))
    expect(
      firstMissingInOrder(text, ['tab 次の項目', 'return 一覧を開く', '⌘Z 取り消し', '⌘⌫ 行を削除', '行を離れると保存']),
    ).toBeNull()
    for (const old of ['未入力なら前の行の値が入る', '自動で確定・保存', '行を追加']) expect(text).not.toContain(compact(old))
  })

  it('日付のキーの案内は + と - をいつも出し、T は今日が帳簿の年度の中にあるときだけ出す', async () => {
    const { wrapper } = await mountCashbook()
    expect(textOf(wrapper.get('main'))).toContain(compact('日付の欄で T 今日 + 翌日 - 前日'))

    const { wrapper: nextYear } = await mountCashbook(() => new Date(TEST_YEAR + 1, 0, 1, 9))
    expect(textOf(nextYear.get('main'))).toContain(compact('日付の欄で + 翌日 - 前日'))
  })

  it('口座のタブは、キーの札を名前の前に出す', async () => {
    const { wrapper } = await mountCashbook()

    const [first] = tabs(wrapper)
    // キーの名前は、今と同じキーの札（.k）で出す
    expect(first.findAll('.k').map(textOf)).toEqual(['⌘1'])
    expect(textOf(first)).toBe('⌘1現金')
  })
})

describe('出納帳の表', () => {
  it('見出しの列と、開始残高の行、日付順の行と残高を出す（伝票の配列の順ではない）', async () => {
    const { wrapper } = await mountCashbook()

    expect(
      firstMissingInOrder(tableText(wrapper), [...['番号', '日付', '相手科目', '補助科目', '摘要', '収入', '支出', '残高'], ...['期首', '開始残高'], ...CASH_ROWS]),
    ).toBeNull()
  })

  it('行の値が、見出しと同じ位置の列に入る（収入の行は収入の列、支出の行は支出の列）', async () => {
    const { wrapper } = await mountCashbook()

    const rows = tableRowsByColumn(wrapper)
    // rows[0] は開始残高の行
    expect(rows[1]).toEqual({ 番号: '1', 日付: '4/1', 相手科目: '売上高', 補助科目: '', 摘要: '見本の売上', 収入: '5,000', 支出: '', 残高: '5,000' })
    expect(rows[2]).toEqual({ 番号: '3', 日付: '4/20', 相手科目: '消耗品費', 補助科目: '', 摘要: '見本の封筒', 収入: '', 支出: '700', 残高: '4,300' })
  })

  it('ほかの kind の伝票で入った行にだけ「振伝」の印を出す', async () => {
    const { wrapper } = await mountCashbook()

    // 振替伝票の行（入力途中の伝票の赤い行を含む）の2行
    expect(tableText(wrapper).split('振伝')).toHaveLength(3)
    expect(firstMissingInOrder(tableText(wrapper), ['預け入れ', '振伝', '3,000'])).toBeNull()
  })

  it('入力途中の振替伝票の行は、残高を出さずに表に出し、残高にも入れない', async () => {
    const { wrapper } = await mountCashbook()

    // 残高の列は空のまま、行の下の文が続く
    expect(tableText(wrapper)).toContain('4/25消耗品費入力途中の見本振伝900入力途中の伝票です')
    expect(firstMissingInOrder(tableText(wrapper), ['見本の封筒', '4,300', '入力途中の見本', '預け入れ', '3,000', '1,300'])).toBeNull()
    expect(firstMissingInOrder(headingText(wrapper), ['現在の残高', '1,300'])).toBeNull()
  })

  it('見出しに、現在の残高と、今日の月の収入・支出を出す', async () => {
    const { wrapper } = await mountCashbook()

    expect(firstMissingInOrder(headingText(wrapper), ['現在の残高', '1,300', '5月の収入', '0', '5月の支出', '3,000'])).toBeNull()
  })

  it('開いたまま帳簿に伝票が入ると、同じ画面の行・残高・見出しの数値が変わる', async () => {
    const { wrapper, store } = await mountCashbook()
    expect(tableText(wrapper)).not.toContain('あとから足した売上')

    store.applyChange('year', (year) => ({
      ...year,
      vouchers: [
        ...year.vouchers,
        // 画面から来たばかりの伝票。番号と記帳日は、帳簿を置き換える所で入る
        {
          ...voucher({ id: 'v_aaaaaaaaaaa5', no: 5, date: '2026-04-05', kind: 'cashbook' }, { debit: cash(2000), credit: sales(2000), text: 'あとから足した売上' }),
          no: null,
          enteredAt: null,
        },
      ],
    }))
    await store.flushSaves()
    await flushPromises()

    expect(
      firstMissingInOrder(tableText(wrapper), [
        ...['4/1', '見本の売上', '5,000', '5,000'],
        ...['4/5', 'あとから足した売上', '2,000', '7,000'],
        ...['4/20', '見本の封筒', '700', '6,300'],
        ...['5/10', '預け入れ', '3,000', '3,300'],
      ]),
    ).toBeNull()
    expect(firstMissingInOrder(headingText(wrapper), ['現在の残高', '3,300'])).toBeNull()
  })
})

describe('出納帳の期間', () => {
  it('初めは全期間', async () => {
    const { wrapper } = await mountCashbook()

    expect(headingText(wrapper)).toContain(compact('期間：全期間'))
  })

  it('月を選ぶと、その月の行だけになり、開始残高と見出しの数値がその月のものになる', async () => {
    const { wrapper } = await mountCashbook()

    await choosePeriod(wrapper, { type: 'month', month: 5 })

    expect(headingText(wrapper)).toContain(compact('期間：5月'))
    // 5月の開始残高は、4月までの残高 4,300
    expect(firstMissingInOrder(tableText(wrapper), ['開始残高', '4,300', '5/10', '預け入れ', '3,000', '1,300'])).toBeNull()
    // 月の期間の開始残高の行は、日付の欄を空にする（「期首」は全期間のときだけ）
    expect(tableText(wrapper)).not.toContain('期首')
    expect(tableText(wrapper)).not.toContain('見本の売上')
    expect(tableText(wrapper)).not.toContain('見本の封筒')
    expect(firstMissingInOrder(headingText(wrapper), ['現在の残高', '1,300', '5月の収入', '0', '5月の支出', '3,000'])).toBeNull()
  })

  it('月を選んでから「前の月」を押すと、前の月の行と数値になる', async () => {
    const { wrapper } = await mountCashbook()
    await choosePeriod(wrapper, { type: 'month', month: 5 })

    await click(clickableByName(wrapper.get('main'), '前の月'))

    expect(headingText(wrapper)).toContain(compact('期間：4月'))
    expect(firstMissingInOrder(tableText(wrapper), ['開始残高', '4/1', '見本の売上', '5,000', '5,000', '4/20', '見本の封筒', '700', '4,300'])).toBeNull()
    expect(tableText(wrapper)).not.toContain('預け入れ')
    expect(firstMissingInOrder(headingText(wrapper), ['現在の残高', '4,300', '4月の収入', '5,000', '4月の支出', '700'])).toBeNull()
  })
})
