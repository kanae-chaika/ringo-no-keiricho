// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import type { YearFile } from '@core/model'
import type { LedgerStore } from '../../src/stores/ledger'
import { addSubAccount, payExpense } from './allocation'
import {
  activeField,
  activeFieldName,
  alertTexts,
  candidateTexts,
  clickRow,
  fieldIn,
  focusField,
  focusNewRow,
  isDraftRow,
  leaveTable,
  newRow,
  press,
  rowContaining,
  rowText,
  settle,
  typeAndTab,
  typeText,
  typeThroughInputMethod,
} from './cashbookInput'
import { mountApp, storageWithLedgers } from './mountApp'
import { ACCOUNT, TEST_YEAR, yearFolderOf } from './support'

enableAutoUnmount(afterEach)

// Issue 旧#56 出納帳の個別の按分を、出納帳の画面のキーとボタンで確かめる（要件定義.md 5.1「個別の按分」・5.5、
// docs/design/InputStates.dc.html の9〜11、order の「人の回答」12・13）。計算は core（tests/ledger-cashbook-allocation.test.ts）、
// 伝票の形は store（tests/app/ledger-allocation-individual.test.ts）で確かめ、ここでは画面の表示と操作のつながりを見る。帳簿は架空のもの。

const NOW = () => new Date('2026-05-20T09:30:00+09:00')
const OFFICE = '架空の事業所'
const FOLDER = yearFolderOf(OFFICE, TEST_YEAR)
const PERCENT = '事業用の割合'

async function mountCashbook(prepare?: (store: LedgerStore) => void) {
  const storage = await storageWithLedgers([{ name: OFFICE, filing: 'blue', year: TEST_YEAR }])
  const mounted = await mountApp(storage, NOW)
  await mounted.session.openBook(FOLDER)
  await flushPromises()
  if (prepare !== undefined) {
    prepare(mounted.store)
    await settle(mounted.store)
  }
  return { ...mounted, storage }
}

function openYear(store: LedgerStore): YearFile {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
}

function accountIdOf(store: LedgerStore, name: string): string {
  const found = openYear(store).accounts.find((account) => account.name === name)
  if (found === undefined) throw new Error(`勘定科目「${name}」が無い`)
  return found.id
}

// 摘要で、帳簿の伝票を探す
function voucherByText(store: LedgerStore, text: string) {
  const found = openYear(store).vouchers.find((voucher) => voucher.lines[0]?.text === text)
  if (found === undefined) throw new Error(`摘要「${text}」の伝票が無い`)
  return found
}

// 入力している行（いま入力している欄を含む行）
function editingRow(): Element {
  const row = activeField().closest('.editing')
  if (row === null) throw new Error('入力している行が無い')
  return row
}

function allocateButton(row: Element): HTMLButtonElement | null {
  return Array.from(row.querySelectorAll('button')).find((button) => (button.textContent ?? '').trim() === '按分') ?? null
}

function percentField(row: Element): HTMLInputElement | null {
  return row.querySelector<HTMLInputElement>(`input[aria-label="${PERCENT}"]`)
}

function statusTexts(row: Element): string[] {
  return Array.from(row.querySelectorAll('[role="status"]')).map((item) => (item.textContent ?? '').replace(/\s+/g, ''))
}

// 割合の欄の行に見えている文字（札・内訳）
function percentLineText(row: Element): string {
  const line = row.querySelector('.percent-line')
  return line === null ? '' : (line.textContent ?? '').replace(/\s+/g, '')
}

// 新しい行に、消耗品費の支出を入れる。支出の欄にいて、まだ行を離れない
async function typeSuppliesRow(wrapper: VueWrapper, text: string, amount: string): Promise<void> {
  await focusNewRow(wrapper)
  await typeAndTab('5/3')
  await typeAndTab('消耗')
  await typeAndTab(text)
  await typeText(amount)
}

describe('「按分」ボタンと % キー（InputStates.dc.html の9）', () => {
  it('「按分」を押して 85 を入れて行を離れると、2行の伝票になり、行に「事業用 85%」が出る', async () => {
    const { wrapper, store } = await mountCashbook()
    await typeSuppliesRow(wrapper, '架空の文具', '10000')
    const button = allocateButton(editingRow())
    expect(button).not.toBeNull()
    expect(button?.getAttribute('aria-pressed')).toBe('false')

    button?.click()
    await flushPromises()

    expect(activeFieldName()).toBe(PERCENT)
    expect(allocateButton(editingRow())?.getAttribute('aria-pressed')).toBe('true')
    await typeText('85')
    expect(percentLineText(editingRow())).toBe('事業用%消耗品費8,500事業主貸1,500')
    expect(statusTexts(editingRow())).toEqual(['個別に按分すると、「消耗品費」は按分一括に登録できません'])

    await press('Tab')
    await settle(store)

    const saved = voucherByText(store, '架空の文具')
    expect(saved).toMatchObject({ draft: false, businessPercent: 85 })
    expect(saved.lines.map((line) => line.debit?.amount)).toEqual([8500, 1500])
    expect(rowText(rowContaining(wrapper, '架空の文具'))).toContain('事業用85%')
  })

  it('% キーでも開き、同じ経費を前に按分していれば、前回の割合が入った状態で開く', async () => {
    const { wrapper, store } = await mountCashbook((work) => {
      payExpense(work, ACCOUNT.supplies, 10000, '前に按分した文具', { businessPercentInput: '70', dateInput: '5/1' })
    })
    await typeSuppliesRow(wrapper, '架空の封筒', '2000')

    await press('%')

    expect(activeFieldName()).toBe(PERCENT)
    expect(activeField().value).toBe('70')
    // 前に按分しているので、初めての案内は出さない
    expect(statusTexts(editingRow())).toEqual([])
    await press('Tab')
    await settle(store)

    const saved = voucherByText(store, '架空の封筒')
    expect(saved).toMatchObject({ draft: false, businessPercent: 70 })
    expect(saved.lines.map((line) => line.debit?.amount)).toEqual([1400, 600])
  })

  it('% キーで 85 を入れて行を離れると、2行の伝票になり、行に「事業用 85%」が出る。前回の割合は選択された状態で開く', async () => {
    const { wrapper, store } = await mountCashbook((work) => {
      payExpense(work, ACCOUNT.supplies, 10000, '前に按分した文具', { businessPercentInput: '70', dateInput: '5/1' })
    })
    await typeSuppliesRow(wrapper, '架空の封筒', '2000')

    await press('%')

    expect(activeFieldName()).toBe(PERCENT)
    expect([activeField().selectionStart, activeField().selectionEnd]).toEqual([0, 2])
    await typeText('85')
    expect(activeField().value).toBe('85')
    await press('Tab')
    await settle(store)

    const saved = voucherByText(store, '架空の封筒')
    expect(saved).toMatchObject({ draft: false, businessPercent: 85 })
    expect(saved.lines.map((line) => line.debit?.amount)).toEqual([1700, 300])
    expect(rowText(rowContaining(wrapper, '架空の封筒'))).toContain('事業用85%')
  })

  it('私用が0円になるとき（10円を事業用 99%）は、内訳に事業主貸を出さない', async () => {
    const { wrapper } = await mountCashbook()
    await typeSuppliesRow(wrapper, '架空の切手', '10')

    await press('%')
    await typeText('99')

    expect(percentLineText(editingRow())).toBe('事業用%消耗品費10')
  })
})

describe('初めて個別に按分したときの案内（InputStates.dc.html の10）', () => {
  it('割合が空の間と、割合が読めない間は出さず、按分が成り立ったときに出る', async () => {
    const { wrapper } = await mountCashbook()
    await typeSuppliesRow(wrapper, '架空の文具', '10000')

    await press('%')
    expect(statusTexts(editingRow())).toEqual([])
    await typeText('abc')
    expect(statusTexts(editingRow())).toEqual([])
    await typeText('85')

    expect(statusTexts(editingRow())).toEqual(['個別に按分すると、「消耗品費」は按分一括に登録できません'])
  })
})

describe('按分一括に登録した経費（InputStates.dc.html の11、order の回答12）', () => {
  const BULK_MESSAGE = 'この勘定科目・補助科目は按分一括に登録しているため、個別に按分できません'

  it('「按分」ボタンは出るが、押すまで理由は出ず、押しても割合の欄を開かずに理由を出す。% キーも同じ', async () => {
    const { wrapper } = await mountCashbook((work) => {
      expect(work.changeAllocations({ type: 'add', accountId: ACCOUNT.supplies, subAccountId: null, businessPercent: 50 })).toEqual({ ok: true })
    })
    await typeSuppliesRow(wrapper, '架空の文具', '10000')
    expect(allocateButton(editingRow())).not.toBeNull()
    expect(statusTexts(editingRow())).toEqual([])

    allocateButton(editingRow())?.click()
    await flushPromises()

    expect(percentField(editingRow())).toBeNull()
    expect(statusTexts(editingRow())).toEqual([BULK_MESSAGE])
    expect(activeFieldName()).toBe('支出')
  })

  it('% キーでも、割合の欄を開かずに理由を出す', async () => {
    const { wrapper } = await mountCashbook((work) => {
      expect(work.changeAllocations({ type: 'add', accountId: ACCOUNT.supplies, subAccountId: null, businessPercent: 50 })).toEqual({ ok: true })
    })
    await typeSuppliesRow(wrapper, '架空の文具', '10000')

    await press('%')

    expect(percentField(editingRow())).toBeNull()
    expect(statusTexts(editingRow())).toEqual([BULK_MESSAGE])
  })

  it('按分している行の相手科目を、按分一括に登録した経費に変えると、按分をやめて理由を出す。支出は払った全額のまま', async () => {
    const { wrapper, store } = await mountCashbook((work) => {
      expect(work.changeAllocations({ type: 'add', accountId: accountIdOf(work, '地代家賃'), subAccountId: null, businessPercent: 30 })).toEqual({ ok: true })
    })
    await typeSuppliesRow(wrapper, '架空の文具', '10000')
    await press('%')
    await typeText('85')

    await focusField(fieldIn(editingRow(), '相手科目'))
    await typeAndTab('地代')

    expect(percentField(editingRow())).toBeNull()
    expect(statusTexts(editingRow())).toEqual([BULK_MESSAGE])
    expect(fieldIn(editingRow(), '支出').value.replace(/,/g, '')).toBe('10000')
    await focusField(fieldIn(editingRow(), '支出'))
    await press('Tab')
    await settle(store)
    expect(voucherByText(store, '架空の文具')).toMatchObject({ draft: false, businessPercent: null })
  })
})

describe('事業用が0円になるので断った行（order の回答13）', () => {
  it('支出1円・割合30%で行を離れても、赤い行のまま理由が出続け、開き直すと割合の欄に 30 が戻る', async () => {
    const { wrapper, store } = await mountCashbook()
    await typeSuppliesRow(wrapper, '架空の端数', '1')
    await press('%')
    await typeText('30')

    await press('Tab')
    await settle(store)
    // 足りない欄・間違いがあるので、同じ行に留まり、赤い行になる。表の外へ出て行を離れる
    wrapper.get<HTMLButtonElement>('header .search').element.focus()
    await settle(store)

    const row = rowContaining(wrapper, '架空の端数')
    expect(isDraftRow(row)).toBe(true)
    expect(alertTexts(wrapper)).toContain('事業用が0円になるため、按分できません')
    expect(voucherByText(store, '架空の端数')).toMatchObject({ draft: true, businessPercent: 30 })

    await clickRow(row)
    expect(percentField(editingRow())?.value).toBe('30')
  })
})

describe('行と行の間の移動（割合の欄）', () => {
  // 5/1 に按分した文具（85%）、5/2 に按分していない封筒の行がある帳簿
  async function mountTwoRows() {
    return mountCashbook((work) => {
      payExpense(work, ACCOUNT.supplies, 10000, '按分した文具', { businessPercentInput: '85', dateInput: '5/1' })
      payExpense(work, ACCOUNT.supplies, 2000, '按分しない封筒', { dateInput: '5/2' })
    })
  }

  it('割合の欄で ↓ を押すと、割合の欄を開いていない下の行の、支出の欄に入る', async () => {
    const { wrapper } = await mountTwoRows()
    await clickRow(rowContaining(wrapper, '按分した文具'))
    const percent = percentField(editingRow())
    if (percent === null) throw new Error('割合の欄が無い')
    await focusField(percent)

    await press('ArrowDown')

    expect(activeFieldName()).toBe('支出')
    expect(rowText(editingRow())).toContain('按分しない封筒')
  })

  it('下の行の日付で shift + tab を押すと、割合の欄を開いている上の行の、割合の欄に入る', async () => {
    const { wrapper } = await mountTwoRows()
    await clickRow(rowContaining(wrapper, '按分しない封筒'))
    await focusField(fieldIn(editingRow(), '日付'))

    await press('Tab', { shiftKey: true })

    expect(activeFieldName()).toBe(PERCENT)
    expect(rowText(editingRow())).toContain('按分した文具')
  })

  it('割合の欄を開いていない上の行へ shift + tab で戻ると、支出の欄に入る', async () => {
    const { wrapper } = await mountCashbook((work) => {
      payExpense(work, ACCOUNT.supplies, 2000, '按分しない封筒', { dateInput: '5/1' })
    })
    await focusNewRow(wrapper)

    await press('Tab', { shiftKey: true })

    expect(activeFieldName()).toBe('支出')
    expect(rowText(editingRow())).toContain('按分しない封筒')
    expect(newRow(wrapper)).not.toBeNull()
  })
})

describe('復元した按分と、範囲の外の割合（order の回答13・14）', () => {
  it('復元で重なった行（按分一括に登録した経費の個別の按分）の摘要だけを直して離れても、85% のままで、金額は変わらない', async () => {
    const { wrapper, store } = await mountCashbook((work) => {
      payExpense(work, ACCOUNT.supplies, 10000, '按分した文具', { businessPercentInput: '85', dateInput: '5/1' })
      // 「この時点に戻す」で一括と個別が重なった状態にする（個別に按分した後で一括に登録することはできない）
      openYear(work).allocations.push({ id: 'a_overlap', accountId: ACCOUNT.supplies, subAccountId: null, businessPercent: 50 })
    })
    await clickRow(rowContaining(wrapper, '按分した文具'))
    await focusField(fieldIn(editingRow(), '摘要'))
    expect(percentField(editingRow())?.value).toBe('85')

    await typeText('直した文具')
    await leaveTable(wrapper)
    await settle(store)

    const saved = voucherByText(store, '直した文具')
    expect(saved).toMatchObject({ draft: false, businessPercent: 85 })
    expect(saved.lines.map((line) => line.debit?.amount)).toEqual([8500, 1500])
  })

  it('復元で重なった行の補助科目を、同じ補助科目に打ち直して候補から選んでも、85% が残り、保存しても事業用 8,500円・私用 1,500円のまま', async () => {
    const { wrapper, store } = await mountCashbook((work) => {
      const communication = accountIdOf(work, '通信費')
      const phone = addSubAccount(work, communication, '電話', 'DENWA')
      payExpense(work, communication, 10000, '按分した電話代', { subAccountId: phone, businessPercentInput: '85', dateInput: '5/1' })
      openYear(work).allocations.push({ id: 'a_overlap', accountId: communication, subAccountId: null, businessPercent: 50 })
    })
    await clickRow(rowContaining(wrapper, '按分した電話代'))
    await focusField(fieldIn(editingRow(), '補助科目'))
    await typeText('電')
    expect(candidateTexts(wrapper)).not.toBeNull()

    await press('Tab')
    await settle(store)

    expect(fieldIn(editingRow(), '補助科目').value).toBe('電話')
    expect(percentField(editingRow())?.value).toBe('85')
    await leaveTable(wrapper)
    await settle(store)
    const saved = voucherByText(store, '按分した電話代')
    expect(saved).toMatchObject({ draft: false, businessPercent: 85 })
    expect(saved.lines.map((line) => line.debit?.amount)).toEqual([8500, 1500])
  })

  it('復元で重なった行で、補助科目を打ち直している途中に摘要を直しても、同じ候補を選べば 85% が残り、事業用 8,500円・私用 1,500円のまま再確定される', async () => {
    const { wrapper, store } = await mountCashbook((work) => {
      const communication = accountIdOf(work, '通信費')
      const phone = addSubAccount(work, communication, '電話', 'DENWA')
      payExpense(work, communication, 10000, '按分した電話代', { subAccountId: phone, businessPercentInput: '85', dateInput: '5/1' })
      openYear(work).allocations.push({ id: 'a_overlap', accountId: communication, subAccountId: null, businessPercent: 50 })
    })
    await clickRow(rowContaining(wrapper, '按分した電話代'))
    await focusField(fieldIn(editingRow(), '補助科目'))
    await typeText('電')
    await focusField(fieldIn(editingRow(), '摘要'))
    await typeText('直した')
    expect(percentField(editingRow())?.value).toBe('85')

    await focusField(fieldIn(editingRow(), '補助科目'))
    await press('Tab')
    await settle(store)
    expect(percentField(editingRow())?.value).toBe('85')
    await leaveTable(wrapper)
    await settle(store)

    const saved = voucherByText(store, '直した')
    expect(saved).toMatchObject({ draft: false, businessPercent: 85 })
    expect(saved.lines.map((line) => line.debit?.amount)).toEqual([8500, 1500])

    expect(await store.closeYear()).toEqual({ ok: true })
    await settle(store)
    const closed = openYear(store).vouchers.find((voucher) => voucher.id === saved.id)
    expect(closed).toMatchObject({ draft: false, businessPercent: 85 })
    expect(closed?.lines.map((line) => line.debit?.amount)).toEqual([8500, 1500])
  })

  it('復元で重なった行で、同じ操作のまま選ぶ候補だけを別の按分一括登録済みの補助科目にすると、割合が外れる', async () => {
    const { wrapper, store } = await mountCashbook((work) => {
      const communication = accountIdOf(work, '通信費')
      const phone = addSubAccount(work, communication, '電話', 'DENWA')
      const radio = addSubAccount(work, communication, '電波', 'DENPA')
      payExpense(work, communication, 10000, '按分した電話代', { subAccountId: phone, businessPercentInput: '85', dateInput: '5/1' })
      openYear(work).allocations.push({ id: 'a_overlap', accountId: communication, subAccountId: phone, businessPercent: 50 })
      openYear(work).allocations.push({ id: 'a_other', accountId: communication, subAccountId: radio, businessPercent: 50 })
    })
    await clickRow(rowContaining(wrapper, '按分した電話代'))
    await focusField(fieldIn(editingRow(), '補助科目'))
    await typeText('電波')
    await focusField(fieldIn(editingRow(), '摘要'))
    await typeText('直した')

    await focusField(fieldIn(editingRow(), '補助科目'))
    await press('Tab')
    await settle(store)

    expect(fieldIn(editingRow(), '補助科目').value).toBe('電波')
    expect(percentField(editingRow())).toBeNull()
    expect(statusTexts(editingRow())).toEqual(['この勘定科目・補助科目は按分一括に登録しているため、個別に按分できません'])
    await leaveTable(wrapper)
    await settle(store)
    const saved = voucherByText(store, '直した')
    expect(saved.businessPercent ?? null).toBeNull()
    expect(saved.lines.map((line) => line.debit?.amount)).toEqual([10000])
  })

  it.each(['100', '0'])('支出10,000円に割合 %s を入れて行を離れると、金額と割合が入力途中の行に残り、開き直して摘要だけを直しても、確定した伝票にならない', async (percent) => {
    const { wrapper, store } = await mountCashbook()
    await typeSuppliesRow(wrapper, '架空の範囲外', '10000')
    await press('%')
    await typeText(percent)
    await leaveTable(wrapper)
    await settle(store)
    expect(voucherByText(store, '架空の範囲外')).toMatchObject({ draft: true, businessPercent: Number(percent) })
    expect(voucherByText(store, '架空の範囲外').lines[0].credit?.amount).toBe(10000)

    await clickRow(rowContaining(wrapper, '架空の範囲外'))
    expect(percentField(editingRow())?.value).toBe(percent)
    expect(fieldIn(editingRow(), '支出').value).toBe('10000')
    await focusField(fieldIn(editingRow(), '摘要'))
    await typeText('直した範囲外')
    await leaveTable(wrapper)
    await settle(store)

    expect(voucherByText(store, '直した範囲外')).toMatchObject({ draft: true, businessPercent: Number(percent) })
  })

  it('割合 100 を入れて行を離れ、アプリを開き直しても、金額・割合・理由が残る', async () => {
    const first = await mountCashbook()
    await typeSuppliesRow(first.wrapper, '架空の開き直し', '10000')
    await press('%')
    await typeText('100')
    await leaveTable(first.wrapper)
    await settle(first.store)
    const { storage } = first

    first.wrapper.unmount()
    const second = await mountApp(storage, NOW)
    await second.session.openBook(FOLDER)
    await flushPromises()

    const saved = voucherByText(second.store, '架空の開き直し')
    expect(saved).toMatchObject({ draft: true, businessPercent: 100 })
    const row = rowContaining(second.wrapper, '架空の開き直し')
    expect(isDraftRow(row)).toBe(true)
    expect(alertTexts(second.wrapper)).toContain('割合は1から99の数字で入れてください')
    await clickRow(row)
    expect(percentField(editingRow())?.value).toBe('100')
    expect(fieldIn(editingRow(), '支出').value).toBe('10000')
  })

  it('入力途中の割合を持つ今の形の帳簿（割合 30・支出1円）を開いて保存を待っても、帳簿のファイルを書き換えない。伝票を直すと書き換える', async () => {
    const first = await mountCashbook()
    await typeSuppliesRow(first.wrapper, '架空の1円', '1')
    await press('%')
    await typeText('30')
    await leaveTable(first.wrapper)
    await settle(first.store)
    const { storage } = first
    const before = await storage.readText(FOLDER, `${TEST_YEAR}.json`)
    first.wrapper.unmount()

    const writes: string[] = []
    const saveText = storage.saveText.bind(storage)
    storage.saveText = async (folder, path, text, deviceId) => {
      if (!path.startsWith('backups/') && !path.startsWith('locks/')) writes.push(path)
      await saveText(folder, path, text, deviceId)
    }
    const second = await mountApp(storage, NOW)
    await second.session.openBook(FOLDER)
    await settle(second.store)

    expect(voucherByText(second.store, '架空の1円')).toMatchObject({ draft: true, businessPercent: 30 })
    expect(writes).toEqual([])
    expect(await storage.readText(FOLDER, `${TEST_YEAR}.json`)).toBe(before)

    await clickRow(rowContaining(second.wrapper, '架空の1円'))
    await focusField(fieldIn(editingRow(), '摘要'))
    await typeText('直した1円')
    await leaveTable(second.wrapper)
    await settle(second.store)
    expect(writes.filter((path) => path === `${TEST_YEAR}.json`)).toHaveLength(1)
  })

  it('割合 null の入力途中の伝票と、確定した85%の2行伝票を含む帳簿を開いて保存を待っても、帳簿のファイルを書き換えない。伝票を直すと書き換える', async () => {
    const first = await mountCashbook()
    await typeSuppliesRow(first.wrapper, '架空の確定85', '10000')
    await press('%')
    await typeText('85')
    await leaveTable(first.wrapper)
    await settle(first.store)
    await focusNewRow(first.wrapper)
    await typeAndTab('5/4')
    await typeAndTab('消耗')
    await typeText('架空の割合なし')
    await leaveTable(first.wrapper)
    await settle(first.store)
    expect(voucherByText(first.store, '架空の確定85')).toMatchObject({ draft: false })
    expect(voucherByText(first.store, '架空の割合なし')).toMatchObject({ draft: true, businessPercent: null })
    const { storage } = first
    const before = await storage.readText(FOLDER, `${TEST_YEAR}.json`)
    first.wrapper.unmount()

    const writes: string[] = []
    const saveText = storage.saveText.bind(storage)
    storage.saveText = async (folder, path, text, deviceId) => {
      if (!path.startsWith('backups/') && !path.startsWith('locks/')) writes.push(path)
      await saveText(folder, path, text, deviceId)
    }
    const second = await mountApp(storage, NOW)
    await second.session.openBook(FOLDER)
    await settle(second.store)

    expect(voucherByText(second.store, '架空の確定85')).toMatchObject({ draft: false, businessPercent: 85 })
    expect(voucherByText(second.store, '架空の割合なし')).toMatchObject({ draft: true, businessPercent: null })
    expect(writes).toEqual([])
    expect(await storage.readText(FOLDER, `${TEST_YEAR}.json`)).toBe(before)

    await clickRow(rowContaining(second.wrapper, '架空の割合なし'))
    await focusField(fieldIn(editingRow(), '摘要'))
    await typeText('直した割合なし')
    await leaveTable(second.wrapper)
    await settle(second.store)
    expect(writes.filter((path) => path === `${TEST_YEAR}.json`)).toHaveLength(1)
  })

  it('割合の欄には、空欄と 0〜100 の整数だけが入る。入れてよくない文字列は、欄を前の値へ戻す（キー入力も貼り付けも）', async () => {
    const { wrapper } = await mountCashbook()
    await typeSuppliesRow(wrapper, '架空の入力制限', '10000')
    await press('%')
    const percent = activeField()

    for (const [typed, expected] of [
      ['5', '5'],
      ['50', '50'],
      ['501', '50'],
      ['5a', '50'],
      ['a', '50'],
      ['-1', '50'],
      ['5.5', '50'],
      ['100', '100'],
      ['101', '100'],
      // 貼り付けで一度に入った長い文字列
      ['150', '100'],
      ['1a', '100'],
      ['', ''],
      ['０', '０'],
      ['５０', '５０'],
    ] as const) {
      await typeText(typed)
      expect(percent.value, `「${typed}」を入れたとき`).toBe(expected)
    }
  })

  it('割合の欄は、前後の空白を含む文字列を受け付けない。日本語入力のキー入力と貼り付けも、同じ決まりで絞る', async () => {
    const { wrapper } = await mountCashbook()
    await typeSuppliesRow(wrapper, '架空の空白', '10000')
    await press('%')
    const percent = activeField()

    await typeText('50')
    for (const typed of [' 50 ', '50 ', ' 50']) {
      await typeText(typed)
      expect(percent.value, `「${typed}」を入れたとき`).toBe('50')
    }

    await typeText('')
    await typeThroughInputMethod('5')
    await typeThroughInputMethod('０')
    expect(percent.value).toBe('5０')
    await typeThroughInputMethod('a')
    expect(percent.value).toBe('5０')

    await typeText('')
    await typeThroughInputMethod('100', 'insertFromPaste')
    expect(percent.value).toBe('100')
    for (const pasted of ['150', '1a', ' 50']) {
      await typeText('')
      await typeThroughInputMethod(pasted, 'insertFromPaste')
      expect(percent.value, `「${pasted}」を貼り付けたとき`).toBe('')
    }
  })
})

describe('最終行から新しい行への移動', () => {
  it('割合の欄を開いている最終行の割合の欄で ↓ を押すと、新しい行の支出の欄に入る', async () => {
    const { wrapper } = await mountCashbook((work) => {
      payExpense(work, ACCOUNT.supplies, 10000, '按分した文具', { businessPercentInput: '85', dateInput: '5/1' })
    })
    await clickRow(rowContaining(wrapper, '按分した文具'))
    const percent = percentField(editingRow())
    if (percent === null) throw new Error('割合の欄が無い')
    await focusField(percent)

    await press('ArrowDown')

    // すぐ下の行の同じ欄へ移る。新しい行には割合の欄が無いので、支出の欄に入る（要件定義.md 5.1「↑・↓」）
    expect(activeFieldName()).toBe('支出')
    expect(activeField().closest('.editing')).toBe(newRow(wrapper))
  })
})
