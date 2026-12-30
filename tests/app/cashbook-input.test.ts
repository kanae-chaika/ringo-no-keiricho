// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseDateInput } from '@core/input'
import { emptyCashbookRowInput, listCashbookTabs } from '@core/ledger'
import type { CashbookRowInput, Period } from '@core/ledger'
import type { DraftVoucherEntry, Voucher, VoucherEntry, YearFile } from '@core/model'
import PeriodSelect from '../../src/components/PeriodSelect.vue'
import type { LedgerStorage } from '../../src/storage/types'
import type { LedgerStore } from '../../src/stores/ledger'
import type { ComposingKind } from './cashbookInput'
import {
  activeField,
  activeFieldName,
  alertTexts,
  candidateTexts,
  clickRow,
  confirmComposition,
  errorFieldNames,
  fieldIn,
  focusField,
  focusNewRow,
  headingText,
  isDraftRow,
  leaveTable,
  newRow,
  press,
  pressComposing,
  readSavedYear,
  rowByColumn,
  rowContaining,
  rowText,
  rowTextWithPlaceholders,
  settle,
  startComposing,
  tableRows,
  typeAndTab,
  typeComposing,
  typeThroughInputMethod,
  typeText,
} from './cashbookInput'
import { confirmDelete } from './deleteConfirm'
import { click, clickableByName, compact, editYearFile, mountApp, storageWithLedgers, tabs, textOf, timeLabel } from './mountApp'
import { pageIdOf } from './pages'
import { ACCOUNT, TEST_YEAR, storageWithOpenRequests, yearFolderOf } from './support'
import { enterDate, enterLine, slipHeaders } from './transferPage'

enableAutoUnmount(afterEach)

// order「作るもの 1・3・4・5・6・7」。計算は core（tests/input-tab-order.test.ts、tests/ledger-usage.test.ts、
// tests/ledger-cashbook-input.test.ts）、履歴は store（tests/app/ledger-input.test.ts）で確かめ、
// ここでは、出納帳の画面からキーで入れたときに、それらがつながって動くことを確かめる。
// 今日は5月20日。
const NOW = () => new Date('2026-05-20T09:30:00+09:00')
const OFFICE = '架空の事業所'
const FOLDER = yearFolderOf(OFFICE, TEST_YEAR)

const COMPANY_C_ID = 's_aaaaaaaaaac1'
const COMPANY_D_ID = 's_aaaaaaaaaad1'

const cash = (amount: number): VoucherEntry => ({ accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount })
const supplies = (amount: number): VoucherEntry => ({ accountId: ACCOUNT.supplies, accountName: '消耗品費', subAccountId: null, subAccountName: null, amount })
const salesTo = (subAccountId: string, subAccountName: string, amount: number): VoucherEntry => ({
  accountId: ACCOUNT.sales,
  accountName: '売上高',
  subAccountId,
  subAccountName,
  amount,
})

function voucher(base: { id: string; no: number; date: string; kind: 'cashbook' | 'transfer' }, line: { debit: VoucherEntry; credit: VoucherEntry; text: string }): Voucher {
  return {
    ...base,
    closing: false,
    draft: false,
    origin: null,
    lines: [line],
    createdAt: '2026-04-21T10:00:00+09:00',
    enteredAt: '2026-04-21T10:00:00+09:00',
    businessPercent: null,
    updatedAt: '2026-04-21T10:00:00+09:00',
  }
}

// 現金（開始残高0）の行。売上高には補助科目がある（配列の順は C社・D社。使われた回数は D社が多い）。
//   4/1 no1 収入 5,000（売上高 D社）/ 4/2 no2 収入 3,000（売上高 D社）/ 4/10 no3 振替伝票 支出 700（消耗品費）
//   4/15 no4 支出 800（消耗品費）/ 4/20 no5 収入 5,500（売上高 C社）→ 残高 12,000
// いちばん下の行（新しい行の「前の行」）は、4/20・売上高・C社。
function withInputData(year: YearFile): YearFile {
  return {
    ...year,
    accounts: year.accounts.map((account) => {
      if (account.id !== ACCOUNT.sales) return account
      return {
        ...account,
        subAccounts: [
          { id: COMPANY_C_ID, name: 'C社', kana: 'CSHA', visible: true, opening: 0 },
          { id: COMPANY_D_ID, name: 'D社', kana: 'DSHA', visible: true, opening: 0 },
        ],
      }
    }),
    lastVoucherNo: 5,
    vouchers: [
      voucher({ id: 'v_aaaaaaaaaaa1', no: 1, date: '2026-04-01', kind: 'cashbook' }, { debit: cash(5000), credit: salesTo(COMPANY_D_ID, 'D社', 5000), text: '架空の売上その一' }),
      voucher({ id: 'v_aaaaaaaaaaa2', no: 2, date: '2026-04-02', kind: 'cashbook' }, { debit: cash(3000), credit: salesTo(COMPANY_D_ID, 'D社', 3000), text: '架空の売上その二' }),
      voucher({ id: 'v_aaaaaaaaaaa3', no: 3, date: '2026-04-10', kind: 'transfer' }, { debit: supplies(700), credit: cash(700), text: '振替の封筒' }),
      voucher({ id: 'v_aaaaaaaaaaa4', no: 4, date: '2026-04-15', kind: 'cashbook' }, { debit: supplies(800), credit: cash(800), text: '架空の封筒' }),
      voucher({ id: 'v_aaaaaaaaaaa5', no: 5, date: '2026-04-20', kind: 'cashbook' }, { debit: cash(5500), credit: salesTo(COMPANY_C_ID, 'C社', 5500), text: '架空の現金売上' }),
    ],
  }
}

const NO_ACCOUNT: DraftVoucherEntry = { accountId: null, accountName: null, subAccountId: null, subAccountName: null, amount: 1280 }

// 相手科目のない入力途中の行（4/18 支出 1,280）を足す。
function withDraftRow(year: YearFile): YearFile {
  const draft: Voucher = {
    id: 'v_aaaaaaaaaaa6',
    no: 6,
    date: '2026-04-18',
    closing: false,
    kind: 'cashbook',
    draft: true,
    origin: null,
    lines: [{ debit: NO_ACCOUNT, credit: cash(1280), text: '架空の途中' }],
    createdAt: '2026-04-21T10:00:00+09:00',
    // 番号を持つ入力途中の伝票は、帳簿に入ったあと入力途中に戻ったもの（保存形式.md 4.7）なので、記帳日も持つ
    enteredAt: '2026-04-21T10:00:00+09:00',
    businessPercent: null,
    updatedAt: '2026-04-21T10:00:00+09:00',
  }
  return { ...year, lastVoucherNo: Math.max(year.lastVoucherNo, 6), vouchers: [...year.vouchers, draft] }
}

function closed(year: YearFile): YearFile {
  return { ...year, status: 'closed', closedAt: '2026-05-10T09:30:00+09:00' }
}

// 2行目からの入力途中の行を、帳簿に直接足す（画面では、いちばん下の赤い行が残っている間、新しい行に入れないため）
function addDraftRow(store: LedgerStore, input: Partial<CashbookRowInput>): void {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  const tab = listCashbookTabs(store.year.value, []).find((item) => item.accountId === ACCOUNT.cash)
  if (tab === undefined) throw new Error('現金のタブがない')
  store.saveCashbookRow({ voucherId: null, tab, input: { ...emptyCashbookRowInput(), ...input } })
}

async function mountInput(...edits: ((year: YearFile) => YearFile)[]) {
  const storage = await storageWithLedgers([{ name: OFFICE, filing: 'blue', year: TEST_YEAR }])
  await editYearFile(storage, FOLDER, TEST_YEAR, (year) => edits.reduce((current, edit) => edit(current), withInputData(year)))
  const mounted = await mountApp(storage, NOW)
  await mounted.session.openBook(FOLDER)
  await flushPromises()
  return { ...mounted, storage }
}

// 開いている候補のうち、名前が names のどれかである項目を、出ている順に名前で返す。
// 項目の文字は「KANA + 名前」なので、名前で終わる項目を探す。
function candidateNames(wrapper: VueWrapper, names: string[]): string[] {
  const texts = candidateTexts(wrapper)
  if (texts === null) throw new Error('候補の一覧が開いていない')
  return texts.flatMap((text) => names.filter((name) => text.endsWith(name)))
}

async function choosePeriod(wrapper: VueWrapper, period: Period): Promise<void> {
  wrapper.getComponent(PeriodSelect).vm.$emit('update:modelValue', period)
  await flushPromises()
}

// 保存先の伝票を、摘要で探す。
async function savedVoucherByText(storage: Parameters<typeof readSavedYear>[0], text: string): Promise<Voucher | undefined> {
  const year = await readSavedYear(storage, FOLDER, TEST_YEAR)
  return year.vouchers.find((item) => item.lines[0]?.text === text)
}

// 新しい行に、消耗品費の支出 1,280 を入れる。最後の金額の欄まで進み、まだ行を離れない。
async function typeExpenseRow(wrapper: VueWrapper, date: string, text: string): Promise<void> {
  await focusNewRow(wrapper)
  await typeAndTab(date)
  await typeAndTab('消耗')
  await typeAndTab(text)
  await typeText('1280')
}

// 入力の欄が出ている行の数
const inputRowCount = (wrapper: VueWrapper): number =>
  tableRows(wrapper).filter((row) => row.querySelector('.cell-input:not(.has-error)') !== null).length

describe('tab の止まり方', () => {
  it('相手科目が経費（補助科目なし）のとき、日付 → 相手科目 → 摘要 → 支出 と止まる', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    expect(activeFieldName()).toBe('日付')

    await typeAndTab('5/3')
    expect(activeFieldName()).toBe('相手科目')
    await typeAndTab('消耗')
    expect(activeFieldName()).toBe('摘要')
    await typeAndTab('架空の筆記具')

    expect(activeFieldName()).toBe('支出')
  })

  it('相手科目が売上（補助科目あり）のとき、補助科目に止まって候補が自動で開き、摘要の次は収入に止まる', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')

    await typeAndTab('売上高')

    expect(activeFieldName()).toBe('補助科目')
    // よく使う順（D社が2回、C社が1回）。「（補助科目なし）」は選べない。
    expect(candidateNames(wrapper, ['D社', 'C社', '（補助科目なし）'])).toEqual(['D社', 'C社'])

    await typeAndTab('d')
    expect(activeFieldName()).toBe('摘要')
    await typeAndTab('架空の売上その三')
    expect(activeFieldName()).toBe('収入')
  })

  it('shift + tab で戻るときは、補助科目のない科目でも補助科目を通る', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('消耗')
    expect(activeFieldName()).toBe('摘要')

    await press('Tab', { shiftKey: true })
    expect(activeFieldName()).toBe('補助科目')
    await press('Tab', { shiftKey: true })
    expect(activeFieldName()).toBe('相手科目')
  })

  it('tab は、ブラウザの既定の移動を止める', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeText('5/3')

    const event = await press('Tab')

    expect(event.defaultPrevented).toBe(true)
  })
})

describe('候補', () => {
  async function atCounterpart(wrapper: VueWrapper): Promise<void> {
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
  }

  it('打ち始める前は候補が出ず、KANA（ts）を打つと候補が出る', async () => {
    const { wrapper } = await mountInput()
    await atCounterpart(wrapper)
    expect(candidateTexts(wrapper)).toBeNull()

    await typeText('ts')

    const candidates = candidateTexts(wrapper)
    expect(candidates?.some((item) => item.endsWith('通信費'))).toBe(true)
    expect(candidates?.some((item) => item.endsWith('売上高'))).toBe(false)
  })

  it('名前の一部（消耗）でも探せる', async () => {
    const { wrapper } = await mountInput()
    await atCounterpart(wrapper)

    await typeText('消耗')

    expect(candidateTexts(wrapper)).toHaveLength(1)
    expect(candidateNames(wrapper, ['消耗品費'])).toEqual(['消耗品費'])
  })

  it('return は、候補で選んでいるものを確定して欄から出る。次の欄へは進まず、続けて tab を押すと次の欄へ進む', async () => {
    const { wrapper } = await mountInput()
    await atCounterpart(wrapper)
    await typeText('ts')

    await press('Enter')

    expect(fieldIn(newRow(wrapper), '相手科目').value).toBe('通信費')
    expect(candidateTexts(wrapper)).toBeNull()
    // どの欄にもカーソルが無い
    expect(activeFieldName()).toBe('')

    await press('Tab')
    expect(activeFieldName()).toBe('摘要')
  })

  it('空のまま return を押すと、全件の候補がよく使う順に開き、欄からは出ない', async () => {
    const { wrapper, store } = await mountInput()
    await atCounterpart(wrapper)

    await press('Enter')

    expect(activeFieldName()).toBe('相手科目')
    // 絞り込んでいない（科目のほぼ全部が出る）
    expect(candidateTexts(wrapper)?.length).toBeGreaterThanOrEqual(store.year.value!.accounts.length - 1)
    // 同じ区分（販売費及び一般管理費）で、配列の順は通信費が先。使われた回数は消耗品費が多い。
    expect(candidateNames(wrapper, ['通信費', '消耗品費'])).toEqual(['消耗品費', '通信費'])
  })

  it('esc で候補を閉じる', async () => {
    const { wrapper } = await mountInput()
    await atCounterpart(wrapper)
    await typeText('ts')
    expect(candidateTexts(wrapper)).not.toBeNull()

    await press('Escape')

    expect(candidateTexts(wrapper)).toBeNull()
    expect(activeFieldName()).toBe('相手科目')
  })

  it('摘要の候補に、その相手科目で過去に入れた摘要が出る', async () => {
    const { wrapper } = await mountInput()
    await atCounterpart(wrapper)
    await typeAndTab('消耗')
    expect(activeFieldName()).toBe('摘要')

    await typeText('封筒')

    // 消耗品費で入れた摘要は「振替の封筒」「架空の封筒」。
    expect([...(candidateTexts(wrapper) ?? [])].sort()).toEqual(['振替の封筒', '架空の封筒'].sort())
  })
})

describe('空のまま tab', () => {
  it('新しい行は空で始まり、入る予定の値（前の行の日付・相手科目・補助科目）を見せる', async () => {
    const { wrapper } = await mountInput()

    await focusNewRow(wrapper)

    const row = newRow(wrapper)
    expect(Array.from(row.querySelectorAll('input')).every((input) => input.value === '')).toBe(true)
    const shown = rowTextWithPlaceholders(row)
    expect(shown).toContain('4/20')
    expect(shown).toContain('売上高')
    expect(shown).toContain('C社')
    // 摘要と金額は、入る予定の値にしない
    expect(shown).not.toContain('架空の現金売上')
    expect(shown).not.toContain('5,500')
  })

  it('空のまま tab を押すと、日付・相手科目・補助科目に前の行の値が入り、確定した伝票もその値になる', async () => {
    const { wrapper, store, storage } = await mountInput()
    await focusNewRow(wrapper)

    await press('Tab')
    expect(activeFieldName()).toBe('相手科目')
    await press('Tab')
    // 前の行の相手科目（売上高）には補助科目があるので、補助科目に止まる
    expect(activeFieldName()).toBe('補助科目')
    await press('Tab')
    expect(activeFieldName()).toBe('摘要')
    await typeAndTab('架空の続きの売上')
    expect(activeFieldName()).toBe('収入')
    await typeAndTab('1200')
    await settle(store)

    // 補助科目は、候補の先頭（D社）ではなく、前の行の C社
    expect(await savedVoucherByText(storage, '架空の続きの売上')).toMatchObject({
      date: '2026-04-20',
      draft: false,
      lines: [{ debit: cash(1200), credit: salesTo(COMPANY_C_ID, 'C社', 1200), text: '架空の続きの売上' }],
    })
  })

  it('離れて赤く残った行に戻っても、空の欄に前の行の値を見せ、空のまま tab で入る（摘要には入らない）', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('99/99')
    await leaveTable(wrapper)
    expect(isDraftRow(newRow(wrapper))).toBe(true)

    await clickRow(newRow(wrapper))
    await focusField(fieldIn(newRow(wrapper), '日付'))
    await typeText('')
    expect(rowTextWithPlaceholders(newRow(wrapper))).toContain('4/20売上高C社')

    await press('Tab')
    await press('Tab')
    await press('Tab')

    const row = newRow(wrapper)
    expect([fieldIn(row, '日付').value, fieldIn(row, '相手科目').value, fieldIn(row, '補助科目').value]).toEqual(['4/20', '売上高', 'C社'])
    await press('Tab')
    expect(fieldIn(newRow(wrapper), '摘要').value).toBe('')
  })

  it('一度確定した行（番号のある行）が赤くなったときも、空の欄に前の行の値を見せ、空のまま tab で入る', async () => {
    const { wrapper } = await mountInput()
    const row = (): Element => rowContaining(wrapper, '架空の売上その二')
    await clickRow(row())
    await focusField(fieldIn(row(), '相手科目'))
    await typeText('')
    await leaveTable(wrapper)
    expect(isDraftRow(row())).toBe(true)
    expect(rowByColumn(row())['番号']).toBe('2')

    await clickRow(row())
    await focusField(fieldIn(row(), '相手科目'))
    expect(fieldIn(row(), '相手科目').placeholder).toBe('売上高')
    await press('Tab')

    expect(fieldIn(row(), '相手科目').value).toBe('売上高')
  })

  it('確定した行の欄を空にしても、前の行の値を見せず、tab でも入らない', async () => {
    const { wrapper } = await mountInput()
    await clickRow(rowContaining(wrapper, '架空の現金売上'))
    const row = (): Element => tableRows(wrapper).filter((item) => item.classList.contains('editing'))[0]
    await focusField(fieldIn(row(), '日付'))
    await typeText('')

    expect(fieldIn(row(), '日付').placeholder).toBe('')
    await press('Tab')
    expect(fieldIn(row(), '日付').value).toBe('')
  })

  it('摘要と金額には、前の行の値が入らない', async () => {
    const { wrapper, store, storage } = await mountInput()
    await focusNewRow(wrapper)
    await press('Tab')
    await press('Tab')
    await press('Tab')
    expect(activeFieldName()).toBe('摘要')

    await press('Tab')
    expect(activeFieldName()).toBe('収入')
    await typeText('0')
    await leaveTable(wrapper)
    await settle(store)

    const saved = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(saved.vouchers).toHaveLength(6)
    // 入力途中の伝票は、帳簿に入るまで番号を持たない（保存形式.md 4.3）
    const added = saved.vouchers.find((item) => item.no === null)
    // 金額（0）を帳簿に入れられないので入力途中。摘要は空のまま。
    expect(added).toMatchObject({ kind: 'cashbook', draft: true, date: '2026-04-20' })
    expect(added?.lines[0].text).toBe('')
    expect(added?.lines[0].debit?.amount).toBeNull()
    expect(added?.lines[0].credit?.amount).toBeNull()
  })

  it('何も入れずにいちばん下の行で ↓ を押しても、伝票は増えない（薄く見せた値は入っていない）', async () => {
    const { wrapper, store, storage } = await mountInput()
    await focusNewRow(wrapper)

    await press('ArrowDown')
    await settle(store)

    expect((await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers).toHaveLength(5)
  })
})

describe('日付の欄', () => {
  const dateOf = (input: string) => parseDateInput(input, TEST_YEAR)

  it('T で今日の日付が入る（キーの文字は欄に入らない）', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)

    const event = await press('t')

    expect(event.defaultPrevented).toBe(true)
    expect(activeFieldName()).toBe('日付')
    expect(dateOf(activeField().value)).toEqual({ isValid: true, date: '2026-05-20' })
  })

  it('欄が空のとき、+ で前の行の1日後、- で前の行の1日前が入る', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)

    await press('+')
    expect(dateOf(activeField().value)).toEqual({ isValid: true, date: '2026-04-21' })

    await typeText('')
    await press('-')
    expect(dateOf(activeField().value)).toEqual({ isValid: true, date: '2026-04-19' })
  })

  it('日付が入っているとき、+ と - は、その日付から1日ずつ動かす', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeText('5/31')

    await press('+')
    expect(dateOf(activeField().value)).toEqual({ isValid: true, date: '2026-06-01' })
    await press('-')
    await press('-')
    expect(dateOf(activeField().value)).toEqual({ isValid: true, date: '2026-05-30' })
  })

  it.each(['t', 'ｔ', 'Ｔ'])('日本語入力がオンでも、T（変換中の文字は「%s」）で今日の日付が入り、欄に留まる', async (text) => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)

    await typeComposing(text)

    expect(activeFieldName()).toBe('日付')
    expect(activeField().value).toBe('5/20')
    expect(alertTexts(wrapper)).toEqual([])
  })

  it('日本語入力がオンでも、+（「＋」）と -（「ー」）は、入っている日付から1日ずつ動かす', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeText('5/31')

    await typeComposing('＋')
    expect(activeField().value).toBe('6/1')
    await typeComposing('ー')
    await typeComposing('ー')
    expect(activeField().value).toBe('5/30')
  })

  it('日本語入力が変換を通さずに入れた - と + でも、入っている日付から1日ずつ動かす', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeText('5/31')

    await typeThroughInputMethod('+')
    expect(activeField().value).toBe('6/1')
    await typeThroughInputMethod('-')
    await typeThroughInputMethod('-')
    expect(activeField().value).toBe('5/30')
    expect(activeFieldName()).toBe('日付')
  })

  it.each([
    ['１／５ー', '1/4'],
    ['１／５＋', '1/6'],
    ['１０５ー', '1/4'],
    ['１／５ｔ', '5/20'],
  ])('日付と日付のキーを続けて打ち、全体が変換中（「%s」）でも、打った日付から動かす', async (text, expected) => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)

    await typeComposing(text)

    expect(activeField().value).toBe(expected)
    expect(activeFieldName()).toBe('日付')
  })

  it('変換中の文字が日付として読めないときは、日付のキーの文字だけを除き、打った文字は残す', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)

    await typeComposing('１／ー')

    expect(activeField().value).toBe('１／')
  })

  it('貼り付けた「-」は、日付のキーとして扱わない', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeText('5/31')

    await typeThroughInputMethod('-', 'insertFromPaste')

    expect(activeField().value).toBe('5/31-')
  })

  it('日本語入力がオンのまま数字を打っても、変換中にしない。打つ間は全角のままで、tab で次の欄へ進むと半角になる', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)

    await typeComposing('１')
    await typeComposing('２')
    expect(activeField().value).toBe('１２')
    await typeComposing('３')
    expect(activeField().value).toBe('１２３')
    expect(activeFieldName()).toBe('日付')

    await press('Tab')
    expect(activeFieldName()).toBe('相手科目')
    expect(fieldIn(newRow(wrapper), '日付').value).toBe('1/23')
    expect(alertTexts(wrapper)).toEqual([])
  })

  it('存在しない日付（2/30）は、欄を出ると理由が出て、入れた値は消えず、次の欄へ進める', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    expect(alertTexts(wrapper)).toEqual([])

    await typeAndTab('2/30')

    expect(alertTexts(wrapper).filter((text) => text.includes('2月30日はありません'))).toHaveLength(1)
    expect(rowText(newRow(wrapper))).toContain('2/30')
    expect(activeFieldName()).toBe('相手科目')
  })

  it('存在する日付では、理由は出ない', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)

    await typeAndTab('2/28')

    expect(alertTexts(wrapper)).toEqual([])
  })
})

describe('確定と入力途中', () => {
  it('そろった行は、行を離れた時点で、draft が偽・kind が cashbook・行が1つの伝票として保存され、表と残高に出る', async () => {
    const { wrapper, store, storage } = await mountInput()
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')
    await settle(store)
    // 欄を移っただけでは保存しない
    expect((await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers).toHaveLength(5)

    await press('Tab')
    await settle(store)

    const saved = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(saved.vouchers).toHaveLength(6)
    expect(saved.vouchers.find((item) => item.no === 6)).toMatchObject({
      date: '2026-05-03',
      closing: false,
      kind: 'cashbook',
      draft: false,
      origin: null,
      lines: [{ debit: supplies(1280), credit: cash(1280), text: '架空の筆記具' }],
    })
    expect(rowByColumn(rowContaining(wrapper, '架空の筆記具'))).toEqual({
      番号: '6',
      日付: '5/3',
      相手科目: '消耗品費',
      補助科目: '',
      摘要: '架空の筆記具',
      収入: '',
      支出: '1,280',
      残高: '10,720',
    })
    expect(isDraftRow(rowContaining(wrapper, '架空の筆記具'))).toBe(false)
    expect(headingText(wrapper)).toContain(compact('現在の残高10,720'))
    // 全期間のままなら、期間は移らない
    expect(headingText(wrapper)).toContain(compact('期間：全期間'))
  })

  it('入力を保存すると、ヘッダーに「保存しました」と時刻が出る', async () => {
    const { wrapper, store } = await mountInput()
    expect(textOf(wrapper.get('header'))).not.toContain('保存しました')
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')

    await press('Tab')
    await settle(store)

    expect(textOf(wrapper.get('header').get('[role="status"]'))).toBe(`保存しました${timeLabel(NOW())}`)
  })

  it('いちばん下の行で ↓ を押すと、入れていた行が確定し、新しい空の行ができる', async () => {
    const { wrapper, store, storage } = await mountInput()
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')

    await press('ArrowDown')
    await settle(store)

    expect(await savedVoucherByText(storage, '架空の筆記具')).toMatchObject({ draft: false, kind: 'cashbook' })
    const lastRow = newRow(wrapper)
    expect(rowText(lastRow)).not.toContain('架空の筆記具')
    expect(Array.from(lastRow.querySelectorAll('input')).every((input) => input.value === '')).toBe(true)
  })

  it('そろわない行（金額なし）は、draft が真で保存され、離れたあとに赤くなり、理由が出て、残高には入らない', async () => {
    const { wrapper, store, storage } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('消耗')
    await typeAndTab('架空の途中の行')
    expect(activeFieldName()).toBe('支出')
    // 入力している最中の行は赤くしない
    expect(tableRows(wrapper).filter(isDraftRow)).toEqual([])
    expect(alertTexts(wrapper)).toEqual([])

    await leaveTable(wrapper)
    await settle(store)

    expect(await savedVoucherByText(storage, '架空の途中の行')).toMatchObject({ kind: 'cashbook', draft: true, date: '2026-05-03' })
    expect(store.saveError.value).toBeNull()
    expect(isDraftRow(rowContaining(wrapper, '架空の途中の行'))).toBe(true)
    const alerts = alertTexts(wrapper)
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toBe('金額を入れてください')
    expect(headingText(wrapper)).toContain(compact('現在の残高12,000'))
  })

  it('相手科目のない入力途中の行は、赤くなり、「相手科目を入れてください」が出る', async () => {
    const { wrapper } = await mountInput(withDraftRow)

    const row = rowContaining(wrapper, '架空の途中')

    expect(isDraftRow(row)).toBe(true)
    expect(rowText(row)).toContain('4/18')
    expect(rowText(row)).toContain('1,280')
    expect(alertTexts(wrapper)).toEqual(['相手科目を入れてください'])
    // 赤くするのは入力途中の行だけ
    expect(tableRows(wrapper).filter(isDraftRow)).toHaveLength(1)
  })

  it('入力途中の行を入力している最中は赤くせず、離れると（そろっていなければ）また赤くなる', async () => {
    const { wrapper, store } = await mountInput(withDraftRow)
    const index = tableRows(wrapper).indexOf(rowContaining(wrapper, '架空の途中'))

    await clickRow(tableRows(wrapper)[index])
    await focusField(fieldIn(tableRows(wrapper)[index], '摘要'))

    expect(isDraftRow(tableRows(wrapper)[index])).toBe(false)

    await clickRow(rowContaining(wrapper, '架空の封筒'))
    await settle(store)

    expect(isDraftRow(rowContaining(wrapper, '架空の途中'))).toBe(true)
  })

  it('入力途中の行に相手科目を入れて離れると、確定した伝票になり、赤が消えて残高に入る', async () => {
    const { wrapper, store, storage } = await mountInput(withDraftRow)
    const index = tableRows(wrapper).indexOf(rowContaining(wrapper, '架空の途中'))
    await clickRow(tableRows(wrapper)[index])
    await focusField(fieldIn(tableRows(wrapper)[index], '相手科目'))

    await typeAndTab('消耗')
    await clickRow(rowContaining(wrapper, '架空の封筒'))
    await settle(store)

    expect(await savedVoucherByText(storage, '架空の途中')).toMatchObject({
      id: 'v_aaaaaaaaaaa6',
      no: 6,
      date: '2026-04-18',
      draft: false,
      lines: [{ debit: supplies(1280), credit: cash(1280), text: '架空の途中' }],
    })
    expect(isDraftRow(rowContaining(wrapper, '架空の途中'))).toBe(false)
    expect(alertTexts(wrapper)).toEqual([])
    expect(headingText(wrapper)).toContain(compact('現在の残高10,720'))
  })

  it('確定した行を押して金額を直し、離れると、同じ伝票が書き換わる', async () => {
    const { wrapper, store, storage } = await mountInput()
    const index = tableRows(wrapper).indexOf(rowContaining(wrapper, '架空の封筒'))
    await clickRow(tableRows(wrapper)[index])
    await focusField(fieldIn(tableRows(wrapper)[index], '支出'))

    await typeAndTab('900')
    await settle(store)

    const saved = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(saved.vouchers).toHaveLength(5)
    expect(saved.vouchers.find((item) => item.id === 'v_aaaaaaaaaaa4')).toMatchObject({
      no: 4,
      date: '2026-04-15',
      draft: false,
      lines: [{ debit: supplies(900), credit: cash(900), text: '架空の封筒' }],
    })
    expect(headingText(wrapper)).toContain(compact('現在の残高11,900'))
  })
})

// 先頭が式の記号の摘要は、必要な欄が空のときと同じく入力途中になり、摘要の欄の下に理由が出る（要件定義.md 4章・5.1、Issue 旧#35）。
describe('先頭が式の記号の摘要', () => {
  // 理由の文言と、出している表の列（gridColumn の始まり）
  function alertsWithColumn(wrapper: VueWrapper): { message: string; column: string }[] {
    return wrapper.findAll('[role="alert"]').map((alert) => ({ message: textOf(alert), column: (alert.element as HTMLElement).style.gridColumn.split('/')[0].trim() }))
  }

  it.each([
    ['－', '－振込手数料'],
    ['=', '=架空の売上分'],
    ['−', '−架空の手数料'],
  ])('先頭が「%s」の摘要の行は、離れると draft が真で保存され、赤くなり、摘要の欄の下に理由が出る', async (symbol, text) => {
    const { wrapper, store, storage } = await mountInput()
    await typeExpenseRow(wrapper, '5/3', text)

    await leaveTable(wrapper)
    await settle(store)

    expect(await savedVoucherByText(storage, text)).toMatchObject({ kind: 'cashbook', draft: true, date: '2026-05-03' })
    expect(isDraftRow(rowContaining(wrapper, text))).toBe(true)
    // 摘要の理由には「」を付けない（InputStates.dc.html の5）
    expect(alertsWithColumn(wrapper)).toEqual([{ message: `摘要の先頭に「${symbol}」は使えません`, column: '5' }])
    // 入力途中の行は残高に入らない
    expect(headingText(wrapper)).toContain(compact('現在の残高12,000'))
  })

  it('入力している最中でも、摘要の欄を離れると理由が出て、行はまだ赤くしない', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('消耗')

    await typeAndTab('＋架空の追加分')

    expect(activeFieldName()).toBe('支出')
    expect(alertTexts(wrapper)).toEqual(['摘要の先頭に「＋」は使えません'])
    expect(tableRows(wrapper).filter(isDraftRow)).toEqual([])
  })

  it.each([
    ['先頭の @', '@架空の店名'],
    ['2文字目の -', '振-込手数料'],
    ['2文字目より後の ＝', '架空＝摘要'],
  ])('%sの摘要の行は、確定した伝票になり、理由は出ない', async (_label, text) => {
    const { wrapper, store, storage } = await mountInput()
    await typeExpenseRow(wrapper, '5/3', text)

    await press('Tab')
    await settle(store)

    expect(await savedVoucherByText(storage, text)).toMatchObject({ kind: 'cashbook', draft: false, no: 6 })
    expect(isDraftRow(rowContaining(wrapper, text))).toBe(false)
    expect(alertTexts(wrapper)).toEqual([])
  })

  // 帳簿にある記号の摘要は変えない。出しただけ・押して何も変えずに離れただけでは、入力途中に戻らない
  const withSymbolRow = (year: YearFile): YearFile => ({
    ...year,
    vouchers: year.vouchers.map((item) => (item.id === 'v_aaaaaaaaaaa4' ? ({ ...item, lines: [{ ...item.lines[0], text: '-架空の振込手数料' }] } as Voucher) : item)),
  })

  it('帳簿にある記号の摘要の確定した行は、赤くならず理由も出ない。押して何も変えずに離れても、帳簿は変わらない', async () => {
    const { wrapper, store, storage } = await mountInput(withSymbolRow)
    const before = await readSavedYear(storage, FOLDER, TEST_YEAR)

    expect(isDraftRow(rowContaining(wrapper, '-架空の振込手数料'))).toBe(false)
    expect(alertTexts(wrapper)).toEqual([])

    const index = tableRows(wrapper).indexOf(rowContaining(wrapper, '-架空の振込手数料'))
    await clickRow(tableRows(wrapper)[index])
    await focusField(fieldIn(tableRows(wrapper)[index], '摘要'))
    await focusField(fieldIn(tableRows(wrapper)[index], '支出'))
    await clickRow(newRow(wrapper))
    await focusField(fieldIn(newRow(wrapper), '日付'))
    await settle(store)

    expect(await readSavedYear(storage, FOLDER, TEST_YEAR)).toEqual(before)
    expect(isDraftRow(rowContaining(wrapper, '-架空の振込手数料'))).toBe(false)
    expect(alertTexts(wrapper)).toEqual([])
    expect(store.canUndo.value).toBe(false)
  })

  it('帳簿にある記号の摘要の行の金額を直して離れると、入力途中になり、摘要の欄の下に理由が出る', async () => {
    const { wrapper, store, storage } = await mountInput(withSymbolRow)
    const index = tableRows(wrapper).indexOf(rowContaining(wrapper, '-架空の振込手数料'))
    await clickRow(tableRows(wrapper)[index])
    await focusField(fieldIn(tableRows(wrapper)[index], '支出'))

    await typeAndTab('900')
    await clickRow(newRow(wrapper))
    await focusField(fieldIn(newRow(wrapper), '日付'))
    await settle(store)

    expect(await savedVoucherByText(storage, '-架空の振込手数料')).toMatchObject({ id: 'v_aaaaaaaaaaa4', draft: true })
    expect(isDraftRow(rowContaining(wrapper, '-架空の振込手数料'))).toBe(true)
    expect(alertTexts(wrapper)).toEqual(['摘要の先頭に「-」は使えません'])
  })

  it('帳簿にある記号の摘要の確定した行は、何も変えずに摘要の欄から支出の欄へ移っても、理由が出ない', async () => {
    const { wrapper } = await mountInput(withSymbolRow)
    const index = tableRows(wrapper).indexOf(rowContaining(wrapper, '-架空の振込手数料'))
    await clickRow(tableRows(wrapper)[index])
    await focusField(fieldIn(tableRows(wrapper)[index], '摘要'))

    await focusField(fieldIn(tableRows(wrapper)[index], '支出'))

    expect(activeFieldName()).toBe('支出')
    expect(alertTexts(wrapper)).toEqual([])
  })

  it('帳簿にある記号の摘要の確定した行でも、摘要の欄を離れたあとに金額を変えると、行を離れる前に理由が出る', async () => {
    const { wrapper } = await mountInput(withSymbolRow)
    const index = tableRows(wrapper).indexOf(rowContaining(wrapper, '-架空の振込手数料'))
    await clickRow(tableRows(wrapper)[index])
    await focusField(fieldIn(tableRows(wrapper)[index], '摘要'))
    await focusField(fieldIn(tableRows(wrapper)[index], '支出'))

    await typeText('900')

    expect(activeFieldName()).toBe('支出')
    expect(alertTexts(wrapper)).toEqual(['摘要の先頭に「-」は使えません'])
  })

  it('入力途中として保存してある記号の摘要の行は、何も変えずに摘要の欄から支出の欄へ移ると、理由が出る', async () => {
    const { wrapper, store } = await mountInput()
    await typeExpenseRow(wrapper, '5/3', '-振込手数料')
    await press('Tab')
    await settle(store)
    const index = tableRows(wrapper).indexOf(rowContaining(wrapper, '-振込手数料'))
    await clickRow(tableRows(wrapper)[index])
    await focusField(fieldIn(tableRows(wrapper)[index], '摘要'))

    await focusField(fieldIn(tableRows(wrapper)[index], '支出'))

    expect(activeFieldName()).toBe('支出')
    expect(alertTexts(wrapper)).toEqual(['摘要の先頭に「-」は使えません'])
  })

  it('入力途中になった記号の摘要を直して離れると、確定した伝票になり、赤と理由が消える', async () => {
    const { wrapper, store, storage } = await mountInput()
    await typeExpenseRow(wrapper, '5/3', '-振込手数料')
    await press('Tab')
    await settle(store)
    const index = tableRows(wrapper).indexOf(rowContaining(wrapper, '-振込手数料'))

    await clickRow(tableRows(wrapper)[index])
    await focusField(fieldIn(tableRows(wrapper)[index], '摘要'))
    await typeAndTab('振込手数料')
    await clickRow(rowContaining(wrapper, '架空の封筒'))
    await settle(store)

    expect(await savedVoucherByText(storage, '振込手数料')).toMatchObject({ draft: false, no: 6 })
    expect(isDraftRow(rowContaining(wrapper, '振込手数料'))).toBe(false)
    expect(alertTexts(wrapper)).toEqual([])
  })
})

describe('行の削除', () => {
  it('入力している行で command + delete を押すと、伝票が消えて保存され、表と残高から消える', async () => {
    const { wrapper, store, storage } = await mountInput()
    const index = tableRows(wrapper).indexOf(rowContaining(wrapper, '架空の封筒'))
    await clickRow(tableRows(wrapper)[index])
    await focusField(fieldIn(tableRows(wrapper)[index], '摘要'))

    await press('Backspace', { metaKey: true })
    // 帳簿に入った行なので、確認の窓が出る（Issue 旧#30）
    await confirmDelete()
    await settle(store)

    const saved = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(saved.vouchers.map((item) => item.id)).toEqual(['v_aaaaaaaaaaa1', 'v_aaaaaaaaaaa2', 'v_aaaaaaaaaaa3', 'v_aaaaaaaaaaa5'])
    expect(tableRows(wrapper).filter((row) => rowText(row).includes('架空の封筒'))).toEqual([])
    expect(headingText(wrapper)).toContain(compact('現在の残高12,800'))
  })
})

describe('ほかの kind の伝票で入った行', () => {
  it('「振伝」の印とともに表に出て、押しても行は入力の欄にならず、command + delete で伝票は消えない', async () => {
    const { wrapper, store, storage } = await mountInput()
    const index = tableRows(wrapper).indexOf(rowContaining(wrapper, '振替の封筒'))
    expect(rowByColumn(tableRows(wrapper)[index])).toMatchObject({ 日付: '4/10', 相手科目: '消耗品費', 摘要: '振替の封筒振伝', 支出: '700' })

    await clickRow(tableRows(wrapper)[index])
    await press('Backspace', { metaKey: true })
    await settle(store)

    expect(tableRows(wrapper)[index].querySelectorAll('input')).toHaveLength(0)
    const saved = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(saved.vouchers.find((item) => item.id === 'v_aaaaaaaaaaa3')).toMatchObject({ kind: 'transfer', date: '2026-04-10' })
    expect(saved.vouchers).toHaveLength(5)
  })
})

describe('取り消し・やり直しのキー', () => {
  it('command + Z で入れた行が消え、shift + command + Z で戻る。どちらも保存され、ブラウザの動きを止める', async () => {
    const { wrapper, store, storage } = await mountInput()
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')
    await press('Tab')
    await settle(store)

    const undo = await press('z', { metaKey: true })
    await settle(store)

    expect(undo.defaultPrevented).toBe(true)
    expect(await savedVoucherByText(storage, '架空の筆記具')).toBeUndefined()
    expect(tableRows(wrapper).filter((row) => rowText(row).includes('架空の筆記具'))).toEqual([])
    expect(headingText(wrapper)).toContain(compact('現在の残高12,000'))

    const redo = await press('Z', { metaKey: true, shiftKey: true })
    await settle(store)

    expect(redo.defaultPrevented).toBe(true)
    expect(await savedVoucherByText(storage, '架空の筆記具')).toMatchObject({ draft: false, no: 6 })
    expect(rowByColumn(rowContaining(wrapper, '架空の筆記具'))).toMatchObject({ 日付: '5/3', 支出: '1,280', 残高: '10,720' })
  })

  it('command + Z を3回押すと、行の追加・編集・削除の3つが戻る', async () => {
    const { wrapper, store, storage } = await mountInput()
    // 追加
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')
    await press('Tab')
    await settle(store)
    // 編集（4/15 の支出を 900 に）
    let index = tableRows(wrapper).indexOf(rowContaining(wrapper, '架空の封筒'))
    await clickRow(tableRows(wrapper)[index])
    await focusField(fieldIn(tableRows(wrapper)[index], '支出'))
    await typeAndTab('900')
    await settle(store)
    // 削除（4/20 の行）
    index = tableRows(wrapper).indexOf(rowContaining(wrapper, '架空の現金売上'))
    await clickRow(tableRows(wrapper)[index])
    await focusField(fieldIn(tableRows(wrapper)[index], '摘要'))
    await press('Backspace', { metaKey: true })
    // 帳簿に入った行なので、確認の窓が出る（Issue 旧#30）
    await confirmDelete()
    await settle(store)
    expect((await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers.map((item) => item.no)).toEqual([1, 2, 3, 4, 6])

    await press('z', { metaKey: true })
    await press('z', { metaKey: true })
    await press('z', { metaKey: true })
    await settle(store)

    const saved = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(saved.vouchers).toEqual(withInputData(saved).vouchers)
    expect(headingText(wrapper)).toContain(compact('現在の残高12,000'))
  })
})

describe('入力している行の取り消し', () => {
  it('まだ保存していない変更があるときは、command + Z はその変更を捨て、保存した伝票は取り消さない', async () => {
    const { wrapper, store, storage } = await mountInput()
    const index = tableRows(wrapper).indexOf(rowContaining(wrapper, '架空の封筒'))
    await clickRow(tableRows(wrapper)[index])
    await focusField(fieldIn(tableRows(wrapper)[index], '支出'))
    await typeText('900')

    const undo = await press('z', { metaKey: true })
    await settle(store)

    expect(undo.defaultPrevented).toBe(true)
    expect(fieldIn(tableRows(wrapper)[index], '支出').value).toBe('800')
    expect(store.canUndo.value).toBe(false)
    expect((await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers).toEqual(withInputData(await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers)
  })
})

describe('期間', () => {
  it('月に絞っているときに別の月の日付の行を入れると、同じ画面の表示がその月へ移り、入れた行が出る', async () => {
    const { wrapper, store } = await mountInput()
    await choosePeriod(wrapper, { type: 'month', month: 4 })
    expect(headingText(wrapper)).toContain(compact('期間：4月'))
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')

    await press('Tab')
    await settle(store)

    expect(headingText(wrapper)).toContain(compact('期間：5月'))
    expect(rowByColumn(rowContaining(wrapper, '架空の筆記具'))).toMatchObject({ 日付: '5/3', 支出: '1,280', 残高: '10,720' })
    // 4月の行は出ない
    expect(tableRows(wrapper).filter((row) => rowText(row).includes('架空の封筒'))).toEqual([])
  })

  it('表示がその月へ移ったあとも、続けて新しい行の日付から入力できる', async () => {
    const { wrapper, store } = await mountInput()
    await choosePeriod(wrapper, { type: 'month', month: 4 })
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')

    await press('Tab')
    await settle(store)

    expect(headingText(wrapper)).toContain(compact('期間：5月'))
    expect(activeFieldName()).toBe('日付')
    expect(Array.from(newRow(wrapper).querySelectorAll('input')).every((input) => input.value === '')).toBe(true)
  })

  it('月に絞っているときに同じ月の日付の行を入れても、期間は移らない', async () => {
    const { wrapper, store } = await mountInput()
    await choosePeriod(wrapper, { type: 'month', month: 4 })
    await typeExpenseRow(wrapper, '4/25', '架空の筆記具')

    await press('Tab')
    await settle(store)

    expect(headingText(wrapper)).toContain(compact('期間：4月'))
    expect(rowByColumn(rowContaining(wrapper, '架空の筆記具'))).toMatchObject({ 日付: '4/25', 支出: '1,280' })
  })
})

describe('確定済みの年度', () => {
  it('表は出るが、入力の欄がなく、行を押しても入力の欄にならない', async () => {
    const { wrapper } = await mountInput(closed)

    expect(textOf(wrapper.get('header'))).toContain('確定済み')
    expect(rowByColumn(rowContaining(wrapper, '架空の封筒'))).toMatchObject({ 日付: '4/15', 相手科目: '消耗品費', 支出: '800' })
    expect(wrapper.get('main').findAll('input')).toHaveLength(0)

    await clickRow(rowContaining(wrapper, '架空の封筒'))

    expect(wrapper.get('main').findAll('input')).toHaveLength(0)
  })

  it('行を押して command + delete を押しても、伝票は消えず、保存もしない', async () => {
    const { wrapper, store, storage } = await mountInput(closed)
    const textBefore = await storage.readText(FOLDER, `${TEST_YEAR}.json`)

    await clickRow(rowContaining(wrapper, '架空の封筒'))
    await press('Backspace', { metaKey: true })
    await settle(store)

    expect(await storage.readText(FOLDER, `${TEST_YEAR}.json`)).toBe(textBefore)
    expect(rowByColumn(rowContaining(wrapper, '架空の封筒'))).toMatchObject({ 日付: '4/15', 支出: '800' })
  })
})

// いまの表の、入力途中として赤くしている行（1つでなければ失敗させる）
function onlyDraftRow(wrapper: VueWrapper): Element {
  const rows = tableRows(wrapper).filter(isDraftRow)
  if (rows.length !== 1) throw new Error(`入力途中の行が ${rows.length} 行ある`)
  return rows[0]
}

// 行を離れる（別の行を押す）。押した行は入力の行になる
async function leaveToRow(wrapper: VueWrapper, store: Parameters<typeof settle>[0], text: string): Promise<void> {
  await clickRow(rowContaining(wrapper, text))
  await settle(store)
}

// 新しい行に、日付を入れずに相手科目（消耗品費）だけを入れて離れる
async function leaveCounterpartOnly(wrapper: VueWrapper, store: Parameters<typeof settle>[0]): Promise<void> {
  await clickRow(newRow(wrapper))
  await focusField(fieldIn(newRow(wrapper), '相手科目'))
  await typeAndTab('消耗')
  await leaveToRow(wrapper, store, '架空の封筒')
}

describe('日付を入れずに離れた行', () => {
  it('相手科目だけの行は、日付の欄が空のまま赤くなり、日付の理由が出る', async () => {
    const { wrapper, store } = await mountInput()
    await leaveCounterpartOnly(wrapper, store)

    expect(rowByColumn(onlyDraftRow(wrapper))).toMatchObject({ 日付: '', 相手科目: '消耗品費' })
    expect(alertTexts(wrapper)).toContain('日付・金額を入れてください')
  })

  it('摘要だけの行も、日付の欄が空のまま赤くなる', async () => {
    const { wrapper, store } = await mountInput()
    await clickRow(newRow(wrapper))
    await focusField(fieldIn(newRow(wrapper), '摘要'))
    await typeText('架空の摘要だけ')
    await leaveToRow(wrapper, store, '架空の封筒')

    const row = rowContaining(wrapper, '架空の摘要だけ')
    expect(rowByColumn(row)).toMatchObject({ 日付: '' })
    expect(isDraftRow(row)).toBe(true)
    // 足りない欄がいくつあっても、文は1つ。赤い枠は、足りない欄の全部に出す
    expect(alertTexts(wrapper)).toEqual(['日付・相手科目・金額を入れてください'])
    expect(row.querySelectorAll('.has-error')).toHaveLength(3)
  })

  it('あとで金額だけを足しても、日付が無いので入力途中のまま。日付も足すと確定する', async () => {
    const { wrapper, store, storage } = await mountInput()
    await leaveCounterpartOnly(wrapper, store)
    await clickRow(onlyDraftRow(wrapper))
    const index = tableRows(wrapper).findIndex((row) => row.querySelector('input') !== null)
    await focusField(fieldIn(tableRows(wrapper)[index], '支出'))
    await typeText('1280')
    await leaveToRow(wrapper, store, '架空の封筒')

    expect(rowByColumn(onlyDraftRow(wrapper))).toMatchObject({ 日付: '', 相手科目: '消耗品費', 支出: '1,280' })
    const added = (await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers.find((item) => item.no === null)
    expect(added).toMatchObject({ draft: true, date: null })

    await clickRow(onlyDraftRow(wrapper))
    await focusField(fieldIn(tableRows(wrapper)[index], '日付'))
    await typeText('5/3')
    await leaveToRow(wrapper, store, '架空の封筒')

    expect(tableRows(wrapper).filter(isDraftRow)).toEqual([])
    expect((await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers.find((item) => item.no === 6)).toMatchObject({ draft: false, date: '2026-05-03' })
  })

  it('日付を入れたあとに取り消すと空の日付に戻り、やり直すと入れた日付になる', async () => {
    const { wrapper, store, storage } = await mountInput()
    await leaveCounterpartOnly(wrapper, store)
    await clickRow(onlyDraftRow(wrapper))
    const index = tableRows(wrapper).findIndex((row) => row.querySelector('input') !== null)
    await focusField(fieldIn(tableRows(wrapper)[index], '日付'))
    await typeText('5/3')
    await leaveToRow(wrapper, store, '架空の封筒')
    expect(rowByColumn(onlyDraftRow(wrapper))).toMatchObject({ 日付: '5/3' })

    await press('z', { metaKey: true })
    await settle(store)
    expect(rowByColumn(onlyDraftRow(wrapper))).toMatchObject({ 日付: '' })
    expect((await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers.find((item) => item.no === null)).toMatchObject({ draft: true, date: null })

    await press('Z', { metaKey: true, shiftKey: true })
    await settle(store)
    expect(rowByColumn(onlyDraftRow(wrapper))).toMatchObject({ 日付: '5/3' })
    expect((await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers.find((item) => item.no === null)).toMatchObject({ draft: true, date: '2026-05-03' })
  })

  it('別の画面へ移って戻っても、日付の欄は空のまま', async () => {
    const { wrapper, store, session } = await mountInput()
    await leaveCounterpartOnly(wrapper, store)

    session.navigate(pageIdOf('摘要'))
    await flushPromises()
    session.navigate(pageIdOf('出納帳'))
    await flushPromises()

    expect(rowByColumn(onlyDraftRow(wrapper))).toMatchObject({ 日付: '', 相手科目: '消耗品費' })
  })
})

describe('タブ自身に当たる相手', () => {
  const DEPOSIT_ID = 'k_004' // 普通預金
  const BANK_A_ID = 's_aaaaaaaaaab1'
  const BANK_B_ID = 's_aaaaaaaaaab2'

  // 普通預金に A銀行・B銀行の補助科目を足す（補助科目ごとのタブになる）。
  // タブに出るよう、A銀行には開始残高を入れておく（使っている口座だけがタブに出るため）。
  function withBanks(year: YearFile): YearFile {
    return {
      ...year,
      accounts: year.accounts.map((account) =>
        account.id !== DEPOSIT_ID
          ? account
          : {
              ...account,
              opening: 10000,
              subAccounts: [
                { id: BANK_A_ID, name: 'A銀行', kana: 'AGINKOU', visible: true, opening: 10000 },
                { id: BANK_B_ID, name: 'B銀行', kana: 'BGINKOU', visible: true, opening: 0 },
              ],
            },
      ),
    }
  }

  it('現金のタブでは、相手科目の候補に現金が出ない（ほかの現金の科目は出る）', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await press('Enter')

    const texts = candidateTexts(wrapper) ?? []
    expect(texts).not.toContain('GENKIN現金')
    expect(texts).toContain('KOGUCHIGENKIN小口現金')
  })

  it('現金のタブで「現金」と打って tab を押しても、相手科目は現金にならない', async () => {
    const { wrapper, store, storage } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('現金')
    await focusField(fieldIn(newRow(wrapper), '摘要'))
    await typeText('架空の現金と打った行')
    await leaveToRow(wrapper, store, '架空の封筒')

    const saved = await savedVoucherByText(storage, '架空の現金と打った行')
    const accounts = saved?.lines.flatMap((line) => [line.debit?.accountName, line.credit?.accountName])
    expect(accounts?.filter((name) => name === '現金')).toHaveLength(1)
  })

  it('補助科目ごとのタブでは、同じ補助科目だけを外し、別の補助科目は選べる', async () => {
    const { wrapper, store, storage } = await mountInput(withBanks)
    const tab = tabs(wrapper).find((item) => textOf(item).endsWith('普通預金/A銀行'))
    if (tab === undefined) throw new Error('普通預金/A銀行のタブがない')
    await click(tab)
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('普通')
    expect(activeFieldName()).toBe('補助科目')

    expect(candidateNames(wrapper, ['A銀行', 'B銀行', '（補助科目なし）'])).toEqual(['B銀行'])

    await typeAndTab('B')
    await typeAndTab('架空の預け替え')
    await typeText('1000')
    await press('Tab')
    await settle(store)

    expect(await savedVoucherByText(storage, '架空の預け替え')).toMatchObject({ draft: false })
  })

  it('補助科目ごとのタブでも、別の科目（売上高）の補助科目は外さない', async () => {
    const { wrapper } = await mountInput(withBanks)
    const tab = tabs(wrapper).find((item) => textOf(item).endsWith('普通預金/A銀行'))
    if (tab === undefined) throw new Error('普通預金/A銀行のタブがない')
    await click(tab)
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('売上')

    expect(candidateNames(wrapper, ['C社', 'D社', '（補助科目なし）'])).toEqual(['D社', 'C社'])
  })

  it('前の行の相手がタブ自身（両側が現金の伝票）のとき、相手科目の入る予定の値を見せない', async () => {
    const both: Voucher = voucher({ id: 'v_aaaaaaaaaaa7', no: 7, date: '2026-04-30', kind: 'cashbook' }, { debit: cash(100), credit: cash(100), text: '架空の両替' })
    const { wrapper } = await mountInput((year) => ({ ...year, lastVoucherNo: 7, vouchers: [...year.vouchers, both] }))
    await clickRow(newRow(wrapper))

    expect(fieldIn(newRow(wrapper), '相手科目').placeholder).toBe('')
  })
})

describe('行に入るボタン', () => {
  function buttonNamed(wrapper: VueWrapper, name: string): HTMLButtonElement | null {
    const button = wrapper.get('main').element.querySelector(`button[aria-label="${name}"]`)
    if (button === null) return null
    if (!(button instanceof HTMLButtonElement)) throw new Error(`${name} がボタンではない`)
    return button
  }

  it('直せる行の番号はボタンで、フォーカスでき、押すと日付の欄に入る', async () => {
    const { wrapper } = await mountInput()
    const button = buttonNamed(wrapper, '4番の行を修正')
    if (button === null) throw new Error('4番の行のボタンがない')

    button.focus()
    expect(document.activeElement).toBe(button)

    button.click()
    await flushPromises()

    expect(activeFieldName()).toBe('日付')
    expect(activeField().value).toBe('4/15')
  })

  // 表の伝票の行（開始残高の行と、いちばん下の新しい行は除く）
  function voucherRows(wrapper: VueWrapper): Element[] {
    const rows = tableRows(wrapper)
    expect(rowByColumn(rows[0]).摘要).toBe('開始残高')
    // 入力途中の行を入力している間は、新しい行が出ない
    return rows.slice(1).filter((row) => row.hasAttribute('data-voucher-id'))
  }

  // 要素のある行が、表の伝票の行の上から何行目か（1から）
  function positionOf(wrapper: VueWrapper, element: Element): number {
    const index = voucherRows(wrapper).findIndex((row) => row.contains(element))
    if (index === -1) throw new Error('伝票の行の中にない')
    return index + 1
  }

  // 番号のない入力途中の行のボタン（上から順）
  function draftEntryButtons(wrapper: VueWrapper): HTMLButtonElement[] {
    return voucherRows(wrapper)
      .filter(isDraftRow)
      .map((row) => {
        const button = row.querySelector('button.row-entry')
        if (!(button instanceof HTMLButtonElement)) throw new Error('入力途中の行にボタンがない')
        return button
      })
  }

  // 帳簿に入る前の入力途中の行は番号を持たない（保存形式.md 4.3）ので、読み上げ名に表の中の何行目かを入れる
  it('いちばん下の行が赤い間は、その下に新しい行を出さない。直すと新しい行が出る', async () => {
    const { wrapper, store } = await mountInput()
    await leaveCounterpartOnly(wrapper, store)
    const newRowButton = () => wrapper.find('[aria-label="新しい行を入力"]')
    expect(newRowButton().exists()).toBe(false)

    // 赤い行の上の行に入っている間も出さない
    await clickRow(rowContaining(wrapper, '架空の封筒'))
    expect(newRowButton().exists()).toBe(false)
    await leaveTable(wrapper)

    draftEntryButtons(wrapper)[0].click()
    await flushPromises()
    await typeText('12/30')
    await focusField(fieldIn(activeField().closest('.book-row') as Element, '支出'))
    await typeText('100')
    await leaveTable(wrapper)
    await settle(store)

    expect(draftEntryButtons(wrapper)).toHaveLength(0)
    expect(newRowButton().exists()).toBe(true)
  })

  it('番号のない入力途中の行のボタンは「入力途中の行（N行目）を修正」で、押すとその行の日付の欄に入る', async () => {
    const { wrapper, store } = await mountInput()
    await leaveCounterpartOnly(wrapper, store)
    const buttons = draftEntryButtons(wrapper)
    expect(buttons).toHaveLength(1)
    const button = buttons[0]
    expect(button.getAttribute('aria-label')).toBe(`入力途中の行（${positionOf(wrapper, button)}行目）を修正`)
    expect(button.textContent).toBe('')

    button.click()
    await flushPromises()

    expect(activeFieldName()).toBe('日付')
  })

  // 番号の無い行は、行の欄の中身もボタンの説明（aria-describedby）にする
  it('[SCN-RA-006] 番号のない入力途中の行が2行あると、ボタンの説明はそれぞれの行の中身を指し、2行目を押すとその行の日付の欄に入る', async () => {
    const { wrapper, store } = await mountInput()
    await leaveCounterpartOnly(wrapper, store)
    addDraftRow(store, { text: '架空の摘要だけ' })
    await settle(store)

    const buttons = draftEntryButtons(wrapper)
    expect(buttons).toHaveLength(2)
    const descriptions = buttons.map((button) => {
      const ids = (button.getAttribute('aria-describedby') ?? '').split(' ').filter((id) => id !== '')
      expect(ids).toHaveLength(6)
      return ids.map((id) => {
        const element = document.getElementById(id)
        if (element === null) throw new Error(`説明の id ${id} の要素がない`)
        return element
      })
    })
    // 2行の説明は別の要素を指す
    const firstElements = new Set(descriptions[0])
    expect(descriptions[1].some((element) => firstElements.has(element))).toBe(false)
    // 説明の要素は、それぞれのボタンの行の中にあり、その行の中身を持つ
    const texts = descriptions.map((elements, index) => {
      const row = buttons[index].closest('.book-row')
      expect(elements.every((element) => row?.contains(element))).toBe(true)
      return elements.map((element) => element.textContent ?? '')
    })
    expect(texts.map((row) => row.join('|'))).toEqual(
      expect.arrayContaining([expect.stringContaining('消耗品費'), expect.stringContaining('架空の摘要だけ')]),
    )
    expect(texts[0].join('|')).not.toBe(texts[1].join('|'))

    // 説明の4つ目は摘要の欄
    const secondText = texts[1][3]
    buttons[1].click()
    await flushPromises()

    expect(activeFieldName()).toBe('日付')
    // 押した行（2行目）が入力の行になる
    const editing = activeField().closest('.book-row')
    if (editing === null) throw new Error('入力の行がない')
    expect(fieldIn(editing, '摘要').value).toBe(secondText)
  })

  it('[SCN-RA-006-SAME-P1][SCN-RA-006-N-P1] 中身が同じ入力途中の行が2行あっても、読み上げ名は表の中の何行目かで別になり、2行目を押すとその位置の行に入る', async () => {
    const { wrapper, store } = await mountInput()
    await leaveCounterpartOnly(wrapper, store)
    addDraftRow(store, { counterpartAccountId: ACCOUNT.supplies })
    await settle(store)

    const draftRows = voucherRows(wrapper).filter(isDraftRow)
    expect(draftRows).toHaveLength(2)
    // 2行の表の文字は同じ（中身では見分けられない）
    expect(rowByColumn(draftRows[0])).toEqual(rowByColumn(draftRows[1]))
    expect(rowByColumn(draftRows[0])).toMatchObject({ 番号: '', 日付: '', 相手科目: '消耗品費' })

    const buttons = draftEntryButtons(wrapper)
    const labels = buttons.map((button) => button.getAttribute('aria-label'))
    const positions = buttons.map((button) => positionOf(wrapper, button))
    // [SCN-RA-006-SAME-N1] 同じ名前にしない
    expect(labels[0]).not.toBe(labels[1])
    // [SCN-RA-006-N-N1] N は伝票の行の位置（開始残高の行・新しい行は数えない）
    expect(labels).toEqual(positions.map((position) => `入力途中の行（${position}行目）を修正`))

    buttons[1].click()
    await flushPromises()

    expect(activeFieldName()).toBe('日付')
    // 押したボタンの行と同じ位置が入力の行になる（中身ではなく位置で比べる）
    const editing = activeField().closest('.book-row')
    if (editing === null) throw new Error('入力の行がない')
    expect(editing.classList.contains('editing')).toBe(true)
    expect(positionOf(wrapper, editing)).toBe(positions[1])
    expect(voucherRows(wrapper).filter((row) => row.classList.contains('editing'))).toEqual([editing])
  })

  it('開いた伝票の欄に入ったまま、その伝票の行の番号を押すと、変更を保存して、伝票は閉じたままになる（閉じてすぐ開き直さない）', async () => {
    const { wrapper, store, storage } = await mountInput()
    const button = buttonNamed(wrapper, '3番の伝票を開く')
    if (button === null) throw new Error('3番の伝票を開くボタンがない')
    button.click()
    await flushPromises()
    expect(slipHeaders(wrapper)).toHaveLength(1)
    await enterLine(wrapper, 0, '摘要')
    await typeText('架空の修正')

    // 押すと、先にフォーカスが番号のボタンへ移り（伝票の欄を離れる）、そのあとに click が届く
    const opened = buttonNamed(wrapper, '3番の伝票を開く')
    if (opened === null) throw new Error('伝票を開いた行に、番号のボタンがない')
    opened.focus()
    await flushPromises()
    expect(slipHeaders(wrapper)).toHaveLength(1)
    opened.click()
    await settle(store)

    expect(slipHeaders(wrapper)).toHaveLength(0)
    expect(buttonNamed(wrapper, '3番の伝票を開く')?.getAttribute('aria-expanded')).toBe('false')
    const saved = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(saved.vouchers.flatMap((voucher) => voucher.lines.map((line) => line.text))).toContain('架空の修正')
  })

  // 3番の伝票を開いて摘要を書き換え、その行の番号のボタンへフォーカスを移す（押さない。伝票は開いたまま）
  async function editSlipAndFocusOwnButton(wrapper: VueWrapper): Promise<void> {
    const button = buttonNamed(wrapper, '3番の伝票を開く')
    if (button === null) throw new Error('3番の伝票を開くボタンがない')
    button.click()
    await flushPromises()
    await enterLine(wrapper, 0, '摘要')
    await typeText('架空の修正')
    const opened = buttonNamed(wrapper, '3番の伝票を開く')
    if (opened === null) throw new Error('伝票を開いた行に、番号のボタンがない')
    opened.focus()
    await flushPromises()
    expect(slipHeaders(wrapper)).toHaveLength(1)
  }

  it('開いた伝票の欄から、その行の番号のボタンへ移り、押さずにほかの行の番号へ移ると、変更を保存して、伝票は閉じる', async () => {
    const { wrapper, store, storage } = await mountInput()
    await editSlipAndFocusOwnButton(wrapper)

    const other = buttonNamed(wrapper, '1番の行を修正')
    if (other === null) throw new Error('1番の行を修正するボタンがない')
    other.focus()
    await settle(store)

    expect(slipHeaders(wrapper)).toHaveLength(0)
    const saved = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(saved.vouchers.flatMap((voucher) => voucher.lines.map((line) => line.text))).toContain('架空の修正')
  })

  it('開いた伝票の欄から、その行の番号のボタンへ移り、押さずに伝票の欄へ戻ると、伝票は開いたまま', async () => {
    const { wrapper, store } = await mountInput()
    await editSlipAndFocusOwnButton(wrapper)

    await enterLine(wrapper, 0, '摘要')
    await settle(store)

    expect(slipHeaders(wrapper)).toHaveLength(1)
    expect(activeField().value).toBe('架空の修正')
  })

  it('開いた伝票の欄から、ほかの行の番号へフォーカスが移ると、伝票は閉じる', async () => {
    const { wrapper } = await mountInput()
    const button = buttonNamed(wrapper, '3番の伝票を開く')
    if (button === null) throw new Error('3番の伝票を開くボタンがない')
    button.click()
    await flushPromises()
    await enterDate(wrapper)

    const other = buttonNamed(wrapper, '1番の行を修正')
    if (other === null) throw new Error('1番の行を修正するボタンがない')
    other.focus()
    await flushPromises()

    expect(slipHeaders(wrapper)).toHaveLength(0)
  })

  it('新しい行のボタンを押すと、新しい行の日付の欄に入る', async () => {
    const { wrapper } = await mountInput()
    const button = buttonNamed(wrapper, '新しい行を入力')
    if (button === null) throw new Error('新しい行のボタンがない')

    button.click()
    await flushPromises()

    expect(activeFieldName()).toBe('日付')
    expect(activeField().value).toBe('')
  })

  it('「振伝」の行の番号は、伝票を開け閉めするボタンで、押すと行のすぐ下に伝票が開き、もう一度押すと閉じる', async () => {
    const { wrapper } = await mountInput()
    expect(buttonNamed(wrapper, '3番の行を修正')).toBeNull()
    const button = buttonNamed(wrapper, '3番の伝票を開く')
    if (button === null) throw new Error('3番の伝票を開くボタンがない')
    // 指のマークを付ける行（「振伝」の行だけ）の摘要
    const openableTexts = () =>
      tableRows(wrapper)
        .filter((row) => row.classList.contains('openable'))
        .map((row) => rowByColumn(row).摘要)
    expect(openableTexts()).toEqual(['振替の封筒振伝'])
    expect(button.getAttribute('aria-expanded')).toBe('false')

    button.click()
    await flushPromises()

    expect(slipHeaders(wrapper)).toHaveLength(1)
    // 伝票が開いている間も、もう一度押せるので、指のマークを付けたままにする
    expect(openableTexts()).toEqual(['振替の封筒振伝'])
    // 開いた伝票の中の行にも同じ摘要が出るので、行ではなく、番号のボタンを名前で探す
    const opened = buttonNamed(wrapper, '3番の伝票を開く')
    if (opened === null) throw new Error('伝票を開いた行に、番号のボタンがない')
    expect(opened.getAttribute('aria-expanded')).toBe('true')

    opened.click()
    await flushPromises()

    expect(slipHeaders(wrapper)).toHaveLength(0)
    expect(openableTexts()).toEqual(['振替の封筒振伝'])
  })

  it('確定済みの年度にあるボタンは、「振伝」の伝票を開くボタンだけ', async () => {
    const { wrapper } = await mountInput(closed)

    expect(wrapper.get('main').findAll('button.row-entry').map((button) => button.attributes('aria-label'))).toEqual(['3番の伝票を開く'])
  })
})

describe('入力できる欄の枠', () => {
  const boxedColumns = (row: Element) => Array.from(row.children).map((cell) => cell.querySelector('.cell-input') !== null)
  const subAccountCell = (wrapper: VueWrapper) => newRow(wrapper).children[3]

  it('いちばん下の新しい行は、押す前から、番号と残高を除く6つの欄に枠を出す。入っている行には出さない', async () => {
    const { wrapper } = await mountInput()

    expect(boxedColumns(newRow(wrapper))).toEqual([false, true, true, true, true, true, true, false])
    expect(boxedColumns(rowContaining(wrapper, '架空の封筒'))).not.toContain(true)
  })

  it('新しい行の欄の枠を押すと、その欄から入力が始まる', async () => {
    const { wrapper } = await mountInput()

    newRow(wrapper).children[4].querySelector('.cell-input')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flushPromises()

    expect(activeFieldName()).toBe('摘要')
  })

  it('補助科目のない相手科目を選ぶと、補助科目の枠を消す。補助科目のある相手科目では出す', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    expect(subAccountCell(wrapper).classList.contains('skipped')).toBe(false)

    await typeAndTab('5/3')
    await typeAndTab('消耗品費')
    expect(subAccountCell(wrapper).classList.contains('skipped')).toBe(true)

    await focusField(fieldIn(newRow(wrapper), '相手科目'))
    await typeAndTab('売上高')
    expect(subAccountCell(wrapper).classList.contains('skipped')).toBe(false)
  })

  it('確定済みの年度では、枠を出さない', async () => {
    const { wrapper } = await mountInput(closed)

    expect(wrapper.get('main').findAll('.cell-input')).toHaveLength(0)
  })
})

describe('入力途中の行の赤い枠', () => {
  it('理由の出る欄だけを枠の箱にする（空の欄も箱を出す）。確定した行には箱がない', async () => {
    const { wrapper } = await mountInput(withDraftRow)

    const boxes = rowContaining(wrapper, '架空の途中').querySelectorAll('.has-error')
    expect(boxes).toHaveLength(1)
    expect(boxes[0].textContent).toBe('')
    expect(rowContaining(wrapper, '架空の封筒').querySelectorAll('.has-error')).toHaveLength(0)
  })

  it('読めない日付（2/30）で離れた行は、日付を null で保存し、日付の欄の箱を空にして日付の理由を出す', async () => {
    const { wrapper, store, storage } = await mountInput()
    await typeExpenseRow(wrapper, '2/30', '架空の読めない日付')
    await leaveTable(wrapper)
    await settle(store)

    const boxes = Array.from(rowContaining(wrapper, '架空の読めない日付').querySelectorAll('.has-error')).map((box) => box.textContent)
    expect(boxes).toEqual([''])
    expect(alertTexts(wrapper)).toContain('日付を入れてください')
    const saved = (await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers.find((item) => item.lines[0].text === '架空の読めない日付')
    expect(saved).toMatchObject({ draft: true, date: null })
  })
})

describe('候補の読み上げ', () => {
  function combobox(): HTMLInputElement {
    const field = activeField()
    expect(field.getAttribute('role')).toBe('combobox')
    return field
  }

  it('候補が出ている間、欄から一覧と選んでいる候補を指す', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    // 空のまま return で全件を開く（入る予定の値の売上高を選んでいる）
    await press('Enter')

    const field = combobox()
    const list = document.getElementById(field.getAttribute('aria-controls') ?? '')
    expect(list?.getAttribute('role')).toBe('listbox')
    const selected = document.getElementById(field.getAttribute('aria-activedescendant') ?? '')
    expect(selected?.getAttribute('aria-selected')).toBe('true')

    await press('ArrowDown')

    const moved = document.getElementById(field.getAttribute('aria-activedescendant') ?? '')
    expect(moved).not.toBe(selected)
    expect(moved?.getAttribute('aria-selected')).toBe('true')
  })

  it('[SCN-U7-P1] 「ts」と打って通信費を選んでいるとき、欄から一覧と通信費の候補を辿れる', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeText('ts')

    const field = combobox()
    expect(document.getElementById(field.getAttribute('aria-controls') ?? '')?.getAttribute('role')).toBe('listbox')
    const selected = document.getElementById(field.getAttribute('aria-activedescendant') ?? '')
    expect(selected?.getAttribute('aria-selected')).toBe('true')
    expect(textOfElement(selected)).toContain('通信費')
  })

  it('[SCN-U7-N1] 補助科目の一覧が開いているとき、欄が指す id の要素は文書に1つだけで、補助科目の一覧とその候補', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('売上')
    expect(activeFieldName()).toBe('補助科目')

    const field = combobox()
    const listId = field.getAttribute('aria-controls') ?? ''
    const optionId = field.getAttribute('aria-activedescendant') ?? ''
    expect(document.querySelectorAll(`[id="${listId}"]`)).toHaveLength(1)
    expect(document.querySelectorAll(`[id="${optionId}"]`)).toHaveLength(1)
    const list = document.getElementById(listId)
    expect(list?.getAttribute('aria-label')).toBe('補助科目の候補')
    expect(list?.contains(document.getElementById(optionId))).toBe(true)
  })

  it('候補が出ていないときと、esc で閉じたあとは、一覧も候補も指さない', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    const field = combobox()
    expect(field.hasAttribute('aria-controls')).toBe(false)
    expect(field.hasAttribute('aria-activedescendant')).toBe(false)

    await typeText('ts')
    await press('Escape')

    expect(field.hasAttribute('aria-controls')).toBe(false)
    expect(field.hasAttribute('aria-activedescendant')).toBe(false)
  })

  it('[SCN-U7-N2] 摘要で文字を打ったときは、一覧は指すが、どの候補も選んでいないので候補は指さない', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('4/16')
    await typeAndTab('消耗')
    await typeText('架空')

    const field = combobox()
    expect(field.getAttribute('aria-controls')).not.toBeNull()
    expect(field.hasAttribute('aria-activedescendant')).toBe(false)
  })
})

function textOfElement(element: Element | null): string {
  return element?.textContent?.replace(/\s/g, '') ?? ''
}

// order「2. 日本語の変換中のキーで入力が進まないようにする」。
// 変換中のキー（isComposing が真、または keyCode が 229）は、候補の欄・日付の欄・行・画面のキーの処理で扱わない。
// どちらの届き方でも同じになることを確かめる。比べるため、変換中でない同じキーの動きも並べて確かめる。
describe.each<ComposingKind>(['isComposing', 'keyCode229'])('日本語の変換中のキー（%s）', (kind) => {
  it('候補の欄で変換中の return を押しても、候補を確定せず、一覧も開いたまま', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeText('ts')

    await pressComposing('Enter', kind)

    expect(activeFieldName()).toBe('相手科目')
    expect(activeField().value).toBe('ts')
    expect(candidateTexts(wrapper)).not.toBeNull()

    // 変換を確定したあとの return では、候補を確定する
    await press('Enter')
    expect(fieldIn(newRow(wrapper), '相手科目').value).toBe('通信費')
  })

  it('日付の欄・金額の欄で変換中の return を押しても、欄から出ず、行も確定しない', async () => {
    const { wrapper, store, storage } = await mountInput()
    await focusNewRow(wrapper)
    await typeText('1215')

    await pressComposing('Enter', kind)

    expect(activeFieldName()).toBe('日付')
    expect(activeField().value).toBe('1215')

    await typeAndTab('5/3')
    await typeAndTab('消耗')
    await typeAndTab('架空の変換中の金額')
    await typeText('1280')
    await pressComposing('Enter', kind)
    await settle(store)

    expect(activeFieldName()).toBe('支出')
    expect(await savedVoucherByText(storage, '架空の変換中の金額')).toBeUndefined()
  })

  it('候補の欄で変換中の tab を押しても、候補を確定せず、次の欄へ移らない', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeText('ts')

    const event = await pressComposing('Tab', kind)

    expect(activeFieldName()).toBe('相手科目')
    expect(activeField().value).toBe('ts')
    expect(event.defaultPrevented).toBe(false)
  })

  it('摘要で変換中の return・tab を押しても、摘要のまま次の欄へ移らない', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('消耗')
    expect(activeFieldName()).toBe('摘要')
    await typeText('架空のかきかけ')

    await pressComposing('Enter', kind)
    await pressComposing('Tab', kind)

    expect(activeFieldName()).toBe('摘要')
    expect(activeField().value).toBe('架空のかきかけ')

    // 変換を確定したあとの tab では、次の欄へ移る
    await press('Tab')
    expect(activeFieldName()).toBe('支出')
  })

  it('最後の欄で変換中の tab・↓ を押しても、行を確定しない', async () => {
    const { wrapper, store, storage } = await mountInput()
    await typeExpenseRow(wrapper, '5/3', '架空の変換中の行')

    await pressComposing('Tab', kind)
    await pressComposing('ArrowDown', kind)
    await settle(store)

    expect(activeFieldName()).toBe('支出')
    expect(await savedVoucherByText(storage, '架空の変換中の行')).toBeUndefined()

    // 変換を確定したあとの tab では、行を確定する
    await press('Tab')
    await settle(store)
    expect(await savedVoucherByText(storage, '架空の変換中の行')).toMatchObject({ draft: false })
  })

  it('空の日付の欄で変換中の tab を押しても、入る予定の日付を入れず、次の欄へ移らない', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)

    await pressComposing('Tab', kind)

    expect(activeFieldName()).toBe('日付')
    expect(activeField().value).toBe('')
  })

  it('日付の欄で変換中の t・+ を押しても、日付を入れない', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)

    const t = await pressComposing('t', kind)
    const plus = await pressComposing('+', kind)

    expect(activeField().value).toBe('')
    expect(t.defaultPrevented).toBe(false)
    expect(plus.defaultPrevented).toBe(false)
  })

  it('変換中の command + Z では、入れた行を取り消さない', async () => {
    const { wrapper, store, storage } = await mountInput()
    await typeExpenseRow(wrapper, '5/3', '架空の取り消さない行')
    await press('ArrowDown')
    await settle(store)
    expect(await savedVoucherByText(storage, '架空の取り消さない行')).toBeDefined()

    const event = await pressComposing('z', kind, { metaKey: true })
    await settle(store)

    expect(event.defaultPrevented).toBe(false)
    expect(await savedVoucherByText(storage, '架空の取り消さない行')).toBeDefined()
  })
})

// order「4. 閉じるときの保存」。閉じる要求を受ける口（LedgerStorage の onCloseRequested）を、受けた handler を持っておく実装に差し替える。
// handler を呼ぶことが、ウインドウを閉じる要求。handler の Promise が true で解決したら閉じてよい（Tauri 用の実装は、そのあとウインドウを閉じる）。false なら閉じない。
type CloseHandler = () => Promise<boolean>

async function mountWithCloseRequests(...edits: ((year: YearFile) => YearFile)[]) {
  const inner = await storageWithLedgers([{ name: OFFICE, filing: 'blue', year: TEST_YEAR }])
  await editYearFile(inner, FOLDER, TEST_YEAR, (year) => edits.reduce((current, edit) => edit(current), withInputData(year)))
  const handlers: CloseHandler[] = []
  const storage = {
    ...inner,
    onCloseRequested(handler: CloseHandler): () => void {
      handlers.push(handler)
      return () => {
        const index = handlers.indexOf(handler)
        if (index !== -1) handlers.splice(index, 1)
      }
    },
  }
  const mounted = await mountApp(storage, NOW)
  await mounted.session.openBook(FOLDER)
  await flushPromises()
  // 閉じる要求を送り、閉じてよくなるまで待つ
  async function requestClose(): Promise<void> {
    if (handlers.length !== 1) throw new Error(`閉じる要求を受ける handler が${handlers.length}個ある（1個のはず）`)
    expect(await handlers[0]()).toBe(true)
  }
  return { ...mounted, storage, handlers, requestClose }
}

describe('ウインドウを閉じるとき', () => {
  it('入力している行（そろった行）は、閉じる要求を受けると確定して保存され、保存が終わってから閉じてよくなる', async () => {
    const { wrapper, storage, requestClose } = await mountWithCloseRequests()
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')
    expect(await savedVoucherByText(storage, '架空の筆記具')).toBeUndefined()

    await requestClose()

    // 待っている保存を流さずに（settle せずに）読む。閉じてよくなった時点で、ファイルに書き終わっている
    expect(await savedVoucherByText(storage, '架空の筆記具')).toMatchObject({
      date: '2026-05-03',
      draft: false,
      kind: 'cashbook',
      lines: [{ debit: supplies(1280), credit: cash(1280), text: '架空の筆記具' }],
    })
  })

  it('入力している行がそろっていなければ、入力途中として保存される', async () => {
    const { wrapper, storage, requestClose } = await mountWithCloseRequests()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('消耗')
    await typeText('架空の金額なし')

    await requestClose()

    const saved = await savedVoucherByText(storage, '架空の金額なし')
    expect(saved).toMatchObject({ date: '2026-05-03', draft: true, kind: 'cashbook' })
    expect(saved?.lines[0].debit?.amount).toBeNull()
  })

  it('入力している行がなければ、閉じる要求を受けても伝票は変わらない', async () => {
    const { store, storage, requestClose } = await mountWithCloseRequests()

    await requestClose()
    await settle(store)

    const saved = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(saved.vouchers).toEqual(withInputData(saved).vouchers)
  })

  it('閉じる要求を受ける口は、出納帳でも別の画面でも1つだけで、別の画面へ移って戻っても1つのまま', async () => {
    const { session, handlers } = await mountWithCloseRequests()
    expect(handlers).toHaveLength(1)

    session.navigate(pageIdOf('摘要'))
    await flushPromises()
    expect(handlers).toHaveLength(1)

    session.navigate(pageIdOf('出納帳'))
    await flushPromises()
    expect(handlers).toHaveLength(1)
  })

  it('ブラウザ用の保存先では、ページを離れる前（beforeunload）に入力している行が保存される', async () => {
    const { wrapper, store, storage } = await mountInput()
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')

    window.dispatchEvent(new Event('beforeunload'))
    await settle(store)

    expect(await savedVoucherByText(storage, '架空の筆記具')).toMatchObject({ draft: false, lines: [{ debit: supplies(1280), credit: cash(1280) }] })
  })
})

// アプリの終了の要求（macOS の Dock の「終了」・ログアウトなど）を受ける口（LedgerStorage の onTerminateRequested）を、
// 受けた handler を持っておく実装に差し替える。handler を呼ぶことが、終了の要求。
// handler の Promise が解決したら終わってよい。失敗（reject）したら、終了を取りやめる（Tauri 用の実装が、その返事を送る）。
type TerminateHandler = () => Promise<void>

// 帳簿を開かずに（はじめの画面のまま）出す
async function mountForTerminateRequests() {
  const inner = await storageWithLedgers([{ name: OFFICE, filing: 'blue', year: TEST_YEAR }])
  await editYearFile(inner, FOLDER, TEST_YEAR, withInputData)
  const handlers: TerminateHandler[] = []
  const storage = {
    ...inner,
    onTerminateRequested(handler: TerminateHandler): () => void {
      handlers.push(handler)
      return () => {
        const index = handlers.indexOf(handler)
        if (index !== -1) handlers.splice(index, 1)
      }
    },
  }
  const mounted = await mountApp(storage, NOW)
  // 終了の要求を送り、終わってよくなる（または取りやめになる）まで待つ
  async function requestTerminate(): Promise<void> {
    if (handlers.length !== 1) throw new Error(`終了の要求を受ける handler が${handlers.length}個ある（1個のはず）`)
    await handlers[0]()
  }
  return { ...mounted, storage, requestTerminate }
}

// 帳簿を開いて、出納帳を出す
async function mountWithTerminateRequests() {
  const mounted = await mountForTerminateRequests()
  await mounted.session.openBook(FOLDER)
  await flushPromises()
  return mounted
}

// 次の1回の書き込み（saveText）を、戻り値の関数を呼ぶまで止める（書き込みに時間がかかる保存先の代わり）
function holdNextSave(storage: LedgerStorage): () => void {
  const saveText = storage.saveText
  let release = (): void => {}
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.spyOn(storage, 'saveText').mockImplementationOnce(async (folder, path, text, deviceId) => {
    await released
    await saveText(folder, path, text, deviceId)
  })
  return release
}

// 終了の要求を送り、終わってよくなったか（解決したか）を見られるようにする
function startTerminate(requestTerminate: () => Promise<void>) {
  const state = { hasFinished: false }
  const finished = requestTerminate().then(() => {
    state.hasFinished = true
  })
  return { state, finished }
}

// 画面の通知（role="alert"）のうち、保存の失敗を知らせるものの文字
function saveFailureNotices(wrapper: VueWrapper): string[] {
  return wrapper
    .findAll('[role="alert"]')
    .map(textOf)
    .filter((text) => text.includes('保存できませんでした'))
}

describe('アプリを終了するとき', () => {
  it('入力している行（そろった行）は、終了の要求を受けると確定して保存され、保存が終わってから終わってよくなる', async () => {
    const { wrapper, storage, requestTerminate } = await mountWithTerminateRequests()
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')
    const release = holdNextSave(storage)

    const { state, finished } = startTerminate(requestTerminate)
    await flushPromises()
    // 書き込みが終わるまでは、終わってよくならない
    expect(state.hasFinished).toBe(false)
    expect(await savedVoucherByText(storage, '架空の筆記具')).toBeUndefined()

    release()
    await finished
    // 待っている保存を流さずに（settle せずに）読む。終わってよくなった時点で、ファイルに書き終わっている
    expect(await savedVoucherByText(storage, '架空の筆記具')).toMatchObject({
      date: '2026-05-03',
      draft: false,
      kind: 'cashbook',
      lines: [{ debit: supplies(1280), credit: cash(1280), text: '架空の筆記具' }],
    })
  })

  it('入力している行を保存できなければ、終了を取りやめにし、ヘッダーに保存の失敗を出す', async () => {
    const { wrapper, storage, requestTerminate } = await mountWithTerminateRequests()
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')
    vi.spyOn(storage, 'saveText').mockRejectedValue(new Error('書き込めない'))

    await expect(requestTerminate()).rejects.toThrow()
    await flushPromises()

    expect(textOf(wrapper.get('header'))).toContain('保存できませんでした')
  })

  it('前に保存できなかった変更は、終了の要求を受けると保存し直され、保存できれば終わってよくなる', async () => {
    const { wrapper, store, storage, requestTerminate } = await mountWithTerminateRequests()
    vi.spyOn(storage, 'saveText').mockRejectedValueOnce(new Error('書き込めない'))
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')
    await press('ArrowDown')
    await settle(store)
    expect(await savedVoucherByText(storage, '架空の筆記具')).toBeUndefined()

    await requestTerminate()

    expect(await savedVoucherByText(storage, '架空の筆記具')).toMatchObject({ draft: false, lines: [{ debit: supplies(1280), credit: cash(1280) }] })
  })

  it('入力している行を残して別の画面へ移り、その行を書き込んでいる間に終了の要求を受けると、書き終わってから終わってよくなる', async () => {
    const { wrapper, session, storage, requestTerminate } = await mountWithTerminateRequests()
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')
    const release = holdNextSave(storage)
    session.navigate(pageIdOf('摘要'))
    await flushPromises()

    const { state, finished } = startTerminate(requestTerminate)
    await flushPromises()
    expect(state.hasFinished).toBe(false)
    expect(await savedVoucherByText(storage, '架空の筆記具')).toBeUndefined()

    release()
    await finished
    expect(await savedVoucherByText(storage, '架空の筆記具')).toMatchObject({
      draft: false,
      lines: [{ debit: supplies(1280), credit: cash(1280), text: '架空の筆記具' }],
    })
  })

  it('別の画面にいて前に保存できなかった変更があると、終了の要求で保存し直され、保存できれば終わってよくなる', async () => {
    const { wrapper, store, session, storage, requestTerminate } = await mountWithTerminateRequests()
    vi.spyOn(storage, 'saveText').mockRejectedValueOnce(new Error('書き込めない'))
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')
    session.navigate(pageIdOf('摘要'))
    await settle(store)
    expect(await savedVoucherByText(storage, '架空の筆記具')).toBeUndefined()

    await requestTerminate()

    expect(await savedVoucherByText(storage, '架空の筆記具')).toMatchObject({
      draft: false,
      lines: [{ debit: supplies(1280), credit: cash(1280), text: '架空の筆記具' }],
    })
  })

  it('別の画面にいて、保存し直しても保存できなければ、終了を取りやめにする', async () => {
    const { wrapper, store, session, storage, requestTerminate } = await mountWithTerminateRequests()
    vi.spyOn(storage, 'saveText').mockRejectedValue(new Error('書き込めない'))
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')
    session.navigate(pageIdOf('摘要'))
    await settle(store)

    await expect(requestTerminate()).rejects.toThrow('保存できていない変更があります')
    expect(await savedVoucherByText(storage, '架空の筆記具')).toBeUndefined()
  })

  it('別の画面にいて保存できていない変更が無ければ、帳簿のファイルには書き込まずに終わってよくなる', async () => {
    const { store, session, storage, requestTerminate } = await mountWithTerminateRequests()
    session.navigate(pageIdOf('摘要'))
    await settle(store)
    const saveText = vi.spyOn(storage, 'saveText')

    await requestTerminate()

    // 書くのは、その日の自動のバックアップ（backups/ の中）だけ
    expect(saveText.mock.calls.map(([, path]) => path).filter((path) => !path.startsWith('backups/'))).toEqual([])
  })

  it('帳簿を開いていない（はじめの画面の）ときは、書き込まずにすぐ終わってよくなる', async () => {
    const { storage, requestTerminate } = await mountForTerminateRequests()
    const saveText = vi.spyOn(storage, 'saveText')

    await requestTerminate()

    expect(saveText).not.toHaveBeenCalled()
  })

  it('入力している行を残してはじめの画面へ戻り、保存できなければ、終了を取りやめにし、はじめの画面に保存の失敗とファイル・理由を出す', async () => {
    const { wrapper, store, storage, requestTerminate } = await mountWithTerminateRequests()
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')
    vi.spyOn(storage, 'saveText').mockRejectedValue(new Error('書き込めない'))
    await click(clickableByName(wrapper, 'はじめの画面'))
    // はじめの画面には、ヘッダーが無い
    expect(wrapper.find('header').exists()).toBe(false)

    await expect(requestTerminate()).rejects.toThrow()
    await flushPromises()

    const failure = store.saveError.value
    if (failure === null) throw new Error('保存の失敗が store に無い')
    const notices = saveFailureNotices(wrapper)
    expect(notices).toHaveLength(1)
    expect(notices[0]).toContain(compact(failure.path))
    expect(notices[0]).toContain(compact(failure.message))
  })

  it('入力している行を残してはじめの画面へ戻り、保存できれば、終わってよくなり、はじめの画面に保存の失敗は出ない', async () => {
    const { wrapper, storage, requestTerminate } = await mountWithTerminateRequests()
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')
    await click(clickableByName(wrapper, 'はじめの画面'))
    expect(wrapper.find('header').exists()).toBe(false)

    await requestTerminate()
    await flushPromises()

    expect(await savedVoucherByText(storage, '架空の筆記具')).toMatchObject({ draft: false, lines: [{ debit: supplies(1280), credit: cash(1280) }] })
    expect(saveFailureNotices(wrapper)).toEqual([])
  })
})

// order「7. やり直しで入力中の値を捨てない」。
// 保存していない変更がある行では、やり直しは何もしない（入れた値を残し、保存もせず、やり直しの履歴も残す）。
describe('入力している行のやり直し', () => {
  it('まだ保存していない変更があるときに shift + command + Z を押しても、入れた値は消えず、離れると保存される', async () => {
    const { wrapper, store, storage } = await mountInput()
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')
    await press('Tab')
    await settle(store)
    await press('z', { metaKey: true })
    await settle(store)
    const index = tableRows(wrapper).indexOf(rowContaining(wrapper, '架空の封筒'))
    await clickRow(tableRows(wrapper)[index])
    await focusField(fieldIn(tableRows(wrapper)[index], '支出'))
    await typeText('900')
    expect(store.canRedo.value).toBe(true)

    await press('Z', { metaKey: true, shiftKey: true })
    await settle(store)

    expect(fieldIn(tableRows(wrapper)[index], '支出').value).toBe('900')
    expect(store.canRedo.value).toBe(true)
    expect(await savedVoucherByText(storage, '架空の筆記具')).toBeUndefined()

    await leaveToRow(wrapper, store, '架空の現金売上')

    expect(await savedVoucherByText(storage, '架空の封筒')).toMatchObject({ draft: false, lines: [{ debit: supplies(900), credit: cash(900) }] })
  })
})

// order「8. 期間が移ったときは、行を入力中にしない」。
describe('期間が移るときに押した行', () => {
  it('月に絞っているときに、行の日付を別の月に直して別の行を押すと、表示はその月へ移り、押した行は入力中にならない', async () => {
    const { wrapper, store, storage } = await mountInput()
    await choosePeriod(wrapper, { type: 'month', month: 4 })
    const index = tableRows(wrapper).indexOf(rowContaining(wrapper, '架空の封筒'))
    await clickRow(tableRows(wrapper)[index])
    await focusField(fieldIn(tableRows(wrapper)[index], '日付'))
    await typeAndTab('5/3')

    await clickRow(rowContaining(wrapper, '架空の現金売上'))
    await settle(store)

    expect(headingText(wrapper)).toContain(compact('期間：5月'))
    expect(wrapper.get('main').findAll('input')).toHaveLength(0)

    // 見えない行が入力中なら、command + delete でその伝票が消える
    await press('Backspace', { metaKey: true })
    await settle(store)

    const saved = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(saved.vouchers.find((item) => item.id === 'v_aaaaaaaaaaa5')).toMatchObject({ date: '2026-04-20', draft: false })
    expect(saved.vouchers.find((item) => item.id === 'v_aaaaaaaaaaa4')).toMatchObject({ date: '2026-05-03' })
  })
})

// order「9. 止まらない側の金額の欄を押して空にしても、続けて打てる」。
// 消耗品費の相手の行では、tab で止まるのは支出。収入は止まらない側。
describe('止まらない側の金額の欄', () => {
  // 4/25 収入 300（消耗品費の戻り）
  function withSuppliesIncome(year: YearFile): YearFile {
    const refund = voucher({ id: 'v_aaaaaaaaaaa8', no: 6, date: '2026-04-25', kind: 'cashbook' }, { debit: cash(300), credit: supplies(300), text: '架空の返品' })
    return { ...year, lastVoucherNo: 6, vouchers: [...year.vouchers, refund] }
  }

  it('中身のある欄を押して空にしたあとも、欄はそのままで、続けて打った数字が入り、離れると保存される', async () => {
    const { wrapper, store, storage } = await mountInput(withSuppliesIncome)
    const index = tableRows(wrapper).indexOf(rowContaining(wrapper, '架空の返品'))
    await clickRow(tableRows(wrapper)[index])
    await focusField(fieldIn(tableRows(wrapper)[index], '収入'))

    await typeText('')
    expect(activeFieldName()).toBe('収入')
    await typeText('500')

    expect(fieldIn(tableRows(wrapper)[index], '収入').value).toBe('500')
    await leaveToRow(wrapper, store, '架空の封筒')
    expect(await savedVoucherByText(storage, '架空の返品')).toMatchObject({ draft: false, lines: [{ debit: cash(500), credit: supplies(500) }] })
  })
})

// order「14. 表示を外した科目・補助科目は、入る予定の値にしない」。
// いちばん下の行（新しい行の前の行）は、4/20・売上高・C社。
describe('表示を外した科目と入る予定の値', () => {
  function hideCompanyC(year: YearFile): YearFile {
    return {
      ...year,
      accounts: year.accounts.map((account) =>
        account.id !== ACCOUNT.sales
          ? account
          : { ...account, subAccounts: account.subAccounts.map((sub) => (sub.id === COMPANY_C_ID ? { ...sub, visible: false } : sub)) },
      ),
    }
  }

  function hideSales(year: YearFile): YearFile {
    return { ...year, accounts: year.accounts.map((account) => (account.id === ACCOUNT.sales ? { ...account, visible: false } : account)) }
  }

  it('前の行の補助科目（C社）の表示を外すと、補助科目の入る予定の値を見せず、空のまま tab でも入らない（相手科目は入る）', async () => {
    const { wrapper, store, storage } = await mountInput(hideCompanyC)
    await focusNewRow(wrapper)

    expect(fieldIn(newRow(wrapper), '相手科目').placeholder).toBe('売上高')
    expect(fieldIn(newRow(wrapper), '補助科目').placeholder).toBe('')

    await press('Tab')
    await press('Tab')
    expect(activeFieldName()).toBe('補助科目')
    await press('Tab')

    expect(fieldIn(newRow(wrapper), '補助科目').value).toBe('')
    await focusField(fieldIn(newRow(wrapper), '摘要'))
    await typeText('架空の表示を外した取引先')
    await focusField(fieldIn(newRow(wrapper), '収入'))
    await typeText('1200')
    await leaveToRow(wrapper, store, '架空の封筒')

    const saved = await savedVoucherByText(storage, '架空の表示を外した取引先')
    expect(saved?.lines[0].credit).toMatchObject({ accountId: ACCOUNT.sales, subAccountId: null })
  })

  it('前の行の相手科目（売上高）の表示を外すと、相手科目・補助科目の入る予定の値を見せず、空のまま tab でも入らない（日付は入る）', async () => {
    const { wrapper, store, storage } = await mountInput(hideSales)
    await focusNewRow(wrapper)

    expect(fieldIn(newRow(wrapper), '日付').placeholder).toContain('4/20')
    expect(fieldIn(newRow(wrapper), '相手科目').placeholder).toBe('')
    expect(fieldIn(newRow(wrapper), '補助科目').placeholder).toBe('')

    await press('Tab')
    expect(activeFieldName()).toBe('相手科目')
    await press('Tab')

    expect(fieldIn(newRow(wrapper), '相手科目').value).toBe('')
    await focusField(fieldIn(newRow(wrapper), '摘要'))
    await typeText('架空の科目を外した行')
    await leaveToRow(wrapper, store, '架空の封筒')

    const saved = await savedVoucherByText(storage, '架空の科目を外した行')
    expect(saved).toMatchObject({ date: '2026-04-20', draft: true })
    const accountIds = saved?.lines.flatMap((line) => [line.debit?.accountId, line.credit?.accountId])
    expect(accountIds).not.toContain(ACCOUNT.sales)
    const subAccountIds = saved?.lines.flatMap((line) => [line.debit?.subAccountId, line.credit?.subAccountId])
    expect(subAccountIds).not.toContain(COMPANY_C_ID)
  })
})

// 帳簿を開いたまま、OS からの要求（Finder でのダブルクリック）で別の帳簿へ切り替わるとき。
// はじめの画面を経ないので、出納帳の画面は入力中の行を持ったまま、開いている帳簿だけが替わる。
const OTHER_OFFICE = '架空の第二事業所'
const OTHER_FOLDER = yearFolderOf(OTHER_OFFICE, TEST_YEAR)

async function mountWithOpenRequests() {
  const inner = await storageWithLedgers([
    { name: OFFICE, filing: 'blue', year: TEST_YEAR },
    { name: OTHER_OFFICE, filing: 'blue', year: TEST_YEAR },
  ])
  await editYearFile(inner, FOLDER, TEST_YEAR, withInputData)
  const { storage, request } = storageWithOpenRequests(inner)
  const mounted = await mountApp(storage, NOW)
  await mounted.session.openBook(FOLDER)
  await flushPromises()
  return { ...mounted, storage, request }
}

// folder の帳簿の読み込み（readText）を、戻り値の関数を呼ぶまで止める（読み込みに時間がかかる置き場所の代わり）
function holdLedgerReads(storage: LedgerStorage, heldFolder: string): { hasStartedReading: () => boolean; release: () => void } {
  const inner = storage.readText
  let hasStarted = false
  let release = (): void => {}
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.spyOn(storage, 'readText').mockImplementation(async (folder, path) => {
    if (folder === heldFolder) {
      hasStarted = true
      await released
    }
    return inner(folder, path)
  })
  return { hasStartedReading: () => hasStarted, release }
}

// folder の帳簿の開く要求を送り、その帳簿の読み込みが始まる（止まる）まで待つ
async function requestAndWaitForRead(request: (folder: string) => void, folder: string, hasStartedReading: () => boolean): Promise<void> {
  request(folder)
  await vi.waitFor(() => expect(hasStartedReading()).toBe(true))
}

describe('入力している間に、開く要求で別の帳簿へ切り替わるとき', () => {
  it('入力している行は、入力した帳簿にだけ保存され、切り替えた帳簿には入らず、入力の欄も残らない', async () => {
    const { wrapper, store, storage, request } = await mountWithOpenRequests()
    const otherBefore = await readSavedYear(storage, OTHER_FOLDER, TEST_YEAR)
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')
    expect(wrapper.findAll('main input').length).toBeGreaterThan(0)

    request(OTHER_FOLDER)
    await vi.waitFor(() => expect(store.office.value?.name).toBe(OTHER_OFFICE))
    await settle(store)

    expect(await savedVoucherByText(storage, '架空の筆記具')).toMatchObject({
      date: '2026-05-03',
      draft: false,
      kind: 'cashbook',
      lines: [{ debit: supplies(1280), credit: cash(1280), text: '架空の筆記具' }],
    })
    expect((await readSavedYear(storage, OTHER_FOLDER, TEST_YEAR)).vouchers).toEqual(otherBefore.vouchers)
    expect(store.year.value?.vouchers).toEqual(otherBefore.vouchers)
    expect(wrapper.findAll('main input')).toHaveLength(0)
  })

  it('入力した帳簿へ保存できないときは切り替えず、入力した行は開いている帳簿に残る', async () => {
    const { wrapper, store, session, storage, request } = await mountWithOpenRequests()
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')
    const saveText = vi.spyOn(storage, 'saveText').mockRejectedValue(new Error('書き込めない'))

    request(OTHER_FOLDER)
    await vi.waitFor(() => expect(session.startFailure.value).not.toBeNull())

    expect(store.office.value?.name).toBe(OFFICE)
    expect(store.year.value?.vouchers.find((item) => item.lines[0]?.text === '架空の筆記具')).toMatchObject({
      date: '2026-05-03',
      draft: false,
      lines: [{ debit: supplies(1280), credit: cash(1280), text: '架空の筆記具' }],
    })
    expect(store.saveError.value).not.toBeNull()
    expect(store.settings.value?.lastBook).toBe(FOLDER)
    expect(saveText.mock.calls.filter(([folder]) => folder === OTHER_FOLDER)).toEqual([])
  })

  it('切り替え先の帳簿を読んでいる間に入力した行も、入力した帳簿にだけ保存され、切り替えた帳簿には入らず、入力の欄も残らない', async () => {
    const { wrapper, store, storage, request } = await mountWithOpenRequests()
    const otherBefore = await readSavedYear(storage, OTHER_FOLDER, TEST_YEAR)
    const { hasStartedReading, release } = holdLedgerReads(storage, OTHER_FOLDER)
    await requestAndWaitForRead(request, OTHER_FOLDER, hasStartedReading)

    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')
    expect(store.office.value?.name).toBe(OFFICE)
    release()
    await vi.waitFor(() => expect(store.office.value?.name).toBe(OTHER_OFFICE))
    await settle(store)

    expect(await savedVoucherByText(storage, '架空の筆記具')).toMatchObject({
      date: '2026-05-03',
      draft: false,
      kind: 'cashbook',
      lines: [{ debit: supplies(1280), credit: cash(1280), text: '架空の筆記具' }],
    })
    expect((await readSavedYear(storage, OTHER_FOLDER, TEST_YEAR)).vouchers).toEqual(otherBefore.vouchers)
    expect(store.year.value?.vouchers).toEqual(otherBefore.vouchers)
    expect(wrapper.findAll('main input')).toHaveLength(0)
  })

  it('切り替え先の帳簿を読んでいる間に入力した行を保存できないときは切り替えず、入力した行は開いている帳簿に残る', async () => {
    const { wrapper, store, session, storage, request } = await mountWithOpenRequests()
    const { hasStartedReading, release } = holdLedgerReads(storage, OTHER_FOLDER)
    await requestAndWaitForRead(request, OTHER_FOLDER, hasStartedReading)

    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')
    const saveText = vi.spyOn(storage, 'saveText').mockRejectedValue(new Error('書き込めない'))
    release()
    await vi.waitFor(() => expect(session.startFailure.value).not.toBeNull())

    expect(store.office.value?.name).toBe(OFFICE)
    expect(store.year.value?.vouchers.find((item) => item.lines[0]?.text === '架空の筆記具')).toMatchObject({
      date: '2026-05-03',
      draft: false,
      lines: [{ debit: supplies(1280), credit: cash(1280), text: '架空の筆記具' }],
    })
    expect(store.saveError.value).not.toBeNull()
    expect(store.settings.value?.lastBook).toBe(FOLDER)
    expect(saveText.mock.calls.filter(([folder]) => folder === OTHER_FOLDER)).toEqual([])
  })

  it('切り替える直前の保存を待っている間に入力した行も、入力した帳簿にだけ保存される', async () => {
    const { wrapper, store, storage, request } = await mountWithOpenRequests()
    const otherBefore = await readSavedYear(storage, OTHER_FOLDER, TEST_YEAR)
    const { hasStartedReading, release } = holdLedgerReads(storage, OTHER_FOLDER)
    await requestAndWaitForRead(request, OTHER_FOLDER, hasStartedReading)
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')
    const releaseSave = holdNextSave(storage)
    const saveText = vi.spyOn(storage, 'saveText')
    release()
    // 1つ目の行の保存が始まる（止まる）まで待つ
    await vi.waitFor(() => expect(saveText).toHaveBeenCalled())

    await typeExpenseRow(wrapper, '5/4', '架空の封筒の追加')
    expect(store.office.value?.name).toBe(OFFICE)
    releaseSave()
    await vi.waitFor(() => expect(store.office.value?.name).toBe(OTHER_OFFICE))
    await settle(store)

    const saved = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(saved.vouchers.find((item) => item.lines[0]?.text === '架空の筆記具')).toMatchObject({ date: '2026-05-03', draft: false })
    expect(saved.vouchers.find((item) => item.lines[0]?.text === '架空の封筒の追加')).toMatchObject({
      date: '2026-05-04',
      draft: false,
      lines: [{ debit: supplies(1280), credit: cash(1280), text: '架空の封筒の追加' }],
    })
    expect((await readSavedYear(storage, OTHER_FOLDER, TEST_YEAR)).vouchers).toEqual(otherBefore.vouchers)
    expect(store.year.value?.vouchers).toEqual(otherBefore.vouchers)
    expect(wrapper.findAll('main input')).toHaveLength(0)
  })

  it('切り替え先の帳簿を読んでいる間に行を離れ、その保存が終わっていないときは、保存が終わるまで切り替えない', async () => {
    const { wrapper, store, storage, request } = await mountWithOpenRequests()
    const otherBefore = await readSavedYear(storage, OTHER_FOLDER, TEST_YEAR)
    const { hasStartedReading, release } = holdLedgerReads(storage, OTHER_FOLDER)
    await requestAndWaitForRead(request, OTHER_FOLDER, hasStartedReading)
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')
    const releaseSave = holdNextSave(storage)
    const saveText = vi.spyOn(storage, 'saveText')
    // 行を離れる（別の行を押す）。保存は始まるが、終わらない
    await clickRow(rowContaining(wrapper, '架空の封筒'))
    await vi.waitFor(() => expect(saveText).toHaveBeenCalled())

    release()
    await flushPromises()
    await flushPromises()
    expect(store.office.value?.name).toBe(OFFICE)
    releaseSave()
    await vi.waitFor(() => expect(store.office.value?.name).toBe(OTHER_OFFICE))
    await settle(store)

    expect(await savedVoucherByText(storage, '架空の筆記具')).toMatchObject({
      date: '2026-05-03',
      draft: false,
      kind: 'cashbook',
      lines: [{ debit: supplies(1280), credit: cash(1280), text: '架空の筆記具' }],
    })
    expect((await readSavedYear(storage, OTHER_FOLDER, TEST_YEAR)).vouchers).toEqual(otherBefore.vouchers)
    expect(store.year.value?.vouchers).toEqual(otherBefore.vouchers)
    expect(wrapper.findAll('main input')).toHaveLength(0)
  })

  it('開いている帳簿を開き直す間に入力した行は、開き直したあとも画面と帳簿に残り、次の保存でも消えない', async () => {
    const { wrapper, store, storage, request } = await mountWithOpenRequests()
    const { hasStartedReading, release } = holdLedgerReads(storage, FOLDER)
    await requestAndWaitForRead(request, FOLDER, hasStartedReading)

    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')
    release()
    // 開き直すと、入力の欄が閉じ、取り消しの履歴が空になる
    await vi.waitFor(() => {
      expect(wrapper.findAll('main input')).toHaveLength(0)
      expect(store.canUndo.value).toBe(false)
    })
    await settle(store)

    expect(store.office.value?.name).toBe(OFFICE)
    expect(store.year.value?.vouchers.find((item) => item.lines[0]?.text === '架空の筆記具')).toMatchObject({
      date: '2026-05-03',
      draft: false,
      lines: [{ debit: supplies(1280), credit: cash(1280), text: '架空の筆記具' }],
    })
    expect(rowByColumn(rowContaining(wrapper, '架空の筆記具'))).toMatchObject({ 日付: '5/3', 支出: '1,280' })

    await typeExpenseRow(wrapper, '5/4', '架空の封筒の追加')
    await clickRow(rowContaining(wrapper, '架空の現金売上'))
    await settle(store)

    const saved = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(saved.vouchers.find((item) => item.lines[0]?.text === '架空の筆記具')).toMatchObject({ date: '2026-05-03', draft: false })
    expect(saved.vouchers.find((item) => item.lines[0]?.text === '架空の封筒の追加')).toMatchObject({ date: '2026-05-04', draft: false })
    expect(saved.vouchers).toHaveLength(7)
  })
})

describe('tab で入った値のある新しい行', () => {
  async function fillPredicted(wrapper: VueWrapper): Promise<void> {
    await focusNewRow(wrapper)
    await press('Tab')
    await press('Tab')
    await press('Tab')
    expect(activeFieldName()).toBe('摘要')
  }

  // tab で入れた値は、手で打った値と同じに扱う
  it('日付の欄で tab を押して表の外の余白を押すと、前の行の日付が入ったまま赤い行で残り、足りない欄の理由が出る', async () => {
    const { wrapper, store, storage } = await mountInput()
    await focusNewRow(wrapper)
    await press('Tab')
    expect(fieldIn(newRow(wrapper), '日付').value).toBe('4/20')

    wrapper.get('main').element.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await settle(store)

    const drafts = tableRows(wrapper).filter(isDraftRow)
    expect(drafts).toHaveLength(1)
    expect(rowByColumn(drafts[0])).toMatchObject({ 日付: '4/20', 相手科目: '', 補助科目: '', 摘要: '', 収入: '', 支出: '' })
    expect(alertTexts(wrapper)).toEqual(['相手科目・金額を入れてください'])
    const saved = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(saved.vouchers).toHaveLength(6)
    expect(saved.vouchers.find((item) => item.no === null)).toMatchObject({ draft: true, date: '2026-04-20' })
  })

  it('tab で入った値だけでほかの行へ移っても、入力途中として残る', async () => {
    const { wrapper, store, storage } = await mountInput()
    await fillPredicted(wrapper)
    await clickRow(rowContaining(wrapper, '架空の封筒'))
    await settle(store)

    const drafts = tableRows(wrapper).filter(isDraftRow)
    expect(drafts).toHaveLength(1)
    expect(rowByColumn(drafts[0])).toMatchObject({ 日付: '4/20', 相手科目: '売上高', 補助科目: 'C社' })
    expect((await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers).toHaveLength(6)
  })

  it('打ったあとに消しても、tab で入った値があるので残る', async () => {
    const { wrapper, store, storage } = await mountInput()
    await fillPredicted(wrapper)
    await typeText('架空')
    await typeText('')
    await clickRow(rowContaining(wrapper, '架空の封筒'))
    await settle(store)

    expect((await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers).toHaveLength(6)
  })

  it('tab で入った値だけの行で ↓ を押しても、赤くならず、欄も動かず、保存もしない', async () => {
    const { wrapper, store, storage } = await mountInput()
    await focusNewRow(wrapper)
    await press('Tab')
    expect(activeFieldName()).toBe('相手科目')

    await press('ArrowDown')
    await settle(store)

    expect(activeFieldName()).toBe('相手科目')
    expect(newRow(wrapper).contains(document.activeElement)).toBe(true)
    expect(fieldIn(newRow(wrapper), '日付').value).toBe('4/20')
    expect(tableRows(wrapper).filter(isDraftRow)).toEqual([])
    expect(alertTexts(wrapper)).toEqual([])
    expect((await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers).toHaveLength(5)
  })

  it.each([
    ['摘要を打った', async () => typeText('架空の自分の摘要')],
    [
      '入った日付を直した',
      async (wrapper: VueWrapper) => {
        await focusField(fieldIn(newRow(wrapper), '日付'))
        await typeText('4/21')
      },
    ],
  ])('%s行は、入力途中として残る', async (_name, edit) => {
    const { wrapper, store, storage } = await mountInput()
    await fillPredicted(wrapper)
    await edit(wrapper)
    await clickRow(rowContaining(wrapper, '架空の封筒'))
    await settle(store)

    expect(tableRows(wrapper).filter(isDraftRow)).toHaveLength(1)
    expect((await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers).toHaveLength(6)
  })
})

describe('tab での行の移動', () => {
  // いま入力している行の摘要（入力の行の、摘要の欄の値）
  function activeRowText(): string {
    const row = activeField().closest('.book-row')
    return row?.querySelector<HTMLInputElement>('input[aria-label="摘要"]')?.value ?? ''
  }

  async function enter(wrapper: VueWrapper, text: string, field: '日付' | '収入' | '支出'): Promise<void> {
    await clickRow(rowContaining(wrapper, text))
    const row = tableRows(wrapper).find((item) => item.querySelector('input') !== null) as Element
    await focusField(fieldIn(row, field))
  }

  it('最後の欄の tab で、すぐ下の入力済みの行の日付へ進み、日付の shift + tab で、上の行の最後の欄へ戻る。何も変えなければ保存しない', async () => {
    const { wrapper, store, storage } = await mountInput()
    await settle(store)
    const before = await storage.readText(FOLDER, `${TEST_YEAR}.json`)
    await enter(wrapper, '架空の売上その一', '収入')

    await press('Tab')
    expect([activeRowText(), activeFieldName()]).toEqual(['架空の売上その二', '日付'])
    await press('Tab', { shiftKey: true })
    expect([activeRowText(), activeFieldName()]).toEqual(['架空の売上その一', '収入'])

    await settle(store)
    expect(await storage.readText(FOLDER, `${TEST_YEAR}.json`)).toBe(before)
  })

  it('入力途中の赤い行にも進む。いちばん下の行からは、新しい行へ進み、shift + tab で戻る', async () => {
    const { wrapper } = await mountInput(withDraftRow)
    await enter(wrapper, '架空の封筒', '支出')

    await press('Tab')
    expect([activeRowText(), activeFieldName()]).toEqual(['架空の途中', '日付'])
    await press('Tab', { shiftKey: true })
    expect([activeRowText(), activeFieldName()]).toEqual(['架空の封筒', '支出'])

    await enter(wrapper, '架空の現金売上', '収入')
    await press('Tab')
    expect(newRow(wrapper).contains(document.activeElement)).toBe(true)
    expect(activeFieldName()).toBe('日付')
    await press('Tab', { shiftKey: true })
    expect([activeRowText(), activeFieldName()]).toEqual(['架空の現金売上', '収入'])
  })

  it('↑ で、すぐ上の行の同じ欄へ移る。金額は、その行の金額が入る側に入る。いちばん上の行では動かない', async () => {
    const { wrapper } = await mountInput(withDraftRow)
    await enter(wrapper, '架空の途中', '日付')
    await press('ArrowUp')
    expect([activeRowText(), activeFieldName()]).toEqual(['架空の封筒', '日付'])

    await enter(wrapper, '架空の売上その二', '収入')
    await press('ArrowUp')
    expect([activeRowText(), activeFieldName()]).toEqual(['架空の売上その一', '収入'])
    await press('ArrowUp')
    expect([activeRowText(), activeFieldName()]).toEqual(['架空の売上その一', '収入'])

    await focusNewRow(wrapper)
    await focusField(fieldIn(newRow(wrapper), '支出'))
    await press('ArrowUp')
    expect([activeRowText(), activeFieldName()]).toEqual(['架空の現金売上', '収入'])
  })

  it('↓ で、すぐ下の行の同じ欄へ移る。いちばん下の行からは新しい行の同じ欄へ、何も入れていない新しい行では動かない', async () => {
    const { wrapper } = await mountInput(withDraftRow)
    await enter(wrapper, '架空の売上その一', '収入')
    await press('ArrowDown')
    expect([activeRowText(), activeFieldName()]).toEqual(['架空の売上その二', '収入'])

    await enter(wrapper, '架空の現金売上', '収入')
    await press('ArrowDown')
    expect(newRow(wrapper).contains(document.activeElement)).toBe(true)
    expect(activeFieldName()).toBe('収入')
    await press('ArrowDown')
    expect(activeFieldName()).toBe('収入')
  })

  it('→ は文字の終わり、← は文字の始めで、隣の欄へ移る。行の外へは出ず、前の行の値も入れない', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await press('ArrowRight')
    expect(activeFieldName()).toBe('相手科目')
    expect(fieldIn(newRow(wrapper), '日付').value).toBe('')
    await press('ArrowRight')
    expect(activeFieldName()).toBe('摘要')
    await press('ArrowLeft')
    await press('ArrowLeft')
    await press('ArrowLeft')
    await press('ArrowLeft')
    expect(activeFieldName()).toBe('日付')

    await enter(wrapper, '架空の封筒', '日付')
    activeField().setSelectionRange(1, 1)
    await press('ArrowRight')
    expect(activeFieldName()).toBe('日付')
    activeField().setSelectionRange(activeField().value.length, activeField().value.length)
    for (let step = 0; step < 6; step += 1) await press('ArrowRight')
    expect([activeRowText(), activeFieldName()]).toEqual(['架空の封筒', '支出'])
  })

  it('打ちかけの文字で候補を選んでいる間は、→ で隣の欄へ移らない', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeText('消耗')
    activeField().setSelectionRange(2, 2)
    await press('ArrowRight')
    expect(activeFieldName()).toBe('相手科目')
  })

  it('いちばん上の行の日付で shift + tab を押しても、動かない', async () => {
    const { wrapper } = await mountInput()
    await enter(wrapper, '架空の売上その一', '日付')
    await press('Tab', { shiftKey: true })
    expect([activeRowText(), activeFieldName()]).toEqual(['架空の売上その一', '日付'])
  })

  it('日付を変えて行の場所が動いても、動く前にすぐ下にあった行へ進む', async () => {
    const { wrapper, store } = await mountInput()
    await enter(wrapper, '架空の売上その一', '日付')
    await typeText('4/30')
    await focusField(fieldIn(activeField().closest('.book-row') as Element, '収入'))
    await press('Tab')
    await settle(store)
    expect([activeRowText(), activeFieldName()]).toEqual(['架空の売上その二', '日付'])
  })

  it('日付の ↑ では、「振伝」の行に入るときも出るときも、日付から日付へ移る。金額の ↑ では、伝票の最後の摘要に入る', async () => {
    const { wrapper } = await mountInput()
    await enter(wrapper, '架空の封筒', '日付')

    await press('ArrowUp')
    expect(slipHeaders(wrapper)).toHaveLength(1)
    expect(activeFieldName()).toBe('日付')
    await press('ArrowUp')
    expect(slipHeaders(wrapper)).toHaveLength(0)
    expect([activeRowText(), activeFieldName()]).toEqual(['架空の売上その二', '日付'])

    await enter(wrapper, '架空の封筒', '支出')
    await press('ArrowUp')
    expect([activeRowText(), activeFieldName()]).toEqual(['振替の封筒', '摘要'])
  })

  it('「振伝」の行では伝票を開いて日付に入り、shift + tab で上の行へ戻る。下の行からは、伝票の最後の摘要へ戻る', async () => {
    const { wrapper, store, storage } = await mountInput()
    await settle(store)
    const before = await storage.readText(FOLDER, `${TEST_YEAR}.json`)
    await enter(wrapper, '架空の売上その二', '収入')

    await press('Tab')
    expect(slipHeaders(wrapper)).toHaveLength(1)
    expect(activeFieldName()).toBe('日付')
    await press('Tab', { shiftKey: true })
    expect(slipHeaders(wrapper)).toHaveLength(0)
    expect([activeRowText(), activeFieldName()]).toEqual(['架空の売上その二', '収入'])

    await enter(wrapper, '架空の封筒', '日付')
    await press('Tab', { shiftKey: true })
    expect(slipHeaders(wrapper)).toHaveLength(1)
    expect([activeRowText(), activeFieldName()]).toEqual(['振替の封筒', '摘要'])

    await clickRow(rowContaining(wrapper, '架空の封筒'))
    await settle(store)
    expect(await storage.readText(FOLDER, `${TEST_YEAR}.json`)).toBe(before)
  })
})

describe('日本語入力がオンのままの金額', () => {
  it('打つ間は全角のままで、欄を離れると半角になる。tab で進んで確定する', async () => {
    const { wrapper, store, storage } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('消耗')
    await typeAndTab('架空の全角の金額')
    expect(activeFieldName()).toBe('支出')

    for (const digit of ['１', '２', '０', '０', '０']) await typeComposing(digit)
    expect(activeFieldName()).toBe('支出')
    expect(activeField().value).toBe('１２０００')
    await press('Tab', { shiftKey: true })
    expect(fieldIn(newRow(wrapper), '支出').value).toBe('12000')
    await press('Tab')
    for (const digit of ['３', '４']) await typeComposing(digit)
    await press('Tab')
    // 新しい行の欄に、前の行の値が入らない
    expect(newRow(wrapper).contains(document.activeElement)).toBe(true)
    expect(Array.from(newRow(wrapper).querySelectorAll('input')).map((input) => input.value).join('')).toBe('')
    await settle(store)

    expect(await savedVoucherByText(storage, '架空の全角の金額')).toMatchObject({ draft: false, lines: [{ debit: { amount: 1200034 } }] })
  })
})

describe('日付の形', () => {
  it.each([
    ['323', '3/23'],
    ['1231', '12/31'],
    ['03/05', '3/5'],
    ['230', '230'],
    ['3', '3'],
  ])('%s と打って次の欄へ進むと、日付の欄は %s になる', async (typed, shown) => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab(typed)
    expect(activeFieldName()).toBe('相手科目')
    expect(fieldIn(newRow(wrapper), '日付').value).toBe(shown)
  })

  it('日本語入力がオンのままでも、3/23 になる', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    for (const digit of ['３', '２', '３']) await typeComposing(digit)
    await press('Tab')
    expect(fieldIn(newRow(wrapper), '日付').value).toBe('3/23')
  })

  it('そろった行の日付の欄から ↓ で新しい行へ移ると、新しい行の日付は空のまま', async () => {
    const { wrapper, store } = await mountInput()
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')
    await focusField(fieldIn(newRow(wrapper), '日付'))
    await typeText('503')
    await press('ArrowDown')
    await settle(store)
    expect(rowContaining(wrapper, '架空の筆記具').textContent).toContain('5/3')
    expect(activeFieldName()).toBe('日付')
    expect(activeField().value).toBe('')
  })
})

describe('空の入力の行は1つだけ', () => {
  async function clearActiveRow(): Promise<void> {
    const row = activeField().closest('.book-row') as Element
    for (const input of Array.from(row.querySelectorAll('input')).reverse()) {
      await focusField(input)
      await typeText('')
    }
  }

  it('入力途中の行の欄を全部空にすると、下の新しい行は出ず、離れるとその行は残らない。取り消しで戻る', async () => {
    const { wrapper, store, storage } = await mountInput()
    await focusNewRow(wrapper)
    await press('Tab')
    await press('Tab')
    await press('Tab')
    await typeAndTab('架空の消す行')
    await clickRow(rowContaining(wrapper, '架空の封筒'))
    await settle(store)
    expect((await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers).toHaveLength(6)

    await clickRow(rowContaining(wrapper, '架空の消す行'))
    expect(inputRowCount(wrapper)).toBe(1)
    await clearActiveRow()
    expect(inputRowCount(wrapper)).toBe(1)

    await clickRow(rowContaining(wrapper, '架空の封筒'))
    await settle(store)
    expect(tableRows(wrapper).filter(isDraftRow)).toEqual([])
    expect((await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers).toHaveLength(5)

    store.undo()
    await settle(store)
    expect((await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers).toHaveLength(6)
  })

  it('いちばん下の新しい行の日付に、存在しない日付（2/30）を打って ↓ を押しても、赤い枠も理由も出ず、カーソルも動かない。tab では理由が出る', async () => {
    const { wrapper, store } = await mountInput()
    await focusNewRow(wrapper)
    await typeText('2/30')

    await press('ArrowDown')
    await settle(store)
    expect(activeFieldName()).toBe('日付')
    expect(newRow(wrapper).querySelectorAll('.has-error')).toHaveLength(0)
    expect(tableRows(wrapper).filter(isDraftRow)).toEqual([])
    expect(alertTexts(wrapper)).toEqual([])

    await press('Tab')
    await settle(store)
    expect(activeFieldName()).toBe('相手科目')
    expect(alertTexts(wrapper).filter((text) => text.includes('2月30日はありません'))).toHaveLength(1)
  })

  it('書きかけの行の下に行が無ければ、↓ では何も起きない。最後の欄の tab では進まず、赤くなって理由が出て、いちばん左の直す欄に入る。新しい行は出ず、保存もしない', async () => {
    const { wrapper, store, storage } = await mountInput()
    await focusNewRow(wrapper)
    await focusField(fieldIn(newRow(wrapper), '支出'))
    await typeText('12333')

    // ↓ は、赤くせず、カーソルも動かさない
    await press('ArrowDown')
    await settle(store)
    expect(activeFieldName()).toBe('支出')
    expect(tableRows(wrapper).filter(isDraftRow)).toEqual([])
    expect(alertTexts(wrapper)).toEqual([])

    await press('Tab')
    await settle(store)
    expect(activeFieldName()).toBe('日付')
    expect(tableRows(wrapper).filter(isDraftRow)).toEqual([newRow(wrapper)])
    expect(alertTexts(wrapper)).toEqual(['日付・相手科目を入れてください'])

    await typeAndTab('5/3')
    await focusField(fieldIn(newRow(wrapper), '支出'))
    await press('Tab')
    await settle(store)
    expect(activeFieldName()).toBe('相手科目')
    expect(alertTexts(wrapper)).toEqual(['相手科目を入れてください'])
    expect(fieldIn(newRow(wrapper), '支出').value).toBe('12333')
    expect(inputRowCount(wrapper)).toBe(1)
    expect((await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers).toHaveLength(5)
  })

  it.each([
    ['tab', async () => press('Tab')],
    ['↓', async () => press('ArrowDown')],
  ])('残っている赤い行に入り直しても、そろうまで %s で新しい行へ移らない。そろうと移る', async (name, leave) => {
    const { wrapper, store } = await mountInput()
    await focusNewRow(wrapper)
    await focusField(fieldIn(newRow(wrapper), '支出'))
    await typeText('12333')
    await leaveTable(wrapper)
    await settle(store)
    const draft = tableRows(wrapper).find(isDraftRow) as Element
    await clickRow(draft)
    await focusField(fieldIn(newRow(wrapper), '支出'))
    expect(inputRowCount(wrapper)).toBe(1)

    await leave()
    // tab は、いちばん左の直す欄に入る。↓ は、カーソルを動かさない
    expect(activeFieldName()).toBe(name === 'tab' ? '日付' : '支出')
    expect(fieldIn(newRow(wrapper), '支出').value).toBe('12333')

    await focusField(fieldIn(newRow(wrapper), '日付'))
    await typeAndTab('5/3')
    await typeAndTab('消耗')
    await focusField(fieldIn(newRow(wrapper), '支出'))
    await leave()
    await settle(store)
    expect(tableRows(wrapper).filter(isDraftRow)).toEqual([])
    // ↓ は同じ欄へ移る
    expect(activeFieldName()).toBe(name === 'tab' ? '日付' : '支出')
    expect(activeField().value).toBe('')
  })

  it('足りない欄を入れ終わると赤が消え、もう一度 tab を押すと次の行へ進む。何も入れていない新しい行では赤くしない', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await press('ArrowDown')
    expect(tableRows(wrapper).filter(isDraftRow)).toEqual([])

    await focusField(fieldIn(newRow(wrapper), '日付'))
    await typeAndTab('5/3')
    await typeAndTab('消耗')
    await focusField(fieldIn(newRow(wrapper), '支出'))
    await press('Tab')
    expect(activeFieldName()).toBe('支出')
    expect(alertTexts(wrapper)).toEqual(['金額を入れてください'])

    await typeText('100')
    expect(tableRows(wrapper).filter(isDraftRow)).toEqual([])
    await press('Tab')
    expect(activeFieldName()).toBe('日付')
    expect(activeField().value).toBe('')
  })

  it('日付だけの行の ↓ では何も起きず、金額が空のまま最後の欄で tab を押すと赤くなって理由が出る。金額を入れて ↓ を押すと確定して、次の新しい行へ進む', async () => {
    const { wrapper, store, storage } = await mountInput()
    await focusNewRow(wrapper)
    await typeText('5/3')

    await press('ArrowDown')
    await settle(store)
    expect(activeFieldName()).toBe('日付')
    expect(activeField().value).toBe('5/3')
    expect(tableRows(wrapper).filter(isDraftRow)).toEqual([])
    expect(alertTexts(wrapper)).toEqual([])
    expect((await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers).toHaveLength(5)

    await press('Tab')
    await typeAndTab('消耗')
    await typeAndTab('架空の下向きの矢印')
    expect(activeFieldName()).toBe('支出')
    await press('Tab')
    expect(tableRows(wrapper).filter(isDraftRow)).toEqual([newRow(wrapper)])
    expect(alertTexts(wrapper)).toEqual(['金額を入れてください'])

    await focusField(fieldIn(newRow(wrapper), '支出'))
    await typeText('1280')
    await press('ArrowDown')
    await settle(store)

    expect(tableRows(wrapper).filter(isDraftRow)).toEqual([])
    expect(alertTexts(wrapper)).toEqual([])
    expect(await savedVoucherByText(storage, '架空の下向きの矢印')).toMatchObject({ draft: false, date: '2026-05-03' })
    expect(newRow(wrapper).contains(document.activeElement)).toBe(true)
    expect(Array.from(newRow(wrapper).querySelectorAll('input')).map((input) => input.value).join('')).toBe('')
  })

  it('書きかけの行の下に入力済みの行があれば、最後の欄の tab でその行へ進む', async () => {
    const { wrapper, store } = await mountInput()
    await clickRow(rowContaining(wrapper, '架空の売上その一'))
    const next = tableRows(wrapper)[tableRows(wrapper).findIndex((row) => row.contains(document.activeElement)) + 1]
    const nextText = rowByColumn(next).摘要
    await focusField(fieldIn(activeField().closest('.book-row') as Element, '収入'))
    await typeAndTab('')
    await settle(store)

    expect(tableRows(wrapper).filter(isDraftRow)).toHaveLength(1)
    expect(fieldIn(activeField().closest('.book-row') as Element, '摘要').value).toBe(nextText)
  })

  it('番号のある行の欄を全部空にしたときは、伝票を残す', async () => {
    const { wrapper, store, storage } = await mountInput()
    await clickRow(rowContaining(wrapper, '架空の封筒'))
    await clearActiveRow()
    expect(inputRowCount(wrapper)).toBe(1)
    await clickRow(rowContaining(wrapper, '架空の売上その一'))
    await settle(store)

    const saved = await readSavedYear(storage, FOLDER, TEST_YEAR)
    expect(saved.vouchers).toHaveLength(5)
    expect(saved.vouchers.filter((item) => item.draft)).toMatchObject([{ date: null }])
  })

  it.each<[string, Parameters<typeof fieldIn>[1], string, string]>([
    ['日付だけ', '日付', '323', '相手科目・金額を入れてください'],
    ['読めない日付だけ', '日付', '13/45', '日付・相手科目・金額を入れてください'],
    ['候補から選んでいない相手科目だけ', '相手科目', '消耗', '日付・相手科目・金額を入れてください'],
  ])('新しい行に%sを入れて離れると、いちばん下に赤い行で残り、もう一度開いて離れても消えない', async (_name, field, text, reason) => {
    const { wrapper, store, storage } = await mountInput()
    await focusNewRow(wrapper)
    await focusField(fieldIn(newRow(wrapper), field))
    await typeText(text)
    await leaveTable(wrapper)

    const draft = tableRows(wrapper).at(-1) as Element
    expect(tableRows(wrapper).filter(isDraftRow)).toEqual([draft])
    expect(alertTexts(wrapper)).toContain(reason)

    await clickRow(draft)
    await leaveTable(wrapper)
    await settle(store)
    expect(tableRows(wrapper).filter(isDraftRow)).toHaveLength(1)
    expect((await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers).toHaveLength(6)
  })

  it('新しい行に何も入れずに離れると、行は残らない', async () => {
    const { wrapper, store, storage } = await mountInput()
    await focusNewRow(wrapper)
    await leaveTable(wrapper)
    await settle(store)

    expect(tableRows(wrapper).filter(isDraftRow)).toEqual([])
    expect((await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers).toHaveLength(5)
  })

  it.each([
    ['空の行', null],
    ['日付だけの行', '2026-01-01'],
  ])('保存されて残っている%sは、いちばん下に赤く残り、新しい行を出さない。押して離れただけでは消えない', async (_name, date) => {
    const { wrapper, store, storage } = await mountInput(withDraftRow, (year) => ({
      ...year,
      vouchers: year.vouchers.map((item) =>
        item.lines[0].text !== '架空の途中'
          ? item
          : ({
              ...item,
              no: null,
              enteredAt: null,
              draft: true,
              date,
              lines: [
                {
                  debit: { accountId: null, accountName: null, subAccountId: null, subAccountName: null, amount: null },
                  credit: { accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount: null },
                  text: '',
                },
              ],
            } as Voucher),
      ),
    }))
    const newRowButton = () => wrapper.find('[aria-label="新しい行を入力"]')
    expect(newRowButton().exists()).toBe(false)

    const blank = tableRows(wrapper).at(-1) as Element
    expect(isDraftRow(blank)).toBe(true)
    await clickRow(blank)
    expect(inputRowCount(wrapper)).toBe(1)
    await clickRow(rowContaining(wrapper, '架空の封筒'))
    await settle(store)

    expect(tableRows(wrapper).filter(isDraftRow)).toHaveLength(1)
    expect(newRowButton().exists()).toBe(false)
    expect((await readSavedYear(storage, FOLDER, TEST_YEAR)).vouchers).toHaveLength(6)
  })
})

describe('行の外を押したとき', () => {
  // 入力している行の数（押す前から枠の見える、いちばん下の新しい行は数えない）
  const editingRowCount = (wrapper: VueWrapper): number => tableRows(wrapper).filter((row) => row.querySelector('input') !== null).length

  async function pressOn(target: Element): Promise<void> {
    target.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await flushPromises()
  }

  it('表の外の何も無い所を押すと、直した行を保存して、どの行も入力中でなくなる', async () => {
    const { wrapper, store } = await mountInput()
    await clickRow(rowContaining(wrapper, '架空の封筒'))
    const row = activeField().closest('.book-row') as Element
    await focusField(fieldIn(row, '摘要'))
    await typeText('架空の便せん')

    // 入力している行の中を押しても離れない
    await pressOn(row)
    expect(editingRowCount(wrapper)).toBe(1)

    await pressOn(wrapper.get('main').element)
    await settle(store)

    expect(editingRowCount(wrapper)).toBe(0)
    expect(rowText(rowContaining(wrapper, '架空の便せん'))).toContain('架空の便せん')
  })

  it('期首の行を押しても離れる。打ったばかりの全角の数字も半角で保存する', async () => {
    const { wrapper, store } = await mountInput()
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')
    await focusField(fieldIn(newRow(wrapper), '支出'))
    activeField().value = ''
    await typeText('１２３４')

    await pressOn(rowContaining(wrapper, '開始残高'))
    await settle(store)

    expect(editingRowCount(wrapper)).toBe(0)
    expect(rowByColumn(rowContaining(wrapper, '架空の筆記具'))).toMatchObject({ 日付: '5/3', 支出: '1,234' })
  })

  it('書きかけの新しい行は赤い行で残り、何も入れていない新しい行は残らない', async () => {
    const { wrapper, store } = await mountInput()
    await focusNewRow(wrapper)
    await pressOn(wrapper.get('main').element)
    await settle(store)
    expect(editingRowCount(wrapper)).toBe(0)
    expect(tableRows(wrapper).filter(isDraftRow)).toEqual([])

    await focusNewRow(wrapper)
    await focusField(fieldIn(newRow(wrapper), '支出'))
    await typeText('12333')
    await pressOn(wrapper.get('main').element)
    await settle(store)
    expect(editingRowCount(wrapper)).toBe(0)
    expect(tableRows(wrapper).filter(isDraftRow)).toHaveLength(1)
  })
})

// return は、必要な欄がそろっていれば行を確定して閉じる。そろっていなければ、日付・相手科目・補助科目・摘要では、欄から出る（次の欄へは進まない）。金額の return は、行を確定して新しい行へ進む。
// 候補の欄の return は「候補」の describe、変換を確定する return は「日本語の変換中のキー」の describe で確かめる。
describe('return での確定', () => {
  function activeRow(wrapper: VueWrapper): Element {
    const row = tableRows(wrapper).find((item) => item.querySelector('input') !== null)
    if (row === undefined) throw new Error('入力している行が無い')
    return row
  }

  it('日付の欄に「1215」と打って return を押すと「12/15」になり、欄からカーソルが消える。続けて tab を押すと相手科目の欄に入る', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeText('1215')

    await press('Enter')

    expect(fieldIn(newRow(wrapper), '日付').value).toBe('12/15')
    expect(activeFieldName()).toBe('')

    await press('Tab')
    expect(activeFieldName()).toBe('相手科目')
    expect(newRow(wrapper).contains(document.activeElement)).toBe(true)
    // 行はまだ確定していない
    expect(tableRows(wrapper).filter(isDraftRow)).toEqual([])
  })

  it('補助科目の欄で return を押すと、選んでいる候補を確定して欄から出る。続けて tab を押すと摘要の欄に入る', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('売上高')
    expect(activeFieldName()).toBe('補助科目')
    await typeText('d')

    await press('Enter')

    expect(fieldIn(newRow(wrapper), '補助科目').value).toBe('D社')
    expect(activeFieldName()).toBe('')

    await press('Tab')
    expect(activeFieldName()).toBe('摘要')
  })

  it('摘要の欄で return を押すと、打った文字のまま欄から出る。続けて tab を押すと金額の欄に入る', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('消耗')
    await typeText('架空の筆記具')

    await press('Enter')

    expect(fieldIn(newRow(wrapper), '摘要').value).toBe('架空の筆記具')
    expect(activeFieldName()).toBe('')

    await press('Tab')
    expect(activeFieldName()).toBe('支出')
  })

  it('入力済みの行の日付を直して return を押すと、保存して行が閉じる', async () => {
    const { wrapper, store, storage } = await mountInput()
    await clickRow(rowContaining(wrapper, '架空の封筒'))
    await focusField(fieldIn(activeRow(wrapper), '日付'))
    await typeText('0520')

    await press('Enter')
    await settle(store)

    expect(tableRows(wrapper).filter((row) => row.querySelector('input') !== null)).toHaveLength(0)
    expect(await savedVoucherByText(storage, '架空の封筒')).toMatchObject({ draft: false, date: '2026-05-20' })
  })

  it('押し続けた return では、入力済みの行を閉じない', async () => {
    const { wrapper } = await mountInput()
    await clickRow(rowContaining(wrapper, '架空の封筒'))
    await focusField(fieldIn(activeRow(wrapper), '日付'))

    await press('Enter', { repeat: true })

    expect(tableRows(wrapper).filter((row) => row.querySelector('input') !== null)).toHaveLength(1)
  })

  it('入力済みの行で候補を return で選ぶと、行は閉じない。もう一度 return を押すと、保存して閉じる', async () => {
    const { wrapper, store, storage } = await mountInput()
    await clickRow(rowContaining(wrapper, '架空の封筒'))
    await focusField(fieldIn(activeRow(wrapper), '相手科目'))
    await typeText('ts')

    await press('Enter')
    expect(fieldIn(activeRow(wrapper), '相手科目').value).toBe('通信費')

    await press('Enter')
    await settle(store)
    expect(tableRows(wrapper).filter((row) => row.querySelector('input') !== null)).toHaveLength(0)
    expect((await savedVoucherByText(storage, '架空の封筒'))?.lines[0].debit?.accountName).toBe('通信費')
  })

  it('金額の欄で return を押すと、行が確定し、新しい行の日付にカーソルが入る', async () => {
    const { wrapper, store, storage } = await mountInput()
    await typeExpenseRow(wrapper, '5/3', '架空の筆記具')

    await press('Enter')
    await settle(store)

    expect(await savedVoucherByText(storage, '架空の筆記具')).toMatchObject({ draft: false, date: '2026-05-03', lines: [{ debit: supplies(1280), credit: cash(1280) }] })
    expect(rowByColumn(rowContaining(wrapper, '架空の筆記具'))).toMatchObject({ 日付: '5/3', 支出: '1,280' })
    expect(newRow(wrapper).contains(document.activeElement)).toBe(true)
    expect(activeFieldName()).toBe('日付')
    expect(activeField().value).toBe('')
  })
})

// 日本語入力がオンのとき、変換を確定するまでアプリの候補を出さない（変換候補と重ならないようにする）。
// 変換を始めてから確定するまでを、同じ欄で続けて確かめる。
describe('日本語の変換と候補', () => {
  // 欄が指している、選んでいる候補の文字
  function selectedCandidate(): string {
    return textOfElement(document.getElementById(activeField().getAttribute('aria-activedescendant') ?? ''))
  }

  it('相手科目に「つう」と打っても、確定するまで候補は出ない。確定すると通信費を含む候補が出て先頭を選び、tab で入る', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')

    await startComposing('つう')
    expect(candidateTexts(wrapper)).toBeNull()

    await confirmComposition()
    const candidates = candidateTexts(wrapper)
    expect(candidates?.some((item) => item.endsWith('通信費'))).toBe(true)
    // 先頭の候補を選んでいる
    const first = selectedCandidate()
    expect(first).toBe(candidates?.[0])

    // 変換を確定する return（確定のあとに keyCode 229 で届く）では、候補を決めない
    await pressComposing('Enter', 'keyCode229')
    expect(activeFieldName()).toBe('相手科目')
    expect(activeField().value).toBe('つう')
    expect(candidateTexts(wrapper)).toEqual(candidates)

    await press('Tab')
    expect(first.endsWith(fieldIn(newRow(wrapper), '相手科目').value)).toBe(true)
    expect(fieldIn(newRow(wrapper), '相手科目').value).not.toBe('つう')
    expect(activeFieldName()).not.toBe('相手科目')
    expect(newRow(wrapper).contains(document.activeElement)).toBe(true)
  })

  it('変換中の文字が名前に合っていても（費）、確定するまで候補は出ない。確定すると候補が出て、↓・↑ で選んでいる候補が動き、tab で入る', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')

    await startComposing('費')
    expect(candidateTexts(wrapper)).toBeNull()

    await confirmComposition()
    const candidates = candidateTexts(wrapper) ?? []
    expect(candidateNames(wrapper, ['消耗品費', '通信費'])).toEqual(['消耗品費', '通信費'])
    expect(selectedCandidate()).toBe(candidates[0])

    await press('ArrowDown')
    expect(selectedCandidate()).toBe(candidates[1])
    await press('ArrowDown')
    expect(selectedCandidate()).toBe(candidates[2])
    await press('ArrowUp')
    expect(selectedCandidate()).toBe(candidates[1])

    await press('Tab')
    const chosen = fieldIn(newRow(wrapper), '相手科目').value
    expect(chosen).not.toBe('費')
    expect(candidates[1].endsWith(chosen)).toBe(true)
    expect(activeFieldName()).not.toBe('相手科目')
    expect(newRow(wrapper).contains(document.activeElement)).toBe(true)
  })

  it('補助科目の候補が出ているときに変換を始めると候補が閉じ、確定するとまた出る', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('売上高')
    expect(activeFieldName()).toBe('補助科目')
    expect(candidateNames(wrapper, ['D社', 'C社'])).toEqual(['D社', 'C社'])

    await startComposing('D社')
    expect(candidateTexts(wrapper)).toBeNull()

    await confirmComposition()
    expect(candidateNames(wrapper, ['D社', 'C社'])).toEqual(['D社'])
    expect(selectedCandidate()).toContain('D社')
  })

  it('摘要では、変換を確定すると候補が出るが、どれも選ばない', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('4/16')
    await typeAndTab('消耗')
    expect(activeFieldName()).toBe('摘要')

    await startComposing('封筒')
    expect(candidateTexts(wrapper)).toBeNull()

    await confirmComposition()
    expect([...(candidateTexts(wrapper) ?? [])].sort()).toEqual(['振替の封筒', '架空の封筒'].sort())
    expect(activeField().hasAttribute('aria-activedescendant')).toBe(false)
  })
})

// 相手科目・補助科目の欄に、候補に無い文字が残ったまま欄を離れると、その欄を赤い枠にして、すぐ下に理由を出す。
describe('候補に無い科目の文字', () => {
  it('相手科目に「ほげほげ」と打って tab を押すと、相手科目の欄が赤い枠になり、勘定科目が無い理由だけが出る。候補から選ぶと消える', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')

    await typeAndTab('ほげほげ')

    expect(newRow(wrapper).contains(document.activeElement)).toBe(true)
    expect(activeFieldName()).not.toBe('相手科目')
    expect(fieldIn(newRow(wrapper), '相手科目').value).toBe('ほげほげ')
    // 「相手科目を入れてください」を重ねて出さない
    expect(alertTexts(wrapper)).toEqual(['「ほげほげ」という勘定科目はありません'])
    expect(errorFieldNames(newRow(wrapper))).toEqual(['相手科目'])
    // 理由は、相手科目の列（3列目）から出す
    expect(wrapper.get<HTMLElement>('[role="alert"]').element.style.gridColumn).toMatch(/^3 \//)

    await focusField(fieldIn(newRow(wrapper), '相手科目'))
    await typeAndTab('消耗')

    expect(fieldIn(newRow(wrapper), '相手科目').value).toBe('消耗品費')
    expect(alertTexts(wrapper)).toEqual([])
    expect(errorFieldNames(newRow(wrapper))).toEqual([])
  })

  it('打っている間（欄を離れる前）は、理由を出さない', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')

    await typeText('ほげほげ')

    expect(alertTexts(wrapper)).toEqual([])
    expect(errorFieldNames(newRow(wrapper))).toEqual([])
  })

  it('候補に無い相手科目の欄を離れると、行を離れる前でも行が赤くなる。欄に戻って打ち直している間は、理由も赤も出さない', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('ほげほげ')
    expect(isDraftRow(newRow(wrapper))).toBe(true)

    await focusField(fieldIn(newRow(wrapper), '相手科目'))
    await typeText('ふつう')

    expect(alertTexts(wrapper)).toEqual([])
    expect(isDraftRow(newRow(wrapper))).toBe(false)

    await focusField(fieldIn(newRow(wrapper), '摘要'))

    expect(alertTexts(wrapper)).toEqual(['「ふつう」という勘定科目はありません'])
    expect(isDraftRow(newRow(wrapper))).toBe(true)
  })

  it('補助科目に「ほげほげ」と打って tab を押すと、補助科目の欄が赤い枠になり、補助科目が無い理由だけが出る。候補から選ぶと消える', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('売上高')
    expect(activeFieldName()).toBe('補助科目')

    await typeAndTab('ほげほげ')

    expect(fieldIn(newRow(wrapper), '補助科目').value).toBe('ほげほげ')
    // 「補助科目を選んでください」を重ねて出さない
    expect(alertTexts(wrapper)).toEqual(['「ほげほげ」という補助科目はありません'])
    expect(errorFieldNames(newRow(wrapper))).toEqual(['補助科目'])
    // 理由は、補助科目の列（4列目）から出す
    expect(wrapper.get<HTMLElement>('[role="alert"]').element.style.gridColumn).toMatch(/^4 \//)

    await focusField(fieldIn(newRow(wrapper), '補助科目'))
    await typeAndTab('d')

    expect(fieldIn(newRow(wrapper), '補助科目').value).toBe('D社')
    expect(alertTexts(wrapper)).toEqual([])
    expect(errorFieldNames(newRow(wrapper))).toEqual([])
  })

  it('赤いままの行で、候補に無い文字の欄を打ち直している間は理由を出さず、その欄を離れると出す', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeText('ほげほげ')
    // 最後の欄の tab で、足りない欄があるので赤くなる
    await focusField(fieldIn(newRow(wrapper), '支出'))
    await press('Tab')
    const unknownAlerts = (): string[] => alertTexts(wrapper).filter((message) => message.includes('ありません'))
    expect(unknownAlerts()).toEqual(['「ほげほげ」という勘定科目はありません'])

    await focusField(fieldIn(newRow(wrapper), '相手科目'))
    await typeText('ふがふが')

    expect(unknownAlerts()).toEqual([])

    await focusField(fieldIn(newRow(wrapper), '摘要'))

    expect(unknownAlerts()).toEqual(['「ふがふが」という勘定科目はありません'])
  })

  it('候補にある名前を全部打って、選ばずに欄を離れても、勘定科目が無い理由は出さない。自動では選ばない', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeText('消耗品費')

    await focusField(fieldIn(newRow(wrapper), '摘要'))

    expect(alertTexts(wrapper)).toEqual([])
    expect(errorFieldNames(newRow(wrapper))).toEqual([])

    // 最後の欄の tab で進もうとすると、今までどおり「相手科目」が足りない理由になる（選んでいないので、科目は入っていない）
    await focusField(fieldIn(newRow(wrapper), '支出'))
    await press('Tab')

    expect(alertTexts(wrapper)).toEqual(['相手科目・金額を入れてください'])
  })

  it('候補にある補助科目の名前を全部打って、選ばずに欄を離れても、補助科目が無い理由は出さず、今までどおり「補助科目を選んでください」を出す。自動では選ばない', async () => {
    const { wrapper } = await mountInput()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('売上高')
    expect(activeFieldName()).toBe('補助科目')
    await typeText('D社')

    await focusField(fieldIn(newRow(wrapper), '摘要'))

    expect(fieldIn(newRow(wrapper), '補助科目').value).toBe('D社')
    expect(alertTexts(wrapper)).toEqual(['補助科目を選んでください'])
    expect(errorFieldNames(newRow(wrapper))).toEqual(['補助科目'])
  })
})
