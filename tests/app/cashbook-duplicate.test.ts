// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import type { Voucher, YearFile } from '@core/model'
import { formatDateTime } from '../../src/stores/dateTime'
import { payExpense } from './allocation'
import {
  clickRow, fieldIn, focusField, isDraftRow, leaveTable, newRow, press, readSavedYear, rowByColumn, rowContaining, settle, tableRows, typeText,
} from './cashbookInput'
import { click, clickableByName, editYearFile, mountApp, storageWithLedgers, tabs, textOf } from './mountApp'
import { clickInDialog, openNoticeDialog } from './procedures'
import { leftPane, openSplit, rightPane } from './splitView'
import { ACCOUNT, TEST_YEAR, cashIncomeVoucher, yearFolderOf } from './support'
import { choosePeriod, pageButton, pageButtons, periodText, selectTab } from './transferPage'

enableAutoUnmount(afterEach)

const NOW = () => new Date('2026-05-20T09:30:00+09:00')
const OFFICE = '架空の事業所'
const FOLDER = yearFolderOf(OFFICE, TEST_YEAR)
const ENVELOPE = '架空の封筒'
const STAMPS = '架空の切手'
const SALES = '架空の入金'
const BANK = '普通預金 / 架空の銀行'
const BANK_ACCOUNT = 'k_004'
const BANK_SUBACCOUNT = 's_aaaaaaaaaaa1'
const SALES_SUBACCOUNT = 's_aaaaaaaaaaa2'

async function mountCashbook(prepare: (year: YearFile) => YearFile) {
  const storage = await storageWithLedgers([{ name: OFFICE, filing: 'blue', year: TEST_YEAR }])
  await editYearFile(storage, FOLDER, TEST_YEAR, prepare)
  const mounted = await mountApp(storage, NOW)
  await mounted.session.openBook(FOLDER)
  await settle(mounted.store)
  return { ...mounted, storage, readYear: () => readSavedYear(storage, FOLDER, TEST_YEAR) }
}

function cashExpense(id: string, no: number, text: string, amount: number): Voucher {
  const base = cashIncomeVoucher(id, no)
  return {
    ...base,
    lines: [{
      debit: { accountId: ACCOUNT.supplies, accountName: '消耗品費', subAccountId: null, subAccountName: null, amount },
      credit: { accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount },
      text,
    }],
  }
}

function withExpenses(year: YearFile, lastNo: 7 | 8): YearFile {
  const envelope = cashExpense('v_aaaaaaaaaaa7', 7, ENVELOPE, 700)
  const stamps = cashExpense('v_aaaaaaaaaaa8', 8, STAMPS, 300)
  return { ...year, lastVoucherNo: lastNo, vouchers: lastNo === 7 ? [envelope] : [envelope, stamps] }
}

function bankIncome(id: string, no: number, text: string, hasBank: boolean): Voucher {
  return {
    ...cashIncomeVoucher(id, no),
    lines: [{
      debit: { accountId: BANK_ACCOUNT, accountName: '普通預金', subAccountId: hasBank ? BANK_SUBACCOUNT : null, subAccountName: hasBank ? '架空の銀行' : null, amount: 5000 },
      credit: { accountId: ACCOUNT.sales, accountName: '売上高', subAccountId: SALES_SUBACCOUNT, subAccountName: '架空の取引先', amount: 5000 },
      text,
    }],
  }
}

function withBankIncome(year: YearFile, isBankSubAccountVisible: boolean): YearFile {
  return {
    ...year,
    lastVoucherNo: 8,
    accounts: year.accounts.map((account) => {
      if (account.id === BANK_ACCOUNT) {
        return { ...account, subAccounts: [{ id: BANK_SUBACCOUNT, name: '架空の銀行', kana: 'BANK', visible: isBankSubAccountVisible, opening: 0 }] }
      }
      if (account.id === ACCOUNT.sales) {
        return { ...account, subAccounts: [{ id: SALES_SUBACCOUNT, name: '架空の取引先', kana: 'TORIHIKI', visible: true, opening: 0 }] }
      }
      return account
    }),
    vouchers: [
      bankIncome('v_aaaaaaaaaaa7', 7, SALES, true),
      cashExpense('v_aaaaaaaaaaa8', 8, STAMPS, 300),
    ],
  }
}

async function startCopyWithoutBank(hasOtherBankEntry: boolean) {
  const mounted = await mountCashbook((year) => ({
    ...withBankIncome(year, false),
    vouchers: [
      bankIncome('v_aaaaaaaaaaa7', 7, SALES, false),
      bankIncome('v_aaaaaaaaaaa8', 8, '別の入金', hasOtherBankEntry),
    ],
  }))
  const { wrapper } = mounted
  await selectTab(wrapper, '普通預金')
  expect(tabs(wrapper).map(textOf)).toEqual(['⌘1普通預金'])
  await choosePeriod(wrapper, '4月')
  await clickRow(rowContaining(wrapper, SALES))
  await focusField(fieldIn(rowContaining(wrapper, SALES), '日付'))
  await press('d', { metaKey: true })
  return mounted
}

describe('出納帳の行を複製する', () => {
  it.each([false, true])('補助科目の無い複製を再開して同じ伝票に保存できる（別伝票の銀行使用 %s）', async (hasOtherBankEntry) => {
    const { wrapper, store, readYear } = await startCopyWithoutBank(hasOtherBankEntry)
    const before = await readYear()
    await focusField(fieldIn(newRow(wrapper), '相手科目'))
    await typeText('消耗')
    await click(clickableByName(wrapper.get('nav'), '勘定科目・補助科目'))
    await settle(store)
    const saved = (await readYear()).vouchers
    expect(saved).toHaveLength(3)
    expect(saved.filter((voucher) => !voucher.draft)).toEqual(before.vouchers)
    const copy = saved.find((voucher) => voucher.draft)
    if (!copy) throw new Error('入力途中の伝票がない')
    const deposit = { accountId: BANK_ACCOUNT, subAccountId: null, subAccountName: null }
    expect(copy.lines[0].debit).toMatchObject(deposit)

    await click(clickableByName(wrapper.get('nav'), '出納帳'))
    expect(tabs(wrapper).map(textOf)).toEqual([hasOtherBankEntry ? '⌘1普通預金/架空の銀行' : '⌘1普通預金'])
    expect(pageButtons(wrapper, '補助科目に入れる')).toHaveLength(hasOtherBankEntry ? 1 : 0)
    expect(periodText(wrapper)).toBe('期間：4月')
    const row = wrapper.get(`[data-voucher-id="${copy.id}"]`).element
    const field = fieldIn(row, '相手科目')
    expect(document.activeElement).toBe(field)
    expect(field.value).toBe('消耗')
    expect(isDraftRow(row)).toBe(false)

    await focusField(fieldIn(row, '摘要'))
    await typeText('続きの入金')
    await click(clickableByName(wrapper.get('nav'), '勘定科目・補助科目'))
    await settle(store)
    const updated = (await readYear()).vouchers
    expect(updated).toHaveLength(3)
    expect(updated.find((voucher) => voucher.id === copy.id)?.lines[0]).toMatchObject({ debit: deposit, text: '続きの入金' })
    await click(clickableByName(wrapper.get('nav'), '出納帳'))
    const resumed = wrapper.get(`[data-voucher-id="${copy.id}"]`).element
    expect(document.activeElement).toBe(fieldIn(resumed, '摘要'))
    expect(fieldIn(resumed, '相手科目').value).toBe('消耗')
    await press('Backspace', { metaKey: true })
    await settle(store)
    expect((await readYear()).vouchers).toEqual(before.vouchers)
  })

  it('再開した未配置の行をもう一度複製して取り消すと、先に登録した行だけが残る', async () => {
    const { wrapper, store, readYear } = await startCopyWithoutBank(true)
    const before = await readYear()
    await focusField(fieldIn(newRow(wrapper), '摘要'))
    await typeText('未配置の入金')
    await click(clickableByName(wrapper.get('nav'), '勘定科目・補助科目'))
    await settle(store)
    const saved = (await readYear()).vouchers
    expect(saved).toHaveLength(3)
    await click(clickableByName(wrapper.get('nav'), '出納帳'))
    await press('d', { metaKey: true })
    const row = document.activeElement?.closest('.book-row')
    if (!row) throw new Error('複製行にフォーカスがない')
    expect(document.activeElement).toBe(fieldIn(row, '日付'))
    expect(fieldIn(row, '摘要').value).toBe('未配置の入金')
    await press('ArrowDown')
    await settle(store)
    const copies = (await readYear()).vouchers
    expect(copies).toHaveLength(4)
    expect(copies.find((voucher) => voucher.no === 10)?.lines).toEqual(saved.find((voucher) => voucher.no === 9)?.lines)
    await press('z', { metaKey: true })
    await settle(store)
    expect((await readYear()).vouchers).toEqual(saved)
    await press('z', { metaKey: true })
    await settle(store)
    expect((await readYear()).vouchers).toEqual(before.vouchers)
  })

  it('補助科目の無い複製の金額を直して戻り、選んだ補助科目にだけ入れる', async () => {
    const { wrapper, store, readYear } = await startCopyWithoutBank(true)
    await focusField(fieldIn(newRow(wrapper), '収入'))
    await typeText('6200')
    await click(clickableByName(wrapper.get('nav'), '勘定科目・補助科目'))
    await settle(store)
    const saved = (await readYear()).vouchers
    const copy = saved.find((voucher) => voucher.no === 9)
    if (!copy) throw new Error('複製した伝票に番号が付いていない')
    expect(copy.lines[0].debit).toMatchObject({ accountId: BANK_ACCOUNT, subAccountId: null, subAccountName: null, amount: 6200 })

    await click(clickableByName(wrapper.get('nav'), '出納帳'))
    const row = wrapper.get(`[data-voucher-id="${copy.id}"]`).element
    const income = fieldIn(row, '収入')
    expect(document.activeElement).toBe(income)
    expect(income.value.replaceAll(',', '')).toBe('6200')
    const choose = async (name: string) => {
      await click(clickableByName(wrapper.get('main'), '補助科目に入れる'))
      const dialog = openNoticeDialog()
      if (!dialog) throw new Error('入れ先を聞く窓がない')
      await clickInDialog(dialog, name)
      await settle(store)
    }
    await choose('やめる')
    expect((await readYear()).vouchers).toEqual(saved)
    await choose('その他に入れる')
    await click(clickableByName(wrapper.get('nav'), '勘定科目・補助科目'))
    await settle(store)
    const placed = (await readYear()).vouchers
    expect(placed).toHaveLength(3)
    expect(placed.find((voucher) => voucher.id === copy.id)?.lines[0].debit).toMatchObject({
      accountId: BANK_ACCOUNT, subAccountName: 'その他', amount: 6200,
    })
    await click(clickableByName(wrapper.get('nav'), '出納帳'))
    expect(wrapper.find(`[data-voucher-id="${copy.id}"]`).exists()).toBe(true)
  })

  it('月で絞った口座タブで、元の入力値が入った新しい行にフォーカスが移る', async () => {
    const { wrapper, store, readYear } = await mountCashbook((year) => withBankIncome(year, true))
    const before = await readYear()
    await selectTab(wrapper, BANK)
    await choosePeriod(wrapper, '4月')
    const selectedTabNames = () => tabs(wrapper).filter((tab) => tab.attributes('aria-selected') === 'true').map(textOf)
    expect(selectedTabNames()).toEqual(['⌘2普通預金/架空の銀行'])
    await clickRow(rowContaining(wrapper, SALES))
    await focusField(fieldIn(rowContaining(wrapper, SALES), '日付'))

    await press('d', { metaKey: true })
    await settle(store)

    const copy = newRow(wrapper)
    expect(copy.contains(document.activeElement)).toBe(true)
    expect(fieldIn(copy, '日付').value).toBe('4/1')
    expect(fieldIn(copy, '相手科目').value).toBe('売上高')
    expect(fieldIn(copy, '補助科目').value).toBe('架空の取引先')
    expect(fieldIn(copy, '摘要').value).toBe(SALES)
    expect(Number(fieldIn(copy, '収入').value.replaceAll(',', ''))).toBe(5000)
    expect(copy.querySelector('input[aria-label="支出"]')).toBeNull()
    expect(periodText(wrapper)).toBe('期間：4月')
    expect(selectedTabNames()).toEqual(['⌘2普通預金/架空の銀行'])
    expect((await readYear()).vouchers).toEqual(before.vouchers)
  })

  it('口座全体のタブから複製しても、登録した伝票に口座側の補助科目が残る', async () => {
    const { wrapper, store, readYear } = await mountCashbook((year) => withBankIncome(year, false))
    const before = await readYear()
    await selectTab(wrapper, '普通預金')
    expect(tabs(wrapper).filter((tab) => tab.attributes('aria-selected') === 'true').map(textOf)).toEqual(['⌘2普通預金'])
    await clickRow(rowContaining(wrapper, SALES))
    await focusField(fieldIn(rowContaining(wrapper, SALES), '日付'))

    await press('d', { metaKey: true })
    expect(newRow(wrapper).contains(document.activeElement)).toBe(true)
    await press('Enter')
    await settle(store)

    const saved = (await readYear()).vouchers
    expect(saved).toHaveLength(before.vouchers.length + 1)
    expect(saved.find((voucher) => voucher.no === 7)).toEqual(before.vouchers.find((voucher) => voucher.no === 7))
    expect(saved.find((voucher) => voucher.no === 9)?.lines[0]?.debit).toMatchObject({
      accountId: BANK_ACCOUNT, subAccountId: BANK_SUBACCOUNT, subAccountName: '架空の銀行',
    })
  })

  it('複製の保存で補助科目別のタブに分かれても、画面を戻ると同じ行の相手科目から入力を再開できる', async () => {
    const { wrapper, store, readYear } = await mountCashbook((year) => withBankIncome(year, false))
    const before = await readYear()
    await selectTab(wrapper, '普通預金')
    await choosePeriod(wrapper, '4月')
    await clickRow(rowContaining(wrapper, SALES))
    await focusField(fieldIn(rowContaining(wrapper, SALES), '日付'))
    await press('d', { metaKey: true })
    await focusField(fieldIn(newRow(wrapper), '相手科目'))
    await typeText('消耗')

    await click(clickableByName(wrapper.get('nav'), '勘定科目・補助科目'))
    await settle(store)
    const saved = (await readYear()).vouchers
    expect(saved).toHaveLength(before.vouchers.length + 1)
    expect(saved.filter((voucher) => !voucher.draft)).toEqual(before.vouchers)
    const copy = saved.find((voucher) => voucher.draft)
    if (copy === undefined) throw new Error('入力途中の複製行が保存されていない')
    expect(copy.lines[0].debit).toMatchObject({
      accountId: BANK_ACCOUNT, subAccountId: BANK_SUBACCOUNT, subAccountName: '架空の銀行',
    })

    await click(clickableByName(wrapper.get('nav'), '出納帳'))
    const row = document.activeElement?.closest('[data-voucher-id]')
    if (!row) throw new Error('伝票の行にフォーカスがない')
    expect(row.getAttribute('data-voucher-id')).toBe(copy.id)
    expect(tabs(wrapper).filter((tab) => tab.attributes('aria-selected') === 'true').map(textOf)).toEqual(['⌘2普通預金/架空の銀行'])
    expect(periodText(wrapper)).toBe('期間：4月')
    const field = fieldIn(row, '相手科目')
    expect(document.activeElement).toBe(field)
    expect(field.value).toBe('消耗')
    expect(isDraftRow(row)).toBe(false)
  })

  it.each([
    { name: '補助科目つき', hasBank: true },
    { name: '補助科目なし', hasBank: false },
  ])('左右とも口座全体のタブで、左の複製（$name）の途中で左を閉じても、打ちかけの文字から続けられる', async ({ hasBank }) => {
    const { wrapper, store, readYear } = await mountCashbook((year) => ({
      ...withBankIncome(year, false),
      vouchers: [bankIncome('v_aaaaaaaaaaa7', 7, SALES, hasBank)],
    }))
    await openSplit(wrapper, '出納帳')
    for (const pane of [leftPane(wrapper), rightPane(wrapper)]) expect(clickableByName(pane, '勘定科目：普通預金').exists()).toBe(true)
    const rowInLeft = (text: string) => {
      const row = leftPane(wrapper).findAll('.book-row').find((item) => item.text().includes(text))
      if (row === undefined) throw new Error(`左に「${text}」の行がない`)
      return row.element
    }
    await clickRow(rowInLeft(SALES))
    await focusField(fieldIn(leftPane(wrapper).get('.book-row.editing').element, '日付'))
    await press('d', { metaKey: true })
    await focusField(fieldIn(leftPane(wrapper).get('.book-row.editing').element, '相手科目'))
    await typeText('消耗')

    await click(clickableByName(leftPane(wrapper), '左を閉じる'))
    await settle(store)

    expect((await readYear()).vouchers).toHaveLength(2)
    expect(fieldIn(wrapper.get('.book-row.editing').element, '相手科目').value).toBe('消耗')
  })

  it.each([
    { lastNo: 7 as const, newNo: 8 },
    { lastNo: 8 as const, newNo: 9 },
  ])('最後の番号が $lastNo のとき、金額だけ直して確定すると $newNo が付き、取り消すと複製だけが消える', async ({ lastNo, newNo }) => {
    const { wrapper, store, readYear } = await mountCashbook((year) => withExpenses(year, lastNo))
    const before = await readYear()
    await clickRow(rowContaining(wrapper, ENVELOPE))
    await focusField(fieldIn(rowContaining(wrapper, ENVELOPE), '日付'))
    await press('d', { metaKey: true })
    await focusField(fieldIn(newRow(wrapper), '支出'))
    await typeText('900')

    await press('Enter')
    await settle(store)

    const saved = await readYear()
    const copy = saved.vouchers.find((voucher) => voucher.no === newNo)
    expect(copy).toMatchObject({
      kind: 'cashbook',
      date: '2026-04-01',
      draft: false,
      lines: [{
        debit: { accountId: ACCOUNT.supplies, amount: 900 },
        credit: { accountId: ACCOUNT.cash, amount: 900 },
        text: ENVELOPE,
      }],
    })
    expect(before.vouchers.map((voucher) => voucher.id)).not.toContain(copy?.id)
    expect(saved.vouchers.filter((voucher) => voucher.no !== newNo)).toEqual(before.vouchers)
    expect(saved.vouchers).toHaveLength(before.vouchers.length + 1)
    expect(tableRows(wrapper).map(rowByColumn)).toContainEqual(expect.objectContaining({ 番号: String(newNo), 摘要: ENVELOPE, 支出: '900' }))

    await press('z', { metaKey: true })
    await settle(store)

    expect((await readYear()).vouchers).toEqual(before.vouchers)
    expect(tableRows(wrapper).map(rowByColumn).filter((row) => row['摘要'] === ENVELOPE)).toEqual([
      expect.objectContaining({ 番号: '7', 支出: '700' }),
    ])
  })

  it('「複製」ボタンで、個別按分の割合と支出総額を引き継いで確定できる', async () => {
    const { wrapper, store, readYear } = await mountCashbook((year) => year)
    const source = payExpense(store, ACCOUNT.supplies, 10000, ENVELOPE, { businessPercentInput: '85', dateInput: '4/1' })
    await settle(store)
    await clickRow(rowContaining(wrapper, ENVELOPE))
    await focusField(fieldIn(rowContaining(wrapper, ENVELOPE), '摘要'))

    const duplicate = pageButton(wrapper, '複製')
    const button = duplicate.element
    if (!(button instanceof HTMLButtonElement)) throw new Error('「複製」のボタンがない')
    const pointerDown = button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }))
    if (pointerDown && button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))) {
      button.focus()
      await flushPromises()
    }
    await click(duplicate)

    const copy = newRow(wrapper)
    expect(copy.contains(document.activeElement)).toBe(true)
    expect(copy.querySelector<HTMLInputElement>('input[aria-label="事業用の割合"]')?.value).toBe('85')
    expect(Number(fieldIn(copy, '支出').value.replaceAll(',', ''))).toBe(10000)
    await focusField(fieldIn(copy, '支出'))
    await press('Enter')
    await settle(store)

    const saved = (await readYear()).vouchers.filter((voucher) => voucher.id !== source.id)
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({ draft: false, businessPercent: 85 })
    expect(saved[0].lines.map((line) => line.debit?.amount)).toEqual([8500, 1500])
    expect(saved[0].lines[0].credit?.amount).toBe(10000)
  })

  it('按分一括と個別按分が重なる行では、割合を落とした複製を作らない', async () => {
    const { wrapper, store, readYear } = await mountCashbook((year) => year)
    payExpense(store, ACCOUNT.supplies, 10000, ENVELOPE, { businessPercentInput: '85', dateInput: '4/1' })
    await settle(store)
    const before = await readYear()
    const year = store.year.value
    if (year === null) throw new Error('帳簿を開いていない')
    // 以前の伝票を復元して、今の按分一括と重なった状態を作る。
    year.allocations.push({ id: 'a_overlap', accountId: ACCOUNT.supplies, subAccountId: null, businessPercent: 50 })
    await clickRow(rowContaining(wrapper, ENVELOPE))
    await focusField(fieldIn(rowContaining(wrapper, ENVELOPE), '日付'))

    await press('d', { metaKey: true })
    await settle(store)

    expect(newRow(wrapper).querySelector('input')).toBeNull()
    expect(rowContaining(wrapper, ENVELOPE).querySelector<HTMLInputElement>('input[aria-label="事業用の割合"]')?.value).toBe('85')
    expect((await readYear()).vouchers).toEqual(before.vouchers)
  })

  it('変更中の行は複製せず、先に確定するように知らせて、打った値を残す', async () => {
    const { wrapper, store, readYear } = await mountCashbook((year) => withExpenses(year, 7))
    const before = await readYear()
    await clickRow(rowContaining(wrapper, ENVELOPE))
    await focusField(fieldIn(rowContaining(wrapper, ENVELOPE), '支出'))
    await typeText('900')

    await press('d', { metaKey: true })
    await settle(store)

    expect(wrapper.get('main').text()).toContain('行を確定してから複製してください')
    expect(newRow(wrapper).querySelector('input')).toBeNull()
    expect(document.activeElement).toHaveProperty('value', '900')
    expect((await readYear()).vouchers).toEqual(before.vouchers)
  })

  it('未編集の複製は行を離れても保存されず、未登録の複製を取り消しても直前の記帳が残る', async () => {
    const { wrapper, store, readYear } = await mountCashbook((year) => withExpenses(year, 7))
    payExpense(store, ACCOUNT.supplies, 300, STAMPS, { dateInput: '4/2' })
    await settle(store)
    const before = await readYear()
    expect(before.vouchers).toHaveLength(2)

    const startCopy = async () => {
      await clickRow(rowContaining(wrapper, ENVELOPE))
      await focusField(fieldIn(rowContaining(wrapper, ENVELOPE), '日付'))
      await press('d', { metaKey: true })
      expect(newRow(wrapper).contains(document.activeElement)).toBe(true)
    }

    await startCopy()
    await leaveTable(wrapper)
    await settle(store)
    expect((await readYear()).vouchers).toEqual(before.vouchers)

    await startCopy()
    await press('z', { metaKey: true })
    await settle(store)
    expect(newRow(wrapper).querySelector('input')).toBeNull()
    expect((await readYear()).vouchers).toEqual(before.vouchers)
  })

  it.each([
    { key: 'Tab', action: '最後の欄の tab' },
    { key: 'ArrowDown', action: '↓' },
  ])('未編集の複製でも、$action で新しい伝票として確定し、次の行の日付欄に入る', async ({ key }) => {
    const { wrapper, store, readYear } = await mountCashbook((year) => withExpenses(year, 7))
    const before = await readYear()
    await clickRow(rowContaining(wrapper, ENVELOPE))
    await focusField(fieldIn(rowContaining(wrapper, ENVELOPE), '日付'))
    await press('d', { metaKey: true })
    await focusField(fieldIn(newRow(wrapper), '支出'))

    await press(key)
    await settle(store)

    const saved = (await readYear()).vouchers
    expect(saved).toHaveLength(2)
    expect(saved.find((voucher) => voucher.no === 7)).toEqual(before.vouchers[0])
    expect(saved.find((voucher) => voucher.no === 8)).toMatchObject({
      draft: false, date: '2026-04-01', lines: before.vouchers[0].lines,
    })
    const date = fieldIn(newRow(wrapper), '日付')
    expect(document.activeElement).toBe(date)
    expect(date.value).toBe('')
  })

  it('閲覧のみで開いた年度では、複製操作で入力欄も伝票も増えない', async () => {
    const { wrapper, store, session, storage, readYear } = await mountCashbook((year) => withExpenses(year, 7))
    session.showStart()
    await settle(store)
    const now = formatDateTime(NOW())
    const otherLock = { deviceId: 'd_bbbbbbbbbbbb', deviceName: null, openedAt: now, heartbeatAt: now }
    await storage.saveText(FOLDER, 'locks/d_bbbbbbbbbbbb.json', `${JSON.stringify(otherLock)}\n`, otherLock.deviceId)
    const opening = session.openBook(FOLDER)
    await flushPromises()
    const lockDialog = openNoticeDialog()
    if (lockDialog === null) throw new Error('ほかのパソコンで開いているときの窓が出ていない')
    await clickInDialog(lockDialog, '閲覧のみで開く')
    await opening
    await settle(store)
    const before = await readYear()
    expect(textOf(wrapper.get('header'))).toContain('閲覧のみ')

    await clickRow(rowContaining(wrapper, ENVELOPE))
    await press('d', { metaKey: true })
    await settle(store)

    expect(wrapper.get('main').findAll('input')).toHaveLength(0)
    expect(pageButtons(wrapper, '複製')).toHaveLength(0)
    expect(await readYear()).toEqual(before)
  })

  it('確定済みの年度では、複製操作で入力欄も伝票も増えない', async () => {
    const { wrapper, store, readYear } = await mountCashbook((year) => ({
      ...withExpenses(year, 7), status: 'closed', closedAt: '2026-05-10T09:30:00+09:00',
    }))
    const before = await readYear()
    expect(textOf(wrapper.get('header'))).toContain('確定済み')
    await clickRow(rowContaining(wrapper, ENVELOPE))

    await press('d', { metaKey: true })
    expect(wrapper.get('main').findAll('input')).toHaveLength(0)
    for (const duplicate of pageButtons(wrapper, '複製')) {
      if (duplicate.element instanceof HTMLButtonElement) duplicate.element.click()
    }
    await settle(store)

    expect(wrapper.get('main').findAll('input')).toHaveLength(0)
    expect(await readYear()).toEqual(before)
  })
})
